const assert = require('node:assert/strict');
const { test } = require('node:test');
const { blockade, gridPoints, buildPhysics, boardMask, freshReadout, readout, weakReadouts } = require('../physics.js');
const { referenceSystem } = require('./helpers/reference.cjs');
const { loadApp } = require('./helpers/app-harness.cjs');

const modes = ['resonant', 'detuned', 'staggered', 'independent', 'long-range'];
const positions = [0, 12, 36, 48].map(x => ({ x, y: 0 }));
const blocked = blockade(positions).blocked;
const close = (actual, expected, tolerance = 5e-11) => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
  `Expected ${expected} ± ${tolerance}, got ${actual}`);
const sum = values => values.reduce((total, value) => total + value, 0);
const localMask = (mask, sites) => sites.reduce((bits, site, i) => bits | ((mask & (1 << site)) ? 1 << i : 0), 0);
const chordDraw = (beat, site) => ((beat * 29 + site * 17 + 7) % 101) / 101;
const probeDraw = (beat, site) => ((beat * 23 + site * 31 + 13) % 97) / 97;

function checkSummary(summary, oracle, state) {
  const probabilities = oracle.probabilities(state);
  close(sum(probabilities), 1);
  summary.probabilities.forEach((p, site) => close(p,
    probabilities.reduce((total, chance, i) => total + (oracle.states[i] & (1 << site) ? chance : 0), 0)));
  close(summary.rest, probabilities[0]);
  assert.ok(summary.configurations.length <= 6);
  const leader = oracle.states.indexOf(summary.configurations[0].mask);
  const referencePhase = Math.atan2(state.im[leader], state.re[leader]);
  for (const configuration of summary.configurations) {
    const index = oracle.states.indexOf(configuration.mask);
    assert.ok(index >= 0);
    close(configuration.probability, probabilities[index]);
    const phase = Math.atan2(state.im[index], state.re[index]) - referencePhase;
    close(Math.sin(configuration.phase), Math.sin(phase));
    close(Math.cos(configuration.phase), Math.cos(phase));
  }
  const cutoff = summary.configurations.at(-1).probability;
  const selected = new Set(summary.configurations.map(configuration => configuration.mask));
  probabilities.forEach((p, i) => {
    if (!selected.has(oracle.states[i])) assert.ok(p <= cutoff + 5e-11);
  });
  for (const [mask, probability] of Object.entries(summary.weights)) close(probability, probabilities[oracle.states.indexOf(Number(mask))] || 0);
  assert.equal(Object.hasOwn(summary, '_factors'), false, 'Display frames must not retain model/state vectors');
}

test('capturing state summaries leaves every sampled outcome and random draw unchanged', () => {
  for (const evolution of modes) {
    const components = buildPhysics(blocked, evolution, { positions });
    for (const strength of [0, 0.43, 1]) {
      function calculate(captureState) {
        const draws = [];
        const result = weakReadouts(components, [0, 0.23, 0.67, 1], {
          flipPoint: 0.41, initialMask: 5, strength, captureState,
          chordDraw: (beat, site) => { draws.push(['chord', beat, site]); return chordDraw(beat, site); },
          probeDraw: (beat, site) => { draws.push(['probe', beat, site]); return probeDraw(beat, site); },
        });
        return { result, draws };
      }
      const plain = calculate(false);
      const captured = calculate(true);
      assert.deepEqual(captured.result.masks, plain.result.masks);
      assert.equal(captured.result.rest, plain.result.rest);
      assert.deepEqual(captured.draws, plain.draws);
    }
  }
});

test('before/after probabilities, relative phases, and probe records match independent complex states in all five models', () => {
  const times = [0, 0.23, 0.67, 1];
  const flipPoint = 0.41;
  for (const evolution of modes) {
    const components = buildPhysics(blocked, evolution, { positions });
    const plus = referenceSystem(blocked, { evolution, positions });
    const minus = referenceSystem(blocked, { evolution, positions, driveSign: -1 });
    for (const initialMask of [1, 5]) {
      for (const strength of [0, 0.43, 1]) {
        const result = weakReadouts(components, times, { initialMask, flipPoint, strength, chordDraw, probeDraw, captureState: true });
        let state = plus.basis(initialMask);
        for (const [beat, to] of times.entries()) {
          const from = times[beat - 1] || 0;
          if (to <= flipPoint) state = plus.evolve(state, to - from);
          else if (from >= flipPoint) state = minus.evolve(state, to - from);
          else state = minus.evolve(plus.evolve(state, flipPoint - from), to - flipPoint);
          const frame = result.frames[beat];
          assert.equal(frame.mask, result.masks[beat]);
          checkSummary(frame.before, plus, state);
          let likelihood = 1;
          if (beat > 0 && beat < times.length - 1 && strength > 0) {
            assert.equal(frame.kind, 'probe');
            for (const site of components.flatMap(component => component.sites)) {
              const ground = plus.probe(state, site, strength, 1);
              const outcome = probeDraw(beat, site) < ground.weight ? 0 : 1;
              const branch = outcome === 0 ? ground : plus.probe(state, site, strength, -1);
              state = branch.state;
              likelihood *= branch.weight;
              assert.equal(frame.outcomes[site], outcome);
            }
          }
          close(frame.outcomeProbability, likelihood);
          close(frame.sampleProbability, plus.probabilities(state)[plus.states.indexOf(frame.mask)]);
          if (beat === times.length - 1) {
            close(result.rest, plus.probabilities(state)[0]);
            assert.equal(frame.kind, 'measurement');
            state = plus.basis(frame.mask);
            frame.outcomes.forEach((outcome, site) => assert.equal(outcome, Number(!!(frame.mask & (1 << site)))));
          }
          checkSummary(frame.after, plus, state);
        }
      }
    }
  }
});

