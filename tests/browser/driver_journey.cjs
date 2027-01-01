/* Driver intent, task selection and transport details on the disposable fixture. */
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
const ARTIFACTS=path.resolve(process.env.CARRIER_DRIVER_ARTIFACTS||path.join(ROOT,'artifacts/driver-journey'));
const PASSWORD='Synthetic-Driver-Journey-2030!';
let phoneSequence=0;
const syntheticPhone=()=>'+995555709'+String(++phoneSequence).padStart(3,'0');
const result={syntheticOnly:true,productionApiAttempts:0,blockedHosts:[],checks:[]};
fs.mkdirSync(ARTIFACTS,{recursive:true});
async function api(endpoint,{method='GET',body,token,status=200}={}){
 assert.ok(endpoint.startsWith('/api/')||endpoint.startsWith('/__test__/'));
 const r=await fetch(BASE+endpoint,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
 assert.equal(r.headers.get('x-carrier-test-only'),'1','Disposable fixture marker is mandatory');
 const data=await r.json();assert.equal(r.status,status,endpoint+': '+JSON.stringify(data));return data;
}
async function account(label,role){
 const email='driver.'+label+'.'+randomUUID()+'@example.test';
 const r=await api('/api/auth/register',{method:'POST',body:{email,password:PASSWORD,company_name:'Journey '+label,phone:syntheticPhone(),role,inn:'404123456',city:'Тбилиси',truck_type:'gazel',tonnage:3.5}});
 assert.equal(r.role,role);return {email,token:r.token,id:r.user_id};
}
async function section(page,mobile,name){
 await page.locator((mobile?'.bitem':'.nav-tab')+'[onclick*="showSection(\''+name+'\'"]').first().click();
 await page.locator('#sec-'+name+'.active').waitFor({state:'visible'});
}
async function login(page,person){
 await page.goto(BASE+'/',{waitUntil:'domcontentloaded'});await siteHeader.language(page, 'ru');
 await siteHeader.login(page);await page.locator('#loginEmail').fill(person.email);await page.locator('#loginPass').fill(PASSWORD);
 await page.locator('#formLogin button[onclick="doLogin()"]').click();await page.locator('#authOverlay').waitFor({state:'hidden'});await page.locator('#userAvatar').waitFor({state:'visible'});
}
async function logout(page){
 await siteHeader.click(page, '#userAvatar');await page.locator('#profileOverlay [data-pm="logout"]').click();
  await page.locator('#profileOverlay [onclick="doLogout()"]').click();await siteHeader.waitForGuest(page);
}
async function details(page,mobile,id){
 await section(page,mobile,'trucks');const card=page.locator('#transportList .transport-card[data-offer-id="'+id+'"]');await card.waitFor({state:'visible'});
 await card.locator(mobile?'.card-route-new':'.route').first().click();
 await page.locator('#transportDetailsOverlay').waitFor({state:'visible'});assert.equal(await page.locator('#transportRequestOverlay').isVisible(),false,'Viewing a vehicle must not open its request form');
}
async function closeDetails(page){await page.locator('#transportDetailsClose').click();await page.locator('#transportDetailsOverlay').waitFor({state:'hidden'});}
async function choose(page,mode){
 await page.locator('#marketplaceTaskBar [data-marketplace-mode="'+mode+'"]').click();
 await page.waitForFunction(expected=>window.CaucasMarketplace?.mode()===expected,mode);
}
async function registerDriver(page,mobile){
 await page.goto(BASE+'/',{waitUntil:'domcontentloaded'});await siteHeader.language(page, 'ru');await section(page,mobile,'trucks');
 await siteHeader.register(page);await page.locator('#rtCarrier').click();
 const email='driver.registered.'+randomUUID()+'@example.test';
 for(const [id,value]of Object.entries({regName:'Journey Registered Driver',regPhone:syntheticPhone(),regEmail:email,regInn:'404123456',regCity:'Тбилиси',regTonnage:'3.5',regPass:PASSWORD}))await page.locator('#'+id).fill(value);
 await page.locator('#regOrgType').selectOption('ООО');await page.locator('#regTruckType').selectOption('gazel');await page.locator('#regAgree').check();
 const pending=page.waitForResponse(r=>r.url().split('?')[0]===BASE+'/api/auth/register'&&r.request().method()==='POST');
 await page.locator('#formRegister button[onclick="doRegister()"]').click();const response=await pending;assert.equal(response.status(),200);const person=await response.json();assert.equal(person.role,'carrier');
 await page.locator('#authOverlay').waitFor({state:'hidden'});await page.locator('#sec-loads.active').waitFor({state:'visible'});
 await page.locator('#marketplaceTaskBar [data-marketplace-action="find-load"]').waitFor({state:'visible'});
 await page.locator('#marketplaceTaskBar [data-marketplace-action="post-transport"]').waitFor({state:'visible'});
 return {email,token:person.token,id:person.user_id};
}
(async()=>{
 let browser;const contexts=[];
 try{
  const ready=await api('/__test__/ready');assert.equal(ready.ready,true);assert.equal(ready.isolated_sqlite,true);assert.equal(ready.notification_test,true);assert.equal(ready.actual_message_routers,true);assert.equal(ready.origin,BASE);
  // CI reuses this disposable server for messages, role checks and five driver accounts.
  // Respect the registration limit (10 per 60s) even on a fast runner.
  if(process.env.CI==='true'&&process.env.CARRIER_BROWSER_NOTIFICATIONS==='1'){
   await new Promise(resolve=>setTimeout(resolve,61000));
  }
  const owner=await account('Owner','carrier'),both=await account('Both','both'),otherBoth=await account('OtherBoth','both'),legacy=await account('Legacy','both');
  const available=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const offer=(await api('/api/transport/',{method:'POST',token:owner.token,status:201,body:{from_city:'Тбилиси',to_city:'Батуми',truck_type:'gazel',capacity_kg:3500,available_from:available,price:900}})).offer;
  const oldRequest=(await api('/api/transport/'+offer.id+'/request',{method:'POST',token:legacy.token,status:201,body:{cargo_description:'Existing synthetic cargo request',weight_kg:500}})).request;
  assert.equal((await api('/api/users/me',{method:'PUT',token:legacy.token,body:{role:'carrier'}})).role,'carrier');
  browser=await chromium.launch({headless:true});
  async function view(mobile){
   const context=await browser.newContext({viewport:mobile?{width:394,height:760}:{width:1440,height:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});contexts.push(context);
   await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===BASE||['data:','blob:','about:'].includes(u.protocol))return route.continue();if(u.hostname==='api-production-f3ea.up.railway.app')result.productionApiAttempts++;if(!result.blockedHosts.includes(u.hostname))result.blockedHosts.push(u.hostname);return route.abort();});
   const page=await context.newPage();page.setDefaultTimeout(20000);await page.addLocatorHandler(page.locator('#pwaInstallBanner'),async()=>page.locator('#pwaInstallClose').click());return page;
  }
  const mobile=await view(true);let requestPosts=0,profileWrites=0;
  mobile.on('request',r=>{const u=new URL(r.url());if(u.origin!==BASE)return;if(r.method()==='POST'&&/^\/api\/transport\/\d+\/request$/.test(u.pathname))requestPosts++;if(r.method()==='PUT'&&u.pathname==='/api/users/me')profileWrites++;});
  const driver=await registerDriver(mobile,true);
  assert.equal(requestPosts,0);assert.equal(profileWrites,0);assert.equal((await api('/api/users/me',{token:driver.token})).role,'carrier');
  result.checks.push('carrier-registering-from-vehicles-immediately-lands-on-cargo-with-own-vehicle-action');
  await mobile.locator('#fFrom').click();await mobile.locator('#fFrom').fill('Synthetic empty route '+randomUUID());await mobile.locator('#loadSearchBtn').click();
  await mobile.locator('#cargoList [data-marketplace-action="post-transport"]').waitFor({state:'visible'});
  await mobile.locator('#cargoList [data-marketplace-action="subscribe-load"]').waitFor({state:'visible'});
  await mobile.locator('#cargoList [data-marketplace-action="subscribe-load"]').click();await mobile.locator('#cabTab-subscriptions').waitFor({state:'visible'});
  result.checks.push('empty-cargo-driver-can-publish-own-vehicle-or-open-existing-cargo-subscriptions-without-creating-request');
  await details(mobile,true,offer.id);assert.equal(await mobile.locator('#transportDetailsOverlay [data-marketplace-action="request-transport"]').count(),0);
  await mobile.locator('#transportDetailsOverlay [data-marketplace-action="find-load"]').waitFor({state:'visible'});
  await mobile.locator('#transportDetailsOverlay [data-marketplace-action="post-transport"]').waitFor({state:'visible'});assert.equal(requestPosts,0);assert.equal(profileWrites,0);
  await closeDetails(mobile);await siteHeader.language(mobile, 'ge');await details(mobile,true,offer.id);
  const localized=await mobile.locator('#transportDetailsActions').innerText();assert.equal(/[А-Яа-яЁё]/.test(localized),false,'GE marketplace actions must be translated');
  await mobile.screenshot({path:path.join(ARTIFACTS,'mobile-driver-vehicle-details-ge.jpg'),type:'jpeg'});await closeDetails(mobile);
  result.checks.push('vehicle-card-shows-details-only-and-driver-actions-on-mobile-ru-ge');
  await logout(mobile);await login(mobile,both);await section(mobile,true,'loads');
  await mobile.waitForFunction(()=>window.CaucasMarketplace?.mode()===null);
  await choose(mobile,'driver');await details(mobile,true,offer.id);assert.equal(await mobile.locator('#transportDetailsOverlay [data-marketplace-action="request-transport"]').count(),0);await closeDetails(mobile);
  await choose(mobile,'shipper');await details(mobile,true,offer.id);await mobile.locator('#transportDetailsOverlay [data-marketplace-action="request-transport"]').click();await mobile.locator('#transportRequestOverlay').waitFor({state:'visible'});
  assert.equal(requestPosts,0,'Opening or changing task must never post a request');assert.equal(profileWrites,0,'Task choice must never change the business role');
  await mobile.locator('#transportRequestOverlay .close-btn').click();await mobile.reload({waitUntil:'domcontentloaded'});await mobile.waitForFunction(()=>window.CaucasMarketplace?.mode()==='shipper');
  assert.equal((await api('/api/users/me',{token:both.token})).role,'both');
  result.checks.push('both-explicit-task-choice-is-persisted-without-role-change-or-automatic-request');
  await logout(mobile);await login(mobile,otherBoth);await section(mobile,true,'loads');await mobile.waitForFunction(()=>window.CaucasMarketplace?.mode()===null);
  assert.equal(requestPosts,0);assert.equal(profileWrites,0);result.checks.push('task-choice-does-not-leak-between-accounts');
  await logout(mobile);await login(mobile,legacy);await section(mobile,true,'orders');await openCabinetTab(mobile,'responses');
  const sentOffer=await openResponse(mobile,'q',oldRequest.id);
  await sentOffer.locator('[data-platform-chat-id="'+oldRequest.id+'"]').waitFor({state:'visible'});await sentOffer.locator('[data-platform-chat-id="'+oldRequest.id+'"]').click();
  await mobile.locator('#platformMessageText').waitFor({state:'visible'});assert.equal(await mobile.locator('#marketplaceTaskBar').isVisible(),false);
  result.checks.push('legacy-request-and-private-chat-remain-accessible-in-driver-mode');
  const desktop=await view(false);await login(desktop,both);await section(desktop,false,'loads');await choose(desktop,'shipper');await details(desktop,false,offer.id);
  await desktop.locator('#transportDetailsOverlay [data-marketplace-action="request-transport"]').waitFor({state:'visible'});await desktop.screenshot({path:path.join(ARTIFACTS,'desktop-shipper-vehicle-details-ru.jpg'),type:'jpeg'});
  result.checks.push('desktop-shipper-details-have-an-explicit-cargo-request-action');
  const final=await api('/__test__/notification-state',{token:owner.token});assert.equal(final.unexpected_provider_requests,0);assert.equal(result.productionApiAttempts,0);result.passed=true;
 }catch(error){result.passed=false;result.error=String(error?.stack||error);throw error;}
 finally{for(const context of contexts)await context.close();if(browser)await browser.close();fs.writeFileSync(path.join(ARTIFACTS,'result.json'),JSON.stringify(result,null,2));}
})().catch(error=>{console.error(error);process.exitCode=1;});
