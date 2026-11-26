# MIDI playground

Five original 16-beat compositions, bundled as Standard MIDI format 1 at 480
ticks per quarter note. Each file has a conductor track and a melodic track with
multiple channels. There are no percussion-channel notes. In the app, each clip
has two eight-beat phrases; use the phrase field to hear the second half.

Choose a clip in **MIDI playground** and press **Load clip**, or use **Surprise me**
to load a different one immediately. **↓ MIDI** downloads the selected file for
another player or DAW. Built-in loading also works when opening `index.html`
directly, without a server or internet connection.

| Clip | Character | Tempo | An experiment |
| --- | --- | --- | --- |
| [Neon Staircase](neon-staircase.mid) | Minor ninth arpeggios and offbeat bass | 118 BPM | Alternating detuning, 35% flip; separate the high atoms. |
| [Five Against Three](five-against-three.mid) | Interlocking five-pulse and three-pulse patterns | 108 BPM | Compare independent atoms with blockade and listen for missing accents. |
| [Velvet Satellites](velvet-satellites.mid) | Extended jazz voicings with a wandering upper line | 82 BPM | Detuned blockade, 65% flip; separate bass and upper voices. |
| [Mirror Maze](mirror-maze.mid) | Chromatic lines reflected around the same pitch center | 132 BPM | Weak measurement around 40%; rearrange shared pitches. |
| [Tidal Bloom](tidal-bloom.mid) | Suspended chords with a gradual tempo swell and return | 64–80 BPM | Compare a coherent halfway echo with dephasing. |

These are newly composed examples, not transcriptions or downloaded recordings.
The compositions are offered under CC0 1.0. The interlocking pulse patterns in
Five Against Three were inspired by the evenly distributed rhythms discussed in
[Godfried Toussaint's original paper](https://www-cgrl.cs.mcgill.ca/~godfried/publications/banff.pdf).
The binary layout follows the
[MIDI Association's Standard MIDI File specification](https://midi.org/standard-midi-files-specification).

The app uses its triangle-wave synth rather than General MIDI instruments, so
the timbre will differ in an external player. Physics samples which pitches
sound at each half-beat; MIDI supplies their timing, duration, and velocity.

Edit the source compositions in `midi-examples.js`, then regenerate the files:

```sh
npm run generate:midi
```

Tests load the real files through the app's MIDI parser, check both phrases under
every Hamiltonian, compare built-in and downloaded versions, and verify the
tempo-change playback duration.
