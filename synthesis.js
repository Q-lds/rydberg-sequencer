(() => {
  const cutoffMin = 80;
  const cutoffMax = 18000;
  const antiClick = .005;
  const smoothing = .015;
  const waveforms = ['sine', 'triangle', 'square', 'sawtooth'];
  const blendWeight = (position, site) => Math.max(0, 1 - Math.abs(position / 100 - site));
  function ringSpectrum(amplitudes, phases) {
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
    return { real, imag };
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
    return {
      expected: chsh(correlations),
      measure(x, y, drawA, drawAgreement) {
        const setting = 2 * x + y;
        const a = drawA < .5 ? 1 : -1;
        // Born distribution P(a,b|x,y) = (1 + a*b*E_xy)/4.
        const b = drawAgreement < (1 + correlations[setting]) / 2 ? a : -a;
        counts[setting]++;
        products[setting] += a * b;
        trials++;
        const observed = counts.every(Boolean) ? chsh(products.map((sum, i) => sum / counts[i])) : null;
        return { a, b, trials, observed };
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

    // Only replace the table of a silent, phase-locked oscillator. The audio
    // clock finishes the fade even when the playback scheduler wakes late.
    function flush() {
      const now = audio.currentTime;
      if (!pending || now < fadeEnd) return;
      const next = 1 - activeBank;
      ringWaves[next] = makeWave(pending);
      pending = null;
      for (const carriers of voices) carriers[next].setPeriodicWave(ringWaves[next]);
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
      set(position, nextSpectrum = null) {
        const now = audio.currentTime;
        if (Boolean(nextSpectrum) !== Boolean(ringWaves)) {
          pending = null;
          activeBank = 0;
          fadeEnd = 0;
          spectrum = nextSpectrum;
          ringWaves = spectrum ? Array(2).fill(makeWave(spectrum)) : null;
          voices.forEach(setShapes);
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
      connect(gains, carriers) {
        voices.add(carriers);
        setShapes(carriers);
        sources.forEach((source, i) => source.connect(gains[i].gain));
      },
      release(gains, carriers) {
        voices.delete(carriers);
        if (!stopped) sources.forEach((source, i) => source.disconnect(gains[i].gain));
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

  function createOutput(audio, settings) {
    const waveformMix = createWaveformMix(audio, settings.waveform, settings.ringSpectrum);
    const input = audio.createGain();
    const filter = audio.createBiquadFilter();
    const unfiltered = audio.createGain();
    const filtered = audio.createGain();
    const mix = audio.createGain();
    const dry = audio.createGain();
    const wet = audio.createGain();
    const room = audio.createConvolver();
    const panner = audio.createStereoPanner();
    const headroom = audio.createGain();
    const limiter = audio.createWaveShaper();
    const volume = audio.createGain();
    const nodes = [input, filter, unfiltered, filtered, mix, dry, wet, room, panner, headroom, limiter, volume];
    filter.type = 'lowpass';
    limiter.curve = limitCurve;
    headroom.gain.value = .5;
    input.connect(unfiltered).connect(mix);
    input.connect(filter).connect(filtered).connect(mix);
    mix.connect(dry).connect(panner);
    mix.connect(wet).connect(room).connect(panner);
    panner.connect(headroom).connect(limiter).connect(volume).connect(audio.destination);
    let current;
    let observable;
    let cutoff;

    function update(next, summary = observable) {
      const now = audio.currentTime;
      const set = (param, value) => current ? param.setTargetAtTime(value, now, smoothing) : param.setValueAtTime(value, now);
      const modulation = next.quantumSource !== 'off' && next.quantumDepth > 0;
      const throughFilter = next.cutoff < 100 || next.resonance > 0 || modulation;
      const base = cutoffFor(next.cutoff);
      const q = !summary?.probabilities.length ? 1 : next.quantumSource === 'population'
        ? summary.probabilities.reduce((sum, population) => sum + population, 0) / summary.probabilities.length
        : 1 - summary.rest;
      const octaves = modulation ? next.quantumDepth * (1 - Math.max(0, Math.min(1, q))) : 0;
      const target = Math.min(audio.sampleRate / 2, Math.max(cutoffMin, base * 2 ** -octaves));
      if (target !== cutoff) set(filter.frequency, target);
      // The Web Audio low-pass Q is expressed in dB. Butterworth uses 1/√2.
      if (next.resonance !== current?.resonance) set(filter.Q, next.resonance - 3.010299956639812);
      if (next.pan !== current?.pan) set(panner.pan, next.pan);
      if (next.volume !== current?.volume) set(volume.gain, next.volume);
      if (next.reverb !== current?.reverb) {
        if (next.reverb > 0 && !room.buffer) room.buffer = roomImpulse(audio);
        set(dry.gain, 1 - next.reverb);
        set(wet.gain, next.reverb);
      }
      if (throughFilter !== current?.throughFilter) {
        set(unfiltered.gain, Number(!throughFilter));
        set(filtered.gain, Number(throughFilter));
      }
      cutoff = target;
      observable = summary;
      current = { ...next, throughFilter };
    }

    update(settings);
    return {
      input,
      waveformMix,
      update,
      observe(summary) {
        if (summary === observable) return;
        observable = summary;
        if (current.quantumSource !== 'off' && current.quantumDepth > 0) update(current);
      },
      tail: () => room.buffer?.duration ?? 0,
      disconnect() { waveformMix.stop(); nodes.forEach(node => node.disconnect()); },
    };
  }

  function createVoice(audio, output, start, note, chord, waveformMix) {
    const { pitch, fm, ring } = note;
    const hz = frequency(pitch);
    const envelope = audio.createGain();
    const carriers = waveforms.map(() => {
      const oscillator = audio.createOscillator();
      oscillator.frequency.value = hz;
      return oscillator;
    });
    const gains = carriers.map(carrier => {
      const gain = audio.createGain();
      gain.gain.value = 0;
      carrier.connect(gain);
      return gain;
    });
    waveformMix.connect(gains, carriers);
    const nodes = [...carriers, ...gains, envelope];
    const oscillators = [...carriers];
    envelope.gain.value = 0;
    envelope.connect(output);
    let partner;
    if (fm || ring) {
      for (const other of chord) {
        if (other.pitch !== pitch && (partner === undefined || Math.abs(other.pitch - pitch) < Math.abs(partner - pitch))) {
          partner = other.pitch;
        }
      }
    }
    let destination = envelope;
    if (partner !== undefined) {
      const modulator = audio.createOscillator();
      modulator.frequency.value = frequency(partner);
      oscillators.push(modulator);
      nodes.push(modulator);
      if (fm) {
        const depth = audio.createGain();
        depth.gain.value = fm * hz / 2;
        modulator.connect(depth);
        carriers.forEach(carrier => depth.connect(carrier.frequency));
        nodes.push(depth);
      }
      if (ring) {
        const amplitude = audio.createGain();
        const depth = audio.createGain();
        amplitude.gain.value = 1 - ring;
        depth.gain.value = ring;
        modulator.connect(depth).connect(amplitude.gain);
        amplitude.connect(envelope);
        destination = amplitude;
        nodes.push(amplitude, depth);
      }
    }
    gains.forEach(gain => gain.connect(destination));
    let released = false;
    const clean = () => {
      if (released) return;
      released = true;
      waveformMix.release(gains, carriers);
      nodes.forEach(node => node.disconnect());
    };
    carriers[0].onended = clean;
    for (const oscillator of oscillators) oscillator.start(start);
    return {
      gain: envelope.gain,
      stop(time) { oscillators.forEach(oscillator => oscillator.stop(time)); },
      cancel() {
        oscillators.forEach(oscillator => oscillator.stop(audio.currentTime));
        clean();
      },
    };
  }

  function trigger(audio, output, note, chord, waveformMix) {
    const { start, noteOff, end, attack, release, velocity } = note;
    const peak = peakFor(velocity, chord.length);
    const holdUntil = release > 0 ? noteOff : noteOff - Math.min(antiClick, (noteOff - start) / 2);
    const attackEnd = Math.min(start + attack, holdUntil);
    const voice = createVoice(audio, output, start, note, chord, waveformMix);
    voice.gain.setValueAtTime(0, start);
    voice.gain.linearRampToValueAtTime(peak, attackEnd);
    if (holdUntil > attackEnd) voice.gain.setValueAtTime(peak, holdUntil);
    voice.gain.linearRampToValueAtTime(0, end);
    voice.stop(end);
    return voice.cancel;
  }

  function levelAt(points, time) {
    const next = points.findIndex(point => point[0] > time);
    if (next === 0) return points[0][1];
    if (next < 0) return points.at(-1)[1];
    const [start, from] = points[next - 1];
    const [end, to] = points[next];
    return from + (to - from) * (time - start) / (end - start);
  }

  function releasePlan(points, at, release) {
    const end = at + (release || antiClick);
    return { at, end, release, points: [...points.filter(point => point[0] < at), [at, levelAt(points, at)], [end, 0]] };
  }

  function createSustain(audio, output, waveformMix) {
    const voices = new Set();
    const latest = new Map();

    function apply(voice, plan) {
      const now = audio.currentTime;
      const points = [[now, levelAt(plan.points, now)], ...plan.points.filter(point => point[0] > now)];
      voice.plan = { ...plan, points };
      voice.source.gain.cancelScheduledValues(now);
      voice.source.gain.setValueAtTime(points[0][1], now);
      for (const [time, value] of points.slice(1)) voice.source.gain.linearRampToValueAtTime(value, time);
    }

    function remove(voice) {
      voice.source.cancel();
      voices.delete(voice);
      if (latest.get(voice.pitch) === voice) latest.delete(voice.pitch);
    }

    return {
      queue(time, until, notes, settings) {
        const undo = [];
        for (const note of notes) {
          const previous = latest.get(note.pitch);
          // Roundoff at adjacent sample boundaries must not retrigger a held note.
          const continues = previous && time <= previous.plan.at + 1e-8;
          if (previous && time < previous.plan.end) {
            const plan = previous.plan;
            const cut = continues ? plan.at : time;
            const points = plan.points.filter(point => point[0] < cut);
            points.push([cut, levelAt(plan.points, cut)]);
            if (!continues) points.push([Math.min(until, time + settings.attack), peakFor(note.velocity, notes.length)]);
            apply(previous, releasePlan(points, until, settings.release));
            undo.push(() => apply(previous, plan));
          } else {
            const source = createVoice(audio, output, time, { ...settings, pitch: note.pitch }, notes, waveformMix);
            const voice = { pitch: note.pitch, start: time, source };
            const points = [[time, 0], [Math.min(until, time + settings.attack), peakFor(note.velocity, notes.length)]];
            apply(voice, releasePlan(points, until, settings.release));
            latest.set(note.pitch, voice);
            voices.add(voice);
            undo.push(() => {
              remove(voice);
              if (voices.has(previous)) latest.set(note.pitch, previous);
            });
          }
        }
        return () => undo.reverse().forEach(revert => revert());
      },
      retime(now, ratio) {
        for (const voice of voices) {
          const { at, points, release } = voice.plan;
          if (voice.start > now || at <= now) continue;
          const until = now + (at - now) * ratio;
          const held = points.filter(point => point[0] < at);
          held.push([at, levelAt(points, at)]);
          apply(voice, releasePlan(held, until, release));
        }
      },
      sounding(now) {
        return new Set([...voices].filter(voice => voice.start <= now && now < voice.plan.end).map(voice => voice.pitch));
      },
      prune(now) { for (const voice of voices) if (voice.plan.end <= now) remove(voice); },
      stop() { for (const voice of voices) remove(voice); },
    };
  }

  globalThis.RydbergSynthesis = { waveforms, ringSpectrum, ringCycle, createWaveformWalk, createBellModulator, cutoffFor, createOutput, trigger, createSustain };
})();
