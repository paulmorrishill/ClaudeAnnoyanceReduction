'use strict';

// Windows: one long-lived Windows PowerShell 5.1 helper (win32-helper.ps1) owns the idle time, the chime, the speech,
// the balloon and the tray icon. The daemon talks to it with JSON lines on stdin and stdout. The helper uses
// powershell.exe, not pwsh, because Windows PowerShell 5.1 always has System.Speech and WinForms.

const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { wavFile } = require('./common');

const HELPER = path.join(__dirname, 'win32-helper.ps1');

function powershellPath(env = process.env) {
  const root = env.SystemRoot || env.windir || 'C:\\Windows';
  return path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/**
 * @param {object} settings
 * @param {(line: string) => void} log
 * @param {{ tray?: boolean }} [options] tray: false starts the helper with no tray icon (the --test command).
 */
function createPlatform(settings, log, options = {}) {
  const showTray = options.tray !== false;
  let child = null;
  let stopping = false;
  let idle = 0;
  let speech = 'unknown';
  let nextId = 1;
  const pending = new Map();
  const actionHandlers = [];
  let lastState = null;
  let readyResolve = null;
  let restarts = 0;

  function send(command) {
    if (!child || !child.stdin.writable) return false;
    child.stdin.write(JSON.stringify(command) + '\n');
    return true;
  }

  function request(command) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      if (!send({ ...command, id })) {
        pending.delete(id);
        reject(new Error('the Windows helper does not run'));
      }
    });
  }

  function onEvent(line) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      log(`helper: ${line.slice(0, 200)}`);
      return;
    }
    switch (event.ev) {
      case 'idle':
        if (typeof event.ms === 'number' && event.ms >= 0) idle = event.ms;
        if (readyResolve) {
          readyResolve();
          readyResolve = null;
        }
        break;
      case 'ready':
        speech = event.speech ? 'system-speech' : 'none';
        restarts = 0;
        if (lastState) send(lastState);
        break;
      case 'done': {
        const waiter = pending.get(event.id);
        pending.delete(event.id);
        if (!waiter) break;
        if (event.error) waiter.reject(new Error(event.error));
        else waiter.resolve();
        break;
      }
      case 'menu':
        for (const handler of actionHandlers) handler(event);
        break;
      case 'error':
        log(`helper error: ${event.message}`);
        break;
      default:
        break;
    }
  }

  function startHelper() {
    child = spawn(
      powershellPath(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', HELPER],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
        env: {
          ...process.env,
          CHIME_HELPER_TRAY: showTray ? '1' : '0',
          CHIME_HELPER_VOLUME: String(settings.volume),
          CHIME_VOICE: settings.voice || '',
          CHIME_LOG_FILE: settings.logFile,
        },
      },
    );
    child.stdin.on('error', () => {});
    readline.createInterface({ input: child.stdout }).on('line', onEvent);
    readline.createInterface({ input: child.stderr }).on('line', (l) => l.trim() && log(`helper stderr: ${l}`));
    child.on('error', (e) => log(`helper start failed: ${e.message}`));
    child.on('exit', (code) => {
      for (const waiter of pending.values()) waiter.reject(new Error('the Windows helper stopped'));
      pending.clear();
      child = null;
      if (stopping) return;
      log(`helper exited with code ${code}`);
      if (restarts++ < 5) setTimeout(() => !stopping && startHelper(), 2000 * restarts);
      else log('helper restart limit reached: no sound, no tray, the user counts as present');
    });
  }

  return {
    clock: { idleMs: () => idle },
    info: {
      idle_source: 'GetLastInputInfo',
      get speech() {
        return speech;
      },
      notification: 'tray-balloon',
    },
    announcer: {
      chime: () => request({ cmd: 'chime', path: wavFile(settings) }),
      speak: (text) => request({ cmd: 'speak', text }),
      notify: async (text) => {
        send({ cmd: 'balloon', title: 'Claude is waiting', text });
      },
    },
    tray: showTray
      ? {
          update(state) {
            lastState = { cmd: 'state', ...state };
            send(lastState);
          },
          onAction(handler) {
            actionHandlers.push(handler);
          },
        }
      : null,
    /** Starts the helper. Resolves after the first idle reading, or after 20 seconds. */
    start() {
      const ready = new Promise((resolve) => {
        readyResolve = resolve;
        setTimeout(resolve, 20000).unref();
      });
      startHelper();
      return ready;
    },
    stop() {
      stopping = true;
      if (child) {
        send({ cmd: 'exit' });
        child.stdin.end();
        const c = child;
        setTimeout(() => c.kill(), 3000).unref();
      }
    },
  };
}

module.exports = { createPlatform, powershellPath };
