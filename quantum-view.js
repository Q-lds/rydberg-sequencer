(() => {
  const { basisSummary } = globalThis.RydbergPhysics;
  const clip = value => Math.max(0, Math.min(1, value));
  const percent = value => `${Number((100 * clip(value)).toFixed(1))}%`;
  const escape = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

  function createQuantumView(ui, noteName) {
    let pitches = [];
    let labels = [];
    let hasController = false;
    let current;
    let records = [];
    let stopped = false;
    function drawDriveSketch(boardPitches, { blocked, shifted }) {
      const sketch = ui['drive-sketch'];
      sketch.hidden = boardPitches.length === 0;
      if (sketch.hidden) return;
      const [first, second] = boardPitches.slice(0, 2).map(noteName);
      const scope = second ? `${first} and ${second}` : first;
      sketch.dataset.sites = second ? 'two' : 'one';
      sketch.dataset.blocked = String(blocked);
      ui['drive-scope'].textContent = boardPitches.length > 2 ? `${scope}, with the other notes off.` : `${scope}.`;
      ui['drive-title'].textContent = `Drive connections for ${scope}`;
      ui['drive-first'].textContent = first;
      ui['drive-second'].textContent = second ?? '';
      const pairLabel = blocked ? 'Blocked' : shifted ? 'Energy shifted' : '';
      ui['drive-pair-label'].textContent = pairLabel;
      let description = `The drive connects rest to ${first}.`;
      if (second) {
        const pair = blocked ? 'Blockade removes the paths into the two-note chord.'
          : shifted ? 'Both single notes connect to the chord, whose energy is shifted by the interaction.'
          : 'Both single notes connect to the two-note chord.';
        description = `The drive connects rest to either ${first} or ${second}. ${pair}`;
      }
      ui['drive-description'].textContent = description;
    }
    function label(mask) {
      const chord = pitches.filter((_, site) => mask & (1 << site)).map(noteName).join(' + ') || 'Rest';
      return hasController ? `${chord} · Controller ${(mask >> pitches.length) & 1}` : chord;
    }
    const eventName = frame => frame.kind === 'initial' ? 'Starting state'
      : frame.kind === 'measurement' ? 'Ending collapse'
      : frame.kind === 'boundary' ? 'Quantum boundary · no collapse'
      : frame.kind === 'fresh-readout' ? 'Fresh shot · full measurement'
      : frame.kind === 'probe' ? `${Math.round(frame.strength * 100)}% probe`
      : 'Coherent evolution';

    function render(frame, index, record) {
      ui['state-status'].textContent = record.autonomous && record.number
        ? `${stopped ? 'Last played · ' : ''}Sample ${(record.number - 1) * record.total + index + 1}`
        : record.number
        ? `${stopped ? 'Last played · ' : ''}Pass ${record.number} · readout ${index + 1}/${record.total} · ${eventName(frame)}`
        : 'Ready · press Play to watch the state';
      ui['state-kind'].textContent = record.autonomous && record.number > 1 ? 'Coherent evolution' : eventName(frame);
      ui['state-bars'].innerHTML = labels.map((name, site) => {
        const before = frame.before.probabilities[site] || 0;
        const after = frame.after.probabilities[site] || 0;
        const full = frame.kind === 'measurement' || frame.kind === 'fresh-readout';
        const outcome = frame.outcomes[site];
        const signal = outcome === null || outcome === undefined ? '' : full || frame.strength === 1
          ? `${outcome}` : outcome === 1 ? '↑' : '↓';
        const meaning = !signal ? 'no probe' : full || frame.strength === 1 ? `measured ${outcome}` : outcome === 1 ? 'signal favors on' : 'signal favors off';
        return `<div class="state-note" role="meter" aria-label="${escape(name)}: ${percent(before)} before, ${percent(after)} after; ${meaning}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${100 * clip(after)}">
          <span class="state-note-heading"><strong>${escape(name)}</strong><span>${percent(after)} <b class="probe-signal" title="${meaning}">${signal}</b></span></span>
          <span class="probability-track"><i class="probability-before" style="width:${100 * clip(before)}%"></i><i class="probability-after" style="width:${100 * clip(after)}%"></i></span>
        </div>`;
      }).join('');
      const pre = frame.before.configurations;
      const post = frame.after.configurations;
      const masks = [...new Set([...post.map(item => item.mask), ...pre.map(item => item.mask)])].slice(0, 6);
      ui['state-configurations'].innerHTML = masks.map(mask => {
        const before = pre.find(item => item.mask === mask);
        const after = post.find(item => item.mask === mask);
        const previousProbability = frame.before.weights?.[mask] ?? before?.probability ?? 0;
        const probability = frame.after.weights?.[mask] ?? after?.probability ?? 0;
        const phase = after?.phase;
        const degrees = phase === undefined ? null : Math.round(phase * 180 / Math.PI);
        const phaseLabel = degrees === null ? 'Phase not shown for this row' : `Relative phase ${degrees} degrees`;
        return `<div class="configuration-row" role="group" aria-label="${escape(label(mask))}: ${percent(previousProbability)} before, ${percent(probability)} after. ${phaseLabel}"><span class="configuration-name" title="${escape(label(mask))}">${escape(label(mask))}</span>
          <span class="probability-track" title="${percent(previousProbability)} before → ${percent(probability)} after"><i class="probability-before" style="width:${100 * clip(previousProbability)}%"></i><i class="probability-after" style="width:${100 * clip(probability)}%"></i></span>
          <span class="configuration-value">${percent(probability)}</span>
          <span class="phase-arrow${phase === undefined ? ' phase-empty' : ''}" title="${phaseLabel}" aria-label="${phaseLabel}" style="--phase:${-(phase || 0)}rad">→</span></div>`;
      }).join('');
      ui['state-rest'].textContent = `Rest probability · ${percent(frame.before.rest)} → ${percent(frame.after.rest)}`;
      ui['state-sample'].textContent = `${frame.kind === 'measurement' || frame.kind === 'fresh-readout' ? 'Measured'
        : frame.kind === 'boundary' ? 'Sound sample' : 'Chord sample'} · ${label(frame.mask)}`;
      ui['state-explanation'].textContent = record.autonomous
        ? 'Every chord is drawn from the joint configuration probabilities. Sound sampling leaves the state intact.'
        : frame.kind === 'fresh-readout'
        ? `This shot resets before the next readout.${frame.dephasedMask !== null ? ` Dephasing at the flip selected ${label(frame.dephasedMask)} before further evolution.` : ''}`
        : frame.kind === 'boundary'
          ? `Sound sampled ${label(frame.mask)} (${percent(frame.sampleProbability)}) without measuring the state. If looping, all amplitudes and phases continue into the next pass.`
        : frame.kind === 'measurement'
          ? `Full measurement selected ${label(frame.mask)} (${percent(frame.sampleProbability)} before collapse).${record.carry ? ' If looping, this configuration starts the next pass.' : ' The next pass resets all atoms off.'}`
          : frame.kind === 'probe'
            ? `${frame.strength === 1 ? 'Each atom was fully measured.' : '↑ and ↓ are weak-probe signals, not definite atom values.'} The changed state continues evolving; the chord sample adds no extra collapse.`
            : frame.kind === 'initial' ? record.chain && record.number > 1
              ? 'The full quantum state continues from the previous pass. The boundary did not measure or reset it.'
              : 'The starting configuration is definite. The drive now builds a superposition.'
              : 'No intermediate probe at zero strength. Evolution changes the state; the chord sample adds no collapse.';
      ui['state-carry'].textContent = record.autonomous ? '' : record.chain
        ? record.number > 1 ? `Pass ${record.number - 1} quantum state → pass ${record.number} · no boundary collapse`
          : 'Quantum chain starts all atoms off · amplitudes and phases persist between passes'
        : record.number > 1
        ? record.carry ? `Pass ${record.number - 1} measured ${label(record.initialMask)} → pass ${record.number} starts ${label(record.initialMask)}`
          : `Pass ${record.number} starts all atoms off · carry disabled or Fresh shots`
        : record.carry ? 'First pass starts all atoms off · ending measurements can seed the next loop'
          : 'Pass starts all atoms off · Fresh shots also reset at every readout';
      ui['state-events'].innerHTML = record.events.slice(-4).reverse().map(event => {
        const outcome = event.frame.kind === 'probe' && event.frame.strength < 1
          ? `Signals · ↑ ${event.frame.outcomes.filter(value => value === 1).length} · ↓ ${event.frame.outcomes.filter(value => value === 0).length}`
          : label(event.frame.mask);
        return `<li><span>Readout ${event.index + 1} · ${eventName(event.frame)}</span><strong>${escape(outcome)}</strong></li>`;
      }).join('');
      ui['state-history'].innerHTML = records.filter(item => item.endingMask !== null).slice(-3).map(item =>
        `<div class="loop-state-card"><strong>Pass ${item.number}</strong><span>Started · ${item.chain ? (item.startRest === null ? 'quantum state' : `P(rest) ${percent(item.startRest)}`) : escape(label(item.initialMask))}</span><span>${item.chain ? 'Sound sample' : 'Measured'} · ${escape(label(item.endingMask))}</span><small>${item.chain ? 'Wavefunction continues' : item.carry ? 'Carries into next loop' : 'Resets next loop'}</small></div>`).join('');
    }

    function reset(nextPitches, chain = false, initialMask = 0, autonomous = false, controller = false) {
      pitches = [...nextPitches];
      hasController = controller;
      labels = pitches.map(noteName);
      if (hasController) labels.push('Controller');
      current = null;
      records = [];
      stopped = false;
      ui['state-hold'].checked = false;
      const state = basisSummary(initialMask, labels.length);
      render({ kind: 'initial', mask: initialMask, outcomes: [], before: state, after: state }, 0,
        { number: 0, initialMask, events: [], carry: true, chain, autonomous });
    }

    function beginPass({ number, initialMask, carry, chain, total, autonomous = false }) {
      if (number === 1) {
        records = [];
        ui['state-hold'].checked = false;
      }
      current = { number, initialMask, carry, chain, total, autonomous, index: -1, events: [], endingMask: null, startRest: null, latest: null };
      records.push(current);
      records = records.slice(-3);
      stopped = false;
      // Keep the previous boundary visible until the next pass's first
      // readout actually reaches the audio clock. Precomputed futures stay hidden.
    }

    function observe(index, frame) {
      if (!current || !frame || index <= current.index) return;
      current.index = index;
      current.latest = frame;
      if (index === 0) current.startRest = frame.before.rest;
      if (frame.kind === 'probe' || frame.kind === 'measurement' || frame.kind === 'fresh-readout' || frame.kind === 'boundary') {
        current.events.push({ index, frame });
        current.events = current.events.slice(-4);
      }
      if (frame.kind === 'measurement' || frame.kind === 'boundary' || (frame.kind === 'fresh-readout' && index === current.total - 1)) {
        current.endingMask = frame.mask;
      }
      if (!ui['state-hold'].checked) render(frame, index, current);
    }

    function stop() {
      stopped = true;
      if (current?.latest && !ui['state-hold'].checked) render(current.latest, current.index, current);
    }

    ui['state-hold'].addEventListener('change', () => {
      if (!ui['state-hold'].checked && current?.latest) render(current.latest, current.index, current);
    });
    return { reset, beginPass, observe, stop, drawDriveSketch };
  }

  const api = { createQuantumView };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.RydbergQuantumView = api;
})();
