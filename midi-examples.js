(() => {
  const division = 480;
  const clips = [];
  function clip(id, title, character, bpm, beats, tip, compose, changes = []) {
    const notes = [];
    const add = (beat, duration, pitch, velocity = 84, channel = 0) => notes.push({
      start: Math.round(beat * division), end: Math.round(Math.min(beats, beat + duration) * division), pitch, velocity, channel,
    });
    compose(add);
    clips.push({ id, title, character, bpm, beats, tip, notes,
      tempos: [{ beat: 0, bpm }, ...changes], fileName: `${id}.mid` });
  }

  clip('neon-staircase', 'Neon Staircase', 'Cm9 to A♭maj9 arpeggios + offbeat bass', 118, 16,
    'Try Alternating detuning with a 35% flip. Move the high notes apart to open up the arpeggio.', add => {
      const patterns = [[60, 67, 70, 74, 67, 63, 70, 67], [56, 63, 67, 70, 63, 60, 67, 63]];
      for (let step = 0; step < 32; step++) {
        add(step / 2, 0.42, patterns[Math.floor(step / 16)][step % 8], step % 4 === 0 ? 101 : 78);
      }
      for (let beat = 0; beat < 16; beat += 2) {
        const root = beat < 8 ? 48 : 44;
        add(beat, 0.8, root, 100, 1);
        add(beat + 1.5, 0.5, root + 7, 82, 1);
      }
    });

  clip('five-against-three', 'Five Against Three', 'Five bright pulses weave around three low ones', 108, 16,
    'Start with Independent atoms, then switch on blockade. Loop it and listen for the missing accents.', add => {
      for (let bar = 0; bar < 2; bar++) {
        [0, 3, 6, 10, 13].forEach((step, i) => {
          add(bar * 8 + step / 2, 0.75, [60, 67, 70, 63, 67][i] + bar * 5, 96 - i * 3);
        });
        [0, 5, 11].forEach((step, i) => add(bar * 8 + step / 2, 1.15, [36, 43, 46][i] + bar * 5, 99, 1));
      }
      add(15, 1, 48, 76, 1);
    });

  clip('velvet-satellites', 'Velvet Satellites', 'Warm jazz voicings + a wandering upper line', 82, 16,
    'Try Detuned blockade at 65%, then move the bass away from the upper voices. Phrase 2 changes the harmony.', add => {
      const chords = [[48, 55, 59, 62, 64], [45, 52, 55, 59, 60], [50, 57, 60, 64, 65], [43, 53, 57, 59, 64]];
      chords.forEach((chord, i) => {
        chord.forEach((pitch, voice) => add(i * 4 + (voice ? 0.5 : 0), voice ? 3.5 : 4, pitch, voice ? 65 + voice * 4 : 91, voice ? 0 : 1));
        add(i * 4 + 2.5, 0.5, [71, 67, 69, 74][i], 94, 2);
        add(i * 4 + 3.25, 0.75, [69, 64, 67, 71][i], 81, 2);
      });
    });

  clip('mirror-maze', 'Mirror Maze', 'Two chromatic spirals move in opposite directions', 132, 16,
    'Try Weak measurement around 40%. The two lines share pitches, so rearranging the array changes their collisions.', add => {
      const spiral = [60, 61, 64, 63, 67, 66, 70, 69];
      for (let step = 0; step < 32; step++) {
        const pitch = spiral[(step + (step >= 16 ? 3 : 0)) % 8];
        add(step / 2, 0.4, pitch, step % 4 === 0 ? 105 : 82);
        add(step / 2 + 0.125, 0.375, 131 - pitch, 71, 1);
      }
      [0, 4, 8, 12].forEach(beat => add(beat, 4, beat % 8 ? 43 : 36, 71, 2));
    });

  clip('tidal-bloom', 'Tidal Bloom', 'Add-nine and suspended voicings with stepped tempo changes', 64, 16,
    'Try a 50% resonant echo, then enable Dephase at flip. Phrase 2 drops from 80 to 64 BPM.', add => {
      const chords = [[45, 52, 59, 60, 64], [48, 55, 62, 64, 67], [41, 48, 55, 57, 60], [45, 52, 59, 62, 64]];
      chords.forEach((chord, i) => chord.forEach((pitch, voice) =>
        add(i * 4 + voice * 0.125, 4 - voice * 0.125, pitch, 62 + voice * 6, voice === 0 ? 1 : 0)));
      [71, 69, 67, 64].forEach((pitch, i) => add(i * 4 + 2, 1.5, pitch, 77, 2));
    }, [{ beat: 4, bpm: 72 }, { beat: 8, bpm: 80 }, { beat: 12, bpm: 64 }]);

  function variable(value) {
    const bytes = [value & 127];
    for (value >>>= 7; value; value >>>= 7) bytes.unshift((value & 127) | 128);
    return bytes;
  }
  const text = value => [...new TextEncoder().encode(value)];
  const metaText = (type, value) => { const bytes = text(value); return [255, type, ...variable(bytes.length), ...bytes]; };
  const chunk = (name, bytes) => [...text(name), (bytes.length >>> 24) & 255, (bytes.length >>> 16) & 255, (bytes.length >>> 8) & 255, bytes.length & 255, ...bytes];

  // Standard MIDI format 1: a conductor track and one multi-channel music track.
  // Explicit status bytes and note-offs before note-ons make repeated pitches
  // portable across players. All examples also work when index.html is opened directly.
  function encodeMidi(example) {
    const end = example.beats * division;
    function track(events) {
      events.sort((a, b) => a.tick - b.tick || (a.order || 0) - (b.order || 0));
      const bytes = [];
      let previous = 0;
      for (const { tick, data } of events) {
        bytes.push(...variable(tick - previous), ...data);
        previous = tick;
      }
      bytes.push(...variable(end - previous), 255, 47, 0);
      return chunk('MTrk', bytes);
    }
    const conductor = [
      { tick: 0, data: metaText(3, `${example.title} - tempo`) },
      { tick: 0, data: metaText(2, 'Original Rydberg Sequencer example. CC0 1.0.') },
      { tick: 0, data: [255, 88, 4, 4, 2, 24, 8] },
      ...example.tempos.map(({ beat, bpm }) => {
        const tempo = Math.round(60000000 / bpm);
        return { tick: beat * division, data: [255, 81, 3, (tempo >>> 16) & 255, (tempo >>> 8) & 255, tempo & 255] };
      }),
    ];
    const music = [{ tick: 0, order: -2, data: metaText(3, example.title) }];
    for (const note of example.notes) {
      music.push({ tick: note.start, order: 1, data: [144 | note.channel, note.pitch, note.velocity] });
      music.push({ tick: note.end, order: -1, data: [128 | note.channel, note.pitch, 0] });
    }
    return new Uint8Array([
      ...chunk('MThd', [0, 1, 0, 2, division >>> 8, division & 255]),
      ...track(conductor), ...track(music),
    ]);
  }

  const library = { clips, encodeMidi };
  if (typeof module === 'object' && module.exports) module.exports = library;
  else globalThis.RydbergExamples = library;
})();
