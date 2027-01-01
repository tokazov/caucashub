import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{JSDOM}=require('jsdom');
const main=readFileSync(new URL('../../../frontend/main.js',import.meta.url),'utf8'),html=readFileSync(new URL('../../../frontend/index.html',import.meta.url),'utf8');
const slice=(a,b)=>{const start=main.indexOf(a),end=main.indexOf(b,start);assert.ok(start>=0&&end>start);return main.slice(start,end);};
const fn=name=>{const pattern=new RegExp('(?:async )?function '+name+'\\('),start=main.search(pattern),end=main.indexOf('\n}',start)+2;assert.ok(start>=0&&end>start,name);return main.slice(start,end);};
const settle=async()=>{for(let i=0;i<50;i++)await Promise.resolve();};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
function harness(t,role='carrier',locale='ru'){
 const dom=new JSDOM(html,{url:'http://fixture.test/',runScripts:'outside-only'}),w=dom.window;t.after(()=>w.close());
 const calls={requests:[],saved:[],warnings:[],sections:[],settings:0};
 Object.assign(w,{user:{userId:7,email:'synthetic@example.test',name:'Synthetic',role,inn:'404123456',truckType:'tent',tonnage:10},currentUserId:7,token:'token-a',lang:locale,API_BASE:'http://fixture.test',scope:'local',
  getToken:()=>w.token,showToastWarn:message=>calls.warnings.push(message),openAuth(){},trapFocus(){},_setupCityAutocomplete(){},_initTgStatus(){},initializeDocumentNameSettings:()=>Promise.resolve(),readDocumentNameDraft:()=>({}),
  readCarrierTonnage:()=>10,carrierTonnageValue:Number,showSection:name=>calls.sections.push(name),pushNotif(){},_lsSet:(key,value)=>calls.saved.push({key,value}),_lsDel(){},stopCabRefresh(){},
  _transportOffers:[{id:17,capacity_kg:5000}],_transportRequestSubmitting:false,_transportOfferSubmitting:false,_postLoadSubmitting:false,_cargoRoadSequence:0,
  setTimeout:()=>1,clearTimeout(){},_profileRoleWriteRevision:0});
 w.eval(slice('const TRANSLATIONS =','function applyLang('));w.eval(slice('var _roleIntent=null;','function doRespond('));
 w.eval(fn('applyCarrierProfileDefaults'));w.eval(fn('closeModal'));w.eval(fn('resetCabinetState'));w.eval(fn('openSettings'));w.eval(fn('saveSettings'));
 for(const name of ['openPostLoad','doPostLoad','doRespond'])w.eval(fn(name));
 w.eval(slice('// Открыть модалку отклика на транспортное предложение','// Форма размещения транспортного предложения'));
 w.eval(slice('// Форма размещения транспортного предложения','\n// ═'));w.eval(fn('_showTransportTabs'));
 w.respond=async(url,options)=>options.method==='PUT'?response({ok:true,id:7,role:JSON.parse(options.body).role,company_name:'Server name',phone:null,truck_type:'tent',tonnage:10}):response({ok:true,request:{id:31}},201);
 w.fetch=async(url,options={})=>{calls.requests.push({url,options});return w.respond(url,options);};
 return{w,calls,node:id=>w.document.getElementById(id),
  open:()=>{w.openTransportRequest(17);},
  fill:()=>{w.document.getElementById('trDesc').value='Ford Transit 2014: автомобиль для перевозки эвакуатором';w.document.getElementById('trWeight').value='2';w.document.getElementById('trWeightUnit').value='t';},
  async settings(){w.openSettings();await settle();},
  text:key=>w.TRANSLATIONS[locale][key]};
}

for(const locale of ['ru','ge'])
test('carrier request entry redirects by intent without a request or implicit role change in '+locale,async t=>{
 const h=harness(t,'carrier',locale);h.open();assert.equal(h.node('roleIntentOverlay').classList.contains('on'),true);assert.equal(h.node('transportRequestOverlay').classList.contains('on'),false);assert.equal(h.calls.requests.length,0);assert.equal(h.w.user.role,'carrier');
 assert.equal(h.node('roleIntentTitle').textContent,h.text('role_intent_title'));
 const find=h.w.document.querySelector('[data-role-intent-action="find-load"]');find.click();assert.deepEqual(h.calls.sections,['loads']);assert.equal(h.w.user.role,'carrier');
 h.open();h.w.document.querySelector('[data-role-intent-action="settings"]').click();await settle();assert.equal(h.node('sRole').value,'carrier');assert.equal(h.calls.requests.length,0);assert.match(h.node('sRoleHint').textContent,locale==='ge'?/შეინახეთ/:/сохраните/);
});

