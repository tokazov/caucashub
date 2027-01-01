import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const {JSDOM}=createRequire(import.meta.url)('jsdom');
const script=readFileSync(new URL('../../../frontend/messages.js',import.meta.url),'utf8');
const settle=()=>new Promise(resolve=>setImmediate(resolve));

// Only the conversation API is replaced. Exercise the shipped UI and its event handlers.
async function inbox(t,lang='ru'){
 const {window:w}=new JSDOM('<section id="sec-orders" class="active"><div id="cabTab-messages"><div id="platformMessages"></div></div></section>',{
  url:'https://fixture.invalid/',runScripts:'outside-only',pretendToBeVisual:true
 });
 t.after(()=>{w.CaucasMessages.reset();w.close();});
 const rows=[
  {id:31,source_type:'transport',subject:'Тбилиси → Батуми',counterparty:{id:41,name:'Нино <img src=x>'},unread_count:0},
  {id:32,source_type:'cargo',subject:'Поти → Кутаиси',counterparty:{id:42,name:'გიორგი'},unread_count:2}
 ].map(row=>({...row,source_id:row.id+100,can_send:true,deal_id:null,last_message:null}));
 const sent=[],unexpected=[],find=selector=>w.document.querySelector(selector);
 Object.assign(w,{lang,user:{id:7},getToken:()=>String(w.user.id),scrollTo:()=>{},setInterval:()=>1,API_BASE:w.location.origin});
 w.fetch=async(url,{method='GET',body})=>{
  const path=new URL(url).pathname;
  const ok=data=>({ok:true,json:async()=>data});
  if(path==='/api/conversations'&&method==='GET')return ok({conversations:rows,total:rows.length,unread_total:2});
  const conversation=rows.find(row=>path==='/api/conversations/'+row.id+'/messages');
  if(conversation&&method==='GET')return ok({conversation,messages:[],has_more:false,has_more_after:false});
  if(conversation&&method==='POST'){
   const {text}=JSON.parse(body);sent.push([conversation.id,text]);
   return ok({conversation,message:{id:1,text,sender_id:w.user.id,conversation_id:conversation.id,created_at:'2026-12-06T10:00:00Z'}});
  }
  unexpected.push(path);throw Error('Unexpected fixture request');
 };
 t.after(()=>assert.deepEqual(unexpected,[]));
 w.eval(script);await settle();
 return {w,find,sent,
  open:async id=>{assert.equal(await w.openPlatformConversation(id),true);await settle();},
  type:(selector,value)=>{const el=find(selector);el.value=value;el.dispatchEvent(new w.Event('input',{bubbles:true}));},
  ids:()=>[...w.document.querySelectorAll('.platform-conversation[data-conversation-id]')].map(el=>Number(el.dataset.conversationId))
 };
}

for(const lang of ['ru','ge'])test(lang+': quick phrases fill the editor without sending, details render as text',async t=>{
 const {open,find,sent}=await inbox(t,lang);
 await open(31);
 find('.platform-message-quick').click();
 const phrase=find('.platform-message-phrase');
 const text=phrase.textContent.trim();
 assert.match(text,lang==='ge'?/[ა-ჰ]/:/[а-я]/i);
 phrase.click();await settle();
 assert.equal(find('#platformMessageText').value,text);
 assert.deepEqual(sent,[]);
 find('.platform-message-details').click();
 const sheet=find('.platform-message-sheet');
 assert.match(sheet.textContent,lang==='ge'?/ტრანსპორტ/:/транспорт/i);
 assert.match(sheet.textContent,/Нино/);
 assert.equal(find('#platformMessages img'),null);
 assert.equal(find('#platformMessageText').value,text);
 assert.deepEqual(sent,[]);
});

test('drafts belong to one conversation, clear on success and never cross sessions',async t=>{
 const {open,find,type,w,sent}=await inbox(t);
 const editor='#platformMessageText';
 await open(31);type(editor,'First draft');
 await open(32);assert.equal(find(editor).value,'');type(editor,'Second draft');
 await open(31);assert.equal(find(editor).value,'First draft');
 find('.platform-message-send').click();await settle();
 assert.deepEqual(sent,[[31,'First draft']]);
 await open(32);assert.equal(find(editor).value,'Second draft');
 await open(31);assert.equal(find(editor).value,'');
 assert.equal(w.localStorage.length+w.sessionStorage.length,0);
 w.CaucasMessages.reset();w.user={id:8};w.CaucasMessages.start();
 await open(32);assert.equal(find(editor).value,'');
 assert.doesNotMatch(w.document.body.textContent,/Second draft/);
});

test('name and route search combine with unread, and reset clears the private query',async t=>{
 const {find,type,ids,w,sent}=await inbox(t);
 const search='#platformConversationSearch';
 assert.deepEqual(ids(),[31,32]);
 type(search,'БАТУМИ');assert.deepEqual(ids(),[31]);
 find('[data-chat-filter="unread"]').click();assert.deepEqual(ids(),[]);
 type(search,'გიორგი');assert.deepEqual(ids(),[32]);
 find('.platform-search-clear').click();assert.deepEqual(ids(),[32]);
 type(search,'Поти');w.CaucasMessages.reset();w.user={id:9};w.CaucasMessages.start();await settle();
 assert.equal(find(search).value,'');
 assert.deepEqual(ids(),[31,32]);
 assert.deepEqual(sent,[]);
});

for(const edited of [false,true])test('late confirmation after switching threads preserves newer draft: '+edited,async t=>{
 const {w,open,type,find,sent}=await inbox(t);
 const original=w.fetch,editor='#platformMessageText';
 let release;
 const pause=new Promise(resolve=>{release=resolve;});
 w.fetch=async(url,opts)=>{
  const result=await original(url,opts);
  if(opts.method==='POST'&&url.endsWith('/messages'))await pause;
  return result;
 };
 await open(31);type(editor,'Sent once');find('.platform-message-send').click();await settle();
 assert.equal(find(editor).disabled,true);
 await open(32);type(editor,'Private B');
 await open(31);
 if(edited)type(editor,'Keep my edit');
 release();await settle();
 assert.equal(find(editor).value,edited?'Keep my edit':'');
 await open(32);assert.equal(find(editor).value,'Private B');
 await open(31);assert.equal(find(editor).value,edited?'Keep my edit':'');
 assert.deepEqual(sent,[[31,'Sent once']]);
});

test('mobile Enter keeps the native line break until an explicit send',async t=>{
 const {w,open,type,find,sent}=await inbox(t);
 w.innerWidth=390;
 const editor='#platformMessageText';
 await open(31);type(editor,'Первая строка');
 const enter=new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true});
 find(editor).dispatchEvent(enter);await settle();
 assert.equal(enter.defaultPrevented,false);assert.deepEqual(sent,[]);
 // jsdom does not perform the browser's default textarea insertion.
 const value='Первая строка\nმეორე ხაზი';
 type(editor,value);find('.platform-message-send').click();await settle();
 assert.deepEqual(sent,[[31,value]]);
});
