/* Private, context-bound conversations. Message content is kept in memory only. */
(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 const positive=value=>Number.isSafeInteger(Number(value))&&Number(value)>0&&/^[1-9]\d*$/.test(String(value));
 const tr=(ru,ge)=>typeof lang!=='undefined'&&lang==='ge'?ge:ru;
 const visible=()=>document.visibilityState!=='hidden';
 let epoch=0,session=null,thread=null,threadSequence=0,listPending=null,listTimer=null,chatTimer=null,layoutActive=false;
 let conversations=[],total=0,unread=0,listError='',listLoading=false,listOffset=0,listRevision=0;
 const requests=new Set();
 function identity(){
  const owner=typeof user!=='undefined'?user:null,token=typeof getToken==='function'?getToken():null;
  const id=owner&&(owner.userId??owner.id??(typeof currentUserId!=='undefined'?currentUserId:null));
  return owner&&token&&positive(id)?{owner,token,id:Number(id),epoch}:null;
 }
 function current(snapshot){const now=identity();return !!snapshot&&!!now&&snapshot===session&&now.owner===snapshot.owner&&now.token===snapshot.token&&now.id===snapshot.id&&snapshot.epoch===epoch;}
 function currentThread(snapshot,target){return !!target&&current(snapshot)&&thread===target&&target.sequence===threadSequence;}
 function clearTimers(){clearInterval(listTimer);clearInterval(chatTimer);listTimer=chatTimer=null;}
 function reset(){
  ++epoch;++threadSequence;clearTimers();requests.forEach(request=>request.cancel());requests.clear();
  session=null;thread=null;listPending=null;layoutActive=false;++listRevision;conversations=[];total=unread=listOffset=0;listError='';listLoading=false;
  const root=$('platformMessages');if(root)root.replaceChildren();
  document.body.classList.remove('platform-chat-mobile-active','platform-chat-active');
  root?.style.removeProperty('--platform-chat-height');root?.style.removeProperty('--platform-chat-desktop-height');
  const badge=$('cabMessagesBadge');if(badge){badge.textContent='';badge.hidden=true;badge.style.display='none';}
 }
 function ensure(){
  const now=identity();if(!now){if(session)reset();return null;}
  if(!current(session)){reset();session={...now,epoch};}
  return session;
 }
 function tabVisible(){return visible()&&$('cabTab-messages')?.style.display!=='none'&&!!$('sec-orders')?.classList.contains('active');}
 function chatVisible(target=thread){return !!target&&tabVisible()&&thread===target;}
 function fitLayout(reveal=false){
  const root=$('platformMessages'),open=current(session)&&chatVisible(),active=open&&window.innerWidth<=768;
  document.body.classList.toggle('platform-chat-active',!!open);
  const activating=!!active&&!layoutActive;layoutActive=!!active;
  document.body.classList.toggle('platform-chat-mobile-active',!!active);
  if(!root)return;
  if(!active)root.style.removeProperty('--platform-chat-height');
  if(!open||active)root.style.removeProperty('--platform-chat-desktop-height');
  if(!open||(!active&&!reveal))return;
  const viewport=window.visualViewport,height=viewport?.height||window.innerHeight,top=viewport?.offsetTop||0;
  if(!Number.isFinite(height)||height<=0)return;
  let safeTop=top+8,bottom=top+height;
  const scope=document.querySelector('.scope-bar')?.parentElement;
  for(const bar of [document.querySelector('.header'),scope])if(bar){
   const rect=bar.getBoundingClientRect(),position=getComputedStyle(bar).position;
   if(['fixed','sticky'].includes(position)&&rect.height>0&&rect.bottom>top&&rect.top<bottom)safeTop=Math.max(safeTop,rect.bottom+8);
  }
  const nav=document.querySelector('.bnav');if(nav&&getComputedStyle(nav).display!=='none'){
   const rect=nav.getBoundingClientRect();if(rect.height>0&&rect.bottom>top&&rect.top<bottom)bottom=Math.min(bottom,rect.top);
  }
  let rect=root.getBoundingClientRect();
  // A focused editor can pan the thread behind sticky navigation. Reposition
  // only on explicit open or resize, never on a background polling interval.
  const tooShort=bottom-Math.max(safeTop,rect.top)<(active?260:360);
  if((reveal||activating)&&(rect.top<safeTop-1||(tooShort&&rect.top>safeTop+1))){
   const next=Math.max(0,window.scrollY+rect.top-safeTop);
   if(Math.abs(next-window.scrollY)>1){window.scrollTo({top:next,left:window.scrollX,behavior:'instant'});rect=root.getBoundingClientRect();}
  }
  const follow=nearBottom();
  root.style.setProperty(active?'--platform-chat-height':'--platform-chat-desktop-height',Math.max(0,bottom-Math.max(safeTop,rect.top)-8)+'px');
  const log=$('platformMessageLog');if(follow&&log)log.scrollTop=log.scrollHeight;
 }
 async function api(path,options={},snapshot=session){
  if(!current(snapshot))throw Error('stale');
  const controller=typeof AbortController==='function'?new AbortController():null;
  let timeout,cancel;
  const cancellation=new Promise((_,reject)=>{cancel=()=>{controller?.abort();reject(Error('stale'));};});
  const request={cancel};requests.add(request);
  try{
   return await Promise.race([
    (async()=>{
     const response=await fetch((typeof API_BASE!=='undefined'?API_BASE:'')+path,{...options,credentials:'omit',cache:'no-store',redirect:'error',
      headers:{Accept:'application/json',...(options.body?{'Content-Type':'application/json'}:{}),Authorization:'Bearer '+snapshot.token},...(controller?{signal:controller.signal}:{})});
     if(!current(snapshot))throw Error('stale');
     if(!response.ok)throw Error(response.status===401||response.status===403?'forbidden':'unavailable');
     const body=await response.json();
     if(!current(snapshot))throw Error('stale');
     if(!body||typeof body!=='object'||Array.isArray(body))throw Error('invalid');
     return body;
    })(),
    new Promise((_,reject)=>{timeout=setTimeout(()=>{controller?.abort();reject(Error('timeout'));},15000);}),cancellation
   ]);
  }finally{clearTimeout(timeout);requests.delete(request);}
 }
 function element(tag,className,text){const el=document.createElement(tag);if(className)el.className=className;if(text!==undefined)el.textContent=String(text);return el;}
 function button(text,action,className='cab-btn'){const el=element('button',className,text);el.type='button';el.addEventListener('click',action);return el;}
 function avatar(name){
  const initials=name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]||'').join('').toUpperCase();
  const el=element('span','platform-chat-avatar',initials);el.setAttribute('aria-hidden','true');return el;
 }
 function icon(path){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),line=document.createElementNS(ns,'path');
  svg.setAttribute('aria-hidden','true');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','22');svg.setAttribute('height','22');
  line.setAttribute('d',path);line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');line.setAttribute('stroke-width','1.8');
  line.setAttribute('stroke-linejoin','round');line.setAttribute('stroke-linecap','round');svg.append(line);return svg;
 }
 function messageError(error){return error?.message==='forbidden'?tr('Переписка недоступна. Проверьте вход в аккаунт.','მიმოწერა მიუწვდომელია. შეამოწმეთ ანგარიშში შესვლა.'):tr('Не удалось загрузить сообщения. Повторите попытку.','შეტყობინებები ვერ ჩაიტვირთა. სცადეთ ხელახლა.');}
 function date(value){const d=new Date(value);return Number.isFinite(d.getTime())?d.toLocaleString(typeof lang!=='undefined'&&lang==='ge'?'ka-GE':'ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';}
 function conversationValid(row,id){return !!row&&positive(row.id)&&(!id||Number(row.id)===id)&&typeof row.subject==='string'&&!!row.counterparty&&positive(row.counterparty.id)&&typeof row.counterparty.name==='string'&&typeof row.can_send==='boolean'&&Number.isSafeInteger(row.unread_count)&&row.unread_count>=0;}
 function messageValid(row,id){return !!row&&positive(row.id)&&Number(row.conversation_id)===id&&positive(row.sender_id)&&typeof row.text==='string'&&[...row.text].length<=3000&&typeof row.created_at==='string';}
 function badge(){const el=$('cabMessagesBadge');if(el){el.textContent=unread>99?'99+':String(unread);el.hidden=unread===0;el.style.display=unread?'inline':'';}}
 function mergeConversation(row){
  const index=conversations.findIndex(c=>c.id===row.id);if(index<0){conversations.unshift(row);total=Math.max(total,conversations.length);}else conversations[index]=row;
 }
 function renderList(){
  const el=$('platformConversationList');if(!el||!current(session))return;
  const focusId=el.contains(document.activeElement)&&document.activeElement.dataset.conversationId;
  const oldScroll=el.scrollTop;el.replaceChildren();
  for(const row of conversations){
   const item=button('',()=>openId(row.id),'platform-conversation'+(thread?.conversation?.id===row.id?' active':''));item.dataset.conversationId=String(row.id);
   item.setAttribute('aria-pressed',String(item.classList.contains('active')));
   item.append(avatar(row.counterparty.name),element('strong','',row.counterparty.name),element('span','platform-conversation-route',row.subject));
   if(row.last_message)item.append(element('span','platform-conversation-preview',row.last_message.text));
   if(row.unread_count)item.append(element('span','cab-tab-badge',row.unread_count));
   el.append(item);
  }
  if(!conversations.length&&!listLoading&&!listError)el.append(element('p','platform-message-hint',tr('Переписки пока нет. Нажмите «Написать» в отклике или сделке.','მიმოწერა ჯერ არ არის. გამოხმაურებაში ან გარიგებაში დააჭირეთ „მიწერა“.')));
  if(listLoading&&(!conversations.length||listOffset))el.append(element('p','platform-message-hint',tr('Загружаем…','იტვირთება…')));
  if(listError){const error=element('p','platform-message-error',listError);error.setAttribute('role','alert');el.append(error,button(tr('Повторить','ხელახლა ცდა'),()=>loadList(listOffset)));}
  else if(conversations.length<total&&!listLoading)el.append(button(tr('Ещё переписки','მეტი მიმოწერა'),()=>loadList(conversations.length)));
  el.scrollTop=oldScroll;
  if(positive(focusId))el.querySelector('[data-conversation-id="'+focusId+'"]')?.focus({preventScroll:true});
 }
 function renderShell(){
  const root=$('platformMessages');if(!root||!current(session))return;
  root.className='platform-messages'+(thread?' has-thread':'');
  if(!$('platformConversationList')){
   const list=element('aside','platform-conversation-sidebar');list.append(element('h3','',tr('Сообщения','შეტყობინებები')));
   const rows=element('div');rows.id='platformConversationList';list.append(rows);
   const pane=element('section','platform-message-thread');pane.id='platformMessageThread';pane.setAttribute('aria-label',tr('Переписка','მიმოწერა'));
   root.append(list,pane);
  }
  const title=root.querySelector('aside h3');if(title)title.textContent=tr('Сообщения','შეტყობინებები');
  $('platformMessageThread').setAttribute('aria-label',tr('Переписка','მიმოწერა'));
  renderList();renderThread();badge();
  if(thread?.layoutReveal){thread.layoutReveal=false;fitLayout(true);}else fitLayout();
 }
 function nearBottom(){const log=$('platformMessageLog');return !!log&&log.scrollHeight-log.scrollTop-log.clientHeight<70;}
 function renderThread(){
  const pane=$('platformMessageThread');if(!pane||!current(session))return;
  const oldLog=$('platformMessageLog'),wasBottom=nearBottom(),oldTop=oldLog?.scrollTop||0;
  // Keep the editor mounted during polling. Detaching a focused textarea closes
  // software keyboards and interrupts composition even when focus is restored.
  const editor=thread?.conversation?.can_send&&pane.dataset.conversationId===String(thread.conversation.id)
   ?pane.querySelector('.platform-message-composer'):null;
  if(editor){for(const child of Array.from(pane.children))if(child!==editor)child.remove();}
  else pane.replaceChildren();
  const append=(...nodes)=>editor?editor.before(...nodes):pane.append(...nodes);
  pane.removeAttribute('data-conversation-id');
  if(!thread){pane.append(element('p','platform-message-hint',tr('Выберите переписку','აირჩიეთ მიმოწერა')));return;}
  const target=thread;
  const head=element('header','platform-message-heading');
  const back=button('',()=>{++threadSequence;thread=null;renderShell();visibilityChanged();},'cab-btn platform-message-back');
  back.title=tr('Все сообщения','ყველა შეტყობინება');back.setAttribute('aria-label',back.title);
  back.append(icon('M20 12H4m7-7-7 7 7 7'));head.append(back);
  if(target.conversation){
   pane.dataset.conversationId=String(target.conversation.id);
   const context=element('div','platform-chat-context');
   context.append(element('strong','',target.conversation.counterparty.name),element('span','',target.conversation.subject));
   head.append(avatar(target.conversation.counterparty.name),context);
  }
  append(head);
  const status=element('div','platform-message-status');status.id='platformMessageStatus';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  status.textContent=target.loading?tr('Загружаем переписку…','მიმოწერა იტვირთება…'):target.success?tr('Сообщение отправлено','შეტყობინება გაგზავნილია'):'';append(status);
  if(target.error){const error=element('p','platform-message-error',target.error);error.setAttribute('role','alert');append(error,button(tr('Повторить','ხელახლა ცდა'),()=>retryThread(target)));}
  if(!target.conversation)return;
  const log=element('div','platform-message-log');log.id='platformMessageLog';log.setAttribute('role','log');log.setAttribute('aria-label',tr('Сообщения переписки','მიმოწერის შეტყობინებები'));
  if(target.hasMore){const older=button(target.historyPending?tr('Загружаем…','იტვირთება…'):tr('Предыдущие сообщения','წინა შეტყობინებები'),()=>loadHistory(target),'cab-btn platform-message-older');older.disabled=!!target.historyPending;log.append(older);}
  for(const row of target.messages){const article=element('article','platform-message'+(Number(row.sender_id)===session.id?' own':''));article.dataset.messageId=String(row.id);article.append(element('p','',row.text),element('time','',date(row.created_at)));log.append(article);}
  if(!target.messages.length&&!target.loading)log.append(element('p','platform-message-hint',tr('Уточните детали перевозки в этой переписке.','ამ მიმოწერაში დააზუსტეთ გადაზიდვის დეტალები.')));
  append(log);
  log.addEventListener('scroll',()=>{if(currentThread(session,target)&&nearBottom())markRead(target);});
  if(!target.conversation.can_send)pane.append(element('p','platform-message-hint',target.conversation.can_send_reason==='participant_unavailable'?tr('Переписка доступна только для чтения: участник недоступен.','მიმოწერა მხოლოდ წასაკითხადაა: მონაწილე მიუწვდომელია.'):tr('Переписка доступна только для чтения: заявка больше недоступна.','მიმოწერა მხოლოდ წასაკითხადაა: განაცხადი აღარ არის ხელმისაწვდომი.')));
  else renderComposer(pane,target,editor);
  log.scrollTop=target.scrollToBottom||wasBottom?log.scrollHeight:oldTop;target.scrollToBottom=false;
 }
 function renderComposer(pane,target,editor){
  const form=editor||createComposer(target),text=form.querySelector('textarea'),submit=form.querySelector('button');
  if(!editor||target.success)text.value=target.draft;
  text.setAttribute('aria-label',tr('Текст сообщения','შეტყობინების ტექსტი'));text.placeholder=tr('Напишите сообщение…','დაწერეთ შეტყობინება…');text.disabled=target.sending;
  submit.title=target.sending?tr('Отправляем…','იგზავნება…'):tr('Отправить','გაგზავნა');submit.setAttribute('aria-label',submit.title);submit.disabled=target.sending;
  form.querySelector('small').textContent=target.draft.length+'/3000';
  if(!editor)pane.append(form);
  const error=element('div','platform-message-error');error.id='platformMessageSendError';error.setAttribute('role','alert');
  if(target.sendError){error.append(element('p','',target.sendError),button(tr('Повторить отправку','გაგზავნის გამეორება'),()=>send(target)));}pane.append(error);
 }
 function createComposer(target){
  const form=element('form','platform-message-composer');
  const text=element('textarea');text.id='platformMessageText';text.maxLength=3000;text.rows=1;
  text.addEventListener('input',()=>{if(!currentThread(session,target))return;target.draft=text.value;target.attempt=null;target.sendError='';target.success=false;const counter=$('platformMessageCount');if(counter)counter.textContent=text.value.length+'/3000';const error=$('platformMessageSendError');if(error)error.replaceChildren();});
  text.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();send(target);}});
  const controls=element('div','platform-message-controls'),counter=element('small','platform-message-hint',target.draft.length+'/3000');counter.id='platformMessageCount';
  const submit=button('',()=>send(target),'cab-btn primary');submit.id='platformMessageSend';
  submit.append(icon('M21 3 3 10l7.8 3.2L14 21 21 3ZM11 13 21 3'));controls.append(counter,submit);form.append(text,controls);
  form.addEventListener('submit',event=>{event.preventDefault();send(target);});return form;
 }
 async function loadList(offset=0){
  const snapshot=ensure();if(!snapshot||!visible()||listPending)return;
  listLoading=true;listError='';listOffset=offset;renderList();
  const pending={snapshot,revision:listRevision};listPending=pending;
  try{
   const data=await api('/api/conversations?limit=50&offset='+offset,{},snapshot);
   if(!current(snapshot)||listPending!==pending||pending.revision!==listRevision)return;
   if(!Array.isArray(data.conversations)||!data.conversations.every(row=>conversationValid(row))||!Number.isSafeInteger(data.total)||data.total<0||!Number.isSafeInteger(data.unread_total)||data.unread_total<0)throw Error('invalid');
   const unique=new Map((offset?conversations:[]).map(row=>[row.id,row]));data.conversations.forEach(row=>unique.set(row.id,row));conversations=[...unique.values()];total=data.total;unread=data.unread_total;badge();
  }catch(error){if(current(snapshot)&&listPending===pending)listError=messageError(error);}
  finally{if(current(snapshot)&&listPending===pending){listPending=null;listLoading=false;renderList();if(pending.revision!==listRevision)loadList();}}
 }
 function navigate(){
  if(typeof showSection==='function')showSection('orders',null);
  if(typeof switchCabTab==='function')switchCabTab('messages',$('cabMessagesTab'));
 }
 function newThread(context,id){return {context,requestedId:id||null,sequence:++threadSequence,conversation:null,messages:[],hasMore:false,nextBefore:null,loading:true,error:'',draft:'',attempt:null,sending:false,sendError:'',success:false,pollPending:false,pollCursor:0,caughtUp:false,historyPending:false,readPending:false,readId:0,scrollToBottom:true,layoutReveal:true};}
 async function open(context){
  const keys=['transport_request_id','response_id','deal_id'];if(!context||Object.keys(context).length!==1||!keys.some(key=>Object.prototype.hasOwnProperty.call(context,key)&&positive(context[key])))return false;
  const snapshot=ensure();if(!snapshot){if(typeof openAuth==='function')openAuth('login');return false;}
  const key=Object.keys(context)[0],source={[key]:Number(context[key])};
  if(thread?.loading&&JSON.stringify(thread.context)===JSON.stringify(source)){navigate();return false;}
  thread=newThread(source);const target=thread;navigate();renderShell();await initialize(snapshot,target);return currentThread(snapshot,target)&&!!target.conversation;
 }
 async function openId(value){
  if(!positive(value))return false;
  const snapshot=ensure();if(!snapshot)return false;
  const id=Number(value);if(thread?.conversation?.id===id&&!thread.error){navigate();visibilityChanged();return true;}
  thread=newThread(null,id);const target=thread;navigate();renderShell();await initialize(snapshot,target);return currentThread(snapshot,target)&&!!target.conversation;
 }
 async function initialize(snapshot,target){
  target.loading=true;target.error='';renderThread();
  try{
   let id=target.requestedId;
   if(!id){const data=await api('/api/conversations',{method:'POST',body:JSON.stringify(target.context)},snapshot);if(!currentThread(snapshot,target))return;if(!conversationValid(data.conversation))throw Error('invalid');id=Number(data.conversation.id);target.requestedId=id;}
   const data=await api('/api/conversations/'+id+'/messages?limit=50',{},snapshot);
   if(!currentThread(snapshot,target))return;
   validatePage(data,id);target.conversation=data.conversation;target.messages=data.messages;target.hasMore=data.has_more;target.nextBefore=data.next_before_id;
   target.pollCursor=Number(target.messages.at(-1)?.id||0);target.caughtUp=true;
   target.loading=false;target.layoutReveal=true;mergeConversation(target.conversation);renderShell();markRead(target);visibilityChanged();loadList();
  }catch(error){if(currentThread(snapshot,target)){target.loading=false;target.error=messageError(error);renderThread();}}
 }
 function validatePage(data,id){if(!conversationValid(data.conversation,id)||!Array.isArray(data.messages)||!data.messages.every(row=>messageValid(row,id))||typeof data.has_more!=='boolean'||(data.has_more&&!positive(data.next_before_id))||data.messages.some((row,index)=>index>0&&Number(row.id)<=Number(data.messages[index-1].id)))throw Error('invalid');}
 function retryThread(target){if(!currentThread(session,target))return;target.error='';if(target.retryKind==='history')loadHistory(target);else if(target.conversation)poll(target);else initialize(session,target);}
 async function loadHistory(target){
  const snapshot=session;if(!currentThread(snapshot,target)||!chatVisible(target)||target.historyPending||!target.hasMore||!positive(target.nextBefore))return;
  target.historyPending=true;target.error='';const before=Number(target.nextBefore);renderThread();
  try{
   const data=await api('/api/conversations/'+target.conversation.id+'/messages?before_id='+before+'&limit=50',{},snapshot);
   if(!currentThread(snapshot,target))return;validatePage(data,target.conversation.id);
   if(data.messages.some(row=>Number(row.id)>=before))throw Error('invalid');
   const log=$('platformMessageLog'),height=log?.scrollHeight||0,top=log?.scrollTop||0;
   const seen=new Set(target.messages.map(row=>row.id));target.messages=[...data.messages.filter(row=>!seen.has(row.id)),...target.messages];target.hasMore=data.has_more;target.nextBefore=data.next_before_id;target.historyPending=false;renderThread();
   const next=$('platformMessageLog');if(next)next.scrollTop=top+next.scrollHeight-height;
  }catch(error){if(currentThread(snapshot,target)){target.historyPending=false;target.retryKind='history';target.error=messageError(error);renderThread();}}
 }
 async function poll(target=thread){
  const snapshot=session;if(!currentThread(snapshot,target)||!chatVisible(target)||!target.conversation||target.pollPending||target.loading||target.historyPending)return;
  target.pollPending=true;
  try{
   let more=true,pages=0;
   while(more&&pages++<5&&currentThread(snapshot,target)&&chatVisible(target)){
    const last=target.pollCursor;
    const data=await api('/api/conversations/'+target.conversation.id+'/messages?after_id='+last+'&limit=50',{},snapshot);
    if(!currentThread(snapshot,target)||!chatVisible(target))return;validatePage(data,target.conversation.id);
    if(data.messages.some(row=>Number(row.id)<=Number(last)))throw Error('invalid');
    if(data.has_more_after===true&&!data.messages.length)throw Error('invalid');
    const seen=new Set(target.messages.map(row=>row.id));target.messages.push(...data.messages.filter(row=>!seen.has(row.id)));target.messages.sort((a,b)=>Number(a.id)-Number(b.id));
    target.pollCursor=Number(data.messages.at(-1)?.id||last);target.conversation=data.conversation;mergeConversation(data.conversation);more=data.has_more_after===true&&data.messages.length>0;
   }
   const followLatest=nearBottom();
   target.caughtUp=!more;target.error='';target.scrollToBottom=followLatest;renderShell();if(followLatest)markRead(target);
  }catch(error){if(currentThread(snapshot,target)&&chatVisible(target)){target.retryKind='poll';target.error=messageError(error);renderThread();}}
  finally{if(currentThread(snapshot,target))target.pollPending=false;}
 }
 async function markRead(target){
  const snapshot=session,last=target?.messages.filter(row=>Number(row.id)<=target.pollCursor).at(-1);
  if(!currentThread(snapshot,target)||!chatVisible(target)||!target.conversation||!target.caughtUp||target.loading||target.historyPending||target.readPending||!last||!nearBottom()||Number(last.id)<=target.readId)return;
  target.readPending=true;const id=Number(last.id),conversationId=target.conversation.id;
  try{
   const data=await api('/api/conversations/'+conversationId+'/read',{method:'POST',body:JSON.stringify({last_read_message_id:id})},snapshot);
   if(!currentThread(snapshot,target))return;
   if(data.ok!==true||!Number.isSafeInteger(data.unread_count)||data.unread_count<0)throw Error('invalid');
   const previous=conversations.find(row=>row.id===conversationId)?.unread_count||0;
   ++listRevision;unread=Math.max(0,unread-previous+data.unread_count);badge();
   target.readId=Math.max(target.readId,id);target.conversation={...target.conversation,unread_count:data.unread_count};mergeConversation(target.conversation);renderList();loadList();
   if(typeof refreshNotifications==='function'){try{Promise.resolve(refreshNotifications()).catch(()=>{});}catch{}}
  }catch(error){if(currentThread(snapshot,target)&&chatVisible(target)){const status=$('platformMessageStatus');if(status)status.textContent=tr('Не удалось отметить прочтение. Повторим при обновлении.','წაკითხვის მონიშვნა ვერ მოხერხდა. განახლებისას ხელახლა ვცდით.');}}
  finally{if(currentThread(snapshot,target))target.readPending=false;}
 }
 function uuid(){
  if(typeof crypto?.randomUUID==='function')return crypto.randomUUID();
  if(typeof crypto?.getRandomValues!=='function')throw Error('secure-random-unavailable');
  const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const h=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
 }
 async function send(target=thread){
  const snapshot=session;if(!currentThread(snapshot,target)||!chatVisible(target)||!target.conversation?.can_send||target.sending)return;
  const text=target.draft.trim();if(!text||text.length>3000){target.sendError=tr('Введите сообщение от 1 до 3000 символов.','შეიყვანეთ შეტყობინება 1-დან 3000 სიმბოლომდე.');renderThread();return;}
  try{if(!target.attempt||target.attempt.text!==text)target.attempt={text,id:uuid()};}catch{target.sendError=tr('Не удалось подготовить отправку. Обновите браузер.','გაგზავნა ვერ მომზადდა. განაახლეთ ბრაუზერი.');renderThread();return;}
  const attempt=target.attempt;target.sending=true;target.sendError='';target.success=false;renderThread();
  try{
   const data=await api('/api/conversations/'+target.conversation.id+'/messages',{method:'POST',body:JSON.stringify({text:attempt.text,client_message_id:attempt.id})},snapshot);
   if(!currentThread(snapshot,target)||target.attempt!==attempt)return;
   if(!messageValid(data.message,target.conversation.id)||data.message.text!==attempt.text||Number(data.message.sender_id)!==snapshot.id||!conversationValid(data.conversation,target.conversation.id))throw Error('invalid');
   if(!target.messages.some(row=>row.id===data.message.id))target.messages.push(data.message);target.messages.sort((a,b)=>Number(a.id)-Number(b.id));
   target.conversation=data.conversation;mergeConversation(data.conversation);target.draft='';target.attempt=null;target.success=true;target.sending=false;target.caughtUp=false;target.scrollToBottom=true;renderShell();poll(target);loadList();$('platformMessageText')?.focus();
  }catch(error){if(currentThread(snapshot,target)&&target.attempt===attempt){target.sending=false;target.sendError=error?.message==='forbidden'?messageError(error):tr('Отправку не удалось подтвердить. Повторите: сообщение не продублируется.','გაგზავნა ვერ დადასტურდა. გაიმეორეთ: შეტყობინება არ გაორმაგდება.');renderThread();}}
 }
 function refreshLanguage(){const label=$('cabMessagesLabel');if(label)label.textContent=tr('💬 Сообщения','💬 შეტყობინებები');if(current(session))renderShell();}
 function visibilityChanged(){
  fitLayout();
  clearTimers();const snapshot=ensure();if(!snapshot||!visible())return;
  listTimer=setInterval(()=>{if(current(snapshot)&&visible())loadList();},30000);
  if(tabVisible()){renderShell();loadList();if(thread?.conversation){const target=thread;chatTimer=setInterval(()=>poll(target),7000);markRead(target);}}
 }
 function start(){const snapshot=ensure();refreshLanguage();if(!snapshot)return;visibilityChanged();loadList();}
 function show(){const snapshot=ensure();if(!snapshot)return;if(thread)thread.layoutReveal=true;renderShell();visibilityChanged();}
 document.addEventListener('visibilitychange',()=>{visibilityChanged();if(visible()&&current(session)){loadList();poll();}});
 window.addEventListener('resize',()=>fitLayout(true));
 window.visualViewport?.addEventListener('resize',()=>fitLayout(true));
 window.visualViewport?.addEventListener('scroll',()=>fitLayout());
 document.addEventListener('click',event=>{const el=event.target.closest?.('[data-platform-chat-source]');if(!el)return;event.preventDefault();const key=el.dataset.platformChatSource;if(['transport_request_id','response_id','deal_id'].includes(key))open({[key]:el.dataset.platformChatId});});
 window.openPlatformChat=open;window.openPlatformConversation=openId;
 window.CaucasMessages={start,show,reset,refreshLanguage,visibilityChanged,fitLayout};
 start();
})();
