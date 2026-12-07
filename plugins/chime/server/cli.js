#!/usr/bin/env node
'use strict';

// The command line of the chime. It sends one request to the daemon and prints the JSON answer.
//
//   node cli.js --notify "Auth service deploy"
//   node cli.js --clear "Auth service deploy"
//   node cli.js --pause [minutes]
//   node cli.js --resume
//   node cli.js --status
//   node cli.js --test ["Some text"]   plays the chime and the voice here, with no daemon
//
// The leading "--" is optional: "node cli.js pause 30" also works.

const { fromEnvironment } = require('./lib/settings');
const { send } = require('./lib/ipc');

const USAGE =
  'Usage: node cli.js --notify <title> | --clear <title> | --pause [minutes] | --resume | --status | --test [text]';

async function test(settings, text) {
  const { createPlatform } = require('./lib/platform');
  const platform = createPlatform(settings, (line) => process.stderr.write(line + '\n'), { tray: false });
  await platform.start();
  try {
    if (settings.notify) await platform.announcer.notify(text).catch(() => {});
    await platform.announcer.chime();
    await platform.announcer.speak(text);
  } finally {
    platform.stop();
  }
  return { ok: true, result: 'tested', ...platform.info };
}

async function main(argv) {
  const settings = fromEnvironment();
  const mode = (argv[0] || '').replace(/^--/, '');
  const rest = argv.slice(1).join(' ').trim();

  let answer;
  switch (mode) {
    case 'notify':
    case 'clear':
      if (!rest) break;
      answer = await send(settings, { op: mode, title: rest });
      break;
    case 'pause': {
      const minutes = /^\d+$/.test(rest) ? parseInt(rest, 10) : undefined;
      answer = await send(settings, minutes ? { op: 'pause', minutes } : { op: 'pause' });
      break;
    }
    case 'resume':
    case 'status':
      answer = await send(settings, { op: mode });
      break;
    case 'test':
      answer = await test(settings, rest || 'Chime test waiting');
      break;
    default:
      break;
  }

  if (!answer) {
    process.stderr.write(USAGE + '\n');
    return 2;
  }
  process.stdout.write(JSON.stringify(answer) + '\n');
  return answer.ok ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    process.stderr.write(`${e.stack || e}\n`);
    process.exit(1);
  },
);
