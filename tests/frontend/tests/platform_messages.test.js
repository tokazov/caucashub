import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{JSDOM}=require('jsdom');
const script=readFileSync(new URL('../../../frontend/messages.js',import.meta.url),'utf8');
const main=readFileSync(new URL('../../../frontend/main.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../../../frontend/index.html',import.meta.url),'utf8');
const slice=(from,to)=>{const a=main.indexOf(from),b=main.indexOf(to,a);assert.ok(a>=0&&b>a);return main.slice(a,b);};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const settle=async()=>{for(let i=0;i<70;i++)await Promise.resolve();};
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
const conversation=(overrides={})=>({id:41,subject:'Тбилиси → Батуми',source_type:'transport',source_id:11,deal_id:null,counterparty:{id:8,name:'Synthetic carrier'},can_send:true,unread_count:0,last_message:null,...overrides});
const message=(id=1,text='Synthetic message',sender=8,conv=41)=>({id,conversation_id:conv,sender_id:sender,text,created_at:'2026-12-06T10:00:00Z'});
function harness(t,options={}){
 const dom=new JSDOM('<section id="sec-orders" class="active"><button id="cabMessagesTab"><span id="cabMessagesLabel"></span><span id="cabMessagesBadge"></span></button><div id="cabTab-messages" style="display:none"><div id="platformMessages"></div></div></section>',{url:'https://fixture.invalid/',runScripts:'outside-only'}),w=dom.window;
 t.after(()=>{w.CaucasMessages?.reset();w.close();});
 const intervals=new Map(),timeouts=new Map(),calls=[];let timerId=0,visibility='visible',uuid=0;
 Object.defineProperty(w.document,'visibilityState',{get:()=>visibility,configurable:true});
 Object.defineProperty(w.crypto,'randomUUID',{value:()=>`11111111-1111-4111-8111-${String(++uuid).padStart(12,'0')}`,configurable:true});
 Object.assign(w,{user:options.guest?null:{userId:7,name:'Synthetic owner'},lang:options.lang||'ru',token:options.guest?null:'token-a',API_BASE:'https://fixture.invalid',
  getToken:()=>w.token,openAuth:()=>{calls.push({auth:true});},
  setInterval:(fn,ms)=>{intervals.set(++timerId,{fn,ms});return timerId;},clearInterval:id=>intervals.delete(id),
  setTimeout:(fn,ms)=>{timeouts.set(++timerId,{fn,ms});return timerId;},clearTimeout:id=>timeouts.delete(id),
  showSection:()=>w.document.getElementById('sec-orders').classList.add('active'),
  switchCabTab:()=>{w.document.getElementById('cabTab-messages').style.display='block';w.CaucasMessages?.show();}});
 const state={rows:options.rows||[],conversation:conversation(options.conversation),messages:options.messages||[]};
 const defaultRespond=async(url,opts)=>{
  const u=new URL(url),body=opts.body?JSON.parse(opts.body):null;
  if(u.pathname==='/api/conversations'&&opts.method==='POST')return response({conversation:state.conversation},201);
  if(u.pathname==='/api/conversations')return response({conversations:state.rows,total:state.rows.length,unread_total:state.rows.reduce((sum,row)=>sum+row.unread_count,0)});
  if(u.pathname.endsWith('/read'))return response({ok:true,unread_count:0});
  if(u.pathname.endsWith('/messages')&&opts.method==='POST'){
   const msg=message(Math.max(0,...state.messages.map(m=>m.id))+1,body.text,7,state.conversation.id);state.messages.push(msg);
   return response({message:msg,conversation:{...state.conversation,last_message:msg}},201);
  }
  if(u.pathname.endsWith('/messages')){
   const before=Number(u.searchParams.get('before_id')||Infinity),after=Number(u.searchParams.get('after_id')||0);
   return response({conversation:state.conversation,messages:state.messages.filter(m=>m.id<before&&m.id>after),has_more:false,next_before_id:null,has_more_after:false});
  }
  throw Error('Unexpected fixture endpoint '+url);
 };
 w.respond=options.respond||defaultRespond;
 w.fetch=async(url,opts={})=>{calls.push({url,options:opts});return w.respond(url,opts,defaultRespond);};
 options.beforeEval?.(w);
 w.eval(script);
 return {w,calls,state,intervals,timeouts,defaultRespond,
  requests:()=>calls.filter(c=>c.url),sends:()=>calls.filter(c=>c.options?.method==='POST'&&new URL(c.url).pathname.endsWith('/messages')),
  reads:()=>calls.filter(c=>c.url&&new URL(c.url).pathname.endsWith('/read')),
  text:()=>w.document.getElementById('platformMessageText'),
  type:value=>{const el=w.document.getElementById('platformMessageText');assert.ok(el,'Composer must exist; browser tests verify its viewport geometry');el.value=value;el.dispatchEvent(new w.Event('input'));},
  submit:()=>w.document.getElementById('platformMessageSend').click(),
  open:async(context={transport_request_id:11})=>{await settle();await w.openPlatformChat(context);await settle();},
  tick:async(ms)=>{for(const timer of [...intervals.values()])if(timer.ms===ms)timer.fn();await settle();},
  hide:async()=>{visibility='hidden';w.document.dispatchEvent(new w.Event('visibilitychange'));await settle();},
  reveal:async()=>{visibility='visible';w.document.dispatchEvent(new w.Event('visibilitychange'));await settle();}
 };
}

