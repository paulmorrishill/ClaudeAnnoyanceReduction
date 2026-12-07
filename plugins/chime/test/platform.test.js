'use strict';

// Checks that untrusted title text reaches each command as one argument or as stdin, never through a shell.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const darwin = require('../server/lib/platform/darwin');
const linux = require('../server/lib/platform/linux');
const { fromEnvironment } = require('../server/lib/settings');
const { buildChime } = require('../scripts/make-chime');

const HOSTILE = `Deploy "it" $(touch /tmp/x) \`id\`; rm -rf ~ & echo 'q' waiting`;
const settings = { voice: null, volume: 100 };

test('macOS speech sends the text on stdin', () => {
  const command = darwin.speechCommand(HOSTILE, settings, '/usr/bin/say');
  assert.deepEqual(command.args, ['-f', '-']);
  assert.equal(command.input, HOSTILE);
});

test('macOS notification reads the text from an environment variable', () => {
  const command = darwin.notifyCommand(HOSTILE, '/usr/bin/osascript');
  assert.equal(command.env.CHIME_TEXT, HOSTILE);
  assert.equal(command.args.join(' ').includes(HOSTILE), false);
});

test('macOS idle time is read from HIDIdleTime in nanoseconds', () => {
  assert.equal(darwin.parseIdle('|   "HIDIdleTime" = 2500000000\n'), 2500);
});

test('Linux spd-say gets the text as the one argument after --', () => {
  const command = linux.speechCommand(HOSTILE, settings, { name: 'spd-say', file: '/usr/bin/spd-say' });
  assert.equal(command.args.at(-1), HOSTILE);
  assert.equal(command.args.at(-2), '--');
});

test('Linux espeak-ng gets the text on stdin', () => {
  const command = linux.speechCommand(HOSTILE, settings, { name: 'espeak-ng', file: '/usr/bin/espeak-ng' });
  assert.equal(command.input, HOSTILE);
  assert.equal(command.args.includes(HOSTILE), false);
});

test('Linux notify-send gets the text as the one argument after --', () => {
  const command = linux.notifyCommand(HOSTILE, { file: '/usr/bin/notify-send' });
  assert.deepEqual(command.args.slice(-3), ['--', 'Claude is waiting', HOSTILE]);
});

test('Linux gdbus answers are parsed', () => {
  assert.equal(linux.parseGdbus('(uint64 12345,)\n'), 12345);
  assert.equal(linux.parseGdbus('(uint32 77,)\n'), 77);
});

test('settings use the defaults and clamp the numbers', () => {
  const s = fromEnvironment({ CHIME_AFK_SECONDS: '1', CHIME_VOLUME: '250', CHIME_NOTIFY: '0', HOME: '/home/u' }, 'linux');
  assert.equal(s.afkMs, 5000);
  assert.equal(s.volume, 100);
  assert.equal(s.notify, false);
  assert.equal(s.gapMs, 1500);
  assert.match(s.socketPath, /claude-chime\/chime\.sock$/);
  assert.match(fromEnvironment({}, 'win32').socketPath, /^\\\\\.\\pipe\\claude-chime-/);
});

test('the committed chime.wav matches scripts/make-chime.js', () => {
  const committed = fs.readFileSync(path.join(__dirname, '..', 'assets', 'chime.wav'));
  assert.equal(Buffer.compare(committed, buildChime()), 0);
});
