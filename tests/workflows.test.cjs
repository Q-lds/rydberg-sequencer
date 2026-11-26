const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');

test('external workflow actions use full commit pins and checkout leaves no credentials', () => {
  const dir = path.join(__dirname, '../.github/workflows');
  let externalActions = 0;
  for (const file of readdirSync(dir).filter(name => /\.ya?ml$/.test(name))) {
    const workflow = readFileSync(path.join(dir, file), 'utf8');
    for (const [, action] of workflow.matchAll(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/gm)) {
      if (action.startsWith('./')) continue;
      externalActions++;
      assert.match(action, /@[0-9a-f]{40}$/, `${file}: ${action}`);
    }
    for (const [, checkout] of workflow.matchAll(/- uses: actions\/checkout@[^\n]+\n([\s\S]*?)(?=\n\s*- |$)/g)) {
      assert.match(checkout, /\bpersist-credentials:\s*false\b/, file);
    }
  }
  assert.ok(externalActions >= 6);
});
