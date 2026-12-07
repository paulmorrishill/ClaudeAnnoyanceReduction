'use strict';

// The pause switch. While paused, the play loop plays nothing and the notices stay in the queue. On resume the queue
// plays in order. The state, with the end time of a timed pause, is saved to a file, so a new daemon keeps the pause.

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { abortError } = require('./queue');

function load(stateFile) {
  if (!stateFile) return null;
  try {
    const value = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

class PauseSwitch extends EventEmitter {
  /**
   * @param {string|null} stateFile The file that keeps the state, or null for no file.
   * @param {{ now?: () => number }} [options]
   */
  constructor(stateFile, options = {}) {
    super();
    this.stateFile = stateFile;
    this.now = options.now || (() => Date.now());
    this.paused = false;
    this.resumeAt = null; // Epoch milliseconds when a timed pause ends, or null.
    this.timer = null;
    this._newGate();

    const saved = load(stateFile);
    if (saved && saved.paused === true) {
      const at = typeof saved.resume_at === 'string' ? Date.parse(saved.resume_at) : NaN;
      if (Number.isFinite(at)) {
        // A timed pause continues to its saved end. An end time in the past means the pause is over.
        if (at > this.now()) {
          this.paused = true;
          this._schedule(at);
        }
      } else {
        this.paused = true;
      }
    }
    if (!this.paused) this._openGate();
  }

  get isPaused() {
    return this.paused;
  }

  /** Pauses with no end (true) or resumes (false). Cancels a timed pause. */
  set(paused) {
    this._cancelTimer();
    const changed = this.paused !== paused || this.resumeAt !== null;
    this.resumeAt = null;
    if (this.paused !== paused) {
      this.paused = paused;
      if (paused) this._newGate();
      else this._openGate();
    }
    if (!changed) return;
    this._save();
    this.emit('changed');
  }

  /** Pauses now and resumes by itself after the time given. */
  pauseFor(ms) {
    this.set(true);
    this._schedule(this.now() + ms);
    this._save();
    this.emit('changed');
  }

  /** Resolves when the switch is not paused. */
  waitUntilResumed(signal) {
    const gate = this.gate;
    if (!signal) return gate;
    if (signal.aborted) return Promise.reject(abortError(signal));
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(abortError(signal));
      signal.addEventListener('abort', onAbort, { once: true });
      gate.then(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      });
    });
  }

  /** Stops the timer of a timed pause. The saved state does not change. */
  dispose() {
    this._cancelTimer();
  }

  _schedule(at) {
    this._cancelTimer();
    this.resumeAt = at;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.set(false);
    }, Math.max(0, at - this.now()));
  }

  _cancelTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  _newGate() {
    this.gate = new Promise((resolve) => {
      this.openGate = resolve;
    });
  }

  _openGate() {
    this.openGate();
  }

  _save() {
    if (!this.stateFile) return;
    const state = {
      paused: this.paused,
      resume_at: this.resumeAt === null ? null : new Date(this.resumeAt).toISOString(),
    };
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      fs.writeFileSync(this.stateFile, JSON.stringify(state));
    } catch {
      // The state file is best effort.
    }
  }
}

module.exports = { PauseSwitch };
