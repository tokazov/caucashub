import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const {JSDOM}=createRequire(import.meta.url)('jsdom');
const read=name=>readFileSync(new URL('../../../frontend/'+name,import.meta.url),'utf8');
const source=read('main.js'),html=read('index.html');
const part=(start,end)=>{
  const a=source.indexOf(start), b=source.indexOf(end,a);
  assert.ok(a>=0 && b>a,start);
  return source.slice(a,b);
};
function harness(t) {
  const dom=new JSDOM(html,{url:'https://fixture.test/',runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const w=dom.window, warnings=[], requests=[];
  Object.assign(w,{lang:'ru',scope:'local',user:null,translateCity:name=>name,
    closeModal:id=>w.document.getElementById(id).classList.remove('on'),trapFocus(){},
    getToken:()=> 'fixture', API_BASE:'https://fixture.test', showToastWarn:v=>warnings.push(v),
    pushNotif(){},loadSubscriptions(){},loadMyTransportSubs(){},
    fetch:async(url,options)=>{requests.push({url,options});return w.reply;}});
  w.eval(part('const TRANSLATIONS =','function setLang('));
  w.eval(part('function openPaywall(reason){','function showPhone(){'));
  w.eval(part('function openPlansModal(e){','// ═══ DEALS'));
  w.eval(part('function showLimitModal(','window.showLimitModal'));
  w.eval(part('function _cityToRu(','window.toggleSubscription'));
  w.eval(part('window.createTransportSub =','window.deleteTransportSub'));
  return {w,el:id=>w.document.getElementById(id),warnings,requests};
}

test('registration, profile and cabinet show the free pilot independently of saved plan and language',t=>{
  const {w,el,requests}=harness(t);
  assert.doesNotMatch(source+html,/\/api\/(?:billing\/create-payment|payments\/create)|openPromoteModal|openPlanPayment|admSetPlan|choosePlan\(/);
  const dialog=el('paywallOverlay');
  el('authOverlay').classList.add('on');
  el('regStep2').style.display='block';
  el('regName').value='Draft';
  w.openPlansModal();
  assert.ok(dialog.classList.contains('on'));
  assert.ok(!el('authOverlay').classList.contains('on'));
  assert.equal(dialog.querySelectorAll('[data-pw-plan]').length,3);
  for(const lang of ['ru','ge','ru']){
    w.lang=lang; w.applyLang(lang);
    const ge=lang==='ge';
    for(const node of [dialog,el('cabTab-pricing')]){
      assert.match(node.textContent,ge?/უფასოა/:/бесплатный/);
      assert.match(node.textContent,ge?/პირდაპირ უხდის/:/платит ему напрямую/);
      assert.match(node.textContent,ge?/შეტყობინებები/:/Уведомления/);
      assert.doesNotMatch(node.textContent,ge?/[а-яё]/iu:/[ა-ჰ]/u);
      assert.doesNotMatch(node.textContent,/₾|Pro|Business|купить|откликов\/мес|ყიდვა/i);
    }
    for(const plan of ['free','pro','business']){
      w.user={plan};
      assert.match(w.getPlanBadge(),ge?/უფასოა/:/бесплатный/);
    }
    w.user=null;
  }
  w.resumeFreeRegistration();
  assert.ok(!dialog.classList.contains('on'));
  assert.ok(el('authOverlay').classList.contains('on'));
  assert.equal(el('regStep2').style.display,'block');
  assert.equal(el('regName').value,'Draft');
  assert.equal(requests.length,0);
});

for(const lang of ['ru','ge'])test('both route alert forms keep free posting and show a localised safety cap in '+lang,async t=>{
  const {w,el,requests,warnings}=harness(t);
  w.lang=lang;w.user={plan:'free'};
  for(const [post,from,to,error,path] of [
    [w.createSubscription,'subFromCity','subToCity','subError','/api/subscriptions/'],
    [w.createTransportSub,'tsSubFrom','tsSubTo','tsSubError','/api/transport-subscriptions/']
  ]){
    el(from).value='Gori';el(to).value='Batumi';
    for (const [status,detail] of [[400,'Превышен лимит подписок (50)'],[403,{error:'limit_exceeded',plan:'Pro'}]]){
      w.reply={status,json:async()=>({detail})};
      await post();
      assert.equal(el(error).style.display,'block');
      assert.match(el(error).textContent,lang==='ge'?/წაშალეთ/:/Удалите/);
      assert.doesNotMatch(el(error).textContent,/Pro|Business|₾|тариф/);
      assert.equal(el(from).value,'Gori');
    }
    w.reply={status:201,json:async()=>({})};
    await post();
    assert.equal(el(from).value,'');
    assert.equal(el(error).style.display,'none');
    assert.ok(requests.slice(-3).every(r=>new URL(r.url).pathname===path && r.options.method==='POST'));
  }
  w.openPaywall('respond');
  w.showLimitModal({resource:'loads',plan:'Pro',limit:5,upgrade_url:'private-value'});
  assert.equal(warnings.length,2);
  for(const warning of warnings){
    assert.match(warning,lang==='ge'?/სცადეთ/:/Попробуйте/);
    assert.doesNotMatch(warning,/Pro|₾|private-value/);
  }
  assert.ok(!el('paywallOverlay').classList.contains('on'));
  assert.equal(requests.length,6);
});
