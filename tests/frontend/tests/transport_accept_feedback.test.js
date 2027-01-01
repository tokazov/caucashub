import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{JSDOM}=require('jsdom');
const main=readFileSync(new URL('../../../frontend/main.js',import.meta.url),'utf8');
const slice=(from,to)=>{const a=main.indexOf(from),b=main.indexOf(to,a);assert.ok(a>=0&&b>a);return main.slice(a,b);};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const settle=async()=>{for(let i=0;i<24;i++)await Promise.resolve();};
const response=(status=200,data={ok:true,deal_id:31})=>({status,ok:status>=200&&status<300,json:async()=>data});
const request=(status='active')=>({id:11,status:'pending',shipper_id:7,shipper_name:'Test shipper',cargo_description:'Synthetic cargo',_offer:{status,from_city:'Владикавказ',to_city:'Тбилиси'}});

function harness(t,locale='ru'){
  const dom=new JSDOM('<div id="myTransportRequestsIn"></div>',{url:'http://fixture.test/',runScripts:'outside-only'}),w=dom.window;
  t.after(()=>w.close());
  const calls={requests:[],success:[],warnings:[],incoming:0,cabinet:0,notifications:0};
  Object.assign(w,{user:{userId:8},token:'token-a',lang:locale,getToken:()=>w.token,API_BASE:'http://fixture.test',AbortSignal,
    showToast:(value,color)=>calls.success.push([value,color]),showToastWarn:value=>calls.warnings.push(value),loadIncomingTransportRequests:async()=>{calls.incoming++;},
    loadCabinetData:async()=>{calls.cabinet++;},refreshNotifications:()=>{calls.notifications++;},_lsDel(){},closeModal(){}});
  w.respond=async()=>response();
  w.fetch=async(url,options)=>{calls.requests.push({url,options});return w.respond(url,options);};
  w.eval(slice('const TRANSLATIONS =','function applyLang('));
  w.eval(slice('function esc(s) {','// ── SAFE LOCALSTORAGE'));
  w.eval(slice('// Transport request acceptance state belongs','window.rejectTransportReq ='));
  w.eval(slice('function resetCabinetState(','function showUserState('));
  w.renderIncomingTransportRequests([request()]);
  return{w,calls,button:()=>w.document.querySelector('[data-transport-accept="11"]'),
    reject:()=>w.document.querySelector('[data-transport-reject="11"]'),
    feedback:()=>w.document.querySelector('[data-transport-accept-feedback="11"]')?.textContent||'',
    text:key=>w.TRANSLATIONS[locale][key]};
}

