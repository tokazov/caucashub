import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const {JSDOM}=createRequire(import.meta.url)('jsdom');
const main=readFileSync(new URL('../../../frontend/main.js',import.meta.url),'utf8'),html=readFileSync(new URL('../../../frontend/index.html',import.meta.url),'utf8'),api=readFileSync(new URL('../../../frontend/api.js',import.meta.url),'utf8');
const tick=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
const reply=(data,status=200,type='application/json')=>({status,ok:status===200,json:async()=>data,headers:{get:()=>type},blob:async()=>({fixture:true})});
const legal='შპს „ქართული ტვირთი“';
function setup(t,{profile={},handler,metadataHandler,language='ru'}={}){
 const dom=new JSDOM(html,{url:'http://app.test/',runScripts:'outside-only'}),w=dom.window;t.after(()=>w.close());
 const calls={requests:[],warnings:[],closed:[],saved:[],download:[],objects:[],revoked:[],timers:[]};
 w.lang=language;w.API_BASE='https://api.test';w.AbortController=AbortController;w.AbortSignal=AbortSignal;w.token='private-session-token';w.getToken=()=>w.token;w.currentUserId=7;w.user={userId:7,name:'Регистрационное имя',role:'carrier',truckType:'tent',tonnage:10};w._deals=[{id:31,deal_number:'CH-2026-0031'}];w.dealsData=[];w.exportDateFrom='';w.exportDateTo='';
 w.TRANSLATIONS={ru:{},ge:{}};w._setupCityAutocomplete=()=>{};w._initTgStatus=()=>{};w.trapFocus=()=>{};w.showToastWarn=value=>calls.warnings.push(value);w.pushNotif=()=>{};w._lsSet=(_key,value)=>calls.saved.push(JSON.parse(value));w.closeModal=id=>{calls.closed.push(id);w.document.getElementById(id)?.classList.remove('on');};
 w.setTimeout=(fn,ms)=>{calls.timers.push({fn,ms});return calls.timers.length;};w.clearTimeout=()=>{};w.URL.createObjectURL=blob=>{calls.objects.push(blob);return'blob:private-document';};w.URL.revokeObjectURL=url=>calls.revoked.push(url);w.HTMLAnchorElement.prototype.click=function(){calls.download.push({url:this.href,name:this.download});};
 const initial={id:7,legal_name_ka:null,legal_name_ka_confirmed:false,...profile};
 w.fetch=async(url,options={})=>{calls.requests.push({url,options,body:options.body?JSON.parse(options.body):undefined});if(url.endsWith('/api/deals/my'))return metadataHandler?metadataHandler(url,options):reply({deals:[{id:31,document_archive:{issued:true,issued_at:'2026-10-31T08:09:10Z'}}]});if(handler)return handler(url,options,calls.requests.length);return reply(options.method==='PUT'?{...initial,ok:true,company_name:'Регистрационное имя',truck_type:'tent',tonnage:10,...JSON.parse(options.body)}:initial);};
 w.eval(api.slice(api.indexOf('function carrierTonnageValue('),api.indexOf('// ── AUTH')));
 w.eval(main.slice(main.indexOf('function applyCarrierProfileDefaults('),main.indexOf('async function doLogin()')));
 w.eval(main.slice(main.indexOf('// ── PRIVATE GEORGIAN DOCUMENT REQUISITES'),main.indexOf('function _refreshAnalytics()')));
 w.eval(main.slice(main.indexOf('// ── AUTHENTICATED DOCUMENT DOWNLOADS'),main.indexOf('async function rateDealDialog(')));
 w.eval(main.slice(main.indexOf('async function exportDealsData('),main.indexOf('// Восстановление вкладки теперь')));
 const field=id=>w.document.getElementById(id);
 return{w,calls,field,open:async()=>{w.openSettings();await w.openSettings.documentRequisitesReady;},edit:value=>{field('sLegalNameKa').value=value;field('sLegalNameKa').dispatchEvent(new w.Event('input',{bubbles:true}));},check:value=>{field('sLegalNameKaConfirmed').checked=value;field('sLegalNameKaConfirmed').dispatchEvent(new w.Event('change',{bubbles:true}));}};
}
test('settings load private Georgian fields independently from registration/display name',async t=>{const h=setup(t,{profile:{legal_name_ka:legal,legal_name_ka_confirmed:true}});await h.open();assert.equal(h.field('sLegalNameKa').value,legal);assert.equal(h.field('sLegalNameKaConfirmed').checked,true);assert.equal(h.field('sName').value,'Регистрационное имя');assert.equal(h.calls.requests[0].url,'https://api.test/api/users/me');});
test('empty server data clears cached legal name and confirmation',async t=>{const h=setup(t);h.w.user.legalNameKa=legal;h.w.user.legalNameKaConfirmed=true;await h.open();assert.equal(h.field('sLegalNameKa').value,'');assert.equal(h.field('sLegalNameKaConfirmed').checked,false);assert.equal(h.w.user.legalNameKa,'');assert.equal(h.w.user.legalNameKaConfirmed,false);});
test('old local cache is never pre-confirmed while private server request is pending',async t=>{let finish;const h=setup(t,{handler:()=>new Promise(resolve=>{finish=resolve;})});h.w.user.legalNameKa=legal;h.w.user.legalNameKaConfirmed=true;h.w.openSettings();assert.equal(h.field('sLegalNameKaConfirmed').checked,false);assert.deepEqual(JSON.parse(JSON.stringify(h.w.readDocumentNameDraft())),{});finish(reply({id:7,legal_name_ka:null,legal_name_ka_confirmed:false}));await h.w.openSettings.documentRequisitesReady;assert.equal(h.field('sLegalNameKa').value,'');});
test('late private GET cannot overwrite edits, another session, or reopened settings',async t=>{for(const mode of ['edit','session','reopen']){let finish;const h=setup(t,{handler:()=>new Promise(resolve=>{finish=resolve;})});h.w.openSettings();const pending=h.w.openSettings.documentRequisitesReady;if(mode==='edit')h.edit('გიორგი ბერიძე');if(mode==='session')h.w.token='new-session';if(mode==='reopen')h.w.openSettings.revision++;finish(reply({id:7,legal_name_ka:legal,legal_name_ka_confirmed:true}));await pending;assert.notEqual(h.field('sLegalNameKa').value,legal);}});
for(const invalid of ['Гиорги Беридзе','Giorgi Beridze','ქართული LLC','ა','შპს\u202eქართული','<ქართული>','ქ'.repeat(256)])test('non-Georgian, control, or invalid-length legal name is not sent: '+invalid.slice(0,18),async t=>{const h=setup(t);await h.open();h.edit(invalid);h.check(true);const before=h.calls.requests.length;await h.w.saveSettings();assert.equal(h.calls.requests.length,before);assert.equal(h.field('sLegalNameKaError').hidden,false);assert.equal(h.w.user.name,'Регистрационное имя');});
test('new and changed nonempty name require explicit fresh document confirmation',async t=>{const h=setup(t,{profile:{legal_name_ka:legal,legal_name_ka_confirmed:true}});await h.open();h.edit('გიორგი ბერიძე');assert.equal(h.field('sLegalNameKaConfirmed').checked,false);const before=h.calls.requests.length;await h.w.saveSettings();assert.equal(h.calls.requests.length,before);h.check(true);await h.w.saveSettings();const sent=h.calls.requests.at(-1).body;assert.equal(sent.legal_name_ka,'გიორგი ბერიძე');assert.equal(sent.legal_name_ka_confirmed,true);assert.equal(sent.company_name,'Регистрационное имя');assert.equal(h.w.user.legalNameKa,'გიორგი ბერიძე');assert.equal(h.w.user.legalNameKaConfirmed,true);});
test('legal-name input changes reset checked confirmation even when text later returns',async t=>{const h=setup(t,{profile:{legal_name_ka:legal,legal_name_ka_confirmed:true}});await h.open();h.edit('გიორგი ბერიძე');h.edit(legal);assert.equal(h.field('sLegalNameKaConfirmed').checked,false);});
test('clearing legal name explicitly clears both server fields without changing display name',async t=>{const h=setup(t,{profile:{legal_name_ka:legal,legal_name_ka_confirmed:true}});await h.open();h.edit('');await h.w.saveSettings();assert.equal(h.calls.requests.at(-1).body.legal_name_ka,null);assert.equal(h.calls.requests.at(-1).body.legal_name_ka_confirmed,false);assert.equal(h.w.user.legalNameKa,'');assert.equal(h.w.user.name,'Регистрационное имя');});
test('unchanged name can revoke confirmation by sending only the flag',async t=>{const h=setup(t,{profile:{legal_name_ka:legal,legal_name_ka_confirmed:true}});await h.open();h.check(false);await h.w.saveSettings();assert.equal(h.calls.requests.at(-1).body.legal_name_ka,undefined);assert.equal(h.calls.requests.at(-1).body.legal_name_ka_confirmed,false);});
test('RU/GE field labels and exact Georgian spelling do not change on locale refresh',async t=>{const h=setup(t,{profile:{legal_name_ka:legal,legal_name_ka_confirmed:true}});await h.open();h.w.lang='ge';h.w.refreshDocumentNameLanguage();assert.match(h.field('sLegalNameKaLabel').textContent,/ქართულად/);assert.equal(h.field('sLegalNameKa').value,legal);assert.equal(h.field('sLegalNameKaConfirmed').checked,true);assert.equal(h.calls.requests.length,1);});
test('PDF uses API_BASE origin and Authorization header, never a token URL or new window',async t=>{const h=setup(t,{handler:()=>reply({},200,'application/pdf')});const result=await h.w.downloadDealAct(31,null);assert.equal(result,true);assert.equal(h.calls.requests[0].url,'https://api.test/api/deals/31/act.pdf?lang=ru');assert.equal(h.calls.requests[0].options.headers.Authorization,'Bearer private-session-token');assert.equal(h.calls.requests[0].options.credentials,'omit');assert.equal(h.calls.requests[0].options.redirect,'error');assert.ok(!h.calls.requests[0].url.includes('token'));assert.deepEqual(h.calls.download,[{url:'blob:private-document',name:'act_CH-2026-0031.pdf'}]);h.calls.timers.find(timer=>timer.ms===1000).fn();assert.deepEqual(h.calls.revoked,['blob:private-document']);});
test('legacy downloadPDF delegates and selects Georgian PDF language',async t=>{const h=setup(t,{language:'ge',handler:()=>reply({},200,'application/pdf')});await h.w.downloadPDF(31,'CH-2026-0031');assert.match(h.calls.requests[0].url,/act\.pdf\?lang=ge$/);assert.equal(h.calls.download.length,1);});
for(const missing of [[{role:'shipper',is_current_user:true}],[{role:'carrier',is_current_user:false}],[{role:'shipper',is_current_user:true},{role:'carrier',is_current_user:false}]])test('409 requisites gate explains own/counterparty missing without creating a bad PDF: '+missing.length+missing[0].is_current_user,async t=>{const h=setup(t,{handler:()=>reply({detail:{code:'document_requisites_required',message_ru:'Нужны подтверждённые реквизиты',message_ge:'საჭიროა რეკვიზიტები',missing_parties:missing}},409)});await h.w.downloadDealAct(31);assert.equal(h.calls.download.length,0);assert.equal(h.field('documentRequisitesNotice').hidden,false);assert.equal(h.field('documentRequisitesOwn').hidden,!missing.some(p=>p.is_current_user));assert.equal(h.field('documentRequisitesCounterparty').hidden,!missing.some(p=>!p.is_current_user));assert.equal(h.calls.requests.length,1);});
test('own-requisites helper opens only own settings and focuses Georgian input',async t=>{const h=setup(t);h.w.openOwnDocumentRequisites();await h.w.openSettings.documentRequisitesReady;assert.equal(h.field('settingsOverlay').classList.contains('on'),true);assert.equal(h.w.document.activeElement,h.field('sLegalNameKa'));assert.equal(h.calls.requests[0].url,'https://api.test/api/users/me');});
test('CSV gets the same friendly 409 while JSON export stays a normal authenticated download',async t=>{const h=setup(t,{handler:url=>url.includes('format=csv')?reply({detail:{code:'document_requisites_required',message_ru:'Нужны реквизиты',missing_parties:[{role:'carrier',is_current_user:false}]}},409):reply({},200,'application/json')});h.field('exportFrom').value='2026-10-01';h.field('exportTo').value='2026-10-31';await h.w.exportDealsData('csv');assert.equal(h.field('documentRequisitesNotice').hidden,false);assert.equal(h.calls.download.length,0);await h.w.exportDealsData('json');assert.equal(h.calls.download.length,1);assert.equal(h.field('documentRequisitesNotice').hidden,true);assert.ok(h.calls.requests.every(call=>!call.url.includes('token=')));});
test('stale session cannot show 409, start a file, or expose prior document after body completion',async t=>{for(const phase of ['headers','blob']){let finish;const h=setup(t,{handler:()=>phase==='headers'?new Promise(resolve=>{finish=resolve;}):{...reply({},200,'application/pdf'),blob:()=>new Promise(resolve=>{finish=resolve;})}});const pending=h.w.downloadDealAct(31);await tick();h.w.token='other-session';finish(phase==='headers'?reply({detail:{code:'document_requisites_required',missing_parties:[{is_current_user:true}]}},409):{});await pending;assert.equal(h.calls.download.length,0);assert.equal(h.field('documentRequisitesNotice').hidden,true);assert.equal(h.calls.warnings.length,0);}});
test('duplicate PDF requests deduplicate and failed requests permit retry',async t=>{let finish;const h=setup(t,{handler:()=>new Promise(resolve=>{finish=resolve;})});const first=h.w.downloadDealAct(31);assert.equal(await h.w.downloadDealAct(31),false);assert.equal(h.calls.requests.length,1);finish(reply({},200,'application/pdf'));await first;assert.equal(h.calls.download.length,1);});
for(const id of [0,-1,'31/secret','1e3',Infinity])test('invalid deal id cannot create a request: '+id,async t=>{const h=setup(t);assert.equal(await h.w.downloadDealAct(id),false);assert.equal(h.calls.requests.length,0);});
test('wrong successful MIME never masquerades as PDF and network error restores button',async t=>{for(const network of [false,true]){const h=setup(t,{handler:()=>network?Promise.reject(Error('Offline')):reply({},200,'text/html')});const button=h.w.document.createElement('button');assert.equal(await h.w.downloadDealAct(31,null,button),false);assert.equal(button.disabled,false);assert.equal(h.calls.download.length,0);assert.equal(h.calls.warnings.length,1);}});

