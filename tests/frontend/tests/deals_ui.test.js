import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const {JSDOM}=createRequire(import.meta.url)('jsdom');
const read=name=>readFileSync(new URL('../../../frontend/'+name,import.meta.url),'utf8');
const main=read('main.js'),script=read('deals-ui.js');
function functions(first,last){
 const start=main.indexOf('function '+first+'('),end=main.indexOf('function '+last+'(',start);
 assert.ok(start>=0&&end>start);
 return main.slice(start,end);
}
function deal(id,overrides={}){
 return {
  id,deal_number:'CH-2027-'+String(id).padStart(4,'0'),status:'confirmed',created_at:'2027-01-02T09:30:00Z',
  load_from:'Тбилиси',load_to:'Батуми',load_kg:1500,load_desc:'Furniture',
  shipper_id:7,carrier_id:8,carrier_confirmed:false,shipper_confirmed:false,price:1200,currency:'GEL',
  shipper:{id:7,name:'Fixture owner',email:'owner@example.test'},
  carrier:{id:8,name:'გიორგი',email:'driver@example.test'},
  ...overrides
 };
}

// Exercise the deployed viewer, contact, review, document and order guards.
// The only side effects allowed in this fixture are local DOM changes and spies.
function cabinet(t,{viewer=7,lang='ru',width=1440}={}){
 const {window:w}=new JSDOM('<section id="sec-orders" class="active"><div id="cabinetPanel" class="cab-ready"><div class="cab-workspace" data-page="deals"><div id="cabTab-deals"><div id="myDealsList"></div></div></div></div></section>',{
  url:'https://fixture.invalid/',runScripts:'outside-only',pretendToBeVisual:true
 });
 const calls=[],errors=[],find=s=>w.document.querySelector(s);
 w.addEventListener('error',e=>errors.push(e.message));
 t.after(()=>{w.close();assert.deepEqual(errors,[])});
 Object.assign(w,{
  user:{userId:viewer},lang,innerWidth:width,TRANSLATIONS:{ru:{},ge:{}},_deals:[],
  translateCity:value=>value,getToken:()=>String(w.user?.userId||''),scrollTo:()=>{},
  fetch:()=>{errors.push('unexpected fetch');throw Error('Unexpected network request')},
  CaucasLegal:{orderButton:id=>'<button data-order-review-id="'+id+'">Order</button>'},
  confirmDelivery:async id=>calls.push(Number(id))
 });
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
 w.eval(functions('esc','_lsSet')+functions('platformChatButton','renderCabLoads')+functions('dealPhoneHref','showSection'));
 w.eval(script);
 const search='.cd-search input';
 return {w,find,calls,
  render(rows){w._deals=rows;w.renderCabDeals();},
  ids(){return [...w.document.querySelectorAll('#myDealsList .cd-row[data-deal-id]')].map(el=>Number(el.dataset.dealId)).sort((a,b)=>a-b);},
  filter(key){find('[data-cd-filter="'+key+'"]').click();},
  type(value){const input=find(search);input.value=value;input.dispatchEvent(new w.Event('input',{bubbles:true}));}
 };
}

for(const lang of ['ru','ge'])test(lang+': parties only confirm delivery after mandatory terms, with an explicit second step',async t=>{
 const {render,w,find,calls}=cabinet(t,{lang});
 const row=deal(31,{legal_workflow_required:true});
 for(const order_agreement of [null,{required:true,status:'draft'},{required:true,status:'partially_confirmed'}]){
  render([{...row,order_agreement}]);
  assert.ok(find('.cd-detail [data-order-review-id="31"]'));
  assert.equal(find('[data-cd-confirm]'),null);
 }
 render([{...row,order_agreement:{required:true,status:'confirmed'}}]);
 const send='[data-cd-confirm="31"]';
 assert.match(find(send).textContent,lang==='ge'?/[ა-ჰ]/:/[а-я]/i);
 assert.ok(find('.cd-detail [data-platform-chat-source="deal_id"][data-platform-chat-id="31"]'));
 find(send).click();
 assert.match(find('#cdConfirm').textContent,/Батуми/);
 assert.deepEqual(calls,[]);
 find('#cdConfirm [data-cd-dismiss]').click();
 assert.deepEqual(calls,[]);
 find(send).click();
 const approve=find('#cdConfirm [data-cd-approve]');
 approve.click();approve.click();await Promise.resolve();
 assert.deepEqual(calls,[31]);
 assert.equal(w.localStorage.length+w.sessionStorage.length,0);
});

