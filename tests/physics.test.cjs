const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gridPoints, distance, blockade, buildPhysics, readout, restChance, weakReadouts } = require('../physics.js');

const drive = 1.92;
const chain = [2, 5, 2];
const chainStates = [0, 1, 2, 4, 5];
const chainFlips = [[1, 2, 3], [0, 4], [0], [0, 4], [1, 3]];

function close(actual, expected, tolerance = 1e-11) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `Expected ${expected} ± ${tolerance}, got ${actual}`);
}

function basis(mask) {
  const index = chainStates.indexOf(mask);
  return Array.from({ length: 2 * chainStates.length }, (_, i) => Number(i === index));
}

// Independent reference for the three-atom chain. Integrate the complex
// Schrödinger equation with RK4 and keep the real and imaginary parts separate.
function evolve(state, duration) {
  const size = chainStates.length;
  const steps = Math.max(1, Math.ceil(Math.abs(duration) * 512));
  const step = duration / steps;
  const rate = vector => vector.map((_, index) => {
    const offset = index < size ? size : 0;
    const sign = index < size ? 1 : -1;
    const sum = chainFlips[index % size].reduce((total, neighbor) => total + vector[offset + neighbor], 0);
    return sign * drive * sum;
  });
  const add = (vector, slope, amount) => vector.map((value, i) => value + amount * slope[i]);
  let vector = state;
  for (let i = 0; i < steps; i++) {
    const k1 = rate(vector);
    const k2 = rate(add(vector, k1, step / 2));
    const k3 = rate(add(vector, k2, step / 2));
    const k4 = rate(add(vector, k3, step));
    vector = vector.map((value, i) => value + step * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]) / 6);
  }
  return vector;
}

function squaredAmplitude(vector, index) {
  return vector[index] ** 2 + vector[index + chainStates.length] ** 2;
}

test('blockade uses scaled distance and excludes pairs exactly at the radius', () => {
  close(distance({ x: 0, y: 0 }, { x: 3, y: 7.2 }), 5);
  const points = [{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 0, y: 36 }];
  assert.deepEqual(blockade(points), { bonds: [[0, 2]], blocked: [4, 0, 1] });
  assert.deepEqual(blockade([points[0], { x: 21.999, y: 0 }]).bonds, [[0, 1]]);
});

test('the basis contains every allowed bit string exactly once', () => {
  const cases = [[chain, chainStates], [[6, 5, 3], [0, 1, 2, 4]]];
  for (const [graph, expected] of cases) {
    const [{ model }] = buildPhysics(graph);
    assert.deepEqual([...model.states].sort((a, b) => a - b), expected);
    assert.equal(model.states[0], 0);
  }
});

test('one atom matches the analytical Rabi oscillation', () => {
  const [{ model }] = buildPhysics([0]);
  for (const time of [0, 0.18, 0.5, 1, -0.73]) {
    const [ground, excited] = model.probabilities(0, time);
    close(ground, Math.cos(drive * time) ** 2);
    close(excited, Math.sin(drive * time) ** 2);
  }
});

test('a blockaded pair oscillates at sqrt(2) times the single-atom rate', () => {
  const [{ model }] = buildPhysics([2, 1]);
  assert.equal(model.states.includes(3), false);
  for (const time of [0.16, 0.53, 0.9]) {
    const probabilities = model.probabilities(0, time);
    const angle = Math.SQRT2 * drive * time;
    close(probabilities[0], Math.cos(angle) ** 2);
    for (const mask of [1, 2]) close(probabilities[model.states.indexOf(mask)], Math.sin(angle) ** 2 / 2);
  }
});

test('disconnected groups factorize with one drive strength for the whole register', () => {
  const components = buildPhysics([4, 0, 1, 0, 0]);
  assert.deepEqual(components.map(component => component.sites), [[0, 2], [1], [3], [4]]);
  const time = 0.6;
  const angle = 3.84 * time / Math.sqrt(5);
  const allGround = components.reduce((p, { model }) => p * model.probabilities(0, time)[0], 1);
  close(allGround, Math.cos(Math.SQRT2 * angle) ** 2 * Math.cos(angle) ** 6);
  const freePair = buildPhysics([0, 0]);
  const bothExcited = freePair.reduce((p, { model }) => p * model.probabilities(0, time)[1], 1);
  close(bothExcited, Math.sin(drive * time) ** 4);
});

