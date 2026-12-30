import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url),{JSDOM}=require('jsdom');
const read=name=>readFileSync(new URL('../../../frontend/'+name,import.meta.url),'utf8');
const main=read('main.js'),html=read('index.html'),intent=read('marketplace-intent.js'),api=read('api.js');
function fn(name){
 const start=main.search(new RegExp('(?:async )?function '+name+'\\('));
 const end=main.indexOf('\n}',start)+2;
 assert.ok(start>=0&&end>start,name);return main.slice(start,end);
}
function slice(start,end){const a=main.indexOf(start),b=main.indexOf(end,a);assert.ok(a>=0&&b>a);return main.slice(a,b);}
const settle=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
const reply=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};

function harness(t,role='carrier',locale='ru'){
 const dom=new JSDOM(html,{url:'http://fixture.test/',runScripts:'outside-only'}),w=dom.window;t.after(()=>w.close());
 const calls={requests:[],sections:[],auth:[],postTransport:0,subscription:0,profile:[],warnings:[]},timers=new Map(),frames=new Map();let sequence=0;
 Object.assign(w,{user:role?{userId:7,name:'Synthetic driver',email:'driver@example.test',role,token:'token-a'}:null,currentUserId:role?7:null,
  lang:locale,scope:'local',API_BASE:'http://fixture.test',AbortSignal,_profileRoleWriteRevision:0,_postLoadSubmitting:false,_postLoadIdempotencyKey:null,_cargoRoadSequence:0,
  _transportOffers:[{id:17,user_id:91,company_name:'Synthetic carrier',from_city:'Тбилиси',to_city:'Батуми',truck_type:'tent',capacity_kg:5000,
    available_from:'2035-01-01',available_to:'2035-01-02',price:600,notes:'Synthetic public vehicle',availability_status:'confirmed'}],_transportTotal:1,
  _userClickedTab:false,_tabRestored:false,
  getToken:()=>w.localStorage.getItem('ch_token'),setToken:value=>value?w.localStorage.setItem('ch_token',value):w.localStorage.removeItem('ch_token'),
  setTimeout:(callback,delay)=>{const id=++sequence;timers.set(id,{callback,delay});return id;},clearTimeout:id=>timers.delete(id),
  requestAnimationFrame:callback=>{const id=++sequence;frames.set(id,callback);return id;},cancelAnimationFrame:id=>frames.delete(id),
  trapFocus(){},showToastWarn:message=>calls.warnings.push(message),alert:message=>{throw Error(message);},
  openAuth:kind=>calls.auth.push(kind),getPlanBadge:()=>'',startNotificationPolling(){},resetNotifications(){},_stopTelegramPolling(){},
  syncLoadsFromServer(){},loadDeals(){},loadTransportOffers(){},syncTrucksFromServer(){},renderTrucks(){},showCabinet(){},stopCabRefresh(){},
  getTypeLabel:value=>value,translateCity:value=>value,readCarrierTonnage:()=>null,carrierTonnageValue:value=>value,
  _genUUID:()=> 'synthetic-draft-key',
  openPostTransportOffer(){calls.postTransport++;w.document.getElementById('postTransportOverlay').classList.add('on');},
  toggleAI(){},_setupCityAutocomplete(){},pushNotif(){},
  switchCabTab:tab=>{if(tab==='subscriptions')calls.subscription++;},
 });
 if(role)w.localStorage.setItem('ch_token','token-a');
 w.eval(slice('const TRANSLATIONS =','function applyLang('));
 for(const name of ['esc','publicUserName','_lsGet','_lsSet','_lsDel']){
  if(name==='esc'||name==='publicUserName')w.eval(fn(name));
  else w.eval(main.slice(main.indexOf('function '+name+'('),main.indexOf('\n',main.indexOf('function '+name+'('))));
 }
 w.eval(slice('var _roleIntent=null;','function doRespond('));
 const todayStart=api.indexOf('function loadingDayToday(');w.eval(api.slice(todayStart,api.indexOf('\n}',todayStart)+2));
 for(const name of ['applyCarrierProfileDefaults','closeModal','resetCabinetState','showUserState','doLogout','showSection','openPostLoad','doPostLoad','doRegister','doLogin',
  'selectRegType','backToStep1','publicRatingLabel','transportAvailabilityLabel','publicListingEmpty','_cancelTransportRender','listingOrder','listingBody','renderTransportOffers'])w.eval(fn(name));
 w.eval(slice('// Открыть модалку отклика на транспортное предложение','// Форма размещения транспортного предложения'));
 const show=w.showSection;w.showSection=(name,el)=>{calls.sections.push(name);return show(name,el);};
 w.respond=async(url,options={})=>reply(url.endsWith('/api/users/me')?{id:w.user?.userId,role:w.user?.role,company_name:w.user?.name}:{ok:true,request:{id:31}},options.method==='POST'?201:200);
 w.fetch=async(url,options={})=>{calls.requests.push({url,options});return w.respond(url,options);};
 w.CaucasAPI={async register(payload){calls.requests.push({url:'/api/auth/register',options:{method:'POST',body:JSON.stringify(payload)}});w.setToken('registered-token');return{ok:true,user_id:7,role:'carrier',token:'registered-token'};},
  async login(payload){calls.requests.push({url:'/api/auth/login',options:{method:'POST',body:JSON.stringify(payload)}});w.setToken('login-token');return{ok:true,user_id:7,role:'both',token:'login-token'};}};
 w.eval(intent);
 w.CaucasMarketplace.sync();
 const node=id=>w.document.getElementById(id);
 function click(element){assert.ok(element,'Expected a visible action');const code=element.getAttribute('onclick');if(code)w.Function('event',code).call(element,new w.MouseEvent('click',{bubbles:true}));else element.click();}
 function flushFrames(){for(const [id,callback]of [...frames]){frames.delete(id);callback();}}
 function flushTimers(){for(let round=0;timers.size&&round<10;round++)for(const [id,entry]of [...timers]){timers.delete(id);entry.callback();}assert.equal(timers.size,0,'Test timer queue must settle');flushFrames();}
 function runDelay(delay){for(const [id,entry]of [...timers])if(entry.delay===delay){timers.delete(id);entry.callback();}}
 function account(id,nextRole,token='token-'+id){w.user={userId:id,name:'Synthetic '+id,email:'account'+id+'@example.test',role:nextRole,token};w.currentUserId=id;w.setToken(token);w.CaucasMarketplace.sync();}
 return{w,calls,node,click,flushFrames,flushTimers,runDelay,account,mode:()=>w.CaucasMarketplace.mode(),action:name=>w.document.querySelector('[data-marketplace-action="'+name+'"]'),
  active:()=>w.document.querySelector('.section.active')?.id,
  register(alias='carrier'){for(const [id,value]of Object.entries({regName:'Synthetic driver',regEmail:'driver@example.test',regPass:'SyntheticStrong39!',regPhone:'+995555000001',regRole:alias,regTonnage:''}))node(id).value=value;node('regAgree').checked=true;return w.doRegister();},
  details(){w.showSection('trucks');w.renderTransportOffers();flushFrames();click(w.document.querySelector('.transport-card'));},
 };
}

