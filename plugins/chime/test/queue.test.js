'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { NotificationQueue } = require('../server/lib/queue');
const { cleanTitle } = require('../server/lib/protocol');

// AbortSignal.timeout() uses an unref'd timer, so the test runner can end before it fires. This timer keeps the
// event loop alive.
function timeoutSignal(ms) {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

test('enqueue of the same title twice keeps the first place (case-insensitive)', () => {
  const queue = new NotificationQueue();
  assert.deepEqual(queue.enqueue('Auth service deploy'), { outcome: 'queued', position: 1 });
  assert.deepEqual(queue.enqueue('Invoice fix'), { outcome: 'queued', position: 2 });
  assert.deepEqual(queue.enqueue('auth SERVICE deploy'), { outcome: 'already_queued', position: 1 });
  assert.deepEqual(queue.snapshot(), ['Auth service deploy', 'Invoice fix']);
});

test('clear of a taken notice does not lose the signal of the next notice', async () => {
  const queue = new NotificationQueue();
  queue.enqueue('One');
  queue.enqueue('Two');

  const first = await queue.next();
  assert.equal(first.title, 'One');
  assert.equal(queue.clear('One'), 1);
  assert.equal(queue.tryStart(first), false);

  const second = await queue.next(timeoutSignal(2000));
  assert.equal(second.title, 'Two');
});

test('clear of a queued notice takes back its signal', async () => {
  const queue = new NotificationQueue();
  queue.enqueue('One');
  queue.clear('One');
  await assert.rejects(queue.next(timeoutSignal(200)), (e) => e.name === 'AbortError');
});

test('a title that plays now can queue again', async () => {
  const queue = new NotificationQueue();
  queue.enqueue('One');
  const notice = await queue.next();
  assert.equal(queue.tryStart(notice), true);
  assert.equal(queue.enqueue('One').outcome, 'queued');
  assert.equal(queue.playing(), 'One');
  assert.deepEqual(queue.snapshot(), ['One']);
});

for (const [input, expected] of [
  ['  Auth \n service\tdeploy ', 'Auth service deploy'],
  ['   ', null],
  [null, null],
  [42, null],
  ['x'.repeat(100), 'x'.repeat(80)],
]) {
  test(`cleanTitle(${JSON.stringify(input)}) is ${JSON.stringify(expected)}`, () => {
    assert.equal(cleanTitle(input), expected);
  });
}
