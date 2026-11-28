const { cpus } = require('node:os');
const { distribution } = require('../photonic.js');

console.log(`${cpus()[0].model} · Node ${process.version} · exact distribution at 240°`);
const cases = [[3, 12], [3, 24], [5, 24], [6, 24], [8, 16], [10, 12], [7, 24], [12, 12]];
console.table(cases.map(([photons, modes]) => {
  const { size } = distribution(modes, photons, 240);
  const times = Array.from({ length: 5 }, () => {
    const start = performance.now();
    const law = distribution(modes, photons, 240);
    const elapsed = performance.now() - start;
    if (Math.abs(law.total - 1) > 1e-9) throw new Error('Output distribution is not normalized.');
    return elapsed;
  }).sort((a, b) => a - b);
  return { photons, modes, outcomes: size, 'median ms': times[2].toFixed(2) };
}));
