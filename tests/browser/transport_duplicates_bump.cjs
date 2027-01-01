/* Actual transport controls; disposable literal-loopback fixture only. */
const siteHeader = require('./header_steps.cjs');
const openCabinetTab = require('./cabinet_steps.cjs');
const {backToTransport,openTransport}=openCabinetTab;
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const PORT=process.env.CARRIER_BROWSER_PORT||'8765';
assert.match(PORT,/^\d+$/);assert.ok(Number(PORT)>=1024&&Number(PORT)<=65535);
const BASE='http://127.0.0.1:'+Number(PORT);
const ROOT=path.resolve(process.env.CARRIER_PROFILE_REPO_ROOT||path.join(__dirname,'../..'));
const {chromium}=require(require.resolve('playwright',{paths:[ROOT,__dirname]}));
const ARTIFACTS=path.resolve(process.env.CARRIER_BUMP_ARTIFACTS||path.join(ROOT,'artifacts/transport-bump'));
const PASSWORD='Synthetic-Transport-Bump-2030!';
const result={syntheticOnly:true,productionApiAttempts:0,blockedHosts:[],checks:[]};
fs.mkdirSync(ARTIFACTS,{recursive:true});
async function api(endpoint,{method='GET',body,token,status=200}={}){
 assert.ok(endpoint.startsWith('/api/')||endpoint.startsWith('/__test__/'));
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch(BASE+endpoint,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
 assert.equal(r.headers.get('x-carrier-test-only'),'1');
 const data=await r.json();assert.equal(r.status,status,endpoint+': '+JSON.stringify(data));return data;
}
async function account(label,suffix){
 const email='bump.'+label+'.'+randomUUID()+'@example.test';
 await api('/api/auth/register',{method:'POST',body:{email,password:PASSWORD,company_name:'Bump '+label,phone:'+9955558080'+suffix,role:'carrier',inn:'404123456'}});
 const login=await api('/api/auth/login',{method:'POST',body:{email,password:PASSWORD}});assert.ok(login.token);return {email,token:login.token};
}
async function cabinet(page,mobile){
 await page.locator((mobile?'.bitem':'.nav-tab')+'[onclick*="showSection(\'orders\'"]').first().click();
 await openCabinetTab(page,'my-transport');
 await page.locator('#cabTab-my-transport').waitFor({state:'visible'});
}
async function login(page,person,mobile){
 await page.goto(BASE+'/',{waitUntil:'domcontentloaded'});
 await siteHeader.language(page, 'ru');
 await siteHeader.login(page);await page.locator('#loginEmail').fill(person.email);await page.locator('#loginPass').fill(PASSWORD);
 await page.locator('#formLogin button[onclick="doLogin()"]').click();await page.locator('#authOverlay').waitFor({state:'hidden'});await cabinet(page,mobile);
}
async function clickPost(page,selector,endpoint,status){
 const pending=page.waitForResponse(r=>r.url().split('?')[0]===BASE+endpoint&&r.request().method()==='POST');
 await page.locator(selector).click();const r=await pending;assert.equal(r.status(),status);return r.json();
}
(async()=>{
 let browser;const contexts=[];
 try{
  const ready=await api('/__test__/ready');assert.equal(ready.test_only,true);assert.equal(ready.isolated_sqlite,true);assert.equal(ready.ready,true);assert.equal(ready.origin,BASE);
  const spec=await(await fetch(BASE+'/openapi.json')).json();assert.ok(spec.paths['/api/transport/{offer_id}/bump']?.post);
  const owner=await account('Owner','01'),other=await account('Other','02');
  const date=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const values={from_city:'Тбилиси',to_city:'Батуми',truck_type:'gazel',capacity_kg:3500,available_from:date,price:1000};
  const first=(await api('/api/transport/',{method:'POST',token:owner.token,status:201,body:values})).offer;
  const second=(await api('/api/transport/',{method:'POST',token:other.token,status:201,body:{...values,notes:'Another actual owner'}})).offer;
  const mobileOffer=(await api('/api/transport/',{method:'POST',token:owner.token,status:201,body:{...values,capacity_kg:2000}})).offer;
  let listing=await api('/api/transport/?limit=200');assert.ok(listing.offers.findIndex(o=>o.id===second.id)<listing.offers.findIndex(o=>o.id===first.id));
  browser=await chromium.launch({headless:true});
  async function view(mobile){
   const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});contexts.push(context);
   await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===BASE||['data:','blob:','about:'].includes(u.protocol))return route.continue();if(u.hostname==='api-production-f3ea.up.railway.app')result.productionApiAttempts++;if(!result.blockedHosts.includes(u.hostname))result.blockedHosts.push(u.hostname);return route.abort();});
   const page=await context.newPage();page.setDefaultTimeout(20000);await page.addLocatorHandler(page.locator('#pwaInstallBanner'),async()=>page.locator('#pwaInstallClose').click());return page;
  }
  const desktop=await view(false);await login(desktop,owner,false);
  const detail=await openTransport(desktop,first.id);
  const button='[data-transport-bump-id="'+first.id+'"]';await desktop.locator(button).waitFor({state:'visible'});assert.equal(await desktop.locator(button).isEnabled(),true);
  const bumped=await clickPost(desktop,button,'/api/transport/'+first.id+'/bump',200);assert.equal(bumped.offer.id,first.id);assert.ok(bumped.offer.bumped_at);assert.ok(bumped.offer.next_bump_at);assert.equal(bumped.offer.can_bump,false);
  assert.equal(bumped.offer.created_at,first.created_at);assert.equal(bumped.offer.available_from,first.available_from);assert.equal(bumped.offer.last_confirmed_at,first.last_confirmed_at);
  await desktop.locator(button+':disabled').waitFor({state:'visible'});
  listing=await api('/api/transport/?limit=200');assert.ok(listing.offers.findIndex(o=>o.id===first.id)<listing.offers.findIndex(o=>o.id===second.id));
  const cooldown=await api('/api/transport/'+first.id+'/bump',{method:'POST',token:owner.token,status:429});assert.equal(cooldown.detail.code,'bump_cooldown');
  await api('/api/transport/'+first.id+'/bump',{method:'POST',token:other.token,status:403});
  await desktop.screenshot({path:path.join(ARTIFACTS,'desktop-ru-bump.jpg'),type:'jpeg',fullPage:true});result.checks.push('owner-bump-reorders-without-changing-publication-or-availability; server-cooldown-and-owner-guard');
  await detail.locator('[data-mt="edit"]').click();
  await desktop.locator('#postTransportTitle[data-i18n="post_transport_edit_title"]').waitFor({state:'visible'});
  assert.equal(await desktop.locator('#ptDateFrom').inputValue(),date);
  await desktop.locator('#ptPrice').fill('975');
  const update=desktop.waitForResponse(r=>r.url()===BASE+'/api/transport/'+first.id&&r.request().method()==='PATCH');
  await desktop.locator('#postTransportOverlay .btn-primary').click();
  const saved=await update;assert.equal(saved.status(),200);assert.equal(saved.headers()['x-carrier-test-only'],'1');
  await desktop.locator('#postTransportOverlay').waitFor({state:'hidden'});
  const afterEdit=await api('/api/transport/my',{token:owner.token});
  assert.equal(afterEdit.total,2);
  const edited=afterEdit.offers.find(o=>o.id===first.id);
  assert.equal(edited.price,975);assert.equal(edited.available_from,first.available_from);
  assert.equal(edited.last_confirmed_at,first.last_confirmed_at);assert.equal(edited.bumped_at,bumped.offer.bumped_at);
  assert.equal(afterEdit.offers.find(o=>o.id===mobileOffer.id).price,1000);
  result.checks.push('edit-price-updates-only-selected-offer-without-renewing-or-bumping');
  const mobile=await view(true);await login(mobile,owner,true);await siteHeader.language(mobile, 'ge');
  await openTransport(mobile,mobileOffer.id);
  const mobileButton='[data-transport-bump-id="'+mobileOffer.id+'"]';await mobile.locator(mobileButton).waitFor({state:'visible'});await clickPost(mobile,mobileButton,'/api/transport/'+mobileOffer.id+'/bump',200);await mobile.locator(mobileButton+':disabled').waitFor({state:'visible'});
  await backToTransport(mobile);
  await mobile.locator('#myTransportList [data-mt="add"]:visible').click();
  await mobile.locator('#postTransportOverlay').waitFor({state:'visible'});
  for(const[id,value]of Object.entries({ptFrom:'თბილისი',ptTo:'ბათუმი',ptCapacity:'3500',ptDateFrom:date,ptPrice:'999',ptNotes:'Changed note cannot bypass duplicate protection'}))await mobile.locator('#'+id).fill(value);
  await mobile.locator('#ptTruckType').selectOption('gazel');
  const duplicate=await clickPost(mobile,'#postTransportOverlay .btn-primary','/api/transport/',409);assert.equal(duplicate.detail.code,'duplicate_transport_offer');assert.equal(duplicate.detail.offer_id,first.id);
  await mobile.locator('[data-transport-duplicate-id="'+first.id+'"]').waitFor({state:'visible'});
  await mobile.screenshot({path:path.join(ARTIFACTS,'mobile-ge-duplicate.jpg'),type:'jpeg',fullPage:true});
  await mobile.locator('[data-transport-duplicate-id="'+first.id+'"]').click();
  await mobile.locator('#postTransportTitle[data-i18n="post_transport_edit_title"]').waitFor({state:'visible'});
  assert.equal(await mobile.locator('#ptCapacity').inputValue(),'3500');assert.equal(await mobile.locator('#ptNotes').inputValue(),'');
  const mine=await api('/api/transport/my',{token:owner.token});assert.equal(mine.total,2,'Duplicate attempts must not insert another row');
  assert.equal(result.productionApiAttempts,0);result.checks.push('mobile-ge-bump; aliases-price-and-notes-cannot-create-duplicate; open-existing-editor');result.passed=true;
 }catch(error){result.passed=false;result.error=String(error?.stack||error);throw error;}
 finally{for(const context of contexts)await context.close();if(browser)await browser.close();fs.writeFileSync(path.join(ARTIFACTS,'result.json'),JSON.stringify(result,null,2));}
})().catch(error=>{console.error(error);process.exitCode=1;});