// JSDOM does not lay out CSS. Supply only viewport/obstruction geometry here to
// check resize behavior; the browser journey checks real controls and hit areas.
function mobileLayout(t,{width=390,lang='ru'}={}){
 const geometry={width,height:844,visualHeight:844,offsetTop:0,scrollY:0,rootPageTop:310,scrolls:[]};
 const h=harness(t,{lang,messages:[message(1)],beforeEval:w=>{
  Object.defineProperties(w,{innerWidth:{configurable:true,get:()=>geometry.width},innerHeight:{configurable:true,get:()=>geometry.height},scrollY:{configurable:true,get:()=>geometry.scrollY},scrollX:{configurable:true,get:()=>0}});
  const viewport=new w.EventTarget();Object.defineProperties(viewport,{height:{get:()=>geometry.visualHeight},offsetTop:{get:()=>geometry.offsetTop}});
  Object.defineProperty(w,'visualViewport',{configurable:true,value:viewport});
  w.scrollTo=options=>{geometry.scrollY=options.top;geometry.scrolls.push(options.top);};
  w.document.body.insertAdjacentHTML('afterbegin','<div class="header" style="position:sticky"></div><div class="scope-fixture" style="position:sticky"><div class="scope-bar"></div></div><div class="bnav" style="display:flex;position:fixed"></div>');
  const rect=(top,height)=>({left:0,right:geometry.width,width:geometry.width,top,bottom:top+height,height});
  w.document.querySelector('.header').getBoundingClientRect=()=>rect(0,60);
  w.document.querySelector('.scope-fixture').getBoundingClientRect=()=>rect(60,50);
  w.document.querySelector('.bnav').getBoundingClientRect=()=>rect(geometry.height-64,64);
  w.document.getElementById('platformMessages').getBoundingClientRect=()=>rect(geometry.rootPageTop-geometry.scrollY,400);
 }});
 return {...h,geometry,height:()=>parseFloat(h.w.document.getElementById('platformMessages').style.getPropertyValue('--platform-chat-height'))};
}

for(const [width,locale] of [[390,'ru'],[394,'ge']])
test('mobile '+width+'px '+locale+' fits the open thread above navigation and preserves a draft during viewport shrink',async t=>{
 const h=mobileLayout(t,{width,lang:locale});await h.open();
 assert.equal(h.w.document.body.classList.contains('platform-chat-mobile-active'),true);
 const initial=h.height();assert.ok(initial>0&&initial<844-64-310,'Thread height must use the space above the fixed navigation');
 h.type('Unsent multiline\nმონახაზი');const text=h.text();text.focus();text.setSelectionRange(3,10);
 const log=h.w.document.getElementById('platformMessageLog');Object.defineProperties(log,{scrollHeight:{value:2000},clientHeight:{value:100}});log.scrollTop=140;
 const requests=h.requests().length,reads=h.reads().length;
 h.geometry.height=h.geometry.visualHeight=430;h.w.dispatchEvent(new h.w.Event('resize'));await settle();
 assert.ok(h.height()>0&&h.height()<initial,'Short viewport must reduce the thread instead of leaving the composer below it');
 assert.equal(h.text(),text,'Resize must not replace the editor');assert.equal(text.value,'Unsent multiline\nმონახაზი');assert.equal(text.disabled,false);
 assert.equal(h.w.document.activeElement,text);assert.equal(text.selectionStart,3);assert.equal(text.selectionEnd,10);assert.equal(log.scrollTop,140);
 assert.equal(h.requests().length,requests,'Layout changes must not fetch, send or mark messages read');assert.equal(h.reads().length,reads);
 assert.ok(h.geometry.scrolls.length>=1,'A short viewport may reveal the thread below sticky headers');
 h.geometry.height=h.geometry.visualHeight=844;h.w.dispatchEvent(new h.w.Event('resize'));await settle();assert.ok(h.height()>initial);
 assert.equal(text.value,'Unsent multiline\nმონახაზი');assert.equal(h.w.document.activeElement,text);
});

