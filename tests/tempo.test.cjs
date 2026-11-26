const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp } = require('./helpers/app-harness.cjs');
const { clips, encodeMidi } = require('../midi-examples.js');

const defaults = { measurementMode: 'chain', strength: 0, evolution: 'independent', flip: 1000, loop: false };
const close = (actual, expected, tolerance = 1e-9) => assert.ok(
  Math.abs(actual - expected) < tolerance, `Expected ${expected}, got ${actual}`);
function advance(app, until) {
  while (app.now() < until - 1e-10) app.tick(Math.min(0.0125, until - app.now()));
}
async function play(saved = {}, live = false) {
  const app = loadApp({ ...defaults, ...saved }, { random: () => 0 });
  await app.ui[live ? 'live' : 'play'].fire('click');
  return app;
}
async function tempo(app, value) {
  app.ui.tempo.value = value;
  await app.ui.tempo.fire('input');
}
const audible = app => app.voices.filter(voice => voice.end > voice.start);
const data = value => JSON.parse(JSON.stringify(value));

test('tempo defaults to the MIDI rate, remains available during playback, and persists with valid bounds', async () => {
  const app = await play();
  assert.equal(app.ui['tempo-value'].textContent, '1×');
  assert.equal(app.ui.tempo.disabled, false);
  await tempo(app, 75);
  await app.ui.tempo.fire('change');
  const restored = loadApp(app.saved());
  assert.equal(restored.ui.tempo.value, '75');
  assert.equal(restored.ui['tempo-value'].textContent, '0.75×');
  assert.equal(restored.ui.tempo.attributes['aria-valuetext'], '0.75 times the original MIDI tempo');
  assert.equal(loadApp({ tempo: 10 }).ui.tempo.value, '50');
  assert.equal(loadApp({ tempo: 900 }).ui.tempo.value, '200');
  assert.equal(loadApp({ tempo: 'bad' }).ui.tempo.value, '100');
});

test('half and double speed scale onsets and gates, preserve pitch, and keep release in real milliseconds', async () => {
  const original = await play({ gate: 150, release: 200 });
  advance(original, 10);
  for (const rate of [0.5, 2]) {
    const app = await play({ tempo: rate * 100, gate: 150, release: 200 });
    advance(app, 10);
    assert.equal(app.voices.length, original.voices.length);
    app.voices.forEach((voice, i) => {
      const reference = original.voices[i];
      assert.equal(voice.pitch, reference.pitch);
      close(voice.start, 0.12 + (reference.start - 0.12) / rate);
      close(voice.end - voice.start, (reference.end - reference.start - 0.2) / rate + 0.2);
    });
    assert.deepEqual(app.trajectories.at(-1).masks, original.trajectories.at(-1).masks);
    assert.equal(app.ui.play.textContent, 'Play phrase');
  }
});

test('slowing and speeding mid-phrase preserve position, cancel queued notes, and never duplicate audible events', async () => {
  const original = await play({ release: 200 });
  advance(original, 6);
  const app = await play({ release: 200 });
  advance(app, 2);
  const pending = app.voices.filter(voice => voice.start > 2);
  const sounding = app.voices.filter(voice => voice.start <= 2 && voice.end > 2).map(voice => [voice, voice.end]);
  assert.ok(pending.length > 0 && sounding.length > 0);
  const count = app.trajectories.length;
  const frame = app.ui['state-status'].textContent;
  await tempo(app, 50);
  assert.equal(app.ui['state-status'].textContent, frame, 'Musical position must not jump');
  assert.ok(pending.every(voice => voice.oscillator.disconnected));
  pending.forEach(voice => close(voice.end, 2));
  sounding.forEach(([voice, end]) => close(voice.end, end));
  assert.equal(app.trajectories.length, count, 'Tempo must not reroll probes or sound samples');
  advance(app, 3);
  await tempo(app, 200);
  advance(app, 6);
  const actual = audible(app);
  assert.equal(actual.length, original.voices.length);
  original.voices.forEach((reference, i) => {
    const source = reference.start - 0.12;
    const expected = source <= 1.88 ? reference.start : source <= 2.38 ? 2 + (source - 1.88) / 0.5 : 3 + (source - 2.38) / 2;
    close(actual[i].start, expected);
    assert.equal(actual[i].pitch, reference.pitch);
  });
});