for(const role of ['shipper','both'])for(const locale of ['ru','ge'])
test('legitimate vehicle cargo sends 2 tonnes as 2000kg with '+role+' in '+locale,async t=>{
 const h=harness(t,role,locale);h.open();h.fill();await h.w.submitTransportRequest();assert.equal(h.calls.requests.length,1);
 const body=JSON.parse(h.calls.requests[0].options.body);assert.equal(body.weight_kg,2000);assert.match(body.cargo_description,/Ford Transit/);assert.equal(h.w.user.role,role);assert.equal(h.node('transportRequestOverlay').classList.contains('on'),false);
});

test('all four new write paths guard the business role before mutating',async t=>{
 const h=harness(t,'carrier');h.w.openPostLoad();assert.equal(h.node('roleIntentOverlay').classList.contains('on'),true);await h.w.doPostLoad();assert.equal(h.calls.requests.length,0);
 h.w.user.role='shipper';h.w.openPostTransportOffer();assert.equal(h.node('postTransportOverlay').classList.contains('on'),false);await h.w.submitTransportOffer();h.w.doRespond();assert.equal(h.calls.requests.length,0);assert.equal(h.w._roleIntent.required,'carrier');
 h.w.user.role='both';assert.equal(h.w.ensureActionRole('carrier'),true);assert.equal(h.w.ensureActionRole('shipper'),true);
});

for(const change of [{desc:''},{desc:'x'.repeat(2001)},{weight:''},{weight:'0'},{weight:'-1'},{weight:'1e309'},{weight:'6',unit:'t'},{msg:'x'.repeat(2001)}])
test('invalid cargo request is rejected locally '+JSON.stringify(change).slice(0,75),async t=>{
 const h=harness(t,'shipper');h.open();h.fill();if(change.desc!==undefined)h.node('trDesc').value=change.desc;if(change.weight!==undefined)h.node('trWeight').value=change.weight;if(change.unit)h.node('trWeightUnit').value=change.unit;if(change.msg)h.node('trMsg').value=change.msg;
 await h.w.submitTransportRequest();assert.equal(h.calls.requests.length,0);assert.notEqual(h.node('trError').textContent,'');assert.equal(h.node('transportRequestOverlay').classList.contains('on'),true);
});

test('unit max and fractional kilogram conversion use selected units',async t=>{
 const h=harness(t,'shipper');h.open();h.node('trWeightUnit').value='t';h.w.updateTransportWeightUnit();assert.equal(h.node('trWeight').max,'5');h.fill();h.node('trWeight').value='0.125';await h.w.submitTransportRequest();assert.equal(JSON.parse(h.calls.requests[0].options.body).weight_kg,125);
});

for(const locale of ['ru','ge'])
test('editing a request field clears stale validation without sending or changing role in '+locale,async t=>{
 const h=harness(t,'shipper',locale);h.w._transportOffers[0].capacity_kg=3500;h.open();h.fill();
 for(const id of ['trWeight','trDesc','trMsg','trWeightUnit']){
  h.node('trWeight').value='4';h.node('trWeightUnit').value='t';await h.w.submitTransportRequest();
  assert.equal(h.node('trError').style.display,'block');assert.notEqual(h.node('trError').textContent,'');assert.equal(h.calls.requests.length,0);
  if(id==='trWeightUnit')h.node(id).value='kg';else h.node(id).value=id==='trWeight'?'2':'Edited request text';
  h.node(id).dispatchEvent(new h.w.Event(id==='trWeightUnit'?'change':'input'));
  assert.equal(h.node('trError').style.display,'none');assert.equal(h.node('trError').textContent,'');assert.equal(h.calls.requests.length,0);assert.equal(h.w.user.role,'shipper');
 }
 h.fill();await h.w.submitTransportRequest();assert.equal(h.calls.requests.length,1);assert.equal(JSON.parse(h.calls.requests[0].options.body).weight_kg,2000);
});

test('request singleflight and late account results cannot close a new form',async t=>{
 const h=harness(t,'shipper'),held=deferred();h.open();h.fill();h.w.respond=()=>held.promise;const pending=h.w.submitTransportRequest();await settle();await h.w.submitTransportRequest();assert.equal(h.calls.requests.length,1);
 h.w.resetCabinetState();h.w.user={userId:9,role:'shipper'};h.w.token='token-b';h.open();h.fill();h.node('trDesc').value='New owner cargo';held.resolve(response({ok:true,request:{id:31}},201));await pending;assert.equal(h.node('trDesc').value,'New owner cargo');assert.equal(h.node('transportRequestOverlay').classList.contains('on'),true);
});

test('server role denial overrides a stale local both role and guides settings',async t=>{
 const h=harness(t,'both');h.open();h.fill();h.w.respond=async()=>response({detail:{code:'shipper_role_required',message:'Private backend detail'}},403);await h.w.submitTransportRequest();assert.equal(h.node('roleIntentOverlay').classList.contains('on'),true);assert.doesNotMatch(h.node('roleIntentOverlay').textContent,/Private backend/);assert.equal(h.w.user.role,'both');
});