for(const locale of ['ru','ge']){
  test('confirmed acceptance reports success before slow refresh and blocks repeat taps in '+locale,async t=>{
    const h=harness(t,locale),held=deferred();
    h.w.loadIncomingTransportRequests=()=>{h.calls.incoming++;return held.promise;};
    const pending=h.w.acceptTransportReq(11);await settle();
    assert.deepEqual(h.calls.success,[[h.text('transport_req_accept_success'),'#17784f']]);assert.deepEqual(h.calls.warnings,[]);
    assert.equal(h.calls.cabinet,1,'Cabinet refresh must start even while incoming refresh is slow');
    assert.equal(h.calls.notifications,1);assert.equal(h.button().disabled,true);assert.equal(h.reject().disabled,true);
    await h.w.acceptTransportReq(11);assert.equal(h.calls.requests.length,1);
    held.reject(Error('Isolated refresh failure'));await pending;
    assert.equal(h.calls.success.length,1);assert.equal(h.calls.warnings.length,0,'A committed POST must not become a false failure');
    assert.equal(h.feedback(),h.text('transport_req_accept_success'));assert.equal(h.button().disabled,true);
  });

  for(const [status,key]of [[400,'conflict'],[401,'auth'],[403,'forbidden'],[404,'missing'],[409,'conflict'],[422,'error'],[429,'rate'],[500,'error'],[503,'error']])
  test('safe localized HTTP '+status+' acceptance feedback in '+locale,async t=>{
    const h=harness(t,locale);h.w.respond=async()=>response(status,{detail:'SQL SECRET <img src=x onerror=alert(1)> '+ 'x'.repeat(4000)});
    await h.w.acceptTransportReq(11);
    assert.deepEqual(h.calls.warnings,[h.text('transport_req_accept_'+key)]);assert.equal(h.feedback(),h.text('transport_req_accept_'+key));
    assert.equal(h.button().disabled,false);assert.equal(h.reject().disabled,false);assert.equal(h.button().hasAttribute('aria-busy'),false);
    assert.equal(h.calls.incoming+h.calls.cabinet+h.calls.notifications,0);
    assert.equal(h.w.document.querySelector('img'),null);assert.ok(!h.w.document.body.textContent.includes('SQL SECRET'));
    if(locale==='ge'){assert.match(h.feedback(),/[ა-ჰ]/u);assert.doesNotMatch(h.feedback(),/[А-Яа-яЁё]/u);}
  });

  for(const data of [null,{}, {ok:true}, {ok:false,deal_id:31}, {ok:true,deal_id:0}, {ok:true,deal_id:'31'}])
  test('malformed success cannot announce a deal in '+locale+': '+JSON.stringify(data),async t=>{
    const h=harness(t,locale);h.w.respond=async()=>response(200,data);await h.w.acceptTransportReq(11);
    assert.deepEqual(h.calls.warnings,[h.text('transport_req_accept_uncertain')]);
    assert.equal(h.calls.incoming+h.calls.cabinet+h.calls.notifications,0);assert.equal(h.button().disabled,false);
  });

  test('invalid JSON result and network failure stay visible and retryable in '+locale,async t=>{
    const h=harness(t,locale);h.w.respond=async()=>({ok:true,status:200,json:async()=>{throw Error('Malformed JSON');}});
    await h.w.acceptTransportReq(11);assert.equal(h.feedback(),h.text('transport_req_accept_uncertain'));
    h.w.respond=async()=>{throw Error('Network unavailable');};await h.w.acceptTransportReq(11);
    assert.equal(h.feedback(),h.text('transport_req_accept_network'));assert.equal(h.button().disabled,false);
    assert.equal(h.calls.incoming+h.calls.cabinet+h.calls.notifications,0);
  });
}

test('pending acceptance disables both actions and survives an incoming list rerender',async t=>{
  const h=harness(t),held=deferred();h.w.respond=()=>held.promise;
  const pending=h.w.acceptTransportReq(11);assert.equal(h.button().disabled,true);assert.equal(h.reject().disabled,true);
  assert.equal(h.button().getAttribute('aria-busy'),'true');h.w.renderIncomingTransportRequests([request()]);
  assert.equal(h.button().disabled,true);assert.equal(h.reject().disabled,true);
  await h.w.acceptTransportReq(11);assert.equal(h.calls.requests.length,1);
  held.resolve(response(500));await pending;assert.equal(h.button().disabled,false);assert.equal(h.reject().disabled,false);
});

for(const status of ['taken','completed','canceled',undefined])test('pending request on unavailable offer has explanation and rejection but no Accept: '+status, t=>{
  const h=harness(t);h.w.renderIncomingTransportRequests([request(status)]);
  if(status===undefined){const row=request();delete row._offer.status;h.w.renderIncomingTransportRequests([row]);}
  assert.equal(h.button(),null);assert.ok(h.reject());assert.equal(h.feedback(),h.text('transport_req_offer_unavailable'));
});

for(const mode of ['logout','new-owner','rotated-token','reset'])test('late acceptance response cannot change a different session: '+mode,async t=>{
  const h=harness(t),held=deferred();h.w.respond=()=>held.promise;const pending=h.w.acceptTransportReq(11);
  if(mode==='logout')h.w.user=null;
  if(mode==='new-owner')h.w.user={userId:9};
  if(mode==='rotated-token')h.w.token='token-b';
  if(mode==='reset')h.w.resetCabinetState();
  held.resolve(response());await pending;
  assert.equal(h.calls.warnings.length,0);assert.equal(h.calls.incoming+h.calls.cabinet+h.calls.notifications,0);
});

