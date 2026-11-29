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
      flipPoint: null, strength: 0, measureEnding: false, captureState: request.captureState ?? true,
      initialMask: request.initialMask, initialStates: request.initialStates,
      chordDraw: (shot, site) => randomFor(offset + shot + site * 97, 1, request.seed),
    });
  }

  function computeCycle(components, request) {
    if (request.number !== undefined) {
      const { times, seed, number, strength, flipPoint, dephased, initialStates, initialMask, chain, captureState = true } = request;
      if (strength !== null) {
        return physics.weakReadouts(components, times, {
          strength, flipPoint, initialStates, initialMask, measureEnding: !chain, captureState,
          chordDraw: (shot, site) => randomFor(shot + site * 97, number, seed),
          probeDraw: (shot, site) => randomFor(shot * 24 + site, -number, seed),
        });
      }
      if (!captureState) {
        const masks = times.map((time, shot) => components.reduce((mask, { sites, model }) => {
          const index = shot + sites[0] * 97;
          return mask | physics.boardMask(sites, physics.readout(model, time, flipPoint, dephased,
            randomFor(index, number, seed), randomFor(index, -number, seed)));
        }, 0));
        return { masks };
      }
      const frames = times.map((time, shot) => physics.freshReadout(components, time, {
        flipPoint, dephased,
        chordDraw: site => randomFor(shot + site * 97, number, seed),
        collapseDraw: site => randomFor(shot + site * 97, -number, seed),
      }));
      const rest = components.reduce((joint, { model }) => joint * physics.restChance(model, flipPoint, dephased), 1);
      return { frames, masks: frames.map(frame => frame.mask), rest };
    }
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
    const frames = request.captureState === false ? null : [];
    const masks = [];
    let result;
    for (let i = 0; i < request.times.length; i += 2) {
      await yieldTask();
      const times = request.times.slice(i, i + 2);
      const base = i ? request.times[i - 1] : 0;
      result = read(components, times.map(time => time - base), { ...request, initialStates, initialMask }, i);
      frames?.push(...result.frames.map((frame, j) => ({
        ...frame, time: times[j],
        kind: i + j === 0 ? 'initial' : i + j === request.times.length - 1 ? 'boundary' : 'evolution',
      })));
      masks.push(...result.masks);
      initialStates = result.finalStates;
      initialMask = 0;
    }
    return { ...(frames && { frames }), masks, finalStates: result.finalStates, rest: result.rest };
  }

  function createCycleRunner(layout, components) {
    let worker;
    const pending = new Map();
    let nextId = 0;
    let closed = false;
    const yieldTask = () => new Promise((resolve, reject) => setTimeout(() => {
      if (closed) reject(new Error('Playback stopped.'));
      else resolve();
    }, 0));
    const fallback = async request => {
      if (request.number === undefined) return computeInBatches(components, request, yieldTask);
      await yieldTask();
      return computeCycle(components, request);
    };
    if (typeof Worker === 'function') {
      try {
        worker = new Worker('autonomous-worker.js');
        worker.onmessage = ({ data }) => {
          const id = data.id ?? pending.keys().next().value;
          const job = pending.get(id);
          pending.delete(id);
          if (data.error) job?.reject(new Error(data.error));
          else job?.resolve(data.result);
        };
        worker.onerror = event => {
          event.preventDefault();
          worker?.terminate();
          worker = undefined;
          for (const job of pending.values()) {
            if (!closed) fallback(job.request).then(job.resolve, job.reject);
          }
          pending.clear();
        };
        worker.postMessage({ layout });
      } catch {
        worker?.terminate();
        worker = undefined;
      }
    }
    return {
      compute(request) {
        if (closed) return Promise.reject(new Error('Playback stopped.'));
        if (!worker) return fallback(request);
        return new Promise((resolve, reject) => {
          const id = ++nextId;
          pending.set(id, { request, resolve, reject });
          try { worker.postMessage({ id, request }); }
          catch (error) {
            pending.delete(id);
            reject(error);
          }
        });
      },
      close() {
        closed = true;
        worker?.terminate();
        for (const job of pending.values()) job.reject(new Error('Playback stopped.'));
        pending.clear();
      },
    };
  }

  const api = { randomFor, computeCycle, computeInBatches, createCycleRunner };
  if (node) module.exports = api;
  else globalThis.RydbergAutonomous = api;
})();
