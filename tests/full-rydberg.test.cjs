const assert = require('node:assert/strict');
const { test } = require('node:test');
const { blockade, buildPhysics, distance, rydbergBoardPoint } = require('../physics.js');
const { referenceSystem } = require('./helpers/reference.cjs');
const { loadApp } = require('./helpers/app-harness.cjs');

const close = (actual, expected, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `Expected ${expected}, got ${actual}`);
const points = (...coordinates) => coordinates.map(([x, y]) => rydbergBoardPoint(x, y));
const fullModel = (positions, options) => buildPhysics(blockade(positions).blocked, 'rydberg', { positions, ...options })[0].model;
const rabi = (tau, detuning) => Math.sin(tau * Math.hypot(1, detuning) / 2) ** 2 / (1 + detuning ** 2);
const probability = (model, mask, time) => model.probabilities(0, time)[model.states.indexOf(mask)];

test('full Rydberg gives exact detuned Rabi oscillations and factorizes with interactions off', () => {
  const omegaT = 24;
  for (const detuning of [-0.7, 0, 1]) {
    for (const positions of [points([0, 0]), points([0, 0], [5, 0], [10, 0])]) {
      const model = fullModel(positions, { omegaT, detuning, rydbergStrength: 0 });
      assert.equal(model.states.length, 2 ** positions.length);
      for (const tau of [0, Math.PI, 9.4, 24]) {
        const excited = rabi(tau, detuning);
        for (const mask of model.states) {
          const expected = positions.reduce((p, _, site) => p * (mask & (1 << site) ? excited : 1 - excited), 1);
          close(probability(model, mask, tau / omegaT), expected);
        }
      }
    }
  }
});

test('strong finite interactions approach the projected dimer while allowing double excitation', () => {
  const positions = points([0, 0], [5, 0]);
  const { blocked } = blockade(positions);
  const omegaT = 8;
  const [{ model: projected }] = buildPhysics(blocked, 'resonant', { omegaT });
  function difference(rydbergStrength) {
    const full = fullModel(positions, { omegaT, rydbergStrength });
    let error = 0;
    let doubleExcitation = 0;
    for (const time of [.13, .23, .41, .7, 1]) {
      for (const mask of projected.states) error = Math.max(error, Math.abs(probability(full, mask, time) - probability(projected, mask, time)));
      doubleExcitation = Math.max(doubleExcitation, probability(full, 3, time));
    }
    return { error, doubleExcitation };
  }
  const weak = difference(5);
  const strong = difference(200);
  assert.ok(strong.doubleExcitation > 0 && strong.doubleExcitation < weak.doubleExcitation / 100);
  assert.ok(strong.error < weak.error / 100 && strong.error < 0.0001);
});

test('full complex amplitudes match the dense Hamiltonian and define a symmetric unitary propagator', () => {
  const positions = points([0, 0], [5, 0], [0, 8]);
  const { blocked } = blockade(positions);
  const omegaT = 24;
  const detuning = -.35;
  const model = fullModel(positions, { omegaT, detuning });
  const reference = referenceSystem(blocked, { evolution: 'rydberg', positions, omegaT, detuning });
  const time = .71;
  for (const driveSign of [1, -1]) {
    const oracle = driveSign === 1 ? reference : referenceSystem(blocked,
      { evolution: 'rydberg', positions, omegaT, detuning, driveSign });
    const columns = model.states.map(mask => model.advance(model.initial(mask), time, driveSign));
    for (const [i, state] of columns.entries()) {
      const oracleState = oracle.evolve(oracle.basis(model.states[i]), time);
      close(model.populations(state).reduce((sum, p) => sum + p, 0), 1);
      const recovered = model.advance(state, -time, driveSign);
      for (const [j, mask] of model.states.entries()) {
        const index = oracle.states.indexOf(mask);
        close(state.re[j], oracleState.re[index]);
        close(state.im[j], oracleState.im[index]);
        close(state.re[j], columns[j].re[i]);
        close(state.im[j], columns[j].im[i]);
        close(recovered.re[j], Number(i === j));
        close(recovered.im[j], 0);
      }
    }
  }
});

async function conductorApp() {
  const app = loadApp({ autonomous: true }, { random: () => .3 });
  await app.change('experiment', 'conductor');
  return app;
}

