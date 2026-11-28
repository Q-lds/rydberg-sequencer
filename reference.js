(() => {
  const byId = id => document.getElementById(id);
  const physics = globalThis.RydbergPhysics;
  const optics = globalThis.PhotonicSequencer;
  const tabs = [byId('sequencer-tab'), byId('reference-tab')];
  const reference = byId('reference');
  let initialized = false;

  function showView() {
    const guide = ['#photonic-guide', '#how-it-works'].includes(location.hash)
      ? byId(location.hash.slice(1)) : null;
    const reading = location.hash === '#reference' || Boolean(guide);
    reference.hidden = !reading;
    byId('sequencer').hidden = reading;
    byId('instrument-tools').hidden = reading;
    byId('quick-guide-link').hidden = reading;
    tabs.forEach((tab, index) => {
      const active = index === Number(reading);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    if (reading && !initialized) {
      setupAtoms();
      setupPhotons();
      initialized = true;
    }
    if (guide) {
      guide.open = true;
      guide.querySelector('summary').focus({ preventScroll: true });
      guide.scrollIntoView();
    }
  }

  function selectTab(index) {
    const hash = index === 1 ? '#reference' : '#sequencer';
    // Update the URL without the automatic anchor jump past the tab strip.
    if (location.hash !== hash) history.pushState(null, '', hash);
    showView();
    tabs[index].focus();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(index));
    tab.addEventListener('keydown', event => {
      const target = { ArrowLeft: 1 - index, ArrowRight: 1 - index, Home: 0, End: 1 }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      selectTab(target);
    });
  });

  // Each row has a text value as well as a bar. Tiny positive chances must
  // remain distinguishable from the exact zero of a forbidden outcome.
  function probabilityRows(id, labels) {
    const list = byId(id);
    const rows = labels.map(label => {
      const term = document.createElement('dt');
      term.textContent = label;
      const value = document.createElement('dd');
      const track = document.createElement('span');
      const bar = document.createElement('span');
      const number = document.createElement('span');
      track.className = 'ref-track';
      track.setAttribute('aria-hidden', 'true');
      track.append(bar);
      value.append(track, number);
      list.append(term, value);
      return { bar, number };
    });
    return probabilities => rows.forEach(({ bar, number }, index) => {
      const percent = Math.min(100, Math.max(0, 100 * probabilities[index]));
      bar.style.width = percent + '%';
      number.textContent = percent > 1e-10 && percent < .05 ? '<0.1%' : Number(percent.toFixed(1)) + '%';
    });
  }

  function chordProbabilities(components, time) {
    let joint = [1, 0, 0, 0];
    for (const { model, sites } of components) {
      const local = model.probabilities(0, time);
      const next = [0, 0, 0, 0];
      model.states.forEach((state, index) => {
        // Only the two musical bits sound. Sum over the silent controller.
        const chord = physics.boardMask(sites, state) & 3;
        joint.forEach((weight, previous) => { next[previous | chord] += weight * local[index]; });
      });
      joint = next;
    }
    return joint;
  }

  function setupAtoms() {
    const model = byId('ref-model');
    const spacing = byId('ref-spacing');
    const time = byId('ref-time');
    const board = byId('ref-board');
    const atom = byId('ref-moving-atom');
    const odds = probabilityRows('ref-atom-odds', ['Rest', 'C4 alone', 'G4 alone', 'C4 + G4']);
    const rules = {
      resonant: 'Drag G4 across the dotted radius. Inside, exciting either atom blocks the other. Watch the chance of C4 + G4 as you cross.',
      detuned: 'Each excitation receives the same energy offset (Δ = Ω/2). That changes the timing and size of the response to the drive.',
      staggered: 'C4 and G4 receive opposite detunings (+Ω/2 and −Ω/2). Their amplitudes accumulate phase in opposite directions.',
      independent: 'Each atom responds to the drive on its own. The chance of a chord is the product of the two excitation probabilities.',
      'long-range': 'Close pairs obey ideal blockade. Farther pairs acquire an energy shift proportional to 1/r⁶ when both are excited. Here the tail strength is 1 × Ω/2 at the radius.',
      rydberg: 'Both atoms can be excited at any spacing shown. Bringing them closer raises the energy of that joint state. Doubling the distance reduces the shift by a factor of 64. Here Δ = 0.',
      controlled: 'A silent controller selects opposite drive signs in its two states. Its coupling is g = 2Ω here. The bars combine both controller outcomes for each audible chord.',
    };
    for (const [key, evolution] of Object.entries(physics.evolutions)) model.append(new Option(evolution.name, key));
    const origin = 46;
    const pixelsPerMicrometer = 23;
    const radius = physics.blockadeDistance / physics.unitsPerMicrometer * pixelsPerMicrometer;
    byId('ref-radius-arc').setAttribute('r', radius);
    byId('ref-radius-label').setAttribute('x', origin + radius + 3);

    function draw() {
      const distance = Number(spacing.value);
      const fraction = Number(time.value) / 100;
      const positions = [physics.rydbergBoardPoint(0, 0), physics.rydbergBoardPoint(distance, 0)];
      const { blocked, bonds } = physics.blockade(positions);
      const key = model.value;
      const ideal = physics.evolutions[key].blockade;
      const excluded = ideal && bonds.length > 0;
      const interacts = key === 'rydberg' || key === 'long-range';
      const x = origin + pixelsPerMicrometer * distance;
      const line = byId('ref-bond');
      atom.setAttribute('transform', 'translate(' + x + ' 72)');
      line.setAttribute('x2', x);
      line.style.display = excluded || interacts ? '' : 'none';
      line.classList.toggle('ref-tail', interacts && !excluded);
      byId('ref-radius').style.display = ideal ? '' : 'none';
      byId('ref-ruler').setAttribute('d', 'M46 98 v6 M46 101 H' + x + ' M' + x + ' 98 v6');
      const distanceText = distance.toFixed(1) + ' µm';
      byId('ref-distance-label').setAttribute('x', (origin + x) / 2);
      byId('ref-distance-label').textContent = distanceText;
      byId('ref-spacing-value').textContent = distanceText;
      spacing.setAttribute('aria-valuetext', distanceText);
      const timeText = 'Ωt = ' + Number((2 * fraction).toFixed(2)) + 'π';
      byId('ref-time-value').textContent = timeText;
      time.setAttribute('aria-valuetext', timeText);
      byId('ref-rule').textContent = rules[key];
      byId('ref-pair-paths').style.visibility = excluded ? 'hidden' : 'visible';
      byId('ref-pair-node').classList.toggle('ref-forbidden', excluded);
      const pairLabel = byId('ref-pair-label');
      pairLabel.textContent = excluded ? 'Blocked' : interacts ? 'Energy shift' : 'Allowed';
      let transition = 'With both paths open, their amplitudes combine in the two-note chord. Squaring the magnitude gives its probability.';
      if (excluded) transition = 'At this spacing, blockade removes the two-note chord and both paths into it.';
      if (interacts && !excluded) transition = 'The pair stays reachable. Its interaction energy changes the phase accumulated in C4 + G4, which changes the interference between later transitions.';
      if (key === 'detuned' || key === 'staggered') transition += ' Detuning changes the energy of the boxes while preserving the single-atom connections.';
      if (key === 'controlled') transition += ' Each allowed box also has two silent controller states. The drive has opposite signs in those two states.';
      byId('ref-transition-rule').textContent = transition;
      let geometry = 'Outside the blockade radius, C4 and G4 can sound together.';
      if (excluded) geometry = 'The solid link marks blockade. C4 and G4 can each sound alone, but the pair is forbidden.';
      else if (interacts) geometry = 'The dashed link marks a finite pair interaction. Moving G4 changes its strength continuously.';
      else if (!ideal) geometry = 'With independent atoms, moving G4 leaves every chord probability unchanged.';
      byId('ref-geometry').textContent = geometry;
      const components = physics.buildPhysics(blocked, key, { positions, omegaT: 2 * Math.PI });
      odds(chordProbabilities(components, fraction));
    }

    model.addEventListener('change', draw);
    for (const slider of [spacing, time]) slider.addEventListener('input', draw);
    atom.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      atom.setPointerCapture(event.pointerId);
    });
    atom.addEventListener('pointermove', event => {
      if (!atom.hasPointerCapture(event.pointerId)) return;
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(board.getScreenCTM().inverse());
      const distance = (point.x - origin) / pixelsPerMicrometer;
      spacing.value = Math.max(Number(spacing.min), Math.min(Number(spacing.max), distance)).toFixed(1);
      draw();
    });
    draw();
  }

  function setupPhotons() {
    const mixing = byId('ref-mixing');
    const distinct = byId('ref-distinct');
    const odds = probabilityRows('ref-photon-odds', ['Both at A', 'One at each', 'Both at B']);
    function draw() {
      const reflectivity = Number(mixing.value) / 100;
      const law = optics.distributionFor([1, 1], optics.neighborTransfer(2, reflectivity), distinct.checked);
      const split = law.probability([1, 1]);
      odds([law.probability([2, 0]), split, law.probability([0, 2])]);
      byId('ref-mixing-value').textContent = mixing.value + '%';
      mixing.setAttribute('aria-valuetext', mixing.value + '%');
      byId('ref-straight').style.opacity = 1 - reflectivity;
      byId('ref-crossed').style.opacity = reflectivity;
      byId('ref-second-photon').classList.toggle('ref-tagged', distinct.checked);
      byId('ref-interference-rule').textContent = distinct.checked
        ? 'A label lets you tell the two alternatives apart. Add their probabilities. At a balanced splitter, half the pairs split.'
        : 'With identical photons, add the amplitudes before squaring. At a balanced splitter the two ways to split cancel, so both photons leave together.';
      byId('ref-interference').textContent = 'A and B can represent two pitches. On this setting, they would sound together on ' +
        Number((100 * split).toFixed(2)) + '% of draws. Two photons in one output accent a single pitch.';
    }
    mixing.addEventListener('input', draw);
    distinct.addEventListener('change', draw);
    draw();
  }

  window.addEventListener('hashchange', showView);
  showView();
})();
