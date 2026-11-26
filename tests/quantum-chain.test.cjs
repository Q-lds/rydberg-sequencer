const assert = require('node:assert/strict');
const { test } = require('node:test');
const { blockade, gridPoints, buildPhysics, weakReadouts } = require('../physics.js');
const { referenceSystem } = require('./helpers/reference.cjs');
const { loadApp } = require('./helpers/app-harness.cjs');

const modes = ['resonant', 'detuned', 'staggered', 'independent', 'long-range'];
const close = (actual, expected, tolerance = 5e-11) => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
  `Expected ${expected} ± ${tolerance}, got ${actual}`);
const options = { flipPoint: null, strength: 0, chordDraw: () => 0.4, measureEnding: false };
const localMask = (mask, sites) => sites.reduce((bits, site, i) => bits | (((mask >> site) & 1) << i), 0);

// Recover the actual joint complex amplitude, including the resonant solver's
// parity convention. Compare phases as well as populations with the dense oracle.
function jointAmplitude(components, states, mask) {
  let re = 1;
  let im = 0;
  components.forEach(({ sites, model }, component) => {
    const local = localMask(mask, sites);
    const index = model.states.indexOf(local);
    let a;
    let b;
    if (model.reversible) {
      let odd = 0;
      for (let bits = local; bits; bits &= bits - 1) odd ^= 1;
      a = odd ? 0 : states[component][index];
      b = odd ? states[component][index] : 0;
    } else {
      a = states[component].re[index];
      b = states[component].im[index];
    }
    [re, im] = [re * a - im * b, re * b + im * a];
  });
  return { re, im };
}

function nextPass(app) {
  const previous = app.ui['pass-status'].textContent;
  for (let i = 0; i < 200; i++) {
    app.tick(0.05);
    if (app.ui['pass-status'].textContent !== previous) return;
  }
  assert.fail('Loop did not advance');
}

test('coherence survives the boundary: two quarter pulses differ from a measured Markov chain', () => {
  const components = buildPhysics([0]);
  const times = [0, Math.PI / (4 * 1.92)];
  const first = weakReadouts(components, times, options);
  close(first.rest, 0.5);
  const second = weakReadouts(components, times, { ...options, initialStates: first.finalStates });
  close(second.rest, 0);
  // A full measurement at the boundary erases the interference: either
  // measured basis input has a 50% return probability after the second pulse.
  let measuredAverage = 0;
  for (const draw of [0, 1 - Number.EPSILON]) {
    const measured = weakReadouts(components, times, { ...options, measureEnding: true, chordDraw: () => draw });
    const next = weakReadouts(components, times, { ...options, initialMask: measured.masks.at(-1) });
    measuredAverage += 0.5 * next.rest;
  }
  close(measuredAverage, 0.5);
});

test('identical probabilities with opposite phases give opposite next-loop outcomes', () => {
  const components = buildPhysics([0]);
  const times = [0, Math.PI / (4 * 1.92)];
  const plus = weakReadouts(components, times, { ...options,
    initialStates: [Float64Array.of(Math.SQRT1_2, Math.SQRT1_2)], captureState: true });
  const minus = weakReadouts(components, times, { ...options,
    initialStates: [Float64Array.of(Math.SQRT1_2, -Math.SQRT1_2)], captureState: true });
  assert.deepEqual(plus.frames[0].before.probabilities, minus.frames[0].before.probabilities);
  close(plus.rest, 1);
  close(minus.rest, 0);
});

for (const evolution of modes) {
  test(`${evolution}: four carried wavefunctions and their probes match independent complex evolution`, () => {
    const positions = [0, 12, 36, 48].map(x => ({ x, y: 0 }));
    const blocked = blockade(positions).blocked;
    const components = buildPhysics(blocked, evolution, { positions });
    const plus = referenceSystem(blocked, { evolution, positions });
    const minus = referenceSystem(blocked, { evolution, positions, driveSign: -1 });
    const times = [0, 0.23, 0.67, 1];
    const flipPoint = 0.41;
    for (const strength of [0, 0.43, 1]) {
      let expected = plus.basis();
      let initialStates = null;
      for (let pass = 0; pass < 4; pass++) {
        const probeDraw = (beat, site) => ((beat * 23 + site * 31 + pass * 11 + 13) % 97) / 97;
        const snapshot = structuredClone(initialStates);
        const actual = weakReadouts(components, times, { ...options, initialStates, flipPoint, strength,
          probeDraw, captureState: true });
        assert.deepEqual(initialStates, snapshot, 'Evolution and probes must not mutate the previous pass');
        for (let beat = 1; beat < times.length; beat++) {
          const from = times[beat - 1];
          const to = times[beat];
          if (to <= flipPoint) expected = plus.evolve(expected, to - from);
          else if (from >= flipPoint) expected = minus.evolve(expected, to - from);
          else expected = minus.evolve(plus.evolve(expected, flipPoint - from), to - flipPoint);
          if (strength > 0 && beat < times.length - 1) {
            for (const site of components.flatMap(component => component.sites)) {
              const ground = plus.probe(expected, site, strength, 1);
              expected = probeDraw(beat, site) < ground.weight ? ground.state : plus.probe(expected, site, strength, -1).state;
            }
          }
        }
        plus.states.forEach((mask, i) => {
          const amplitude = jointAmplitude(components, actual.finalStates, mask);
          close(amplitude.re, expected.re[i]);
          close(amplitude.im, expected.im[i]);
        });
        close(actual.rest, plus.probabilities(expected)[0]);
        const boundary = actual.frames.at(-1);
        assert.equal(boundary.kind, 'boundary');
        assert.deepEqual(boundary.before, boundary.after);
        assert.ok(boundary.outcomes.every(value => value === null));
        close(boundary.outcomeProbability, 1);
        initialStates = actual.finalStates;
      }
    }
  });
}