for(const locale of ['ru','ge'])
test('mobile navigation tracks the active section and keeps posting role-specific in '+locale,t=>{
 const h=harness(t,'carrier',locale),doc=h.w.document,nav=doc.querySelector('nav.bnav');
 const buttons=Array.from(nav.querySelectorAll('button'));
 assert.equal(buttons.length,5);
 h.w._fetchAd=async()=>null;
 for(const [slot,section] of [[1,'trucks'],[3,'rates'],[4,'orders'],[0,'loads']]){
  h.click(buttons[slot]);
  assert.equal(h.active(),'sec-'+section);
  assert.equal(nav.querySelectorAll('.active').length,1);
  assert.equal(nav.querySelectorAll('[aria-current]').length,1);
  assert.equal(nav.querySelector('.active[aria-current="page"]'),buttons[slot]);
  assert.equal(nav.style.getPropertyValue('--bnav-slot'),String(slot));
  assert.equal(doc.querySelector('.nav-tab.active').getAttribute('aria-controls'),h.active());
 }
 h.w.showSection('cabinet',null);
 assert.equal(nav.querySelector('.active'),buttons[4]);
 const post=buttons[2];
 assert.equal(post.getAttribute('aria-label'),locale==='ge'?'საკუთარი მანქანის განთავსება':'Разместить свою машину');
 h.click(post);
 assert.equal(h.calls.postTransport,1);
 assert.equal(nav.querySelector('.active'),buttons[4]);
 h.account(8,'shipper');
 assert.equal(post.getAttribute('aria-label'),locale==='ge'?'ტვირთის განთავსება':'Разместить груз');
 h.account(9,'both');
 assert.equal(post.getAttribute('aria-label'),locale==='ge'?'ამოცანის არჩევა':'Выбрать задачу');
});

