const assert = require('node:assert/strict');
const { test } = require('node:test');
const { encodeWave, renderWave, sizeFor } = require('../audio-export.js');

test('WAV export size includes a stereo 16-bit frame at 44.1 kHz and a 44-byte header', () => {
  assert.deepEqual([60, 300, 600].map(sizeFor), [10584044, 52920044, 105840044]);
});

test('offline export streams the same WAV to a writer and stops writing when canceled', async t => {
  globalThis.OfflineAudioContext = class {
    constructor(_channels, length) { this.length = length; this.destination = {}; }
    createGain() { return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }; }
    async startRendering() {
      return { length: this.length, getChannelData: () => new Float32Array(this.length) };
    }
  };
  globalThis.RydbergSynthesis = {
    createOutput: () => ({ disconnect() {} }), createRetrigger: () => ({}),
  };
  t.after(() => {
    delete globalThis.OfflineAudioContext;
    delete globalThis.RydbergSynthesis;
  });
  const options = { seconds: .1, slots: [][Symbol.iterator]() };
  const blocks = [];
  const writer = { async write(block) { blocks.push(block); } };
  assert.equal(await renderWave({ ...options, writer }, () => {}), null);
  assert.equal(new Blob(blocks).size, sizeFor(options.seconds));
  assert.deepEqual(await new Blob(blocks).arrayBuffer(), await (await renderWave(options, () => {})).arrayBuffer());

  const controller = new AbortController();
  let writes = 0;
  await assert.rejects(renderWave({ ...options, signal: controller.signal, writer: {
    async write() { writes++; controller.abort(); },
  } }, () => {}), { name: 'AbortError' });
  assert.equal(writes, 1);
});

test('the WAV writer clips and interleaves stereo PCM across encoding blocks', async () => {
  const length = 65537;
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  left[0] = -1.2;
  right[0] = 1.2;
  left[length - 1] = .5;
  right[length - 1] = -.5;

  const blob = encodeWave({ length, getChannelData: index => [left, right][index] });
  assert.equal(blob.type, 'audio/wav');
  const wave = Buffer.from(await blob.arrayBuffer());
  assert.equal(wave.length, 44 + length * 4);
  assert.equal(wave.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wave.readUInt32LE(4), wave.length - 8);
  assert.equal(wave.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(wave.readUInt32LE(16), 16);
  assert.equal(wave.readUInt16LE(20), 1);
  assert.equal(wave.readUInt16LE(22), 2);
  assert.equal(wave.readUInt32LE(24), 44100);
  assert.equal(wave.readUInt32LE(28), 176400);
  assert.equal(wave.readUInt16LE(32), 4);
  assert.equal(wave.readUInt16LE(34), 16);
  assert.equal(wave.toString('ascii', 36, 40), 'data');
  assert.equal(wave.readUInt32LE(40), length * 4);
  assert.deepEqual([44, 46, 48, wave.length - 4, wave.length - 2].map(offset => wave.readInt16LE(offset)),
    [-32768, 32767, 0, 16384, -16384]);
});
