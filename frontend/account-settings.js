// One set of controls for the mobile menu and the desktop editor.
// Account loading, checks and updates remain in main.js.
(() => {
  'use strict';
  const root = document.getElementById('settingsOverlay');
  if (!root) return;
  const find = selector => root.querySelector(selector);
  const all = selector => [...root.querySelectorAll(selector)];
  const nav = all('[data-settings-nav]');
  const panels = all('[data-settings-panel]');
  const radios = all('[name="accountRole"]');
  const narrow = window.matchMedia('(max-width: 819px)');
  const title = find('#settingsTitle');
  const back = find('[data-settings-back]');
  const heading = find('#as-heading');
  const role = find('#sRole');
  const org = find('#sOrgTypeAll');
  const labels = new Map(all('[data-ka]').map(el => [el, el.textContent]));
  const orgLabels = new Map([
    ['llc', 'ООО'], ['შპს', 'ООО'], ['ie', 'ИП'], ['ინდ. მეწარმე', 'ИП'],
    ['ინდივიდუალური მეწარმე', 'ИП'], ['jsc', 'АО'], ['ს/ს', 'АО'], ['სს', 'АО'],
    ['private', 'Частное лицо'], ['კერძო პირი', 'Частное лицо'], ['ფიზიკური პირი', 'Частное лицо']
  ]);
  let ge = false;
  let savedOrg = '';
  let trigger;
  let dirty = false;
  const discard = find('.as-discard');
  const tr = (ru, ka) => ge ? ka : ru;
  const menu = key => nav.find(button => button.dataset.settingsNav === key);
  const active = () => root.classList.contains('on');
  const page = () => root.dataset.settingsPage;

  function show(key, focus = false) {
    if (!active()) return;
    const previous = menu(page());
    if (key !== 'home' && (!menu(key) || menu(key).hidden)) key = 'profile';
    if (!narrow.matches && key === 'home') key = 'profile';
    const home = key === 'home';
    root.dataset.settingsPage = key;
    back.hidden = !narrow.matches || home;
    const label = menu(key)?.querySelector('b').textContent || '';
    title.textContent = home || !narrow.matches ? tr('Настройки аккаунта', 'ანგარიშის პარამეტრები') : label;
    heading.textContent = label;
    for (const button of nav) {
      if (button.dataset.settingsNav === key) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
    for (const panel of panels) panel.hidden = panel.dataset.settingsPanel !== key;
    find('.as-actions').hidden = home || key === 'contacts' || key === 'security';
    find('.as-scroll').scrollTop = 0;
    if (focus) {
      if (home && previous && !previous.hidden) previous.focus({preventScroll:true});
      else (narrow.matches ? title : heading).focus({preventScroll:true});
    }
  }

  function syncRole() {
    const carrier = role.value !== 'shipper';
    for (const radio of radios) radio.checked = radio.value === role.value;
    menu('transport').hidden = !carrier;
    if (!carrier && page() === 'transport') show(narrow.matches ? 'home' : 'profile', true);
    const selected = radios.find(r => r.checked);
    find('.as-who p').textContent = role.value === 'both'
      ? tr('Грузовладелец и перевозчик','ტვირთის მფლობელი და გადამზიდველი')
      : selected?.closest('label').querySelector('b').textContent || '';
  }

  function syncName() {
    const name = find('#sName').value.trim();
    const words = name.split(/\s+/u);
    const letters = words.length > 1 ? [...words[0]][0] + [...words.at(-1)][0] : [...name].slice(0,2).join('');
    find('.as-avatar').textContent = letters.toUpperCase() || 'CH';
    find('.as-who b').textContent = name || tr('Мой профиль', 'ჩემი პროფილი');
  }

  function syncTruck() {
    const field = find('#sTruckType');
    const tons = find('#sTonnage').value;
    const hint = menu('transport').querySelector('small');
    hint.textContent = [field.value && field.selectedOptions[0].textContent.trim(),
      tons && tons.replace('.', ',') + tr(' т',' ტ')].filter(Boolean).join(' · ') ||
      (ge ? hint.dataset.ka : labels.get(hint));
  }

  function open(language, originalOrg) {
    dirty = false;
    trigger = document.activeElement;
    ge = language === 'ge';
    root.lang = ge ? 'ka' : 'ru';
    for (const [el, ru] of labels) el.textContent = ge ? el.dataset.ka : ru;
    find('#sPhoneNew').setAttribute('aria-label',tr('Новый номер', 'ახალი ნომერი'));
    find('#sPhoneCode').setAttribute('aria-label',tr('Код из письма', 'კოდი ელფოსტიდან'));
    savedOrg = originalOrg || '';
    const display = orgLabels.get(savedOrg) || savedOrg;
    if (![...org.options].some(option => option.value === display)) {
      const custom = new Option(display,display);
      custom.dataset.legacy = '';
      org.add(custom);
    }
    org.value = display;
    syncName();
    syncTruck();
    syncRole();
    show(narrow.matches ? 'home' : 'profile');
    find('.as-body').scrollTop = find('.as-side').scrollTop = 0;
    title.focus({preventScroll:true});
  }

  // A menu switch keeps the same draft. Only a user-initiated dismissal
  // needs confirmation. Logout and successful updates always clear the form.
  function requestClose() {
    if (discard.open) return discard.close();
    if (dirty && discard.showModal) return discard.showModal();
    closeModal('settingsOverlay');
  }
  discard.addEventListener('keydown', e => e.stopPropagation());
  find('[data-keep-draft]').addEventListener('click', () => discard.close());
  find('[data-discard-draft]').addEventListener('click', () => closeModal('settingsOverlay'));
  for (const panel of panels) {
    if (['security','contacts'].includes(panel.dataset.settingsPanel)) continue;
    panel.addEventListener('input', () => { dirty = true; });
    panel.addEventListener('change', () => { dirty = true; });
  }

  function close() {
    if (discard.open) discard.close();
    dirty = false;
    delete root.dataset.settingsPage;
    savedOrg = '';
    org.querySelector('[data-legacy]')?.remove();
    for (const selector of ['.as-who b','.as-who p','.as-avatar']) find(selector).textContent = '';
    for (const field of all('input,select')) {
      if (field.type === 'checkbox' || field.type === 'radio') field.checked = false;
      else field.value = '';
      field.classList.remove('input-error');
    }
    syncTruck();
    if (trigger?.isConnected && trigger.getClientRects().length) trigger.focus({preventScroll:true});
    trigger = null;
  }

  for (const button of nav) button.addEventListener('click', () => show(button.dataset.settingsNav, true));
  back.addEventListener('click', () => show('home', true));
  narrow.addEventListener('change', () => { if (active()) show(page(), true); });
  find('#sName').addEventListener('input', syncName);
  find('#sTruckType').addEventListener('change', syncTruck);
  find('#sTonnage').addEventListener('input', syncTruck);
  role.addEventListener('change', syncRole);
  for (const radio of radios) radio.addEventListener('change', () => {
    if (!radio.checked) return;
    role.value = radio.value;
    role.dispatchEvent(new Event('change', {bubbles:true}));
  });

  window.accountSettings = {
    open, close, requestClose, show, syncRole,
    // Keep the registration code unchanged if the user only edited another field.
    organization: () => orgLabels.get(savedOrg) === org.value ? savedOrg : org.value,
    reveal(field) {
      const key = field?.closest('[data-settings-panel]')?.dataset.settingsPanel;
      if (key && key !== page()) show(key);
    },
    focusRole() {
      show('profile');
      (radios.find(r => r.checked) || radios[0]).focus();
    }
  };
})();
