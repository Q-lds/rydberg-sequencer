const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { clips, encodeMidi } = require('../midi-examples.js');
const { loadApp } = require('./helpers/app-harness.cjs');

function fileFor(clip) {
  const bytes = fs.readFileSync(path.resolve(__dirname, '../examples/midi', clip.fileName));
  return { name: clip.fileName, size: bytes.length,
    async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); } };
}

for (const clip of clips) {
  test(`${clip.title}: the downloadable MIDI loads, changes phrases, and plays under every Hamiltonian`, async () => {
    const file = fileFor(clip);
    const header = Buffer.from(await file.arrayBuffer());
    assert.equal(header.toString('ascii', 0, 4), 'MThd');
    assert.equal(header.readUInt32BE(4), 6);
    assert.equal(header.readUInt16BE(8), 1);
    assert.equal(header.readUInt16BE(10), 2);
    assert.equal(header.readUInt16BE(12), 480);
    assert.deepEqual(header, Buffer.from(encodeMidi(clip)), 'Regenerate downloads after editing a composition');
    const app = loadApp({ measurementMode: 'fresh' });
    app.ui.file.files = [file];
    await app.ui.file.fire('change');
    assert.equal(app.ui.error.hidden, true);
    assert.equal(app.ui.phrase.max, 2);
    assert.equal(app.ui.track.children.length, 1);
    assert.equal(app.ui.track.children[0].textContent, clip.title);
    for (const phrase of [1, 2]) {
      await app.change('phrase', phrase);
      const from = (phrase - 1) * 8 * 480;
      const to = from + 8 * 480;
      const pitches = new Set(clip.notes.filter(note => note.start < to && note.end > from).map(note => note.pitch));
      assert.ok(pitches.size > 1 && pitches.size <= 24);
      assert.equal(app.ui['atom-count'].textContent, `${pitches.size} / 24 atoms`);
      assert.ok(app.ui.source.textContent.includes(`${clip.fileName} · phrase ${phrase}/2`));
      for (const evolution of ['resonant', 'detuned', 'staggered', 'independent', 'long-range']) {
        await app.change('evolution', evolution);
        assert.equal(app.ui.play.disabled, false);
        assert.match(app.ui.rest.textContent, /^\d+(?:\.\d+)?% chance of a rest$/);
        await app.ui.play.fire('click');
        assert.equal(app.ui.error.hidden, true);
        assert.equal(app.ui.play.textContent, 'Stop');
        app.tick(0.8);
        await app.ui.play.fire('click');
      }
    }
  });
}

test('the built-in picker loads the same music as the downloadable file and preserves physics controls', async () => {
  const app = loadApp({ evolution: 'detuned', measurementMode: 'weak', strength: 37, flip: 650, loop: true });
  assert.deepEqual(app.ui.example.children.map(option => option.value), clips.map(clip => clip.id));
  for (const clip of clips) {
    await app.change('example', clip.id);
    assert.ok(app.ui['example-description'].textContent.includes(clip.character));
    assert.equal(app.ui['example-download'].href, `examples/midi/${clip.fileName}`);
    assert.equal(app.ui['example-download'].download, clip.fileName);
    assert.equal(app.ui['example-tip'].textContent, clip.tip);
    await app.ui['load-example'].fire('click');
    assert.ok(app.ui.source.textContent.includes(clip.title));
    assert.equal(app.ui.evolution.value, 'detuned');
    assert.equal(app.ui['measurement-mode'].value, 'weak');
    assert.equal(app.ui.strength.value, '37');
    assert.equal(app.ui.flip.value, '650');
    assert.equal(app.ui.loop.checked, true);
    const imported = loadApp({ evolution: 'detuned', measurementMode: 'weak', strength: 37, flip: 650 });
    imported.ui.file.files = [fileFor(clip)];
    await imported.ui.file.fire('change');
    assert.deepEqual(app.builds.at(-1).blocked, imported.builds.at(-1).blocked);
    assert.equal(app.ui.ending.textContent, imported.ui.ending.textContent);
    assert.equal(app.ui.rest.textContent, imported.ui.rest.textContent);
  }
});

test('Surprise me loads another clip immediately without repeating the current selection', async () => {
  const app = loadApp(undefined, { random: () => 0 });
  const seen = new Set();
  for (let i = 0; i < clips.length; i++) {
    const previous = app.ui.example.value;
    await app.ui.surprise.fire('click');
    assert.notEqual(app.ui.example.value, previous);
    const clip = clips.find(clip => clip.id === app.ui.example.value);
    seen.add(clip.id);
    assert.ok(app.ui.source.textContent.includes(clip.title));
    assert.equal(app.ui.error.hidden, true);
  }
  assert.equal(seen.size, clips.length);
});

test('tempo changes control the real phrase duration, including the ending beat', async () => {
  const clip = clips.find(clip => clip.id === 'tidal-bloom');
  const app = loadApp({ measurementMode: 'fresh', loop: false });
  await app.change('example', clip.id);
  await app.ui['load-example'].fire('click');
  assert.ok(app.ui['example-description'].textContent.includes('64–80 BPM'));
  for (const number of [1, 2]) {
    await app.change('phrase', number);
    const from = (number - 1) * 8;
    const secondsPerBeat = beat => {
      const change = clip.tempos.findLast(change => change.beat <= beat);
      return Math.round(60000000 / change.bpm) / 1000000;
    };
    const duration = Array.from({ length: 8 }, (_, i) => secondsPerBeat(from + i)).reduce((a, b) => a + b, 0);
    const ending = Math.max(0.24, Math.min(0.9, secondsPerBeat(from + 8)));
    await app.ui.play.fire('click');
    app.tick(0.12 + duration + ending - 0.01);
    assert.equal(app.ui.play.textContent, 'Stop');
    app.tick(0.02);
    assert.equal(app.ui.play.textContent, 'Play phrase');
  }
});

test('loading a clip cancels an older pending MIDI import and stops current playback', async () => {
  const app = loadApp();
  let finishRead;
  const file = fileFor(clips[0]);
  app.ui.file.files = [{ ...file, arrayBuffer: () => new Promise(resolve => { finishRead = resolve; }) }];
  const pending = app.ui.file.fire('change');
  await app.ui.play.fire('click');
  assert.equal(app.ui.play.textContent, 'Stop');
  await app.change('example', clips[2].id);
  await app.ui['load-example'].fire('click');
  assert.equal(app.ui.play.textContent, 'Play phrase');
  finishRead(await file.arrayBuffer());
  await pending;
  assert.ok(app.ui.source.textContent.includes(clips[2].title));
});
