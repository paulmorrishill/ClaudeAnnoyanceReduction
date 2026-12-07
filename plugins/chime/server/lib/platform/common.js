'use strict';

// Helpers for the platform modules. Every command runs with spawn or execFile and an argument array. No command runs
// through a shell, so a title with quotes, $(), backticks or ; stays text.

const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

const CHIME_WAV = path.join(__dirname, '..', '..', '..', 'assets', 'chime.wav');

/** Returns the full path of a command on PATH, or null. */
function which(name, env = process.env) {
  const dirs = (env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // Not in this folder.
    }
  }
  return null;
}

/** Returns the first command of the list that is on PATH, as { name, file }, or null. */
function firstOf(names, env = process.env) {
  for (const name of names) {
    const file = which(name, env);
    if (file) return { name, file };
  }
  return null;
}

/**
 * Runs a command and resolves when it exits. Writes `input` to stdin when given.
 * @param {{ file: string, args: string[], input?: string, env?: object }} command
 */
function run(command, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command.file, command.args, {
      stdio: [command.input === undefined ? 'ignore' : 'pipe', 'ignore', 'pipe'],
      windowsHide: true,
      shell: false,
      env: command.env || process.env,
    });
    let stderr = '';
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => {
      if (stderr.length < 2000) stderr += d;
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(command.file)} exited with code ${code}: ${stderr.trim()}`));
    });
    if (command.input !== undefined) {
      child.stdin.on('error', () => {});
      child.stdin.end(command.input);
    }
  });
}

/** Runs a command and resolves with its stdout. */
function output(file, args, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, shell: false }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout));
    });
  });
}

/** The .wav file to play: CHIME_WAV when the file exists, else the bell in assets/. */
function wavFile(settings) {
  if (settings.wav && fs.existsSync(settings.wav)) return settings.wav;
  return CHIME_WAV;
}

/**
 * An idle clock that polls `read()` (resolves with idle milliseconds) every `pollMs`. Before the first reading, and
 * when a reading fails, the clock keeps the last value (0 at the start: present).
 */
function pollingClock(read, pollMs, log) {
  let idle = 0;
  let timer = null;
  let failures = 0;
  const tick = async () => {
    try {
      idle = await read();
      failures = 0;
    } catch (e) {
      if (failures++ === 0 && log) log(`idle read failed: ${e.message}`);
    }
  };
  return {
    idleMs: () => idle,
    async start() {
      await tick();
      timer = setInterval(tick, pollMs);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

module.exports = { which, firstOf, run, output, wavFile, pollingClock, CHIME_WAV };