for(const locale of ['ru','ge'])
test('a carrier registered while browsing trucks lands on cargo, without a cargo request in '+locale,async t=>{
 const h=harness(t,null,locale);h.w.showSection('trucks');await h.register();h.flushTimers();
 assert.equal(h.active(),'sec-loads');assert.equal(h.mode(),'driver');assert.equal(h.w.user.role,'carrier');
 assert.equal(h.w.localStorage.getItem('ch_tab'),'loads');assert.equal(h.w._tabRestored,true);
 assert.equal(h.calls.requests.length,1);assert.equal(h.calls.requests[0].url,'/api/auth/register');
});

test('cargo-owner registration first asks person or company; driver registration keeps vehicle fields',t=>{
 const h=harness(t,null);h.click(h.node('rtCargoOwner'));assert.equal(h.node('regShipperChoices').hidden,false);
 assert.equal(h.node('regStep2').style.display,'none');assert.equal(h.node('regRole').value,'');
 h.click(h.node('rtShipperPerson'));assert.equal(h.node('regRole').value,'shipper_person');assert.equal(h.node('regStep2').style.display,'block');assert.equal(h.node('regCarrierFields').style.display,'none');
 h.w.backToStep1();h.click(h.node('rtCarrier'));assert.equal(h.node('regRole').value,'carrier');assert.equal(h.node('regCarrierFields').style.display,'block');assert.equal(h.calls.requests.length,0);
});

for(const locale of ['ru','ge'])
test('both explicitly chooses a task and the choice never edits role or creates a request in '+locale,t=>{
 const h=harness(t,'both',locale);h.w.showSection('loads');h.w.CaucasMarketplace.sync();assert.equal(h.mode(),null);
 h.node('pDesc').value='Existing cargo draft';h.node('ptNotes').value='Existing vehicle draft';
 h.click(h.w.document.querySelector('[data-marketplace-mode="driver"]'));assert.equal(h.mode(),'driver');assert.equal(h.active(),'sec-loads');
 h.click(h.w.document.querySelector('[data-marketplace-mode="shipper"]'));assert.equal(h.mode(),'shipper');assert.equal(h.active(),'sec-loads','Choosing a task alone must not hijack the current page');
 h.click(h.action('find-transport'));assert.equal(h.active(),'sec-trucks');
 assert.equal(h.w.localStorage.getItem('ch_marketplace_mode:7'),'shipper');assert.equal(h.w.user.role,'both');assert.equal(h.calls.requests.length,0);
 assert.equal(h.node('pDesc').value,'Existing cargo draft');assert.equal(h.node('ptNotes').value,'Existing vehicle draft');
});

test('pure roles cannot gain the other capability from a saved task or a task button',t=>{
 const h=harness(t,'carrier');h.w.localStorage.setItem('ch_marketplace_mode:7','shipper');h.w.CaucasMarketplace.sync();
 assert.equal(h.mode(),'driver');h.w.CaucasMarketplace.choose('shipper');assert.equal(h.mode(),'driver');assert.equal(h.w.user.role,'carrier');
 h.account(8,'shipper');h.w.CaucasMarketplace.choose('driver');assert.equal(h.mode(),'shipper');assert.equal(h.w.user.role,'shipper');assert.equal(h.calls.requests.length,0);
});

test('task preferences stay with the canonical account across switches and logout',t=>{
 const h=harness(t,'both');h.w.CaucasMarketplace.choose('shipper');h.account(8,'both');assert.equal(h.mode(),null);
 h.w.CaucasMarketplace.choose('driver');assert.equal(h.w.localStorage.getItem('ch_marketplace_mode:8'),'driver');
 h.account(7,'both','rotated-token-a');assert.equal(h.mode(),'shipper');h.w.doLogout();assert.equal(h.w.user,null);assert.equal(h.mode(),null);
 h.account(9,'both');assert.equal(h.mode(),null);assert.equal(h.calls.requests.length,0);
});

