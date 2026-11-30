# Rydberg Sequencer

A browser sequencer for Rydberg atoms and photonic interference. Open
`index.html` in a browser to arrange atoms, load MIDI, compare quantum
trajectories, or generate a phrase with photons.

Start with [the short guide](docs/how-it-works.md) for an overview of the two
playback modes, the clock, and all four presets.

Use **Export settings** to download a JSON file with your sound and playback
settings, atom pitches, and positions. **Import settings** applies the file
and stops current playback. Positions are saved as percentages of the board,
so layouts transfer across screen sizes with the same simulated distances.
The file can reopen a built-in clip. For an uploaded MIDI file, load the
original MIDI separately to restore its track, phrase, and atom layout.

Choose a duration beside **Export WAV** to render a new take locally from the
current instrument, tempo, and sound settings. The export repeats phrases as
needed to fill the selected duration. Stereo 44.1 kHz, 16-bit WAV uses about
**10.6 MB** for 1 minute, **52.9 MB** for 5 minutes, or **105.8 MB** for 10 minutes.
Export offers a one-minute limit on devices that report limited memory or a
touch-only primary input. Use **Cancel export** to interrupt rendering or encoding.
The export takes about as long as the audio. A single audio graph runs silently
and writes short blocks as it goes, preserving notes and effects across blocks.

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

In **Sound → Amplitude envelope (VCA)**, **Attack** and **Decay** run from 1 ms
to 2 s. Decay brings the initial peak down to the **Sustain level** (0–100%).
**Gate** scales each retriggered note from 10–200%, and **Release** adds a tail
of up to 3 s. If the gate closes during attack or decay, release begins from
the level reached at that instant. At zero release, a short fade
fits inside the gate to prevent a click. **Tempo** runs from 0.5× to 2× and
retimes upcoming events while keeping the current musical position. Already
sounding retriggered notes finish their envelope at the original pitch and
rate. **Volume** controls the whole mix, including release and reverb tails.

Under **Sound → Oscillators and mixer**, OSC 1 starts with **Particle on a ring**.
OSC 2 offers sine, triangle, square and sawtooth waves with coarse tuning
(±24 semitones) and fine tuning (±100 cents). Set individual levels for OSC 1,
OSC 2 and white noise. All three feed each note’s filter and amplitude envelope.
OSC 2 and noise start at zero. The level, tuning and waveform controls work on held notes.

In **Particle on a ring** mode, each note plays the probability density at a fixed point on a simulated free
quantum ring. **Match note pitch** scales the energy gaps so the density's
shortest period matches the note frequency. **Use energy gaps directly** uses
the note as the unit of frequency and preserves the literal time scale.
Move **Amplitude** and **Phase** for any of the five momentum levels while a
note is sounding. Amplitude is a relative weight from 0–100%. Phase runs from
0–360°. Each edit updates the one-cycle trace and crossfades the sounding
voice over 15 ms, preserving the note's timing and envelope. During rapid
drags the next fade takes the latest setting. The trace shows the target
waveform before filtering and effects.

**Fill levels together** sets amplitudes from the lowest level up and keeps
the phases you chose. A fill of 3 gives equal amplitude to levels 0, 1, and 2.
Sweep the phase of level 2 to move the third and fourth harmonics relative to
the fundamental. Lower its amplitude to fade both overtones. A single occupied
level has constant density and gives silence, as does setting every amplitude
to zero.

The ring is a separate sound source for both instruments. In units where the
lowest energy gap is one, state `m` has energy `m²`. With amplitude `a[m]`
and phase `φ[m]` in radians, the density in units of its time average is
`|Σ a[m] exp(iφ[m] − 2πi m² f t)|² / Σ a[m]²`. The voice removes the time
average and applies headroom based on the fully constructive peak. Scaling
every amplitude equally or adding a common phase leaves the waveform unchanged.
The custom Web Audio waveforms contain the cosine and sine coefficients of
each pair's energy difference. [Free particle on a ring](https://books.physics.oregonstate.edu/GMM/ringmot.html).

Choose **Manual** and drag **Waveform blend** from sine through
triangle and square to sawtooth. Halfway between two shapes gives each a
50% gain. All four oscillators start in phase on each note. Smoothed gain
changes reach held notes, release tails on the voice, and newly triggered notes.

