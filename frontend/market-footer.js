(() => {
  'use strict';
  const footer = document.querySelector('.market-footer');
  if (!footer) return;

  const labels = Array.from(footer.querySelectorAll('[data-mf-ka]'), node => [node,node.textContent]);
  const mari = footer.querySelector('.ai-fab');
  function localize() {
    const ka = document.documentElement.lang === 'ka';
    for (const [node, ru] of labels) node.textContent = ka ? node.dataset.mfKa : ru;
    mari.title = ka ? 'მარი — AI დისპეტჩერი' : 'Мари — AI-диспетчер';
    mari.setAttribute('aria-label', mari.title);
  }
  new MutationObserver(localize).observe(document.documentElement, {attributes:true,attributeFilter:['lang']});
  localize();

  // Keep a single set of real links across rotation and breakpoint changes.
  const phone = matchMedia('(max-width: 768px)');
  const controls = footer.querySelectorAll('button[aria-controls]');
  function sync() {
    for (const button of controls) {
      const panel = document.getElementById(button.getAttribute('aria-controls'));
      const collapsible = phone.matches || panel.id === 'statsBar';
      panel.hidden = collapsible && button.getAttribute('aria-expanded') !== 'true';
    }
  }
  for (const button of controls) {
    button.addEventListener('click', () => {
      const open = button.getAttribute('aria-expanded') !== 'true';
      button.setAttribute('aria-expanded',String(open));
      sync();
      if (open) document.getElementById(button.getAttribute('aria-controls')).scrollIntoView({block:'nearest'});
    });
  }
  phone.addEventListener('change',sync);
  sync();

  function topOfPage() {
    document.querySelector('.header .logo').focus({preventScroll:true});
    window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }
  footer.querySelector('.mf-up').addEventListener('click',topOfPage);
  footer.querySelector('.mf-home').addEventListener('click',() => {
    showSection('loads',null);
    topOfPage();
  });
})();
