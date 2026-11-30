(() => {
  const sampleRate = 44100;
  const channels = 2;
  const bytesPerSample = 2;
  const frameBytes = channels * bytesPerSample;
  const headerBytes = 44;
  const mimeType = 'audio/wav';
  const blockFrames = 256 * 128;
  const lookaheadFrames = Math.ceil(.065 * sampleRate);
  const sizeFor = seconds => headerBytes + Math.round(seconds * sampleRate) * frameBytes;

  // Loaded into the audio rendering thread as well as the page.
  function registerCapture() {
    class WavCapture extends AudioWorkletProcessor {
      constructor({ processorOptions: { start, frames, blockFrames, queuedThrough } }) {
        super();
        this.start = start;
        this.end = start + frames;
        this.blockFrames = blockFrames;
        this.queuedThrough = queuedThrough;
        this.next = start;
        this.used = 0;
        this.free = Array.from({ length: 4 }, () => new ArrayBuffer(2 * blockFrames * Float32Array.BYTES_PER_ELEMENT));
        this.port.onmessage = ({ data }) => {
          if (data.buffer) this.free.push(data.buffer);
          if (data.queuedThrough !== undefined) this.queuedThrough = data.queuedThrough;
        };
      }

      process([input], [output]) {
        if (this.finished) return false;
        // The node stays active for every render quantum. Once aligned, count
        // the input frames directly so transient clock readings cannot reorder PCM.
        const first = this.frame ?? currentFrame;
        this.frame = first + output[0].length;
        const end = Math.min(this.end, this.frame);
        let frame = Math.max(this.start, first);
        if (frame >= end) return true;
        if (frame !== this.next) return this.fail(`The WAV audio clock skipped from frame ${this.next} to ${frame}.`);
        if (end > this.queuedThrough) return this.fail('The WAV score scheduler fell behind.');
        const [left, right = left] = input;
        while (frame < end) {
          if (!this.samples) {
            const buffer = this.free.pop();
            if (!buffer) return this.fail('The WAV writer fell behind.');
            this.samples = new Float32Array(buffer);
          }
          const length = Math.min(end - frame, this.blockFrames - this.used);
          const offset = frame - first;
          for (let i = 0; i < length; i++) {
            this.samples[this.used + i] = left?.[offset + i] ?? 0;
            this.samples[this.blockFrames + this.used + i] = right?.[offset + i] ?? 0;
          }
          this.used += length;
          frame += length;
          if (this.used === this.blockFrames || frame === this.end) {
            const { buffer } = this.samples;
            this.port.postMessage({ buffer, frames: this.used }, [buffer]);
            this.samples = null;
            this.used = 0;
          }
        }
        this.next = frame;
        this.finished = frame === this.end;
        // The output stays silent. The inputs contain the full stereo mix.
        return !this.finished;
      }

      fail(error) {
        this.finished = true;
        this.port.postMessage({ error });
        return false;
      }
    }
    registerProcessor('rydberg-wav-capture', WavCapture);
  }

  if (typeof registerProcessor === 'function') {
    registerCapture();
    return;
  }

  function waveHeader(frames) {
    const dataBytes = frames * frameBytes;
    const header = new DataView(new ArrayBuffer(headerBytes));
    const writeTag = (offset, tag) => {
      for (let i = 0; i < tag.length; i++) header.setUint8(offset + i, tag.charCodeAt(i));
    };
    writeTag(0, 'RIFF');
    header.setUint32(4, dataBytes + headerBytes - 8, true);
    writeTag(8, 'WAVE');
    writeTag(12, 'fmt ');
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true);
    header.setUint16(22, channels, true);
    header.setUint32(24, sampleRate, true);
    header.setUint32(28, sampleRate * frameBytes, true);
    header.setUint16(32, frameBytes, true);
    header.setUint16(34, 8 * bytesPerSample, true);
    writeTag(36, 'data');
    header.setUint32(40, dataBytes, true);
    return header;
  }

  function encodeBlock(left, right, frames) {
    const pcm = sample => Math.round(Math.min(1, Math.max(-1, sample)) * (sample < 0 ? 32768 : 32767));
    const samples = new DataView(new ArrayBuffer(frames * frameBytes));
    for (let i = 0; i < frames; i++) {
      samples.setInt16(i * frameBytes, pcm(left[i]), true);
      samples.setInt16(i * frameBytes + bytesPerSample, pcm(right[i]), true);
    }
    return samples;
  }

  function encodeWave(buffer) {
    const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    const parts = [waveHeader(buffer.length)];
    for (let start = 0; start < buffer.length; start += blockFrames) {
      const end = Math.min(start + blockFrames, buffer.length);
      parts.push(encodeBlock(left.subarray(start, end), right.subarray(start, end), end - start));
    }
    return new Blob(parts, { type: mimeType });
  }

  function contextClass() {
    return globalThis.AudioContext ?? globalThis.webkitAudioContext;
  }

  function supported() {
    const Context = contextClass();
    return typeof AudioWorkletNode === 'function' && Boolean(Context && 'audioWorklet' in Context.prototype);
  }

  function createCapture() {
    const Context = contextClass();
    const audio = new Context({ sampleRate, latencyHint: 'playback' });
    // A context already running in the click can park before its first frame.
    // A context that starts suspended needs to be unlocked by the click first.
    const ready = audio.state === 'suspended' ? audio.resume().then(() => audio.suspend()) : audio.suspend();
    ready.catch(() => {});
    let closing;
    return { audio, ready, close: () => closing ??= audio.close().catch(() => {}) };
  }

  async function loadCapture(audio) {
    if (globalThis.location?.protocol !== 'file:') {
      await audio.audioWorklet.addModule('audio-export.js');
      return;
    }
    // File pages can have an opaque origin. Use the same processor source
    // inline when that origin cannot fetch a worklet module from disk.
    const source = encodeURIComponent(`(${registerCapture})();`);
    await audio.audioWorklet.addModule(`data:text/javascript,${source}`);
  }

  function whileActive(promise, signal) {
    if (!signal) return promise;
    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
      promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  }

  function captureReader(node, signal) {
    const blocks = [];
    let error, wake;
    node.port.onmessage = ({ data }) => {
      if (data.error) error = new Error(data.error);
      else blocks.push(data);
      wake?.();
    };
    node.onprocessorerror = () => {
      error = new Error('The WAV capture processor failed.');
      wake?.();
    };
    return async () => {
      if (!blocks.length && !error) {
        let timer;
        try {
          await whileActive(new Promise((resolve, reject) => {
            wake = resolve;
            timer = setTimeout(() => reject(new Error('The WAV audio clock stopped.')), 10000);
          }), signal);
        } finally {
          clearTimeout(timer);
          wake = null;
        }
      }
      if (error) throw error;
      return blocks.shift();
    };
  }

  function translatedTime(firstFrame, time) {
    if (!firstFrame) return time;
    const relative = time * sampleRate;
    const nearest = Math.round(relative);
    const absolute = firstFrame + nearest;
    const shifted = firstFrame / sampleRate + time;
    // Preserve the side of a sample boundary when adding the context origin.
    // Moving an oscillator onset to the other side can change its phase.
    if (Math.abs(relative - nearest) < 1e-6 && (relative > nearest) !== (shifted * sampleRate > absolute)) {
      return (absolute + (relative > nearest ? 1e-6 : -1e-6)) / sampleRate;
    }
    return shifted;
  }

  function queueScore(audio, fade, timeAt, { seconds, slots, settings, output, sustain, waveform, signal }) {
    const synthesis = globalThis.RydbergSynthesis;
    const effects = synthesis.createOutput(audio, output, fade, timeAt(0));
    const held = sustain ? synthesis.createSustain(audio, effects.input, effects) : null;
    const retrigger = held ? null : synthesis.createRetrigger(audio, effects);
    let slot;
    let waveformTick = 0;

    return async horizon => {
      held?.prune(audio.currentTime);
      slot ??= await slots.next();
      while (true) {
        signal?.throwIfAborted();
        const time = slot.value?.time ?? Infinity;
        const waveformTime = waveform ? waveformTick * waveform.interval : Infinity;
        if (Math.min(time, waveformTime) >= horizon) return;
        if (waveformTime <= time) {
          const { position, pan } = waveform.sample(waveformTick++, waveformTime);
          effects.waveformMix.set(position, null, timeAt(waveformTime));
          if (pan !== undefined) effects.update({ ...output, pan }, undefined, timeAt(waveformTime));
          continue;
        }
        const { voices, summary, until } = slot.value;
        if (summary) effects.observe(summary, timeAt(time));
        if (held) {
          const tied = until === undefined ? voices.filter(voice => voice.time < seconds).map(voice => ({
            ...voice, start: timeAt(voice.time), noteOff: timeAt(Math.min(seconds, voice.time + voice.duration)),
          })) : voices;
          held.queue(timeAt(time), timeAt(Math.min(seconds, until ?? seconds)), tied, settings);
        } else {
          const notes = voices.flatMap(voice => {
            const duration = voice.duration * settings.gate;
            const off = voice.time + duration;
            return voice.time >= seconds || off - voice.time <= .004 ? []
              : [{ ...voice, ...settings, start: timeAt(voice.time), noteOff: timeAt(off), end: timeAt(off + settings.release) }];
          });
          retrigger.queue(effects.input, notes);
        }
        slot = await slots.next();
      }
    };
  }

  async function renderWave(options, progress) {
    const { seconds, signal, writer } = options;
    const frames = Math.round(seconds * sampleRate);
    signal?.throwIfAborted();
    if (!Number.isSafeInteger(frames) || frames < 2 || frames * frameBytes > 0xffffffff - headerBytes) {
      throw new RangeError('Invalid WAV duration.');
    }
    const capture = options.capture ?? createCapture();
    const { audio } = capture;
    const parts = [];
    const write = data => writer ? writer.write(data) : parts.push(new Blob([data]));
    let node;
    try {
      await whileActive(capture.ready, signal);
      if (audio.sampleRate !== sampleRate) throw new Error('The browser could not create a 44.1 kHz audio context.');
      await whileActive(loadCapture(audio), signal);
      await whileActive(Promise.resolve(write(waveHeader(frames))), signal);
      const firstFrame = Math.round(audio.currentTime * sampleRate);
      const timeAt = time => translatedTime(firstFrame, time);
      const fade = audio.createGain();
      fade.gain.setValueAtTime(1, timeAt(Math.max(0, seconds - .025)));
      fade.gain.linearRampToValueAtTime(0, timeAt((frames - 1) / sampleRate));
      const queueUntil = queueScore(audio, fade, timeAt, options);
      const scoreAhead = 3 * blockFrames + lookaheadFrames;
      let queued = Math.min(frames, scoreAhead);
      await whileActive(queueUntil(queued / sampleRate), signal);
      node = new AudioWorkletNode(audio, 'rydberg-wav-capture', {
        channelCount: channels, channelCountMode: 'explicit', outputChannelCount: [1],
        processorOptions: { start: firstFrame, frames, blockFrames, queuedThrough: firstFrame + queued },
      });
      fade.connect(node).connect(audio.destination);
      const read = captureReader(node, signal);
      await whileActive(audio.resume(), signal);

      for (let written = 0; written < frames;) {
        const { buffer, frames: length } = await read();
        written += length;
        const next = Math.min(frames, written + scoreAhead);
        if (next > queued) {
          await whileActive(queueUntil(next / sampleRate), signal);
          queued = next;
          node.port.postMessage({ queuedThrough: firstFrame + queued });
        }
        if (written === frames) await capture.close();
        const left = new Float32Array(buffer, 0, length);
        const right = new Float32Array(buffer, blockFrames * Float32Array.BYTES_PER_ELEMENT, length);
        await whileActive(Promise.resolve(write(encodeBlock(left, right, length))), signal);
        progress(written / frames);
        signal?.throwIfAborted();
        if (written < frames) node.port.postMessage({ buffer }, [buffer]);
      }
      return writer ? null : new Blob(parts, { type: mimeType });
    } finally {
      node?.port.close();
      await capture.close();
    }
  }

  const api = { createCapture, encodeWave, renderWave, sizeFor, supported };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.RydbergAudioExport = api;
})();
