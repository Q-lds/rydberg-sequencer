const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp } = require('./helpers/app-harness.cjs');
const { blockade, buildPhysics, weakReadouts } = require('../physics.js');
const { referenceSystem } = require('./helpers/reference.cjs');

const close = (actual, expected, tolerance = 4e-11) => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
  `Expected ${expected} ± ${tolerance}, got ${actual}`);
const localMask = (mask, sites) => sites.reduce((bits, site, i) => bits | (((mask >> site) & 1) << i), 0);
const globalMask = (mask, sites) => sites.reduce((bits, site, i) => bits | (((mask >> i) & 1) << site), 0);

// Advance the actual scheduler in small audio-clock increments, rather than
// reading only a preview or skipping straight across the playback interval.
function advanceToNextPass(app) {
  const previous = app.ui['pass-status'].textContent;
  for (let i = 0; i < 200; i++) {
    app.tick(0.05);
    if (app.ui['pass-status'].textContent !== previous) return;
  }
  assert.fail('Loop did not advance');
}

test('fresh-shot loops resample audible notes and dephasing outcomes on every pass', async () => {
  const app = loadApp({ measurementMode: 'fresh', loop: true, evolution: 'independent', flip: 1000, dephase: true }, { random: () => 0 });
  await app.ui.play.fire('click');
  assert.equal(app.ui.carry.disabled, true);
  const firstDraws = app.readouts.filter(readout => readout.time === 1).slice(-8).map(readout => [readout.draw, readout.collapseDraw]);
  const atFirst = app.voices.length;
  advanceToNextPass(app);
  const secondDraws = app.readouts.filter(readout => readout.time === 1).slice(-8).map(readout => [readout.draw, readout.collapseDraw]);
  const first = app.voices.slice(atFirst).map(voice => voice.pitch);
  const atSecond = app.voices.length;
  advanceToNextPass(app);
  const second = app.voices.slice(atSecond).map(voice => voice.pitch);
  assert.notDeepEqual(firstDraws, secondDraws);
  assert.ok(first.length > 0 && second.length > 0);
  assert.notDeepEqual(first, second);
  assert.equal(app.ui['pass-status'].textContent, 'Pass 3 · fresh outcomes');
  assert.equal(app.ui.phrase.value, '1', 'Loop repeats the selected MIDI source phrase');
});

test('starting playback again also gets fresh readout draws', async () => {
  const app = loadApp({ measurementMode: 'fresh' }, { random: () => 0 });
  await app.ui.play.fire('click');
  const first = app.readouts.filter(readout => readout.time === 1).at(-1).draw;
  await app.ui.play.fire('click');
  await app.ui.play.fire('click');
  const second = app.readouts.filter(readout => readout.time === 1).at(-1).draw;
  assert.notEqual(first, second);
});

test('weak loops carry the sampled ending into the next pass and draw new probes for every Hamiltonian', async () => {
  for (const evolution of ['resonant', 'detuned', 'staggered', 'independent', 'long-range']) {
    const app = loadApp({ evolution, loop: true, measurementMode: 'weak', strength: 53, flip: 310 }, { random: () => 0 });
    assert.equal(app.ui.carry.checked, true);
    await app.ui.play.fire('click');
    const first = app.trajectories.at(-1);
    assert.equal(first.initialMask, 0);
    advanceToNextPass(app);
    const second = app.trajectories.at(-1);
    assert.equal(second.initialMask, first.masks.at(-1));
    assert.equal(second.masks[0], first.masks.at(-1));
    assert.notDeepEqual(second.probes, first.probes);
    assert.notDeepEqual(second.chords, first.chords);
    assert.equal(app.ui['pass-status'].textContent, 'Pass 2 · carried ending');
    advanceToNextPass(app);
    const third = app.trajectories.at(-1);
    assert.equal(third.initialMask, second.masks.at(-1));
    assert.equal(third.masks[0], second.masks.at(-1));
    assert.notDeepEqual(third.probes, second.probes);
    assert.equal(app.ui.error.hidden, true);
  }
});

