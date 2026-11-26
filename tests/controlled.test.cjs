const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildPhysics, freshReadout, restChance, weakReadouts } = require('../physics.js');
const { diagonalize } = require('./helpers/reference.cjs');
const { loadApp } = require('./helpers/app-harness.cjs');

const omegaT = 24;
const chain = [2, 5, 10, 20, 40, 16];
const bit = 1 << chain.length;
const close = (actual, expected, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `Expected ${expected}, got ${actual}`);
const controlled = (controlCoupling, blocked = chain) => buildPhysics(blocked, 'controlled', { omegaT, controlCoupling });
const noCollapse = { flipPoint: null, strength: 0, measureEnding: false, chordDraw: () => .3 };
function parity(mask) {
  let odd = 0;
  for (; mask; mask &= mask - 1) odd ^= 1;
  return odd;
}

// Diagonalize only the musical H/(ℏΩ). In each eigenbasis sector the
// controller is a two-level system with generator E Z + (g/2Ω) X.
function energySectorSolution(blocked) {
  const states = Array.from({ length: 2 ** blocked.length }, (_, i) => i).filter(mask =>
    blocked.every((neighbors, i) => !(mask & (1 << i)) || !(mask & neighbors)));
  const h = states.map(left => states.map(right =>
    left !== right && ((left ^ right) & ((left ^ right) - 1)) === 0 ? .5 : 0));
  const { values, vectors } = diagonalize(h);
  const controllerBit = 1 << blocked.length;
  return (tau, coupling, start = 0) => {
    const source = vectors[states.indexOf(start % controllerBit)];
    const startSector = Number(start >= controllerBit);
    const sectors = values.map(lambda => {
      const w = Math.hypot(lambda, coupling / 2);
      const sinOverW = w === 0 ? tau : Math.sin(tau * w) / w;
      return { re: Math.cos(tau * w), same: -(startSector ? -1 : 1) * lambda * sinOverW,
        flipped: -coupling * sinOverW / 2 };
    });
    return mask => {
      const target = vectors[states.indexOf(mask % controllerBit)];
      const sameSector = startSector === Number(mask >= controllerBit);
      const result = { re: 0, im: 0 };
      for (const [k, sector] of sectors.entries()) {
        const overlap = source[k] * target[k];
        if (sameSector) result.re += overlap * sector.re;
        result.im += overlap * (sameSector ? sector.same : sector.flipped);
      }
      return result;
    };
  };
}

test('zero controller coupling recovers ordinary blockade with the controller off', () => {
  const [{ model }] = controlled(0);
  const [{ model: resonant }] = buildPhysics(chain, 'resonant', { omegaT });
  for (const initial of [0, 1, 0b010101]) {
    for (const tau of [.75, 9.4, 24, 96]) {
      const p = model.probabilities(initial, tau / omegaT);
      const pxp = resonant.probabilities(initial, tau / omegaT);
      for (const [i, mask] of model.states.entries()) {
        close(p[i], mask & bit ? 0 : pxp[resonant.states.indexOf(mask)]);
        if (mask & bit) assert.equal(p[i], 0);
      }
    }
  }
});

test('both controller sectors match the exact complex amplitudes, including disconnected music sites', () => {
  for (const blocked of [chain, [0, 0, 0]]) {
    const exact = energySectorSolution(blocked);
    const controllerBit = 1 << blocked.length;
    for (const coupling of [0, .5, 2, 8]) {
      const [{ model }] = controlled(coupling, blocked);
      assert.equal(model.controllerBit, controllerBit);
      for (const start of [0, 1, controllerBit | 1]) {
        for (const tau of [0, .75, 9.4, 24, 96]) {
          const actual = model.advance(model.initial(start), tau / omegaT);
          const expected = exact(tau, coupling, start);
          for (const [i, mask] of model.states.entries()) {
            const { re, im } = expected(mask);
            close(actual.re[i], re);
            close(actual.im[i], im);
          }
          close(model.populations(actual).reduce((sum, prob) => sum + prob, 0), 1);
        }
      }
    }
  }
});

test('controller=1 preserves the initial music parity through extended continuous playback', () => {
  const components = controlled(2);
  const [{ model }] = components;
  const exact = energySectorSolution(chain);
  const times = Array.from({ length: 33 }, (_, i) => i / 32);
  for (const start of [0, 1]) {
    let initialMask = start;
    let initialStates = null;
    let largestAllowed = 0;
    let largestForbidden = 0;
    for (let cycle = 1; cycle <= 20; cycle++) {
      const result = weakReadouts(components, times, { ...noCollapse, initialMask, initialStates });
      for (const mask of result.masks) if (mask & bit) assert.equal(parity(mask ^ bit), parity(start));
      initialStates = result.finalStates;
      initialMask = 0;
      const state = initialStates[0];
      const expected = exact(cycle * omegaT, 2, start);
      const p = model.populations(state);
      close(p.reduce((sum, prob) => sum + prob, 0), 1);
      const conditionalMass = [0, 0];
      for (const [i, mask] of model.states.entries()) {
        if (mask & bit) conditionalMass[parity(mask ^ bit)] += p[i];
        const { re, im } = expected(mask);
        close(state.re[i], re);
        close(state.im[i], im);
      }
      largestAllowed = Math.max(largestAllowed, conditionalMass[parity(start)]);
      largestForbidden = Math.max(largestForbidden, conditionalMass[1 - parity(start)]);
    }
    assert.ok(largestAllowed > .2, `Expected populated allowed sector, got ${largestAllowed}`);
    assert.ok(largestForbidden < 1e-22, `Forbidden joint probability ${largestForbidden}`);
  }
});

