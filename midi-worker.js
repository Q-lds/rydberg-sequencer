importScripts('midi.js');

globalThis.onmessage = ({ data: buffer }) => {
  try {
    postMessage({ song: globalThis.RydbergMidi.parseMidi(buffer) });
  } catch (error) {
    postMessage({ error: error.message });
  }
};