test('visual viewport resize and offset preserve history intent and cleanup mobile layout outside chat',async t=>{
 const h=mobileLayout(t,{width:394});await h.open();h.type('Keep private draft');const text=h.text();text.focus();
 const log=h.w.document.getElementById('platformMessageLog');Object.defineProperties(log,{scrollHeight:{value:1800},clientHeight:{value:100}});log.scrollTop=75;
 const requests=h.requests().length,reads=h.reads().length,initial=h.height();
 h.geometry.visualHeight=400;h.geometry.offsetTop=35;h.w.visualViewport.dispatchEvent(new h.w.Event('resize'));await settle();
 assert.ok(h.height()>0&&h.height()<initial);const afterKeyboard=h.height(),scrolls=h.geometry.scrolls.length;
 h.geometry.offsetTop=65;h.w.visualViewport.dispatchEvent(new h.w.Event('scroll'));await settle();
 assert.notEqual(h.height(),afterKeyboard,'Viewport panning must update usable visual height');assert.equal(h.geometry.scrolls.length,scrolls,'Visual viewport scroll must not force another page scroll');
 assert.equal(h.text(),text);assert.equal(text.value,'Keep private draft');assert.equal(h.w.document.activeElement,text);assert.equal(log.scrollTop,75);
 assert.equal(h.requests().length,requests);assert.equal(h.reads().length,reads);
 h.geometry.width=1024;h.w.dispatchEvent(new h.w.Event('resize'));await settle();
 assert.equal(h.w.document.body.classList.contains('platform-chat-mobile-active'),false);assert.equal(h.w.document.getElementById('platformMessages').style.getPropertyValue('--platform-chat-height'),'');
 h.geometry.width=394;h.w.dispatchEvent(new h.w.Event('resize'));assert.equal(h.w.document.body.classList.contains('platform-chat-mobile-active'),true);
 h.w.CaucasMessages.reset();assert.equal(h.w.document.body.classList.contains('platform-chat-mobile-active'),false);assert.equal(h.w.document.getElementById('platformMessages').style.getPropertyValue('--platform-chat-height'),'');
});

test('returning to the same mobile thread reveals its composer again without creating another conversation',async t=>{
 const h=mobileLayout(t,{width:394});h.geometry.height=h.geometry.visualHeight=430;await h.open();h.type('Draft survives leaving chat');
 const initialScrolls=h.geometry.scrolls.length,opens=h.requests().filter(c=>c.options.method==='POST'&&new URL(c.url).pathname==='/api/conversations').length;
 h.w.document.getElementById('sec-orders').classList.remove('active');h.w.CaucasMessages.visibilityChanged();
 assert.equal(h.w.document.body.classList.contains('platform-chat-mobile-active'),false);
 h.geometry.scrollY=0;await h.w.openPlatformConversation(41);await settle();
 assert.equal(h.w.document.getElementById('platformMessageThread').dataset.conversationId,'41');assert.equal(h.text().value,'Draft survives leaving chat');
 assert.ok(h.geometry.scrolls.length>initialScrolls,'Returning from another section must reveal a short thread again');assert.ok(h.height()>0);
 assert.equal(h.requests().filter(c=>c.options.method==='POST'&&new URL(c.url).pathname==='/api/conversations').length,opens);
});

test('polling preserves the mounted editor and revoking send rights removes it',async t=>{
 const h=harness(t,{rows:[conversation()]});await h.open();
 const el=h.text(),doc=h.w.document;h.type('Мой черновик');el.focus();el.setSelectionRange(1,4);
 assert.equal(doc.querySelector('.platform-conversation').getAttribute('aria-pressed'),'true');
 h.state.messages.push(message(1));await h.tick(7000);
 assert.equal(h.text(),el);assert.equal(doc.activeElement,el);assert.equal(el.selectionEnd,4);
 assert.equal(doc.getElementById('platformMessageSend').getAttribute('aria-label'),'Отправить');
 h.w.lang='ge';h.w.CaucasMessages.refreshLanguage();
 assert.equal(h.text(),el);assert.equal(doc.getElementById('platformMessageSend').getAttribute('aria-label'),'გაგზავნა');
 h.state.conversation=conversation({can_send:false});await h.tick(7000);
 assert.equal(h.text(),null);assert.equal(h.sends().length,0);
 h.w.CaucasMessages.reset();assert.equal(doc.body.classList.contains('platform-chat-active'),false);
});

test('mobile keyboard resize reveals a thread previously scrolled behind the sticky bars',async t=>{
 const h=mobileLayout(t);await h.open();
 h.geometry.scrollY=410;h.geometry.height=h.geometry.visualHeight=430;
 h.w.dispatchEvent(new h.w.Event('resize'));await settle();
 const top=h.geometry.rootPageTop-h.geometry.scrollY;
 assert.ok(top>=110);assert.ok(top+h.height()<=430-64);
});

test('cabinet boot polls unread only and never creates conversations from list viewing',async t=>{
 const h=harness(t,{rows:[conversation({unread_count:3})]});await settle();
 assert.equal(h.requests().length,1);assert.equal(h.requests()[0].options.method,undefined);assert.equal(h.w.document.getElementById('cabMessagesBadge').textContent,'3');
 assert.equal(h.requests().some(c=>c.options.method==='POST'),false);assert.equal(h.intervals.size,1);
 await h.tick(30000);assert.equal(h.requests().length,2);assert.equal(h.w.localStorage.length,0);
});