test('turning carry off resets each pass while still resampling its probes', async () => {
  const app = loadApp({ loop: true, carry: false, measurementMode: 'weak', strength: 73, flip: 310 }, { random: () => 0 });
  assert.equal(app.ui.carry.checked, false);
  await app.ui.play.fire('click');
  const first = app.trajectories.at(-1);
  advanceToNextPass(app);
  const second = app.trajectories.at(-1);
  assert.equal(second.initialMask, 0);
  assert.equal(second.masks[0], 0);
  assert.notDeepEqual(first.probes, second.probes);
  assert.equal(app.ui['pass-status'].textContent, 'Pass 2 · fresh outcomes');
  await app.ui.play.fire('click');
  app.ui.carry.checked = true;
  await app.ui.carry.fire('change');
  assert.equal(loadApp(app.saved()).ui.carry.checked, true);
});

test('live flips reuse their pass draws and preserve all earlier probe history', async () => {
  const app = loadApp({ loop: true, measurementMode: 'weak', strength: 43, evolution: 'long-range' }, { random: () => 0 });
  await app.ui.live.fire('click');
  const unflipped = app.trajectories.at(-1);
  app.tick(0.9);
  const before = app.trajectories.length;
  await app.ui['flip-now'].fire('click');
  assert.equal(app.trajectories.length, before + 1);
  const flipped = app.trajectories.at(-1);
  assert.notEqual(flipped.flipPoint, null);
  assert.deepEqual(flipped.probes, unflipped.probes);
  assert.deepEqual(flipped.chords, unflipped.chords);
  assert.deepEqual(flipped.masks.slice(0, 4), unflipped.masks.slice(0, 4));
  advanceToNextPass(app);
  const next = app.trajectories.at(-1);
  assert.equal(next.flipPoint, null);
  assert.equal(next.initialMask, flipped.masks.at(-1));
  assert.notDeepEqual(next.probes, flipped.probes);
  assert.equal(app.ui['flip-now'].disabled, false);
});

test('the weak ending preview matches the played ending without rerolling the trajectory', async () => {
  const app = loadApp({ measurementMode: 'weak', strength: 71, flip: 270 }, { random: () => 0 });
  await app.ui.play.fire('click');
  const expected = app.trajectories.at(-1);
  const preview = app.ui.ending.textContent;
  const count = app.trajectories.length;
  for (let i = 0; i < 82; i++) app.tick(0.05);
  assert.equal(app.ui.play.textContent, 'Play phrase');
  assert.equal(app.trajectories.length, count);
  assert.equal(app.ui.ending.textContent, preview);
  const endingPitches = app.voices.filter(voice => Math.abs(voice.start - (0.12 + 3.44)) < 0.01).map(voice => voice.pitch).sort((a, b) => a - b);
  const pitches = [48, 55, 60, 62, 64, 67, 69, 71];
  assert.deepEqual(endingPitches, pitches.filter((_, i) => expected.masks.at(-1) & (1 << i)));
});

test('a coherent halfway echo remains a certain rest across loops when probes are off', async () => {
  const app = loadApp({ loop: true, measurementMode: 'weak', strength: 0, flip: 500 }, { random: () => 0 });
  await app.ui.play.fire('click');
  for (let pass = 0; pass < 3; pass++) {
    const trajectory = app.trajectories.at(-1);
    assert.equal(trajectory.initialMask, 0);
    assert.equal(trajectory.masks.at(-1), 0);
    close(trajectory.rest, 1);
    assert.equal(trajectory.probes.length, 0);
    advanceToNextPass(app);
  }
});

test('late loop timers preserve the measured state and playback resumes without inventing hidden passes', async () => {
  const app = loadApp({ loop: true, measurementMode: 'weak', strength: 61, flip: 310 }, { random: () => 0 });
  await app.ui.play.fire('click');
  const first = app.trajectories.at(-1);
  app.tick(20);
  const next = app.trajectories.at(-1);
  assert.equal(next.initialMask, first.masks.at(-1));
  assert.equal(app.ui['pass-status'].textContent, 'Pass 2 · carried ending');
  assert.equal(app.ui.error.hidden, true);
});

