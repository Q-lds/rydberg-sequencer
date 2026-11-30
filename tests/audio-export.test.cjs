const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const { createCapture, encodeWave, renderWave, sizeFor } = require('../audio-export.js');
const captureScript = readFileSync(require.resolve('../audio-export.js'), 'utf8');

test('WAV export size includes a stereo 16-bit frame at 44.1 kHz and a 44-byte header', () => {
  assert.deepEqual([60, 300, 600].map(sizeFor), [10584044, 52920044, 105840044]);
});

function worklet(port, processorOptions) {
  let Processor;
  const scope = vm.createContext({
    AudioWorkletProcessor: class { constructor() { this.port = port; } },
    registerProcessor(_name, capture) { Processor = capture; },
    currentFrame: 0,
  });
  vm.runInContext(captureScript, scope);
  const capture = new Processor({ processorOptions });
  return (frame, input, output) => {
    scope.currentFrame = frame;
    return capture.process([input], [output]);
  };
}

function mockAudio(t, left, right, start = 384) {
  globalThis.AudioWorkletNode = class {
    constructor(audio, _name, { processorOptions }) {
      let delivered;
      const port = {
        postMessage: data => {
          delivered = true;
          this.port.onmessage({ data });
        },
      };
      this.port = {
        postMessage: data => {
          port.onmessage({ data });
          if (data.buffer) audio.render();
        },
        close() {},
      };
      const process = worklet(port, processorOptions);
      const quantum = 128;
      const silence = [new Float32Array(quantum)];
      audio.render = () => {
        delivered = false;
        while (!delivered) {
          const frame = Math.round(audio.currentTime * audio.sampleRate);
          const offset = frame - processorOptions.start;
          const input = offset < 0 ? [] : [left.subarray(offset, offset + quantum), right.subarray(offset, offset + quantum)];
          process(frame, input, silence);
          audio.currentTime += quantum / audio.sampleRate;
          assert.ok(frame < processorOptions.start + processorOptions.frames, 'capturing must always advance');
        }
      };
    }
    connect() {}
  };
  globalThis.AudioContext = class {
    constructor({ sampleRate }) {
      this.sampleRate = sampleRate;
      this.currentTime = start / sampleRate;
      this.destination = {};
    }
    get audioWorklet() { return { async addModule() {} }; }
    createGain() { return { connect: destination => destination, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }; }
    async resume() { this.render?.(); }
    async suspend() {}
    async close() { this.closed = true; }
  };
  globalThis.RydbergSynthesis = { createOutput: () => ({}), createRetrigger: () => ({}) };
  t.after(() => {
    delete globalThis.AudioContext;
    delete globalThis.AudioWorkletNode;
    delete globalThis.RydbergSynthesis;
  });
}

test('WAV capture writes bounded stereo blocks from one graph, including the partial final block', async t => {
  const length = 3 * 32768 + 17;
  const left = Float32Array.from({ length }, (_, i) => Math.sin(i / 54));
  const right = Float32Array.from({ length }, (_, i) => Math.cos(i / 93));
  mockAudio(t, left, right);
  const options = { seconds: length / 44100, slots: [][Symbol.iterator]() };
  const blocks = [];
  const writer = { async write(block) { blocks.push(block); } };
  const capture = createCapture();
  const progress = [];
  assert.equal(await renderWave({ ...options, writer, capture }, value => progress.push(value)), null);
  assert.deepEqual(blocks.map(block => block.byteLength), [44, 131072, 131072, 131072, 68]);
  assert.deepEqual(progress, [32768 / length, 65536 / length, 98304 / length, 1]);
  assert.equal(capture.audio.closed, true);
  const expected = encodeWave({ length, getChannelData: index => [left, right][index] });
  assert.deepEqual(await new Blob(blocks).arrayBuffer(), await expected.arrayBuffer());
  assert.deepEqual(await (await renderWave(options, () => {})).arrayBuffer(), await expected.arrayBuffer());
});

test('canceling an in-flight WAV export closes the audio graph and stops further writes', async t => {
  const length = 40000;
  const silence = new Float32Array(length);
  mockAudio(t, silence, silence);
  const controller = new AbortController();
  const capture = createCapture();
  let writes = 0;
  const writer = { async write() {
    if (++writes === 2) controller.abort();
  } };
  await assert.rejects(renderWave({ seconds: length / 44100, slots: [][Symbol.iterator](),
    signal: controller.signal, writer, capture }, () => {}), { name: 'AbortError' });
  assert.equal(writes, 2);
  assert.equal(capture.audio.closed, true);
});

test('the capture processor refuses to record samples beyond the scheduled score', () => {
  const messages = [];
  const process = worklet({ postMessage: data => messages.push(data) },
    { start: 0, frames: 300, blockFrames: 128, queuedThrough: 128 });
  const silent = [new Float32Array(128)];
  assert.equal(process(0, [], silent), true);
  assert.equal(messages[0].frames, 128);
  assert.equal(process(128, [], silent), false);
  assert.match(messages[1].error, /fell behind/);
});

test('WAV capture keeps sample order across a repeated worklet clock reading', () => {
  const messages = [];
  const process = worklet({ postMessage: data => messages.push(data) },
    { start: 0, frames: 6, blockFrames: 8, queuedThrough: 6 });
  const silent = [new Float32Array(2)];
  process(0, [Float32Array.of(1, 2)], silent);
  process(0, [Float32Array.of(3, 4)], silent);
  assert.equal(process(4, [Float32Array.of(5, 6)], silent), false);
  assert.equal(messages.length, 1);
  assert.deepEqual(Array.from(new Float32Array(messages[0].buffer).subarray(0, 6)), [1, 2, 3, 4, 5, 6]);
});

test('an offset audio clock preserves oscillator onset rounding', async t => {
  const origin = 4096;
  const time = 5 * .16 + .03;
  const frame = Math.round(time * 44100);
  assert.notEqual((time * 44100 > frame), ((time + origin / 44100) * 44100 > frame + origin));
  const silence = new Float32Array(44100);
  mockAudio(t, silence, silence, origin);
  const starts = [];
  globalThis.RydbergSynthesis.createRetrigger = () => ({ queue: (_output, notes) => starts.push(...notes.map(note => note.start)) });
  const slots = [{ time, voices: [{ time, duration: .09 }] }][Symbol.iterator]();
  await renderWave({ seconds: 1, slots, settings: { gate: 1, release: 0 } }, () => {});
  assert.equal(starts.length, 1);
  assert.equal(starts[0] * 44100 > origin + frame, time * 44100 > frame);
});

test('WAV export connects Bell measurements to note onsets for both articulations', async t => {
  const silence = new Float32Array(44100);
  mockAudio(t, silence, silence, 0);
  globalThis.RydbergSynthesis.createRetrigger = (_audio, _effects, onset) => ({
    queue: (_output, notes) => notes.forEach(note => onset(note.start)),
  });
  globalThis.RydbergSynthesis.createSustain = (_audio, _output, _effects, onset) => ({
    prune() {},
    queue: (_time, _until, notes) => notes.forEach(note => onset(note.start)),
  });
  for (const sustain of [false, true]) {
    const starts = [];
    const slots = [{ time: 0, voices: [] }, { time: .2, voices: [
      { time: .2, duration: .1 }, { time: .2, duration: .1 }, { time: .37, duration: .1 },
    ] }, { time: .7, voices: [] }][Symbol.iterator]();
    await renderWave({ seconds: 1, slots, sustain, settings: { gate: 1, release: 0 },
      waveform: { onset: time => starts.push(time) } }, () => {});
    assert.deepEqual(starts, [.2, .2, .37]);
  }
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
