/* The cabinet owns the data. Keep selection and search in this session only. */
(function(){
 'use strict';
 const byId=id=>document.getElementById(id);
 const root=()=>byId('myDealsList');
 const ge=()=>typeof lang!=='undefined'&&lang==='ge';
 const t=(ru,ka)=>ge()?ka:ru;
 const safe=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
 const positive=n=>Number.isSafeInteger(Number(n))&&Number(n)>0;
 const glyphs={
  search:'<circle cx="10.5" cy="10.5" r="7.25"/><path d="m16 16 5 5"/>',
  x:'<path d="M5 5l14 14M5 19 19 5"/>',
  bag:'<rect x="3" y="6" width="18" height="15" rx="3"/><path d="M8 6V4q0-2 2-2h4q2 0 2 2v2M8 13l3 3 5-5"/>',
  right:'<path d="m9 6 6 6-6 6"/>',
  go:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  back:'<path d="M20 12H4m6-6-6 6 6 6"/>',
  file:'<path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 1-2ZM14 2v6h5M9 12h6M9 16h4"/>',
  truck:'<path d="M3 17H2V5h12v12H8m6-9h4l4 5v4h-1.7M14 17h2.3M18 9v4h3"/><circle cx="6" cy="17" r="2.15"/><circle cx="18.3" cy="17" r="2.15"/>',
  box:'<path d="m12 2 9 5v10l-9 5-9-5V7l9-5ZM3.4 7.3 12 12l8.6-4.7M12 12v9.7M7.5 4.5l9 5V13"/>',
  mark:'<path d="m5 12 4 4 10-10"/>',
  delay:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  pdf:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  star:'<path d="m12 2.5 3 6.3 7 1-5 4.8 1.1 7-6.1-3.4-6.1 3.4L7 14.6 2 9.8l7-1z"/>',
  warn:'<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v.2"/>',
  lock:'<rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7.5 10V7a4.5 4.5 0 1 1 9 0v3M12 15v2"/>',
  chat:'<path d="M21 11.3c0 4.6-4.1 8.3-9 8.3-1.3 0-2.6-.2-3.8-.6L3 21l1.3-5.5A8 8 0 0 1 3 11.3C3 6.7 7 3 12 3s9 3.7 9 8.3Z"/><path d="M8 9.5h8M8 13.5h5"/>',
  done:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  info:'<circle cx="12" cy="12" r="9.5"/><path d="M12 16v-5m0-3h.01"/>'
 };
 const icon=k=>'<svg class="cd-i" viewBox="0 0 24 24" aria-hidden="true">'+glyphs[k]+'</svg>';
 const title=()=>t('Сделки','გარიგებები');
 const filters=()=>({all:t('Все','ყველა'),mine:t('Нужен ответ','საპასუხო'),work:t('В работе','მიმდინარე'),archive:t('Архив','არქივი')});
 const statuses=()=>({
  terms:['gold','file',t('Предложение','შეთავაზება')],
  delivered:['gold','delay',t('Подтвердите доставку','დაადასტურეთ მიტანა')],
  waiting:['purple','delay',t('Ждём вторую сторону','ველით მეორე მხარეს')],
  confirmed:['blue','mark',t('Заказ подтверждён','შეკვეთა დადასტურებულია')],
  loading:['blue','truck',t('Загрузка','დატვირთვა')],
  in_transit:['blue','truck',t('В пути','გზაშია')],
  done:['green','done',t('Завершена','დასრულებულია')],
  canceled:['gray','x',t('Отменена','გაუქმებულია')],
  disputed:['red','warn',t('Спор','დავა')],
  unknown:['gray','info',t('Статус уточняется','სტატუსი ზუსტდება')]
 });
 let account=null,ownerId=0,rows=[],selected=0,reading=false,filter='all',query='',requested=0;
 let seenList=null,total=0,loading=false,error=false,session=0;
 const busy=new Set();
 const currentId=()=>typeof user!=='undefined'&&user?Number(user.userId??user.id??(typeof currentUserId!=='undefined'?currentUserId:null)):0;
 function current(){return !!ownerId&&ownerId===currentId()&&account===user;}
 function dismiss(){
  const dialog=byId('cdConfirm');
  if(dialog){dialog.close?.();dialog.remove();}
 }
 function reset(){
  session++;dismiss();busy.clear();account=null;ownerId=0;rows=[];seenList=null;total=0;loading=false;error=false;
  selected=requested=0;reading=false;filter='all';query='';
  const el=root();if(el){el.replaceChildren();el.classList.remove('cd-ready','cd-reading');}
 }
 function kind(d){
  if(d.status==='completed'||d.status==='rated')return 'done';
  if(d.status==='cancelled'||d.status==='canceled')return 'canceled';
  if(d.status==='disputed')return 'disputed';
  if(!['confirmed','loading','in_transit','delivered'].includes(d.status))return 'unknown';
  if(dealOrderPending(d))return 'terms';
  const shipper=dealViewerRole(d)==='shipper';
  if(shipper?d.shipper_confirmed:d.carrier_confirmed)return 'waiting';
  if(shipper?d.carrier_confirmed:d.shipper_confirmed)return 'delivered';
  return d.status;
 }
 function group(d){
  switch(kind(d)){
   case 'done':case 'canceled':return 'archive';
   case 'terms':case 'delivered':return 'mine';
   default:return 'work';
  }
 }
 function canConfirm(d){
  return d&&!!dealViewerRole(d)&&['confirmed','loading','in_transit','delivered'].includes(kind(d));
 }
 function partner(d){
  const carrier=dealViewerRole(d)==='shipper',who=carrier?'carrier':'shipper';
  const label=carrier?t('Перевозчик','გადამზიდავი'):t('Заказчик','დამკვეთი');
  return {carrier,label,name:String(d[who+'_name']||d[who]?.name||label),id:d[who+'_id']??d[who]?.id};
 }
 const city=v=>v&&typeof translateCity==='function'?translateCity(String(v))||v:v||'—';
 const route=d=>'<span>'+safe(city(d.load_from))+'</span>'+icon('go')+'<span>'+safe(city(d.load_to))+'</span>';
 const ref=d=>String(d.deal_number||d.act_number||'№ '+d.id);
 function date(d){
  const at=new Date(d.created_at);
  return d.created_at&&Number.isFinite(at.getTime())?at.toLocaleDateString('ru-RU',{timeZone:'Asia/Tbilisi'}):'';
 }
 function amount(d){
  const value=d.price??d.agreed_price;
  if(value==null||value===''||!Number.isFinite(Number(value)))return '—';
  const cur=String(d.currency||'GEL').toUpperCase();
  return safe(Number(value).toLocaleString('ru-RU',{maximumFractionDigits:2})+' '+(cur==='GEL'?'₾':cur));
 }
 function weight(d){
  const n=Number(d.load_kg);
  if(!Number.isFinite(n)||n<=0)return '';
  return (n>=1000?n/1000:n).toLocaleString('ru-RU',{maximumFractionDigits:3})+(n>=1000?t(' т',' ტ'):t(' кг',' კგ'));
 }
 const cargo=d=>String(d.load_desc||'').trim();
 const summary=(...parts)=>parts.filter(Boolean).map(safe).join('<i>·</i>');
 function chip(d){
  const [tone,key,label]=statuses()[kind(d)];
  return '<span class="cd-chip cab-status-badge cd-'+tone+'">'+icon(key)+label+'</span>';
 }
 function matching(){
  const terms=query.toLowerCase().split(/[\s→]+/).filter(Boolean);
  return rows.filter(d=>{
   if(filter!=='all'&&group(d)!==filter)return false;
   if(!terms.length)return true;
   const searchable=[d.id,ref(d),partner(d).name,d.load_from,d.load_to,city(d.load_from),city(d.load_to)].join(' ').toLowerCase();
   return terms.every(part=>searchable.includes(part));
  });
 }
 function card(d){
  const id=Number(d.id),active=id===selected;
  return '<button type="button" class="cd-row" data-deal-id="'+id+'" aria-pressed="'+active+'">'+
   '<span class="cd-between">'+chip(d)+'<small>№ '+id+'</small></span>'+
   '<span class="cd-between cd-itinerary"><strong>'+route(d)+'</strong><b>'+amount(d)+'</b></span>'+
   '<span class="cd-between cd-meta"><span>'+summary(partner(d).name,cargo(d),weight(d))+'</span>'+icon('right')+'</span></button>';
 }
 function rail(d){
  const k=kind(d);
  if(['disputed','canceled','unknown'].includes(k))return '';
  const labels=[t('Заказ','შეკვეთა'),t('Доставка','მიტანა'),t('Акт','აქტი')];
  const n=k==='terms'?0:k==='done'?3:1;
  return '<div class="cd-rail">'+labels.map((label,i)=>'<div class="cd-stage '+(i<n?'cd-past':i===n?'cd-now':'')+'"'+(i===n?' aria-current="step"':'')+'><span>'+(i<n?icon('mark'):i+1)+'</span>'+label+'</div>').join('<i></i>')+'</div>';
 }
 function banner(d){
  const goods=summary(cargo(d),weight(d));
  return '<div class="cd-banner"><div class="cd-heading"><small>'+summary(ref(d),date(d))+'</small><h3>'+route(d)+'</h3>'+
   (goods?'<div class="cd-summary">'+icon('box')+'<span>'+goods+'</span></div>':'')+
   '<div class="cd-price">'+(kind(d)==='terms'?'<small>'+t('Предложение','შეთავაზება')+'</small>':'')+amount(d)+'</div></div></div>';
 }
 function order(d){
  return window.CaucasLegal?.orderButton?.(d.id,d.order_agreement)||'';
 }
 function person(d){
  const other=partner(d),initials=other.name.trim().split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]||'').join('').toUpperCase();
  return '<div class="cd-person"><span aria-hidden="true" class="cd-avatar cd-av'+(Number(other.id)%4)+'">'+safe(initials)+'</span>'+
   '<div class="cd-other"><b>'+publicUserName(other.name,other.id)+'</b><small>'+other.label+'</small></div>'+
   (typeof platformChatButton==='function'?platformChatButton('deal_id',d.id):'')+'</div>'+renderDealCounterpartyContacts(d);
 }
 const hint=text=>'<div class="cd-hint">'+icon('lock')+text+'</div>';
 function next(d){
  const k=kind(d),other=partner(d),id=Number(d.id);
  const [tone,,label]=statuses()[k];
  let heading=label,sub='',actions='';
  if(k==='terms'){
   heading=t('Проверьте условия заказа','შეამოწმეთ შეკვეთის პირობები');
   sub=t('Контрагент выбран. Условия должны подтвердить обе стороны.','მეორე მხარე შერჩეულია. პირობები ორივე მხარემ უნდა დაადასტუროს.');
   actions=order(d);
  }else if(k==='waiting'){
   heading=t('Вы подтвердили доставку','თქვენ დაადასტურეთ მიტანა');
   sub=other.carrier?t('Ждём подтверждения перевозчика. После этого здесь появится акт.','ველით გადამზიდავის დასტურს. შემდეგ აქ გამოჩნდება აქტი.'):
    t('Ждём подтверждения заказчика. После этого здесь появится акт.','ველით დამკვეთის დასტურს. შემდეგ აქ გამოჩნდება აქტი.');
  }else if(k==='done'){
   heading=t('Сделка завершена','გარიგება დასრულებულია');
   sub=t('Обе стороны подтвердили доставку.','ორივე მხარემ დაადასტურა მიტანა.');
   actions='<button type="button" class="cab-btn pdf" onclick="downloadDealAct('+id+',null,this)">'+icon('pdf')+t('Скачать акт PDF','აქტის ჩამოტვირთვა (PDF)')+'</button>';
   if(dealCanRate(d))actions+='<button type="button" class="cab-btn cd-rate" onclick="rateDealPrompt('+id+','+id+')">'+icon('star')+t('Оценить','შეფასება')+'</button>';
   else if(d.viewer_has_rated)actions+='<span class="cd-rated">'+icon('star')+t('Оценено','შეფასებულია')+'</span>';
  }else if(canConfirm(d)){
   if(k==='delivered'){
    heading=other.carrier?t('Вы получили груз?','მიიღეთ ტვირთი?'):t('Вы доставили груз?','მიიტანეთ ტვირთი?');
    sub=other.carrier?t('Перевозчик подтвердил доставку. Осталось ваше подтверждение.','გადამზიდავმა მიტანა დაადასტურა. ახლა თქვენი დასტურია საჭირო.'):
     t('Заказчик подтвердил получение. Осталось ваше подтверждение.','დამკვეთმა მიღება დაადასტურა. ახლა თქვენი დასტურია საჭირო.');
   }else{
    sub=other.carrier?t('Подтвердите доставку только после получения груза.','მიტანა მხოლოდ ტვირთის მიღების შემდეგ დაადასტურეთ.'):
     t('Подтвердите доставку только после передачи груза получателю.','მიტანა მხოლოდ მიმღებისთვის ტვირთის გადაცემის შემდეგ დაადასტურეთ.');
   }
   actions='<button type="button" class="cab-btn cd-send" data-cd-confirm="'+id+'"'+(busy.has(id)?' disabled':'')+'>'+icon('mark')+t('Подтвердить доставку','მიტანის დადასტურება')+'</button>';
  }else if(k==='canceled')sub=t('Заказ закрыт без завершения перевозки.','შეკვეთა გადაზიდვის დასრულებამდე დაიხურა.');
  return '<section class="cd-action cd-'+tone+'"><h4>'+heading+'</h4>'+(sub?'<p>'+sub+'</p>':'')+
   (actions?'<div class="cd-buttons">'+actions+'</div>':'')+'</section>';
 }
 function detail(d){
  const k=kind(d),id=Number(d.id);
  return '<section class="cd-detail cab-deal-card" data-deal-id="'+id+'" aria-label="'+safe(ref(d))+'">'+
   '<div class="cd-return"><button type="button" data-cd-back>'+icon('back')+title()+'</button>'+chip(d)+'</div>'+
   banner(d)+'<div class="cd-inner cab-deal-actions">'+rail(d)+next(d)+person(d)+
   (k==='terms'?'':'<div class="cd-order">'+order(d)+'</div>')+
   (canConfirm(d)?hint(t('Акт станет доступен после подтверждения обеих сторон.','აქტი ხელმისაწვდომი იქნება ორივე მხარის დადასტურების შემდეგ.')):'')+
   renderDealDocumentState(d)+renderDealReviews(d)+'</div></section>';
 }
 function displayConfirmation(d){
  const id=Number(d.id);
  if(!current()||busy.has(id)||!canConfirm(d)||byId('cdConfirm'))return;
  const snapshot=JSON.stringify(d);
  const other=partner(d),dialog=document.createElement('dialog'),before=session;
  dialog.id='cdConfirm';dialog.setAttribute('aria-labelledby','cdConfirmHeading');
  const items=[
   [t('Маршрут','მარშრუტი'),route(d)],
   [t('Груз','ტვირთი'),summary(cargo(d),weight(d))],
   [other.label,safe(other.name)],
   [t('Стоимость','ღირებულება'),amount(d)]
  ];
  const final=other.carrier?d.carrier_confirmed:d.shipper_confirmed;
  const note=final?t('Вторая сторона уже подтвердила доставку. После вашего подтверждения сделка завершится.','მეორე მხარემ მიტანა უკვე დაადასტურა. თქვენი დასტურის შემდეგ გარიგება დასრულდება.'):
   t('После этого дождитесь подтверждения второй стороны.','შემდეგ დაელოდეთ მეორე მხარის დასტურს.');
  dialog.innerHTML='<div class="cd-between"><h3 id="cdConfirmHeading">'+t('Подтвердить доставку?','ადასტურებთ მიტანას?')+'</h3>'+
   '<button type="button" class="cd-x" data-cd-dismiss aria-label="'+t('Закрыть','დახურვა')+'" autofocus>'+icon('x')+'</button></div>'+
   '<dl>'+items.filter(pair=>pair[1]).map(([key,value])=>'<div class="cd-between"><dt>'+key+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>'+
   '<div class="cd-hint">'+icon('warn')+note+'</div><div class="cd-buttons"><button type="button" data-cd-dismiss>'+t('Назад','უკან')+'</button>'+
   '<button type="button" data-cd-approve>'+icon('mark')+t('Подтверждаю','ვადასტურებ')+'</button></div>';
  document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.addEventListener('click',async event=>{
   if(!dialog.isConnected)return;
   if(event.target.closest('[data-cd-dismiss]')){dismiss();return;}
   if(!event.target.closest('[data-cd-approve]'))return;
   dismiss();
   if(!current()||before!==session||busy.has(id)||selected!==id||!canConfirm(d)||!rows.some(row=>row.id===id&&JSON.stringify(row)===snapshot))return;
   reading=true;
   busy.add(id);
   const button=root().querySelector('[data-cd-confirm]');
   if(button)button.disabled=true;
   try{await confirmDelivery(id);}
   finally{
    if(before===session&&current()){
     busy.delete(id);
     const active=root()?.querySelector('[data-cd-confirm="'+id+'"]');
     if(active)active.disabled=false;
    }
   }
  });
  if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');
 }
 function tools(){
  const placeholder=t('Маршрут, имя или номер','მარშრუტი, სახელი ან ნომერი');
  return '<div class="cd-tools"><h2>'+title()+'</h2><div class="cd-search">'+icon('search')+
   '<input type="search" autocomplete="off" maxlength="140" value="'+safe(query)+'" placeholder="'+placeholder+'" aria-label="'+placeholder+'">'+
   '<button type="button" aria-label="'+t('Очистить','გასუფთავება')+'" data-cd-clear>'+icon('x')+'</button></div><div class="cd-filters"></div></div>'+
   '<div class="cd-content"></div>';
 }
 function tabs(){
  const count=rows.filter(d=>group(d)==='mine').length;
  return Object.entries(filters()).map(([key,label])=>'<button type="button" data-cd-filter="'+key+'" aria-pressed="'+(key===filter)+'">'+label+
   (key==='mine'&&count?'<b>'+count+'</b>':'')+'</button>').join('');
 }
 function more(){
  if(total<=seenList?.length)return '';
  const label=loading?t('Загружаем…','იტვირთება…'):error?t('Повторить','ხელახლა ცდა'):t('Ещё сделки','მეტი გარიგება');
  return '<button type="button" class="cd-more" data-cd-more'+(loading?' disabled':'')+'>'+label+'</button>';
 }
 function blank(){
  if(requested)return '<div class="cd-blank">'+icon('bag')+'<h3>'+t('Сделки № '+requested+' нет в загруженном списке','გარიგება № '+requested+' ჩატვირთულ სიაში არ არის')+'</h3>'+
   more()+'<button type="button" data-cd-reset>'+t('Все сделки','ყველა გარიგება')+'</button></div>';
  const first=!rows.length;
  const label=first?t('Здесь появятся ваши сделки','აქ გამოჩნდება თქვენი გარიგებები'):
   more()?t('В загруженных сделках совпадений нет','ჩატვირთულ გარიგებებში დამთხვევა არ არის'):t('Сделки не найдены','გარიგებები ვერ მოიძებნა');
  return '<div class="cd-blank">'+icon(first?'bag':'search')+'<h3>'+label+'</h3>'+
   (first?'<p>'+t('После принятия отклика на груз или запроса на транспорт здесь можно будет обсудить детали со второй стороной.','ტვირთზე გამოხმაურების ან ტრანსპორტზე მოთხოვნის მიღების შემდეგ შეძლებთ დეტალების განხილვას მეორე მხარესთან.')+'</p>':
    '<button type="button" data-cd-reset>'+t('Сбросить фильтры','ფილტრების გასუფთავება')+'</button>')+more()+'</div>';
 }
 let offset=0;
 function draw(fresh=false){
  const el=root();if(!el||!current())return;
  const prev=el.querySelector('.cd-rows'),panel=el.querySelector('.cd-detail');
  const scroll=panel?.scrollTop||0;
  if(prev?.clientHeight)offset=prev.scrollTop;
  if(fresh)offset=0;
  const focus=el.contains(document.activeElement)?document.activeElement:null;
  const matches=requested?[]:matching();
  let active=matches.find(d=>Number(d.id)===selected);
  if(!active){active=matches[0];selected=Number(active?.id)||0;reading=false;}
  if(!el.querySelector('.cd-tools')||el.dataset.cdLanguage!==(ge()?'ge':'ru')){
   el.innerHTML=tools();el.dataset.cdLanguage=ge()?'ge':'ru';
  }
  el.classList.add('cd-ready');el.classList.toggle('cd-reading',reading);
  const input=el.querySelector('input');
  if(input.value!==query)input.value=query;
  el.querySelector('[data-cd-clear]').hidden=!query;
  const bar=el.querySelector('.cd-filters'),html=tabs();
  if(bar.innerHTML!==html)bar.innerHTML=html;
  const area=el.querySelector('.cd-content');
  const contents=active?'<div class="cd-rows">'+matches.map(card).join('')+more()+'</div>'+detail(active):blank();
  area.innerHTML=contents;
  const chat=area.querySelector('.platform-chat-open');
  if(chat)chat.innerHTML=icon('chat')+t('Написать','მიწერა');
  const list=area.querySelector('.cd-rows'),piece=area.querySelector('.cd-detail');
  if(list){
   list.scrollTop=offset;
   const row=list.querySelector('[aria-pressed="true"]');
   if(row&&list.clientHeight&&window.innerWidth>768){
    if(row.offsetTop<list.scrollTop)list.scrollTop=row.offsetTop;
    if(row.offsetTop+row.offsetHeight>list.scrollTop+list.clientHeight)list.scrollTop=row.offsetTop+row.offsetHeight-list.clientHeight;
   }
   if(panel&&panel.dataset.dealId===piece.dataset.dealId&&!fresh)piece.scrollTop=scroll;
  }
  if(focus&&!focus.isConnected){
   const k=['dealId','cdFilter','cdBack','cdConfirm','orderReviewId','platformChatId','reviewVisibilityDeal'].find(key=>Object.hasOwn(focus.dataset,key));
   if(k)Array.from(el.querySelectorAll('button')).find(b=>b.dataset[k]===focus.dataset[k])?.focus({preventScroll:true});
  }
 }
 function render(data,available){
  const id=currentId();
  if(!positive(id)||!root()){reset();return;}
  if(!current()){reset();account=user;ownerId=id;offset=0;}
  if(!Array.isArray(data))data=[];
  if(seenList!==data){loading=false;error=false;}
  seenList=data;
  if(Number.isSafeInteger(available))total=available;
  rows=data.filter(d=>d&&positive(d.id)&&dealViewerRole(d));
  const chosen=rows.find(d=>Number(d.id)===selected);
  if(!chosen&&reading&&selected&&total>data.length)requested=selected;
  if(byId('cdConfirm')&&(!chosen||!canConfirm(chosen)))dismiss();
  // Keep a just-confirmed delivery open even when its previous filter no longer matches.
  if(reading&&chosen&&filter!=='all'&&group(chosen)!==filter)filter='all';
  if(requested&&rows.some(d=>Number(d.id)===requested)){
   selected=requested;requested=0;reading=true;filter='all';query='';
  }
  draw();
 }
 function open(value){
  if(!current()||!positive(value))return;
  selected=requested=Number(value);filter='all';query='';reading=false;
  if(rows.some(d=>Number(d.id)===requested)){reading=true;requested=0;}
  draw(true);
 }
 async function loadMore(){
  if(!current()||loading||!more())return;
  const page=seenList,epoch=session,token=getToken();
  if(!token)return;
  const valid=()=>current()&&epoch===session&&getToken()===token&&seenList===page;
  loading=true;error=false;draw();
  try{
   const reply=await fetch(API_BASE+'/api/deals/my?limit=50&offset='+page.length,{
    headers:{Authorization:'Bearer '+token},credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)
   });
   if(!reply.ok)throw Error('unavailable');
   const data=await reply.json();
   if(!valid())return;
   if(!Array.isArray(data?.deals)||!Number.isSafeInteger(data.total))throw Error('invalid');
   const ids=new Set(page.map(d=>d.id));
   const next=data.deals.filter(d=>d&&positive(d.id)&&!ids.has(d.id)&&dealViewerRole(d));
   if(!next.length&&page.length<data.total)throw Error('stale');
   page.push(...next);total=data.total;
  }catch{if(valid())error=true;}
  finally{if(valid()){loading=false;render(page,total);}}
 }
 function onClick(event){
  const b=event.target.closest?.('button');
  if(!b||!root()?.contains(b)||!current())return;
  const a=b.dataset;
  if(a.cdFilter||b.hasAttribute('data-cd-reset')){
   filter=a.cdFilter||'all';if(!a.cdFilter)query='';
   selected=requested=0;reading=false;draw(true);
  }else if(b.hasAttribute('data-cd-clear')){
   query='';selected=requested=0;reading=false;draw(true);root().querySelector('input').focus();
  }else if(b.hasAttribute('data-cd-more')){
   loadMore();
  }else if(b.classList.contains('cd-row')){
   selected=Number(a.dealId);requested=0;reading=true;draw();
   const pane=root().querySelector('.cd-detail');
   if(pane)pane.scrollTop=0;
   if(window.innerWidth<=768)root().querySelector('[data-cd-back]')?.focus({preventScroll:true});
  }else if(b.hasAttribute('data-cd-back')){
   reading=false;draw();
   root().querySelector('.cd-row[aria-pressed="true"]')?.focus({preventScroll:true});
  }else if(a.cdConfirm&&Number(a.cdConfirm)===selected){
   const d=rows.find(item=>Number(item.id)===selected);if(d)displayConfirmation(d);
  }
 }
 document.addEventListener('input',event=>{
  if(!current()||!event.target.matches?.('#myDealsList .cd-search input'))return;
  query=event.target.value;selected=requested=0;reading=false;draw(true);
 });
 document.addEventListener('click',onClick);
 window.CaucasDeals={render,open,reset,refreshLanguage(){dismiss();draw();}};
})();
