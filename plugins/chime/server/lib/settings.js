'use strict';

// The chime settings. Every value comes from an environment variable, with a default.

const os = require('os');
const { win32: pathWin, posix: pathPosix } = require('path');

function text(env, name) {
  const value = env[name];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function number(env, name, fallback, min, max) {
  const value = env[name];
  if (typeof value !== 'string' || !/^\s*-?\d+\s*$/.test(value)) return fallback;
  return Math.min(max, Math.max(min, parseInt(value, 10)));
}

function userName(env) {
  try {
    return os.userInfo().username;
  } catch {
    return env.USERNAME || env.USER || 'user';
  }
}

function defaultDataDir(env, platform) {
  const home = os.homedir();
  const path = platform === 'win32' ? pathWin : pathPosix;
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'claude-chime');
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'claude-chime');
  return path.join(env.XDG_STATE_HOME || path.join(home, '.local', 'state'), 'claude-chime');
}

function fromEnvironment(env = process.env, platform = process.platform) {
  const pathLib = platform === 'win32' ? pathWin : pathPosix;
  const dataDir = text(env, 'CHIME_DATA') || defaultDataDir(env, platform);
  const user = userName(env).replace(/[^A-Za-z0-9._-]/g, '_');
  return {
    afkMs: number(env, 'CHIME_AFK_SECONDS', 120, 5, 86400) * 1000,
    backMs: number(env, 'CHIME_BACK_SECONDS', 2, 1, 60) * 1000,
    gapMs: number(env, 'CHIME_GAP_MS', 1500, 0, 60000),
    maxAgeMs: number(env, 'CHIME_MAX_AGE_MINUTES', 480, 1, 10080) * 60000,
    wav: text(env, 'CHIME_WAV'),
    voice: text(env, 'CHIME_VOICE'),
    volume: number(env, 'CHIME_VOLUME', 100, 0, 100),
    notify: number(env, 'CHIME_NOTIFY', 1, 0, 1) === 1,
    dataDir,
    logFile: pathLib.join(dataDir, 'daemon.log'),
    stateFile: pathLib.join(dataDir, 'state.json'),
    socketPath:
      text(env, 'CHIME_SOCKET') ||
      (platform === 'win32' ? `\\\\.\\pipe\\claude-chime-${user}` : pathLib.join(dataDir, 'chime.sock')),
  };
}

module.exports = { fromEnvironment };
