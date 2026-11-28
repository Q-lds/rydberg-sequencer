const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp } = require('./helpers/app-harness.cjs');

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `Expected ${expected}, got ${actual}`);
const sound = (settings = {}) => loadApp({ measurementMode: 'chain', strength: 0, evolution: 'independent', flip: 1000,
  loop: false, ...settings }, { random: () => .3 });
const autonomous = (synthesis = {}, settings = {}) => sound({ autonomous: true, autonomousPitches: [60],
  initialConfiguration: '1', omegaT: 6, synthesis, ...settings });
const advance = (app, until) => {
  while (app.now() < until - 1e-10) app.tick(Math.min(.01, until - app.now()));
};
const nodeFor = (app, kind) => app.audioNodes.find(node => node.kind === kind);
async function slide(app, name, value) {
  app.ui[name].value = value;
  await app.ui[name].fire('input');
  await app.ui[name].fire('change');
}

test('the envelope holds at its peak and fits a long attack and a short fade inside a zero-release gate', async () => {
  const normal = autonomous({ attack: 25, waveform: 'sawtooth' });
  const short = autonomous({ attack: 250 }, { gate: 10 });
  for (const app of [normal, short]) {
    await app.ui.play.fire('click');
    advance(app, 1.2);
    const voice = app.voices[0];
    const [on, peak, ...tail] = voice.envelope.gain.events;
    assert.deepEqual(on, { type: 'set', value: 0, time: voice.start });
    const hold = tail.length > 1 ? tail[0] : peak;
    close(hold.time, voice.end - .005);
    assert.equal(hold.value, peak.value);
    assert.deepEqual(tail.at(-1), { type: 'ramp', value: 0, time: voice.end });
  }
  close(normal.voices[0].envelope.gain.events[1].time - normal.voices[0].start, .025);
  close(short.voices[0].end - short.voices[0].start, .016);
  assert.equal(normal.voices[0].oscillator.type, 'sawtooth');
});

test('retiming a queued retrigger preserves the attack already assigned to it', async () => {
  const app = autonomous({ attack: 25 });
  await app.ui.play.fire('click');
  advance(app, .1);
  const [queued] = app.voices;
  await slide(app, 'attack', 150);
  await slide(app, 'tempo', 200);
  const [, replacement] = app.voices;
  assert.equal(queued.oscillator.disconnected, true);
  close(replacement.start, .12);
  close(replacement.envelope.gain.events[1].time - replacement.start, .025);
  advance(app, .17);
  close(app.voices.at(-1).envelope.gain.events[1].time, app.voices.at(-1).end - .005);
});

test('sustain holds through repeated draws and attacks from the fading level after a gap', async () => {
  const app = autonomous({ articulation: 'sustain', attack: 40 }, { release: 350 });
  await app.ui.play.fire('click');
  advance(app, 1.44);
  assert.deepEqual(app.trajectories[0].masks.slice(6, 9), [1, 0, 1]);
  assert.equal(app.voices.length, 1);
  const [voice] = app.voices;
  const events = voice.envelope.gain.events;
  const peak = events.find(event => event.type === 'ramp' && Math.abs(event.time - .16) < 1e-8).value;
  const reattack = events.findLast(event => event.type === 'ramp' && Math.abs(event.time - 1.4) < 1e-8);
  close(reattack.value, peak * (1 - .16 / .35));
  close(events.findLast(event => event.type === 'ramp' && Math.abs(event.time - 1.44) < 1e-8).value, peak);
  assert.equal(app.ui.gate.disabled, true);
  await app.ui.play.fire('click');
  assert.ok(app.audioNodes.filter(node => node.kind !== 'destination').every(node => node.disconnected));
});

test('sustain survives retiming across a cycle boundary and a stalled clock releases missed samples', async () => {
  const app = autonomous({ articulation: 'sustain' }, { release: 350 });
  await app.ui.play.fire('click');
  advance(app, 5.19);
  assert.equal(app.trajectories[0].masks[31], 1);
  assert.equal(app.trajectories[1].masks[0], 1);
  const held = app.voices.at(-1);
  await slide(app, 'tempo', 50);
  advance(app, 5.3);
  assert.equal(app.voices.at(-1), held);
  assert.equal(held.oscillator.disconnected, false);
  close(held.envelope.gain.events.at(-1).time, 5.96);
  app.tick(.8);
  assert.equal(held.oscillator.disconnected, true);
  assert.ok(app.voices.every(voice => voice.start <= 5.3 || voice.start >= 6.1));
});

test('quantum modulation uses the underlying readout probabilities and preserves the sampled trajectories', async () => {
  const settings = { autonomousPitches: [60, 67], initialConfiguration: '00' };
  const reference = autonomous({}, settings);
  await reference.ui.play.fire('click');
  advance(reference, .3);
  const summary = reference.trajectories[0].frames[1].before;
  const populations = summary.probabilities;
  for (const [source, q] of [['population', (populations[0] + populations[1]) / 2], ['activity', 1 - summary.rest]]) {
    const app = autonomous({ 'quantum-source': source, 'quantum-depth': 4 }, settings);
    await app.ui.play.fire('click');
    advance(app, .3);
    close(nodeFor(app, 'filter').frequency.events.at(-1).value, 18000 * 2 ** (-4 * (1 - q)));
    assert.deepEqual(app.trajectories[0].masks, reference.trajectories[0].masks);
    assert.deepEqual(Array.from(app.trajectories[0].finalStates, state => Array.from(state)),
      Array.from(reference.trajectories[0].finalStates, state => Array.from(state)));
    await app.change('quantum-source', 'off');
    close(nodeFor(app, 'filter').frequency.events.at(-1).value, 18000);
  }
});