for(const context of [{transport_request_id:11},{response_id:12},{deal_id:13}])
test('explicit source opens exactly one authorized context '+Object.keys(context)[0],async t=>{
 const h=harness(t);await h.open(context);
 const posts=h.requests().filter(c=>c.options.method==='POST');assert.equal(posts.length,1);assert.deepEqual(JSON.parse(posts[0].options.body),context);
 assert.equal(posts[0].options.headers.Authorization,'Bearer token-a');assert.equal(posts[0].options.credentials,'omit');
 assert.equal(h.w.document.getElementById('platformMessageThread').dataset.conversationId,'41');
 assert.match(h.w.document.getElementById('platformMessageThread').textContent,/Тбилиси → Батуми/);
});

test('invalid contexts and guests cannot send arbitrary direct messages',async t=>{
 const h=harness(t,{guest:true});for(const input of [{user_id:8},{transport_request_id:11,deal_id:13},{response_id:0},{deal_id:'1/x'},null])assert.equal(await h.w.openPlatformChat(input),false);
 assert.equal(h.requests().length,0);await h.w.openPlatformChat({deal_id:13});assert.equal(h.requests().length,0);assert.equal(h.calls.filter(c=>c.auth).length,1);
});

test('conversation list opens history with GET and safely renders malicious text as plain text',async t=>{
 const unsafe='<img src=x onerror="alert(1)">\nhttps://example.invalid/';
 const h=harness(t,{rows:[conversation({counterparty:{id:8,name:unsafe},subject:unsafe,last_message:message(1,unsafe)})],conversation:{counterparty:{id:8,name:unsafe},subject:unsafe},messages:[message(1,unsafe)]});
 await settle();h.w.switchCabTab();h.w.document.querySelector('[data-conversation-id="41"]').click();await settle();
 assert.equal(h.requests().some(c=>c.options.method==='POST'&&new URL(c.url).pathname==='/api/conversations'),false);
 assert.equal(h.w.document.querySelectorAll('#platformMessages img,#platformMessages a,#platformMessages script').length,0);
 assert.equal(h.w.document.querySelector('[data-message-id="1"] p').textContent,unsafe);assert.equal(h.reads().length,1);
});

test('send confirms immediately, prevents double tap and preserves exact multiline text',async t=>{
 const h=harness(t),held=deferred();await h.open();
 h.w.respond=(url,opts,normal)=>opts.method==='POST'&&new URL(url).pathname.endsWith('/messages')?held.promise:normal(url,opts);
 h.type('  Exact line\nSecond line  ');h.submit();h.submit();await settle();assert.equal(h.sends().length,1);assert.equal(h.text().disabled,true);
 const body=JSON.parse(h.sends()[0].options.body);assert.equal(body.text,'Exact line\nSecond line');assert.match(body.client_message_id,/^[0-9a-f-]{36}$/);
 held.resolve(response({message:message(1,body.text,7),conversation:conversation()},201));await settle();
 assert.equal(h.text().value,'');assert.equal(h.text().disabled,false);assert.equal(h.w.document.querySelector('[data-message-id="1"] p').textContent,body.text);
 assert.match(h.w.document.getElementById('platformMessageStatus').textContent,/отправлено/);assert.equal(h.w.localStorage.length,0);
});

test('ambiguous send retry preserves UUID while an edited draft gets a new UUID',async t=>{
 const h=harness(t);await h.open();h.w.respond=(url,opts,normal)=>opts.method==='POST'&&new URL(url).pathname.endsWith('/messages')?Promise.reject(Error('network')):normal(url,opts);
 h.type('Keep draft');h.submit();await settle();assert.equal(h.text().value,'Keep draft');assert.match(h.w.document.getElementById('platformMessageSendError').textContent,/не продублируется/);
 h.submit();await settle();assert.equal(h.sends().length,2);assert.equal(JSON.parse(h.sends()[0].options.body).client_message_id,JSON.parse(h.sends()[1].options.body).client_message_id);
 h.type('Edited draft');h.submit();await settle();assert.notEqual(JSON.parse(h.sends()[1].options.body).client_message_id,JSON.parse(h.sends()[2].options.body).client_message_id);
});

test('secure random fallback works without randomUUID',async t=>{
 const h=harness(t);Object.defineProperty(h.w.crypto,'randomUUID',{value:undefined});await h.open();h.type('Secure fallback');h.submit();await settle();
 assert.match(JSON.parse(h.sends()[0].options.body).client_message_id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('Enter sends and Shift Enter or IME Enter does not send',async t=>{
 const h=harness(t);await h.open();h.type('Keyboard message');
 h.text().dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'Enter',shiftKey:true,bubbles:true,cancelable:true}));
 h.text().dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}));await settle();assert.equal(h.sends().length,0);
 h.text().dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await settle();assert.equal(h.sends().length,1);
});