test('the conductor reproduces Python conditional suppression and enhancement across the detuning scan', async () => {
  const app = await conductorApp();
  const { positions, omegaT } = app.builds.at(-1);
  assert.equal(omegaT, 24);
  close(distance(positions[0], positions[3]) / 3.6, 6.5);
  close(distance(positions[3], positions[4]) / 3.6, 5);
  // Dense Python eigendecomposition at Ωt = 0, 0.05, …, 24; see docs/math.md.
  const cases = [
    [-.5, .484982869849, -.002227538391, .170188067031, .123754573076, 310],
    [0, .379826627248, -.006498504074, .180093935232, .163909359022, 317],
    [.5, .071137782765, -.014935258146, .195994790134, .159038848173, 326],
    [1, -.442644432871, -.011812312236, .259944356634, .248850823536, 396],
  ];
  for (const [detuning, near, far, meanOn, meanEntropy, expectedCount] of cases) {
    await app.change('global-detuning', detuning * 100);
    const model = fullModel(positions, { detuning: app.builds.at(-1).detuning, omegaT });
    const indexes = new Map(model.states.map((mask, i) => [mask, i]));
    const averageGaps = [0, 0];
    let totalOn = 0;
    let totalEntropy = 0;
    let count = 0;
    let state = model.initial();
    for (let step = 0; step <= 480; step++) {
      if (step) state = model.advance(state, .05 / omegaT);
      const probabilities = model.populations(state);
      const byOutcome = [[0, 0], [0, 0]];
      let on = 0;
      let re = 0;
      let im = 0;
      for (const [i, mask] of model.states.entries()) {
        const excited = mask & 1;
        const p = probabilities[i];
        byOutcome[excited][0] += p * (((mask >> 3) & 1) + ((mask >> 4) & 1));
        byOutcome[excited][1] += p * (((mask >> 1) & 1) + ((mask >> 2) & 1));
        if (excited) {
          on += p;
          const j = indexes.get(mask ^ 1);
          re += state.re[j] * state.re[i] + state.im[j] * state.im[i];
          im += state.re[j] * state.im[i] - state.im[j] * state.re[i];
        }
      }
      totalOn += on;
      totalEntropy += 2 * (on * (1 - on) - re * re - im * im);
      if (on >= .1 && on <= .9) {
        count++;
        for (let dimer = 0; dimer < 2; dimer++) {
          averageGaps[dimer] += byOutcome[0][dimer] / (1 - on) - byOutcome[1][dimer] / on;
        }
      }
    }
    assert.equal(count, expectedCount);
    close(averageGaps[0] / count, near);
    close(averageGaps[1] / count, far);
    close(totalOn / 481, meanOn);
    close(totalEntropy / 481, meanEntropy);
  }
});

test('the conductor preset plays every sampled bit on the autonomous clock and saves its detuning', async () => {
  const app = await conductorApp();
  assert.equal(app.ui['detuning-controls'].hidden, false);
  assert.equal(app.ui['tail-controls'].hidden, true);
  assert.equal(app.ui['initial-configuration'].value, '00000');
  assert.equal(app.ui.links.innerHTML, '');
  await app.change('global-detuning', 100);
  const restored = loadApp(app.saved(), { random: () => .3 });
  assert.equal(restored.builds.at(-1).detuning, 1);
  await restored.ui.play.fire('click');
  assert.equal(restored.ui['global-detuning'].disabled, true);
  for (let i = 0; i < 530; i++) restored.tick(.01);
  const [first, second] = restored.trajectories;
  assert.equal(first.flipPoint, null);
  assert.equal(first.probes.length, 0);
  assert.equal(first.measureEnding, false);
  assert.equal(second.initialStates, first.finalStates);
  const pitches = [48, 52, 55, 64, 67];
  const masks = [...first.masks.slice(0, 32), second.masks[0]];
  assert.ok(masks.some(mask => mask & 1), 'Fixture includes an audible conductor');
  for (const [index, mask] of masks.entries()) {
    const time = .12 + .16 * index;
    const heard = restored.voices.filter(voice => Math.abs(voice.start - time) < 1e-8).map(voice => voice.pitch);
    assert.deepEqual(heard, pitches.filter((_, site) => mask & (1 << site)), `Sample ${index + 1}`);
  }
  await restored.ui.play.fire('click');
  assert.equal(restored.ui['global-detuning'].disabled, false);
});

test('the full Rydberg size and spacing limits are recoverable from the controls', async () => {
  const app = loadApp({ autonomous: true });
  await app.change('evolution', 'rydberg');
  assert.equal(app.ui.play.disabled, true);
  assert.match(app.ui['layout-status'].textContent, /up to 6 atoms/);
  await app.change('experiment', 'conductor');
  assert.equal(app.ui.play.disabled, false);
  const saved = app.saved();
  saved.autonomousPositions[64].x = saved.autonomousPositions[48].x;
  const near = loadApp(saved);
  assert.equal(near.ui.play.disabled, true);
  assert.match(near.ui['layout-status'].textContent, /at least 5 µm/);
  await near.change('experiment', 'conductor');
  assert.equal(near.ui.play.disabled, false);
});
