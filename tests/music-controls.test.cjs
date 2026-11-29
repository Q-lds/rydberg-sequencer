const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp } = require('./helpers/app-harness.cjs');

const settings = { measurementMode: 'chain', strength: 0, evolution: 'independent', flip: 1000, loop: false };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `Expected ${expected}, got ${actual}`);
const masterFor = app => app.audioNodes.find(node => node.connections.some(destination => destination.kind === 'destination'));
function advance(app, until) {
  while (app.now() < until - 1e-10) app.tick(Math.min(0.025, until - app.now()));
}
async function play(saved = {}) {
  const app = loadApp({ ...settings, ...saved }, { random: () => 0 });
  await app.ui.play.fire('click');
  return app;
}
async function input(app, name, value) {
  app.ui[name].value = value;
  await app.ui[name].fire('input');
}

test('gate scales every audible note and the boundary chord without moving their onsets', async () => {
  const original = await play();
  advance(original, 6);
  assert.ok(original.voices.length > 10);
  for (const gate of [25, 200]) {
    const app = await play({ gate });
    advance(app, 6);
    assert.deepEqual(app.voices.map(voice => [voice.pitch, voice.start]), original.voices.map(voice => [voice.pitch, voice.start]));
    app.voices.forEach((voice, i) => close(voice.end - voice.start, (original.voices[i].end - original.voices[i].start) * gate / 100));
    assert.deepEqual(app.trajectories.at(-1).masks, original.trajectories.at(-1).masks);
    assert.equal(app.ui.play.textContent, 'Play phrase');
  }
});

test('release adds its stated milliseconds after the gate and the envelope reaches silence', async () => {
  const original = await play();
  const app = await play({ gate: 50, release: 200 });
  advance(original, 6);
  advance(app, 6);
  assert.equal(app.voices.length, original.voices.length);
  app.voices.forEach((voice, i) => {
    const gateDuration = (original.voices[i].end - original.voices[i].start) / 2;
    close(voice.end - voice.start, gateDuration + 0.2);
    const events = voice.envelope.gain.events;
    const noteOff = events.at(-2);
    close(noteOff.time, voice.start + gateDuration);
    assert.ok(noteOff.value > 0);
    assert.deepEqual(events.at(-1), { type: 'ramp', value: 0, time: voice.end });
    assert.ok(events.every((event, j) => j === 0 || event.time >= events[j - 1].time));
    assert.equal(voice.envelope.disconnected, true, 'Ended voices release their audio nodes');
  });
});

test('gate, release, and volume restore, persist, and reject invalid saved ranges', async () => {
  const app = loadApp({ gate: 150, release: 230, volume: 61 });
  assert.equal(app.ui['gate-value'].textContent, '150%');
  assert.equal(app.ui['release-value'].textContent, '230 ms');
  assert.equal(app.ui['volume-value'].textContent, '61%');
  for (const [name, value] of [['gate', 35], ['release', 100], ['volume', 0]]) {
    await input(app, name, value);
    await app.ui[name].fire('change');
  }
  const reloaded = loadApp(app.saved());
  assert.equal(reloaded.ui.gate.value, '35');
  assert.equal(reloaded.ui.release.value, '100');
  assert.equal(reloaded.ui.volume.value, '0');
  assert.equal(reloaded.ui['volume-value'].textContent, 'Muted');
  assert.equal(reloaded.ui.gate.attributes['aria-valuetext'], '35 percent note length');
  const high = loadApp({ gate: 900, release: 9999, volume: 200 });
  assert.equal(high.ui.gate.value, '200');
  assert.equal(high.ui.release.value, '3000');
  assert.equal(high.ui.volume.value, '100');
  const low = loadApp({ gate: -5, release: -30, volume: -1 });
  assert.equal(low.ui.gate.value, '10');
  assert.equal(low.ui.release.value, '0');
  assert.equal(low.ui.volume.value, '0');
  const invalid = loadApp({ gate: 'bad', release: null, volume: {} });
  assert.equal(invalid.ui.gate.value, '100');
  assert.equal(invalid.ui.release.value, '0');
  assert.equal(invalid.ui.volume.value, '100');
});

test('live gate/release changes affect upcoming notes without restarting or rerolling the trajectory', async () => {
  const app = await play();
  advance(app, 1);
  const existing = app.voices.map(voice => [voice.start, voice.end]);
  assert.ok(existing.length > 0);
  const trajectory = app.trajectories.at(-1);
  const count = app.trajectories.length;
  const status = app.ui['pass-status'].textContent;
  await input(app, 'gate', 50);
  await input(app, 'release', 100);
  advance(app, 1.6);
  assert.deepEqual(app.voices.slice(0, existing.length).map(voice => [voice.start, voice.end]), existing);
  const next = app.voices.slice(existing.length);
  assert.ok(next.length > 0);
  next.forEach(voice => close(voice.end - voice.start, 0.215 * 0.5 + 0.1));
  assert.equal(app.trajectories.length, count);
  assert.equal(app.trajectories.at(-1), trajectory);
  assert.equal(app.ui['pass-status'].textContent, status);
  assert.equal(app.ui.gate.disabled, false);
  assert.equal(app.ui.release.disabled, false);
});