Choose **Waveform control → Quantum walk** to let the blend move during playback
in either instrument. The slider sets the starting position while stopped.
A separate four-site state evolves coherently under a Hamiltonian with unit
coupling (1 rad/s) between neighboring waveform positions. For a blend fraction
`f` between sites `j` and `j+1`, it starts in
`√(1−f)|j⟩ − i√f|j+1⟩`. The mean site index, weighted by the four Born
probabilities, drives the same continuous blend. The walk follows elapsed audio
time across loops and tempo changes. Switching to Manual restores the hand-set
blend. Each new Play starts the walk again.

**Bell pair · waveform and pan** measures a fresh simulated two-qubit pair at
each sounding note onset, including each note in a chord. Qubit A selects sine
(+1) or square (−1), and qubit B puts that note 75% left (+1) or right (−1).
Sustained notes keep their outcome until they attack again. Each setting on
either side gives 50/50 outcomes. Listen for sine on the left or square on the
right. With uniformly sampled settings these combinations account for about
68% of notes in the entangled mode and 50% in the dephased mode.

The pair is prepared in `(|00⟩ + |11⟩)/√2`. **Dephased mixture** removes
the coherence between those terms and retains their equal populations.
A measures X or Z. B measures (X+Z)/√2 or (X−Z)/√2. For each setting pair,
the correlation E is the mean product of the two outcomes. The CHSH score
`S = E00 + E01 + E10 − E11` has a local hidden-variable bound of 2 in
absolute value for independently chosen settings. These observables give
`S = 2√2` for the entangled state and `S = √2` for the mixture. The display
gives the model prediction and a running sample estimate once all four
settings have occurred. Switching preparations during playback restarts the
comparison on the next onset with the same settings and random draws. Each new
Play gets a new seed. The browser computes the joint probabilities and renders the audio locally.
See the [CHSH tutorial](https://quantum.cloud.ibm.com/docs/en/tutorials/chsh-inequality)
for the measurement principle.

**Weak measurement · waveform blend** probes the same driven two-atom pair
four times per second. Its probability of occupying the symmetric Bell state
`(|10⟩ + |01⟩)/√2` sets the position on the sine-to-sawtooth blend.
Each shot shows its sign and the probability before and after the measurement.
Adjust **Probe strength** during playback. At 0% the drive acts alone, while
100% projects the blend onto either endpoint. Replaying starts the pair at
50% with the same sequence of random draws for the duration of the page visit.

**Filter (VCF)** has low-pass, high-pass, band-pass and bypass modes. The
frequency control runs from 80 Hz to 18 kHz. In band-pass mode it sets the
center frequency, and increasing resonance narrows the band. Each note has
its own filter. Choose **Off** for manual control, **Amplitude envelope** to
follow the VCA shape, or **Dedicated envelope** for independent attack,
decay, sustain and release. **Envelope amount** sweeps up or down by as much
as five octaves. The base frequency, mode, routing and sweep amount are live.
Envelope times and sustain levels are captured when a note is triggered.

**Low-frequency oscillator (LFO)** supplies a single free-running waveform
at 0.1–20 Hz. Its three independent depth controls add tremolo to amplitude,
vibrato to both oscillators in cents, and a sweep to filter frequency in octaves.
More than one destination can use the same LFO at once.

In Autonomous Rydberg playback, **Sustain** holds a pitch through consecutive
draws, across cycle boundaries and tempo changes. In MIDI playback it ties
successive selected slices of the same source note and preserves new onsets.
A missing pitch starts its release. If it returns during that fade, the attack
resumes from the current level.

**Quantum modulation** uses the probabilities at each Rydberg readout.
Let `q` be the mean excitation or the register activity, `1 − P(register rest)`.
Both come from the state before any probe. Register activity measures whether
any musical atom is excited in the sample, independent of the MIDI notes at that step.
At a depth of `d` octaves, the filter moves to `cutoff × 2^(−d(1 − q))`,
limited to the filter range. The cutoff moves smoothly between readouts.

Open **Cross-modulation and space** for FM, ring modulation, stereo pan and
reverb. Each modulated note uses a sine oscillator at the nearest other
pitch in its sampled chord. Solo notes play without cross-modulation.
Sound settings are saved between visits. They shape the audio downstream
of the simulation, so the same quantum draws produce the same sequence
of outcomes. Stop clears all voices and tails immediately.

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
pitch. Imports also have decoded timeline and tempo limits. Dense MIDI phrases
keep up to 96 note slices per half-beat. End of Track preserves written duration,
including trailing rests. Playback and export budget up to 96 simultaneous voices and fade
older release tails first. The app reports rejected imports and omitted notes.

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

## Photonic mode

Select **Instrument → Photonic** and press **Play phrase**. The default circuit
uses three photons and twelve modes, with C4, E4, and G4 on each beat. Choose
**5 photons · 24 modes** under **Circuit preset** for C4, D4, E4, G4, A4, and B4.

The app assigns each optical output to one beat and one pitch. Both circuits
use four evenly spaced beats at 120 BPM at 1×. **Tempo** changes their spacing.
One joint measurement fills the entire grid. Occupied cells on the same beat
sound together, multiple photons in one cell accent a single note, and an empty
beat rests. Looping prepares and measures a fresh input for each phrase.

**Phase spread** controls a diagonal phase mask between a Fourier interferometer
and its inverse. At 0°, the three input modes map to beat 1/C4, beat 2/E4, and
beat 3/G4. **Compare with distinguishable photons** keeps the same circuit and
single-photon probabilities while removing interference between the photons.
The model assumes ideal sources, a lossless circuit, and photon number
resolution at detection. It runs entirely in the browser.

`npm run benchmark:photonic` measures how long the same solver takes to build
the full output distribution. For `n` photons in `m` modes there are
`C(m+n−1, n)` possible outcomes, including bunched photons. After a circuit is
computed, repeated measurements reuse its distribution. On an Apple M3 Pro
with Node 25, the prototype took under 1 ms. Five photons in 24 modes took
about 6 ms, six in 24 took about 34 ms, and seven in 24 took about 175 ms.
Six photons in 24 modes are practical for a desktop precompute. A larger
interactive version should calculate distributions in a worker.

### Autonomous photonic playback

Choose **Autonomous · 19 chromatic pitches** under **Circuit preset**. Each
pitch from C4 to F♯5 has its own mode. Play draws a starting chord with three
distinct pitches. For mode indices `i < j < k`, the weight is `w(i) w(j) w(k)`,
where `w(i) = 19 − |i − 9|`. Major and minor triads in root position receive
six times that weight. All 969 starting triples have positive probability.

Each eighth-note step draws one joint three-photon result and uses its exact
occupation counts as the next input. The eight-step bar wraps at four beats
without resetting the input. **Neighbor mixing** sets the reflectivity of the
two layers of adjacent beam splitters. Each layer pairs alternating neighbors,
and the pitch range has open ends. At 0% the starting chord repeats. Bunched
photons can produce one or two sounding notes and reappear together in the
next input. The simulation always carries three photons, so each step sounds
at least one note. Stop and Play draws a new starting chord.

For a lossless mode unitary `U`, the transition probability from photon counts
`s` to `t` is `|per(U[t,s])|² / (∏ sᵢ! ∏ tⱼ!)`. The submatrix repeats its input
columns and output rows according to those counts. The simulation applies one
creation operator at a time and divides by the input factorial normalization
even when a pitch has two or three photons. The seed distribution is sampled
once per Play, and the sampled occupations form a Markov chain over
`C(21, 3) = 1,330` states. The tests compare every output probability for
distinct, doubly occupied, and triply occupied example inputs with an
independent permanent calculation.

### Quandela hardware fit

Belenos has 24 optical modes and supports up to 12 photons, so the 19-mode,
three-photon circuit fits those limits. Ascella has 12 modes. Quandela lists
Canopus at 48 modes and 24 photons. See the
[Quandela catalogue](https://www.quandela.com/wp-content/uploads/2026/02/Product-catalogue-Quandela-Q12026.pdf).

A 2026 study on Belenos reports that the cloud interface cannot directly
prepare two photons on one input mode. It reports multi-photon counts in the
returned output and demonstrates preparing a two-photon input inside the
interferometer with an extra mode and a herald condition. An implementation of
the full chain would also need a verified three-photon preparation and readout
for bunched states. Canopus has room in its mode budget, but the published
specs alone do not establish support for those inputs on its cloud endpoint.
See the [Belenos hardware study](https://arxiv.org/html/2609.10216#S3) and
[Perceval platform specifications](https://perceval.quandela.net/docs/v1.3/reference/runtime/platform_specs.html).

A practical first hardware variant is to collect batches by input pattern and
keep outcomes with three distinct occupied modes. The app can then look up those
conditional samples at audio speed. Discarding bunching changes the transition
law. Perceval's public cloud tutorial shows asynchronous sampling jobs and
does not establish a 250 ms result-to-next-shot turnaround. This repository
runs the full feedback model in a local simulator.
See [Perceval remote computing](https://perceval.quandela.net/docs/v1.3/notebooks/Remote_Computation_Tutorial.html)
and [execution iterations](https://perceval.quandela.net/docs/v1.3/reference/runtime/execution_factory.html).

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