for(const locale of ['ru','ge'])
test('readonly state, empty/oversized drafts and safe errors in '+locale,async t=>{
 const h=harness(t,{lang:locale,conversation:{can_send:false,can_send_reason:'participant_unavailable'}});await h.open();assert.equal(h.text(),null);assert.match(h.w.document.getElementById('platformMessageThread').textContent,locale==='ge'?/მხოლოდ წასაკითხად/:/только для чтения/);
 h.state.conversation=conversation();await h.w.openPlatformChat({deal_id:14});await settle();
 for(const text of ['   ','x'.repeat(3001)]){h.type(text);h.submit();await settle();}assert.equal(h.sends().length,0);
 h.w.respond=(url,opts,normal)=>opts.method==='POST'&&new URL(url).pathname.endsWith('/messages')?response({detail:'SQL secret <script>bad()</script>'},500):normal(url,opts);
 h.type('Safe failure');h.submit();await settle();assert.doesNotMatch(h.w.document.getElementById('platformMessages').textContent,/SQL|secret|bad\(\)/);assert.equal(h.text().value,'Safe failure');
 assert.equal(h.w.document.getElementById('cabMessagesLabel').textContent,locale==='ge'?'💬 შეტყობინებები':'💬 Сообщения');
});

test('bounded timeout covers hanging response JSON without AbortSignal.timeout',async t=>{
 const h=harness(t);await h.open();h.w.AbortSignal.timeout=undefined;
 h.w.respond=(url,opts,normal)=>opts.method==='POST'&&new URL(url).pathname.endsWith('/messages')?{ok:true,status:201,json:()=>new Promise(()=>{})}:normal(url,opts);
 h.type('Timed message');h.submit();await settle();assert.equal(h.sends().length,1);
 for(const timer of [...h.timeouts.values()])if(timer.ms===15000)timer.fn();await settle();
 assert.equal(h.text().disabled,false);assert.equal(h.text().value,'Timed message');assert.match(h.w.document.getElementById('platformMessageSendError').textContent,/не продублируется/);
});

test('older pagination preserves ascending order and explicit before cursor',async t=>{
 const h=harness(t);await settle();h.w.respond=(url,opts,normal)=>{
  const u=new URL(url);if(u.pathname.endsWith('/messages')&&opts.method!=='POST')return response({conversation:conversation(),messages:u.searchParams.has('before_id')?[message(1),message(2)]:[message(3),message(4)],has_more:!u.searchParams.has('before_id'),next_before_id:u.searchParams.has('before_id')?null:3});return normal(url,opts);
 };await h.open();h.w.document.querySelector('.platform-message-older').click();await settle();
 assert.deepEqual([...h.w.document.querySelectorAll('[data-message-id]')].map(el=>el.dataset.messageId),['1','2','3','4']);assert.ok(h.requests().some(c=>c.url.includes('before_id=3')));
});

test('poll catches up after pages and never marks read while scrolled up or background',async t=>{
 const h=harness(t,{messages:[message(1)]});await h.open();const baseline=h.reads().length;
 const log=h.w.document.getElementById('platformMessageLog');Object.defineProperties(log,{scrollHeight:{value:1000},clientHeight:{value:100}});log.scrollTop=20;
 h.state.messages.push(message(2));await h.tick(7000);assert.equal(h.reads().length,baseline);assert.ok(h.w.document.querySelector('[data-message-id="2"]'));
 await h.hide();const count=h.requests().length;await h.tick(7000);await h.tick(30000);assert.equal(h.requests().length,count);assert.equal(h.intervals.size,0);
 await h.reveal();assert.equal(h.intervals.size,2);
});

for(const direction of ['up','down'])
test('pending poll respects current scroll intent when the user scrolls '+direction,async t=>{
 const h=harness(t,{messages:[message(1)]}),held=deferred();
 Object.defineProperties(h.w.HTMLElement.prototype,{
  scrollHeight:{configurable:true,get(){return this.id==='platformMessageLog'?this.querySelectorAll('[data-message-id]').length*500:0;}},
  clientHeight:{configurable:true,get(){return this.id==='platformMessageLog'?100:0;}}
 });
 await h.open();const readsBefore=h.reads().length,log=h.w.document.getElementById('platformMessageLog');
 log.scrollTop=direction==='up'?log.scrollHeight-log.clientHeight:0;
 h.w.respond=(url,opts,normal)=>url.includes('after_id=')?held.promise:normal(url,opts);
 await h.tick(7000);
 log.scrollTop=direction==='up'?50:log.scrollHeight-log.clientHeight;
 held.resolve(response({conversation:conversation({unread_count:1}),messages:[message(2)],has_more:false,next_before_id:null,has_more_after:false}));await settle();
 const updated=h.w.document.getElementById('platformMessageLog');assert.ok(updated.querySelector('[data-message-id="2"]'));
 if(direction==='up'){
  assert.equal(updated.scrollTop,50,'Incoming text must preserve the position selected while the request was pending');
  assert.equal(h.reads().length,readsBefore,'Incoming text below the visible history must stay unread');
  updated.dispatchEvent(new h.w.Event('scroll'));await settle();assert.equal(h.reads().length,readsBefore,'The independent read guard must still reject a scrolled-up log');
 }else{
  assert.ok(updated.scrollTop>=updated.scrollHeight-updated.clientHeight,'Returning to the latest text must continue following incoming messages');
  assert.equal(h.reads().length,readsBefore+1);assert.deepEqual(JSON.parse(h.reads().at(-1).options.body),{last_read_message_id:2});
 }
});

