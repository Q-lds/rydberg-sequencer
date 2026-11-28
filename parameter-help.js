(() => {
  const margin = 8;
  const gap = 6;
  let active;
  let pinned = false;
  let closeTimer;

  function close() {
    clearTimeout(closeTimer);
    if (active) active.popup.hidden = true;
    active = undefined;
    pinned = false;
  }

  function position() {
    if (!active) return;
    const { button, popup } = active;
    const anchor = button.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    if (!anchor.width || anchor.bottom <= 0 || anchor.top >= clientHeight) {
      close();
      return;
    }
    const { width, height } = popup.getBoundingClientRect();
    const centered = anchor.left + (anchor.width - width) / 2;
    const below = anchor.bottom + gap;
    const above = anchor.top - gap - height;
    const y = below + height <= clientHeight - margin || above < margin ? below : above;
    popup.style.left = `${Math.max(margin, Math.min(centered, clientWidth - width - margin))}px`;
    popup.style.top = `${Math.max(margin, Math.min(y, clientHeight - height - margin))}px`;
  }

  function open(entry) {
    if (active === entry) {
      clearTimeout(closeTimer);
      return;
    }
    close();
    active = entry;
    entry.popup.hidden = false;
    position();
  }

  function leave(entry, relatedTarget) {
    if (active !== entry || pinned || entry.button.matches(':focus-visible') ||
        entry.button.contains(relatedTarget) || entry.popup.contains(relatedTarget)) return;
    closeTimer = setTimeout(close, 150);
  }

  const buttons = document.querySelectorAll('button[data-parameter-help]');
  for (const [index, button] of buttons.entries()) {
    const popup = document.createElement('span');
    popup.id = `parameter-tip-${index + 1}`;
    popup.className = 'parameter-tooltip';
    popup.setAttribute('role', 'tooltip');
    popup.textContent = button.dataset.parameterHelp;
    popup.hidden = true;
    document.body.append(popup);
    button.setAttribute('aria-describedby', popup.id);

    const entry = { button, popup };
    button.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') open(entry); });
    button.addEventListener('pointerleave', event => leave(entry, event.relatedTarget));
    popup.addEventListener('pointerenter', () => clearTimeout(closeTimer));
    popup.addEventListener('pointerleave', event => leave(entry, event.relatedTarget));
    button.addEventListener('focus', () => { if (button.matches(':focus-visible')) open(entry); });
    button.addEventListener('blur', () => {
      if (active === entry && !button.matches(':hover') && !popup.matches(':hover')) close();
    });
    button.addEventListener('click', () => {
      if (active === entry && pinned) close();
      else {
        open(entry);
        pinned = active === entry;
      }
    });
  }

  document.addEventListener('pointerdown', event => {
    if (active && !active.button.contains(event.target) && !active.popup.contains(event.target)) close();
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  document.addEventListener('scroll', position, true);
  document.addEventListener('toggle', position, true);
  window.addEventListener('resize', position);
})();
