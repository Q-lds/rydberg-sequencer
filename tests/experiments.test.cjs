const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildPhysics, distance } = require('../physics.js');
const { referenceSystem } = require('./helpers/reference.cjs');
const { loadApp } = require('./helpers/app-harness.cjs');

const close = (actual, expected, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `Expected ${expected}, got ${actual}`);

async function loadExperiment(preset) {
  const app = loadApp({ autonomous: true, evolution: 'independent', omegaT: 5 }, { random: () => .3 });
  await app.change('experiment', preset);
  assert.equal(app.ui.evolution.value, 'resonant');
  assert.equal(app.ui['evolution-duration'].value, '24');
  assert.equal(app.ui.play.disabled, false);
  return app;
}

test('the scar preset loads a valid alternating open chain and reproduces the Python revival', async () => {
  const app = await loadExperiment('scar');
  assert.equal(app.ui['initial-configuration'].value, '1010101010');
  const { blocked, evolution, omegaT } = app.builds.at(-1);
  assert.deepEqual(blocked, Array.from({ length: 10 }, (_, i) =>
    (i > 0 ? 1 << (i - 1) : 0) | (i < 9 ? 1 << (i + 1) : 0)));
  const [{ model }] = buildPhysics(blocked, evolution, { omegaT });
  await app.ui.play.fire('click');
  const start = app.trajectories.at(-1);
  const mask = start.initialMask;
  assert.equal(mask, 0b0101010101);
  assert.equal(start.masks[0], mask);
  const probabilities = tau => model.probabilities(mask, tau / omegaT);
  const revival = tau => probabilities(tau)[model.states.indexOf(mask)];
  close(revival(9.4), 0.7688007947663508);
  close(probabilities(9.4).reduce((sum, value) => sum + value, 0), 1);
  assert.ok(revival(9.4) > revival(9.2) && revival(9.4) > revival(9.6));
});

test('the superatom preset recovers collective Rabi frequencies and joint factorization', async () => {
  const app = await loadExperiment('superatoms');
  assert.equal(app.ui['initial-configuration'].value, '000000');
  const { blocked, evolution, positions, omegaT } = app.builds.at(-1);
  const groups = buildPhysics(blocked, evolution, { omegaT });
  assert.deepEqual(groups.map(group => group.sites), [[0], [1, 2], [3, 4, 5]]);
  for (const [left, right] of [[1, 2], [3, 4], [3, 5], [4, 5]]) close(distance(positions[left], positions[right]), 18);
  for (const { sites, model } of groups) {
    const k = sites.length;
    for (const tau of [.41, Math.PI / Math.sqrt(k), 2 * Math.PI / Math.sqrt(k), 18.15]) {
      const p = model.probabilities(0, tau / omegaT);
      const excited = Math.sin(tau * Math.sqrt(k) / 2) ** 2;
      close(p[0], 1 - excited);
      p.slice(1).forEach(probability => close(probability, excited / k));
    }
  }
  // Compare the real playback trajectory with the analytical vacuum product
  // at every audible step, including its continuation point.
  await app.ui.play.fire('click');
  const trajectory = app.trajectories.at(-1);
  for (const [i, time] of trajectory.times.entries()) {
    close(trajectory.frames[i].before.rest, [1, 2, 3].reduce((p, size) =>
      p * Math.cos(Math.sqrt(size) * time * omegaT / 2) ** 2, 1));
  }
  const returnProbability = groups.reduce((p, { model }) => p * model.probabilities(0, 18.15 / omegaT)[0], 1);
  assert.equal(returnProbability.toFixed(3), '0.821');
});

test('tail interactions break intercluster factorization and match a dense projected oracle', async () => {
  const app = await loadExperiment('superatoms');
  await app.change('evolution', 'long-range');
  const { blocked, evolution, positions, tailStrength, omegaT } = app.builds.at(-1);
  const [component, ...others] = buildPhysics(blocked, evolution, { positions, tailStrength, omegaT });
  assert.equal(others.length, 0);
  assert.equal(component.sites.length, 6);
  const { model } = component;
  const reference = referenceSystem(blocked, { evolution, positions, tailStrength });
  const uncoupled = referenceSystem(blocked, { evolution, positions, tailStrength: 0 });
  const covariance = (states, probabilities) => {
    const first = mask => !!(mask & 1);
    const trimer = mask => !!(mask & 0b111000);
    const expectation = condition => states.reduce((sum, mask, i) => sum + (condition(mask) ? probabilities[i] : 0), 0);
    return expectation(mask => first(mask) && trimer(mask)) - expectation(first) * expectation(trimer);
  };
  let largestCovariance = 0;
  for (const tau of [2, 6, 9.4, 12, 18.15, 24]) {
    const time = tau / (2 * 3.84 / Math.sqrt(6));
    const actual = model.probabilities(0, tau / omegaT);
    const oracle = reference.probabilities(reference.evolve(reference.basis(), time));
    reference.states.forEach((mask, i) => close(actual[model.states.indexOf(mask)], oracle[i]));
    close(covariance(uncoupled.states, uncoupled.probabilities(uncoupled.evolve(uncoupled.basis(), time))), 0);
    largestCovariance = Math.max(largestCovariance, Math.abs(covariance(model.states, actual)));
  }
  assert.ok(largestCovariance > 0.005, `Intercluster covariance: ${largestCovariance}`);
});
