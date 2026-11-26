const assert = require('node:assert/strict');
const { test } = require('node:test');
const { blockade, gridPoints, interactionPairs, buildPhysics, restChance, readout, weakReadouts } = require('../physics.js');
const { referenceSystem, densityFromState, evolveDensity, unobservedProbe } = require('./helpers/reference.cjs');
const { loadApp } = require('./helpers/app-harness.cjs');

const close = (actual, expected, tolerance = 4e-11) => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
  `Expected ${expected} ± ${tolerance}, got ${actual}`);
const sum = values => values.reduce((total, value) => total + value, 0);
const line = xs => xs.map(x => ({ x, y: 0 }));
const localMask = (mask, sites) => sites.reduce((bits, site, i) => bits | (((mask >> site) & 1) << i), 0);
const globalMask = (mask, sites) => sites.reduce((bits, site, i) => bits | (((mask >> i) & 1) << site), 0);
const build = (positions, tailStrength = 1) => buildPhysics(blockade(positions).blocked, 'long-range', { positions, tailStrength });
const reference = (positions, tailStrength = 1, driveSign = 1) => referenceSystem(blockade(positions).blocked,
  { evolution: 'long-range', positions, tailStrength, driveSign });

test('tails have the exact inverse-sixth law, include the radius boundary, and have no outer cutoff', () => {
  const pairs = interactionPairs(line([0, 22, 44]), 2);
  close(pairs.find(pair => pair.a === 0 && pair.b === 1).coupling, 2);
  close(pairs.find(pair => pair.a === 0 && pair.b === 2).coupling, 2 / 64);
  close(interactionPairs([{ x: 0, y: 0 }, { x: 0, y: 79.2 }], 2)[0].coupling, 2 / 64);
  assert.deepEqual(interactionPairs(line([0, 21.999])), []);
  assert.deepEqual(interactionPairs(line([0, 44]), 0), []);
  close(interactionPairs(line([0, 2200]))[0].coupling, 1e-12, 1e-25);
});

test('pair interactions shift only double excitations and give their exact phase when the drive is off', () => {
  const [{ model }] = build(line([0, 44]), 2);
  const shift = 1.92 * 2 / 64;
  for (const mask of [0, 1, 2, 3]) {
    const state = model.advance(model.initial(mask), 0.71, 0);
    const index = model.states.indexOf(mask);
    const angle = mask === 3 ? shift * 0.71 : 0;
    close(state.re[index], Math.cos(angle));
    close(state.im[index], -Math.sin(angle));
    close(sum(model.populations(state)), 1);
  }
});

test('small long-range registers agree with the independent dense Hamiltonian for every basis state and both drive signs', () => {
  const geometries = [line([0]), line([0, 12]), line([0, 22]), line([0, 16, 35]),
    line([0, 12, 36, 48]), line([0, 24, 48, 72]), gridPoints(8)];
  for (const positions of geometries) {
    for (const strength of [0, 0.7, 3]) {
      const components = build(positions, strength);
      for (const sign of [1, -1]) {
        const oracle = reference(positions, strength, sign);
        for (const start of oracle.states) {
          for (const time of [-0.37, 0, 0.43, 1]) {
            const expected = oracle.probabilities(oracle.evolve(oracle.basis(start), time));
            const factors = components.map(({ sites, model }) => model.probabilities(localMask(start, sites), time, sign));
            const actual = oracle.states.map(mask => components.reduce((joint, { sites, model }, i) =>
              joint * factors[i][model.states.indexOf(localMask(mask, sites))], 1));
            close(sum(actual), 1);
            actual.forEach((probability, i) => close(probability, expected[i]));
          }
        }
      }
    }
  }
});

test('distant blockade groups evolve jointly and pair interactions generate entanglement', () => {
  const positions = line([0, 12, 36, 48]);
  const blocked = blockade(positions).blocked;
  assert.equal(buildPhysics(blocked).length, 2);
  assert.equal(build(positions).length, 1);
  const [{ model }] = build(line([0, 22]), 3);
  const state = model.advance(model.initial(), 1);
  let ground = 0;
  let excited = 0;
  let re = 0;
  let im = 0;
  for (const [i, mask] of model.states.entries()) {
    const probability = state.re[i] ** 2 + state.im[i] ** 2;
    if (mask & 1) excited += probability;
    else {
      ground += probability;
      const j = model.states.indexOf(mask | 1);
      re += state.re[i] * state.re[j] + state.im[i] * state.im[j];
      im += state.im[i] * state.re[j] - state.re[i] * state.im[j];
    }
  }
  close(ground + excited, 1);
  const reducedPurity = ground ** 2 + excited ** 2 + 2 * (re ** 2 + im ** 2);
  assert.ok(reducedPurity < 0.99, `Expected an entangled state, got local purity ${reducedPurity}`);
});

