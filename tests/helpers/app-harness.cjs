const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Minimal DOM/audio boundaries for executing the actual browser scripts in
// Node. Physics, app event handlers, previews, and localStorage code run intact.
class Element {
  constructor(tag = 'div') {
    this.tagName = tag;
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.attributes = {};
    this.listeners = new Map();
    this.disabled = this.hidden = this.checked = false;
    this.textContent = this.innerHTML = '';
    this.parentElement = { hidden: false };
    const classes = new Set();
    this.classList = {
      contains: name => classes.has(name),
      remove: name => classes.delete(name),
      toggle: (name, force = !classes.has(name)) => force ? classes.add(name) : classes.delete(name),
    };
  }
  get value() { return this._value ?? this.children[0]?.value ?? ''; }
  set value(value) { this._value = String(value); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, handler) { this.listeners.set(type, handler); }
  async fire(type, event = {}) { return this.listeners.get(type)?.({ target: this, ...event }); }
  click() { this.clicked = true; return this.fire('click'); }
  append(...children) {
    children.forEach(child => { child.parentElement = this; });
    this.children.push(...children);
  }
  replaceChildren(...children) {
    this.children = [];
    this._value = undefined;
    this.append(...children);
  }
  remove() {
    const index = this.parentElement.children?.indexOf(this);
    if (index >= 0) this.parentElement.children.splice(index, 1);
  }
  focus() {}
  getBoundingClientRect() { return { width: 100, height: 100 }; }
  setPointerCapture() {}
}

