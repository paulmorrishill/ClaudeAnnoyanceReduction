'use strict';

// macOS: idle time from ioreg (HIDIdleTime), chime with afplay, speech with say (text on stdin), notification with
// osascript (text in an environment variable). No tray icon.

const { firstOf, run, output, wavFile, pollingClock } = require('./common');

const NOTIFY_SCRIPT = [
  'display notification (system attribute "CHIME_TEXT") with title "Claude is waiting"',
];

function parseIdle(text) {
  const match = /"HIDIdleTime"\s*=\s*(\d+)/.exec(text);
  if (!match) throw new Error('no HIDIdleTime in ioreg output');
  return Math.floor(Number(match[1]) / 1e6); // Nanoseconds to milliseconds.
}

function speechCommand(text, settings, say) {
  const args = settings.voice ? ['-v', settings.voice, '-f', '-'] : ['-f', '-'];
  return { file: say, args, input: text };
}

function notifyCommand(text, osascript) {
  const args = [];
  for (const line of NOTIFY_SCRIPT) args.push('-e', line);
  return { file: osascript, args, env: { ...process.env, CHIME_TEXT: text } };
}

function createPlatform(settings, log) {
  const ioreg = firstOf(['ioreg'], { PATH: `/usr/sbin:${process.env.PATH || ''}` });
  const afplay = firstOf(['afplay'], { PATH: `/usr/bin:${process.env.PATH || ''}` });
  const say = firstOf(['say'], { PATH: `/usr/bin:${process.env.PATH || ''}` });
  const osascript = firstOf(['osascript'], { PATH: `/usr/bin:${process.env.PATH || ''}` });

  const clock = ioreg
    ? pollingClock(async () => parseIdle(await output(ioreg.file, ['-c', 'IOHIDSystem', '-d', '4'])), 1000, log)
    : { idleMs: () => 0, start: async () => {}, stop() {} };

  return {
    clock,
    info: {
      idle_source: ioreg ? 'ioreg' : 'none',
      speech: say ? 'say' : 'none',
      notification: osascript ? 'osascript' : 'none',
    },
    announcer: {
      chime: () => (afplay ? run({ file: afplay.file, args: [wavFile(settings)] }) : Promise.resolve()),
      speak: (text) => (say ? run(speechCommand(text, settings, say.file)) : Promise.resolve()),
      notify: (text) => (osascript ? run(notifyCommand(text, osascript.file), 10000) : Promise.resolve()),
    },
    tray: null,
    start: () => clock.start(),
    stop: () => clock.stop(),
  };
}

module.exports = { createPlatform, parseIdle, speechCommand, notifyCommand };
