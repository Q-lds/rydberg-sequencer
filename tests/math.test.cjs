const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildPhysics, readout, restChance, weakReadouts, boardMask } = require('../physics.js');
const { referenceSystem, densityFromState, evolveDensity, unobservedProbe } = require('./helpers/reference.cjs');

function close(actual, expected, tolerance = 2e-11) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `Expected ${expected} ± ${tolerance}, got ${actual}`);
}

function distribution(values) {
  assert.ok(values.every(value => Number.isFinite(value) && value >= -1e-12 && value <= 1 + 1e-12));
  close(values.reduce((sum, value) => sum + value, 0), 1);
}

function localMask(mask, sites) {
  return sites.reduce((bits, site, i) => bits | (((mask >> site) & 1) << i), 0);
}

function globalMask(mask, sites) {
  return sites.reduce((bits, site, i) => bits | (((mask >> i) & 1) << site), 0);
}

function graphFromEdges(count, edgeBits) {
  const blocked = Array(count).fill(0);
  let edge = 0;
  for (let a = 0; a < count; a++) {
    for (let b = a + 1; b < count; b++, edge++) {
      if (!(edgeBits & (1 << edge))) continue;
      blocked[a] |= 1 << b;
      blocked[b] |= 1 << a;
    }
  }
  return blocked;
}

function even(mask) {
  let parity = 0;
  for (; mask; mask &= mask - 1) parity ^= 1;
  return parity === 0;
}

test('the independent spectral reference reproduces signed analytical single-atom amplitudes', () => {
  const reference = referenceSystem([0]);
  for (const time of [-1, -0.3, 0, 0.4, 1]) {
    const state = reference.evolve(reference.basis(), time);
    close(state.re[0], Math.cos(1.92 * time));
    close(state.im[1], -Math.sin(1.92 * time));
    close(state.re[1], 0);
    close(state.im[0], 0);
  }
});

test('every graph through four atoms and every basis input agree with dense Hamiltonian evolution', () => {
  let graphs = 0;
  for (let count = 1; count <= 4; count++) {
    for (let edges = 0; edges < 2 ** (count * (count - 1) / 2); edges++) {
      const blocked = graphFromEdges(count, edges);
      const reference = referenceSystem(blocked);
      const components = buildPhysics(blocked);
      const basis = components.reduce((joint, { sites, model }) =>
        joint.flatMap(mask => model.states.map(local => mask | globalMask(local, sites))), [0]);
      assert.deepEqual(basis.sort((a, b) => a - b), reference.states);
      for (const input of reference.states) {
        for (const time of [-0.83, 0, 0.37, 1]) {
          const expected = reference.probabilities(reference.evolve(reference.basis(input), time));
          const factors = components.map(({ sites, model }) => model.probabilities(localMask(input, sites), time));
          const actual = reference.states.map(mask => components.reduce((probability, { sites, model }, i) =>
            probability * factors[i][model.states.indexOf(localMask(mask, sites))], 1));
          distribution(actual);
          actual.forEach((probability, i) => close(probability, expected[i]));
        }
      }
      graphs++;
    }
  }
  assert.equal(graphs, 75);
});

test('collective bright and dark states have the analytical rates through the 24-atom limit', () => {
  for (const count of [2, 4, 8, 16, 24]) {
    const blocked = Array.from({ length: count }, (_, site) => (2 ** count - 1) ^ (1 << site));
    const [{ model }] = buildPhysics(blocked);
    assert.equal(model.states.length, count + 1);
    const gamma = 3.84 / Math.sqrt(Math.max(4, count));
    for (const time of [-1, 0, 0.23, 0.5, 1]) {
      const angle = Math.sqrt(count) * gamma * time;
      const fromGround = model.probabilities(0, time);
      const fromExcited = model.probabilities(1, time);
      distribution(fromGround);
      distribution(fromExcited);
      for (const [i, mask] of model.states.entries()) {
        close(fromGround[i], mask === 0 ? Math.cos(angle) ** 2 : Math.sin(angle) ** 2 / count);
        const amplitude = (Math.cos(angle) - 1) / count + Number(mask === 1);
        close(fromExcited[i], mask === 0 ? Math.sin(angle) ** 2 / count : amplitude ** 2);
      }
    }
  }
});

