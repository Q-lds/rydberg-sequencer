const assert = require('node:assert/strict');
const { test } = require('node:test');
const { distributionFor, neighborTransfer, startingInput } = require('../photonic.js');
const { loadApp } = require('./helpers/app-harness.cjs');

const modeCount = 19;
const state = photons => Uint8Array.from({ length: modeCount }, (_, mode) => photons.filter(p => p === mode).length);

function referenceTransfer(size, split) {
  // Assemble the two row-major layer matrices independently, then multiply.
  const layer = start => Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => {
    const other = (row - start) % 2 === 0 ? row + 1 : row - 1;
    const paired = row >= start && other >= start && other < size;
    if (col === row) return paired ? Math.sqrt(1 - split) : 1;
    return paired && col === other ? Math.sign(row - col) * Math.sqrt(split) : 0;
  }));
  const even = layer(0);
  const odd = layer(1);
  return odd.map(row => row.map((_, col) => row.reduce((sum, value, k) => sum + value * even[k][col], 0)));
}

const permutations = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
const factorials = [1, 1, 2, 6];
const multiplicity = photons => state(photons).reduce((product, n) => product * factorials[n], 1);
const close = (a, b) => assert.ok(Math.abs(a - b) < 3e-14, `${a} != ${b}`);

test('all 1,330 outcomes agree with independent permanents for distinct, doubly occupied and triply occupied inputs', () => {
  const transfer = neighborTransfer(modeCount, .3);
  const reference = referenceTransfer(modeCount, .3);
  for (let a = 0; a < modeCount; a++) {
    for (let b = 0; b < modeCount; b++) {
      close(reference.reduce((inner, row) => inner + row[a] * row[b], 0), Number(a === b));
    }
  }
  for (const input of [[0, 1, 18], [8, 8, 9], [18, 18, 18]]) {
    const distribution = distributionFor(state(input), transfer);
    const distinguishable = distributionFor(state(input), transfer, true);
    for (const law of [distribution, distinguishable]) {
      assert.equal(law.size, 1330);
      close(law.total, 1);
    }
    for (let a = 0; a < modeCount; a++) {
      for (let b = a; b < modeCount; b++) {
        for (let c = b; c < modeCount; c++) {
          const out = [a, b, c];
          const terms = permutations.map(order => out.reduce((product, mode, i) => product * reference[mode][input[order[i]]], 1));
          const occupation = state(out);
          const amplitude = terms.reduce((sum, v) => sum + v, 0);
          close(distribution.probability(occupation), amplitude ** 2 / (multiplicity(input) * multiplicity(out)));
          close(distinguishable.probability(occupation), terms.reduce((sum, v) => sum + v ** 2, 0) / multiplicity(out));
        }
      }
    }
  }
});

test('the weighted seed is supported on every three-pitch combination and favors triads', () => {
  const weights = Array.from({ length: modeCount }, (_, i) => 19 - Math.abs(i - 9));
  const [sum, squares, cubes] = [1, 2, 3].map(n => weights.reduce((total, w) => total + w ** n, 0));
  const baseMass = (sum ** 3 - 3 * sum * squares + 2 * cubes) / 6;
  const triadMass = weights.slice(0, -7).reduce((total, w, i) => total + w * weights[i + 7] * (weights[i + 3] + weights[i + 4]), 0);
  const expected = 6 * triadMass / (baseMass + 5 * triadMass);
  const samples = 20_000;
  const seen = new Set();
  let triads = 0;
  for (let i = 0; i < samples; i++) {
    const input = startingInput((i + .5) / samples);
    const [root, third, fifth, ...rest] = [...input].flatMap((count, i) => count ? [i] : []);
    assert.equal(input.reduce((total, count) => total + count, 0), 3);
    assert.equal(rest.length, 0);
    seen.add(input.join(','));
    if (fifth - root === 7 && [3, 4].includes(third - root)) triads++;
  }
  assert.equal(seen.size, 969);
  assert.ok(Math.abs(triads / samples - expected) < .001);
});

