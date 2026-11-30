const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp } = require('./helpers/app-harness.cjs');
const { clips, encodeMidi } = require('../midi-examples.js');

async function exportFile(app) {
  await app.ui['export-settings'].fire('click');
  const { name, blob } = app.downloads.at(-1);
  assert.equal(name, 'rydberg-sequencer-settings.json');
  assert.equal(blob.type, 'application/json');
  return blob;
}

function importFile(app, file) {
  app.ui['settings-file'].files = [file];
  app.ui['settings-file'].value = 'settings.json';
  return app.ui['settings-file'].fire('change');
}

async function dragFirstAtom(app, x, y) {
  const [atom] = app.ui.board.children;
  await atom.fire('pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
  await atom.fire('pointermove', { pointerId: 1, clientX: x, clientY: y });
  await atom.fire('pointerup', { pointerId: 1 });
}

test('settings round-trip both atom layouts, playback controls, and sound settings', async () => {
  const source = loadApp();
  await dragFirstAtom(source, -3.123456789, 1.375);
  await source.ui.board.children.at(-1).fire('click');
  await source.ui['remove-atom'].fire('click');
  source.ui.pitch.value = 61;
  await source.ui['add-atom'].fire('click');
  const demo = source.builds.at(-1);

  source.ui.autonomous.checked = true;
  await source.ui.autonomous.fire('change');
  await source.change('experiment', 'scar');
  await dragFirstAtom(source, -.8754321, 0);
  await source.change('evolution-duration', 25.125);
  await source.change('tempo', 150);
  await source.change('gate', 125);
  await source.change('osc2-wave', 'square');
  await source.change('ring-phase-1', 47);
  await source.change('waveform-mode', 'quantum');
  source.ui.waveform.value = 194;
  await source.ui.waveform.fire('input');
  const autonomous = source.builds.at(-1);

  const file = await exportFile(source);
  const exported = JSON.parse(await file.text());
  assert.equal(exported.format, 'rydberg-sequencer');
  assert.equal(exported.version, 1);
  assert.deepEqual(exported.settings.positions[48], demo.positions[0]);
  assert.deepEqual(exported.settings.autonomousPositions[48], autonomous.positions[0]);
  assert.deepEqual(exported.settings.added, [61]);
  assert.deepEqual(exported.settings.removed, [71]);

  const target = loadApp();
  await target.ui.play.fire('click');
  await target.ui['import-settings'].fire('click');
  assert.equal(target.ui['settings-file'].clicked, true);
  await importFile(target, file);
  assert.equal(target.ui['settings-status'].textContent, 'Settings imported.');
  assert.equal(target.ui['settings-file'].value, '');
  assert.equal(target.ui.play.textContent, 'Play');
  assert.equal(target.ui['initial-configuration'].value, '1010101010');
  assert.equal(target.ui['tempo-value'].textContent, '1.5×');
  assert.deepEqual(target.builds.at(-1), autonomous);
  assert.deepEqual(target.saved(), exported.settings);
  assert.deepEqual(JSON.parse(await (await exportFile(target)).text()), exported);

  const reloaded = loadApp(target.saved());
  reloaded.ui.autonomous.checked = false;
  await reloaded.ui.autonomous.fire('change');
  assert.deepEqual(reloaded.builds.at(-1).positions, demo.positions);
  assert.deepEqual(reloaded.ui.board.children.map(atom => atom.textContent), ['C3', 'G3', 'C4', 'C♯4', 'D4', 'E4', 'G4', 'A4']);
});

test('importing photonic settings updates the active instrument and feedback controls', async () => {
  const source = loadApp();
  await source.change('instrument', 'photonic');
  const feedback = source.ui['photonic-preset'].children.at(-1).value;
  await source.change('photonic-preset', feedback);
  await source.change('photonic-mixing', 35);
  source.ui['photonic-distinguishable'].checked = true;
  await source.ui['photonic-distinguishable'].fire('change');
  const file = await exportFile(source);

  const target = loadApp();
  await importFile(target, file);
  assert.equal(target.ui['atomic-field'].hidden, true);
  assert.equal(target.ui['photonic-field'].hidden, false);
  assert.equal(target.ui['photonic-steps'].hidden, false);
  assert.equal(target.ui['photonic-mixing-value'].textContent, '35%');
  assert.equal(target.ui['photonic-distinguishable'].checked, true);
  assert.equal(target.ui.play.disabled, false);
  await target.ui.play.fire('click');
  assert.equal(target.ui.play.textContent, 'Stop');
});

test('a built-in MIDI clip is reopened at its exported phrase with its own layout', async () => {
  const source = loadApp();
  await source.change('example', clips[1].id);
  await source.ui['load-example'].fire('click');
  await source.change('phrase', 2);
  await dragFirstAtom(source, -3.5, 1.125);
  const file = await exportFile(source);
  const target = loadApp();
  await importFile(target, file);
  assert.equal(target.ui.example.value, clips[1].id);
  assert.equal(target.ui.source.textContent, source.ui.source.textContent);
  assert.equal(target.ui.phrase.value, '2');
  assert.deepEqual(target.builds.at(-1).positions, source.builds.at(-1).positions);
});

test('an uploaded MIDI layout is restored when its original source is available', async () => {
  const first = encodeMidi(clips[0]);
  const second = encodeMidi(clips[1]);
  // Append the second clip's melodic track after the first clip's two tracks.
  const trackOffset = 22 + new DataView(second.buffer).getUint32(18);
  const bytes = new Uint8Array(first.length + second.length - trackOffset);
  bytes.set(first);
  bytes.set(second.subarray(trackOffset), first.length);
  new DataView(bytes.buffer).setUint16(10, 3);
  const original = { name: 'My piece.mid', size: bytes.length, arrayBuffer: async () => bytes.buffer };
  async function loadMidi(app, file) {
    app.ui.file.files = [file];
    await app.ui.file.fire('change');
  }

  const source = loadApp();
  await loadMidi(source, original);
  await source.change('track', 1);
  await source.change('phrase', 2);
  await dragFirstAtom(source, -2.25, 0);
  const settings = await exportFile(source);

  const target = loadApp();
  await importFile(target, settings);
  assert.match(target.ui['settings-status'].textContent, /Load “My piece\.mid”/);
  assert.match(target.ui.source.textContent, /Demo phrase/);
  await loadMidi(target, { ...original, size: first.length, arrayBuffer: async () => first.buffer });
  assert.equal(target.ui.track.value, '0');
  assert.equal(target.ui.phrase.value, '1');
  await loadMidi(target, original);
  assert.equal(target.ui['settings-status'].textContent, 'MIDI layout restored.');
  assert.equal(target.ui.track.value, '1');
  assert.equal(target.ui.phrase.value, '2');
  assert.deepEqual(target.builds.at(-1).positions, source.builds.at(-1).positions);

  await target.change('track', 0);
  await importFile(target, settings);
  assert.equal(target.ui['settings-status'].textContent, 'Settings imported.');
  assert.equal(target.ui.track.value, '1');
  assert.equal(target.ui.phrase.value, '2');
  assert.deepEqual(target.builds.at(-1).positions, source.builds.at(-1).positions);
});

test('invalid and oversized settings leave playback, the board, and saved preferences intact', async () => {
  const app = loadApp({ tempo: 110 });
  await app.ui.play.fire('click');
  const original = app.saved();
  const board = app.ui.board.children.slice();
  const exported = JSON.parse(await (await exportFile(app)).text());
  const cases = [
    [new Blob(['{']), /invalid JSON/],
    [new Blob(['{}']), /Rydberg Sequencer settings file/],
    [new Blob([JSON.stringify({ ...exported, version: 2 })]), /version is unsupported/],
    [new Blob([JSON.stringify({ ...exported, settings: null })]), /“settings”/],
    [new Blob([JSON.stringify({ ...exported, settings: { ...exported.settings, tempo: 250 } })]), /“tempo”/],
    [new Blob([JSON.stringify({ ...exported, settings: { ...exported.settings, autonomousPitches: [128] } })]), /“autonomousPitches”/],
    [new Blob([JSON.stringify({ ...exported, settings: { ...exported.settings, positions: { 60: { x: 101, y: 50 } } } })]), /“positions”/],
    [new Blob([JSON.stringify({ ...exported, midi: { exampleId: 'unknown' } })]), /“midi.exampleId”/],
    [{ size: 256 * 1024 + 1, text: () => assert.fail('Oversized input should not be read') }, /256 KiB/],
  ];
  for (const [file, error] of cases) {
    await importFile(app, file);
    assert.match(app.ui['settings-status'].textContent, error);
    assert.equal(app.ui.play.textContent, 'Stop');
    assert.deepEqual(app.ui.board.children, board);
    assert.deepEqual(app.saved(), original);
  }
});

test('a slow settings read cannot overwrite a more recent import', async () => {
  const app = loadApp();
  const slowFile = await exportFile(loadApp({ tempo: 200 }));
  const recentFile = await exportFile(loadApp({ tempo: 65 }));
  let finishFirst;
  const delayedRead = new Promise(resolve => { finishFirst = resolve; });
  const firstImport = importFile(app, { size: slowFile.size, text: () => delayedRead });
  await importFile(app, recentFile);
  finishFirst(await slowFile.text());
  await firstImport;
  assert.equal(app.ui.tempo.value, '65');
  assert.equal(app.saved().tempo, 65);
  assert.equal(app.ui['settings-status'].textContent, 'Settings imported.');
});

test('applying settings supersedes a MIDI file still being read', async () => {
  const app = loadApp();
  const settings = await exportFile(loadApp({ tempo: 125 }));
  const midi = encodeMidi(clips[0]);
  let finishMidi;
  const delayedRead = new Promise(resolve => { finishMidi = resolve; });
  app.ui.file.files = [{ name: 'slow.mid', size: midi.byteLength, arrayBuffer: () => delayedRead }];
  const midiImport = app.ui.file.fire('change');
  await importFile(app, settings);
  finishMidi(midi.buffer);
  await midiImport;
  assert.match(app.ui.source.textContent, /Demo phrase/);
  assert.equal(app.ui.tempo.value, '125');
});