test('state propagation preserves signed amplitudes, norm, composition, and its input', () => {
  for (const blocked of [[2, 5, 10, 4], [14, 1, 1, 1], [6, 5, 3]]) {
    const [{ sites, model }] = buildPhysics(blocked);
    const reference = referenceSystem(blocked);
    const input = Float64Array.from(model.states, (_, i) => Math.sin(3 * i + 0.2));
    const norm = Math.hypot(...input);
    input.forEach((value, i) => { input[i] = value / norm; });
    const original = input.slice();
    const state = { re: reference.states.map(() => 0), im: reference.states.map(() => 0) };
    for (const [i, mask] of model.states.entries()) {
      const global = globalMask(mask, sites);
      state[even(global) ? 're' : 'im'][reference.states.indexOf(global)] = input[i];
    }
    for (const duration of [-1, -0.36, 0, 0.61, 1]) {
      const actual = model.advance(input, duration);
      const expected = reference.evolve(state, duration);
      close(Math.hypot(...actual), 1);
      for (const [i, mask] of model.states.entries()) {
        const global = globalMask(mask, sites);
        const index = reference.states.indexOf(global);
        close(actual[i], expected[even(global) ? 're' : 'im'][index]);
        close(expected[even(global) ? 'im' : 're'][index], 0);
      }
      const reversed = model.advance(actual, -duration);
      const split = model.advance(model.advance(input, 0.31), duration - 0.31);
      actual.forEach((value, i) => {
        close(reversed[i], input[i]);
        close(split[i], value);
      });
    }
    assert.deepEqual(input, original);
  }
});

test('dephased endings agree with an explicit density matrix channel on connected and disconnected graphs', () => {
  for (const blocked of [[2, 5, 2], [14, 1, 1, 1], [4, 0, 1, 0, 0]]) {
    const reference = referenceSystem(blocked);
    const components = buildPhysics(blocked);
    for (const flip of [0, 0.17, 0.5, 0.79, 1]) {
      const before = reference.evolve(reference.basis(), flip);
      const rho = densityFromState(before);
      for (let i = 0; i < reference.states.length; i++) {
        for (let j = 0; j < reference.states.length; j++) {
          if (i !== j) rho.re[i][j] = rho.im[i][j] = 0;
        }
      }
      const ending = evolveDensity(rho, reference.unitary(-(1 - flip)));
      const actual = components.reduce((joint, { model }) => joint * restChance(model, flip, true), 1);
      close(actual, ending.re[0][0]);
      distribution(ending.re.map((row, i) => row[i]));
    }
  }
});

test('Born sampling covers every CDF interval before and after a dephasing event', () => {
  const blocked = [2, 5, 2];
  const [{ sites, model }] = buildPhysics(blocked);
  const reference = referenceSystem(blocked);
  const flip = 0.31;
  const population = state => model.states.map(mask =>
    reference.probabilities(state)[reference.states.indexOf(globalMask(mask, sites))]);
  function checkIntervals(probabilities, sample) {
    let cumulative = 0;
    probabilities.forEach((probability, i) => {
      if (probability > 1e-12) assert.equal(sample(cumulative + probability / 2), model.states[i]);
      cumulative += probability;
    });
    close(cumulative, 1);
  }
  for (const time of [0, 0.2, flip, 0.69, 1]) {
    const signed = time <= flip ? time : flip - (time - flip);
    checkIntervals(population(reference.evolve(reference.basis(), signed)),
      draw => readout(model, time, flip, false, draw, 0));
    if (time <= flip) {
      checkIntervals(population(reference.evolve(reference.basis(), time)),
        draw => readout(model, time, flip, true, draw, 0.9));
      continue;
    }
    const atFlip = population(reference.evolve(reference.basis(), flip));
    let cumulative = 0;
    for (const [i, probability] of atFlip.entries()) {
      const collapseDraw = cumulative + probability / 2;
      cumulative += probability;
      if (probability <= 1e-12) continue;
      const branch = reference.evolve(reference.basis(globalMask(model.states[i], sites)), -(time - flip));
      checkIntervals(population(branch), draw => readout(model, time, flip, true, draw, collapseDraw));
    }
  }
});