test('an old session response cannot unlock or remove a new session pending request',async t=>{
  const h=harness(t),first=deferred(),second=deferred();let reads=0;h.w.respond=()=>++reads===1?first.promise:second.promise;
  const old=h.w.acceptTransportReq(11);h.w.resetCabinetState();h.w.user={userId:9};h.w.token='token-b';h.w.renderIncomingTransportRequests([request()]);
  const current=h.w.acceptTransportReq(11);first.resolve(response());await old;
  assert.equal(h.button().disabled,true);assert.equal(h.calls.warnings.length,0);assert.equal(h.calls.requests.length,2);
  second.resolve(response(403));await current;assert.equal(h.button().disabled,false);assert.equal(h.calls.warnings.length,1);
});

test('missing session gives a localized prompt without sending an acceptance',async t=>{
  const h=harness(t,'ge');h.w.token=null;await h.w.acceptTransportReq(11);
  assert.equal(h.calls.requests.length,0);assert.equal(h.feedback(),h.text('transport_req_accept_auth'));
});

test('acceptance works without AbortSignal.timeout and clears its legacy timeout',async t=>{
  const h=harness(t),timers=new Map();let next=0;h.w.AbortSignal={};
  h.w.setTimeout=(callback,delay)=>{timers.set(++next,{callback,delay});return next;};h.w.clearTimeout=id=>timers.delete(id);
  await h.w.acceptTransportReq(11);
  assert.equal(h.calls.requests.length,1);assert.equal(h.calls.requests[0].options.method,'POST');
  assert.equal(h.calls.requests[0].options.signal.aborted,false);assert.equal(timers.size,0);
  assert.deepEqual(h.calls.success,[[h.text('transport_req_accept_success'),'#17784f']]);assert.deepEqual(h.calls.warnings,[]);
});

test('the fallback timeout includes a hanging JSON body and aborts when supported',async t=>{
  const h=harness(t),timers=new Map(),held=deferred();let next=0;h.w.AbortSignal={};
  h.w.setTimeout=(callback,delay)=>{timers.set(++next,{callback,delay});return next;};h.w.clearTimeout=id=>timers.delete(id);
  h.w.respond=async()=>({ok:true,status:200,json:()=>held.promise});
  const pending=h.w.acceptTransportReq(11);await settle();
  assert.equal(h.calls.warnings.length,0);assert.equal(timers.size,1);
  const timeout=[...timers.values()][0];assert.equal(timeout.delay,15000);timeout.callback();await pending;
  assert.equal(h.calls.requests[0].options.signal.aborted,true);assert.equal(timers.size,0);
  assert.equal(h.feedback(),h.text('transport_req_accept_network'));assert.equal(h.button().disabled,false);
  assert.equal(h.calls.incoming+h.calls.cabinet+h.calls.notifications,0);
  held.resolve({ok:true,deal_id:31});await settle();assert.equal(h.calls.warnings.length,1,'Late JSON must not invent success after timeout');
});

test('a browser without AbortController still has a bounded pending POST',async t=>{
  const h=harness(t),timers=new Map(),held=deferred();let next=0;h.w.AbortSignal=undefined;h.w.AbortController=undefined;
  h.w.setTimeout=(callback,delay)=>{timers.set(++next,{callback,delay});return next;};h.w.clearTimeout=id=>timers.delete(id);
  h.w.respond=()=>held.promise;const pending=h.w.acceptTransportReq(11);await settle();
  assert.equal(h.calls.requests.length,1);assert.equal('signal' in h.calls.requests[0].options,false);
  const timeout=[...timers.values()][0];assert.equal(timeout.delay,15000);timeout.callback();await pending;
  assert.equal(timers.size,0);assert.equal(h.feedback(),h.text('transport_req_accept_network'));assert.equal(h.button().disabled,false);
  held.resolve(response());await settle();assert.equal(h.calls.warnings.length,1);
});
