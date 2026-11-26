# Rydberg Sequencer

A browser sequencer with seven selectable Hamiltonians. Open `index.html` in a
browser to arrange atoms, load MIDI, and compare coherent echoes with dephasing
and weak measurement trajectories.

Start with [the short guide](docs/how-it-works.md) for an overview of the two
playback modes, the clock, and all four presets.

To hear the Hamiltonian on its own, enable **Evolution → Autonomous playback**
and press **Play**. Every sample draws one joint configuration from the Born
distribution. Every excited atom plays its assigned pitch, and the all-off
configuration is a rest. Assign pitches and move atoms on the board to change the
register. The initial configuration takes one bit per atom in ascending pitch
order. Leave it blank to begin with all atoms off. Adding or removing an atom
clears the initial configuration so its bits cannot silently change meaning.

**Evolution duration (ΩT)** sets the physical step to ΩT/32, which defaults to
0.75. Samples occur every 160 ms at 1× playback speed. Tempo changes this
audio interval while preserving the physical step. The display counts samples
continuously, and the full simulated state evolves through every internal
32-sample boundary. There is no MIDI mask, phase flip, probe or special ending
in this mode. Each new Play starts from the chosen initial configuration.

**Load experiment** configures the board, Hamiltonian, and starting state:

- **Many-body scar** uses ten sites in an ideal blockade chain, starting from
  `1010101010`. The path is folded on the board so that only consecutive sites
  block each other. The original configuration returns with probability about
  0.7688 at Ωt = 9.4. This is a point on the simulated trajectory. The audible
  clock continues to sample at regular intervals whether or not a revival occurs.
- **Superatoms** uses a singleton, a fully blockaded dimer, and a fully blockaded
  equilateral trimer. All start in the ground state. Under Resonant blockade
  the clusters evolve separately at Ω, √2 Ω, and √3 Ω, and their joint vacuum
  probability is the product of their individual vacuum probabilities. Choose
  **Blockade + long-range tails** to couple the clusters without moving them.
  The preset sets tail strength to 2 × Ω/2 for this comparison.
