const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const files = ['index.html', 'style.css', 'physics.js', 'experiments.js', 'autonomous.js', 'autonomous-worker.js',
  'midi.js', 'midi-examples.js', 'quantum-view.js', 'app.js', 'LICENSE'];

function buildSite(destination = path.join(root, '_site')) {
  destination = path.resolve(destination);
  const sourceDirectory = destination === root || destination.startsWith(root + path.sep);
  if ((sourceDirectory && destination !== path.join(root, '_site')) ||
      destination === path.parse(destination).root || root.startsWith(destination + path.sep)) {
    throw new Error('Use a separate site output directory.');
  }
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  for (const file of files) fs.copyFileSync(path.join(root, file), path.join(destination, file));
  fs.cpSync(path.join(root, 'examples/midi'), path.join(destination, 'examples/midi'), { recursive: true });
  fs.writeFileSync(path.join(destination, '.nojekyll'), '');
  return destination;
}

if (require.main === module) process.stdout.write(`Site ready: ${buildSite()}\n`);
module.exports = { buildSite };
