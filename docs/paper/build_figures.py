"""Rebuild the manuscript's vector figures and table using NumPy, Matplotlib, and Node."""
import argparse
import json
import subprocess
from pathlib import Path

import matplotlib as mpl
import numpy as np

mpl.use("Agg")
import matplotlib.pyplot as plt

HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--repo", type=Path, default=HERE.parents[1])
args = parser.parse_args()
root = args.repo.resolve()
figdir = HERE / "figures"
figdir.mkdir(exist_ok=True)

# Reuse the application's exact clock, geometry, production distributions and
# seeded benchmark. No audio listener data are used.
node_code = """
const {clock, experiments} = require('./experiments.js');
const {blockade} = require('./physics.js');
const {evaluate, trajectory, independentPreset, audibleRows, recurrence} = require('./scripts/evaluate-dynamics.cjs');
const benchmarks = evaluate();
const overrides = [
  ['scar', {}],
  ['superatoms', {}],
  ['superatoms', {evolution:'long-range'}],
  ['conductor', {}],
  ['conductor', {detuning:1}],
  ['reversal', {}],
];
const profiles = overrides.map(([key, options]) => {
  const preset = {...experiments[key], ...options};
  const rows = audibleRows(trajectory(preset, benchmarks.ticks), 1 << preset.pitches.length);
  const free = trajectory(independentPreset(preset), benchmarks.ticks);
  const lags = Array.from({length:32}, (_, k) => k+1);
  return {dynamics:lags.map(k=>recurrence(rows,k)), independent:lags.map(k=>recurrence(free,k))};
});
console.log(JSON.stringify({clock, experiments, blocked:Object.fromEntries(Object.entries(experiments)
 .map(([key,p])=>[key,blockade(p.positions).blocked])), benchmarks, profiles}));
"""
data = json.loads(subprocess.check_output(["node", "-e", node_code], cwd=root, text=True))
report = data["benchmarks"]
tau = np.linspace(0, 24, 481)
tick_step = data["clock"]["omegaT"] / data["clock"]["samplesPerCycle"]
ticks = np.arange(0, 24 + tick_step / 2, tick_step)
navy, orange, green, gray = "#185582", "#A84215", "#236D60", "#4D5664"
mpl.rcParams.update({
    "font.family": "DejaVu Sans", "font.size": 9,
    "axes.labelsize": 9, "axes.titlesize": 9, "axes.titleweight": "bold",
    "xtick.labelsize": 8, "ytick.labelsize": 8, "legend.fontsize": 7.5,
    "axes.spines.top": False, "axes.spines.right": False,
    "axes.linewidth": .65, "xtick.major.size": 3, "ytick.major.size": 3,
    "pdf.fonttype": 42, "savefig.facecolor": "white",
})

def pxp(blocked):
    """Return the allowed-state masks and H/(hbar*Omega) in that basis."""
    states = np.array([b for b in range(1 << len(blocked))
                       if all(not (b & (1 << j)) or not (b & near)
                              for j, near in enumerate(blocked))])
    flips = np.isin(states[:, None] ^ states[None, :], [1 << j for j in range(len(blocked))])
    return states, .5 * flips.astype(float)

def populations(h, initial, time):
    energies, vectors = np.linalg.eigh(h)
    amplitudes = (np.exp(-1j * np.outer(time, energies)) * vectors[initial]) @ vectors.T
    p = np.abs(amplitudes)**2
    np.testing.assert_allclose(p.sum(axis=1), 1, rtol=0, atol=1e-12)
    return p

