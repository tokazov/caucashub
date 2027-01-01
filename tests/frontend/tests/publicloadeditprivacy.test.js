import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{JSDOM}=require('jsdom');
const read=path=>readFileSync(new URL('../../../'+path,import.meta.url),'utf8');
const main=read('frontend/main.js'),api=read('frontend/api.js');
const part=(source,from,to)=>{const a=source.indexOf(from),b=source.indexOf(to,a);assert.ok(a>=0&&b>a);return source.slice(a,b);};
const fn=name=>{const a=main.indexOf('function '+name+'('),b=main.indexOf('\n}',a)+2;assert.ok(a>=0&&b>a);return main.slice(a,b);};
const clone=value=>JSON.parse(JSON.stringify(value));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const reply=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>clone(data)});
const raw={id:17,user_id:7,from:'Тбилиси',to:'Батуми',from2:'Склад 599123456',to2:'Порт',
  from_location:{kind:'point',label:'Склад 599123456',lat:41.7,lon:44.8,country_iso:'GE'},
  kg:2500,price:900,cur:'₾',type:'tent',pay:'cash',desc:'Связь: 599123456',load_date:'2035-12-10',load_date_end:'2035-12-12',route_scope:'local'};
const publicRow={...raw,serverId:17,fromServer:true,desc:'Связь: •••',from2:'Склад •••',
  from_location:{...raw.from_location,label:'Склад •••'}};

function harness(t,{own=[],locale='ru'}={}){
  const dom=new JSDOM(read('frontend/index.html'),{url:'http://fixture.test/',runScripts:'outside-only'}),w=dom.window;
  t.after(()=>w.close());
  // Legacy markup can still call the compatibility truck renderer.
  if(!w.document.getElementById('truckList')){const list=w.document.createElement('div');list.id='truckList';w.document.body.appendChild(list);}
  const calls={fetch:[],warnings:[],auth:[],restores:[],updates:[],refreshes:0,created:0,timers:[],stored:0,locationResets:[]};
  Object.assign(w,{lang:locale,scope:'local',user:{userId:7,name:'Test'},currentUserId:7,token:'token-a',
    API_BASE:'http://fixture.test',getToken:()=>w.token,_myLoads:clone(own),LOCAL:[clone(publicRow)],INTL:[],
    addrSelected:{},_postLoadSubmitting:false,_postLoadIdempotencyKey:'form-a',_genUUID:()=> 'new-form',_cargoRoadSequence:0,
    showToastWarn:message=>calls.warnings.push(message),openAuth:mode=>calls.auth.push(mode),trapFocus(){},
    persistMyLoads:()=>calls.stored++,renderLoads(){},_renderOrders(){},_lsDel(){},stopCabRefresh(){},
    syncLoadsFromServer:()=>{calls.refreshes++;},
    CaucasLocations:{warm(){},restore:(field,location)=>calls.restores.push({field,location}),read:()=>null,
      search:(field,value)=>calls.locationResets.push({field,value})},
    CaucasAPI:{updateLoad:async(id,updates)=>{calls.updates.push({id,updates});return{ok:true,load:{...clone(raw),serverId:17,desc:updates.desc}};},
      createLoad:async()=>{calls.created++;return{ok:true,load:{...clone(raw),serverId:17}};}}});
  w.setTimeout=callback=>{calls.timers.push(callback);return calls.timers.length;};
  w.fetch=async(url,options)=>{calls.fetch.push({url,options});return w.respond(url,options);};
  w.respond=async()=>reply({loads:[raw]});
  w.eval(part(main,'const TRANSLATIONS =','function applyLang('));
  w.eval(part(api,'// Calendar days in Georgia','// ── AUTH'));
  w.eval(part(api,'function mapServerLoad(','// FIX: openPlansModal'));
  w.eval(fn('closeModal'));w.eval(fn('resetCabinetState'));w.eval(fn('updateFormForIntl'));
  w.eval(part(main,'function readPostLoadingDates()','async function doPostLoad()'));
  w.eval(part(main,'// Редактирование своего груза','// ── FILTER')+'\nwindow.getEditingLoadId=()=>_editingLoadId;');
  w.eval(part(main,'async function doPostLoad()','// Массив своих грузов'));
  w.addMyLoad=load=>w._myLoads.unshift(load);
  return{w,calls,node:id=>w.document.getElementById(id),editing:()=>w.getEditingLoadId()};
}