// Reference intervals are split at the physical flip, independently of the
// production implementation's cumulative signed-time shortcut.
function interval(reference, state, from, to, flip) {
  if (flip === null) return reference.evolve(state, to - from);
  const forward = Math.max(0, Math.min(to, flip) - from);
  const reverse = Math.max(0, to - Math.max(from, flip));
  return reference.evolve(reference.evolve(state, forward), -reverse);
}

function histories(reference, times, flip, strength) {
  function visit(beat, state, weight, draws, populations) {
    if (beat === times.length) return [{ state, weight, draws, populations }];
    const next = interval(reference, state, times[beat - 1], times[beat], flip);
    function measure(site, current, chance, outcomes) {
      if (site === reference.count || strength === 0 || beat === times.length - 1) {
        return visit(beat + 1, current, chance, outcomes, [...populations, reference.probabilities(current)]);
      }
      return [1, -1].flatMap(outcome => {
        const branch = reference.probe(current, site, strength, outcome);
        if (chance * branch.weight < 1e-14) return [];
        return measure(site + 1, branch.state, chance * branch.weight,
          { ...outcomes, [`${beat}:${site}`]: outcome === 1 ? 0 : 1 - Number.EPSILON });
      });
    }
    return measure(0, next, weight, draws);
  }
  const initial = reference.basis();
  return visit(1, initial, 1, {}, [reference.probabilities(initial)]);
}

test('every weak measurement history agrees with complex Kraus updates and the density matrix ensemble', () => {
  const blocked = [2, 5, 2];
  const reference = referenceSystem(blocked);
  const components = buildPhysics(blocked);
  const [{ sites, model }] = components;
  const times = [0, 0.23, 0.67, 1];
  const chordDraw = beat => [0.17, 0.41, 0.73, 0.91][beat];
  for (const strength of [0, 0.37, 1]) {
    for (const flipPoint of [null, 0, 0.43, 0.5, 1]) {
      const branches = histories(reference, times, flipPoint, strength);
      close(branches.reduce((sum, branch) => sum + branch.weight, 0), 1);
      let average = 0;
      for (const branch of branches) {
        const result = weakReadouts(components, times, {
          flipPoint, strength, chordDraw,
          probeDraw: (beat, site) => {
            assert.ok(Object.hasOwn(branch.draws, `${beat}:${site}`));
            return branch.draws[`${beat}:${site}`];
          },
        });
        const expected = reference.probabilities(branch.state)[0];
        close(result.rest, expected);
        average += branch.weight * result.rest;
        branch.populations.forEach((populations, beat) => {
          distribution(populations);
          let cumulative = 0;
          const selected = model.states.find(mask => {
            cumulative += populations[reference.states.indexOf(globalMask(mask, sites))];
            return chordDraw(beat) < cumulative;
          });
          assert.equal(result.masks[beat], globalMask(selected, sites));
        });
      }
      let rho = densityFromState(reference.basis());
      for (let beat = 1; beat < times.length; beat++) {
        // Build the interval's unitary by evolving each independent basis input.
        const columns = reference.states.map(mask => interval(reference, reference.basis(mask), times[beat - 1], times[beat], flipPoint));
        const u = Object.fromEntries(['re', 'im'].map(part => [part,
          reference.states.map((_, i) => columns.map(column => column[part][i]))]));
        rho = evolveDensity(rho, u);
        if (beat < times.length - 1) {
          for (let site = 0; site < blocked.length; site++) rho = unobservedProbe(rho, reference.states, site, strength);
        }
        distribution(rho.re.map((row, i) => row[i]));
      }
      close(average, rho.re[0][0]);
    }
  }
});

