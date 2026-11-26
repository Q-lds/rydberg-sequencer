const assert = require('node:assert/strict');

// Independent, small-system oracle: enumerate the full computational basis,
// project out forbidden states, and diagonalize the real symmetric Hamiltonian.
// This uses neither the production basis enumeration, Taylor series, component
// factorization, nor the real/imaginary parity optimization.
function diagonalize(matrix) {
  const size = matrix.length;
  const a = matrix.map(row => [...row]);
  const vectors = Array.from({ length: size }, (_, i) =>
    Array.from({ length: size }, (_, j) => Number(i === j)));
  for (let iteration = 0; iteration < 100 * size * size; iteration++) {
    let p = 0;
    let q = 0;
    let largest = 0;
    for (let i = 0; i < size; i++) {
      for (let j = i + 1; j < size; j++) {
        if (Math.abs(a[i][j]) > largest) {
          largest = Math.abs(a[i][j]);
          p = i;
          q = j;
        }
      }
    }
    if (largest < 1e-14) return { values: a.map((row, i) => row[i]), vectors };
    const tau = (a[q][q] - a[p][p]) / (2 * a[p][q]);
    const tangent = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.hypot(1, tau));
    const c = 1 / Math.hypot(1, tangent);
    const s = tangent * c;
    a[p][p] -= tangent * a[p][q];
    a[q][q] += tangent * a[p][q];
    a[p][q] = a[q][p] = 0;
    for (let k = 0; k < size; k++) {
      if (k !== p && k !== q) {
        const first = c * a[k][p] - s * a[k][q];
        const second = s * a[k][p] + c * a[k][q];
        a[k][p] = a[p][k] = first;
        a[k][q] = a[q][k] = second;
      }
      const first = c * vectors[k][p] - s * vectors[k][q];
      vectors[k][q] = s * vectors[k][p] + c * vectors[k][q];
      vectors[k][p] = first;
    }
  }
  assert.fail('Reference eigensolver failed to converge');
}

