const assert = require('node:assert/strict');
const { test } = require('node:test');
const { evolutions, buildPhysics, gridPoints, blockade, restChance, readout, weakReadouts } = require('../physics.js');
const { referenceSystem, densityFromState, evolveDensity, unobservedProbe } = require('./helpers/reference.cjs');

const modes = ['resonant', 'detuned', 'staggered', 'independent'];
const close = (actual, expected, tolerance = 3e-11) => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
  `Expected ${expected} ± ${tolerance}, got ${actual}`);
const localMask = (mask, sites) => sites.reduce((bits, site, i) => bits | (((mask >> site) & 1) << i), 0);
const globalMask = (mask, sites) => sites.reduce((bits, site, i) => bits | (((mask >> i) & 1) << site), 0);
const sum = values => values.reduce((total, value) => total + value, 0);

function graph(count, edges) {
  const blocked = Array(count).fill(0);
  let edge = 0;
  for (let a = 0; a < count; a++) {
    for (let b = a + 1; b < count; b++, edge++) {
      if (edges & (1 << edge)) {
        blocked[a] |= 1 << b;
        blocked[b] |= 1 << a;
      }
    }
  }
  return blocked;
}

for (const evolution of modes) {
  test(`${evolution}: every graph through four atoms matches the independent Hamiltonian for both drive signs`, () => {
    for (let count = 1; count <= 4; count++) {
      for (let edges = 0; edges < 2 ** (count * (count - 1) / 2); edges++) {
        const blocked = graph(count, edges);
        const components = buildPhysics(blocked, evolution);
        for (const driveSign of [1, -1]) {
          const reference = referenceSystem(blocked, { evolution, driveSign });
          const actualBasis = components.reduce((joint, { sites, model }) =>
            joint.flatMap(mask => model.states.map(value => mask | globalMask(value, sites))), [0]);
          assert.deepEqual(actualBasis.sort((a, b) => a - b), reference.states);
          for (const start of reference.states) {
            for (const time of [-0.61, 0.29, 1]) {
              const expected = reference.probabilities(reference.evolve(reference.basis(start), time));
              const factors = components.map(({ sites, model }) => model.probabilities(localMask(start, sites), time, driveSign));
              const actual = reference.states.map(mask => components.reduce((chance, { sites, model }, i) =>
                chance * factors[i][model.states.indexOf(localMask(mask, sites))], 1));
              close(sum(actual), 1);
              actual.forEach((value, i) => close(value, expected[i]));
            }
          }
        }
      }
    }
  });

  test(`${evolution}: coherent and dephased phase flips agree with the density matrix reference`, () => {
    for (const blocked of [[2, 5, 2], [4, 0, 1, 0, 0]]) {
      const plus = referenceSystem(blocked, { evolution });
      const minus = referenceSystem(blocked, { evolution, driveSign: -1 });
      const components = buildPhysics(blocked, evolution);
      for (const flip of [0, 0.23, 0.5, 0.77, 1]) {
        const first = plus.evolve(plus.basis(), flip);
        const ending = minus.evolve(first, 1 - flip);
        close(components.reduce((p, { model }) => p * restChance(model, flip, false), 1), plus.probabilities(ending)[0]);
        const rho = densityFromState(first);
        for (let i = 0; i < plus.states.length; i++) {
          for (let j = 0; j < plus.states.length; j++) {
            if (i !== j) rho.re[i][j] = rho.im[i][j] = 0;
          }
        }
        const dephased = evolveDensity(rho, minus.unitary(1 - flip));
        close(components.reduce((p, { model }) => p * restChance(model, flip, true), 1), dephased.re[0][0]);
        close(sum(dephased.re.map((row, i) => row[i])), 1);
      }
    }
  });

  test(`${evolution}: zero-strength trajectories and fresh-shot probabilities agree across off-beat flips`, () => {
    const components = buildPhysics([4, 0, 1, 0, 0], evolution);
    const times = [0, 0.13, 0.32, 0.71, 1];
    const chordDraw = (beat, site) => ((beat * 31 + site * 17 + 7) % 101) / 101;
    for (const flipPoint of [null, 0, 0.27, 0.5, 1]) {
      const result = weakReadouts(components, times, {
        flipPoint, strength: 0, chordDraw,
        probeDraw() { assert.fail('Zero-strength probes must not change the state'); },
      });
      close(result.rest, components.reduce((p, { model }) => p * restChance(model, flipPoint, false), 1));
      times.forEach((time, beat) => {
        const expected = components.reduce((bits, { sites, model }) => bits |
          globalMask(readout(model, time, flipPoint, false, chordDraw(beat, sites[0]), 0), sites), 0);
        assert.equal(result.masks[beat], expected);
      });
    }
  });

  test(`${evolution}: a complete weak-probe ensemble matches the independent quantum channel`, () => {
    // Include a nontrivial BFS reorder so alternating detuning is checked in
    // register order, rather than accidentally following component traversal.
    const blocked = [12, 4, 3, 1];
    const plus = referenceSystem(blocked, { evolution });
    const minus = referenceSystem(blocked, { evolution, driveSign: -1 });
    const components = buildPhysics(blocked, evolution);
    const times = [0, 0.37, 1];
    const flipPoint = 0.53;
    for (const strength of [0.43, 1]) {
      let totalWeight = 0;
      let average = 0;
      for (let outcomes = 0; outcomes < 2 ** blocked.length; outcomes++) {
        let state = plus.evolve(plus.basis(), times[1]);
        let weight = 1;
        for (let site = 0; site < blocked.length; site++) {
          const branch = plus.probe(state, site, strength, outcomes & (1 << site) ? -1 : 1);
          weight *= branch.weight;
          if (weight < 1e-14) break;
          state = branch.state;
        }
        if (weight < 1e-14) continue;
        state = minus.evolve(plus.evolve(state, flipPoint - times[1]), 1 - flipPoint);
        const result = weakReadouts(components, times, {
          flipPoint, strength, chordDraw: () => 0.63,
          probeDraw: (_, site) => outcomes & (1 << site) ? 1 - Number.EPSILON : 0,
        });
        close(result.rest, plus.probabilities(state)[0]);
        totalWeight += weight;
        average += weight * result.rest;
      }
      close(totalWeight, 1);
      let rho = densityFromState(plus.evolve(plus.basis(), times[1]));
      for (let site = 0; site < blocked.length; site++) rho = unobservedProbe(rho, plus.states, site, strength);
      rho = evolveDensity(rho, plus.unitary(flipPoint - times[1]));
      rho = evolveDensity(rho, minus.unitary(1 - flipPoint));
      close(average, rho.re[0][0]);
    }
  });

  test(`${evolution}: successive probes before and after a live flip preserve the correct complex history`, () => {
    const blocked = [12, 4, 3, 1];
    const plus = referenceSystem(blocked, { evolution });
    const minus = referenceSystem(blocked, { evolution, driveSign: -1 });
    const components = buildPhysics(blocked, evolution);
    const times = [0, 0.17, 0.41, 0.63, 0.83, 1];
    const chordDraw = (beat, site) => ((beat * 31 + site * 13 + 17) % 101) / 101;
    const probeDraw = (beat, site) => ((beat * 23 + site * 19 + 7) % 97) / 97;
    for (const strength of [0.57, 1]) {
      for (const flipPoint of [null, 0.36, 0.5]) {
        const trajectory = weakReadouts(components, times, { flipPoint, strength, chordDraw, probeDraw });
        let state = plus.basis();
        for (let beat = 0; beat < times.length; beat++) {
          const from = times[beat - 1] ?? 0;
          const to = times[beat];
          if (flipPoint === null || to <= flipPoint) state = plus.evolve(state, to - from);
          else if (from >= flipPoint) state = minus.evolve(state, to - from);
          else state = minus.evolve(plus.evolve(state, flipPoint - from), to - flipPoint);
          if (beat > 0 && beat < times.length - 1) {
            // Diagonal probe operators commute for fixed outcomes, but mapping
            // sequential random draws to correlated outcomes depends on order.
            for (const site of components.flatMap(component => component.sites)) {
              const ground = plus.probe(state, site, strength, 1);
              state = probeDraw(beat, site) < ground.weight ? ground.state : plus.probe(state, site, strength, -1).state;
            }
          }
          const probabilities = plus.probabilities(state);
          close(sum(probabilities), 1);
          const expectedMask = components.reduce((bits, { sites, model }) => {
            let cumulative = 0;
            const selected = model.states.find(local => {
              cumulative += probabilities.reduce((p, chance, i) =>
                p + (localMask(plus.states[i], sites) === local ? chance : 0), 0);
              return chordDraw(beat, sites[0]) < cumulative;
            });
            assert.notEqual(selected, undefined);
            return bits | globalMask(selected, sites);
          }, 0);
          assert.equal(trajectory.masks[beat], expectedMask);
          if (beat === times.length - 1) close(trajectory.rest, probabilities[0]);
        }
      }
    }
  });
}