test('zero tail strength exactly restores resonant components, readouts, and measurement trajectories', () => {
  const positions = line([0, 12, 36, 48]);
  const baseline = buildPhysics(blockade(positions).blocked);
  const zero = build(positions, 0);
  assert.deepEqual(zero.map(component => component.sites), baseline.map(component => component.sites));
  const times = [0, 0.17, 0.43, 0.76, 1];
  for (const flipPoint of [null, 0, 0.36, 0.5, 1]) {
    for (const strength of [0, 0.57, 1]) {
      const options = { flipPoint, strength,
        chordDraw: (beat, site) => ((beat * 13 + site * 17 + 9) % 101) / 101,
        probeDraw: (beat, site) => ((beat * 23 + site * 31 + 7) % 97) / 97 };
      assert.deepEqual(weakReadouts(zero, times, options), weakReadouts(baseline, times, options));
    }
  }
});

test('drive phase flips leave pair interactions active, for coherent and dephased readouts', () => {
  const positions = line([0, 12, 36, 48]);
  const [{ model }] = build(positions, 3);
  const plus = reference(positions, 3);
  const minus = reference(positions, 3, -1);
  for (const flip of [0, 0.23, 0.5, 0.79, 1]) {
    const first = plus.evolve(plus.basis(), flip);
    const ending = minus.evolve(first, 1 - flip);
    close(restChance(model, flip, false), plus.probabilities(ending)[0]);
    const rho = densityFromState(first);
    for (let i = 0; i < plus.states.length; i++) {
      for (let j = 0; j < plus.states.length; j++) if (i !== j) rho.re[i][j] = rho.im[i][j] = 0;
    }
    close(restChance(model, flip, true), evolveDensity(rho, minus.unitary(1 - flip)).re[0][0]);
  }
  assert.ok(restChance(model, 0.5, false) < 0.999);
});

test('every Born sampling interval matches the independent coherent and dephased distributions', () => {
  const positions = line([0, 12, 36, 48]);
  const [{ model }] = build(positions, 2);
  const plus = reference(positions, 2);
  const minus = reference(positions, 2, -1);
  const ordered = state => {
    const probabilities = plus.probabilities(state);
    return model.states.map(mask => probabilities[plus.states.indexOf(mask)]);
  };
  function checkCDF(probabilities, sample) {
    let cumulative = 0;
    probabilities.forEach((p, i) => {
      if (p > 1e-12) assert.equal(sample(cumulative + p / 2), model.states[i]);
      cumulative += p;
    });
    close(cumulative, 1);
  }
  const flip = 0.37;
  for (const time of [0, 0.2, flip, 0.61, 1]) {
    const first = plus.evolve(plus.basis(), Math.min(time, flip));
    const state = time <= flip ? first : minus.evolve(first, time - flip);
    checkCDF(ordered(state), draw => readout(model, time, flip, false, draw, 0));
    if (time <= flip) {
      checkCDF(ordered(state), draw => readout(model, time, flip, true, draw, 0.9));
    } else {
      let cumulative = 0;
      ordered(first).forEach((p, i) => {
        const collapse = cumulative + p / 2;
        cumulative += p;
        if (p > 1e-12) checkCDF(ordered(minus.evolve(plus.basis(model.states[i]), time - flip)),
          draw => readout(model, time, flip, true, draw, collapse));
      });
    }
  }
});

test('long-range weak-probe ensembles agree with the independent density matrix channel', () => {
  const positions = line([0, 12, 36, 48]);
  const components = build(positions, 2);
  const plus = reference(positions, 2);
  const minus = reference(positions, 2, -1);
  for (const strength of [0.43, 1]) {
    let average = 0;
    let totalWeight = 0;
    for (let outcomes = 0; outcomes < 16; outcomes++) {
      let state = plus.evolve(plus.basis(), 0.31);
      let weight = 1;
      for (let site = 0; site < 4; site++) {
        const branch = plus.probe(state, site, strength, outcomes & (1 << site) ? -1 : 1);
        weight *= branch.weight;
        if (weight < 1e-14) break;
        state = branch.state;
      }
      if (weight < 1e-14) continue;
      state = minus.evolve(plus.evolve(state, 0.22), 0.47);
      const result = weakReadouts(components, [0, 0.31, 1], {
        flipPoint: 0.53, strength, chordDraw: () => 0.63,
        probeDraw: (_, site) => outcomes & (1 << site) ? 1 - Number.EPSILON : 0,
      });
      close(result.rest, plus.probabilities(state)[0]);
      average += weight * result.rest;
      totalWeight += weight;
    }
    close(totalWeight, 1);
    let rho = densityFromState(plus.evolve(plus.basis(), 0.31));
    for (let site = 0; site < 4; site++) rho = unobservedProbe(rho, plus.states, site, strength);
    rho = evolveDensity(rho, plus.unitary(0.22));
    rho = evolveDensity(rho, minus.unitary(0.47));
    close(average, rho.re[0][0]);
  }
});

