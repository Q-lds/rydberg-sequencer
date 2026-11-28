const assert = require('node:assert/strict');
const { test } = require('node:test');
const { distribution, phaseOutputs } = require('../photonic.js');
const { loadApp } = require('./helpers/app-harness.cjs');

test('phase paths and note odds agree with single-photon and full phrase measurements', () => {
  for (const [modes, photons] of [[12, 3], [6, 5]]) {
    const occupation = new Uint8Array(modes);
    for (const distinct of [false, true]) {
      const joint = distribution(modes, photons, 240, distinct);
      const single = distribution(modes, 1, 240);
      const heard = [0, 0];
      function visit(first, left) {
        if (left === 0) {
          const probability = joint.probability(occupation);
          for (const output of [0, 1]) if (occupation[output]) heard[output] += probability;
          return;
        }
        for (let mode = first; mode < modes; mode++) {
          occupation[mode]++;
          visit(mode, left - 1);
          occupation[mode]--;
        }
      }
      visit(0, photons);
      phaseOutputs(modes, photons, 240, [0, 1], distinct).forEach(({ points, noteProbability }, output) => {
        assert.equal(points.length, modes + 1);
        occupation[output] = 1;
        assert.ok(Math.abs(Math.hypot(...points.at(-1)) ** 2 - single.probability(occupation)) < 1e-12);
        occupation[output] = 0;
        assert.ok(Math.abs(noteProbability - heard[output]) < 1e-12);
      });
    }
  }
});

test('the inline phase drawing follows the slider, preset and photon comparison without sampling', async () => {
  const app = loadApp({ instrument: 'photonic', photonicPhase: 0 }, { random: () => assert.fail('Drew a phrase while illustrating paths') });
  const { ui } = app;
  assert.equal(ui['phase-note-first'].textContent, 'C4 · 100%');
  assert.equal(ui['phase-note-second'].textContent, 'E4 · 0%');
  const closed = ui['phase-paths-second'].innerHTML;
  ui['photonic-phase'].value = 240;
  await ui['photonic-phase'].fire('input');
  assert.notEqual(ui['phase-paths-second'].innerHTML, closed);
  assert.match(ui['phase-phrase-odds'].textContent, /C4 in 32.1%.*E4 in 17.3%/);
  const paths = ui['phase-paths-first'].innerHTML;
  ui['photonic-distinguishable'].checked = true;
  await ui['photonic-distinguishable'].fire('change');
  assert.equal(ui['phase-paths-first'].innerHTML, paths);
  assert.match(ui['phase-phrase-odds'].textContent, /C4 in 33.9%.*E4 in 18.5%/);
  await app.change('photonic-preset', 'autonomous');
  assert.equal(ui['photonic-phase-controls'].hidden, true);
  await app.change('photonic-preset', 'five-photon');
  assert.equal(ui['photonic-phase-controls'].hidden, false);
  assert.match(ui['phase-phrase-odds'].textContent, /5 photons.*C4 in 33.8%.*D4 in 13.6%/);
});

test('the ideal balanced beam splitter suppresses coincidences only for indistinguishable photons', () => {
  // On two modes the phase mask applies one third of the selected angle to
  // the second Fourier mode. A 90° relative phase makes the splitter balanced.
  const bosons = distribution(2, 2, 270);
  const distinguishable = distribution(2, 2, 270, true);
  for (const law of [bosons, distinguishable]) assert.ok(Math.abs(law.total - 1) < 1e-12);
  assert.deepEqual([...bosons.sample(.4).occupations], [2, 0]);
  assert.deepEqual([...bosons.sample(.6).occupations], [0, 2]);
  assert.ok(Math.abs(bosons.sample(.6).probability - .5) < 1e-12);
  assert.deepEqual([...distinguishable.sample(.6).occupations], [1, 1]);
  assert.ok(Math.abs(distinguishable.sample(.6).probability - .5) < 1e-12);
});