test('chain probabilities agree with the independent integrator for every basis input', () => {
  const [{ model }] = buildPhysics(chain);
  for (const start of chainStates) {
    for (const time of [-0.83, 0.28, 1]) {
      const reference = evolve(basis(start), time);
      const probabilities = model.probabilities(start, time);
      for (const [i, mask] of model.states.entries()) {
        close(probabilities[i], squaredAmplitude(reference, chainStates.indexOf(mask)), 2e-9);
      }
      close(probabilities.reduce((a, b) => a + b, 0), 1);
    }
  }
});

test('coherent phase flips agree with a forward evolution followed by its signed reverse', () => {
  const [{ model }] = buildPhysics(chain);
  for (const f of [0, 0.23, 0.5, 0.77, 1]) {
    const first = evolve(basis(0), f);
    const ending = evolve(first, -(1 - f));
    close(restChance(model, f, false), squaredAmplitude(ending, 0), 2e-9);
  }
  assert.equal(restChance(model, 0.5, false), 1);
  close(restChance(model, null, false), restChance(model, 1, false));
});

test('dephasing gives a population-weighted return and a sum of squares at halfway', () => {
  const [{ model }] = buildPhysics(chain);
  for (const f of [0.23, 0.5, 0.81]) {
    const first = evolve(basis(0), f);
    const reference = chainStates.reduce((probability, mask, index) => {
      const branch = evolve(basis(mask), -(1 - f));
      return probability + squaredAmplitude(first, index) * squaredAmplitude(branch, 0);
    }, 0);
    close(restChance(model, f, true), reference, 2e-9);
  }
  const midpoint = model.probabilities(0, 0.5);
  close(restChance(model, 0.5, true), midpoint.reduce((total, p) => total + p * p, 0));
});

test('readout uses Born probabilities and samples the dephased branch after the flip', () => {
  const [{ model }] = buildPhysics([2, 1]);
  const time = Math.PI / (2 * Math.SQRT2 * drive);
  // At this time the pair is entirely in an equal superposition of its two single excitations.
  const low = readout(model, time, null, false, 0.25, 0);
  const high = readout(model, time, null, false, 0.75, 0);
  assert.deepEqual([low, high].sort((a, b) => a - b), [1, 2]);
  assert.equal(readout(model, time, time, true, 0.25, 0.75), low);
  assert.equal(readout(model, time + 0.0001, time, true, 0.25, 0.75), high);
  for (const draw of [0, 0.33, 0.99]) assert.equal(readout(model, 1, 0.5, false, draw, 0), 0);
});

test('the default layout reproduces the guide’s three ending probabilities', () => {
  const { bonds, blocked } = blockade(gridPoints(8));
  const [{ model }] = buildPhysics(blocked);
  assert.equal(bonds.length, 16);
  assert.equal(model.states.length, 21);
  assert.equal((100 * restChance(model, 0.25, false)).toFixed(2), '0.21');
  assert.equal(restChance(model, 0.5, false), 1);
  assert.equal(Math.round(100 * restChance(model, 0.5, true)), 6);
});

test('the 24-atom grid preserves probability mass and the blocked-pair constraint', () => {
  const { bonds, blocked } = blockade(gridPoints(24));
  const components = buildPhysics(blocked);
  assert.ok(components);
  assert.equal(components.reduce((count, component) => count + component.sites.length, 0), 24);
  assert.equal(components.length, 1);
  const [{ model, sites }] = components;
  const localBonds = bonds.map(([a, b]) => [sites.indexOf(a), sites.indexOf(b)]);
  assert.ok(model.states.every(mask => localBonds.every(([a, b]) => !(mask & (1 << a)) || !(mask & (1 << b)))));
  for (const time of [0.25, 0.71, 1]) {
    const probabilities = model.probabilities(0, time);
    assert.ok(probabilities.every(p => p >= 0 && p <= 1));
    close(probabilities.reduce((total, p) => total + p, 0), 1, 1e-8);
  }
});

const chordDraw = (beat, site) => ((23 * beat + 47 * site + 19) % 101) / 101;
const probeDraw = (beat, site) => ((31 * beat + 29 * site + 7) % 97) / 97;

