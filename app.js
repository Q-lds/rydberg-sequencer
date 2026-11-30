(() => {
  const { evolutions, gridPoints, distance, blockade, interactionPairs, buildPhysics, readout, restChance,
    boardMask, freshReadout, weakReadouts, createWeakPair, rydbergLayoutIssue, maxControlledAtoms } = globalThis.RydbergPhysics;
  const { clock, experiments, configurationMask } = globalThis.RydbergExperiments;
  const { randomFor, createCycleRunner } = globalThis.RydbergAutonomous;
  const { parseMidi, tempoClock, midiLimits } = globalThis.RydbergMidi;
  const { clips, encodeMidi } = globalThis.RydbergExamples;
  const photonics = globalThis.PhotonicSequencer;
  const synthesis = globalThis.RydbergSynthesis;
  const audioExport = globalThis.RydbergAudioExport;
  const root = document.getElementById('rydberg-music-game');
  const ui = Object.fromEntries([...root.querySelectorAll('[data-ui]')].map(element => [element.dataset.ui, element]));
  const names = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const noteName = pitch => names[pitch % 12] + (Math.floor(pitch / 12) - 1);
  const quantumView = globalThis.RydbergQuantumView.createQuantumView(ui, noteName);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const phraseBeats = 8;
  const maxAtoms = 24;
  const boardX = [8, 92];
  const boardY = [11, 89];
  const { samplesPerCycle, sampleSeconds } = clock;
  const feedbackLookahead = .5;
  const autonomousPitches = [48, 55, 60, 62, 64, 67, 69, 71];
  const demoNotes = [[48, 60, 64], [55, 60, 64, 67], [55, 62, 67, 71], [55, 60, 64, 69], [48, 60, 67], [55, 64, 67, 71], [48, 60, 64, 69], [55, 62, 67, 71]]
    .flatMap((chord, beat) => chord.map(pitch => ({ pitch, velocity: pitch < 60 ? 72 : 95, start: beat * 480, end: (beat + 1) * 480 })));
  const demo = { division: 480, tracks: [{ name: 'Demo phrase', notes: demoNotes, end: 3840 }], tempos: [{ tick: 0, tempo: 430000 }] };
  const freshSetup = () => ({ positions: new Map(), added: new Set(), removed: new Set() });
  const isPitch = pitch => Number.isInteger(pitch) && pitch >= 0 && pitch <= 127;
  let song = demo;
  let songClock;
  let phrase;
  let demoSetup = freshSetup();
  let midiSetup = demoSetup;
  let autonomousSetup = freshSetup();
  let setup = demoSetup;
  let selected;
  let atoms = [];
  let beats = [];
  let marker;
  let physics;
  let weakPreview;
  let endingPreview;
  let drag;
  let audio;
  let run;
  let exportController;
  const canExport = audioExport.supported();
  let manualWaveform = Number(ui.waveform.value);
  let weakPairSeed;
  let fileRequest = 0;
  let cancelMidiImport;
  let settingsRequest = 0;
  let pendingMidiSettings;
  let passSequence = 0;
  let previewSeed = 0;
  let previewInitialMask = 0;
  let previewInitialStates = null;
  let autonomousInitialMask = 0;
  let photonicDistribution;
  let photonicGrid;

  function makePhrase({ division }, track, number, { added, removed }) {
    const start = (number - 1) * phraseBeats * division;
    const end = Math.min(start + phraseBeats * division, track.end);
    const clock = songClock;
    const startTime = clock(start);
    const seconds = clock(end) - startTime;
    const notes = track.notes.filter(note => note.start < end && note.end > start);
    const weights = new Map();
    for (const note of notes) {
      const duration = Math.min(end, note.end) - Math.max(start, note.start);
      weights.set(note.pitch, (weights.get(note.pitch) || 0) + duration * note.velocity);
    }
    const sourcePitches = [...weights.keys()].sort((a, b) => weights.get(b) - weights.get(a));
    const pitches = [...new Set([...added, ...sourcePitches.slice(0, maxAtoms)])]
      .filter(pitch => !removed.has(pitch)).slice(0, maxAtoms).sort((a, b) => a - b);
    const pitchIndexes = new Map(pitches.map((pitch, index) => [pitch, index]));
    const extraPitches = pitches.filter(pitch => added.has(pitch) && !weights.has(pitch));
    const activeNotes = notes.filter(note => pitchIndexes.has(note.pitch));
    const slots = [];
    let limitedVoices = false;
    for (let tick = start; tick < end; tick += division / 2) {
      const until = Math.min(end, tick + division / 2);
      const time = clock(tick) - startTime;
      const endsAt = clock(until) - startTime;
      const voices = [];
      for (const [noteId, note] of activeNotes.entries()) {
        if (note.start >= until) break;
        if (note.end <= tick) continue;
        if (voices.length === midiLimits.voicesPerSlot) { limitedVoices = true; break; }
        const onset = clock(Math.max(note.start, tick)) - startTime;
        const off = clock(Math.min(note.end, until)) - startTime;
        voices.push({ noteId, pitch: note.pitch, velocity: note.velocity, time: onset, duration: off - onset });
      }
      for (const pitch of extraPitches) {
        if (voices.length === midiLimits.voicesPerSlot) { limitedVoices = true; break; }
        voices.push({ noteId: `extra-${pitch}`, pitch, velocity: 65, time, duration: endsAt - time });
      }
      slots.push({ time, voices, beat: Math.floor((tick - start) / division) });
    }
    const endingDuration = clock(end + division) - clock(end);
    const ending = { time: seconds, voices: pitches.map(pitch => ({
      noteId: `ending-${pitch}`, pitch, velocity: 84, time: seconds, duration: endingDuration,
    })) };
    slots.push(ending);
    const overflow = Math.max(0, sourcePitches.length - maxAtoms);
    return { pitches, pitchIndexes, overflow, slots, seconds, number, endingDuration, limitedVoices };
  }

  function makeAutonomousSequence() {
    const pitches = [...autonomousSetup.added].sort((a, b) => a - b);
    const pitchIndexes = new Map(pitches.map((pitch, index) => [pitch, index]));
    const slots = Array.from({ length: samplesPerCycle + 1 }, (_, index) => {
      const time = index * sampleSeconds;
      // The last slot only supplies the state at the start of the next cycle.
      const voices = index === samplesPerCycle ? [] : pitches.map(pitch => ({
        pitch, velocity: 84, time, duration: sampleSeconds,
      }));
      return { time, voices };
    });
    const times = slots.map((_, index) => index / samplesPerCycle);
    return { pitches, pitchIndexes, slots, times, seconds: samplesPerCycle * sampleSeconds, number: 1, endingDuration: 0 };
  }

  function placePitches(pitches) {
    const primary = gridPoints(pitches.length);
    const candidates = [...gridPoints(maxAtoms)];
    for (let y = 12; y <= 88; y += 4) {
      for (let x = 9; x <= 91; x += 4) candidates.push({ x, y });
    }
    const used = [];
    const missing = [];
    pitches.forEach((pitch, index) => {
      const saved = setup.positions.get(pitch);
      if (saved && used.every(point => distance(saved, point) >= 7)) used.push(saved);
      else missing.push({ pitch, target: primary[index] });
    });
    for (const { pitch, target } of missing) {
      const options = [target, ...candidates];
      const next = options.find(candidate => used.every(point => distance(candidate, point) >= 12)) ??
        options.reduce((best, candidate) => {
          const clearance = point => Math.min(...used.map(other => distance(point, other)));
          return clearance(candidate) > clearance(best) ? candidate : best;
        }, target);
      setup.positions.set(pitch, next);
      used.push(next);
    }
  }

  function arrayReadout(components, sequence, time, flipPoint, dephased, shot, sampleSeed) {
    return components.reduce((array, { sites, model }) => {
      const salt = sites[0] * 97;
      const mask = readout(model, time, flipPoint, dephased,
        randomFor(shot + salt, sequence.number, sampleSeed), randomFor(shot + salt, -sequence.number, sampleSeed));
      return array | boardMask(sites, mask);
    }, 0);
  }

  function readFreshFrame(components, sequence, take, index) {
    return freshReadout(components, sequence.slots[index].time / sequence.seconds, {
      flipPoint: take.flipPoint, dephased: take.dephased,
      chordDraw: site => randomFor(index + site * 97, sequence.number, take.sampleSeed),
      collapseDraw: site => randomFor(index + site * 97, -sequence.number, take.sampleSeed),
    });
  }

  function freshSeed() {
    return (Math.floor(Math.random() * 4294967296) ^ Math.imul(++passSequence, 0x9e3779b9)) >>> 0;
  }

  function nextFileRequest() {
    const request = ++fileRequest;
    cancelMidiImport?.();
    return request;
  }

  async function parseImportedMidi(buffer) {
    if (typeof Worker !== 'function') return parseMidi(buffer);
    let worker;
    try { worker = new Worker('midi-worker.js'); }
    catch { return parseMidi(buffer); }
    return new Promise((resolve, reject) => {
      let active = true;
      function close() {
        if (!active) return false;
        active = false;
        cancelMidiImport = undefined;
        worker.terminate();
        return true;
      }
      function fallback() {
        if (!close()) return;
        try { resolve(parseMidi(buffer)); }
        catch (error) { reject(error); }
      }
      cancelMidiImport = () => {
        close();
        reject(new Error('MIDI import superseded.'));
      };
      worker.onmessage = ({ data }) => {
        if (!close()) return;
        if (data.error) reject(new Error(data.error));
        else resolve(data.song);
      };
      worker.onerror = event => {
        event.preventDefault();
        fallback();
      };
      try { worker.postMessage(buffer); }
      catch { fallback(); }
    });
  }

  function preparePass(take, initialMask, initialStates = null, seed = freshSeed()) {
    take.sampleSeed = seed;
    take.initialMask = initialMask;
    take.initialStates = initialStates;
    take.stateSnapshots = [];
    previewSeed = take.sampleSeed;
    previewInitialMask = initialMask;
    previewInitialStates = initialStates;
    ui['pass-status'].hidden = take.autonomous;
    ui['pass-status'].textContent = `Pass ${take.pass} · ${take.chain ? (take.pass > 1 ? 'quantum state carried' : 'quantum chain')
      : take.carry && take.pass > 1 ? 'carried ending' : 'fresh outcomes'}`;
    quantumView.beginPass({ number: take.pass, initialMask, carry: take.carry, chain: take.chain,
      autonomous: take.autonomous, total: phrase.slots.length - Number(take.autonomous) });
  }

  const isAutonomous = () => ui.autonomous.checked;
  const isControlled = () => ui.evolution.value === 'controlled';
  const isPhotonic = () => ui.instrument.value === 'photonic';
  const selectedPhotonicPreset = () => photonics.presets[ui['photonic-preset'].value];

  function refreshExportButton() {
    const exporting = Boolean(exportController);
    ui['cancel-export'].hidden = !exporting;
    ui['export-wav'].disabled = exporting || !canExport || ui.play.disabled;
    ui['export-duration'].disabled = exporting || !canExport;
  }

  function setPlayDisabled(disabled) {
    ui.play.disabled = disabled;
    refreshExportButton();
  }

  function reflectPlayback() {
    const autonomous = isAutonomous();
    const photonic = isPhotonic();
    ui.workspace.classList.toggle('photonic-workspace', photonic);
    for (const key of ['atomic-field', 'atomic-controls', 'atomic-state', 'rydberg-guide-link']) ui[key].hidden = photonic;
    for (const key of ['photonic-field', 'photonic-controls', 'photonic-guide-link']) ui[key].hidden = !photonic;
    reflectPhotonicTempo();
    ui['autonomous-controls'].hidden = !autonomous;
    ui['loop-toggle'].hidden = autonomous && !photonic;
    for (const key of ['midi-panel', 'demo', 'phase-controls', 'phase-parameter-help', 'flip-value', 'flip-help', 'timeline', 'timeline-labels',
      'readout-controls', 'dephase-control', 'ending-panel', 'live', 'flip-now']) ui[key].hidden = autonomous || photonic;
    reflectMeasurementControls();
    ui['transport-heading'].textContent = autonomous || photonic ? 'Audio export' : 'Phase flip';
    ui.play.textContent = autonomous && !photonic ? 'Play' : 'Play phrase';
    ui['autonomous-error'].textContent = '';
    ui['autonomous-error'].hidden = true;
    reflectMusicalControls();
  }

  function changePlayback() {
    stop();
    if (isAutonomous()) {
      nextFileRequest();
      ui.file.value = '';
    } else if (isControlled()) {
      ui.evolution.value = 'resonant';
    }
    reflectEvolution();
    reflectPlayback();
    showPhrase();
    save();
  }

  function loadExperiment() {
    const picker = ui.experiment;
    if (!isAutonomous() || !Object.hasOwn(experiments, picker.value)) return;
    const { pitches, positions, initial, evolution, tailStrength = 1, detuning, controlCoupling } = experiments[picker.value];
    stop();
    autonomousSetup.added = new Set(pitches);
    autonomousSetup.positions = new Map(pitches.map((pitch, i) => [pitch, { ...positions[i] }]));
    selected = undefined;
    ui.evolution.value = evolution;
    ui['tail-strength'].value = 100 * tailStrength;
    if (detuning !== undefined) ui['global-detuning'].value = 100 * detuning;
    if (controlCoupling !== undefined) ui['control-coupling'].value = controlCoupling;
    ui['evolution-duration'].value = clock.omegaT;
    ui['initial-configuration'].value = initial;
    picker.value = '';
    reflectEvolution();
    showPhrase();
    save();
  }

  function validateAutonomous() {
    if (!isAutonomous()) return;
    const field = ui['initial-configuration'];
    const input = field.value.trim();
    const duration = Number(ui['evolution-duration'].value);
    let error = '';
    let mask = 0;
    if (input && (!/^[01]+$/.test(input) || input.length !== phrase.pitches.length)) {
      error = `Enter ${phrase.pitches.length} zeros or ones, in ascending pitch order.`;
    } else {
      mask = configurationMask(input);
      if (physics.bonds.some(([left, right]) => (mask & (1 << left)) && (mask & (1 << right)))) {
        error = 'Linked atoms cannot both start excited.';
      }
    }
    field.setAttribute('aria-invalid', String(!!error));
    const invalidDuration = !Number.isFinite(duration) || duration < 1 || duration > 48;
    ui['evolution-duration'].setAttribute('aria-invalid', String(invalidDuration));
    if (invalidDuration) {
      error ||= 'Choose an evolution duration from 1 to 48.';
    }
    autonomousInitialMask = error ? 0 : mask;
    ui['autonomous-error'].textContent = error;
    ui['autonomous-error'].hidden = !error;
    setPlayDisabled(!!error || !physics.components || !phrase.pitches.length);
  }

  const selectedFlip = () => Number(ui.flip.value) / 1000;
  const selectedStrength = () => ui['measurement-mode'].value === 'fresh' ? null : Number(ui.strength.value) / 100;
  const selectedTailStrength = () => Number(ui['tail-strength'].value) / 100;
  const selectedDetuning = () => Number(ui['global-detuning'].value) / 100;
  const selectedCoupling = () => Number(ui['control-coupling'].value);
  const selectedGate = () => Number(ui.gate.value) / 100;
  const selectedRelease = () => Number(ui.release.value) / 1000;
  const selectedVolume = () => Number(ui.volume.value) / 100;
  const selectedTempo = () => Number(ui.tempo.value) / 100;
  const momenta = [0, 1, 2, 3, 4];
  const ringRanges = Object.fromEntries(momenta.flatMap(m => [
    [`ring-amp-${m}`, [0, 100]], [`ring-phase-${m}`, [0, 360]],
  ]));
  let ringSpectrum;
  const selectedRingSpectrum = () => ui['waveform-mode'].value === 'ring-density' ? ringSpectrum : null;

  const synthesisRanges = {
    ...ringRanges,
    waveform: [0, 300], attack: [1, 2000], decay: [1, 2000], 'sustain-level': [0, 100],
    'osc1-level': [0, 100], 'osc2-level': [0, 100], 'osc2-tune': [-24, 24], 'osc2-fine': [-100, 100], 'noise-level': [0, 100],
    'filter-amount': [-5, 5], 'filter-attack': [1, 2000], 'filter-decay': [1, 2000], 'filter-sustain': [0, 100], 'filter-release': [0, 3000],
    'lfo-rate': [.1, 20], 'lfo-amp': [0, 100], 'lfo-pitch': [0, 200], 'lfo-filter': [0, 4], cutoff: [0, 100], resonance: [0, 12], 'quantum-depth': [0, 4],
    'probe-strength': [0, 100], 'ring-levels': [1, 5], fm: [0, 100], ring: [0, 100], reverb: [0, 100], pan: [-100, 100],
  };
  const synthesisChoices = {
    'waveform-mode': ['ring-density', 'manual', 'quantum', 'bell', 'weak-pair'],
    'ring-tuning': ['pitched', 'literal'],
    'bell-preparation': ['entangled', 'dephased'],
    articulation: ['retrigger', 'sustain'],
    'quantum-source': ['off', 'population', 'activity'],
    'osc2-wave': synthesis.waveforms, 'lfo-wave': synthesis.waveforms,
    'filter-type': ['lowpass', 'highpass', 'bandpass', 'bypass'], 'filter-envelope': ['off', 'amp', 'dedicated'],
  };
  const number = name => Number(ui[name].value);
  const noteSettings = () => ({
    attack: Number(ui.attack.value) / 1000, gate: selectedGate(), release: selectedRelease(),
    decay: number('decay') / 1000, sustain: number('sustain-level') / 100,
    filterAdsr: { attack: number('filter-attack') / 1000, decay: number('filter-decay') / 1000,
      sustain: number('filter-sustain') / 100, release: number('filter-release') / 1000 },
    fm: Number(ui.fm.value) / 100, ring: Number(ui.ring.value) / 100,
  });
  const outputSettings = () => ({
    waveform: manualWaveform, volume: selectedVolume(), cutoff: Number(ui.cutoff.value), resonance: Number(ui.resonance.value),
    ringSpectrum: selectedRingSpectrum(),
    osc1: number('osc1-level') / 100, osc2: number('osc2-level') / 100, noise: number('noise-level') / 100,
    osc2Wave: ui['osc2-wave'].value, osc2Cents: 100 * number('osc2-tune') + number('osc2-fine'),
    filterType: ui['filter-type'].value, filterRoute: ui['filter-envelope'].value, filterAmount: number('filter-amount'),
    lfoWave: ui['lfo-wave'].value, lfoRate: number('lfo-rate'), lfoAmp: number('lfo-amp') / 100,
    lfoPitch: number('lfo-pitch'), lfoFilter: number('lfo-filter'),
    quantumSource: isPhotonic() ? 'off' : ui['quantum-source'].value, quantumDepth: Number(ui['quantum-depth'].value),
    reverb: Number(ui.reverb.value) / 100, pan: ui['waveform-mode'].value === 'bell' ? 0 : Number(ui.pan.value) / 100,
  });

  function showWaveform(position) {
    const rounded = Math.round(position);
    const left = Math.floor(rounded / 100);
    const fraction = rounded % 100;
    const name = i => synthesis.waveforms[i][0].toUpperCase() + synthesis.waveforms[i].slice(1);
    const label = fraction ? `${name(left)} ${100 - fraction}% · ${name(left + 1)} ${fraction}%` : name(left);
    ui.waveform.value = rounded;
    if (ui['waveform-value'].textContent !== label) {
      ui['waveform-value'].textContent = label;
    }
    ui.waveform.setAttribute('aria-valuetext', label);
  }

  function fillRingAmplitudes(levels) {
    for (const m of momenta) ui[`ring-amp-${m}`].value = Math.round(100 * clamp(levels - m, 0, 1));
  }

  function reflectRingState() {
    const amplitudes = momenta.map(m => Number(ui[`ring-amp-${m}`].value) / 100);
    const phases = momenta.map(m => Number(ui[`ring-phase-${m}`].value));
    for (const m of momenta) {
      for (const [key, unit] of [[`ring-amp-${m}`, '%'], [`ring-phase-${m}`, '°']]) {
        const label = ui[key].value + unit;
        ui[`${key}-value`].textContent = label;
        ui[key].setAttribute('aria-valuetext', label);
      }
    }
    const levels = amplitudes.reduce((sum, a) => sum + a, 0);
    const filled = levels >= 1 && amplitudes.every((a, m) => Math.abs(a - clamp(levels - m, 0, 1)) < 1e-8);
    if (filled) ui['ring-levels'].value = Number(levels.toFixed(2));
    ui['ring-levels-value'].textContent = filled ? ui['ring-levels'].value : 'Custom';
    ui['ring-levels'].setAttribute('aria-valuetext', filled ? `${ui['ring-levels'].value} levels` : 'Custom amplitudes');
    ringSpectrum = synthesis.ringSpectrum(amplitudes, phases, ui['ring-tuning'].value);
    const cycle = synthesis.ringCycle(ringSpectrum, 256);
    ui['ring-trace'].setAttribute('d', cycle.map((sample, i) => `${i ? 'L' : 'M'}${i} ${(32 - 29 * sample).toFixed(2)}`).join(' '));
  }

  function configureWaveform(take, start) {
    const mode = ui['waveform-mode'].value;
    const walk = mode === 'quantum';
    const weak = mode === 'weak-pair';
    const ring = selectedRingSpectrum();
    const startingBlend = weak ? 150 : manualWaveform;
    const bell = mode === 'bell' ? synthesis.createBellModulator(ui['bell-preparation'].value) : null;
    take?.bellNotes?.configure(bell);
    ui['weak-pair-panel'].hidden = !weak;
    if (weak) ui['weak-shot'].textContent = 'Before the first probe · 50% Bell-state probability';
    ui['bell-panel'].hidden = !bell;
    ui['pan-control'].hidden = Boolean(bell);
    ui['waveform-control'].hidden = Boolean(bell || ring);
    ui['ring-panel'].hidden = !ring;
    if (bell) {
      ui['bell-outcome'].textContent = 'Waiting for a note onset.';
      ui['bell-sample'].textContent = '0 pairs · Sample S —';
      ui['bell-theory'].textContent = `Model S ${bell.expected.toFixed(2)} · Local bound 2`;
    }
    if (take?.effects) {
      take.waveformWalk = walk ? synthesis.createWaveformWalk(manualWaveform) : null;
      take.weakPair = weak ? createWeakPair() : null;
      if (weak) {
        // Replaying on this page gives a matched set of draws for comparing strengths.
        weakPairSeed ??= crypto.getRandomValues(new Uint32Array(1))[0];
        take.probeStrength = Number(ui['probe-strength'].value) / 100;
      }
      take.waveformStart = start;
      take.effects.waveformMix.set(startingBlend, ring);
    }
    ui.waveform.disabled = weak || Boolean(walk && take?.effects);
    ui['waveform-help'].textContent = weak
      ? 'The Bell-state probability sets the blend. The midpoint mixes triangle and square equally.'
      : walk
      ? 'The mean position of a simulated four-state quantum walk moves the blend. Set its starting position while stopped.'
      : 'Drag to blend two neighboring waveforms, even while a note is sounding.';
    showWaveform(startingBlend);
  }

  function advanceWeakPair(take) {
    const pair = take.weakPair;
    const due = 1 + Math.floor((audio.currentTime - take.waveformStart) / .25);
    if (pair.shots >= due) return;
    // Every probe conditions the next, even if the playback timer wakes late.
    let shot;
    while (pair.shots < due) {
      shot = pair.measure(take.probeStrength, randomFor(pair.shots, 0, weakPairSeed));
    }
    const position = 300 * shot.after;
    take.effects.waveformMix.set(position);
    showWaveform(position);
    const percent = p => (100 * p).toFixed(1) + '%';
    ui['weak-shot'].textContent = `Shot ${pair.shots} (${shot.outcome ? '+' : '−'}) · Bell-state probability ${percent(shot.before)} → ${percent(shot.after)}`;
  }

  function sampleBell(bell, index, seed) {
    const draw = stream => randomFor(index, stream, seed);
    const x = Number(draw(0) >= .5), y = Number(draw(1) >= .5);
    return bell.sample(x, y, draw(2), draw(3));
  }

  function createBellNotes() {
    const pending = [];
    let bell, seed, played = 0;

    function flush() {
      let latest, result;
      while (pending[0]?.start <= audio.currentTime) {
        const { shot } = pending.shift();
        if (!shot) continue;
        latest = shot;
        result = bell.record(shot);
        played = result.trials;
      }
      if (!latest) return;
      const { x, y, a, b } = latest;
      const { trials, observed } = result;
      ui['bell-outcome'].textContent = `${a === 1 ? 'Sine' : 'Square'} · ${b === 1 ? 'left' : 'right'} (A${x}, B${y})`;
      ui['bell-sample'].textContent = `${trials} ${trials === 1 ? 'pair' : 'pairs'} · Sample S ${observed === null ? '—' : observed.toFixed(2)}`;
    }

    // Reserve draws in audio time order. Re-queueing a future note can change
    // its place in the sequence, but only onsets that have played count in S.
    function assign(from) {
      for (let index = from; index < pending.length; index++) {
        const note = pending[index];
        note.shot = bell ? sampleBell(bell, played + index, seed) : null;
        note.voice.setBell(note.shot, note.start);
      }
    }

    return {
      flush,
      configure(next) {
        flush();
        if (!bell && !next) return;
        bell = next;
        played = 0;
        if (bell) seed ??= crypto.getRandomValues(new Uint32Array(1))[0];
        assign(0);
      },
      onset(start, voice) {
        flush();
        const later = pending.findIndex(note => note.start > start);
        const index = later === -1 ? pending.length : later;
        const note = { start, voice };
        pending.splice(index, 0, note);
        assign(index);
        return () => {
          flush();
          const index = pending.indexOf(note);
          if (index === -1) return;
          pending.splice(index, 1);
          voice.cancelBell(start);
          assign(index);
        };
      },
    };
  }

  function reflectMusicalControls() {
    ui['tempo-value'].textContent = `${selectedTempo()}×`;
    const tempoBasis = isPhotonic() ? 'base tempo of 120 BPM' : isAutonomous() ? 'base sample rate' : 'original MIDI tempo';
    ui.tempo.setAttribute('aria-valuetext', `${selectedTempo()} times the ${tempoBasis}`);
    ui['gate-value'].textContent = `${ui.gate.value}%`;
    ui['release-value'].textContent = `${ui.release.value} ms`;
    ui['volume-value'].textContent = Number(ui.volume.value) === 0 ? 'Muted' : `${ui.volume.value}%`;
    ui.gate.setAttribute('aria-valuetext', `${ui.gate.value} percent note length`);
    ui.release.setAttribute('aria-valuetext', `${ui.release.value} milliseconds`);
    ui.volume.setAttribute('aria-valuetext', ui['volume-value'].textContent);
    const canSustain = !isPhotonic();
    ui['articulation-control'].hidden = ui['articulation-help'].hidden = !canSustain;
    ui.gate.disabled = canSustain && ui.articulation.value === 'sustain';
    ui['quantum-source-control'].hidden = ui['quantum-depth-control'].hidden = isPhotonic();
    ui['quantum-depth'].disabled = ui['quantum-source'].value === 'off';
    const bandpass = ui['filter-type'].value === 'bandpass';
    ui['cutoff-label'].textContent = bandpass ? 'Center frequency' : 'Filter cutoff';
    ui['filter-amount'].disabled = ui['filter-envelope'].value === 'off';
    ui['filter-contour-controls'].hidden = ui['filter-envelope'].value !== 'dedicated';
    const preview = synthesis.notePlan(noteSettings(), 1, 0, 1, null, true);
    const x = time => 3 + 354 * time / (preview.end + .05);
    ui['envelope-off'].setAttribute('x1', x(1));
    ui['envelope-off'].setAttribute('x2', x(1));
    ui['envelope-trace'].setAttribute('d', preview.points.map(([time, level], i) =>
      (i ? 'L' : 'M') + x(time).toFixed(2) + ' ' + (56 - 50 * level).toFixed(2)).join(' '));
    const pan = Number(ui.pan.value);
    const values = {
      attack: `${ui.attack.value} ms`,
      'probe-strength': `${ui['probe-strength'].value}%`,
      cutoff: `${Math.round(synthesis.cutoffFor(Number(ui.cutoff.value))).toLocaleString('en-US')} Hz`,
      resonance: bandpass ? 'Q ' + (Math.SQRT1_2 * 10 ** (number('resonance') / 20)).toFixed(2) : `${ui.resonance.value} dB`,
      'quantum-depth': `${ui['quantum-depth'].value} ${Number(ui['quantum-depth'].value) === 1 ? 'octave' : 'octaves'}`,
      fm: `${ui.fm.value}%`, ring: `${ui.ring.value}%`, reverb: `${ui.reverb.value}%`,
      pan: pan === 0 ? 'Centre' : `${Math.abs(pan)}% ${pan < 0 ? 'left' : 'right'}`,
    };
    const units = { ' ms': ['decay', 'filter-attack', 'filter-decay', 'filter-release'],
      '%': ['osc1-level', 'osc2-level', 'noise-level', 'sustain-level', 'filter-sustain', 'lfo-amp'],
      ' semitones': ['osc2-tune'], ' cents': ['osc2-fine', 'lfo-pitch'],
      ' octaves': ['filter-amount', 'lfo-filter'], ' Hz': ['lfo-rate'] };
    for (const [unit, names] of Object.entries(units)) {
      for (const name of names) values[name] = ui[name].value + unit;
    }
    for (const [name, value] of Object.entries(values)) {
      ui[`${name}-value`].textContent = value;
      ui[name].setAttribute('aria-valuetext', value);
    }
  }

  function reflectExample() {
    const example = clips.find(clip => clip.id === ui.example.value);
    if (!example) return;
    const tempo = example.tempos.length > 1 ? `${Math.min(...example.tempos.map(change => change.bpm))}–${Math.max(...example.tempos.map(change => change.bpm))} BPM` : `${example.bpm} BPM`;
    ui['example-description'].textContent = `${example.character} · ${tempo} · ${example.beats} beats`;
    ui['example-tip'].textContent = example.tip;
    ui['example-download'].href = `examples/midi/${example.fileName}`;
    ui['example-download'].download = example.fileName;
    ui['example-download'].setAttribute('aria-label', `Download ${example.title} MIDI`);
  }

  function loadExample() {
    const example = clips.find(clip => clip.id === ui.example.value);
    if (!example) return;
    nextFileRequest();
    ui.file.value = '';
    showError('');
    setSong(exampleSong(example));
  }

  function exampleSong(example) {
    // Use the same MIDI parser as uploaded files, without needing a network
    // request when this app is opened directly from the filesystem.
    return { ...parseMidi(encodeMidi(example).buffer), fileName: example.title, exampleId: example.id };
  }

  function reflectEvolution() {
    const evolution = evolutions[ui.evolution.value];
    const fullRydberg = ui.evolution.value === 'rydberg';
    const help = ui['evolution-help'];
    if (help.textContent !== evolution.description) help.textContent = evolution.description;
    ui['tail-controls'].hidden = !evolution.interactions;
    ui['detuning-controls'].hidden = !fullRydberg;
    ui['controller-controls'].hidden = !isControlled();
    const coupling = selectedCoupling();
    ui['coupling-value'].textContent = String(coupling);
    ui['control-coupling'].setAttribute('aria-valuetext', `${coupling} times Omega`);
    const detuning = selectedDetuning();
    ui['detuning-value'].textContent = `${detuning > 0 ? '+' : ''}${detuning}`;
    ui['global-detuning'].setAttribute('aria-valuetext', `${detuning} times Omega`);
    ui['tail-value'].textContent = `${Number(selectedTailStrength().toFixed(2))} × Ω/2`;
    ui['tail-strength'].setAttribute('aria-valuetext', `${selectedTailStrength()} times Omega over two`);
    ui['flip-help'].textContent = fullRydberg
      ? 'The phase flip reverses the drive. Detuning and interaction energies stay on.'
      : evolution.interactions && selectedTailStrength() > 0
      ? 'The phase flip reverses the drive; long-range interactions stay on. A halfway flip need not return to silence.'
      : evolution.detuned
      ? 'The phase flip reverses the drive; detuning stays on. A halfway flip need not return to silence.'
      : 'A halfway phase flip undoes the drive when no measurement disturbs the state.';
  }

  function trajectoryFor(flipPoint, strength, sampleSeed = previewSeed, initialMask = previewInitialMask,
      initialStates = previewInitialStates, measureEnding = ui['measurement-mode'].value !== 'chain') {
    if (weakPreview?.phrase === phrase && weakPreview.physics === physics &&
        weakPreview.flipPoint === flipPoint && weakPreview.strength === strength &&
        weakPreview.sampleSeed === sampleSeed && weakPreview.initialMask === initialMask &&
        weakPreview.initialStates === initialStates && weakPreview.measureEnding === measureEnding) return weakPreview.result;
    const result = readTrajectory(physics.components, phrase, {
      flipPoint, strength, sampleSeed, initialMask, initialStates, measureEnding, captureState: true,
    });
    weakPreview = { phrase, physics, flipPoint, strength, sampleSeed, initialMask, initialStates, measureEnding, result };
    return result;
  }

  function readTrajectory(components, sequence, { sampleSeed, ...options }) {
    return weakReadouts(components, sequence.times ?? sequence.slots.map(slot => slot.time / sequence.seconds), {
      ...options,
      chordDraw: (shot, site) => randomFor(shot + site * 97, sequence.number, sampleSeed),
      // Playback draws share their seed with Fresh shots. The probes use a separate sequence.
      probeDraw: (shot, site) => randomFor(shot * maxAtoms + site, -sequence.number, sampleSeed),
    });
  }

  function trajectoryForTake(take) {
    return take.cycle ?? trajectoryFor(take.flipPoint, take.strength, take.sampleSeed, take.initialMask, take.initialStates, !take.chain);
  }

  function cycleRequest(take, seed, initialMask, initialStates, flipPoint, skip = 0) {
    const sequence = take.sequence ?? phrase;
    if (take.autonomous) return { times: sequence.times, seed, initialMask, initialStates, skip };
    return { times: sequence.slots.map(slot => slot.time / sequence.seconds), number: sequence.number,
      seed, initialMask, initialStates, flipPoint, strength: take.strength, dephased: take.dephased, chain: take.chain };
  }

  function prefetchCycle(take, pass, skip = 0) {
    const initialStates = take.chain ? take.cycle.finalStates : null;
    const initialMask = take.carry ? take.cycle.masks.at(-1) : 0;
    const future = { pass, seed: freshSeed(), result: null };
    take.future = future;
    take.runner.compute(cycleRequest(take, future.seed, initialMask, initialStates, take.live ? null : take.flipPoint, skip))
      .then(result => { future.result = result; })
      .catch(() => { if (take.future === future) playbackFailure(take); });
  }

  function reflectMeasurementControls() {
    const weak = selectedStrength() !== null;
    const chain = ui['measurement-mode'].value === 'chain';
    ui['strength-controls'].hidden = isAutonomous() || isPhotonic() || !weak;
    ui.carry.parentElement.hidden = chain;
    ui['chain-help'].hidden = !chain;
    ui.dephase.parentElement.hidden = weak || isAutonomous() || isPhotonic();
    ui['strength-value'].textContent = `${ui.strength.value}%`;
    ui.strength.setAttribute('aria-valuetext', `${ui.strength.value} percent`);
  }

  function markPhase(point) {
    if (!marker) return;
    marker.hidden = point === null;
    if (point === null) {
      ui['flip-value'].textContent = run?.live ? 'Waiting for live flip' : 'No flip';
      return;
    }
    marker.style.left = `${point * 100}%`;
    ui['flip-value'].textContent = `${Number((point * 100).toFixed(1))}%`;
    ui.flip.setAttribute('aria-valuetext', `${Number((point * 100).toFixed(1))} percent into the phrase`);
  }

  function closeEndingPreview() {
    const previous = endingPreview;
    endingPreview = undefined;
    previous?.runner.close();
  }

  function renderPendingEnding(preview) {
    if (preview !== endingPreview || preview.busy || !preview.pending) return;
    const args = preview.pending;
    preview.busy = true;
    preview.pending = null;
    const [flipPoint, dephased, strength, seed, initialMask, initialStates, measureEnding] = args;
    const request = cycleRequest({ strength, dephased, chain: !measureEnding }, seed, initialMask, initialStates, flipPoint);
    preview.runner.compute(request).then(result => {
      if (preview === endingPreview && !preview.pending && !run) drawEnding(...args, result);
    }).catch(() => {
      if (preview === endingPreview && !preview.pending && !run) {
        ui.ending.textContent = 'Ending preview unavailable';
        ui.rest.textContent = '';
      }
    }).finally(() => {
      preview.busy = false;
      renderPendingEnding(preview);
    });
  }

  function drawEnding(flipPoint = selectedFlip(), dephased = ui.dephase.checked, strength = selectedStrength(),
      sampleSeed = previewSeed, initialMask = previewInitialMask, initialStates = previewInitialStates,
      measureEnding = ui['measurement-mode'].value !== 'chain', cycle = null) {
    if (isAutonomous()) return;
    markPhase(flipPoint);
    if (!phrase.pitches.length || !physics.components) {
      ui.ending.textContent = phrase.pitches.length ? 'Ending unavailable for this layout' : 'No active notes in this phrase';
      ui.rest.textContent = '';
      return;
    }
    if (!cycle && !run && typeof Worker === 'function' && physics.states >= 128) {
      endingPreview ??= { runner: createCycleRunner(physics.layout, physics.components), busy: false };
      endingPreview.pending = [flipPoint, dephased, strength, sampleSeed, initialMask, initialStates, measureEnding];
      renderPendingEnding(endingPreview);
      return;
    }
    const last = phrase.slots.length - 1;
    const trajectory = cycle ?? (strength === null ? null
      : trajectoryFor(flipPoint, strength, sampleSeed, initialMask, initialStates, measureEnding));
    const mask = trajectory ? trajectory.masks[last] : arrayReadout(physics.components, phrase, 1, flipPoint, dephased, last, sampleSeed);
    const pitches = phrase.pitches.filter((_, index) => mask & (1 << index)).map(noteName);
    const label = measureEnding ? 'Ending' : 'Boundary sample';
    ui.ending.textContent = pitches.length ? `${label} · ${pitches.join(' + ')}` : `${label} · Rest`;
    const rest = trajectory ? trajectory.rest
      : physics.components.reduce((joint, { model }) => joint * restChance(model, flipPoint, dephased), 1);
    // Tail effects can be subtle: retain two decimal places so a near-perfect
    // echo is distinguishable from the exact zero-strength return.
    const digits = evolutions[ui.evolution.value].interactions || ui.evolution.value === 'rydberg' ? 2 : 0;
    const percentage = Number((clamp(rest, 0, 1) * 100).toFixed(digits));
    ui.rest.textContent = `${percentage}% chance of a rest${strength !== null ? ' on this trajectory' : ''}`;
  }

  function drawTakeEnding(take, flipPoint = take.flipPoint) {
    drawEnding(flipPoint, take.dephased, take.strength, take.sampleSeed, take.initialMask, take.initialStates,
      !take.chain, flipPoint === take.flipPoint && !take.pendingFlip ? take.cycle : null);
  }

  function drawBoard(previewOnly = false) {
    const points = phrase.pitches.map(pitch => setup.positions.get(pitch));
    const graph = blockade(points);
    const evolution = ui.evolution.value;
    const activeBonds = evolutions[evolution].blockade ? graph.bonds : [];
    const longRange = !!evolutions[evolution].interactions;
    const fullRydberg = evolution === 'rydberg';
    const controlled = isControlled();
    const tails = longRange ? interactionPairs(points, selectedTailStrength()) : [];
    quantumView.drawDriveSketch(phrase.pitches, {
      blocked: evolutions[evolution].blockade && Boolean(graph.blocked[0] & 2),
      shifted: fullRydberg || tails.some(({ a, b }) => a === 0 && b === 1),
    });
    // Pair energies depend on the actual distances, even while blockade edges
    // remain unchanged. Include coordinates and strength in cache invalidation.
    const detuning = fullRydberg ? selectedDetuning() : 0;
    const controlCoupling = controlled ? selectedCoupling() : undefined;
    const geometry = longRange || fullRydberg
      ? `:${fullRydberg ? detuning : selectedTailStrength()}:${points.map(point => `${point.x},${point.y}`).join(';')}` : '';
    const duration = Number(ui['evolution-duration'].value);
    const omegaT = isAutonomous() && duration >= 1 && duration <= 48 ? duration : undefined;
    const graphKey = `${evolution}:${graph.blocked.join(',')}${geometry}:${omegaT}:${controlCoupling}`;
    atoms.forEach((atom, index) => {
      const { x, y } = points[index];
      atom.style.left = `${x}%`;
      atom.style.top = `${y}%`;
    });
    const tailLines = tails.map(({ a, b, coupling }) => {
      const left = points[a];
      const right = points[b];
      const opacity = Math.min(0.7, 0.08 + 0.5 * Math.sqrt(coupling / 3));
      return `<line class="tail-link" style="opacity:${opacity}" x1="${left.x}" y1="${left.y}" x2="${right.x}" y2="${right.y}" vector-effect="non-scaling-stroke"><title>${noteName(phrase.pitches[a])}–${noteName(phrase.pitches[b])}: ${coupling.toPrecision(3)} × Ω/2</title></line>`;
    });
    ui.links.innerHTML = tailLines.join('') + activeBonds.map(([a, b]) => {
      const left = points[a];
      const right = points[b];
      return `<line x1="${left.x}" y1="${left.y}" x2="${right.x}" y2="${right.y}" vector-effect="non-scaling-stroke"></line>`;
    }).join('');
    if (previewOnly) return;
    if (physics?.key === graphKey) {
      validateAutonomous();
      return;
    }
    closeEndingPreview();
    previewInitialMask = 0;
    previewInitialStates = null;
    ui['pass-status'].hidden = true;
    const options = { positions: points, tailStrength: selectedTailStrength(), omegaT, detuning, controlCoupling };
    const layout = { blocked: graph.blocked, evolution, options };
    const components = buildPhysics(graph.blocked, evolution, options);
    physics = { key: graphKey, bonds: activeBonds, layout, components,
      states: components?.reduce((size, { model }) => size + model.states.length, 0) };
    const pairs = activeBonds.map(([a, b]) => `${noteName(phrase.pitches[a])} with ${noteName(phrase.pitches[b])}`);
    const total = pairs.length;
    ui.bonds.textContent = fullRydberg ? 'Finite interactions between every pair · all configurations allowed'
      : !evolutions[evolution].blockade ? 'Blockade off · atoms evolve independently'
      : longRange ? `${total} blocked pairs · ${tails.length} long-range pairs · dashed links show interaction tails`
      : total ? `${total} blocked ${total === 1 ? 'pair' : 'pairs'} · linked atoms cannot be excited in the same draw` : 'No blocked pairs';
    ui.bonds.setAttribute('aria-label', total ? `${ui.bonds.textContent}. ${pairs.join(', ')}.` : ui.bonds.textContent);
    const limited = !physics.components;
    ui.live.disabled = limited || !phrase.pitches.length;
    setPlayDisabled(ui.live.disabled);
    ui['layout-status'].hidden = !limited;
    ui['layout-status'].textContent = !limited ? '' : controlled
      ? `Quantum-controlled reversal supports up to ${maxControlledAtoms} musical atoms. Remove atoms or load its preset.`
      : fullRydberg ? rydbergLayoutIssue(points) : longRange
      ? 'Long-range interactions couple the whole array. This layout exceeds 8,192 allowed configurations. Remove atoms, move more into blockade range, or set tail strength to zero.'
      : 'Too many configurations in one linked group. Split the group or move more atoms into blockade range to play this layout.';
    validateAutonomous();
    quantumView.reset(phrase.pitches, isAutonomous() || ui['measurement-mode'].value === 'chain',
      autonomousInitialMask, isAutonomous(), controlled);
    drawEnding();
  }

  function moveAtom(pitch, x, y, atom = null) {
    const point = { x: clamp(x, ...boardX), y: clamp(y, ...boardY) };
    if (phrase.pitches.some(other => other !== pitch && distance(point, setup.positions.get(other)) < 7)) return;
    setup.positions.set(pitch, point);
    if (!atom) {
      drawBoard();
      return;
    }
    atom.style.left = `${point.x}%`;
    atom.style.top = `${point.y}%`;
    drag.changed = true;
    drag.frame ??= requestAnimationFrame(() => {
      drag.frame = undefined;
      drawBoard(true);
    });
  }

  function finishDrag(rebuild = true) {
    if (!drag) return;
    if (drag.frame !== undefined) cancelAnimationFrame(drag.frame);
    const { changed } = drag;
    drag = undefined;
    if (changed) {
      if (rebuild) drawBoard();
      save();
    }
  }

  function selectAtom(pitch) {
    selected = pitch;
    atoms.forEach((atom, index) => atom.setAttribute('aria-pressed', String(phrase.pitches[index] === selected)));
    ui['remove-atom'].disabled = selected === undefined;
    ui['remove-atom'].textContent = selected === undefined ? 'Remove atom' : `Remove ${noteName(selected)}`;
  }

  function makeAtom(pitch) {
    const atom = document.createElement('button');
    atom.type = 'button';
    atom.className = 'atom';
    atom.setAttribute('aria-label', `Move ${noteName(pitch)} atom`);
    atom.textContent = noteName(pitch);
    atom.addEventListener('click', () => selectAtom(pitch));
    atom.addEventListener('pointerdown', event => {
      if (event.button !== 0 || drag) return;
      stop();
      selectAtom(pitch);
      const point = setup.positions.get(pitch);
      const board = ui.board.getBoundingClientRect();
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, point, board };
      atom.setPointerCapture(event.pointerId);
    });
    atom.addEventListener('pointermove', event => {
      if (drag?.id !== event.pointerId) return;
      const { x, y, point, board } = drag;
      moveAtom(pitch, point.x + 100 * (event.clientX - x) / board.width, point.y + 100 * (event.clientY - y) / board.height, atom);
    });
    const release = event => {
      if (drag?.id !== event.pointerId) return;
      finishDrag();
    };
    atom.addEventListener('pointerup', release);
    atom.addEventListener('pointercancel', release);
    atom.addEventListener('lostpointercapture', release);
    atom.addEventListener('keydown', event => {
      const steps = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const step = steps[event.key];
      if (!step) return;
      event.preventDefault();
      stop();
      selectAtom(pitch);
      const point = setup.positions.get(pitch);
      moveAtom(pitch, point.x + step[0] * 2.5, point.y + step[1] * 5);
      save();
    });
    return atom;
  }

  function showPitchControls() {
    const previous = ui.pitch.value === '' ? null : Number(ui.pitch.value);
    const choices = Array.from({ length: 128 }, (_, pitch) => pitch).filter(pitch => !phrase.pitchIndexes.has(pitch));
    ui.pitch.replaceChildren(...choices.map(pitch => new Option(noteName(pitch), pitch)));
    const nearest = choices.reduce((best, pitch) => Math.abs(pitch - 60) < Math.abs(best - 60) ? pitch : best, choices[0]);
    ui.pitch.value = choices.includes(previous) ? previous : nearest;
    const count = phrase.pitches.length;
    ui.pitch.disabled = ui['add-atom'].disabled = count >= maxAtoms;
    ui['atom-count'].textContent = `${count} / ${maxAtoms} atoms`;
    selectAtom(phrase.pitchIndexes.has(selected) ? selected : undefined);
  }

  function showPhrase() {
    finishDrag(false);
    stop();
    setup = isAutonomous() ? autonomousSetup : midiSetup;
    const track = song.tracks[Number(ui.track.value) || 0];
    const count = Math.ceil(track.end / (song.division * phraseBeats));
    const number = clamp(Math.trunc(Number(ui.phrase.value)) || 1, 1, count);
    ui.phrase.max = count;
    ui.phrase.value = number;
    ui['phrase-label'].textContent = `Phrase (${count} total)`;
    phrase = isAutonomous() ? makeAutonomousSequence() : makePhrase(song, track, number, setup);
    placePitches(phrase.pitches);
    for (const atom of atoms) atom.remove();
    atoms = phrase.pitches.map(makeAtom);
    ui.board.append(...atoms);
    showPitchControls();
    physics = undefined;
    ui.timeline.replaceChildren();
    beats = phrase.slots.filter((slot, index) => index < phrase.slots.length - 1 && index % 2 === 0).map(slot => {
      const item = document.createElement('span');
      item.className = 'beat';
      return { time: slot.time, item };
    });
    beats.forEach(({ time, item }, index) => {
      const next = beats[index + 1]?.time ?? phrase.seconds;
      item.style.flexGrow = (next - time) / phrase.seconds;
      ui.timeline.append(item);
    });
    marker = document.createElement('span');
    marker.className = 'phase-marker';
    ui.timeline.append(marker);
    const limitedPitches = phrase.overflow ? ` · ${phrase.overflow} beyond the ${maxAtoms}-atom limit` : '';
    const limitedVoices = phrase.limitedVoices ? ' · Dense MIDI: some notes omitted' : '';
    ui.source.textContent = song === demo ? 'Source · Demo phrase · 8 beats'
      : `Source · ${song.fileName} · phrase ${number}/${count}${limitedPitches}${limitedVoices}`;
    drawBoard();
  }

  function setSong(target, midiSettings) {
    stop();
    song = target;
    songClock = tempoClock(target.tempos, target.division);
    midiSetup = target === demo ? demoSetup : readLayout(midiSettings);
    selected = undefined;
    ui.track.replaceChildren(...song.tracks.map((track, index) => new Option(track.name, index)));
    ui.track.parentElement.hidden = song === demo || song.tracks.length === 1;
    ui.phrase.parentElement.hidden = song === demo;
    ui.demo.textContent = song === demo ? 'Reset demo' : 'Use demo';
    const track = Math.min(midiSettings?.track ?? 0, song.tracks.length - 1);
    ui.track.value = track;
    ui.phrase.value = midiSettings?.phrase ?? 1;
    showPhrase();
  }

  function createPhotonicGrid() {
    const { pitches, photons, feedback } = selectedPhotonicPreset();
    const modes = feedback ? pitches.length : photonics.beatCount * pitches.length;
    ui['photonic-size'].textContent = `${photons} photons · ${modes} modes · local simulation`;
    ui['photonic-table'].hidden = Boolean(feedback);
    ui['photonic-steps'].hidden = !feedback;
    if (feedback) {
      photonicGrid = Array.from({ length: photonics.feedbackSteps }, (_, step) => {
        const row = document.createElement('li');
        const label = document.createElement('span');
        label.className = 'subtle';
        label.textContent = `${1 + Math.floor(step / 2)}${step % 2 ? ' & offbeat' : ''}`;
        const notes = document.createElement('strong');
        row.append(label, notes);
        return { row, notes };
      });
      ui['photonic-steps'].replaceChildren(...photonicGrid.map(({ row }) => row));
      return;
    }
    function heading(label, scope) {
      const cell = document.createElement('th');
      cell.setAttribute('scope', scope);
      cell.textContent = label;
      return cell;
    }
    ui['photonic-pitch-head'].replaceChildren(heading('Beat', 'col'), ...pitches.map(pitch => heading(noteName(pitch), 'col')));
    photonicGrid = Array.from({ length: photonics.beatCount }, (_, beat) => {
      const row = document.createElement('tr');
      const cells = pitches.map(() => document.createElement('td'));
      row.append(heading(beat + 1, 'row'), ...cells);
      return { row, cells };
    });
    ui['photonic-grid'].replaceChildren(...photonicGrid.map(({ row }) => row));
  }

  function drawPhotonicGrid(shot, number) {
    for (const [beat, { cells }] of photonicGrid.entries()) {
      cells.forEach((cell, pitch) => {
        const count = shot?.occupations[beat * cells.length + pitch] ?? 0;
        cell.textContent = count || '–';
        cell.setAttribute('aria-label', `${count} ${count === 1 ? 'photon' : 'photons'}`);
        cell.classList.toggle('occupied', count > 0);
      });
    }
    ui['photonic-status'].textContent = shot
      ? `Measurement ${number} · ${(100 * shot.probability).toPrecision(3)}% probability for this outcome`
      : 'Press Play phrase to measure the output.';
  }

  function drawPhaseSketch() {
    const { pitches, photons } = selectedPhotonicPreset();
    const phase = Number(ui['photonic-phase'].value);
    const outputs = photonics.phaseOutputs(photonics.beatCount * pitches.length, photons, phase,
      [0, 1], ui['photonic-distinguishable'].checked);
    const percent = p => {
      if (p > 1e-12 && p < .0005) return '<0.1%';
      if (p < 1 - 1e-12 && p > .9995) return '>99.9%';
      return Number((100 * p).toFixed(1)) + '%';
    };
    const notes = pitches.slice(0, 2).map(noteName);
    const chances = [];
    outputs.forEach(({ points }, index) => {
      const [real, imag] = points.at(-1);
      const probability = real * real + imag * imag;
      chances.push(percent(probability));
      // Global phase is inaudible. Orient the resultant to the right so each
      // chain fits the same scale; the angles between its paths are preserved.
      const angle = probability < 1e-24 ? 0 : Math.atan2(imag, real);
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const xs = points.map(([x, y]) => 120 * (x * cos + y * sin));
      const ys = points.map(([x, y]) => 120 * (x * sin - y * cos));
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const coords = xs.map((x, i) => [(x - cx).toFixed(2), (ys[i] - cy).toFixed(2)]);
      const steps = coords.slice(1).map((end, i) =>
        `<path d="M${coords[i]} L${end}" marker-end="url(#phase-arrow-tip)"/>`).join('');
      const [startX, startY] = coords[0], [endX, endY] = coords.at(-1);
      const key = index === 0 ? 'first' : 'second';
      ui[`phase-paths-${key}`].innerHTML = `<g class="path-steps">${steps}</g>
        <circle class="phase-origin" cx="${startX}" cy="${startY}" r="4"/>
        <circle class="phase-end" cx="${endX}" cy="${endY}" r="2.4"/>`;
      ui[`phase-note-${key}`].textContent = `${notes[index]} · ${chances[index]}`;
    });
    ui['phase-sketch-description'].textContent = `From one C4 input, the chance of reaching ${notes[0]} on beat 1 is ${chances[0]}, and ${notes[1]} is ${chances[1]}.`;
    ui['phase-phrase-odds'].textContent = `With all ${photons} photons, beat 1 plays ${notes[0]} in ${percent(outputs[0].noteProbability)} of phrases and ${notes[1]} in ${percent(outputs[1].noteProbability)}.`;
  }

  function reflectPhotonicControls() {
    const feedback = Boolean(selectedPhotonicPreset().feedback);
    for (const key of ['photonic-mixing-controls', 'photonic-feedback-help', 'photonic-feedback-input']) ui[key].hidden = !feedback;
    for (const key of ['photonic-phase-controls', 'photonic-phrase-help']) ui[key].hidden = feedback;
    reflectPhotonicTempo();
    ui['photonic-phase-value'].textContent = `${ui['photonic-phase'].value}°`;
    ui['photonic-phase'].setAttribute('aria-valuetext', `${ui['photonic-phase'].value} degrees`);
    ui['photonic-mixing-value'].textContent = `${ui['photonic-mixing'].value}%`;
    ui['photonic-mixing'].setAttribute('aria-valuetext', `${ui['photonic-mixing'].value} percent reflectivity`);
    photonicDistribution = null;
    if (feedback) clearFeedbackGrid();
    else {
      drawPhaseSketch();
      drawPhotonicGrid();
    }
  }

  function reflectPhotonicTempo() {
    const feedback = selectedPhotonicPreset().feedback;
    ui['photonic-tempo'].hidden = !isPhotonic() || Boolean(feedback);
    ui['photonic-feedback-tempo'].hidden = !isPhotonic() || !feedback;
  }

  function clearFeedbackGrid() {
    for (const { row, notes } of photonicGrid) {
      row.setAttribute('aria-current', 'false');
      notes.textContent = '–';
    }
    ui['photonic-feedback-input'].textContent = '';
    ui['photonic-status'].textContent = 'Press Play phrase to start a new chain.';
  }

  function feedbackChord(occupations, pitches) {
    return pitches.flatMap((pitch, mode) => {
      const count = occupations[mode];
      return count ? [noteName(pitch) + (count > 1 ? ` ×${count}` : '')] : [];
    }).join(' + ');
  }

  function preparePhotonicPass(take) {
    take.photonicShot = take.distribution.sample(Math.random());
    take.photonicSlots = photonics.phrase(take.photonicShot.occupations, take.pitches);
  }

  function currentPhotonicDistribution(pitches, photons, distinguishable) {
    return photonicDistribution ??= photonics.distribution(photonics.beatCount * pitches.length, photons,
      Number(ui['photonic-phase'].value), distinguishable);
  }

  function changeInstrument() {
    stop();
    closeEndingPreview();
    nextFileRequest();
    ui.file.value = '';
    ui['pass-status'].hidden = true;
    showError('');
    reflectPlayback();
    if (isPhotonic()) setPlayDisabled(false);
    else showPhrase();
    save();
  }

  const numericSettings = {
    photonicPhase: ['photonic-phase', 0, 360], photonicMixing: ['photonic-mixing', 0, 50],
    flip: ['flip', 0, 1000], strength: ['strength', 0, 100],
    tailStrength: ['tail-strength', 0, 300], globalDetuning: ['global-detuning', -100, 200],
    controlCoupling: ['control-coupling', 0, 8], gate: ['gate', 10, 200], release: ['release', 0, 3000],
    volume: ['volume', 0, 100], tempo: ['tempo', 50, 200],
  };
  const choiceSettings = {
    instrument: ['instrument', ['rydberg', 'photonic'], 'rydberg'],
    photonicPreset: ['photonic-preset', Object.keys(photonics.presets), photonics.defaultPreset],
    measurementMode: ['measurement-mode', ['fresh', 'weak', 'chain'], 'chain'],
    evolution: ['evolution', Object.keys(evolutions), 'resonant'],
  };
  const toggleSettings = {
    photonicDistinguishable: 'photonic-distinguishable', autonomous: 'autonomous',
    dephase: 'dephase', carry: 'carry', loop: 'loop',
  };
  const settingsStorage = 'rydberg-sequencer-v1';
  const settingsFormat = 'rydberg-sequencer';
  const settingsVersion = 1;
  const maxSettingsBytes = 256 * 1024;
  const inRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

  function readLayout({ positions, added, removed } = {}) {
    const layout = freshSetup();
    if (Array.isArray(added)) layout.added = new Set(added.filter(isPitch).slice(0, maxAtoms));
    if (Array.isArray(removed)) layout.removed = new Set(removed.filter(isPitch));
    for (const [key, point] of Object.entries(positions || {})) {
      if (isPitch(+key) && Number.isFinite(point?.x) && Number.isFinite(point?.y)) {
        layout.positions.set(+key, { x: clamp(point.x, ...boardX), y: clamp(point.y, ...boardY) });
      }
    }
    return layout;
  }

  function applySettings(saved, target = demo, midiSettings) {
    for (const [key, [name, choices, fallback]] of Object.entries(choiceSettings)) {
      ui[name].value = choices.includes(saved?.[key]) ? saved[key] : fallback;
    }
    for (const [key, name] of Object.entries(toggleSettings)) ui[name].checked = saved?.[key] === true;
    ui.carry.checked = saved?.carry !== false;
    if (saved?.loop === undefined) ui.loop.checked = ui['measurement-mode'].value === 'chain';
    for (const [key, [name, min, max]] of Object.entries(numericSettings)) {
      if (Number.isFinite(saved?.[key])) ui[name].value = clamp(saved[key], min, max);
    }
    if (inRange(saved?.omegaT, 1, 48)) ui['evolution-duration'].value = saved.omegaT;
    if (typeof saved?.initialConfiguration === 'string') ui['initial-configuration'].value = saved.initialConfiguration;
    demoSetup = readLayout(saved ?? undefined);
    autonomousSetup = readLayout({
      added: Array.isArray(saved?.autonomousPitches) ? saved.autonomousPitches : autonomousPitches,
      positions: saved?.autonomousPositions,
    });
    for (const pitch of autonomousSetup.positions.keys()) {
      if (!autonomousSetup.added.has(pitch)) autonomousSetup.positions.delete(pitch);
    }
    const savedFill = saved?.synthesis?.['ring-levels'];
    if (Number.isFinite(savedFill)) fillRingAmplitudes(clamp(savedFill, 1, 5));
    for (const [name, [min, max]] of Object.entries(synthesisRanges)) {
      const value = saved?.synthesis?.[name];
      if (Number.isFinite(value)) ui[name].value = clamp(value, min, max);
    }
    // Before the ring voice existed, saved sessions without a mode used Manual.
    if (saved && !saved.synthesis?.['waveform-mode']) ui['waveform-mode'].value = 'manual';
    for (const [name, choices] of Object.entries(synthesisChoices)) {
      const value = saved?.synthesis?.[name];
      if (choices.includes(value)) ui[name].value = value;
    }
    const legacyWave = synthesis.waveforms.indexOf(saved?.synthesis?.waveform);
    if (legacyWave >= 0) ui.waveform.value = 100 * legacyWave;
    manualWaveform = number('waveform');
    if (isControlled()) ui.autonomous.checked = true;
    reflectRingState();
    configureWaveform();
    reflectEvolution();
    reflectPlayback();
    setSong(target, midiSettings);
    if (isPhotonic()) setPlayDisabled(false);
    createPhotonicGrid();
    reflectPhotonicControls();
  }

  function restore() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(settingsStorage)); } catch {
      // The sequencer is also usable in browsers with storage disabled.
    }
    applySettings(saved);
  }

  const snapshotLayout = ({ positions, added, removed }) => ({
    positions: Object.fromEntries(positions), added: [...added], removed: [...removed],
  });

  function snapshotSettings() {
    return {
      ...Object.fromEntries(Object.entries(choiceSettings).map(([key, [name]]) => [key, ui[name].value])),
      ...Object.fromEntries(Object.entries(toggleSettings).map(([key, name]) => [key, ui[name].checked])),
      ...Object.fromEntries(Object.entries(numericSettings).map(([key, [name]]) => [key, number(name)])),
      omegaT: number('evolution-duration'),
      initialConfiguration: ui['initial-configuration'].value,
      autonomousPitches: [...autonomousSetup.added],
      autonomousPositions: Object.fromEntries(autonomousSetup.positions),
      synthesis: Object.fromEntries([
        ...Object.keys(synthesisRanges).map(name => [name, number(name)]),
        ...Object.keys(synthesisChoices).map(name => [name, ui[name].value]),
        ['waveform', manualWaveform],
      ]),
      ...snapshotLayout(demoSetup),
    };
  }

  function save() {
    try {
      localStorage.setItem(settingsStorage, JSON.stringify(snapshotSettings()));
    } catch {
      // Playback and MIDI loading do not require browser storage.
    }
  }

  function checkSetting(valid, name) {
    if (!valid) throw new Error('Invalid settings field “' + name + '”.');
  }

  function validatePositions(positions, pitches) {
    return isRecord(positions) && Object.entries(positions).every(([pitch, point]) =>
      isPitch(+pitch) && String(+pitch) === pitch && (!pitches || pitches.includes(+pitch)) &&
      isRecord(point) && inRange(point.x, ...boardX) && inRange(point.y, ...boardY));
  }

  const validPitches = (pitches, limit = maxAtoms) =>
    Array.isArray(pitches) && pitches.length <= limit && pitches.every(isPitch) && new Set(pitches).size === pitches.length;

  function validateLayout(layout, name) {
    checkSetting(validPitches(layout.added), name + 'added');
    checkSetting(validPitches(layout.removed, 128), name + 'removed');
    checkSetting(validatePositions(layout.positions), name + 'positions');
  }

  function parseSettings(source) {
    let file;
    try { file = JSON.parse(source); } catch {
      throw new Error('The file contains invalid JSON.');
    }
    if (file?.format !== settingsFormat) throw new Error('Choose a Rydberg Sequencer settings file.');
    if (file.version !== settingsVersion) throw new Error('This settings file version is unsupported.');
    const { settings, midi } = file;
    checkSetting(isRecord(settings), 'settings');
    for (const [key, [, min, max]] of Object.entries(numericSettings)) {
      checkSetting(inRange(settings[key], min, max), key);
    }
    for (const [key, [, choices]] of Object.entries(choiceSettings)) {
      checkSetting(choices.includes(settings[key]), key);
    }
    for (const key of Object.keys(toggleSettings)) checkSetting(typeof settings[key] === 'boolean', key);
    checkSetting(inRange(settings.omegaT, 1, 48), 'omegaT');
    checkSetting(typeof settings.initialConfiguration === 'string', 'initialConfiguration');
    checkSetting(validPitches(settings.autonomousPitches), 'autonomousPitches');
    checkSetting(validatePositions(settings.autonomousPositions, settings.autonomousPitches), 'autonomousPositions');
    validateLayout(settings, '');
    checkSetting(isRecord(settings.synthesis), 'synthesis');
    for (const [key, [min, max]] of Object.entries(synthesisRanges)) {
      checkSetting(inRange(settings.synthesis[key], min, max), 'synthesis.' + key);
    }
    for (const [key, choices] of Object.entries(synthesisChoices)) {
      checkSetting(choices.includes(settings.synthesis[key]), 'synthesis.' + key);
    }
    if (midi !== null) {
      checkSetting(isRecord(midi), 'midi');
      if (Object.hasOwn(midi, 'exampleId')) {
        checkSetting(clips.some(clip => clip.id === midi.exampleId), 'midi.exampleId');
      } else {
        checkSetting(typeof midi.fileName === 'string' && midi.fileName.length > 0, 'midi.fileName');
        checkSetting(Number.isInteger(midi.fileSize) && inRange(midi.fileSize, 1, midiLimits.bytes), 'midi.fileSize');
      }
      checkSetting(Number.isInteger(midi.track) && inRange(midi.track, 0, midiLimits.tracks - 1), 'midi.track');
      checkSetting(Number.isInteger(midi.phrase) && inRange(midi.phrase, 1, Math.ceil(midiLimits.beats / phraseBeats)), 'midi.phrase');
      validateLayout(midi, 'midi.');
    }
    return file;
  }

  function snapshotMidi() {
    if (song === demo) return pendingMidiSettings ?? null;
    const source = song.exampleId ? { exampleId: song.exampleId } : { fileName: song.fileName, fileSize: song.fileSize };
    return { ...source, track: number('track'), phrase: number('phrase'), ...snapshotLayout(midiSetup) };
  }

  function exportSettings() {
    const status = ui['settings-status'];
    try {
      const settings = snapshotSettings();
      // Use the same default as a reload if the duration is unfinished.
      if (!inRange(settings.omegaT, 1, 48)) settings.omegaT = clock.omegaT;
      const json = JSON.stringify({ format: settingsFormat, version: settingsVersion, settings, midi: snapshotMidi() }, null, 2);
      const url = URL.createObjectURL(new Blob([json + '\n'], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'rydberg-sequencer-settings.json';
      link.hidden = true;
      root.append(link);
      try { link.click(); } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      status.textContent = 'Settings exported.';
    } catch {
      status.textContent = 'The settings file could not be exported.';
    }
  }

  const matchesMidi = (target, settings) => !target.exampleId &&
    target.fileName === settings.fileName && target.fileSize === settings.fileSize;

  async function importSettings() {
    const field = ui['settings-file'];
    const file = field.files[0];
    if (!file) return;
    field.value = '';
    const request = ++settingsRequest;
    const status = ui['settings-status'];
    status.textContent = 'Reading settings…';
    try {
      if (file.size > maxSettingsBytes) throw new Error('Choose a settings file under 256 KiB.');
      const source = await file.text();
      if (request !== settingsRequest) return;
      const { settings, midi } = parseSettings(source);
      const example = midi?.exampleId && clips.find(clip => clip.id === midi.exampleId);
      const target = example ? exampleSong(example) : midi && matchesMidi(song, midi) ? song : demo;
      finishDrag(false);
      stop();
      closeEndingPreview();
      nextFileRequest();
      pendingMidiSettings = midi && target === demo ? midi : undefined;
      ui.file.value = '';
      showError('');
      if (example) {
        ui.example.value = example.id;
        reflectExample();
      }
      applySettings(settings, target, target === demo ? undefined : midi);
      save();
      status.textContent = pendingMidiSettings
        ? 'Settings imported. Load “' + pendingMidiSettings.fileName + '” to restore its MIDI layout.'
        : 'Settings imported.';
    } catch (error) {
      if (request === settingsRequest) status.textContent = error.message || 'The settings file could not be opened.';
    }
  }

  function showError(message) {
    ui.error.textContent = message;
    ui.error.hidden = !message;
  }

  function clearSound() {
    atoms.forEach(atom => atom.classList.remove('sounding'));
    beats.forEach(({ item }) => item.classList.remove('elapsed'));
  }

  function stop(complete = false) {
    if (!run) return;
    const ended = run;
    ended.bellNotes?.flush();
    run = undefined;
    clearInterval(ended.timer);
    cancelAnimationFrame(ended.frame);
    ended.runner?.close();
    ended.sustain?.stop();
    for (const slot of ended.scheduled) {
      if (!slot.bus) continue;
      for (const voice of slot.voices) if (voice.end > audio.currentTime) voice.cancel?.();
      slot.bus.disconnect();
    }
    ended.effects?.disconnect();
    if (ui['waveform-mode'].value !== 'weak-pair') {
      ui.waveform.disabled = false;
      showWaveform(manualWaveform);
    }
    ui.articulation.disabled = false;
    ui.play.textContent = ended.autonomous ? 'Play' : 'Play phrase';
    if (ended.photonic) {
      ui['photonic-preset'].disabled = ui['photonic-phase'].disabled = ui['photonic-mixing'].disabled = ui['photonic-distinguishable'].disabled = false;
      for (const { row } of photonicGrid) row.setAttribute('aria-current', 'false');
      return;
    }
    ui.live.textContent = 'Play live';
    ui['flip-now'].disabled = true;
    ui['evolution-duration'].disabled = ui['initial-configuration'].disabled = ui['global-detuning'].disabled = false;
    ui['control-coupling'].disabled = false;
    ui.carry.disabled = ui['tail-strength'].disabled = ui.evolution.disabled = ui.flip.disabled = ui.dephase.disabled = ui['measurement-mode'].disabled = ui.strength.disabled = false;
    clearSound();
    quantumView.stop();
    if (!ended.autonomous && phrase && physics && (!ended.runner || ended.cycle && !ended.pendingFlip)) {
      drawTakeEnding(ended, complete ? ended.flipPoint : selectedFlip());
    }
  }

  // Source time follows the MIDI tempo map; the anchor makes speed changes
  // continuous without restarting the pass or changing its quantum trajectory.
  const sourceAt = (take, time) => take.anchorSource + (time - take.anchorAudio) * take.rate;
  const audioAt = (take, time) => take.anchorAudio + (time - take.anchorSource) / take.rate;

  function discardFutureSlots(take, now, keepSettings = false) {
    const future = take.scheduled.findIndex(slot => (take.feedback || slot.pass === take.pass) && slot.time > now);
    if (future === -1) return;
    const queued = take.scheduled.splice(future);
    take.next = queued[0].index;
    for (const slot of queued.reverse()) {
      if (keepSettings) take.retimedSound.set(slot.index, { pass: slot.pass, settings: slot.settings });
      slot.undo?.();
      for (const voice of slot.voices) voice.cancel?.();
      slot.bus?.disconnect();
    }
  }

  function slotSettings(take, index, pass) {
    const queued = take.retimedSound.get(index);
    take.retimedSound.delete(index);
    return queued?.pass === pass ? queued.settings : noteSettings();
  }

  function timedVoice(take, voice, now, settings) {
    const { gate, release } = settings;
    const tick = audioAt(take, voice.time);
    const scheduledOff = audioAt(take, voice.time + voice.duration * gate);
    let start = take.autonomous || take.feedback ? tick : Math.max(now + .003, tick);
    let noteOff = scheduledOff;
    if (take.feedback && tick < now - 1e-8) {
      // Recover the current chord after a stall, within its remaining step.
      start = now + .003;
      noteOff = Math.min(start + (scheduledOff - tick), audioAt(take, voice.time + voice.duration));
    }
    if (noteOff - start <= .004) return null;
    return { ...voice, ...settings, start, noteOff, end: noteOff + release };
  }

  function midiTies(take, voices, now, pass) {
    return voices.flatMap(voice => {
      const tieAt = audioAt(take, voice.time);
      const start = Math.max(now + .003, tieAt);
      const noteOff = audioAt(take, voice.time + voice.duration);
      if (noteOff - start <= .004) return [];
      return [{ ...voice, tie: `${pass}:${voice.noteId}`, tieAt, start, noteOff }];
    });
  }

  function queueTies(take, slot, notes) {
    const { undo, omitted } = take.sustain.queue(slot.time, slot.time, notes, slot.settings);
    reportVoiceLimit(take, omitted);
    slot.ties = notes;
    slot.undo = undo;
    slot.end = notes.reduce((end, note) => Math.max(end, note.start), slot.time);
  }

  function changeTempo() {
    const take = run;
    if (!take || !Number.isFinite(take.anchorAudio) || take.rate === selectedTempo()) return;
    const now = audio.currentTime;
    const position = sourceAt(take, now);
    // Keep the initial audio lead-in fixed, even if the slider is moved before
    // the first readout. After that, anchor the new rate at the current position.
    if (position >= 0 || take.pass > 1 && (take.autonomous || take.photonic)) {
      take.anchorSource = position;
      take.anchorAudio = now;
    }
    const previousRate = take.rate;
    take.rate = selectedTempo();
    discardFutureSlots(take, now, true);
    const pendingTies = take.scheduled.filter(slot => slot.pass === take.pass && slot.ties?.some(note => note.start > now));
    for (const slot of pendingTies.slice().reverse()) slot.undo(now);
    take.sustain?.retime(now, previousRate / take.rate);
    for (const slot of pendingTies) queueTies(take, slot, midiTies(take, slot.ties.filter(note => note.start > now), now, slot.pass));
    for (const slot of take.scheduled) {
      if (!slot.bus) continue;
      if (!take.feedback && slot.pass !== take.pass) continue;
      slot.voices = slot.voices.flatMap(voice => {
        if (voice.start <= now) return [voice];
        voice.cancel();
        const updated = timedVoice(take, voice, now, slot.settings);
        if (!updated) return [];
        return take.retrigger.queue(slot.bus, [updated], slot.voices);
      });
    }
    schedule(take);
  }

  function showReadout(take, now) {
    if (take.photonic) {
      if (take.feedback) {
        const elapsed = sourceAt(take, now);
        if (elapsed < 0) return;
        const steps = photonics.feedbackSteps;
        const index = Math.min((take.lastFeedbackBar + 1) * steps - 1, feedbackIndex(elapsed));
        const bar = Math.floor(index / steps);
        const step = index % steps;
        const slots = take.feedbackBars.get(bar);
        if (!slots || take.shownPass === bar + 1 && take.shownStep === step) return;
        for (const [index, { row, notes }] of photonicGrid.entries()) {
          row.setAttribute('aria-current', index === step ? 'step' : 'false');
          notes.textContent = index <= step ? feedbackChord(slots[index].shot.occupations, take.pitches) : '–';
        }
        const { input, shot } = slots[step];
        ui['photonic-feedback-input'].textContent = `Input · ${feedbackChord(input, take.pitches)}`;
        ui['photonic-status'].textContent = `Loop ${bar + 1} · Step ${step + 1} of ${steps} · ${(100 * shot.probability).toPrecision(3)}% for this outcome`;
        take.shownPass = bar + 1;
        take.shownStep = step;
        return;
      }
      if (take.shownPass !== take.pass && sourceAt(take, now) >= 0) {
        drawPhotonicGrid(take.photonicShot, take.pass);
        take.shownPass = take.pass;
      }
      return;
    }
    const index = Math.min(take.autonomous ? samplesPerCycle - 1 : Infinity,
      phrase.slots.findLastIndex(slot => slot.time <= sourceAt(take, now)));
    if (index < 0) return;
    let frame;
    if (take.pendingFlip) return;
    if (take.cycle || take.strength !== null) frame = trajectoryForTake(take).frames[index];
    else {
      take.stateSnapshots[index] ??= readFreshFrame(physics.components, phrase, take, index);
      frame = take.stateSnapshots[index];
    }
    take.effects.observe(frame.before);
    quantumView.observe(index, frame);
  }

  const feedbackIndex = time => Math.floor((time + 1e-9) / photonics.feedbackStepSeconds);

  function prepareFeedbackBars(take, currentBar, lastBar) {
    for (const bar of take.feedbackBars.keys()) {
      if (bar < currentBar) take.feedbackBars.delete(bar);
    }
    // Still consume each shot after a long stall. Bound work per callback.
    const through = Math.min(lastBar, take.feedbackThrough + 8);
    while (take.feedbackThrough < through) {
      const bar = ++take.feedbackThrough;
      const slots = photonics.feedbackPhrase(take.photonicInput, take.transfer, take.distinguishable, Math.random);
      take.photonicInput = slots.at(-1).shot.occupations;
      if (bar >= currentBar) take.feedbackBars.set(bar, slots);
    }
  }

  function scheduleFeedback(take) {
    // Bar generation, queued audio and the displayed step have separate
    // cursors. Looking ahead across a bar never advances the playhead.
    const now = audio.currentTime;
    pruneSound(take, now);
    const steps = photonics.feedbackSteps;
    const lastIndex = (take.lastFeedbackBar + 1) * steps - 1;
    const current = Math.max(0, feedbackIndex(sourceAt(take, now)));
    const horizon = Math.min(lastIndex, feedbackIndex(sourceAt(take, now + feedbackLookahead)));
    prepareFeedbackBars(take, Math.floor(Math.min(current, lastIndex) / steps), Math.floor(horizon / steps));
    if (current > lastIndex) {
      showReadout(take, now);
      if (!take.scheduled.length && now >= take.playedThrough + take.effects.tail() &&
          take.feedbackThrough >= take.lastFeedbackBar) stop(true);
      return;
    }

    take.next = Math.max(take.next, current);
    while (take.next <= horizon) {
      const index = take.next;
      const bar = Math.floor(index / steps);
      const slot = take.feedbackBars.get(bar)?.[index % steps];
      if (!slot) break;
      take.next++;
      const slotNow = audio.currentTime;
      if (index < feedbackIndex(sourceAt(take, slotNow))) continue;
      const time = index * photonics.feedbackStepSeconds;
      const settings = slotSettings(take, index, bar + 1);
      const voices = slot.voices.map(voice => timedVoice(take, { ...voice, time }, slotNow, settings)).filter(Boolean);
      if (voices.length) queueVoices(take, index, audioAt(take, time), voices, settings, bar + 1);
    }
    showReadout(take, audio.currentTime);
  }

  function pruneSound(take, now) {
    // Keep release tails across loop boundaries and retire completed buses.
    take.playedThrough = Math.max(take.playedThrough, take.sustain?.prune(now) ?? -Infinity);
    take.scheduled = take.scheduled.filter(slot => {
      if (slot.end > now) return true;
      if (slot.voices.length) take.playedThrough = Math.max(take.playedThrough, slot.end);
      slot.bus?.disconnect();
      return false;
    });
  }

  function queueVoices(take, index, time, voices, settings, pass = take.pass) {
    const bus = voices.length ? audio.createGain() : null;
    bus?.connect(take.effects.input);
    const queued = take.retrigger.queue(bus, voices);
    reportVoiceLimit(take, queued.length < voices.length);
    if (!queued.length) bus?.disconnect();
    take.scheduled.push({ index, pass, time, voices: queued, settings, bus: queued.length ? bus : null,
      get end() { return this.voices.reduce((end, voice) => Math.max(end, voice.end), time); } });
  }

  function reportVoiceLimit(take, limited) {
    if (limited && !take.voiceLimited) {
      showError('Playback reached the voice limit. Some notes were omitted.');
      take.voiceLimited = true;
    }
  }

  function schedule(take) {
    take.bellNotes.flush();
    if (take.pendingFlip) return;
    take.effects.waveformMix.flush();
    if (take.weakPair) advanceWeakPair(take);
    if (take.waveformWalk) {
      const position = take.waveformWalk(Math.max(0, audio.currentTime - take.waveformStart));
      take.effects.waveformMix.set(position);
      showWaveform(position);
    }
    if (take.feedback) return scheduleFeedback(take);
    let now = audio.currentTime;
    if (take.live && take.runner && !take.future && ui.loop.checked && sourceAt(take, now) >= phrase.seconds) {
      prefetchCycle(take, take.pass + 1);
    }
    showReadout(take, now);
    now = audio.currentTime;
    const endOfPass = audioAt(take, take.duration);
    const lookAhead = endOfPass <= now + .065;
    const prequeue = take.autonomous && take.next >= samplesPerCycle ||
      take.photonic && ui.loop.checked && take.next >= take.photonicSlots.length;
    if (now >= endOfPass || prequeue && lookAhead) {
      if (!take.autonomous && !ui.loop.checked) {
        pruneSound(take, now);
        const soundEnd = take.scheduled.reduce((end, slot) => slot.voices.length ? Math.max(end, slot.end) : end,
          Math.max(take.playedThrough, take.sustain?.end() ?? -Infinity));
        if (now >= Math.max(endOfPass, soundEnd + take.effects.tail())) stop(true);
        return;
      }
      // Keep the repeat on the audio clock even when a timer runs late.
      const cycles = Math.max(1, Math.floor(sourceAt(take, now) / take.duration));
      if (take.photonic) {
        take.anchorSource -= cycles * take.duration;
        take.next = 0;
        take.pass++;
        preparePhotonicPass(take);
      } else {
        if (!advanceAtomicPass(take, cycles)) return;
      }
      now = audio.currentTime;
    }
    pruneSound(take, now);
    const slots = take.photonic ? take.photonicSlots : phrase.slots;
    const limit = take.autonomous ? samplesPerCycle : slots.length;
    while (take.next < limit && audioAt(take, slots[take.next].time) <= now + .065) {
      const index = take.next++;
      const slot = slots[index];
      const time = audioAt(take, slot.time);
      const settings = slotSettings(take, index, take.pass);
      // Past autonomous ticks are silent rather than bunched up or shifted.
      if (take.autonomous && time < audio.currentTime - 1e-8) continue;
      let selected = slot.voices;
      if (!take.photonic) {
        const mask = take.strength === null && !take.cycle
          ? arrayReadout(physics.components, phrase, slot.time / phrase.seconds, take.flipPoint, take.dephased, index, take.sampleSeed)
          : trajectoryForTake(take).masks[index];
        selected = selected.filter(voice => mask & (1 << phrase.pitchIndexes.get(voice.pitch)));
      }
      if (take.sustain) {
        const queued = { index, pass: take.pass, time, end: time, voices: [], settings };
        if (take.autonomous) {
          const until = audioAt(take, slots[index + 1].time);
          const { undo, omitted } = take.sustain.queue(time, until, selected, settings);
          queued.undo = undo;
          reportVoiceLimit(take, omitted);
        } else queueTies(take, queued, midiTies(take, selected, now, take.pass));
        take.scheduled.push(queued);
        continue;
      }
      const voices = selected.map(voice => timedVoice(take, voice, now, settings)).filter(Boolean);
      queueVoices(take, index, time, voices, settings);
    }
    showReadout(take, audio.currentTime);
  }

  function advanceAtomicPass(take, cycles) {
    const previous = take.chain || take.carry ? trajectoryForTake(take) : null;
    const measuredEnding = take.carry ? previous.masks.at(-1) : 0;
    let quantumEnding = take.chain ? previous.finalStates : null;
    let seed;
    if (take.runner) {
      const target = take.pass + (take.autonomous ? cycles : 1);
      if (!take.future?.result) {
        if (!take.future) prefetchCycle(take, target, take.autonomous ? cycles - 1 : 0);
        return false;
      }
      if (take.future.pass !== target) {
        prefetchCycle(take, target, cycles - 1);
        return false;
      }
      take.cycle = take.future.result;
      seed = take.future.seed;
    } else if (take.autonomous && cycles > 1) {
      // Silent missed cycles still evolve for the full elapsed physical time.
      quantumEnding = physics.components.map(({ model }, i) => model.advance(quantumEnding[i], cycles - 1));
    }
    take.anchorSource -= cycles * take.duration;
    take.next = 0;
    take.pass += take.autonomous ? cycles : 1;
    preparePass(take, measuredEnding, quantumEnding, seed);
    take.future = null;
    if (take.runner && !take.live && (take.autonomous || ui.loop.checked)) prefetchCycle(take, take.pass + 1);
    else if (take.autonomous) trajectoryForTake(take);
    if (take.live) {
      take.flipPoint = null;
      ui['flip-now'].disabled = sourceAt(take, audio.currentTime) >= phrase.seconds;
    }
    drawTakeEnding(take);
    return true;
  }

  function animate(take) {
    if (run !== take) return;
    const elapsed = sourceAt(take, audio.currentTime);
    if (take.photonic) {
      if (elapsed >= 0) {
        showReadout(take, audio.currentTime);
        if (!take.feedback) {
          const currentBeat = Math.floor(elapsed / photonics.beatSeconds);
          for (const [beat, { row }] of photonicGrid.entries()) row.setAttribute('aria-current', beat === currentBeat ? 'step' : 'false');
        }
      }
    } else {
      const held = take.sustain?.sounding(audio.currentTime);
      atoms.forEach((atom, index) => {
        const pitch = phrase.pitches[index];
        const sounding = held ? held.has(pitch) : take.scheduled.some(slot => slot.voices.some(voice =>
          voice.pitch === pitch && voice.start <= audio.currentTime && audio.currentTime < voice.end));
        atom.classList.toggle('sounding', sounding);
      });
      beats.forEach(({ item, time }) => item.classList.toggle('elapsed', time <= elapsed));
      if (take.live && elapsed >= phrase.seconds) ui['flip-now'].disabled = true;
    }
    take.frame = requestAnimationFrame(() => animate(take));
  }

  function playbackFailure(take) {
    if (run !== take) return;
    stop();
    showError('Audio playback failed. Try pressing Play again.');
  }

  async function* exportSlots(take) {
    const { sequence, components, seconds, rate, passDuration, photonic, feedback, autonomous } = take;
    const captureState = take.output.quantumSource !== 'off' && take.output.quantumDepth > 0;
    let { initialMask } = take;
    let initialStates = null;
    let photonicInput = feedback ? photonics.startingInput(Math.random()) : null;
    for (let pass = 0; pass * passDuration / rate < seconds; pass++) {
      const offset = pass * passDuration;
      const sampleSeed = Math.floor(Math.random() * 4294967296);
      const sampling = { flipPoint: take.flipPoint, dephased: take.dephased, sampleSeed };
      let slots = sequence.slots;
      let trajectory;
      if (feedback) {
        slots = photonics.feedbackPhrase(photonicInput, take.transfer, take.distinguishable, Math.random);
        photonicInput = slots.at(-1).shot.occupations;
      } else if (photonic) {
        slots = photonics.phrase(take.distribution.sample(Math.random()).occupations, take.pitches);
      } else if (take.runner) {
        const request = cycleRequest(take, sampleSeed, initialMask, initialStates, take.flipPoint);
        trajectory = await take.runner.compute({ ...request, captureState });
      } else if (take.strength !== null) {
        trajectory = readTrajectory(components, sequence, {
          flipPoint: take.flipPoint, strength: take.strength, sampleSeed, initialMask, initialStates,
          measureEnding: !take.chain, captureState,
        });
      }

      for (let index = 0; index < slots.length - Number(autonomous); index++) {
        const slot = slots[index];
        const time = (offset + slot.time) / rate;
        if (time >= seconds) return;
        let { voices } = slot;
        let summary;
        if (!photonic) {
          const frame = trajectory?.frames?.[index] ?? (captureState ? readFreshFrame(components, sequence, sampling, index) : null);
          summary = frame?.before;
          const mask = trajectory?.masks[index] ?? frame?.mask ?? arrayReadout(components, sequence,
            slot.time / sequence.seconds, take.flipPoint, take.dephased, index, sampleSeed);
          voices = voices.filter(voice => mask & (1 << sequence.pitchIndexes.get(voice.pitch)));
        }
        yield {
          time, summary, until: autonomous ? (offset + slots[index + 1].time) / rate : undefined,
          voices: voices.map(voice => ({ ...voice, time: (offset + voice.time) / rate, duration: voice.duration / rate,
            tie: voice.noteId === undefined ? undefined : `${pass}:${voice.noteId}` })),
        };
      }
      initialStates = take.chain ? trajectory.finalStates : null;
      initialMask = take.carry ? trajectory.masks.at(-1) : 0;
    }
  }

  function exportWaveform(output) {
    const mode = ui['waveform-mode'].value;
    if (mode === 'quantum') {
      const walk = synthesis.createWaveformWalk(output.waveform);
      return { interval: .022, sample: (_tick, time) => ({ position: walk(time) }) };
    }
    if (mode === 'bell') {
      const bell = synthesis.createBellModulator(ui['bell-preparation'].value);
      const seed = crypto.getRandomValues(new Uint32Array(1))[0];
      let index = 0;
      return {
        onset(start, voice) {
          voice.setBell(sampleBell(bell, index++, seed), start);
        },
      };
    }
    if (mode === 'weak-pair') {
      const pair = createWeakPair();
      const strength = number('probe-strength') / 100;
      const seed = weakPairSeed ??= crypto.getRandomValues(new Uint32Array(1))[0];
      output.waveform = 150;
      return { interval: .25, sample: tick => ({ position: 300 * pair.measure(strength, randomFor(tick, 0, seed)).after }) };
    }
  }

  const constrainedExport = globalThis.matchMedia?.('(pointer: coarse) and (hover: none)').matches
    || (globalThis.navigator?.deviceMemory > 0 && globalThis.navigator.deviceMemory <= 4);
  const exportMinutes = constrainedExport ? [1] : [1, 5, 10];
  const exportSize = minutes => `${(audioExport.sizeFor(minutes * 60) / 1e6).toFixed(1)} MB`;

  async function exportMusic() {
    finishDrag();
    if (ui['export-wav'].disabled) return;
    const minutes = Number(ui['export-duration'].value);
    if (!exportMinutes.includes(minutes)) return;
    exportController = new AbortController();
    const { signal } = exportController;
    refreshExportButton();
    const status = ui['export-status'];
    const link = ui['export-download'];
    status.textContent = 'Rendering WAV…';
    let writer;
    let runner;
    let capture;
    try {
      capture = audioExport.createCapture();
      const photonic = isPhotonic();
      const filename = `${photonic ? 'photonic' : 'rydberg'}-${minutes}min.wav`;
      const autonomous = !photonic && isAutonomous();
      const measurementMode = ui['measurement-mode'].value;
      const { pitches, photons, feedback } = selectedPhotonicPreset();
      const distinguishable = ui['photonic-distinguishable'].checked;
      const take = {
        sequence: phrase, layout: physics.layout, components: physics.components, photonic, autonomous, pitches, feedback: photonic && feedback,
        distinguishable, seconds: minutes * 60, rate: selectedTempo(),
        passDuration: photonic ? photonics.beatCount * photonics.beatSeconds : phrase.seconds + phrase.endingDuration,
        strength: autonomous ? 0 : selectedStrength(),
        chain: !photonic && (autonomous || measurementMode === 'chain'),
        carry: !photonic && !autonomous && measurementMode === 'weak' && ui.carry.checked,
        initialMask: autonomous ? autonomousInitialMask : 0,
        flipPoint: autonomous ? null : selectedFlip(), dephased: ui.dephase.checked,
        settings: noteSettings(), output: outputSettings(),
        sustain: !photonic && ui.articulation.value === 'sustain',
      };
      if (photonic) {
        if (feedback) take.transfer = photonics.neighborTransfer(pitches.length, number('photonic-mixing') / 100);
        else take.distribution = currentPhotonicDistribution(pitches, photons, distinguishable);
      }
      const waveform = exportWaveform(take.output);
      if (typeof globalThis.showSaveFilePicker === 'function') {
        let handle;
        try {
          handle = await globalThis.showSaveFilePicker({
            suggestedName: filename, types: [{ description: 'WAV audio', accept: { 'audio/wav': ['.wav'] } }],
          });
        } catch (error) {
          if (error.name === 'AbortError') exportController.abort(error);
          // Embedded or local contexts can expose the picker without permission to open it.
          if (error.name !== 'SecurityError') throw error;
        }
        signal.throwIfAborted();
        writer = await handle?.createWritable();
      }
      if (!link.hidden) {
        URL.revokeObjectURL(link.href);
        link.removeAttribute('href');
        link.hidden = true;
      }
      signal.throwIfAborted();
      if (!photonic && typeof Worker === 'function') {
        runner = createCycleRunner(take.layout, take.components);
        signal.addEventListener('abort', () => runner.close(), { once: true });
        take.runner = runner;
      }
      let lastPercent = 0;
      const blob = await audioExport.renderWave({ ...take, slots: exportSlots(take), waveform, signal, writer, capture }, fraction => {
        const percent = Math.floor(fraction * 100);
        if (percent === lastPercent) return;
        lastPercent = percent;
        status.textContent = percent === 100 ? 'Finishing WAV…' : `Rendering WAV… ${percent}%`;
      });
      signal.throwIfAborted();
      if (writer) {
        await writer.close();
        writer = undefined;
        status.textContent = 'WAV saved.';
      } else {
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        link.textContent = `Download ${minutes} min WAV`;
        link.hidden = false;
        status.textContent = 'WAV ready.';
        link.click();
      }
    } catch {
      await writer?.abort().catch(() => {});
      status.textContent = signal.aborted
        ? 'WAV export canceled.' : 'WAV export failed. Try again or choose a shorter duration.';
    } finally {
      runner?.close();
      await capture?.close();
      exportController = undefined;
      refreshExportButton();
    }
  }

  async function play(live) {
    finishDrag();
    closeEndingPreview();
    const photonic = isPhotonic();
    const autonomous = !photonic && isAutonomous();
    if ((autonomous || photonic) && live) return;
    const wasPlaying = run?.live === live;
    stop();
    if (wasPlaying || ui.play.disabled || !photonic && (!phrase.pitches.length || !physics.components)) return;
    const take = {
      live,
      autonomous,
      photonic,
      flipPoint: autonomous || live ? null : selectedFlip(),
      dephased: ui.dephase.checked,
      strength: autonomous ? 0 : selectedStrength(),
      chain: autonomous || ui['measurement-mode'].value === 'chain',
      carry: !autonomous && ui['measurement-mode'].value === 'weak' && ui.carry.checked,
      initialMask: 0,
      initialStates: null,
      pass: 1,
      duration: photonic ? photonics.beatCount * photonics.beatSeconds : phrase.seconds + phrase.endingDuration,
      rate: selectedTempo(),
      anchorSource: 0,
      next: 0,
      scheduled: [],
      playedThrough: -Infinity,
      retimedSound: new Map(),
    };
    run = take;
    showError('');
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!audio) {
        const context = audio = new Context();
        context.addEventListener?.('statechange', () => {
          if (audio !== context || context.state === 'running') return;
          if (run && Number.isFinite(run.anchorAudio)) {
            stop();
            showError('Playback was interrupted. Press Play to start again.');
          }
          if (context.state === 'closed') audio = undefined;
        });
      }
      await audio.resume();
      if (run !== take) return;
      take.effects = synthesis.createOutput(audio, outputSettings());
      take.bellNotes = createBellNotes();
      take.retrigger = synthesis.createRetrigger(audio, take.effects, take.bellNotes.onset);
      if (!photonic) {
        ui.articulation.disabled = true;
        if (ui.articulation.value === 'sustain') {
          take.sustain = synthesis.createSustain(audio, take.effects.input, take.effects, take.bellNotes.onset);
        }
      }
      ui[live ? 'live' : 'play'].textContent = 'Stop';
      if (photonic) {
        ui['photonic-preset'].disabled = ui['photonic-phase'].disabled = ui['photonic-mixing'].disabled = ui['photonic-distinguishable'].disabled = true;
        const { pitches, photons, feedback } = selectedPhotonicPreset();
        take.pitches = pitches;
        take.feedback = feedback;
        take.distinguishable = ui['photonic-distinguishable'].checked;
        if (feedback) {
          clearFeedbackGrid();
          take.transfer = photonics.neighborTransfer(pitches.length, Number(ui['photonic-mixing'].value) / 100);
          take.photonicInput = photonics.startingInput(Math.random());
          ui['photonic-feedback-input'].textContent = `Starting input · ${feedbackChord(take.photonicInput, pitches)}`;
          ui['photonic-status'].textContent = 'Starting the chain…';
          take.feedbackThrough = -1;
          take.feedbackBars = new Map();
          take.lastFeedbackBar = ui.loop.checked ? Infinity : 0;
        } else {
          take.distribution = currentPhotonicDistribution(pitches, photons, take.distinguishable);
          preparePhotonicPass(take);
          drawPhotonicGrid(take.photonicShot, take.pass);
          take.shownPass = take.pass;
        }
      } else {
        ui.carry.disabled = ui['tail-strength'].disabled = ui.evolution.disabled = ui.flip.disabled = ui.dephase.disabled = ui['measurement-mode'].disabled = ui.strength.disabled = true;
        ui['flip-now'].disabled = !live;
        ui['evolution-duration'].disabled = ui['initial-configuration'].disabled = ui['global-detuning'].disabled = true;
        ui['control-coupling'].disabled = true;
        preparePass(take, autonomous ? autonomousInitialMask : 0);
        // Large registers precompute the next cycle during playback.
        if ((autonomous && physics.states >= 128)
            || (!autonomous && typeof Worker === 'function')) {
          take.runner = createCycleRunner(physics.layout, physics.components);
          take.cycle = await take.runner.compute(cycleRequest(take, take.sampleSeed, take.initialMask, null, take.flipPoint));
          if (run !== take) return;
          if (!live && (autonomous || ui.loop.checked)) prefetchCycle(take, take.pass + 1);
        } else if (autonomous) trajectoryForTake(take);
        drawTakeEnding(take);
      }
      if (audio.state && audio.state !== 'running') {
        stop();
        showError('Playback was interrupted. Press Play to start again.');
        return;
      }
      take.rate = selectedTempo();
      take.anchorAudio = audio.currentTime + .12;
      configureWaveform(take, take.anchorAudio);
      schedule(take);
      take.timer = setInterval(() => {
        try { schedule(take); }
        catch { playbackFailure(take); }
      }, 22);
      if (!document.hidden) animate(take);
    } catch {
      playbackFailure(take);
    }
  }

  async function flipNow() {
    const take = run;
    if (!take?.live || take.flipPoint !== null || !Number.isFinite(take.anchorAudio)) return;
    const now = audio.currentTime;
    if (sourceAt(take, now) >= phrase.seconds) return;
    take.flipPoint = clamp(sourceAt(take, now) / phrase.seconds, 0, 1);
    take.stateSnapshots = [];
    ui.flip.value = Math.round(take.flipPoint * 1000);
    ui['flip-now'].disabled = true;
    discardFutureSlots(take, now);
    if (take.runner) {
      take.pendingFlip = true;
      take.future = null;
      markPhase(take.flipPoint);
      try {
        take.cycle = await take.runner.compute(cycleRequest(take, take.sampleSeed, take.initialMask,
          take.initialStates, take.flipPoint));
      } catch {
        playbackFailure(take);
        return;
      }
      if (run !== take) return;
      take.pendingFlip = false;
      if (ui.loop.checked) prefetchCycle(take, take.pass + 1);
    }
    schedule(take);
    drawTakeEnding(take);
    save();
  }

  ui.file.addEventListener('change', async () => {
    const file = ui.file.files[0];
    if (!file) return;
    const request = nextFileRequest();
    stop();
    showError('');
    try {
      if (file.size > midiLimits.bytes) throw new Error('Choose a MIDI file under 16 MB.');
      const buffer = await file.arrayBuffer();
      if (request !== fileRequest) return;
      const target = await parseImportedMidi(buffer);
      if (request === fileRequest) {
        const uploaded = { ...target, fileName: file.name, fileSize: file.size };
        const settings = pendingMidiSettings && matchesMidi(uploaded, pendingMidiSettings) ? pendingMidiSettings : undefined;
        setSong(uploaded, settings);
        if (settings) {
          pendingMidiSettings = undefined;
          ui['settings-status'].textContent = 'MIDI layout restored.';
        }
      }
    } catch (error) {
      if (request !== fileRequest) return;
      showError(error.message || 'The MIDI file could not be opened.');
      ui.file.value = '';
    }
  });
  ui.demo.addEventListener('click', () => {
    nextFileRequest();
    ui.file.value = '';
    showError('');
    if (song === demo) demoSetup = freshSetup();
    setSong(demo);
    save();
  });
  ui.example.addEventListener('change', reflectExample);
  ui['load-example'].addEventListener('click', loadExample);
  ui.surprise.addEventListener('click', () => {
    const current = clips.findIndex(clip => clip.id === ui.example.value);
    const offset = 1 + Math.floor(Math.random() * (clips.length - 1));
    ui.example.value = clips[(Math.max(0, current) + offset) % clips.length].id;
    reflectExample();
    loadExample();
  });
  ui['add-atom'].addEventListener('click', () => {
    const pitch = Number(ui.pitch.value);
    if (!isPitch(pitch) || phrase.pitches.length >= maxAtoms || phrase.pitchIndexes.has(pitch)) return;
    setup.removed.delete(pitch);
    setup.added.add(pitch);
    if (isAutonomous()) ui['initial-configuration'].value = '';
    selected = pitch;
    showPhrase();
    save();
  });
  ui['remove-atom'].addEventListener('click', () => {
    if (selected === undefined) return;
    setup.added.delete(selected);
    setup.removed.add(selected);
    if (isAutonomous()) {
      setup.positions.delete(selected);
      ui['initial-configuration'].value = '';
    }
    selected = undefined;
    showPhrase();
    ui.pitch.focus();
    save();
  });
  ui.track.addEventListener('change', () => { ui.phrase.value = 1; showPhrase(); });
  ui.phrase.addEventListener('change', showPhrase);
  ui.flip.addEventListener('input', () => drawEnding());
  ui.flip.addEventListener('change', save);
  ui.loop.addEventListener('change', () => {
    const take = run;
    if (take?.feedback) {
      const now = audio.currentTime;
      const bar = Math.max(0, Math.floor(feedbackIndex(sourceAt(take, now)) / photonics.feedbackSteps));
      take.lastFeedbackBar = ui.loop.checked ? Infinity : bar;
      if (!ui.loop.checked) discardFutureSlots(take, now, (bar + 1) * photonics.feedbackSteps);
      schedule(take);
    }
    save();
  });
  ui.instrument.addEventListener('change', changeInstrument);
  ui['photonic-preset'].addEventListener('change', () => {
    stop();
    createPhotonicGrid();
    reflectPhotonicControls();
    save();
  });
  for (const key of ['photonic-phase', 'photonic-mixing']) ui[key].addEventListener('input', reflectPhotonicControls);
  for (const key of ['photonic-phase', 'photonic-mixing', 'photonic-distinguishable']) {
    ui[key].addEventListener('change', () => { reflectPhotonicControls(); save(); });
  }
  ui.carry.addEventListener('change', save);
  ui.dephase.addEventListener('change', () => { drawEnding(); save(); });
  ui.evolution.addEventListener('change', () => {
    if (isControlled() && !isAutonomous()) {
      ui.autonomous.checked = true;
      changePlayback();
    } else {
      stop();
      reflectEvolution();
      drawBoard();
      save();
    }
  });
  ui.autonomous.addEventListener('change', changePlayback);
  ui.experiment.addEventListener('change', loadExperiment);
  ui['evolution-duration'].addEventListener('input', validateAutonomous);
  ui['evolution-duration'].addEventListener('change', () => { stop(); drawBoard(); save(); });
  ui['initial-configuration'].addEventListener('input', () => {
    validateAutonomous();
    quantumView.reset(phrase.pitches, true, autonomousInitialMask, true, isControlled());
  });
  ui['initial-configuration'].addEventListener('change', () => { validateAutonomous(); save(); });
  ui['tail-strength'].addEventListener('input', () => { reflectEvolution(); drawBoard(); });
  ui['tail-strength'].addEventListener('change', save);
  ui['global-detuning'].addEventListener('input', reflectEvolution);
  ui['global-detuning'].addEventListener('change', () => { stop(); reflectEvolution(); drawBoard(); save(); });
  ui['control-coupling'].addEventListener('input', reflectEvolution);
  ui['control-coupling'].addEventListener('change', () => { stop(); reflectEvolution(); drawBoard(); save(); });
  ui['measurement-mode'].addEventListener('change', () => {
    stop();
    previewInitialMask = 0;
    previewInitialStates = null;
    if (ui['measurement-mode'].value === 'chain') ui.loop.checked = true;
    reflectMeasurementControls();
    quantumView.reset(phrase.pitches, ui['measurement-mode'].value === 'chain');
    drawEnding();
    save();
  });
  ui.strength.addEventListener('input', () => { reflectMeasurementControls(); drawEnding(); });
  ui.strength.addEventListener('change', save);
  for (const name of ['gate', 'release', 'volume', 'tempo', ...Object.keys(synthesisRanges)]) {
    ui[name].addEventListener('input', () => {
      if (name === 'waveform') {
        manualWaveform = Number(ui.waveform.value);
        run?.effects?.waveformMix.set(manualWaveform);
        showWaveform(manualWaveform);
      }
      if (name === 'ring-levels' || Object.hasOwn(ringRanges, name)) {
        if (name === 'ring-levels') fillRingAmplitudes(Number(ui[name].value));
        reflectRingState();
        if (selectedRingSpectrum()) run?.effects?.waveformMix.set(manualWaveform, ringSpectrum);
      }
      if (name === 'probe-strength' && run?.weakPair) {
        advanceWeakPair(run);
        run.probeStrength = Number(ui[name].value) / 100;
      }
      reflectMusicalControls();
      run?.effects?.update(outputSettings());
      if (name === 'tempo') changeTempo();
      if (['gate', 'attack', 'decay', 'sustain-level', 'release', 'filter-attack', 'filter-decay', 'filter-sustain', 'filter-release', 'fm', 'ring'].includes(name) && run?.feedback) {
        run.retimedSound.clear();
        discardFutureSlots(run, audio.currentTime);
        schedule(run);
      }
    });
    ui[name].addEventListener('change', save);
  }
  for (const name of Object.keys(synthesisChoices)) {
    ui[name].addEventListener('change', () => {
      if (name === 'ring-tuning') {
        reflectRingState();
        if (selectedRingSpectrum()) run?.effects?.waveformMix.set(manualWaveform, ringSpectrum);
      }
      reflectMusicalControls();
      run?.effects?.update(outputSettings());
      if (name === 'waveform-mode' || name === 'bell-preparation') configureWaveform(run, audio?.currentTime);
      save();
    });
  }
  ui.play.addEventListener('click', () => play(false));
  document.addEventListener?.('visibilitychange', () => {
    if (!run || !Number.isFinite(run.anchorAudio)) return;
    cancelAnimationFrame(run.frame);
    if (!document.hidden) animate(run);
  });
  window.addEventListener('pagehide', () => {
    nextFileRequest();
    settingsRequest++;
    exportController?.abort();
    stop();
    closeEndingPreview();
  });
  ui.live.addEventListener('click', () => play(true));
  ui['flip-now'].addEventListener('click', flipNow);
  ui['export-duration'].replaceChildren(...exportMinutes.map(minutes => new Option(`${minutes} min · ${exportSize(minutes)}`, minutes)));
  ui['export-size-note'].textContent = `One minute of WAV audio uses about ${exportSize(1)} of storage.`;
  ui['export-wav'].addEventListener('click', exportMusic);
  ui['cancel-export'].addEventListener('click', () => exportController?.abort());
  ui['import-settings'].addEventListener('click', () => ui['settings-file'].click());
  ui['settings-file'].addEventListener('change', importSettings);
  ui['export-settings'].addEventListener('click', exportSettings);
  if (!canExport) ui['export-status'].textContent = 'WAV export is unavailable in this browser.';
  ui.example.replaceChildren(...clips.map(clip => new Option(clip.title, clip.id)));
  reflectExample();
  restore();
})();
