# Mathematical model and validation

## Hamiltonian and units

Each pitch is a two-level atom: `0` is off and `1` is excited. In the blockade
modes, positions define an undirected blockade graph. Its allowed musical bit strings are
exactly the independent sets of that graph: no linked pair may both have bit `1`.
Independent atoms and Full Rydberg allow all bit strings.

Let `P` project onto these allowed states, `X_i` flip atom `i`, and
`n_i=|1><1|_i` count its excitation. Resonant blockade uses

\[
H/\hbar = (\Omega/2)P\Bigl(\sum_i X_i\Bigr)P = (\Omega/2)A.
\]

Here `A` connects allowed states that differ by exactly one bit. This is the
zero-detuning drive convention in
[Pasqal's Hamiltonian documentation](https://docs.pasqal.com/pulser/conventions/),
projected onto the hard blockade subspace. With phrase duration `T` and normalized
time `u=t/T`, MIDI mode uses

\[
\gamma = \Omega T/2 = \frac{3.84}{\sqrt{\max(4,N)}}.
\]

Thus `gamma` is half the total Rabi pulse area, rather than the physical Rabi
frequency itself. The numerical constant is a musical choice. Changing MIDI
tempo changes physical playback duration while preserving evolution as a
function of phrase progress. All disconnected components share the value of
`gamma` calculated for the whole register. Autonomous mode derives `gamma` from
the selected ΩT directly.

The selector provides these dimensionless Hamiltonians `K=HT/hbar`:

| Selection | Hamiltonian `K` | Allowed configurations |
| --- | --- | --- |
| Resonant blockade | `gamma*A` | Blockade independent sets |
| Detuned blockade | `gamma*A - gamma*sum_i n_i` | Blockade independent sets |
| Alternating detuning | `gamma*A - gamma*sum_i (-1)^i n_i` | Blockade independent sets |
| Independent atoms | `gamma*sum_i X_i` | All bit strings |
| Blockade + long-range tails | `gamma*A + gamma*lambda*sum_(i<j) (Rb/r_ij)^6*n_i*n_j` | Blockade independent sets |
| Full Rydberg | `gamma*sum_i X_i - Delta*T*sum_i n_i + sum_(i<j) C6*T/(hbar*r_ij^6)*n_i*n_j` | All bit strings |
| Quantum-controlled reversal | `gamma*(Z_a ⊗ A + (g/Omega)*X_a ⊗ I)` | Blockade independent set and controller bit |

Evolution over normalized duration `u` is `exp(-i*K*u)`. The detuned blockade modes fix
`Delta=Omega/2`, so `Delta*T=gamma`. Indices start at zero on the lowest pitch
and follow ascending pitch order; alternating signs use these original register
indices even when connected components reorder their atoms internally.

For the resonant modes, one free atom has excitation probability
`sin²(gamma*u)`. A completely blockaded resonant
register of `N` atoms evolves from all off into its symmetric single-excitation
state at rate `sqrt(N)*gamma`, with ground probability
`cos²(sqrt(N)*gamma*u)`. Other single-excitation superpositions include dark states.

For one detuned atom, writing `d=Delta*T=gamma` and
`r=sqrt(gamma²+(d/2)²)`, the excitation probability is
`(gamma/r)²*sin²(r*u)`. For a uniformly detuned, fully blockaded register,
replace the coupling `gamma` by `sqrt(N)*gamma` in this formula.

## Long-range interactions

The new mode adds the diagonal pair interaction

\[
H_{\rm int}/\hbar=P\left[\sum_{i<j}J\left(\frac{R_b}{r_{ij}}\right)^6n_i n_j\right]P,
\qquad \lambda=\frac{J}{\Omega/2}\in[0,3].
\]

Here `J` is a frequency, `Rb=22` in board distance units, and `r_ij` uses the same
aspect-corrected metric as blockade. In normalized time, `J*T=lambda*gamma`.
The pair contributes an energy shift only when both atoms are excited. Doubling
distance divides that shift by 64. There is no outer interaction cutoff.

The inverse-sixth dependence follows the van der Waals interaction in
[Pasqal's Rydberg Hamiltonian](https://docs.pasqal.com/pulser/conventions/#interaction-hamiltonian).
The app retains its ideal blockade projection: pairs closer than `Rb` cannot
both be excited and their projected interaction term vanishes. Remaining pairs,
including those exactly at `Rb`, all contribute. This is a hybrid of ideal
short-range exclusion and finite long-range tails, rather than a simulation of
finite interaction energies and blockade leakage at all separations. The board
coordinates and `J` are musical parameters, not calibrated physical distances
or hardware interaction strengths.

At positive strength, the interaction can entangle separate blockade groups, so
the whole allowed register evolves jointly. The 8,192-state limit applies to that
joint basis. The default 24-atom layout has 4,375 allowed states and fits. Widely
separated arrays can exceed the limit even if every separate blockade group is
small. At zero strength all interaction terms vanish and the engine recovers the
original component factorization and resonant trajectories exactly.

Both coordinates and tail strength are included in model cache invalidation.
Moving atoms can change the interaction without changing any blockade edge.

## Full Rydberg and the quantum conductor

In Full Rydberg the Hamiltonian keeps the entire basis and uses

\[
\frac{H}{\hbar\Omega} =
\frac12\sum_i X_i
-\frac{\Delta}{\Omega}\sum_i n_i
+\sum_{i<j}\frac{C_6}{\hbar\Omega r_{ij}^6}n_i n_j .
\]

The model uses Ω = 4 rad/µs and C₆/ℏ = 865723 rad µm⁶/µs from the reference
study. A micrometre spans 3.6 horizontal board units, with the same 1.8 aspect
correction on the vertical axis as blockade. The interactive simulator accepts
up to six atoms with pair separations of at least 5 µm. The shared complex
propagator evolves up to 64 amplitudes. Global detuning Δ/Ω is adjustable from
−1 to +2. In autonomous mode, ΩT/32 sets the physical spacing between joint
Born draws. Changing tempo only changes how quickly those draws are played.

The conductor preset starts in the vacuum. The conductor sits at (0, 0) µm,
the distant dimer at (−10, ±2.5) µm, and the nearby dimer at (6, ±2.5) µm.
The distance from the conductor to each nearby atom is 6.5 µm, giving an
interaction of approximately 2.87 ℏΩ. The detuning lowers the energy of the
joint conductor–dimer excitation. The resulting correlations can enhance or
suppress either dimer's activity under the same global drive.

An independent dense Python eigendecomposition calculated 481 time points
at Ωt = 0, 0.05, …, 24. For each dimer, the conditional difference is
`E[N | conductor off] − E[N | conductor on]`, averaged over points where the
conductor excitation probability lies in [0.1, 0.9]. The mean excitation
and the conductor's reduced-state linear entropy use all 481 points.

| Δ/Ω | Nearby difference | Distant difference | Mean conductor excitation | Mean linear entropy |
| ---: | ---: | ---: | ---: | ---: |
| −0.5 | +0.484983 | −0.002228 | 0.170188 | 0.123755 |
| 0 | +0.379827 | −0.006499 | 0.180094 | 0.163909 |
| +0.5 | +0.071138 | −0.014935 | 0.195995 | 0.159039 |
| +1 | −0.442644 | −0.011812 | 0.259944 | 0.248851 |

The JavaScript regression matches the Python reference within 1e-10 using
values recorded to 12 decimal places. The nearby conditional difference switches from
suppression to enhancement. The diagnostic grid is independent of playback's
fixed sampling clock.

## Quantum-controlled reversal

Let `H` be the musical resonant blockade Hamiltonian. The joint Hamiltonian is

\[
H_{\rm tot}= Z_a\otimes H + \frac{\hbar g}{2} X_a\otimes I.
\]

The two controller sectors apply opposite signs to the musical drive. The
coupling term connects identical musical configurations across those sectors.
One controller acts on the whole array, including disconnected blockade
groups. The simulator supports up to eight musical atoms plus this qubit.
The six-atom preset starts all atoms and the controller in state 0. Each new
Play prepares the selected musical configuration with the controller in state 0.

In a musical energy eigenstate with `H/(ℏΩ)` eigenvalue λ, write
τ = Ωt, η = g/Ω, and w = √(λ² + η²/4). The exact sector evolution is

\[
U_\lambda(\tau)=\cos(w\tau)I-
 i\frac{\sin(w\tau)}{w}\left(\lambda Z_a+\frac{\eta}{2}X_a\right).
\]

At w = 0, use τ for the sine ratio. The tests diagonalize the musical
Hamiltonian independently and compare the resulting complex amplitudes in
both sectors. The g = 0 case recovers ordinary resonant blockade when the
controller starts in state 0.

The amplitude operator for a controller transition from 0 to 1 is proportional
to \(\sin(\tau\sqrt{\lambda^2+\eta^2/4})/\sqrt{\lambda^2+\eta^2/4}\), an even
function of λ. Musical excitation parity sends H to −H. The transition
operator therefore preserves the starting musical parity. A controller sample
of 1 accompanies even parity from the vacuum, or odd parity from an odd
starting configuration. Regression tests check the complex amplitudes and
normalization through Ωt = 480 and bound the forbidden joint probability
below 1e-22 at the tested cycle boundaries.

Autonomous playback draws one joint configuration on the fixed clock without
collapsing the simulated state. The musical bits sound directly. The inspector
displays the controller bit and its excitation probability. The rest
probability adds the two weights for a musical vacuum, one for each controller
state. The full joint state continues across clock cycles.

## Phase reversal and dephasing

A phase change of pi changes only the drive sign. For resonant blockade and
independent atoms, this reverses the entire Hamiltonian. With a flip at fraction `f`,

\[
U_{\rm end}=e^{+i\gamma(1-f)A}e^{-i\gamma fA}
            =e^{-i\gamma(2f-1)A}.
\]

Without intermediate disturbance, `f=1/2` therefore gives the identity on any
starting quantum state. An all-off start has a certain all-off ending.

For detuned and long-range modes, write `K_+=gamma*A+D` and `K_-=-gamma*A+D`,
where `D` is the unchanged diagonal detuning or pair interaction term. The ending is instead

\[
U_{\rm end}=e^{-iK_-(1-f)}e^{-iK_+f}.
\]

The drive and diagonal terms generally do not commute. A negative duration under `K_+`
reverses both terms and is therefore different from applying `K_-`. The engine
splits intervals at the flip and propagates with each Hamiltonian explicitly.
For one detuned atom, a halfway flip gives

\[
P_{\rm rest}=1-\frac{\gamma^2d^2}{r^4}\sin^4(r/2),
\]

which is generally less than one. This closed-form result is covered by a test.

For a completely dephased state at the flip,

\[
\rho_f \longmapsto \sum_b |b\rangle\langle b|\rho_f|b\rangle\langle b|.
\]

The ending rest probability is the sum of each branch's population under `K_+`
times its return probability under `K_-`. Both Hamiltonians are real symmetric,
so their transition probabilities are reciprocal. Also,
`K_-=Q*K_+*Q`, with the parity matrix `Q_bb=(-1)^popcount(b)`, so the two drive
signs have the same transition probabilities between basis states. At halfway,
the dephased rest probability therefore simplifies to `sum_b p_b²` in all
modes, with `p_b=|<b|exp(-i*K_+/2)|0>|²`.

## Weak measurement

For slider strength `s` in `[0,1]`, each atom has two diagonal Kraus operators,
written in its local `(|0>,|1>)` basis:

\[
M_+=\begin{pmatrix}\sqrt{(1+s)/2}&0\\0&\sqrt{(1-s)/2}\end{pmatrix},
\qquad
M_-=\begin{pmatrix}\sqrt{(1-s)/2}&0\\0&\sqrt{(1+s)/2}\end{pmatrix}.
\]

They satisfy `M_+† M_+ + M_-† M_- = I`. Outcome `r` has probability
`p_r=||M_r psi||²`, and its conditional state is `M_r psi/sqrt(p_r)`, following
the [general measurement formalism described by IBM Quantum](https://quantum.cloud.ibm.com/learning/en/courses/general-formulation-of-quantum-information/general-measurements/formulations-of-measurements).
These specific operators define the app's chosen probe model.

At zero strength the normalized state is unchanged. At full strength the probe
is a projective measurement of that atom. Averaging over outcomes preserves
populations and multiplies coherence between opposite local bits by
`sqrt(1-s²)`. Sequential probes on different atoms implement the corresponding
local measurement channel, including correlations due to blockade.

The state evolves continuously within a phrase and is probed at intermediate
half-beats. There is no probe at the initial time; the ending is read out
after the last evolution interval. The audible chord is a sample from the
conditional state, used for sonification without an additional state collapse.
The displayed rest probability is conditional on that trajectory's probe
outcomes. Fresh shots instead prepare all off independently for each readout.

## Looping, randomness, and quantum chains

The selected MIDI pattern repeats, while each new playback pass receives a new
sampling seed. Each pass uses stable, separately mixed chord/probe draws keyed by
beat and atom. Recomputing a preview or applying a live flip reuses those draws,
so the calculation preserves the already-heard history instead of rerolling it.
The trajectory cache includes the pass seed, initial configuration or carried
state-vector identity, and whether the boundary is measured. Fresh-shot dephasing
branches are sampled independently for each readout as well.

Quantum chain performs no boundary measurement. It samples a chord for sound,
but the next pass starts from the entire conditional wavefunction:

\[
|\psi_{k+1}(0)\rangle=|\psi_k(1)\rangle.
\]

The carried data are amplitudes with their phases, including entanglement within
each jointly evolved component. They are not reconstructed from populations or
from the sampled chord. `weakReadouts` accepts `initialStates` (one state per
unchanged component) and, with `measureEnding:false`, returns `finalStates`.
Inputs are checked for matching dimensions, finite entries, and unit norm within
`1e-8`, then copied before evolution or probes. Validation does not normalize away
solver error. The app discards carried state when the register/model changes and
never persists wavefunctions in browser storage.

At zero probe strength, let `F` be the full phrase propagator, including any
drive reversal. Repeating the phrase gives `psi_k(0)=F^(k-1)*psi_1(0)`.
For one unflipped resonant atom starting all off, the rest probability after
`k` passes is `cos²(k*gamma)`. Identical basis probabilities need not give the
same next-pass probabilities: the states `(|0>+i|1>)/sqrt(2)` and
`(|0>-i|1>)/sqrt(2)` have the same populations, but a pulse of duration
`pi/(4*gamma)` maps them to all off and all on respectively. These phase-sensitive
examples have explicit tests. With nonzero probes, the normalized Kraus-updated
state carries forward, so the whole chain is a conditional quantum trajectory.
Sound samples at every readout, including the boundary, cause no additional
collapse. This noncollapsing access to simulated amplitudes is a sonification
convention; the application is a classical simulation, not quantum hardware.

In Weak measurement mode, the ending is a full projective measurement. If its
pre-measurement conditional state is `psi_end`, the ending configuration `b` has
probability `|<b|psi_end>|²`, and the post-measurement state is `|b>` up to a global
phase. With carry enabled, the next pass starts from that same measured state:

\[
|\psi_{k+1}(0)\rangle=|b_k\rangle,
\qquad P(b_k)=|\langle b_k|\psi_k(1)\rangle|^2.
\]

Each pass restarts the phrase's drive/flip timing, with fresh probe outcomes.
During the fixed ending-readout interval (one source beat, clamped to 0.24–0.9
source seconds and scaled by playback rate),
the quantum state is held unchanged (`H=0`); evolution resumes on the next pass.
Thus the chain is coherent through this hold at zero probe strength, rather than
driven throughout wall-clock time. Musical Gate and Release controls change only
oscillator durations: for a source slice of duration `d` at playback rate `v`,
the gate lasts `g*d/v` seconds and the final fade adds `r` real seconds. Long sounds may overlap the next
pass without changing the loop period, propagator, probe times, or carried state.
An unchecked carry control resets all atoms off each pass. Starting a new manual
Play run also resets all off. Fresh shots always prepare all off per readout;
they resample realizations each pass without carrying measurement backaction.

Live Tempo scales source time rather than the Hamiltonian's dimensionless pulse
area. Source position is anchored to the audio clock as
`s(t)=s_anchor+v*(t-t_anchor)` at each current rate `v` in `[0.5,2]`. A rate change
anchors at the current position, so position stays continuous. Quantum frames
still use `u=s/T_source`; the MIDI file's internal tempo map remains intact.
Loop boundaries, inspector frames, and manual flip fractions use the same clock.
Upcoming notes are canceled and rescheduled without new sampling seeds or probe
draws. Delayed onsets within a readout already heard are retimed individually;
already sounding voices retain their scheduled gate and release. This scales
wall-clock playback while preserving the conditional quantum trajectory versus
phrase progress in every Hamiltonian and readout mode.

This distinction changes the ensemble: one atom evolved for one phrase, fully
measured, then evolved for another has return probability
`cos⁴(gamma)+sin⁴(gamma)`, rather than the uninterrupted coherent result
`cos²(2*gamma)`. A closed-form regression test checks this two-pass ensemble.
Tests also compare nonzero initial configurations, four successive carried
wavefunctions, and subsequent local probes with the independent complex solver
for the five original models. They compare full complex amplitudes as well as rest
probabilities, check that sound samples cannot affect the state, and check phase
and norm over 300 coherent single-atom passes and three 24-atom interacting passes.

The preview and playback use the same pass realization. A live flip preserves
the same draws before the flip, and the next loop carries the ending obtained
with the actual flip timing. If a browser timer skips unheard cycles, MIDI
playback resumes from the last prepared pass's state or measured ending.
Autonomous playback evolves the full state through the elapsed cycles.

## Live state inspection

The visualizer observes the same outcomes used for playback. Enabling trace
capture adds no random draws and does not apply additional measurements. At each
intermediate Quantum chain or Weak measurement readout, `before` is the state after unitary
evolution but before that readout's local Kraus probes; `after` is the conditional
state after all those probes. At strength zero, these two snapshots are equal.
The intermediate chord sample remains a sonification draw with no added collapse.

Quantum chain's final frame has kind `boundary`: its before/after wavefunction
summaries are equal, outcomes are null, and its chord is explicitly a sound
sample. The next pass starts with those same amplitudes and relative phases.
The history records the sample without labeling it a measurement.

In Weak measurement mode, the ending frame compares the state before its full
readout to the selected basis state afterward. The ending rest probability is the pre-readout chance;
the inspector's post-readout rest probability is exactly zero or one. The next
carried pass starts from that same measured configuration. Fresh shots instead
show a conditional state followed by a full measurement and reset for the next
shot. If dephasing was enabled at the flip, the inspector identifies the sampled
dephasing branch, rather than presenting its pure-state phases as an unconditioned
mixed state.

The individual-note bars are marginals
`p_i=sum_(b: b_i=1) |psi_b|²`; these do not alone specify correlations or coherence.
The expanded view also shows up to six leading joint configurations with
probability `|psi_b|²` and phase relative to the most likely configuration.
Relative phases are recovered from the actual complex amplitudes, including the
resonant solver's real/imaginary parity convention. The global phase is omitted.

For disconnected components, joint probabilities multiply and phases add. The
top six joint configurations are found by a bounded product merge of component
leaders. This is exact for the six largest probabilities without materializing
all `2^24` independent-atom configurations. Displayed comparison probabilities
are evaluated for the union of before/after leaders, including a rare selected
ending outside the prior top six. Full probability vectors used during capture
are then discarded; cached trace frames retain only bounded summaries, marginals,
and probe records.

Probe record values 0/1 mean the signal favors off/on at partial strength. They
become definite atom measurements only at full strength. Recent outcome rows
show these signals separately from the sonified chord. Every displayed frame is
gated by the audio clock, so precomputed future measurements are not revealed by
the live inspector. Hold view changes only rendering; measurement, audio, and
loop carry continue unchanged. Three recent ending cards provide a bounded loop
history.

Tests compare both snapshots, marginal probabilities, configuration weights,
relative phases, and probe likelihoods with the independent complex solver in
every Hamiltonian. Other checks establish identical sampling with capture on
and off, correct full collapse, fresh-shot dephasing branches, bounded data for
24 independent atoms and the joint long-range model, and inspector timing against
the actual playback scheduler.

## Numerical representation

In the resonant modes, a global phase can be chosen for any computational-basis
input so amplitudes on even excitation counts remain real and those on odd counts
remain imaginary. Write `psi_b=x_b` for even states
and `psi_b=i*x_b` for odd states, with real `x_b`. The Schrödinger equation becomes

\[
dx/du=\gamma D A x,\qquad D_{bb}=(-1)^{\operatorname{popcount}(b)}.
\]

Every allowed flip changes parity, so `DA` is antisymmetric and preserves the
Euclidean norm. The real diagonal probes preserve this representation as well.
For an odd initial configuration, setting its real storage coefficient to one
represents `i*|b>`, which differs from `|b>` only by an unobservable global phase.
This optimization depends on the resonant drive and basis-state initialization;
states subsequently reached by that drive, real probes, and coherent loop carry
remain in the same invariant subspace. Carrying the stored signed coefficients
therefore preserves the full accessible quantum state, including its phases.
Detuned and long-range modes use separate real and imaginary arrays because
their diagonal energies do not preserve this parity representation.

The production engine applies a truncated Taylor expansion. For complex modes,
it splits the requested duration into sparse steps whose absolute row-norm bound
is at most 2, evaluates at most 40 terms per step, and stops once the terms fall
below `1e-16` after order 4. The default resonant solver retains its existing
basis-state expansion and parity optimization. Tests check raw
probability mass, signed amplitudes, composition, and reversal rather than
renormalizing the output. The independent test reference enumerates allowed
states by brute force and uses a dense eigendecomposition for `U`; the original
three-atom tests also use complex RK4 integration. Weak trajectory averages are
checked by enumerating outcome histories and comparing with `U rho U†` and
the explicit unobserved measurement channel.

Validation covers every graph through four atoms for the four original
Hamiltonians and both drive signs. Long-range validation covers representative
geometries with every allowed basis input and both drive signs, exact pair phases,
entanglement, joint-group evolution, weak-probe ensembles, and the 24-atom joint
register. Other checks include independent density matrix and Kraus references,
collective formulas up to 24 atoms, and a connected resonant 18-atom chain with
6,765 allowed states. App tests execute
the actual scripts with DOM/audio boundaries to check selection, saved settings,
blockade links, previews, and playback locking. It is numerical evidence within
stated tolerances, not a proof for every possible register. The app caps registers
at 24 atoms and each independently evolved state space at 8,192 allowed states.

The blockade models assume a sharp cutoff. The detuned modes use the fixed
offsets specified above; the other modes have zero detuning. Only the long-range
mode includes finite pair interaction energies, within its projected subspace.
There is no spontaneous decay. These assumptions
define the idealized simulation; the tests do not establish accuracy for physical hardware.