test('the dense twelve-mode circuit conserves three photons and resolves triple bunching', () => {
  const law = distribution(12, 3, 240);
  assert.equal(law.size, 364);
  assert.ok(Math.abs(law.total - 1) < 1e-12);
  // When all three photons land in mode 0 the six assignments have the same
  // amplitude. Dividing by 3! for the repeated output leaves a factor of six.
  const singlePhotonProbability = input => {
    const phases = Array.from({ length: 12 }, (_, k) => Math.PI / 180 * 240 * (k * k % 24) / 23 +
      2 * Math.PI * k * input / 12);
    return (phases.reduce((re, phase) => re + Math.cos(phase), 0) ** 2 +
      phases.reduce((im, phase) => im + Math.sin(phase), 0) ** 2) / 144;
  };
  const expected = 6 * [0, 4, 8].reduce((p, input) => p * singlePhotonProbability(input), 1);
  const result = law.sample(expected / 2);
  assert.deepEqual([...result.occupations], [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.ok(Math.abs(result.probability - expected) < 1e-12);
  assert.throws(() => distribution(24, 8, 240), /exceeds 3 million/);
});

test('photonic playback maps one joint measurement to the whole grid and the audio clock', async () => {
  let draws = 0;
  const app = loadApp({ loop: false, autonomous: true }, { random: () => { draws++; return .3; } });
  await app.change('instrument', 'photonic');
  assert.equal(app.ui['atomic-field'].hidden, true);
  assert.equal(app.ui['loop-toggle'].hidden, false);
  await app.ui.play.fire('click');
  assert.equal(draws, 1);
  assert.match(app.ui['photonic-status'].textContent, /Measurement 1/);
  // For this draw two photons land on beat 1/C4 and one on beat 3/G4.
  const rows = app.ui['photonic-grid'].children;
  assert.deepEqual(rows.map(row => row.children.slice(1).map(cell => Number(cell.textContent) || 0)),
    [[2, 0, 0], [0, 0, 0], [0, 0, 1], [0, 0, 0]]);
  for (let i = 0; i < 110; i++) app.tick(.02);
  assert.equal(draws, 1);
  assert.deepEqual(app.voices.map(voice => [voice.pitch, Number(voice.start.toFixed(2))]), [[60, .12], [67, 1.12]]);
  assert.ok(app.voices[0].envelope.gain.events[1].value > app.voices[1].envelope.gain.events[1].value);
  assert.equal(app.ui.play.textContent, 'Play phrase');
  assert.equal(app.ui['photonic-phase'].disabled, false);
  assert.equal(app.trajectories.length, 0);
});

test('looping draws each phrase afresh and instrument settings survive a reload', async () => {
  const samples = [.3, .7];
  const app = loadApp({ instrument: 'photonic', loop: true }, { random: () => samples.shift() });
  await app.ui.play.fire('click');
  for (let i = 0; i < 110; i++) app.tick(.02);
  assert.deepEqual(samples, []);
  assert.match(app.ui['photonic-status'].textContent, /Measurement 2/);
  assert.equal(app.ui['photonic-grid'].children[0].attributes['aria-current'], 'step');
  await app.change('instrument', 'rydberg');
  assert.equal(app.ui['atomic-field'].hidden, false);
  assert.equal(app.ui['photonic-field'].hidden, true);
  assert.equal(app.ui['photonic-phase'].disabled, false);

  await app.change('instrument', 'photonic');
  await app.change('photonic-phase', 0);
  app.ui['photonic-distinguishable'].checked = true;
  await app.ui['photonic-distinguishable'].fire('change');
  const reloaded = loadApp(app.saved(), { random: () => 0 });
  assert.equal(reloaded.ui['photonic-field'].hidden, false);
  assert.equal(reloaded.ui['photonic-distinguishable'].checked, true);
  assert.equal(reloaded.ui['photonic-phase-value'].textContent, '0°');
  await reloaded.ui.play.fire('click');
  assert.match(reloaded.ui['photonic-status'].textContent, /100% probability/);
});

test('tempo retimes upcoming photonic notes without measuring again', async () => {
  let draws = 0;
  const app = loadApp({ instrument: 'photonic', photonicPhase: 0, loop: false },
    { random: () => { draws++; return .5; } });
  await app.ui.play.fire('click');
  for (let i = 0; i < 17; i++) app.tick(.02);
  app.ui.tempo.value = 200;
  await app.ui.tempo.fire('input');
  for (let i = 0; i < 49; i++) app.tick(.02);
  assert.equal(draws, 1);
  assert.deepEqual(app.voices.map(voice => [voice.pitch, Number(voice.start.toFixed(2))]),
    [[60, .12], [64, .48], [67, .73]]);
});

test('switching to five photons gives each of the four beats six pitch choices', async () => {
  let draws = 0;
  const app = loadApp({ instrument: 'photonic', photonicPhase: 0, loop: false },
    { random: () => { draws++; return .5; } });
  const headings = () => app.ui['photonic-pitch-head'].children.map(cell => cell.textContent);
  const grid = () => app.ui['photonic-grid'].children.map(row =>
    row.children.slice(1).map(cell => Number(cell.textContent) || 0));
  assert.equal(app.ui['photonic-guide-link'].hidden, false);
  assert.equal(app.ui['rydberg-guide-link'].hidden, true);
  assert.equal(app.ui['photonic-preset'].value, 'three-photon');
  assert.deepEqual(headings(), ['Beat', 'C4', 'E4', 'G4']);
  await app.ui.play.fire('click');
  await app.ui.play.fire('click');

  await app.change('photonic-preset', 'five-photon');
  assert.deepEqual(headings(), ['Beat', 'C4', 'D4', 'E4', 'G4', 'A4', 'B4']);
  assert.match(app.ui['photonic-size'].textContent, /5 photons · 24 modes/);
  assert.equal(grid().flat().length, 24);
  assert.equal(grid().flat().every(count => count === 0), true);
  assert.equal(loadApp(app.saved()).ui['photonic-preset'].value, 'five-photon');

  await app.ui.play.fire('click');
  assert.equal(app.ui['photonic-preset'].disabled, true);
  // At 0° the photons exit at the five injection modes (0, 4, 9, 14, 19).
  assert.deepEqual(grid(), [[1, 0, 0, 0, 1, 0], [0, 0, 0, 1, 0, 0], [0, 0, 1, 0, 0, 0], [0, 1, 0, 0, 0, 0]]);
  for (let i = 0; i < 110; i++) app.tick(.02);
  assert.deepEqual(app.voices.map(voice => [voice.pitch, Number(voice.start.toFixed(2))]),
    [[60, .12], [69, .12], [67, .62], [64, 1.12], [62, 1.62]]);
  assert.equal(draws, 2);
  assert.equal(app.ui.play.textContent, 'Play phrase');
  assert.equal(app.ui['photonic-preset'].disabled, false);
  await app.change('photonic-preset', 'three-photon');
  assert.deepEqual(headings(), ['Beat', 'C4', 'E4', 'G4']);
});