test('fresh-shot visualizations show the actual sampled branch and full collapse without changing readouts', () => {
  for (const evolution of modes) {
    const components = buildPhysics(blocked, evolution, { positions });
    const plus = referenceSystem(blocked, { evolution, positions });
    const minus = referenceSystem(blocked, { evolution, positions, driveSign: -1 });
    const flipPoint = 0.31;
    for (const dephased of [false, true]) {
      for (const time of [0, 0.2, flipPoint, 0.64, 1]) {
        const frame = freshReadout(components, time, { flipPoint, dephased,
          chordDraw: site => chordDraw(3, site), collapseDraw: site => probeDraw(3, site) });
        const expectedMask = components.reduce((bits, { model, sites }) => bits |
          boardMask(sites, readout(model, time, flipPoint, dephased, chordDraw(3, sites[0]), probeDraw(3, sites[0]))), 0);
        assert.equal(frame.mask, expectedMask);
        let state = plus.evolve(plus.basis(), Math.min(time, flipPoint));
        if (time > flipPoint) {
          if (dephased) {
            const atFlip = plus.probabilities(state);
            const branch = components.reduce((bits, { model, sites }) => {
              let cumulative = 0;
              const mask = model.states.find(local => {
                cumulative += atFlip.reduce((total, p, i) => total + (localMask(plus.states[i], sites) === local ? p : 0), 0);
                return probeDraw(3, sites[0]) < cumulative;
              });
              return bits | boardMask(sites, mask);
            }, 0);
            assert.equal(frame.dephasedMask, branch);
            state = plus.basis(branch);
          }
          state = minus.evolve(state, time - flipPoint);
        }
        checkSummary(frame.before, plus, state);
        close(frame.sampleProbability, plus.probabilities(state)[plus.states.indexOf(frame.mask)]);
        checkSummary(frame.after, plus, plus.basis(frame.mask));
        assert.deepEqual(frame.after.probabilities, frame.outcomes);
      }
    }
  }
});

test('top configuration summaries stay bounded for 24 independent atoms and retain rare selected probabilities', () => {
  const components = buildPhysics(Array(24).fill(0), 'independent');
  const result = weakReadouts(components, [0, 0.05, 0.1], {
    flipPoint: null, strength: 0, captureState: true,
    chordDraw: () => 1 - Number.EPSILON,
  });
  const frame = result.frames.at(-1);
  const gamma = 3.84 / Math.sqrt(24);
  const excitation = Math.sin(gamma * 0.1) ** 2;
  assert.equal(frame.mask, 2 ** 24 - 1);
  assert.ok(!frame.before.configurations.some(configuration => configuration.mask === frame.mask));
  close(frame.before.weights[frame.mask], excitation ** 24, 1e-60);
  close(frame.sampleProbability, excitation ** 24, 1e-60);
  assert.equal(frame.after.weights[frame.mask], 1);
  assert.equal(frame.before.configurations.length, 6);
  assert.ok(JSON.stringify(result.frames).length < 20000);
});

test('the 24-atom long-range state view captures only summaries and preserves the actual trajectory', () => {
  const positions = gridPoints(24);
  const components = buildPhysics(blockade(positions).blocked, 'long-range', { positions });
  const times = Array.from({ length: 17 }, (_, i) => i / 16);
  const options = { flipPoint: 0.43, strength: 0.51, chordDraw, probeDraw };
  const plain = weakReadouts(components, times, options);
  const traced = weakReadouts(components, times, { ...options, captureState: true });
  assert.deepEqual(traced.masks, plain.masks);
  assert.equal(traced.rest, plain.rest);
  traced.frames.forEach(frame => {
    assert.equal(frame.before.probabilities.length, 24);
    assert.ok(frame.before.probabilities.every(p => p >= 0 && p <= 1 + 1e-10));
    assert.ok(frame.before.configurations.length <= 6);
    assert.equal(Object.hasOwn(frame.before, '_factors'), false);
  });
  assert.ok(JSON.stringify(traced.frames).length < 150000);
});

