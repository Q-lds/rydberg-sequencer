# Fixed-clock musical evaluation

Run `npm run evaluate` for the comparison table or
`node scripts/evaluate-dynamics.cjs --json` for the full results. The benchmark
uses the application's preset definitions, clock, and Hamiltonians. It draws
128 seeded realizations for each scenario, with 256 ticks each. At 1× those
ticks are 160 ms apart in audio time and Ωt increases by 0.75 per tick. Each
take starts in the preset's initial state. Evolution continues through all
eight internal cycles, with noncollapsing readout and one joint Born draw per
tick. The silent controller remains in the joint sample until it is mapped to
an audible chord.

## Controls and measurements

| Control | How it is constructed |
| --- | --- |
| Independent atoms | The same pitches, starting configuration, sampling times, and global detuning, with no blockade, pair shifts, or quantum sign controller. Atoms can still share the same drive frequency. |
| Shuffled chords | Uniformly permute each sampled take's whole chords, including rests. This preserves the take's exact chord counts and within-chord correlations. |
| Static chords | Independently draw at each tick from the exact mean of the evolving joint distributions over the same 256 ticks. This preserves the pooled chord distribution in expectation. |

Recurrence at lag ℓ is the probability that two audible configurations ℓ ticks
apart are identical, including two rests. For the dynamics and independent
control, the exact value averages the dot product of the two chord distributions
over all pairs at that lag. For the static control it is the squared norm of
the pooled distribution. For the shuffled control it averages over all pairs
of distinct ticks. The command reports these exact expectations beside the
means from the 128 sampled trials. Chord TV is the total variation distance
between the full and independent pooled chord distributions, on a scale from
0 (identical) to 1 (disjoint).

The scar's lag of 13 ticks was set by the earlier revival at Ωt ≈ 9.4. For the
other rows, the table reports each preset's largest exact recurrence over lags
1–32. These peaks are descriptive and the controls are evaluated at the same
lag. The benchmark uses seed 24301 and separate random streams for the controls.

## Results

All recurrence values are percentages. “Sounded” excludes pairs of rests while
keeping all pairs in the denominator.

| Scenario | Lag (ticks) | Dynamics | Independent | Shuffled | Static | Sounded, dynamics / independent | Chord TV |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Many-body scar | 13 | 7.04 | 0.02 | 2.60 | 2.63 | 7.00 / 0.02 | 0.647 |
| Superatoms | 24 | 18.40 | 18.97 | 6.19 | 6.25 | 13.78 / 9.75 | 0.647 |
| Superatoms with tails | 24 | 9.22 | 18.97 | 5.01 | 5.04 | 7.50 / 9.75 | 0.681 |
| Conductor (Δ/Ω = 0) | 30 | 26.02 | 1.08 | 12.23 | 12.29 | 11.83 / 0.96 | 0.498 |
| Conductor (Δ/Ω = 1) | 29 | 23.47 | 25.21 | 19.29 | 19.31 | 4.70 / 2.14 | 0.215 |
| Quantum-controlled reversal | 1 | 10.56 | 21.28 | 7.32 | 7.34 | 7.20 / 10.91 | 0.637 |

- **Scar.** The original chord has a 65.96% chance of returning at tick 13
  (Ωt = 9.75). Its independent counterpart is effectively zero there. Near
  that lag, exact chord recurrence over the full take exceeds all three
  controls, with negligible contribution from repeated rests.
- **Superatoms.** Independent atoms with their common drive also recur at
  24 ticks. The isolated clusters repeat sounded chords more often, while the
  interaction tails lower the overall recurrence from 18.40% to 9.22%.
- **Conductor.** With global detuning 0, recurrence exceeds every control at
  lag 30, with repeated rests contributing 14.18 percentage points. At +1,
  total recurrence falls below the independent control at lag 29, although
  sounded repeats remain more frequent. On the first 33 clock ticks
  (Ωt = 0–24), the nearby dimer's mean conditional difference
  `E[N | conductor off] − E[N | conductor on]` switches from +0.313 to −0.436.
  Only ticks with conductor excitation probability from 0.1 to 0.9 contribute.
  The matched independent models give zero within numerical precision at
  both detunings.
- **Controlled reversal.** Its strongest recurrence is between adjacent ticks.
  It exceeds the shuffled and static controls but falls below independent
  atoms. The sizable chord TV still shows a change in which harmonies occur.
  The even-parity prediction is conditional on the silent controller bit, so
  chord repeats by themselves do not identify that mechanism.

These results describe simulations and the audible chord sequences they
produce. They do not measure listener recognition or preference. The reported
lags and rates apply to the stated clock, parameter choices, and 256-tick window.