for(const own of [[],[{...publicRow,desc:'STALE •••'}],[{id:17,desc:'stale local representation'}]])
test('server-backed owner editor always fetches raw text instead of public or stale cache: '+own.length+'/'+(own[0]?.fromServer??false),async t=>{
  const h=harness(t,{own});await h.w.editMyLoad(17);
  assert.equal(h.calls.fetch.length,1);assert.equal(h.calls.fetch[0].url,'http://fixture.test/api/loads/my/loads');
  assert.equal(h.calls.fetch[0].options.headers.Authorization,'Bearer token-a');
  assert.equal(h.calls.fetch[0].options.credentials,'omit');assert.equal(h.calls.fetch[0].options.redirect,'error');
  assert.equal(h.node('pDesc').value,raw.desc);assert.equal(h.node('pFromAddr').value,raw.from2);
  assert.deepEqual(clone(h.calls.restores[0].location),raw.from_location);
  assert.equal(h.w._myLoads[0].desc,raw.desc);assert.equal(h.w.LOCAL[0].desc,publicRow.desc);
  assert.equal(h.node('postOverlay').classList.contains('on'),true);assert.equal(h.editing(),17);
  await h.w.saveEditedLoad();
  assert.equal(h.calls.updates[0].id,17);assert.equal(h.calls.updates[0].updates.desc,raw.desc);
  assert.equal(h.w._myLoads[0].desc,raw.desc);assert.equal(h.w.LOCAL[0].desc,publicRow.desc);
  assert.equal(h.calls.refreshes,1,'Public listing must refresh through its GET flow');
});

for(const [status,data]of [[401,{}],[403,{}],[500,{}],[200,{}],[200,{loads:[]}],[200,{loads:[{...raw,user_id:8}]}]])
test('failed or unowned private hydration never opens or overwrites the existing draft: '+status+'/'+JSON.stringify(data),async t=>{
  const h=harness(t);h.node('pDesc').value='Untouched draft';h.w.respond=async()=>reply(data,status);
  await h.w.editMyLoad(17);
  assert.equal(h.node('postOverlay').classList.contains('on'),false);assert.equal(h.node('pDesc').value,'Untouched draft');
  assert.equal(h.calls.updates.length,0);assert.equal(h.editing(),null);assert.equal(h.w._myLoads.length,0);assert.equal(h.calls.warnings.length,1);
});

test('anonymous edit cannot request private data',async t=>{
  const h=harness(t);h.w.user=null;h.w.token=null;await h.w.editMyLoad(17);
  assert.equal(h.calls.fetch.length,0);assert.deepEqual(h.calls.auth,['login']);assert.equal(h.editing(),null);
});

for(const action of ['logout','new-account','rotated-token','close','new-form'])
test('late private hydration cannot affect a changed session or form: '+action,async t=>{
  const h=harness(t),held=deferred();h.w.respond=()=>held.promise;const pending=h.w.editMyLoad(17);
  if(action==='logout'||action==='new-account')h.w.resetCabinetState();
  if(action==='logout'){h.w.user=null;h.w.token=null;}
  if(action==='new-account'){h.w.user={userId:8};h.w.token='token-b';}
  if(action==='rotated-token')h.w.token='rotated-token';
  if(action==='close')h.w.closeModal('postOverlay');
  if(action==='new-form')h.w.openPostLoad();
  h.node('pDesc').value='Next draft';held.resolve(reply({loads:[raw]}));await pending;
  assert.equal(h.node('pDesc').value,'Next draft');assert.equal(h.editing(),null);assert.equal(h.calls.restores.length,0);
  assert.equal(h.w._myLoads.length,0);assert.equal(h.calls.warnings.length,0);
});

test('two pending edits keep only the last selected owner load',async t=>{
  const h=harness(t),old=deferred();h.w.LOCAL.push({...clone(publicRow),id:18,serverId:18});let reads=0;
  h.w.respond=()=>++reads===1?old.promise:Promise.resolve(reply({loads:[{...raw,id:18,desc:'Latest owner raw'}]}));
  const first=h.w.editMyLoad(17);await h.w.editMyLoad(18);old.resolve(reply({loads:[raw]}));await first;
  assert.equal(h.node('pDesc').value,'Latest owner raw');assert.equal(h.editing(),18);assert.equal(h.w._myLoads.length,1);
});