- **Quantum conductor** uses **Full Rydberg** with two dimers and a conductor
  atom. Start at **Global detuning (Δ/Ω) = 0**, then stop and try **+1**. When C3
  (the conductor) is excited, the nearby E4/G4 dimer has lower mean excitation
  at 0 and higher mean excitation at +1. E3/G3 form the distant dimer. Each
  excited atom, including the conductor, sounds its pitch on the same fixed
  sampling clock. See the [numerical comparison](docs/math.md#full-rydberg-and-the-quantum-conductor).
- **Quantum-controlled reversal** uses a six-atom blockade chain and one silent
  controller qubit. Try **Controller coupling (g/Ω)** at **0** and **2**. At 0
  the chain follows ordinary resonant blockade. At 2, watch the sampled
  controller bit in the state display. From the all-off starting state,
  **Controller 1** accompanies an even number of excited musical atoms,
  including zero. Each chord and its controller bit come from the same draw.
  See the [exact solution](docs/math.md#quantum-controlled-reversal).

Use **Evolution → Hamiltonian** to select resonant blockade, uniform detuning,
alternating detuning by pitch order, independent atoms, projected interaction
tails, Full Rydberg, or Quantum-controlled reversal. Selecting the reversal
model enables Autonomous playback. The detuned blockade choices use `Delta=Omega/2`.
Full Rydberg supports up to six atoms at a simulated spacing of at least 5 µm.
Every pair interacts through a finite repulsive shift proportional to 1/r⁶, so
all bit strings are available. Phase flips in MIDI mode reverse the drive while
leaving interaction and detuning energies on. Hamiltonian controls are saved
between visits and locked during playback.

**Readout mode → Quantum chain** carries the complete wavefunction across loops:
amplitudes, relative phases, and correlations. Boundary chords are sampled for
sound without collapsing the state. At **0% measurement strength**, evolution is
coherent across passes; higher strengths apply local probes at intermediate
half-beats and carry their conditional state forward. New visits default to a
looping Quantum chain; existing saved readout choices are preserved. Try a 35%
or 100% phase flip to hear evolution accumulate. At 50%, the unmeasured resonant
drive exactly undoes itself, so an all-off start keeps returning to rest.

In **Weak measurement**, **Carry measured ending into next loop** remains on by
default: a full ending measurement selects a definite configuration for the next
pass. Uncheck it to start each pass all off. **Fresh shots** prepares all off at
each readout, with new samples each pass. In MIDI mode, each new manual Play starts all off.
The drive/flip timing restarts each pass; the quantum state is held unchanged
during the fixed ending-readout interval. This is a classical simulation of a
quantum model, with noncollapsing sound samples as a sonification convention.

The **Sound** panel has four musical controls, available during playback:

- **Tempo** scales the source MIDI speed from 0.5× to 2×, including any tempo
  changes in the file. Changing it during playback preserves musical position
  and retimes upcoming notes and the live inspector. Sounding notes finish their
  existing gate/release; pitch and release milliseconds stay unchanged.
- **Gate** sets note length from 10–200% of each original played slice. At 50%,
  notes are half as long; 100% keeps the original length; 200% doubles it and
  allows overlap. MIDI notes are checked and sliced at each half-beat.
- **Release** adds a fading tail after the gate, from 0–500 ms.
- **Volume** adjusts the overall level, including sounding notes; 0% mutes it.

Gate and release changes affect upcoming notes. Long notes and tails can overlap
the next loop; one-shot playback waits for the last tail to finish. Stop silences
everything immediately. All four settings are saved between visits. Gate,
Release, and Volume shape only the sound. Tempo changes playback speed while
preserving the quantum trajectory as a function of phrase progress, including
probe outcomes, phase-flip fractions, and state carried across loops.

**Blockade + long-range tails** adds repulsive `J*(Rb/r)^6*n_i*n_j` interactions
within the allowed blockade subspace. The tail slider sets `J/(Omega/2)` from 0
to 3, and dashed cyan links show all pairs beyond the blockade radius. Dragging
atoms changes coupling continuously, including when their solid blockade links
stay unchanged. Phase flips leave the interaction on. At zero tail strength,
this mode recovers resonant blockade exactly.

Long-range interactions couple otherwise separate groups. The whole register
must then fit within 8,192 allowed configurations; the default 24-atom grid has
4,375 and is supported. The app explains when a layout exceeds that limit. The
short-range constraint remains ideal: this mode adds finite interaction tails,
while still excluding simultaneous excitation of linked atoms.

The **MIDI playground** includes five original clips: synthwave arpeggios,
interlocking rhythms, jazz voicings, a chromatic mirror canon, and ambient chords
with tempo changes. Select **Load clip** or **Surprise me**, and use **↓ MIDI**
to download the selected file. Each 16-beat clip has two phrases. See the
[clip guide](examples/midi/README.md) for musical descriptions and experiments.

MIDI imports are limited to 16 MB, 128 tracks, 100,000 events, and 40,000
melodic note starts. A channel can hold up to 32 unreleased notes of the same
pitch. Dense MIDI phrases keep up to 96 note slices per half-beat, and MIDI
playback keeps up to 192 scheduled or sounding voices at a time. The app
reports rejected imports and omitted notes.

The **Live quantum state** inspector follows the audio clock at each readout.
Gold outlines show single-note probabilities before measurement and cyan fills
show them afterward. Weak probes display on/off-favoring signals; full
measurements show definite bits. Quantum boundaries show no collapse, with the
sound sample labeled separately. Expand **Configurations, phase & outcome
history** to inspect the leading joint configurations and relative phase.
Boundary cards and a carry arrow show how one loop seeds the next. **Hold view**
freezes the diagram without pausing or changing the music.

Wide laptop screens put the board, controls, and live inspector alongside one
another. The inspector stays visible while scrolling and bounds its height to
the screen. Smaller layouts use two columns or stack on phones. The guide has a
compact quick start and expandable topics; opening a topic gives its text and
equations the full available width.

## Run the tests

Use Node.js 22 or later. No dependencies or installation step are required.

```sh
npm test
npm run check
```

Run `npm run evaluate` for the fixed-clock comparison against independent
atoms, shuffled chords, and static chord distributions. The
[evaluation report](docs/evaluation.md) explains the controls, results, and
limits of the comparison.

`npm run check` checks the application and physics JavaScript syntax and runs
the full suite. `npm run test:watch` reruns tests while editing. GitHub Actions
runs the same check on pushes and pull requests.

- `tests/physics.test.cjs`: geometry, analytical Rabi oscillations, an independent
  complex RK4 reference, phase echoes, dephasing, weak probes, and the 24-atom grid.
- `tests/math.test.cjs`: all 75 graphs through four atoms with every allowed basis
  input, signed amplitudes and reversibility, collective bright/dark states,
  Born sampling, exact weak measurement histories, density matrix ensembles,
  projective measurement ensembles, and a 6,765-state numerical stress case.
- `tests/evolutions.test.cjs`: the original Hamiltonians against the independent reference
  on all small graphs, both drive signs, detuned analytical formulas, complex
  amplitudes, phase flips, dephasing, weak probe ensembles, and 24-atom cases.
- `tests/full-rydberg.test.cjs`: exact Rabi and blockade limits, complex
  amplitudes against dense evolution, the Python conductor detuning scan, and
  fixed-clock playback of all sampled bits.
- `tests/controlled.test.cjs`: exact qubit evolution in each energy sector,
  parity and norm across repeated cycles, joint sampling, and playback with
  the controller outside the pitch map.
- `tests/app.test.cjs`: the real app scripts with DOM/audio boundaries, covering
  selector wiring, persistence, blockade display, previews, and playback locking.
- `tests/long-range.test.cjs`: the inverse-sixth law, pair phases, independent
  dense references, entanglement, coupled groups, zero-strength recovery,
  phase flips, dephasing, weak probes, the 24-atom register, slider persistence,
  and distance-sensitive cache invalidation.
- `tests/loops.test.cjs`: fresh outcomes across actual loop playback, carried
  measurement results, reset mode, live-flip history, preview/audio consistency,
  deterministic echoes, late timers, and independent mathematical references for
  nonzero starting configurations in the five original models.
- `tests/state-view.test.cjs`: independent before/after probabilities and phases
  for the five original models, weak signals versus full measurements, unchanged random
  draws and playback, bounded summaries on 24 atoms, audio-clock synchronization,
  carried ending displays, and Hold view.
- `tests/quantum-chain.test.cjs`: coherent versus measured loop boundaries,
  opposite-phase states with identical populations, carried complex amplitudes
  and probes against the independent solver for the five original models, sample
  independence, vector validation and immutability, long-run norm/phase,
  the 24-atom interacting chain, actual loop playback, live flips, and inspection.
- `tests/music-controls.test.cjs`: actual oscillator duration and fade automation,
  live controls, saved ranges, master volume, overlapping loop tails, one-shot
  completion, audio-node cleanup, note highlights, and unchanged quantum states.
- `tests/tempo.test.cjs`: half/double speed, live speed changes, queued-note
  cancellation, delayed MIDI onsets, continuous position, live flips, inspector
  synchronization, carried trajectories in the five original models, MIDI tempo maps,
  release tails, saved settings, and late timers.
- `tests/site.test.cjs`: a runnable Pages bundle, relative asset/download URLs,
  exact MIDI files, license, and clean reproducible output.
- `tests/midi-examples.test.cjs`: real MIDI import and playback for all five clips
  and the five original models, phrase selection, downloads, tempo changes, surprise
  selection, and pending-import cancellation.
- `tests/helpers/reference.cjs`: a test-only dense Hamiltonian reference using
  symmetric eigendecomposition and explicit complex state/density matrix algebra.
  It does not import the production physics engine.

The tests compare raw probabilities and amplitudes; they do not normalize away
solver errors or rely on random sampling to pass. Small-system comparisons use
an absolute tolerance of `3e-11` or tighter; the independent RK4 comparisons use
`2e-9`, and the original 24-atom probability-mass check uses `1e-8`.

See [the mathematical model](docs/math.md) for equations, conventions, and limits.

## Publish on GitHub Pages

The app is static HTML, CSS, and JavaScript, so it can run on
[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).
Pages is available for public repositories on GitHub Free. There is no backend
or dependency installation step. `npm run build:site` prepares `_site/` with the
runtime files, original MIDI examples, and license; generated output is ignored
by Git. The Pages workflow runs the complete checks before uploading that bundle
and deploying it. All asset paths work under a repository URL.

For this existing checkout, first create an **empty public repository** named
`rydberg-sequencer` on GitHub. Leave its README, license, and gitignore options
unchecked: these files already exist locally. Replace `YOUR_USERNAME` below:

```sh
npm run check
npm run build:site
git status
git diff --check
git add -A
git diff --cached --stat
git commit -m "Add quantum chains, live musical controls, tests, and Pages deployment"
git branch -m main
git remote add origin https://github.com/YOUR_USERNAME/rydberg-sequencer.git
git push -u origin main
```

The branch rename is only needed when the local branch is not already `main`.
After the first push, open the repository's **Settings → Pages → Build and
deployment → Source** and select **GitHub Actions**. Then open **Actions → GitHub
Pages → Run workflow**, choosing `main`. The deployment job provides the live URL,
normally `https://YOUR_USERNAME.github.io/rydberg-sequencer/`. Subsequent pushes
to `main` run the tests and deploy automatically.

For later changes:

```sh
npm run check
git add -A
git diff --cached --stat
git commit -m "Describe your changes"
git push
```

## License

Source code is released under the [MIT License](LICENSE). The original MIDI
examples retain the CC0 1.0 dedication described in their
[clip guide](examples/midi/README.md).
