(() => {
  const midiLimits = Object.freeze({
    bytes: 16 * 1024 * 1024, tracks: 128, events: 100000, notes: 40000,
    samePitch: 32, voicesPerSlot: 96, minTempo: 10000, beats: 100000, seconds: 24 * 60 * 60,
  });

  function parseMidi(buffer) {
    if (buffer.byteLength > midiLimits.bytes) throw new Error('Choose a MIDI file under 16 MB.');
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const textDecoder = new TextDecoder();
    const tag = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const invalid = () => new Error('This MIDI file is incomplete or has invalid event data.');
    const limit = kind => new Error(`This MIDI file exceeds the supported ${kind} limit.`);
    if (bytes.length < 14 || tag(0) !== 'MThd') throw new Error('Choose a Standard MIDI file (.mid or .midi).');
    const headerSize = view.getUint32(4);
    const format = view.getUint16(8);
    const trackCount = view.getUint16(10);
    const division = view.getUint16(12);
    if (headerSize < 6 || headerSize + 8 > bytes.length || trackCount === 0) throw invalid();
    if (format > 1 || !division || division & 0x8000) throw new Error('Choose a beat-based MIDI file in format 0 or 1.');
    if (trackCount > midiLimits.tracks) throw limit('track');
    const tempos = [{ tick: 0, tempo: 500000 }];
    const tracks = [];
    let offset = 8 + headerSize;
    let seenTracks = 0;
    let events = 0;
    let noteOns = 0;

    while (seenTracks < trackCount) {
      if (++events > midiLimits.events) throw limit('event');
      if (offset + 8 > bytes.length) throw invalid();
      const chunk = tag(offset);
      let cursor = offset + 8;
      const end = cursor + view.getUint32(offset + 4);
      if (end > bytes.length) throw invalid();
      offset = end;
      if (chunk !== 'MTrk') continue;
      seenTracks++;
      let name = '';
      let tick = 0;
      let endTick;
      let running = 0;
      const notes = [];
      const held = new Map();
      const pedal = Array(16).fill(false);
      const sustained = Array.from({ length: 16 }, () => []);
      const byte = () => {
        if (cursor >= end) throw invalid();
        return bytes[cursor++];
      };
      const dataByte = () => {
        const value = byte();
        if (value >= 128) throw invalid();
        return value;
      };
      const variable = () => {
        let value = 0;
        for (let group = 0; group < 4; group++) {
          const part = byte();
          value = value * 128 + (part & 127);
          if (part < 128) return value;
        }
        throw invalid();
      };
      const closeNotes = (openNotes, at) => {
        for (const note of openNotes) {
          if (at > note.start) notes.push({ ...note, end: at });
        }
      };

      while (cursor < end) {
        if (++events > midiLimits.events) throw limit('event');
        tick += variable();
        if (tick > division * midiLimits.beats) throw limit('timeline');
        let status = bytes[cursor];
        if (status < 128) {
          if (!running) throw invalid();
          status = running;
        } else {
          byte();
        }
        if (status >= 240) {
          running = 0;
          if (![240, 247, 255].includes(status)) throw invalid();
          const meta = status === 255 ? byte() : -1;
          const length = variable();
          if (cursor + length > end) throw invalid();
          if (meta === 0x2f) {
            if (length !== 0) throw invalid();
            endTick = tick;
            break;
          }
          if (meta === 3 && !name) name = textDecoder.decode(bytes.subarray(cursor, cursor + Math.min(length, 160))).replace(/[\u0000-\u001f\u007f]/g, '').trim();
          if (meta === 0x51 && length === 3) {
            const tempo = (bytes[cursor] << 16) + (bytes[cursor + 1] << 8) + bytes[cursor + 2];
            if (tempo > 0 && tempo < midiLimits.minTempo) throw limit('tempo');
            if (tempo > 0) tempos.push({ tick, tempo });
          }
          cursor += length;
          continue;
        }
        running = status;
        const command = status >> 4;
        const channel = status & 15;
        const first = dataByte();
        const second = command === 12 || command === 13 ? 0 : dataByte();
        if (channel === 9) continue;
        const key = channel * 128 + first;
        if (command === 9 && second > 0) {
          if (++noteOns > midiLimits.notes) throw limit('note');
          const queue = held.get(key) || [];
          if (queue.length >= midiLimits.samePitch) throw limit('overlapping note');
          queue.push({ pitch: first, velocity: second, start: tick });
          held.set(key, queue);
        } else if (command === 8 || command === 9) {
          const queue = held.get(key);
          const note = queue?.shift();
          if (!queue?.length) held.delete(key);
          if (!note) continue;
          if (pedal[channel]) sustained[channel].push(note);
          else closeNotes([note], tick);
        } else if (command === 11 && first === 64) {
          pedal[channel] = second >= 64;
          if (!pedal[channel]) {
            closeNotes(sustained[channel], tick);
            sustained[channel].length = 0;
          }
        }
      }
      for (const queue of held.values()) closeNotes(queue, tick);
      for (const queue of sustained) closeNotes(queue, tick);
      if (!notes.length) continue;
      notes.sort((left, right) => left.start - right.start || left.pitch - right.pitch);
      tracks.push({ name: name || `Track ${seenTracks}`, notes,
        end: endTick ?? notes.reduce((last, note) => Math.max(last, note.end), 0) });
    }
    if (!tracks.length) throw new Error('This file has no playable melodic MIDI notes.');
    const clock = tempoClock(tempos, division);
    if (tracks.some(track => clock(track.end) > midiLimits.seconds)) throw limit('duration');
    return { tracks, tempos, division };
  }

  function tempoClock(tempos, division) {
    const segments = [];
    let previous = { tick: 0, tempo: 500000, seconds: 0 };
    for (const change of [...tempos].sort((a, b) => a.tick - b.tick)) {
      previous = { ...change, seconds: previous.seconds + ((change.tick - previous.tick) * previous.tempo) / (division * 1e6) };
      segments.push(previous);
    }
    return tick => {
      let low = 0;
      let high = segments.length;
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (segments[middle].tick <= tick) low = middle;
        else high = middle;
      }
      const segment = segments[low];
      return segment.seconds + ((tick - segment.tick) * segment.tempo) / (division * 1e6);
    };
  }

  const midi = { parseMidi, tempoClock, midiLimits };
  if (typeof module === 'object' && module.exports) module.exports = midi;
  else globalThis.RydbergMidi = midi;
})();