test('readout draws affect the sonification without adding an extra collapse to weak trajectories', () => {
  const components = buildPhysics([2, 5, 2]);
  const times = [0, 0.12, 0.36, 0.71, 1];
  const options = { flipPoint: 0.47, strength: 0.48, probeDraw: () => 0.63 };
  const low = weakReadouts(components, times, { ...options, chordDraw: () => 0 });
  const high = weakReadouts(components, times, { ...options, chordDraw: () => 1 - Number.EPSILON });
  close(low.rest, high.rest);
  assert.notDeepEqual(low.masks, high.masks);
});

test('repeated projective probes reproduce the analytical two-state measurement ensemble', () => {
  const components = buildPhysics([0]);
  for (const intervals of [1, 2, 4, 8]) {
    const times = Array.from({ length: intervals + 1 }, (_, i) => i / intervals);
    const stay = Math.cos(1.92 / intervals) ** 2;
    let average = 0;
    let totalWeight = 0;
    for (let history = 0; history < 2 ** (intervals - 1); history++) {
      let last = 0;
      let weight = 1;
      for (let probe = 0; probe < intervals - 1; probe++) {
        const bit = (history >> probe) & 1;
        weight *= bit === last ? stay : 1 - stay;
        last = bit;
      }
      const result = weakReadouts(components, times, {
        flipPoint: null, strength: 1, chordDraw: () => 0.4,
        probeDraw: beat => ((history >> (beat - 1)) & 1) ? 1 - Number.EPSILON : 0,
      });
      close(result.rest, last === 0 ? stay : 1 - stay);
      totalWeight += weight;
      average += weight * result.rest;
    }
    close(totalWeight, 1);
    close(average, (1 + Math.cos(2 * 1.92 / intervals) ** intervals) / 2);
  }
});

test('disconnected weak trajectories factorize with probes mapped to the original atom indices', () => {
  const components = buildPhysics([4, 0, 1, 0, 0]);
  const times = [0, 0.19, 0.53, 0.82, 1];
  const options = {
    flipPoint: 0.38, strength: 0.61,
    chordDraw: (beat, site) => ((beat * 17 + site * 31 + 13) % 101) / 101,
    probeDraw: (beat, site) => ((beat * 23 + site * 19 + 3) % 97) / 97,
  };
  const joint = weakReadouts(components, times, options);
  const separate = components.map(component => weakReadouts([component], times, options));
  close(joint.rest, separate.reduce((product, result) => product * result.rest, 1));
  joint.masks.forEach((mask, beat) => assert.equal(mask, separate.reduce((bits, result) => bits | result.masks[beat], 0)));
  assert.equal(boardMask([0, 7, 23], 0b101), (1 << 0) | (1 << 23));
});

test('a large allowed component conserves probability and reverses without hiding numerical drift', () => {
  const count = 18;
  const chain = Array.from({ length: count }, (_, i) =>
    (i ? 1 << (i - 1) : 0) | (i < count - 1 ? 1 << (i + 1) : 0));
  const [{ model }] = buildPhysics(chain);
  assert.equal(model.states.length, 6765);
  const input = new Float64Array(model.states.length);
  input[0] = 1;
  for (const time of [-1, 0.5, 1]) {
    const probabilities = model.probabilities(0, time);
    const advanced = model.advance(input, time);
    const reversed = model.advance(advanced, -time);
    distribution(probabilities);
    close(advanced.reduce((sum, amplitude) => sum + amplitude ** 2, 0), 1);
    advanced.forEach((amplitude, i) => {
      close(amplitude ** 2, probabilities[i]);
      close(reversed[i], input[i]);
    });
  }
});

test('empty registers and the connected component size limit are handled explicitly', () => {
  assert.deepEqual(buildPhysics([]), []);
  assert.deepEqual(weakReadouts([], [0, 0.5, 1], { flipPoint: null, strength: 1 }), { masks: [0, 0, 0], rest: 1 });
  // A 19-site chain has 10,946 independent sets, above the 8,192-state cap.
  const chain = Array.from({ length: 19 }, (_, i) => (i ? 1 << (i - 1) : 0) | (i < 18 ? 1 << (i + 1) : 0));
  assert.equal(buildPhysics(chain), null);
});
