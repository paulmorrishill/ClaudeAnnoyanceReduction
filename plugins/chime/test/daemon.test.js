'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('timers/promises');
const { build, waitFor } = require('./helpers');

async function stopLoop(stop, loop) {
  stop.abort();
  await loop.catch(() => {});
}

test('notices play in order, chime then voice', async () => {
  const { daemon, queue, announcer } = build();
  const stop = new AbortController();
  const loop = daemon.playLoop(stop.signal);

  queue.enqueue('Auth service deploy');
  queue.enqueue('Invoice fix');
  await waitFor(() => announcer.events.length === 4);

  assert.deepEqual(announcer.events, ['chime', 'Auth service deploy waiting', 'chime', 'Invoice fix waiting']);
  await stopLoop(stop, loop);
});

test('paused notices play from the queue in order on resume', async () => {
  const { daemon, queue, pause, announcer } = build();
  pause.set(true);
  const stop = new AbortController();
  const loop = daemon.playLoop(stop.signal);

  queue.enqueue('One');
  queue.enqueue('Two');
  await delay(150);
  assert.deepEqual(announcer.events, []);

  pause.set(false);
  await waitFor(() => announcer.events.length === 4);
  assert.deepEqual(announcer.events, ['chime', 'One waiting', 'chime', 'Two waiting']);
  await stopLoop(stop, loop);
});

test('an away user hears nothing until input', async () => {
  const { daemon, queue, announcer, clock } = build();
  clock.ms = 10 * 60000;
  const stop = new AbortController();
  const loop = daemon.playLoop(stop.signal);

  queue.enqueue('One');
  await delay(150);
  assert.deepEqual(announcer.events, []);

  clock.ms = 100;
  await waitFor(() => announcer.events.length === 2);
  await stopLoop(stop, loop);
});

test('a notice older than the maximum age is dropped without sound', async () => {
  const { daemon, queue, announcer } = build();
  daemon.settings.maxAgeMs = 60000;
  const stop = new AbortController();
  const loop = daemon.playLoop(stop.signal);

  queue.enqueue('Old', Date.now() - 120000);
  queue.enqueue('New');
  await waitFor(() => announcer.events.length === 2);
  assert.deepEqual(announcer.events, ['chime', 'New waiting']);
  await stopLoop(stop, loop);
});

test('handle answers notify, pause, resume, status and bad input', () => {
  const { daemon, pause } = build();
  const notify = daemon.handle('{"op":"notify","title":"Auth service deploy"}');
  assert.equal(notify.ok, true);
  assert.equal(notify.result, 'queued');
  assert.equal(notify.position, 1);
  assert.equal(notify.afk, false);
  assert.equal(notify.paused, false);

  assert.equal(daemon.handle('{"op":"notify","title":"  "}').error, 'title_required');

  const paused = daemon.handle('{"op":"pause","minutes":30}');
  assert.equal(paused.paused, true);
  assert.match(paused.resume_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.notEqual(pause.resumeAt, null);

  assert.equal(daemon.handle('{"op":"resume"}').paused, false);

  const status = daemon.handle('{"op":"status"}');
  assert.deepEqual(status.queue, ['Auth service deploy']);
  assert.equal(status.daemon_pid, process.pid);
  assert.equal(typeof status.idle_seconds, 'number');
  assert.equal('playing' in status, false);

  assert.equal(daemon.handle('{"op":"clear","title":"auth service DEPLOY"}').result, 'cleared');
  assert.equal(daemon.handle('{"op":"clear","title":"auth service DEPLOY"}').result, 'not_queued');

  assert.equal(daemon.handle('not json').error, 'bad_request');
  assert.equal(daemon.handle('[1,2]').error, 'bad_request');
  assert.equal(daemon.handle(null).error, 'bad_request');
  assert.equal(daemon.handle('{"op":"dance"}').error, 'unknown_op');
  pause.dispose();
});
