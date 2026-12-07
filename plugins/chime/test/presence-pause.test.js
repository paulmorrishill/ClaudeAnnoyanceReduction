'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { setTimeout: delay } = require('timers/promises');
const { PresenceGate } = require('../server/lib/presence');
const { PauseSwitch } = require('../server/lib/pause');
const { FakeIdleClock, settlesWithin } = require('./helpers');

function tempStateFile() {
  return path.join(os.tmpdir(), `chime-state-${process.pid}-${Math.random().toString(16).slice(2)}.json`);
}

test('the gate passes at once when the user is active', async () => {
  const gate = new PresenceGate(new FakeIdleClock(10000), 120000, 2000, 10);
  assert.equal(await settlesWithin(gate.waitForPresence(), 1000), true);
});

test('the gate waits while the user is away and opens on new input', async () => {
  const clock = new FakeIdleClock(5 * 60000);
  const gate = new PresenceGate(clock, 120000, 2000, 10);
  const wait = gate.waitForPresence();
  assert.equal(await settlesWithin(wait, 100), false);

  clock.ms = 300;
  assert.equal(await settlesWithin(wait, 1000), true);
});

test('pause holds the wait and resume releases it', async () => {
  const pause = new PauseSwitch(null);
  pause.set(true);
  const wait = pause.waitUntilResumed();
  assert.equal(await settlesWithin(wait, 50), false);

  pause.set(false);
  assert.equal(await settlesWithin(wait, 1000), true);
});

test('a timed pause resumes by itself', async () => {
  const pause = new PauseSwitch(null);
  pause.pauseFor(100);
  assert.equal(pause.isPaused, true);
  assert.notEqual(pause.resumeAt, null);
  assert.equal(await settlesWithin(pause.waitUntilResumed(), 2000), true);
  assert.equal(pause.isPaused, false);
  assert.equal(pause.resumeAt, null);
});

test('the pause state survives a new switch', () => {
  const file = tempStateFile();
  try {
    new PauseSwitch(file).set(true);
    assert.equal(new PauseSwitch(file).isPaused, true);
    new PauseSwitch(file).set(false);
    assert.equal(new PauseSwitch(file).isPaused, false);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('the end time of a timed pause survives a new switch', async () => {
  const file = tempStateFile();
  try {
    const first = new PauseSwitch(file);
    first.pauseFor(60000);
    const at = first.resumeAt;
    first.dispose();

    const second = new PauseSwitch(file);
    assert.equal(second.isPaused, true);
    assert.equal(second.resumeAt, at);
    second.dispose();

    // An end time in the past means the pause is over.
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    saved.resume_at = new Date(Date.now() - 1000).toISOString();
    fs.writeFileSync(file, JSON.stringify(saved));
    assert.equal(new PauseSwitch(file).isPaused, false);

    // A restored timed pause still resumes by itself.
    saved.resume_at = new Date(Date.now() + 100).toISOString();
    fs.writeFileSync(file, JSON.stringify(saved));
    const third = new PauseSwitch(file);
    assert.equal(third.isPaused, true);
    await delay(300);
    assert.equal(third.isPaused, false);
  } finally {
    fs.rmSync(file, { force: true });
  }
});
