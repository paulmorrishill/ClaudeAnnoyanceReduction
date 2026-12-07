'use strict';

// Linux: idle time from xprintidle (X11), GNOME Mutter or the KDE screen saver over D-Bus. Chime with paplay, pw-play
// or aplay. Speech with spd-say, espeak-ng or espeak. Notification with notify-send. No tray icon.
// With no idle source the user counts as present, so notices play at once.

const { firstOf, run, output, wavFile, pollingClock } = require('./common');

function parseNumber(text) {
  const match = /(\d+)/.exec(text);
  if (!match) throw new Error(`no number in "${text.trim().slice(0, 80)}"`);
  return Number(match[1]);
}

/** Reads the number from a gdbus answer such as "(uint64 12345,)". */
function parseGdbus(text) {
  const match = /\(uint(?:32|64)\s+(\d+)/.exec(text);
  if (!match) throw new Error(`unexpected gdbus answer "${text.trim().slice(0, 80)}"`);
  return Number(match[1]);
}

/** The idle sources in the order to try. Each read() resolves with idle milliseconds. */
function idleSources(env = process.env) {
  const sources = [];
  const xprintidle = firstOf(['xprintidle'], env);
  if (xprintidle && env.DISPLAY) {
    sources.push({ name: 'xprintidle', read: async () => parseNumber(await output(xprintidle.file, [])) });
  }
  const gdbus = firstOf(['gdbus'], env);
  if (gdbus) {
    sources.push({
      name: 'gnome-mutter',
      read: async () =>
        parseGdbus(
          await output(gdbus.file, [
            'call', '--session',
            '--dest', 'org.gnome.Mutter.IdleMonitor',
            '--object-path', '/org/gnome/Mutter/IdleMonitor/Core',
            '--method', 'org.gnome.Mutter.IdleMonitor.GetIdletime',
          ]),
        ),
    });
    sources.push({
      name: 'freedesktop-screensaver',
      read: async () =>
        parseGdbus(
          await output(gdbus.file, [
            'call', '--session',
            '--dest', 'org.freedesktop.ScreenSaver',
            '--object-path', '/org/freedesktop/ScreenSaver',
            '--method', 'org.freedesktop.ScreenSaver.GetSessionIdleTime',
          ]),
        ),
    });
  }
  return sources;
}

function chimeCommand(file, player) {
  if (player.name === 'aplay') return { file: player.file, args: ['-q', file] };
  return { file: player.file, args: [file] };
}

function speechCommand(text, settings, engine) {
  if (engine.name === 'spd-say') {
    const args = ['-w', '-i', String(settings.volume * 2 - 100)];
    if (settings.voice) args.push('-y', settings.voice);
    args.push('--', text);
    return { file: engine.file, args };
  }
  // espeak-ng and espeak read the text from stdin.
  const args = ['-a', String(settings.volume), '--stdin'];
  if (settings.voice) args.unshift('-v', settings.voice);
  return { file: engine.file, args, input: text };
}

function notifyCommand(text, notifySend) {
  return { file: notifySend.file, args: ['-a', 'Claude', '--', 'Claude is waiting', text] };
}

function createPlatform(settings, log) {
  const player = firstOf(['paplay', 'pw-play', 'aplay']);
  const engine = firstOf(['spd-say', 'espeak-ng', 'espeak']);
  const notifySend = firstOf(['notify-send']);

  let source = null;
  let inner = { idleMs: () => 0, start: async () => {}, stop() {} };
  const clock = { idleMs: () => inner.idleMs() };

  return {
    clock,
    info: {
      get idle_source() {
        return source ? source.name : 'none';
      },
      speech: engine ? engine.name : 'none',
      notification: notifySend ? 'notify-send' : 'none',
    },
    announcer: {
      chime: () => (player ? run(chimeCommand(wavFile(settings), player)) : Promise.resolve()),
      speak: (text) => (engine ? run(speechCommand(text, settings, engine)) : Promise.resolve()),
      notify: (text) => (notifySend ? run(notifyCommand(text, notifySend), 10000) : Promise.resolve()),
    },
    tray: null,
    async start() {
      for (const candidate of idleSources()) {
        try {
          await candidate.read();
          source = candidate;
          break;
        } catch (e) {
          log(`idle source ${candidate.name} not usable: ${e.message.split('\n')[0]}`);
        }
      }
      if (!source) {
        log('no idle source: the user counts as present');
        return;
      }
      inner = pollingClock(source.read, 1000, log);
      await inner.start();
    },
    stop: () => inner.stop(),
  };
}

module.exports = { createPlatform, idleSources, chimeCommand, speechCommand, notifyCommand, parseNumber, parseGdbus };
