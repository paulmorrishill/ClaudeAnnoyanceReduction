'use strict';

// The play loop and the request handler of the daemon. No sockets, sounds or tray here, so the tests can run it with
// a fake idle clock and a recording announcer.

const { setTimeout: delay } = require('timers/promises');
const { cleanTitle, compact } = require('./protocol');

function localTime(ms) {
  const d = new Date(ms);
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

class ChimeDaemon {
  /**
   * @param {object} deps
   * @param {object} deps.settings From settings.fromEnvironment(). Uses gapMs, maxAgeMs and notify.
   * @param {import('./queue').NotificationQueue} deps.queue
   * @param {import('./pause').PauseSwitch} deps.pause
   * @param {import('./presence').PresenceGate} deps.gate
   * @param {{ chime(): Promise<void>, speak(text: string): Promise<void>, notify?(text: string): Promise<void> }} deps.announcer
   * @param {{ idleMs(): number }} deps.clock
   * @param {(line: string) => void} [deps.log]
   * @param {object} [deps.info] Extra status fields, for example { idle_source, speech, notification }.
   */
  constructor({ settings, queue, pause, gate, announcer, clock, log, info }) {
    this.settings = settings;
    this.queue = queue;
    this.pause = pause;
    this.gate = gate;
    this.announcer = announcer;
    this.clock = clock;
    this.log = log || (() => {});
    this.info = info || {};
  }

  /** Plays the notices one at a time until the signal aborts. Rejects with an AbortError at the end. */
  async playLoop(signal) {
    for (;;) {
      const notice = await this.queue.next(signal);

      // Wait for both: not paused, and the user at the computer. A pause that starts during the presence wait sends
      // the loop back to the pause wait.
      do {
        await this.pause.waitUntilResumed(signal);
        await this.gate.waitForPresence(signal);
      } while (this.pause.isPaused);

      if (Date.now() - notice.queuedAt > this.settings.maxAgeMs) {
        this.log(`dropped (older than ${this.settings.maxAgeMs / 60000} minutes) '${notice.title}'`);
        this.queue.complete(notice);
        continue;
      }

      if (!this.queue.tryStart(notice)) continue; // Cleared while it waited.
      const text = `${notice.title} waiting`;
      try {
        if (this.settings.notify && this.announcer.notify) {
          await this.announcer.notify(text).catch((e) => this.log(`notification failed: ${e.message}`));
        }
        await this.announcer.chime();
        await this.announcer.speak(text);
        this.log(`played '${notice.title}'`);
      } catch (e) {
        this.log(`play failed '${notice.title}': ${e && e.message}`);
      } finally {
        this.queue.complete(notice);
      }

      if (this.settings.gapMs > 0) await delay(this.settings.gapMs, undefined, { signal });
    }
  }

  /** Answers one request line. Never throws. */
  handle(line) {
    let request = null;
    try {
      request = typeof line === 'string' ? JSON.parse(line) : null;
    } catch {
      request = null;
    }
    if (!request || typeof request !== 'object' || Array.isArray(request)) return { ok: false, error: 'bad_request' };

    switch (request.op) {
      case 'notify': {
        const title = cleanTitle(request.title);
        if (!title) return { ok: false, error: 'title_required' };
        const result = this.queue.enqueue(title, Date.now());
        this.log(`${result.outcome === 'queued' ? 'queued' : 'already queued'} '${title}' position=${result.position}`);
        return {
          ok: true,
          result: result.outcome,
          position: result.position,
          afk: this.gate.isAway(),
          paused: this.pause.isPaused,
        };
      }
      case 'clear': {
        const title = cleanTitle(request.title);
        if (!title) return { ok: false, error: 'title_required' };
        const removed = this.queue.clear(title);
        return { ok: true, result: removed > 0 ? 'cleared' : 'not_queued' };
      }
      case 'pause': {
        const minutes = request.minutes;
        if (typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0) {
          this.pause.pauseFor(Math.min(minutes, 1440) * 60000);
        } else {
          this.pause.set(true);
        }
        this.log(`paused minutes=${typeof minutes === 'number' ? minutes : 'none'}`);
        return this.status('paused');
      }
      case 'resume':
        this.pause.set(false);
        this.log('resumed');
        return this.status('resumed');
      case 'status':
        return this.status('status');
      default:
        return { ok: false, error: 'unknown_op' };
    }
  }

  status(result) {
    return compact({
      ok: true,
      result,
      daemon_pid: process.pid,
      idle_seconds: Math.round(this.clock.idleMs() / 100) / 10,
      afk: this.gate.isAway(),
      paused: this.pause.isPaused,
      resume_at: this.pause.resumeAt === null ? null : localTime(this.pause.resumeAt),
      queue: this.queue.snapshot(),
      playing: this.queue.playing(),
      ...this.info,
    });
  }
}

module.exports = { ChimeDaemon, localTime };
