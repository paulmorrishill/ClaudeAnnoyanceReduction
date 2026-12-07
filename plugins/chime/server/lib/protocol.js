'use strict';

// One request line from a client to the daemon: { op, title?, minutes? }. op is notify, clear, pause, resume or status.
// One answer line from the daemon: { ok, result?, position?, daemon_pid?, idle_seconds?, afk?, paused?, resume_at?,
// queue?, playing?, idle_source?, speech?, notification?, error? }. Fields with no value are left out.

const MAX_TITLE_LENGTH = 80;

/** Cleans a title: no control characters, one space between words, at most 80 characters. Returns null when empty. */
function cleanTitle(title) {
  if (typeof title !== 'string') return null;
  const clean = title
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .split(' ')
    .filter(Boolean)
    .join(' ');
  if (!clean) return null;
  return clean.length <= MAX_TITLE_LENGTH ? clean : clean.slice(0, MAX_TITLE_LENGTH).trimEnd();
}

/** Removes the fields that are null or undefined. */
function compact(response) {
  const out = {};
  for (const [key, value] of Object.entries(response)) {
    if (value !== null && value !== undefined) out[key] = value;
  }
  return out;
}

module.exports = { MAX_TITLE_LENGTH, cleanTitle, compact };
