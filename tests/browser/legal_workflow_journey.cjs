/* CI-only: explicit legal acknowledgements and two-party order snapshots.
 * The only permitted host is a disposable marked fixture on literal loopback. */
const siteHeader = require('./header_steps.cjs');
const {backToDeals, openDeal} = require('./deal_steps.cjs');
const openCabinetTab = require('./cabinet_steps.cjs');
const {openResponse, reviewAcceptance} = require('./response_steps.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const BASE='http://127.0.0.1:8766';
if(process.env.CARRIER_BROWSER_PORT)assert.equal(process.env.CARRIER_BROWSER_PORT,'8766');
const ROOT=path.resolve(process.env.CARRIER_PROFILE_REPO_ROOT||path.join(__dirname,'../..'));
const {chromium}=require(require.resolve('playwright',{paths:[ROOT,__dirname]}));
const ARTIFACTS=path.resolve(process.env.CARRIER_LEGAL_ARTIFACTS||path.join(ROOT,'artifacts/legal-workflow'));
const PASSWORD='Synthetic-Legal-Journey-2030!';
const result={syntheticOnly:true,origin:BASE,checks:[],blockedHosts:[],productionApiAttempts:0};
fs.mkdirSync(ARTIFACTS,{recursive:true});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const day=offset=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10);
async function waitReady(){
 const deadline=Date.now()+60000;
 while(Date.now()<deadline){
  try{
   const response=await fetch(BASE+'/__test__/ready',{redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(5000,deadline-Date.now())))});
   assert.equal(response.headers.get('x-carrier-test-only'),'1','Readiness must have the disposable fixture marker');
   if(response.ok)return await response.json();
   assert.ok([502,503,504].includes(response.status),'Unexpected readiness status '+response.status);
  }catch(error){if(error.code==='ERR_ASSERTION')throw error;}
  if(Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,Math.min(500,deadline-Date.now())));
 }
 throw Error('The marked loopback legal fixture did not become ready within 60 seconds');
}
async function api(endpoint,{method='GET',token,body,status=200,binary=false}={}){
 assert.ok(endpoint.startsWith('/api/')||endpoint.startsWith('/__test__/'));
 const response=await fetch(BASE+endpoint,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
 assert.equal(response.headers.get('x-carrier-test-only'),'1','A disposable fixture marker is mandatory');
 assert.equal(response.status,status,endpoint+' returned an unexpected status');
 if(binary)return{bytes:Buffer.from(await response.arrayBuffer()),headers:response.headers};
 return response.json();
}
function acceptance(catalog,locale='ru'){
 const terms=catalog.documents.find(row=>row.type==='terms'),privacy=catalog.documents.find(row=>row.type==='privacy');
 assert.match(terms.sha256,/^[a-f0-9]{64}$/);assert.match(privacy.sha256,/^[a-f0-9]{64}$/);
 return{terms_version:terms.version,terms_sha256:terms.sha256,terms_accepted:true,privacy_version:privacy.version,privacy_sha256:privacy.sha256,privacy_acknowledged:true,locale};
}
async function clickResponse(page,selector,endpoint,method='POST',status=200){
 const pending=page.waitForResponse(response=>response.url().split('?')[0]===BASE+endpoint&&response.request().method()===method);
 await page.locator(selector).click();const response=await pending;assert.equal(response.status(),status,endpoint);assert.equal(response.headers()['x-carrier-test-only'],'1');return{data:await response.json(),request:response.request().postDataJSON()};
}
async function section(page,mobile,name){
 if(mobile)await backToDeals(page);
 await page.locator((mobile?'.bitem':'.nav-tab')+'[onclick*="showSection(\''+name+'\'"]').first().click();
 await page.locator('#sec-'+name+'.active').waitFor({state:'visible'});
}
async function cabinet(page,mobile,tab){
 await section(page,mobile,'orders');await openCabinetTab(page,tab);await page.locator('#cabTab-'+tab).waitFor({state:'visible'});
}
async function login(page,person,locale){
 await page.goto(BASE+'/',{waitUntil:'domcontentloaded'});await siteHeader.language(page, locale);
 await siteHeader.login(page);await page.locator('#loginEmail').fill(person.email);await page.locator('#loginPass').fill(PASSWORD);
 await page.locator('#formLogin button[onclick="doLogin()"]' ).click();await page.locator('#authOverlay').waitFor({state:'hidden'});await page.locator('#userAvatar').waitFor({state:'visible'});
}
async function openOrder(page,mobile,id){
 await cabinet(page,mobile,'deals');
 const detail=await openDeal(page,id);
 await detail.locator('[data-order-review-id="'+id+'"]').click();await page.locator('#orderReviewOverlay').waitFor({state:'visible'});await page.locator('#orderReviewStatus').waitFor({state:'visible'});
 const geometry=await page.locator('#orderReviewOverlay [role="dialog"]').evaluate(el=>{const r=el.getBoundingClientRect(),vv=window.visualViewport;return{top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:vv?.height||innerHeight,width:vv?.width||innerWidth};});
 assert.ok(geometry.top>=-1&&geometry.bottom<=geometry.height+1&&geometry.left>=-1&&geometry.right<=geometry.width+1,'The order dialog must fit the visible viewport');
}
async function closeOrder(page){await page.locator('[data-legal-close="orderReviewOverlay"]').click();await page.locator('#orderReviewOverlay').waitFor({state:'hidden'});}
async function confirmVersion(page,id,order){
 let posts=0;const listener=request=>{if(request.method()==='POST'&&request.url()===BASE+'/api/deals/'+id+'/order/confirm')posts++;};page.on('request',listener);
 await page.locator('#orderConfirmVersion').click();assert.equal(posts,0,'No confirmation may be sent without the explicit authority checkbox');await page.locator('#orderReviewError').waitFor({state:'visible'});
 await page.locator('#orderAuthority').check();const confirmed=await clickResponse(page,'#orderConfirmVersion','/api/deals/'+id+'/order/confirm');
 assert.deepEqual(confirmed.request,{version:order.version,sha256:order.sha256,authority_confirmed:true});assert.equal(posts,1);page.off('request',listener);
}
async function downloadVersion(page,id,version,locale,label){
 const pendingResponse=page.waitForResponse(response=>response.url()===BASE+'/api/deals/'+id+'/order.pdf?version='+version+'&lang='+locale);
 const pendingDownload=page.waitForEvent('download');await page.locator('#orderDownloadVersion').click();const response=await pendingResponse,download=await pendingDownload;
 assert.equal(response.status(),200);assert.match(response.headers()['content-type'],/application\/pdf/);assert.match(response.headers()['cache-control'],/private/);assert.match(response.headers()['cache-control'],/no-store/);
 const file=path.join(ARTIFACTS,label+'.pdf');await download.saveAs(file);const bytes=fs.readFileSync(file);assert.equal(bytes.subarray(0,5).toString(),'%PDF-');return sha(bytes);
}
(async()=>{
 let browser;const contexts=[];
 try{
  const ready=await waitReady();assert.equal(ready.test_only,true);assert.equal(ready.isolated_sqlite,true);assert.equal(ready.legal_test,true);assert.equal(ready.actual_legal_routers,true);assert.equal(ready.notification_test,true);assert.equal(ready.origin,BASE);
  const catalog=await api('/api/legal/catalog');assert.equal(catalog.enabled,true);assert.equal(catalog.status,'published');assert.equal(catalog.operator.contact_email,'legal@fixture.invalid');assert.equal(catalog.payment_model.platform_fee_mode,'free_pilot');
  const carrier=await api('/__test__/legal/legacy-user',{method:'POST',status:201,body:{email:'legal.existing.'+randomUUID()+'@example.test',role:'carrier'}});assert.equal(carrier.test_only,true);assert.equal((await api('/api/legal/status',{token:carrier.token})).required,true);
  const outsider=await api('/api/auth/register',{method:'POST',body:{email:'legal.outsider.'+randomUUID()+'@example.test',password:PASSWORD,company_name:'Isolated outsider',phone:'+995555719003',role:'shipper',inn:'000000003',legal_acceptance:acceptance(catalog)}});
  browser=await chromium.launch({headless:true});
  async function view(mobile){
   const context=await browser.newContext({viewport:mobile?{width:394,height:760}:{width:1440,height:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',acceptDownloads:true});contexts.push(context);
   await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===BASE||['data:','blob:','about:'].includes(url.protocol))return route.continue();if(url.hostname==='api-production-f3ea.up.railway.app')result.productionApiAttempts++;if(!result.blockedHosts.includes(url.hostname))result.blockedHosts.push(url.hostname);return route.abort();});
   const page=await context.newPage();page.setDefaultTimeout(20000);await page.addLocatorHandler(page.locator('#pwaInstallBanner'),async()=>page.locator('#pwaInstallClose').click());return page;
  }
  const mobile=await view(true),desktop=await view(false);let registrationPosts=0,offerPosts=0;
  mobile.on('request',request=>{if(request.url()===BASE+'/api/auth/register'&&request.method()==='POST')registrationPosts++;});
  desktop.on('request',request=>{if(request.url()===BASE+'/api/transport/'&&request.method()==='POST')offerPosts++;});
  await mobile.goto(BASE+'/',{waitUntil:'domcontentloaded'});await siteHeader.language(mobile, 'ru');await siteHeader.register(mobile);await mobile.locator('#rtCargoOwner').click();await mobile.locator('#rtShipperCo').click();
  const shipperEmail='legal.shipper.'+randomUUID()+'@example.test';
  for(const[id,value]of Object.entries({regName:'Isolated legal shipper',regPhone:'+995555719001',regEmail:shipperEmail,regInn:'000000004',regCity:'Тбилиси',regPass:PASSWORD}))await mobile.locator('#'+id).fill(value);
  await mobile.locator('#regOrgType').selectOption('ООО');await mobile.locator('#regPrivacyAckRow').waitFor({state:'visible'});
  await mobile.locator('#formRegister button[onclick="doRegister()"]' ).click();assert.equal(registrationPosts,0);
  await mobile.locator('#regAgree').check();await mobile.locator('#formRegister button[onclick="doRegister()"]' ).click();assert.equal(registrationPosts,0,'A terms checkbox cannot imply acknowledgement of the privacy notice');
  await mobile.locator('#regPrivacyAck').check();const registered=await clickResponse(mobile,'#formRegister button[onclick="doRegister()"]','/api/auth/register');assert.equal(registered.data.role,'shipper');assert.deepEqual(registered.request.legal_acceptance,acceptance(catalog));assert.equal(registrationPosts,1);
  const shipper={email:shipperEmail,token:registered.data.token,id:registered.data.user_id};await mobile.locator('#authOverlay').waitFor({state:'hidden'});assert.equal((await api('/api/legal/status',{token:shipper.token})).required,false);
  result.checks.push('mobile-ru-registration-requires-two-explicit-checks-and-submits-server-version-and-hash');
  await api('/api/users/me',{method:'PUT',token:shipper.token,body:{legal_name_ka:'სატესტო დამკვეთი',legal_name_ka_confirmed:true}});
  await api('/api/users/me',{method:'PUT',token:carrier.token,body:{legal_name_ka:'სატესტო გადამზიდავი',legal_name_ka_confirmed:true}});
  await login(desktop,carrier,'ge');await cabinet(desktop,false,'messages');await desktop.locator('#platformMessages').waitFor({state:'visible'});assert.equal(await desktop.locator('#legalAcceptanceOverlay').isVisible(),false,'Old messages must not be blocked by a new commercial acknowledgement');assert.equal((await api('/api/legal/status',{token:carrier.token})).required,true);
  await section(desktop,false,'trucks');await desktop.locator('#btnOfferTransport').click();await desktop.locator('#postTransportOverlay').waitFor({state:'visible'});
  for(const[id,value]of Object.entries({ptFrom:'Тбилиси',ptTo:'Батуми',ptCapacity:'3500',ptDateFrom:day(1),ptPrice:'700',ptNotes:'Synthetic available vehicle'}))await desktop.locator('#'+id).fill(value);
  await desktop.locator('#ptTruckType').selectOption('gazel');await desktop.locator('#postTransportOverlay button[onclick="submitTransportOffer()"]' ).click();await desktop.locator('#legalAcceptanceOverlay').waitFor({state:'visible'});assert.equal(offerPosts,0);assert.equal(await desktop.locator('#ptNotes').inputValue(),'Synthetic available vehicle');
  await desktop.locator('#legalAcceptTerms').check();await desktop.locator('#legalAcknowledgePrivacy').check();const accepted=await clickResponse(desktop,'#legalAcceptSubmit','/api/legal/accept');assert.deepEqual(accepted.request,acceptance(catalog,'ge'));await desktop.locator('#legalAcceptanceOverlay').waitFor({state:'hidden'});assert.equal(offerPosts,0,'Acknowledgement must not automatically publish the vehicle');
  const posted=await clickResponse(desktop,'#postTransportOverlay button[onclick="submitTransportOffer()"]','/api/transport/','POST',201);const offer=posted.data.offer;assert.ok(offer.id);assert.equal(offerPosts,1);await desktop.locator('#postTransportOverlay').waitFor({state:'hidden'});
  result.checks.push('desktop-ge-existing-user-keeps-messages-and-draft; new-commercial-action-needs-explicit-ack-and-manual-retry');
  await section(mobile,true,'trucks');await mobile.locator('#transportList .transport-card[data-offer-id="'+offer.id+'"] .card-route-new').click();await mobile.locator('#transportDetailsOverlay [data-marketplace-action="request-transport"]').click();await mobile.locator('#transportRequestOverlay').waitFor({state:'visible'});
  await mobile.locator('#trDesc').fill('Synthetic vehicle cargo for isolated legal test');await mobile.locator('#trWeight').fill('1500');await mobile.locator('#trMsg').fill('Synthetic pickup after agreement');const requested=await clickResponse(mobile,'#transportRequestOverlay button[onclick="submitTransportRequest()"]','/api/transport/'+offer.id+'/request','POST',201);const requestId=requested.data.request.id;await mobile.locator('#transportRequestOverlay').waitFor({state:'hidden'});
  await cabinet(desktop,false,'inbox');
  await reviewAcceptance(desktop,await openResponse(desktop,'t',requestId,offer.id),requestId);
  const initialAccept=await clickResponse(desktop,'#crConfirm [data-cr-approve]','/api/transport-requests/'+requestId+'/accept');const dealId=initialAccept.data.deal_id;assert.ok(dealId);
  const unopened=await api('/api/deals/'+dealId+'/order',{token:shipper.token});assert.equal(unopened.required,true);assert.equal(unopened.order,null);
  const denied=await api('/api/deals/'+dealId+'/order',{token:outsider.token,status:404});assert.equal(JSON.stringify(denied).includes('სატესტო დამკვეთი'),false);assert.equal(JSON.stringify(denied).includes('+995555719001'),false);
  await openOrder(mobile,true,dealId);assert.equal(await mobile.locator('#myDealsList [data-cd-confirm]').count(),0,'Required terms precede delivery');assert.equal(await mobile.locator('#orderAuthority').count(),0);assert.equal((await api('/api/deals/'+dealId+'/order',{token:shipper.token})).order,null,'Viewing the order must not create a revision');
  await mobile.locator('#orderAgreedPrice').fill('750');await mobile.locator('#orderCurrency').selectOption('GEL');await mobile.locator('#orderPaymentConditions').fill('Payment directly to carrier after delivery');
  const proposal=await clickResponse(mobile,'#orderSaveVersion','/api/deals/'+dealId+'/order');assert.deepEqual(proposal.request,{agreed_price:'750',currency:'GEL',payment_conditions:'Payment directly to carrier after delivery'});await mobile.locator('#orderAuthority').waitFor({state:'visible'});
  const first=(await api('/api/deals/'+dealId+'/order',{token:shipper.token})).order;assert.equal(first.status,'draft');assert.equal(first.payload.financial.agreed_price,'750.00');assert.equal(first.payload.parties.shipper.legal_name_ka,'სატესტო დამკვეთი');
  await confirmVersion(mobile,dealId,first);await mobile.locator('#orderReviewStatus').filter({hasText:'одной стороной'}).waitFor({state:'visible'});await mobile.screenshot({path:path.join(ARTIFACTS,'mobile-ru-one-party-confirmed.jpg'),type:'jpeg'});
  await openOrder(desktop,false,dealId);await desktop.locator('#orderAuthority').waitFor({state:'visible'});const second=(await api('/api/deals/'+dealId+'/order',{token:carrier.token})).order;assert.equal(second.sha256,first.sha256);assert.equal(second.version,first.version);assert.equal(second.status,'partially_confirmed');
  await confirmVersion(desktop,dealId,second);await desktop.locator('#orderReviewStatus').filter({hasText:'ორივე მხარემ'}).waitFor({state:'visible'});const signed=(await api('/api/deals/'+dealId+'/order',{token:carrier.token})).order;assert.equal(signed.status,'confirmed');assert.equal(signed.confirmations.length,2);assert.equal(signed.sha256,first.sha256);assert.equal(new Set(signed.confirmations.map(row=>row.role)).size,2);
  result.checks.push('initial-counterparty-accept-is-separate-from-order; both-parties-confirm-identical-version-and-authority');
  const geHash=await downloadVersion(desktop,dealId,signed.version,'ge','desktop-order-ge');await closeOrder(mobile);await openOrder(mobile,true,dealId);await mobile.locator('#orderReviewStatus').filter({hasText:'Обе стороны'}).waitFor({state:'visible'});const ruHash=await downloadVersion(mobile,dealId,signed.version,'ru','mobile-order-ru');
  await api('/api/users/me',{method:'PUT',token:carrier.token,body:{legal_name_ka:'შეცვლილი სატესტო გადამზიდავი',legal_name_ka_confirmed:true}});await closeOrder(desktop);await openOrder(desktop,false,dealId);await desktop.locator('#orderReviewBody').waitFor({state:'visible'});assert.equal((await desktop.locator('#orderReviewBody').innerText()).includes('შეცვლილი სატესტო გადამზიდავი'),false);assert.equal((await desktop.locator('#orderReviewBody').innerText()).includes('სატესტო გადამზიდავი'),true);
  const after=(await api('/api/deals/'+dealId+'/order?version='+signed.version,{token:carrier.token})).order;assert.deepEqual(after.payload,signed.payload);assert.equal(after.sha256,signed.sha256);assert.equal(await downloadVersion(desktop,dealId,signed.version,'ge','desktop-order-ge-after-profile'),geHash);
  await desktop.screenshot({path:path.join(ARTIFACTS,'desktop-ge-confirmed-order.jpg'),type:'jpeg'});result.pdf={version:signed.version,ru_sha256:ruHash,ge_sha256:geHash};result.checks.push('private-exact-version-pdfs-and-signed-party-details-survive-later-profile-edits');
  await mobile.goto(BASE+'/legal/operator.html?lang=ru',{waitUntil:'domcontentloaded'});await mobile.locator('#legalDocument').filter({hasText:'legal@fixture.invalid'}).waitFor({state:'visible'});assert.equal((await mobile.locator('#legalDocument').innerText()).includes('000000001'),true);
  await desktop.goto(BASE+'/legal/privacy.html?lang=ge',{waitUntil:'domcontentloaded'});await desktop.locator('#legalDocument').filter({hasText:'სატესტო შეტყობინება'}).waitFor({state:'visible'});assert.equal(await desktop.locator('html').getAttribute('lang'),'ka');result.checks.push('standalone-ru-ge-legal-pages-show-synthetic-published-operator-and-versioned-text');
  const notifications=await api('/__test__/notification-state',{token:carrier.token});assert.equal(notifications.unexpected_provider_requests,0);assert.equal(result.productionApiAttempts,0);result.passed=true;
 }catch(error){result.passed=false;result.error=String(error?.stack||error);throw error;}
 finally{for(const context of contexts)await context.close();if(browser)await browser.close();fs.writeFileSync(path.join(ARTIFACTS,'result.json'),JSON.stringify(result,null,2));}
})().catch(error=>{console.error(error);process.exitCode=1;});
