const assert = require('node:assert/strict');
const { test } = require('node:test');
const { blockade, buildPhysics, weakReadouts } = require('../physics.js');
const { experiments, clock, configurationMask } = require('../experiments.js');
const { evaluate, trajectory, independentPreset, audibleRows, meanDistribution,
  recurrence, shuffledRecurrence, sampleRecurrence, sampleChords, cumulative, seededRandom, shuffle } =
  require('../scripts/evaluate-dynamics.cjs');

const close = (actual, expected, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `Expected ${expected}, got ${actual}`);

test('the evaluation grid matches playback populations and carries the state across its first cycle', () => {
  const steps = Array.from({ length: clock.samplesPerCycle + 1 }, (_, i) => i / clock.samplesPerCycle);
  for (const preset of Object.values(experiments)) {
    const { positions, initial, evolution, pitches } = preset;
    const { blocked } = blockade(positions);
    const components = buildPhysics(blocked, evolution, { ...preset, omegaT: clock.omegaT });
    const options = { flipPoint: null, strength: 0, measureEnding: false, chordDraw: () => .3, captureState: true };
    const first = weakReadouts(components, steps, { ...options, initialMask: configurationMask(initial) });
    const next = weakReadouts(components, steps.slice(0, 3), { ...options, initialStates: first.finalStates });
    const rows = trajectory(preset, steps.length + 2);
    const audible = audibleRows(rows, 1 << pitches.length);
    const frames = [...first.frames, ...next.frames.slice(1)];
    for (const [i, frame] of frames.entries()) {
      const row = rows[i];
      close(row.reduce((sum, p) => sum + p, 0), 1);
      close(audible[i][0], frame.before.rest);
      close(row[frame.mask], frame.sampleProbability);
      for (const [site, expected] of frame.before.probabilities.entries()) {
        const marginal = row.reduce((sum, p, mask) => sum + (mask & (1 << site) ? p : 0), 0);
        close(marginal, expected);
      }
    }
  }
});

test('the independent conductor control retains detuning and factorizes at each fixed tick', () => {
  const preset = independentPreset({ ...experiments.conductor, detuning: 1 });
  const rows = trajectory(preset, clock.samplesPerCycle + 1);
  for (const [i, row] of rows.entries()) {
    const tau = i * clock.omegaT / clock.samplesPerCycle;
    const p = .5 * Math.sin(tau * Math.SQRT2 / 2) ** 2;
    close(row[0], (1 - p) ** 5);
    close(row[0b01001], p ** 2 * (1 - p) ** 3);
    close(row[0b11111], p ** 5);
  }
});

test('shuffling whole chords preserves the histogram while static sampling uses the exact pooled weights', () => {
  const rows = [[1, 0], [0, 1], [1, 0], [0, 1]];
  const pool = meanDistribution(rows);
  assert.deepEqual([...pool], [.5, .5]);
  close(recurrence(rows, 1), 0);
  close(recurrence(rows, 2), 1);
  close(shuffledRecurrence(rows, pool), 1 / 3);
  close(recurrence(Array(4).fill(pool), 1), .5);
  const heard = [0, 1, 0, 1, 2, 3, 3, 0];
  const shuffled = shuffle(heard, seededRandom(42));
  assert.deepEqual([...heard].sort(), [...shuffled].sort());
  assert.notDeepEqual(heard, shuffled);
  assert.equal(sampleRecurrence([0, 1, 0, 1], 2), 1);
  const cdf = cumulative(pool);
  const draws = [0, .499, .5, .999];
  assert.deepEqual(sampleChords(Array(4).fill(cdf), () => draws.shift(), 1), [0, 0, 1, 1]);
});

test('a joint controller draw is projected only after sampling, so controller-only excitation is a rest', () => {
  const joint = [Float64Array.of(.1, .2, .7, 0)];
  const [rest, note] = audibleRows(joint, 2)[0];
  close(rest, .8);
  close(note, .2);
  const cdf = cumulative(joint[0]);
  const draws = [.05, .2, .8];
  assert.deepEqual(sampleChords(Array(3).fill(cdf), () => draws.shift(), 1), [0, 1, 0]);
});

test('the benchmark is deterministic and the sampled controls agree with their expected recurrence', () => {
  const settings = { cycles: 2, trials: 8, seed: 42 };
  assert.deepEqual(evaluate(settings), evaluate(settings));
  assert.throws(() => evaluate({ cycles: 1 }), /two cycles/);
  const report = evaluate();
  assert.equal(report.results.length, 6);
  for (const row of report.results) {
    for (const condition of Object.keys(row.exact)) close(row.sampled[condition], row.exact[condition], .012);
  }
  const [scar, freeClusters, coupledClusters, resonant, detuned, reversal] = report.results;
  assert.equal(scar.lag, 13);
  assert.ok(scar.motifAtLag > .65 && scar.independentMotifAtLag < 1e-8);
  assert.ok(scar.exact.dynamics > scar.exact.static + .04 && scar.exact.dynamics > scar.exact.independent + .06);
  assert.ok(freeClusters.exact.dynamics > coupledClusters.exact.dynamics && coupledClusters.exact.dynamics > coupledClusters.exact.static);
  assert.ok(resonant.nearDimer.value > .3 && detuned.nearDimer.value < -.4);
  close(resonant.independentDimer.value, 0);
  close(detuned.independentDimer.value, 0);
  assert.ok(reversal.exact.dynamics > reversal.exact.shuffled && reversal.exact.dynamics < reversal.exact.independent);
});
