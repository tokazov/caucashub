import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const {JSDOM}=createRequire(import.meta.url)('jsdom');
const script=readFileSync(new URL('../../../frontend/responses-ui.js',import.meta.url),'utf8');
const main=readFileSync(new URL('../../../frontend/main.js',import.meta.url),'utf8');
const phone=main.slice(main.indexOf('function dealPhoneHref('),main.indexOf('function dealViewerRole('));
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const stamp='2027-01-02T09:30:00Z';
const cargo=(id=10,response={},listing={})=>({
  car:false,
  a:{id:418,from:'Тбилиси',to:'Батуми',type:'tent',kg:1500,price:940,cur:'GEL',status:'active',...listing},
  r:{id,price:710,currency:'GEL',message:'Fixture cargo offer',status:'pending',userId:86,created_at:stamp,...response}
});
const truck=(id=20,response={},listing={})=>({
  car:true,
  a:{id:265,from_city:'Гори',to_city:'Поти',capacity_kg:4000,truck_type:'ref',status:'active',...listing},
  r:{id,shipper_name:'Fixture shipper',user_id:87,cargo_description:'Furniture',weight_kg:300,
    price:460,status:'pending',created_at:stamp,...response}
});
const sent=(id,status='pending')=>({
  id,status,load_id:449,from:'Рустави',to:'Кутаиси',price:330,currency:'USD',message:'My cargo offer',created_at:stamp
});
const request=(id,status='pending')=>({
  id,status,transport_offer_id:276,cargo_description:'Fixture delivery',weight_kg:450,price:170,created_at:stamp
});

function cabinet(t,{lang='ru',width=1440}={}){
  const {window:w}=new JSDOM('<section id="sec-orders" class="active"><div id="cabinetPanel" class="cab-ready"><div class="cab-workspace" data-page="inbox"><div id="cabTab-inbox"><div id="crFixture"></div></div></div></div></section>',{
    url:'https://fixture.invalid/',runScripts:'outside-only',pretendToBeVisual:true
  });
  const calls=[],errors=[],find=s=>w.document.querySelector(s),all=s=>[...w.document.querySelectorAll(s)];
  const root=find('#crFixture'),warnings=[],toasts=[];
  w.addEventListener('error',e=>errors.push(e.message));
  t.after(()=>{w.close();assert.deepEqual(errors,[]);});
  Object.assign(w,{
    user:{userId:7,role:'both'},lang,innerWidth:width,TRANSLATIONS:{ru:{},ge:{}},_orders:[],
    translateCity:value=>value,getToken:()=>String(w.user?.userId||''),scrollTo:()=>{},
    loadMyTransportRequestsOut:async()=>{},loadCabinetData:()=>{},
    showToastWarn:value=>warnings.push(value),showToast:value=>toasts.push(value),
    fetch:()=>{errors.push('unexpected fetch');throw Error('Unexpected network request');},
    confirm:()=>{errors.push('unexpected native confirmation');return false;}
  });
  for(const name of ['acceptResponse','rejectResponse','acceptTransportReq','rejectTransportReq','cancelMyResponse','cancelMyTransportReq']){
    w[name]=async(...args)=>{calls.push([name,...args]);return true;};
  }
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  w.eval(phone);
  w.eval(script);
  const ui=w.CaucasResponses;
  function render(source,page='inbox',loadState='ready',transportState='ready'){
    find('.cab-workspace').dataset.page=page;
    ui.select(page);
    ui.render(root,page,source,loadState,transportState);
  }
  function click(selector){
    const target=find(selector);
    assert.ok(target,'Missing '+selector);
    target.click();
  }
  return {w,ui,root,calls,render,find,all,click,warnings,toasts,
    keys:()=>all('.cr-row[data-cr-open]').map(el=>el.dataset.crOpen).sort(),
    offers:()=>all('.cr-offer[data-cr-key]').map(el=>el.dataset.crKey),
    open:key=>click('.cr-row[data-cr-open="'+key+'"]')
  };
}