function referenceSystem(blocked,
  { evolution = 'resonant', driveSign = 1, positions, tailStrength = 1, omegaT, detuning = 0 } = {}) {
  assert.ok(blocked.length <= 8, 'Dense reference is only intended for small registers');
  if (evolution === 'independent' || evolution === 'rydberg') blocked = blocked.map(() => 0);
  const states = [];
  for (let mask = 0; mask < 2 ** blocked.length; mask++) {
    if (blocked.every((neighbors, site) => !(mask & (1 << site)) || !(mask & neighbors))) states.push(mask);
  }
  // In normalized phrase time, gamma = Omega*T/2, not Omega*T.
  const gamma = omegaT === undefined ? 3.84 / Math.sqrt(Math.max(4, blocked.length)) : omegaT / 2;
  const h = states.map(from => states.map(to => {
    if (from === to) {
      let energy = blocked.reduce((energy, _, site) => {
        if (!(from & (1 << site))) return energy;
        if (evolution === 'detuned') return energy - gamma;
        if (evolution === 'staggered') return energy - gamma * (-1) ** site;
        if (evolution === 'rydberg') return energy - 2 * gamma * detuning;
        return energy;
      }, 0);
      if (evolution === 'long-range') {
        // Independently sum all occupied pair energies in the computational
        // basis. Forbidden close pairs have already been projected out.
        for (let a = 0; a < blocked.length; a++) {
          for (let b = a + 1; b < blocked.length; b++) {
            if (!(from & (1 << a)) || !(from & (1 << b))) continue;
            const r = Math.hypot(positions[a].x - positions[b].x, (positions[a].y - positions[b].y) / 1.8);
            energy += gamma * tailStrength * (22 / r) ** 6;
          }
        }
      }
      if (evolution === 'rydberg') {
        // The full model keeps every basis state and every occupied pair.
        for (let a = 0; a < blocked.length; a++) {
          for (let b = a + 1; b < blocked.length; b++) {
            if (!(from & (1 << a)) || !(from & (1 << b))) continue;
            const x = (positions[a].x - positions[b].x) / 3.6;
            const y = (positions[a].y - positions[b].y) / (3.6 * 1.8);
            energy += 2 * gamma * (865723 / 4) / (x * x + y * y) ** 3;
          }
        }
      }
      return energy;
    }
    const changed = from ^ to;
    return changed !== 0 && (changed & (changed - 1)) === 0 ? driveSign * gamma : 0;
  }));
  const { values, vectors } = diagonalize(h);
  // Check the eigensolver against H itself, before using it as an oracle.
  for (let i = 0; i < states.length; i++) {
    for (let k = 0; k < states.length; k++) {
      const hv = h[i].reduce((total, value, j) => total + value * vectors[j][k], 0);
      assert.ok(Math.abs(hv - values[k] * vectors[i][k]) < 1e-11);
      const inner = vectors.reduce((total, row) => total + row[i] * row[k], 0);
      assert.ok(Math.abs(inner - Number(i === k)) < 1e-11);
    }
  }
  const cache = new Map();
  function unitary(duration) {
    if (cache.has(duration)) return cache.get(duration);
    const re = states.map((_, i) => states.map((_, j) => values.reduce((sum, value, k) =>
      sum + vectors[i][k] * vectors[j][k] * Math.cos(value * duration), 0)));
    const im = states.map((_, i) => states.map((_, j) => values.reduce((sum, value, k) =>
      sum - vectors[i][k] * vectors[j][k] * Math.sin(value * duration), 0)));
    const result = { re, im };
    cache.set(duration, result);
    return result;
  }
  function basis(mask = 0) {
    assert.ok(states.includes(mask));
    return { re: states.map(value => Number(value === mask)), im: states.map(() => 0) };
  }
  function evolve(state, duration) {
    const u = unitary(duration);
    return {
      re: states.map((_, i) => states.reduce((sum, _, j) =>
        sum + u.re[i][j] * state.re[j] - u.im[i][j] * state.im[j], 0)),
      im: states.map((_, i) => states.reduce((sum, _, j) =>
        sum + u.im[i][j] * state.re[j] + u.re[i][j] * state.im[j], 0)),
    };
  }
  function probabilities(state) {
    return states.map((_, i) => state.re[i] ** 2 + state.im[i] ** 2);
  }
  function probe(state, site, strength, outcome) {
    const factors = states.map(mask => Math.sqrt((1 + outcome * strength * (mask & (1 << site) ? -1 : 1)) / 2));
    const re = state.re.map((value, i) => value * factors[i]);
    const im = state.im.map((value, i) => value * factors[i]);
    const weight = probabilities({ re, im }).reduce((sum, value) => sum + value, 0);
    const norm = Math.sqrt(weight);
    return { weight, state: { re: re.map(value => value / norm), im: im.map(value => value / norm) } };
  }
  return { count: blocked.length, states, h, unitary, basis, evolve, probabilities, probe };
}

function densityFromState(state) {
  return {
    re: state.re.map((a, i) => state.re.map((b, j) => a * b + state.im[i] * state.im[j])),
    im: state.re.map((a, i) => state.re.map((b, j) => state.im[i] * b - a * state.im[j])),
  };
}

function evolveDensity(rho, u) {
  const size = rho.re.length;
  const left = { re: Array.from({ length: size }, () => Array(size).fill(0)), im: Array.from({ length: size }, () => Array(size).fill(0)) };
  const result = structuredClone(left);
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      for (let k = 0; k < size; k++) {
        left.re[i][j] += u.re[i][k] * rho.re[k][j] - u.im[i][k] * rho.im[k][j];
        left.im[i][j] += u.re[i][k] * rho.im[k][j] + u.im[i][k] * rho.re[k][j];
      }
    }
  }
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      for (let k = 0; k < size; k++) {
        result.re[i][j] += left.re[i][k] * u.re[j][k] + left.im[i][k] * u.im[j][k];
        result.im[i][j] += left.im[i][k] * u.re[j][k] - left.re[i][k] * u.im[j][k];
      }
    }
  }
  return result;
}

// Summing the two diagonal Kraus outcomes preserves populations and multiplies
// coherence between opposite local bits by sqrt(1-strength^2).
function unobservedProbe(rho, states, site, strength) {
  const factor = Math.sqrt(1 - strength ** 2);
  return Object.fromEntries(['re', 'im'].map(part => [part, rho[part].map((row, i) =>
    row.map((value, j) => value * (((states[i] ^ states[j]) & (1 << site)) ? factor : 1)))]));
}

module.exports = { diagonalize, referenceSystem, densityFromState, evolveDensity, unobservedProbe };