def conductor(detuning):
    preset = data["experiments"]["conductor"]
    coordinates = np.array([[p["x"] / 3.6, p["y"] / (3.6 * 1.8)] for p in preset["positions"]])
    n = len(coordinates)
    states, h = pxp([0]*n)
    bits = (states[:, None] >> np.arange(n)) & 1
    diagonal = -detuning * bits.sum(axis=1).astype(float)
    for j in range(n):
        for i in range(j):
            distance = np.linalg.norm(coordinates[i] - coordinates[j])
            diagonal += (865723 / 4) * distance**-6 * bits[:, i] * bits[:, j]
    p = populations(h + np.diag(diagonal), 0, tau)
    pa = p @ bits[:, 0]
    eligible = (pa >= .1) & (pa <= .9)
    near = bits[:, 3] + bits[:, 4]
    far = bits[:, 1] + bits[:, 2]
    def conditional_gap(count):
        gap = np.full(len(tau), np.nan)
        gap[eligible] = ((p @ (count * (1 - bits[:, 0])))[eligible] / (1 - pa[eligible])
                         - (p @ (count * bits[:, 0]))[eligible] / pa[eligible])
        return gap
    return conditional_gap(near), conditional_gap(far), int(eligible.sum())

fig, axes = plt.subplots(2, 2, figsize=(7.0, 4.25), layout="constrained")
a, b, c, d = axes.flat

states, h = pxp(data["blocked"]["scar"])
mask = sum((digit == "1") << i for i, digit in enumerate(data["experiments"]["scar"]["initial"]))
initial = list(states).index(mask)
scar = populations(h, initial, tau)[:, initial]
scar_ticks = populations(h, initial, ticks)[:, initial]
np.testing.assert_allclose(scar[188], .7688007947663508, rtol=0, atol=1e-11)
np.testing.assert_allclose(scar_ticks[13], report["results"][0]["motifAtLag"], rtol=0, atol=1e-11)
a.plot(tau, scar, color=navy, label="Dense evolution")
a.plot(ticks, scar_ticks, ".", ms=3.5, color=orange, label="Clock samples")
a.set(title="(a) Scar revival", ylabel="Return probability", ylim=(-.035, 1.06))
a.legend(loc="upper right", frameon=False)

kstyles = [(navy, "-"), (orange, "--"), (green, "-.")]
for k, (color, ls) in enumerate(kstyles, start=1):
    analytical = np.sin(np.sqrt(k)*tau/2)**2
    _, cluster_h = pxp([((1 << k)-1) ^ (1 << j) for j in range(k)])
    np.testing.assert_allclose(1 - populations(cluster_h, 0, tau)[:, 0], analytical,
                               rtol=0, atol=1e-12)
    b.plot(tau, analytical, color=color, ls=ls, label=f"$k={k}$")
b.set(title="(b) Collective Rabi oscillations", ylabel="Cluster excitation probability",
      xlim=(0, 12), ylim=(-.035, 1.06))
b.legend(loc="lower center", ncol=3, frameon=True, edgecolor="none", handlelength=1.55, columnspacing=.8)

conductor_rows = []
for detuning, color, ls in [(0, navy, "-"), (1, orange, "--")]:
    near, far, count = conductor(detuning)
    c.plot(tau, near, color=color, ls=ls, label=fr"$\Delta/\Omega={detuning}$")
    conductor_rows.append({"detuning": detuning, "near": float(np.nanmean(near)),
                           "far": float(np.nanmean(far)), "eligible": count})
np.testing.assert_allclose([r["near"] for r in conductor_rows], [.379826627248, -.442644432871],
                           rtol=0, atol=1e-10)
np.testing.assert_allclose([r["far"] for r in conductor_rows], [-.006498504074, -.011812312236],
                           rtol=0, atol=1e-10)
assert [r["eligible"] for r in conductor_rows] == [317, 396]
c.axhline(0, color=gray, lw=.65, zorder=0)
c.set(title="(c) Conductor conditioning", ylabel="Nearby excitation difference",
      ylim=(-1.1, 1.16))
c.legend(loc="upper right", frameon=True, edgecolor="none")

