/* The owner's transport desk consumes the cabinet's authenticated snapshot.
   Mutations go to the existing offer, request, chat and deal handlers. */
(function(){
 'use strict';
 const {valid,ge,t,esc,ic,uid,dates,route,number,weight,money,currency,join,html}=window.CaucasListingUI;
 const labels={
  title:['Мой транспорт','ჩემი ტრანსპორტი'],edit:['Изменить','შეცვლა'],renew:['Обновить даты','თარიღების განახლება'],
  all:['Все','ყველა'],live:['На бирже','ბირჟაზე'],deal:['В сделке','გარიგებაშია'],archive:['Архив','არქივი'],
  expired:['Срок истёк','ვადა გავიდა'],done:['Завершено','დასრულებულია'],off:['Снято','მოხსნილია'],
  stale:['Уточнить доступность','დასაზუსტებელია'],pending:['Ждут ответа','პასუხის მოლოდინში'],
  local:['По Грузии','საქართველოში'],intl:['Международные','საერთაშორისო'],other:['Все направления','ყველა მიმართულება'],
  search:['Маршрут, кузов или номер','მარშრუტი, ძარა ან №'],close:['Закрыть','დახურვა'],cancel:['Отмена','გაუქმება'],filter:['Фильтр','ფილტრი'],
  add:['Предложить транспорт','ტრანსპორტის შეთავაზება'],save:['Сохранить','შენახვა'],ad:['Объявление','განცხადება'],
  loading:['Доступность','თავისუფალია'],confirmed:['Подтверждено','დადასტურებულია'],truck:['Кузов','ძარის ტიპი'],
  mass:['Грузоподъёмность','ტვირთამწეობა'],price:['Цена за рейс','რეისის ფასი'],note:['Комментарий','კომენტარი'],
  removeAd:['Снять с публикации','განცხადების მოხსნა'],retry:['Повторить','ხელახლა ცდა'],confirm:['Подтвердить','დადასტურება'],
  requests:['Запросы на машину','მოთხოვნები'],up:['Поднять','აწევა'],invalid:['Проверить параметры','გადაამოწმეთ მონაცემები'],
  duplicate:['Повтор','დუბლიკატი'],demo:['Демо','დემო']
 };
 const x=k=>t(...labels[k]);
 let host=null,owner=null,ownerId=0,selected=0,reading=false,query='',tab='all',kind='all',state='',box=null,busy=false;
 const signed=()=>!!owner&&owner===user&&uid()===ownerId&&!!getToken();
 const canPost=()=>['both','carrier'].includes(user?.role);
 const add=compact=>canPost()?button('add','add',compact?
  '<span>'+x('add')+'</span><span>'+t('Добавить','დამატება')+'</span>':x('add'),'ml-post','aria-label="'+x('add')+'"'):'';
 const button=(a,i,s,css='',extra='')=>'<button type="button" class="ml-btn '+css+'" data-mt="'+a+'" '+extra+'>'+(i?ic(i):'')+s+'</button>';
 const square=(a,i,label,css='')=>button(a,i,'','ml-square '+css,'aria-label="'+esc(label)+'" title="'+esc(label)+'"');
 let inbox=[],timer=null,epoch=0;
 const day=value=>transportOfferDateInput(value);
 const period=a=>dates({load_date:day(a.available_from),load_date_end:day(a.available_to)});
 const city=(a,k)=>translateCity(a[k+'_city']||'',a[k+'_location'])||a[k+'_city']||'—';
 const price=a=>Number(a.price)>0?money(a.price,'GEL'):Number(a.price_usd)>0?money(a.price_usd,'USD'):t('Договорная','შეთანხმებით');
 const plural=(n,one,few,many)=>n%100>=11&&n%100<=14?many:n%10===1?one:[2,3,4].includes(n%10)?few:many;
 const count=n=>n+' '+t(plural(n,'запрос','запроса','запросов'),'მოთხოვნა');
 const tones={live:'green',deal:'blue',expired:'orange',done:'gray',off:'gray',stale:'gold',invalid:'orange',demo:'gray',duplicate:'gray'};
 const chip=r=>'<span class="ml-chip ml-'+tones[r.status]+'">'+(r.status==='live'?'<i></i>':ic(r.status==='deal'?'bag':r.status==='done'?'mark':r.status==='off'?'archive':'delay'))+x(r.status)+'</span>';
 const dealName=r=>t('Сделка','გარიგება')+' № '+r.deal.id;
 const emptyCount=()=>state==='loading'?t('Загружаем…','იტვირთება…'):state==='error'?t('Проверьте связь','შეამოწმეთ კავშირი'):t('Нет запросов','მოთხოვნები არ არის');
 function rows(){
  const list=[],seen=new Set(),deals=new Map(),groups=new Map(),today=loadingDayToday();
  for(const d of _deals){
   if(!valid(d.id)||!valid(d.transport_offer_id)||d.deal_source!=='transport'||Number(d.carrier_id)!==ownerId||['canceled','cancelled'].includes(d.status))continue;
   if(!deals.has(d.transport_offer_id))deals.set(d.transport_offer_id,d);
  }
  for(const o of inbox){
   const id=o.transport_offer_id;
   if(!valid(id)||!valid(o.id)||o._offer?.id!==id||Number(o._offer.user_id)!==ownerId)continue;
   if(!groups.has(id))groups.set(id,new Map());
   groups.get(id).set(o.id,o);
  }
  for(const a of _myTransportOffers){
   const id=a.id;
   if(!valid(id)||Number(a.user_id)!==ownerId||seen.has(id))continue;
   seen.add(id);
   const deal=deals.get(id),requests=Array.from(groups.get(id)?.values()||[]);
   const pending=requests.filter(o=>o.status==='pending'),accepted=requests.some(o=>o.status==='accepted');
   const end=day(a.available_to||a.available_from);
   const old=a.dates_expired===true||a.availability_status==='expired'||!!(end&&end<today);
   const status=a.status==='completed'||['completed','rated'].includes(deal?.status)?'done':
    a.status==='taken'||deal||accepted?'deal':a.status!=='active'?'off':a.is_demo?'demo':
    valid(a.duplicate_of_offer_id)?'duplicate':a.capacity_valid===false?'invalid':old?'expired':
    ['stale','unconfirmed'].includes(a.availability_status)?'stale':'live';
   const canEdit=a.status==='active'&&!a.is_demo&&!deal&&!accepted;
   const priceTag=deal?.agreed_price>0?money(deal.agreed_price,deal.currency||'GEL'):price(a);
   list.push({id,a,deal,status,pending,requests,canEdit,from:city(a,'from'),to:city(a,'to'),
    tab:['live','stale'].includes(status)?'live':status==='deal'?'deal':'archive',
    type:getTypeLabel(a.truck_type||'')||a.truck_type||'—',price:priceTag});
  }
  const at=r=>Date.parse(r.a.bumped_at||r.a.created_at)||0;
  return list.sort((a,b)=>at(b)-at(a));
 }
 function matches(r){
  if(kind!=='all'&&kind!==r.a.route_scope&&kind!==r.status&&!(kind==='pending'&&r.pending.length))return false;
  const text=[r.id,r.from,r.to,r.a.from_city,r.a.to_city,r.type,r.a.truck_type].join(' ').toLowerCase();
  return query.toLowerCase().split(/[\s→№#]+/).every(q=>text.includes(q));
 }
 function tools(){
  return `<div class="ml-tools"><h2>${x('title')}</h2><div class="ml-query">
   <div class="ml-search">${ic('search')}<input type="search" placeholder="${x('search')}" aria-label="${x('search')}" value="${esc(query)}">${square('clear','x',t('Очистить','გასუფთავება'))}</div>
   ${square('filter','filter',x('filter'))}</div>${add(true)}
   <div class="ml-tabs"></div></div><div class="ml-notice" role="status"></div><div class="ml-content"></div>`;
 }
 function card(r){
  const a=r.a;
  const lower=r.deal?'<span class="ml-linked">'+dealName(r)+ic('right')+'</span>':
   r.pending.length?'<strong class="ml-num">'+ic('chat')+count(r.pending.length)+'</strong>':
   r.status==='expired'?'<strong class="ml-amber">'+ic('calendar')+x('renew')+'</strong>':
   r.tab==='live'?'<span>'+emptyCount()+'</span>':'';
  return '<button type="button" class="ml-row mt-row" data-mt="open" data-id="'+r.id+'" aria-pressed="'+(selected===r.id)+'">'+
   '<span class="ml-between">'+chip(r)+'<small>№ '+r.id+'</small></span>'+
   '<span class="ml-between ml-itinerary"><strong>'+route(r)+'</strong><b>'+r.price+'</b></span>'+
   '<span class="ml-meta">'+ic(a.truck_type==='ref'?'snow':'truck')+'<span>'+esc(join(r.type,weight(a.capacity_kg)))+'</span></span>'+
   '<span class="ml-between ml-rowfoot"><span>'+ic('cal')+period(a)+'</span>'+lower+'</span></button>';
 }
 function panel(tone,icon,title,desc,action=''){
  return '<section class="ml-prompt ml-'+tone+'">'+(icon?'<span class="ml-orb">'+ic(icon)+'</span>':'')+
   '<div><h4>'+title+'</h4>'+(desc?'<p>'+desc+'</p>':'')+'</div>'+action+'</section>';
 }
 function prompt(r,lock){
  if(r.status==='deal'||r.status==='done'){
   const done=r.status==='done';
   return panel(done?'green':'blue',done?'done':'bag',done?t('Перевозка завершена','გადაზიდვა დასრულებულია'):t('Запрос принят','მოთხოვნა მიღებულია'),
    r.deal?dealName(r):'',button('deal','',r.deal?t('К сделке','გარიგება'):t('Все сделки','ყველა გარიგება')));
  }
  if(r.status==='duplicate')return panel('gray','info',t('Похожее объявление уже на бирже','მსგავსი განცხადება უკვე ბირჟაზეა'),
   t('Показывается объявление № ','ნაჩვენებია განცხადება № ')+r.a.duplicate_of_offer_id);
  if(!r.canEdit)return panel('gray','archive',r.status==='demo'?t('Демонстрационное объявление','საჩვენებელი განცხადება'):t('Объявление снято','განცხადება მოხსნილია'),'');
  let content='';
  if(r.status==='invalid')content=panel('orange','info',x('invalid'),t('Проверьте кузов и грузоподъёмность перед подтверждением.','დადასტურებამდე შეამოწმეთ ძარის ტიპი და ტვირთამწეობა.'));
  if(r.status==='expired')content=panel('orange','',t('Срок доступности истёк','ხელმისაწვდომობის ვადა გავიდა'),
   t('Когда машина снова свободна?','როდის იქნება მანქანა ისევ თავისუფალი?'),'<div class="mt-dates">'+
    button('today','',t('Сегодня','დღეს'),'','data-transport-today-id="'+r.id+'" '+lock)+
    button('renew','',t('Выбрать даты','თარიღების არჩევა'),'ml-primary',lock)+'</div>');
  if(r.status==='stale')content=panel('gold','calendar',t('Машина ещё свободна?','მანქანა ისევ თავისუფალია?'),period(r.a),
   button('confirm','',x('confirm'),'ml-primary','data-transport-recheck-id="'+r.id+'" '+lock));
  if(r.pending.length){
   return content+panel('gold','chat',count(r.pending.length)+t(plural(r.pending.length,' от грузовладельца',' от грузовладельцев',' от грузовладельцев'),' ტვირთის მფლობელებისგან'),
    t('Ждут вашего ответа','თქვენს პასუხს ელოდებიან'),button('requests','',t('Открыть','გახსნა'),'ml-primary'));
  }
  if(state==='error')return content+panel('gray','info',t('Не все запросы загрузились','ყველა მოთხოვნა ვერ ჩაიტვირთა'),'',button('retry','',x('retry')));
  return content||panel('gray','inbox',state==='ready'?t('Пока нет запросов','მოთხოვნები ჯერ არ არის'):emptyCount(),
   state==='ready'?t('Объявление видно грузовладельцам.','განცხადებას ტვირთის მფლობელები ხედავენ.'):'');
 }

 function detail(r){
  const a=r.a,s=transportBumpState(r.id),lock=s?.pending?'disabled aria-busy="true"':'';
  const scope=['local','intl'].includes(a.route_scope)?' · '+x(a.route_scope):'';
  const prop=(glyph,label,value)=>'<div class="ml-prop">'+ic(glyph)+'<div><small>'+x(label)+'</small><b>'+esc(value)+'</b></div></div>';
  const bump=r.tab==='live'&&r.canEdit;
  const next=bump&&!a.can_bump?transportBumpDate(a.next_bump_at||s?.nextBumpAt):'';
  const action=bump?button('bump','up',x('up'),'mt-up','data-transport-bump-id="'+r.id+'" '+(a.can_bump===true?lock:'disabled')):'';
  const edit=r.canEdit?action+button('edit','edit',x('edit'),'',lock)+square('more','more',t('Другие действия','სხვა მოქმედებები')):'';
  const history=!r.pending.length&&r.requests.length?button('history','chat',t('Запросы','მოთხოვნები')):'';
  const views=Number(a.views)||0,confirmed=day(a.last_confirmed_at);
  const info=bump?(next?t('Снова можно поднять ','ხელახლა აწევა შესაძლებელია ')+next:
   a.can_bump?t('Поднять можно раз в 24 часа','აწევა შესაძლებელია 24 საათში ერთხელ'):t('Поднятие недоступно','აწევა მიუწვდომელია')):'';
  const stale=s?.confirmedAt&&(s.from!==a.available_from||s.to!==a.available_to||s.confirmedAt!==a.last_confirmed_at);
  const feedback=!stale&&s?.key?transportOfferText(s.key,''):'';
  return '<div class="ml-return">'+button('back','back',x('title'))+chip(r)+'</div>'+
   '<div class="ml-banner"><div class="ml-heading"><small>'+x('ad')+' № '+r.id+scope+'</small><h3>'+route(r)+'</h3>'+
    '<div class="ml-summary">'+ic('truck')+'<span>'+esc(join(r.type,weight(a.capacity_kg)))+'</span></div>'+
    '<div class="ml-price">'+r.price+'<span>'+(r.deal?.agreed_price>0?t('Цена сделки','გარიგების ფასი'):x('price'))+'</span></div></div></div>'+
   '<div class="ml-inner">'+prompt(r,lock)+'<div class="ml-between ml-sect"><h4>'+t('Параметры рейса','რეისის დეტალები')+'</h4>'+chip(r)+'</div>'+
    '<div class="ml-facts">'+prop('cal','loading',period(a))+prop('truck','truck',r.type)+prop('weight','mass',weight(a.capacity_kg))+
     prop('verify','confirmed',confirmed&&confirmed===loadingDayToday()?t('Сегодня','დღეს'):dates({load_date:confirmed}))+'</div>'+
    (a.notes?'<div class="ml-comment"><h4>'+x('note')+'</h4><p>'+esc(a.notes)+'</p></div>':'')+
    (edit||history?'<div class="ml-buttons">'+edit+history+'</div>':'')+
    '<div class="mt-aux"><span>'+ic('eye')+number(views)+' '+t(plural(views,'просмотр','просмотра','просмотров'),'ნახვა')+'</span>'+
     (info?'<span>'+ic(next?'delay':'up')+esc(info)+'</span>':'')+'</div>'+
    '<div class="mt-feedback" data-transport-bump-feedback="'+r.id+'" role="status">'+esc(feedback)+'</div></div>';
 }
 function empty(any){
  const loading=state==='loading',error=state==='error';
  const title=any?t('Ничего не найдено','ვერაფერი მოიძებნა'):error?t('Не удалось загрузить объявления','განცხადებები ვერ ჩაიტვირთა'):loading?t('Загружаем…','იტვირთება…'):t('Пока нет объявлений','განცხადებები ჯერ არ გაქვთ');
  const action=any?button('reset','',t('Сбросить фильтры','ფილტრის გასუფთავება')):error?button('retry','',x('retry')):loading?'':'<p>'+t('Укажите маршрут и даты, когда свободна машина.','მიუთითეთ მარშრუტი და როდის არის მანქანა თავისუფალი.')+'</p>'+add(false);
  return '<div class="ml-blank">'+ic(any?'search':'truck')+'<h3>'+title+'</h3>'+action+'</div>';
 }
 const find=s=>host.querySelector(s);
 function paint(){
  if(!host||!signed())return;
  const all=rows(),base=all.filter(matches),group=k=>k==='all'?base:base.filter(r=>r.tab===k);
  const list=group(tab),row=list.find(r=>r.id===selected)||list[0];
  if(selected!==row?.id){reading=false;selected=row?.id||0;}
  host.classList.toggle('ml-reading',reading);
  find('[data-mt=clear]').hidden=!query;
  find('[data-mt=filter]').setAttribute('aria-pressed',String(kind!=='all'));
  html(find('.ml-tabs'),['all','live','deal','archive'].map(k=>{
   const n=group(k).length;
   return '<button type="button" data-mt="tab" data-key="'+k+'" aria-pressed="'+(tab===k)+'">'+x(k)+(n?'<b>'+n+'</b>':'')+'</button>';
  }).join(''));
  html(find('.ml-notice'),state==='error'&&all.length?t('Не все запросы загрузились.','ყველა მოთხოვნა ვერ ჩაიტვირთა.')+button('retry','',x('retry')):'');
  const content=find('.ml-content');
  if(!row){html(content,empty(all.length));return;}
  html(content,'<div class="ml-rows"></div><article class="ml-detail mt-detail"></article>');
  const left=find('.ml-rows'),right=find('.ml-detail'),focus=document.activeElement?.dataset?.id;
  html(left,list.map(card).join(''));
  if(valid(Number(focus)))left.querySelector('[data-id="'+Number(focus)+'"]')?.focus({preventScroll:true});
  html(right,detail(row));
  if(right.dataset.id!==String(selected)){right.scrollTop=0;right.dataset.id=String(selected);}
 }
 function dismiss(){
  if(!box)return;
  box.close();box.remove();box=null;
 }
 function dialog(title,body,id){
  dismiss();
  box=document.createElement('dialog');box.id='myTransportDialog';box.setAttribute('aria-labelledby','mtTitle');
  box.innerHTML='<div class="ml-between"><h3 id="mtTitle">'+title+'</h3>'+square('close','x',x('close'))+'</div>'+body;
  box.dataset.id=String(id||0);
  box.addEventListener('cancel',event=>{event.preventDefault();if(!busy)dismiss();});
  box.addEventListener('click',click);
  document.body.append(box);box.showModal();
 }
 function choose(){
  const choices=[['all','route',x('other')],['local','pin',x('local')],['intl','truck',x('intl')],['pending','chat',x('pending')],['stale','verify',x('stale')],['expired','delay',x('expired')],['off','archive',x('off')]];
  dialog(x('filter'),'<div class="ml-picker">'+choices.map(([k,i,label])=>button('kind',i,label+(k===kind?ic('mark'):''),'','data-key="'+k+'" aria-pressed="'+(k===kind)+'"')).join('')+'</div>');
 }
 function requests(r){
  const items=r.pending.map(o=>{
   const data='data-key="'+o.id+'"';
   return '<section class="mt-quote"><div class="ml-between"><strong>'+esc(o.cargo_description||t('Груз','ტვირთი'))+'</strong><b>'+money(o.price,'GEL')+'</b></div>'+
    '<small>'+t('Запрос','მოთხოვნა')+' № '+o.id+(o.weight_kg>0?' · '+weight(o.weight_kg):'')+'</small>'+
    (o.message?'<p>'+esc(o.message)+'</p>':'')+'<div class="ml-buttons">'+
    button('chat','chat',t('Написать','მიწერა'),'',data)+button('review','',t('Рассмотреть','განხილვა'),'ml-primary',data)+'</div></section>';
  }).join('');
  dialog(x('requests')+' · № '+r.id,'<div class="ml-between mt-trip"><b>'+route(r)+'</b><small>'+period(r.a)+'</small></div>'+items+
   '<div class="ml-hint">'+ic('info')+t('Контакты откроются после принятия запроса.','საკონტაქტო მონაცემები გამოჩნდება მოთხოვნის მიღების შემდეგ.')+'</div>',r.id);
  box.dataset.requests='1';
 }
 function renew(r){
  const today=loadingDayToday(),tomorrow=shiftLoadingDay(today,1);
  const input=(name,label,min)=>'<label>'+label+'<input required name="'+name+'" type="date" min="'+min+'" value="'+tomorrow+'"></label>';
  const quick=[t('Сегодня','დღეს'),t('Завтра','ხვალ'),t('Послезавтра','ზეგ')];
  dialog(x('renew'),'<dl><div class="ml-between"><dt>'+t('Маршрут','მარშრუტი')+'</dt><dd>'+route(r)+'</dd></div>'+
   '<div class="ml-between"><dt>№ '+r.id+'</dt><dd>'+esc(r.type)+' · '+weight(r.a.capacity_kg)+'</dd></div></dl>'+
   '<form><div class="ml-dates">'+input('start',t('Свободна с','თავისუფალია'),today)+input('end',t('По','ჩათვლით'),tomorrow)+'</div>'+
   '<div class="ml-quick">'+quick.map((v,i)=>button('quick','',v,'','data-key="'+i+'"')).join('')+'</div>'+
   '<p class="ml-hint">'+ic('info')+t('У объявления № '+r.id+' изменятся даты доступности. Второе объявление не появится.','№ '+r.id+' განცხადებაში თარიღები შეიცვლება. ახალი განცხადება არ შეიქმნება.')+'</p>'+
   '<p role="alert"></p><div class="ml-buttons">'+button('close','',x('cancel'))+'<button type="submit" class="ml-btn ml-primary">'+ic('mark')+x('save')+'</button></div></form>',r.id);
  const form=box.querySelector('form');
  form.elements.start.addEventListener('change',()=>{
   const {start,end}=form.elements;
   end.min=start.value;if(end.value<start.value)end.value=start.value;
  });
  form.addEventListener('submit',saveDates);
 }
 function reveal(id){
  tab=kind='all';query='';selected=id;reading=true;find('input').value='';paint();
  const left=find('.ml-rows'),current=left?.querySelector('[aria-pressed=true]');
  if(current)left.scrollTop=current.offsetTop;
 }
 async function saveDates(e){
  e.preventDefault();
  if(busy||!signed()||!box)return;
  const form=e.currentTarget,alert=form.querySelector('[role=alert]'),id=Number(box.dataset.id);
  const r=rows().find(r=>r.id===id);
  if(!r?.canEdit||r.status!=='expired'||transportBumpState(id)?.pending){dismiss();paint();return;}
  const start=form.elements.start.value,end=form.elements.end.value;
  if(!start||!end||start<loadingDayToday()||end<start){
   alert.textContent=t('Проверьте даты.','შეამოწმეთ თარიღები.');return;
  }
  if(!ensureActionRole('carrier')||window.CaucasLegal?.allowAction?.()===false){dismiss();return;}
  const ref=box,token=getToken(),version=epoch;
  const current=()=>version===epoch&&signed()&&getToken()===token&&ref===box;
  const lock=v=>{busy=v;ref.querySelectorAll('button,input').forEach(b=>b.disabled=v);};
  const failed=t('Не удалось изменить даты. Проверьте объявление и повторите попытку.','თარიღები ვერ განახლდა. შეამოწმეთ განცხადება და სცადეთ ხელახლა.');
  const ctl=new AbortController(),timeout=setTimeout(()=>ctl.abort(),15000);
  ref.addEventListener('close',()=>ctl.abort(),{once:true});
  lock(true);alert.textContent='';
  try{
   const response=await fetch(API_BASE+'/api/transport/'+id,{method:'PATCH',credentials:'omit',redirect:'error',cache:'no-store',
    signal:ctl.signal,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},
    body:JSON.stringify({available_from:transportOfferDateISO(start),available_to:end===start?null:transportOfferDateISO(end),confirm_availability:true})});
   const data=await response.json();
   if(!current())return;
   const saved=data?.offer;
   if(!response.ok||!data?.ok||saved?.id!==id||Number(saved.user_id)!==ownerId||saved.status!=='active'||saved.availability_status!=='confirmed'||
      day(saved.available_from)!==start||day(saved.available_to||saved.available_from)!==end){
    alert.textContent=data?.detail?.code==='duplicate_transport_offer'?t('На эти даты уже есть такое объявление.','ამ თარიღებზე ასეთი განცხადება უკვე არსებობს.'):failed;return;
   }
   busy=false;dismiss();
   renderMyTransportOffers(_myTransportOffers.map(a=>a.id===id?saved:a));
   reveal(id);
   showToast(t('Даты обновлены. Машина снова на бирже.','თარიღები განახლდა. მანქანა ისევ ბირჟაზეა.'));
   loadMyTransportOffers();loadTransportOffers();
  }catch(_){if(current())alert.textContent=failed;}
  finally{clearTimeout(timeout);if(current())lock(false);}
 }

 function click(e){
  const b=e.target.closest('[data-mt]');
  if(!b||!signed()||busy||b.disabled)return;
  const {mt:a,key,id}=b.dataset;
  if(a==='close')return dismiss();
  if(a==='quick'){
   const {start,end}=b.form.elements;
   start.value=end.value=end.min=shiftLoadingDay(loadingDayToday(),Number(key));return;
  }
  if(a==='add'&&canPost())return openPostTransportOffer();
  if(a==='retry')return loadIncomingTransportRequests();
  if(a==='filter')return choose();
  if(['tab','kind','reset','clear'].includes(a)){
   if(a!=='clear'){tab=a==='tab'?key:'all';kind=a==='kind'?key:'all';}
   if(a!=='tab'){query='';find('input').value='';}
   dismiss();selected=0;reading=false;paint();
   if(a==='clear')find('input').focus();
   if(find('.ml-rows'))find('.ml-rows').scrollTop=0;
   return;
  }
  if(a==='back'){
   reading=false;paint();find('.ml-row[aria-pressed=true]')?.focus({preventScroll:true});return;
  }
  if(a==='open'){
   selected=Number(id);reading=true;paint();
   if(window.innerWidth<=768)find('[data-mt=back]')?.focus({preventScroll:true});
   return;
  }
  const r=rows().find(r=>r.id===(box?Number(box.dataset.id):selected));
  dismiss();
  if(!r)return;
  if(a==='requests'&&r.pending.length)return requests(r);
  if(a==='review'||a==='chat'||a==='history'){
   const request=r.pending.find(o=>o.id===Number(key));
   if(a!=='history'&&!request)return;
   if(a==='chat')return window.openPlatformChat({transport_request_id:request.id});
   switchCabTab('inbox',null);window.CaucasResponses?.openTransport(r.id,request?.id);window.scrollTo(0,0);return;
  }
  if(a==='deal'&&['done','deal'].includes(r.status)){
   switchCabTab('deals',null);if(r.deal)window.CaucasDeals?.open(r.deal.id);window.scrollTo(0,0);return;
  }
  if(!r.canEdit||transportBumpState(r.id)?.pending)return;
  if(a==='edit')return editMyTransportOffer(r.id);
  if(a==='renew'&&r.status==='expired')return renew(r);
  if(a==='more')return dialog(x('ad')+' № '+r.id,'<div class="ml-picker">'+button('edit','edit',x('edit'))+button('remove','remove',x('removeAd'),'ml-danger')+'</div>',r.id);
  if(a==='remove')return deleteMyTransportOffer(r.id);
  if(a==='confirm'&&r.status==='stale')return recheckMyTransport(r.id);
  const version=epoch;
  if(a==='today'&&r.status==='expired'){
   confirmMyTransportToday(r.id).then(()=>{
    if(epoch===version&&signed()&&selected===r.id&&transportBumpState(r.id)?.key==='transport_today_success')reveal(r.id);
   });
  }
  if(a==='bump'&&r.tab==='live'&&r.a.can_bump===true){
   bumpMyTransportOffer(r.id).then(()=>{
    if(epoch===version&&signed()&&selected===r.id&&transportBumpState(r.id)?.key==='transport_bump_success'){
     paint();const left=find('.ml-rows');if(left)left.scrollTop=0;
    }
   });
  }
 }
 function search(e){if(e.target.type==='search'&&signed()){query=e.target.value;paint();}}
 function reset(){
  ++epoch;clearTimeout(timer);dismiss();
  if(host){
   host.removeEventListener('click',click);host.removeEventListener('input',search);
   host.classList.remove('ml-ready','ml-reading');host.replaceChildren();delete host.dataset.lang;
  }
  host=owner=null;selected=ownerId=0;reading=busy=false;query='';tab=kind='all';inbox=[];
 }
 function render(target,incoming,status){
  if(!target||!user||!valid(uid())||!getToken()||!canPost()){reset();return;}
  if(host!==target||!signed()){
   reset();host=target;owner=user;ownerId=uid();
   host.classList.add('ml-ready');host.addEventListener('click',click);host.addEventListener('input',search);
  }
  if(host.dataset.lang!==lang){
   if(!busy)dismiss();
   host.dataset.lang=lang;host.innerHTML=tools();
  }
  inbox=incoming;state=status;paint();
  // Re-read eligibility from the server when the next cooldown ends.
  clearTimeout(timer);
  const time=Date.now();
  const next=_myTransportOffers.reduce((min,a)=>{
   const at=Date.parse(a.next_bump_at);
   return a.status==='active'&&!a.can_bump&&at>time&&at<min?at:min;
  },Infinity);
  if(next<Infinity)timer=setTimeout(()=>{if(signed())loadMyTransportOffers();},Math.min(next-time+1000,2147483647));
 }
 window.CaucasMyTransport={render,reset};
})();
