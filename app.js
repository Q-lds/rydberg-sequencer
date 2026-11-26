(() => {
  const { evolutions, gridPoints, distance, blockade, interactionPairs, buildPhysics, readout, restChance,
    boardMask, freshReadout, weakReadouts, rydbergLayoutIssue, maxControlledAtoms } = globalThis.RydbergPhysics;
  const { clock, experiments, configurationMask } = globalThis.RydbergExperiments;
  const { randomFor, createCycleRunner } = globalThis.RydbergAutonomous;
  const { clips, encodeMidi } = globalThis.RydbergExamples;
  const root = document.getElementById('rydberg-music-game');
  const ui = Object.fromEntries([...root.querySelectorAll('[data-ui]')].map(element => [element.dataset.ui, element]));
  const names = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const noteName = pitch => names[pitch % 12] + (Math.floor(pitch / 12) - 1);
  const quantumView = globalThis.RydbergQuantumView.createQuantumView(ui, noteName);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const phraseBeats = 8;
  const maxFileSize = 16 * 1024 * 1024;
  const maxAtoms = 24;
  const { samplesPerCycle, sampleSeconds } = clock;
  const autonomousPitches = [48, 55, 60, 62, 64, 67, 69, 71];
  const demoNotes = [[48, 60, 64], [55, 60, 64, 67], [55, 62, 67, 71], [55, 60, 64, 69], [48, 60, 67], [55, 64, 67, 71], [48, 60, 64, 69], [55, 62, 67, 71]]
    .flatMap((chord, beat) => chord.map(pitch => ({ pitch, velocity: pitch < 60 ? 72 : 95, start: beat * 480, end: (beat + 1) * 480 })));
  const demo = { division: 480, tracks: [{ name: 'Demo phrase', notes: demoNotes, end: 3840 }], tempos: [{ tick: 0, tempo: 430000 }] };
  const freshSetup = () => ({ positions: new Map(), added: new Set(), removed: new Set() });
  const isPitch = pitch => Number.isInteger(pitch) && pitch >= 0 && pitch <= 127;
  let song = demo;
  let phrase;
  let demoSetup = freshSetup();
  let midiSetup = demoSetup;
  const autonomousSetup = { positions: new Map(), added: new Set(autonomousPitches), removed: new Set() };
  let setup = demoSetup;
  let selected;
  let atoms = [];
  let beats = [];
  let marker;
  let physics;
  let weakPreview;
  let drag;
  let audio;
  let run;
  let fileRequest = 0;
  let passSequence = 0;
  let previewSeed = 0;
  let previewInitialMask = 0;
  let previewInitialStates = null;
  let autonomousInitialMask = 0;

  function parseMidi(buffer) {
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const textDecoder = new TextDecoder();
    const tag = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const invalid = () => new Error('This MIDI file is incomplete or has invalid event data.');
    if (bytes.length < 14 || tag(0) !== 'MThd') throw new Error('Choose a Standard MIDI file (.mid or .midi).');
    const headerSize = view.getUint32(4);
    const format = view.getUint16(8);
    const trackCount = view.getUint16(10);
    const division = view.getUint16(12);
    if (headerSize < 6 || headerSize + 8 > bytes.length || trackCount === 0) throw invalid();
    if (format > 1 || !division || division & 0x8000) throw new Error('Choose a beat-based MIDI file in format 0 or 1.');
    const tempos = [{ tick: 0, tempo: 500000 }];
    const tracks = [];
    let offset = 8 + headerSize;
    let seenTracks = 0;

    while (seenTracks < trackCount) {
      if (offset + 8 > bytes.length) throw invalid();
      const chunk = tag(offset);
      let cursor = offset + 8;
      const end = cursor + view.getUint32(offset + 4);
      if (end > bytes.length) throw invalid();
      offset = end;
      if (chunk !== 'MTrk') continue;
      seenTracks++;
      let name = '';
      let tick = 0;
      let running = 0;
      const notes = [];
      const held = new Map();
      const pedal = Array(16).fill(false);
      const sustained = Array.from({ length: 16 }, () => []);
      const byte = () => {
        if (cursor >= end) throw invalid();
        return bytes[cursor++];
      };
      const dataByte = () => {
        const value = byte();
        if (value >= 128) throw invalid();
        return value;
      };
      const variable = () => {
        let value = 0;
        for (let group = 0; group < 4; group++) {
          const part = byte();
          value = value * 128 + (part & 127);
          if (part < 128) return value;
        }
        throw invalid();
      };
      const closeNotes = (openNotes, at) => {
        for (const note of openNotes) {
          if (at > note.start) notes.push({ ...note, end: at });
        }
      };

      while (cursor < end) {
        tick += variable();
        if (!Number.isSafeInteger(tick)) throw invalid();
        let status = bytes[cursor];
        if (status < 128) {
          if (!running) throw invalid();
          status = running;
        } else {
          byte();
        }
        if (status >= 240) {
          running = 0;
          if (![240, 247, 255].includes(status)) throw invalid();
          const meta = status === 255 ? byte() : -1;
          const length = variable();
          if (cursor + length > end) throw invalid();
          if (meta === 0x2f) break;
          if (meta === 3 && !name) name = textDecoder.decode(bytes.subarray(cursor, cursor + Math.min(length, 160))).replace(/[\u0000-\u001f\u007f]/g, '').trim();
          if (meta === 0x51 && length === 3) {
            const tempo = (bytes[cursor] << 16) + (bytes[cursor + 1] << 8) + bytes[cursor + 2];
            if (tempo > 0) tempos.push({ tick, tempo });
          }
          cursor += length;
          continue;
        }
        running = status;
        const command = status >> 4;
        const channel = status & 15;
        const first = dataByte();
        const second = command === 12 || command === 13 ? 0 : dataByte();
        if (channel === 9) continue;
        const key = channel * 128 + first;
        if (command === 9 && second > 0) {
          const queue = held.get(key) || [];
          queue.push({ pitch: first, velocity: second, start: tick });
          held.set(key, queue);
        } else if (command === 8 || command === 9) {
          const queue = held.get(key);
          const note = queue?.shift();
          if (!queue?.length) held.delete(key);
          if (!note) continue;
          if (pedal[channel]) sustained[channel].push(note);
          else closeNotes([note], tick);
        } else if (command === 11 && first === 64) {
          pedal[channel] = second >= 64;
          if (!pedal[channel]) {
            closeNotes(sustained[channel], tick);
            sustained[channel].length = 0;
          }
        }
      }
      for (const queue of held.values()) closeNotes(queue, tick);
      for (const queue of sustained) closeNotes(queue, tick);
      if (!notes.length) continue;
      notes.sort((left, right) => left.start - right.start || left.pitch - right.pitch);
      tracks.push({ name: name || `Track ${seenTracks}`, notes, end: notes.reduce((last, note) => Math.max(last, note.end), 0) });
    }
    if (!tracks.length) throw new Error('This file has no playable melodic MIDI notes.');
    return { tracks, tempos, division };
  }

  function tempoClock(tempos, division) {
    const segments = [];
    let previous = { tick: 0, tempo: 500000, seconds: 0 };
    for (const change of [...tempos].sort((a, b) => a.tick - b.tick)) {
      previous = { ...change, seconds: previous.seconds + ((change.tick - previous.tick) * previous.tempo) / (division * 1e6) };
      segments.push(previous);
    }
    return tick => {
      let low = 0;
      let high = segments.length;
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (segments[middle].tick <= tick) low = middle;
        else high = middle;
      }
      const segment = segments[low];
      return segment.seconds + ((tick - segment.tick) * segment.tempo) / (division * 1e6);
    };
  }

  function makePhrase({ division, tempos }, track, number, { added, removed }) {
    const start = (number - 1) * phraseBeats * division;
    const end = Math.min(start + phraseBeats * division, track.end);
    const clock = tempoClock(tempos, division);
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
    for (let tick = start; tick < end; tick += division / 2) {
      const until = Math.min(end, tick + division / 2);
      const time = clock(tick) - startTime;
      const endsAt = clock(until) - startTime;
      const voices = activeNotes.filter(note => note.start < until && note.end > tick).map(note => {
        const onset = clock(Math.max(note.start, tick)) - startTime;
        const off = clock(Math.min(note.end, until)) - startTime;
        return { pitch: note.pitch, velocity: note.velocity, time: onset, duration: off - onset };
      });
      for (const pitch of extraPitches) voices.push({ pitch, velocity: 65, time, duration: endsAt - time });
      slots.push({ time, voices, beat: Math.floor((tick - start) / division) });
    }
    const endingDuration = clamp(clock(end + division) - clock(end), .24, .9);
    const ending = { time: seconds, voices: pitches.map(pitch => ({ pitch, velocity: 84, time: seconds, duration: endingDuration })) };
    slots.push(ending);
    const overflow = Math.max(0, sourcePitches.length - maxAtoms);
    return { pitches, pitchIndexes, overflow, slots, seconds, number, endingDuration };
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

  function arrayReadout(time, flipPoint, dephased, shot, sampleSeed = previewSeed) {
    return physics.components.reduce((array, { sites, model }) => {
      const salt = sites[0] * 97;
      const mask = readout(model, time, flipPoint, dephased,
        randomFor(shot + salt, phrase.number, sampleSeed), randomFor(shot + salt, -phrase.number, sampleSeed));
      return array | boardMask(sites, mask);
    }, 0);
  }

  function freshSeed() {
    return (Math.floor(Math.random() * 4294967296) ^ Math.imul(++passSequence, 0x9e3779b9)) >>> 0;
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

  function reflectPlayback() {
    const autonomous = isAutonomous();
    ui['autonomous-controls'].hidden = !autonomous;
    for (const key of ['midi-panel', 'loop-toggle', 'demo', 'phase-controls', 'flip-value', 'flip-help', 'timeline', 'timeline-labels',
      'readout-controls', 'dephase-control', 'ending-panel', 'live', 'flip-now']) ui[key].hidden = autonomous;
    reflectMeasurementControls();
    ui['transport-heading'].textContent = autonomous ? 'Playback' : 'Phase flip';
    ui.play.textContent = autonomous ? 'Play' : 'Play phrase';
    ui['autonomous-error'].textContent = '';
    ui['autonomous-error'].hidden = true;
    reflectMusicalControls();
  }

  function changePlayback() {
    stop();
    if (isAutonomous()) {
      fileRequest++;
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
    ui.play.disabled = !!error || !physics.components || !phrase.pitches.length;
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

  function reflectMusicalControls() {
    ui['tempo-value'].textContent = `${selectedTempo()}×`;
    ui.tempo.setAttribute('aria-valuetext', `${selectedTempo()} times the ${isAutonomous() ? 'base sample rate' : 'original MIDI tempo'}`);
    ui['gate-value'].textContent = `${ui.gate.value}%`;
    ui['release-value'].textContent = `${ui.release.value} ms`;
    ui['volume-value'].textContent = Number(ui.volume.value) === 0 ? 'Muted' : `${ui.volume.value}%`;
    ui.gate.setAttribute('aria-valuetext', `${ui.gate.value} percent note length`);
    ui.release.setAttribute('aria-valuetext', `${ui.release.value} milliseconds`);
    ui.volume.setAttribute('aria-valuetext', ui['volume-value'].textContent);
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
    fileRequest++;
    ui.file.value = '';
    showError('');
    // Use the same MIDI parser as uploaded files, without needing a network
    // request when this app is opened directly from the filesystem.
    setSong({ ...parseMidi(encodeMidi(example).buffer), fileName: example.title });
  }

  function reflectEvolution() {
    const evolution = evolutions[ui.evolution.value];
    const fullRydberg = ui.evolution.value === 'rydberg';
    ui['evolution-help'].textContent = evolution.description;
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
    const result = weakReadouts(physics.components, phrase.times ?? phrase.slots.map(slot => slot.time / phrase.seconds), {
      flipPoint,
      strength,
      initialMask,
      initialStates,
      measureEnding,
      captureState: true,
      chordDraw: (shot, site) => randomFor(shot + site * 97, phrase.number, sampleSeed),
      // Playback draws share their seed with Fresh shots. The probes use a separate sequence.
      probeDraw: (shot, site) => randomFor(shot * maxAtoms + site, -phrase.number, sampleSeed),
    });
    weakPreview = { phrase, physics, flipPoint, strength, sampleSeed, initialMask, initialStates, measureEnding, result };
    return result;
  }

  function trajectoryForTake(take) {
    return take.cycle ?? trajectoryFor(take.flipPoint, take.strength, take.sampleSeed, take.initialMask, take.initialStates, !take.chain);
  }

  function prefetchCycle(take, pass, skip = 0) {
    const future = { pass, seed: freshSeed(), initialStates: take.cycle.finalStates, result: null };
    take.future = future;
    take.runner.compute({ times: phrase.times, seed: future.seed, initialMask: 0,
      initialStates: future.initialStates, skip }).then(result => { future.result = result; })
      .catch(() => playbackFailure(take));
  }

  function reflectMeasurementControls() {
    const weak = selectedStrength() !== null;
    const chain = ui['measurement-mode'].value === 'chain';
    ui['strength-controls'].hidden = isAutonomous() || !weak;
    ui.carry.parentElement.hidden = chain;
    ui['chain-help'].hidden = !chain;
    ui.dephase.parentElement.hidden = weak;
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

  function drawEnding(flipPoint = selectedFlip(), dephased = ui.dephase.checked, strength = selectedStrength(),
      sampleSeed = previewSeed, initialMask = previewInitialMask, initialStates = previewInitialStates,
      measureEnding = ui['measurement-mode'].value !== 'chain') {
    if (isAutonomous()) return;
    markPhase(flipPoint);
    if (!phrase.pitches.length || !physics.components) {
      ui.ending.textContent = phrase.pitches.length ? 'Ending unavailable for this layout' : 'No active notes in this phrase';
      ui.rest.textContent = '';
      return;
    }
    const last = phrase.slots.length - 1;
    const trajectory = strength === null ? null : trajectoryFor(flipPoint, strength, sampleSeed, initialMask, initialStates, measureEnding);
    const mask = trajectory ? trajectory.masks[last] : arrayReadout(1, flipPoint, dephased, last, sampleSeed);
    const pitches = phrase.pitches.filter((_, index) => mask & (1 << index)).map(noteName);
    const label = measureEnding ? 'Ending' : 'Boundary sample';
    ui.ending.textContent = pitches.length ? `${label} · ${pitches.join(' + ')}` : `${label} · Rest`;
    const rest = trajectory ? trajectory.rest
      : physics.components.reduce((joint, { model }) => joint * restChance(model, flipPoint, dephased), 1);
    // Tail effects can be subtle: retain two decimal places so a near-perfect
    // echo is distinguishable from the exact zero-strength return.
    const digits = evolutions[ui.evolution.value].interactions || ui.evolution.value === 'rydberg' ? 2 : 0;
    const percentage = Number((clamp(rest, 0, 1) * 100).toFixed(digits));
    ui.rest.textContent = `${percentage}% chance of a rest${trajectory ? ' on this trajectory' : ''}`;
  }

  function drawTakeEnding(take, flipPoint = take.flipPoint) {
    drawEnding(flipPoint, take.dephased, take.strength, take.sampleSeed, take.initialMask, take.initialStates, !take.chain);
  }

  function drawBoard() {
    const points = phrase.pitches.map(pitch => setup.positions.get(pitch));
    const graph = blockade(points);
    const evolution = ui.evolution.value;
    const activeBonds = evolutions[evolution].blockade ? graph.bonds : [];
    const longRange = !!evolutions[evolution].interactions;
    const fullRydberg = evolution === 'rydberg';
    const controlled = isControlled();
    const tails = longRange ? interactionPairs(points, selectedTailStrength()) : [];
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
    if (physics?.key === graphKey) {
      validateAutonomous();
      return;
    }
    previewInitialMask = 0;
    previewInitialStates = null;
    ui['pass-status'].hidden = true;
    const options = { positions: points, tailStrength: selectedTailStrength(), omegaT, detuning, controlCoupling };
    const layout = { blocked: graph.blocked, evolution, options };
    physics = { key: graphKey, bonds: activeBonds, layout, components: buildPhysics(graph.blocked, evolution, options) };
    const pairs = activeBonds.map(([a, b]) => `${noteName(phrase.pitches[a])} with ${noteName(phrase.pitches[b])}`);
    const total = pairs.length;
    ui.bonds.textContent = fullRydberg ? 'Finite interactions between every pair · all configurations allowed'
      : !evolutions[evolution].blockade ? 'Blockade off · atoms evolve independently'
      : longRange ? `${total} blocked pairs · ${tails.length} long-range pairs · dashed links show interaction tails`
      : total ? `${total} blocked ${total === 1 ? 'pair' : 'pairs'} · linked notes cannot sound together` : 'No blocked pairs';
    ui.bonds.setAttribute('aria-label', total ? `${ui.bonds.textContent}. ${pairs.join(', ')}.` : ui.bonds.textContent);
    const limited = !physics.components;
    ui.play.disabled = ui.live.disabled = limited || !phrase.pitches.length;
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

  function moveAtom(pitch, x, y) {
    const point = { x: clamp(x, 8, 92), y: clamp(y, 11, 89) };
    if (phrase.pitches.some(other => other !== pitch && distance(point, setup.positions.get(other)) < 7)) return;
    setup.positions.set(pitch, point);
    drawBoard();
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
      moveAtom(pitch, point.x + 100 * (event.clientX - x) / board.width, point.y + 100 * (event.clientY - y) / board.height);
    });
    const release = event => {
      if (drag?.id !== event.pointerId) return;
      drag = undefined;
      save();
    };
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
    ui.source.textContent = song === demo ? 'Source · Demo phrase · 8 beats'
      : `Source · ${song.fileName} · phrase ${number}/${count}${limitedPitches}`;
    drawBoard();
  }

  function setSong(target) {
    stop();
    song = target;
    midiSetup = target === demo ? demoSetup : freshSetup();
    selected = undefined;
    ui.track.replaceChildren(...song.tracks.map((track, index) => new Option(track.name, index)));
    ui.track.parentElement.hidden = song === demo || song.tracks.length === 1;
    ui.phrase.parentElement.hidden = song === demo;
    ui.demo.textContent = song === demo ? 'Reset demo' : 'Use demo';
    ui.phrase.value = 1;
    showPhrase();
  }

  function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem('rydberg-sequencer-v1'));
      ui.autonomous.checked = saved?.autonomous === true;
      if (Number.isFinite(saved?.omegaT) && saved.omegaT >= 1 && saved.omegaT <= 48) {
        ui['evolution-duration'].value = saved.omegaT;
      }
      if (typeof saved?.initialConfiguration === 'string') ui['initial-configuration'].value = saved.initialConfiguration;
      if (Array.isArray(saved?.autonomousPitches)) {
        autonomousSetup.added = new Set(saved.autonomousPitches.filter(isPitch).slice(0, maxAtoms));
      }
      if (Number.isFinite(saved?.flip)) ui.flip.value = clamp(saved.flip, 0, 1000);
      ui.dephase.checked = saved?.dephase === true;
      ui.carry.checked = saved?.carry !== false;
      ui['measurement-mode'].value = ['fresh', 'weak', 'chain'].includes(saved?.measurementMode) ? saved.measurementMode : 'chain';
      ui.loop.checked = saved?.loop === true || (saved?.loop === undefined && ui['measurement-mode'].value === 'chain');
      ui.evolution.value = Object.hasOwn(evolutions, saved?.evolution) ? saved.evolution : 'resonant';
      if (Number.isFinite(saved?.strength)) ui.strength.value = clamp(saved.strength, 0, 100);
      if (Number.isFinite(saved?.tailStrength)) ui['tail-strength'].value = clamp(saved.tailStrength, 0, 300);
      if (Number.isFinite(saved?.globalDetuning)) ui['global-detuning'].value = clamp(saved.globalDetuning, -100, 200);
      if (Number.isFinite(saved?.controlCoupling)) ui['control-coupling'].value = clamp(saved.controlCoupling, 0, 8);
      if (Number.isFinite(saved?.gate)) ui.gate.value = clamp(saved.gate, 10, 200);
      if (Number.isFinite(saved?.release)) ui.release.value = clamp(saved.release, 0, 500);
      if (Number.isFinite(saved?.volume)) ui.volume.value = clamp(saved.volume, 0, 100);
      if (Number.isFinite(saved?.tempo)) ui.tempo.value = clamp(saved.tempo, 50, 200);
      if (Array.isArray(saved?.added)) demoSetup.added = new Set(saved.added.filter(isPitch).slice(0, maxAtoms));
      if (Array.isArray(saved?.removed)) demoSetup.removed = new Set(saved.removed.filter(isPitch));
      for (const [key, point] of Object.entries(saved?.positions || {})) {
        if (isPitch(+key) && Number.isFinite(point?.x) && Number.isFinite(point?.y)) {
          demoSetup.positions.set(+key, { x: clamp(point.x, 8, 92), y: clamp(point.y, 11, 89) });
        }
      }
      for (const [key, point] of Object.entries(saved?.autonomousPositions || {})) {
        if (autonomousSetup.added.has(+key) && Number.isFinite(point?.x) && Number.isFinite(point?.y)) {
          autonomousSetup.positions.set(+key, { x: clamp(point.x, 8, 92), y: clamp(point.y, 11, 89) });
        }
      }
    } catch {
      // The sequencer is also usable in browsers with storage disabled.
    }
    if (isControlled()) ui.autonomous.checked = true;
    reflectEvolution();
    reflectPlayback();
    setSong(demo);
  }

  function save() {
    try {
      localStorage.setItem('rydberg-sequencer-v1', JSON.stringify({
        autonomous: isAutonomous(), omegaT: Number(ui['evolution-duration'].value),
        initialConfiguration: ui['initial-configuration'].value,
        autonomousPitches: [...autonomousSetup.added],
        autonomousPositions: Object.fromEntries(autonomousSetup.positions),
        flip: Number(ui.flip.value), dephase: ui.dephase.checked, loop: ui.loop.checked,
        carry: ui.carry.checked,
        measurementMode: ui['measurement-mode'].value, strength: Number(ui.strength.value),
        evolution: ui.evolution.value,
        tailStrength: Number(ui['tail-strength'].value),
        globalDetuning: Number(ui['global-detuning'].value),
        controlCoupling: selectedCoupling(),
        gate: Number(ui.gate.value), release: Number(ui.release.value), volume: Number(ui.volume.value),
        tempo: Number(ui.tempo.value),
        positions: Object.fromEntries(demoSetup.positions), added: [...demoSetup.added], removed: [...demoSetup.removed],
      }));
    } catch {
      // Playback and MIDI loading do not require browser storage.
    }
  }

  function showError(message) {
    ui.error.textContent = message;
    ui.error.hidden = !message;
  }

  function synth(output, start, noteOff, end, { pitch, velocity }, count) {
    const oscillator = audio.createOscillator();
    const envelope = audio.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
    const duration = noteOff - start;
    const peak = .16 * (velocity / 127) / Math.sqrt(count);
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(peak, start + Math.min(.009, duration * .24));
    envelope.gain.setValueAtTime(peak * .62, start + duration * .55);
    if (end > noteOff) envelope.gain.setValueAtTime(peak * .62, noteOff);
    envelope.gain.linearRampToValueAtTime(0, end);
    oscillator.connect(envelope).connect(output);
    oscillator.start(start);
    oscillator.stop(end);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
    return () => {
      oscillator.stop(audio.currentTime);
      oscillator.disconnect();
      envelope.disconnect();
    };
  }

  function clearSound() {
    atoms.forEach(atom => atom.classList.remove('sounding'));
    beats.forEach(({ item }) => item.classList.remove('elapsed'));
  }

  function stop(complete = false) {
    if (!run) return;
    const ended = run;
    run = undefined;
    clearInterval(ended.timer);
    cancelAnimationFrame(ended.frame);
    ended.runner?.close();
    ended.output?.disconnect();
    ui.play.textContent = isAutonomous() ? 'Play' : 'Play phrase';
    ui.live.textContent = 'Play live';
    ui['flip-now'].disabled = true;
    ui['evolution-duration'].disabled = ui['initial-configuration'].disabled = ui['global-detuning'].disabled = false;
    ui['control-coupling'].disabled = false;
    ui.carry.disabled = ui['tail-strength'].disabled = ui.evolution.disabled = ui.flip.disabled = ui.dephase.disabled = ui['measurement-mode'].disabled = ui.strength.disabled = false;
    clearSound();
    quantumView.stop();
    if (!ended.autonomous && phrase && physics) {
      drawTakeEnding(ended, complete ? ended.flipPoint : selectedFlip());
    }
  }

  // Source time follows the MIDI tempo map; the anchor makes speed changes
  // continuous without restarting the pass or changing its quantum trajectory.
  const sourceAt = (take, time) => take.anchorSource + (time - take.anchorAudio) * take.rate;
  const audioAt = (take, time) => take.anchorAudio + (time - take.anchorSource) / take.rate;

  function discardFutureSlots(take, now) {
    const future = take.scheduled.findIndex(slot => slot.pass === take.pass && slot.time > now);
    if (future === -1) return;
    const queued = take.scheduled.splice(future);
    take.next = queued[0].index;
    for (const slot of queued) {
      for (const voice of slot.voices) voice.cancel();
      slot.bus.disconnect();
    }
  }

  function timedVoice(take, voice, now, gate, release) {
    const tick = audioAt(take, voice.time);
    const start = take.autonomous ? tick : Math.max(now + .003, tick);
    const noteOff = audioAt(take, voice.time + voice.duration * gate);
    if (noteOff - start <= .004) return null;
    return { ...voice, start, noteOff, end: noteOff + release, gate, release };
  }

  function changeTempo() {
    const take = run;
    if (!take || !Number.isFinite(take.anchorAudio) || take.rate === selectedTempo()) return;
    const now = audio.currentTime;
    const position = sourceAt(take, now);
    // Keep the initial audio lead-in fixed, even if the slider is moved before
    // the first readout. After that, anchor the new rate at the current position.
    if (position >= 0 || take.pass > 1 && take.autonomous) {
      take.anchorSource = position;
      take.anchorAudio = now;
    }
    take.rate = selectedTempo();
    discardFutureSlots(take, now);
    for (const slot of take.scheduled) {
      if (slot.pass !== take.pass) continue;
      slot.voices = slot.voices.flatMap(voice => {
        if (voice.start <= now) return [voice];
        voice.cancel();
        const updated = timedVoice(take, voice, now, voice.gate, voice.release);
        if (!updated) return [];
        updated.cancel = synth(slot.bus, updated.start, updated.noteOff, updated.end, updated, slot.voices.length);
        return [updated];
      });
      slot.end = slot.voices.reduce((end, voice) => Math.max(end, voice.end), slot.time);
    }
    schedule(take);
  }

  function showQuantumState(take, now) {
    const index = Math.min(take.autonomous ? samplesPerCycle - 1 : Infinity,
      phrase.slots.findLastIndex(slot => slot.time <= sourceAt(take, now)));
    if (index < 0) return;
    let frame;
    if (take.strength !== null) frame = trajectoryForTake(take).frames[index];
    else {
      if (!take.stateSnapshots[index]) take.stateSnapshots[index] = freshReadout(physics.components, phrase.slots[index].time / phrase.seconds, {
        flipPoint: take.flipPoint, dephased: take.dephased,
        chordDraw: site => randomFor(index + site * 97, phrase.number, take.sampleSeed),
        collapseDraw: site => randomFor(index + site * 97, -phrase.number, take.sampleSeed),
      });
      frame = take.stateSnapshots[index];
    }
    quantumView.observe(index, frame);
  }

  function schedule(take) {
    let now = audio.currentTime;
    showQuantumState(take, now);
    now = audio.currentTime;
    const endOfPass = audioAt(take, take.duration);
    if (now >= endOfPass || take.autonomous && take.next >= samplesPerCycle && endOfPass <= now + .065) {
      if (!take.autonomous && !ui.loop.checked) {
        const soundEnd = take.scheduled.reduce((end, slot) => Math.max(end, slot.end), endOfPass);
        if (now >= soundEnd) stop(true);
        return;
      }
      const previous = take.chain || take.carry ? trajectoryForTake(take) : null;
      const measuredEnding = take.carry ? previous.masks.at(-1) : 0;
      // Keep the repeat on the audio clock even when a timer runs late.
      const cycles = Math.max(1, Math.floor(sourceAt(take, now) / take.duration));
      let quantumEnding = take.chain ? previous.finalStates : null;
      let seed;
      if (take.runner) {
        const target = take.pass + cycles;
        if (!take.future.result) return;
        if (take.future.pass !== target) {
          prefetchCycle(take, target, cycles - 1);
          return;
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
      if (take.runner) prefetchCycle(take, take.pass + 1);
      else if (take.autonomous) trajectoryForTake(take);
      if (take.live) {
        take.flipPoint = null;
        ui['flip-now'].disabled = sourceAt(take, now) >= phrase.seconds;
      }
      drawTakeEnding(take);
      now = audio.currentTime;
    }
    // Keep sounding release tails connected across loop boundaries. Remove
    // completed buses so even indefinitely looping playback stays bounded.
    take.scheduled = take.scheduled.filter(slot => {
      if (slot.end > now) return true;
      slot.bus.disconnect();
      return false;
    });
    const slots = phrase.slots;
    const limit = take.autonomous ? samplesPerCycle : slots.length;
    while (take.next < limit && audioAt(take, slots[take.next].time) <= now + .065) {
      const index = take.next++;
      const slot = slots[index];
      const time = audioAt(take, slot.time);
      // Past autonomous ticks are silent rather than bunched up or shifted.
      if (take.autonomous && time < audio.currentTime - 1e-8) continue;
      const mask = take.strength === null
        ? arrayReadout(slot.time / phrase.seconds, take.flipPoint, take.dephased, index, take.sampleSeed)
        : trajectoryForTake(take).masks[index];
      const voices = slot.voices.filter(voice => mask & (1 << phrase.pitchIndexes.get(voice.pitch)))
        .map(voice => timedVoice(take, voice, now, selectedGate(), selectedRelease())).filter(Boolean);
      const bus = audio.createGain();
      bus.connect(take.output);
      take.scheduled.push({ index, pass: take.pass, time, end: voices.reduce((end, voice) => Math.max(end, voice.end), time), voices, bus });
      for (const voice of voices) {
        voice.cancel = synth(bus, voice.start, voice.noteOff, voice.end, voice, voices.length);
      }
    }
    showQuantumState(take, audio.currentTime);
  }

  function animate(take) {
    if (run !== take) return;
    const elapsed = sourceAt(take, audio.currentTime);
    atoms.forEach((atom, index) => atom.classList.toggle('sounding', take.scheduled.some(slot => slot.voices.some(voice =>
      voice.pitch === phrase.pitches[index] && voice.start <= audio.currentTime && audio.currentTime < voice.end))));
    beats.forEach(({ item, time }) => item.classList.toggle('elapsed', time <= elapsed));
    if (take.live && elapsed >= phrase.seconds) ui['flip-now'].disabled = true;
    take.frame = requestAnimationFrame(() => animate(take));
  }

  function playbackFailure(take) {
    if (run !== take) return;
    stop();
    showError('Audio playback failed. Try pressing Play again.');
  }

  async function play(live) {
    const autonomous = isAutonomous();
    if (autonomous && live) return;
    const wasPlaying = run?.live === live;
    stop();
    if (wasPlaying || ui.play.disabled || !phrase.pitches.length || !physics.components) return;
    const take = {
      live,
      autonomous,
      flipPoint: autonomous || live ? null : selectedFlip(),
      dephased: ui.dephase.checked,
      strength: autonomous ? 0 : selectedStrength(),
      chain: autonomous || ui['measurement-mode'].value === 'chain',
      carry: !autonomous && ui['measurement-mode'].value === 'weak' && ui.carry.checked,
      initialMask: 0,
      initialStates: null,
      pass: 1,
      duration: phrase.seconds + phrase.endingDuration,
      rate: selectedTempo(),
      anchorSource: 0,
      next: 0,
      scheduled: [],
    };
    run = take;
    showError('');
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      audio ||= new Context();
      await audio.resume();
      if (run !== take) return;
      take.output = audio.createGain();
      take.output.gain.setValueAtTime(selectedVolume(), audio.currentTime);
      take.output.connect(audio.destination);
      ui[live ? 'live' : 'play'].textContent = 'Stop';
      ui.carry.disabled = ui['tail-strength'].disabled = ui.evolution.disabled = ui.flip.disabled = ui.dephase.disabled = ui['measurement-mode'].disabled = ui.strength.disabled = true;
      ui['flip-now'].disabled = !live;
      ui['evolution-duration'].disabled = ui['initial-configuration'].disabled = ui['global-detuning'].disabled = true;
      ui['control-coupling'].disabled = true;
      preparePass(take, autonomous ? autonomousInitialMask : 0);
      // Small registers fit well within the audio lookahead. Large ones precompute
      // the next cycle while the current cycle is still playing.
      if (autonomous && physics.components.reduce((size, { model }) => size + model.states.length, 0) >= 128) {
        take.runner = createCycleRunner(physics.layout, physics.components);
        take.cycle = await take.runner.compute({ times: phrase.times, seed: take.sampleSeed,
          initialMask: take.initialMask, initialStates: null, skip: 0 });
        if (run !== take) return;
        prefetchCycle(take, take.pass + 1);
      } else if (autonomous) trajectoryForTake(take);
      drawTakeEnding(take);
      take.rate = selectedTempo();
      take.anchorAudio = audio.currentTime + .12;
      schedule(take);
      take.timer = setInterval(() => {
        try { schedule(take); }
        catch { playbackFailure(take); }
      }, 22);
      animate(take);
    } catch {
      playbackFailure(take);
    }
  }

  function flipNow() {
    const take = run;
    if (!take?.live || take.flipPoint !== null || !Number.isFinite(take.anchorAudio)) return;
    const now = audio.currentTime;
    if (sourceAt(take, now) >= phrase.seconds) return;
    take.flipPoint = clamp(sourceAt(take, now) / phrase.seconds, 0, 1);
    take.stateSnapshots = [];
    ui.flip.value = Math.round(take.flipPoint * 1000);
    ui['flip-now'].disabled = true;
    discardFutureSlots(take, now);
    schedule(take);
    drawTakeEnding(take);
    save();
  }

  ui.file.addEventListener('change', async () => {
    const file = ui.file.files[0];
    if (!file) return;
    const request = ++fileRequest;
    stop();
    showError('');
    try {
      if (file.size > maxFileSize) throw new Error('Choose a MIDI file under 16 MB.');
      const buffer = await file.arrayBuffer();
      if (request !== fileRequest) return;
      setSong({ ...parseMidi(buffer), fileName: file.name });
    } catch (error) {
      if (request !== fileRequest) return;
      showError(error.message || 'The MIDI file could not be opened.');
      ui.file.value = '';
    }
  });
  ui.demo.addEventListener('click', () => {
    fileRequest++;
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
  ui.loop.addEventListener('change', save);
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
  for (const name of ['gate', 'release', 'volume', 'tempo']) {
    ui[name].addEventListener('input', () => {
      reflectMusicalControls();
      if (name === 'volume' && run?.output) run.output.gain.setTargetAtTime(selectedVolume(), audio.currentTime, .015);
      if (name === 'tempo') changeTempo();
    });
    ui[name].addEventListener('change', save);
  }
  ui.play.addEventListener('click', () => play(false));
  ui.live.addEventListener('click', () => play(true));
  ui['flip-now'].addEventListener('click', flipNow);
  ui.example.replaceChildren(...clips.map(clip => new Option(clip.title, clip.id)));
  reflectExample();
  restore();
})();
