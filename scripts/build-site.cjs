const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const files = ['index.html', 'style.css', 'physics.js', 'experiments.js', 'autonomous.js', 'autonomous-worker.js',
  'midi.js', 'midi-worker.js', 'midi-examples.js', 'quantum-view.js', 'photonic.js', 'synthesis.js',
  'audio-export.js', 'parameter-help.js', 'app.js', 'reference.js', 'LICENSE'];
const manifest = '.rydberg-build.json';
const defaultOutput = path.join(root, '_site');
const contentPolicy = "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; "
  + "img-src 'self' data:; media-src 'self' blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
function inside(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function outputPath(destination) {
  const target = path.resolve(destination);
  const source = fs.realpathSync(root);
  // Walk to an existing ancestor before resolving, so a symlink in a parent
  // cannot disguise the real output location.
  const suffix = [];
  let ancestor = target;
  while (!fs.lstatSync(ancestor, { throwIfNoEntry: false })) {
    suffix.unshift(path.basename(ancestor));
    ancestor = path.dirname(ancestor);
  }
  if (!suffix.length && fs.lstatSync(target).isSymbolicLink()) throw new Error('The site output cannot be a symlink.');
  const resolved = path.join(fs.realpathSync(ancestor), ...suffix);
  if (inside(resolved, source) || (inside(source, resolved) &&
      (target !== defaultOutput || resolved !== path.join(source, '_site')))) {
    throw new Error('Use a separate site output directory.');
  }
  return resolved;
}

function listOutput(destination) {
  const paths = [];
  function walk(relative) {
    const directory = path.join(destination, relative);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory() && (name === 'examples' || name === 'examples/midi')) walk(name);
      else if (entry.isFile()) paths.push(name);
      else throw new Error(`Unexpected site output entry: ${name}`);
    }
  }
  if (fs.lstatSync(destination, { throwIfNoEntry: false })) walk('');
  return paths;
}

function previousFiles(destination, output, expected, isDefault) {
  if (output.includes(manifest)) {
    const previous = JSON.parse(fs.readFileSync(path.join(destination, manifest), 'utf8'));
    if (!Array.isArray(previous) || previous.some(file => typeof file !== 'string' || file === manifest ||
        !/^(?:examples\/midi\/)?(?:\.nojekyll|[a-z0-9][a-z0-9._-]*)$/i.test(file))) {
      throw new Error('Invalid site output manifest.');
    }
    return new Set(previous);
  }
  // The former builder left only .nojekyll. Migrate an existing default
  // bundle when its contents all match current generated names.
  if (isDefault && output.includes('.nojekyll')) return new Set(expected);
  if (output.length) throw new Error('Choose an empty output directory or one created by this builder.');
  return new Set();
}

function buildSite(destination = defaultOutput) {
  const isDefault = path.resolve(destination) === defaultOutput;
  destination = outputPath(destination);
  const midi = fs.readdirSync(path.join(root, 'examples/midi'), { withFileTypes: true })
    .filter(file => file.isFile() && (file.name === 'README.md' || /^[a-z0-9][a-z0-9._-]*\.mid$/i.test(file.name)))
    .map(file => `examples/midi/${file.name}`).sort();
  const expected = [...files, ...midi, '.nojekyll'];
  const output = listOutput(destination);
  const previous = previousFiles(destination, output, expected, isDefault);
  for (const file of output) {
    if (file !== manifest && !previous.has(file)) {
      throw new Error(`Unexpected site output file: ${file}`);
    }
  }
  fs.mkdirSync(path.join(destination, 'examples/midi'), { recursive: true });
  // Unlink only inventoried files. Recreating them avoids overwriting any
  // hard link that happens to share a generated path.
  for (const file of output) fs.unlinkSync(path.join(destination, file));
  for (const file of [...files, ...midi]) {
    if (file === 'index.html') {
      const html = fs.readFileSync(path.join(root, file), 'utf8').replace('<meta charset="utf-8">',
        `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${contentPolicy}">`);
      fs.writeFileSync(path.join(destination, file), html, { flag: 'wx' });
    } else fs.copyFileSync(path.join(root, file), path.join(destination, file), fs.constants.COPYFILE_EXCL);
  }
  fs.writeFileSync(path.join(destination, '.nojekyll'), '', { flag: 'wx' });
  fs.writeFileSync(path.join(destination, manifest), JSON.stringify(expected) + '\n', { flag: 'wx' });
  return destination;
}

if (require.main === module) process.stdout.write(`Site ready: ${buildSite()}\n`);
module.exports = { buildSite };
