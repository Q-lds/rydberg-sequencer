(() => {
  const boardRatio = 1.8;
  const blockadeDistance = 22;
  const maxComponentStates = 8192;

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

  function buildComponent(blocked, scale) {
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
    const signs = [1, -1, -1, 1];
    const expansions = new Map();
    const orderLimit = 56 + 2 * Math.max(0, count - 12);
    function probabilities(start, time) {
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
    return { states, probabilities };
  }

  function buildPhysics(blocked) {
    // Disconnected groups evolve independently under the same global drive.
    const scale = 3.84 / Math.sqrt(Math.max(4, blocked.length));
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
      const model = buildComponent(local, scale);
      if (!model) return null;
      components.push({ sites: group, model });
    }
    return components;
  }

  function sample(model, distribution, draw) {
    for (let index = 0; index < distribution.length; index++) {
      draw -= distribution[index];
      if (draw < 0) return model.states[index];
    }
    return model.states.at(-1);
  }

  function readout(model, time, flipPoint, dephased, draw, collapseDraw) {
    if (flipPoint === null || time <= flipPoint) return sample(model, model.probabilities(0, time), draw);
    const after = time - flipPoint;
    if (!dephased) return sample(model, model.probabilities(0, flipPoint - after), draw);
    const collapsed = sample(model, model.probabilities(0, flipPoint), collapseDraw);
    return sample(model, model.probabilities(collapsed, -after), draw);
  }

  function restChance(model, flipPoint, dephased) {
    if (flipPoint === null) return model.probabilities(0, 1)[0];
    if (!dephased) return model.probabilities(0, 2 * flipPoint - 1)[0];
    const midpoint = model.probabilities(0, flipPoint);
    const returnOdds = model.probabilities(0, 1 - flipPoint);
    return midpoint.reduce((sum, value, index) => sum + value * returnOdds[index], 0);
  }

  const physics = { gridPoints, distance, blockade, buildPhysics, readout, restChance };
  if (typeof module === 'object' && module.exports) module.exports = physics;
  else globalThis.RydbergPhysics = physics;
})();