test('poll uses fetched cursor after own send so unseen incoming messages are not skipped',async t=>{
 const h=harness(t,{messages:[message(1)]});await h.open();h.state.messages.push(message(2,'Arrived before own send'));
 h.type('Own message');h.submit();await settle();
 assert.deepEqual([...h.w.document.querySelectorAll('[data-message-id]')].map(el=>el.dataset.messageId),['1','2','3']);
 assert.ok(h.requests().some(c=>c.url.includes('after_id=1')));
});

test('session reset clears private DOM, drafts, timers and ignores a late send response',async t=>{
 const h=harness(t),held=deferred();await h.open();
 h.w.respond=(url,opts,normal)=>opts.method==='POST'&&new URL(url).pathname.endsWith('/messages')?held.promise:normal(url,opts);
 h.type('Private text');h.submit();await settle();h.w.CaucasMessages.reset();h.w.user={userId:9};h.w.token='token-b';h.w.CaucasMessages.start();await settle();
 held.resolve(response({message:message(1,'Private text',7),conversation:conversation()},201));await settle();
 assert.doesNotMatch(h.w.document.getElementById('platformMessages').textContent,/Private text/);assert.equal(h.text(),null);assert.equal(h.w.localStorage.length,0);
 assert.equal(h.intervals.size,1);assert.equal(h.sends().length,1);
});

test('late source or thread responses cannot render into a newly opened conversation',async t=>{
 const h=harness(t),held=deferred();await settle();
 h.w.respond=(url,opts,normal)=>opts.method==='POST'&&JSON.parse(opts.body).transport_request_id?held.promise:normal(url,opts);
 const old=h.w.openPlatformChat({transport_request_id:11});await settle();await h.w.openPlatformChat({deal_id:13});await settle();
 held.resolve(response({conversation:conversation({id:99,subject:'Stale private route'})}));await old;await settle();
 assert.equal(h.w.document.getElementById('platformMessageThread').dataset.conversationId,'41');assert.doesNotMatch(h.w.document.getElementById('platformMessages').textContent,/Stale private route/);
});

test('nonparticipant and malformed history show safe retry without composer',async t=>{
 for(const type of ['forbidden','invalid']){
  const h=harness(t);await settle();h.w.respond=(url,opts,normal)=>new URL(url).pathname.endsWith('/messages')?(type==='forbidden'?response({detail:'private'},403):response({conversation:conversation(),messages:[message(1,'wrong',8,99)],has_more:false,next_before_id:null})):normal(url,opts);
  await h.open();assert.equal(h.text(),null);assert.match(h.w.document.getElementById('platformMessages').textContent,/Повторить/);assert.doesNotMatch(h.w.document.getElementById('platformMessages').textContent,/private|wrong/);
 }
});

test('repeated visibility/start calls do not overlap list requests or leak polling timers',async t=>{
 const h=harness(t),held=deferred();await settle();h.w.respond=()=>held.promise;
 h.w.CaucasMessages.start();h.w.CaucasMessages.start();h.w.CaucasMessages.visibilityChanged();await settle();assert.equal(h.intervals.size,1);
 const count=h.requests().length;await h.tick(30000);await h.tick(30000);assert.equal(h.requests().length,count);
 h.w.CaucasMessages.reset();assert.equal(h.intervals.size,0);held.resolve(response({conversations:[conversation({subject:'Stale inbox'})],total:1,unread_total:0}));await settle();assert.equal(h.w.document.getElementById('platformMessages').textContent,'');
});

