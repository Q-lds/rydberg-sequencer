const { blockade, boardMask, buildPhysics } = require('../physics.js');
const { clock, experiments, configurationMask } = require('../experiments.js');

const scenarios = [
  { name: 'Many-body scar', preset: 'scar' },
  { name: 'Superatoms', preset: 'superatoms' },
  { name: 'Superatoms with tails', preset: 'superatoms', overrides: { evolution: 'long-range' } },
  { name: 'Conductor (Δ/Ω = 0)', preset: 'conductor' },
  { name: 'Conductor (Δ/Ω = 1)', preset: 'conductor', overrides: { detuning: 1 } },
  { name: 'Quantum-controlled reversal', preset: 'reversal' },
];
const sum = values => values.reduce((total, value) => total + value, 0);
const dot = (a, b) => a.reduce((total, value, i) => total + value * b[i], 0);
const mean = values => sum(values) / values.length;

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

function shuffle(sequence, draw) {
  const shuffled = sequence.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(draw() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

// Evaluate the production Hamiltonians on the same physical grid as playback.
// The end of a cycle and the start of the next are one tick. There is no reset.
function trajectory(preset, ticks) {
  const { pitches, positions, evolution, initial } = preset;
  const count = pitches.length;
  const { blocked } = blockade(positions);
  const components = buildPhysics(blocked, evolution, { ...preset, omegaT: clock.omegaT });
  const initialMask = configurationMask(initial);
  const factors = components.map(({ sites, model }) => ({
    model,
    masks: model.states.map(mask => boardMask(sites, mask)),
    state: model.initial(sites.reduce((mask, site, i) => mask | (((initialMask >> site) & 1) << i), 0)),
  }));
  const size = 1 << (count + Number(evolution === 'controlled'));
  return Array.from({ length: ticks }, (_, tick) => {
    let joint = [{ mask: 0, p: 1 }];
    for (const factor of factors) {
      const { model, masks } = factor;
      if (tick) factor.state = model.advance(factor.state, 1 / clock.samplesPerCycle);
      const populations = model.populations(factor.state);
      joint = joint.flatMap(({ mask, p }) => masks.map((local, i) => ({ mask: mask | local, p: p * populations[i] })));
    }
    const row = new Float64Array(size);
    for (const { mask, p } of joint) row[mask] = p;
    return row;
  });
}

function independentPreset(preset) {
  // Retain the global detuning of the conductor with all pair shifts set to zero.
  return preset.evolution === 'rydberg' ? { ...preset, rydbergStrength: 0 } : { ...preset, evolution: 'independent' };
}

function audibleRows(rows, audibleSize) {
  return rows.map(row => row.length === audibleSize ? row
    : Float64Array.from({ length: audibleSize }, (_, mask) => row[mask] + row[mask | audibleSize]));
}

function meanDistribution(rows) {
  const pooled = new Float64Array(rows[0].length);
  for (const row of rows) row.forEach((p, mask) => { pooled[mask] += p; });
  return pooled.map(p => p / rows.length);
}

function cumulative(row) {
  let total = 0;
  return row.map(p => total += p);
}

function drawMask(cdf, draw) {
  const cutoff = draw() * cdf.at(-1);
  let low = 0;
  let high = cdf.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (cutoff < cdf[middle]) high = middle;
    else low = middle + 1;
  }
  return low;
}

function sampleChords(cdfs, draw, pitchMask) {
  return cdfs.map(cdf => drawMask(cdf, draw) & pitchMask);
}

function recurrence(rows, lag) {
  let total = 0;
  for (let i = lag; i < rows.length; i++) total += dot(rows[i - lag], rows[i]);
  return total / (rows.length - lag);
}

const restRecurrence = (rows, lag) => mean(rows.slice(lag).map((row, i) => row[0] * rows[i][0]));

function sampleRecurrence(chords, lag) {
  let hits = 0;
  for (let i = lag; i < chords.length; i++) if (chords[i] === chords[i - lag]) hits++;
  return hits / (chords.length - lag);
}

function shuffledRecurrence(rows, pool) {
  const ticks = rows.length;
  // After a uniform permutation, two different positions select two distinct
  // original ticks. The diagonal terms would incorrectly draw a tick twice.
  return (ticks * dot(pool, pool) - mean(rows.map(row => dot(row, row)))) / (ticks - 1);
}

function maskCount(mask) {
  let count = 0;
  for (; mask; mask &= mask - 1) count++;
  return count;
}

function nearDimerDifference(rows) {
  const gaps = [];
  for (const row of rows.slice(0, clock.samplesPerCycle + 1)) {
    let on = 0;
    let notesWithController = 0;
    let notesWithoutController = 0;
    row.forEach((p, mask) => {
      const nearNotes = maskCount(mask & 0b11000);
      if (mask & 1) {
        on += p;
        notesWithController += nearNotes * p;
      } else notesWithoutController += nearNotes * p;
    });
    if (on >= .1 && on <= .9) gaps.push(notesWithoutController / (1 - on) - notesWithController / on);
  }
  return { value: gaps.length ? mean(gaps) : null, eligibleTicks: gaps.length };
}

function evaluate({ cycles = 8, trials = 128, seed = 0x5eed } = {}) {
  if (!Number.isInteger(cycles) || cycles < 2 || !Number.isInteger(trials) || trials < 1 ||
      !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError('Use at least two cycles, at least one trial, and a 32-bit unsigned seed.');
  }
  const ticks = cycles * clock.samplesPerCycle;
  const results = scenarios.map(({ name, preset: key, overrides }) => {
    const preset = { ...experiments[key], ...overrides };
    const audibleSize = 1 << preset.pitches.length;
    const joint = trajectory(preset, ticks);
    const independent = trajectory(independentPreset(preset), ticks);
    const chords = audibleRows(joint, audibleSize);
    const pool = meanDistribution(chords);
    const independentPool = meanDistribution(independent);
    const staticRepeat = dot(pool, pool);
    const shuffledRepeat = shuffledRecurrence(chords, pool);
    const lagProfile = Array.from({ length: clock.samplesPerCycle }, (_, i) => recurrence(chords, i + 1));
    const peakLag = 1 + lagProfile.indexOf(Math.max(...lagProfile));
    const lag = key === 'scar' ? Math.round(9.4 * clock.samplesPerCycle / clock.omegaT) : peakLag;

    const cdfs = joint.map(cumulative);
    const independentCdfs = independent.map(cumulative);
    const staticCdf = cumulative(meanDistribution(joint));
    const staticCdfs = Array(ticks).fill(staticCdf);
    const [draw, permute, stationary, free] = [0, 1, 2, 3].map(stream => seededRandom((seed ^ Math.imul(stream, 0x9e3779b9)) >>> 0));
    const sampled = { dynamics: 0, independent: 0, shuffled: 0, static: 0 };
    for (let trial = 0; trial < trials; trial++) {
      const actual = sampleChords(cdfs, draw, audibleSize - 1);
      const controls = {
        dynamics: actual,
        independent: sampleChords(independentCdfs, free, audibleSize - 1),
        shuffled: shuffle(actual, permute),
        static: sampleChords(staticCdfs, stationary, audibleSize - 1),
      };
      for (const [condition, sequence] of Object.entries(controls)) sampled[condition] += sampleRecurrence(sequence, lag) / trials;
    }

    let meanNotes = 0;
    let independentMeanNotes = 0;
    let chordDistance = 0;
    pool.forEach((p, mask) => {
      const count = maskCount(mask);
      meanNotes += p * count;
      independentMeanNotes += independentPool[mask] * count;
      chordDistance += Math.abs(p - independentPool[mask]) / 2;
    });
    return {
      name, lag, peakLag, peakRepeat: lagProfile[peakLag - 1],
      exact: { dynamics: lagProfile[lag - 1], independent: recurrence(independent, lag), shuffled: shuffledRepeat, static: staticRepeat },
      repeatsOfRest: { dynamics: restRecurrence(chords, lag), independent: restRecurrence(independent, lag) },
      sampled, chordDistance, rest: pool[0], independentRest: independentPool[0], meanNotes, independentMeanNotes,
      ...(key === 'scar' ? { motifAtLag: chords[lag][configurationMask(preset.initial)],
        independentMotifAtLag: independent[lag][configurationMask(preset.initial)] } : {}),
      ...(key === 'conductor' ? { nearDimer: nearDimerDifference(chords), independentDimer: nearDimerDifference(independent) } : {}),
    };
  });
  return { clock, cycles, ticks, trials, seed, results };
}

function format(report) {
  const percent = p => (100 * p).toFixed(2);
  const rows = report.results.map(row => {
    const value = key => `${percent(row.exact[key])} / ${percent(row.sampled[key])}`;
    return `| ${row.name} | ${row.lag} | ${value('dynamics')} | ${value('independent')} | ${value('shuffled')} | ${value('static')} | ${row.chordDistance.toFixed(3)} |`;
  });
  return [
    `Ωt step ${report.clock.omegaT / report.clock.samplesPerCycle} · ${report.ticks} ticks · ${report.trials} trials · seed ${report.seed}`,
    'Chord recurrence in % (exact / sampled). Chord TV compares the pooled dynamics and independent distributions.',
    '',
    '| Scenario | Lag (ticks) | Dynamics | Independent | Shuffled | Static | Chord TV |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows,
  ].join('\n');
}

if (require.main === module) {
  const report = evaluate();
  console.log(process.argv.includes('--json') ? JSON.stringify(report, null, 2) : format(report));
}

module.exports = { evaluate, trajectory, independentPreset, audibleRows, meanDistribution,
  recurrence, shuffledRecurrence, sampleRecurrence, sampleChords, cumulative, seededRandom, shuffle };
