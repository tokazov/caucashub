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
  clearSheet();drafts.clear();++epoch;++threadSequence;clearTimers();requests.forEach(request=>request.cancel());requests.clear();
  session=null;thread=null;listPending=null;layoutActive=false;++listRevision;conversations=[];total=unread=listOffset=0;listError='';listLoading=false;
  const root=$('platformMessages');if(root)root.replaceChildren();
  document.body.classList.remove('platform-chat-mobile-active','platform-chat-active');
  root?.style.removeProperty('--chat-top');root?.style.removeProperty('--platform-chat-height');root?.style.removeProperty('--platform-chat-desktop-height');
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
  if(!open)clearSheet();
  if(!active){root.style.removeProperty('--chat-top');root.style.removeProperty('--platform-chat-height');}
  if(!open||active)root.style.removeProperty('--platform-chat-desktop-height');
  if(!open||(!active&&!reveal))return;
  const viewport=window.visualViewport,height=viewport?.height||window.innerHeight,top=viewport?.offsetTop||0;
  if(!Number.isFinite(height)||height<=0)return;
  if(active&&getComputedStyle(root).position==='fixed'){
   const follow=nearBottom(),log=$('platformMessageLog');
   root.style.setProperty('--chat-top',top+'px');root.style.setProperty('--platform-chat-height',height+'px');
   if(log&&follow)log.scrollTop=log.scrollHeight;
   return;
  }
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
 function applyChatAvatar(node,peer){
  const colors=[['#e5defb','#593e9c'],['#d4e7fb','#245691'],['#cfefe5','#16634e'],['#ffe1d3','#963d28'],['#d9e6f8','#36577d'],['#f8dbec','#8d4168'],['#dce9ee','#415e70']];
  const [bg,fg]=colors[(Number(peer.id)-1)%colors.length]||colors[0];
  node.style.setProperty('--bg',bg);node.style.setProperty('--fg',fg);return node;
 }
 function chatSubject(row){
  if(typeof translateCity!=='function'||!row.subject.includes('→'))return row.subject;
  return row.subject.split('→').map(part=>translateCity(part.trim())).join(' → ');
 }
 function chatPreviewTime(value){
  if(!value)return '';
  const stamp=new Date(value),today=new Date();
  if(!Number.isFinite(stamp.getTime()))return '';
  if(stamp.toDateString()===today.toDateString())return stamp.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
  today.setDate(today.getDate()-1);
  if(stamp.toDateString()===today.toDateString())return tr('Вчера','გუშინ');
  return stamp.toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit',year:'2-digit'});
 }
 // Keep the search field mounted through polling. Its value and filter are
 // scoped to this sidebar and disappear with the rest of the UI on reset.
 function listTools(list){
  const tools=element('div','platform-list-tools'),field=element('div','platform-list-find');
  tools.dataset.filter='all';
  const input=element('input');input.type='search';input.id='platformConversationSearch';input.autocomplete='off';input.maxLength=160;
  const refresh=()=>{list.scrollTop=0;renderList();};
  input.addEventListener('input',refresh);
  const clear=button('',()=>{input.value='';refresh();input.focus({preventScroll:true});},'platform-search-clear');
  clear.append(icon('M5 5l14 14M19 5 5 19'));
  field.append(icon('M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5'),input,clear);
  const filters=element('div','platform-list-filters');
  for(const kind of ['all','unread']){
   const tab=button('',()=>{tools.dataset.filter=kind;refresh();},'platform-list-filter');
   tab.dataset.chatFilter=kind;tab.append(element('span'));
   filters.append(tab);
  }
  tools.append(field,filters);list.before(tools);return tools;
 }
 function conversationRow(row,subject){
  const chosen=thread?.conversation?.id===row.id;
  const item=button('',()=>openId(row.id),'platform-conversation'+(chosen?' active':'')+(row.unread_count?' fresh':''));
  item.dataset.conversationId=String(row.id);
  item.setAttribute('aria-pressed',String(chosen));
  const last=row.last_message,stamp=chatPreviewTime(last?.created_at);
  const text=element('span','platform-conversation-copy'),head=element('span','platform-conversation-person'),line=element('span','platform-conversation-last');
  head.append(element('strong','',row.counterparty.name));
  if(stamp){const time=element('time','',stamp);time.dateTime=last.created_at;head.append(time);}
  const preview=element('span','platform-conversation-preview'),draft=chatDraft(row.id);
  if(draft){
   preview.append(element('span','platform-conversation-draft',tr('Черновик · ','შავი ვარიანტი · ')),draft);
  }else if(last){
   preview.textContent=(Number(last.sender_id)===session.id?tr('Вы · ','თქვენ · '):'')+String(last.text||'');
  }else preview.textContent=tr('Пока нет сообщений','შეტყობინებები ჯერ არ არის');
  line.append(preview);
  if(row.unread_count)line.append(element('span','cab-tab-badge',row.unread_count>99?'99+':row.unread_count));
  text.append(head,element('span','platform-conversation-route',subject),line);
  item.append(applyChatAvatar(avatar(row.counterparty.name),row.counterparty),text);
  return item;
 }
 function listEmpty(list,tools,searching){
  const empty=element('div','platform-list-empty'),first=total===0;
  const mark=element('span','platform-list-seal');
  mark.append(icon(first?'M21 11a9 8 0 0 1-12.5 7.4L3 20.5l1.7-5A9 8 0 1 1 21 11ZM8 9h8m-8 4h5':
   searching?'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5':'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 12l3 3 5-6'));
  const title=first?tr('Переписок пока нет','მიმოწერა ჯერ არ გაქვთ'):searching?tr('Ничего не найдено','ვერაფერი მოიძებნა'):tr('Всё прочитано','ყველაფერი წაკითხულია');
  const hint=first?tr('Нажмите «Написать» в отклике, запросе или сделке.','მიმოწერის დასაწყებად გამოხმაურებაში, მოთხოვნაში ან გარიგებაში დააჭირეთ „მიწერას“.'):
   searching?tr('Попробуйте другой город или имя.','სცადეთ სხვა ქალაქი ან სახელი.'):tr('Новых сообщений пока нет.','ახალი შეტყობინებები ჯერ არ არის.');
  empty.append(mark,element('strong','',title),element('p','',hint));
  if(!first)empty.append(button(tr('Показать все','ყველას ნახვა'),()=>{
   $('platformConversationSearch').value='';tools.querySelector('[data-chat-filter="all"]').click();
   $('platformConversationSearch').focus({preventScroll:true});
  },'platform-list-reset'));
  list.append(empty);
 }
 function renderList(){
  const list=$('platformConversationList');if(!list||!current(session))return;
  const tools=list.parentElement.querySelector('.platform-list-tools')||listTools(list);
  const input=$('platformConversationSearch'),clear=tools.querySelector('.platform-search-clear');
  input.placeholder=tr('Поиск по имени или маршруту','სახელი ან მარშრუტი');input.setAttribute('aria-label',input.placeholder);
  clear.hidden=!input.value;clear.setAttribute('aria-label',tr('Сбросить поиск','ძიების გასუფთავება'));
  const fresh=tools.dataset.filter==='unread';
  for(const tab of tools.querySelectorAll('[data-chat-filter]')){
   const onlyNew=tab.dataset.chatFilter==='unread';
   tab.setAttribute('aria-pressed',String(fresh===onlyNew));
   tab.firstElementChild.textContent=onlyNew?tr('Непрочитанные','წაუკითხავი'):tr('Все','ყველა');
   if(onlyNew){
    tab.querySelector('.platform-unread-total')?.remove();
    if(unread)tab.append(element('span','platform-unread-total',unread>99?'99+':unread));
   }
  }
  const terms=input.value.trim().toLowerCase().split(/[\s→-]+/).filter(Boolean);
  const focusId=list.contains(document.activeElement)&&document.activeElement.dataset.conversationId;
  const oldScroll=list.scrollTop;
  list.replaceChildren();
  for(const row of conversations){
   if(fresh&&!row.unread_count)continue;
   const subject=chatSubject(row);
   if(terms.length){
    const nameAndRoute=[row.counterparty.name,row.subject,subject].join(' ').toLowerCase();
    if(!terms.every(term=>nameAndRoute.includes(term)))continue;
   }
   list.append(conversationRow(row,subject));
  }
  const more=conversations.length<total;
  if(!list.childElementCount&&!listLoading&&!listError){
   if(more)list.append(element('p','platform-message-hint',tr('Среди загруженных переписок совпадений нет.','ჩატვირთულ მიმოწერებში დამთხვევა არ არის.')));
   else listEmpty(list,tools,!!terms.length);
  }
  if(listLoading&&(!conversations.length||listOffset))list.append(element('p','platform-message-hint',tr('Загружаем…','იტვირთება…')));
  if(listError){const error=element('p','platform-message-error',listError);error.setAttribute('role','alert');list.append(error,button(tr('Повторить','ხელახლა ცდა'),()=>loadList(listOffset)));}
  else if(more&&!listLoading)list.append(button(tr('Ещё переписки','მეტი მიმოწერა'),()=>loadList(conversations.length)));
  list.scrollTop=oldScroll;
  if(positive(focusId))list.querySelector('[data-conversation-id="'+focusId+'"]')?.focus({preventScroll:true});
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
 const drafts=new Map();
 function chatDraft(id){return drafts.get(Number(id))?.text||'';}
 function rememberDraft(target){
  const id=Number(target.conversation.id);
  if(target.draft)drafts.set(id,{text:target.draft,attempt:target.attempt});
  else drafts.delete(id);
 }
 function clearSheet(){
  const sheet=$('platformMessageSheet');
  if(sheet){sheet.close?.();sheet.remove();}
 }
 function labeledIcon(label,action,style,path){
  const node=button('',action,style);node.title=label;node.setAttribute('aria-label',label);node.append(icon(path));return node;
 }
 function showSheet(target,quick=false){
  if(!currentThread(session,target)||!chatVisible(target)||!target.conversation)return;
  clearSheet();
  const row=target.conversation,dialog=element('dialog','platform-message-sheet');
  dialog.id='platformMessageSheet';dialog.dataset.conversationId=String(row.id);
  const heading=element('h3','',quick?tr('Быстрые фразы','სწრაფი ფრაზები'):tr('О перевозке','გადაზიდვის შესახებ'));
  heading.id='platformSheetTitle';dialog.setAttribute('aria-labelledby',heading.id);
  const bar=element('div','platform-sheet-heading');
  bar.append(heading,labeledIcon(tr('Закрыть','დახურვა'),clearSheet,'platform-sheet-close','M6 6l12 12M6 18 18 6'));
  dialog.append(bar);
  if(quick){
   dialog.append(element('p','',tr('Выберите фразу и отредактируйте перед отправкой.','აირჩიეთ ფრაზა და გაგზავნამდე შეასწორეთ.')));
   const phrases=[
    ['Подскажите точный адрес погрузки.','გთხოვთ, მომწეროთ დატვირთვის ზუსტი მისამართი.'],
    ['Во сколько можно забрать груз?','რომელ საათზე შეიძლება ტვირთის წაღება?'],
    ['Уточните, пожалуйста, вес и габариты груза.','გთხოვთ, დამიზუსტოთ ტვირთის წონა და ზომები.'],
    ['Какая стоимость перевозки?','რა ღირს გადაზიდვა?']
   ];
   for(const pair of phrases){
    const phrase=tr(...pair);
    dialog.append(button(phrase,()=>{
     if(!currentThread(session,target)||!target.conversation.can_send||target.sending)return;
     const text=$('platformMessageText'),next=text.value+(text.value&&!/\s$/.test(text.value)?' ':'')+phrase;
     clearSheet();text.focus({preventScroll:true});
     if(next.length>text.maxLength){
      target.sendError=tr('Не хватает места для фразы. Сократите сообщение.','ფრაზა არ ეტევა. შეამოკლეთ შეტყობინება.');renderThread();return;
     }
     text.value=next;text.dispatchEvent(new Event('input',{bubbles:true}));text.scrollTop=text.scrollHeight;
    },'platform-message-phrase'));
   }
  }else{
   const source=row.source_type==='transport'?tr('Запрос на транспорт','ტრანსპორტის მოთხოვნა'):
    row.source_type==='cargo'?tr('Отклик на груз','გამოხმაურება ტვირთზე'):tr('Сделка','გარიგება');
   const details=element('dl');
   for(const [key,value] of [[tr('Маршрут','მარშრუტი'),chatSubject(row)],[tr('Основание переписки','მიმოწერის საფუძველი'),source],[tr('Собеседник','თანამოსაუბრე'),row.counterparty.name]]){
    details.append(element('dt','',key),element('dd','',value));
   }
   dialog.append(details);
  }
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.addEventListener('click',event=>{
   const rect=dialog.getBoundingClientRect();
   if(event.target===dialog&&(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom))clearSheet();
  });
  $('platformMessages').append(dialog);
  if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');
 }
 function dayLabel(stamp){
  const day=new Date();
  if(day.toDateString()===stamp.toDateString())return tr('Сегодня','დღეს');
  day.setDate(day.getDate()-1);
  return day.toDateString()===stamp.toDateString()?tr('Вчера','გუშინ'):stamp.toLocaleDateString('ru-RU');
 }
 function renderMessages(target,log){
  let previous='';
  for(const row of target.messages){
   const stamp=new Date(row.created_at),valid=Number.isFinite(stamp.getTime()),day=valid?dayLabel(stamp):'';
   if(day&&day!==previous){log.append(element('span','platform-message-day',day));previous=day;}
   const article=element('article','platform-message'+(Number(row.sender_id)===session.id?' own':''));
   article.dataset.messageId=String(row.id);
   const time=element('time','',valid?stamp.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}):'');
   if(valid){time.dateTime=stamp.toISOString();time.title=date(row.created_at);}
   article.append(element('p','',row.text),time);log.append(article);
  }
 }
 function renderThread(){
  const pane=$('platformMessageThread');if(!pane||!current(session))return;
  const sheet=$('platformMessageSheet');
  if(sheet&&(sheet.dataset.conversationId!==String(thread?.conversation?.id)||!thread?.conversation?.can_send&&sheet.querySelector('.platform-message-phrase')))clearSheet();
  const oldLog=$('platformMessageLog'),wasBottom=nearBottom(),oldTop=oldLog?.scrollTop||0;
  // Keep the editor mounted during polling. Detaching a focused textarea closes
  // software keyboards and interrupts composition even when focus is restored.
  const editor=thread?.conversation?.can_send&&pane.dataset.conversationId===String(thread.conversation.id)
   ?pane.querySelector('.platform-message-composer'):null;
  if(editor){for(const child of Array.from(pane.children))if(child!==editor)child.remove();}
  else pane.replaceChildren();
  const append=(...nodes)=>editor?editor.before(...nodes):pane.append(...nodes);
  pane.removeAttribute('data-conversation-id');
  if(!thread){
   const empty=element('div','platform-message-wall platform-message-blank');
   empty.append(icon('M20 11a8 8 0 0 1-8 8 10 10 0 0 1-4-.8L3 20l1.5-5A8 8 0 1 1 20 11M8 10h8M8 13h5'),element('strong','',tr('Выберите переписку','აირჩიეთ მიმოწერა')));
   pane.append(empty);return;
  }
  const target=thread;
  const head=element('header','platform-message-heading');
  const back=button('',()=>{++threadSequence;thread=null;renderShell();visibilityChanged();},'cab-btn platform-message-back');
  back.title=tr('Все сообщения','ყველა შეტყობინება');back.setAttribute('aria-label',back.title);
  back.append(icon('M20 12H4m7-7-7 7 7 7'));head.append(back);
  if(target.conversation){
   pane.dataset.conversationId=String(target.conversation.id);
   const context=element('div','platform-chat-context');
   const route=element('span','platform-message-route'),peer=target.conversation.counterparty;
   route.append(icon(target.conversation.source_type==='transport'?'M2 6h12v11H7m-4 0H2V6m12 4h4l4 4v3h-2m-4 0h-2M7 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0m13 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0':'M12 2 2 7v10l10 5 10-5V7L12 2ZM2 7l10 5 10-5M12 12v10M7 4.5l10 5'),element('span','',chatSubject(target.conversation)));
   context.append(element('strong','',peer.name),route);
   const details=labeledIcon(tr('О перевозке','გადაზიდვის შესახებ'),()=>showSheet(target),'platform-message-details','M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v5m0-9v.5');
   details.append(element('span','',details.title));
   head.append(applyChatAvatar(avatar(peer.name),peer),context,details);
  }
  append(head);
  const status=element('div','platform-message-status');status.id='platformMessageStatus';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  status.textContent=target.loading?tr('Загружаем переписку…','მიმოწერა იტვირთება…'):target.success?tr('Сообщение отправлено','შეტყობინება გაგზავნილია'):'';append(status);
  if(target.success)status.classList.add('platform-sent');
  if(target.error){const error=element('p','platform-message-error',target.error);error.setAttribute('role','alert');append(error,button(tr('Повторить','ხელახლა ცდა'),()=>retryThread(target)));}
  if(!target.conversation)return;
  const log=element('div','platform-message-log');log.id='platformMessageLog';log.setAttribute('role','log');log.setAttribute('aria-label',tr('Сообщения переписки','მიმოწერის შეტყობინებები'));
  if(target.hasMore){const older=button(target.historyPending?tr('Загружаем…','იტვირთება…'):tr('Предыдущие сообщения','წინა შეტყობინებები'),()=>loadHistory(target),'cab-btn platform-message-older');older.disabled=!!target.historyPending;log.append(older);}
  renderMessages(target,log);
  if(!target.messages.length&&!target.loading)log.append(element('p','platform-message-hint',tr('Уточните детали перевозки в этой переписке.','ამ მიმოწერაში დააზუსტეთ გადაზიდვის დეტალები.')));
  const wall=element('div','platform-message-wall');
  const jump=labeledIcon(tr('К последнему сообщению','ბოლო შეტყობინებაზე გადასვლა'),()=>{log.scrollTop=log.scrollHeight;},'platform-message-jump','M12 4v16M5 13l7 7 7-7');
  wall.append(log,jump);append(wall);
  log.addEventListener('scroll',()=>{
   if(!currentThread(session,target)||!log.isConnected)return;
   jump.hidden=nearBottom();if(jump.hidden)markRead(target);
  });
  if(!target.conversation.can_send)pane.append(element('p','platform-message-hint',target.conversation.can_send_reason==='participant_unavailable'?tr('Переписка доступна только для чтения: участник недоступен.','მიმოწერა მხოლოდ წასაკითხადაა: მონაწილე მიუწვდომელია.'):tr('Переписка доступна только для чтения: заявка больше недоступна.','მიმოწერა მხოლოდ წასაკითხადაა: განაცხადი აღარ არის ხელმისაწვდომი.')));
  else renderComposer(pane,target,editor);
  log.scrollTop=target.scrollToBottom||wasBottom?log.scrollHeight:oldTop;target.scrollToBottom=false;jump.hidden=nearBottom();
 }
 function sizeText(text){
  const follow=nearBottom();
  text.style.height='auto';text.style.height=text.scrollHeight+'px';
  const counter=$('platformMessageCount');
  if(counter){counter.textContent=text.value.length+'/3000';counter.hidden=text.value.length<2800;}
  const log=$('platformMessageLog');if(log&&follow)log.scrollTop=log.scrollHeight;
 }
 function renderComposer(pane,target,editor){
  const form=editor||createComposer(target),text=form.querySelector('textarea'),submit=form.querySelector('.platform-message-send');
  if(!editor||text.value!==target.draft)text.value=target.draft;
  text.setAttribute('aria-label',tr('Текст сообщения','შეტყობინების ტექსტი'));text.placeholder=tr('Напишите сообщение…','დაწერეთ შეტყობინება…');text.disabled=target.sending;
  const quick=form.querySelector('.platform-message-quick');
  quick.title=tr('Быстрые фразы','სწრაფი ფრაზები');quick.setAttribute('aria-label',quick.title);quick.disabled=target.sending;
  submit.title=target.sending?tr('Отправляем…','იგზავნება…'):tr('Отправить','გაგზავნა');submit.setAttribute('aria-label',submit.title);submit.disabled=target.sending;
  if(!editor)pane.append(form);
  sizeText(text);
  const error=element('div','platform-message-error');error.id='platformMessageSendError';error.setAttribute('role','alert');
  if(target.sendError){
   error.append(element('p','',target.sendError));
   if(target.attempt)error.append(button(tr('Повторить отправку','გაგზავნის გამეორება'),()=>send(target)));
  }
  form.before(error);
 }
 function createComposer(target){
  const form=element('form','platform-message-composer');
  const text=element('textarea');text.id='platformMessageText';text.maxLength=3000;text.rows=1;
  text.addEventListener('input',()=>{
   if(!currentThread(session,target)||target.sending)return;
   if(target.draft!==text.value)target.attempt=null;
   target.draft=text.value;target.sendError='';target.success=false;
   rememberDraft(target);sizeText(text);$('platformMessageSendError')?.replaceChildren();
   $('platformMessageStatus')?.replaceChildren();
  });
  text.addEventListener('keydown',event=>{
   if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&window.innerWidth>768){event.preventDefault();send(target);}
  });
  const field=element('div','platform-message-field'),counter=element('small');counter.id='platformMessageCount';
  const quick=labeledIcon('',()=>showSheet(target,true),'platform-message-quick','M13 2 3 14h8l-1 8 11-13h-9z');
  const submit=labeledIcon('',()=>send(target),'platform-message-send','M21 3 3 10l7.8 3.2L14 21 21 3ZM11 13 21 3');submit.id='platformMessageSend';
  field.append(quick,text,counter);form.append(field,submit);
  form.addEventListener('submit',event=>{event.preventDefault();send(target);});return form;
 }
 async function loadList(offset=0){
  const snapshot=ensure();if(!snapshot||!visible()||listPending)return;
  listLoading=true;listError='';listOffset=offset;renderList();
  const pending={snapshot,revision:listRevision};listPending=pending;
  try{
   // Revalidate the visible prefix, including expanded pages. Keeping a
   // previous tail would retain stale rows after membership or order changes.
   const wanted=offset?offset+50:Math.max(50,tabVisible()?conversations.length:0);
   const unique=new Map();
   let start=0,count=0,newCount=0;
   do{
    const data=await api('/api/conversations?limit=50&offset='+start,{},snapshot);
    if(!current(snapshot)||listPending!==pending||pending.revision!==listRevision)return;
    if(!Array.isArray(data.conversations)||!data.conversations.every(row=>conversationValid(row))||!Number.isSafeInteger(data.total)||data.total<0||!Number.isSafeInteger(data.unread_total)||data.unread_total<0)throw Error('invalid');
    if(start&&(data.total!==count||data.unread_total!==newCount))break;
    count=data.total;newCount=data.unread_total;
    data.conversations.forEach(row=>unique.set(row.id,row));
    start+=data.conversations.length;
    if(!data.conversations.length||unique.size<start)break;
   }while(start<Math.min(wanted,count)&&visible());
   conversations=[...unique.values()];total=count;unread=newCount;badge();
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
   const draft=drafts.get(id);
   if(draft&&target.conversation.can_send){target.draft=draft.text;target.attempt=draft.attempt;}
   else drafts.delete(id);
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
    if(!data.conversation.can_send){drafts.delete(Number(target.conversation.id));target.draft='';target.attempt=null;}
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
  rememberDraft(target);const attempt=target.attempt;target.sending=true;target.sendError='';target.success=false;renderThread();
  try{
   const data=await api('/api/conversations/'+target.conversation.id+'/messages',{method:'POST',body:JSON.stringify({text:attempt.text,client_message_id:attempt.id})},snapshot);
   if(!current(snapshot)||target.attempt!==attempt)return;
   if(!messageValid(data.message,target.conversation.id)||data.message.text!==attempt.text||Number(data.message.sender_id)!==snapshot.id||!conversationValid(data.conversation,target.conversation.id))throw Error('invalid');
   const id=Number(target.conversation.id);
   if(drafts.get(id)?.attempt===attempt)drafts.delete(id);
   if(!currentThread(snapshot,target)){
    if(thread?.conversation?.id===id&&thread.attempt===attempt&&!thread.sending){
     thread.attempt=null;thread.draft='';thread.sendError='';renderThread();poll(thread);
    }
    loadList();return;
   }
   if(!target.messages.some(row=>row.id===data.message.id))target.messages.push(data.message);target.messages.sort((a,b)=>Number(a.id)-Number(b.id));
   target.conversation=data.conversation;mergeConversation(data.conversation);target.draft='';target.attempt=null;target.success=true;target.sending=false;target.caughtUp=false;target.scrollToBottom=true;renderShell();poll(target);loadList();$('platformMessageText')?.focus();
  }catch(error){if(currentThread(snapshot,target)&&target.attempt===attempt){target.sending=false;target.sendError=error?.message==='forbidden'?messageError(error):tr('Отправку не удалось подтвердить. Повторите: сообщение не продублируется.','გაგზავნა ვერ დადასტურდა. გაიმეორეთ: შეტყობინება არ გაორმაგდება.');renderThread();}}
 }
 function refreshLanguage(){clearSheet();const label=$('cabMessagesLabel');if(label)label.textContent=tr('💬 Сообщения','💬 შეტყობინებები');if(current(session))renderShell();}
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
