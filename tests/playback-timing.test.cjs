const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildPhysics, blockade } = require('../physics.js');
const { clock, experiments, configurationMask } = require('../experiments.js');
const { computeCycle, computeInBatches } = require('../autonomous.js');
const { loadApp } = require('./helpers/app-harness.cjs');

const times = Array.from({ length: clock.samplesPerCycle + 1 }, (_, i) => i / clock.samplesPerCycle);

test('cooperative playback produces the same joint samples, phases and ending as a complete cycle', async () => {
  for (const preset of [experiments.scar, experiments.reversal]) {
    const components = buildPhysics(blockade(preset.positions).blocked, preset.evolution, {
      ...preset, omegaT: clock.omegaT,
    });
    const request = { times, seed: 42, initialMask: configurationMask(preset.initial), initialStates: null, skip: 0 };
    let yields = 0;
    const batched = await computeInBatches(components, request, async () => { yields++; });
    assert.ok(yields > 1);
    assert.deepEqual(computeCycle(components, request), batched);
  }
});

function fakeWorker() {
  const workers = [];
  class Worker {
    constructor(script) {
      assert.equal(script, 'autonomous-worker.js');
      this.requests = [];
      workers.push(this);
    }
    postMessage({ layout, request }) {
      if (layout) this.components = buildPhysics(layout.blocked, layout.evolution, layout.options);
      else this.requests.push(request);
    }
    finish() {
      const result = computeCycle(this.components, this.requests.shift());
      this.onmessage({ data: { result } });
      return result;
    }
    terminate() { this.terminated = true; }
  }
  return { workers, Worker };
}

async function playLargeCycle() {
  const { Worker, workers } = fakeWorker();
  const app = loadApp({ autonomous: true }, { random: () => .3, worker: Worker });
  await app.change('experiment', 'scar');
  const playing = app.ui.play.fire('click');
  await new Promise(setImmediate);
  const [worker] = workers;
  assert.equal(worker.requests.length, 1);
  const first = worker.finish();
  await playing;
  return { app, first, worker };
}

test('a large layout prefetches the next cycle before its first audible tick and plays it on the same grid', async () => {
  const { app, first, worker } = await playLargeCycle();
  assert.equal(worker.requests.length, 1);
  assert.equal(worker.requests[0].initialStates, first.finalStates);
  const next = worker.finish();
  await Promise.resolve();
  for (let i = 0; i < 542; i++) app.tick(.01);
  const pairs = [...first.masks.slice(0, 32), ...next.masks.slice(0, 2)];
  for (const [i, mask] of pairs.entries()) {
    const tick = .12 + i * .16;
    const actual = app.voices.filter(voice => Math.abs(voice.start - tick) < 1e-8).map(voice => voice.pitch);
    assert.deepEqual(actual, experiments.scar.pitches.filter((_, site) => mask & (1 << site)));
  }
  assert.match(app.ui['state-status'].textContent, /^Sample 34$/);
  await app.ui.play.fire('click');
  assert.equal(worker.terminated, true);
});

test('a late worker leaves past ticks silent and resumes without shifting future ticks', async () => {
  const { app, worker } = await playLargeCycle();
  for (let i = 0; i < 530; i++) app.tick(.01);
  const next = worker.finish();
  await Promise.resolve();
  for (let i = 0; i < 12; i++) app.tick(.01);
  assert.ok(next.masks[0] > 0, 'The missed tick would have produced notes.');
  assert.deepEqual(app.voices.filter(voice => voice.start >= 5.24 - 1e-8).map(voice => [voice.pitch, voice.start.toFixed(2)]),
    experiments.scar.pitches.filter((_, site) => next.masks[1] & (1 << site)).map(pitch => [pitch, '5.40']));
  assert.match(app.ui['state-status'].textContent, /^Sample 34$/);
  await app.ui.play.fire('click');
});
