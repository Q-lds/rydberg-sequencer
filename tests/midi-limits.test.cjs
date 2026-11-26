const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseMidi, midiLimits } = require('../midi.js');
const { encodeMidi, clips } = require('../midi-examples.js');
const { loadApp } = require('./helpers/app-harness.cjs');

function exampleWithVoices(count) {
  return { title: 'Dense arrangement', beats: 8, tempos: [{ beat: 0, bpm: 180 }],
    notes: Array.from({ length: count }, (_, i) => ({
      pitch: 60, channel: Math.floor(i / 25), start: 0, end: 8 * 480, velocity: 80,
    })) };
}

const file = clip => {
  const bytes = encodeMidi(clip);
  return { name: 'example.mid', size: bytes.byteLength, arrayBuffer: async () => bytes.buffer };
};

test('MIDI import rejects oversized and over-track-limit data at the parser boundary', () => {
  assert.throws(() => parseMidi(new ArrayBuffer(midiLimits.bytes + 1)), /16 MB/);
  const encoded = encodeMidi(clips[0]);
  new DataView(encoded.buffer).setUint16(10, midiLimits.tracks + 1);
  assert.throws(() => parseMidi(encoded.buffer), /track limit/);
});

test('MIDI import rejects excessive overlapping notes and recovers with an ordinary file', async () => {
  const dense = exampleWithVoices(midiLimits.samePitch + 1);
  for (const note of dense.notes) note.channel = 0;
  const app = loadApp();
  app.ui.file.files = [file(dense)];
  await app.ui.file.fire('change');
  assert.match(app.ui.error.textContent, /overlapping note limit/);
  assert.match(app.ui.source.textContent, /Demo phrase/);
  app.ui.file.files = [file(clips[0])];
  await app.ui.file.fire('change');
  assert.equal(app.ui.error.hidden, true);
  assert.match(app.ui.source.textContent, /example.mid/);
});

test('dense but accepted MIDI stays within the per-slot and total audio voice limits', async () => {
  const app = loadApp({ measurementMode: 'fresh', evolution: 'independent', flip: 1000,
    gate: 200, release: 500, loop: true }, { random: () => .3 });
  app.ui.file.files = [file(exampleWithVoices(midiLimits.voicesPerSlot + 4))];
  await app.ui.file.fire('change');
  assert.match(app.ui.source.textContent, /some notes omitted/);
  await app.ui.play.fire('click');
  for (let i = 0; i < 650; i++) {
    app.tick(.01);
    assert.ok(app.voices.filter(voice => voice.end > app.now()).length <= midiLimits.scheduledVoices);
  }
  assert.ok(app.voices.length > midiLimits.scheduledVoices, 'The budget frees slots after voices ended.');
  assert.match(app.ui.error.textContent, /playback reached the voice limit/);
});