test('sync and fresh profile changes preserve history, deep links and publication drafts',t=>{
 const h=harness(t,'both');h.w.CaucasMarketplace.choose('shipper');h.w.showSection('cabinet');h.w.location.hash='#messages';
 h.node('pDesc').value='Draft cargo';h.node('ptNotes').value='Draft vehicle';h.w.localStorage.setItem('ch_ai_parsed_load','{"from":"Synthetic origin"}');
 h.w._profileRoleWriteRevision=2;h.w.applyCarrierProfileDefaults({role:'carrier'},h.w.user,1);h.w.CaucasMarketplace.sync();assert.equal(h.mode(),'shipper');
 h.w.applyCarrierProfileDefaults({role:'carrier'},h.w.user,2);h.w.CaucasMarketplace.sync();assert.equal(h.mode(),'driver');
 assert.equal(h.active(),'sec-orders');assert.equal(h.w.location.hash,'#messages');assert.equal(h.node('pDesc').value,'Draft cargo');assert.equal(h.node('ptNotes').value,'Draft vehicle');
 assert.equal(h.w.localStorage.getItem('ch_ai_parsed_load'),'{"from":"Synthetic origin"}');assert.equal(h.calls.requests.length,0);
});

for(const locale of ['ru','ge'])
test('vehicle card click only shows details; driver actions find cargo or open own vehicle form in '+locale,t=>{
 const h=harness(t,'carrier',locale);h.details();assert.equal(h.node('transportDetailsOverlay').classList.contains('on'),true);
 assert.match(h.node('transportDetailsBody').textContent,/Тбилиси|თბილისი/);assert.equal(h.node('transportRequestOverlay').classList.contains('on'),false);
 assert.equal(h.node('transportDetailsActions').querySelector('[data-marketplace-action="request-transport"]'),null);assert.equal(h.calls.requests.length,0);
 h.click(h.node('transportDetailsActions').querySelector('[data-marketplace-action="find-load"]'));assert.equal(h.active(),'sec-loads');
 h.details();h.click(h.node('transportDetailsActions').querySelector('[data-marketplace-action="post-transport"]'));assert.equal(h.calls.postTransport,1);assert.equal(h.calls.requests.length,0);assert.equal(h.w.user.role,'carrier');
});

for(const role of ['shipper','both'])
test('only the explicit shipper action opens a validated cargo request for '+role,async t=>{
 const h=harness(t,role);if(role==='both')h.w.CaucasMarketplace.choose('shipper');h.details();assert.equal(h.calls.requests.length,0);
 h.click(h.node('transportDetailsActions').querySelector('[data-marketplace-action="request-transport"]'));
 assert.equal(h.node('transportRequestOverlay').classList.contains('on'),true);assert.equal(h.calls.requests.length,0);
 h.node('trDesc').value='Synthetic pallet cargo';h.node('trWeight').value='1000';h.node('trWeightUnit').value='kg';await h.w.submitTransportRequest();
 assert.equal(h.calls.requests.length,1);assert.match(h.calls.requests[0].url,/\/api\/transport\/17\/request$/);
 assert.equal(JSON.parse(h.calls.requests[0].options.body).weight_kg,1000);assert.equal(h.w.user.role,role);
});

test('unset both account sees task choices in details and sends nothing implicitly',t=>{
 const h=harness(t,'both');h.details();assert.equal(h.mode(),null);assert.equal(h.calls.requests.length,0);
 assert.equal(h.node('transportRequestOverlay').classList.contains('on'),false);
 assert.ok(h.node('transportDetailsActions').querySelector('[data-marketplace-mode="driver"]'));
 assert.ok(h.node('transportDetailsActions').querySelector('[data-marketplace-mode="shipper"]'));
});

test('details keyboard focus wraps after task and language replace its actions',t=>{
 const h=harness(t,'both');h.w.eval(fn('trapFocus'));h.details();
 h.w.CaucasMarketplace.choose('driver');
 for(const locale of ['ru','ge']){
  h.w.lang=locale;h.w.CaucasMarketplace.refreshLanguage();
  const first=h.node('transportDetailsClose'),last=h.node('transportDetailsActions').lastElementChild;
  last.focus();const forward=new h.w.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true});last.dispatchEvent(forward);
  assert.equal(forward.defaultPrevented,true);assert.equal(h.w.document.activeElement,first);
  const backward=new h.w.KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true});first.dispatchEvent(backward);
  assert.equal(backward.defaultPrevented,true);assert.equal(h.w.document.activeElement,last);
 }
 assert.equal(h.calls.requests.length,0);assert.equal(h.w.user.role,'both');
});