test('tempo retimes delayed MIDI onsets inside an already heard readout without replaying its sounding notes', async () => {
  const app = loadApp(defaults, { random: () => 0 });
  const bytes = encodeMidi({ title: 'Delayed onset', beats: 8, tempos: [{ beat: 0, bpm: 120 }], notes: [
    { pitch: 60, velocity: 80, start: 0, end: 3840, channel: 0 },
    { pitch: 60, velocity: 100, start: 2280, end: 2400, channel: 0 },
  ] });
  app.ui.file.files = [{ name: 'offset.mid', size: bytes.length, arrayBuffer: async () => bytes.buffer }];
  await app.ui.file.fire('change');
  await app.ui.play.fire('click');
  advance(app, 2.4);
  const pending = app.voices.find(voice => Math.abs(voice.start - 2.495) < 1e-9);
  const held = app.voices.find(voice => Math.abs(voice.start - 2.37) < 1e-9);
  assert.ok(pending && held);
  const heldEnd = held.end;
  const status = app.ui['state-status'].textContent;
  await tempo(app, 200);
  close(pending.end, 2.4);
  assert.equal(pending.oscillator.disconnected, true);
  close(held.end, heldEnd);
  assert.equal(app.ui['state-status'].textContent, status);
  const replacement = app.voices.find(voice => Math.abs(voice.start - 2.4475) < 1e-9);
  assert.ok(replacement);
  close(replacement.end - replacement.start, 0.125 / 2);
  assert.equal(held.bus.disconnected, false, 'Sounding voices share a bus with the retimed onset');
});

test('live flips use integrated musical position after a tempo change and carry that actual ending', async () => {
  const app = await play({ loop: true, strength: 43, evolution: 'long-range' }, true);
  advance(app, 1.12);
  await tempo(app, 200);
  advance(app, 1.62);
  const before = app.trajectories.at(-1);
  await app.ui['flip-now'].fire('click');
  const flipped = app.trajectories.at(-1);
  close(flipped.flipPoint, 2 / 3.44);
  assert.deepEqual(flipped.probes, before.probes);
  assert.deepEqual(flipped.frames.filter(frame => frame.time < flipped.flipPoint), before.frames.filter(frame => frame.time < flipped.flipPoint));
  advance(app, 2.6);
  assert.equal(app.ui['pass-status'].textContent, 'Pass 2 · quantum state carried');
  assert.equal(app.trajectories.at(-1).initialStates, flipped.finalStates);
  assert.equal(app.trajectories.at(-1).flipPoint, null);
  assert.equal(app.ui['flip-now'].disabled, false);
});

test('live flip availability and inspector timing follow the scaled audio clock', async () => {
  const app = await play({ tempo: 50 }, true);
  advance(app, 0.12 + 0.215 * 2 - 0.01);
  assert.match(app.ui['state-status'].textContent, /readout 1\/17/);
  advance(app, 0.12 + 0.215 * 2 + 0.01);
  assert.match(app.ui['state-status'].textContent, /readout 2\/17/);
  advance(app, 0.12 + 3.44 * 2 - 0.01);
  assert.equal(app.ui['flip-now'].disabled, false);
  advance(app, 0.12 + 3.44 * 2 + 0.01);
  assert.equal(app.ui['flip-now'].disabled, true);
  assert.equal(app.ui['state-kind'].textContent, 'Quantum boundary · no collapse');
});

test('tempo changes during the initial lead-in keep the first readout at its original start time', async () => {
  const app = await play();
  advance(app, 0.05);
  await tempo(app, 50);
  advance(app, 0.119);
  assert.equal(app.ui['state-status'].textContent, 'Ready · press Play to watch the state');
  advance(app, 0.121);
  assert.match(app.ui['state-status'].textContent, /readout 1\/17/);
  advance(app, 0.551);
  assert.match(app.ui['state-status'].textContent, /readout 2\/17/);
});

