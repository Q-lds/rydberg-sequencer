const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp } = require('./helpers/app-harness.cjs');
const { encodeMidi } = require('../midi-examples.js');

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `Expected ${expected}, got ${actual}`);
const sound = (settings = {}) => loadApp({ measurementMode: 'chain', strength: 0, evolution: 'independent', flip: 1000,
  loop: false, ...settings }, { random: () => .3 });
const autonomous = (synthesis = {}, settings = {}) => sound({ autonomous: true, autonomousPitches: [60],
  initialConfiguration: '1', omegaT: 6, synthesis, ...settings });
const advance = (app, until) => {
  while (app.now() < until - 1e-10) app.tick(Math.min(.01, until - app.now()));
};
const nodeFor = (app, kind) => app.audioNodes.find(node => node.kind === kind);
const targetWeight = source => source.offset.events.at(-1)?.value ?? source.offset.value;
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
  assert.deepEqual(normal.audioNodes.filter(n => n.kind === 'constant').map(n => n.offset.value), [0, 0, 0, 1]);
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
  const settings = { autonomousPitches: [60, 67], initialConfiguration: '11', release: 500 };
  const reference = autonomous({}, settings);
  await reference.ui.play.fire('click');
  advance(reference, .3);
  const summary = reference.trajectories[0].frames[1].before;
  const populations = summary.probabilities;
  for (const [source, q] of [['population', (populations[0] + populations[1]) / 2], ['activity', 1 - summary.rest]]) {
    const app = autonomous({ 'quantum-source': source, 'quantum-depth': 4 }, settings);
    await app.ui.play.fire('click');
    advance(app, .3);
    assert.ok(app.voices.length >= 2);
    for (const voice of app.voices) close(voice.filter.frequency.events.at(-1).value, 18000 * 2 ** (-4 * (1 - q)));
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

test('FM and ring modulation use the nearest other pitch, and Stop cleans up the oscillators', async () => {
  const app = autonomous({ fm: 100, ring: 60 }, { autonomousPitches: [60, 64, 74], initialConfiguration: '111' });
  await app.ui.play.fire('click');
  advance(app, .13);
  const carriers = app.voices.map(voice => voice.oscillator);
  assert.equal(carriers.length, 3);
  const all = app.audioNodes.filter(node => node.kind === 'oscillator');
  const layers = app.voices.flatMap(voice => voice.carriers);
  const modulators = all.filter(node => !layers.includes(node));
  const pitch = node => Math.round(69 + 12 * Math.log2(node.frequency.value / 440));
  assert.deepEqual(modulators.map(pitch), [64, 60, 64]);
  for (const [i, modulator] of modulators.entries()) {
    const [fm, ring] = modulator.connections;
    close(fm.gain.value, carriers[i].frequency.value / 2);
    assert.equal(fm.connections[0], carriers[i].frequency);
    assert.deepEqual(fm.connections, app.voices[i].carriers.map(layer => layer.frequency));
    close(ring.gain.value, .6);
    close(ring.connections[0].value, .4);
  }
  await app.ui.play.fire('click');
  assert.ok(all.every(node => node.stopTime === app.now() && node.disconnected));
  const solo = autonomous({ fm: 100, ring: 100 });
  await solo.ui.play.fire('click');
  advance(solo, .13);
  assert.equal(solo.audioNodes.filter(node => node.kind === 'oscillator').length, 4);
});

test('manual blends reach held oscillators live and restore exact named waveforms from old saves', async () => {
  for (const [i, waveform] of ['sine', 'triangle', 'square', 'sawtooth'].entries()) {
    assert.equal(autonomous({ waveform }).ui.waveform.value, String(i * 100));
  }
  const app = autonomous({ waveform: 35, articulation: 'sustain' }, { release: 350 });
  await app.ui.play.fire('click');
  advance(app, .17);
  const [voice] = app.voices;
  const sources = app.audioNodes.filter(node => node.kind === 'constant');
  assert.deepEqual(sources.map(source => source.offset.value), [.65, .35, 0, 0]);
  for (const [i, source] of sources.entries()) {
    assert.ok(source.connections.includes(voice.carriers[i].connections[0].gain));
    assert.equal(voice.carriers[i].startTime, voice.start);
  }
  await slide(app, 'waveform', 175);
  assert.deepEqual(sources.map(targetWeight), [0, .25, .75, 0]);
  assert.equal(app.ui['waveform-value'].textContent, 'Triangle 25% · Square 75%');
  assert.equal(app.voices.length, 1);
  assert.equal(voice.oscillator.disconnected, false);
  assert.equal(loadApp(app.saved()).ui.waveform.value, '175');
});

// Independent reference: evolve the complex state at the detector and take
// its squared magnitude. Compare both the visible trace and audible tables.
function checkRingReadout(app, voice, amplitudes, phases) {
  const trace = Array.from(app.ui['ring-trace'].attributes.d.matchAll(/[ML]\d+ ([\d.-]+)/g), m => Number(m[1]));
  const sources = app.audioNodes.filter(node => node.kind === 'constant');
  const norm = amplitudes.reduce((s, a) => s + a * a, 0);
  const maxDensity = norm ? amplitudes.reduce((s, a) => s + a, 0) ** 2 / norm : 0;
  assert.equal(trace.length, 257);
  for (let i = 0; i < trace.length; i++) {
    const time = 2 * Math.PI * i / 256;
    let re = 0, im = 0;
    amplitudes.forEach((a, m) => {
      const angle = phases[m] * Math.PI / 180 - m * m * time;
      re += a * Math.cos(angle);
      im += a * Math.sin(angle);
    });
    const expected = norm ? ((re * re + im * im) / norm - 1) / Math.max(1, maxDensity - 1) : 0;
    const rendered = voice.carriers.reduce((sample, { wave }, k) => {
      const band = wave.real.reduce((s, value, h) =>
        s + value * Math.cos(h * time) + wave.imag[h] * Math.sin(h * time), 0);
      return sample + targetWeight(sources[k]) * band;
    }, 0);
    assert.ok(Math.abs(rendered - expected) < 1e-7);
    assert.ok(Math.abs(trace[i] - (32 - 29 * expected)) < .00501);
  }
}

test('the ring voice and trace reproduce filled levels including older saved preparations', async () => {
  const app = autonomous({ 'waveform-mode': 'ring-density', articulation: 'sustain', 'ring-levels': 3.65 });
  assert.equal(app.ui['ring-amp-3'].value, '65');
  await app.ui.play.fire('click');
  advance(app, .17);
  const [voice] = app.voices;
  for (const carrier of voice.carriers) {
    assert.equal(carrier.type, 'custom');
    assert.equal(carrier.wave.disableNormalization, true);
  }
  for (const levels of [1, 1.25, 2, 3, 3.6, 5]) {
    await slide(app, 'ring-levels', levels);
    advance(app, app.now() + .04);
    const amplitudes = Array.from({ length: 5 }, (_, m) => Math.max(0, Math.min(1, levels - m)));
    checkRingReadout(app, voice, amplitudes, [0, 0, 0, 0, 0]);
    assert.equal(app.voices.length, 1);
  }
  assert.equal(app.ui['waveform-control'].hidden, true);
  await app.change('waveform-mode', 'manual');
  assert.deepEqual(voice.carriers.map(node => node.type), ['sine', 'triangle', 'square', 'sawtooth']);
  assert.equal(app.ui['ring-panel'].hidden, true);
  await app.change('waveform-mode', 'ring-density');
  assert.equal(voice.carriers.filter(node => !node.disconnected).length, 2);
  assert.ok(voice.carriers.filter(node => !node.disconnected).every(node => node.type === 'custom'));
  const restored = loadApp(app.saved());
  assert.equal(restored.ui['ring-levels'].value, '5');
  assert.equal(restored.ui['ring-panel'].hidden, false);
});

test('ring tuning preserves the period with and without a first harmonic', async () => {
  const app = autonomous({ 'waveform-mode': 'ring-density', 'ring-amp-0': 0 });
  const harmonics = node => Array.from(node.wave.real).flatMap((value, i) => value || node.wave.imag[i] ? [i] : []);
  await app.ui.play.fire('click');
  advance(app, .17);
  const [note] = app.voices;
  assert.equal(note.carriers.length, 2);
  assert.deepEqual(harmonics(note.carriers[0]), [1]);
  await app.change('ring-tuning', 'literal');
  assert.deepEqual(harmonics(note.carriers[1]), [3]);
  await slide(app, 'ring-amp-3', 100);
  await app.change('ring-tuning', 'pitched');
  advance(app, .21);
  assert.deepEqual(harmonics(note.carriers[0]), [3, 5, 8]);
  assert.equal(loadApp(app.saved()).ui['ring-tuning'].value, 'pitched');
});

test('MIDI sustain ties repeated selections of a source note while preserving a repeated onset', async () => {
  const app = sound({ synthesis: { articulation: 'sustain' }, release: 150 });
  const bytes = encodeMidi({ title: 'Held and repeated', beats: 8, tempos: [{ beat: 0, bpm: 120 }],
    notes: [
      { pitch: 60, start: 0, end: 2880, channel: 0, velocity: 100 },
      { pitch: 60, start: 2880, end: 3840, channel: 0, velocity: 85 },
    ] });
  app.ui.file.files = [{ name: 'held.mid', size: bytes.length, arrayBuffer: async () => bytes.buffer }];
  await app.ui.file.fire('change');
  await app.ui.play.fire('click');
  advance(app, 3.2);
  const [held, repeated] = app.voices.filter(voice => voice.start < 3.2);
  close(held.start, 2.12);
  close(repeated.start, 3.12);
  advance(app, 4);
  assert.equal(app.voices.length, 2);
  advance(app, 5);
  assert.equal(app.ui.play.textContent, 'Play phrase');
});

test('dense autonomous retriggering preserves new attacks within the shared release budget', async () => {
  const app = sound({ autonomous: true, autonomousPitches: Array.from({ length: 24 }, (_, i) => 48 + i),
    initialConfiguration: '1'.repeat(24), omegaT: 1, tempo: 200, gate: 200, release: 3000 });
  await app.ui.play.fire('click');
  let peak = 0;
  for (let i = 0; i < 350; i++) {
    app.tick(.01);
    const sounding = app.voices.filter(voice => voice.start <= app.now() && app.now() < voice.end);
    peak = Math.max(peak, sounding.length);
  }
  assert.equal(peak, 96);
  assert.ok(app.voices.filter(voice => voice.start >= 2).length > 96, 'new attacks continue while older tails fade');
  assert.ok(app.voices.some(voice => voice.end - voice.start < 1), 'the renderer fades early release tails');
});

test('live ring edits reach the same sustained note and preserve independent amplitudes and phases', async () => {
  const app = autonomous({ 'waveform-mode': 'ring-density', articulation: 'sustain' });
  await app.ui.play.fire('click');
  advance(app, .17);
  const [voice] = app.voices;
  const amps = [.35, .6, 0, .15, .8], phases = [91, 17, 200, 83, 246];
  await slide(app, 'ring-amp-0', 35);
  const fadingTables = voice.carriers.map(c => c.wave);
  for (let m = 0; m < 5; m++) {
    await slide(app, 'ring-amp-' + m, amps[m] * 100);
    await slide(app, 'ring-phase-' + m, phases[m]);
  }
  // An in-progress fade never has either of its audible tables replaced.
  voice.carriers.forEach((c, i) => assert.equal(c.wave, fadingTables[i]));
  advance(app, .23);
  checkRingReadout(app, voice, amps, phases);
  assert.equal(app.ui['ring-levels-value'].textContent, 'Custom');
  const restored = loadApp(app.saved());
  for (let m = 0; m < 5; m++) {
    assert.equal(Number(restored.ui['ring-amp-' + m].value), amps[m] * 100);
    assert.equal(Number(restored.ui['ring-phase-' + m].value), phases[m]);
  }
  const trace = app.ui['ring-trace'].attributes.d;
  const rotated = phases.map(p => (p + 140) % 360);
  for (let m = 0; m < 5; m++) {
    await slide(app, 'ring-phase-' + m, rotated[m]);
    await slide(app, 'ring-amp-' + m, amps[m] * 20);
  }
  advance(app, .29);
  assert.equal(app.ui['ring-trace'].attributes.d, trace);
  checkRingReadout(app, voice, amps.map(a => .2 * a), rotated);
  await slide(app, 'ring-levels', 2.25);
  advance(app, .34);
  checkRingReadout(app, voice, [1, 1, .25, 0, 0], rotated);
  for (let m = 0; m < 5; m++) await slide(app, 'ring-amp-' + m, 0);
  advance(app, .4);
  checkRingReadout(app, voice, [0, 0, 0, 0, 0], rotated);
  await slide(app, 'ring-amp-4', 80);
  advance(app, .45);
  checkRingReadout(app, voice, [0, 0, 0, 0, .8], rotated);
  assert.deepEqual(app.voices, [voice]);
});

test('new sessions use the ring voice and saved classic voices retain their choice', async () => {
  const fresh = loadApp();
  assert.equal(fresh.ui['waveform-mode'].value, 'ring-density');
  assert.equal(loadApp({ synthesis: { waveform: 'sawtooth' } }).ui['waveform-mode'].value, 'manual');
  for (const instrument of ['rydberg', 'photonic']) {
    const app = sound({ instrument, synthesis: { 'waveform-mode': 'ring-density' } });
    await app.ui.play.fire('click');
    advance(app, 3);
    assert.ok(app.voices.length > 0);
    assert.ok(app.voices.every(voice => voice.carriers.every(node => node.type === 'custom')));
  }
});

test('the quantum walk drives the audible blend on both instruments and keeps the manual seed across loops', async () => {
  const { diagonalize } = require('./helpers/reference.cjs');
  const { values, vectors } = diagonalize([[0, 1, 0, 0], [1, 0, 1, 0], [0, 1, 0, 1], [0, 0, 1, 0]]);
  // Independently evolve the equal blend of sites 1 and 2 with a -i relative phase.
  function expected(seconds) {
    let mean = 0;
    for (let site = 0; site < 4; site++) {
      let re = 0, im = 0;
      for (let k = 0; k < 4; k++) {
        const a = vectors[1][k] * Math.SQRT1_2, b = -vectors[2][k] * Math.SQRT1_2;
        const angle = seconds * values[k];
        re += vectors[site][k] * (a * Math.cos(angle) + b * Math.sin(angle));
        im += vectors[site][k] * (b * Math.cos(angle) - a * Math.sin(angle));
      }
      mean += 100 * site * (re ** 2 + im ** 2);
    }
    return mean;
  }
  for (const config of [{ autonomous: true, autonomousPitches: [60], initialConfiguration: '1' },
    { instrument: 'photonic' }, { instrument: 'photonic', photonicPreset: 'autonomous' }]) {
    const app = sound({ ...config, loop: true, synthesis: { waveform: 150, 'waveform-mode': 'quantum' } });
    assert.equal(app.ui.waveform.disabled, false);
    await app.ui.play.fire('click');
    advance(app, .12);
    assert.equal(app.ui.waveform.value, '150');
    assert.equal(app.ui.waveform.disabled, true);
    for (const time of [.5, 2.5, 5.65]) {
      advance(app, time);
      const position = expected(time - .12);
      assert.equal(Number(app.ui.waveform.value), Math.round(position));
      const sources = app.audioNodes.filter(node => node.kind === 'constant');
      sources.forEach((source, i) => close(targetWeight(source), Math.max(0, 1 - Math.abs(position / 100 - i))));
      if (time === .5) await slide(app, 'tempo', 150);
    }
    assert.equal(app.saved().synthesis.waveform, 150);
    await app.change('waveform-mode', 'manual');
    assert.equal(app.ui.waveform.disabled, false);
    assert.equal(app.ui.waveform.value, '150');
    await app.change('waveform-mode', 'quantum');
    await app.ui.play.fire('click');
    assert.equal(app.ui.waveform.disabled, false);
    assert.equal(app.ui.waveform.value, '150');
    assert.ok(app.audioNodes.filter(node => node.kind === 'constant').every(source => source.stopped && source.disconnected));
  }
});

test('weak-pair shots preserve conditional coherence through the drive and use the selected strength', () => {
  const { createWeakPair } = require('../physics.js');
  const { randomFor } = require('../autonomous.js');
  for (const [draw, expected] of [[.1, .45], [.9, .55]]) {
    const shot = createWeakPair().measure(.1, draw);
    close(shot.before, .5);
    close(shot.after, expected);
  }
  // Independent density-matrix evolution in the |00⟩, −i|Ψ+⟩ basis.
  const pair = createWeakPair();
  const c = Math.cos(Math.PI / 48), s = Math.sin(Math.PI / 48);
  let p = .5, coherence = .5;
  for (let i = 0; i < 120; i++) {
    if (i) {
      const before = s * s * (1 - p) + c * c * p + 2 * s * c * coherence;
      coherence = s * c * (1 - 2 * p) + (c * c - s * s) * coherence;
      p = before;
    }
    const strength = i < 50 ? 0 : [1, .35, .1][i % 3];
    const draw = randomFor(i, 0, 431);
    const shot = pair.measure(strength, draw);
    close(shot.before, p);
    const pPlus = (1 - strength) / 2 + strength * p;
    const plus = draw >= 1 - pPlus;
    const likelihood = plus ? pPlus : 1 - pPlus;
    p = p * (1 + (plus ? strength : -strength)) / (2 * likelihood);
    coherence *= Math.sqrt(1 - strength ** 2) / (2 * likelihood);
    close(shot.after, p);
    assert.equal(shot.outcome, Number(plus));
    assert.equal(pair.shots, i + 1);
  }
});

test('weak-pair playback applies each probe to the audible blend, including across loops and live edits', async () => {
  for (const config of [{ autonomous: true, autonomousPitches: [60], initialConfiguration: '1' },
    {}, { instrument: 'photonic' }, { instrument: 'photonic', photonicPreset: 'autonomous' }]) {
    const app = sound({ ...config, loop: true, synthesis: { waveform: 30, pan: 33, 'waveform-mode': 'weak-pair', 'probe-strength': 10 } });
    const sources = () => app.audioNodes.filter(n => n.kind === 'constant').slice(-4);
    const result = () => app.ui['weak-shot'].textContent;
    assert.equal(app.ui['weak-pair-panel'].hidden, false);
    assert.equal(app.ui.waveform.disabled, true);
    assert.equal(app.ui.waveform.value, '150');
    await app.ui.play.fire('click');
    advance(app, .13);
    const first = result();
    assert.match(first, /^Shot 1 .*50\.0% → (45|55)\.0%$/);
    const firstPosition = first.includes('(+)') ? 165 : 135;
    assert.equal(Number(app.ui.waveform.value), firstPosition);
    sources().forEach((node, i) => close(targetWeight(node), Math.max(0, 1 - Math.abs(firstPosition / 100 - i))));
    await slide(app, 'probe-strength', 100);
    assert.equal(first, result());
    advance(app, .38);
    assert.match(result(), /^Shot 2 .* → (0|100)\.0%$/);
    const endpoint = result().includes('(+)') ? 300 : 0;
    assert.equal(Number(app.ui.waveform.value), endpoint);
    sources().forEach((node, i) => close(targetWeight(node), Number(100 * i === endpoint)));
    await slide(app, 'probe-strength', 0);
    await slide(app, 'tempo', 150);
    advance(app, 5.64);
    const last = result();
    assert.match(last, /^Shot 23 .* (\d+\.\d%) → \1$/);
    assert.equal(app.saved().synthesis.waveform, 30);
    assert.equal(loadApp(app.saved()).ui['probe-strength'].value, '0');
    await app.ui.play.fire('click');
    app.tick(.5);
    assert.equal(result(), last);
    await slide(app, 'probe-strength', 10);
    await app.ui.play.fire('click');
    app.tick(.13);
    assert.equal(result(), first);
    await app.change('waveform-mode', 'manual');
    assert.equal(app.ui['weak-pair-panel'].hidden, true);
    assert.equal(app.ui.waveform.disabled, false);
    assert.equal(app.ui.waveform.value, '30');
    sources().forEach((node, i) => close(targetWeight(node), [.7, .3, 0, 0][i]));
    close(nodeFor(app, 'panner').pan.events.at(-1).value, .33);
  }
});

test('a late waveform timer carries all intervening probe outcomes into the audible shot', async () => {
  const app = sound({ loop: true, instrument: 'photonic', synthesis: { 'waveform-mode': 'weak-pair' } });
  await app.ui.play.fire('click');
  advance(app, 1.91);
  const expected = app.ui['weak-shot'].textContent;
  const weights = () => app.audioNodes.filter(n => n.kind === 'constant').slice(-4).map(targetWeight);
  const blend = weights();
  await app.ui.play.fire('click');
  await app.ui.play.fire('click');
  app.tick(1.91);
  assert.match(expected, /^Shot 8 /);
  assert.equal(app.ui['weak-shot'].textContent, expected);
  weights().forEach((weight, i) => close(weight, blend[i]));
});

test('Bell sampling matches rotated two-qubit projectors, fair marginals and the four-setting CHSH score', () => {
  require('../synthesis.js');
  for (const state of ['entangled', 'dephased']) {
    const model = globalThis.RydbergSynthesis.createBellModulator(state);
    const entangled = state === 'entangled';
    close(model.expected, (entangled ? 2 : 1) * Math.SQRT2);
    // Project |00⟩ and |11⟩ onto each local eigenket using their half angles.
    const eigenket = (angle, sign) => sign === 1
      ? [Math.cos(angle / 2), Math.sin(angle / 2)] : [-Math.sin(angle / 2), Math.cos(angle / 2)];
    let last;
    for (const x of [0, 1]) for (const y of [0, 1]) {
      const draws = 400;
      const counts = [[0, 0], [0, 0]];
      for (const bit of [0, 1]) for (let i = 0; i < draws; i++) {
        last = model.measure(x, y, bit / 2, (i + .5) / draws);
        counts[Number(last.a < 0)][Number(last.b < 0)]++;
      }
      if (x === 0 || y === 0) assert.equal(last.observed, null);
      for (const [i, a] of [1, -1].entries()) for (const [j, b] of [1, -1].entries()) {
        const aKet = eigenket([Math.PI / 2, 0][x], a);
        const bKet = eigenket([Math.PI / 4, 3 * Math.PI / 4][y], b);
        const p = aKet[0] * bKet[0], q = aKet[1] * bKet[1];
        const expected = (entangled ? (p + q) ** 2 : p ** 2 + q ** 2) / 2;
        assert.ok(Math.abs(counts[i][j] / (2 * draws) - expected) < .001);
      }
      assert.equal(counts[0][0] + counts[0][1], draws);
      assert.equal(counts[0][0] + counts[1][0], draws);
    }
    assert.equal(last.trials, 3200);
    assert.ok(Math.abs(last.observed - model.expected) < .01);
  }
});

const bellCount = app => Number.parseInt(app.ui['bell-sample'].textContent, 10);

function bellSound(voice, time = voice.start) {
  const atOnset = param => param.events.findLast(event => event.type === 'set' && Math.abs(event.time - time) < 1e-8)?.value;
  const [panner] = voice.envelope.connections;
  assert.equal(panner.kind, 'panner');
  const pan = atOnset(panner.pan);
  assert.ok(pan === -.75 || pan === .75);
  const carriers = voice.carriers.slice(-2);
  assert.deepEqual(carriers.map(carrier => carrier.type), ['sine', 'square']);
  const weights = carriers.map(carrier => atOnset(carrier.connections[0].gain));
  assert.deepEqual(weights, weights[0] === 1 ? [1, 0] : [0, 1]);
  return `${weights[0] ? 'Sine' : 'Square'} · ${pan < 0 ? 'left' : 'right'}`;
}

test('Bell playback measures each sounding note, including simultaneous notes, at its audio onset', async () => {
  for (const config of [{ autonomous: true, autonomousPitches: [60, 64, 67], initialConfiguration: '111' },
    {}, { instrument: 'photonic' }, { instrument: 'photonic', photonicPreset: 'autonomous' }]) {
    const app = sound({ ...config, loop: true, synthesis: { 'waveform-mode': 'bell' } });
    await app.ui.play.fire('click');
    advance(app, .11);
    assert.equal(bellCount(app), 0);
    advance(app, .13);
    const chord = app.voices.filter(voice => voice.start <= app.now());
    if (config.autonomous) assert.equal(chord.length, 3);
    assert.equal(bellCount(app), chord.length);
    const outcomes = chord.map(voice => bellSound(voice));
    if (outcomes.length) assert.ok(app.ui['bell-outcome'].textContent.startsWith(outcomes.at(-1)));
    advance(app, 3.2);
    const sounded = app.voices.filter(voice => voice.start <= app.now());
    assert.ok(sounded.length > chord.length);
    assert.equal(bellCount(app), sounded.length);
    await app.ui.play.fire('click');
    app.tick(1);
    assert.equal(bellCount(app), sounded.length);
  }
});

test('changing Bell preparation replays the draws on upcoming notes through a tempo change', async () => {
  const app = autonomous({ waveform: 175, pan: 33, 'waveform-mode': 'manual' }, { release: 350 });
  await app.ui.play.fire('click');
  advance(app, .09);
  const [first] = app.voices;
  await app.change('waveform-mode', 'bell');
  assert.equal(app.voices[0], first);
  assert.equal(bellCount(app), 0);
  assert.match(app.ui['bell-theory'].textContent, /Model S 2\.83/);
  advance(app, .24);
  const [, tone, settings] = /^(Sine|Square) · (?:left|right) \((A[01], B[01])\)$/.exec(app.ui['bell-outcome'].textContent);
  const pending = app.voices[1];
  const firstSound = bellSound(first);
  assert.equal(bellCount(app), 1);
  await app.change('bell-preparation', 'dephased');
  assert.match(app.ui['bell-theory'].textContent, /Model S 1\.41/);
  assert.equal(bellCount(app), 0);
  await slide(app, 'tempo', 50);
  assert.equal(pending.oscillator.disconnected, true);
  advance(app, .29);
  assert.equal(bellCount(app), 0);
  advance(app, .33);
  assert.equal(bellCount(app), 1);
  assert.ok(app.ui['bell-outcome'].textContent.startsWith(tone));
  assert.ok(app.ui['bell-outcome'].textContent.endsWith(`(${settings})`));
  assert.ok(app.ui['bell-outcome'].textContent.startsWith(bellSound(app.voices.at(-1))));
  assert.equal(bellSound(first), firstSound);
  assert.equal(app.saved().synthesis.pan, 33);
  assert.equal(app.saved().synthesis.waveform, 175);
  assert.equal(loadApp(app.saved()).ui['bell-preparation'].value, 'dephased');
  await app.change('waveform-mode', 'manual');
  assert.equal(app.ui['bell-panel'].hidden, true);
  assert.equal(app.ui['pan-control'].hidden, false);
  assert.equal(app.ui['waveform-control'].hidden, false);
  close(nodeFor(app, 'panner').pan.events.at(-1).value, .33);
  assert.deepEqual(app.audioNodes.filter(n => n.kind === 'constant').map(targetWeight), [0, .25, .75, 0]);
});

test('a sustained Bell note measures again on reattack after a rest', async () => {
  const app = autonomous({ articulation: 'sustain', 'waveform-mode': 'bell' }, { release: 350 });
  await app.ui.play.fire('click');
  advance(app, 1.39);
  assert.equal(bellCount(app), 1);
  const [held] = app.voices;
  const first = bellSound(held);
  advance(app, 1.41);
  assert.equal(app.voices.length, 1);
  assert.equal(bellCount(app), 2);
  assert.equal(bellSound(held), first);
  assert.ok(app.ui['bell-outcome'].textContent.startsWith(bellSound(held, 1.4)));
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
  const app = autonomous({ attack: 9999, waveform: 'invalid', articulation: 'sustain', 'quantum-depth': 5 });
  assert.equal(app.ui['attack-value'].textContent, '2000 ms');
  assert.equal(app.ui.waveform.value, '100');
  assert.equal(app.ui['quantum-depth'].value, '4');
  assert.equal(app.ui['quantum-depth'].disabled, true);
  assert.equal(app.ui['articulation-control'].hidden, false);
  assert.equal(app.ui.gate.disabled, true);
  await app.change('quantum-source', 'population');
  await slide(app, 'waveform', 0);
  await slide(app, 'pan', 60);
  const restored = loadApp(app.saved());
  assert.equal(restored.ui['quantum-depth'].disabled, false);
  assert.equal(restored.ui.waveform.value, '0');
  assert.equal(restored.ui['pan-value'].textContent, '60% right');
  await app.change('instrument', 'photonic');
  assert.equal(app.ui['articulation-control'].hidden, true);
  assert.equal(app.ui['quantum-source-control'].hidden, true);
  assert.equal(app.ui.gate.disabled, false);
});

test('mixer layers can join a sounding note, follow tuning, and retire with its amplitude envelope', async () => {
  const app = autonomous({}, { release: 900 });
  await app.ui.play.fire('click');
  advance(app, .14);
  const [voice] = app.voices;
  const originalEnd = voice.end;
  assert.equal(voice.carriers.length, 4);
  await slide(app, 'osc2-level', 70);
  const osc2 = voice.carriers[4];
  assert.equal(osc2.startTime, app.now());
  await app.change('osc2-wave', 'square');
  await slide(app, 'osc2-tune', -12);
  await slide(app, 'osc2-fine', 7);
  await slide(app, 'noise-level', 30);
  const noise = nodeFor(app, 'buffer-source');
  assert.equal(osc2.type, 'square');
  close(osc2.detune.events.at(-1).value, -1193);
  close(osc2.connections[0].gain.events.at(-1).value, .7);
  close(noise.connections[0].gain.events.at(-1).value, .3);
  assert.equal(noise.loop, true);
  assert.ok(noise.buffer.getChannelData(0).slice(0, 256).some(v => v > .8));
  assert.equal(noise.connections[0].connections[0], osc2.connections[0].connections[0]);
  assert.equal(noise.stopTime, originalEnd);
  assert.equal(osc2.stopTime, originalEnd);
  const restored = loadApp(app.saved());
  assert.equal(restored.ui['osc2-tune'].value, '-12');
  assert.equal(restored.ui['osc2-wave'].value, 'square');
  await app.ui.play.fire('click');
  for (const node of [osc2, noise]) {
    assert.equal(node.stopTime, app.now());
    assert.ok(node.disconnected);
  }
});

test('overlapping voices have independent filter ADSRs and live shared/dedicated/bypass routing', async () => {
  const settings = { attack: 30, decay: 60, 'sustain-level': 50, 'filter-type': 'highpass',
    'filter-envelope': 'amp', 'filter-amount': 2, 'filter-attack': 10, 'filter-decay': 70, 'filter-sustain': 10,
    'filter-release': 100, cutoff: 55 };
  const app = autonomous(settings, { release: 300 });
  await app.ui.play.fire('click');
  advance(app, .14);
  const [voice] = app.voices;
  const amp = [...voice.envelope.gain.events];
  const linked = voice.filter.detune.events;
  const peak = amp[1].value;
  assert.equal(voice.filter.type, 'highpass');
  assert.equal(linked.length, amp.length);
  linked.forEach((e,i) => { close(e.time, amp[i].time); close(e.value, 2400 * amp[i].value / peak); });
  await app.change('filter-envelope', 'dedicated');
  await slide(app, 'filter-amount', -2);
  assert.equal(app.ui['filter-contour-controls'].hidden, false);
  const decay = voice.filter.detune.events.findLast(e => Math.abs(e.time - voice.start - .08) < 1e-8);
  close(decay.value, -240);
  assert.deepEqual(voice.envelope.gain.events, amp);
  advance(app, .31);
  const next = app.voices[1];
  assert.notEqual(voice.filter, next.filter);
  close(next.filter.detune.events[1].time, next.start + .01);
  close(next.filter.detune.events[1].value, -2400);
  await app.change('filter-type', 'bandpass');
  assert.equal(app.ui['cutoff-label'].textContent, 'Center frequency');
  close(next.filter.Q.events.at(-1).value, Math.SQRT1_2);
  await app.change('filter-type', 'bypass');
  assert.equal(next.filter.connections[0].gain.events.at(-1).value, 0);
  await app.change('filter-envelope', 'off');
  assert.equal(voice.filter.detune.events.at(-1).value, 0);
});

test('a single LFO reaches amplitude, both oscillator pitches, and every VCF on both instruments', async () => {
  const synthesis = { 'osc2-level': 40, 'lfo-amp': 80, 'lfo-filter': 1.5, 'lfo-pitch': 35, 'lfo-rate': 3 };
  for (const config of [{}, {autonomous:true, autonomousPitches:[60], initialConfiguration:'1'},
    {instrument:'photonic'}, {instrument:'photonic', photonicPreset:'autonomous'}]) {
    const app = sound({...config, synthesis});
    await app.ui.play.fire('click');
    while (!app.voices.length && app.now() < 4) app.tick(.01);
    const lfo = app.audioNodes.find(n => n.kind === 'oscillator' && n.connections.length === 3);
    assert.ok(lfo);
    assert.equal(app.ui.error.hidden, true);
    const [pitch, cutoff, amp] = lfo.connections;
    close(pitch.gain.events.at(-1).value, 35);
    close(cutoff.gain.events.at(-1).value, 1800);
    close(amp.gain.events.at(-1).value, .4);
    close(amp.connections[0].events.at(-1).value, .6);
    const voiced = app.voices.filter(v => !v.envelope.disconnected);
    assert.ok(voiced.length);
    for (const voice of voiced) {
      assert.equal(voice.carriers.length, 5);
      assert.ok(voice.carriers.every(osc => pitch.connections.includes(osc.detune)));
      assert.ok(cutoff.connections.includes(voice.filter.detune));
    }
    await app.change('lfo-wave', 'triangle');
    await slide(app, 'lfo-rate', 7);
    assert.equal(lfo.type, 'triangle');
    close(lfo.frequency.events.at(-1).value, 7);
    await app.ui.play.fire('click');
    assert.equal(lfo.disconnected, true);
  }
});

test('a tied note finishes its decay across draws and releases from its current level', async () => {
  const app = autonomous({articulation:'sustain', attack:20, decay:500, 'sustain-level':25, 'filter-envelope':'amp'}, {release:400});
  await app.ui.play.fire('click');
  advance(app, .7);
  const [voice] = app.voices;
  assert.equal(app.voices.length, 1);
  const events = voice.envelope.gain.events;
  const peak = events.find(e=>e.type==='ramp' && Math.abs(e.time-voice.start-.02)<1e-8).value;
  const settled = events.findLast(e=>Math.abs(e.time-voice.start-.52)<1e-8);
  close(settled.value, peak*.25);
  close(events.at(-2).value, peak*.25);
  close(voice.filter.detune.events.at(-2).value, 600);
});
