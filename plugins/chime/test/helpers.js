'use strict';

const { setTimeout: delay } = require('timers/promises');
const { NotificationQueue } = require('../server/lib/queue');
const { PauseSwitch } = require('../server/lib/pause');
const { PresenceGate } = require('../server/lib/presence');
const { ChimeDaemon } = require('../server/lib/core');

class FakeIdleClock {
  constructor(ms) {
    this.ms = ms;
  }

  idleMs() {
    return this.ms;
  }
}

class RecordingAnnouncer {
  constructor() {
    this.events = [];
  }

  async chime() {
    this.events.push('chime');
  }

  async speak(text) {
    this.events.push(text);
  }
}

function build() {
  const settings = { gapMs: 0, maxAgeMs: 480 * 60000, notify: false };
  const queue = new NotificationQueue();
  const pause = new PauseSwitch(null);
  const clock = new FakeIdleClock(1000);
  const gate = new PresenceGate(clock, 120000, 2000, 10);
  const announcer = new RecordingAnnouncer();
  const daemon = new ChimeDaemon({ settings, queue, pause, gate, announcer, clock });
  return { daemon, queue, pause, announcer, clock };
}

async function waitFor(condition, ms = 3000) {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('The condition did not become true.');
    await delay(10);
  }
}

/** Resolves true when the promise settles within ms, else false. */
async function settlesWithin(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const done = promise.then(
    () => true,
    () => true,
  );
  const result = await Promise.race([done, timeout]);
  clearTimeout(timer);
  return result;
}

module.exports = { FakeIdleClock, RecordingAnnouncer, build, waitFor, settlesWithin };
