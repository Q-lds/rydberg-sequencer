(() => {
  const cutoffMin = 80;
  const cutoffMax = 18000;
  const antiClick = .005;
  const smoothing = .015;
  const voiceLimit = 96;
  const waveforms = ['sine', 'triangle', 'square', 'sawtooth'];
  const blendWeight = (position, site) => Math.max(0, 1 - Math.abs(position / 100 - site));
  function ringSpectrum(amplitudes, phases, tuning = 'pitched') {
    const norm = amplitudes.reduce((sum, a) => sum + a * a, 0);
    const total = amplitudes.reduce((sum, a) => sum + a, 0);
    // Normalize the state and bound the centered density by its fully
    // constructive peak. This gain is independent of the relative phases.
    const denominator = Math.max(norm, total * total - norm);
    const size = (amplitudes.length - 1) ** 2 + 1;
    const real = new Float32Array(size), imag = new Float32Array(size);
    if (denominator > 0) {
      for (let k = 1; k < amplitudes.length; k++) {
        for (let j = 0; j < k; j++) {
          const gap = k * k - j * j;
          const phase = (phases[k] - phases[j]) * Math.PI / 180;
          const weight = 2 * amplitudes[k] * amplitudes[j] / denominator;
          // cos(phase - gap*t) = cos(phase)cos(gap*t) + sin(phase)sin(gap*t).
          real[gap] += weight * Math.cos(phase);
          imag[gap] += weight * Math.sin(phase);
        }
      }
    }
    if (tuning === 'literal') return { real, imag };
    let divisor = 0;
    let last = 0;
    for (let h = 1; h < size; h++) {
      if (!real[h] && !imag[h]) continue;
      last = h;
      let remainder = h;
      while (remainder) [divisor, remainder] = [remainder, divisor % remainder];
    }
    if (divisor <= 1) return { real, imag };
    const length = last / divisor + 1;
    return {
      real: Float32Array.from({ length }, (_, i) => real[i * divisor]),
      imag: Float32Array.from({ length }, (_, i) => imag[i * divisor]),
    };
  }

  function ringCycle({ real, imag }, samples) {
    return Array.from({ length: samples + 1 }, (_, i) => {
      const phase = 2 * Math.PI * i / samples;
      return real.reduce((value, cosine, h) =>
        value + cosine * Math.cos(h * phase) + imag[h] * Math.sin(h * phase), 0);
    });
  }

  // Eigenmodes of a four-site open chain with unit nearest-neighbour coupling.
  const walkModes = waveforms.map((_, k) => {
    const angle = (k + 1) * Math.PI / 5;
    return { energy: 2 * Math.cos(angle), vector: waveforms.map((_, j) => Math.sqrt(2 / 5) * Math.sin((j + 1) * angle)) };
  });

  function createWaveformWalk(position) {
    const left = Math.floor(position / 100);
    const fraction = position / 100 - left;
    // Prepare adjacent sites with the hand-set weights and a -π/2 relative phase.
    const modes = walkModes.map(({ energy, vector }) => ({ energy, vector,
      real: Math.sqrt(1 - fraction) * vector[left], imag: -Math.sqrt(fraction) * (vector[left + 1] ?? 0) }));
    return seconds => {
      const real = [0, 0, 0, 0], imag = [0, 0, 0, 0];
      for (const mode of modes) {
        const angle = mode.energy * seconds;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const re = mode.real * cos + mode.imag * sin;
        const im = mode.imag * cos - mode.real * sin;
        mode.vector.forEach((v, site) => { real[site] += v * re; imag[site] += v * im; });
      }
      const mean = real.reduce((sum, re, site) => sum + site * (re * re + imag[site] ** 2), 0);
      return Math.max(0, Math.min(300, 100 * mean));
    };
  }

  function createBellModulator(preparation) {
    // X/Z on A, and (X+Z)/√2 or (X−Z)/√2 on B. Angles are measured from Z.
    const anglesA = [Math.PI / 2, 0];
    const anglesB = [Math.PI / 4, 3 * Math.PI / 4];
    // Both preparations have <ZZ> = 1. Only |Φ+⟩ has the |00⟩⟨11| coherence
    // that gives <XX> = 1. Mixed-axis correlations and local means are zero.
    const coherence = preparation === 'entangled' ? 1 : 0;
    const correlations = anglesA.flatMap(a => anglesB.map(b =>
      Math.cos(a) * Math.cos(b) + coherence * Math.sin(a) * Math.sin(b)));
    const chsh = ([e00, e01, e10, e11]) => e00 + e01 + e10 - e11;
    const counts = [0, 0, 0, 0], products = [0, 0, 0, 0];
    let trials = 0;
    function sample(x, y, drawA, drawAgreement) {
      const a = drawA < .5 ? 1 : -1;
      // Born distribution P(a,b|x,y) = (1 + a*b*E_xy)/4.
      const b = drawAgreement < (1 + correlations[2 * x + y]) / 2 ? a : -a;
      return { x, y, a, b, waveform: a === 1 ? 'sine' : 'square', pan: b === 1 ? -.75 : .75 };
    }
    function record({ x, y, a, b }) {
      const setting = 2 * x + y;
      counts[setting]++;
      products[setting] += a * b;
      trials++;
      const observed = counts.every(Boolean) ? chsh(products.map((sum, i) => sum / counts[i])) : null;
      return { trials, observed };
    }
    return {
      expected: chsh(correlations),
      sample, record,
      measure(x, y, drawA, drawAgreement) {
        const shot = sample(x, y, drawA, drawAgreement);
        return { a: shot.a, b: shot.b, ...record(shot) };
      },
    };
  }

  function createWaveformMix(audio, initial, initialSpectrum) {
    const makeWave = ({ real, imag }) => audio.createPeriodicWave(real, imag, { disableNormalization: true });
    const blendWeights = position => waveforms.map((_, i) => blendWeight(position, i));
    let spectrum = initialSpectrum;
    let ringWaves = spectrum ? Array(2).fill(makeWave(spectrum)) : null;
    let weights = ringWaves ? [1, 0, 0, 0] : blendWeights(initial);
    let activeBank = 0, fadeEnd = 0, pending = null;
    const voices = new Set();
    const sources = weights.map(weight => {
      const source = audio.createConstantSource();
      source.offset.value = weight;
      source.start();
      return source;
    });
    function setShapes(carriers) {
      carriers.forEach((carrier, i) => {
        if (ringWaves) carrier.setPeriodicWave(ringWaves[i % 2]);
        else carrier.type = waveforms[i];
      });
    }

    function connectLayers(voice) {
      const count = ringWaves ? 2 : waveforms.length;
      const previous = voice.gains.length;
      for (let i = count; i < previous; i++) sources[i].disconnect(voice.gains[i].gain);
      voice.resize(count);
      setShapes(voice.carriers);
      for (let i = previous; i < count; i++) sources[i].connect(voice.gains[i].gain);
    }

    // Only replace the table of a silent, phase-locked oscillator. The audio
    // clock finishes the fade even when the playback scheduler wakes late.
    function flush() {
      const now = audio.currentTime;
      if (!pending || now < fadeEnd) return;
      const next = 1 - activeBank;
      ringWaves[next] = makeWave(pending);
      pending = null;
      for (const { carriers } of voices) carriers[next].setPeriodicWave(ringWaves[next]);
      fadeEnd = now + smoothing;
      for (const i of [activeBank, next]) {
        const gain = sources[i].offset;
        gain.setValueAtTime(Number(i === activeBank), now);
        gain.linearRampToValueAtTime(Number(i === next), fadeEnd);
      }
      activeBank = next;
    }

    let stopped = false;
    return {
      flush,
      set(position, nextSpectrum = null, now = audio.currentTime) {
        if (Boolean(nextSpectrum) !== Boolean(ringWaves)) {
          pending = null;
          activeBank = 0;
          fadeEnd = 0;
          spectrum = nextSpectrum;
          ringWaves = spectrum ? Array(2).fill(makeWave(spectrum)) : null;
          voices.forEach(connectLayers);
          weights = ringWaves ? [1, 0, 0, 0] : blendWeights(position);
          sources.forEach(({ offset }, i) => {
            offset.cancelScheduledValues(now);
            offset.setValueAtTime(weights[i], now);
          });
        } else if (ringWaves) {
          if (nextSpectrum === spectrum) return;
          pending = spectrum = nextSpectrum;
          flush();
        } else {
          const next = blendWeights(position);
          sources.forEach(({ offset }, i) => {
            if (next[i] !== weights[i]) offset.setTargetAtTime(next[i], now, smoothing);
          });
          weights = next;
        }
      },
      connect(voice) {
        voices.add(voice);
        connectLayers(voice);
      },
      release(voice) {
        voices.delete(voice);
        if (!stopped) voice.gains.forEach((gain, i) => sources[i].disconnect(gain.gain));
      },
      stop() {
        stopped = true;
        voices.clear();
        sources.forEach(source => { source.stop(); source.disconnect(); });
      },
    };
  }
  const frequency = pitch => 440 * 2 ** ((pitch - 69) / 12);
  const peakFor = (velocity, count) => .16 * velocity / 127 / Math.sqrt(count);
  const cutoffFor = position => cutoffMin * (cutoffMax / cutoffMin) ** (position / 100);
  const limitCurve = Float32Array.from({ length: 4097 }, (_, index) => {
    const sample = (index / 2048 - 1) * 2;
    const magnitude = Math.abs(sample);
    return magnitude <= .8 ? sample : Math.sign(sample) * (.8 + .2 * Math.tanh((magnitude - .8) / .2));
  });
  const impulses = new WeakMap();

  function roomImpulse(audio) {
    if (impulses.has(audio)) return impulses.get(audio);
    const impulse = audio.createBuffer(2, Math.ceil(audio.sampleRate * 1.25), audio.sampleRate);
    let seed = 271828;
    for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
      const samples = impulse.getChannelData(channel);
      for (let index = 0; index < samples.length; index++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        samples[index] = (seed / 2147483648 - 1) * (1 - index / samples.length) ** 3;
      }
    }
    impulses.set(audio, impulse);
    return impulse;
  }

  const noiseBuffers = new WeakMap();
  function whiteNoise(audio) {
    if (!noiseBuffers.has(audio)) {
      const buffer = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
      const samples = buffer.getChannelData(0);
      // Use a separate stream so noise never consumes a sequencer draw.
      let seed = 179424673;
      for (let i = 0; i < samples.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        samples[i] = seed / 2147483648 - 1;
      }
      noiseBuffers.set(audio, buffer);
    }
    return noiseBuffers.get(audio);
  }

  function createOutput(audio, settings, destination = audio.destination, timeOrigin) {
    const waveformMix = createWaveformMix(audio, settings.waveform, settings.ringSpectrum);
    const input = audio.createGain();
    const dry = audio.createGain(), wet = audio.createGain(), room = audio.createConvolver();
    const panner = audio.createStereoPanner(), headroom = audio.createGain();
    const limiter = audio.createWaveShaper(), volume = audio.createGain();
    const pitchLfo = audio.createGain(), cutoffLfo = audio.createGain(), ampLfo = audio.createGain();
    const nodes = [input, dry, wet, room, panner, headroom, limiter, volume, pitchLfo, cutoffLfo, ampLfo];
    limiter.curve = limitCurve;
    headroom.gain.value = .5;
    input.connect(dry).connect(panner);
    input.connect(wet).connect(room).connect(panner);
    panner.connect(headroom).connect(limiter).connect(volume).connect(destination);
    ampLfo.connect(input.gain);
    const voices = new Set();
    let current, observable, lfo;

    function update(next, summary = observable, now = audio.currentTime) {
      const set = (param, value) => current ? param.setTargetAtTime(value, now, smoothing) : param.setValueAtTime(value, now);
      const modulation = next.quantumSource !== 'off' && next.quantumDepth > 0;
      const q = !summary?.probabilities.length ? 1 : next.quantumSource === 'population'
        ? summary.probabilities.reduce((sum, population) => sum + population, 0) / summary.probabilities.length
        : 1 - summary.rest;
      const octaves = modulation ? next.quantumDepth * (1 - Math.max(0, Math.min(1, q))) : 0;
      const hz = Math.min(audio.sampleRate / 2, Math.max(cutoffMin, cutoffFor(next.cutoff) * 2 ** -octaves));
      if (!lfo && (next.lfoAmp || next.lfoPitch || next.lfoFilter)) {
        lfo = audio.createOscillator();
        lfo.type = next.lfoWave;
        lfo.frequency.value = next.lfoRate;
        for (const depth of [pitchLfo, cutoffLfo, ampLfo]) lfo.connect(depth);
        lfo.start(now);
      }
      if (lfo && next.lfoWave !== current?.lfoWave) lfo.type = next.lfoWave;
      if (lfo && next.lfoRate !== current?.lfoRate) set(lfo.frequency, next.lfoRate);
      if (next.lfoPitch !== current?.lfoPitch) set(pitchLfo.gain, next.lfoPitch);
      if (next.lfoFilter !== current?.lfoFilter) set(cutoffLfo.gain, 1200 * next.lfoFilter);
      if (next.lfoAmp !== current?.lfoAmp) {
        set(ampLfo.gain, next.lfoAmp / 2);
        set(input.gain, 1 - next.lfoAmp / 2);
      }
      if (next.pan !== current?.pan) set(panner.pan, next.pan);
      if (next.volume !== current?.volume) set(volume.gain, next.volume);
      if (next.reverb !== current?.reverb) {
        if (next.reverb > 0 && !room.buffer) room.buffer = roomImpulse(audio);
        set(dry.gain, 1 - next.reverb);
        set(wet.gain, next.reverb);
      }
      const useFilter = next.filterType !== 'bypass' && (next.filterType !== 'lowpass' || next.cutoff < 100 ||
        next.resonance > 0 || modulation || next.lfoFilter > 0 || (next.filterRoute !== 'off' && next.filterAmount !== 0));
      const settings = { ...next, hz, useFilter };
      for (const updateVoice of voices) updateVoice(settings, current, now);
      current = settings;
      observable = summary;
    }

    update(settings, undefined, timeOrigin ?? audio.currentTime);
    return {
      input, waveformMix, pitchLfo, cutoffLfo, update, timeOrigin: timeOrigin ?? 0,
      attach(fn) { voices.add(fn); fn(current); },
      detach(fn) { return voices.delete(fn); },
      observe(summary, now) {
        if (summary === observable) return;
        observable = summary;
        if (current.quantumSource !== 'off' && current.quantumDepth > 0) update(current, summary, now);
      },
      tail: () => room.buffer?.duration ?? 0,
      disconnect() {
        waveformMix.stop();
        if (lfo) { lfo.stop(); lfo.disconnect(); }
        voices.clear();
        nodes.forEach(node => node.disconnect());
      },
    };
  }

  function createVoice(audio, output, start, note, chord, effects) {
    const { pitch, fm, ring } = note;
    const hz = frequency(pitch);
    const envelope = audio.createGain(), mixer = audio.createGain(), osc1Level = audio.createGain();
    const sharedWave = audio.createGain();
    const vcf = audio.createBiquadFilter(), filtered = audio.createGain(), bypass = audio.createGain();
    osc1Level.connect(mixer);
    mixer.connect(vcf).connect(filtered).connect(envelope);
    mixer.connect(bypass).connect(envelope);
    effects.cutoffLfo.connect(vcf.detune);
    const carriers = [], gains = [];
    const nodes = [envelope, mixer, osc1Level, sharedWave, vcf, filtered, bypass];
    const sources = [];
    envelope.gain.value = 0;
    sharedWave.gain.value = 1;
    envelope.connect(output);
    let partner;
    if (fm || ring) {
      for (const other of chord) {
        if (other.pitch !== pitch && (partner === undefined || Math.abs(other.pitch - pitch) < Math.abs(partner - pitch))) {
          partner = other.pitch;
        }
      }
    }
    let destination = osc1Level;
    let fmDepth;
    if (partner !== undefined) {
      const modulator = audio.createOscillator();
      modulator.frequency.value = frequency(partner);
      sources.push(modulator);
      nodes.push(modulator);
      if (fm) {
        fmDepth = audio.createGain();
        fmDepth.gain.value = fm * hz / 2;
        modulator.connect(fmDepth);
        nodes.push(fmDepth);
      }
      if (ring) {
        const amplitude = audio.createGain();
        const depth = audio.createGain();
        amplitude.gain.value = 1 - ring;
        depth.gain.value = ring;
        modulator.connect(depth).connect(amplitude.gain);
        amplitude.connect(osc1Level);
        destination = amplitude;
        nodes.push(amplitude, depth);
      }
    }
    sharedWave.connect(destination);
    let osc2, osc2Level, noiseLevel, stopAt = Infinity;
    let plans, route, amount;
    let started = false;
    let bellPanner;
    const bellCarriers = [];
    const bellWeights = [];

    function makeCarrier(output, type = 'sine') {
      const carrier = audio.createOscillator();
      carrier.type = type;
      carrier.frequency.value = hz;
      effects.pitchLfo.connect(carrier.detune);
      fmDepth?.connect(carrier.frequency);
      const gain = audio.createGain();
      gain.gain.value = 0;
      carrier.connect(gain).connect(output);
      if (started) {
        carrier.start(Math.max(start, audio.currentTime));
        if (Number.isFinite(stopAt)) carrier.stop(stopAt);
      }
      return { carrier, gain };
    }
    const waveformVoice = {
      carriers, gains,
      resize(count) {
        while (carriers.length > count) {
          const carrier = carriers.pop();
          const gain = gains.pop();
          effects.pitchLfo.disconnect(carrier.detune);
          fmDepth?.disconnect(carrier.frequency);
          carrier.disconnect();
          gain.disconnect();
          carrier.stop(audio.currentTime);
        }
        while (carriers.length < count) {
          const { carrier, gain } = makeCarrier(sharedWave);
          carriers.push(carrier);
          gains.push(gain);
        }
      },
    };
    effects.waveformMix.connect(waveformVoice);
    function addLayer(source, offset) {
      const level = audio.createGain();
      level.gain.value = 0;
      source.connect(level).connect(mixer);
      sources.push(source);
      nodes.push(source, level);
      const when = Math.max(start, audio.currentTime);
      if (offset === undefined) source.start(when);
      else source.start(when, offset);
      if (Number.isFinite(stopAt)) source.stop(stopAt);
      return level;
    }
    function applySweep(from, replacing) {
      if (route === 'off' || !amount) {
        if (replacing) {
          vcf.detune.cancelScheduledValues(from);
          vcf.detune.setValueAtTime(0, from);
        }
      } else {
        const plan = route === 'amp' ? plans.shared : plans.dedicated;
        automate(vcf.detune, plan.points, from, amount * 1200, replacing);
      }
    }
    function update(next, previous, now = audio.currentTime) {
      if (now >= stopAt) return;
      const set = (param, value) => previous ? param.setTargetAtTime(value, now, smoothing)
        : param.setValueAtTime(value, now);
      if (next.osc1 !== previous?.osc1) set(osc1Level.gain, next.osc1);
      if (!osc2 && next.osc2 > 0) {
        osc2 = audio.createOscillator();
        osc2.frequency.value = hz;
        osc2.type = next.osc2Wave;
        osc2.detune.value = next.osc2Cents;
        effects.pitchLfo.connect(osc2.detune);
        osc2Level = addLayer(osc2);
      }
      if (osc2) {
        if (next.osc2 !== previous?.osc2) set(osc2Level.gain, next.osc2);
        if (next.osc2Wave !== previous?.osc2Wave) osc2.type = next.osc2Wave;
        if (next.osc2Cents !== previous?.osc2Cents) set(osc2.detune, next.osc2Cents);
      }
      if (!noiseLevel && next.noise > 0) {
        const noise = audio.createBufferSource();
        noise.buffer = whiteNoise(audio);
        noise.loop = true;
        noiseLevel = addLayer(noise, (pitch * .618033989 + (start - effects.timeOrigin)) % noise.buffer.duration);
      }
      if (noiseLevel && next.noise !== previous?.noise) set(noiseLevel.gain, next.noise);
      if (next.filterType !== previous?.filterType && next.filterType !== 'bypass') vcf.type = next.filterType;
      if (next.hz !== previous?.hz) set(vcf.frequency, next.hz);
      if (next.resonance !== previous?.resonance || next.filterType !== previous?.filterType) {
        const qDb = next.resonance - 3.010299956639812;
        set(vcf.Q, next.filterType === 'bandpass' ? 10 ** (qDb / 20) : qDb);
      }
      if (next.useFilter !== previous?.useFilter) {
        set(bypass.gain, Number(!next.useFilter));
        set(filtered.gain, Number(next.useFilter));
      }
      if (route !== next.filterRoute || amount !== next.filterAmount) {
        route = next.filterRoute;
        amount = next.filterAmount;
        if (plans) applySweep(now, true);
      }
    }
    let released = false;
    const clean = () => {
      if (released) return;
      released = true;
      effects.waveformMix.release(waveformVoice);
      // The browser can deliver onended after the entire output has stopped.
      if (effects.detach(update)) {
        for (const carrier of [...carriers, ...bellCarriers]) effects.pitchLfo.disconnect(carrier.detune);
        if (osc2) effects.pitchLfo.disconnect(osc2.detune);
        effects.cutoffLfo.disconnect(vcf.detune);
      }
      [...carriers, ...gains, ...nodes].forEach(node => node.disconnect());
    };
    carriers[0].onended = clean;
    for (const source of [...carriers, ...sources]) source.start(start);
    started = true;
    effects.attach(update);
    return {
      setBell(shot, time) {
        if (!bellPanner) {
          if (!shot) return;
          bellPanner = audio.createStereoPanner();
          envelope.disconnect(output);
          envelope.connect(bellPanner).connect(output);
          nodes.push(bellPanner);
          for (const type of ['sine', 'square']) {
            const { carrier, gain } = makeCarrier(destination, type);
            bellCarriers.push(carrier);
            bellWeights.push(gain.gain);
            sources.push(carrier);
            nodes.push(carrier, gain);
          }
        }
        sharedWave.gain.setValueAtTime(Number(!shot), time);
        bellWeights[0].setValueAtTime(Number(shot?.waveform === 'sine'), time);
        bellWeights[1].setValueAtTime(Number(shot?.waveform === 'square'), time);
        bellPanner.pan.setValueAtTime(shot?.pan ?? 0, time);
      },
      cancelBell(time) {
        if (!bellPanner) return;
        for (const param of [sharedWave.gain, ...bellWeights, bellPanner.pan]) param.cancelScheduledValues(time);
      },
      schedule(next, from, replacing) {
        plans = next;
        automate(envelope.gain, plans.amp.points, from, 1, replacing);
        applySweep(from, replacing);
      },
      stop(time) { stopAt = time; [...carriers, ...sources].forEach(source => source.stop(time)); },
      cancel() {
        if (released) return;
        [...carriers, ...sources].forEach(source => source.stop(audio.currentTime));
        clean();
      },
    };
  }

  function levelAt(points, time) {
    const next = points.findIndex(point => point[0] > time);
    if (next === 0) return points[0][1];
    if (next < 0) return points.at(-1)[1];
    const [start, from] = points[next - 1];
    const [end, to] = points[next];
    return from + (to - from) * (time - start) / (end - start);
  }

  // Keep the complete held contour as well as its gated form. Extending a tied
  // note can then reveal the remainder of its attack or decay at the original rate.
  function releasePlan(held, at, release, end = at + (release || antiClick)) {
    const points = [...held.filter(point => point[0] < at), [at, levelAt(held, at)], [end, 0]];
    return { at, end, release, held, points };
  }

  function notePlan(shape, peak, start, off, previous, retrigger) {
    const at = retrigger && !shape.release ? off - Math.min(antiClick, (off - start) / 2) : off;
    const initial = previous ? levelAt(previous.points, start) : 0;
    const held = previous ? previous.points.filter(point => point[0] < start) : [];
    const attackEnd = start + shape.attack;
    held.push([start, initial], [attackEnd, peak]);
    if (shape.sustain !== 1) held.push([attackEnd + shape.decay, peak * shape.sustain]);
    return releasePlan(held, at, shape.release, retrigger ? off + shape.release : undefined);
  }

  function notePlans(note, peak, start, off, previous, retrigger) {
    return {
      amp: notePlan(note, peak, start, off, previous?.amp, retrigger),
      shared: notePlan(note, 1, start, off, previous?.shared, retrigger),
      dedicated: notePlan(note.filterAdsr, 1, start, off, previous?.dedicated, retrigger),
    };
  }

  function automate(param, points, from, scale, replacing) {
    if (replacing) param.cancelScheduledValues(from);
    param.setValueAtTime(scale * levelAt(points, from), from);
    for (const [time, value] of points) {
      if (time > from) param.linearRampToValueAtTime(scale * value, time);
    }
  }

  function shortenTail(plans, fade, end) {
    const amp = plans.amp;
    return { ...plans, amp: { ...amp, end, points: [
      ...amp.points.filter(([time]) => time < fade), [fade, levelAt(amp.points, fade)], [end, 0],
    ] } };
  }

  function createRetrigger(audio, effects, onNoteOnset) {
    const scheduled = new Map();
    return {
      queue(output, notes, chord = null) {
        if (!notes.length) return [];
        const now = audio.currentTime;
        const start = Math.min(...notes.map(note => note.start));
        for (const note of scheduled.keys()) {
          if (note.end <= now) scheduled.delete(note);
        }
        let available = voiceLimit;
        const fade = Math.max(now, start - antiClick);
        const tails = [];
        for (const [note, handle] of scheduled) {
          if (note.end <= start) continue;
          available--;
          if (note.noteOff <= fade && start - fade >= .002) tails.push({ note, ...handle });
        }
        tails.sort((a, b) => a.note.noteOff - b.note.noteOff);
        const keep = Math.min(notes.length, voiceLimit);
        for (const { note, source, plans } of tails.slice(0, Math.max(0, keep - available))) {
          source.schedule(shortenTail(plans, fade, start), now, true);
          source.stop(start);
          note.end = start;
          available++;
        }
        const selected = notes.slice(0, Math.max(0, available));
        const partners = chord ?? selected;
        for (const note of selected) {
          const source = createVoice(audio, output, note.start, note, partners, effects);
          const cancelOnset = onNoteOnset?.(note.start, source);
          const plans = notePlans(note, peakFor(note.velocity, partners.length), note.start, note.noteOff, null, true);
          source.schedule(plans, note.start, false);
          source.stop(note.end);
          scheduled.set(note, { source, plans });
          note.cancel = () => {
            scheduled.delete(note);
            cancelOnset?.();
            source.cancel();
          };
        }
        return selected;
      },
    };
  }

  function extendGate(plans, until) {
    return Object.fromEntries(Object.entries(plans).map(([key, plan]) =>
      [key, releasePlan(plan.held, until, plan.release)]));
  }

  function remainingPlans(plans, now) {
    // Preserve future bends and the current level when reattacking during a tail.
    return Object.fromEntries(Object.entries(plans).map(([key, plan]) =>
      [key, { points: [[now, levelAt(plan.points, now)], ...plan.points.filter(([t]) => t > now)] }]));
  }

  function createSustain(audio, output, effects, onNoteOnset) {
    const voices = new Set();
    const latest = new Map();

    function apply(voice, plans) {
      voice.plans = plans;
      voice.source.schedule(plans, audio.currentTime, true);
    }
    function remove(voice) {
      voice.source.cancel();
      voices.delete(voice);
      if (latest.get(voice.key) === voice) latest.delete(voice.key);
    }
    return {
      queue(time, until, notes, settings) {
        const undo = [];
        let omitted = false;
        for (const note of notes) {
          const key = note.tie ?? note.pitch;
          const start = note.start ?? time;
          const off = note.noteOff ?? until;
          const previous = latest.get(key);
          const peak = peakFor(note.velocity, notes.length);
          if (previous && (note.tieAt ?? start) < previous.plans.amp.end) {
            const original = previous.plans;
            const continues = (note.tieAt ?? start) <= original.amp.at + 1e-8;
            apply(previous, continues ? extendGate(original, off)
              : notePlans(settings, peak, start, off, remainingPlans(original, audio.currentTime), false));
            const cancelOnset = continues ? undefined : onNoteOnset?.(start, previous.source);
            undo.push({ start, revert: () => {
              cancelOnset?.();
              apply(previous, original);
            } });
          } else {
            const overlapping = [...voices].filter(voice => voice.plans.amp.end > start);
            if (overlapping.length >= voiceLimit) {
              const fade = Math.max(audio.currentTime, start - antiClick);
              const tail = start - fade >= .002 && overlapping.find(voice => voice.plans.amp.at <= fade);
              if (!tail) {
                omitted = true;
                continue;
              }
              const original = tail.plans;
              apply(tail, shortenTail(original, fade, start));
              undo.push({ start, revert: () => apply(tail, original) });
            }
            const source = createVoice(audio, output, start, { ...settings, pitch: note.pitch }, notes, effects);
            const cancelOnset = onNoteOnset?.(start, source);
            const voice = { key, pitch: note.pitch, start, source };
            apply(voice, notePlans(settings, peak, start, off, null, false));
            latest.set(key, voice);
            voices.add(voice);
            undo.push({ start, revert: () => {
              cancelOnset?.();
              remove(voice);
              if (voices.has(previous)) latest.set(key, previous);
            } });
          }
        }
        return { omitted, undo(after = -Infinity) {
          for (let i = undo.length - 1; i >= 0; i--) {
            if (undo[i].start > after) undo[i].revert();
          }
        } };
      },
      retime(now, ratio) {
        for (const voice of voices) {
          const at = voice.plans.amp.at;
          if (voice.start <= now && at > now) apply(voice, extendGate(voice.plans, now + (at - now) * ratio));
        }
      },
      sounding(now) {
        return new Set([...voices].filter(voice => voice.start <= now && now < voice.plans.amp.end).map(voice => voice.pitch));
      },
      end() { return Math.max(-Infinity, ...[...voices].map(voice => voice.plans.amp.end)); },
      prune(now) {
        let ended = -Infinity;
        for (const voice of voices) {
          if (voice.plans.amp.end > now) continue;
          ended = Math.max(ended, voice.plans.amp.end);
          remove(voice);
        }
        return ended;
      },
      stop() { for (const voice of voices) remove(voice); },
    };
  }

  globalThis.RydbergSynthesis = { waveforms, ringSpectrum, ringCycle, createWaveformWalk, createBellModulator,
    cutoffFor, createOutput, notePlan, createRetrigger, createSustain };
})();
