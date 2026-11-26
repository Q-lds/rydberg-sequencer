# Physics of the Rydberg Sequencer

The sequencer simulates a driven array of two-level atoms. An atom in its ground state is a 0. An excited Rydberg atom is a 1. Each musical atom has an assigned pitch, so one joint configuration can be heard as a chord.

## The Hamiltonian

The Hamiltonian determines how the amplitudes and phases of those configurations evolve. In Full Rydberg mode,

$$
H=\frac{\hbar\Omega}{2}\sum_i X_i
-\hbar\Delta\sum_i n_i
+\sum_{i<j}V_{ij}n_i n_j,
\qquad V_{ij}=\frac{C_6}{r_{ij}^{6}}.
$$

The drive couples the two states of atom $i$ through $X_i$ at Rabi frequency $\Omega$. Detuning $\Delta$ shifts the energy of each excitation, counted by $n_i=|1_i\rangle\langle 1_i|$. The repulsive pair shift $V_{ij}$ raises the energy only when both atoms are excited. Its inverse-sixth-power dependence makes nearby pairs interact strongly.

**Ideal blockade** removes configurations with two linked atoms excited. At resonance, the projected drive is

$$
H_{\mathrm{PXP}}=\frac{\hbar\Omega}{2}\,P\left(\sum_i X_i\right)P,
$$

where $P$ keeps the allowed configurations. The tail model keeps that constraint and adds finite shifts for more distant pairs. Full Rydberg keeps all configurations, so close pairs can have a nonzero probability of double excitation.

## From quantum state to sound

$$
|\psi(t)\rangle=e^{-iHt/\hbar}|\psi(0)\rangle,
\qquad p_t(b)=|\langle b|\psi(t)\rangle|^2.
$$

The **Born rule** gives the probability $p_t(b)$ of drawing the whole bit string $b$. A joint draw preserves correlations. Sampling each pitch independently from its marginal probability could produce a chord that ideal blockade forbids.

**Autonomous playback** sounds every excited musical atom in the draw. The all-off musical configuration is a rest. A sound draw leaves the simulated wavefunction intact. At 1× speed, samples are 160 ms apart. **Tempo** changes the audio interval. **Evolution duration** sets the simulated step in $\tau=\Omega t$ to $\Omega T/32$, which is 0.75 at the default $\Omega T=24$.

**MIDI playback** sounds only sampled pitches active in the clip at each half-beat. Its ending readout uses the whole board. Fresh shots reprepare the array at each readout, weak measurement can disturb the state, and Quantum chain carries the wavefunction across passes. A phase flip reverses the drive. For the pure PXP drive, a halfway flip undoes the evolution if there are no probes. Detuning and pair shifts keep their sign. The resonant demo’s 0.21% rest probability at a 25% flip appears as 0% because the display rounds to whole percentages.

## Why the four presets sound different

### Many-body scar

The ten-atom PXP chain starts in the alternating state $|1010101010\rangle$. The energy eigenstates with substantial weight in that state have nearly regular energy spacings. Their phases partly realign, bringing back the starting configuration with about **76.9%** probability at $\Omega t=9.4$. The fixed clock samples through the revival.

### Superatoms

An isolated resonant atom starting off has excitation probability $\sin^2(\Omega t/2)$. In a fully blockaded group of $k$ atoms, the all-off state couples to the symmetric state with one excitation. The drive amplitudes add coherently, giving a collective Rabi frequency of $\sqrt{k}\,\Omega$. The singleton, dimer, and trimer therefore oscillate at different rates. **Blockade + long-range tails** couples the groups and changes their joint chord probabilities.

### Quantum conductor

C3 interacts with two nearby atoms (E4/G4) and a distant pair (E3/G3). A configuration with C3 and one nearby atom excited has a diagonal energy shift $V_{ai}-2\hbar\Delta$ relative to the all-off state. Increasing detuning makes that joint excitation more accessible. In the preset simulation, the nearby pair's mean excitation with C3 off minus its mean with C3 on goes from $+0.380$ at $\Delta/\Omega=0$ (suppression) to $-0.443$ at $\Delta/\Omega=1$ (enhancement).

### Quantum-controlled reversal

A silent auxiliary qubit $a$ controls the sign of the PXP drive. $Z_a$ selects the sign within each controller sector, and the $X_a$ term couples the sectors at rate $g$.

$$
H_{\mathrm{joint}}=Z_a\otimes H_{\mathrm{PXP}}
+\frac{\hbar g}{2}\,X_a\otimes I.
$$

In each musical energy sector $E$, the controller evolves under $E Z_a+(\hbar g/2)X_a$. Its 0-to-1 transition amplitude is

$$
\langle1|U_E(t)|0\rangle=-i\frac{g}{2}\frac{\sin(\omega_E t)}{\omega_E},
\qquad \omega_E=\sqrt{(E/\hbar)^2+(g/2)^2}.
$$

This amplitude is even in $E$. Every PXP flip changes musical parity, so the parity operator sends $H_{\mathrm{PXP}}$ to $-H_{\mathrm{PXP}}$. The even transition amplitude therefore preserves the initial parity. From the all-off start, **controller bit 1** accompanies an even number of excited musical atoms. At $g/\Omega=0$, the controller stays off and ordinary PXP evolution is recovered.

For derivations and numerical checks, see [the model and validation](math.md) and [the musical evaluation](evaluation.md) in the repository.