test('zero-strength trajectories match fresh shots, including a flip between beats', () => {
  const times = [0, 0.08, 0.21, 0.41, 0.68, 1];
  const components = buildPhysics([...chain, 0]);
  for (const flipPoint of [null, 0.31, 0.5, 1]) {
    const result = weakReadouts(components, times, {
      flipPoint, strength: 0, chordDraw,
      probeDraw() { assert.fail('Zero-strength probes leave the trajectory untouched'); },
    });
    close(result.rest, components.reduce((probability, { model }) => probability * restChance(model, flipPoint, false), 1));
    for (const [beat, time] of times.entries()) {
      const expected = components.reduce((mask, { sites, model }) => {
        const shot = readout(model, time, flipPoint, false, chordDraw(beat, sites[0]), 0);
        return sites.reduce((bits, site, index) => bits | (((shot >> index) & 1) << site), mask);
      }, 0);
      assert.equal(result.masks[beat], expected);
    }
  }
});

test('a single midpoint probe gives the closed-form conditional echo for either outcome', () => {
  const components = buildPhysics([0]);
  const p0 = Math.cos(drive / 2) ** 2;
  const p1 = 1 - p0;
  for (const strength of [0.35, 0.73, 1]) {
    const high = (1 + strength) / 2;
    const low = (1 - strength) / 2;
    let average = 0;
    for (const [ground, excited, draw] of [[high, low, 0], [low, high, 0.999]]) {
      const weight = p0 * ground + p1 * excited;
      const expected = (p0 * Math.sqrt(ground) + p1 * Math.sqrt(excited)) ** 2 / weight;
      const result = weakReadouts(components, [0, 0.5, 1], {
        flipPoint: 0.5, strength, chordDraw, probeDraw: () => draw,
      });
      close(result.rest, expected);
      average += weight * result.rest;
    }
    close(average, p0 ** 2 + p1 ** 2 + 2 * p0 * p1 * Math.sqrt(1 - strength ** 2));
  }
});

test('successive probes carry the history of a complex state through a live phase flip', () => {
  const components = buildPhysics(chain);
  const times = [0, 0.16, 0.37, 0.53, 0.81, 1];
  const flipPoint = 0.46;
  const strength = 0.52;
  const options = { flipPoint, strength, chordDraw, probeDraw };
  const trajectory = weakReadouts(components, times, options);
  const continuousDrive = weakReadouts(components, times, { ...options, flipPoint: null });
  assert.deepEqual(trajectory.masks.slice(0, 3), continuousDrive.masks.slice(0, 3));

  let state = basis(0);
  for (let beat = 1; beat < times.length; beat++) {
    const from = times[beat - 1];
    const to = times[beat];
    const forward = Math.max(0, Math.min(to, flipPoint) - from);
    const reverse = Math.max(0, to - Math.max(from, flipPoint));
    state = evolve(evolve(state, forward), -reverse);
    if (beat === times.length - 1) break;
    for (let site = 0; site < 3; site++) {
      const groundFactors = chainStates.map(mask => (1 + ((mask >> site) & 1 ? -strength : strength)) / 2);
      const ground = groundFactors.reduce((total, factor, i) => total + factor * squaredAmplitude(state, i), 0);
      const positive = probeDraw(beat, site) < ground;
      state = state.map((value, i) => value * Math.sqrt(positive ? groundFactors[i % chainStates.length] : 1 - groundFactors[i % chainStates.length]));
      const norm = Math.hypot(...state);
      state = state.map(value => value / norm);
    }
  }
  close(trajectory.rest, squaredAmplitude(state, 0), 2e-9);
});

test('weak trajectories on the 24-atom board always sample blockade-allowed chords', () => {
  const { bonds, blocked } = blockade(gridPoints(24));
  const components = buildPhysics(blocked);
  const times = Array.from({ length: 17 }, (_, i) => i / 16);
  for (const strength of [0.4, 1]) {
    const result = weakReadouts(components, times, { flipPoint: 0.5, strength, chordDraw, probeDraw });
    assert.equal(result.masks[0], 0);
    assert.ok(result.rest >= 0 && result.rest <= 1);
    assert.ok(result.masks.every(mask => bonds.every(([a, b]) => !(mask & (1 << a)) || !(mask & (1 << b)))));
  }
});
