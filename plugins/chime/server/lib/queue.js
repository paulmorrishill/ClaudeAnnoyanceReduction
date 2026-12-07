'use strict';

// The first-in first-out queue of chats that wait. One title is in the queue once only: a second notice with the same
// title, before the first one starts to play, keeps the first place.
//
// Each queued notice holds one signal. next() takes a signal, then the first notice that the play loop did not take.
// A clear of a notice that the play loop did not take also takes back its signal, so next() does not wake for nothing.

const { EventEmitter } = require('events');

function same(a, b) {
  return a.toUpperCase() === b.toUpperCase();
}

function abortError(signal) {
  if (signal && signal.reason instanceof Error) return signal.reason;
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

class NotificationQueue extends EventEmitter {
  constructor() {
    super();
    this.items = [];
    this.signals = 0;
    this.waiters = [];
  }

  /** Returns { outcome: 'queued' | 'already_queued', position }. */
  enqueue(title, now = Date.now()) {
    const waiting = this.items.filter((i) => !i.started);
    const index = waiting.findIndex((i) => same(i.title, title));
    if (index >= 0) return { outcome: 'already_queued', position: index + 1 };
    this.items.push({ title, queuedAt: now, taken: false, started: false });
    this._release();
    this.emit('changed');
    return { outcome: 'queued', position: waiting.length + 1 };
  }

  /** Removes the notices with this title that did not start. Returns the count removed. */
  clear(title) {
    return this._removeWhere((i) => same(i.title, title));
  }

  /** Removes every notice that did not start. Returns the count removed. */
  clearAll() {
    return this._removeWhere(() => true);
  }

  /** Waits for a notice, marks it taken and returns it. The notice stays in the queue until complete(). */
  async next(signal) {
    for (;;) {
      await this._wait(signal);
      const notice = this.items.find((i) => !i.taken);
      if (notice) {
        notice.taken = true;
        return notice;
      }
    }
  }

  /** Marks the notice as playing. Returns false when someone cleared it while the play loop waited. */
  tryStart(notice) {
    if (!this.items.includes(notice)) return false;
    notice.started = true;
    this.emit('changed');
    return true;
  }

  complete(notice) {
    const index = this.items.indexOf(notice);
    if (index < 0) return;
    this.items.splice(index, 1);
    this.emit('changed');
  }

  /** The titles that wait, in play order. The notice that plays now is not in the list. */
  snapshot() {
    return this.items.filter((i) => !i.started).map((i) => i.title);
  }

  playing() {
    const notice = this.items.find((i) => i.started);
    return notice ? notice.title : null;
  }

  _release() {
    const waiter = this.waiters.shift();
    if (waiter) waiter.wake();
    else this.signals++;
  }

  _takeSignal() {
    if (this.signals === 0) return false;
    this.signals--;
    return true;
  }

  _wait(signal) {
    if (signal && signal.aborted) return Promise.reject(abortError(signal));
    if (this._takeSignal()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(abortError(signal));
      };
      const waiter = {
        wake: () => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve();
        },
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(waiter);
    });
  }

  _removeWhere(match) {
    const gone = this.items.filter((i) => !i.started && match(i));
    for (const notice of gone) {
      this.items.splice(this.items.indexOf(notice), 1);
      // A notice that the play loop did not take still holds one signal: take it back.
      if (!notice.taken) this._takeSignal();
    }
    if (gone.length > 0) this.emit('changed');
    return gone.length;
  }
}

module.exports = { NotificationQueue, abortError };
