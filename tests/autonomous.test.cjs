const assert = require('node:assert/strict');
const { test } = require('node:test');
const { blockade, buildPhysics, weakReadouts } = require('../physics.js');
const { referenceSystem } = require('./helpers/reference.cjs');
const { loadApp } = require('./helpers/app-harness.cjs');

const pitches = [48, 55, 60, 62, 64, 67, 69, 71];
const close = (actual, expected, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `Expected ${expected}, got ${actual}`);

test('autonomous playback schedules every bit of each joint chord on an uninterrupted fixed clock', async () => {
  const app = loadApp({ autonomous: true, initialConfiguration: '10000000', omegaT: 6,
    flip: 500, strength: 100, measurementMode: 'weak', dephase: true, loop: false }, { random: () => .3 });
  assert.equal(app.ui['midi-panel'].hidden, true);
  assert.equal(app.ui['ending-panel'].hidden, true);
  await app.ui.play.fire('click');
  for (let i = 0; i < 550; i++) app.tick(.01);
  const [first, second] = app.trajectories;
  assert.equal(app.builds.at(-1).omegaT, 6);
  assert.equal(first.initialMask, 1);
  assert.equal(first.flipPoint, null);
  assert.equal(first.strength, 0);
  assert.equal(first.probes.length, 0);
  assert.equal(first.measureEnding, false);
  assert.deepEqual(first.times, Array.from({ length: 33 }, (_, index) => index / 32));
  assert.equal(second.initialStates, first.finalStates);
  assert.match(app.ui['state-status'].textContent, /^Sample 34/);
  const expected = [...first.masks.slice(0, 32), ...second.masks.slice(0, 3)];
  for (const [index, mask] of expected.entries()) {
    const time = .12 + .16 * index;
    const heard = app.voices.filter(voice => Math.abs(voice.start - time) < 1e-8).map(voice => voice.pitch);
    assert.deepEqual(heard, pitches.filter((_, site) => mask & (1 << site)), `Sample ${index + 1}`);
  }
  assert.equal(app.voices.length, expected.reduce((sum, mask) => sum + pitches.filter((_, site) => mask & (1 << site)).length, 0));
  await app.ui.play.fire('click');
  assert.equal(app.ui.play.textContent, 'Play');
  await app.ui.play.fire('click');
  assert.equal(app.trajectories.at(-1).initialMask, 1);
  assert.equal(app.trajectories.at(-1).initialStates, null);
});

test('tempo changes only the audio clock, including across missed cycles', async () => {
  const app = loadApp({ autonomous: true, omegaT: Math.PI, autonomousPitches: [60], initialConfiguration: '1' }, { random: () => .3 });
  await app.ui.play.fire('click');
  assert.equal(app.voices.length, 0);
  await app.change('tempo', 200);
  await app.ui.tempo.fire('input');
  for (let i = 0; i < 24; i++) app.tick(.01);
  close(app.voices[0].start, .12);
  close(app.voices[1].start, .20);
  const first = app.trajectories[0];
  app.tick(3 * 32 * .08);
  const resumed = app.trajectories.at(-1);
  assert.deepEqual(resumed.times, first.times);
  close(resumed.frames[0].before.probabilities[0], Math.cos(3 * Math.PI / 2) ** 2);
  assert.match(app.ui['state-status'].textContent, /^Sample 98/);
  assert.equal(app.voices.filter(voice => voice.start > 1).length <= 1, true, 'Missed samples are not played in a burst');
});

test('invalid configurations block Play and the autonomous register is separate from MIDI', async () => {
  const app = loadApp({ autonomous: true, initialConfiguration: '11000000' });
  assert.equal(app.ui.play.disabled, true);
  assert.match(app.ui['autonomous-error'].textContent, /Linked atoms/);
  await app.change('initial-configuration', '10');
  assert.match(app.ui['autonomous-error'].textContent, /8 zeros or ones/);
  await app.change('initial-configuration', '10000000');
  assert.equal(app.ui.play.disabled, false);
  await app.change('evolution-duration', '');
  assert.equal(app.ui.play.disabled, true);
  await app.change('evolution-duration', '24');
  assert.equal(app.ui.play.disabled, false);
  app.ui.autonomous.checked = false;
  await app.ui.autonomous.fire('change');
  await app.ui['load-example'].fire('click');
  const midiSource = app.ui.source.textContent;
  assert.equal(app.ui['midi-panel'].hidden, false);
  app.ui.autonomous.checked = true;
  await app.ui.autonomous.fire('change');
  assert.equal(app.builds.at(-1).blocked.length, 8);
  const restored = loadApp(app.saved());
  assert.equal(restored.ui.autonomous.checked, true);
  assert.equal(restored.ui['initial-configuration'].value, '10000000');
  app.ui.autonomous.checked = false;
  await app.ui.autonomous.fire('change');
  assert.equal(app.ui.source.textContent, midiSource);
});

test('explicit pulse area agrees with independent dense evolution from an excited state', () => {
  const positions = [0, 16, 32].map(x => ({ x, y: 0 }));
  const { blocked } = blockade(positions);
  for (const evolution of ['resonant', 'detuned', 'staggered', 'long-range', 'independent']) {
    const components = buildPhysics(blocked, evolution, { positions, omegaT: 48 });
    const reference = referenceSystem(blocked, { evolution, positions });
    const expected = reference.probabilities(reference.evolve(reference.basis(1), 24 / 1.92));
    const simulate = value => weakReadouts(components, [0, .25, .72, 1], {
      strength: 0, flipPoint: null, initialMask: 1, chordDraw: () => value, measureEnding: false,
    });
    const low = simulate(0);
    const high = simulate(1 - Number.EPSILON);
    assert.notDeepEqual(low.masks, high.masks);
    assert.deepEqual(low.finalStates, high.finalStates);
    for (const [index, mask] of reference.states.entries()) {
      const joint = components.reduce((probability, { sites, model }, component) => {
        const local = sites.reduce((bits, site, i) => bits | (((mask >> site) & 1) << i), 0);
        return probability * model.populations(low.finalStates[component])[model.states.indexOf(local)];
      }, 1);
      close(joint, expected[index]);
    }
  }
  assert.throws(() => buildPhysics([0], 'resonant', { omegaT: NaN }), /positive and finite/);
});
