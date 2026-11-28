const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp } = require('./helpers/app-harness.cjs');

function percentages(list) {
  return list.children.filter(item => item.tagName === 'dd').map(item => item.children[1].textContent);
}

test('the reference tab compares the seven Hamiltonians on a separate register during playback', async () => {
  const app = loadApp(undefined, { random: () => .5 });
  const { ids, ui } = app;
  await ui.play.fire('click');
  const saved = app.saved();
  await ids['reference-tab'].fire('click');
  assert.equal(ids.reference.hidden, false);
  assert.equal(ids.sequencer.hidden, true);
  const model = ids['ref-model'];
  assert.equal(model.children.length, 7);
  assert.equal(percentages(ids['ref-atom-odds']).at(-1), '0%');
  assert.equal(ids['ref-pair-label'].textContent, 'Blocked');
  ids['ref-spacing'].value = 8;
  await ids['ref-spacing'].fire('input');
  assert.deepEqual(percentages(ids['ref-atom-odds']), ['25%', '25%', '25%', '25%']);
  ids['ref-time'].value = 0;
  for (const option of model.children) {
    model.value = option.value;
    await model.fire('change');
    assert.deepEqual(percentages(ids['ref-atom-odds']), ['100%', '0%', '0%', '0%'], option.value);
  }
  await ids['reference-tab'].fire('keydown', { key: 'ArrowLeft', preventDefault() {} });
  assert.equal(ids.sequencer.hidden, false);
  assert.equal(ids['sequencer-tab'].attributes['aria-selected'], 'true');
  assert.equal(ui.play.textContent, 'Stop');
  assert.deepEqual(app.saved(), saved);
});

test('the photon drawing distinguishes two-photon interference from independent routing', async () => {
  const { ids } = loadApp();
  await ids['reference-tab'].fire('click');
  const odds = ids['ref-photon-odds'];
  assert.deepEqual(percentages(odds), ['50%', '0%', '50%']);
  ids['ref-distinct'].checked = true;
  await ids['ref-distinct'].fire('change');
  assert.deepEqual(percentages(odds), ['25%', '50%', '25%']);
  for (const mixing of [0, 100]) {
    ids['ref-mixing'].value = mixing;
    await ids['ref-mixing'].fire('input');
    assert.deepEqual(percentages(odds), ['0%', '100%', '0%']);
  }
});
