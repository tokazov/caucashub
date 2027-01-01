const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

const read = name => fs.readFileSync(path.resolve(__dirname, '../../../frontend', name), 'utf8');
const html = read('index.html');

// Only run scripts preceding the legacy form, as if the first bundle were still in flight.
function start(t, url, device, saved, beforeHeaderScript) {
  const dom = new JSDOM(html.slice(0,html.indexOf('<script src="api.js')), {
    url: 'https://www.caucashub.ge' + url, runScripts:'outside-only'
  });
  const {window} = dom;
  const {document} = window;
  t.after(() => window.close());
  Object.defineProperty(window.navigator, 'language', {value:device});
  if (saved) window.localStorage.setItem('ch_lang',saved);
  window.matchMedia = () => ({matches:true});
  let fallback;
  window.setTimeout = cb => { fallback = cb; return 1; };
  window.clearTimeout = () => { fallback = null; };
  const link = document.querySelector('link[href^="mobile-search.css"]');
  assert.equal(link.media,'(max-width: 768px)');
  const style = document.createElement('style');
  style.textContent = read('mobile-search.css');
  document.head.append(style);
  for (const script of document.scripts) {
    if (/window\._initLang|classList\.add\('ms-boot'\)/.test(script.textContent)) {
      assert.ok(script.compareDocumentPosition(document.querySelector('.load-filters')) & window.Node.DOCUMENT_POSITION_FOLLOWING);
      if (script.textContent.includes("classList.add('ms-boot')")) beforeHeaderScript?.(window);
      window.eval(script.textContent);
    }
  }
  const visible = selector => window.getComputedStyle(document.querySelector(selector)).display !== 'none';
  return {document,visible,timeout:() => fallback,finish:() => document.dispatchEvent(new window.Event('DOMContentLoaded'))};
}

test('streamed mobile header never shows the Russian defaults during Georgian startup', t => {
  const selectors = ['#mobileLangBtn', '#mobileAuthBtn', '.scope-bar'];
  for (const [url, device, saved, ge] of [
    ['/ka/', 'ru-RU', 'ru', true], ['/', 'ka-GE', null, true],
    ['/', 'ru-RU', 'ge', true], ['/', 'ka-GE', 'ru', false]
  ]) {
    let inspected = false;
    const {document} = start(t,url,device,saved,win => {
      inspected = true;
      const visibility = sel => win.getComputedStyle(win.document.querySelector(sel)).visibility;
      assert.equal(visibility('.logo'), 'visible');
      for (const sel of selectors) assert.equal(visibility(sel), ge ? 'hidden' : 'visible');
    });
    assert.ok(inspected);
    for (const sel of selectors) assert.equal(document.defaultView.getComputedStyle(document.querySelector(sel)).visibility, 'visible');
    assert.equal(document.querySelector('#mobileAuthBtn').textContent.trim(), ge ? 'შესვლა' : 'Войти');
    assert.equal(document.querySelector('#sIntl [data-i18n]').textContent, ge ? 'საერთაშორისო' : 'Международные');
  }
});

test('phone shows only one search surface and waits for the footer to initialise', t => {
  const {document,visible,timeout,finish} = start(t,'/ka/','ru-RU','ru');
  assert.equal(document.querySelector('#mobileLangBtn [data-i18n="header_code"]').textContent,'GE');
  assert.equal(document.querySelector('#sLocal .header-mobile[data-i18n]').textContent,'საქართველოში');
  assert.ok(visible('.header') && visible('.ms-placeholder'));
  assert.ok(!visible('.load-filters') && !visible('.market-footer'));
  document.documentElement.classList.add('ms-ready');
  assert.ok(visible('.load-filters') && !visible('.ms-placeholder'));
  finish();
  assert.ok(visible('.market-footer'));
  assert.equal(timeout(),null);
});

test('failed mobile bundle leaves classic search available after DOMContentLoaded', t => {
  const {document,visible,finish} = start(t,'/','ka-GE','ru');
  assert.equal(document.querySelector('[data-i18n="header_code"]').textContent,'RU');
  finish();
  assert.ok(visible('.load-filters') && !visible('.ms-placeholder') && visible('.market-footer'));
});

test('stalled scripts cannot leave placeholder up indefinitely', t => {
  const {document,visible,timeout} = start(t,'/','ka-GE');
  assert.equal(document.querySelector('[data-i18n="header_code"]').textContent,'GE');
  assert.ok(!visible('.load-filters'));
  timeout()();
  assert.ok(visible('.load-filters') && !visible('.ms-placeholder'));
});
