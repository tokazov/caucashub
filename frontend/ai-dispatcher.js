// ── CaucasHub AI Dispatcher — Мари ───────────────────
// Подключается к POST /api/ai/dispatcher на Railway

(function(){
  const API = 'https://api-production-f3ea.up.railway.app';
  var _aiOpen = false;
  const fab = document.querySelector('.ai-fab');
  const chat = document.getElementById('aiChat');
  var _aiLoading = false;
  var _chatHistory = []; // {role, text}
  var _aiState = {}; // state от бэкенда (роль, маршрут, etc)
  var _request = null, _generation = 0, _draft = null, _pendingDraft = null;
  // ── текущий язык ──────────────────────────────────
  function _getLang(){ return typeof lang !== 'undefined' && lang === 'ge' ? 'ge' : 'ru'; }
  function _account(){ return typeof getToken === 'function' ? getToken() : null; }
  function _user(){ return typeof user !== 'undefined' ? user : null; }

  if(!chat || !fab) return;
  const t=(ru,ka)=>_getLang()==='ge'?ka:ru;
  const mobile=()=>innerWidth<=768;
  const Q=selector=>chat.querySelector(selector);
  const assets={trip:'rates-road.svg',tent:'listing-icons/tent.svg',boxes:'listing-icons/boxes.svg',pallet:'listing-icons/pallet.svg',van:'listing-icons/van.svg'};
  const paths={
   next:'m9 6 6 6-6 6',arrow:'M2 12h19m-6-6 6 6-6 6',close:'M6 6l12 12M6 18 18 6',
   date:'M5.5 5h13a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3.5 10h17M8 3v4m8-4v4m-8 8h3',
   search:'M17.7 10.5a7.3 7.3 0 1 1-14.6 0 7.3 7.3 0 1 1 14.6 0M16 16l5 5',
   check:'m4 12 5 5L20 6',
   more:'M5 12h.1m6.9 0h.1m6.9 0h.1',
   kb:'M20 12H4m7-7-7 7 7 7',kline:'M5 12h14',
   kexpand:'M9 4H4v5M15 4h5v5M9 20H4v-5m11 5h5v-5',kshrink:'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5',
   kmic:'M9 6a3 3 0 0 1 6 0v6a3 3 0 1 1-6 0V6Zm-4 5.5a7 7 0 1 0 14 0M12 19v3m-3 0h6',
   ksend:'M3 4l18 8-18 8 3-8-3-8Zm3 8h15',
   kplus:'M5 12h14M12 5v14',knew:'M10 5H6a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-5M17 3a2.58 2.58 0 0 1 4 4l-9 9-5 1 1-5Zm-1 2 3 3',
   kgoto:'M18 17V6H7m11 0L6 18',kspark:'M11 4q1.1 7.9 8 9-6.9 1-8 9-1.1-8-8-9 6.9-1.1 8-9Zm8-2v5m-2.5-2.5h5',
   kreset:'M3 10a9 9 0 1 1 2 8m-2-8h6m-6 0V4',
   kdone:'m3 12 4 4 9-9m-5 8 2 2 9-10',kgrid:'M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h6v6h-6Z',
    };
  function ic(k,n=19){return `<svg aria-hidden="true" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${k==='more'?3.5:1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg>`}
  const kb=(act,txt,cls='',aria='')=>`<button type="button" data-k="${act}" class="${cls}" ${aria?'aria-label="'+aria+'" title="'+aria+'"':''}>${txt}</button>`;
  const btnI=(a,key,label,cls='',n=20)=>kb(a,ic(key,n),cls,label);
  const taskList=()=>[
   ['truck',t('Найти машину','მანქანის მოძებნა'),'tent','search'],
   ['cargo',t('Разместить груз','ტვირთის განთავსება'),'boxes','kplus'],
   ['find',t('Найти груз','ტვირთის მოძებნა'),'pallet','search'],
   ['post',t('Предложить транспорт','ტრანსპორტის შეთავაზება'),'van','kplus']
  ];
  function startActions(){
   const row=([act,name,icon,mark])=>kb(act,`<span class="kk"><img src="${assets[icon]}" alt=""><small class="${mark==='kplus'?'add':''}">${ic(mark,12)}</small></span>${name}${ic('next',18)}`);
   const tasks=taskList();
   return `<div class="kgroup"><h3>${t('У меня есть груз','ტვირთი მაქვს')}</h3><div class="kpair">${tasks.slice(0,2).map(row).join('')}</div></div>
   <div class="kgroup"><h3>${t('У меня есть машина','მანქანა მყავს')}</h3><div class="kpair">${tasks.slice(2).map(row).join('')}</div></div>`;
  }
  function startScreen(){return `<div class="kstart">
   <div class="khero"><img src="${assets.trip}" alt=""></div>
   <div class="khello"><h2>${t('Чем помочь?','რით დაგეხმაროთ?')}</h2><p>${t('Выберите задачу или напишите мне.','აირჩიეთ მოქმედება ან მომწერეთ.')}</p></div>
   ${startActions()}
   <div class="kexample">${kb('example',ic('kspark',18)+t('Например, «Нужен груз в Батуми»','მაგალითად, „ბათუმში ტვირთი მჭირდება“')+ic('kgoto',16))}</div></div>`}
  function composer(){return `<div class="kcompose">
   <div class="kentry">
   <div class="kfield">${btnI('tasks','kplus',t('Выбрать действие','მოქმედების არჩევა'),'kadd',22)}
   <textarea id="aiInput" placeholder="${t('Написать Мари…','მიწერეთ მარის…')}" aria-label="${t('Сообщение для Мари','შეტყობინება მარისთვის')}" rows="1" maxlength="2000"></textarea>
   ${btnI('voice','kmic',t('Голосовой ввод','ხმოვანი შეყვანა'),'kvoice ai-mic',21)}</div>
   ${btnI('send','ksend',t('Отправить','გაგზავნა'),'ksend ai-send',22)}</div>
   <div class="kmsgNote">${t('Мари может ошибаться. Проверяйте детали.','მარიმ შეიძლება შეცდომა დაუშვას. გადაამოწმეთ დეტალები.')}</div></div>`}

  function heading(){
    const fold=t('Свернуть чат','ჩატის ჩაკეცვა');
    const wide=chat.classList.contains('kwide');
    return `<div class="khead">
      <span class="kportrait"><img alt="" src="mari-avatar-v2.webp"></span>
      <div class="kname"><b id="k-name">${t('Мари','მარი')}<em>AI</em></b><small>${t('Диспетчер CaucasHub','CaucasHub-ის დისპეტჩერი')}</small></div>
      <div class="kcontrols">
        ${btnI('more','more',t('Меню чата','ჩატის მენიუ'),'',21)}
        ${btnI('size',wide?'kshrink':'kexpand',wide?t('Обычный размер','ჩვეულებრივი ზომა'):t('Расширить окно','გაფართოება'),'kdesktop',19)}
      </div>
      ${kb('fold','<span class="kbackIcon">'+ic('kb',23)+'</span><span class="kfoldIcon">'+ic('kline',23)+'</span>','ai-close',fold)}
    </div>`;
  }

  function renderStart(){
    fab.title=t('Мари · открыть помощника. Кнопку можно перетащить','მარი · გახსენით ასისტენტი. ღილაკის გადაადგილება შესაძლებელია');
    fab.setAttribute('aria-label',fab.title);
    chat.setAttribute('aria-label',t('Чат с Мари','ჩატი მარისთან'));
    chat.innerHTML=heading()+`<div class="kflow" id="aiMessages" tabindex="-1" role="log" aria-live="polite" aria-label="${t('Переписка с Мари','მიმოწერა მარისთან')}">${startScreen()}</div>`+composer();
    fitInput();
  }

  function thread(){
    const messages=Q('#aiMessages');
    if(!messages.querySelector('.kthread')){
      messages.innerHTML='<div class="kthread"><span class="kdate">'+t('Сегодня','დღეს')+'</span></div>';
    }
    return messages.querySelector('.kthread');
  }
  function latest(){
    const messages=Q('#aiMessages');
    messages.scrollTop=messages.scrollHeight;
  }
  function fitInput(){
    const input=Q('#aiInput');
    input.style.height='40px';
    if(input.value)input.style.height=Math.min(103,Math.max(40,input.scrollHeight))+'px';
    Q('.ai-send').disabled=_aiLoading||!input.value.trim();
  }
  window.toggleAI=function(){
    if(_aiOpen)return window.closeAI();
    _aiOpen=true;
    document.body.classList.add('mariOn');
    fab.setAttribute('aria-expanded','true');
    chat.classList.add('open');
    chat.hidden=false;
    fitChat();
    fitInput();
    Q('.kflow').focus({preventScroll:true});
    if(Q('.kthread'))latest();
  };
  window.closeAI=function(){
    _aiOpen=false;
    stopVoice();
    hidePop(false);
    document.body.classList.remove('mariOn');
    fab.setAttribute('aria-expanded','false');
    chat.classList.remove('open');
    const restore=chat.contains(document.activeElement);
    chat.hidden=true;
    if(restore)fab.focus({preventScroll:true});
  };
  window.aiReset=function(){
    _generation++;
    if(_request)_request.abort();
    _aiLoading=false;_request=null;_draft=null;_pendingDraft=null;
    _chatHistory=[];_aiState={};
    stopVoice();
    hidePop(false);
    renderStart();
    if(_aiOpen)Q('#aiMessages').focus({preventScroll:true});
  };

  function chooseTask(key){
    if(_aiLoading)return;
    const task=taskList().find(item=>item[0]===key);
    if(!task)return;
    const driver=key==='post'||key==='find';
    const prompt=driver?t('Откуда и куда едете? Укажите дату, кузов и грузоподъёмность.','საიდან სად მიდიხართ? მიუთითეთ თარიღი, ძარის ტიპი და ტვირთამწეობა.'):
      t('Откуда и куда везти груз? Напишите, что везёте, вес и дату.','საიდან სად მიგაქვთ ტვირთი? მომწერეთ რას ეზიდებით, წონა და თარიღი.');
    const intent={truck:'search_transport',cargo:'post_load',find:'search_load',post:'post_transport'}[key];
    _aiState={intent,role:driver?'carrier':'shipper'};
    _chatHistory=[{role:'user',text:task[1]},{role:'ai',text:prompt}];
    _showDraft(null);
    _pendingDraft=null;
    _appendMsg('user',task[1]);
    _appendMsg('ai',prompt);
    Q('#aiInput').focus({preventScroll:true});
  }

  function _appendMsg(role,text){
    const bubble=document.createElement('div');
    bubble.className='kbubble'+(role==='user'?' me':'');
    const message=document.createElement('span');
    message.textContent=text;
    const clock=document.createElement('time'),now=new Date();
    clock.dateTime=now.toISOString();
    clock.className='ktt';
    clock.textContent=now.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
    bubble.append(message,clock);
    thread().append(bubble);latest();
    return clock;
  }
  function _setLoading(on){
    _aiLoading=on;
    Q('#aiInput').disabled=on;
    Q('.ai-mic').disabled=on;
    Q('[data-k=tasks]').disabled=on;
    const review=Q('[data-k=review]');
    if(review)review.disabled=on;
    fitInput();
    Q('#aiLoader')?.remove();
    if(on){
      thread().insertAdjacentHTML('beforeend',`<div class="kbubble ktyping" id="aiLoader" aria-label="${t('Мари пишет','მარი წერს')}"><i></i><i></i><i></i></div>`);
    }
    latest();
  }
  // ── отправка сообщения ────────────────────────────
  window.aiSend = async function(){
    if(_aiLoading) return;
    var inp = document.getElementById('aiInput');
    var text = inp && (inp.value || '').trim();
    if(!text) return;
    if(text.length > 2000){ _appendMsg('ai', t('Сократите сообщение до 2000 символов.','შეამცირეთ შეტყობინება 2000 სიმბოლომდე.')); return; }
    var history = _chatHistory.slice(-8).map(function(m){
      return {role:m.role === 'user' ? 'user' : 'assistant', text:m.text};
    });
    var account = _account(), language = _getLang(), generation = _generation;
    var requestScope = typeof scope !== 'undefined' && scope === 'intl' ? 'intl' : 'local';
    var owner = _user(), controller = new AbortController();
    _request = controller;
    var current = function(){ return generation === _generation && account === _account() && language === _getLang(); };
    inp.value = ''; inp.style.height = 'auto';
    stopVoice();
    const sent=_appendMsg('user', text);
    _chatHistory.push({role:'user', text:text});
    _setLoading(true);
    var timeout = setTimeout(function(){ controller.abort(); }, 25000);
    try {
      var response = await fetch(API + '/api/ai/dispatcher', {
        method:'POST', headers:{'Content-Type':'application/json'}, signal:controller.signal,
        body:JSON.stringify({message:text, history:history, state:_aiState,
          user_role:owner && owner.role || null, lang:language, scope:requestScope})
      });
      var data = await response.json();
      if(!current()) return;
      if(!response.ok || !data || typeof data.reply !== 'string' || !data.reply.trim()) throw new Error('Mari unavailable');
      sent.insertAdjacentHTML('beforeend',ic('kdone',14));
      _appendMsg('ai', data.reply);
      _chatHistory.push({role:'ai', text:data.reply});
      _chatHistory = _chatHistory.slice(-12);
      _aiState = data.state && typeof data.state === 'object' ? data.state : {};
      _showDraft(data.draft);
      _showLoadsInChat(Array.isArray(data.loads) ? data.loads : []);
      _showLoadsInChat(Array.isArray(data.offers) ? data.offers : [], true);
    } catch(error) {
      if(current()){
        _appendMsg('ai', t('Не удалось получить ответ. Отправьте сообщение ещё раз.','პასუხი ვერ მივიღე. სცადეთ ხელახლა.'));
        if(!inp.value) inp.value = text;
        // A retry must not send the unsuccessful message twice in the history.
        if(_chatHistory[_chatHistory.length-1]?.role === 'user') _chatHistory.pop();
      }
    } finally {
      clearTimeout(timeout);
      if(current()){ _request = null; _setLoading(false); }
    }
  };

  function _city(value){
    if(typeof translateCity==='function') return translateCity(String(value || '—'));
    return value || '—';
  }
  function _truck(value){
    var keys={tent:'truck_tent',ref:'truck_ref_full',reftent:'truck_reftent',megatent:'truck_megatent',bort:'truck_bort_full',
      termos:'truck_termos_full',gazel:'truck_gazel_full',container:'truck_container_full',auto:'truck_auto_full',
      evacuator:'truck_evac',cistern:'truck_cistern',grain:'truck_grain',dump:'truck_dump',other:'truck_other'};
    var translations=typeof TRANSLATIONS!=='undefined' ? (TRANSLATIONS[_getLang()] || TRANSLATIONS.ru) : {};
    return translations[keys[value]] || '—';
  }


  // Only controlled icons and labels enter HTML. Listing and draft fields are always text.
  function listingCard(record,carrier,draft){
    const card=document.createElement('div');
    card.className='kcard'+(draft?'':' ai-result-card');
    const label=draft?(carrier?t('Черновик транспорта','ტრანსპორტის მონახაზი'):t('Черновик груза','ტვირთის მონახაზი')):
      (carrier?t('Транспорт','ტრანსპორტი'):t('Груз','ტვირთი'));
    const artwork=carrier?'van':/яблок|фрукт|овощ|ვაშლ|ხილ|ბოსტნეულ/i.test(record.cargo_desc||'')?'produce':'boxes';
    const buttonText=draft?t('Проверить черновик','მონახაზის შემოწმება'):t('Смотреть объявление','განცხადების ნახვა');
    card.innerHTML=`<img alt="" src="listing-icons/${artwork}.svg">
      <div class="kcard-top"><span class="kbadge ${draft?'':'kblue'}">${ic(draft?'knew':'search',14)}${label}</span></div>
      <div class="kroute"><span></span>${ic('arrow',20)}<span></span></div>
      <div class="kdetails"></div><div class="kfacts"></div>
      <button type="button" class="kprimary" ${draft?'data-k="review"':''}>${buttonText}${ic('arrow',18)}</button>`;
    const [from,to]=card.querySelectorAll('.kroute span');
    from.textContent=_city(record.from);to.textContent=_city(record.to);
    const details=card.querySelector('.kdetails');
    const kg=draft?(carrier?(record.capacity_kg||record.weight_cap):record.weight_cap):record.kg;
    const weight=kg>=1000?(kg/1000).toLocaleString(_getLang()==='ge'?'ka-GE':'ru-RU')+' '+t('т','ტ'):kg?kg+' '+t('кг','კგ'):'';
    if(draft&&record.cargo_desc)details.append(record.cargo_desc);
    if(weight)details.append((details.textContent?' · ':'')+weight);
    if(record.truck){
      const vehicle=document.createElement('span');
      if(draft)vehicle.id='tTruck';
      vehicle.textContent=_truck(record.truck);
      if(details.textContent)details.append(' · ');
      details.append(vehicle);
    }
    const facts=card.querySelector('.kfacts');
    if(draft){
      const when=document.createElement('span');
      when.innerHTML=ic('date',17);
      const day=d=>d===loadingDayToday()?t('Сегодня','დღეს'):d===shiftLoadingDay(loadingDayToday(),1)?t('Завтра','ხვალ'):d.split('-').reverse().join('.');
      when.append(record.date?[record.date,record.date_end].filter(Boolean).map(day).join(' – '):t('Уточнить дату','თარიღი დასაზუსტებელია'));
      facts.append(when);
    }
    const sum=document.createElement('b');
    const currency=draft?(record.currency==='USD'?'$':'₾'):record.cur;
    sum.textContent=record.price>0?Number(record.price).toLocaleString(_getLang()==='ge'?'ka-GE':'ru-RU')+' '+currency:
      (carrier?t('По договорённости','შეთანხმებით'):t('Уточнить цену','ფასი დასაზუსტებელია'));
    facts.append(sum);
    return card;
  }
  function _showDraft(draft){
    _draft=draft&&['post_load','post_transport'].includes(draft.intent)?draft:null;
    Q('#aiTemplate')?.remove();
    if(!_draft)return;
    const card=listingCard(draft,draft.intent==='post_transport',true);
    card.id='aiTemplate';
    thread().append(card);latest();
  }
  function _showLoadsInChat(loads,transport){
    loads.slice(0,5).forEach(function(record){
      if(!record || !Number.isSafeInteger(record.id) || record.id<=0)return;
      const card=listingCard(record,transport,false),button=card.querySelector('button');
      button.onclick=async function(){
        if(button.disabled) return;
        var account=_account(), generation=_generation;
        button.disabled=true;
        try {
          var response=await fetch(API+'/api/ai/listing/'+(transport?'transport/':'load/')+record.id, {signal:AbortSignal.timeout(10000)});
          var data=await response.json();
          if(account!==_account() || generation!==_generation) return;
          if(!response.ok || !data || data.id!==record.id || data.error) throw new Error('Listing unavailable');
          if(transport){
            if(data.status!=='active' || data.dates_expired) throw new Error('Listing unavailable');
            if(typeof _transportOffers!=='undefined'){
              _transportOffers=_transportOffers.filter(function(o){return o.id!==data.id;});_transportOffers.push(data);
            }
            window.closeAI();
            if(typeof openTransportRequest==='function') openTransportRequest(data.id);
          }else{
            window.closeAI();
            if(typeof openCargo==='function' && typeof mapServerLoad==='function') openCargo(mapServerLoad(data));
          }
        }catch(error){ if(account===_account() && generation===_generation) _appendMsg('ai',t('Объявление сейчас недоступно. Обновите поиск.','განცხადება ახლა მიუწვდომელია. განაახლეთ ძებნა.')); }
        finally{button.disabled=false;}
      };

      thread().append(card);
    });
    latest();
  }
  // A guest draft stays in memory only after an explicit request to open its form.
  window.resetAISession = function(clearGuestDraft){
    var pending = !clearGuestDraft && !_user() ? _pendingDraft : null;
    window.aiReset(); _pendingDraft=pending;
  };
  function _fill(id, value){ var el=document.getElementById(id); if(el) el.value=value == null ? '' : String(value); }
  function _openDraft(draft){
    window.closeAI();
    if(typeof ensureActionRole==='function'&&!ensureActionRole(draft.intent==='post_transport'?'carrier':'shipper'))return;
    if(draft.intent==='post_transport'){
      if(typeof openPostTransportOffer!=='function') return;
      openPostTransportOffer();
      _fill('ptFrom',draft.from);_fill('ptTo',draft.to);
      var types={bort:'open',auto:'autovoz',evacuator:'lowboy'};
      var typeSelect=document.getElementById('ptTruckType');
      var supported=typeSelect && Array.from(typeSelect.options).some(function(option){return option.value===draft.truck;});
      _fill('ptTruckType',supported?draft.truck:(types[draft.truck]||draft.truck));
      _fill('ptCapacity',draft.capacity_kg||draft.weight_cap);_fill('ptDateFrom',draft.date);
      _fill('ptDateTo',draft.date_end);_fill('ptPrice',draft.currency==='USD'?null:draft.price);_fill('ptNotes',draft.cargo_desc);
    }else{
      if(typeof openPostLoad!=='function') return;
      if(typeof setScope==='function' && typeof scope!=='undefined' && ['local','intl'].includes(draft.scope) && draft.scope!==scope){
        setScope(draft.scope,document.getElementById(draft.scope==='intl'?'sIntl':'sLocal'));
      }
      openPostLoad();
      _fill('pFromAddr',draft.from);_fill('pToAddr',draft.to);_fill('pDesc',draft.cargo_desc);
      _fill('pWeight',draft.weight_cap);_fill('pPrice',draft.currency===(draft.scope==='intl'?'USD':'GEL')?draft.price:null);_fill('pDate',draft.date);_fill('pDate2',draft.date_end);
      if(draft.truck) _fill('pTruck',draft.truck);
      if(draft.from_country) _fill('pFromCountry',draft.from_country);
      if(draft.to_country) _fill('pToCountry',draft.to_country);
      if(typeof addrSelected!=='undefined'){addrSelected.pFrom=null;addrSelected.pTo=null;}
    }
    var formCurrency=draft.intent==='post_transport'?'GEL':(draft.scope==='intl'?'USD':'GEL');
    if(draft.price && draft.currency!==formCurrency && typeof showToastWarn==='function'){
      showToastWarn(_getLang()==='ge'?'ფასი სხვა ვალუტაშია. გამოქვეყნებამდე მიუთითეთ ფასი '+formCurrency+'-ში.':'Цена указана в другой валюте. Перед публикацией укажите ставку в '+formCurrency+'.');
    }
  }
  window.resumeAIDraft = function(){
    if(!_pendingDraft || !_account() || !_user()) return;
    var draft=_pendingDraft;_pendingDraft=null;_openDraft(draft);
  };
  window.aiPostLoad = function(){
    if(!_draft) return;
    if(!_account() || !_user()){
      _pendingDraft=JSON.parse(JSON.stringify(_draft));
      window.closeAI();
      if(typeof openAuth==='function') openAuth('register');
      return;
    }
    _openDraft(_draft);
  };

  // Integrate with the existing page lifecycle without rewriting the shared app.
  var pageReset=window.resetCabinetState;
  if(typeof pageReset==='function') window.resetCabinetState=function(clearDraft){
    window.resetAISession(clearDraft);return pageReset.apply(this,arguments);
  };
  var pageUserState=window.showUserState;
  if(typeof pageUserState==='function') window.showUserState=function(){
    var result=pageUserState.apply(this,arguments);window.resumeAIDraft();return result;
  };
  var pageScope=window.setScope;
  if(typeof pageScope==='function') window.setScope=function(next){
    if(typeof scope!=='undefined' && next!==scope) window.resetAISession(true);
    return pageScope.apply(this,arguments);
  };


  // Inline review only edits the in-memory draft. The marketplace form handles publication.
  let previousFocus=null;
  function hidePop(focus=true){
    const mask=Q('.kmask');
    if(!mask)return;
    mask.remove();
    for(const node of chat.children)node.inert=false;
    if(focus&&previousFocus?.isConnected)previousFocus.focus({preventScroll:true});
    previousFocus=null;
  }
  function showPop(key){
    if(key==='review'&&(!_draft||_aiLoading))return;
    if(key==='tasks'&&_aiLoading)return;
    previousFocus=document.activeElement;
    let label,body;
    const option=(id,icon,title)=>kb(id,ic(icon,20)+title,'kop'+(id==='reset'?' mari-restore':''));
    if(key==='tasks'){
      label=t('Чем помочь?','რით დაგეხმაროთ?');
      body=startActions();
    }else if(key==='more'){
      label=t('Меню чата','ჩატის მენიუ');
      body=option('new','knew',t('Новый диалог','ახალი საუბარი'))+
        (_aiLoading?'':option('tasks','kgrid',t('Все действия','ყველა მოქმედება')))+
        option('reset','kreset',t('Вернуть кнопку Мари на место','მარის ღილაკის დაბრუნება'))+
        option('fold','kline',t('Свернуть чат','ჩატის ჩაკეცვა'));
    }else if(key==='new'){
      label=t('Начать новый диалог?','დავიწყოთ ახალი საუბარი?');
      body=`<p>${t('Текущая переписка и черновик в этом чате будут удалены.','ამ ჩატის მიმოწერა და მონახაზი წაიშლება.')}</p>
        ${kb('cancel',t('Продолжить разговор','საუბრის გაგრძელება'),'ksecondary')}
        ${kb('clean',t('Начать заново','თავიდან დაწყება'),'kprimary')}`;
    }else if(key==='review'){
      label=t('Проверка черновика','მონახაზის შემოწმება');
      body=editorMarkup();
    }else return;
    for(const node of chat.children)node.inert=true;
    chat.insertAdjacentHTML('beforeend',`<div class="kmask"><div class="kmenu" role="dialog" aria-modal="true" aria-label="${label}"><h3 tabindex="-1">${label}${btnI('cancel','close',t('Закрыть','დახურვა'))}</h3>${body}</div></div>`);
    if(key==='review')fillEditor();
    Q('.kmenu h3').focus({preventScroll:true});
  }
  function editorMarkup(){
    const carrier=_draft.intent==='post_transport';
    const field=(name,label,attrs='')=>`<label>${label}<input name="${name}" ${attrs}></label>`;
    const date=field('day',t('Дата','თარიღი'),'type="date"');
    const price=field('price',t('Цена, ','ფასი, ')+(_draft.currency==='USD'?'$':'₾'),'type="number" min="0" step="any"');
    const weight=field('weight',carrier?t('Тоннаж, т','ტვირთამწეობა, ტ'):t('Вес, т','წონა, ტ'),'type="number" inputmode="decimal" min="0.001" step="0.001" max="100"');
    const truck=`<label>${t('Кузов','ძარა')}<select name="body"><option value="">${t('Выберите','აირჩიეთ')}</option></select></label>`;
    return `<form id="kedit"><div class="kcols">${field('from',t('Откуда','საიდან'),'maxlength="100"')}${field('to',t('Куда','სად'),'maxlength="100"')}</div>
      ${carrier?'':field('cargo',t('Груз','ტვირთი'),'maxlength="500"')}
      <div class="kcols">${weight}${truck}</div>
      <div class="kcols">${date}${_draft.date_end?field('end',t('По','ჩათვლით'),'type="date"'):price}</div>
      ${_draft.date_end?price:''}
      <p class="knotice">${t('Публикация только после подтверждения в форме объявления.','განცხადება მხოლოდ ფორმაში დადასტურების შემდეგ გამოქვეყნდება.')}</p>
      <button type="submit" class="kprimary">${ic('check',19)}${t('Сохранить черновик','მონახაზის შენახვა')}</button>
      <button type="submit" id="aiPostBtn" class="ksecondary">${_account()&&_user()?t('Перейти к объявлению','განცხადებაზე გადასვლა'):t('Войти и продолжить','შესვლა და გაგრძელება')}${ic('arrow',18)}</button>
    </form>`;
  }
  function fillEditor(){
    const f=Q('#kedit').elements,d=_draft,carrier=d.intent==='post_transport';
    const source=document.getElementById(carrier?'ptTruckType':'pTruck');
    for(const opt of source.options)if(opt.value&&!opt.hasAttribute('data-transport-legacy'))f.body.add(new Option(opt.textContent,opt.value));
    const kg=carrier?(d.capacity_kg||d.weight_cap):d.weight_cap;
    f.from.value=d.from?_city(d.from):'';f.to.value=d.to?_city(d.to):'';
    if(f.cargo)f.cargo.value=d.cargo_desc||'';
    f.weight.value=kg?kg/1000:'';
    f.body.value=d.truck||'';
    f.day.value=d.date||'';
    if(f.end){f.end.value=d.date_end;f.end.min=f.day.value;f.day.onchange=()=>{f.end.min=f.day.value;};}
    f.price.value=d.price??'';
  }
  chat.addEventListener('submit',e=>{
    if(e.target.id!=='kedit')return;
    e.preventDefault();e.stopPropagation();
    if(!_draft||_aiLoading)return;
    const f=e.target.elements,carrier=_draft.intent==='post_transport',d={..._draft};
    for(const side of ['from','to']){
      const city=f[side].value.trim();
      if(city!==(_draft[side]?_city(_draft[side]):''))d[side]=city;
    }
    if(f.cargo)d.cargo_desc=f.cargo.value.trim();
    const kg=f.weight.value?Math.round(Number(f.weight.value)*1000):null;
    if(carrier){d.capacity_kg=kg;delete d.weight_cap;}
    else d.weight_cap=kg;
    d.truck=f.body.value||null;d.date=f.day.value||null;
    d.date_end=f.end?.value||null;d.price=f.price.value?Number(f.price.value):null;
    _aiState=d;_pendingDraft=null;
    hidePop(false);_showDraft(d);
    if(e.submitter?.id==='aiPostBtn')window.aiPostLoad();
    else Q('[data-k=review]').focus({preventScroll:true});
  });

  let recognition=null;
  function stopVoice(){
    const rec=recognition;
    recognition=null;
    if(rec)rec.abort();
    Q('.ai-mic')?.setAttribute('aria-pressed','false');
  }
  window.aiStartVoice=function(){
    if(recognition)return stopVoice();
    if(_aiLoading||!_aiOpen)return;
    const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!SR){
      _appendMsg('ai',t('Этот браузер не поддерживает голосовой ввод. Напишите сообщение.','ბრაუზერს ხმოვანი შეყვანის მხარდაჭერა არ აქვს. მომწერეთ ტექსტი.'));
      return;
    }
    const rec=recognition=new SR();
    rec.lang=t('ru-RU','ka-GE');
    rec.interimResults=false;
    Q('.ai-mic').setAttribute('aria-pressed','true');
    rec.onresult=e=>{
      if(recognition!==rec)return;
      const input=Q('#aiInput');
      input.value=[input.value,e.results[0][0].transcript].filter(Boolean).join(' ');
      fitInput();input.focus({preventScroll:true});
    };
    rec.onend=()=>{
      if(recognition!==rec)return;
      recognition=null;Q('.ai-mic').setAttribute('aria-pressed','false');
    };
    rec.onerror=()=>{
      if(recognition!==rec)return;
      rec.onend();
      _appendMsg('ai',t('Не удалось распознать речь. Проверьте доступ к микрофону.','ხმა ვერ ამოვიცანი. შეამოწმეთ მიკროფონზე წვდომა.'));
    };
    try{rec.start();}catch{rec.onerror();}
  };
  function fitChat(){
    if(!_aiOpen)return;
    const v=window.visualViewport;
    chat.setAttribute('aria-modal',String(mobile()));
    chat.style.setProperty('--visual',(v?.height||innerHeight)+'px');
    chat.style.setProperty('--kviewtop',(v?.offsetTop||0)+'px');
    if(mobile()&&document.activeElement===Q('#aiInput')&&Q('.kthread'))latest();
  }
  chat.addEventListener('input',e=>{if(e.target.id==='aiInput')fitInput();});
  chat.addEventListener('click',e=>{
    const button=e.target.closest('[data-k]'),key=button?.dataset.k;
    if(!key){if(e.target.classList.contains('kmask'))hidePop();return;}
    if(Q('.kmask'))hidePop();
    if(key==='fold')return window.closeAI();
    if(key==='clean')return window.aiReset();
    if(key==='reset')return restoreButton();
    if(key==='size'){
      chat.classList.toggle('kwide');
      Q('.khead').outerHTML=heading();
      Q('[data-k=size]').focus({preventScroll:true});
      fitInput();return;
    }
    if(key==='send')return window.aiSend();
    if(key==='voice')return window.aiStartVoice();
    if(key==='example'){
      const input=Q('#aiInput');
      if(!input.value.trim())input.value=t('Нужен груз в Батуми','ბათუმში ტვირთი მჭირდება');
      fitInput();input.focus({preventScroll:true});return;
    }
    if(taskList().some(task=>task[0]===key))return chooseTask(key);
    showPop(key);
  });
  chat.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&e.target.id==='aiInput'&&!e.shiftKey&&!e.isComposing&&!mobile()){
      e.preventDefault();window.aiSend();
    }
    if(e.key==='Tab'&&(Q('.kmask')||mobile())){
      const nodes=[...chat.querySelectorAll('button:not(:disabled),select,input,textarea:not(:disabled)')].filter(i=>i.offsetWidth&&!i.closest('[inert]'));
      if(!nodes.includes(document.activeElement)||document.activeElement===(e.shiftKey?nodes[0]:nodes.at(-1))){
        e.preventDefault();(e.shiftKey?nodes.at(-1):nodes[0])?.focus();
      }
    }
  });
  document.addEventListener('keydown',e=>{
    if(_aiOpen&&e.key==='Escape'&&!e.isComposing&&(chat.contains(e.target)||!document.querySelector('.overlay.on,dialog[open]'))){
      e.preventDefault();
      if(Q('.kmask'))hidePop();else window.closeAI();
    }
  });
  document.addEventListener('pointerdown',e=>{
    if(!_aiOpen||chat.contains(e.target)||fab.contains(e.target))return;
    if(innerWidth<1230||chat.classList.contains('kwide'))window.closeAI();
  });
  // Keep standard marketplace dialogs and private conversations unobstructed.
  const watch=new MutationObserver(()=>{
    if(_aiOpen&&(document.body.classList.contains('platform-chat-active')||document.querySelector('.overlay.on,dialog[open]')))window.closeAI();
  });
  watch.observe(document.body,{attributes:true,attributeFilter:['class']});
  document.querySelectorAll('.overlay,dialog').forEach(el=>watch.observe(el,{attributes:true,attributeFilter:['class','open']}));
  window.addEventListener('resize',fitChat);
  renderStart();
  const nav = document.querySelector('.bnav');
  let drag = null, custom = null, suppress = false;
  function place(x,y){
    const bar = nav && nav.getBoundingClientRect();
    const limit = bar && bar.height ? bar.top : innerHeight;
    fab.style.left = Math.max(10,Math.min(innerWidth - fab.offsetWidth - 10,x)) + 'px';
    fab.style.top = Math.max(10,Math.min(limit - fab.offsetHeight - 10,y)) + 'px';
  }
  function restoreButton(){
    document.body.classList.remove('mari-dragged');
    custom = null;
    fab.style.left = fab.style.top = '';
    window.closeAI();
    fab.focus({preventScroll:true});
  }
  fab.addEventListener('pointerdown',e=>{
    if(!e.isPrimary || e.button!==0) return;
    suppress = false;
    const box = fab.getBoundingClientRect();
    drag = {id:e.pointerId,x:e.clientX,y:e.clientY,dx:e.clientX-box.left,dy:e.clientY-box.top,moved:false};
    fab.setPointerCapture(e.pointerId);
  });
  fab.addEventListener('pointermove',e=>{
    if(!drag || e.pointerId!==drag.id) return;
    if(!drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<=5) return;
    drag.moved = true;
    document.body.classList.add('mari-dragged');
    place(e.clientX-drag.dx,e.clientY-drag.dy);
  });
  function endDrag(e){
    if(!drag || e.pointerId!==drag.id) return;
    suppress = drag.moved || e.pointerType==='touch';
    if(drag.moved) custom = [fab.offsetLeft,fab.offsetTop];
    else if(e.type==='pointerup' && e.pointerType==='touch') window.toggleAI();
    drag = null;
  }
  fab.addEventListener('pointerup',endDrag);
  fab.addEventListener('pointercancel',endDrag);
  fab.addEventListener('lostpointercapture',endDrag);
  fab.addEventListener('touchend',e=>{if(e.cancelable)e.preventDefault();},{passive:false});
  fab.removeAttribute('onclick');
  fab.addEventListener('click',e=>{
    if(!suppress || !e.detail) window.toggleAI();
  });
  window.addEventListener('resize',()=>{if(custom)place(...custom);});
  if(window.visualViewport){
    window.visualViewport.addEventListener('resize',fitChat);
    window.visualViewport.addEventListener('scroll',fitChat);
  }
})();
