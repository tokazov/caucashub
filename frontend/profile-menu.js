// Compact account menu. Use the current authenticated session, never a cached role.
(function () {
  'use strict';
  const overlay = document.getElementById('profileOverlay');
  if (!overlay) return;
  const modal = overlay.querySelector('.modal');
  const list = overlay.querySelector('.pm-list');
  const prompt = overlay.querySelector('.pm-confirm');
  const avatar = document.getElementById('userAvatar');
  const button = key => overlay.querySelector('[data-pm="' + key + '"]');
  const copy = Array.from(overlay.querySelectorAll('[data-ge]'), node => [node, node.textContent]);
  const roles = {
    shipper: ['Грузовладелец', 'ტვირთის მფლობელი'],
    carrier: ['Перевозчик', 'გადამზიდველი'],
    both: ['Грузовладелец и перевозчик', 'ტვირთის მფლობელი და გადამზიდველი']
  };

  function initials(name) {
    const words = name.trim().split(/\s+/u);
    const letters = words.length > 1
      ? [Array.from(words[0])[0], Array.from(words[words.length - 1])[0]]
      : Array.from(words[0]).slice(0, 2);
    return letters.join('').toUpperCase();
  }

  function sync() {
    if (!user) return;
    const ge = lang === 'ge';
    const name = String(user?.name || '').trim();
    const role = user?.role;
    const label = roles[role]?.[ge ? 1 : 0];
    for (const [node, ru] of copy) node.textContent = ge ? node.dataset.ge : ru;
    button('close').setAttribute('aria-label', ge ? 'დახურვა' : 'Закрыть');
    document.getElementById('profileName').textContent = name || (ge ? 'ჩემი პროფილი' : 'Мой профиль');
    avatar.textContent = initials(name);
    document.getElementById('profileAva').textContent = avatar.textContent;
    document.getElementById('profileRole').textContent = label || '';
    button('post').hidden = role !== 'shipper' && role !== 'both';
    button('offer').hidden = role !== 'carrier' && role !== 'both';
  }

  function position() {
    if (!overlay.classList.contains('on')) return;
    const anchor = avatar.getBoundingClientRect();
    overlay.style.setProperty('--pm-right', Math.max(12, document.documentElement.clientWidth - anchor.right) + 'px');
    overlay.style.setProperty('--pm-top', Math.max(12, Math.min(anchor.bottom + 10, innerHeight * 0.25)) + 'px');
  }

  function confirmExit(visible) {
    list.hidden = visible;
    prompt.hidden = !visible;
    modal.setAttribute('aria-labelledby', visible ? 'pm-question' : 'profileName');
    if (visible) modal.setAttribute('aria-describedby', 'pm-warning');
    else modal.removeAttribute('aria-describedby');
    modal.scrollTop = 0;
  }

  function open() {
    if (!user) return;
    sync();
    confirmExit(false);
    overlay.classList.add('on');
    position();
    modal.scrollTop = 0;
    button('close').focus({preventScroll:true});
  }

  function cancel() {
    confirmExit(false);
    button('logout').focus();
  }

  button('logout').addEventListener('click', () => {
    confirmExit(true);
    button('cancel').focus();
  });
  button('cancel').addEventListener('click', cancel);
  button('back').addEventListener('click', cancel);
  window.addEventListener('resize', position);

  // Only cycle through the visible panel. The public profile owns its own focus.
  overlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      if (prompt.hidden) closeModal('profileOverlay');
      else cancel();
    } else if (event.key === 'Tab') {
      const buttons = Array.from(modal.querySelectorAll('button:enabled')).filter(el => el.getClientRects().length);
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  });

  const grip = overlay.querySelector('.pm-grab');
  let startY = null;
  grip.addEventListener('pointerdown', event => {
    if (!event.isPrimary) return;
    startY = event.clientY;
    grip.setPointerCapture(event.pointerId);
  });
  grip.addEventListener('pointerup', event => {
    if (event.isPrimary && startY !== null && event.clientY - startY > 45) closeModal('profileOverlay');
    startY = null;
  });
  grip.addEventListener('lostpointercapture', () => { startY = null; });

  window.CaucasProfileMenu = {open, sync};
  sync();
})();
