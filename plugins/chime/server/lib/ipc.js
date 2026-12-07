'use strict';

// One socket for the daemon: a named pipe on Windows, a Unix socket on macOS and Linux. Each connection carries one
// JSON line each way. A successful listen() is the single-instance lock of the daemon.

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { setTimeout: delay } = require('timers/promises');

const MAX_LINE = 64 * 1024;
const DAEMON_SCRIPT = path.join(__dirname, '..', 'daemon.js');

/** Sends one request. Returns the answer object, or null when no daemon answers. */
function requestOnce(socketPath, request, connectTimeoutMs, answerTimeoutMs = 5000) {
  return new Promise((resolve) => {
    let settled = false;
    let buffer = '';
    const socket = net.createConnection(socketPath);
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    let timer = setTimeout(() => finish(null), connectTimeoutMs);
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(null), answerTimeoutMs);
      socket.write(JSON.stringify(request) + '\n');
    });
    socket.on('data', (chunk) => {
      buffer += chunk;
      const end = buffer.indexOf('\n');
      if (end < 0) {
        if (buffer.length > MAX_LINE) finish(null);
        return;
      }
      try {
        finish(JSON.parse(buffer.slice(0, end)));
      } catch {
        finish(null);
      }
    });
    socket.on('error', () => finish(null));
    socket.on('close', () => finish(null));
  });
}

/** Starts daemon.js with Node as a detached process. */
function startDetached(env) {
  const child = spawn(process.execPath, [DAEMON_SCRIPT], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    cwd: os.homedir(),
    env,
  });
  child.unref();
}

/**
 * Windows: starts daemon.js through win32-launch.ps1, which asks Windows to take the daemon out of the job object of
 * the chat (CREATE_BREAKAWAY_FROM_JOB). Resolves true when the launcher started the daemon.
 */
function startBreakaway(env) {
  return new Promise((resolve) => {
    const { powershellPath } = require('./platform/win32');
    let child;
    try {
      child = spawn(
        powershellPath(env),
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'platform', 'win32-launch.ps1')],
        {
          stdio: 'ignore',
          windowsHide: true,
          cwd: os.homedir(),
          env: { ...env, CHIME_LAUNCH_NODE: process.execPath, CHIME_LAUNCH_SCRIPT: DAEMON_SCRIPT, CHIME_LAUNCH_CWD: os.homedir() },
        },
      );
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      resolve(false);
    }, 15000);
    child.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

/** Starts daemon.js as a separate process that does not end with the caller. */
async function startDaemon(env = process.env) {
  if (process.platform === 'win32' && (await startBreakaway(env))) return;
  startDetached(env);
}

/**
 * Sends one request to the daemon. Starts the daemon when no daemon answers, then tries again for 10 seconds.
 * Always resolves with an answer object.
 */
async function send(settings, request, options = {}) {
  const start = options.startDaemon || startDaemon;
  const first = await requestOnce(settings.socketPath, request, 400);
  if (first) return first;

  try {
    await start();
  } catch (e) {
    return { ok: false, error: `daemon_start_failed: ${e.message}` };
  }

  const deadline = Date.now() + (options.retryMs || 10000);
  while (Date.now() < deadline) {
    await delay(200);
    const answer = await requestOnce(settings.socketPath, request, 500);
    if (answer) return answer;
  }
  return { ok: false, error: 'daemon_not_responding' };
}

function listenOnce(server, socketPath) {
  return new Promise((resolve, reject) => {
    const onError = (e) => {
      server.removeListener('listening', onListening);
      reject(e);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(socketPath);
  });
}

/**
 * Listens on the socket. onLine(line) returns the answer object for one request line.
 * Returns the server, or null when another daemon owns the socket.
 */
async function listen(socketPath, onLine) {
  const isPipe = process.platform === 'win32';
  if (!isPipe) {
    const dir = path.dirname(socketPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
  }

  const server = net.createServer((socket) => {
    let buffer = '';
    let answered = false;
    socket.setEncoding('utf8');
    socket.setTimeout(5000, () => socket.destroy());
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      if (answered) return;
      buffer += chunk;
      const end = buffer.indexOf('\n');
      if (end < 0) {
        if (buffer.length > MAX_LINE) socket.destroy();
        return;
      }
      answered = true;
      let answer;
      try {
        answer = onLine(buffer.slice(0, end));
      } catch (e) {
        answer = { ok: false, error: `internal: ${e.message}` };
      }
      socket.end(JSON.stringify(answer) + '\n');
    });
  });

  try {
    await listenOnce(server, socketPath);
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e;
    // Windows: the pipe exists, so another daemon owns it.
    if (isPipe) return null;
    // macOS and Linux: the socket file may be left from a daemon that stopped.
    const alive = await requestOnce(socketPath, { op: 'status' }, 1000, 2000);
    if (alive) return null;
    fs.rmSync(socketPath, { force: true });
    await listenOnce(server, socketPath);
  }
  if (!isPipe) fs.chmodSync(socketPath, 0o600);
  return server;
}

module.exports = { requestOnce, send, startDaemon, listen, DAEMON_SCRIPT };
