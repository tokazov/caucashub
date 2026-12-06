/* Real two-party chat UI against the disposable loopback trade fixture only. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const PORT=process.env.CARRIER_BROWSER_PORT||'8765';
assert.match(PORT,/^\d+$/);assert.ok(Number(PORT)>=1024&&Number(PORT)<=65535);
const BASE='http://127.0.0.1:'+Number(PORT);
const ROOT=path.resolve(process.env.CARRIER_PROFILE_REPO_ROOT||path.join(__dirname,'../..'));
const {chromium}=require(require.resolve('playwright',{paths:[ROOT,__dirname]}));
const ARTIFACTS=path.resolve(process.env.CARRIER_MESSAGE_ARTIFACTS||path.join(ROOT,'artifacts/platform-messages'));
const PASSWORD='Synthetic-Chat-Journey-2030!';
const diagnostics={syntheticOnly:true,productionApiAttempts:0,blockedHosts:[],messages:[],checks:[]};
fs.mkdirSync(ARTIFACTS,{recursive:true});

async function api(endpoint,{method='GET',body,token,status=200}={}){
 assert.ok(endpoint.startsWith('/api/')||endpoint.startsWith('/__test__/'));
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const response=await fetch(BASE+endpoint,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
 assert.equal(response.headers.get('x-carrier-test-only'),'1','Real fixture marker required');
 const data=await response.json();assert.equal(response.status,status,endpoint+': '+JSON.stringify(data));return data;
}
async function account(role,label,suffix){
 const email='chat.'+label+'.'+randomUUID()+'@example.test';
 await api('/api/auth/register',{method:'POST',body:{email,password:PASSWORD,company_name:'Chat '+label,phone:'+9955559090'+suffix,role,inn:'404123456'}});
 const login=await api('/api/auth/login',{method:'POST',body:{email,password:PASSWORD}});
 assert.ok(login.token);return {email,token:login.token,name:'Chat '+label};
}
async function login(page,person,mobile=false){
 await page.goto(BASE+'/',{waitUntil:'domcontentloaded'});
 await page.getByRole('button',{name:'RU',exact:true}).click();
 await page.locator('#btnLogin').click();
 await page.locator('#loginEmail').fill(person.email);await page.locator('#loginPass').fill(PASSWORD);
 await page.locator('#formLogin button[onclick="doLogin()"]').click();
 await page.locator('#authOverlay').waitFor({state:'hidden'});
 await cabinet(page,mobile,'messages');
}
async function cabinet(page,mobile,tab){
 await page.locator((mobile?'.bitem':'.nav-tab')+'[onclick*="showSection(\'orders\'"]').first().click();
 if(tab==='messages')await page.locator('#cabMessagesTab').click();
 else await page.locator('.cab-tab[onclick*="switchCabTab(\''+tab+'\'"]').first().click();
 await page.locator('#cabTab-'+tab).waitFor({state:'visible'});
}
async function openListed(page,id){
 await page.locator('#platformMessages button[data-conversation-id="'+id+'"]').click();
 await page.locator('#platformMessageThread[data-conversation-id="'+id+'"]').waitFor({state:'visible'});
}
async function send(page,text){
 await page.locator('#platformMessageText').fill(text);
 const response=page.waitForResponse(r=>new URL(r.url()).origin===BASE&&/\/api\/conversations\/\d+\/messages$/.test(new URL(r.url()).pathname)&&r.request().method()==='POST');
 await page.locator('#platformMessageSend').click();const r=await response;
 assert.equal(r.status(),201);const result=await r.json();assert.ok(result.message.id);return result.message;
}

(async()=>{
 let browser;
 try{
  const ready=await api('/__test__/ready');assert.equal(ready.ready,true);assert.equal(ready.isolated_sqlite,true);assert.equal(ready.notification_test,true);assert.equal(ready.origin,BASE);
  const spec=await(await fetch(BASE+'/openapi.json')).json();assert.ok(spec.paths['/api/conversations']?.post,'Actual private chat router required');
  const carrier=await account('carrier','Carrier','01'),shipper=await account('shipper','Shipper','02'),outsider=await account('shipper','Outsider','03');
  const date=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const published=await api('/api/transport/',{method:'POST',token:carrier.token,status:201,body:{from_city:'Тбилиси',to_city:'Батуми',truck_type:'tent',capacity_kg:2000,available_from:date,price:500}});
  const requested=await api('/api/transport/'+published.offer.id+'/request',{method:'POST',token:shipper.token,status:201,body:{}});
  const requestId=requested.request.id;
  browser=await chromium.launch({headless:true});
  const contexts=[];
  async function view(mobile){
   const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1000}});contexts.push(context);
   await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===BASE||['data:','blob:','about:'].includes(url.protocol))return route.continue();
    if(url.hostname==='api-production-f3ea.up.railway.app')diagnostics.productionApiAttempts++;
    if(!diagnostics.blockedHosts.includes(url.hostname))diagnostics.blockedHosts.push(url.hostname);
    return route.abort();
   });
   const page=await context.newPage();page.setDefaultTimeout(20000);
   await page.addLocatorHandler(page.locator('#pwaInstallBanner'),async()=>{await page.locator('#pwaInstallClose').click();});
   return page;
  }
  const owner=await view(false),recipient=await view(true);
  await login(owner,carrier);
  await cabinet(owner,false,'transport-requests-in');
  await owner.locator('#myTransportRequestsIn').getByRole('button',{name:/Написать/}).click();
  await owner.locator('#platformMessageThread[data-conversation-id]').waitFor({state:'visible'});
  const conversationId=Number(await owner.locator('#platformMessageThread').getAttribute('data-conversation-id'));assert.ok(conversationId>0);
  const emptyPoll=owner.waitForResponse(r=>new URL(r.url()).origin===BASE&&new URL(r.url()).pathname==='/api/conversations/'+conversationId+'/messages'&&new URL(r.url()).searchParams.get('after_id')==='0'&&r.request().method()==='GET',{timeout:12000});
  await owner.bringToFront();assert.equal((await emptyPoll).status(),200,'An empty thread must poll from cursor zero');
  diagnostics.checks.push('empty-thread-initial-poll-is-valid');
  const neutralBefore=await api('/__test__/notification-state',{token:carrier.token});
  let injected=false;
  await owner.route('**/api/conversations/*/messages',async route=>{
   if(route.request().method()==='POST'&&!injected){injected=true;return route.fulfill({status:500,contentType:'application/json',headers:{'X-Carrier-Test-Only':'1'},body:JSON.stringify({detail:'SYNTHETIC PRIVATE SQL ERROR'})});}
   return route.continue();
  });
  const question='Здравствуйте! Что нужно перевезти? <b>Это обычный текст</b>';
  await owner.locator('#platformMessageText').fill(question);await owner.locator('#platformMessageSend').click();
  await owner.locator('#platformMessageSendError p').waitFor({state:'visible'});
  assert.equal(await owner.locator('#platformMessageText').inputValue(),question);
  assert.equal((await owner.locator('#platformMessageSendError').innerText()).includes('PRIVATE SQL'),false);
  const first=await send(owner,question);diagnostics.messages.push({id:first.id,conversation_id:first.conversation_id});
  const stored=await api('/api/conversations/'+conversationId+'/messages',{token:carrier.token});assert.equal(stored.messages.length,1);assert.equal(stored.messages[0].text,question);
  await owner.locator('[data-message-id="'+first.id+'"]').getByText(question,{exact:true}).waitFor();
  assert.equal(await owner.locator('[data-message-id="'+first.id+'"] b').count(),0,'Message HTML must render as plain text');
  await owner.screenshot({path:path.join(ARTIFACTS,'desktop-sent.jpg'),type:'jpeg'});
  diagnostics.checks.push('desktop-error-preserves-draft-safe-retry-one-message');
  const inboxBefore=await api('/api/conversations',{token:shipper.token});assert.equal(inboxBefore.unread_total,1);
  await login(recipient,shipper,true);
  await recipient.locator('#cabMessagesBadge').filter({hasText:/^1$/}).waitFor({state:'visible'});
  await openListed(recipient,conversationId);
  await recipient.locator('[data-message-id="'+first.id+'"]').getByText(question,{exact:true}).waitFor();
  await recipient.locator('#cabMessagesBadge').waitFor({state:'hidden'});
  await recipient.getByRole('button',{name:'GE',exact:true}).click();
  const answer='გამარჯობა! მსურს ავეჯის გადაზიდვა თბილისიდან ბათუმში.';
  const second=await send(recipient,answer);assert.equal(second.conversation_id,conversationId);
  await recipient.screenshot({path:path.join(ARTIFACTS,'mobile-reply-ge.jpg'),type:'jpeg'});
  diagnostics.checks.push('mobile-recipient-sees-private-message-replies-in-georgian');
  await owner.bringToFront();await cabinet(owner,false,'messages');await openListed(owner,conversationId);
  await owner.locator('[data-message-id="'+second.id+'"]').getByText(answer,{exact:true}).waitFor();
  await owner.reload({waitUntil:'domcontentloaded'});await cabinet(owner,false,'messages');await openListed(owner,conversationId);
  assert.equal(await owner.locator('#platformMessageThread [data-message-id]').count(),2,'History must persist after reload');
  diagnostics.checks.push('two-party-history-persists-after-reload');
  const accepted=await api('/api/transport-requests/'+requestId+'/accept',{method:'POST',token:carrier.token});
  const viaDeal=await api('/api/conversations',{method:'POST',token:carrier.token,body:{deal_id:accepted.deal_id}});
  assert.equal(viaDeal.conversation.id,conversationId,'Acceptance must reuse the request thread');
  await cabinet(owner,false,'deals');
  await owner.locator('#myDealsList').getByRole('button',{name:/Написать/}).last().click();
  await owner.locator('#platformMessageThread[data-conversation-id="'+conversationId+'"]').waitFor({state:'visible'});
  diagnostics.checks.push('accepted-deal-button-reuses-request-history');
  const foreign=await api('/api/conversations',{token:outsider.token});assert.equal(foreign.total,0);assert.equal(foreign.unread_total,0);
  await api('/api/conversations/'+conversationId+'/messages',{token:outsider.token,status:404});
  diagnostics.checks.push('unrelated-account-cannot-enumerate-or-read-thread');
  const recipientState=await api('/__test__/notification-state',{token:shipper.token});
  const chatEvents=recipientState.notifications.filter(n=>n.type==='new_message');assert.equal(chatEvents.length,1);assert.deepEqual(chatEvents[0].data,{conversation_id:conversationId});
  const allDeliveries=recipientState.deliveries||[];assert.equal(allDeliveries.some(d=>chatEvents.some(n=>n.id===d.notification_id)),false,'Private chat must not create external deliveries');
  const ownerAfter=await api('/__test__/notification-state',{token:carrier.token});
  assert.equal(ownerAfter.provider_attempts.length,neutralBefore.provider_attempts.length);assert.equal(ownerAfter.unexpected_provider_requests,0);
  assert.equal(diagnostics.productionApiAttempts,0);diagnostics.checks.push('message-notifications-neutral-and-in-app-only');
  diagnostics.passed=true;
  for(const context of contexts)await context.close();
 }catch(error){diagnostics.passed=false;diagnostics.error=String(error?.stack||error);throw error;}
 finally{fs.writeFileSync(path.join(ARTIFACTS,'result.json'),JSON.stringify(diagnostics,null,2));if(browser)await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
