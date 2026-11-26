importScripts('physics.js', 'autonomous.js');

let components;
globalThis.onmessage = ({ data }) => {
  try {
    if (data.layout) {
      const { blocked, evolution, options } = data.layout;
      components = globalThis.RydbergPhysics.buildPhysics(blocked, evolution, options);
    } else {
      const result = globalThis.RydbergAutonomous.computeCycle(components, data.request);
      postMessage({ result });
    }
  } catch (error) {
    postMessage({ error: error.message });
  }
};
