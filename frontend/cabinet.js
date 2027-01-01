/* Responsive cabinet. Existing private tab handlers own reads, mutations and authorization. */
(function () {
  'use strict';
  const el = id => document.getElementById(id);
  const panel = el('cabinetPanel');
  if (!panel || panel.classList.contains('cab-ready')) return;
  const tabs = el('cabinetTabs'), body = panel.querySelector('.cab-body');
  const header = panel.querySelector('.cab-header-new');
  if (!tabs || !body || !header) return;
  const t = (ru, ka) => lang === 'ge' ? ka : ru;
  const valid = id => Number.isSafeInteger(id) && id > 0;
  const signed = () => !!(user && getToken() && panel.style.display !== 'none');
  const carrier = () => ['carrier','both'].includes(user?.role);
  const shipper = () => ['shipper','both'].includes(user?.role);
  const labels = {
    overview:['Обзор','მიმოხილვა'], inbox:['Входящие','შემოსული'], responses:['Отправленные','გაგზავნილი'],
    messages:['Сообщения','მიმოწერა'], deals:['Сделки','გარიგებები'], loads:['Мои грузы','ჩემი ტვირთები'],
    'my-transport':['Мой транспорт','ჩემი ტრანსპორტი'], subscriptions:['Подписки на маршруты','მარშრუტების გამოწერა'],
    report:['Отчёт и акты','ანგარიში და აქტები'], pricing:['Условия доступа','წვდომის პირობები'],
    settings:['Настройки','პარამეტრები']
  };
  const group = tab => ({'transport-requests-in':'inbox', 'transport-requests-out':'responses',
    'transport-subs':'subscriptions', payments:'pricing'})[tab] || tab;
  const name = key => t(...labels[group(key)]);
  const paths = {
    overview:'<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
    inbox:'<path d="M4 9 2.5 14v5a2 2 0 0 0 2 2h15a2 2 0 0 0 2-2v-5L20 9M3 14h5l2 3h4l2-3h5M12 2v10M8 8l4 4 4-4"/>',
    responses:'<path d="M21 3 3 10l7.8 3.3L14 21 21 3ZM11 13 21 3"/>',
    messages:'<path d="M21 11.5c0 5.1-4 8.6-9 8.6a10 10 0 0 1-4-.8L3 21l1.5-4.8A8 8 0 0 1 3 11.5C3 6.7 7.2 3 12 3s9 3.6 9 8.5Z"/><path d="M8 10h8m-8 4h5"/>',
    deals:'<rect x="3" y="6" width="18" height="15" rx="3"/><path d="M8 6V4q0-2 2-2h4q2 0 2 2v2M8 13l3 3 5-5"/>',
    report:'<path d="M5 3h10l4 4v14H5zM14 3v5h5M9 16v-3m3 3v-6m3 6v-4"/>',
    settings:'<path d="m9 5 1-2h4l1 2 2 1 2.3-.2 2 3.4-1.3 2v2l1.3 2-2 3.4-2.3-.4-2 1-1 2h-4l-1-2-2-1-2.3.4-2-3.4 1.3-2v-2L2.7 9l2-3.4L7 6z"/><circle cx="12" cy="12" r="3.4"/>',
    loads:'<path d="M12 2 2.8 7v10l9.2 5 9.2-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5V13"/>',
    'my-transport':'<path d="M2 17V5h12v12H8m-4 0H2m12-9h4l4 5v4h-2m-6 0h2m-2-4h8"/><circle cx="6" cy="17" r="2.5"/><circle cx="18" cy="17" r="2.5"/>',
    subscriptions:'<path d="M5 10a7 7 0 1 1 14 0l2 7H3l2-7M10 20a2.5 2.5 0 0 0 4 0"/>',
    pricing:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.4"/>',
    close:'<path d="m6 6 12 12M6 18 18 6"/>',arrow:'<path d="M3 12h18m-6-6 6 6-6 6"/>',
    menu:'<path d="M3 6h18M3 12h18M3 18h18"/>',plus:'<path d="M4 12h16M12 4v16"/>',
    dots:'<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/></g>',
    edit:'<path d="M4 16 16 4a2.9 2.9 0 0 1 4 4L8 20l-5 1 1-5Zm10-10 4 4"/>',
    up:'<path d="M12 20V5M5 12l7-7 7 7"/>'
  };
  const icon = key => `<svg class="cc-icon" aria-hidden="true" viewBox="0 0 24 24">${paths[key]}</svg>`;
  const button = (key, content, cls='', hint='') =>
    `<button type="button" class="cc-btn ${cls}" data-cc="${key}" ${hint?'title="'+esc(hint)+'" aria-label="'+esc(hint)+'"':''}>${content}</button>`;
  const badge = (key,count) => `<span class="cc-count" data-count="${key}" ${count?'':'hidden'}>${count||''}</span>`;
  const meta = text => `<span class="cc-meta">${text}</span>`;
  const pair = (key,value) => `<div class="cc-pair">${meta(key)}<b>${value}</b></div>`;
  const money = (val,cur) => Number(val)>0 ? esc(Number(val).toLocaleString(lang==='ge'?'ka-GE':'ru-RU'))+' '+(cur==='USD'||cur==='$'?'$':'₾') : '—';
  const weight = val => Number(val)>0 ? Number(val>=1000?val/1000:val).toLocaleString(lang==='ge'?'ka-GE':'ru-RU',{maximumFractionDigits:3})+' '+
    (val>=1000?t('т','ტ'):t('кг','კგ')) : '';
  const stamp = value => {
    if(!value)return '';
    const s=String(value), when=new Date(s.length===10?s+'T00:00Z':/[zZ]$|[+-]\d\d:\d\d$/.test(s)?s:s+'Z');
    return Number.isFinite(when.getTime())?when.toLocaleDateString('ru-RU',{timeZone:'Asia/Tbilisi',day:'2-digit',month:'2-digit'}):'';
  };
  const city = (item,side) => {
    const raw=item[side+'_city']||item[side]||'';
    return esc(translateCity(raw,item[side+'_location'])||raw||'—');
  };
  const route = item => `<span class="cc-route">${city(item,'from')} ${icon('arrow')} ${city(item,'to')}</span>`;
  const when = a => [stamp(a.available_from||a.load_date)||esc(a.date),stamp(a.available_to||a.load_date_end)||esc(a.date2)].filter(Boolean).join(' – ');
  const symbol = car => `<span class="cc-symbol ${car?'cc-blue':''}">${icon(car?'my-transport':'loads')}</span>`;
  const grouped = [['overview','inbox','responses','messages','deals'],['loads','my-transport','subscriptions'],['report','pricing','settings']];
  let active='overview', chosen='', filter='all', incoming=[], expected=0, frame=0;
  let loadState='loading', transportState='loading', detail=null;
  const pendingActions=new Set();
  const sheet = document.createElement('dialog');
  sheet.id='cabSheet';sheet.setAttribute('aria-labelledby','cabSheetTitle');
  document.body.append(sheet);
  const rail=document.createElement('aside');rail.className='cab-side';
  const workspace=document.createElement('div');workspace.className='cab-workspace';
  const tools=document.createElement('div');tools.className='cc-tools';
  const nav=document.createElement('div');nav.className='cc-rail-nav';
  const originalTabs = new Map();
  for (const tab of tabs.querySelectorAll('button')) {
    const key=/switchCabTab\('([a-z-]+)'/.exec(tab.getAttribute('onclick')||'')?.[1];
    if(key)originalTabs.set(key,tab);
  }
  for(const key of ['overview','inbox']){
    const target=document.createElement('div');target.id='cabTab-'+key;target.className='cab-tab-content';target.style.display='none';
    body.prepend(target);
  }
  const stats=header.querySelector('.cab-stats');
  if(stats)el('cabTab-report').prepend(stats);
  rail.append(header,nav,tabs);
  workspace.append(tools,body);
  panel.append(rail,workspace);
  panel.classList.add('cab-ready');

  function menuKeys(){
    return grouped.map(keys=>keys.filter(k=>k!=='my-transport'||carrier()));
  }
  function menuButton(k,compact=false){
    const target=k;
    const text=k==='inbox'?t('Отклики','გამოხმაურებები'):compact&&k==='messages'?t('Чаты','ჩატები'):name(k);
    const count=k==='inbox'||k==='messages'?badge(k,0):'';
    return button('tab:'+target,(compact?'':icon(k))+'<span>'+text+'</span>'+count,'cc-link'+(group(active)===k?' cc-selected':''));
  }
  const menu = () => menuKeys().map(keys=>'<div class="cc-group">'+keys.map(k=>menuButton(k)).join('')+'</div>').join('');
  function top(){
    const home=active==='overview', section=group(active);
    const title=home?t('Мой кабинет','ჩემი კაბინეტი'):name(active);
    const role=user.role==='both'?t('Перевозчик и грузовладелец','გადამზიდავი და ტვირთის მფლობელი'):carrier()?t('Перевозчик','გადამზიდავი'):t('Грузовладелец','ტვირთის მფლობელი');
    el('cabUserSub').textContent=role;
    el('cabAvatar').textContent=String(user.name||user.company_name||user.email||'?').trim().split(/\s+/).slice(0,2).map(v=>v[0]).join('').toUpperCase();
    nav.innerHTML=menu();
    const actions=[];
    if(carrier()&&(home||active==='my-transport'))actions.push(button('newTruck',icon('plus')+t('Предложить транспорт','ტრანსპორტის შეთავაზება'),shipper()&&home?'':'cc-green'));
    if(shipper()&&(home||active==='loads'))actions.push(button('newLoad',icon('plus')+t('Разместить груз','ტვირთის განთავსება'),'cc-green'));
    const sub={
      responses:[['responses',t('Мои отклики','ჩემი შეთავაზებები')],['transport-requests-out',t('Запросы на транспорт','ტრანსპორტის მოთხოვნები')]],
      subscriptions:[['subscriptions',t('Грузы','ტვირთები')],['transport-subs',t('Транспорт','ტრანსპორტი')]],
      pricing:[['pricing',t('Доступ','წვდომა')],['payments',t('История платежей','გადახდების ისტორია')]]
    }[section];
    // The routes view supplies its own menu button, title and list selector.
    tools.innerHTML=section==='subscriptions'&&window.CaucasRouteSubscriptions?'':`<div class="cc-heading"><h1>${title}</h1>${button('menu',icon('menu')+t('Разделы','მენიუ'),'cc-menu')}
      ${actions.length?'<div class="cc-create">'+actions.join('')+'</div>':''}</div>
      <div class="cc-shortcuts">${['overview','inbox','messages'].map(k=>menuButton(k,true)).join('')}</div>
      ${sub&&(section!=='subscriptions'||shipper())?'<div class="cc-sub">'+sub.map(([k,s])=>button('tab:'+k,s,k===active?'cc-selected':'')).join('')+'</div>':''}
      ${active==='transport-requests-in'?button('tab:inbox',t('Все входящие','ყველა შემოსული'),'cc-return'):''}`;
    workspace.dataset.page=active;
    for(const b of panel.querySelectorAll('.cc-link.cc-selected'))b.setAttribute('aria-current','page');
    counts();
  }
  function entries(){
    const trucks=carrier()?incoming.map(r=>({car:true,r,a:_myTransportOffers.find(o=>o.id===r._offer.id)||r._offer})):[];
    const loads=_myLoads.flatMap(a=>(_loadResponses[a.id]||[]).map(r=>({car:false,r,a})));
    return trucks.concat(loads).filter(x=>valid(x.r.id)&&valid(x.a.id)).sort((x,y)=>
      Number(y.r.status==='pending')-Number(x.r.status==='pending')||String(y.r.created_at||'').localeCompare(String(x.r.created_at||'')));
  }
  function counts(){
    const messages=el('cabMessagesBadge');
    const values={messages:messages&&!messages.hidden&&messages.style.display!=='none'?messages.textContent.trim():'',inbox:entries().filter(x=>x.r.status==='pending').length};
    for(const node of document.querySelectorAll('#cabinetPanel [data-count], #cabSheet [data-count]')){
      const val=values[node.dataset.count];
      node.hidden=!val||val==='0';node.textContent=val||'';
    }
  }
  const keyFor = x => (x.car?'t':'l')+x.r.id;
  const labelFor = x => x.car?t('Запрос на мой транспорт','მოთხოვნა ჩემს მანქანაზე'):t('Отклик на мой груз','შეთავაზება ჩემს ტვირთზე');
  const person = x => (x.car?x.r.shipper_name:x.r.name)||(x.car?t('Грузовладелец','ტვირთის მფლობელი'):t('Перевозчик','გადამზიდავი'));
  const details = x => [esc(x.car?x.r.cargo_description:x.a.desc),weight(x.car?x.r.weight_kg:x.a.kg)].filter(Boolean).join(' · ');
  const rate = x => money(x.r.price||x.a.price,x.r.price?x.r.currency:x.a.cur);
  function chat(x,small=false){
    if(!['pending','accepted'].includes(x.r.status))return '';
    const title=t('Написать','მიწერა');
    return `<button type="button" class="cc-btn cc-chat" aria-label="${title}" title="${title}" data-platform-chat-source="${x.car?'transport_request_id':'response_id'}" data-platform-chat-id="${x.r.id}">${icon('messages')}${small?'':title}</button>`;
  }
  function requestRow(x){
    const r=x.r,key='review:'+keyFor(x),pending=r.status==='pending';
    const status=pending?stamp(r.created_at):r.status==='accepted'?t('Принято','მიღებულია'):r.status==='rejected'?t('Отклонено','უარყოფილია'):t('Закрыто','დახურულია');
    return `<div class="cc-line" data-cab-request="${keyFor(x)}">
      ${button(key,symbol(x.car)+'<span>'+route(x.a)+meta(labelFor(x))+'</span>','cc-primary')}
      <div class="cc-who"><b>${esc(person(x))}</b>${meta(details(x))}</div>
      <div class="cc-money">${rate(x)}${meta(status)}</div>
      <div class="cc-end">${chat(x,true)}${button(key,pending?t('Рассмотреть','განხილვა'):t('Подробнее','დეტალები'),pending?'cc-gold':'')}</div>
    </div>`;
  }
  const box = (title,tools,rows) => `<div class="cc-box"><div class="cc-box-top"><h2>${title}</h2>${tools}</div>${rows}</div>`;
  const empty = text => '<div class="cc-empty">'+text+'</div>';
  const segment = options => '<div class="cc-segments">'+options.map(([key,text,selected])=>button(key,text,selected?'cc-selected':'')).join('')+'</div>';
  function inbox(home){
    const all=entries(),todo=all.filter(x=>x.r.status==='pending');
    const rows=home?todo.slice(0,3):all.filter(x=>filter==='all'||(x.car?'truck':'load')===filter);
    const waiting=loadState==='loading'||(carrier()&&transportState==='loading');
    const failed=loadState==='error'||(carrier()&&transportState==='error');
    const retry=failed?'<div class="cc-retry">'+t('Часть данных недоступна','მონაცემების ნაწილი მიუწვდომელია')+button('retry',t('Обновить','განახლება'))+'</div>':'';
    const tools=home?button('tab:inbox',t('Все входящие','ყველა შემოსული')+icon('arrow'),'cc-more'):carrier()?segment([
      ['filter:all',t('Все','ყველა'),filter==='all'],['filter:truck',t('На транспорт','ტრანსპორტზე'),filter==='truck'],['filter:load',t('На грузы','ტვირთებზე'),filter==='load']]):'';
    return box(home?t('Ждут ответа','პასუხს ელოდება')+badge('inbox',todo.length):t('Обращения','მოთხოვნები'),tools,
      retry+(rows.length?rows.map(requestRow).join(''):failed?'':empty(waiting?t('Загрузка…','იტვირთება…'):home?t('Нет обращений, ожидающих ответа','უპასუხო მოთხოვნები არ არის'):t('Обращений пока нет','მოთხოვნები ჯერ არ არის')))+
      (!home&&carrier()?button('tab:transport-requests-in',t('История запросов на транспорт','ტრანსპორტის მოთხოვნების ისტორია')+icon('arrow'),'cc-more cc-all'):''));
  }

function truckIcon(type){
 const kind=({gazel:2,ref:3,bort:4,container:5})[type]||1;
 const side=kind===4?'<path d="M2 14h33v6H2z" fill="#aab6ca"/><path d="M9 14v6m9-6v6m9-6v6"/>':
 kind===5?'<rect x="2" y="5" width="33" height="15" rx="1" fill="#94a8c2"/><path stroke="#596f90" d="M6 7v11M10 7v11M14 7v11M18 7v11M22 7v11M26 7v11M30 7v11"/>':
 kind===3?'<path d="M2 4h31v16H2z" fill="#e8f2fd"/><path fill="#aab6ca" d="M33 5h3v6h-3z"/><path stroke="#5580ac" d="M17 7v10m-4-7.5 8 5m-8 0 8-5M15 8l2 1 2-1m-4 8 2-1 2 1"/>':
 kind===2?'<path d="M8 6h27v14H8z" fill="#eff1f6"/><path d="M11 9h20M11 11h20" stroke="#c0c9d8"/>':
 '<path d="M1.5 6q17-2 33 0v14h-33z" fill="#a9b5cc"/><path d="M2 16h32M9 6v10m9-10v10m9-10v10" stroke="#8290ac"/><path d="M5 17v2m9-2v2m9-2v2m9-2v2"/>';
 const wheel=x=>'<circle cx="'+x+'" cy="22" r="3.7" fill="#30384b"/><circle cx="'+x+'" cy="22" r="1.5" fill="#e8edf5" stroke="none"/>';
 return '<svg class="cc-vehicle" viewBox="0 0 54 28" aria-hidden="true"><g stroke="#46536a" stroke-width="1.22" stroke-linejoin="round">'+side+'<path d="M37 20V8h7.5c1.6 0 2.7.7 3.3 2l3 6v5H37z" fill="#ffc54e"/><path d="M43 10h3l2.6 5H43z" fill="#50607b"/><path d="M7 20h45v2H7z" fill="#526279"/>'+wheel(kind===2?14:8)+(kind===2?'':wheel(16))+wheel(44)+'</g></svg>';
}

  const mine = key => key==='truck'?_myTransportOffers:_myLoads;
  const expired = (a,car) => car ? a.dates_expired===true||a.availability_status==='expired' :
    a.status==='expired'||!!((a.load_date_end||a.load_date)&&String(a.load_date_end||a.load_date).slice(0,10)<new Date(Date.now()+14400000).toISOString().slice(0,10));
  function listing(a,car){
    const old=expired(a,car),active=(!a.status||a.status==='active'||(!car&&a.status==='expired'));
    const waiting=car&&['unconfirmed','stale'].includes(a.availability_status);
    const label=active?(old?t('Срок истёк','ვადა გავიდა'):waiting?t('Уточнить','დაზუსტება'):t('Активно','აქტიური')):
      a.status==='taken'?t('В сделке','გარიგებაშია'):a.status==='completed'?t('Завершено','დასრულებულია'):t('Снято','მოხსნილია');
    const key=(car?'t':'l')+a.id;
    const title=[esc(getTypeLabel(a.truck_type||a.type||'')),weight(a.capacity_kg||a.kg),when(a)].filter(Boolean).join(' · ');
    const edit=t('Редактировать','რედაქტირება');
    const tools=[];
    if(active){
      if(car&&old)tools.push(button('edit:'+key,t('Обновить даты','თარიღის შეცვლა')));
      else{
        if(car&&a.can_bump&&!a.is_demo&&!transportBumpState(a.id)?.pending)tools.push(button('bump:'+key,icon('up')+t('Поднять','აწევა')));
        tools.push(button('edit:'+key,car?icon('edit'):edit,car?'cc-square':'',edit));
      }
    }
    tools.push(button('manage:'+key,icon('dots'),'cc-square',t('Действия','მოქმედებები')));
    const main=car?truckIcon(a.truck_type):symbol(false);
    return `<div class="cc-line cc-listing" data-cab-ad="${key}">
      ${button('manage:'+key,main+'<span>'+route(a)+meta(title)+'</span>','cc-primary')}
      <div><span class="cc-state ${!active?'cc-closed':old||waiting?'cc-old':''}">${label}</span></div>
      <div class="cc-money">${money(a.price,a.cur)}</div><div class="cc-end">${tools.join('')}</div>
    </div>`;
  }
  function listings(){
    const car=carrier()&&chosen!=='load', trucks=mine('truck'), loads=mine('load');
    const items=(car?trucks:loads).filter(a=>valid(a.id)&&a.status!=='canceled');
    const toggle=carrier()?segment([['mine:truck',t('Транспорт','ტრანსპორტი')+' '+trucks.filter(a=>a.status!=='canceled').length,car],
      ['mine:load',t('Грузы','ტვირთები')+' '+loads.filter(a=>a.status!=='canceled').length,!car]]):'';
    const state=car?transportState:loadState;
    const list=items.length?items.slice(0,3).map(a=>listing(a,car)).join(''):empty(state==='loading'?t('Загрузка…','იტვირთება…'):state==='error'?t('Проверьте соединение','შეამოწმეთ კავშირი'):car?t('Нет объявлений о транспорте','ტრანსპორტის განცხადებები არ არის'):t('Нет размещённых грузов','განთავსებული ტვირთები არ არის'));
    return box(t('Мои объявления','ჩემი განცხადებები'),toggle,list+
      (items.length>3?button('tab:'+(car?'my-transport':'loads'),t('Показать все','ყველას ნახვა')+icon('arrow'),'cc-more cc-all'):''));
  }
  function refresh(){
    frame=0;
    if(!signed())return;
    counts();
    if(group(active)==='subscriptions'&&window.CaucasRouteSubscriptions){
      window.CaucasRouteSubscriptions.render(el('cabTab-'+active),active);return;
    }
    if(active==='my-transport'&&window.CaucasMyTransport){
      window.CaucasMyTransport.render(el('myTransportList'),incoming,transportState);return;
    }
    if(active==='loads'&&window.CaucasMyLoads){window.CaucasMyLoads.render(el('myLoadsList'),loadState);return;}
    if(window.CaucasResponses?.render(el('cabTab-'+active),active,entries(),loadState,transportState))return;
    if(active!=='overview'&&active!=='inbox')return;
    const target=el('cabTab-'+active);
    const markup=inbox(active==='overview')+(active==='overview'?listings():'');
    if(markup===target._lastView)return;
    const focus=target.contains(document.activeElement)?document.activeElement.dataset.cc:null;
    target.innerHTML=markup;target._lastView=markup;
    if(focus)Array.from(target.querySelectorAll('[data-cc]')).find(b=>b.dataset.cc===focus)?.focus({preventScroll:true});
  }
  function update(){
    if(!frame&&signed())frame=requestAnimationFrame(refresh);
  }
  function popup(title,content,actions=''){
    sheet.innerHTML=`<div class="cc-sheet-head"><h2 id="cabSheetTitle">${title}</h2>${button('close',icon('close'),'cc-square',t('Закрыть','დახურვა'))}</div>
      <div class="cc-scroll">${content}</div>${actions?'<div class="cc-sheet-foot">'+actions+'</div>':''}`;
    if(!sheet.open)sheet.showModal();
  }
  function review(x){
    const {car,r,a}=x;
    const key=keyFor(x);
    const accepted=r.status==='accepted';
    const phone=car?r.shipper_phone:r.phone;
    const id=car?(r.shipper_id??r.user_id):r.userId;
    const hasContact=accepted&&phone&&/^\+?[\d ()-]{6,24}$/.test(phone);
    const status=car?t('Грузовладелец запросил вашу машину','ტვირთის მფლობელმა თქვენი მანქანა მოითხოვა'):t('Перевозчик откликнулся на ваш груз','გადამზიდავი თქვენს ტვირთს გამოეხმაურა');
    const canAccept=!car||a.status==='active';
    const pending=r.status==='pending'&&!pendingActions.has(key)&&!(car&&transportAcceptState(r.id));
    let content=`<div class="cc-person">${symbol(car)}<div>${publicUserName(person(x),id)}${meta(status)}</div></div>
      <div class="cc-terms">${route(a)}
        ${pair(t('Загрузка','ჩატვირთვა'),when(a)||'—')}
        ${pair(t('Груз','ტვირთი'),details(x)||'—')}
        ${pair(t('Кузов','ძარა'),esc(getTypeLabel(a.truck_type||a.type||'')))}
        ${pair(r.price?t('Предложенная цена','შემოთავაზებული ფასი'):t('Цена объявления','განცხადების ფასი'),rate(x))}
      </div>`;
    if(r.message)content+='<p class="cc-comment">'+esc(r.message)+'</p>';
    if(hasContact)content+='<a class="cc-btn" href="tel:'+esc(phone.replace(/[^+\d]/g,''))+'">'+esc(phone)+'</a>';
    if(accepted)content+=button('tab:deals',name('deals')+icon('arrow'));
    if(pending)content+='<div class="cc-note">'+icon('pricing')+t('Сначала можно уточнить детали в чате. При принятии будет создана сделка.','დეტალების დაზუსტება ჩატში შეგიძლიათ. მიღებისას შეიქმნება გარიგება.')+'</div>';
    if(pending&&!canAccept)content+=meta(t('Машина уже недоступна','მანქანა აღარ არის ხელმისაწვდომი'));
    content+=chat(x);
    popup(labelFor(x),content,pending?button('reject:'+key,t('Отклонить','უარყოფა'),'cc-danger')+(canAccept?button('accept:'+key,t('Принять','მიღება'),'cc-green'):''):'');
    detail=key;
  }
  function manage(a,car){
    const k=(car?'t':'l')+a.id;
    const canChange=car?a.status==='active':!a.status||['active','expired'].includes(a.status);
    let html='<div class="cc-terms">'+route(a)+pair(t('Дата','თარიღი'),when(a)||'—')+pair(t('Цена','ფასი'),money(a.price,a.cur))+'</div>';
    for(const x of entries().filter(x=>x.car===car&&x.a.id===a.id)){
      html+=button('review:'+keyFor(x),esc(person(x))+' · '+rate(x)+icon('arrow'));
    }
    if(canChange){
      html+=button('edit:'+k,icon('edit')+t('Редактировать','რედაქტირება'));
      if(car)html+=transportBumpControls(a);
      html+=button('remove:'+k,car?t('Снять с публикации','განცხადების მოხსნა'):t('Удалить груз','ტვირთის წაშლა'),'cc-danger');
    }
    popup(name(car?'my-transport':'loads'),html);
  }
  function go(tab){
    if(tab==='settings'){openSettings();return;}
    const target=originalTabs.get(tab);
    switchCabTab(tab,target||null);
    window.scrollTo(0,0);
  }
  function reload(){
    if(carrier()){transportState='loading';loadIncomingTransportRequests();}
    else transportState='ready';
    update();
  }
  async function decide(x,yes){
    const key=keyFor(x);
    if(x.r.status!=='pending'||pendingActions.has(key)||(x.car&&transportAcceptState(x.r.id)))return;
    if(yes&&x.car&&x.a.status!=='active')return;
    if(yes&&!confirm(t('Принять и создать сделку?','მივიღოთ და შევქმნათ გარიგება?')+'\n'+
      [x.a.from_city||x.a.from,x.a.to_city||x.a.to].join(' → ')+' · '+rate(x)+
      (x.car?'':t('\nДругие отклики на этот груз будут отклонены.','\nსხვა შეთავაზებები ამ ტვირთზე უარყოფილი იქნება.'))))return;
    if(!yes&&!x.car&&!confirm(t('Отклонить отклик?','უარვყოთ შეთავაზება?')))return;
    pendingActions.add(key);
    const owner=user;
    try{
      if(x.car)await (yes?window.acceptTransportReq:window.rejectTransportReq)(x.r.id);
      else await (yes?acceptResponse:rejectResponse)(x.a.id,x.r.id);
    }finally{if(owner===user){pendingActions.delete(key);update();}}
  }
  function click(event){
    if(!signed())return;
    const target=event.target.closest('button');
    if(target?.matches('[data-platform-chat-source],.public-profile-link,[data-public-profile-id],.cab-btn')){sheet.close();return;}
    if(!target?.dataset.cc)return;
    const [action,key]=target.dataset.cc.split(':');
    const previous=detail;
    sheet.close();detail=null;
    if(action==='menu'){popup(t('Мой кабинет','ჩემი კაბინეტი'),'<div class="cc-mobile-menu">'+menu()+'</div>');counts();return;}
    if(action==='tab'){
      go(key);
      if(key==='overview'||key==='inbox'||key==='responses'){reload();loadCabinetData();}
      return;
    }
    if(action==='retry'){loadState='loading';loadCabinetData();reload();return;}
    if(action==='newTruck'&&carrier())return openPostTransportOffer();
    if(action==='newLoad'&&shipper())return openPostLoad();
    if(action==='mine'){chosen=key;update();return;}
    if(action==='filter'){filter=key;update();return;}
    if(['review','accept','reject'].includes(action)){
      const x=entries().find(x=>keyFor(x)===key);
      if(x&&action==='review')review(x);
      else if(x&&previous===key)decide(x,action==='accept');
      return;
    }
    if(!key)return;
    const car=key[0]==='t',id=Number(key.slice(1));
    const a=mine(car?'truck':'load').find(item=>item.id===id);
    if(!a||!valid(id))return;
    if(action==='manage')manage(a,car);
    if(action==='edit')return car?window.editMyTransportOffer(id):editMyLoad(id);
    if(action==='remove')return car?window.deleteMyTransportOffer(id):deleteMyLoad(id);
    if(action==='bump'&&car&&a.can_bump)return window.bumpMyTransportOffer(id);
  }
  function select(tab){
    if(!signed())return;
    sheet.close();detail=null;
    if(active!==tab)filter='all';
    active=tab;
    if(tab!=='my-transport')window.CaucasMyTransport?.reset();
    if(tab!=='loads')window.CaucasMyLoads?.reset();
    if(group(tab)!=='subscriptions')window.CaucasRouteSubscriptions?.reset();
    window.CaucasResponses?.select(tab);
    top();
    if(group(tab)==='subscriptions'&&window.CaucasRouteSubscriptions){
      window.CaucasRouteSubscriptions.render(el('cabTab-'+tab),tab);
    }else update();
  }
  function reset(){
    window.CaucasMyTransport?.reset();
    window.CaucasMyLoads?.reset();
    window.CaucasResponses?.reset();
    window.CaucasRouteSubscriptions?.reset();
    sheet.close();sheet.replaceChildren();detail=null;
    cancelAnimationFrame(frame);frame=0;pendingActions.clear();
    for(const key of ['overview','inbox']){
      const row=el('cabTab-'+key);row.replaceChildren();delete row._lastView;
    }
    incoming=[];expected=0;chosen='';filter='all';loadState=transportState='loading';
    nav.replaceChildren();tools.replaceChildren();
    loadIncomingTransportRequests.revision=(loadIncomingTransportRequests.revision||0)+1;
  }
  panel.addEventListener('click',click);
  // The public profile handler consumes the click on document capture.
  window.addEventListener('click',event=>{
    if(sheet.open&&event.target.closest?.('#cabSheet [data-public-profile-id]')){
      sheet.close();detail=null;
    }
  },true);
  sheet.addEventListener('click',e=>{
    if(e.target===sheet){const rect=sheet.getBoundingClientRect();if(e.clientX<rect.left||e.clientY<rect.top)sheet.close();return;}
    click(e);
  });
  new MutationObserver(()=>{if(signed())counts();}).observe(el('cabMessagesBadge'),{childList:true,subtree:true,attributes:true});
  window.CaucasCabinet={
    select,update,reset,
    opened(){if(active!=='transport-requests-in'&&!(active==='my-transport'&&window.CaucasMyTransport))reload();},
    language(){if(signed()){sheet.close();top();update();}},
    loads(count){expected=count;loadState=count?'loading':'ready';update();},
    responses(){if(--expected===0&&loadState!=='error')loadState='ready';update();},
    loadingTransport(){transportState='loading';update();},
    failed(key){if(key==='loads')loadState='error';else transportState='error';update();},
    incoming(rows,partial){incoming=rows;transportState=partial?'error':'ready';update();}
  };
  if(signed()){select(_currentCabTab);reload();}
})();
