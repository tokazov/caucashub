/* Private cabinet — use the same owner data, posting form, responses and deals
   as the rest of the cabinet. No additional storage or public endpoints. */
(function(){
 'use strict';
 const {valid,ge,t,esc,ic,uid,dates,route,number,weight,money,currency,join,html}=window.CaucasListingUI;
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
 const signed=()=>!!owner&&owner===user&&uid()===ownerId&&!!getToken();
 const canPost=()=>['both','shipper'].includes(user?.role);
 const add=compact=>canPost()?button('add','add',compact?
  '<span>'+x('add')+'</span><span>'+t('Добавить','დამატება')+'</span>':x('add'),'ml-post','aria-label="'+x('add')+'"'):'';
 const button=(a,i,s,css='',extra='')=>'<button type="button" class="ml-btn '+css+'" data-ml="'+a+'" '+extra+'>'+(i?ic(i):'')+s+'</button>';
 const square=(a,i,label,css='')=>button(a,i,'','ml-square '+css,'aria-label="'+esc(label)+'" title="'+esc(label)+'"');
 const city=(a,k)=>translateCity(a[k]||'',a[k+'_location'])||a[k]||'—';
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
