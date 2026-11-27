# Fixed-clock sonification of Rydberg many-body dynamics

[Read the manuscript](rydberg-sonification.pdf). This is a two-column
REVTeX draft in Physical Review A style. The byline and affiliations are
left open.

The LaTeX source, bibliography, vector figures, and generated table are in
this folder. To rebuild the figures and manuscript, use Node.js 22 or later,
Python with NumPy and Matplotlib, and a TeX distribution with REVTeX 4.2.
Run these commands from this directory:

```sh
python3 build_figures.py
latexmk -pdf -outdir=build rydberg-sonification.tex
```

The figure script uses the repository's production benchmark for recurrence.
It independently diagonalizes the Hamiltonians used in the physical figures
and checks the scar revival, collective oscillations, conductor correlations,
and controller parity. For the full test suite, run `npm run check` at the
repository root.