test('logout removes an open old-account detail and cannot reuse it as the next account',t=>{
 const h=harness(t,'carrier');h.details();h.w.doLogout();h.account(8,'both');
 assert.equal(h.node('transportDetailsOverlay').classList.contains('on'),false);assert.equal(h.mode(),null);assert.equal(h.calls.requests.length,0);
});

for(const change of ['new-account','logout','rotated-token'])
test('a delayed registration callback cannot navigate or consume another session draft after '+change,async t=>{
 const h=harness(t,null);h.w.showSection('trucks');await h.register();
 if(change==='logout'){h.w.doLogout();h.account(8,'shipper');}
 else if(change==='new-account')h.account(8,'shipper');
 else h.w.setToken('rotated-registration-token');
 h.w.showSection('cabinet');h.node('pDesc').value='Current session draft';
 const draft='{"from":"Current session origin","desc":"Current session draft"}';h.w.localStorage.setItem('ch_ai_parsed_load',draft);
 h.flushTimers();assert.equal(h.active(),'sec-orders');assert.equal(h.node('pDesc').value,'Current session draft');
 assert.equal(h.w.localStorage.getItem('ch_ai_parsed_load'),draft);assert.equal(h.node('postOverlay').classList.contains('on'),false);
 assert.equal(h.calls.requests.length,1);
});

test('an explicit history navigation during registration wins over the suggested driver landing',async t=>{
 const h=harness(t,null);h.w.showSection('trucks');await h.register();h.w.showSection('cabinet');h.flushTimers();
 assert.equal(h.active(),'sec-orders');assert.equal(h.w.localStorage.getItem('ch_tab'),'cabinet');assert.equal(h.calls.requests.length,1);
});

test('a carrier registration preserves a saved Mari cargo draft without opening a forbidden cargo form',async t=>{
 const h=harness(t,null);h.w.showSection('trucks');const draft='{"from":"Synthetic origin","to":"Synthetic destination","desc":"Saved cargo draft"}';
 h.w.localStorage.setItem('ch_ai_parsed_load',draft);await h.register();h.flushTimers();
 assert.equal(h.w.localStorage.getItem('ch_ai_parsed_load'),draft);assert.equal(h.node('postOverlay').classList.contains('on'),false);
 assert.equal(h.node('roleIntentOverlay').classList.contains('on'),false);assert.equal(h.calls.requests.length,1);
});

test('a registration completion leaves an explicit deal or message deep link intact',async t=>{
 const h=harness(t,null);h.w.showSection('trucks');h.w.location.hash='#messages';await h.register();h.flushTimers();
 assert.equal(h.w.location.hash,'#messages');assert.equal(h.active(),'sec-trucks');assert.equal(h.calls.requests.length,1);
});

for(const locale of ['ru','ge'])
test('cargo empty state offers driver vehicle and subscription actions in '+locale,t=>{
 const h=harness(t,'carrier',locale);h.w.showSection('loads');h.node('cargoList').innerHTML=h.w.publicListingEmpty('loads');
 const empty=h.node('cargoList');assert.equal(empty.querySelector('[onclick*="openPostLoad"]'),null);
 assert.match(empty.textContent,locale==='ge'?/გამოიწერ|გამოწერ/:/подпиш|Подпис/);
 h.click(empty.querySelector('[data-marketplace-action="post-transport"]'));assert.equal(h.calls.postTransport,1);
 h.click(empty.querySelector('[data-marketplace-action="subscribe-load"]'));assert.equal(h.active(),'sec-orders');assert.equal(h.calls.subscription,1);
 assert.equal(h.calls.requests.length,0);assert.equal(h.w.user.role,'carrier');
});

test('guest vehicle details do not send or open a request before an explicit sign-in action',t=>{
 const h=harness(t,null);h.details();assert.equal(h.node('transportDetailsOverlay').classList.contains('on'),true);
 assert.equal(h.calls.auth.length,0);assert.equal(h.calls.requests.length,0);
 h.click(h.node('transportDetailsActions').querySelector('[data-marketplace-action="login"]'));
 assert.deepEqual(h.calls.auth,['register']);assert.equal(h.node('transportRequestOverlay').classList.contains('on'),false);
});