test('only a valid downloaded PDF retrieves the canonical server issue time without inventing client time',async t=>{
 for(const valid of[false,true]){const h=setup(t,{handler:()=>reply({},valid?200:500,valid?'application/pdf':'application/json')});
  const deal=h.w._deals[0];const result=await h.w.downloadDealAct(31);
  assert.equal(result,valid);assert.equal(deal.document_archive?.issued===true,valid);
  if(valid){assert.equal(deal.document_archive.issued_at,'2026-10-31T08:09:10Z');assert.equal(h.calls.requests.at(-1).url,'https://api.test/api/deals/my');}
 }
});

test('late archive metadata cannot repopulate a later login or overwrite its deal fields',async t=>{
 let finish;const h=setup(t,{handler:()=>reply({},200,'application/pdf'),metadataHandler:()=>new Promise(resolve=>{finish=resolve;})});
 const pending=h.w.downloadDealAct(31);await tick();assert.ok(finish);h.w.token='new-session';h.w.user={userId:99};h.w._deals=[{id:31,route:'new account'}];
 finish(reply({deals:[{id:31,route:'stale route',document_archive:{issued:true,issued_at:'2026-10-31T08:09:10Z'}}]}));await pending;assert.equal(h.w._deals[0].document_archive,undefined);assert.equal(h.w._deals[0].route,'new account');
});