for(const action of ['logout','new-form'])test('late raw save cannot repopulate public or private caches after '+action,async t=>{
  const h=harness(t);await h.w.editMyLoad(17);const held=deferred();h.w.CaucasAPI.updateLoad=()=>held.promise;
  const pending=h.w.saveEditedLoad();
  if(action==='logout'){h.w.resetCabinetState();h.w.user=null;h.w.token=null;}else h.w.openPostLoad();
  h.node('pDesc').value='Next draft';held.resolve({ok:true,load:{...raw,serverId:17}});await pending;
  assert.equal(h.node('pDesc').value,'Next draft');assert.equal(h.calls.refreshes,0);assert.equal(h.calls.stored,0);
  if(action==='logout')assert.equal(h.w._myLoads.length+h.w.LOCAL.length+h.w.INTL.length,0);
  else assert.equal(h.node('postOverlay').classList.contains('on'),true);
});

test('raw create response remains private and cannot be copied to the public listing',async t=>{
  const h=harness(t);h.w.openPostLoad();h.node('pFromAddr').value='Тбилиси';h.node('pToAddr').value='Батуми';
  h.node('pWeight').value='2500';h.node('pPrice').value='900';h.node('pDate').value='2035-12-10';h.node('pDesc').value=raw.desc;
  await h.w.doPostLoad();
  assert.equal(h.calls.created,1);assert.equal(h.w._myLoads[0].desc,raw.desc);assert.equal(h.w.LOCAL[0].desc,publicRow.desc);
  assert.equal(h.calls.refreshes,1);
});

test('reset clears legacy raw public caches and invalidates pending public synchronizations',t=>{
  const h=harness(t);h.w.LOCAL=[clone(raw)];h.w.INTL=[{...raw,id:18}];h.w._transportOffers=[{notes:raw.desc}];
  const prior=h.w._loadsSyncSequence||0;h.w.resetCabinetState();
  assert.equal(h.w.LOCAL.length+h.w.INTL.length+h.w._transportOffers.length,0);assert.deepEqual(clone(h.w.allLoads),[]);
  assert.equal(h.w._loadsSyncSequence,prior+1);assert.equal(h.node('cargoList').innerHTML,'');assert.equal(h.node('transportList').innerHTML,'');
  assert.equal(h.node('truckList').innerHTML,'');
});

test('the legacy truck catalogue renders only rows received from the public API',t=>{
  const h=harness(t),w=h.w;
  Object.assign(w,{_myTrucks:[{id:'draft',from:'599123456',to:'raw destination',co:'Raw 599123456',phone:'599123456'}],
    _serverTrucks:[],TRUCKS:[],publicUserName:text=>text,publicRatingLabel:()=> 'New',esc:text=>String(text),tripsWord:()=> 'trips'});
  w.eval(fn('renderTrucks'));w.renderTrucks();
  assert.ok(!h.node('truckList').textContent.includes('599123456'));
  assert.equal(Object.keys(w._truckCache).length,0);
  w._myTrucks.push({id:'srv_1',publicText:true,from:'Тбилиси',to:'Батуми',co:'Safe •••',kg:2500,date:'',type:'tent'});
  w.renderTrucks();assert.ok(h.node('truckList').textContent.includes('Safe •••'));
  assert.ok(!h.node('truckList').textContent.includes('599123456'));
});

test('cold startup quarantines unscoped legacy truck drafts without deleting them',t=>{
  const h=harness(t),saved=JSON.stringify([{co:'Private 599123456',phone:'599123456'}]);
  h.w.localStorage.setItem('ch_my_trucks',saved);
  h.w.eval(part(main,'let _myTrucks = []','function renderTrucks(')+'\nwindow.legacyTruckDrafts=()=>_myTrucks;');
  assert.equal(h.w.legacyTruckDrafts().length,0);assert.equal(h.w.localStorage.getItem('ch_my_trucks'),saved);
});

test('account reset clears private publication fields and invalidates both selected locations',async t=>{
  const h=harness(t);await h.w.editMyLoad(17);assert.equal(h.node('pDesc').value,raw.desc);
  h.w.resetCabinetState();
  for(const id of ['pDesc','pFromAddr','pToAddr','pWeight','pPrice','pDate','pDate2'])assert.equal(h.node(id).value,'',id);
  assert.equal(h.editing(),null);assert.equal(h.w.addrSelected.pFrom,null);assert.equal(h.w.addrSelected.pTo,null);
  assert.deepEqual(h.calls.locationResets,[{field:'pFrom',value:''},{field:'pTo',value:''}]);
});

