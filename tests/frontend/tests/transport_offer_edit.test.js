import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{JSDOM}=require('jsdom');
const read=path=>readFileSync(new URL('../../../'+path,import.meta.url),'utf8');
const main=read('frontend/main.js'),api=read('frontend/api.js');
const page=new JSDOM(read('frontend/index.html'));
const overlayHTML=page.window.document.getElementById('postTransportOverlay').outerHTML;
page.window.close();
const clone=value=>JSON.parse(JSON.stringify(value));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>clone(data)});
const drain=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
const offer=(extra={})=>({id:17,user_id:7,status:'active',from_city:'Тбилиси',to_city:'Батуми',
 truck_type:'tent',capacity_kg:12000,available_from:'2035-10-27T15:30:00+04:00',
 available_to:'2035-10-30T18:00:00+04:00',price:800,price_usd:null,notes:'Original note',urgent:false,
 from_location:null,to_location:null,...clone(extra)});
const serverPoint={kind:'point',key:null,label:'Склад №1',label_mode:'custom',address:'Тбилиси, складская улица, 7',
 lat:41.708123,lon:44.812345,country_iso:'GE',settlement_key:'ge:tbilisi',
 localized:{ru:{label:'Склад №1',address:'Тбилиси, складская улица, 7'},ka:{address:'თბილისი, საწყობის ქუჩა, 7'}},
 context:{country_iso:'GE',names:{ru:'Тбилиси',ka:'თბილისი'}}};

test('own transport capacity preserves fractional tonnes after editing',t=>{
 const h=harness(t);h.w.renderMyTransportOffers([offer({capacity_kg:2500})]);
 assert.match(h.node('myTransportList').textContent,/2,5 т/);
 assert.doesNotMatch(h.node('myTransportList').textContent,/3 т/);
});