test('one joint Born draw samples both registers and either controller bit can accompany a rest', () => {
  const components = controlled(2);
  const [{ model }] = components;
  const time = .71;
  const expected = energySectorSolution(chain)(time * omegaT, 2);
  let prefix = 0;
  let audibleRest;
  let final;
  for (const mask of model.states) {
    const { re, im } = expected(mask);
    const p = re * re + im * im;
    if (mask === 0) audibleRest = p;
    if (mask === bit) audibleRest += p;
    if (p > 1e-10) {
      const draw = () => prefix + p / 2;
      const result = weakReadouts(components, [0, time], { ...noCollapse, captureState: true, chordDraw: draw });
      assert.equal(result.frames[1].mask, mask);
      close(result.frames[1].sampleProbability, p);
      if (final) assert.deepEqual(result.finalStates, final);
      final = result.finalStates;
      if (mask === bit) {
        const fresh = freshReadout(components, time, { flipPoint: null, chordDraw: draw, collapseDraw: () => 0 });
        assert.equal(fresh.mask, bit);
        assert.equal(fresh.after.rest, 1);
      }
    }
    prefix += p;
  }
  close(prefix, 1);
  const frame = weakReadouts(components, [0, time], { ...noCollapse, captureState: true }).frames[1];
  close(frame.before.rest, audibleRest);
  close(frame.after.rest, audibleRest);
  close(restChance(model, null, false), model.probabilities(0, 1)[0] + model.probabilities(0, 1)[model.controllerOnlyIndex]);
});

test('the reversal preset uses the fixed clock, carries the controller, and sounds only the sampled pitches', async () => {
  const app = loadApp({ autonomous: true, flip: 500, strength: 100, controlCoupling: 7 }, { random: () => .3 });
  await app.change('experiment', 'reversal');
  assert.equal(app.ui.evolution.value, 'controlled');
  assert.equal(app.ui['controller-controls'].hidden, false);
  assert.equal(app.ui['phase-controls'].hidden, true);
  assert.equal(app.ui['initial-configuration'].value, '000000');
  assert.equal(app.builds.at(-1).controlCoupling, 2);
  assert.deepEqual(app.builds.at(-1).blocked, chain);
  await app.ui.play.fire('click');
  assert.equal(app.ui['control-coupling'].disabled, true);
  let sawControllerOn = false;
  for (let i = 0; i < 530; i++) {
    app.tick(.01);
    sawControllerOn ||= app.ui['state-sample'].textContent.endsWith('Controller 1');
  }
  const [first, second] = app.trajectories;
  assert.equal(first.flipPoint, null);
  assert.equal(first.strength, 0);
  assert.equal(first.probes.length, 0);
  assert.ok(sawControllerOn);
  assert.match(app.ui['state-bars'].innerHTML, /aria-label="Controller:/);
  assert.equal(second.initialStates, first.finalStates);
  const pitches = [48, 52, 55, 60, 64, 67];
  const masks = [...first.masks.slice(0, 32), second.masks[0]];
  assert.ok(masks.includes(bit), 'Fixture includes a rest with the controller on');
  for (const [i, mask] of masks.entries()) {
    const heard = app.voices.filter(voice => Math.abs(voice.start - (.12 + i * .16)) < 1e-8).map(voice => voice.pitch);
    assert.deepEqual(heard, pitches.filter((_, site) => mask & (1 << site)), `Sample ${i + 1}`);
  }
  await app.ui.play.fire('click');
  assert.equal(app.ui['control-coupling'].disabled, false);
  await app.change('control-coupling', 0);
  const restored = loadApp(app.saved());
  assert.equal(restored.builds.at(-1).controlCoupling, 0);
  assert.equal(restored.ui['coupling-value'].textContent, '0');
  restored.ui.autonomous.checked = false;
  await restored.ui.autonomous.fire('change');
  assert.equal(restored.ui.evolution.value, 'resonant');
  assert.equal(restored.ui['controller-controls'].hidden, true);
  await restored.change('evolution', 'controlled');
  assert.equal(restored.ui.autonomous.checked, true);
  assert.equal(restored.ui['ending-panel'].hidden, true);
});