for(const returnedRole of ['both','shipper'])
test('settings persists only canonical server role '+returnedRole+' and never resumes publication',async t=>{
 const h=harness(t);await h.settings();h.node('sRole').value='both';const held=deferred();h.w.respond=()=>held.promise;const pending=h.w.saveSettings();await settle();assert.equal(h.w.user.role,'carrier');assert.equal(h.node('saveSettingsBtn').disabled,true);assert.equal(JSON.parse(h.calls.requests[0].options.body).role,'both');
 held.resolve(response({ok:true,id:7,role:returnedRole,company_name:'Confirmed',phone:null,truck_type:'tent',tonnage:10}));await pending;assert.equal(h.w.user.role,returnedRole);assert.equal(JSON.parse(h.calls.saved.at(-1).value).role,returnedRole);assert.equal(h.calls.requests.length,1);assert.equal(h.node('saveSettingsBtn').disabled,false);
});

test('missing role confirmation and a rejected settings change never grant both roles',async t=>{
 for(const reply of [response({ok:true,id:7,company_name:'Unconfirmed'}),response({detail:'Denied'},403)]){
  const h=harness(t);await h.settings();h.node('sRole').value='both';h.w.respond=async()=>reply;await h.w.saveSettings();assert.equal(h.w.user.role,'carrier');assert.equal(h.calls.saved.length,0);assert.equal(h.node('settingsOverlay').classList.contains('on'),true);
 }
});

test('canonical hydration cannot undo a newer confirmed role and history tabs survive role changes',t=>{
 const h=harness(t);h.w._profileRoleWriteRevision=2;h.w.user.role='both';h.w.applyCarrierProfileDefaults({role:'carrier'},h.w.user,1);assert.equal(h.w.user.role,'both');h.w.applyCarrierProfileDefaults({role:'shipper'},h.w.user,2);assert.equal(h.w.user.role,'shipper');h.w._showTransportTabs();
 for(const tab of ['my-transport','transport-requests-in','transport-requests-out'])assert.equal(h.w.document.querySelector('.cab-tab[onclick*="\''+tab+'\'"]').style.display,'');
 h.w.user.role='carrier';h.w._showTransportTabs();assert.equal(h.w.document.querySelector('.cab-tab[onclick*="\'transport-requests-out\'"]').style.display,'');
});

test('modal labels and placeholders are wired to real RU/GE translations',t=>{
 const h=harness(t);for(const el of h.node('transportRequestOverlay').querySelectorAll('[data-i18n]'))for(const locale of ['ru','ge'])assert.ok(h.w.TRANSLATIONS[locale][el.dataset.i18n],el.dataset.i18n);
 for(const el of h.node('transportRequestOverlay').querySelectorAll('[data-i18n-ph]'))for(const locale of ['ru','ge'])assert.ok(h.w.TRANSLATIONS[locale][el.dataset.i18nPh]);
 assert.equal(h.node('trDesc').maxLength,2000);assert.equal(h.node('trDesc').required,true);
});

for(const edited of [false,true])
test('existing settings GET hydrates canonical role without overwriting a manual both selection: '+edited,async t=>{
 const h=harness(t,'both'),held=deferred();Object.assign(h.w,{_documentNameSettings:null,documentNameError(){},refreshDocumentNameLanguage(){}});h.w.eval(fn('setNotificationFields'));h.w.eval(fn('initializeDocumentNameSettings'));
 h.w.respond=()=>held.promise;h.w.openSettings();await settle();assert.equal(h.calls.requests.length,1);
 if(edited){h.node('sRole').value='both';h.node('sRole').dispatchEvent(new h.w.Event('change'));}
 held.resolve(response({id:7,role:'carrier',legal_name_ka:null,legal_name_ka_confirmed:false}));await h.w.openSettings.documentRequisitesReady;
 assert.equal(h.w.user.role,'carrier');assert.equal(h.node('sRole').value,edited?'both':'carrier');assert.equal(h.calls.requests.length,1,'Opening settings must never auto-save role');
});

test('a late settings save cannot unlock the next account save',async t=>{
 const h=harness(t),first=deferred(),second=deferred();await h.settings();h.node('sRole').value='both';h.w.respond=()=>first.promise;const pendingA=h.w.saveSettings();await settle();
 h.w.resetCabinetState();h.w.user={userId:9,role:'shipper',name:'Account B',tonnage:10};h.w.token='token-b';await h.settings();h.node('sRole').value='both';h.w.respond=()=>second.promise;const pendingB=h.w.saveSettings();await settle();
 first.resolve(response({ok:true,id:7,role:'both',company_name:'Old A'}));await pendingA;assert.equal(h.w.saveSettings.pending,true);assert.equal(h.node('saveSettingsBtn').disabled,true);assert.equal(h.w.user.role,'shipper');
 second.resolve(response({ok:true,id:9,role:'both',company_name:'Current B'}));await pendingB;assert.equal(h.w.user.role,'both');assert.equal(h.w.saveSettings.pending,false);assert.equal(h.node('saveSettingsBtn').disabled,false);
});