test('vehicle detail text stays plain and Escape closes it without changing task or draft',t=>{
 const h=harness(t,'carrier');h.w._transportOffers[0].notes='<img src=x onerror="window.unexpected=true">';h.node('pDesc').value='Unrelated draft';
 h.details();assert.equal(h.node('transportDetailsBody').querySelector('img'),null);assert.match(h.node('transportDetailsBody').textContent,/<img/);
 h.w.document.dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
 assert.equal(h.node('transportDetailsOverlay').classList.contains('on'),false);assert.equal(h.mode(),'driver');assert.equal(h.node('pDesc').value,'Unrelated draft');assert.equal(h.calls.requests.length,0);
});

test('a late previous-account profile cannot replace the current task or navigate out of history',async t=>{
 const h=harness(t,null),held=deferred();h.w.respond=()=>held.promise;
 h.node('loginEmail').value='account-a@example.test';h.node('loginPass').value='Synthetic39!';
 await h.w.doLogin();h.flushTimers();await settle();assert.equal(h.calls.requests.filter(call=>call.url.endsWith('/api/users/me')).length,1);
 h.account(8,'both');h.w.CaucasMarketplace.choose('driver');h.w.showSection('cabinet');h.node('pDesc').value='Account B draft';
 held.resolve(reply({id:7,role:'carrier',company_name:'Old account A'}));await settle();
 assert.equal(h.w.user.userId,8);assert.equal(h.w.user.role,'both');assert.equal(h.mode(),'driver');assert.equal(h.active(),'sec-orders');assert.equal(h.node('pDesc').value,'Account B draft');
});

test('fresh canonical profile changes the available task without leaving current history',async t=>{
 const h=harness(t,null),held=deferred();h.w.localStorage.setItem('ch_marketplace_mode:7','shipper');h.w.respond=()=>held.promise;
 h.node('loginEmail').value='account-a@example.test';h.node('loginPass').value='Synthetic39!';
 await h.w.doLogin();h.flushTimers();await settle();assert.equal(h.mode(),'shipper');h.w.showSection('cabinet');h.node('ptNotes').value='Vehicle draft';
 held.resolve(reply({id:7,role:'carrier',company_name:'Current account A'}));await settle();
 assert.equal(h.mode(),'driver');assert.equal(h.w.user.role,'carrier');assert.equal(h.active(),'sec-orders');assert.equal(h.node('ptNotes').value,'Vehicle draft');
});

for(const change of ['new-account','rotated-token','history','deep-link'])
test('a scheduled shipper draft resume cannot override a later '+change,async t=>{
 const h=harness(t,null),register=h.w.CaucasAPI.register;
 h.w.CaucasAPI.register=async payload=>({...await register(payload),role:'shipper'});
 const draft='{"from":"Saved origin","to":"Saved destination","desc":"Saved cargo"}';h.w.localStorage.setItem('ch_ai_parsed_load',draft);
 await h.register('shipper_person');h.runDelay(400);assert.equal(h.node('postOverlay').classList.contains('on'),false,'Draft resumes only at the second phase');
 if(change==='new-account')h.account(8,'shipper');
 if(change==='rotated-token')h.w.setToken('rotated-token');
 if(change==='history')h.w.showSection('cabinet');
 if(change==='deep-link')h.w.location.hash='#messages';
 h.node('pDesc').value='Current context draft';h.flushTimers();
 assert.equal(h.node('postOverlay').classList.contains('on'),false);assert.equal(h.w.localStorage.getItem('ch_ai_parsed_load'),draft);
 assert.equal(h.node('pDesc').value,'Current context draft');assert.equal(h.calls.requests.length,1);
});

test('a current shipper still resumes an owned saved cargo draft without silently publishing it',async t=>{
 const h=harness(t,null),register=h.w.CaucasAPI.register;
 h.w.CaucasAPI.register=async payload=>({...await register(payload),role:'shipper'});
 h.w.localStorage.setItem('ch_ai_parsed_load','{"from":"Saved origin","to":"Saved destination","desc":"Saved cargo"}');
 await h.register('shipper_person');h.runDelay(400);assert.notEqual(h.w.localStorage.getItem('ch_ai_parsed_load'),null);
 h.flushTimers();assert.equal(h.node('postOverlay').classList.contains('on'),true);assert.equal(h.node('pDesc').value,'Saved cargo');
 assert.equal(h.w.localStorage.getItem('ch_ai_parsed_load'),null);assert.equal(h.calls.requests.length,1);
});