test('the autonomous preset carries exact photon counts through the clock wrap and resamples only on a new Play', async () => {
  let draws = 0;
  const app = loadApp({ instrument: 'photonic', loop: true }, { random: () => {
    const index = draws++;
    return index > 0 && index % 2 === 0 ? .37 : 0;
  } });
  await app.change('photonic-preset', 'autonomous');
  await app.change('photonic-mixing', 50);
  assert.equal(app.ui['photonic-feedback-help'].hidden, false);
  assert.equal(app.ui['photonic-table'].hidden, true);
  assert.match(app.ui['photonic-size'].textContent, /3 photons · 19 modes/);
  assert.equal(loadApp(app.saved()).ui['photonic-preset'].value, 'autonomous');
  const steps = app.ui['photonic-steps'].children;
  await app.ui.play.fire('click');
  assert.equal(draws, 9);
  assert.equal(steps.length, 8);
  assert.equal(steps.every(step => step.children[1].textContent === '–'), true);
  // The RNG is seeded once. Advance a half-beat at a time until the loop wraps.
  for (let i = 0; i < 200; i++) app.tick(.01);
  assert.match(app.ui['photonic-status'].textContent, /Loop 1 · Step 8/);
  const carried = steps[7].children[1].textContent;
  assert.equal(carried, 'C4 + C♯4 ×2');
  for (let i = 0; i < 14; i++) app.tick(.01);
  assert.equal(draws, 17);
  assert.match(app.ui['photonic-status'].textContent, /Loop 2 · Step 1/);
  assert.equal(app.ui['photonic-feedback-input'].textContent, `Input · ${carried}`);
  assert.equal(steps[1].children[1].textContent, '–');
  const times = [...new Set(app.voices.filter(voice => voice.start <= app.now()).map(voice => Number(voice.start.toFixed(2))))];
  assert.deepEqual(times, [.12, .37, .62, .87, 1.12, 1.37, 1.62, 1.87, 2.12]);

  await app.ui.play.fire('click');
  assert.equal(app.ui['photonic-mixing'].disabled, false);
  await app.ui.play.fire('click');
  assert.equal(draws, 26);
  assert.match(app.ui['photonic-feedback-input'].textContent, /^Starting input/);
});

test('lookahead keeps every eighth note on the grid through timer delays and across the bar line', async () => {
  const app = loadApp({ instrument: 'photonic', photonicPreset: 'autonomous', photonicMixing: 0, loop: true },
    { random: () => .5 });
  await app.ui.play.fire('click');
  app.tick(.044);
  app.tick(.1); // The old 65 ms queue dropped the opening chord here.
  assert.equal(app.voices.filter(voice => Math.abs(voice.start - .12) < 1e-12).length, 3);

  while (app.now() < 1.69) app.tick(.02);
  assert.match(app.ui['photonic-status'].textContent, /Loop 1 · Step 7/);
  app.tick(.45); // No scheduler callback during the offbeat or bar wrap.
  const times = [...new Set(app.voices.filter(voice => voice.start <= app.now()).map(voice => Number(voice.start.toFixed(2))))];
  assert.deepEqual(times, [.12, .37, .62, .87, 1.12, 1.37, 1.62, 1.87, 2.12]);
  assert.match(app.ui['photonic-status'].textContent, /Loop 2 · Step 1/);
});

test('after a stall longer than the buffer, recover the current chord without replaying elapsed steps', async () => {
  let draws = 0;
  const app = loadApp({ instrument: 'photonic', photonicPreset: 'autonomous', photonicMixing: 0, loop: true },
    { random: () => { draws++; return .5; } });
  await app.ui.play.fire('click');
  app.tick(6.2);
  assert.equal(draws, 33);
  assert.match(app.ui['photonic-status'].textContent, /Loop 4 · Step 1/);
  const times = [...new Set(app.voices.map(voice => Number(voice.start.toFixed(3))))];
  assert.deepEqual(times, [.12, .37, 6.203, 6.37, 6.62]);
  const recovered = app.voices.filter(voice => Math.abs(voice.start - 6.203) < 1e-12);
  assert.equal(recovered.length, 3);
  assert.equal(recovered.every(voice => Math.abs(voice.end - 6.37) < 1e-12), true);
});

test('live controls retime buffered chords across the wrap without measuring again', async () => {
  let draws = 0;
  const app = loadApp({ instrument: 'photonic', photonicPreset: 'autonomous', photonicMixing: 0, loop: true },
    { random: () => { draws++; return .5; } });
  await app.ui.play.fire('click');
  for (let i = 0; i < 90; i++) app.tick(.02);
  assert.equal(draws, 17);
  const queued = () => app.voices.filter(voice => voice.start > app.now() && voice.end > app.now());
  const hasStart = (voices, time) => voices.some(voice => Math.abs(voice.start - time) < 1e-9);
  assert.ok(hasStart(queued(), 1.87));
  assert.ok(hasStart(queued(), 2.12));
  app.ui.tempo.value = '200';
  await app.ui.tempo.fire('input');
  app.ui.gate.value = '50';
  await app.ui.gate.fire('input');
  assert.equal(draws, 17);
  assert.ok(hasStart(queued(), 1.835));
  assert.ok(hasStart(queued(), 1.96));
  assert.ok(queued().every(voice => Math.abs(voice.end - voice.start - .0625) < 1e-9));

  app.ui.loop.checked = false;
  await app.ui.loop.fire('change');
  assert.ok(hasStart(queued(), 1.835));
  assert.ok(queued().every(voice => voice.start < 1.96));
  app.tick(.18);
  assert.equal(app.ui.play.textContent, 'Play phrase');
  assert.equal(draws, 17);
});