test('incoming bids group by listing and source even when numeric IDs collide',t=>{
  const h=cabinet(t);
  h.render([cargo(10),cargo(11),truck(10,{}, {id:418})]);
  assert.deepEqual(h.keys(),['l418','t418']);
  h.open('l418');
  assert.deepEqual(h.offers().sort(),['l10','l11']);
  assert.equal(h.find('.cr-offer[data-cr-key="t10"]'),null);
  h.open('t418');
  assert.deepEqual(h.offers(),['t10']);
  assert.match(h.find('.cr-offer').textContent,/Furniture/);
});

test('GEL and USD quotes retain their currencies when comparing offers',t=>{
  const h=cabinet(t);
  h.render([cargo(10),cargo(11,{price:290,currency:'USD'})]);
  h.open('l418');
  assert.equal(h.find('[data-cr-sort]'),null);
  assert.match(h.find('.cr-row .cr-lower b').textContent,/Сравнить/);
  const lari=h.find('.cr-offer[data-cr-key="l10"]').textContent;
  const usd=h.find('.cr-offer[data-cr-key="l11"]').textContent;
  assert.match(lari,/710\s*(₾|GEL)/);
  assert.match(usd,/290\s*(\$|USD)/);
  assert.doesNotMatch(usd,/290\s*(₾|GEL)/);
});

test('sorting compares pending offers of one currency and preserves previous declines in history',t=>{
  const h=cabinet(t);
  h.render([cargo(10,{price:590}),cargo(11,{price:850}),cargo(12,{price:100,status:'rejected'})]);
  h.open('l418');
  const visible=()=>h.all('.cr-inner > .cr-offer').map(el=>el.dataset.crKey);
  assert.deepEqual(visible(),['l11','l10']);
  assert.match(h.find('.cr-row .cr-lower b').textContent,/590/);
  assert.ok(h.find('details [data-cr-key="l12"]'));
  assert.equal(h.find('details [data-cr-accept]'),null);
  h.click('[data-cr-sort]');
  assert.deepEqual(visible(),['l10','l11']);
  h.click('[data-cr-sort]');
  assert.deepEqual(visible(),['l11','l10']);
});

for(const [lang,width] of [['ru',1440],['ge',375]])for(const car of [false,true]){
  test(lang+' '+width+': approving a '+(car?'transport request':'cargo bid')+' needs a second click and sends once',async t=>{
    const h=cabinet(t,{lang,width});
    h.render([cargo(10),truck(10)]);
    h.open(car?'t265':'l418');
    const selector='.cr-offer[data-cr-key="'+(car?'t10':'l10')+'"] [data-cr-accept]';
    h.click(selector);
    const modal=h.find('#crConfirm[open]');
    assert.ok(modal);
    assert.match(modal.textContent,car?/Поти/:/Батуми/);
    assert.deepEqual(h.calls,[]);
    const approve=h.find('#crConfirm [data-cr-approve]');
    assert.match(approve.textContent,lang==='ge'?/[ა-ჰ]/:/[а-я]/i);
    approve.click();approve.click();
    await settle();
    assert.deepEqual(h.calls,[car?['acceptTransportReq',10]:['acceptResponse',418,10]]);
    assert.equal(h.w.localStorage.length+h.w.sessionStorage.length,0);
  });
}

