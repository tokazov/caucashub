import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const {JSDOM} = createRequire(import.meta.url)('jsdom');
const read = name => readFileSync(new URL('../../../frontend/' + name, import.meta.url), 'utf8');
const html = read('index.html');

function setup(t) {
  const dom = new JSDOM(html, {url:'https://fixture.test/', runScripts:'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  w.lang = 'ru';
  w.user = {name:'Тестовый Пользователь',role:'shipper'};
  const el = selector => w.document.querySelector(selector);
  w.closeModal = id => w.document.getElementById(id).classList.remove('on');
  w.eval(read('profile-menu.js'));
  const btn = key => el('#profileOverlay [data-pm="' + key + '"]');
  return {w,el,btn,menu:w.CaucasProfileMenu};
}

test('account menu follows the current role, account and language on each open', t => {
  const {w,el,btn,menu} = setup(t);
  for (const [role,post,offer] of [['shipper',true,false],['carrier',false,true],['both',true,true],['unknown',false,false]]) {
    w.user.role = role;
    menu.open();
    assert.equal(!btn('post').hidden, post);
    assert.equal(!btn('offer').hidden, offer);
  }
  assert.equal(el('#profileAva').textContent,'ТП');
  assert.equal(el('#userAvatar').textContent,'ТП');
  w.user = {name:'  <b>   Тест  ',role:'carrier'};
  w.lang = 'ge';
  menu.open();
  assert.equal(el('#profileName').textContent,'<b>   Тест');
  assert.equal(el('#profileName b'),null);
  assert.equal(el('#profileRole').textContent,'გადამზიდველი');
  assert.equal(btn('offer').textContent.trim(),'ტრანსპორტის შეთავაზება');
  assert.equal(btn('close').getAttribute('aria-label'),'დახურვა');
  assert.equal(el('#profilePlanBadge').textContent,'უფასო წვდომა');
  w.lang = 'ru';
  menu.sync();
  assert.equal(el('#profilePlanBadge').textContent,'Бесплатный доступ');
  assert.equal(btn('orders').textContent.trim(),'Мой кабинет');
});

test('confirmation is the only logout action and resets on Escape, cancel or reopen', t => {
  const {w,el,btn,menu} = setup(t);
  const overlay = el('#profileOverlay');
  const escape = () => w.document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(overlay.querySelectorAll('[onclick*="doLogout"]').length,1);
  assert.equal(btn('confirm').getAttribute('onclick'),'doLogout()');
  menu.open();
  assert.equal(w.document.activeElement,btn('close'));
  for (const cancel of [escape, () => btn('cancel').click(), () => btn('back').click()]) {
    btn('logout').click();
    assert.equal(el('.pm-confirm').hidden,false);
    assert.equal(w.document.activeElement,btn('cancel'));
    cancel();
    assert.equal(overlay.classList.contains('on'),true);
    assert.equal(el('.pm-confirm').hidden,true);
    assert.equal(w.document.activeElement,btn('logout'));
  }
  btn('logout').click();
  w.closeModal('profileOverlay');
  menu.open();
  assert.equal(el('.pm-confirm').hidden,true);
  escape();
  assert.equal(overlay.classList.contains('on'),false);
  w.user = null;
  menu.open();
  assert.equal(overlay.classList.contains('on'),false);
});
