'use strict';

// Decides when the user is at the computer. Idle for less than afkMs: present now. Idle for afkMs or more: away; the
// gate waits until new input comes (idle less than backMs).
//
// clock.idleMs() returns the time since the last keyboard or mouse input. The idle sources for each operating system
// are in platform/*.js.

const { setTimeout: delay } = require('timers/promises');

class PresenceGate {
  constructor(clock, afkMs, backMs, pollMs) {
    this.clock = clock;
    this.afkMs = afkMs;
    this.backMs = backMs;
    this.pollMs = pollMs;
  }

  isAway() {
    return this.clock.idleMs() >= this.afkMs;
  }

  async waitForPresence(signal) {
    if (!this.isAway()) return;
    while (this.clock.idleMs() >= this.backMs) {
      await delay(this.pollMs, undefined, { signal });
    }
  }
}

module.exports = { PresenceGate };
