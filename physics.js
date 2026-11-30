(() => {
  const boardRatio = 1.8;
  const blockadeDistance = 22;
  const maxComponentStates = 8192;
  const unitsPerMicrometer = 3.6;
  const minRydbergSpacing = 5;
  const maxRydbergAtoms = 6;
  const maxControlledAtoms = 8;
  // C6 / ℏ = 865723 rad µm^6/µs and Ω = 4 rad/µs in the reference study.
  const rydbergShiftAt5um = 865723 / (4 * minRydbergSpacing ** 6);
  const evolutions = Object.freeze({
    resonant: Object.freeze({ name: 'Resonant blockade', blockade: true, detuned: false,
      description: 'The drive is tuned to the atoms’ resonance. Solid links rule out playing both pitches in a single sample. Move linked atoms apart to make those chords possible. Release tails can still overlap across samples.' }),
    detuned: Object.freeze({ name: 'Detuned blockade', blockade: true, detuned: true,
      description: 'The drive is offset from resonance by the same amount for every atom (Δ = Ω/2). This changes the odds of chords and rests over time. Solid links still rule out pairs.' }),
    staggered: Object.freeze({ name: 'Alternating detuning', blockade: true, detuned: true,
      description: 'The energy offset alternates +Ω/2 and −Ω/2 in ascending pitch order, starting positive on the lowest note. This changes the odds of allowed chords. Solid links still rule out pairs.' }),
    independent: Object.freeze({ name: 'Independent atoms', blockade: false, detuned: false,
      description: 'Spacing has no effect because the atoms evolve independently. They share the same drive, so their excitation chances can peak together and all pitches can play in one chord.' }),
    'long-range': Object.freeze({ name: 'Blockade + long-range tails', blockade: true, detuned: false, interactions: true,
      description: 'Solid links still rule out pairs. Farther apart, atoms can play together, and their weaker interaction changes the odds of chords and rests. Dashed lines show those interactions.' }),
    rydberg: Object.freeze({ name: 'Full Rydberg', blockade: false, detuned: true,
      description: 'Every pair interacts, more strongly at shorter distances. Nearby pitches can still play together. Move atoms or adjust Global detuning to change the odds of those chords.' }),
    controlled: Object.freeze({ name: 'Quantum-controlled reversal', blockade: true, detuned: false,
      description: 'A silent controller qubit can reverse the drive and change which chords are likely. At zero Controller coupling, the array follows ordinary resonant blockade.' }),
  });

  function gridPoints(count) {
    const rectangle = (columns, rows) => rows.flatMap(y => columns.map(x => ({ x, y })));
    return [
      ...rectangle([26, 42, 58, 74], [37, 63]),
      ...rectangle([10, 90], [37, 63]),
      ...rectangle([10, 26, 42, 58, 74, 90], [12, 88]),
    ].slice(0, count);
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, (a.y - b.y) / boardRatio);
  }

  function rydbergBoardPoint(x, y) {
    return { x: 50 + x * unitsPerMicrometer, y: 50 + y * unitsPerMicrometer * boardRatio };
  }

  function rydbergLayoutIssue(positions) {
    if (positions.length > maxRydbergAtoms) return `Full Rydberg supports up to ${maxRydbergAtoms} atoms. Remove atoms or load the conductor preset.`;
    const minimum = minRydbergSpacing * unitsPerMicrometer;
    if (positions.some((point, i) => positions.slice(0, i).some(other => distance(point, other) < minimum - 1e-9))) {
      return `Full Rydberg needs at least ${minRydbergSpacing} µm between atoms. Spread the atoms apart or load the conductor preset.`;
    }
    return '';
  }

  function rydbergPairs(positions, shiftAt5um) {
    const pairs = [];
    for (let a = 0; a < positions.length; a++) {
      for (let b = a + 1; b < positions.length; b++) {
        const radius = distance(positions[a], positions[b]) / unitsPerMicrometer;
        // The shared solver takes diagonal terms in units of Ω/2.
        pairs.push({ a, b, coupling: 2 * shiftAt5um * (minRydbergSpacing / radius) ** 6 });
      }
    }
    return pairs;
  }

  function blockade(points) {
    const bonds = [];
    const blocked = points.map(() => 0);
    points.forEach((point, a) => {
      for (let b = a + 1; b < points.length; b++) {
        const other = points[b];
        if (distance(point, other) >= blockadeDistance) continue;
        blocked[a] |= 1 << b;
        blocked[b] |= 1 << a;
        bonds.push([a, b]);
      }
    });
    return { bonds, blocked };
  }

  // Couplings are expressed in units of Omega/2. Close pairs are excluded by
  // the ideal blockade projection; every remaining pair keeps its 1/r^6 tail.
  function interactionPairs(points, strength = 1) {
    if (!Number.isFinite(strength) || strength < 0 || strength > 3) throw new RangeError('Tail strength must be between 0 and 3.');
    if (!Array.isArray(points) || points.some(point => !Number.isFinite(point?.x) || !Number.isFinite(point?.y))) {
      throw new TypeError('Long-range interactions require finite atom positions.');
    }
    const pairs = [];
    for (let a = 0; a < points.length; a++) {
      for (let b = a + 1; b < points.length; b++) {
        const radius = distance(points[a], points[b]);
        if (radius < blockadeDistance || strength === 0) continue;
        pairs.push({ a, b, coupling: strength * (blockadeDistance / radius) ** 6 });
      }
    }
    return pairs;
  }

  function buildComponent(blocked, scale, detunings, pairs = [], explicitDuration = false, controller = null) {
    const count = blocked.length;
    const states = [];
    function enumerate(available, state) {
      if (!available) {
        if (states.length === maxComponentStates) return false;
        states.push(state);
        return true;
      }
      const bit = available & -available;
      const site = 31 - Math.clz32(bit);
      const remaining = available ^ bit;
      return enumerate(remaining, state) && enumerate(remaining & ~blocked[site], state | bit);
    }
    if (!enumerate((1 << count) - 1, 0)) return null;
    const indexes = new Map(states.map((state, index) => [state, index]));
    const flips = states.map(state => blocked.map((_, site) => indexes.get(state ^ (1 << site))).filter(index => index !== undefined));
    if (controller) {
      const { bit, coupling } = controller;
      // Z_a multiplies each musical flip by the sign of its controller sector.
      // An edge that flips only the controller has weight g/Ω in both directions.
      const weights = flips.map((row, i) => row.map(j => {
        if ((states[i] ^ states[j]) === bit) return coupling;
        return (states[i] & bit) ? -1 : 1;
      }));
      const model = buildComplexModel(states, indexes, flips, scale, detunings, pairs, weights);
      return { ...model, controllerBit: bit, controllerOnlyIndex: indexes.get(bit) };
    }
    if (pairs.length || detunings.some(value => value !== 0)) return buildComplexModel(states, indexes, flips, scale, detunings, pairs);
    const signs = [1, -1, -1, 1];
    const expansions = new Map();
    const orderLimit = 56 + 2 * Math.max(0, count - 12);
    function probabilities(start, time) {
      if (explicitDuration) return populations(advance(initial(start), time));
      const index = indexes.get(start);
      let terms = expansions.get(index);
      if (!terms) {
        const initial = new Float64Array(states.length);
        initial[index] = 1;
        terms = [initial];
        for (let order = 1; order <= orderLimit; order++) {
          const previous = terms[order - 1];
          const next = new Float64Array(states.length);
          for (let i = 0; i < flips.length; i++) {
            let total = 0;
            for (const neighbor of flips[i]) total += previous[neighbor];
            next[i] = total * (scale / order);
          }
          terms.push(next);
        }
        if (expansions.size >= 3) expansions.delete([...expansions.keys()].find(key => key !== 0));
        expansions.set(index, terms);
      }
      // The state graph is bipartite. Each amplitude has a fixed real or imaginary parity.
      const amplitude = terms[0].slice();
      let power = 1;
      for (let order = 1; order < terms.length; order++) {
        power *= Math.abs(time);
        const factor = power * signs[order % 4];
        const term = terms[order];
        for (let i = 0; i < amplitude.length; i++) amplitude[i] += factor * term[i];
      }
      return amplitude.map(value => value * value);
    }
    // Store psi_b = x_b on even configurations and psi_b = i*x_b on odd ones.
    // Starting all off, the resonant drive and real diagonal Kraus probes preserve
    // this subspace. Schrödinger evolution then gives dx/du = gamma*D*A*x,
    // with D = +1 on even configurations and -1 on odd ones.
    const driveSigns = states.map(mask => {
      let sign = 1;
      for (; mask; mask &= mask - 1) sign = -sign;
      return sign;
    });

    function advanceStep(state, area, bound) {
      const result = state.slice();
      let term = state.slice();
      let next = new Float64Array(state.length);
      for (let order = 1; order <= orderLimit; order++) {
        let largest = 0;
        const factor = area / order;
        for (let i = 0; i < flips.length; i++) {
          let total = 0;
          for (const neighbor of flips[i]) total += term[neighbor];
          next[i] = driveSigns[i] * factor * total;
          result[i] += next[i];
          largest = Math.max(largest, Math.abs(next[i]));
        }
        // Once successive terms shrink by at least half, the omitted tail is bounded.
        if (order >= 2 * bound && largest < 1e-15) break;
        [term, next] = [next, term];
      }
      return result;
    }

    const maxDegree = Math.max(...flips.map(neighbors => neighbors.length));
    function advance(state, duration, driveSign = 1) {
      const area = scale * duration * driveSign;
      if (area === 0) return state;
      const bound = Math.abs(area) * maxDegree;
      const steps = explicitDuration ? Math.max(1, Math.ceil(bound / 2)) : 1;
      for (let part = 0; part < steps; part++) state = advanceStep(state, area / steps, bound / steps);
      return state;
    }

    function initial(start = 0) {
      if (!indexes.has(start)) throw new RangeError('Initial configuration violates blockade.');
      const state = new Float64Array(states.length);
      state[indexes.get(start)] = 1;
      return state;
    }
    const populations = state => state.map(amplitude => amplitude ** 2);
    return { states, indexOf: mask => indexes.get(mask), probabilities, advance, initial, populations, reversible: true };
  }

  function buildComplexModel(states, indexes, flips, scale, detunings, pairs, weights = null) {
    const size = states.length;
    const diagonal = states.map(mask => detunings.reduce((energy, value, site) =>
      energy - ((mask & (1 << site)) ? scale * value : 0), 0) + pairs.reduce((energy, { a, b, coupling }) =>
      energy + ((mask & (1 << a)) && (mask & (1 << b)) ? scale * coupling : 0), 0));
    const bound = Math.max(...diagonal.map((energy, i) => Math.abs(energy) + scale * (weights
      ? weights[i].reduce((sum, weight) => sum + Math.abs(weight), 0) : flips[i].length)));
    const cache = new Map();
    function initial(start = 0) {
      if (!indexes.has(start)) throw new RangeError('Initial configuration violates blockade.');
      const re = new Float64Array(size);
      re[indexes.get(start)] = 1;
      return { re, im: new Float64Array(size) };
    }
    const populations = state => state.re.map((value, i) => value ** 2 + state.im[i] ** 2);

    // Diagonal energies create general complex amplitudes. Apply exp(-i*H*duration)
    // with sparse Taylor steps, keeping each step's row-norm bound <= 2.
    // Only the off-diagonal drive is multiplied by driveSign; diagonal energies stay on.
    function advance(state, duration, driveSign = 1) {
      if (weights && driveSign !== 1) throw new RangeError('Controller evolution requires its fixed drive sign.');
      if (duration === 0) return state;
      const steps = Math.max(1, Math.ceil(Math.abs(duration) * bound / 2));
      const step = duration / steps;
      const drive = driveSign * scale;
      const result = { re: state.re.slice(), im: state.im.slice() };
      let term = { re: new Float64Array(size), im: new Float64Array(size) };
      let next = { re: new Float64Array(size), im: new Float64Array(size) };
      for (let part = 0; part < steps; part++) {
        term.re.set(result.re);
        term.im.set(result.im);
        for (let order = 1; order <= 40; order++) {
          const factor = step / order;
          let largest = 0;
          for (let i = 0; i < size; i++) {
            let re = diagonal[i] * term.re[i];
            let im = diagonal[i] * term.im[i];
            const neighbors = flips[i];
            const rowWeights = weights?.[i];
            for (let j = 0; j < neighbors.length; j++) {
              const weight = rowWeights ? drive * rowWeights[j] : drive;
              re += weight * term.re[neighbors[j]];
              im += weight * term.im[neighbors[j]];
            }
            next.re[i] = factor * im;
            next.im[i] = -factor * re;
            result.re[i] += next.re[i];
            result.im[i] += next.im[i];
            largest = Math.max(largest, Math.abs(next.re[i]), Math.abs(next.im[i]));
          }
          if (order >= 4 && largest < 1e-16) break;
          [term, next] = [next, term];
        }
      }
      return result;
    }

    function cached(key, calculate) {
      if (!cache.has(key)) {
        if (cache.size >= 48) cache.delete(cache.keys().next().value);
        cache.set(key, calculate());
      }
      return cache.get(key);
    }
    function probabilities(start, duration, driveSign = 1) {
      return cached(`${start}:${duration}:${driveSign}`, () => populations(advance(initial(start), duration, driveSign)));
    }
    function echo(time, flipPoint) {
      return cached(`echo:${time}:${flipPoint}`, () => {
        const before = advance(initial(), flipPoint);
        return populations(advance(before, time - flipPoint, -1));
      });
    }
    return { states, indexOf: mask => indexes.get(mask), probabilities, advance, initial, populations, echo, reversible: false };
  }

  function buildPhysics(blocked, evolution = 'resonant',
    { positions, tailStrength = 1, omegaT, detuning = 0, rydbergStrength = rydbergShiftAt5um, controlCoupling = 2 } = {}) {
    if (!Object.hasOwn(evolutions, evolution)) throw new RangeError(`Unknown evolution: ${evolution}`);
    if (!evolutions[evolution].blockade) blocked = blocked.map(() => 0);
    // Disconnected groups evolve independently under the same global drive.
    // u = t/T and scale = gamma = Omega*T/2 for H/hbar = (Omega/2)*A.
    if (omegaT !== undefined && (!Number.isFinite(omegaT) || omegaT <= 0)) {
      throw new RangeError('Evolution duration ΩT must be positive and finite.');
    }
    const scale = omegaT === undefined ? 3.84 / Math.sqrt(Math.max(4, blocked.length)) : omegaT / 2;
    if (evolution === 'controlled') {
      if (!Number.isFinite(controlCoupling) || controlCoupling < 0 || controlCoupling > 8) {
        throw new RangeError('Controller coupling g/Ω must be between 0 and 8.');
      }
      if (blocked.length > maxControlledAtoms) return null;
      if (!blocked.length) return [];
      // The same controller acts on every musical atom, even across disconnected groups.
      const joint = [...blocked, 0];
      const model = buildComponent(joint, scale, joint.map(() => 0), [], true,
        { bit: 1 << blocked.length, coupling: controlCoupling });
      return [{ sites: joint.map((_, site) => site), model }];
    }
    if (evolution === 'rydberg') {
      if (!Array.isArray(positions) || positions.length !== blocked.length ||
          positions.some(point => !Number.isFinite(point?.x) || !Number.isFinite(point?.y))) {
        throw new TypeError('Full Rydberg requires a finite position for each atom.');
      }
      if (!Number.isFinite(detuning) || !Number.isFinite(rydbergStrength) || rydbergStrength < 0) {
        throw new RangeError('Full Rydberg requires finite detuning and a nonnegative interaction strength.');
      }
      if (rydbergLayoutIssue(positions)) return null;
      if (!positions.length) return [];
      const pairs = rydbergStrength === 0 ? [] : rydbergPairs(positions, rydbergStrength);
      const model = buildComponent(blocked, scale, blocked.map(() => 2 * detuning), pairs, true);
      return [{ sites: blocked.map((_, site) => site), model }];
    }
    if (evolution === 'long-range') {
      const pairs = interactionPairs(positions, tailStrength);
      if (positions.length !== blocked.length || blockade(positions).blocked.some((mask, i) => mask !== blocked[i])) {
        throw new RangeError('Atom positions must match the blockade graph.');
      }
      if (pairs.length) {
        // Even disconnected blockade groups interact through their tails. Evolve
        // the whole allowed register jointly, with no artificial distance cutoff.
        const model = buildComponent(blocked, scale, blocked.map(() => 0), pairs);
        return model ? [{ sites: blocked.map((_, site) => site), model }] : null;
      }
    }
    const components = [];
    const visited = new Set();
    for (let site = 0; site < blocked.length; site++) {
      if (visited.has(site)) continue;
      const group = [site];
      visited.add(site);
      for (const head of group) {
        for (let neighbors = blocked[head]; neighbors; neighbors &= neighbors - 1) {
          const neighbor = 31 - Math.clz32(neighbors & -neighbors);
          if (visited.has(neighbor)) continue;
          group.push(neighbor);
          visited.add(neighbor);
        }
      }
      const local = group.map(from => group.reduce((mask, to, index) => mask | ((blocked[from] & (1 << to)) ? 1 << index : 0), 0));
      // Use the original register index for alternating detuning, even after
      // connected-component traversal has reordered the local atom indices.
      const detunings = group.map(site => evolution === 'detuned' ? 1 : evolution === 'staggered' ? (site % 2 ? -1 : 1) : 0);
      const model = buildComponent(local, scale, detunings, [], omegaT !== undefined);
      if (!model) return null;
      components.push({ sites: group, model });
    }
    return components;
  }

  function sample(model, distribution, draw) {
    // Account for roundoff in the norm without selecting a zero-weight state.
    draw *= distribution.reduce((sum, value) => sum + value, 0);
    let last;
    for (let index = 0; index < distribution.length; index++) {
      if (distribution[index] > 0) last = model.states[index];
      draw -= distribution[index];
      if (draw < 0) return model.states[index];
    }
    return last;
  }

  function readout(model, time, flipPoint, dephased, draw, collapseDraw) {
    if (flipPoint === null || time <= flipPoint) return sample(model, model.probabilities(0, time), draw);
    const after = time - flipPoint;
    if (!dephased) return sample(model, coherentProbabilities(model, time, flipPoint), draw);
    const collapsed = sample(model, model.probabilities(0, flipPoint), collapseDraw);
    return sample(model, model.probabilities(collapsed, after, -1), draw);
  }

  function coherentProbabilities(model, time, flipPoint) {
    return model.reversible ? model.probabilities(0, 2 * flipPoint - time) : model.echo(time, flipPoint);
  }

  // The controller is sampled jointly but silent. Either controller state
  // paired with the musical vacuum is an audible rest.
  const restPopulation = (model, distribution) => distribution[0] + (distribution[model.controllerOnlyIndex] ?? 0);

  function restChance(model, flipPoint, dephased) {
    if (flipPoint === null) return restPopulation(model, model.probabilities(0, 1));
    if (!dephased) return restPopulation(model, coherentProbabilities(model, 1, flipPoint));
    const midpoint = model.probabilities(0, flipPoint);
    // Both H signs are real symmetric, so return and outward transition odds
    // agree, even though changing the drive sign no longer reverses all of H.
    const returnOdds = model.probabilities(0, 1 - flipPoint, -1);
    const controllerOnlyOdds = model.controllerBit && model.probabilities(model.controllerBit, 1 - flipPoint, -1);
    return midpoint.reduce((sum, value, index) => sum + value * (returnOdds[index] + (controllerOnlyOdds?.[index] ?? 0)), 0);
  }

  function applyProbe(states, state, site, strength, draw) {
    const real = state.re || state;
    const imaginary = state.im;
    const bit = 1 << site;
    let ground = 0;
    let excited = 0;
    for (let i = 0; i < states.length; i++) {
      const weight = real[i] ** 2 + (imaginary ? imaginary[i] ** 2 : 0);
      if (states[i] & bit) excited += weight;
      else ground += weight;
    }

    const high = (1 + strength) / 2;
    const low = (1 - strength) / 2;
    const groundSignal = high * ground + low * excited;
    const favorsGround = draw * (ground + excited) < groundSignal;
    const outcomeWeight = favorsGround ? groundSignal : low * ground + high * excited;
    const groundFactor = Math.sqrt((favorsGround ? high : low) / outcomeWeight);
    const excitedFactor = Math.sqrt((favorsGround ? low : high) / outcomeWeight);
    for (let i = 0; i < states.length; i++) {
      const factor = states[i] & bit ? excitedFactor : groundFactor;
      real[i] *= factor;
      if (imaginary) imaginary[i] *= factor;
    }
    return { outcome: favorsGround ? 0 : 1, probability: outcomeWeight / (ground + excited) };
  }

  function createWeakPair() {
    // In the symmetric blockade subspace the state is g|00⟩ − i e|Ψ+⟩.
    // The resonant drive rotates the two real coefficients between probes.
    const basis = [0, 1];
    const state = [Math.SQRT1_2, Math.SQRT1_2];
    const cos = Math.cos(Math.PI / 48), sin = Math.sin(Math.PI / 48);
    let shots = 0;
    return {
      get shots() { return shots; },
      measure(strength, draw) {
        if (shots > 0) {
          const [g, e] = state;
          state[0] = cos * g - sin * e;
          state[1] = sin * g + cos * e;
        }
        const before = Math.min(1, state[1] ** 2);
        // Bit 1 labels the collective Bell state in this basis.
        const { outcome } = applyProbe(basis, state, 0, strength, draw);
        shots++;
        return { outcome, before, after: Math.min(1, state[1] ** 2) };
      },
    };
  }

  function boardMask(sites, mask) {
    return sites.reduce((current, site, local) => current | ((mask & (1 << local)) ? 1 << site : 0), 0);
  }

  function emptySummary(count) {
    return { probabilities: Array(count).fill(0), rest: 1, _factors: [],
      configurations: [{ mask: 0, probability: 1, phase: 0 }] };
  }

  function basisSummary(mask, count, silentMask = 0) {
    return { probabilities: Array.from({ length: count }, (_, site) => Number(!!(mask & (1 << site)))),
      rest: Number((mask & ~silentMask) === 0), configurations: [{ mask, probability: 1, phase: 0 }] };
  }

  // Keep only the six most probable configurations. A top-six product cannot
  // use a factor below that factor's top six, so this bounded merge is exact
  // even for 24 independent atoms without enumerating 2^24 joint states.
  function appendSummary(summary, sites, model, state, probabilities = model.populations(state)) {
    summary._factors.push({ sites, model, probabilities });
    const leaders = [];
    for (let i = 0; i < model.states.length; i++) {
      const probability = probabilities[i];
      let mask = model.states[i];
      for (let bits = mask; bits; bits &= bits - 1) {
        const local = 31 - Math.clz32(bits & -bits);
        summary.probabilities[sites[local]] += probability;
      }
      if (probability <= 0) continue;
      if (leaders.length === 6 && probability < leaders.at(-1).probability) continue;
      const candidate = { index: i, mask, globalMask: boardMask(sites, mask), probability };
      const at = leaders.findIndex(other => probability > other.probability || (probability === other.probability && candidate.globalMask < other.globalMask));
      if (at !== -1) leaders.splice(at, 0, candidate);
      else if (leaders.length < 6) leaders.push(candidate);
      if (leaders.length > 6) leaders.pop();
    }
    const local = leaders.map(({ index, mask, globalMask, probability }) => {
      let phase;
      if (state.re) phase = Math.atan2(state.im[index], state.re[index]);
      else {
        let odd = false;
        for (let bits = mask; bits; bits &= bits - 1) odd = !odd;
        phase = Math.atan2(odd ? state[index] : 0, odd ? 0 : state[index]);
      }
      return { mask: globalMask, probability, phase };
    });
    summary.configurations = summary.configurations.flatMap(left => local.map(right => ({
      mask: left.mask | right.mask, probability: left.probability * right.probability, phase: left.phase + right.phase,
    }))).sort((a, b) => b.probability - a.probability || a.mask - b.mask).slice(0, 6);
    summary.rest *= restPopulation(model, probabilities);
  }

  function relativePhases(summary) {
    const reference = summary.configurations[0]?.phase || 0;
    for (const configuration of summary.configurations) {
      const difference = configuration.phase - reference;
      configuration.phase = Math.atan2(Math.sin(difference), Math.cos(difference));
    }
    return summary;
  }

  function completeFrame(frame) {
    const masks = [...new Set([...frame.before.configurations, ...frame.after.configurations].map(item => item.mask))];
    for (const summary of [frame.before, frame.after]) {
      relativePhases(summary);
      summary.weights = Object.fromEntries(masks.map(mask => [mask, summary._factors
        ? summary._factors.reduce((joint, { sites, model, probabilities }) => {
          const local = sites.reduce((bits, site, i) => bits | ((mask & (1 << site)) ? 1 << i : 0), 0);
          return joint * (probabilities[model.indexOf(local)] || 0);
        }, 1) : (summary.configurations.find(item => item.mask === mask)?.probability || 0)]));
      // Keep only bounded display summaries, not the full probability vectors.
      delete summary._factors;
    }
    return frame;
  }

  function registerSize(components) {
    return components.reduce((count, { sites }) => Math.max(count, ...sites.map(site => site + 1)), 0);
  }

  function silentMask(components) {
    return components.reduce((mask, { sites, model }) => mask | boardMask(sites, model.controllerBit ?? 0), 0);
  }

  function freshReadout(components, time, { flipPoint, dephased, chordDraw, collapseDraw }) {
    const count = registerSize(components);
    const frame = { time, kind: 'fresh-readout', before: emptySummary(count), outcomes: [],
      sampleProbability: 1, mask: 0, dephasedMask: null };
    for (const { sites, model } of components) {
      const draw = chordDraw(sites[0]);
      const collapse = collapseDraw(sites[0]);
      // Use the existing sampler for the audible outcome, then observe its
      // conditional state without drawing any additional random numbers.
      const mask = readout(model, time, flipPoint, dephased, draw, collapse);
      let state;
      if (flipPoint === null || time <= flipPoint) state = model.advance(model.initial(), time);
      else if (dephased) {
        const branch = sample(model, model.probabilities(0, flipPoint), collapse);
        frame.dephasedMask = (frame.dephasedMask || 0) | boardMask(sites, branch);
        state = model.advance(model.initial(branch), time - flipPoint, -1);
      } else state = model.advance(model.advance(model.initial(), flipPoint), time - flipPoint, -1);
      const probabilities = model.populations(state);
      appendSummary(frame.before, sites, model, state, probabilities);
      frame.sampleProbability *= probabilities[model.indexOf(mask)];
      frame.mask |= boardMask(sites, mask);
    }
    frame.after = basisSummary(frame.mask, count, silentMask(components));
    frame.outcomes = frame.after.probabilities;
    return completeFrame(frame);
  }

  function copyInitialState(model, state) {
    const size = model.states.length;
    const arrays = model.reversible ? [state] : [state?.re, state?.im];
    if (arrays.some(values => !ArrayBuffer.isView(values) || values.length !== size ||
        !values.every(Number.isFinite))) throw new TypeError('Carried state does not match this model.');
    const norm = arrays.reduce((total, values) => total + values.reduce((sum, value) => sum + value ** 2, 0), 0);
    if (Math.abs(norm - 1) > 1e-8) throw new RangeError('Carried state must have unit norm.');
    return model.reversible ? Float64Array.from(state)
      : { re: Float64Array.from(state.re), im: Float64Array.from(state.im) };
  }

  function weakReadouts(components, times, { flipPoint, strength, chordDraw, probeDraw, initialMask = 0,
      initialStates = null, measureEnding = true, captureState = false }) {
    const registerMask = components.reduce((mask, { sites }) => sites.reduce((bits, site) => bits | (1 << site), mask), 0);
    if (!Number.isInteger(initialMask) || initialMask < 0 || (initialMask & registerMask) !== initialMask) {
      throw new RangeError('Initial configuration contains unknown atoms.');
    }
    if (initialStates !== null && (!Array.isArray(initialStates) || initialStates.length !== components.length)) {
      throw new TypeError('Provide one carried state per component.');
    }
    if (initialStates !== null && initialMask !== 0) throw new RangeError('Choose a basis configuration or carried states, not both.');
    const masks = times.map(() => 0);
    const finalStates = [];
    const last = times.length - 1;
    const count = registerSize(components);
    const frames = captureState ? times.map((time, index) => ({ time,
      kind: index === 0 ? 'initial' : index === last ? (measureEnding ? 'measurement' : 'boundary') : strength > 0 ? 'probe' : 'evolution',
      strength, before: emptySummary(count), after: emptySummary(count), outcomes: Array(count).fill(null),
      sampleProbability: 1, outcomeProbability: 1,
    })) : null;
    let rest = 1;
    for (const [component, { sites, model }] of components.entries()) {
      const local = sites.reduce((mask, site, index) => mask | ((initialMask & (1 << site)) ? 1 << index : 0), 0);
      let state = initialStates === null ? model.initial(local) : copyInitialState(model, initialStates[component]);
      let previous = 0;
      for (const [index, time] of times.entries()) {
        if (flipPoint === null) state = model.advance(state, time - previous);
        else {
          const forward = Math.max(0, Math.min(time, flipPoint) - previous);
          const after = Math.max(0, time - Math.max(previous, flipPoint));
          state = model.advance(model.advance(state, forward), after, -1);
        }
        previous = time;
        if (frames) appendSummary(frames[index].before, sites, model, state);
        // The sound sample never mutates the wavefunction. In measured mode
        // its ending configuration seeds the next pass; quantum chains instead
        // pass the full final state on without a boundary measurement.
        if (strength > 0 && index > 0 && index < last) {
          for (const [local, site] of sites.entries()) {
            const outcome = applyProbe(model.states, state, local, strength, probeDraw(index, site));
            if (frames) {
              frames[index].outcomes[site] = outcome.outcome;
              frames[index].outcomeProbability *= outcome.probability;
            }
          }
        }
        const probabilities = model.populations(state);
        const mask = sample(model, probabilities, chordDraw(index, sites[0]));
        masks[index] |= boardMask(sites, mask);
        if (frames) {
          if (index !== last || !measureEnding) appendSummary(frames[index].after, sites, model, state, probabilities);
          frames[index].sampleProbability *= probabilities[model.indexOf(mask)];
        }
        if (index === last) rest *= restPopulation(model, probabilities);
      }
      if (!measureEnding) finalStates.push(state);
    }
    if (frames) {
      for (const [index, frame] of frames.entries()) {
        frame.mask = masks[index];
        if (index === last && measureEnding) {
          frame.after = basisSummary(frame.mask, count, silentMask(components));
          frame.outcomes = frame.after.probabilities;
        }
        completeFrame(frame);
      }
      return measureEnding ? { masks, rest, frames } : { masks, rest, frames, finalStates };
    }
    return measureEnding ? { masks, rest } : { masks, rest, finalStates };
  }

  const physics = { evolutions, gridPoints, distance, blockade, blockadeDistance, unitsPerMicrometer, interactionPairs, buildPhysics, readout, restChance,
    rydbergBoardPoint, rydbergLayoutIssue, maxControlledAtoms,
    boardMask, basisSummary, freshReadout, weakReadouts, createWeakPair };
  if (typeof module === 'object' && module.exports) module.exports = physics;
  else globalThis.RydbergPhysics = physics;
})();
