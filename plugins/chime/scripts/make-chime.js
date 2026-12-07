#!/usr/bin/env node
'use strict';

// Writes assets/chime.wav: a two-note rising bell (E5 then B5), 22050 Hz, mono, 16-bit PCM.
// Run it once when the sound changes, then commit the file. The plugin plays the committed file.

const fs = require('fs');
const path = require('path');

function buildChime() {
  const rate = 22050;
  const notes = [
    { hz: 659.25, start: 0.0, length: 0.55 }, // E5
    { hz: 987.77, start: 0.16, length: 0.75 }, // B5
  ];
  const total = Math.floor(rate * Math.max(...notes.map((n) => n.start + n.length)));
  const samples = new Float64Array(total);
  for (const { hz, start, length } of notes) {
    const first = Math.floor(start * rate);
    const count = Math.floor(length * rate);
    for (let i = 0; i < count && first + i < total; i++) {
      const t = i / rate;
      const attack = Math.min(1, t / 0.008);
      const decay = Math.exp(-t * 6);
      const tone = Math.sin(2 * Math.PI * hz * t) + 0.35 * Math.sin(2 * Math.PI * hz * 2 * t);
      samples[first + i] += 0.28 * attack * decay * tone;
    }
  }

  const dataBytes = total * 2;
  const out = Buffer.alloc(44 + dataBytes);
  out.write('RIFF', 0, 'ascii');
  out.writeInt32LE(36 + dataBytes, 4);
  out.write('WAVE', 8, 'ascii');
  out.write('fmt ', 12, 'ascii');
  out.writeInt32LE(16, 16);
  out.writeInt16LE(1, 20); // PCM
  out.writeInt16LE(1, 22); // mono
  out.writeInt32LE(rate, 24);
  out.writeInt32LE(rate * 2, 28);
  out.writeInt16LE(2, 32);
  out.writeInt16LE(16, 34);
  out.write('data', 36, 'ascii');
  out.writeInt32LE(dataBytes, 40);
  for (let i = 0; i < total; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return out;
}

if (require.main === module) {
  const file = path.join(__dirname, '..', 'assets', 'chime.wav');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buildChime());
  process.stdout.write(`wrote ${file}\n`);
}

module.exports = { buildChime };
