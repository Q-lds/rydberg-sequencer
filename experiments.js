(() => {
  const node = typeof module === 'object' && module.exports;
  const { rydbergBoardPoint } = node ? require('./physics.js') : globalThis.RydbergPhysics;
  const clock = Object.freeze({ samplesPerCycle: 32, sampleSeconds: .16, omegaT: 24 });
  const point = ([x, y]) => ({ x, y });
  const trimerHeight = 9 * Math.sqrt(3) * 1.8;
  const experiments = {
    scar: {
      pitches: [48, 52, 55, 57, 60, 62, 64, 67, 69, 72],
      // Fold the path to fit the board. Only consecutive sites are linked.
      positions: [[10, 16], [30, 16], [50, 16], [70, 16], [88, 33],
        [88, 67], [70, 84], [50, 84], [30, 84], [10, 84]].map(point),
      initial: '1010101010',
      evolution: 'resonant',
    },
    superatoms: {
      pitches: [48, 55, 59, 64, 67, 71],
      positions: [[28, 14], [63, 14], [81, 14],
        [50, 70 - 2 * trimerHeight / 3], [41, 70 + trimerHeight / 3], [59, 70 + trimerHeight / 3]].map(point),
      initial: '000000',
      evolution: 'resonant',
      tailStrength: 2,
    },
    conductor: {
      pitches: [48, 52, 55, 64, 67],
      // Coordinates in µm, in ascending pitch order: conductor, far, near.
      positions: [[0, 0], [-10, -2.5], [-10, 2.5], [6, -2.5], [6, 2.5]].map(([x, y]) => rydbergBoardPoint(x, y)),
      initial: '00000',
      evolution: 'rydberg',
      detuning: 0,
    },
    reversal: {
      pitches: [48, 52, 55, 60, 64, 67],
      positions: [10, 26, 42, 58, 74, 90].map(x => ({ x, y: 50 })),
      initial: '000000',
      evolution: 'controlled',
      controlCoupling: 2,
    },
  };
  const configurationMask = bits => [...bits].reduce((mask, bit, site) => mask | (bit === '1' ? 1 << site : 0), 0);
  const api = { clock, experiments, configurationMask };
  if (node) module.exports = api;
  else globalThis.RydbergExperiments = api;
})();