test('synthesis preserves the quantum trajectory for each Hamiltonian and MIDI readout mode', async () => {
  const effects = { waveform: 'square', attack: 70, articulation: 'sustain', cutoff: 72, resonance: 6,
    'quantum-source': 'population', 'quantum-depth': 3, fm: 70, ring: 40, reverb: 30, pan: 50 };
  const cases = [
    ...['resonant', 'detuned', 'staggered', 'independent', 'long-range'].map(evolution => ({ evolution })),
    { experiment: 'conductor' }, { experiment: 'reversal' },
    { measurementMode: 'weak', strength: 43 }, { measurementMode: 'fresh', dephase: true },
  ];
  for (const { experiment, ...settings } of cases) {
    const apps = [sound(settings), sound({ ...settings, synthesis: effects })];
    for (const app of apps) {
      if (experiment) await app.change('experiment', experiment);
      await app.ui.play.fire('click');
      advance(app, 6);
      assert.equal(app.ui.error.hidden, true);
    }
    const [original, shaped] = apps;
    const snapshot = app => JSON.stringify({ readouts: app.readouts, trajectories: app.trajectories });
    assert.ok(snapshot(shaped) === snapshot(original), JSON.stringify({ experiment, ...settings }));
  }
});

test('FM and ring modulation use the nearest other pitch, and Stop cleans up both oscillators', async () => {
  const app = autonomous({ fm: 100, ring: 60 }, { autonomousPitches: [60, 64, 74], initialConfiguration: '111' });
  await app.ui.play.fire('click');
  advance(app, .13);
  const carriers = app.voices.map(voice => voice.oscillator);
  assert.equal(carriers.length, 3);
  const all = app.audioNodes.filter(node => node.kind === 'oscillator');
  const modulators = all.filter(node => !carriers.includes(node));
  const pitch = node => Math.round(69 + 12 * Math.log2(node.frequency.value / 440));
  assert.deepEqual(modulators.map(pitch), [64, 60, 64]);
  for (const [i, modulator] of modulators.entries()) {
    const [fm, ring] = modulator.connections;
    close(fm.gain.value, carriers[i].frequency.value / 2);
    assert.equal(fm.connections[0], carriers[i].frequency);
    close(ring.gain.value, .6);
    close(ring.connections[0].value, .4);
  }
  await app.ui.play.fire('click');
  assert.ok(all.every(node => node.stopTime === app.now() && node.disconnected));
  const solo = autonomous({ fm: 100, ring: 100 });
  await solo.ui.play.fire('click');
  advance(solo, .13);
  assert.equal(solo.audioNodes.filter(node => node.kind === 'oscillator').length, 1);
});

test('reverb persists past the last note, then the output and its tail disconnect', async () => {
  const app = sound({ synthesis: { reverb: 60, pan: -40, resonance: 3 } });
  await app.ui.play.fire('click');
  advance(app, 4.1);
  const room = nodeFor(app, 'convolver');
  assert.equal(room.buffer.numberOfChannels, 2);
  assert.notDeepEqual(room.buffer.getChannelData(0).slice(0, 32), room.buffer.getChannelData(1).slice(0, 32));
  close(nodeFor(app, 'panner').pan.events[0].value, -.4);
  close(nodeFor(app, 'filter').Q.events[0].value, 3 - 3.010299956639812);
  assert.equal(app.ui.play.textContent, 'Stop');
  const soundEnd = Math.max(...app.voices.map(voice => voice.end));
  advance(app, soundEnd + room.buffer.duration + .01);
  assert.equal(app.ui.play.textContent, 'Play phrase');
  assert.equal(room.disconnected, true);
});

test('new controls restore, clamp and persist while Rydberg-only controls follow the instrument', async () => {
  const app = autonomous({ attack: 999, waveform: 'invalid', articulation: 'sustain', 'quantum-depth': 5 });
  assert.equal(app.ui['attack-value'].textContent, '250 ms');
  assert.equal(app.ui.waveform.value, 'triangle');
  assert.equal(app.ui['quantum-depth'].value, '4');
  assert.equal(app.ui['quantum-depth'].disabled, true);
  assert.equal(app.ui['articulation-control'].hidden, false);
  assert.equal(app.ui.gate.disabled, true);
  await app.change('quantum-source', 'population');
  await app.change('waveform', 'sine');
  await slide(app, 'pan', 60);
  const restored = loadApp(app.saved());
  assert.equal(restored.ui['quantum-depth'].disabled, false);
  assert.equal(restored.ui.waveform.value, 'sine');
  assert.equal(restored.ui['pan-value'].textContent, '60% right');
  await app.change('instrument', 'photonic');
  assert.equal(app.ui['articulation-control'].hidden, true);
  assert.equal(app.ui['quantum-source-control'].hidden, true);
  assert.equal(app.ui.gate.disabled, false);
});