test('every Hamiltonian preserves the same weak and quantum-chain trajectories through live tempo changes', async () => {
  for (const evolution of ['resonant', 'detuned', 'staggered', 'independent', 'long-range']) {
    for (const measurementMode of ['weak', 'chain']) {
      const options = { evolution, measurementMode, loop: true, strength: 43, flip: 310 };
      const original = await play(options);
      const changed = await play(options);
      advance(original, 4.1);
      advance(changed, 1.5);
      await tempo(changed, 200);
      advance(changed, 2.86);
      assert.equal(changed.builds.length, original.builds.length);
      assert.equal(changed.trajectories.length, original.trajectories.length);
      changed.trajectories.forEach((trajectory, i) => {
        assert.deepEqual(data(trajectory), data(original.trajectories[i]));
      });
      assert.equal(changed.ui.error.hidden, true);
    }
  }
});

test('fresh-shot audio and dephasing samples follow the same draws at either speed', async () => {
  const original = await play({ measurementMode: 'fresh', dephase: true, evolution: 'detuned', flip: 310 });
  const fast = await play({ measurementMode: 'fresh', dephase: true, evolution: 'detuned', flip: 310, tempo: 200 });
  advance(original, 5);
  advance(fast, 3);
  assert.deepEqual(fast.voices.map(voice => voice.pitch), original.voices.map(voice => voice.pitch));
  fast.voices.forEach((voice, i) => close(voice.start, 0.12 + (original.voices[i].start - 0.12) / 2));
  assert.equal(fast.ui.play.textContent, 'Play phrase');
});

test('MIDI tempo changes retain their relative timing when playback speed is scaled', async () => {
  const clip = clips.find(clip => clip.id === 'tidal-bloom');
  const apps = [];
  for (const rate of [1, 0.5, 2]) {
    const app = loadApp({ ...defaults, tempo: rate * 100, release: 100 }, { random: () => 0 });
    await app.change('example', clip.id);
    await app.ui['load-example'].fire('click');
    await app.ui.play.fire('click');
    advance(app, 18);
    apps.push(app);
  }
  const original = apps[0];
  assert.ok(original.voices.length > 0);
  [0.5, 2].forEach((rate, i) => {
    const app = apps[i + 1];
    assert.equal(app.voices.length, original.voices.length);
    app.voices.forEach((voice, j) => {
      close(voice.start, 0.12 + (original.voices[j].start - 0.12) / rate);
      close(voice.end - voice.start, (original.voices[j].end - original.voices[j].start - 0.1) / rate + 0.1);
    });
  });
});

test('tempo changes while a one-shot ending fades preserve the already sounding gate and release', async () => {
  const app = await play({ gate: 200, release: 500 });
  advance(app, 4.2);
  const sounding = app.voices.filter(voice => voice.end > 4.2);
  assert.ok(sounding.length > 0);
  const ends = sounding.map(voice => voice.end);
  await tempo(app, 50);
  assert.deepEqual(sounding.map(voice => voice.end), ends);
  const end = Math.max(...ends);
  advance(app, end - 0.001);
  assert.equal(app.ui.play.textContent, 'Stop');
  advance(app, end + 0.001);
  assert.equal(app.ui.play.textContent, 'Play phrase');
});

test('rapid tempo changes and a delayed timer retain one state carry and allow Stop to cancel all sound', async () => {
  const app = await play({ loop: true, release: 500 });
  advance(app, 2);
  const trajectory = app.trajectories.at(-1);
  for (const value of [50, 200, 75, 150, 100, 50]) await tempo(app, value);
  assert.equal(app.trajectories.at(-1), trajectory);
  app.tick(20);
  assert.equal(app.ui['pass-status'].textContent, 'Pass 2 · quantum state carried');
  assert.equal(app.trajectories.at(-1).initialStates, trajectory.finalStates);
  const master = app.audioNodes.find(node => node.connections.some(destination => destination.kind === 'destination'));
  await app.ui.play.fire('click');
  assert.equal(master.disconnected, true);
  assert.equal(app.ui.play.textContent, 'Play phrase');
});