test('volume sets the master gain, can mute sounding notes smoothly, and never changes outcomes', async () => {
  const app = await play({ volume: 40, release: 500 });
  const master = masterFor(app);
  assert.deepEqual(master.gain.events[0], { type: 'set', value: 0.4, time: 0 });
  advance(app, 1);
  const count = app.trajectories.length;
  const notes = app.voices.map(voice => [voice.start, voice.end]);
  await input(app, 'volume', 0);
  const muted = master.gain.events.at(-1);
  assert.deepEqual(muted, { type: 'target', value: 0, time: app.now(), constant: 0.015 });
  assert.equal(app.ui['volume-value'].textContent, 'Muted');
  await input(app, 'volume', 80);
  assert.equal(master.gain.events.at(-1).value, 0.8);
  assert.equal(app.trajectories.length, count);
  assert.deepEqual(app.voices.map(voice => [voice.start, voice.end]), notes);
});

test('long note tails survive loop boundaries, carry the same quantum state, and disconnect when finished', async () => {
  const app = await play({ loop: true, gate: 200, release: 500 });
  const master = masterFor(app);
  const first = app.trajectories.at(-1);
  advance(app, 3.6);
  const ending = app.voices.filter(voice => Math.abs(voice.start - 3.56) < 1e-8);
  assert.ok(ending.length > 0);
  ending.forEach(voice => close(voice.end, 3.56 + 0.43 * 2 + 0.5));
  advance(app, 4.03);
  assert.equal(app.ui['pass-status'].textContent, 'Pass 2 · quantum state carried');
  assert.equal(app.trajectories.at(-1).initialStates, first.finalStates);
  assert.ok(ending.every(voice => !voice.bus.disconnected), 'The boundary must not truncate sounding tails');
  advance(app, 5.03);
  assert.ok(ending.every(voice => voice.bus.disconnected));
  advance(app, 24);
  const activeBuses = app.audioNodes.filter(node => node.connections.includes(master));
  assert.ok(activeBuses.length < 15, `Completed slots must be removed, got ${activeBuses.length} active buses`);
  await app.ui.play.fire('click');
  assert.equal(master.disconnected, true, 'Stop silences all outstanding tails');
});

test('one-shot playback lets the last release finish before stopping', async () => {
  const app = await play({ gate: 200, release: 500 });
  advance(app, 4.5);
  assert.equal(app.ui.play.textContent, 'Stop');
  const soundEnd = Math.max(...app.voices.map(voice => voice.end));
  assert.ok(soundEnd > 4.5);
  advance(app, soundEnd - 0.001);
  assert.equal(app.ui.play.textContent, 'Stop');
  advance(app, soundEnd + 0.001);
  assert.equal(app.ui.play.textContent, 'Play phrase');
});

test('sounding atom highlights follow the gate and release instead of the original MIDI duration', async () => {
  const short = await play({ gate: 25 });
  const tail = await play({ gate: 25, release: 200 });
  advance(short, 1);
  advance(tail, 1);
  assert.ok(short.ui.board.children.some(atom => atom.classList.contains('sounding')));
  advance(short, 1.1);
  advance(tail, 1.1);
  assert.ok(short.ui.board.children.every(atom => !atom.classList.contains('sounding')));
  assert.ok(tail.ui.board.children.some(atom => atom.classList.contains('sounding')));
});

test('sound controls do not rebuild any Hamiltonian or alter carried quantum amplitudes', async () => {
  for (const evolution of ['resonant', 'detuned', 'staggered', 'independent', 'long-range']) {
    const original = await play({ evolution, loop: true });
    const shaped = await play({ evolution, loop: true, gate: 150, release: 300, volume: 30 });
    advance(original, 4.1);
    advance(shaped, 4.1);
    assert.equal(shaped.builds.length, original.builds.length);
    assert.deepEqual(shaped.trajectories.map(trajectory => trajectory.masks), original.trajectories.map(trajectory => trajectory.masks));
    assert.deepEqual(JSON.parse(JSON.stringify(shaped.trajectories.at(-1).finalStates)),
      JSON.parse(JSON.stringify(original.trajectories.at(-1).finalStates)));
  }
});
