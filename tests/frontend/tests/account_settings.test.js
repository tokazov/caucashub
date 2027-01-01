import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const {JSDOM} = createRequire(import.meta.url)('jsdom');
const read = file => readFileSync(new URL('../../../frontend/'+file, import.meta.url),'utf8');
const html = read('index.html');

function settings(t, mobile = false) {
  const dom = new JSDOM(html, {url:'https://fixture.test',runScripts:'outside-only'});
  t.after(() => dom.window.close());
  const w = dom.window;
  const viewport = {matches:mobile,addEventListener(_,cb){this.change=cb;}};
  w.matchMedia = () => viewport;
  const root = w.document.getElementById('settingsOverlay');
  const el = selector => root.querySelector(selector);
  const nav = key => el('[data-settings-nav="'+key+'"]');
  const dialog = el('dialog');
  dialog.showModal = () => { dialog.open=true; };
  dialog.close = () => { dialog.open=false; };
  w.eval(read('account-settings.js'));
  const api = w.accountSettings;
  w.closeModal = () => {root.classList.remove('on');api.close();};
  el('#sName').value = 'Профиль Теста';
  el('#sRole').value = 'both';
  root.classList.add('on');
  api.open('ru','ie');
  return {el,nav,root,w,api,viewport,page:()=>root.dataset.settingsPage};
}

test('mobile back retains a shared draft, dismissal is explicit and logout bypasses prompts',t=>{
  const {el,nav,w,api,page,root} = settings(t,true);
  assert.equal(page(),'home');
  assert.equal(el('.as-avatar').textContent,'ПТ');
  nav('legal').click();
  el('#sInnAll').value='000000000';
  el('#sInnAll').dispatchEvent(new w.Event('input',{bubbles:true}));
  el('[data-settings-back]').click();
  assert.equal(page(),'home');
  nav('profile').click();
  assert.equal(el('#sInnAll').value,'000000000');
  api.requestClose();
  assert.ok(el('dialog').open);
  el('[data-keep-draft]').click();
  assert.equal(el('#sInnAll').value,'000000000');
  api.requestClose();
  el('[data-discard-draft]').click();
  assert.equal(root.classList.contains('on'),false);
  assert.equal(el('#sInnAll').value,'');
  assert.equal(el('.as-avatar').textContent,'');
  root.classList.add('on');
  api.open('ge','llc');
  el('#sName').dispatchEvent(new w.Event('input',{bubbles:true}));
  api.close();
  assert.ok(!el('dialog').open);
});

test('roles stay in sync with the form, and transport values survive switching roles', t=>{
  const {el,nav,api,viewport,page} = settings(t);
  assert.equal(page(),'profile');
  assert.ok(el('input[value="both"]').checked);
  el('#sTonnage').value='12.5';
  el('input[value="shipper"]').click();
  assert.equal(el('#sRole').value,'shipper');
  assert.ok(nav('transport').hidden);
  el('#sRole').value='carrier';
  api.syncRole();
  assert.equal(nav('transport').hidden,false);
  assert.ok(el('input[value="carrier"]').checked);
  nav('transport').click();
  assert.equal(el('#sTonnage').value,'12.5');
  viewport.matches=true;viewport.change();
  assert.equal(page(),'transport');
  el('[data-settings-back]').click();
  viewport.matches=false;viewport.change();
  assert.equal(page(),'profile');
  api.reveal(el('#sLegalNameKa'));
  assert.equal(page(),'legal');
  assert.equal(el('#as-legal').hidden,false);
  assert.equal(nav('legal').getAttribute('aria-current'),'page');
});

test('registration codes and legacy legal forms survive both languages and are never rendered as markup',t=>{
  const {el,api,nav} = settings(t);
  assert.equal(el('#sOrgTypeAll').value,'ИП');
  assert.equal(api.organization(),'ie');
  for (const [raw,visible] of [['ie','ИП'],['llc','ООО'],['ს/ს','АО'],['კერძო პირი','Частное лицо'],['ინდ. მეწარმე','ИП']]) {
    api.close();api.open('ge',raw);
    assert.equal(nav('legal').querySelector('b').textContent,'რეკვიზიტები');
    assert.equal(el('#sOrgTypeAll').value,visible);
    assert.equal(api.organization(),raw);
  }
  el('#sOrgTypeAll').value='ООО';
  assert.equal(api.organization(),'ООО');
  api.close();
  el('#sName').value='<img id="unexpected">';
  api.open('ru','<img id="unexpected">');
  assert.equal(el('#unexpected'),null);
  assert.equal(nav('legal').querySelector('b').textContent,'Реквизиты');
  assert.equal(el('#sOrgTypeAll').value,'<img id="unexpected">');
  api.close();api.open('ru','');
  assert.equal(el('#sOrgTypeAll [data-legacy]'),null);
});
