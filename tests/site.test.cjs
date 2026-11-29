const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildSite } = require('../scripts/build-site.cjs');
const { clips, encodeMidi } = require('../midi-examples.js');
const { loadApp } = require('./helpers/app-harness.cjs');
const root = path.resolve(__dirname, '..');

function staging(t) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'rydberg-pages-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  return path.join(temporary, 'site');
}

test('the Pages bundle has all runtime assets, original MIDI bytes, and valid repository-relative URLs', t => {
  const destination = buildSite(staging(t));
  const html = fs.readFileSync(path.join(destination, 'index.html'), 'utf8');
  const base = new URL('https://example.github.io/rydberg-sequencer/');
  const assets = [...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"]+)"/g)].map(match => match[1]);
  assert.equal(assets.length, 13);
  assert.ok(assets.includes('reference.js'));
  assert.ok(assets.includes('audio-export.js'));
  assert.match(html, /Content-Security-Policy" content="[^"]*script-src 'self'; worker-src 'self'/);
  assert.ok(fs.statSync(path.join(destination, 'midi-worker.js')).isFile());
  for (const asset of assets) {
    const url = new URL(asset, base);
    assert.ok(url.pathname.startsWith(base.pathname), `${asset} must work under a repository subpath`);
    assert.ok(fs.statSync(path.join(destination, asset)).isFile());
    assert.deepEqual(fs.readFileSync(path.join(destination, asset)), fs.readFileSync(path.join(root, asset)));
  }
  assert.deepEqual(fs.readFileSync(path.join(destination, 'autonomous-worker.js')),
    fs.readFileSync(path.join(root, 'autonomous-worker.js')));
  for (const clip of clips) {
    const relative = `examples/midi/${clip.fileName}`;
    assert.ok(new URL(relative, base).pathname.startsWith(base.pathname));
    assert.deepEqual(fs.readFileSync(path.join(destination, relative)), Buffer.from(encodeMidi(clip)));
  }
  assert.ok(fs.existsSync(path.join(destination, '.nojekyll')));
  assert.match(fs.readFileSync(path.join(destination, 'LICENSE'), 'utf8'), /^MIT License/);
  for (const excluded of ['.git', '.github', 'tests', 'scripts', 'package.json']) assert.equal(fs.existsSync(path.join(destination, excluded)), false);
});

test('the built site runs the actual app, loads its clips, and changes tempo during playback', async t => {
  const destination = buildSite(staging(t));
  const app = loadApp(undefined, { root: destination, random: () => 0 });
  await app.change('example', 'neon-staircase');
  await app.ui['load-example'].fire('click');
  await app.ui.play.fire('click');
  app.tick(0.4);
  app.ui.tempo.value = '50';
  await app.ui.tempo.fire('input');
  assert.equal(app.ui['tempo-value'].textContent, '0.5×');
  assert.equal(app.ui.play.textContent, 'Stop');
  assert.equal(app.ui.error.hidden, true);
  const download = app.ui['example-download'].href;
  assert.deepEqual(fs.readFileSync(path.join(destination, download)), Buffer.from(encodeMidi(clips[0])));
});

test('rebuilding removes stale files listed in the manifest and refuses to touch other files', t => {
  const destination = buildSite(staging(t));
  const manifest = path.join(destination, '.rydberg-build.json');
  const previous = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  fs.writeFileSync(path.join(destination, 'stale.txt'), 'old output');
  fs.writeFileSync(manifest, JSON.stringify([...previous, 'stale.txt']));
  buildSite(destination);
  assert.equal(fs.existsSync(path.join(destination, 'stale.txt')), false);
  fs.writeFileSync(path.join(destination, 'notes.txt'), 'keep me');
  assert.throws(() => buildSite(destination), /Unexpected site output file/);
  assert.equal(fs.readFileSync(path.join(destination, 'notes.txt'), 'utf8'), 'keep me');
});

test('the builder refuses source directories, aliases into the source and unowned output', t => {
  assert.throws(() => buildSite(root), /separate site output/);
  assert.throws(() => buildSite(path.dirname(root)), /separate site output/);
  assert.throws(() => buildSite(path.parse(root).root), /separate site output/);
  assert.throws(() => buildSite(path.join(root, 'examples')), /separate site output/);
  const destination = staging(t);
  const sourceAlias = path.join(path.dirname(destination), 'source-alias');
  fs.symlinkSync(root, sourceAlias, 'dir');
  assert.throws(() => buildSite(path.join(sourceAlias, 'test-output')), /separate site output/);
  assert.throws(() => buildSite(sourceAlias), /symlink/);
  fs.mkdirSync(destination);
  const sentinel = path.join(destination, 'notes.txt');
  fs.writeFileSync(sentinel, 'keep me');
  assert.throws(() => buildSite(destination), /empty output directory/);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep me');
  assert.ok(fs.existsSync(path.join(root, 'app.js')));
});

test('a symlink inside previously generated output is rejected without following it', t => {
  const destination = buildSite(staging(t));
  const external = path.join(path.dirname(destination), 'outside.txt');
  const asset = path.join(destination, 'app.js');
  fs.writeFileSync(external, 'keep me');
  fs.unlinkSync(asset);
  fs.symlinkSync(external, asset);
  assert.throws(() => buildSite(destination), /Unexpected site output entry/);
  assert.equal(fs.readFileSync(external, 'utf8'), 'keep me');
});
