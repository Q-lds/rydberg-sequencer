(() => {
  const beatCount = 4;
  const beatSeconds = .5;
  const feedbackSteps = beatCount * 2;
  const feedbackStepSeconds = beatSeconds / 2;
  const chromaticPitches = Array.from({ length: 19 }, (_, i) => 60 + i);
  const defaultPreset = 'three-photon';
  const presets = {
    [defaultPreset]: { photons: 3, pitches: [60, 64, 67] },
    'five-photon': { photons: 5, pitches: [60, 62, 64, 67, 69, 71] },
    autonomous: { photons: 3, pitches: chromaticPitches, feedback: true },
  };

  function binomials(modes, photons) {
    const choose = Array.from({ length: modes + photons }, () => new Float64Array(photons + 1));
    for (let n = 0; n < choose.length; n++) {
      choose[n][0] = 1;
      for (let k = 1; k <= Math.min(n, photons); k++) choose[n][k] = choose[n - 1][k - 1] + choose[n - 1][k];
    }
    return choose;
  }

  function pathAmplitude(modes, phase, offset, points) {
    let real = 0;
    let imag = 0;
    for (let k = 0; k < modes; k++) {
      const angle = phase * (k * k % (2 * modes)) / (2 * modes - 1) - 2 * Math.PI * k * offset / modes;
      real += Math.cos(angle) / modes;
      imag += Math.sin(angle) / modes;
      if (points) points.push([real, imag]);
    }
    return { real, imag };
  }

  function phaseColumn(modes, phaseDegrees) {
    // The interferometer is F† D F. Its columns are cyclic shifts of the
    // first column. D is a diagonal mask with one shared phase-spread control.
    const real = new Float64Array(modes);
    const imag = new Float64Array(modes);
    if (phaseDegrees === 0) {
      real[0] = 1;
      return { real, imag };
    }
    const phase = phaseDegrees * Math.PI / 180;
    for (let offset = 0; offset < modes; offset++) {
      const amplitude = pathAmplitude(modes, phase, offset);
      real[offset] = amplitude.real;
      imag[offset] = amplitude.imag;
    }
    return { real, imag };
  }

  function transferMatrix(modes) {
    return { modes, real: new Float64Array(modes * modes), imag: new Float64Array(modes * modes) };
  }

  function phaseTransfer(modes, degrees) {
    const transfer = transferMatrix(modes);
    const column = phaseColumn(modes, degrees);
    for (let input = 0; input < modes; input++) {
      for (let mode = 0; mode < modes; mode++) {
        const offset = (mode - input + modes) % modes;
        transfer.real[input * modes + mode] = column.real[offset];
        transfer.imag[input * modes + mode] = column.imag[offset];
      }
    }
    return transfer;
  }

  function neighborTransfer(modes, reflectivity) {
    if (!Number.isInteger(modes) || modes < 1 || modes > 128 || !Number.isFinite(reflectivity) || reflectivity < 0 || reflectivity > 1) {
      throw new RangeError('Invalid neighbor interferometer.');
    }
    const transfer = transferMatrix(modes);
    const transmit = Math.sqrt(1 - reflectivity);
    const reflect = Math.sqrt(reflectivity);
    // Two layers of real beam-splitter rotations on alternating adjacent pairs.
    // The lowest and highest pitch do not wrap around to one another.
    for (let input = 0; input < modes; input++) {
      const base = input * modes;
      transfer.real[base + input] = 1;
      for (const start of [0, 1]) {
        for (let mode = start; mode + 1 < modes; mode += 2) {
          const left = transfer.real[base + mode];
          const right = transfer.real[base + mode + 1];
          transfer.real[base + mode] = transmit * left - reflect * right;
          transfer.real[base + mode + 1] = reflect * left + transmit * right;
        }
      }
    }
    return transfer;
  }

  function distributionFor(occupations, transfer, distinguishable = false) {
    const { modes } = transfer;
    if (occupations.length !== modes || occupations.some(count => !Number.isInteger(count) || count < 0)) {
      throw new RangeError('Invalid input occupations.');
    }
    const photons = occupations.reduce((total, count) => total + count, 0);
    if (photons < 1 || photons > 128) throw new RangeError('Invalid photon count.');
    const choose = binomials(modes, photons);
    if (choose[modes + photons - 1][photons] > 3_000_000) throw new RangeError('The circuit exceeds 3 million output states.');
    const weights = distinguishable && Float64Array.from(transfer.real, (re, i) => re * re + transfer.imag[i] ** 2);
    const outputs = new Int32Array(photons);
    const suffix = new Float64Array(photons + 1);
    const creationFactors = Float64Array.from({ length: photons }, (_, count) => Math.sqrt(count + 1));
    let real = Float64Array.of(1);
    let imag = distinguishable ? null : Float64Array.of(0);

    // Apply one creation operator per photon. Repeated input modes require the
    // 1/sqrt(s!) normalization of the input Fock state.
    function addPhoton(count, input, inputMultiplicity) {
      const base = input * modes;
      const normalization = 1 / creationFactors[inputMultiplicity];
      const size = choose[modes + count][count + 1];
      const nextReal = new Float64Array(size);
      const nextImag = imag && new Float64Array(size);
      let source = 0;
      function visit(index, maxMode) {
        if (index >= 0) {
          for (let mode = 0; mode <= maxMode; mode++) {
            outputs[index] = mode;
            visit(index - 1, mode);
          }
          return;
        }
        const re = real[source];
        const im = imag ? imag[source] : 0;
        source++;
        if (re === 0 && im === 0) return;

        // A sorted output list x has rank Σ choose(x[i] + i, i + 1).
        // Precompute suffix ranks with indices shifted by the added photon.
        suffix[count] = 0;
        for (let i = count - 1; i >= 0; i--) suffix[i] = suffix[i + 1] + choose[outputs[i] + i + 1][i + 2];
        let prefix = 0;
        let i = 0;
        for (let mode = 0; mode < modes; mode++) {
          const before = i;
          while (i < count && outputs[i] === mode) {
            prefix += choose[mode + i][i + 1];
            i++;
          }
          const target = prefix + choose[mode + i][i + 1] + suffix[i];
          const offset = base + mode;
          if (weights) nextReal[target] += re * weights[offset];
          else {
            const u = transfer.real[offset];
            const v = transfer.imag[offset];
            const factor = creationFactors[i - before] * normalization;
            nextReal[target] += factor * (u * re - v * im);
            nextImag[target] += factor * (v * re + u * im);
          }
        }
      }
      visit(count - 1, modes - 1);
      real = nextReal;
      imag = nextImag;
    }
    let count = 0;
    for (let input = 0; input < modes; input++) {
      for (let i = 0; i < occupations[input]; i++) addPhoton(count++, input, i);
    }

    let total = 0;
    for (let i = 0; i < real.length; i++) {
      total += imag ? real[i] ** 2 + imag[i] ** 2 : real[i];
      real[i] = total;
    }

    const mass = index => (real[index] - (real[index - 1] ?? 0)) / total;
    return {
      size: real.length,
      total,
      probability(output) {
        if (output.length !== modes || output.reduce((sum, n) => sum + n, 0) !== photons ||
            output.some(n => !Number.isInteger(n) || n < 0)) throw new RangeError('Invalid output occupations.');
        let rank = 0;
        let index = 0;
        for (let mode = 0; mode < modes; mode++) {
          for (let i = 0; i < output[mode]; i++, index++) rank += choose[mode + index][index + 1];
        }
        return mass(rank);
      },
      sample(draw) {
        const threshold = draw * total;
        let low = 0;
        let high = real.length - 1;
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (real[middle] > threshold) high = middle;
          else low = middle + 1;
        }
        const probability = mass(low);
        const occupations = new Uint8Array(modes);
        let rank = low;
        let upper = modes + photons - 2;
        for (let k = photons; k >= 1; k--) {
          while (choose[upper][k] > rank) upper--;
          occupations[upper - k + 1]++;
          rank -= choose[upper][k];
          upper--;
        }
        return { occupations, probability };
      },
    };
  }

  const phraseInputs = (modes, photons) => Array.from({ length: photons }, (_, i) => Math.floor(i * modes / photons));

  function phaseOutputs(modes, photons, phaseDegrees, outputs, distinguishable = false) {
    const inputs = phraseInputs(modes, photons);
    const column = phaseColumn(modes, phaseDegrees);
    return outputs.map(output => {
      // The first occupied input is mode zero. Keep its partial amplitude
      // sums to draw exactly the same paths that build the transfer matrix.
      const points = [[0, 0]];
      pathAmplitude(modes, phaseDegrees * Math.PI / 180, output, points);
      // Inclusion-exclusion for P(at least one photon in this output).
      // For distinct occupied inputs, E[choose(N,k)] is the kth elementary
      // symmetric sum of the single-input weights, times k! for identical bosons.
      const moments = [1];
      for (const input of inputs) {
        const offset = (output - input + modes) % modes;
        const weight = column.real[offset] ** 2 + column.imag[offset] ** 2;
        for (let k = moments.length; k >= 1; k--) {
          moments[k] = (moments[k] ?? 0) + moments[k - 1] * weight * (distinguishable ? 1 : k);
        }
      }
      const chance = moments.slice(1).reduce((sum, moment, i) => sum + (i % 2 ? -moment : moment), 0);
      return { points, noteProbability: Math.max(0, Math.min(1, chance)) };
    });
  }

  function distribution(modes, photons, phaseDegrees, distinguishable = false) {
    if (!Number.isInteger(modes) || modes < 1 || modes > 128 || !Number.isInteger(photons) ||
        photons < 1 || photons > modes || !Number.isFinite(phaseDegrees)) throw new RangeError('Invalid photonic circuit.');
    const input = new Uint8Array(modes);
    for (const mode of phraseInputs(modes, photons)) input[mode] = 1;
    return distributionFor(input, phaseTransfer(modes, phaseDegrees), distinguishable);
  }

  function startingChords() {
    const middle = (chromaticPitches.length - 1) / 2;
    const pitchWeights = chromaticPitches.map((_, mode) => 19 - Math.abs(mode - middle));
    const chords = [];
    let total = 0;
    for (let low = 0; low < pitchWeights.length; low++) {
      for (let mid = low + 1; mid < pitchWeights.length; mid++) {
        for (let high = mid + 1; high < pitchWeights.length; high++) {
          const triad = high - low === 7 && (mid - low === 3 || mid - low === 4);
          total += pitchWeights[low] * pitchWeights[mid] * pitchWeights[high] * (triad ? 6 : 1);
          chords.push({ modes: [low, mid, high], cumulative: total });
        }
      }
    }
    return chords;
  }

  const startingPool = startingChords();
  function startingInput(draw) {
    const limit = draw * startingPool.at(-1).cumulative;
    const chord = startingPool.find(choice => choice.cumulative > limit);
    const occupations = new Uint8Array(chromaticPitches.length);
    for (const mode of chord.modes) occupations[mode] = 1;
    return occupations;
  }

  function voicesFor(occupations, pitches, time, duration) {
    return pitches.flatMap((pitch, index) => {
      const photons = occupations[index];
      return photons ? [{ pitch, time, duration, velocity: Math.min(127, 73 + 25 * (photons - 1)) }] : [];
    });
  }

  function phrase(occupations, pitches) {
    return Array.from({ length: beatCount }, (_, beat) => {
      const time = beat * beatSeconds;
      const start = beat * pitches.length;
      const voices = voicesFor(occupations.subarray(start, start + pitches.length), pitches, time, beatSeconds);
      return { time, voices };
    });
  }

  function feedbackPhrase(input, transfer, distinguishable, draw) {
    return Array.from({ length: feedbackSteps }, (_, step) => {
      const time = step * feedbackStepSeconds;
      const shot = distributionFor(input, transfer, distinguishable).sample(draw());
      const slot = { time, input, shot, voices: voicesFor(shot.occupations, chromaticPitches, time, feedbackStepSeconds) };
      input = shot.occupations;
      return slot;
    });
  }

  const api = { beatCount, beatSeconds, feedbackSteps, feedbackStepSeconds, defaultPreset, presets, distribution, phrase,
    neighborTransfer, distributionFor, startingInput, feedbackPhrase, phaseOutputs };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.PhotonicSequencer = api;
})();
