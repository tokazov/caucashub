/* Explicit marketplace intent and persisted business roles; loopback fixture only. */
const siteHeader = require('./header_steps.cjs');
const openCabinetTab = require('./cabinet_steps.cjs');
const {openResponse} = require('./response_steps.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const PORT=process.env.CARRIER_BROWSER_PORT||'8765';
assert.match(PORT,/^\d+$/);assert.ok(Number(PORT)>=1024&&Number(PORT)<=65535);
const BASE='http://127.0.0.1:'+Number(PORT);
const ROOT=path.resolve(process.env.CARRIER_PROFILE_REPO_ROOT||path.join(__dirname,'../..'));
const {chromium}=require(require.resolve('playwright',{paths:[ROOT,__dirname]}));
const ARTIFACTS=path.resolve(process.env.CARRIER_ROLE_ARTIFACTS||path.join(ROOT,'artifacts/transport-roles'));
const PASSWORD='Synthetic-Marketplace-Role-2030!';
const result={syntheticOnly:true,productionApiAttempts:0,blockedHosts:[],checks:[]};
fs.mkdirSync(ARTIFACTS,{recursive:true});
async function api(endpoint,{method='GET',body,token,status=200}={}){
 assert.ok(endpoint.startsWith('/api/')||endpoint.startsWith('/__test__/'));
 const r=await fetch(BASE+endpoint,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
 assert.equal(r.headers.get('x-carrier-test-only'),'1','Disposable fixture marker is required');
 const data=await r.json();assert.equal(r.status,status,endpoint+': '+JSON.stringify(data));return data;
}
async function account(label,role,suffix){
 const email='roles.'+label+'.'+randomUUID()+'@example.test';
 const registered=await api('/api/auth/register',{method:'POST',body:{email,password:PASSWORD,company_name:'Role '+label,phone:'+9955557070'+suffix,role,inn:'404123456',city:'Тбилиси',truck_type:'gazel',tonnage:3.5}});assert.equal(registered.role,role,'Registration must return the canonical role');
 const login=await api('/api/auth/login',{method:'POST',body:{email,password:PASSWORD}});
 assert.ok(login.token);assert.equal(login.role,role);return {email,token:login.token,id:login.user_id};
}
async function login(page,person){
 await page.goto(BASE+'/',{waitUntil:'domcontentloaded'});await siteHeader.language(page, 'ru');
 await siteHeader.login(page);await page.locator('#loginEmail').fill(person.email);await page.locator('#loginPass').fill(PASSWORD);
 await page.locator('#formLogin button[onclick="doLogin()"]').click();await page.locator('#authOverlay').waitFor({state:'hidden'});
}
async function transport(page,mobile){
 await page.locator((mobile?'.bitem':'.nav-tab')+'[onclick*="showSection(\'trucks\'"]').first().click();
 await page.locator('#transportList .transport-card').first().waitFor({state:'visible'});
}
async function openOffer(page,id){await page.locator('#transportList .transport-card[data-offer-id="'+id+'"]:visible').first().click();await page.locator('#transportDetailsOverlay').waitFor({state:'visible'});}
async function saveRole(page,role){
 await page.locator('#settingsOverlay [data-settings-nav="profile"]').click();
 await page.locator('#sName').waitFor({state:'visible'});
 assert.equal(await page.locator('#settingsOverlay input[name="accountRole"]:checked').inputValue(),await page.locator('#sRole').inputValue());
 const radio='#settingsOverlay input[name="accountRole"][value="'+role+'"]';
 await page.locator('#settingsOverlay label:has(input[name="accountRole"][value="'+role+'"])').click();
 assert.equal(await page.locator(radio).isChecked(),true);
 assert.equal(await page.locator('#sRole').inputValue(),role);
 const pending=page.waitForResponse(r=>r.url().split('?')[0]===BASE+'/api/users/me'&&r.request().method()==='PUT');
 await page.locator('#saveSettingsBtn').click();const response=await pending;assert.equal(response.status(),200);
 assert.equal(response.request().postDataJSON().role,role);assert.equal((await response.json()).role,role);
 await page.locator('#settingsOverlay').waitFor({state:'hidden'});
}
(async()=>{
 let browser;const contexts=[];
 try{
  const ready=await api('/__test__/ready');assert.equal(ready.ready,true);assert.equal(ready.isolated_sqlite,true);assert.equal(ready.notification_test,true);assert.equal(ready.actual_message_routers,true);assert.equal(ready.origin,BASE);
  const owner=await account('Owner','carrier','01'),actor=await account('Driver','carrier','02'),shipper=await account('Sender','shipper','03');
  const date=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const offer=(await api('/api/transport/',{method:'POST',token:owner.token,status:201,body:{from_city:'Тбилиси',to_city:'Батуми',truck_type:'gazel',capacity_kg:3500,available_from:date,price:900}})).offer;
  const denied=await api('/api/transport/'+offer.id+'/request',{method:'POST',token:actor.token,status:403,body:{cargo_description:'Valid synthetic cargo',weight_kg:200}});
  assert.equal(denied.detail.code,'shipper_role_required');assert.equal((await api('/api/transport-requests/my',{token:actor.token})).requests.length,0);
  browser=await chromium.launch({headless:true});
  async function view(mobile){
   const context=await browser.newContext({viewport:mobile?{width:394,height:760}:{width:1440,height:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});contexts.push(context);
   await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===BASE||['data:','blob:','about:'].includes(u.protocol))return route.continue();if(u.hostname==='api-production-f3ea.up.railway.app')result.productionApiAttempts++;if(!result.blockedHosts.includes(u.hostname))result.blockedHosts.push(u.hostname);return route.abort();});
   const page=await context.newPage();page.setDefaultTimeout(20000);await page.addLocatorHandler(page.locator('#pwaInstallBanner'),async()=>page.locator('#pwaInstallClose').click());return page;
  }
  const mobile=await view(true);let requestPosts=0;
  mobile.on('request',r=>{if(r.method()==='POST'&&r.url().split('?')[0]===BASE+'/api/transport/'+offer.id+'/request')requestPosts++;});
  await login(mobile,actor);await siteHeader.language(mobile, 'ge');await transport(mobile,true);await openOffer(mobile,offer.id);
  await mobile.locator('#transportDetailsOverlay').waitFor({state:'visible'});assert.equal(requestPosts,0);assert.equal(await mobile.locator('#transportRequestOverlay').isVisible(),false);
  await mobile.locator('#transportDetailsOverlay [data-marketplace-action="find-load"]').click();await mobile.locator('#sec-loads.active').waitFor({state:'visible'});
  assert.equal(requestPosts,0);assert.equal((await api('/api/users/me',{token:actor.token})).role,'carrier');
  result.checks.push('carrier-request-blocked-by-server-and-mobile-intent-routes-to-loads-without-post-or-role-change');
  await transport(mobile,true);await openOffer(mobile,offer.id);await mobile.locator('#transportDetailsClose').click();await siteHeader.click(mobile, '#userAvatar');await mobile.locator('#profileOverlay [onclick="openSettings()"]').click();
  await mobile.locator('#settingsOverlay').waitFor({state:'visible'});assert.equal(await mobile.locator('#sRole').inputValue(),'carrier','Opening settings must not silently select both');
  await saveRole(mobile,'both');assert.equal((await api('/api/users/me',{token:actor.token})).role,'both');
  await mobile.reload({waitUntil:'domcontentloaded'});await transport(mobile,true);await mobile.locator('#marketplaceTaskBar [data-marketplace-mode="shipper"]').click();await openOffer(mobile,offer.id);await mobile.locator('#transportDetailsOverlay [data-marketplace-action="request-transport"]').click();await mobile.locator('#transportRequestOverlay').waitFor({state:'visible'});
  assert.equal(await mobile.locator('#roleIntentOverlay').isVisible(),false);
  const labels=await mobile.locator('#transportRequestOverlay label,#transportRequestTitle').allTextContents();assert.ok(labels.length>=3);assert.equal(labels.some(s=>/[А-Яа-яЁё]/.test(s)),false,'GE labels must be translated');
  await mobile.locator('#transportRequestOverlay button[onclick="submitTransportRequest()"]').click();assert.equal(requestPosts,0,'Missing cargo must not send a request');
  await mobile.locator('#trDesc').fill('Ford Transit — საჭიროა ავტომობილის გადაზიდვა');await mobile.locator('#trWeightUnit').selectOption('t');await mobile.locator('#trWeight').fill('4');
  await mobile.locator('#transportRequestOverlay button[onclick="submitTransportRequest()"]').click();assert.equal(requestPosts,0,'4t exceeds 3500kg and must not be posted');
  await mobile.locator('#trWeight').fill('2');assert.equal(await mobile.locator('#trError').isVisible(),false,'Editing the invalid weight must clear its stale error');
  const created=mobile.waitForResponse(r=>r.url().split('?')[0]===BASE+'/api/transport/'+offer.id+'/request'&&r.request().method()==='POST');
  await mobile.locator('#transportRequestOverlay button[onclick="submitTransportRequest()"]').click();const response=await created;assert.equal(response.status(),201);assert.equal(response.request().postDataJSON().weight_kg,2000);
  const request=(await response.json()).request;assert.equal(request.weight_kg,2000);assert.match(request.cargo_description,/Ford Transit/);assert.equal(requestPosts,1);await mobile.locator('#transportRequestOverlay').waitFor({state:'hidden'});
  result.checks.push('explicit-both-role-persists-after-reload; ge-required-cargo-and-tonne-validation; vehicle-can-be-cargo');
  await mobile.screenshot({path:path.join(ARTIFACTS,'mobile-ge-request-sent.jpg'),type:'jpeg'});
  // A deliberate later role change must not erase or hide an existing request.
  await api('/api/users/me',{method:'PUT',token:actor.token,body:{role:'carrier'}});
  await mobile.reload({waitUntil:'domcontentloaded'});await mobile.locator('.bitem[onclick*="showSection(\'orders\'"]').first().click();
  await openCabinetTab(mobile,'responses');
  const sentOffer=await openResponse(mobile,'q',request.id);
  await sentOffer.locator('[data-platform-chat-source="transport_request_id"][data-platform-chat-id="'+request.id+'"]').waitFor({state:'visible'});
  assert.ok((await api('/api/transport-requests/my',{token:actor.token})).requests.some(r=>r.id===request.id));
  result.checks.push('existing-outgoing-request-and-chat-entry-remain-visible-after-role-change');
  const desktop=await view(false);await login(desktop,shipper);await transport(desktop,false);await desktop.locator('#btnOfferTransport').click();await desktop.locator('#roleIntentOverlay').waitFor({state:'visible'});
  assert.equal(await desktop.locator('#postTransportOverlay').isVisible(),false);await desktop.locator('#roleIntentOverlay [data-role-intent-action="find-transport"]').waitFor({state:'visible'});
  result.checks.push('shipper-offer-publishing-is-directed-to-transport-search-or-explicit-role-settings');
  await desktop.screenshot({path:path.join(ARTIFACTS,'desktop-ru-role-intent.jpg'),type:'jpeg'});
  const final=await api('/__test__/notification-state',{token:owner.token});assert.equal(final.unexpected_provider_requests,0);assert.equal(result.productionApiAttempts,0);result.passed=true;
 }catch(error){result.passed=false;result.error=String(error?.stack||error);throw error;}
 finally{for(const c of contexts)await c.close();if(browser)await browser.close();fs.writeFileSync(path.join(ARTIFACTS,'result.json'),JSON.stringify(result,null,2));}
})().catch(error=>{console.error(error);process.exitCode=1;});
