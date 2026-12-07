#!/usr/bin/env node
'use strict';

// The one chime daemon for all chats. It listens on the socket, keeps the queue, shows the tray icon (Windows), waits
// until the chime is not paused and the user is at the computer, then plays the notices one at a time.
// The MCP server (mcp.js) and the command line (cli.js) start this process when no daemon answers.

const fs = require('fs');
const { fromEnvironment } = require('./lib/settings');
const { NotificationQueue } = require('./lib/queue');
const { PauseSwitch } = require('./lib/pause');
const { PresenceGate } = require('./lib/presence');
const { ChimeDaemon, localTime } = require('./lib/core');
const { listen } = require('./lib/ipc');
const { createPlatform } = require('./lib/platform');

const settings = fromEnvironment();

fs.mkdirSync(settings.dataDir, { recursive: true, mode: 0o700 });

function log(line) {
  const now = new Date();
  try {
    fs.appendFileSync(settings.logFile, `${localTime(now.getTime())}:${String(now.getSeconds()).padStart(2, '0')} ${line}\n`);
  } catch {
    // The log is best effort.
  }
}

async function main() {
  const queue = new NotificationQueue();
  const pause = new PauseSwitch(settings.stateFile);
  const platform = createPlatform(settings, log);
  const gate = new PresenceGate(platform.clock, settings.afkMs, settings.backMs, 500);
  const daemon = new ChimeDaemon({
    settings,
    queue,
    pause,
    gate,
    announcer: platform.announcer,
    clock: platform.clock,
    log,
    info: platform.info,
  });

  // The socket is the single-instance lock: take it before anything else.
  const server = await listen(settings.socketPath, (line) => daemon.handle(line));
  if (!server) return; // Another daemon runs.

  const stop = new AbortController();
  let exiting = false;
  const exit = (reason) => {
    if (exiting) return;
    exiting = true;
    log(`daemon exit: ${reason}`);
    stop.abort();
    platform.stop();
    server.close();
    if (process.platform !== 'win32') fs.rmSync(settings.socketPath, { force: true });
    setTimeout(() => process.exit(0), 500).unref();
  };
  process.on('SIGTERM', () => exit('SIGTERM'));
  process.on('SIGINT', () => exit('SIGINT'));
  process.on('SIGHUP', () => exit('SIGHUP'));
  process.on('uncaughtException', (e) => log(`uncaught: ${e.stack || e}`));
  process.on('unhandledRejection', (e) => log(`unhandled: ${(e && e.stack) || e}`));

  const launched = process.env.CHIME_LAUNCHED || 'detached';
  delete process.env.CHIME_LAUNCHED;
  log(`daemon started pid=${process.pid} start=${launched} socket=${settings.socketPath} paused=${pause.isPaused}`);
  await platform.start();
  log(`platform idle_source=${platform.info.idle_source} speech=${platform.info.speech} notification=${platform.info.notification}`);

  if (platform.tray) {
    const tray = platform.tray;
    const refresh = () => {
      const waiting = queue.snapshot();
      const playing = queue.playing();
      tray.update({
        count: waiting.length + (playing ? 1 : 0),
        paused: pause.isPaused,
        resume_at: pause.resumeAt === null ? null : localTime(pause.resumeAt).slice(11),
        queue: waiting,
        playing,
      });
    };
    queue.on('changed', refresh);
    pause.on('changed', refresh);
    refresh();

    tray.onAction((event) => {
      switch (event.action) {
        case 'pause':
          pause.set(true);
          log('paused from the tray');
          break;
        case 'pause_for':
          pause.pauseFor(Math.min(Math.max(Number(event.minutes) || 30, 1), 1440) * 60000);
          log(`paused from the tray minutes=${event.minutes}`);
          break;
        case 'resume':
          pause.set(false);
          log('resumed from the tray');
          break;
        case 'clear':
          if (typeof event.title === 'string') queue.clear(event.title);
          break;
        case 'clear_all':
          queue.clearAll();
          break;
        case 'test':
          platform.announcer
            .chime()
            .then(() => platform.announcer.speak('Chime test waiting'))
            .catch((e) => log(`test failed: ${e.message}`));
          break;
        case 'exit':
          exit('exit from the tray menu');
          break;
        default:
          break;
      }
    });
  }

  daemon.playLoop(stop.signal).catch((e) => {
    if (e && e.name !== 'AbortError') log(`play loop stopped: ${e.stack || e}`);
  });
}

main().catch((e) => {
  log(`daemon start failed: ${e.stack || e}`);
  process.exit(1);
});
