/* Private cabinet. City names are user data. Keep the saved values intact when changing filters. */
(function(){
 'use strict';
 const store=window.CaucasRouteStore;
 if(!store||!window.CaucasListingUI)return;
 const {t,esc,uid,ge}=window.CaucasListingUI;
 const narrow=window.matchMedia('(max-width:768px)');
 const art='route-subscriptions.svg?v=20270102-routes';
 const glyphs={
 bell:'<path d="M18 8a6 6 0 1 0-12 0c0 6.5-2.6 6.6-2.6 9 0 .7.5 1 1.2 1h14.8c.7 0 1.2-.3 1.2-1 0-2.4-2.6-2.5-2.6-9ZM10 21a2.5 2.5 0 0 0 4 0"/>',
 grid:'<path d="M4 6h16M4 12h16M4 18h16"/>',down:'<path d="m6 9 6 6 6-6"/>',
 switch:'<path d="m15 3 5 5-5 5M20 8H4m5 13-5-5 5-5M4 16h16"/>',
 warn:'<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v.2"/>',
 mail:'<rect x="2" y="4" width="20" height="16" rx="3"/><path d="m3 6 9 7 9-7"/>',
 plane:'<path d="M21.5 4.3 18.3 20c-.1.8-.9 1-1.5.6L11 16.3l-2.8-1.8 8.6-7.1L6.4 13l-4.2-1.4c-.9-.3-.9-1 0-1.4L20 3.3c1-.4 1.7 0 1.5 1Z" stroke="none" fill="currentColor"/>',
 pause:'<path d="M8 5v14m8-14v14" stroke-width="3.5"/>',
 start:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
 };
 const ic=k=>glyphs[k]?'<svg class="rs-i" viewBox="0 0 24 24" aria-hidden="true">'+glyphs[k]+'</svg>':window.CaucasListingUI.ic(k).replace('ml-i','rs-i');
 const iconButton=(cls,action,key,label)=>`<button type="button" class="${cls}" data-rs="${action}" aria-label="${label}">${ic(key)}</button>`;
 const lex={
 title:['Подписки','გამოწერები'],loads:['Грузы','ტვირთები'],trucks:['Транспорт','ტრანსპორტი'],
 new:['Новая подписка','ახალი გამოწერა'],reverse:['Обратный маршрут','უკუმიმართულება'],paused:['На паузе','შეჩერებულია'],
 dump:['Самосвал','თვითმცლელი'],other:['Другой','სხვა'],
 any:['Любой кузов','ნებისმიერი ძარა'],tent:['Тент','ტენტი'],ref:['Рефрижератор','მაცივარი'],bort:['Бортовой','ბორტიანი'],gazel:['Фургон','ფურგონი'],container:['Контейнер','კონტეინერი'],auto:['Автовоз','ავტომზიდი'],cistern:['Цистерна','ცისტერნა'],termos:['Термос','თერმოსი'],grain:['Зерновоз','მარცვლეულის მზიდი'],evacuator:['Эвакуатор','ევაკუატორი'],reftent:['Рефтент','რეფტენტი'],megatent:['Мегатент','მეგატენტი'],
 add:['Добавить маршрут','მარშრუტის დამატება'],route:['Маршрут','მარშრუტი'],save:['Сохранить','შენახვა'],subscribe:['Подписаться','გამოწერა'],cancel:['Отмена','გაუქმება'],remove:['Удалить','წაშლა'],change:['Настроить','მორგება'],unlimited:['Без ограничений','შეზღუდვის გარეშე'],back:['Назад','უკან'],close:['Закрыть','დახურვა'],open:['Открыть','გახსნა'],search:['Поиск по городу','ქალაქის ძიება'],on:['Активна','აქტიურია'],pause:['Приостановить','შეჩერება'],resume:['Возобновить','განახლება'],email:['Почта','ელფოსტა'],from:['Откуда','საიდან'],to:['Куда','სად'],body:['Тип кузова','ძარის ტიპი'],weight:['Вес груза','ტვირთის წონა'],capacity:['Грузоподъёмность','ტვირთამწეობა'],
 incoming:['Новые грузы','ახალი ტვირთები'],machines:['Свободный транспорт','თავისუფალი ტრანსპორტი'],channels:['Куда присылать уведомления','შეტყობინებების მიღება'],main:['Основной канал','ძირითადი არხი'],reserve:['Если Telegram недоступен','თუ Telegram მიუწვდომელია'],unset:['Не выбран','არ არის არჩეული'],link:['Подключить','დაკავშირება'],noTg:['Telegram не подключён','Telegram არ არის დაკავშირებული'],ton:['т','ტ'],startCity:['Город отправления','გამგზავრების ქალაქი'],endCity:['Город назначения','დანიშნულების ქალაქი'],off:['Нет уведомлений','შეტყობინებები გამორთულია']
};
 const x=k=>t(...lex[k]);
 const types='any tent ref bort gazel container auto cistern termos grain evacuator reftent megatent dump other'.split(' ');
 const fieldNames={type:'truck_type',n:'max_weight_t',tg:'notify_tg',mail:'notify_email'};
 let host,session,kind,selected,draft,reading,searching,query,modal,waiting,epoch=0,scrollTop=0,displayLanguage;
 let toastTimer,dialog,settings=false;
 const find=s=>host?.querySelector(s);
 const snapshot=()=>store.state();
 const signed=()=>!!host&&session===snapshot()&&!!uid();
 const records=()=>session[kind].map(r=>({id:r.id,kind,a:r.from_city,b:r.to_city,type:r.truck_type||'any',
    n:r.max_weight_t||'',tg:r.notify_tg,mail:r.notify_email,on:r.is_active}));
 const current=()=>records().find(o=>o.id===selected);
 const isTruck=()=>kind==='trucks';
 const changedFields=()=>{
  if(!draft)return {};
  const original=current(),data={};
  for(const [key,field] of Object.entries(fieldNames)){
   if(draft.id&&original&&String(original[key])===String(draft[key]))continue;
   data[field]=key==='n'?Number(draft.n||0):key==='type'&&draft.type==='any'?null:draft[key];
  }
  return data;
 };
 const dirty=()=>draft&&(!draft.id||Object.keys(changedFields()).length>0);
 const norm=s=>String(s??'').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
 function cityKey(s){
   const n=norm(s);
   const city=(typeof CITIES==='undefined'?[]:CITIES).find(c=>[c.name,c.nameGe,c.nameEn].some(v=>v&&norm(v)===n));
   return city?.name||String(s??'').trim();
 }
 const city=s=>typeof translateCity==='function'?translateCity(cityKey(s)):s;
 const typeName=v=>types.includes(v)?x(v):String(v);
 const route=o=>`<span class="rs-journey"><span>${esc(city(o.a))}</span>${ic('go')}<span>${esc(city(o.b))}</span></span>`;
 function visibleRows(){
  const terms=norm(query).split(/[\s→,]+/).filter(Boolean);
  return records().filter(o=>{
   const text=norm([o.a,o.b,city(o.a),city(o.b),cityKey(o.a),cityKey(o.b),typeName(o.type)].join(' '));
   return terms.every(k=>text.includes(k));
  });
 }
 function duplicate(row,activeOnly=false){
  return records().find(o=>o.id!==row.id&&(!activeOnly||o.on)&&
   norm(cityKey(o.a))===norm(cityKey(row.a))&&norm(cityKey(o.b))===norm(cityKey(row.b)));
 }
 function openRow(o,detail=false){
  selected=o?.id||null;draft=o?{...o}:null;reading=!!o&&detail;
 }
 function makeNew(reverse){
  const old=current(),linked=session.linked===true;
  draft=reverse&&old?{...old,a:old.b,b:old.a,id:0,on:true}:
   {id:0,kind,a:'',b:'',type:'any',n:'',tg:linked,mail:!linked,on:true};
  reading=true;query='';searching=false;paint(true);
  find('input[name=a]')?.focus({preventScroll:true});
 }
 function weight(o){
 if(!Number(o.n))return t('Без ограничения веса','წონის შეზღუდვის გარეშე');
 const m=esc(o.n)+' '+x('ton');
 return o.kind==='trucks'?t('от '+m,m+'-დან'):t('до '+m,m+'-მდე');
}
 const status=o=>!o.on?'paused':session.routesEnabled===false||(!o.mail&&(!o.tg||session.linked===false))?'off':'on';


const badge=o=>`<span class="rs-badge rs-${status(o)}">${status(o)==='paused'?ic('pause'):status(o)==='off'?ic('warn'):'<i></i>'}${x(status(o))}</span>`;
function switchBtn(o){
 return `<button type="button" data-rs="switch" data-id="${o.id}" class="rs-switcher" role="switch" aria-checked="${o.on}" aria-label="${x(o.on?'pause':'resume')} · ${esc(city(o.a))} — ${esc(city(o.b))}"><span><b>${ic(o.on?'mark':'pause')}</b></span></button>`;
}
function card(o){
 const chosen=selected===o.id&&draft?.id;
 return `<article class="rs-one ${chosen?'rs-selected':''} ${o.on?'':'rs-stopped'}">
 <button type="button" data-rs="open" data-id="${o.id}" class="rs-card" ${chosen?'aria-current="true"':''}>
 ${route(o)}<span class="rs-spec">${ic(o.type==='ref'?'snow':'truck')}${esc(typeName(o.type))}<b>·</b>${weight(o)}</span>
 <span class="rs-row rs-delivery">${badge(o)}<i></i>${o.tg?'<span class="rs-via '+(session.linked===false?'rs-warning':'')+'">'+ic('plane')+'Telegram</span>':''}${o.mail?'<span class="rs-via">'+ic('mail')+x('email')+'</span>':''}${ic('right')}</span>
 </button>${switchBtn(o)}</article>`;
}
function heading(phone){
 const label=phone?x('title'):t('Подписки на маршруты','მარშრუტების გამოწერა');
 const search=`<div class="rs-searchbox">${ic('search')}<input type="search" maxlength="72" aria-label="${x('search')}" placeholder="${x('search')}" value="${esc(query)}">${phone||query?iconButton('rs-clear','clear','x',x('close')):''}</div>`;
 const tabs=(session.canTrucks?['loads','trucks']:['loads']).map(k=>`<button data-rs="tab" data-v="${k}" aria-pressed="${kind===k}">${ic(k==='loads'?'box':'truck')}${x(k)}<em>${session.loading[k]?'…':session.error[k]?'—':session[k].length}</em></button>`).join('');
 return `<div class="rs-heading"><button class="rs-flat rs-menu" data-cc="menu" aria-label="${t('Разделы кабинета','კაბინეტის სექციები')}">${ic('grid')}</button><h2>${label}</h2>${phone?'':search}
 <button class="rs-primary" data-rs="add" aria-label="${x('add')}" ${session.loading[kind]||session.error[kind]?'disabled':''}>${ic('add')}<span>${phone?x('route'):x('add')}</span></button></div>
 <div class="rs-tabs">${tabs}${phone?iconButton('rs-mag','find','search',x('search')):''}</div>${phone&&searching?search:''}`;
}
function empty(filtered){
 return `<div class="rs-blank">${filtered?'<span class="rs-magnifier">'+ic('search')+'</span>':'<img src="'+art+'" alt="">'}<h3>${filtered?t('Маршруты не найдены','მარშრუტები ვერ მოიძებნა'):t('Добавьте первый маршрут','დაამატეთ პირველი მარშრუტი')}</h3>
 <p>${filtered?t('Проверьте название города или сбросьте поиск.','შეამოწმეთ ქალაქის სახელი ან გაასუფთავეთ ძიება.'):isTruck()?t('Узнавайте, когда на вашем направлении появляется подходящая машина.','შეიტყვეთ, როცა თქვენს მარშრუტზე შესაბამისი მანქანა გამოჩნდება.'):t('Узнавайте о новых грузах по вашему маршруту с подходящим весом и типом кузова.','მიიღეთ შეტყობინებები შესაბამისი წონისა და ძარის ტიპის ტვირთებზე თქვენს მარშრუტზე.')}</p>
 <button class="rs-primary" data-rs="${filtered?'clear':'add'}">${ic(filtered?'x':'add')}${filtered?t('Сбросить поиск','ძიების გასუფთავება'):x('add')}</button></div>`;
}

 function cityField(key,value){
  return `<span class="rs-input">${ic(key==='a'?'start':'pin')}<input name="${key}" type="text" list="rsCities" maxlength="100" value="${esc(city(value))}" placeholder="${t('Город','ქალაქი')}" autocomplete="off"></span>`;
 }
 function typeField(type){
  const options=types.includes(type)?types:[...types,type];
  return `<span class="rs-input">${ic('truck')}<select name="type">
    ${options.map(v=>`<option value="${esc(v)}" ${type===v?'selected':''}>${esc(typeName(v))}</option>`).join('')}
   </select>${ic('down')}</span>`;
 }
 function offNotice(){
  return `<div class="rs-notice rs-issue">${ic('warn')}<span>${t('В настройках отключены уведомления по маршрутам.','მარშრუტების შეტყობინებები გამორთულია.')}</span><button type="button" data-rs="setup">${t('Настройки','პარამეტრები')}</button></div>`;
 }
function channel(k){
 const yes=draft[k],tg=k==='tg',missing=tg&&session.linked===false;
 const sub=missing?x('noTg'):tg&&session.linked===null?t('Подключение не проверено','კავშირი არ შემოწმებულა'):!yes?x('unset'):!tg&&draft.tg&&session.linked!==false?x('reserve'):x('main');
 return `<button class="rs-channel rs-${k} ${missing?'rs-warn':''}" type="button" data-rs="channel" data-v="${k}" role="checkbox" aria-checked="${yes}"><span class="rs-channelIcon">${ic(tg?'plane':'mail')}</span>
 <span class="rs-channelText"><strong>${tg?'Telegram':x('email')}</strong><small>${sub}</small></span><span class="rs-check">${yes?ic('mark'):''}</span></button>`;
}
function form(phone){
 const o=draft,creating=!o.id,changed=dirty();
 const label=creating?x('new'):route(o);
 const special=o.on&&o.tg&&session.linked===false,invalid=!o.mail&&(!o.tg||session.linked===false);

 return `<div class="rs-detail" ${creating?'data-new=""':''}>
 ${phone?'<div class="rs-crumb"><button data-rs="back">'+ic('back')+x('title')+'</button>'+(creating?'':badge(o))+'</div>':''}
 <div class="rs-fscroll">
 <div class="rs-hero"><img src="${art}" alt=""><div class="rs-htext">
 <div class="rs-eyebrow">${ic(isTruck()?'truck':'box')}${x(isTruck()?'machines':'incoming')}</div>
 <h3>${label}</h3>
 ${creating?'':`<div class="rs-statline">${phone?'':badge(o)}<button data-rs="reverse">${ic('switch')}${x('reverse')}</button></div>`}
 </div></div>
 <form class="rs-config" novalidate autocomplete="off">
 ${!creating&&!o.on&&changed?`<div class="rs-notice">${ic('pause')}<span>${t('Уведомления приостановлены.','შეტყობინებები შეჩერებულია.')}</span></div>`:''}
 ${creating?`<div class="rs-cities rs-duo"><label>${x('from')}${cityField('a',o.a)}</label>${iconButton('rs-flip','flip','switch',t('Поменять города местами','ქალაქების გაცვლა'))}<label>${x('to')}${cityField('b',o.b)}</label></div>`:''}
 <h4>${isTruck()?t('Какие машины подходят','სასურველი ტრანსპორტი'):t('Какие грузы подходят','სასურველი ტვირთები')}</h4>
 <div class="rs-duo rs-specs"><label>${x('body')}${typeField(o.type)}</label>
 <label>${x(isTruck()?'capacity':'weight')}<span class="rs-input rs-weight">${ic('weight')}<span>${isTruck()?t('От','მინ.'):t('До','მაქს.')}</span>
 <input name="n" type="text" inputmode="numeric" maxlength="4" placeholder="∞" value="${esc(o.n)}" aria-label="${x(isTruck()?'capacity':'weight')+' ('+x('ton')+')'}"><span>${x('ton')}</span></span></label></div>
 <div class="rs-divider"></div>
 <h4>${x('channels')}</h4>
 <div class="rs-channels">${channel('tg')}${channel('mail')}</div>
 ${session.routesEnabled===false?offNotice():special?`<div class="rs-notice rs-issue">${ic('warn')}<span>${o.mail?t('Пока доступна только почта.','მხოლოდ ელფოსტაა ხელმისაწვდომი.'):t('Выберите почту или подключите Telegram.','აირჩიეთ ელფოსტა ან დააკავშირეთ Telegram.')}</span><button type="button" data-rs="setup">${x('link')}</button></div>`:invalid?'<p class="rs-validation">'+t('Выберите хотя бы один канал.','აირჩიეთ მინიმუმ ერთი არხი.')+'</p>':''}
 <div role="alert" class="rs-err"></div>
 </form></div>
 <div class="rs-actions">
 ${changed?`<button class="rs-soft" data-rs="cancel">${x('cancel')}</button><button class="rs-primary rs-save" data-rs="save">${ic(creating?'bell':'mark')}${x(creating?'subscribe':'save')}</button>`:
 `<button class="rs-soft" data-rs="toggle">${ic(o.on?'pause':'bell')}${x(o.on?'pause':'resume')}</button><button class="rs-trash" data-rs="delete">${ic('remove')}${x('remove')}</button>`}
 </div></div>`;
}


 function content(phone){
  if(session.error[kind]){
   return `<div class="rs-msg" role="alert">${t('Не удалось загрузить маршруты.','მარშრუტები ვერ ჩაიტვირთა.')}<br><button class="rs-soft" data-rs="retry">${t('Повторить','თავიდან ცდა')}</button></div>`;
  }
  if(session.loading[kind]){
   return `<div class="rs-msg" role="status">${t('Загружаем маршруты…','მარშრუტები იტვირთება…')}</div>`;
  }
  const shown=visibleRows();
  if(!draft||draft.id&&!shown.length)return empty(!!query);
  if(phone&&reading)return form(true);
  if(!shown.length)return '<div class="rs-only">'+form(false)+'</div>';
  return `<div class="rs-columns"><div class="rs-items">${shown.map(card).join('')}</div>${phone?'':form(false)}</div>`;
 }
 function paint(fresh=false,filterOnly=false){
  if(!signed()||modal)return;
  const phone=narrow.matches;
  const detail=phone&&reading&&draft&&!session.loading[kind]&&!session.error[kind];
  const prev=find('.rs-items'),last=find('.rs-fscroll')?.scrollTop||0;
  if(prev)scrollTop=prev.scrollTop;
  const old=document.activeElement,field=host.contains(old)&&old?.matches('input,select')?old:null;
  const pos=field?.selectionStart;
  host.className=phone?'rs-phone'+(detail?' rs-reading':''):'rs-pc';
  const html=content(phone);
  if(filterOnly&&find('.rs-view')){
   find('.rs-view').innerHTML=html;
   const input=find('[type=search]');
   if(input&&!phone&&!find('.rs-clear')&&query)input.insertAdjacentHTML('afterend',iconButton('rs-clear','clear','x',x('close')));
   if(!query&&!phone)find('.rs-clear')?.remove();
  }else{
   host.innerHTML=`<div class="rs-desk">${detail?'':heading(phone)}<div class="rs-view">${html}</div></div>
     <div role="status" class="rs-toast" hidden></div>`;
  }
  if(find('input[name=a]'))setupSuggestions();
  if(field&&!filterOnly){
   const next=find(field.type==='search'?'input[type=search]':'[name="'+field.name+'"]');
   if(next){next.focus({preventScroll:true});if(pos!=null)next.setSelectionRange(pos,pos);}
  }
  const list=find('.rs-items'),scroll=find('.rs-fscroll');
  if(scroll&&!fresh)scroll.scrollTop=last;
  if(list){
   list.scrollTop=scrollTop;
   const item=find('.rs-selected');
   if(item&&fresh&&(item.offsetTop<list.scrollTop||item.offsetTop+item.offsetHeight>list.scrollTop+list.clientHeight))list.scrollTop=item.offsetTop;
  }
 }
 function setupSuggestions(){
  const cities=typeof CITIES==='undefined'?[]:CITIES;
  const labels=cities.map(c=>ge()&&c.nameGe?c.nameGe:c.name).filter(Boolean);
  const list=document.createElement('datalist');list.id='rsCities';
  list.innerHTML=[...new Set(labels)].map(name=>`<option value="${esc(name)}"></option>`).join('');
  host.append(list);
 }
 function refreshRows(){
  if(!signed()||waiting)return;
  const visible=visibleRows();
  if(!draft||draft.id&&!current())openRow(visible[0]);
  else if(draft.id&&!dirty())draft=current();
  paint();
 }
 function flash(msg,warning=false){
  const toast=find('.rs-toast');
  if(!toast)return;
  clearTimeout(toastTimer);
  toast.innerHTML=ic(warning?'warn':'done')+'<span>'+esc(msg)+'</span>';
  toast.hidden=false;
  toastTimer=setTimeout(()=>{toast.hidden=true;},warning?5500:2600);
 }
 function err(txt,existing){
  const box=find('.rs-err');
  if(!box)return flash(txt,true);
  box.textContent=txt;
  if(existing)box.insertAdjacentHTML('beforeend',`<button type="button" data-rs="existing" data-id="${existing.id}">${x('open')}${ic('right')}</button>`);
  const scroll=find('.rs-fscroll');scroll.scrollTop=scroll.scrollHeight;
 }
 function dismiss(){
  const box=dialog;
  modal=null;dialog=null;
  if(box){box.close();box.remove();}
 }
 function ask(deleting,callback){
  const title=deleting?t('Удалить подписку?','წავშალოთ გამოწერა?'):t('Выйти без сохранения?','გსურთ გასვლა შენახვის გარეშე?');
  const detail=deleting?route(current())+'<p>'+t('Уведомления по этому маршруту прекратятся.','ამ მარშრუტზე შეტყობინებებს აღარ მიიღებთ.')+'</p>':
    t('Изменения в этой подписке не сохранятся.','გამოწერის ცვლილებები არ შეინახება.');
  const action=deleting?'remove':'discard';
  modal={callback,action};
  dialog=document.createElement('dialog');
  dialog.setAttribute('aria-labelledby','rsDialogTitle');
  dialog.innerHTML=`<div class="rs-sheet"><div class="rs-symbol rs-red">${ic(deleting?'remove':'warn')}</div>
    <h3 id="rsDialogTitle">${title}</h3><div class="rs-question">${detail}</div>
    <div class="rs-choose"><button autofocus class="rs-soft" data-rs="close">${x('cancel')}</button>
    <button class="rs-primary rs-danger" data-rs="${action}">${deleting?x('remove'):t('Выйти','გასვლა')}</button></div></div>`;
  host.append(dialog);
  dialog.addEventListener('cancel',e=>{e.preventDefault();dismiss();});
  dialog.showModal();
 }
 function guard(fn){
  if(dirty())ask(false,()=>{openRow(current());fn();});
  else fn();
 }
 const errorText=code=>({
  duplicate:t('Подписка на этот маршрут уже существует.','ამ მარშრუტზე გამოწერა უკვე არსებობს.'),
  limit:t('Достигнут лимит маршрутов. Удалите ненужную подписку.','მარშრუტების ლიმიტი ამოიწურა. წაშალეთ არასაჭირო გამოწერა.'),
  session:t('Войдите в аккаунт заново.','ხელახლა შედით ანგარიშში.'),
  stale:t('Маршрут не найден. Обновите список.','მარშრუტი ვერ მოიძებნა. განაახლეთ სია.'),
  forbidden:t('Проверьте доступ к подпискам.','შეამოწმეთ გამოწერებზე წვდომა.'),
  invalid:t('Проверьте города и параметры маршрута.','შეამოწმეთ ქალაქები და მარშრუტის პარამეტრები.')
 })[code]||t('Не удалось сохранить изменения. Попробуйте ещё раз.','ცვლილებების შენახვა ვერ მოხერხდა. სცადეთ ხელახლა.');
 async function submit(action,o,payload){
  if(waiting||!signed())return;
  const stamp=epoch;
  waiting=true;
  host.setAttribute('aria-busy','true');
  host.classList.add('rs-locked');
  const desk=find('.rs-desk');desk.inert=true;
  let result;
  try{result=await (action==='remove'?store.remove(kind,o.id):store.save(kind,o.id,payload));}
  catch{result={ok:false};}
  if(stamp!==epoch||!signed())return;
  waiting=false;host.removeAttribute('aria-busy');host.classList.remove('rs-locked');desk.inert=false;
  if(!result.ok){
   if(result.code==='stale'||result.code==='duplicate'){
    const existing=duplicate(o,true);
    if(existing)return err(errorText('duplicate'),existing);
    store.reload().then(()=>{if(signed()&&stamp===epoch)flash(errorText(result.code),true);});
   }
   if(action==='save')err(errorText(result.code));else flash(errorText(result.code),true);
   return;
  }
  if(action==='save'){
   query='';searching=false;
   openRow(records().find(row=>row.id===result.id));
  }else if(action==='remove'){
   openRow(visibleRows()[0]);
  }else if(draft?.id===o.id)draft.on=!o.on;
  paint(action==='save');
  const message=action==='remove'?t('Подписка удалена','გამოწერა წაიშალა'):
   action==='save'?(o.id?t('Изменения сохранены','ცვლილებები შენახულია'):t('Маршрут добавлен','მარშრუტი დაემატა')):
   o.on?t('Подписка на паузе','გამოწერა შეჩერებულია'):t('Подписка возобновлена','გამოწერა განახლდა');
  flash(message);
 }
 function save(){
  const o=draft;
  if(!o||!dirty())return;
  if(!o.a.trim()||!o.b.trim())return err(t('Выберите оба города.','აირჩიეთ ორივე ქალაქი.'));
  if(!o.id&&norm(cityKey(o.a))===norm(cityKey(o.b)))return err(t('Выберите разные города.','აირჩიეთ სხვადასხვა ქალაქი.'));
  if(o.n!==''&&(!/^\d+$/.test(o.n)||+o.n<1||+o.n>100))return err(t('Введите целое число от 1 до 100 т или оставьте поле пустым.','შეიყვანეთ მთელი რიცხვი 1-დან 100 ტონამდე ან დატოვეთ ველი ცარიელი.'));
  if(!o.mail&&(!o.tg||session.linked===false))return err(t('Выберите доступный канал уведомлений.','აირჩიეთ ხელმისაწვდომი არხი.'));
  const payload=changedFields();
  if(!o.id){
   const exists=duplicate(o);
   if(exists)return err(exists.on?errorText('duplicate'):t('Маршрут уже есть на паузе.','ეს გამოწერა უკვე შეჩერებულია.'),exists);
   payload.from_city=cityKey(o.a);payload.to_city=cityKey(o.b);
  }
  return submit('save',o,payload);
 }


 function click(e){
  if(!signed()||waiting)return;
  if(dialog&&e.target===dialog){dismiss();return;}
  const b=e.target.closest('button[data-rs]');
  if(!b||b.disabled)return;
  const a=b.dataset.rs,v=b.dataset.v;
  if(modal){
   if(a==='close')dismiss();
   else if(a===modal.action){const fn=modal.callback;dismiss();fn();}
   return;
  }
  const item=records().find(row=>row.id===Number(b.dataset.id));
  if(a==='tab'&&v!==kind){
   if(v==='trucks'&&!session.canTrucks)return;
   guard(()=>switchCabTab(v==='trucks'?'transport-subs':'subscriptions',null));return;
  }
  if(a==='retry'){store.reload();paint();return;}
  if(a==='setup'){
   settings=true;openSettings();window.accountSettings?.show('notifications',true);return;
  }
  if(a==='add'||a==='reverse'){guard(()=>makeNew(a==='reverse'));return;}
  if(a==='open'||a==='existing'){
   if(!item)return;
   const go=()=>{openRow(item,true);paint(true);};
   if(a==='existing')go();else guard(go);return;
  }
  if(a==='switch'||a==='toggle'){
   const row=a==='switch'?item:current();
   if(!row)return;
   if(!row.on){
    const other=duplicate(row,true);
    if(other)return flash(errorText('duplicate'),true);
   }
   return submit('toggle',row,{is_active:!row.on});
  }
  if(a==='delete'&&draft?.id){
   const row=current();if(row)ask(true,()=>submit('remove',row));return;
  }
  if(a==='back'||a==='cancel'){
   const leave=()=>{openRow(current()||visibleRows()[0],a==='cancel'&&!!draft?.id);paint(true);};
   if(a==='cancel')leave();else guard(leave);return;
  }
  if(a==='flip'){[draft.a,draft.b]=[draft.b,draft.a];paint();return;}
  if(a==='channel'){draft[v]=!draft[v];paint();find('[data-rs=channel][data-v="'+v+'"]')?.focus({preventScroll:true});return;}
  if(a==='save')return save();
  if(a==='clear'||a==='find'){
   guard(()=>{searching=a==='find'&&!searching;query='';openRow(records()[0]);paint(true);if(searching)find('input[type=search]')?.focus();});
  }
 }
 function input(e){
  if(!signed()||waiting)return;
  const el=e.target;
  if(el.type==='search'){
   const text=el.value;
   const search=()=>{query=text;openRow(visibleRows()[0]);scrollTop=0;paint(true,true);};
   if(!dirty())search();
   else{el.value=query;guard(()=>{el.value=text;search();});}
   return;
  }
  if(!draft||!['a','b','n','type'].includes(el.name))return;
  const changed=!!dirty();
  draft[el.name]=el.value;
  find('.rs-err')?.replaceChildren();
  if(changed!==!!dirty()){
   const template=document.createElement('template');
   template.innerHTML=form(narrow.matches);
   find('.rs-actions').replaceChildren(...template.content.querySelector('.rs-actions').children);
  }
 }
 function reset(){
  ++epoch;dismiss();clearTimeout(toastTimer);
  host?.remove();host=null;session=null;draft=null;selected=null;query='';kind=null;
  reading=false;searching=false;waiting=false;settings=false;scrollTop=0;
  store.reset();
 }
 function render(target,tab){
  if(!target||!user||!getToken()||!uid()){reset();return;}
  if(host&&!signed())reset();
  if(!host){
   host=document.createElement('div');
   host.id='routeSubscriptions';
   host.addEventListener('click',click);
   host.addEventListener('input',input);
   host.addEventListener('change',e=>{if(e.target.tagName==='SELECT')input(e);});
   host.addEventListener('submit',e=>{e.preventDefault();if(signed()&&!waiting)save();});
   host.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&signed()&&!waiting&&!modal){
     if(reading||dirty())guard(()=>{openRow(current());paint(true);});
     else if(query||searching)find('[data-rs=clear]')?.click();
    }
   });
   store.start(refreshRows);
   session=snapshot();
  }
  const next=tab==='transport-subs'&&session.canTrucks?'trucks':'loads';
  if(kind!==next){
   // Navigation via the cabinet can also happen while the previous tab is saving.
   waiting=false;
   host.removeAttribute('aria-busy');
   dismiss();++epoch;kind=next;query='';scrollTop=0;searching=false;
   openRow(records()[0]);displayLanguage=lang;target.append(host);paint(true);
  }else if(displayLanguage!==lang){
   displayLanguage=lang;dismiss();paint();
  }
 }
 narrow.addEventListener('change',()=>{if(signed()&&!waiting){dismiss();paint(true);}});
 window.CaucasRouteSubscriptions={render,reset,settingsClosed(){
  if(!settings)return;
  settings=false;
  if(!signed()){reset();window.CaucasCabinet?.update();return;}
  store.reload();
 }};
})();