for(const viewer of [7,8])test('viewer '+viewer+': action filters distinguish waiting for the other party from my own next step',t=>{
 const {render,find,filter,ids}=cabinet(t,{viewer});
 const mine=viewer===7?'shipper_confirmed':'carrier_confirmed';
 const theirs=viewer===7?'carrier_confirmed':'shipper_confirmed';
 render([
  deal(31,{status:'delivered',[theirs]:true}),deal(32,{status:'delivered',[mine]:true}),
  deal(33,{order_agreement:{required:true,status:'draft'}}),deal(34),deal(35,{status:'in_transit'}),
  deal(36,{status:'completed'}),deal(37,{status:'rated'}),deal(38,{status:'canceled'})
 ]);
 filter('mine');assert.deepEqual(ids(),[31,33]);
 find('.cd-row[data-deal-id="31"]').click();
 assert.ok(find('[data-cd-confirm="31"]'),'older orders without mandatory terms remain actionable');
 assert.match(find('.cd-detail .cab-deal-contact').textContent,viewer===7?/driver@example.test/:/owner@example.test/);
 assert.doesNotMatch(find('.cd-detail').textContent,viewer===7?/owner@example.test/:/driver@example.test/);
 filter('work');assert.deepEqual(ids(),[32,34,35]);
 find('.cd-row[data-deal-id="32"]').click();
 assert.equal(find('[data-cd-confirm]'),null);
 filter('archive');assert.deepEqual(ids(),[36,37,38]);
 find('.cd-row[data-deal-id="38"]').click();
 assert.equal(find('[data-cd-confirm]'),null);
 filter('all');assert.equal(ids().length,8);
});

test('mobile search works with names, routes and numbers. Returning preserves the search and reset clears it',t=>{
 const {render,w,find,ids,type}=cabinet(t,{width:390});
 render([deal(31),deal(32,{load_to:'Поти',carrier:{id:8,name:'Test Logistics'}})]);
 type('TEST');assert.deepEqual(ids(),[32]);
 type('გიორგი');assert.deepEqual(ids(),[31]);
 type('ПОТИ');assert.deepEqual(ids(),[32]);
 type('0031');assert.deepEqual(ids(),[31]);
 find('.cd-row[data-deal-id="31"]').click();
 assert.ok(find('.cd-detail.cab-deal-card[data-deal-id="31"]'));
 find('[data-cd-back]').click();
 assert.equal(find('.cd-search input').value,'0031');
 w.CaucasDeals.reset();w.user={userId:9};
 render([deal(41,{shipper_id:9,shipper:{id:9,name:'Other fixture'}})]);
 assert.deepEqual(ids(),[41]);assert.equal(find('.cd-search input').value,'');
});