test('changing sound samples never changes the carried wavefunction or probe draws', () => {
  const positions = gridPoints(8);
  for (const evolution of modes) {
    const components = buildPhysics(blockade(positions).blocked, evolution, { positions });
    const calculate = draw => {
      const probes = [];
      const result = weakReadouts(components, [0, 0.31, 0.68, 1], { ...options, strength: 0.43,
        chordDraw: () => draw, probeDraw: (beat, site) => { probes.push([beat, site]); return 0.35; } });
      return { result, probes };
    };
    const low = calculate(0);
    const high = calculate(1 - Number.EPSILON);
    assert.notDeepEqual(low.result.masks, high.result.masks);
    assert.deepEqual(low.result.finalStates, high.result.finalStates);
    assert.equal(low.result.rest, high.result.rest);
    assert.deepEqual(low.probes, high.probes);
    assert.equal(low.probes.length, 2 * positions.length, 'No hidden probes at the boundary');
  }
});

test('carried vectors are validated and copied into floating point storage', () => {
  for (const evolution of ['resonant', 'detuned']) {
    const components = buildPhysics([0], evolution);
    const good = components.map(({ model }) => model.initial());
    for (const initialStates of [[], {}, [null], [Float64Array.of(1)], [Float64Array.of(NaN, 0)]]) {
      assert.throws(() => weakReadouts(components, [0, 1], { ...options, initialStates }), /carried state|Carried state/);
    }
    const zero = evolution === 'resonant' ? new Float64Array(2) : { re: new Float64Array(2), im: new Float64Array(2) };
    assert.throws(() => weakReadouts(components, [0, 1], { ...options, initialStates: [zero] }), /unit norm/);
    assert.throws(() => weakReadouts(components, [0, 1], { ...options, initialMask: 1, initialStates: good }), /not both/);
  }
  const actual = weakReadouts(buildPhysics([0]), [0, 1], { ...options, initialStates: [Int8Array.of(1, 0)] });
  assert.ok(actual.finalStates[0] instanceof Float64Array);
  close(actual.rest, Math.cos(1.92) ** 2);
});

test('hundreds of coherent passes retain phase and norm rather than resetting to a sampled chord', () => {
  const components = buildPhysics([0]);
  let initialStates = null;
  for (let pass = 1; pass <= 300; pass++) {
    const result = weakReadouts(components, [0, 1], { ...options, initialStates });
    close(result.rest, Math.cos(pass * 1.92) ** 2, 2e-10);
    close(result.finalStates[0].reduce((norm, value) => norm + value ** 2, 0), 1, 2e-10);
    initialStates = result.finalStates;
  }
});

test('the 24-atom interacting chain carries its joint state with bounded display frames', () => {
  const positions = gridPoints(24);
  const components = buildPhysics(blockade(positions).blocked, 'long-range', { positions });
  const times = Array.from({ length: 17 }, (_, i) => i / 16);
  let initialStates = null;
  let previousBoundary;
  for (let pass = 0; pass < 3; pass++) {
    const result = weakReadouts(components, times, { ...options, initialStates, flipPoint: 0.37, captureState: true });
    const state = result.finalStates[0];
    close(state.re.reduce((norm, value, i) => norm + value ** 2 + state.im[i] ** 2, 0), 1, 1e-9);
    if (previousBoundary) assert.deepEqual(result.frames[0].before, previousBoundary);
    assert.ok(JSON.stringify(result.frames).length < 150000);
    assert.ok(result.frames.at(-1).after.configurations.length > 1);
    previousBoundary = result.frames.at(-1).after;
    initialStates = result.finalStates;
  }
});

test('first visits default to a looping quantum chain; saved readout choices remain selectable', async () => {
  const app = loadApp();
  assert.equal(app.ui['measurement-mode'].value, 'chain');
  assert.equal(app.ui.loop.checked, true);
  assert.equal(app.ui['chain-help'].hidden, false);
  assert.equal(app.ui.carry.parentElement.hidden, true);
  assert.match(app.ui.ending.textContent, /^Boundary sample/);
  for (const mode of ['fresh', 'weak', 'chain']) {
    await app.change('measurement-mode', mode);
    assert.equal(loadApp(app.saved()).ui['measurement-mode'].value, mode);
    assert.equal(app.ui.carry.parentElement.hidden, mode === 'chain');
  }
  for (const mode of ['fresh', 'weak']) assert.equal(loadApp({ measurementMode: mode }).ui.loop.checked, false);
  assert.equal(loadApp({ measurementMode: 'chain', loop: false }).ui.loop.checked, false);
});

