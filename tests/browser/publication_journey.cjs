/* Separate localhost-only trade journey. Not part of the carrier-profile release job.
 * Run after a checkout includes tests/browser/carrier_profile_server.py:
 * CARRIER_PROFILE_REPO_ROOT=/path/to/checkout node publication_journey.cjs --spawn-server
 * --audit-contacts records the known UI gap without claiming contacts passed.
 */
const siteHeader = require('./header_steps.cjs');
const {backToDeals, openDeal} = require('./deal_steps.cjs');
const openCabinetTab = require('./cabinet_steps.cjs');
const {openLoad, openTransport} = openCabinetTab;
const {backToResponses, openResponse, reviewAcceptance} = require('./response_steps.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const PORT=process.env.CARRIER_BROWSER_PORT||'8765';
if(!/^\d+$/.test(PORT)||Number(PORT)<1024||Number(PORT)>65535)throw Error('Local fixture port must be between1024 and65535');
const BASE=new URL('http://127.0.0.1:'+Number(PORT));
const ROOT=path.resolve(process.env.CARRIER_PROFILE_REPO_ROOT||path.join(__dirname,'../..'));
const {chromium}=require(require.resolve('playwright',{paths:[ROOT,__dirname]}));
const ARTIFACTS=path.resolve(process.env.CARRIER_PUBLICATION_ARTIFACTS||path.join(ROOT,'artifacts/publication-journey'));
const auditContacts=process.argv.includes('--audit-contacts');
const completionEnabled=process.env.CARRIER_BROWSER_COMPLETION==='1';
const notificationsEnabled=process.env.CARRIER_BROWSER_NOTIFICATIONS==='1';
const pilotEnabled=process.env.CARRIER_BROWSER_PILOT==='1';
const notificationSteps=notificationsEnabled?require('./notification_steps.cjs'):null;
const TEST_PASSWORD='PublicationBrowser39!';
if(notificationsEnabled&&!completionEnabled)throw Error('Notification browser mode requires full completion');
const results=[],diagnostics={productionApiAttempts:0,blockedHosts:[],pages:[],mutations:[],pilotSearchResults:[]};
const blocked=new Set();
let browser,server,serverError;
fs.mkdirSync(ARTIFACTS,{recursive:true});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function ready(){
 const deadline=Date.now()+60000;
 while(Date.now()<deadline){
  if(serverError)throw serverError;
  if(server&&server.exitCode!==null)throw Error('Local publication fixture exited');
  try{
   const r=await fetch(new URL('/__test__/ready',BASE),{signal:AbortSignal.timeout(1000)});
   const data=await r.json();
   assert.equal(r.headers.get('x-carrier-test-only'),'1');
   assert.equal(data.test_only,true);assert.equal(data.isolated_sqlite,true);
   assert.equal(data.actual_profile_routers,true);if(notificationsEnabled)assert.equal(data.notification_test,true);assert.equal(data.origin,BASE.origin);assert.equal(data.ready,true);
   if(pilotEnabled){assert.equal(data.pilot_test,true);assert.equal(data.actual_city_stats_routers,true);}
   const spec=await(await fetch(new URL('/openapi.json',BASE))).json();
   for(const endpoint of ['/api/loads/','/api/transport/','/api/responses/load/{load_id}','/api/transport-requests/{req_id}/accept'])
    assert.ok(spec.paths[endpoint]?.post,'Opt-in real trade router required: '+endpoint);
   if(pilotEnabled){
    for(const endpoint of ['/api/cities/','/api/cities/search','/api/stats/counters'])
     assert.ok(spec.paths[endpoint]?.get,'Pilot actual router required: '+endpoint);
   }
   diagnostics.fixture=data;
   return;
  }catch{await delay(250);}
 }
 throw Error('No verified isolated publication fixture with real trade routers');
}
async function clickRequest(page,selector,endpoint,method,status){
 const pending=page.waitForResponse(r=>r.url().split('?')[0]===new URL(endpoint,BASE).href&&r.request().method()===method);
 await page.locator(selector).click();
 const r=await pending,data=await r.json();
 assert.equal(r.status(),status,endpoint+': '+JSON.stringify(data));
 assert.equal(r.headers()['x-carrier-test-only'],'1');
 return data;
}
async function readApi(page,endpoint){
 const r=await page.evaluate(async({origin,endpoint})=>{
  const response=await fetch(origin+endpoint,{headers:{Authorization:'Bearer '+localStorage.getItem('ch_token')}});
  return{status:response.status,marker:response.headers.get('x-carrier-test-only'),data:await response.json()};
 },{origin:BASE.origin,endpoint});
 assert.equal(r.status,200,endpoint);assert.equal(r.marker,'1');return r.data;
}
async function register(page,role,label,number){
 await page.goto(BASE.href,{waitUntil:'domcontentloaded'});
 await siteHeader.register(page);
 if(role!=='carrier')await page.locator('#rtCargoOwner').click();
 await page.locator(role==='carrier'?'#rtCarrier':'#rtShipperCo').click();
 const email='journey.'+label+'.'+Date.now()+'@example.test';
 await page.locator('#regName').fill('Isolated '+label);
 await page.locator('#regPhone').fill('+9955999200'+String(number).padStart(2,'0'));
 await page.locator('#regEmail').fill(email);
 await page.locator('#regInn').fill('404123456');
 await page.locator('#regOrgType').selectOption('ООО');
 await page.locator('#regCity').fill('Тбилиси');
 if(role==='carrier'){
  await page.locator('#regTruckType').selectOption('tent');
  await page.locator('#regTonnage').fill('10');
 }
 await page.locator('#regPass').fill(TEST_PASSWORD);
 assert.equal(new URL(page.url()).origin,BASE.origin);
 await page.locator('#regAgree').check();
 const data=await clickRequest(page,'#formRegister button[onclick="doRegister()"]','/api/auth/register','POST',200);
 assert.equal(data.role,role,'Registration response must return the canonical business role');
 await page.locator('#authOverlay').waitFor({state:'hidden'});
 const profile=await readApi(page,'/api/users/me');
 assert.equal(profile.id,data.user_id);
 assert.equal(profile.role,role,'Registration must store the intended single business role');
 // The first publication must work immediately after registration, without reload.
 await page.waitForFunction(expected=>JSON.parse(localStorage.getItem('ch_user')||'{}').role===expected,profile.role);
 const account={...profile,email};
 if(notificationsEnabled)await notificationSteps.linkChannels(page,account);
 return account;
}
async function tab(page,configuration,name){
 if(configuration.mobile){await backToDeals(page);await backToResponses(page);}
 const selector=(configuration.mobile?'.bitem':'.nav-tab')+'[onclick*="showSection(\''+name+'\'"]';
 await page.locator(selector).first().click();
 await page.locator('#sec-'+(name==='orders'?'orders':name)+'.active').waitFor({state:'visible'});
}
async function cabinetTab(page,configuration,name){
 await tab(page,configuration,'orders');
 await openCabinetTab(page,name);
 await page.locator('#cabTab-'+name).waitFor({state:'visible'});
}
function day(offset){
 const d=new Date(Date.now()+offset*86400000);
 return d.toISOString().slice(0,10);
}
async function publishLoad(page,configuration,label){
 const button=configuration.mobile?'.bitem-post':'.load-post-btn';
 await page.locator(button).click();
 await page.locator('#postOverlay').waitFor({state:'visible'});
 await page.locator('#pFromAddr').fill('Тбилиси');
 await page.locator('#pToAddr').fill('Батуми');
 await page.locator('#pWeight').fill('3000');
 await page.locator('#pPrice').fill('500');
 await page.locator('#pTruck').selectOption('tent');
 await page.locator('#pDate').fill(day(1));
 await page.locator('#pDate2').fill(day(3));
 await page.locator('#pDesc').fill(label);
 const load=await clickRequest(page,'#postOverlay .btn-primary','/api/loads/','POST',200);
 assert.ok(load.id);
 await page.locator('#postSuccess').waitFor({state:'visible'});
 await page.locator('#postOverlay').waitFor({state:'hidden'});
 const mine=await readApi(page,'/api/loads/my/loads');
 assert.ok(mine.loads.some(row=>row.id===load.id));
 return load;
}
async function searchByTruckType(page,configuration,kind,truckType){
 const transport=kind==='transport';
 const field=page.locator(transport?'#tFilterType':'#fType');
 const edit=page.locator(transport?'#transportSearchEdit':'#loadSearchEdit');
 if(configuration.mobile){
  const prefix=transport?'#transport':'#load';
  await page.locator(prefix+'FiltersOpen').click();
  await page.locator(prefix+'FiltersType').selectOption(truckType);
  await page.locator(prefix+'FiltersApply').click();
  await edit.waitFor({state:'visible'});
  assert.equal(await field.inputValue(),truckType,'Applying mobile filters must commit the selected truck type');
  await edit.click();
 }else{
  await field.selectOption(truckType);
 }
 await page.locator(transport?'#btnFindTransport':'#loadSearchBtn').click();
 if(configuration.mobile)await edit.waitFor({state:'visible'});
 assert.equal(await field.inputValue(),truckType,'Resubmitting a route must retain its truck type');
}
async function searchLoadAndRespond(page,configuration,load,label){
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('#userAvatar').waitFor({state:'visible'});
 if(pilotEnabled){
  diagnostics.pilotSearchResults.push({viewport:configuration.name,kind:'loads',
   aliases:await require('./pilot_search_steps.cjs').searchAliases(page,{kind:'loads',id:load.id})});
  if(configuration.mobile)await page.locator('#loadSearchEdit').click();
 }
 await page.locator('#fFrom').click();
 await page.locator('#fFrom').fill('თბილისი');
 await page.locator('#fTo').click();
 await page.locator('#fTo').fill('Батуми');
 await searchByTruckType(page,configuration,'loads','tent');
 const card=page.locator('#cargoList .card-load').first();
 await card.waitFor({state:'visible'});await card.locator(configuration.mobile?'.card-route-new':'.route').click();
 await page.locator('#cargoOverlay').waitFor({state:'visible'});
 await page.locator('#mDesc').filter({hasText:label}).waitFor({state:'visible'});
 assert.equal(await page.locator('#mDesc').textContent(),label);
 assert.equal(await page.locator('#mOwnerContacts a[href^="tel:"]:visible').count(),0);
 await page.locator('#respondPrice').fill('500');
 const response=await clickRequest(page,'#btnRespond','/api/responses/load/'+load.id,'POST',200);
 assert.ok(response.response_id);
 await page.locator('#respondSuccess').waitFor({state:'visible'});
 await page.locator('#cargoOverlay button.close-btn').click();
 return response;
}
async function dealContactCheck(page,configuration,dealId,counterparty){
 await cabinetTab(page,configuration,'deals');
 const data=await readApi(page,'/api/deals/my');
 const deal=data.deals.find(row=>row.id===dealId);assert.ok(deal,'Accepted deal must exist');
 assert.equal(deal.load_from,'Тбилиси');assert.equal(deal.load_to,'Батуми');assert.equal(deal.load_kg,3000);
 const card=await openDeal(page,deal.id,deal.deal_number);
 const wantedPhone='tel:'+String(counterparty.phone).replace(/[^\d+]/g,'');
 const phones=await card.locator('a[href^="tel:"]').evaluateAll(nodes=>nodes.map(n=>({href:n.getAttribute('href'),visible:!!n.getClientRects().length})));
 const emails=await card.locator('a[href^="mailto:"]').evaluateAll(nodes=>nodes.map(n=>({href:n.getAttribute('href'),visible:!!n.getClientRects().length})));
 const phoneVisible=phones.some(link=>link.visible&&link.href===wantedPhone);
 const emailVisible=emails.some(link=>link.visible&&decodeURIComponent(link.href.slice(7))===counterparty.email);
 if(!auditContacts){assert.ok(phoneVisible,'Accepted deal must show counterparty phone');assert.ok(emailVisible,'Accepted deal must show counterparty email');}
 return{phoneVisible,emailVisible,dealId,source:deal.deal_source};
}
async function cargoPath(shipper,carrier,configuration,accounts,label){
 const load=await publishLoad(shipper,configuration,label);
 const response=await searchLoadAndRespond(carrier,configuration,load,label);
 if(notificationsEnabled)await notificationSteps.afterRequest({owner:shipper,actor:carrier,source:'cargo',requestId:response.response_id,accounts,ownerRole:'shipper',actorRole:'carrier'});
 await cabinetTab(shipper,configuration,'inbox');
 const incoming=await openResponse(shipper,'l',response.response_id,load.id);
 await incoming.locator('[data-cr-accept]').waitFor({state:'visible'});
 assert.equal(await incoming.locator('a[href^="tel:"],a[href^="mailto:"]').count(),0);
 await cabinetTab(carrier,configuration,'responses');
 const sent=await openResponse(carrier,'r',response.response_id);
 await sent.locator('[data-cr-withdraw]').waitFor({state:'visible'});
 assert.equal(await sent.locator('a[href^="tel:"],a[href^="mailto:"]').count(),0);
 await cabinetTab(shipper,configuration,'loads');
 const card=await openLoad(shipper,load.id);
 await card.locator('[data-ml="bids"]').waitFor({state:'visible'});
 assert.equal(await card.locator('a[href^="tel:"],a[href^="mailto:"]').count(),0,'No contacts before acceptance');
 await card.locator('[data-ml="bids"]').click();
 // Enter the correct incoming offer directly, without selecting another row.
 await incoming.locator('[data-cr-accept]').waitFor({state:'visible'});
 assert.equal(await incoming.locator('a[href^="tel:"],a[href^="mailto:"]').count(),0);
 const acceptPath='/api/responses/accept/'+response.response_id;
 const attempts=()=>diagnostics.mutations.filter(item=>item.method==='POST'&&item.path===acceptPath).length;
 const before=attempts();
 await reviewAcceptance(shipper,incoming,response.response_id);
 assert.equal(attempts(),before,'Previewing a cargo offer must not accept it');
 const accepted=await clickRequest(shipper,'#crConfirm [data-cr-approve]',acceptPath,'POST',200);
 assert.equal(attempts(),before+1,'One confirmation must accept the selected offer once');
 assert.ok(accepted.deal_id);
 if(notificationsEnabled)await notificationSteps.afterAccept({shipper,carrier,source:'cargo',dealId:accepted.deal_id,accounts});
 // Acceptance navigates asynchronously. Verify the same deal opens from My Loads.
 const deal=shipper.locator('#myDealsList .cd-detail[data-deal-id="'+accepted.deal_id+'"]');
 await deal.waitFor({state:'visible'});
 await cabinetTab(shipper,configuration,'loads');
 const booked=await openLoad(shipper,load.id);
 await booked.locator('[data-ml="deal"]').waitFor({state:'visible'});
 assert.equal(await booked.locator('[data-ml="edit"],[data-ml="remove"],[data-ml="renew"]').count(),0);
 const phone='tel:'+String(accounts.carrier.phone).replace(/[^+\d]/g,'');
 await booked.locator('[data-ml="bids"]').click();
 await incoming.locator('a[href="'+phone+'"]').waitFor({state:'visible'});
 await cabinetTab(shipper,configuration,'loads');
 const linked=await openLoad(shipper,load.id);
 await linked.locator('[data-ml="deal"]').click();
 await deal.waitFor({state:'visible'});
 await deal.locator('a[href="'+phone+'"]').first().waitFor({state:'visible'});
 const contacts=[
  await dealContactCheck(shipper,configuration,accepted.deal_id,accounts.carrier),
  await dealContactCheck(carrier,configuration,accepted.deal_id,accounts.shipper)
 ];
 assert.ok(contacts.every(result=>result.source==='cargo'));
 return{loadId:load.id,responseId:response.response_id,contacts};
}
async function transportPath(shipper,carrier,configuration,accounts,label){
 await tab(carrier,configuration,'trucks');
 await carrier.locator('#btnOfferTransport').click();
 await carrier.locator('#postTransportOverlay').waitFor({state:'visible'});
 for(const[id,value]of Object.entries({ptFrom:'Тбилиси',ptTo:'Батуми',ptCapacity:'10000',ptDateFrom:day(1),ptPrice:'500',ptNotes:label}))
  await carrier.locator('#'+id).fill(value);
 await carrier.locator('#ptTruckType').selectOption('tent');
 const created=await clickRequest(carrier,'#postTransportOverlay .btn-primary','/api/transport/','POST',201);
 assert.ok(created.offer?.id);
 await carrier.locator('#postTransportOverlay').waitFor({state:'hidden'});
 await tab(shipper,configuration,'trucks');
 await shipper.locator('#tFilterFrom').fill('Тбилиси');
 await shipper.locator('#tFilterTo').fill('Батуми');
 await searchByTruckType(shipper,configuration,'transport','tent');
 const card=shipper.locator('#transportList .transport-card:visible, #transportList .tr-row:visible, #transportList .tr-card:visible')
  .filter({hasText:accounts.carrier.company_name}).first();
 await card.waitFor({state:'visible'});
 if(pilotEnabled)diagnostics.pilotSearchResults.push({viewport:configuration.name,kind:'transport',
  aliases:await require('./pilot_search_steps.cjs').searchAliases(shipper,{kind:'transport',label:accounts.carrier.company_name})});
 await card.click();
 await shipper.locator('#transportDetailsOverlay').waitFor({state:'visible'});
 await shipper.locator('#transportDetailsOverlay [data-marketplace-action="request-transport"]').click();
 await shipper.locator('#transportRequestOverlay').waitFor({state:'visible'});
 await shipper.locator('#trDesc').fill(label+' cargo');
 await shipper.locator('#trWeight').fill('3000');
 await shipper.locator('#trMsg').fill('Disposable UI request');
 const requested=await clickRequest(shipper,'#transportRequestOverlay .btn-primary','/api/transport/'+created.offer.id+'/request','POST',201);
 await shipper.locator('#transportRequestOverlay').waitFor({state:'hidden'});
 if(notificationsEnabled)await notificationSteps.afterRequest({owner:carrier,actor:shipper,source:'transport',requestId:requested.request.id,accounts,ownerRole:'carrier',actorRole:'shipper'});
 await cabinetTab(carrier,configuration,'inbox');
 const incoming=await openResponse(carrier,'t',requested.request.id,created.offer.id);
 assert.ok((await incoming.innerText()).includes(label+' cargo'));
 assert.equal(await incoming.locator('a[href^="tel:"],a[href^="mailto:"]').count(),0);
 const acceptPath='/api/transport-requests/'+requested.request.id+'/accept';
 const attempts=()=>diagnostics.mutations.filter(item=>item.method==='POST'&&item.path===acceptPath).length;
 const before=attempts();
 await cabinetTab(carrier,configuration,'my-transport');
 const offer=await openTransport(carrier,created.offer.id);
 await offer.locator('[data-mt="requests"]').click();
 const requests=carrier.locator('#myTransportDialog');
 await requests.waitFor({state:'visible'});
 const requestText=await requests.innerText();
 assert.ok(requestText.includes(label+' cargo'));
 assert.equal(requestText.includes(accounts.shipper.phone),false);
 assert.equal(requestText.includes(accounts.shipper.email),false);
 assert.equal(await requests.locator('a[href^="tel:"],a[href^="mailto:"]').count(),0);
 await requests.locator('[data-mt="review"][data-key="'+requested.request.id+'"]').click();
 // The same request must open without a second selection or implicit acceptance.
 await requests.waitFor({state:'hidden'});
 await carrier.locator('#crPanel [data-cr-all-requests]').waitFor({state:'attached'});
 await incoming.locator('[data-cr-accept]').waitFor({state:'visible'});
 assert.equal(await incoming.locator('a[href^="tel:"],a[href^="mailto:"]').count(),0);
 assert.equal(attempts(),before,'Opening a transport request must not submit it');
 const dialog=await reviewAcceptance(carrier,incoming,requested.request.id);
 assert.match(await dialog.innerText(),/Тбилиси.*Батуми/s);
 await carrier.keyboard.press('Escape');
 await dialog.waitFor({state:'hidden'});
 assert.equal(attempts(),before,'Cancel must not submit a request');
 await reviewAcceptance(carrier,incoming,requested.request.id);
 const accepted=await clickRequest(carrier,'#crConfirm [data-cr-approve]',acceptPath,'POST',200);
 assert.equal(attempts(),before+1,'Confirmation must submit exactly once');
 assert.ok(accepted.deal_id);
 if(notificationsEnabled)await notificationSteps.afterAccept({shipper,carrier,source:'transport',dealId:accepted.deal_id,accounts});
 await incoming.locator('a[href^="tel:"]').waitFor({state:'visible'});
 await cabinetTab(carrier,configuration,'my-transport');
 const booked=await openTransport(carrier,created.offer.id);
 await booked.locator('[data-mt="deal"]').waitFor({state:'visible'});
 assert.equal(await booked.locator('[data-mt="edit"],[data-mt="bump"],[data-mt="renew"],[data-mt="remove"]').count(),0);
 await booked.locator('[data-mt="deal"]').click();
 const linked=carrier.locator('#myDealsList .cd-detail[data-deal-id="'+accepted.deal_id+'"]');
 await linked.waitFor({state:'visible'});
 const phone='tel:'+String(accounts.shipper.phone).replace(/[^+\d]/g,'');
 await linked.locator('a[href="'+phone+'"]').first().waitFor({state:'visible'});
 const contacts=[
  await dealContactCheck(shipper,configuration,accepted.deal_id,accounts.carrier),
  await dealContactCheck(carrier,configuration,accepted.deal_id,accounts.shipper)
 ];
 assert.ok(contacts.every(result=>result.source==='transport'));
 return{offerId:created.offer.id,requestId:requested.request.id,contacts};
}
async function contextPage(configuration,role){
 const context=await browser.newContext({viewport:{width:configuration.width,height:configuration.height},isMobile:configuration.mobile,hasTouch:configuration.mobile,serviceWorkers:'block',locale:'ru-RU'});
 await context.addInitScript(()=>{localStorage.setItem('ch_lang','ru');localStorage.setItem('pwa_dismissed','1');});
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin===BASE.origin){
   if(!['GET','HEAD','OPTIONS'].includes(request.method()))diagnostics.mutations.push({method:request.method(),path:url.pathname});
   return route.continue();
  }
  blocked.add(url.hostname||url.protocol);
  if(url.hostname==='api-production-f3ea.up.railway.app')diagnostics.productionApiAttempts++;
  return route.abort('blockedbyclient');
 });
 const page=await context.newPage();page.setDefaultTimeout(15000);
 const log={viewport:configuration.name,role,pageErrors:[],dialogs:[]};diagnostics.pages.push(log);
 page.on('pageerror',error=>log.pageErrors.push(error.stack||error.message));
 page.on('dialog',async dialog=>{log.dialogs.push({type:dialog.type(),message:dialog.message()});await dialog.dismiss();});
 return{context,page,log};
}
async function run(configuration,index){
 const sh=await contextPage(configuration,'shipper'),ca=await contextPage(configuration,'carrier');
 // Encode timestamp digits as letters so public QA labels cannot resemble phones.
 const suffix=configuration.name+'.'+String(Date.now()).replace(/\d/g,d=>String.fromCharCode(97+Number(d)));
 try{
  const accounts={shipper:await register(sh.page,'shipper','shipper.'+suffix,index*2+1),carrier:await register(ca.page,'carrier','carrier.'+suffix,index*2+2)};
  const cargo=await cargoPath(sh.page,ca.page,configuration,accounts,'QA cargo '+suffix);
  const transport=await transportPath(sh.page,ca.page,configuration,accounts,'QA transport '+suffix);
  let completion=[];
  if(completionEnabled){
   const complete=require('./deal_completion_steps.cjs');
   for(const[source,journey,first]of[['cargo',cargo,'carrier'],['transport',transport,'shipper']]){
    completion.push(await complete({shipper:sh.page,carrier:ca.page,configuration,accounts,dealId:journey.contacts[0].dealId,source,first,readApi,cabinetTab,clickRequest,artifacts:ARTIFACTS}));
   }
  }
  let notifications=null;
  if(notificationsEnabled)notifications=await notificationSteps.finish({shipper:sh.page,carrier:ca.page,configuration,accounts,cargo,transport,password:TEST_PASSWORD,artifacts:ARTIFACTS,tab});
  for(const account of[sh,ca]){
   await account.page.screenshot({path:path.join(ARTIFACTS,configuration.name+'-'+account.log.role+'.png'),fullPage:true});
   assert.deepEqual(account.log.pageErrors,[]);assert.deepEqual(account.log.dialogs,[]);
  }
  const contactsComplete=[...cargo.contacts,...transport.contacts].every(result=>result.phoneVisible&&result.emailVisible);
  console.log(configuration.name+': cargo and transport publication, response, acceptance and both participants contacts '+(contactsComplete?'passed':'incomplete'));
  results.push({viewport:configuration.name,status:contactsComplete?'passed':'core-passed-contact-gap',contactsComplete,cargo,transport,completion,notifications});
 }catch(error){
  for(const account of[sh,ca])await account.page.screenshot({path:path.join(ARTIFACTS,configuration.name+'-'+account.log.role+'-failure.png'),fullPage:true}).catch(()=>{});
  results.push({viewport:configuration.name,status:'failed',error:error.message});throw error;
 }finally{await sh.context.close();await ca.context.close();}
}
(async()=>{
 try{
  if(process.argv.includes('--spawn-server')){
   const log=fs.createWriteStream(path.join(ARTIFACTS,'server.log'));
   server=spawn(process.env.PYTHON||'python',[path.join(ROOT,'tests/browser/carrier_profile_server.py')],{cwd:ROOT,env:{...process.env,PYTHONUNBUFFERED:'1',CARRIER_BROWSER_PORT:String(Number(PORT)),CARRIER_BROWSER_PUBLICATION:'1'},stdio:['ignore','pipe','pipe']});
   server.stdout.pipe(log,{end:false});server.stderr.pipe(log,{end:false});
   server.once('error',error=>{serverError=error;});server.once('close',()=>log.end());
  }
  await ready();
  const executablePath=process.env.CARRIER_BROWSER_CHROMIUM_EXECUTABLE_PATH||undefined;
  if(executablePath)assert.ok(path.isAbsolute(executablePath)&&fs.existsSync(executablePath),'Browser override must be an existing absolute executable path');
  browser=await chromium.launch({headless:true,executablePath,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
  for(const[index,configuration]of[{name:'desktop',width:1280,height:900,mobile:false},{name:'mobile',width:390,height:844,mobile:true}].entries()){
   try{await run(configuration,index);}catch(error){console.error(error.stack||error);process.exitCode=1;}
  }
  assert.equal(diagnostics.productionApiAttempts,0,'Temporary frontend must rewrite every production API origin');
 }catch(error){console.error(error.stack||error);process.exitCode=1;}
 finally{
  if(browser)await browser.close().catch(()=>{});
  if(server&&server.exitCode===null)server.kill('SIGTERM');
  diagnostics.blockedHosts=[...blocked].sort();
  fs.writeFileSync(path.join(ARTIFACTS,'results.json'),JSON.stringify({auditContacts,results,diagnostics},null,2));
 }
})();