for (const evolution of ['detuned', 'staggered']) {
  test(`${evolution}: complex amplitudes, norm, and inverse evolution agree with the independent solver`, () => {
    const blocked = [12, 4, 3, 1];
    const [{ model, sites }] = buildPhysics(blocked, evolution);
    for (const driveSign of [1, -1]) {
      const reference = referenceSystem(blocked, { evolution, driveSign });
      const input = model.initial();
      input.re.forEach((_, i) => { input.re[i] = Math.sin(i + 0.4); input.im[i] = Math.cos(2 * i); });
      const norm = Math.sqrt(sum(model.populations(input)));
      input.re.forEach((_, i) => { input.re[i] /= norm; input.im[i] /= norm; });
      const original = structuredClone(input);
      const state = { re: reference.states.map(() => 0), im: reference.states.map(() => 0) };
      model.states.forEach((mask, i) => {
        const index = reference.states.indexOf(globalMask(mask, sites));
        state.re[index] = input.re[i];
        state.im[index] = input.im[i];
      });
      for (const duration of [-1, 0, 0.38, 1]) {
        const actual = model.advance(input, duration, driveSign);
        const expected = reference.evolve(state, duration);
        const reversed = model.advance(actual, -duration, driveSign);
        const split = model.advance(model.advance(input, 0.17, driveSign), duration - 0.17, driveSign);
        close(sum(model.populations(actual)), 1);
        model.states.forEach((mask, i) => {
          const index = reference.states.indexOf(globalMask(mask, sites));
          for (const part of ['re', 'im']) {
            close(actual[part][i], expected[part][index]);
            close(reversed[part][i], input[part][i]);
            close(split[part][i], actual[part][i]);
          }
        });
      }
      assert.deepEqual(input, original);
    }
  });
}

