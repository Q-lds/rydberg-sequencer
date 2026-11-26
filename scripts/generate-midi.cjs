const fs = require('node:fs');
const path = require('node:path');
const { clips, encodeMidi } = require('../midi-examples.js');

const destination = path.resolve(__dirname, '../examples/midi');
fs.mkdirSync(destination, { recursive: true });
for (const clip of clips) {
  const bytes = encodeMidi(clip);
  fs.writeFileSync(path.join(destination, clip.fileName), bytes);
  process.stdout.write(`${clip.fileName}: ${bytes.length} bytes\n`);
}