test('actual playback carries complete states for every Hamiltonian and manual Play resets the chain', async () => {
  for (const evolution of modes) {
    const app = loadApp({ evolution, measurementMode: 'chain', strength: 43, flip: 310 }, { random: () => 0 });
    await app.ui.play.fire('click');
    let previous = app.trajectories.at(-1);
    assert.equal(previous.initialStates, null);
    for (let pass = 2; pass <= 4; pass++) {
      nextPass(app);
      const next = app.trajectories.at(-1);
      assert.equal(next.measureEnding, false);
      assert.equal(next.initialStates, previous.finalStates);
      assert.deepEqual(next.frames[0].before.probabilities, previous.frames.at(-1).after.probabilities);
      assert.deepEqual(next.frames[0].before.configurations, previous.frames.at(-1).after.configurations);
      assert.notDeepEqual(next.probes, previous.probes);
      assert.equal(app.ui['pass-status'].textContent, `Pass ${pass} · quantum state carried`);
      previous = next;
    }
    await app.ui.play.fire('click');
    await app.ui.play.fire('click');
    assert.equal(app.trajectories.at(-1).initialStates, null);
    close(app.trajectories.at(-1).frames[0].before.rest, 1);
    assert.equal(app.ui.error.hidden, true);
  }
});

test('live flips in a later quantum pass preserve its input state and earlier probe history', async () => {
  const app = loadApp({ evolution: 'long-range', measurementMode: 'chain', strength: 43 }, { random: () => 0 });
  await app.ui.live.fire('click');
  const first = app.trajectories.at(-1);
  nextPass(app);
  app.tick(0.9);
  const unflipped = app.trajectories.at(-1);
  assert.equal(unflipped.initialStates, first.finalStates);
  await app.ui['flip-now'].fire('click');
  const flipped = app.trajectories.at(-1);
  assert.equal(flipped.initialStates, unflipped.initialStates);
  assert.deepEqual(flipped.probes, unflipped.probes);
  assert.deepEqual(flipped.chords, unflipped.chords);
  assert.deepEqual(flipped.frames.filter(frame => frame.time < flipped.flipPoint),
    unflipped.frames.filter(frame => frame.time < flipped.flipPoint));
  nextPass(app);
  assert.equal(app.trajectories.at(-1).initialStates, flipped.finalStates);
  assert.equal(app.trajectories.at(-1).flipPoint, null);
});

test('the inspector distinguishes an unmeasured boundary, carries phase, and respects Hold view', async () => {
  const app = loadApp({ measurementMode: 'chain', strength: 0, flip: 1000 }, { random: () => 0 });
  await app.ui.play.fire('click');
  assert.equal(app.ui['state-history'].innerHTML, '');
  app.tick(3.6);
  assert.equal(app.ui['state-kind'].textContent, 'Quantum boundary · no collapse');
  assert.match(app.ui['state-sample'].textContent, /^Sound sample/);
  assert.ok(app.ui['state-history'].innerHTML.includes('Wavefunction continues'));
  assert.ok(!app.ui['state-history'].innerHTML.includes('Measured'));
  const first = app.trajectories.at(-1);
  const status = app.ui['state-status'].textContent;
  app.ui['state-hold'].checked = true;
  await app.ui['state-hold'].fire('change');
  app.tick(0.43);
  assert.equal(app.ui['state-status'].textContent, status);
  assert.equal(app.trajectories.at(-1).initialStates, first.finalStates);
  app.ui['state-hold'].checked = false;
  await app.ui['state-hold'].fire('change');
  assert.equal(app.ui['state-kind'].textContent, 'Starting state');
  assert.match(app.ui['state-carry'].textContent, /Pass 1 quantum state → pass 2/);
  assert.match(app.ui['state-explanation'].textContent, /did not measure or reset/);
});

test('a halfway resonant echo remains the identity on the full carried state', () => {
  const components = buildPhysics([0]);
  const initialStates = [Float64Array.of(Math.SQRT1_2, -Math.SQRT1_2)];
  for (let pass = 0; pass < 4; pass++) {
    const result = weakReadouts(components, [0, 0.2, 0.8, 1], { ...options, initialStates, flipPoint: 0.5 });
    result.finalStates[0].forEach((value, i) => close(value, initialStates[0][i]));
    close(result.rest, 0.5);
  }
});

test('late loop timers carry the last prepared quantum state without inventing hidden passes', async () => {
  const app = loadApp({ measurementMode: 'chain', strength: 0, flip: 1000 }, { random: () => 0 });
  await app.ui.play.fire('click');
  const first = app.trajectories.at(-1);
  app.tick(20);
  assert.equal(app.trajectories.at(-1).initialStates, first.finalStates);
  assert.equal(app.ui['pass-status'].textContent, 'Pass 2 · quantum state carried');
});
