import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const {JSDOM}=createRequire(import.meta.url)('jsdom');
const script=readFileSync(new URL('../../../frontend/owner-listing-ui.js',import.meta.url),'utf8')+readFileSync(new URL('../../../frontend/my-loads.js',import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const load=(id,rest={})=>({id,serverId:id,userId:7,status:'active',from:'Tbilisi',to:'Poti',
  type:'tent',kg:1250,price:220,cur:'₾',scope:'local',desc:'Crates',load_date:'2027-01-02',...rest});

function setup(t,loads){
 const {window:w}=new JSDOM('<div id="myLoadsList"></div>',{url:'https://example.test/',runScripts:'outside-only'});
 const root=w.document.getElementById('myLoadsList'),find=s=>w.document.querySelector(s),calls=[],errors=[];
 const act=(a,k)=>find('[data-ml="'+a+'"]'+(k?'[data-key="'+k+'"]':'')).click();
 w.addEventListener('error',e=>errors.push(e.message));
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 Object.assign(w,{user:{userId:7,role:'both'},_myLoads:loads,_deals:[],_loadResponses:{},lang:'ru',
  getToken:()=>String(w.user.userId),translateCity:v=>v,getTypeLabel:v=>v,
  loadingDayToday:()=>'2027-01-02',shiftLoadingDay:(_,n)=>'2027-01-0'+(2+n),
  showToast:()=>calls.push('saved'),loadCabinetData:()=>calls.push('reload'),syncLoadsFromServer:()=>calls.push('market'),
  switchCabTab:page=>calls.push(page),CaucasDeals:{open:id=>calls.push(id)},CaucasResponses:{openLoad:id=>calls.push(id)},
  scrollTo:()=>{},CaucasAPI:{},fetch:()=>assert.fail('no network')});
 w.eval(script);
 const render=(status='ready')=>w.CaucasMyLoads.render(root,status);
 render();
 t.after(()=>{w.close();assert.deepEqual(errors,[]);});
 const ids=()=>[...root.querySelectorAll('.ml-row')].map(e=>Number(e.dataset.id));
 return {w,root,find,act,render,calls,ids};
}

test('Tbilisi end day is inclusive, only date expiry allows renewal, owner and id stay scoped',t=>{
 const h=setup(t,[load(1,{load_date:'2026-12-31',load_date_end:'2027-01-02'}),load(2,{load_date:'2027-01-01'}),
   load(3,{status:'taken'}),load(4,{status:'completed'}),load(5,{status:'expired'}),load(6,{status:'paused'}),
   load(7,{userId:11}),load(8,{status:'canceled'}),load(9,{is_demo:true}),load(10,{serverId:null}),load(1)]);
 h.act('tab','live');assert.deepEqual(h.ids(),[1]);
 h.act('tab','deal');assert.deepEqual(h.ids(),[3]);
 h.act('tab','archive');assert.deepEqual(h.ids(),[2,4,5,6,9]);
 assert.ok(h.find('[data-ml=renew]'));
 for(const id of [4,5,6,9]){
  h.find('[data-id="'+id+'"].ml-row').click();
  assert.equal(h.find('[data-ml=renew],[data-ml=edit],[data-ml=more]'),null);
 }
});

test('escape user input and do not pick a lowest offer across currencies or show pending contacts',t=>{
 const h=setup(t,[load(51,{desc:'<img src=x>',from:'<i onclick="x">',pay:'<script>'})]);
 const offers=h.w._loadResponses[51]=[{id:4,status:'pending',phone:'PRIVATE',price:110,currency:'USD'},{id:9,status:'pending',price:210,currency:'GEL'}];
 h.render();
 assert.equal(h.root.querySelector('script,img,[onclick],a[href^="tel:"]'),null);
 assert.doesNotMatch(h.root.textContent,/PRIVATE|110|низкая цена/);
 offers[1].currency='USD';h.render();
 assert.match(h.root.textContent,/110\s*\$/);h.act('bids');assert.deepEqual(h.calls,['inbox',51]);
});

test('a booked load opens its own deal, never a different shipper or canceled deal',t=>{
 const h=setup(t,[load(41,{status:'taken'})]);
 h.w._deals=[{id:1,load_id:41,status:'canceled'},{id:2,load_id:41,shipper_id:12},{id:3,load_id:41,shipper_id:7}];
 h.w.lang='ge';h.render();
 assert.match(h.root.textContent,/გარიგება № 3/);
 assert.equal(h.find('[data-ml=edit]'),null);
 h.act('deal');assert.deepEqual(h.calls,['deals',3]);
});

test('failed renewal preserves dates; retry submits only dates once and updates the same row',async t=>{
 const h=setup(t,[load(42,{load_date:'2026-12-31'})]);
 const sent=[];
 h.w.CaucasAPI.updateLoad=async(id,body)=>{
  sent.push([id,{...body}]);return sent.length===1?{ok:false}:{ok:true,load:load(id,body)};
 };
 h.act('renew');h.act('quick','2');
 const submit=h.find('[type=submit]');submit.click();await tick();
 assert.ok(h.find('[role=alert]').textContent);assert.equal(h.w._myLoads[0].load_date,'2026-12-31');
 submit.click();submit.click();await tick();
 assert.equal(sent.length,2);
 assert.deepEqual(sent[1],[42,{load_date:'2027-01-04',load_date_end:'2027-01-04'}]);
 assert.deepEqual(h.ids(),[42]);assert.equal(h.find('#myLoadsDialog'),null);
 assert.equal(h.find('[data-ml=renew]'),null);assert.deepEqual(h.calls,['saved','reload','market']);
});

test('an old reply cannot write into the next account or restore a private dialog',async t=>{
 const h=setup(t,[load(42,{load_date:'2026-12-31'})]);
 let finish;h.w.CaucasAPI.updateLoad=()=>new Promise(resolve=>{finish=resolve;});
 h.act('renew');h.find('[type=submit]').click();
 h.w.CaucasMyLoads.reset();h.w.user={userId:18,role:'both'};
 assert.equal(h.root.textContent,'');assert.equal(h.find('#myLoadsDialog'),null);
 h.render();finish({ok:true,load:load(42)});await tick();
 assert.deepEqual(h.ids(),[]);assert.deepEqual(h.calls,[]);
});