test('PDF and rating are gated by completion and viewer permission, including a completed deal rated by the other party',t=>{
 const {render,find}=cabinet(t),pdf='.cd-detail .cab-btn.pdf',rate='.cd-detail .cd-rate';
 for(const status of ['confirmed','loading','in_transit','delivered','disputed','cancelled']){
  render([deal(51,{status,viewer_can_rate:true})]);
  assert.equal(find(pdf),null,status);
  assert.equal(find(rate),null,status);
 }
 const closed=deal(51,{status:'completed',shipper_confirmed:true,carrier_confirmed:true,act_number:"');untrusted();//"});
 for(const status of ['completed','rated']){
  render([{...closed,status,viewer_can_rate:true}]);
  assert.ok(find(pdf));
  assert.match(find(rate).getAttribute('onclick'),/^rateDealPrompt\(51\b/);
  assert.doesNotMatch(find(rate).getAttribute('onclick'),/untrusted/);
  assert.equal(find('[data-cd-confirm]'),null);
  render([{...closed,status,viewer_can_rate:false}]);
  assert.ok(find(pdf));
  assert.equal(find(rate),null);
 }
});

test('render foreign text as text and preserve author-only review visibility controls',t=>{
 const {render,find,w}=cabinet(t);
 const markup='<img src=x onerror="untrusted()">';
 render([deal(41,{status:'rated',viewer_can_rate:false,viewer_has_rated:true,
  carrier:{id:8,name:markup},load_to:markup,load_desc:markup,
  my_review:{score:4,comment:markup},counterparty_review:{score:5,comment:'Private feedback'},
  document_archive:{issued:true,issued_at:'2027-01-03T10:11:12Z'}})]);
 assert.equal(find('#myDealsList img'),null);
 assert.ok(find('.cd-detail').textContent.includes(markup));
 assert.ok(find('.cd-detail [data-deal-document-state="archived"]'));
 assert.ok(find('[data-review="mine"] [data-review-visibility-deal="41"]'));
 assert.ok(find('[data-review="counterparty"]'));
 assert.equal(find('[data-review="counterparty"] [data-review-visibility-deal]'),null);
 w.lang='ge';w.CaucasDeals.refreshLanguage();
 assert.match(find('[data-review="mine"]').textContent,/თქვენი შეფასება/);
 assert.equal(find('#myDealsList img'),null);
});

test('a pending delivery confirmation cannot survive a session reset',t=>{
 const {render,w,find,calls}=cabinet(t);
 render([deal(31,{status:'delivered',carrier_confirmed:true})]);
 find('[data-cd-confirm="31"]').click();const old=find('#cdConfirm [data-cd-approve]');
 assert.ok(old);w.CaucasDeals.reset();w.user={userId:42};
 assert.equal(find('#cdConfirm[open]'),null);
 assert.doesNotMatch(w.document.body.textContent,/driver@example.test|CH-2027-0031/);
 old.click();assert.deepEqual(calls,[]);
});

test('no private actions or counterparty contact for a third party',t=>{
 const {render,find}=cabinet(t,{viewer:9});
 render([deal(31,{status:'delivered',carrier_confirmed:true})]);
 assert.equal(find('.cab-deal-contact,[data-cd-confirm],[data-platform-chat-id],[data-order-review-id]'),null);
});

test('a live refresh changing the price invalidates the visible delivery confirmation',t=>{
 const {render,find,calls}=cabinet(t);
 render([deal(31)]);
 find('[data-cd-confirm="31"]').click();
 const pending=find('#cdConfirm [data-cd-approve]');
 render([deal(31,{price:1240})]);
 pending.click();
 assert.deepEqual(calls,[]);
});

test('loading another page preserves search and rejects late results from a previous account',async t=>{
 const {render,find,ids,type,w}=cabinet(t);
 w.API_BASE=w.location.origin;
 const requests=[];
 let release;
 w.fetch=async (url,opts)=>{
  requests.push([new URL(url).searchParams.get('offset'),opts.cache,opts.credentials]);
  if(requests.length===1)return {ok:true,json:async()=>({total:3,deals:[deal(32,{load_to:'Поти'})]})};
  return new Promise(resolve=>{release=()=>resolve({ok:true,json:async()=>({total:3,deals:[deal(33)]})})});
 };
 w._deals=[deal(31)];
 w.renderCabDeals(3);type('Поти');
 assert.deepEqual(ids(),[]);
 find('[data-cd-more]').click();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(ids(),[32]);
 find('[data-cd-more]').click();
 w.CaucasDeals.reset();w.user={userId:8};render([deal(61)]);
 release();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(requests,[['1','no-store','omit'],['2','no-store','omit']]);
 assert.deepEqual(ids(),[61]);assert.deepEqual(w._deals.map(row=>row.id),[61]);
});

test('opening an unavailable notification target never shows a different deal in its place',t=>{
 const {render,find,w}=cabinet(t);
 render([deal(31)]);
 w.CaucasDeals.open(41);
 assert.equal(find('.cd-detail'),null);
 assert.match(find('.cd-blank').textContent,/41/);
 render([deal(31),deal(41)]);
 assert.equal(find('.cd-detail').dataset.dealId,'41');
});