test('existing server issue time survives another successful archived PDF download',async t=>{
 const h=setup(t,{handler:()=>reply({},200,'application/pdf')}),stamp='2026-10-31T08:09:10Z';
 h.w._deals[0].document_archive={issued:true,issued_at:stamp};await h.w.downloadDealAct(31);
 assert.equal(h.w._deals[0].document_archive.issued_at,stamp);
});

test('damaged archived file prompts support instead of issuing a replacement or exposing payload',async t=>{
 for(const language of['ru','ge']){const h=setup(t,{language,handler:()=>reply({detail:{code:'document_archive_unavailable',secret_payload:'never show'}},500)});
  assert.equal(await h.w.downloadDealAct(31),false);assert.equal(h.calls.download.length,0);
  assert.equal(h.calls.requests.length,1);assert.match(h.calls.warnings[0],language==='ge'?/მხარდაჭერას/:/поддержку/);
  assert.ok(!h.calls.warnings[0].includes('never show'));
 }
});
test('all production frontend PDF entrypoints delegate without token anchors; fields remain outside registration',()=>{
 assert.ok(!main.includes('act.pdf?token='));
 assert.equal((main.match(/downloadDealAct\(/g)||[]).length>=3,true);
 assert.match(main,/downloadPDF\(deal\.id,deal\.deal_number\|\|'deal',this\)/);
 assert.ok(html.indexOf('id="sLegalNameKa"')>html.indexOf('id="settingsOverlay"'));
 assert.match(html,/api\.js\?v=20270102-session"/);
 assert.match(html,/main\.js\?v=20270102-session"/);
 assert.match(html,/styles\.css\?v=20270101-reputation"/);
 assert.ok(html.indexOf('id="documentRequisitesNotice"')<html.indexOf('</body>'));
});

// Notification preferences share the authenticated profile GET/PUT and session guards.
const prefs={new_responses:true,routes:false,status:true};
test('notification form loads preferences and saves only edits',async t=>{
  const h=setup(t,{profile:{notification_preferences:prefs}});
  await h.open();
  assert.equal(h.field('pref_routes').disabled,false);
  assert.equal(h.field('pref_routes').checked,false);
  assert.equal(h.field('pref_status').checked,true);
  assert.equal(h.field('pref_rate_changes').disabled,true);
  assert.equal(h.field('pushToggleBtn'),null);
  h.field('pref_routes').click();
  await h.w.saveSettings();
  assert.deepEqual(h.calls.requests.at(-1).body.notification_preferences,{routes:true});
  assert.ok(h.calls.closed.includes('settingsOverlay'));
  assert.ok(h.calls.saved.every(x=>!('notification_preferences' in x)));
});
test('no preferences on older API does not reset server choices or block a profile edit',async t=>{
  const h=setup(t);
  await h.open();
  assert.ok(h.field('pref_status').disabled);
  await h.w.saveSettings();
  assert.equal(h.calls.requests.at(-1).body.notification_preferences,undefined);
  assert.ok(h.calls.closed.includes('settingsOverlay'));
});
for(const language of ['ru','ge']){
  test('no success when server drops notification changes '+language,async t=>{
    const h=setup(t,{language,handler:(_url,options)=>reply(options.method==='PUT'?
      {id:7,ok:true}:{id:7,notification_preferences:prefs})});
    await h.open();
    h.field('pref_new_responses').click();
    await h.w.saveSettings();
    assert.equal(h.calls.closed.includes('settingsOverlay'),false);
    assert.match(h.calls.warnings.at(-1),language==='ge'?/შეტყობინებების/:/уведомлений/);
  });
}
test('switching accounts resets controls and ignores late responses',async t=>{
  let finish;
  const h=setup(t,{handler:(_url,_options,i)=>i===1?reply({id:7,notification_preferences:prefs}):
    i===2?new Promise(resolve=>{finish=resolve;}):
      reply({id:8,notification_preferences:{...prefs,status:false,routes:true}})});
  await h.open();
  h.w.openSettings();
  assert.ok(h.field('pref_status').disabled&&!h.field('pref_status').checked);
  const pending=h.w.openSettings.documentRequisitesReady;
  h.w.user={userId:8,name:'Fixture B',role:'shipper'};
  h.w.currentUserId=8;
  h.w.token='fixture-b';
  await h.open();
  finish(reply({id:7,notification_preferences:prefs}));
  await pending;
  assert.ok(!h.field('pref_status').checked&&h.field('pref_routes').checked);
});
test('reversing a change during save keeps the new edit pending',async t=>{
  let finish;
  const h=setup(t,{handler:(_url,_options,i)=>i===1?reply({id:7,notification_preferences:prefs}):
    i===2?new Promise(resolve=>{finish=resolve;}):reply({id:7,ok:true,notification_preferences:prefs})});
  await h.open();
  h.field('pref_routes').click();
  const pending=h.w.saveSettings();
  h.field('pref_routes').click();
  finish(reply({id:7,ok:true,notification_preferences:{...prefs,routes:true}}));
  await pending;
  assert.equal(h.calls.closed.includes('settingsOverlay'),false);
  await h.w.saveSettings();
  assert.deepEqual(h.calls.requests.at(-1).body.notification_preferences,{routes:false});
});
