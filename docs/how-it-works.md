# How the Rydberg Sequencer works

The sequencer turns a simulated array of atoms into music. Each atom has a pitch and can be off or excited. The layout and the Hamiltonian (the rule for how the state evolves) determine which chords are likely.

## From atoms to chords

The **Born rule** gives each configuration a probability equal to the squared magnitude of its quantum amplitude. The app draws one whole configuration at each tick, preserving correlations between the sampled notes. With ideal blockade, for example, two linked atoms can never be excited in the same draw.

## Two ways to play

**Autonomous playback.** In **Evolution**, turn on **Autonomous playback**, load a preset, and press **Play**. The app sounds every sampled musical pitch, with a rest when they are all off. Sound samples leave the simulated state intact, so it evolves continuously between ticks. Each new Play starts from the chosen **Initial configuration**.

**The fixed clock.** At 1× speed, samples are 160 ms apart. **Tempo** changes only the listening speed. **Evolution duration (ΩT)** sets the step between samples to ΩT / 32 in simulated time units (Ωt). The default ΩT of 24 gives a step of 0.75.

**MIDI playback.** Turn off **Autonomous playback**, load a clip or use the demo, and press **Play phrase**. At each half-beat, the app plays pitches that are both sampled and active in the MIDI. The ending readout uses the whole board. **Fresh shots** start from all off at each readout. **Weak measurement** can probe between readouts and measures the ending. **Quantum chain** carries the full state across loops. A phase flip reverses the drive. In the resonant demo, a 25% coherent flip gives about a 0.21% chance of an ending rest, which the live display rounds to 0%.

## Four presets to try

- **Many-body scar.** Start a ten-atom chain in an alternating pattern. The opening chord becomes likely again near Ωt = 9.4.
- **Superatoms.** Listen to groups of one, two, and three atoms oscillate at different rates. Switch to **Blockade + long-range tails** to hear how coupling changes them.
- **Quantum conductor.** Compare global detuning 0 and +1. With C3 excited, nearby E4 and G4 are suppressed at 0 and enhanced at +1, on average.
- **Quantum-controlled reversal.** Compare controller coupling 0 and 2. From the all-off start, a sampled controller bit of 1 accompanies an even number of excited musical atoms. The controller appears in the inspector and has no pitch.

Watch **Live quantum state** for note probabilities and the sampled chord. For more detail, see [the model and validation](math.md) and [the musical evaluation](evaluation.md) in the repository.