test('source buttons are context-only, localized and preserve existing acceptance controls',t=>{
 const h=harness(t);h.w.esc=value=>String(value);h.w.publicUserName=value=>String(value);h.w.TRANSLATIONS={ru:{},ge:{}};
 h.w.eval(slice('function platformChatButton(','function renderCabLoads('));
 h.w.eval(slice('// Transport request acceptance state belongs','window.rejectTransportReq ='));
 h.w.document.body.insertAdjacentHTML('beforeend','<div id="myTransportRequestsIn"></div><div id="myTransportRequestsOut"></div>');
 h.w.eval(slice('function renderMyTransportRequestsOut(','window.cancelMyTransportReq ='));
 h.w.renderIncomingTransportRequests([{id:11,status:'pending',_offer:{status:'active'}}]);
 assert.ok(h.w.document.querySelector('[data-transport-accept="11"]'));assert.ok(h.w.document.querySelector('[data-platform-chat-source="transport_request_id"][data-platform-chat-id="11"]'));
 h.w.lang='ge';h.w.renderMyTransportRequestsOut([{id:12,status:'accepted',transport_offer_id:2}]);assert.equal(h.w.document.querySelector('#myTransportRequestsOut [data-platform-chat-source]').textContent,'💬 მიწერა');
 assert.equal(h.w.platformChatButton('user_id',8),'');assert.equal(h.w.platformChatButton('deal_id','8;alert(1)'),'');
 assert.match(html,/id="cabMessagesTab"/);assert.match(html,/messages\.js\?v=/);
});

test('server history accepts 3000 Unicode code points without rejecting emoji text',async t=>{
 const text='😀'.repeat(3000),h=harness(t,{messages:[message(1,text)]});await h.open();
 assert.equal(h.w.document.querySelector('[data-message-id="1"] p').textContent,text);assert.ok(h.text());
 assert.equal(h.requests().every(c=>c.options.redirect==='error'),true);
});

test('session reset cancels bounded request timers even without AbortController',async t=>{
 const h=harness(t);await h.open();h.w.AbortController=undefined;h.w.respond=()=>new Promise(()=>{});h.type('Pending draft');h.submit();await settle();
 assert.ok(h.timeouts.size>0);h.w.CaucasMessages.reset();await settle();assert.equal(h.timeouts.size,0);assert.equal(h.intervals.size,0);assert.equal(h.w.document.getElementById('platformMessages').textContent,'');
});

test('older history failure retry repeats before cursor rather than polling newer messages',async t=>{
 const h=harness(t);await settle();let fail=true;
 h.w.respond=(url,opts,normal)=>{const u=new URL(url);if(u.pathname.endsWith('/messages')&&opts.method!=='POST'){
  if(u.searchParams.has('before_id'))return fail?response({},503):response({conversation:conversation(),messages:[message(1)],has_more:false,next_before_id:null});
  return response({conversation:conversation(),messages:[message(2)],has_more:true,next_before_id:2});
 }return normal(url,opts);};await h.open();h.w.document.querySelector('.platform-message-older').click();await settle();
 assert.match(h.w.document.getElementById('platformMessageThread').textContent,/Повторить/);fail=false;
 const retry=[...h.w.document.querySelectorAll('#platformMessageThread button')].find(el=>el.textContent==='Повторить');retry.click();await settle();
 assert.equal(h.requests().filter(c=>c.url.includes('before_id=2')).length,2);assert.ok(h.w.document.querySelector('[data-message-id="1"]'));
});

test('poll follows has_more_after and deduplicates idempotent send replay',async t=>{
 const h=harness(t,{messages:[message(1)]});await h.open();
 h.w.respond=(url,opts,normal)=>{const u=new URL(url);if(u.searchParams.has('after_id')){const after=Number(u.searchParams.get('after_id'));return response({conversation:conversation(),messages:after===1?[message(2)]:after===2?[message(3)]:[],has_more:false,next_before_id:null,has_more_after:after===1});}return normal(url,opts);};
 await h.tick(7000);assert.deepEqual([...h.w.document.querySelectorAll('[data-message-id]')].map(el=>el.dataset.messageId),['1','2','3']);assert.ok(h.requests().some(c=>c.url.includes('after_id=2')));
});

test('a read acknowledgement updates unread and bell, stale inbox cannot restore old badge',async t=>{
 const h=harness(t,{rows:[conversation({unread_count:1})],messages:[message(1)]}),held=deferred();await settle();let inboxCalls=0,bell=0;
 h.w.refreshNotifications=()=>{bell++;};
 h.w.respond=(url,opts,normal)=>{const u=new URL(url);if(u.pathname==='/api/conversations'&&!opts.method){inboxCalls++;if(inboxCalls===1)return held.promise;return response({conversations:[conversation()],total:1,unread_total:0});}return normal(url,opts);};
 await h.open();held.resolve(response({conversations:[conversation({unread_count:1})],total:1,unread_total:1}));await settle();
 assert.equal(h.w.document.getElementById('cabMessagesBadge').hidden,true);assert.equal(bell,1);assert.ok(inboxCalls>=2);
});

test('poll does not overlap itself and language rerender preserves composer focus and draft',async t=>{
 const h=harness(t),held=deferred();await h.open();h.type('Unsent private draft');h.text().focus();h.text().setSelectionRange(6,12);
 h.w.lang='ge';h.w.CaucasMessages.refreshLanguage();assert.equal(h.text().value,'Unsent private draft');assert.equal(h.w.document.activeElement,h.text());assert.equal(h.text().selectionStart,6);
 h.w.respond=(url,opts,normal)=>url.includes('after_id=')?held.promise:normal(url,opts);await h.tick(7000);await h.tick(7000);assert.equal(h.requests().filter(c=>c.url.includes('after_id=')).length,1);
 held.resolve(response({conversation:conversation(),messages:[],has_more:false,next_before_id:null,has_more_after:false}));await settle();assert.equal(h.text().value,'Unsent private draft');assert.equal(h.w.document.activeElement,h.text());
});

