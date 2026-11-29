(() => {
  const sampleRate = 44100;
  const channels = 2;
  const bytesPerSample = 2;
  const frameBytes = channels * bytesPerSample;
  const headerBytes = 44;
  const mimeType = 'audio/wav';
  const sizeFor = seconds => headerBytes + Math.round(seconds * sampleRate) * frameBytes;

  function* waveBlocks(buffer) {
    const dataBytes = buffer.length * frameBytes;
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

    const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    const pcm = sample => Math.round(Math.min(1, Math.max(-1, sample)) * (sample < 0 ? 32768 : 32767));
    yield header;
    const block = 65536;
    const samples = new DataView(new ArrayBuffer(block * frameBytes));
    for (let start = 0; start < buffer.length; start += block) {
      const length = Math.min(block, buffer.length - start);
      for (let i = 0; i < length; i++) {
        samples.setInt16(i * frameBytes, pcm(left[start + i]), true);
        samples.setInt16(i * frameBytes + bytesPerSample, pcm(right[start + i]), true);
      }
      yield new Blob([new Uint8Array(samples.buffer, 0, length * frameBytes)]);
    }
  }

  function encodeWave(buffer) {
    return new Blob([...waveBlocks(buffer)], { type: mimeType });
  }

  function contextClass() {
    return globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  }

  function supported() {
    const Context = contextClass();
    return Boolean(Context?.prototype.suspend && Context.prototype.resume);
  }

  async function renderWave({ seconds, slots, settings, output, sustain, waveform, signal, writer }, progress) {
    signal?.throwIfAborted();
    const frames = Math.round(seconds * sampleRate);
    const Context = contextClass();
    const audio = new Context(channels, frames, sampleRate);
    const synthesis = globalThis.RydbergSynthesis;
    const fade = audio.createGain();
    fade.connect(audio.destination);
    fade.gain.setValueAtTime(1, seconds - .025);
    fade.gain.linearRampToValueAtTime(0, (frames - 1) / sampleRate);
    const effects = synthesis.createOutput(audio, output, fade);
    const held = sustain ? synthesis.createSustain(audio, effects.input, effects) : null;
    const retrigger = held ? null : synthesis.createRetrigger(audio, effects);
    let slot;
    let waveformTick = 0;

    async function queueUntil(horizon) {
      held?.prune(audio.currentTime);
      slot ??= await slots.next();
      while (true) {
        signal?.throwIfAborted();
        const time = slot.value?.time ?? Infinity;
        const waveformTime = waveform ? waveformTick * waveform.interval : Infinity;
        if (Math.min(time, waveformTime) >= horizon) return;
        if (waveformTime <= time) {
          const { position, pan } = waveform.sample(waveformTick++, waveformTime);
          effects.waveformMix.set(position, null, waveformTime);
          if (pan !== undefined) effects.update({ ...output, pan }, undefined, waveformTime);
          continue;
        }
        const { voices, summary, until } = slot.value;
        if (summary) effects.observe(summary, time);
        if (held) {
          const tied = until === undefined ? voices.filter(voice => voice.time < seconds).map(voice => ({
            ...voice, start: voice.time, noteOff: Math.min(seconds, voice.time + voice.duration),
          })) : voices;
          held.queue(time, until === undefined ? seconds : Math.min(seconds, until), tied, settings);
        }
        else {
          const notes = voices.flatMap(voice => {
            const start = voice.time;
            const noteOff = start + voice.duration * settings.gate;
            return start >= seconds || noteOff - start <= .004 ? []
              : [{ ...voice, ...settings, start, noteOff, end: noteOff + settings.release }];
          });
          retrigger.queue(effects.input, notes);
        }
        slot = await slots.next();
      }
    }

    // Suspend on render-quantum boundaries to keep the audio graph bounded.
    // Keeping one context preserves sustained notes, modulation and reverb.
    const chunk = 256 * 128;
    let rendering;
    try {
      for (let boundary = chunk; boundary < frames; boundary += chunk) {
        signal?.throwIfAborted();
        // Keep a lookahead so envelopes can extend across a chunk boundary.
        await queueUntil(Math.min(seconds, boundary / sampleRate + .065));
        const paused = audio.suspend(boundary / sampleRate);
        if (rendering) await audio.resume();
        else rendering = audio.startRendering();
        await Promise.race([paused, rendering]);
        progress(boundary / frames);
      }
      signal?.throwIfAborted();
      await queueUntil(seconds);
      if (rendering) await audio.resume();
      else rendering = audio.startRendering();
      const buffer = await rendering;
      signal?.throwIfAborted();
      progress(1);
      const parts = [];
      for (const block of waveBlocks(buffer)) {
        signal?.throwIfAborted();
        if (writer) {
          await writer.write(block);
          continue;
        }
        parts.push(block);
        if (parts.length % 8 === 0) {
          await new Promise(resolve => setTimeout(resolve, 0));
          signal?.throwIfAborted();
        }
      }
      return writer ? null : new Blob(parts, { type: mimeType });
    } catch (error) {
      held?.stop();
      effects.disconnect();
      rendering?.catch(() => {});
      if (rendering && audio.state === 'suspended') await audio.resume().catch(() => {});
      throw error;
    }
  }

  const api = { encodeWave, renderWave, sizeFor, supported };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.RydbergAudioExport = api;
})();