test('carried initial configurations and successive probes match independent complex evolution in every model', () => {
  const positions = [0, 12, 36, 48].map(x => ({ x, y: 0 }));
  const blocked = blockade(positions).blocked;
  const times = [0, 0.23, 0.67, 1];
  const flipPoint = 0.41;
  const chordDraw = (beat, site) => ((beat * 29 + site * 17 + 7) % 101) / 101;
  const probeDraw = (beat, site) => ((beat * 23 + site * 31 + 13) % 97) / 97;
  for (const evolution of ['resonant', 'detuned', 'staggered', 'independent', 'long-range']) {
    const components = buildPhysics(blocked, evolution, { positions });
    const plus = referenceSystem(blocked, { evolution, positions });
    const minus = referenceSystem(blocked, { evolution, positions, driveSign: -1 });
    for (const initialMask of [1, 4, 5]) {
      for (const strength of [0, 0.55, 1]) {
        const actual = weakReadouts(components, times, { initialMask, flipPoint, strength, chordDraw, probeDraw });
        assert.equal(actual.masks[0], initialMask);
        let state = plus.basis(initialMask);
        for (let beat = 1; beat < times.length; beat++) {
          const from = times[beat - 1];
          const to = times[beat];
          if (to <= flipPoint) state = plus.evolve(state, to - from);
          else if (from >= flipPoint) state = minus.evolve(state, to - from);
          else state = minus.evolve(plus.evolve(state, flipPoint - from), to - flipPoint);
          if (strength > 0 && beat < times.length - 1) {
            for (const site of components.flatMap(component => component.sites)) {
              const ground = plus.probe(state, site, strength, 1);
              state = probeDraw(beat, site) < ground.weight ? ground.state : plus.probe(state, site, strength, -1).state;
            }
          }
          const probabilities = plus.probabilities(state);
          const expectedMask = components.reduce((bits, { sites, model }) => {
            let cumulative = 0;
            const selected = model.states.find(local => {
              cumulative += probabilities.reduce((p, chance, i) => p + (localMask(plus.states[i], sites) === local ? chance : 0), 0);
              return chordDraw(beat, sites[0]) < cumulative;
            });
            assert.notEqual(selected, undefined);
            return bits | globalMask(selected, sites);
          }, 0);
          assert.equal(actual.masks[beat], expectedMask);
          if (beat === times.length - 1) close(actual.rest, probabilities[0]);
        }
      }
    }
  }
});

test('carrying a fully measured ending gives the correct two-pass measurement ensemble', () => {
  const components = buildPhysics([0]);
  const ground = Math.cos(1.92) ** 2;
  let average = 0;
  for (const [draw, weight] of [[0, ground], [1 - Number.EPSILON, 1 - ground]]) {
    const first = weakReadouts(components, [0, 1], { strength: 0, flipPoint: null, chordDraw: () => draw });
    const second = weakReadouts(components, [0, 1], {
      initialMask: first.masks.at(-1), strength: 0, flipPoint: null, chordDraw: () => 0.4,
    });
    close(second.rest, first.masks.at(-1) === 0 ? ground : 1 - ground);
    average += weight * second.rest;
  }
  close(average, ground ** 2 + (1 - ground) ** 2);
});

test('invalid carried configurations fail explicitly', () => {
  const components = buildPhysics([2, 1]);
  const options = { strength: 0, flipPoint: null, chordDraw: () => 0.5 };
  for (const initialMask of [-1, 0.5, 4, NaN]) assert.throws(() => weakReadouts(components, [0, 1], { ...options, initialMask }), /unknown atoms/);
  assert.throws(() => weakReadouts(components, [0, 1], { ...options, initialMask: 3 }), /violates blockade/);
});