test('uniform detuning matches closed-form single-atom and collective two-atom Rabi oscillations', () => {
  const gamma = 1.92;
  const delta = gamma;
  for (const count of [1, 2]) {
    const [{ model }] = buildPhysics(count === 1 ? [0] : [2, 1], 'detuned');
    const coupling = Math.sqrt(count) * gamma;
    const rate = Math.hypot(coupling, delta / 2);
    for (const time of [-1, 0, 0.43, 1]) {
      const excitation = (coupling / rate) ** 2 * Math.sin(rate * time) ** 2;
      const probabilities = model.probabilities(0, time);
      close(probabilities[0], 1 - excitation);
      model.states.forEach((mask, i) => { if (mask) close(probabilities[i], excitation / count); });
    }
  }
});

test('a halfway phase flip keeps detuning on and matches the analytical imperfect echo', () => {
  const gamma = 1.92;
  const delta = gamma;
  const rate = Math.hypot(gamma, delta / 2);
  const expectedRest = 1 - gamma ** 2 * delta ** 2 / rate ** 4 * Math.sin(rate / 2) ** 4;
  for (const evolution of ['detuned', 'staggered']) {
    const [{ model }] = buildPhysics([0], evolution);
    close(restChance(model, 0.5, false), expectedRest);
    assert.ok(expectedRest < 0.9);
  }
  for (const evolution of ['resonant', 'independent']) {
    const [{ model }] = buildPhysics([0], evolution);
    close(restChance(model, 0.5, false), 1);
  }
});

test('independent atoms allow every chord and retain the whole-register drive rate', () => {
  const blocked = Array.from({ length: 24 }, (_, site) => (2 ** 24 - 1) ^ (1 << site));
  const components = buildPhysics(blocked, 'independent');
  assert.equal(components.length, 24);
  const gamma = 3.84 / Math.sqrt(24);
  components.forEach(({ sites, model }, site) => {
    assert.deepEqual(sites, [site]);
    assert.deepEqual(model.states, [0, 1]);
    close(model.probabilities(0, 1)[1], Math.sin(gamma) ** 2);
  });
  const result = weakReadouts(components, [0, 1], {
    flipPoint: null, strength: 0, chordDraw: () => 1 - Number.EPSILON,
  });
  assert.equal(result.masks[1], 2 ** 24 - 1);
  close(result.rest, Math.cos(gamma) ** 48);
});

test('detuned 24-atom trajectories conserve raw probability and obey blockade for weak and projective probes', () => {
  const { blocked, bonds } = blockade(gridPoints(24));
  const times = Array.from({ length: 17 }, (_, i) => i / 16);
  for (const evolution of ['detuned', 'staggered']) {
    const components = buildPhysics(blocked, evolution);
    const [{ model }] = components;
    for (const sign of [1, -1]) close(sum(model.probabilities(0, 1, sign)), 1, 2e-10);
    for (const strength of [0, 0.48, 1]) {
      const result = weakReadouts(components, times, {
        flipPoint: 0.43, strength,
        chordDraw: (beat, site) => ((beat * 19 + site * 23 + 3) % 101) / 101,
        probeDraw: (beat, site) => ((beat * 29 + site * 17 + 13) % 97) / 97,
      });
      assert.ok(Number.isFinite(result.rest) && result.rest >= 0 && result.rest <= 1 + 2e-10);
      assert.ok(result.masks.every(mask => bonds.every(([a, b]) => !(mask & (1 << a)) || !(mask & (1 << b)))));
    }
  }
});

test('unknown Hamiltonians fail explicitly and legacy calls still select the resonant model', () => {
  assert.deepEqual(Object.keys(evolutions), [...modes, 'long-range', 'rydberg', 'controlled']);
  assert.throws(() => buildPhysics([0], 'invalid'), RangeError);
  assert.throws(() => buildPhysics([0], '__proto__'), RangeError);
  const [{ model: legacy }] = buildPhysics([2, 1]);
  const [{ model: selected }] = buildPhysics([2, 1], 'resonant');
  assert.deepEqual(legacy.probabilities(0, 0.7), selected.probabilities(0, 0.7));
});