test('the 24-atom joint model conserves raw probability and obeys blockade during weak probing', () => {
  const positions = gridPoints(24);
  const { bonds } = blockade(positions);
  const components = build(positions, 3);
  assert.equal(components.length, 1);
  const [{ model }] = components;
  assert.equal(model.states.length, 4375);
  const initial = model.initial();
  const advanced = model.advance(initial, 1);
  const reversed = model.advance(advanced, -1);
  close(sum(model.populations(advanced)), 1, 5e-10);
  reversed.re.forEach((value, i) => close(value, initial.re[i], 5e-10));
  reversed.im.forEach(value => close(value, 0, 5e-10));
  const result = weakReadouts(components, Array.from({ length: 17 }, (_, i) => i / 16), {
    flipPoint: 0.43, strength: 0.5,
    chordDraw: (beat, site) => ((beat * 13 + site * 17 + 9) % 101) / 101,
    probeDraw: (beat, site) => ((beat * 23 + site * 31 + 7) % 97) / 97,
  });
  assert.ok(result.rest >= 0 && result.rest <= 1);
  assert.ok(result.masks.every(mask => bonds.every(([a, b]) => !(mask & (1 << a)) || !(mask & (1 << b)))));
});

test('the joint state cap and invalid geometry are handled explicitly', () => {
  const positions = line(Array.from({ length: 14 }, (_, i) => i * 25));
  assert.equal(build(positions), null);
  assert.equal(build(positions, 0).length, 14);
  assert.deepEqual(build([]), []);
  assert.throws(() => buildPhysics([0], 'long-range'), /positions/);
  assert.throws(() => buildPhysics([0, 0], 'long-range', { positions: line([0, 12]) }), /match/);
  for (const strength of [-1, NaN, Infinity, 3.01]) assert.throws(() => interactionPairs(line([0, 44]), strength), RangeError);
  assert.throws(() => interactionPairs([{ x: 0, y: Infinity }]), TypeError);
});

test('moving an atom rebuilds long-range energies even when blockade connectivity is unchanged', async () => {
  const app = loadApp({ evolution: 'long-range', measurementMode: 'fresh' });
  const before = app.builds.at(-1);
  const links = app.ui.links.innerHTML;
  const atom = app.ui.board.children[0];
  await atom.fire('keydown', { key: 'ArrowRight', preventDefault() {} });
  const after = app.builds.at(-1);
  assert.notEqual(after, before);
  assert.deepEqual(after.blocked, before.blocked);
  assert.notDeepEqual(after.positions, before.positions);
  assert.notEqual(app.ui.links.innerHTML, links);
  const plus = reference(after.positions, 1);
  const minus = reference(after.positions, 1, -1);
  const expected = Number((100 * plus.probabilities(minus.evolve(plus.evolve(plus.basis(), 0.5), 0.5))[0]).toFixed(2));
  assert.equal(app.ui.rest.textContent, `${expected}% chance of a rest`);
});

test('the tail slider updates the model, persists, restores the zero-strength echo, and locks during playback', async () => {
  const app = loadApp({ evolution: 'long-range', measurementMode: 'fresh' });
  assert.equal(app.ui['tail-controls'].hidden, false);
  assert.ok(app.ui.links.innerHTML.includes('tail-link'));
  assert.ok(app.ui['flip-help'].textContent.includes('interactions stay on'));
  assert.equal(app.ui.rest.textContent, '99.91% chance of a rest');
  app.ui['tail-strength'].value = '150';
  await app.ui['tail-strength'].fire('input');
  await app.ui['tail-strength'].fire('change');
  assert.equal(app.builds.at(-1).tailStrength, 1.5);
  assert.equal(app.ui['tail-value'].textContent, '1.5 × Ω/2');
  const reloaded = loadApp(app.saved());
  assert.equal(reloaded.ui['tail-strength'].value, '150');
  assert.equal(reloaded.ui.rest.textContent, app.ui.rest.textContent);
  app.ui['tail-strength'].value = '0';
  await app.ui['tail-strength'].fire('input');
  assert.equal(app.ui.rest.textContent, '100% chance of a rest');
  assert.ok(!app.ui.links.innerHTML.includes('tail-link'));
  await app.ui.play.fire('click');
  assert.equal(app.ui['tail-strength'].disabled, true);
  await app.ui.play.fire('click');
  assert.equal(app.ui['tail-strength'].disabled, false);
  await app.change('evolution', 'resonant');
  assert.equal(app.ui['tail-controls'].hidden, true);
});
