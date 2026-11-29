const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp } = require('./helpers/app-harness.cjs');
const { gridPoints, blockade } = require('../physics.js');
const { referenceSystem } = require('./helpers/reference.cjs');

test('dragging an interacting layout redraws its geometry and rebuilds physics on release', async () => {
  const app = loadApp({ evolution: 'long-range' });
  const [atom] = app.ui.board.children;
  const builds = app.builds.length;
  await atom.fire('pointerdown', { button: 0, pointerId: 4, clientX: 0, clientY: 0 });
  await atom.fire('pointermove', { pointerId: 4, clientX: -3, clientY: 0 });
  await atom.fire('pointermove', { pointerId: 4, clientX: -6, clientY: 0 });
  app.tick(.01);
  assert.equal(atom.style.left, '20%');
  assert.equal(app.builds.length, builds);
  await atom.fire('pointerup', { pointerId: 4 });
  assert.equal(app.builds.length, builds + 1);
  assert.equal(app.builds.at(-1).positions[0].x, 20);
});

test('the selector offers seven models and still changes the existing ending calculations', async () => {
  const app = loadApp({ measurementMode: 'fresh' });
  assert.deepEqual(app.ui.evolution.children.map(option => option.value),
    ['resonant', 'detuned', 'staggered', 'independent', 'long-range', 'rydberg', 'controlled']);
  const { blocked } = blockade(gridPoints(8));
  for (const evolution of ['resonant', 'detuned', 'staggered', 'independent', 'long-range']) {
    await app.change('evolution', evolution);
    assert.equal(app.builds.at(-1).evolution, evolution);
    const plus = referenceSystem(blocked, { evolution, positions: gridPoints(8) });
    const minus = referenceSystem(blocked, { evolution, positions: gridPoints(8), driveSign: -1 });
    const ending = minus.evolve(plus.evolve(plus.basis(), 0.5), 0.5);
    const expected = Number((100 * plus.probabilities(ending)[0]).toFixed(evolution === 'long-range' ? 2 : 0));
    assert.equal(app.ui.rest.textContent, `${expected}% chance of a rest`);
    assert.equal(app.saved().evolution, evolution);
  }
});

test('independent atoms hide blockade links and switching back restores them', async () => {
  const app = loadApp();
  const links = app.ui.links.innerHTML;
  assert.ok(links.includes('<line'));
  await app.change('evolution', 'independent');
  assert.equal(app.ui.links.innerHTML, '');
  assert.equal(app.ui.bonds.textContent, 'Blockade off · atoms evolve independently');
  await app.change('evolution', 'staggered');
  assert.equal(app.ui.links.innerHTML, links);
  assert.ok(app.ui.bonds.textContent.includes('16 blocked pairs'));
  assert.ok(app.ui['evolution-help'].textContent.includes('ascending pitch'));
  assert.ok(app.ui['flip-help'].textContent.includes('detuning stays on'));
});

test('Hamiltonian choices survive reloads and unsupported saved values fall back to resonant', async () => {
  for (const evolution of ['resonant', 'detuned', 'staggered', 'independent', 'long-range']) {
    const app = loadApp();
    await app.change('evolution', evolution);
    const reloaded = loadApp(app.saved());
    assert.equal(reloaded.ui.evolution.value, evolution);
    assert.equal(reloaded.builds[0].evolution, evolution);
    assert.equal(reloaded.ui.rest.textContent, app.ui.rest.textContent);
  }
  for (const saved of [{}, { evolution: 'missing' }, { evolution: '__proto__' }]) {
    const app = loadApp(saved);
    assert.equal(app.ui.evolution.value, 'resonant');
    assert.equal(app.builds[0].evolution, 'resonant');
  }
});

test('the drive sketch follows the pitches and pair rules on the sequencer board', async () => {
  const app = loadApp({ autonomous: true, autonomousPitches: [61, 70],
    autonomousPositions: { 61: { x: 25, y: 50 }, 70: { x: 44, y: 50 } } });
  const { ui } = app;
  assert.equal(ui['drive-scope'].textContent, 'C♯4 and B♭4.');
  assert.equal(ui['drive-pair-label'].textContent, 'Blocked');
  await app.change('evolution', 'rydberg');
  assert.equal(ui['drive-pair-label'].textContent, 'Energy shifted');
  await app.change('evolution', 'independent');
  assert.equal(ui['drive-sketch'].dataset.blocked, 'false');
  assert.match(ui['drive-description'].textContent, /Both single notes connect/);
  const single = loadApp({ autonomous: true, autonomousPitches: [62] });
  assert.equal(single.ui['drive-sketch'].dataset.sites, 'one');
  assert.equal(single.ui['drive-description'].textContent, 'The drive connects rest to D4.');
});

test('switching Hamiltonians refreshes weak trajectory previews without changing measurement settings', async () => {
  const app = loadApp();
  await app.change('measurement-mode', 'weak');
  await app.change('strength', 0);
  assert.equal(app.ui['strength-controls'].hidden, false);
  assert.equal(app.ui.dephase.parentElement.hidden, true);
  for (const evolution of ['detuned', 'staggered', 'resonant', 'independent', 'long-range']) {
    await app.change('evolution', evolution);
    assert.equal(app.ui['measurement-mode'].value, 'weak');
    assert.equal(app.ui.strength.value, '0');
    const expected = loadApp({ evolution, measurementMode: 'fresh' });
    assert.equal(app.ui.rest.textContent, `${expected.ui.rest.textContent} on this trajectory`);
    assert.equal(app.ui.error.hidden, true);
  }
});

test('playback locks the Hamiltonian selector and stopping or finishing restores it', async () => {
  for (const button of ['play', 'live']) {
    const app = loadApp({ evolution: 'detuned', measurementMode: 'fresh', loop: false });
    await app.ui[button].fire('click');
    assert.equal(app.ui.evolution.disabled, true);
    assert.equal(app.ui[button].textContent, 'Stop');
    assert.equal(app.ui.error.hidden, true);
    await app.ui[button].fire('click');
    assert.equal(app.ui.evolution.disabled, false);
    await app.ui[button].fire('click');
    app.tick(6);
    assert.equal(app.ui.evolution.disabled, false);
  }
});