test('late create success cannot restore raw data or lock the next account form',async t=>{
  const h=harness(t),held=deferred();h.w.openPostLoad();
  for(const [id,value]of Object.entries({pFromAddr:'Тбилиси',pToAddr:'Батуми',pWeight:'2500',pPrice:'900',pDate:'2035-12-10',pDesc:raw.desc}))h.node(id).value=value;
  h.w.CaucasAPI.createLoad=()=>held.promise;const pending=h.w.doPostLoad();
  h.w.resetCabinetState();h.w.user={userId:8,name:'Next'};h.w.token='token-b';h.w.openPostLoad();h.node('pDesc').value='Next account draft';
  held.resolve({ok:true,load:{...raw,serverId:17}});await pending;
  assert.equal(h.node('pDesc').value,'Next account draft');assert.equal(h.w._myLoads.length+h.w.LOCAL.length+h.w.INTL.length,0);
  assert.equal(h.node('postSuccess').style.display,'none');assert.equal(h.calls.refreshes,0);
  assert.equal(h.w.document.querySelector('#postOverlay .btn-primary').disabled,false);assert.equal(h.w._postLoadSubmitting,false);
});


for(const locale of ['ru','ge'])test('owner load uses its own currency and returns to a clean new publication in '+locale,async t=>{
  const h=harness(t,{locale}),{w,node}=h;
  const post=w.document.querySelector('#postOverlay .btn-primary');
  w.respond=async()=>reply({loads:[{...raw,cur:'$',route_scope:'intl',pay:'bank_7d',type:'bort',urgent:true}]});
  await w.editMyLoad(17);
  assert.equal(node('priceCurLabel').textContent,w.TRANSLATIONS[locale].lbl_rate_intl);
  w.updateFormForIntl();
  assert.equal(node('priceCurLabel').textContent,w.TRANSLATIONS[locale].lbl_rate_intl);
  assert.equal(node('postModalTitle').textContent,w.TRANSLATIONS[locale].modal_edit_title);
  assert.equal(post.onclick,w.saveEditedLoad);
  assert.equal(node('pPay').value,'bank_7d');assert.equal(node('pPay').options.length,4);
  assert.equal(node('pDate2').min,raw.load_date);
  if(locale==='ru'){
    await w.saveEditedLoad();
    assert.equal(h.calls.updates[0].updates.pay,'bank_7d');
    assert.equal(h.calls.updates[0].updates.cur,'$');
  }else w.closeModal('postOverlay');
  w.openPostLoad();
  assert.equal(node('priceCurLabel').textContent,w.TRANSLATIONS[locale].lbl_rate_form);
  assert.equal(node('postModalTitle').textContent,w.TRANSLATIONS[locale].modal_post_title);
  assert.equal(post.textContent,w.TRANSLATIONS[locale].btn_post_submit);
  assert.equal(post.onclick,w.doPostLoad);
  for(const id of ['pDesc','pFromAddr','pToAddr','pWeight','pDate2'])assert.equal(node(id).value,'',id);
  assert.equal(node('pTruck').value,'tent');assert.equal(node('pPay').selectedIndex,0);
  assert.equal(node('pUrgent').checked,false);assert.equal(node('pPrice').value,'350');
  assert.equal(node('pDate2').min,node('pDate').value);
  assert.equal(w.addrSelected.pFrom,null);assert.equal(w.addrSelected.pTo,null);
  assert.deepEqual(h.calls.locationResets,[{field:'pFrom',value:''},{field:'pTo',value:''}]);
  assert.equal(node('pPay').querySelector('[value="bank_7d"]'),null);
  assert.equal(h.calls.created,0);
});

test('reopening an unfinished new publication preserves its fields and chosen endpoints',t=>{
  const h=harness(t),{w,node}=h;w.openPostLoad();
  const draft={pFromAddr:'Тбилиси',pToAddr:'Батуми',pWeight:'600',pPrice:'480',pTruck:'bort',pDesc:'Boxes',pDate:'2036-06-01',pDate2:'2036-06-02'};
  for(const [id,value] of Object.entries(draft))node(id).value=value;
  w.addrSelected.pTo={city:'Батуми',addr:'Батуми'};
  w.closeModal('postOverlay');w.openPostLoad();
  for(const [id,value] of Object.entries(draft))assert.equal(node(id).value,value,id);
  assert.equal(w.addrSelected.pTo.city,'Батуми');assert.equal(h.calls.locationResets.length,0);
});
