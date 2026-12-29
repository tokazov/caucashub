const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {JSDOM}=require('jsdom');
const read=name=>readFileSync(join(__dirname,'../../../frontend',name),'utf8');
const source=read('main.js');

function header(t){
  const dom=new JSDOM(read('index.html'),{runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const w=dom.window,d=w.document,el=id=>d.getElementById(id);
  const media=new w.EventTarget();
  media.matches=true;
  w.matchMedia=()=>media;
  const choice=el('mobileAuthChoice');
  choice.showModal=()=>{choice.open=true;};
  choice.close=()=>{choice.open=false;};
  const opened=[];
  w.openAuth=tab=>opened.push([tab,choice.open]);
  w.eval(source.slice(source.indexOf('function initMobileHeader(){'),source.indexOf('// Always restore a supported language')));
  return {w,d,el,media,opened};
}

test('mobile sign-in and registration close the choice sheet before routing to the actual auth form',t=>{
  const {el,opened,media,w}=header(t);
  for(const button of ['mobileSignIn','mobileRegister']){
    el('mobileAuthBtn').click();
    assert.equal(el('mobileAuthChoice').open,true);
    el(button).click();
  }
  assert.deepEqual(opened,[['login',false],['register',false]]);
  el('mobileAuthBtn').click();
  media.matches=false;
  media.dispatchEvent(new w.Event('change'));
  assert.equal(el('mobileAuthChoice').open,false);
});

test('language picker closes on Escape, option selection, and outside click',t=>{
  const {d,el,w}=header(t),trigger=el('mobileLangBtn');
  trigger.click();
  assert.equal(trigger.getAttribute('aria-expanded'),'true');
  d.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape'}));
  assert.equal(trigger.getAttribute('aria-expanded'),'false');
  assert.equal(d.activeElement,trigger);
  trigger.click();
  el('mobileLangMenu').querySelector('.lang-btn').click();
  assert.equal(trigger.getAttribute('aria-expanded'),'false');
  trigger.click();
  d.body.click();
  assert.equal(trigger.getAttribute('aria-expanded'),'false');
});

test('compact header follows scroll direction and keeps the controls accessible for chat and notifications',t=>{
  const {w,d,el,media}=header(t);
  Object.defineProperty(d.documentElement,'scrollHeight',{value:2000});
  const move=y=>{w.scrollY=y;w.dispatchEvent(new w.Event('scroll'));return d.body.classList.contains('header-compact');};
  assert.equal(move(90),true);
  assert.equal(move(88),true);
  assert.equal(move(60),false);
  el('notifPanel').classList.add('open');
  assert.equal(move(145),false);
  el('notifPanel').classList.remove('open');
  assert.equal(move(200),true);
  d.body.classList.add('platform-chat-mobile-active');
  assert.equal(move(250),false);
  d.body.classList.remove('platform-chat-mobile-active');
  assert.equal(move(290),true);
  media.matches=false;
  media.dispatchEvent(new w.Event('change'));
  assert.equal(move(490),false);
});