test('private contact fields stay hidden on pending cargo and transport requests',t=>{
  const h=cabinet(t);
  h.render([cargo(10,{phone:'00001'}),truck(20,{shipper_phone:'00002'})]);
  for(const [key,source,id] of [['l418','response_id',10],['t265','transport_request_id',20]]){
    h.open(key);
    assert.doesNotMatch(h.root.innerHTML,/00001|00002|href="tel:/);
    assert.ok(h.find('[data-platform-chat-source="'+source+'"][data-platform-chat-id="'+id+'"]'));
  }
});

test('accepted entries show only their own contact and no more acceptance controls',t=>{
  const h=cabinet(t);
  h.render([cargo(10,{phone:'00001',status:'accepted'}),truck(20,{shipper_phone:'00002',status:'accepted'})]);
  for(const [key,tel] of [['l418','00001'],['t265','00002']]){
    h.open(key);
    assert.deepEqual(h.all('.cr-contact a').map(e=>e.href),['tel:'+tel]);
    assert.equal(h.find('[data-cr-accept],[data-cr-reject]'),null);
    assert.ok(h.find('[data-cr-deal]'));
  }
});

test('long user text stays inert in the list, selected card and confirmation',t=>{
  const h=cabinet(t,{width:320});
  const markup='<img src=x onerror="untrusted()">';
  const long='გრძელი'.repeat(50);
  h.render([cargo(10,{message:markup},{from:long+markup}),truck(20,{shipper_name:long+markup,cargo_description:markup},{to_city:long+markup})]);
  for(const [listing,key] of [['l418','l10'],['t265','t20']]){
    h.open(listing);
    assert.ok(h.find('.cr-banner').textContent.includes(long+markup));
    assert.ok(h.find('.cr-offer').textContent.includes(markup));
    h.click('.cr-offer[data-cr-key="'+key+'"] [data-cr-accept]');
    assert.equal(h.find('[onerror],img[src="x"]'),null);
    h.find('#crConfirm').close();
  }
  assert.deepEqual(h.calls,[]);
});

for(const [key,action] of [['l418',['rejectResponse',418,10]],['t265',['rejectTransportReq',10,true]]]){
  test(key+': declining touches only the selected request, not a matching ID from another source',async t=>{
    const h=cabinet(t);
    h.render([cargo(10),truck(10)]);
    h.open(key);
    h.click('[data-cr-reject]');
    assert.deepEqual(h.calls,[]);
    h.click('#crConfirm [data-cr-approve]');
    await settle();
    assert.deepEqual(h.calls,[action]);
    assert.deepEqual(h.keys(),[key==='l418'?'t265':'l418']);
    h.click('[data-cr-tab="old"]');
    assert.deepEqual(h.keys(),[key]);
    assert.equal(h.find('[data-cr-accept],[data-cr-reject],[data-cr-withdraw]'),null);
  });
}

test('mobile back, search and type filters isolate groups without losing the selected tab',t=>{
  const h=cabinet(t,{lang:'ge',width:320});
  h.render([cargo(),truck()]);
  h.open('l418');
  assert.ok(h.find('#crPanel.cr-reading'));
  h.click('[data-cr-back]');
  assert.equal(h.find('#crPanel.cr-reading'),null);
  const search=h.find('input[type="search"]');
  search.value='№ 265';
  search.dispatchEvent(new h.w.Event('input',{bubbles:true}));
  assert.deepEqual(h.keys(),['t265']);
  h.click('[data-cr-clear]');
  h.click('[data-cr-filter]');
  h.click('#crConfirm [data-kind="cargo"]');
  assert.deepEqual(h.keys(),['l418']);
  assert.ok(h.find('[data-cr-tab="in"][aria-pressed="true"]'));
});

test('reset removes previous-account details and invalidates a pending confirmation',t=>{
  const h=cabinet(t);
  h.render([cargo()]);
  h.open('l418');
  h.click('[data-cr-accept]');
  const approve=h.find('#crConfirm [data-cr-approve]');
  assert.ok(approve);
  h.ui.reset();
  h.w.user={userId:92,role:'both'};
  assert.equal(h.find('#crConfirm[open]'),null);
  assert.doesNotMatch(h.w.document.body.textContent,/Fixture cargo offer|Батуми/);
  approve.click();
  h.render([truck()]);
  assert.deepEqual(h.keys(),['t265']);
  assert.deepEqual(h.calls,[]);
});

test('sent cargo and transport requests are separate from incoming and archived rows',t=>{
  const h=cabinet(t);
  h.ui.sent([sent(12),sent(13,'withdrawn')],2);
  h.ui.requests([request(25),request(26,'canceled')],2);
  h.render([cargo(),truck()],'responses');
  assert.deepEqual(h.keys(),['q25','r12']);
  assert.equal(h.find('[data-cr-accept]'),null);
  h.click('[data-cr-tab="old"]');
  assert.deepEqual(h.keys(),['q26','r13']);
  assert.equal(h.find('[data-cr-accept]'),null);
  h.click('[data-cr-tab="in"]');
  assert.deepEqual(h.keys(),['l418','t265']);
  h.click('[data-cr-tab="sent"]');
  assert.deepEqual(h.keys(),['q25','r12']);
});

test('switching accounts blocks a stale approval even before a new list arrives',async t=>{
  const h=cabinet(t);
  h.render([truck()]);
  h.open('t265');
  h.click('[data-cr-accept]');
  const approve=h.find('#crConfirm [data-cr-approve]');
  assert.ok(approve);
  h.w.user={userId:92,role:'both'};
  approve.click();
  await settle();
  assert.deepEqual(h.calls,[]);
});

test('a refreshed price cannot be accepted with an outdated confirmation',async t=>{
  const h=cabinet(t);
  h.render([cargo()]);
  h.open('l418');
  h.click('[data-cr-accept]');
  const approve=h.find('#crConfirm [data-cr-approve]');
  assert.ok(approve);
  h.ui.render(h.root,'inbox',[cargo(10,{price:895})],'ready','ready');
  approve.click();
  await settle();
  assert.deepEqual(h.calls,[]);
  assert.equal(h.warnings.length,1);
});

test('logout discards sent rows so a second account starts with no outgoing responses',t=>{
  const h=cabinet(t);
  h.ui.sent([sent(12)],1);
  h.ui.requests([request(25)],1);
  h.render([],'responses');
  assert.deepEqual(h.keys(),['q25','r12']);
  h.ui.reset();
  h.w.user={userId:92,role:'both'};
  h.render([],'responses');
  assert.deepEqual(h.keys(),[]);
  assert.doesNotMatch(h.root.textContent,/Fixture delivery|Кутаиси/);
});

for(const [key,name,args] of [['q25','cancelMyTransportReq',[25,true]],['r12','cancelMyResponse',[12,12,true]]]){
  test(key+': withdrawal keeps the pending row on failure and archives it only after success',async t=>{
    const h=cabinet(t);
    h.ui.sent([sent(12)],1);
    h.ui.requests([request(25)],1);
    h.render([],'responses');
    h.open(key);
    h.click('[data-cr-withdraw]');
    h.click('#crConfirm [data-cr-dismiss]');
    assert.deepEqual(h.calls,[]);
    h.w[name]=async(...params)=>{h.calls.push(params);return h.calls.length===2;};
    for(let i=0;i<2;i++){
      h.click('[data-cr-withdraw]');
      h.click('#crConfirm [data-cr-approve]');
      await settle();
      assert.deepEqual(h.calls[i],args);
      assert.equal(h.toasts.length,i);
      assert.equal(h.keys().includes(key),i===0);
    }
    h.click('[data-cr-tab="old"]');
    assert.deepEqual(h.keys(),[key]);
    assert.equal(h.find('[data-cr-withdraw]'),null);
  });
}

test('late paginated data cannot overwrite another account’s outgoing rows',async t=>{
  const h=cabinet(t);
  let release;
  const seen=[];
  h.w.API_BASE=h.w.location.origin;
  h.w.fetch=(url,options)=>{
    seen.push([url,options.credentials,options.redirect]);
    return new Promise(resolve=>{release=()=>resolve({ok:true,json:async()=>({responses:[sent(13)],total:2})});});
  };
  h.ui.sent([sent(12)],2);
  h.ui.requests([],0);
  h.render([],'responses');
  h.click('[data-cr-more]');
  h.ui.reset();
  h.w.user={userId:92,role:'both'};
  h.ui.sent([sent(30)],1);
  h.ui.requests([],0);
  h.render([],'responses');
  release();
  await settle();
  assert.deepEqual(seen,[[h.w.location.origin+'/api/responses/my?limit=100&offset=1','omit','error']]);
  assert.deepEqual(h.keys(),['r30']);
});