function loadApp(saved, { random = Math.random, root = path.resolve(__dirname, '../..'), worker } = {}) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const ui = {};
  for (const match of html.matchAll(/<([a-z][\w-]*)\b([^>]*\bdata-ui="([^"]+)"[^>]*)>/g)) {
    const [, tag, attrs, key] = match;
    const element = new Element(tag);
    element.dataset.ui = key;
    for (const attr of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) element.setAttribute(attr[1], attr[2]);
    if (Object.hasOwn(element.attributes, 'value')) element.value = element.attributes.value;
    element.disabled = /\sdisabled\b/.test(attrs);
    element.hidden = /\shidden\b/.test(attrs);
    if (tag === 'select') {
      const end = html.indexOf('</select>', match.index);
      for (const option of html.slice(match.index, end).matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)) {
        const child = new Element('option');
        child.value = option[1];
        child.textContent = option[2];
        element.append(child);
      }
    }
    ui[key] = element;
  }
  const ids = {};
  for (const [, tag, attrs, id] of html.matchAll(/<([a-z][\w-]*)\b([^>]*\sid="([^"]+)"[^>]*)>/gi)) {
    const key = attrs.match(/\bdata-ui="([^"]+)"/)?.[1];
    const element = ids[id] = ui[key] ?? new Element(tag);
    for (const name of ['value', 'min', 'max']) {
      const value = attrs.match(new RegExp('\\b' + name + '="([^"]+)"'))?.[1];
      if (value !== undefined) element[name] = value;
    }
  }
  ids['rydberg-music-game'].querySelectorAll = () => Object.values(ui);
  const storage = new Map();
  if (saved !== undefined) storage.set('rydberg-sequencer-v1', JSON.stringify(saved));
  const intervals = new Map();
  const animationFrames = new Map();
  let animationId = 0;
  const audioInstances = [];
  const voices = [];
  const audioNodes = [];
  const downloads = [];
  const objectUrls = new Map();
  let objectId = 0;
  const parameter = () => {
    const events = [];
    return {
      kind: 'param', value: 0, events,
      setValueAtTime(value, time) { events.push({ type: 'set', value, time }); },
      linearRampToValueAtTime(value, time) { events.push({ type: 'ramp', value, time }); },
      setTargetAtTime(value, time, constant) { events.push({ type: 'target', value, time, constant }); },
      cancelScheduledValues(time) { events.push({ type: 'cancel', time }); },
    };
  };
  const node = kind => {
    const result = {
      kind, connections: [], disconnected: false,
      connect(destination) { this.connections.push(destination); return destination; },
      disconnect(destination) {
        this.connections = destination ? this.connections.filter(target => target !== destination) : [];
        this.disconnected = !this.connections.length;
      },
      frequency: parameter(), detune: parameter(), gain: parameter(), Q: parameter(), pan: parameter(),
    };
    audioNodes.push(result);
    return result;
  };
  class AudioContext {
    constructor() { this.currentTime = 0; this.sampleRate = 48000; this.destination = node('destination'); audioInstances.push(this); }
    async resume() {}
    createGain() { return node('gain'); }
    createConstantSource() {
      const source = node('constant');
      source.offset = parameter();
      source.start = () => {};
      source.stop = () => { source.stopped = true; };
      return source;
    }
    createBiquadFilter() { return node('filter'); }
    createBufferSource() {
      const source = node('buffer-source');
      source.start = (time, offset) => { source.startTime = time; source.offset = offset; };
      source.stop = time => { source.stopTime = time; };
      return source;
    }
    createConvolver() { return node('convolver'); }
    createStereoPanner() { return node('panner'); }
    createWaveShaper() { return node('waveshaper'); }
    createPeriodicWave(real, imag, options) { return { real, imag, ...options }; }
    createBuffer(numberOfChannels, length, rate) {
      const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
      return { numberOfChannels, duration: length / rate, getChannelData: index => channels[index] };
    }
    createOscillator() {
      const oscillator = node('oscillator');
      oscillator.setPeriodicWave = wave => { oscillator.type = 'custom'; oscillator.wave = wave; };
      let voice;
      oscillator.start = time => {
        oscillator.startTime = time;
        // Follow audio edges to this note's VCF. Modulators end at AudioParams.
        const reachable = new Set(oscillator.connections);
        let filter;
        for (const next of reachable) {
          if (next.kind === 'filter') { filter = next; break; }
          for (const dest of next.connections ?? []) reachable.add(dest);
        }
        if (!filter) return;
        const envelope = filter.connections[0].connections[0];
        voice = voices.find(event => event.envelope === envelope);
        if (voice) { voice.carriers.push(oscillator); return; }
        voice = { start: time, pitch: Math.round(69 + 12 * Math.log2(oscillator.frequency.value / 440)),
          envelope, filter, bus: envelope.connections[0], oscillator, carriers: [oscillator] };
        voices.push(voice);
      };
      oscillator.stop = time => {
        oscillator.stopTime = time;
        if (voice?.oscillator === oscillator) voice.end = time;
      };
      return oscillator;
    }
  }
  const sandbox = {
    document: {
      getElementById: id => ids[id],
      createElement(tag) {
        const element = new Element(tag);
        if (tag === 'a') element.click = () => downloads.push({ name: element.download, blob: objectUrls.get(element.href) });
        return element;
      },
    },
    Option: function Option(label, value) { const option = new Element('option'); option.textContent = label; option.value = value; return option; },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    TextDecoder, TextEncoder, Blob, AbortController, AudioContext, crypto: require('node:crypto').webcrypto,
    URL: {
      createObjectURL(blob) { const url = 'blob:test/' + ++objectId; objectUrls.set(url, blob); return url; },
      revokeObjectURL(url) { objectUrls.delete(url); },
    },
    Math: Object.assign(Object.create(Math), { random }),
    Worker: worker, location: { protocol: worker ? 'https:' : 'file:', hash: '' },
    // Playback without a worker awaits these timers.
    setTimeout,
    history: { pushState(_state, _title, hash) { sandbox.location.hash = hash; } },
    addEventListener() {},
    setInterval(fn) { const id = intervals.size + 1; intervals.set(id, fn); return id; },
    clearInterval: id => intervals.delete(id),
    requestAnimationFrame(fn) { const id = ++animationId; animationFrames.set(id, fn); return id; },
    cancelAnimationFrame(id) { animationFrames.delete(id); },
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'physics.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'experiments.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'autonomous.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'midi.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'midi-examples.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'quantum-view.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'photonic.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'synthesis.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'audio-export.js'), 'utf8'), context);
  const builds = [];
  const readouts = [];
  const trajectories = [];
  const build = sandbox.RydbergPhysics.buildPhysics;
  sandbox.RydbergPhysics.buildPhysics = (blocked, evolution, options) => {
    builds.push({ blocked: [...blocked], evolution, tailStrength: options?.tailStrength, omegaT: options?.omegaT,
      detuning: options?.detuning, controlCoupling: options?.controlCoupling,
      positions: options?.positions ? Array.from(options.positions, point => ({ x: point.x, y: point.y })) : undefined });
    return build(blocked, evolution, options);
  };
  const readout = sandbox.RydbergPhysics.readout;
  sandbox.RydbergPhysics.readout = (model, time, flipPoint, dephased, draw, collapseDraw) => {
    const mask = readout(model, time, flipPoint, dephased, draw, collapseDraw);
    readouts.push({ time, flipPoint, dephased, draw, collapseDraw, mask });
    return mask;
  };
  const weakReadouts = sandbox.RydbergPhysics.weakReadouts;
  sandbox.RydbergPhysics.weakReadouts = (components, times, options) => {
    const probes = [];
    const chords = [];
    const result = weakReadouts(components, times, { ...options,
      chordDraw: (beat, site) => {
        const draw = options.chordDraw(beat, site);
        chords.push({ beat, site, draw });
        return draw;
      },
      probeDraw: (beat, site) => {
        const draw = options.probeDraw(beat, site);
        probes.push({ beat, site, draw });
        return draw;
      },
    });
    trajectories.push({ initialMask: options.initialMask, initialStates: options.initialStates, times: Array.from(times),
      measureEnding: options.measureEnding, finalStates: result.finalStates,
      flipPoint: options.flipPoint, strength: options.strength,
      probes, chords, masks: Array.from(result.masks), rest: result.rest, frames: result.frames });
    return result;
  };
  vm.runInContext(fs.readFileSync(path.join(root, 'app.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'reference.js'), 'utf8'), context);
  return {
    ui, ids, builds, readouts, trajectories, voices, audioNodes, downloads,
    now: () => audioInstances[0]?.currentTime ?? 0,
    saved: () => JSON.parse(storage.get('rydberg-sequencer-v1') || 'null'),
    async change(key, value) { ui[key].value = value; await ui[key].fire('change'); },
    tick(seconds) {
      audioInstances.forEach(audio => { audio.currentTime += seconds; });
      [...intervals.values()].forEach(fn => fn());
      for (const voice of voices) {
        if (!voice.ended && voice.end <= audioInstances[0].currentTime) {
          voice.ended = true;
          voice.oscillator.onended?.();
        }
      }
      const frames = [...animationFrames.values()];
      animationFrames.clear();
      frames.forEach(fn => fn());
    },
  };
}

module.exports = { loadApp };