function functionSource(name){
 const start=main.indexOf('function '+name+'('),end=main.indexOf('\n}',start)+2;
 assert.ok(start>=0&&end>start,name);return main.slice(start,end);
}
function harness(t,{offers=[offer()],locale='ru'}={}){
 const dom=new JSDOM(overlayHTML+'<div id="myTransportList"></div>',{url:'http://fixture.test/',runScripts:'outside-only'}),w=dom.window;
 t.after(()=>w.close());
 const calls={requests:[],closed:[],warnings:[],auth:[],refreshOwn:0,refreshPublic:0,timers:[]};
 let rows=clone(offers),nextId=72;
 Object.assign(w,{lang:locale,scope:'local',user:{userId:7,name:'Carrier A'},currentUserId:7,token:'token-a',
  API_BASE:'http://fixture.test',TRANSLATIONS:{ru:{},ge:{},ka:{}},CITIES:[],
  _transportOfferSubmitting:false,_editingTransportOffer:null,_transportOfferOpenId:0,_transportOfferSaveId:0,
  _transportOffers:clone(rows),AbortController,
  getToken:()=>w.token,openAuth:mode=>calls.auth.push(mode),
  showToastWarn:message=>calls.warnings.push(message),pushNotif:message=>calls.warnings.push(message),
  trapFocus(){},_setupCityAutocomplete(){},stopCabRefresh(){},_lsDel(){},esc:value=>String(value??'').replace(/[<>&"]/g,''),
  loadMyTransportOffers:async()=>{calls.refreshOwn++;},loadTransportOffers:async()=>{calls.refreshPublic++;}});
 w.setTimeout=(callback,delay)=>{const timer={callback,delay,active:true};calls.timers.push(timer);return calls.timers.length;};
 w.clearTimeout=id=>{if(calls.timers[id-1])calls.timers[id-1].active=false;};
 w.respond=async request=>{
  if(request.url.endsWith('/api/transport/my'))return response({offers:rows});
  if(request.url.includes('/api/locations/suggest'))return response({results:[]});
  if(request.url.includes('/api/locations/resolve'))return response({location:{...request.body,country_iso:'GE',resolution_token:'new-point-token'}});
  if(request.method==='PATCH'){
   const id=Number(request.url.split('/').pop()),original=rows.find(x=>x.id===id);
   const updated={...original,...request.body};rows=rows.map(x=>x.id===id?updated:x);
   return response({ok:true,offer:updated});
  }
  if(request.method==='POST'&&request.url.endsWith('/api/transport/'))return response({ok:true,offer:{...request.body,id:nextId++,user_id:7,status:'active'}},201);
  throw Error('Unexpected fixture request.');
 };
 w.fetch=async(url,options={})=>{
  const request={url:String(url),method:options.method||'GET',headers:options.headers,
   body:options.body?JSON.parse(options.body):null};
  calls.requests.push(request);return w.respond(request);
 };
 const dateStart=api.indexOf('// Calendar days in Georgia');
 w.eval(api.slice(dateStart,api.indexOf('// ── AUTH',dateStart)));
 w.eval(read('frontend/location-presentation.js'));
 w.translateCity=(text,location)=>location?w.CaucasAddressPresentation.label(location,['ka','ge'].includes(w.lang)?'ka':'ru'):text;
 w.eval(read('frontend/locations.js'));
 w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
 w.eval(functionSource('closeModal'));
 const close=w.closeModal;w.closeModal=id=>{calls.closed.push(id);close(id);};
 w.eval(functionSource('resetCabinetState'));
 const start=main.indexOf('// Форма размещения транспортного предложения');
 const end=main.indexOf('\n// ═',start);
 assert.ok(start>=0&&end>start,'Entire transport editor section must be available');
 w.eval(main.slice(start,end));
 w.eval(functionSource('renderMyTransportOffers'));
 return{w,calls,node:id=>w.document.getElementById(id),button:w.document.querySelector('#postTransportOverlay .btn-primary'),
  mutations:()=>calls.requests.filter(x=>['POST','PATCH','DELETE'].includes(x.method)&&x.url.includes('/api/transport')),
  runTimers(delay){for(const timer of [...calls.timers])if(timer.active&&timer.delay===delay){timer.active=false;timer.callback();}},
  replaceRows(value){rows=clone(value);},
  async edit(id=17){await w.editMyTransportOffer(id);await drain();},
  async createDraft(){w.openPostTransportOffer();await drain();this.node('ptFrom').value='Тбилиси';this.node('ptTo').value='Кутаиси';
   this.node('ptCapacity').value='4000';this.node('ptTruckType').value='tent';this.node('ptDateFrom').value='2035-11-05';
   this.node('ptDateTo').value='';this.node('ptPrice').value='500';this.node('ptNotes').value='New creation';}
 };
}

test('editing reads only the private collection, prefills its own active ID and PATCHes changed fields',async t=>{
 const h=harness(t);await h.edit();
 assert.equal(h.calls.requests.filter(x=>x.url.endsWith('/api/transport/my')).length,1);
 assert.equal(h.calls.requests.filter(x=>/\/api\/transport\/17$/.test(x.url)).length,0,'Opening never uses detail view counters');
 assert.equal(h.node('ptFrom').value,'Тбилиси');assert.equal(h.node('ptTo').value,'Батуми');
 assert.equal(h.node('ptDateFrom').value,'2035-10-27');assert.equal(h.node('ptNotes').value,'Original note');
 h.node('ptPrice').value='925.5';await h.w.submitTransportOffer();
 assert.equal(h.mutations().length,1);assert.equal(h.mutations()[0].method,'PATCH');
 assert.equal(h.mutations()[0].url,'http://fixture.test/api/transport/17');
 assert.deepEqual(h.mutations()[0].body,{price:925.5});
 assert.equal(h.calls.refreshOwn,1);assert.equal(h.calls.refreshPublic,1);
 assert.deepEqual(h.calls.closed,['postTransportOverlay']);
 assert.equal(h.calls.timers.filter(x=>x.delay===1500).length,0,'Edit closes immediately');
 assert.equal(h.w._transportOffers.length,1,'No new local row is invented');
});

for(const changes of [{user_id:8},{status:'taken'},{status:'completed'},{status:'canceled'}])test('unowned or nonactive offer cannot become editable: '+JSON.stringify(changes),async t=>{
 const h=harness(t,{offers:[offer(changes)]});await h.edit();
 assert.equal(h.node('postTransportOverlay').classList.contains('on'),false);
 assert.equal(h.w._editingTransportOffer,null);assert.equal(h.mutations().length,0);
});
test('missing ID and token-only saved sessions cannot open a private editor',async t=>{
 const h=harness(t);await h.edit(999);assert.equal(h.node('postTransportOverlay').classList.contains('on'),false);
 h.w.user=null;const before=h.calls.requests.length;await h.edit();
 assert.equal(h.calls.requests.length,before);assert.equal(h.mutations().length,0);
});

for(const [status,body] of [[200,{}],[200,{ok:true,offer:{id:999}}],[200,{ok:false,offer:{id:17}}],
 [201,{ok:true,offer:{id:17}}],[401,{detail:'Expired session'}],[403,{detail:'Not your offer'}],
 [404,{detail:'Missing offer'}],[400,{detail:'Offer taken'}],[422,{detail:[{msg:'Invalid capacity'}]}],[500,{detail:'Server error'}]]){
 test('edit failure keeps the draft and permits retry: '+status+'/'+JSON.stringify(body),async t=>{
  const h=harness(t);await h.edit();h.node('ptNotes').value='Keep this draft';
  const original=h.w.respond;h.w.respond=request=>request.method==='PATCH'?response(body,status):original(request);
  await h.w.submitTransportOffer();
  assert.equal(h.node('ptNotes').value,'Keep this draft');assert.equal(h.node('postTransportOverlay').classList.contains('on'),true);
  assert.equal(h.calls.closed.length,0);assert.equal(h.calls.refreshOwn+h.calls.refreshPublic,0);
  assert.equal(h.node('postTransportSuccess').style.display,'none');assert.equal(h.button.disabled,false);
  assert.ok(h.node('ptError').textContent);assert.equal(h.w._transportOfferSubmitting,false);
  assert.equal(h.calls.timers.filter(x=>x.delay===1500).length,0);
 });
}
test('network failure preserves edit draft and second attempt PATCHes the same ID',async t=>{
 const h=harness(t);await h.edit();h.node('ptCapacity').value='9000';
 const original=h.w.respond;h.w.respond=request=>request.method==='PATCH'?Promise.reject(Error('Offline')):original(request);
 await h.w.submitTransportOffer();assert.equal(h.button.disabled,false);assert.equal(h.node('ptCapacity').value,'9000');
 h.w.respond=original;await h.w.submitTransportOffer();
 assert.deepEqual(h.mutations().map(x=>[x.method,x.url]),[['PATCH','http://fixture.test/api/transport/17'],['PATCH','http://fixture.test/api/transport/17']]);
 assert.equal(h.calls.refreshOwn,1);
});
test('double save sends one PATCH and waits for a confirmed matching ID',async t=>{
 const h=harness(t);await h.edit();h.node('ptNotes').value='Changed';const held=deferred(),original=h.w.respond;
 h.w.respond=request=>request.method==='PATCH'?held.promise:original(request);
 const pending=h.w.submitTransportOffer();await h.w.submitTransportOffer();
 assert.equal(h.mutations().length,1);assert.equal(h.button.disabled,true);assert.equal(h.calls.closed.length,0);
 held.resolve(response({ok:true,offer:offer({notes:'Changed'})}));await pending;
 assert.equal(h.calls.closed.length,1);assert.equal(h.calls.refreshOwn,1);
});

test('unchanged timestamps, route geometry and availability confirmation are omitted',async t=>{
 const h=harness(t,{offers:[offer({from_location:serverPoint})]});await h.edit();
 const selected=h.w.CaucasLocations.read('ptFrom',h.node('ptFrom').value);
 assert.equal(selected.location.lat,serverPoint.lat);assert.equal(selected.location.lon,serverPoint.lon);
 assert.equal(selected.location.label_mode,'custom');assert.equal(selected.location.resolution_token,undefined);
 h.node('ptUrgent').checked=true;await h.w.submitTransportOffer();
 assert.deepEqual(h.mutations()[0].body,{urgent:true});
});
test('a legacy type, invalid old capacity and expired dates are not silently rewritten by a price edit',async t=>{
 const h=harness(t,{offers:[offer({truck_type:'Тент',capacity_kg:100000,available_from:'2026-07-10T00:00:00Z',available_to:null})]});await h.edit();
 assert.equal(h.node('ptTruckType').value,'Тент');assert.equal(h.node('ptCapacity').value,'100000');
 h.node('ptPrice').value='900';await h.w.submitTransportOffer();assert.deepEqual(h.mutations()[0].body,{price:900});
 await h.createDraft();assert.equal(h.node('ptTruckType').querySelector('[data-transport-legacy]'),null);
});
test('end date and notes clear explicitly while a zero price remains a number',async t=>{
 const h=harness(t);await h.edit();h.node('ptDateTo').value='';h.node('ptNotes').value='';h.node('ptPrice').value='0';
 await h.w.submitTransportOffer();assert.deepEqual(h.mutations()[0].body,{available_to:null,price:0,notes:''});
});
for(const zero of ['0.00','0.0','00','0e0'])test('a numeric zero price remains zero instead of an ignored null: '+zero,async t=>{
 const h=harness(t);await h.edit();h.node('ptPrice').value=zero;await h.w.submitTransportOffer();
 assert.equal(h.mutations().length,1);assert.deepEqual(h.mutations()[0].body,{price:0});
 assert.equal(h.calls.refreshOwn,1);assert.equal(h.calls.closed.length,1);
});
test('clearing an existing numeric price is explained instead of silently sending null',async t=>{
 const h=harness(t);await h.edit();h.node('ptPrice').value='';await h.w.submitTransportOffer();
 assert.equal(h.mutations().length,0);assert.equal(h.node('ptPrice').value,'');
 assert.match(h.node('ptError').textContent,/0/);assert.equal(h.button.disabled,false);
});
test('changed end day cannot precede the start and keeps the editor usable',async t=>{
 const h=harness(t);await h.edit();h.node('ptDateTo').value='2035-10-26';await h.w.submitTransportOffer();
 assert.equal(h.mutations().length,0);assert.ok(h.node('ptError').textContent);assert.equal(h.button.disabled,false);
});
test('changing an address manually cannot reuse the previous saved point or city ID',async t=>{
 const h=harness(t,{offers:[offer({from_city_id:1,from_location:serverPoint})]});await h.edit();
 h.node('ptFrom').value='Кутаиси';h.w.CaucasLocations.search('ptFrom','Кутаиси');await h.w.submitTransportOffer();
 const body=h.mutations()[0].body;assert.equal(body.from_city,'Кутаиси');
 assert.ok(body.from_location==null);assert.ok(body.from_city_id==null);assert.ok(!JSON.stringify(body).includes(String(serverPoint.lat)));
});
test('plain same-city text cannot falsely report replacing the saved warehouse point',async t=>{
 const h=harness(t,{offers:[offer({from_city:'Тбилиси',from_location:serverPoint})]});await h.edit();
 h.node('ptFrom').value='Тбилиси';h.w.CaucasLocations.search('ptFrom','Тбилиси');await h.w.submitTransportOffer();
 assert.equal(h.mutations().length,0);assert.equal(h.node('ptFrom').value,'Тбилиси');
 assert.equal(h.w.CaucasLocations.read('ptFrom','Тбилиси'),null);assert.equal(h.node('postTransportOverlay').classList.contains('on'),true);
 assert.ok(h.node('ptError').textContent);assert.equal(h.button.disabled,false);
 assert.equal(h.calls.closed.length,0);assert.equal(h.calls.refreshOwn+h.calls.refreshPublic,0);
});
test('selecting the same city from a legacy canonical suggestion sends its ID and key to replace the warehouse',async t=>{
 const h=harness(t,{offers:[offer({from_city:'Тбилиси',from_location:serverPoint})]});await h.edit();
 await h.w.CaucasLocations.choose('ptFrom',{kind:'settlement',legacy:true,label:'Тбилиси',name_ru:'Тбилиси',city:'Тбилиси',
  lat:41.6941,lon:44.8337,country_iso:'GE',settlement_id:1,settlement_key:'ge:tbilisi'});
 await h.w.submitTransportOffer();const body=h.mutations()[0].body;
 assert.equal(body.from_city,'Тбилиси');assert.equal(body.from_city_id,1);assert.equal(body.from_city_key,'ge:tbilisi');
 assert.ok(body.from_location==null);assert.ok(!JSON.stringify(body).includes(String(serverPoint.lat)));
});
for(const identity of [{},{settlement_id:1}])test('fallback same-city suggestion cannot silently retain the warehouse '+JSON.stringify(identity),async t=>{
 const h=harness(t,{offers:[offer({from_city:'Тбилиси',from_city_id:1,from_location:serverPoint})]});await h.edit();
 await h.w.CaucasLocations.choose('ptFrom',{kind:'settlement',legacy:true,label:'Тбилиси',name_ru:'Тбилиси',city:'Тбилиси',
  lat:41.6941,lon:44.8337,country_iso:'GE',...identity});
 assert.ok(h.w.CaucasLocations.read('ptFrom','Тбилиси'));
 await h.w.submitTransportOffer();assert.equal(h.mutations().length,0);
 assert.ok(h.node('ptError').textContent);assert.equal(h.button.disabled,false);
 assert.equal(h.node('postTransportOverlay').classList.contains('on'),true);
 assert.equal(h.calls.closed.length,0);
});
test('unchanged canonical city selection does not leak its ID or key into an unrelated PATCH',async t=>{
 const city={kind:'settlement',key:'ge:tbilisi',label:'Тбилиси',name_ru:'Тбилиси',lat:41.6941,lon:44.8337,
  country_iso:'GE',settlement_id:1,settlement_key:'ge:tbilisi'};
 const h=harness(t,{offers:[offer({from_city:'Тбилиси',from_location:city})]});await h.edit();
 const endpoint=h.w.CaucasLocations.read('ptFrom',h.node('ptFrom').value);
 assert.equal(endpoint.city_id,1);assert.equal(endpoint.canonical_key,'ge:tbilisi');
 h.node('ptNotes').value='Only the notes changed';await h.w.submitTransportOffer();
 assert.deepEqual(h.mutations()[0].body,{notes:'Only the notes changed'});
});
test('a newly selected point sends its own exact coordinates, country token and presentation',async t=>{
 const h=harness(t,{offers:[offer({from_location:serverPoint})]});await h.edit();
 const point={...clone(serverPoint),label:'Другие ворота №2',lat:41.711234,lon:44.822345};
 await h.w.CaucasLocations.choose('ptFrom',point);await h.w.submitTransportOffer();
 const actual=h.mutations()[0].body.from_location;
 assert.equal(actual.lat,point.lat);assert.equal(actual.lon,point.lon);assert.equal(actual.country_iso,'GE');
 assert.equal(actual.resolution_token,'new-point-token');assert.equal(actual.label_mode,'custom');
 assert.equal(actual.label,point.label);assert.deepEqual(actual.context,point.context);assert.deepEqual(actual.localized,point.localized);
});

for(const mode of ['logout','new-account','rotated-token'])test('late editor load cannot repopulate a changed session: '+mode,async t=>{
 const h=harness(t),held=deferred(),original=h.w.respond;
 h.w.respond=request=>request.url.endsWith('/api/transport/my')?held.promise:original(request);
 const pending=h.w.editMyTransportOffer(17);
 h.w.resetCabinetState();
 if(mode==='logout'){h.w.user=null;h.w.token=null;}
 if(mode==='new-account'){h.w.user={userId:8,name:'Carrier B'};h.w.currentUserId=8;h.w.token='token-b';}
 if(mode==='rotated-token')h.w.token='rotated-token-a';
 h.node('ptNotes').value='Next session';held.resolve(response({offers:[offer()]}));await pending;
 assert.equal(h.node('ptNotes').value,'Next session');assert.equal(h.node('postTransportOverlay').classList.contains('on'),false);
 assert.equal(h.w._editingTransportOffer,null);assert.equal(h.calls.refreshOwn+h.calls.refreshPublic,0);
});
for(const mode of ['logout','new-account','rotated-token'])test('late PATCH success cannot close or refresh a changed session: '+mode,async t=>{
 const h=harness(t);await h.edit();h.node('ptNotes').value='Changed';const held=deferred(),original=h.w.respond;
 h.w.respond=request=>request.method==='PATCH'?held.promise:original(request);
 const pending=h.w.submitTransportOffer();h.w.resetCabinetState();
 if(mode==='logout'){h.w.user=null;h.w.token=null;}
 if(mode==='new-account'){h.w.user={userId:8,name:'Carrier B'};h.w.currentUserId=8;h.w.token='token-b';}
 if(mode==='rotated-token')h.w.token='rotated-token-a';
 h.node('ptNotes').value='Next session';const closed=h.calls.closed.length;
 held.resolve(response({ok:true,offer:offer({notes:'Changed'})}));await pending;
 assert.equal(h.node('ptNotes').value,'Next session');assert.equal(h.calls.closed.length,closed);
 assert.equal(h.calls.refreshOwn+h.calls.refreshPublic,0);assert.equal(h.node('postTransportSuccess').style.display,'none');
});
test('a previous account save finishing cannot unlock a new account request that is still pending',async t=>{
 const h=harness(t);await h.edit();h.node('ptNotes').value='Account A edit';
 const first=deferred(),second=deferred(),original=h.w.respond;
 h.w.respond=request=>request.method==='PATCH'?first.promise:request.method==='POST'&&request.url.endsWith('/api/transport/')?second.promise:original(request);
 const oldSave=h.w.submitTransportOffer();h.w.resetCabinetState();
 h.w.user={userId:8,name:'Carrier B'};h.w.currentUserId=8;h.w.token='token-b';await h.createDraft();
 const newSave=h.w.submitTransportOffer();assert.equal(h.mutations().length,2);assert.equal(h.button.disabled,true);
 first.resolve(response({ok:true,offer:offer({notes:'Account A edit'})}));await oldSave;
 assert.equal(h.button.disabled,true);assert.equal(h.w._transportOfferSubmitting,true);
 assert.equal(h.node('ptNotes').value,'New creation');assert.equal(h.calls.refreshOwn+h.calls.refreshPublic,0);
 second.resolve(response({ok:true,offer:{id:72,user_id:8,status:'active'}},201));await newSave;
 assert.equal(h.w._transportOfferSubmitting,false);assert.equal(h.node('postTransportSuccess').style.display,'block');
});
for(const next of ['edit','create'])test('slow edit A cannot overwrite a newer '+next+' form',async t=>{
 const h=harness(t,{offers:[offer(),offer({id:18,notes:'Offer B'})]}),held=deferred(),original=h.w.respond;let reads=0;
 h.w.respond=request=>request.url.endsWith('/api/transport/my')&&++reads===1?held.promise:original(request);
 const old=h.w.editMyTransportOffer(17);
 if(next==='edit')await h.edit(18);else await h.createDraft();
 const expected=h.node('ptNotes').value;held.resolve(response({offers:[offer()]}));await old;
 assert.equal(h.node('ptNotes').value,expected);
 if(next==='edit')assert.equal(h.w._editingTransportOffer.original.id,18);else assert.equal(h.w._editingTransportOffer,null);
});

for(const end of ['cancel','saved'])test('editing then '+end+' then create uses POST with a fresh route and no old geometry',async t=>{
 const h=harness(t,{offers:[offer({from_location:serverPoint})]});await h.edit();
 if(end==='cancel')h.w.closeModal('postTransportOverlay');
 else{h.node('ptNotes').value='Saved edit';await h.w.submitTransportOffer();}
 await h.createDraft();const before=h.mutations().length;await h.w.submitTransportOffer();
 const mutation=h.mutations()[before];assert.equal(mutation.method,'POST');assert.equal(mutation.url,'http://fixture.test/api/transport/');
 assert.equal(mutation.body.from_city,'Тбилиси');assert.equal(mutation.body.to_city,'Кутаиси');
 assert.ok(mutation.body.from_location==null);assert.ok(mutation.body.to_location==null);
 assert.equal(mutation.body.notes,'New creation');assert.equal(h.w._editingTransportOffer,null);
});
test('a pending location confirmation is invalidated even when the new creation reuses the same visible city text',async t=>{
 const h=harness(t,{offers:[offer({from_location:{...clone(serverPoint),label:'Тбилиси'}})]});await h.edit();
 const held=deferred(),original=h.w.respond;
 h.w.respond=request=>request.url.includes('/api/locations/resolve')?held.promise:original(request);
 const location=h.w.CaucasLocations.choose('ptFrom',{...clone(serverPoint),label:'Late old pin',lat:41.72});
 h.w.closeModal('postTransportOverlay');await h.createDraft();
 held.resolve(response({location:{...clone(serverPoint),label:'Late old pin',lat:41.72,resolution_token:'old-point-token'}}));await location;
 assert.equal(h.node('ptFrom').value,'Тбилиси');assert.equal(h.w.CaucasLocations.read('ptFrom','Тбилиси'),null);
 await h.w.submitTransportOffer();assert.equal(h.mutations().at(-1).method,'POST');assert.ok(h.mutations().at(-1).body.from_location==null);
});
test('Georgian display preserves the saved point while an unrelated edit omits its geometry',async t=>{
 const point={...clone(serverPoint),label_mode:'auto',localized:{...clone(serverPoint.localized),ka:{label:'საწყობი',address:'თბილისი, საწყობის ქუჩა, 7'}}};
 const h=harness(t,{offers:[offer({from_location:point})],locale:'ge'});await h.edit();
 assert.equal(h.node('ptFrom').value,'საწყობი');
 const saved=h.w.CaucasLocations.read('ptFrom',h.node('ptFrom').value).location;
 assert.equal(saved.lat,point.lat);assert.equal(saved.lon,point.lon);assert.equal(saved.label,point.label);
 h.node('ptPrice').value='875';await h.w.submitTransportOffer();assert.deepEqual(h.mutations()[0].body,{price:875});
});
test('an old create-success timer cannot close or reload a newer editor',async t=>{
 const h=harness(t);await h.createDraft();await h.w.submitTransportOffer();
 assert.equal(h.calls.timers.filter(x=>x.delay===1500).length,1);
 h.w.closeModal('postTransportOverlay');await h.edit();const before={closed:h.calls.closed.length,own:h.calls.refreshOwn,pub:h.calls.refreshPublic};
 h.runTimers(1500);
 assert.equal(h.node('postTransportOverlay').classList.contains('on'),true);
 assert.equal(h.calls.closed.length,before.closed);assert.equal(h.calls.refreshOwn,before.own);assert.equal(h.calls.refreshPublic,before.pub);
});

test('a raw owner transport response stays private until the public GET refresh',async t=>{
 const h=harness(t);h.w._transportOffers=[offer({notes:'Public •••'})];await h.edit();
 h.node('ptNotes').value='Owner contact 599123456';await h.w.submitTransportOffer();
 assert.equal(h.w._myTransportOffers[0].notes,'Owner contact 599123456');
 assert.equal(h.w._transportOffers[0].notes,'Public •••');assert.equal(h.calls.refreshPublic,1);
});
