(() => {
  const node = typeof module === 'object' && module.exports;
  const physics = node ? require('./physics.js') : globalThis.RydbergPhysics;

  function randomFor(index, number, sampleSeed = 0) {
    let seed = Math.imul(index + 57, 0x9e3779b1) ^ Math.imul(number, 0x85ebca6b) ^ sampleSeed;
    seed = Math.imul(seed ^ (seed >>> 16), 0x7feb352d);
    seed = Math.imul(seed ^ (seed >>> 15), 0x846ca68b);
    return ((seed ^ (seed >>> 16)) >>> 0) / 4294967296;
  }

  function read(components, times, request, offset = 0) {
    return physics.weakReadouts(components, times, {
      flipPoint: null, strength: 0, measureEnding: false, captureState: true,
      initialMask: request.initialMask, initialStates: request.initialStates,
      chordDraw: (shot, site) => randomFor(offset + shot + site * 97, 1, request.seed),
    });
  }

  function computeCycle(components, request) {
    const initialStates = request.skip ? components.map(({ model }, i) => model.advance(request.initialStates[i], request.skip))
      : request.initialStates;
    return read(components, request.times, { ...request, initialStates });
  }

  // Local file playback may not have workers. Yield between small batches
  // while preserving the same amplitudes, tick indices and sample seed.
  async function computeInBatches(components, request, yieldTask) {
    let { initialStates, initialMask } = request;
    const step = request.times[1];
    for (let i = 0; i < request.skip; i += step) {
      await yieldTask();
      initialStates = components.map(({ model }, k) => model.advance(initialStates[k], step));
    }
    const frames = [];
    const masks = [];
    let result;
    for (let i = 0; i < request.times.length; i += 2) {
      await yieldTask();
      const times = request.times.slice(i, i + 2);
      const base = i ? request.times[i - 1] : 0;
      result = read(components, times.map(time => time - base), { ...request, initialStates, initialMask }, i);
      frames.push(...result.frames.map((frame, j) => ({
        ...frame, time: times[j],
        kind: i + j === 0 ? 'initial' : i + j === request.times.length - 1 ? 'boundary' : 'evolution',
      })));
      masks.push(...result.masks);
      initialStates = result.finalStates;
      initialMask = 0;
    }
    return { frames, masks, finalStates: result.finalStates, rest: result.rest };
  }

  function createCycleRunner(layout, components) {
    let worker;
    let pending;
    let closed = false;
    const yieldTask = () => new Promise((resolve, reject) => setTimeout(() => {
      if (closed) reject(new Error('Playback stopped.'));
      else resolve();
    }, 0));
    const fallback = request => computeInBatches(components, request, yieldTask);
    if (typeof Worker === 'function' && /^https?:$/.test(globalThis.location?.protocol)) {
      try {
        worker = new Worker('autonomous-worker.js');
        worker.onmessage = ({ data }) => {
          const job = pending;
          pending = undefined;
          if (data.error) job?.reject(new Error(data.error));
          else job?.resolve(data.result);
        };
        worker.onerror = event => {
          event.preventDefault();
          worker?.terminate();
          worker = undefined;
          const job = pending;
          pending = undefined;
          if (job && !closed) fallback(job.request).then(job.resolve, job.reject);
        };
        worker.postMessage({ layout });
      } catch {
        worker?.terminate();
        worker = undefined;
      }
    }
    return {
      compute(request) {
        if (!worker) return fallback(request);
        return new Promise((resolve, reject) => {
          pending = { request, resolve, reject };
          worker.postMessage({ request });
        });
      },
      close() {
        closed = true;
        worker?.terminate();
        pending?.reject(new Error('Playback stopped.'));
        pending = undefined;
      },
    };
  }

  const api = { randomFor, computeCycle, computeInBatches, createCycleRunner };
  if (node) module.exports = api;
  else globalThis.RydbergAutonomous = api;
})();
