/* One cabinet view. Outgoing messages are kept only in memory for the current session. */
(function(){
 'use strict';
 const byId=id=>document.getElementById(id);
 const ge=()=>typeof lang!=='undefined'&&lang==='ge';
 const t=(ru,ka)=>ge()?ka:ru;
 const safe=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
 const positive=n=>Number.isSafeInteger(Number(n))&&Number(n)>0;
 const glyphs={
 send:'<path d="M21.6 2.6 15.1 21l-4.5-7.5L3 9.4 21.6 2.6ZM10.6 13.5l11-10.9"/>',
 sort:'<path d="M8 20V4m-5 5 5-5 5 5m3-5v16m-5-5 5 5 5-5"/>',
 filter:'<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2.4"/><circle cx="15" cy="17" r="2.4"/>',
 undo:'<path d="M8 4 3 9l5 5M3 9h11a6 6 0 0 1 0 12h-2"/>',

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
 const icon=k=>'<svg class="cr-i" viewBox="0 0 24 24" aria-hidden="true">'+glyphs[k]+'</svg>';
const lex={
 trucks:['Транспорт','ტრანსპორტი'],
 allRequests:['Все запросы','ყველა მოთხოვნა'],
 title:['Отклики','გამოხმაურებები'],
 in:['Входящие','შემოსული'],sent:['Отправленные','გაგზავნილი'],old:['Архив','არქივი'],
 myLoad:['На мой груз','ჩემს ტვირთზე'],myTruck:['На мой транспорт','ჩემს ტრანსპორტზე'],
 bid:['Отклик на груз','შეთავაზება ტვირთზე'],req:['Запрос на транспорт','ტრანსპორტის მოთხოვნა'],
 search:['Маршрут или номер','მარშრუტი ან ნომერი'],gate:['Разделы откликов','გამოხმაურებების მენიუ'],close:['Закрыть','დახურვა'],cancel:['Назад','უკან'],
 chat:['Написать','მიწერა'],accept:['Принять','მიღება'],decline:['Отклонить','უარყოფა'],recall:['Отозвать','გაუქმება'],deal:['К сделке','გარიგებაზე გადასვლა'],
 pending:['Ждём ответа','ველით პასუხს'],accepted:['Принят','მიღებულია'],withdrawn:['Отозван','გაუქმებულია'],rejected:['Отклонён','უარყოფილია'],
 filter:['Фильтр','ფილტრი'],all:['Все объявления','ყველა განცხადება'],cargo:['Грузы','ტვირთები'],car:['Транспорт','ტრანსპორტი']
};

 const x=k=>t(...lex[k]);
 const pages=['inbox','responses','transport-requests-in','transport-requests-out'];
 let owner=null,ownerId=0,session=0,host=null,source=[],sent=null,requests=null,errors=new Set();
 let requestedLoad=0,transportTarget=null;
 let query='',tab='in',kind='all',selected='',reading=false,cheap=false,working='',waiting=false;
 let moreSent=0,moreRequests=0;
 const currentId=()=>typeof user!=='undefined'&&user?Number(user.userId??user.id??(typeof currentUserId!=='undefined'?currentUserId:null)):0;
 const signed=()=>positive(currentId())&&ownerId===currentId()&&owner===user;
 const update=()=>window.CaucasCabinet?.update();
 function dismiss(){
  const dialog=byId('crConfirm');
  if(dialog){dialog.close?.();dialog.remove();}
 }
 function leave(){
  requestedLoad=0;transportTarget=null;dismiss();host?.remove();host=null;source=[];query=selected='';reading=cheap=false;kind='all';tab='in';
 }
 function reset(){
  leave();session++;working='';owner=null;ownerId=0;sent=requests=null;errors.clear();moreSent=moreRequests=0;
 }
 function bind(){
  if(!signed()){
   reset();
   if(!positive(currentId()))return false;
   owner=user;ownerId=currentId();
  }
  return true;
 }
 function select(page){
  leave();
  if(!pages.includes(page)||!bind())return;
  tab=page==='responses'||page==='transport-requests-out'?'sent':'in';
  if(page!=='transport-requests-out')loadMyTransportRequestsOut();
 }
 function receive(which,items,total){
  if(!bind())return;
  if(!Array.isArray(items))errors.add(which);
  else{
   errors.delete(which);
   const remaining=Math.max(0,(Number(total)||0)-items.length);
   if(which==='sent'){sent=items;moreSent=remaining;}
   else{requests=items;moreRequests=remaining;}
  }
  update();
 }
 const city=v=>v&&typeof translateCity==='function'?translateCity(String(v))||v:v||'';
 const label=r=>x(r.out?(r.truck?'req':'bid'):(r.truck?'myTruck':'myLoad'));
 const ref=r=>(r.truck?x('trucks'):t('Груз','ტვირთი'))+' № '+r.id;
 const route=r=>r.from&&r.to?'<span>'+safe(r.from)+'</span>'+icon('go')+'<span>'+safe(r.to)+'</span>':safe(ref(r));
 const amount=o=>o.sum==null?t('По договорённости','შეთანხმებით'):safe(o.sum.toLocaleString('ru-RU',{maximumFractionDigits:2})+' '+o.currency);
 const weight=value=>{
  const n=Number(value);
  return n>0&&Number.isFinite(n)?(n>=1000?n/1000:n).toLocaleString('ru-RU',{maximumFractionDigits:3})+(n>=1000?t(' т',' ტ'):t(' кг',' კგ')):'';
 };
 const summary=(...parts)=>parts.filter(Boolean).join(' · ');
 function dateInfo(value){
  const at=new Date(value||'');
  if(!Number.isFinite(at.getTime()))return {time:'',stamp:0};
  const date={timeZone:'Asia/Tbilisi'},format=d=>d.toLocaleDateString('ru-RU',date);
  const time=format(at)===format(new Date())?at.toLocaleTimeString('ru-RU',{...date,hour:'2-digit',minute:'2-digit'}):format(at).slice(0,5);
  return {time,stamp:+at};
 }
 const currency=c=>({GEL:'₾',USD:'$',EUR:'€'})[String(c).toUpperCase()]||c||'₾';
 const numeric=n=>Number.isFinite(Number(n))&&Number(n)>0?Number(n):null;
 function records(){
  const groups=new Map();
  function add({a,r,car},out){
   const id=Number(a.id),rid=Number(r.id);
   if(!positive(id)||!positive(rid))return;
   const prefix=out?(car?'q':'r'):(car?'t':'l'),key=prefix+(out?rid:id);
   if(!groups.has(key)){
    const cap=weight(a.capacity_kg),type=car?a.truck_type:a.type;
    const vehicle=type&&typeof getTypeLabel==='function'?getTypeLabel(type)||type:type;
    const desc=out?'':car?summary(vehicle,cap&&t('до ','')+cap+t('','-მდე')):summary(a.desc,weight(a.kg),vehicle);
    groups.set(key,{key,id,out,truck:car,desc,offers:[],from:city(car?a.from_city:a.from),to:city(car?a.to_city:a.to),
     budget:!out&&numeric(a.price),currency:currency(a.currency||a.cur),state:a.status});
   }
   const row=groups.get(key);
   const raw=String(r.status||''),status=['cancelled','canceled'].includes(raw)?'withdrawn':
    ['withdrawn','accepted','pending','rejected'].includes(raw)?raw:'closed';
   const price=numeric(r.price);
   row.offers.push({id:rid,key:prefix+rid,status,...dateInfo(r.created_at),raw:r,
    sum:price||row.budget||null,currency:price?currency(r.currency):row.currency,
    goods:car?summary(r.cargo_description,weight(r.weight_kg)):'',msg:r.message||''});
  }
  source.forEach(entry=>add(entry,false));
  for(const r of sent||[])add({r,a:{id:r.load_id,from:r.from,to:r.to},car:false},true);
  for(const r of requests||[])add({r,a:{id:r.transport_offer_id,from_city:r.from_city,to_city:r.to_city},car:true},true);
  const rows=[...groups.values()];
  for(const r of rows)r.offers.sort((a,b)=>b.stamp-a.stamp||b.id-a.id);
  return rows.sort((a,b)=>Number(count(b)>0)-Number(count(a)>0)||primary(b).stamp-primary(a).stamp||b.id-a.id);
 }
 const pending=r=>r.offers.filter(o=>o.status==='pending');
 const count=r=>pending(r).length;
 const primary=r=>pending(r)[0]||r.offers.find(o=>o.status==='accepted')||r.offers[0];
 const bucket=r=>['pending','accepted'].includes(primary(r).status)?r.out?'sent':'in':'old';
 const comparable=offers=>offers.every(o=>o.sum!==null&&o.currency===offers[0].currency);
 const statusText=k=>k==='closed'?t('Закрыт','დახურულია'):x(k);
 function matched(rows){
  const terms=query.toLowerCase().replace(/[№#]/g,'').split(/[\s→]+/).filter(Boolean);
  return rows.filter(r=>bucket(r)===tab&&(kind==='all'||(kind==='car')===r.truck)&&terms.every(term=>
   [r.id,r.from,r.to,label(r),...r.offers.map(o=>o.id)].join(' ').toLowerCase().includes(term)));
 }
 function chip(r){
  const status=primary(r).status,n=count(r);
  if(n&&!r.out){
   const form=n%100>=11&&n%100<=14?2:n%10===1?0:n%10>=2&&n%10<=4?1:2;
   const unit=r.truck?t(['запрос','запроса','запросов'][form],'მოთხოვნა'):t(['отклик','отклика','откликов'][form],'შეთავაზება');
   return '<span class="cr-chip cr-gold">'+n+' '+unit+'</span>';
  }
  const [tone,glyph]=({pending:['blue','delay'],accepted:['green','mark'],withdrawn:['gray','undo']})[status]||['gray','x'];
  return '<span class="cr-chip cr-'+tone+'">'+icon(glyph)+statusText(status)+'</span>';
 }
 function card(r){
  const o=primary(r),offers=pending(r);
  const price=offers.length<=1?amount(o):comparable(offers)?t('от ','')+amount(offers.reduce((a,b)=>a.sum<b.sum?a:b))+t('','-დან'):t('Сравнить','შედარება');
  return `<button type="button" class="cr-row" data-cr-open="${r.key}" aria-pressed="${selected===r.key}">
   <span class="cr-between"><span class="cr-source ${r.truck?'cr-van':''}">${icon(r.truck?'truck':'box')}${label(r)}</span><small>${o.time}</small></span>
   <span class="cr-between cr-itinerary"><strong>${route(r)}</strong>${icon('right')}</span>
   <span class="cr-meta"><span>${safe(r.desc||o.goods||(r.from?ref(r):label(r)+' № '+o.id))}</span></span>
   <span class="cr-between cr-lower">${chip(r)}<b>${price}</b></span></button>`;
 }
 function banner(r){
  const m=r.desc||(!r.out?'':t('Моя цена','ჩემი ფასი')+' · '+(primary(r).sum?amount(primary(r)):'—'));
  const budget=r.budget?'<div class="cr-budget">'+(r.truck?t('Моя цена','ჩემი ფასი'):t('Бюджет','ბიუჯეტი'))+' <b>'+amount({sum:r.budget,currency:r.currency})+'</b></div>':'';
  return '<div class="cr-banner"><div class="cr-heading"><small>'+label(r)+' <i>·</i> № '+r.id+'</small><h3>'+route(r)+'</h3>'+
   (m?'<div class="cr-summary"><span>'+(r.desc?safe(m):m)+'</span></div>':'')+budget+'</div></div>';
 }
 const info=(s,k='lock')=>'<div class="cr-hint">'+icon(k)+'<span>'+s+'</span></div>';
 const name=r=>r.truck?t('Запрос','მოთხოვნა'):t('Отклик','შეთავაზება');
 const mayAccept=(r,o)=>!r.out&&o.status==='pending'&&r.state==='active'&&
  !(r.truck&&typeof transportAcceptState==='function'&&transportAcceptState(o.id));
 const cta=(action,glyph,title,attr='')=>'<button type="button" data-cr-'+action+' '+attr+'>'+(glyph?icon(glyph):'')+title+'</button>';
 function contact(r,o){
  if(r.out||o.status!=='accepted')return '';
  const data=o.raw,other=r.truck?data.shipper_name:data.name,uid=r.truck?data.user_id:data.userId;
  const phone=r.truck?data.shipper_phone:data.phone,href=typeof dealPhoneHref==='function'?dealPhoneHref(phone):'';
  const who=other&&positive(uid)&&typeof publicUserName==='function'?publicUserName(other,uid):safe(other);
  return !who&&!href?'':'<div class="cr-contact">'+who+(href?'<a href="'+safe(href)+'">'+safe(phone)+'</a>':'')+'</div>';
 }
 function offer(r,o){
  const open=o.status==='pending',won=o.status==='accepted';
  const intro=r.out?t('Ваше сообщение','თქვენი შეტყობინება'):name(r)+' № '+o.id;
  const tag=r.out?'send':r.truck?'box':'truck',disabled=working?'disabled':'';
  let buttons='';
  if(open||won){
   buttons=cta('chat','chat',x('chat'),'data-platform-chat-source="'+(r.truck?'transport_request_id':'response_id')+'" data-platform-chat-id="'+o.id+'"');
   if(won)buttons+=cta('deal','bag',x('deal'));
   else if(r.out)buttons+=cta('withdraw','undo',x('recall'),disabled);
   else{
    if(mayAccept(r,o))buttons+=cta('accept','mark',x('accept'),disabled);
    buttons+=cta('reject','x','<span>'+x('decline')+'</span>',disabled+' aria-label="'+x('decline')+'" title="'+x('decline')+'"');
   }
  }
  return `<article class="cr-offer" data-cr-key="${o.key}">
   <div class="cr-between"><div class="cr-tag"><span class="cr-sign">${icon(tag)}</span><div><b>${intro}</b><small>${o.time}</small></div></div><strong>${amount(o)}</strong></div>
   ${o.goods?'<h4>'+safe(o.goods)+'</h4>':''}${o.msg?'<p>'+safe(o.msg)+'</p>':''}${contact(r,o)}
   ${!open&&!won?'<small>'+statusText(o.status)+'</small>':''}
   ${buttons?'<div class="cr-buttons">'+buttons+'</div>':''}</article>`;
 }
 function detail(r){
  const bids=pending(r),n=bids.length,won=r.offers.filter(o=>o.status==='accepted');
  const sort=n>1&&comparable(bids);
  if(cheap&&sort)bids.sort((a,b)=>a.sum-b.sum);
  const visible=n||won.length?[...won,...bids]:r.offers;
  const heading=won.length?(r.truck?t('Запрос принят','მოთხოვნა მიღებულია'):t('Отклик принят','შეთავაზება მიღებულია')):
   r.out?statusText(primary(r).status):!n?t('Рассмотрено','განხილულია'):r.truck?t('Груз для вашей машины','ტვირთი თქვენი მანქანისთვის'):t('Предложения','შეთავაზებები');
  const sorting=sort?cta('sort','sort',cheap?t('По цене','ფასით'):t('По времени','დროით'),'aria-pressed="'+cheap+'"'):'';
  const note=won.length?t('Условия заказа можно посмотреть в сделке.','შეკვეთის პირობები შეგიძლიათ ნახოთ გარიგებაში.'):
   !n?t('Сохранено в архиве.','შენახულია არქივში.'):r.out?t('Вы отправили предложение. Ответ появится здесь.','შეთავაზება გაგზავნილია. პასუხი აქ გამოჩნდება.'):
   r.state!=='active'?t('Объявление уже не активно.','განცხადება აღარ არის აქტიური.'):
   t('Контакты откроются после принятия. До этого можно написать в чат.','კონტაქტები მიღების შემდეგ გამოჩნდება. მანამდე შეგიძლიათ ჩატში მიწერა.');
  const old=r.offers.filter(o=>!visible.includes(o));
  return '<div class="cr-return">'+cta('back','back',x(transportTarget?'allRequests':'title'))+chip(r)+'</div>'+banner(r)+'<div class="cr-inner"><div class="cr-sub cr-between"><h4>'+
   heading+(n>1?' <span>'+n+'</span>':'')+'</h4>'+sorting+'</div>'+visible.map(o=>offer(r,o)).join('')+info(note,won.length||!n||r.out?'info':'lock')+
   (old.length?'<details><summary>'+t('История','ისტორია')+' · '+old.length+'</summary>'+old.map(o=>offer(r,o)).join('')+'</details>':'')+'</div>';
 }
 function tools(){
  return '<div class="cr-tools"><h2>'+x('title')+'</h2><div class="cr-query"><div class="cr-search">'+icon('search')+
   '<input type="search" aria-label="'+x('search')+'" placeholder="'+x('search')+'" value="'+safe(query)+'">'+
   cta('clear','x','','aria-label="'+t('Очистить','გასუფთავება')+'"')+'</div>'+cta('filter','filter','','aria-label="'+x('filter')+'"')+
   '</div><div class="cr-filters"></div></div><div class="cr-notice" role="status"></div><div class="cr-content"></div>';
 }
 function empty(){
  if(transportTarget)return '<div class="cr-blank">'+icon('truck')+'<h3>'+(waiting?t('Загрузка…','იტვირთება…'):t('Запросы по этому объявлению недоступны','ამ განცხადების მოთხოვნები მიუწვდომელია'))+'</h3></div>';
  const filtered=!!(query||kind!=='all');
  const title=waiting?t('Загрузка…','იტვირთება…'):filtered?t('Ничего не найдено','ვერაფერი მოიძებნა'):
   tab==='old'?t('Архив пока пуст','არქივი ჯერ ცარიელია'):tab==='sent'?t('Вы пока не отправляли откликов','ჯერ არაფერი გაგიგზავნიათ'):t('Пока нет откликов','ჯერ არ არის გამოხმაურებები');
  const hint=filtered?cta('clear-all','',t('Сбросить фильтры','ფილტრის გასუფთავება')):tab==='in'?'<p>'+t('Здесь появятся ответы на ваши объявления.','აქ გამოჩნდება თქვენს განცხადებებზე მიღებული პასუხები.')+'</p>':'';
  return '<div class="cr-blank">'+icon('send')+'<h3>'+title+'</h3>'+(waiting?'':hint)+'</div>';
 }
 function html(node,value){
  if(node._markup===value)return;
  node.innerHTML=value;node._markup=value;
 }
 function paint(){
  if(!host||!signed())return;
  const find=s=>host.querySelector(s);
  const rows=records();
  if(requestedLoad){
   const target=rows.find(r=>r.key==='l'+requestedLoad);
   requestedLoad=0;
   if(target){tab=bucket(target);selected=target.key;reading=true;cheap=false;query='';kind='all';}
  }
  // A refresh can arrive after the handoff. Never fall back to another listing.
  const target=transportTarget;
  const list=target?rows.filter(r=>r.key===target.key&&(!target.request||r.offers.some(o=>o.key===target.request))):matched(rows);
  if(target&&list.length){tab=bucket(list[0]);selected=target.key;reading=true;}
  const active=list.find(r=>r.key===selected);
  if(!active){reading=false;selected=list[0]?.key||'';}
  const n=rows.reduce((sum,r)=>sum+(r.out?0:count(r)),0);
  host.classList.toggle('cr-reading',reading);
  find('[data-cr-clear]').hidden=!query;
  find('[data-cr-filter]').setAttribute('aria-pressed',String(kind!=='all'));
  html(find('.cr-filters'),['in','sent','old'].map(k=>'<button type="button" data-cr-tab="'+k+'" aria-pressed="'+(k===tab)+'">'+x(k)+(k==='in'&&n?'<b>'+n+'</b>':'')+'</button>').join(''));
  const failed=[...errors].some(k=>tab==='old'||(tab==='in')===(k==='source'));
  const more=tab!=='in'&&(moreSent||moreRequests);
  const notice=failed?t('Не всё удалось загрузить.','ზოგიერთი ჩანაწერი ვერ ჩაიტვირთა.')+cta('retry','',t('Повторить','ხელახლა ცდა')):
   more?cta('more','',t('Загрузить более ранние отклики','წინა გამოხმაურებების ჩატვირთვა')):'';
  const scope=target?x('trucks')+' № '+target.key.slice(1)+cta('all-requests','',x('allRequests')):'';
  html(find('.cr-notice'),scope+notice);
  const content=find('.cr-content');
  if(!list.length){html(content,empty());return;}
  html(content,'<div class="cr-rows"></div><section class="cr-detail"></section>');
  const left=find('.cr-rows'),right=find('.cr-detail'),wasOpen=right.querySelector('details')?.open;
  const focus=document.activeElement?.dataset?.crOpen;
  html(left,list.map(card).join(''));
  if(focus)left.querySelector('[data-cr-open="'+focus+'"]')?.focus({preventScroll:true});
  html(right,detail(active||list[0]));
  if(right.dataset.key!==selected){right.scrollTop=0;right.dataset.key=selected;}
  else if(wasOpen&&right.querySelector('details'))right.querySelector('details').open=true;
  if(target?.request&&!target.focused){
   const article=right.querySelector('[data-cr-key="'+target.request+'"]');
   if(article){
    target.focused=true;
    const history=article.closest('details');
    if(history)history.open=true;
    article.tabIndex=-1;
    article.focus({preventScroll:true});
    article.scrollIntoView({block:'nearest'});
   }
  }
 }
 function render(target,page,entries,loads,transport){
  if(!target||!pages.includes(page)||!bind())return false;
  source=entries;
  waiting=tab==='in'?loads==='loading'||transport==='loading':(!sent&&!errors.has('sent'))||(!requests&&!errors.has('requests'));
  if(loads==='error'||transport==='error')errors.add('source');
  else errors.delete('source');
  if(!host||host.parentNode!==target){
   host?.remove();host=document.createElement('div');host.id='crPanel';host.className='cr-ready';
   host.addEventListener('click',click);
   host.addEventListener('input',event=>{if(event.target.type==='search'){transportTarget=null;query=event.target.value;paint();}});
   target.append(host);
  }
  if(host.dataset.language!==String(ge())){
   dismiss();host.dataset.language=String(ge());host.innerHTML=tools();
  }
  paint();return true;
 }
 function dialog(title,body,onAction){
  dismiss();
  const box=document.createElement('dialog');
  box.id='crConfirm';box.setAttribute('aria-labelledby','crTitle');
  box.innerHTML='<div class="cr-between"><h3 id="crTitle">'+title+'</h3>'+cta('dismiss','x','','class="cr-x" aria-label="'+x('close')+'"')+'</div>'+body;
  box.addEventListener('cancel',dismiss);
  box.addEventListener('click',e=>{
   const b=e.target.closest('button');
   if(!b)return;
   dismiss();
   if(signed()&&!b.hasAttribute('data-cr-dismiss'))onAction(b);
  });
  document.body.append(box);box.showModal();
 }
 function pick(){
  dialog(x('filter'),'<div class="cr-picker">'+['all','cargo','car'].map(k=>cta('kind',k==='car'?'truck':k==='cargo'?'box':'filter',
    x(k)+(k===kind?icon('mark'):''),'data-kind="'+k+'" aria-pressed="'+(kind===k)+'"')).join('')+'</div>',b=>{
   transportTarget=null;kind=b.dataset.kind;selected='';reading=false;paint();
  });
 }
 function review(r,o,action){
  const ok=action==='accept',reject=action==='reject';
  const infoRow=(name,value)=>'<div class="cr-between"><dt>'+name+'</dt><dd>'+value+'</dd></div>';
  const summary='<dl>'+infoRow(r.from?t('Маршрут','მარშრუტი'):t('Предложение','შეთავაზება'),route(r))+infoRow(name(r),'№ '+o.id)+infoRow(t('Цена','ფასი'),amount(o))+'</dl>';
  const isTruck=r.truck;
  const title=ok?(isTruck?t('Принять запрос?','მიიღებთ მოთხოვნას?'):t('Принять отклик?','მიიღებთ შეთავაზებას?')):reject?(isTruck?t('Отклонить запрос?','უარყოფთ მოთხოვნას?'):t('Отклонить отклик?','უარყოფთ შეთავაზებას?')):isTruck?t('Отозвать запрос?','გააუქმებთ მოთხოვნას?'):t('Отозвать отклик?','გააუქმებთ შეთავაზებას?');
  const warning=ok?(count(r)>1&&!isTruck?t('Создадим сделку. Остальные отклики на этот груз будут отклонены.','შეიქმნება გარიგება. ამ ტვირთზე დანარჩენი შეთავაზებები უარყოფილი იქნება.'):t('Появится сделка. Условия заказа нужно будет подтвердить отдельно.','შეიქმნება გარიგება. შეკვეთის პირობები ცალკე უნდა დაადასტუროთ.')):reject?t('Это предложение больше нельзя будет принять.','ამ შეთავაზებას ვეღარ მიიღებთ.'):t('Заявка перейдёт в архив. Получатель больше не сможет её принять.','განაცხადი არქივში გადავა. მიმღები მას ვეღარ მიიღებს.');
  const note=ok&&count(r)>1&&!isTruck?warning+' '+t('Условия подтвердите отдельно.','პირობები ცალკე უნდა დაადასტუროთ.'):warning;
  const body=summary+info(note,'warn')+'<div class="cr-buttons">'+cta('dismiss','',x('cancel'))+
    cta('approve',ok?'mark':'',ok?t('Создать сделку','გარიგების შექმნა'):x(reject?'decline':'recall'),ok?'':'class="cr-danger"')+'</div>';
  const snapshot=JSON.stringify([r.key,r.id,r.from,r.to,r.state,o.key,o.sum,o.currency,o.goods,o.msg]);
  dialog(title,body,()=>submit(action,o.key,snapshot));
 }
 function lookup(key){
  const row=records().find(r=>r.key===selected);
  const item=row?.offers.find(o=>o.key===key);
  return {row,item};
 }
 async function submit(action,key,snapshot){
  if(working||!signed())return;
  const {row:r,item:o}=lookup(key);
  if(!o||o.status!=='pending'||(action==='withdraw')!==r.out||(action==='accept'&&!mayAccept(r,o))||
    snapshot!==JSON.stringify([r.key,r.id,r.from,r.to,r.state,o.key,o.sum,o.currency,o.goods,o.msg])){
   showToastWarn(t('Предложение изменилось. Проверьте условия ещё раз.','შეთავაზება შეიცვალა. ხელახლა შეამოწმეთ პირობები.'));paint();return;
  }
  const epoch=session;
  working=key;paint();
  try{
   let result;
   if(action==='withdraw')result=await (r.truck?window.cancelMyTransportReq(o.id,true):cancelMyResponse(o.id,o.id,true));
   else if(action==='reject')result=await (r.truck?window.rejectTransportReq(o.id,true):rejectResponse(r.id,o.id));
   else result=await (r.truck?window.acceptTransportReq(o.id):acceptResponse(r.id,o.id));
   if(!signed()||session!==epoch||!result)return;
   const state=action==='accept'?'accepted':action==='reject'?'rejected':'withdrawn';
   // Update only the matching response. A refresh can have replaced its object while the POST was running.
   const changed=records().find(v=>v.key===r.key);
   for(const bid of changed?.offers||[]){
    if(bid.status!=='pending')continue;
    if(bid.key===key)bid.raw.status=state;
    else if(!r.truck&&state==='accepted')bid.raw.status='rejected';
   }
   if(state!=='accepted')showToast(name(r)+' · '+statusText(state));
   if(state==='withdrawn'&&!r.truck)loadCabinetData();
   update();
  }catch{
   if(signed()&&session===epoch)showToastWarn(t('Проверьте статус после обновления списка.','სიის განახლების შემდეგ შეამოწმეთ სტატუსი.'));
  }finally{
   if(session===epoch){working='';paint();}
  }
 }
 async function loadMore(b){
  const epoch=session,token=getToken();
  b.disabled=true;
  for(const which of ['sent','requests']){
   const cargo=which==='sent',rows=cargo?sent:requests;
   if(!(cargo?moreSent:moreRequests)||!rows||!signed()||session!==epoch)continue;
   const current=()=>signed()&&session===epoch&&token===getToken()&&(cargo?sent:requests)===rows;
   try{
    const url=API_BASE+(cargo?'/api/responses/my':'/api/transport-requests/my')+'?limit=100&offset='+rows.length;
    const res=await fetch(url,{headers:{Authorization:'Bearer '+token},credentials:'omit',redirect:'error'});
    const data=await res.json(),next=data[cargo?'responses':'requests'];
    if(!current())return;
    if(!res.ok||!Array.isArray(next))throw Error();
    const merged=[...new Map([...rows,...next].map(v=>[v.id,v])).values()];
    receive(which,merged,next.length?data.total:merged.length);
   }catch{if(current())errors.add(which);}
  }
  b.disabled=false;paint();
 }
 function click(e){
  const b=e.target.closest('button');
  if(!b||!signed()||!host?.contains(b)||b.disabled)return;
  const data=b.dataset;
  if(data.crTab){
   transportTarget=null;tab=data.crTab;reading=false;selected='';cheap=false;
   if(tab!=='in'&&!requests)loadMyTransportRequestsOut();
   if(tab!=='sent'&&typeof loadIncomingTransportRequests==='function'&&user.role!=='shipper')loadIncomingTransportRequests();
   update();
  }else if('crClear' in data||'crClearAll' in data){
   query='';if('crClearAll' in data)kind='all';
   const input=host.querySelector('input');input.value='';input.focus();
  }else if('crFilter' in data)return pick();
  else if('crMore' in data)return loadMore(b);
  else if('crRetry' in data){
   loadCabinetData();loadMyTransportRequestsOut();window.CaucasCabinet?.opened();return;
  }else if(data.crOpen){
   reading=true;cheap=false;selected=data.crOpen;
   paint();
   if(window.innerWidth<=768)host.querySelector('[data-cr-back]')?.focus({preventScroll:true});
   return;
  }else if('crBack' in data||'crAllRequests' in data){
   if(transportTarget){transportTarget=null;tab='in';kind='car';cheap=false;}
   reading=false;paint();host.querySelector('.cr-row[aria-pressed=true]')?.focus({preventScroll:true});return;
  }else if('crSort' in data)cheap=!cheap;
  else{
   const key=b.closest('[data-cr-key]')?.dataset.crKey;
   if(!key||'crChat' in data)return;
   const {row:r,item:o}=lookup(key);
   if(!o)return;
   if('crDeal' in data&&o.status==='accepted'){
    const field=r.truck?'transport_request_id':'response_id';
    const deal=typeof _deals!=='undefined'&&_deals.find(d=>Number(d[field])===o.id);
    switchCabTab('deals',null);
    if(deal)window.CaucasDeals?.open(deal.id);
    return;
   }
   const action=['accept','reject','withdraw'].find(k=>b.hasAttribute('data-cr-'+k));
   if(!working&&action&&o.status==='pending')review(r,o,action);
   return;
  }
  paint();
 }
 window.CaucasResponses={render,select,reset,sent:(rows,total)=>receive('sent',rows,total),
  requests:(rows,total)=>receive('requests',rows,total),failed:which=>receive(which,null),
  openLoad(id){if(signed()&&positive(id)){transportTarget=null;requestedLoad=Number(id);update();}},
  openTransport(id,requestId){
   if(!signed()||!positive(id)||(requestId!=null&&!positive(requestId)))return;
   requestedLoad=0;tab='in';kind='all';query='';cheap=false;
   transportTarget={key:'t'+Number(id),request:requestId==null?'':'t'+Number(requestId),focused:false};
   update();
  },
  archive(){transportTarget=null;tab='old';reading=false;selected='';update();}};
})();