test('the inspector follows the audio clock and never exposes precomputed future collapses', async () => {
  const app = loadApp({ loop: true, measurementMode: 'weak', strength: 53, flip: 310 }, { random: () => 0 });
  assert.equal(app.ui['state-status'].textContent, 'Ready · press Play to watch the state');
  await app.ui.play.fire('click');
  const frames = app.trajectories.at(-1).frames;
  assert.equal(frames.length, 17, 'The trajectory is precomputed for audio scheduling');
  assert.equal(app.ui['state-status'].textContent, 'Ready · press Play to watch the state');
  assert.equal(app.ui['state-history'].innerHTML, '');
  app.tick(0.12);
  assert.match(app.ui['state-status'].textContent, /readout 1\/17/);
  assert.equal(app.ui['state-kind'].textContent, 'Starting state');
  app.tick(0.18);
  assert.match(app.ui['state-status'].textContent, /readout 1\/17/, 'The next beat is queued but not yet heard');
  app.tick(0.04);
  assert.equal(app.ui['state-kind'].textContent, '53% probe');
  assert.ok(app.ui['state-explanation'].textContent.includes('not definite atom values'));
  assert.ok(app.ui['state-events'].innerHTML.includes('Signals'));
  assert.equal(app.ui['state-history'].innerHTML, '');
  app.tick(3.25);
  assert.equal(app.ui['state-kind'].textContent, 'Ending collapse');
  assert.match(app.ui['state-status'].textContent, /readout 17\/17/);
  assert.ok(app.ui['state-history'].innerHTML.includes('Pass 1'));
  assert.ok(!app.ui['state-history'].innerHTML.includes('Pass 2'));
  const firstEnding = app.trajectories.at(-1).masks.at(-1);
  app.tick(0.43);
  assert.equal(app.ui['state-kind'].textContent, 'Starting state');
  assert.equal(app.trajectories.at(-1).initialMask, firstEnding);
  assert.match(app.ui['state-carry'].textContent, /^Pass 1 measured (.+) → pass 2 starts \1$/);
});

test('Hold view freezes the diagram while measurement and loop carry continue', async () => {
  const app = loadApp({ loop: true, measurementMode: 'weak', strength: 51, flip: 310 }, { random: () => 0 });
  await app.ui.play.fire('click');
  app.tick(0.6);
  const bars = app.ui['state-bars'].innerHTML;
  const status = app.ui['state-status'].textContent;
  const first = app.trajectories.at(-1);
  app.ui['state-hold'].checked = true;
  await app.ui['state-hold'].fire('change');
  app.tick(3.5);
  assert.equal(app.ui['state-bars'].innerHTML, bars);
  assert.equal(app.ui['state-status'].textContent, status);
  assert.equal(app.trajectories.at(-1).initialMask, first.masks.at(-1));
  app.ui['state-hold'].checked = false;
  await app.ui['state-hold'].fire('change');
  assert.match(app.ui['state-status'].textContent, /Pass 2/);
  assert.ok(app.ui['state-carry'].textContent.includes('pass 2 starts'));
  assert.equal(app.ui.error.hidden, true);
});

test('fresh-shot visualizations show definite measured atoms and the correct reset explanation', async () => {
  const app = loadApp({ evolution: 'detuned', measurementMode: 'fresh', flip: 310, dephase: true }, { random: () => 0 });
  await app.ui.play.fire('click');
  app.tick(1.7);
  assert.equal(app.ui['state-kind'].textContent, 'Fresh shot · full measurement');
  assert.ok(app.ui['state-explanation'].textContent.includes('This shot resets'));
  assert.ok(app.ui['state-explanation'].textContent.includes('Dephasing at the flip selected'));
  assert.ok(app.ui['state-bars'].innerHTML.includes('measured 0') || app.ui['state-bars'].innerHTML.includes('measured 1'));
  assert.ok(!app.ui['state-events'].innerHTML.includes('Signals'));
  assert.ok(app.ui['state-configurations'].innerHTML.includes('Relative phase'));
});

test('changing the register clears incompatible state history and Hold view', async () => {
  const app = loadApp({ loop: true, measurementMode: 'weak', strength: 51 }, { random: () => 0 });
  await app.ui.play.fire('click');
  app.tick(3.6);
  assert.ok(app.ui['state-history'].innerHTML.includes('Pass 1'));
  app.ui['state-hold'].checked = true;
  await app.ui['state-hold'].fire('change');
  await app.change('example', 'mirror-maze');
  await app.ui['load-example'].fire('click');
  assert.equal(app.ui['state-status'].textContent, 'Ready · press Play to watch the state');
  assert.equal(app.ui['state-history'].innerHTML, '');
  assert.equal(app.ui['state-events'].innerHTML, '');
  assert.equal(app.ui['state-hold'].checked, false);
  assert.equal(app.ui.play.textContent, 'Play phrase');
});