test('typed new-message notification opens only after same-owner guard and retains neutral text',async t=>{
 const h=harness(t);await settle();
 Object.assign(h.w,{_notifs:[],_orders:[],currentUserId:7,esc:value=>String(value),TRANSLATIONS:{ru:{},ge:{}},opened:[]});
 h.w.document.body.insertAdjacentHTML('beforeend','<div id="notifPanel"></div><div id="notifList"></div><span id="notifBadge"></span>');
 h.w.eval(slice('let _notificationOwner=','function toggleNotifs('));
 const notif={id:1,type:'new_message',created_at:'2026-12-06T10:00:00Z',read_at:null,data:{conversation_id:41,actor_name:'Must never show'},target:{type:'conversation',id:41}};
 const held=deferred();h.w.fetch=async(url,opts)=>opts.method==='POST'?held.promise:response({notifications:[notif],unread_count:1});
 h.w.openPlatformConversation=id=>h.w.opened.push(id);await h.w.refreshNotifications();
 assert.match(h.w.document.getElementById('notifList').textContent,/Новое сообщение/);assert.doesNotMatch(h.w.document.getElementById('notifList').textContent,/Must never show/);
 const pending=h.w.openNotification('server:1');await settle();h.w.user={userId:9};h.w.token='token-b';held.resolve(response({ok:true}));await pending;assert.deepEqual(h.w.opened,[]);
});

test('current-owner typed notification opens canonical conversation and rejects a mismatched target',async t=>{
 const h=harness(t);await settle();Object.assign(h.w,{_notifs:[],_orders:[],currentUserId:7,esc:value=>String(value),TRANSLATIONS:{ru:{},ge:{}},opened:[]});
 h.w.eval(slice('let _notificationOwner=','function toggleNotifs('));h.w.openPlatformConversation=id=>h.w.opened.push(id);
 let mismatched=false;
 h.w.fetch=async(url,opts)=>response(opts.method==='POST'?{ok:true,id:1,read_at:'2026-12-06T10:01:00Z',unread_count:0}:{notifications:[{id:1,type:'new_message',created_at:'2026-12-06T10:00:00Z',read_at:null,data:{conversation_id:41},target:{type:'conversation',id:mismatched?42:41}}],unread_count:1});
 await h.w.refreshNotifications();await h.w.openNotification('server:1');assert.deepEqual(h.w.opened,[41]);
 mismatched=true;await h.w.refreshNotifications();await h.w.openNotification('server:1');assert.deepEqual(h.w.opened,[41]);
});

test('incoming/outgoing cargo responses and old completed deals expose only their server context',async t=>{
 const h=harness(t);Object.assign(h.w,{esc:value=>String(value),publicUserName:value=>String(value||''),TRANSLATIONS:{ru:{},ge:{}},currentUserId:7,
  _myLoads:[{id:20,from:'Тбилиси',to:'Батуми',kg:100,type:'tent'}],_loadResponses:{20:[{id:12,name:'Carrier',status:'pending'}]},
  _orders:[{id:14,serverId:14,loadId:20,status:'accepted',title:'Тбилиси → Батуми'},{id:15,status:'pending',title:'Local-only draft'}],
  _deals:[{id:16,status:'completed',shipper_id:7,carrier_id:8,shipper:{id:7,name:'Owner'},carrier:{id:8,name:'Carrier'}}],
  renderDealCounterpartyContacts:()=>'',renderDealReviews:()=>'',renderDealDocumentState:()=>'',dealCanRate:()=>false});
 h.w.document.body.insertAdjacentHTML('beforeend','<div id="myLoadsList"></div><div id="myResponsesList"></div><div id="myDealsList"></div>');
 h.w.eval(slice('function platformChatButton(','function dealPhoneHref('));h.w.eval(slice('function dealViewerRole(','function renderDealDocumentState('));h.w.eval(slice('function dealOrderPending(','function showSection('));
 h.w.renderCabLoads();h.w.renderCabResponses();h.w.renderCabDeals();
 assert.ok(h.w.document.querySelector('#myLoadsList [data-platform-chat-source="response_id"][data-platform-chat-id="12"]'));
 assert.ok(h.w.document.querySelector('#myResponsesList [data-platform-chat-source="response_id"][data-platform-chat-id="14"]'));
 assert.equal(h.w.document.querySelector('#myResponsesList [data-platform-chat-id="15"]'),null);
 assert.ok(h.w.document.querySelector('#myDealsList [data-platform-chat-source="deal_id"][data-platform-chat-id="16"]'));
});