states, h = pxp(data["blocked"]["reversal"])
z = np.diag([1., -1.])
x = np.array([[0., 1.], [1., 0.]])
eta = data["experiments"]["reversal"]["controlCoupling"]
p = populations(np.kron(z, h) + (eta / 2) * np.kron(x, np.eye(len(states))), 0, tau)
odd = np.array([state.item().bit_count() % 2 == 1 for state in states])
off, on = np.split(p, 2, axis=1)
forbidden = on[:, odd].sum(axis=1)
assert forbidden.max() < 1e-22
d.plot(tau, on[:, ~odd].sum(axis=1), color=navy, label="Controller 1, even")
d.plot(tau, off[:, odd].sum(axis=1), color=orange, ls="--", label="Controller 0, odd")
d.plot(tau, forbidden, color=gray, ls=":", lw=1.4, label="Controller 1, odd")
d.set(title="(d) Parity under coherent reversal", ylabel="Joint probability", ylim=(-.025, .9))
d.legend(loc="upper right", frameon=True, edgecolor="none")
for ax in (a, c, d):
    ax.set(xlim=(0, 24), xticks=range(0, 25, 4))
for ax in axes.flat:
    ax.set_xlabel(r"Dimensionless time $\tau=\Omega t$")
fig.savefig(figdir / "physical-dynamics.pdf")
plt.close(fig)

fig, axes = plt.subplots(2, 2, figsize=(7.0, 3.75), layout="constrained")
lags = np.arange(1, 33)
cases = [(0, "(a) Scar"), (1, "(b) Superatoms"), (3, r"(c) Conductor, $\Delta/\Omega=0$"),
         (5, "(d) Controlled reversal")]
for ax, (i, name) in zip(axes.flat, cases):
    profile = data["profiles"][i]
    row = report["results"][i]
    ax.plot(lags, 100*np.array(profile["dynamics"]), lw=1.65, color=navy, label="Dynamics")
    ax.plot(lags, 100*np.array(profile["independent"]), lw=1.3, color=orange, ls="--", label="Independent")
    # These two nulls differ by the finite-window correction of order 1/M.
    ax.axhline(100*row["exact"]["static"], ls=":", color=gray, lw=1.35, label="Static / shuffled")
    ax.axhline(100*row["exact"]["shuffled"], ls=":", color=gray, lw=.55, alpha=.6)
    ax.axvline(row["lag"], color="#9AA6AE", lw=.7, zorder=0)
    ax.plot(row["lag"], 100*row["exact"]["dynamics"], "o", color=navy, ms=3.2)
    ax.set(title=name, xlim=(1, 32), xticks=[1, 8, 16, 24, 32],
           xlabel="Lag (ticks)", ylabel="Recurrence (%)", ylim=(0, None))
axes.flat[0].legend(loc="upper right", frameon=False, handlelength=2.45)
fig.savefig(figdir / "chord-recurrence.pdf")
plt.close(fig)

labels = [
    "Many-body scar", "Superatoms", "Superatoms with tails",
    r"Conductor, $\Delta/\Omega=0$", r"Conductor, $\Delta/\Omega=1$",
    "Quantum-controlled reversal",
]
table = []
for label, row in zip(labels, report["results"]):
    ex = row["exact"]
    sounded = [100*(ex[key] - row["repeatsOfRest"][key]) for key in ("dynamics", "independent")]
    entries = [label, str(row["lag"])] + [f"{100*ex[k]:.2f}" for k in ("dynamics", "independent", "shuffled", "static")]
    entries += [f"{v:.2f}" for v in sounded] + [f'{row["chordDistance"]:.3f}']
    table.append(" & ".join(entries) + r" \\")
(HERE / "benchmark-table.tex").write_text("\n".join(table + [r"\bottomrule"]) + "\n", encoding="utf-8")

print(f"Scar P(9.4)={scar[188]:.12f}; clock tick 13={scar_ticks[13]:.12f}")
print("Conductor diagnostics:", json.dumps(conductor_rows))
print(f"Reversal maximum forbidden joint probability={forbidden.max():.3e}")
err = max(abs(row["exact"][key] - row["sampled"][key])
          for row in report["results"] for key in row["exact"])
print(f"Largest difference between exact and sampled table entries={100*err:.3f} percentage points")
