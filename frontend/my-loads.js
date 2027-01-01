/* Private cabinet — use the same owner data, posting form, responses and deals
   as the rest of the cabinet. No additional storage or public endpoints. */
(function(){
 'use strict';
 const valid=n=>Number.isSafeInteger(n)&&n>0;
 const ge=()=>lang==='ge';
 const t=(ru,ka)=>ge()?ka:ru;
 const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
 const icons={
  search:'<circle cx="10.5" cy="10.5" r="7.25"/><path d="m16 16 5 5"/>',
  send:'<path d="M21.6 2.6 15.1 21l-4.5-7.5L3 9.4 21.6 2.6ZM10.6 13.5l11-10.9"/>',
  filter:'<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2.4"/><circle cx="15" cy="17" r="2.4"/>',
  bag:'<rect x="3" y="6" width="18" height="15" rx="3"/><path d="M8 6V4q0-2 2-2h4q2 0 2 2v2M8 13l3 3 5-5"/>',
  x:'<path d="M5 5l14 14M5 19 19 5"/>',
  right:'<path d="m9 6 6 6-6 6"/>',
  go:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  back:'<path d="M20 12H4m6-6-6 6 6 6"/>',
  truck:'<path d="M3 17H2V5h12v12H8m6-9h4l4 5v4h-1.7M14 17h2.3M18 9v4h3"/><circle cx="6" cy="17" r="2.15"/><circle cx="18.3" cy="17" r="2.15"/>',
  box:'<path d="m12 2 9 5v10l-9 5-9-5V7l9-5ZM3.4 7.3 12 12l8.6-4.7M12 12v9.7M7.5 4.5l9 5V13"/>',
  mark:'<path d="m5 12 4 4 10-10"/>',
  delay:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  chat:'<path d="M21 11.3c0 4.6-4.1 8.3-9 8.3-1.3 0-2.6-.2-3.8-.6L3 21l1.3-5.5A8 8 0 0 1 3 11.3C3 6.7 7 3 12 3s9 3.7 9 8.3Z"/><path d="M8 9.5h8M8 13.5h5"/>',
  done:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  info:'<circle cx="12" cy="12" r="9.5"/><path d="M12 16v-5m0-3h.01"/>',
  more:'<circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/>',
  add:'<path d="M5 12h14m-7-7v14"/>',
  edit:'<path d="m4 16 12.5-12.5a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4M13 21h8"/>',
  cal:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M7 14h2m3 0h2m-7 3h2"/>',
  weight:'<path d="M4 9q.2-1 2-1h12q1.8 0 2 1l2 10q.2 2-2 2H4q-2 0-2-2z"/><circle cx="12" cy="5" r="3"/><path d="M12 12v4"/>',
  card:'<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M2 10h20M6 15h4"/>',
  pin:'<path d="M20 10q0 5-8 12Q4 15 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.7"/>',
  remove:'<path d="M3 6h18M5 6l1 14q.2 1 2 1h8q1.7 0 2-1l1-14M9 6V3h6v3m-5 4v7m4-7v7"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 6 2.4 2L16 13"/>',
  route:'<circle cx="5" cy="5" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M7.5 5H17a3.5 3.5 0 1 1 0 7H7a3.5 3.5 0 1 0 0 7h9.5"/>'
 };
 const ic=k=>'<svg class="ml-i" viewBox="0 0 24 24" aria-hidden="true">'+icons[k]+'</svg>';
 const labels={
  title:["Мои грузы","ჩემი ტვირთები"],
  edit:["Изменить груз","ტვირთის შეცვლა"],
  renew:["Обновить даты","თარიღების განახლება"],
  all:["Все","ყველა"],
  live:["На бирже","ბირჟაზე"],
  deal:["В сделке","გარიგებაშია"],
  archive:["Архив","არქივი"],
  expired:["Срок истёк","ვადა გავიდა"],
  done:["Завершено","დასრულებულია"],
  local:["По Грузии","საქართველოში"],
  intl:["Международные","საერთაშორისო"],
  other:["Все направления","ყველა მიმართულება"],
  search:["Маршрут, груз или номер","მარშრუტი, ტვირთი, №"],
  close:["Закрыть","დახურვა"],
  cancel:["Отмена","გაუქმება"],
  filter:["Фильтр","ფილტრი"],
  add:["Разместить груз","ტვირთის განთავსება"],
  save:["Сохранить","შენახვა"],
  cargo:["Груз","ტვირთი"],
  loading:["Загрузка","დატვირთვა"],
  pay:["Оплата","გადახდა"],
  truck:["Кузов","ძარის ტიპი"],
  mass:["Вес","წონა"],
  money:["Бюджет","ბიუჯეტი"],
  note:["Комментарий","კომენტარი"],
  removeAd:["Снять с публикации","განცხადების მოხსნა"],
  hidden:['Скрыто','დამალულია'], retry:['Повторить','ხელახლა ცდა']
 };
 const x=k=>t(...labels[k]);
 let host=null,owner=null,ownerId=0,selected=0,reading=false,query='',tab='all',kind='all',state='',box=null,busy=false;
 const uid=()=>Number(user?.userId??user?.id??(typeof currentUserId!=='undefined'?currentUserId:0));
 const signed=()=>!!owner&&owner===user&&uid()===ownerId&&!!getToken();
 const canPost=()=>['both','shipper'].includes(user?.role);
 const add=compact=>canPost()?button('add','add',compact?
  '<span>'+x('add')+'</span><span>'+t('Добавить','დამატება')+'</span>':x('add'),'ml-post','aria-label="'+x('add')+'"'):'';
 const button=(a,i,s,css='',extra='')=>'<button type="button" class="ml-btn '+css+'" data-ml="'+a+'" '+extra+'>'+(i?ic(i):'')+s+'</button>';
 const square=(a,i,label,css='')=>button(a,i,'','ml-square '+css,'aria-label="'+esc(label)+'" title="'+esc(label)+'"');
 const months=['იან','თებ','მარ','აპრ','მაი','ივნ','ივლ','აგვ','სექ','ოქტ','ნოე','დეკ'];
 const dateText=day=>ge()?Number(day.slice(8,10))+' '+months[Number(day.slice(5,7))-1]:new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',day:'numeric',month:'short'}).format(new Date(day+'T00:00:00Z'));
 function dates(a){
  const start=a.load_date,end=a.load_date_end;
  if(!start||start===end||!end)return start||end?dateText(start||end):'—';
  return (start.slice(0,7)===end.slice(0,7)?Number(start.slice(-2)):dateText(start))+'–'+dateText(end);
 }
 const city=(a,k)=>translateCity(a[k]||'',a[k+'_location'])||a[k]||'—';
 const route=r=>'<span>'+esc(r.from)+'</span>'+ic('go')+'<span>'+esc(r.to)+'</span>';
 const number=n=>Number(n).toLocaleString(ge()?'ka-GE':'ru-RU',{maximumFractionDigits:3});
 const weight=n=>n>0?number(n>=1000?n/1000:n)+(n>=1000?t(' т',' ტ'):t(' кг',' კგ')):'—';
 const currency=v=>v==='USD'||v==='$'?'$':v==='GEL'||v==='₾'?'₾':v==='EUR'?'€':v;
 const money=(n,c)=>Number(n)>0?number(n)+' '+esc(currency(c)):'—';
 const join=(...parts)=>parts.filter(Boolean).join(' · ');
 function payment(pay){
  const known=new Map([['cash',t('Наличными','ნაღდი ანგარიშსწორებით')],['bank_3d',t('Перевод до 3 дней','გადარიცხვა 3 დღეში')],
   ['bank_7d',t('Перевод до 7 дней','გადარიცხვა 7 დღეში')],['prepay_50',t('Предоплата 50%','წინასწარი გადახდა 50%')],['prepay_100',t('Предоплата 100%','წინასწარი გადახდა 100%')]]);
  return known.get(pay)||(typeof translatePay==='function'?translatePay(pay):pay)||'—';
 }
 function count(n){
  const form=n%100>=11&&n%100<=14?'откликов':n%10===1?'отклик':[2,3,4].includes(n%10)?'отклика':'откликов';
  return n+' '+t(form,'შეთავაზება');
 }
 // The server hides active loads at the end of the last loading day in Tbilisi.
 // An explicit archived/paused status is different and never auto-reactivates.
 function rows(){
  const day=loadingDayToday(),seen=new Set(),deals=new Map(),list=[];
  for(const d of _deals){
   if(!valid(d.id)||!valid(d.load_id)||d.deal_source==='transport'||['canceled','cancelled'].includes(d.status))continue;
   if(d.shipper_id!=null&&Number(d.shipper_id)!==ownerId)continue;
   if(!deals.has(d.load_id))deals.set(d.load_id,d);
  }
  for(const a of _myLoads){
   const id=a.id;
   if(!valid(id)||a.serverId!==id||Number(a.userId)!==ownerId||seen.has(id)||a.status==='canceled')continue;
   seen.add(id);
   const deal=deals.get(id),offers=(_loadResponses[id]||[]).filter(o=>valid(o.id));
   const pending=offers.filter(o=>o.status==='pending'),accepted=offers.some(o=>o.status==='accepted');
   const date=a.load_date_end||a.load_date;
   const status=a.status==='completed'||['completed','rated'].includes(deal?.status)?'done':
    a.status==='taken'||deal||accepted?'deal':a.status!=='active'||a.is_demo?'hidden':date&&date>=day?'live':'expired';
   const canEdit=canPost()&&(status==='live'||status==='expired');
   const amount=deal?.agreed_price||deal?.price;
   list.push({id,a,deal,offers,pending,status,canEdit,from:city(a,'from'),to:city(a,'to'),
    tab:status==='live'||status==='deal'?status:'archive',type:getTypeLabel(a.type)||a.typeLabel||'',
    price:amount?money(amount,deal.currency||a.cur):money(a.price,a.cur),agreed:!!amount});
  }
  return list;
 }
 function matches(r){
  if(kind!=='all'&&kind!==r.a.scope&&kind!==r.status)return false;
  const text=[r.id,r.from,r.to,r.a.from,r.a.to,r.a.desc,r.type].join(' ').toLowerCase();
  return query.toLowerCase().split(/[\s→№#]+/).every(q=>text.includes(q));
 }
 const tones={live:'green',deal:'blue',expired:'orange',done:'gray',hidden:'gray'};
 const chip=r=>'<span class="ml-chip ml-'+tones[r.status]+'">'+(r.status==='live'?'<i></i>':ic(r.status==='deal'?'bag':r.status==='done'?'mark':'delay'))+x(r.status)+'</span>';
 const dealName=r=>t('Сделка','გარიგება')+' № '+r.deal.id;
 const noOffers=()=>state==='loading'?t('Загружаем…','იტვირთება…'):state==='error'?t('Проверьте связь','შეამოწმეთ კავშირი'):t('Нет откликов','ჯერ პასუხი არ არის');
 function tools(){
  return `<div class="ml-tools"><h2>${x('title')}</h2><div class="ml-query">
   <div class="ml-search">${ic('search')}<input type="search" placeholder="${x('search')}" aria-label="${x('search')}" value="${esc(query)}">${square('clear','x',t('Очистить','გასუფთავება'))}</div>
   ${square('filter','filter',x('filter'))}</div>${add(true)}
   <div class="ml-tabs"></div></div><div class="ml-notice" role="status"></div><div class="ml-content"></div>`;
 }
 function card(r){
  const a=r.a;
  const lower=r.status==='live'?r.pending.length?'<strong class="ml-num">'+ic('chat')+count(r.pending.length)+'</strong>':'<span>'+(r.offers.length?t('История откликов','შეთავაზებების ისტორია'):noOffers())+'</span>':
   r.status==='expired'&&r.canEdit?'<strong class="ml-amber">'+ic('calendar')+x('renew')+'</strong>':
   r.deal?'<span class="ml-linked">'+dealName(r)+ic('right')+'</span>':'';
  return `<button type="button" class="ml-row" data-ml="open" data-id="${r.id}" aria-pressed="${selected===r.id}">
   <span class="ml-between">${chip(r)}<small>№ ${r.id}</small></span>
   <span class="ml-between ml-itinerary"><strong>${route(r)}</strong><b>${r.price}</b></span>
   <span class="ml-meta">${esc(join(a.desc?.split(/[.\n]/)[0],weight(a.kg),r.type))}</span>
   <span class="ml-between ml-rowfoot"><span>${ic('cal')}${dates(a)}</span>${lower}</span></button>`;
 }
 function prompt(r){
  let tone='gold',icon='send',title,desc='',action='';
  const bids=r.pending;
  if(r.status==='deal'||r.status==='done'){
   const done=r.status==='done';
   tone=done?'green':'blue';icon=done?'done':'bag';
   title=done?t('Перевозка завершена','გადაზიდვა დასრულებულია'):t('Перевозчик выбран','გადამზიდავი შერჩეულია');
   desc=r.deal?dealName(r):t('Подробности в разделе «Сделки»','დეტალები იხილეთ გარიგებებში');
   action=button('deal','',r.deal?t('К сделке','გარიგება'):t('Все сделки','ყველა გარიგება'));
  }else if(r.status==='expired'&&r.canEdit){
   icon='calendar';title=r.a.load_date?t('Срок загрузки истёк','დატვირთვის ვადა გავიდა'):t('Нет даты загрузки','დატვირთვის თარიღი არ არის');
   desc=t('Груз скрыт с биржи. Укажите новые даты, чтобы вернуть его в поиск.','ტვირთი ბირჟაზე აღარ ჩანს. ძიებაში დასაბრუნებლად მიუთითეთ ახალი თარიღები.');
   action=button('renew','',x('renew'),'ml-primary');
  }else if(r.status!=='live'){
   icon='info';tone='gray';title=t('Груз скрыт с биржи','ტვირთი ბირჟაზე არ ჩანს');
   desc=t('Данные объявления сохранены в архиве.','განცხადების მონაცემები არქივში ინახება.');
  }else if(bids.length){
   title=count(bids.length)+t(bids.length===1?' от перевозчика':' от перевозчиков',bids.length===1?' გადამზიდავისგან':' გადამზიდავებისგან');
   // Never rank prices in different currencies or substitute a missing quote.
   const cur=currency(bids[0].currency||'GEL');
   if(bids.every(b=>Number(b.price)>0&&currency(b.currency||'GEL')===cur))
    desc=t(bids.length===1?'Цена':'Самая низкая цена',bids.length===1?'ფასი':'ყველაზე დაბალი ფასი')+' '+money(Math.min(...bids.map(b=>b.price)),cur);
   action=button('bids','',bids.length===1?t('Посмотреть','ნახვა'):t('Сравнить','შედარება'),'ml-primary');
  }else{
   icon='delay';tone='gray';
   title=r.offers.length?t('Нет новых откликов','ახალი შეთავაზებები არ არის'):state==='ready'?t('Ждём откликов','ველით შეთავაზებებს'):noOffers();
   desc=t('Груз виден перевозчикам на бирже.','ტვირთს გადამზიდავები ბირჟაზე ხედავენ.');
  }
  return `<section class="ml-prompt ml-${tone}"><span class="ml-orb">${ic(icon)}</span><div><h4>${title}</h4>${desc?'<p>'+desc+'</p>':''}</div>${action}</section>`;
 }
 function detail(r){
  const a=r.a,scope=['local','intl'].includes(a.scope)?' · '+x(a.scope):'';
  const prop=(glyph,label,value)=>'<div class="ml-prop">'+ic(glyph)+'<div><small>'+x(label)+'</small><b>'+esc(value)+'</b></div></div>';
  const change=r.canEdit?button('edit','edit',x('edit'))+square('more','more',t('Другие действия','სხვა მოქმედებები')):'';
  const history=r.offers.length&&!(r.status==='live'&&r.pending.length)?button('bids','chat',t('Отклики','გამოხმაურებები')):'';
  return `<div class="ml-return">${button('back','back',x('title'))}${chip(r)}</div>
   <div class="ml-banner"><div class="ml-heading"><small>${x('cargo')} № ${r.id}${scope}</small><h3>${route(r)}</h3>
    <div class="ml-summary">${ic('box')}<span>${esc(join(a.desc?.split(/[.\n]/)[0]||r.type,weight(a.kg)))}</span></div>
    <div class="ml-price">${r.price}<span>${r.agreed?t('Цена сделки','გარიგების ფასი'):x('money')}</span></div></div></div>
   <div class="ml-inner">${prompt(r)}
    <div class="ml-between ml-sect"><h4>${t('Условия перевозки','გადაზიდვის პირობები')}</h4>${chip(r)}</div>
    <div class="ml-facts">${prop('cal','loading',dates(a))+prop('truck','truck',r.type)+prop('weight','mass',weight(a.kg))+prop('card','pay',payment(a.pay))}</div>
    ${a.desc?'<div class="ml-comment"><h4>'+x('note')+'</h4><p>'+esc(a.desc)+'</p></div>':''}
    <div class="ml-buttons">${change+history}</div>
   </div>`;
 }
 function empty(any){
  const loading=state==='loading',error=state==='error';
  const title=any?t('Грузы не найдены','ტვირთები ვერ მოიძებნა'):error?t('Не удалось загрузить грузы','ტვირთები ვერ ჩაიტვირთა'):loading?t('Загружаем грузы…','ტვირთები იტვირთება…'):t('Вы ещё не размещали грузы','ტვირთი ჯერ არ განგითავსებიათ');
  const action=any?button('reset','',t('Сбросить фильтры','ფილტრის გასუფთავება')):error?button('retry','',x('retry')):loading?'':add(false);
  return '<div class="ml-blank">'+ic(any?'search':'box')+'<h3>'+title+'</h3>'+action+'</div>';
 }
 function html(node,value){
  if(node._ml===value)return;
  node.innerHTML=value;node._ml=value;
 }
 const find=s=>host.querySelector(s);
 function paint(){
  if(!host||!signed())return;
  const all=rows(),base=all.filter(matches),group=k=>k==='all'?base:base.filter(r=>r.tab===k);
  const list=group(tab),row=list.find(r=>r.id===selected)||list[0];
  if(selected!==row?.id){reading=false;selected=row?.id||0;}
  host.classList.toggle('ml-reading',reading);
  find('[data-ml=clear]').hidden=!query;
  find('[data-ml=filter]').setAttribute('aria-pressed',String(kind!=='all'));
  html(find('.ml-tabs'),['all','live','deal','archive'].map(k=>{
   const n=group(k).length;
   return '<button type="button" data-ml="tab" data-key="'+k+'" aria-pressed="'+(tab===k)+'">'+x(k)+(n?'<b>'+n+'</b>':'')+'</button>';
  }).join(''));
  html(find('.ml-notice'),state==='error'&&all.length?t('Не все данные обновлены.','ყველა მონაცემი ვერ განახლდა.')+button('retry','',x('retry')):'');
  const content=find('.ml-content');
  if(!row){html(content,empty(all.length));return;}
  html(content,'<div class="ml-rows"></div><article class="ml-detail"></article>');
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
  box=document.createElement('dialog');box.id='myLoadsDialog';box.setAttribute('aria-labelledby','mlTitle');
  box.innerHTML='<div class="ml-between"><h3 id="mlTitle">'+title+'</h3>'+square('close','x',x('close'))+'</div>'+body;
  box.dataset.id=String(id||0);
  box.addEventListener('cancel',event=>{event.preventDefault();if(!busy)dismiss();});
  box.addEventListener('click',click);
  document.body.append(box);box.showModal();
 }
 function choose(){
  const choices=[['all','route',x('other')],['local','pin',x('local')],['intl','truck',x('intl')],['expired','delay',x('expired')],['done','done',x('done')]];
  dialog(x('filter'),'<div class="ml-picker">'+choices.map(([k,i,label])=>button('kind',i,label+(k===kind?ic('mark'):''),'','data-key="'+k+'" aria-pressed="'+(k===kind)+'"')).join('')+'</div>');
 }
 function renew(r){
  const today=loadingDayToday(),tomorrow=shiftLoadingDay(today,1);
  const input=(name,label,min)=>'<label>'+label+'<input required name="'+name+'" type="date" min="'+min+'" value="'+tomorrow+'"></label>';
  const quick=[t('Сегодня','დღეს'),t('Завтра','ხვალ'),t('Послезавтра','ზეგ')];
  dialog(x('renew'),`<dl><div class="ml-between"><dt>${t('Маршрут','მარშრუტი')}</dt><dd>${route(r)}</dd></div>
   <div class="ml-between"><dt>${x('cargo')} № ${r.id}</dt><dd>${esc(r.type)} · ${weight(r.a.kg)}</dd></div></dl>
   <form><div class="ml-dates">${input('start',t('Загрузка с','დატვირთვა'),today)+input('end',t('По','ჩათვლით'),tomorrow)}</div>
   <div class="ml-quick">${quick.map((v,i)=>button('quick','',v,'','data-key="'+i+'"')).join('')}</div>
   <p class="ml-hint">${ic('info')}${t('Обновятся даты груза № '+r.id+'. История откликов сохранится.','განახლდება ტვირთი № '+r.id+'. შეთავაზებების ისტორია შენარჩუნდება.')}</p>
   <p role="alert"></p><div class="ml-buttons">${button('close','',x('cancel'))}<button type="submit" class="ml-btn ml-primary">${ic('mark')+x('save')}</button></div></form>`,r.id);
  const form=box.querySelector('form');
  form.elements.start.addEventListener('change',()=>{
   const {start,end}=form.elements;
   end.min=start.value;if(end.value<start.value)end.value=start.value;
  });
  form.addEventListener('submit',saveDates);
 }
 async function saveDates(e){
  e.preventDefault();
  if(busy||!signed()||!box)return;
  const form=e.currentTarget,alert=form.querySelector('[role=alert]'),id=Number(box.dataset.id);
  const r=rows().find(r=>r.id===id);
  if(!r?.canEdit||r.status!=='expired'){dismiss();paint();return;}
  const start=form.elements.start.value,end=form.elements.end.value;
  if(!start||!end||start<loadingDayToday()||end<start){
   alert.textContent=t('Проверьте период загрузки.','შეამოწმეთ დატვირთვის პერიოდი.');return;
  }
  const ref=box,token=getToken(),account=user;
  const current=()=>signed()&&account===user&&getToken()===token;
  const lock=v=>{busy=v;ref.querySelectorAll('button,input').forEach(b=>b.disabled=v);};
  const fail=()=>{alert.textContent=t('Не удалось обновить даты. Проверьте объявление и повторите попытку.','თარიღები ვერ განახლდა. შეამოწმეთ განცხადება და სცადეთ ხელახლა.');};
  lock(true);alert.textContent='';
  try{
   const reply=await CaucasAPI.updateLoad(id,{load_date:start,load_date_end:end});
   if(!current())return;
   const saved=reply?.load;
   if(!reply?.ok||saved?.id!==id||Number(saved.userId)!==ownerId){fail();return;}
   const index=_myLoads.findIndex(a=>a.id===id&&Number(a.userId)===ownerId);
   if(index!==-1)_myLoads[index]=saved;
   if(ref===box){
    dismiss();tab=kind='all';query='';selected=id;reading=true;find('input').value='';paint();
    const visible=saved.status==='active'&&(saved.load_date_end||saved.load_date)>=loadingDayToday();
    showToast(visible?t('Даты обновлены. Груз снова на бирже.','თარიღები განახლდა. ტვირთი ისევ ბირჟაზეა.'):t('Даты обновлены.','თარიღები განახლდა.'));
   }
   loadCabinetData();syncLoadsFromServer();
  }catch(_){if(current()&&box===ref)fail();}
  finally{if(ref===box)lock(false);else if(current())busy=false;}
 }
 function click(e){
  const b=e.target.closest('[data-ml]');
  if(!b||!signed()||busy)return;
  const {ml:a,key,id}=b.dataset;
  if(a==='close')return dismiss();
  if(a==='quick'){
   const {start,end}=b.form.elements;
   start.value=end.value=end.min=shiftLoadingDay(loadingDayToday(),Number(key));return;
  }
  if(a==='add'&&canPost())return openPostLoad();
  if(a==='retry')return loadCabinetData();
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
   if(window.innerWidth<=768)find('[data-ml=back]')?.focus({preventScroll:true});
   return;
  }
  // Resolve the id again after a background refresh, especially in the menu.
  const r=rows().find(r=>r.id===(box?Number(box.dataset.id):selected));
  dismiss();
  if(!r)return;
  if(a==='bids'&&r.offers.length){
   switchCabTab('inbox',null);window.CaucasResponses?.openLoad(r.id);window.scrollTo(0,0);return;
  }
  if(a==='deal'&&['done','deal'].includes(r.status)){
   switchCabTab('deals',null);if(r.deal)window.CaucasDeals?.open(r.deal.id);window.scrollTo(0,0);return;
  }
  if(!r.canEdit)return;
  if(a==='edit')return editMyLoad(r.id);
  if(a==='renew'&&r.status==='expired')return renew(r);
  if(a==='more')return dialog(x('cargo')+' № '+r.id,'<div class="ml-picker">'+button('edit','edit',x('edit'))+button('remove','remove',x('removeAd'),'ml-danger')+'</div>',r.id);
  if(a==='remove')return deleteMyLoad(r.id);
 }
 function search(e){if(e.target.type==='search'&&signed()){query=e.target.value;paint();}}
 function reset(){
  dismiss();
  if(host){
   host.removeEventListener('click',click);host.removeEventListener('input',search);
   host.classList.remove('ml-ready','ml-reading');host.replaceChildren();delete host.dataset.lang;
  }
  host=owner=null;selected=ownerId=0;reading=busy=false;query='';tab=kind='all';
 }
 function render(target,status){
  if(!target||!user||!valid(uid())||!getToken()){reset();return;}
  if(host!==target||!signed()){
   reset();host=target;owner=user;ownerId=uid();
   host.classList.add('ml-ready');host.addEventListener('click',click);host.addEventListener('input',search);
  }
  if(host.dataset.lang!==lang){
   if(!busy)dismiss();
   host.dataset.lang=lang;host.innerHTML=tools();
  }
  state=status;paint();
 }
 window.CaucasMyLoads={render,reset};
})();
