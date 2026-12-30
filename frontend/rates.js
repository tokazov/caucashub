// Current public listings only. Keep the rates view independent of market filters and private caches.
(function () {
'use strict';
const Q=s=>document.querySelector(s);
const home=Q('#rateView'),modal=Q('#ratesDialog'),section=Q('#sec-rates'),scopeButton=Q('#sIntl');
if(!home||!modal||!section||!scopeButton)return;
const nav=Q('.market-nav');
const title=document.createElement('h1'),post=document.createElement('button');
title.className='rNavTitle';
post.type='button';
post.className='rNavPost';
post.addEventListener('click',()=>openPostLoad());
nav.append(title,post);

let language='',activeScope='',offers=true,by={},selected=null,order='normal';
let groups=[],currentRows=[],checkedAt=0,request=null,status='loading',dialogMode='';
const t=(ru,ka)=>language==='ka'?ka:ru;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button=(act,title,cls='',aria='')=>`<button type="button" class="${cls}" data-a="${act}" ${aria?'aria-label="'+esc(aria)+'"':''}>${title}</button>`;
const active=(v,b)=>v===b?' on':'';
const paths={
 cube:'M3 7 12 2l9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5v4',
 truck:'M2 17V5h12v12H7m7-9h4l4 5v4h-2M2 17h1m11 0h2M7 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0m13 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 plus:'M12 5v14M5 12h14',add:'M8 2.5h8q5.5 0 5.5 5.5v8q0 5.5-5.5 5.5H8q-5.5 0-5.5-5.5V8q0-5.5 5.5-5.5M7.5 12h9M12 7.5v9',
 next:'m9 6 6 6-6 6',down:'m6 9 6 6 6-6',arrow:'M2 12h19m-6-6 6 6-6 6',up:'M12 21V3m-7 7 7-7 7 7',close:'M6 6l12 12M6 18 18 6',
 search:'M17.7 10.5a7.3 7.3 0 1 1-14.6 0 7.3 7.3 0 1 1 14.6 0M16 16l5 5',filters:'M3 7h3m5 0h10M3 17h9m5 0h4M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m6 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
 swap:'M2 8h18l-4-4m6 12H4l4 4',pin:'M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0m-5 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 route:'M8 6.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m13 11a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M8 6.5h10q5 0 2.5 4Q20 12 17 12H6q-3 0-3 3t3 2.5h10',
 sort:'M7 20V4L3 8m14-4v16l4-4M3 8l4-4 4 4m2 8 4 4 4-4',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
 doc:'M5 2h10l4 4v16H5zM14 2v5h5M9 11h6m-6 4h6',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.1',
};
function ic(k,n=19){return `<svg aria-hidden="true" width="${n}" height="${n}" viewBox="0 0 24 24" fill="${k==='star'?'currentColor':'none'}" stroke="currentColor" stroke-width="${k==='more'?3.5:1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg>`}

paths.weight='M6 9h12l3 12H3L6 9Zm9-3a3 3 0 1 1-6 0 3 3 0 1 1 6 0';
paths.prev='m15 6-6 6 6 6';
const opts=(items,value)=>items.map(([k,v])=>`<option value="${esc(k)}" ${String(value)===String(k)?'selected':''}>${esc(v)}</option>`).join('');
const road='<img src="rates-road.svg" alt="" width="530" height="138">';
const cash=v=>new Intl.NumberFormat(t('ru-RU','ka-GE'),{maximumFractionDigits:3}).format(v);
const moneyR=(v,unit)=>cash(v)+' '+unit;
const tons=n=>cash(Number(n)/1000)+t(' т',' ტ');
const nameType=k=>k==='ref'?t('Рефрижератор','რეფრიჟერატორი'):k==='container'?t('Контейнеровоз','კონტეინერმზიდი'):getTypeLabel(k);
const mini=k=>({tent:'tent',ref:'cold',gazel:'van',container:'container',termos:'cold',reftent:'cold',megatent:'tent'})[k]||'truck';
const specR=r=>esc(nameType(r.c))+' · '+tons(r.w);
const fmt=(n,one,two,many)=>n+' '+(n%100>=11&&n%100<=14?many:n%10===1?one:n%10>=2&&n%10<=4?two:many);
const count=n=>t(fmt(n,'объявление','объявления','объявлений'),n+' განცხადება');
const caption=r=>esc(r.from)+' <span class="ra">→</span> '+esc(r.to);
const infoTitle=()=>t('Как считаем ставки','როგორ ვითვლით ტარიფებს');
const isFiltered=()=>Object.values(by).some(Boolean);
const dateTime=()=>new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Tbilisi',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(checkedAt);
const rateData=()=>groups.map((g,i)=>({...g,i,a:g.fromKey,b:g.toKey,c:g.type,w:g.kg,from:g.from[language],to:g.to[language]}));
function cities(){
 const result=new Map(rateData().flatMap(r=>[[r.a,r.from],[r.b,r.to]]));
 // Keep the city selector usable even when no routes have three comparable listings yet.
 if(typeof CITIES!=='undefined'){
  const seen=new Set(result.values());
  CITIES.forEach((c,i)=>{
   if(c.name.startsWith('край ')||(activeScope==='local'&&/\p{Regional_Indicator}/u.test(c.region)))return;
   const label=t(c.name,c.nameGe||c.name);
   if(!seen.has(label))result.set('catalog-'+i,label);
   seen.add(label);
  });
 }
 return result;
}
const sortText=(a,b)=>a[1].localeCompare(b[1],language);
function selectR(key,icon,label,items){
 const value=items.find(i=>String(i[0])===by[key])||items[0];
 return `<label class="rselect ${key}">${icon==='start'?'<i class="rstart"></i>':ic(icon,18)}<small>${label}</small><span>${esc(value[1])}</span><select aria-label="${label}" name="${key}">${opts(items,value[0])}</select>${key==='a'||key==='b'?'':ic('down',16)}</label>`;
}
function filterR(){
 const towns=[['',t('Любой город','ნებისმიერი')],...[...cities()].sort(sortText)];
 const origin=selectR('a','start',t('Откуда','საიდან'),towns);
 const dest=selectR('b','pin',t('Куда','სად'),towns);
 const any=['',t('Любой','ყველა')];
 const types=[...new Set([...groups.map(g=>g.type),'tent','ref','reftent','megatent','bort','termos','gazel','container','auto','evacuator','cistern','grain','dump','other'])].map(v=>[v,nameType(v)]).sort(sortText);
 const weights=[...new Set([...groups.map(g=>g.kg),1000,1500,2000,3500,5000,10000,20000])].sort((a,b)=>a-b).map(w=>[w,tons(w)]);
 const body=selectR('c','truck',t('Тип кузова','ძარის ტიპი'),[any,...types]);
 const weight=selectR('w','weight',t('Тоннаж','წონა'),[any,...weights]);
 return `<div class="rate-pair">${origin}${button('rSwap',ic('swap',19),'reverse',t('Поменять местами','ადგილების შეცვლა'))}${dest}</div>${body}${weight}`;
}
function ratePage(){
 const city=cities();
 let filterName=by.a||by.b?(city.get(by.a)||t('Откуда','საიდან'))+' → '+(city.get(by.b)||t('Куда','სად')):t('Все направления','ყველა მიმართულება');
 if(by.c||by.w)filterName=[by.a||by.b?filterName:'',by.c?nameType(by.c):'',by.w?tons(by.w):''].filter(Boolean).join(' · ');
 const tools=`<div class="rbar"><div class="rsource" role="group" aria-label="${t('Источник цены','ფასის წყარო')}">${button('prices',ic('truck',18)+t('Перевозчики','გადამზიდავები'),active(offers,true))}${button('budgets',ic('cube',18)+t('Грузовладельцы','ტვირთმფლობელები'),active(offers,false))}</div>
 <div class="rOrigin">${!groups.length?'':ic('doc',15)+t('Источник · объявления CaucasHub','წყარო · CaucasHub-ის განცხადებები')}</div>
 ${button('rHelp',ic('info',17)+infoTitle(),'rHow')}</div>`;
 const intro=`<section class="headline"><h1>${t('Ставки на перевозку','გადაზიდვის ტარიფები')}</h1>${button('rHelp',ic('info',20),'rInfo',infoTitle())}</section>
 <form id="rSearch">${filterR()}<button type="submit" class="gold">${ic('search',20)}${t('Показать ставки','ტარიფების ნახვა')}</button></form>
 <div class="rshort">${button('rFilter',ic('route',19)+'<span>'+esc(filterName)+'</span>'+ic('down',17),'rwhere')}${button('rFilter',ic('filters',21)+(isFiltered()?'<i></i>':''),'rwhat',t('Фильтры','ფილტრები'))}</div>`;
 const data=rateData().filter(r=>Object.keys(by).every(k=>!by[k]||String(r[k])===by[k]));
 if(order!=='normal') data.sort((a,b)=>a.currency.localeCompare(b.currency)||(order==='cheap'?a.min-b.min:b.min-a.min));
 currentRows=data;
 if(!data.some(r=>r.i===selected))selected=data[0]?.i??0;
 const focused=data.find(r=>r.i===selected);
 const result=`<div class="rrlabels">${isFiltered()?button('rClear',t('Сбросить','გასუფთავება')+ic('close',15),'rclear'):t('Направление','მიმართულება')}<span>${t('Объявлений','რაოდენობა')}</span><label>${t('За рейс','რეისზე')}${ic('sort',15)}<select id="rSort" aria-label="${t('Сортировать по цене','ფასით დალაგება')}">${opts([['normal',t('По умолчанию','სტანდარტული')],['cheap',t('Сначала дешевле','ჯერ იაფი')],['expensive',t('Сначала дороже','ჯერ ძვირი')]],order)}</select></label></div>`;
 const content=!groups.length||!focused?emptyR():`<section class="rboard"><div class="rlist">
 <div class="rMobileLabel"><h2>${(isFiltered()?t('Результаты','შედეგები'):t('Все направления','ყველა მიმართულება'))}</h2>${isFiltered()?button('rClear',t('Сбросить','გასუფთავება')+ic('close',15),'rclear'):''}</div>
 <div class="rtable">${result}${data.map(r=>`<button class="rrow" type="button" aria-pressed="${selected===r.i}" data-a="route-${r.i}">
 <span class="rname"><img alt="" src="listing-icons/${mini(r.c)}.svg"><span><b>${caption(r)}</b><small>${specR(r)}<em> · ${t(fmt(r.n,'цена','цены','цен'),r.n+' ფასი')}</em></small></span></span>
 <span class="rn">${r.n}</span><span class="rnum">${r.min===r.max?'':cash(r.min)+'–'}${moneyR(r.max,r.currency)}</span>${ic('next',17)}</button>`).join('')}</div></div>
 ${focusR(focused,data.length)}</section>`;
 return intro+tools+content;
}
function focusR(r,n){
 const pct=p=>r.min===r.max?50:(p-r.min)*100/(r.max-r.min),at=p=>'style="--x:'+pct(p)+'%"';
 return `<aside class="rfocus" aria-live="polite"><div class="scenery">${road}</div>
 <div class="rbody"><div class="rtitle"><h2>${caption(r)}</h2>${n>1?'<div class="rsteps">'+button('rPrev',ic('prev',17),'',t('Предыдущий маршрут','წინა მიმართულება'))+button('rNext',ic('next',17),'',t('Следующий маршрут','შემდეგი მიმართულება'))+'</div>':''}</div>
 <div class="rsub">${specR(r)} <span>·</span> ${count(r.n)}</div>
 <div class="rcost"><span>${offers?t('Медианная цена','მედიანური ფასი'):t('Медианный бюджет','მედიანური ბიუჯეტი')} ${button('rHelp',ic('info',15),'',infoTitle())}</span>
 <div><strong>${moneyR(r.med,r.currency)}</strong> ${t('за рейс','რეისზე')}</div></div>
 <div class="ri"><div class="rscale">${[...new Set(r.prices.concat(r.med))].map(p=>`<i class="${p===r.med?'hot':''}" ${at(p)} title="${moneyR(p,r.currency)}"></i>`).join('')}</div>
 <div class="rlimits"><span>${moneyR(r.min,r.currency)}</span>${r.min!==r.max?'<span>'+moneyR(r.max,r.currency)+'</span>':''}</div></div>
 ${button('rDetail',(offers?t('Смотреть предложения','შეთავაზებების ნახვა'):t('Смотреть грузы','ტვირთების ნახვა'))+ic('arrow',18),'gold rsee')}
 <p class="rnote">${offers?t('Цены перевозчиков','გადამზიდავების ფასები'):t('Бюджеты заказчиков','დამკვეთების ბიუჯეტები')}<span>${' · '+dateTime()}</span></p></div></aside>`;
}
function emptyR(){
 if(status==='loading')return `<div class="rblank" role="status"><section>${t('Проверяем объявления…','ვამოწმებთ განცხადებებს…')}</section></div>`;
 if(status==='error')return `<div class="rblank" role="status"><section><h2>${t('Не удалось загрузить ставки','ტარიფები ვერ ჩაიტვირთა')}</h2><p>${t('Проверьте соединение и повторите попытку.','შეამოწმეთ კავშირი და სცადეთ თავიდან.')}</p>${button('retry',t('Повторить','ხელახლა ცდა'),'gold')}</section></div>`;
 const city=cities();
 const name=esc([city.get(by.a),city.get(by.b)].filter(Boolean).join(' → '));
 return `<div class="rblank" role="status"><div class="scenery">${road}</div><section><h2>${name?name+' · ':''}${t('Пока мало данных','მონაცემები ჯერ არ არის საკმარისი')}</h2>
 <p>${t('Покажем диапазон, когда три разных автора укажут цены для одного маршрута, типа кузова и тоннажа в одной валюте.','ფასების დიაპაზონს ვაჩვენებთ, როცა სამი სხვადასხვა ავტორისგან შესადარებელ ფასებს მივიღებთ.')}</p>
 ${isFiltered()?button('rClear',t('Сбросить фильтры','ფილტრების გასუფთავება'),'outline'):''}${offers?button('load',ic('plus',18)+t('Разместить груз','ტვირთის განთავსება'),'green'):button('loads',ic('search',18)+t('Найти груз','ტვირთის ძებნა'),'gold')}</section></div>`;
}
function ratesPopup(k){
 const r=currentRows.find(r=>r.i===selected),x=button('close',ic('close',22),'x',t('Закрыть','დახურვა'));
 let title='',inside='';
 if(k==='rFilter'){
  title=t('Фильтры ставок','ტარიფების ფილტრები');
  inside=`<form id="rMobile"><div class="dbody">${filterR()}</div><div class="dfoot">${button('rClear',t('Сбросить','გასუფთავება'),'outline')}<button class="gold">${t('Показать ставки','ტარიფების ნახვა')}</button></div></form>`;
 }else if(k==='rHelp'){
  title=infoTitle();
  inside=`<div class="dbody rExplain"><p>${t('Сравниваем цены из актуальных объявлений за рейс в одну сторону. Маршрут, тип кузова, тоннаж и валюта должны совпадать.','ვადარებთ აქტიურ განცხადებებში მითითებულ ერთი მიმართულების რეისის ფასებს. მარშრუტი, ძარის ტიპი, ტონაჟი და ვალუტა უნდა ემთხვეოდეს.')}</p>
 <p>${t('Договорные цены и дубли исключаем. От каждого автора учитываем только последнюю цену. Для расчёта нужны цены хотя бы от трёх разных авторов.','შეთანხმებით ფასებს და დუბლიკატებს არ ვითვალისწინებთ. თითოეული ავტორისგან მხოლოდ ბოლო ფასს ვიყენებთ. საჭიროა მინიმუმ სამი სხვადასხვა ავტორის ფასი.')}</p>
 <p>${t('Точки на шкале показывают цены объявлений. Жёлтая отметка показывает медиану. При чётном числе цен это среднее двух центральных значений.','თითოეული წერტილი განცხადების ფასია. ყვითელი ნიშნული მედიანას, ანუ დალაგებული ფასების შუა მნიშვნელობას აჩვენებს. ლუწი რაოდენობის შემთხვევაში მედიანა ორი შუა მნიშვნელობის საშუალოა.')}</p>
 <p>${t('Бюджеты и предложения считаем отдельно. Итоговую цену стороны согласуют между собой.','ბიუჯეტებს და შეთავაზებებს ცალ-ცალკე ვითვლით. საბოლოო ფასზე მხარეები თავად თანხმდებიან.')}</p>
</div>`;
 }else if(k==='rDetail'&&r){
  title=caption(r);
  inside=`<div class="dbody rDeals"><p>${specR(r)} · ${count(r.n)}</p>${r.items.map((v,i)=>
   button('item-'+i,`<span>${offers?t('Предложение','შეთავაზება'):t('Груз','ტვირთი')} №${esc(v.id)}<small>${esc([v.date,v.dateEnd].filter(Boolean).map(d=>d.split('-').reverse().join('.')).join(' – '))}</small></span><strong>${moneyR(v.price,r.currency)}</strong>${ic('next',17)}`,'rItem')
  ).join('')}</div>`;
 }else return;
 dialogMode=k;
 modal.innerHTML=`<div class="sheet"><div class="dhead"><h2 id="ratesDialogTitle">${title}</h2>${x}</div>${inside}</div>`;
 if(!modal.open) modal.showModal();
}
function paint(){
 title.textContent=t('Ставки на перевозку','გადაზიდვის ტარიფები');
 post.innerHTML=ic('plus',18)+t('Разместить груз','ტვირთის განთავსება');
 home.innerHTML=ratePage();
 for(const btn of home.querySelectorAll('.rsource button')) btn.setAttribute('aria-pressed',String(btn.classList.contains('on')));
}
function closePopup(){
 if(modal.open)modal.close();
 dialogMode='';
}
function reset(){
 by={};
 selected=null;
 order='normal';
 closePopup();
}
async function refresh(focusSource){
 request?.abort();
 const pending=request=new AbortController();
 groups=[];
 status='loading';
 checkedAt=0;
 paint();
 if(focusSource)Q('.rsource .on')?.focus({preventScroll:true});
 try{
  const result=await window.CaucasRatesData.fetch({source:offers?'transport':'loads',scope:activeScope,signal:pending.signal});
  if(pending.signal.aborted)return;
  groups=result.groups;
  checkedAt=result.updatedAt;
  status='ready';
 }catch(error){
  if(pending.signal.aborted)return;
  status='error';
 }
 // Reconcile a selection from the fallback catalogue with canonical keys after a refresh.
 if(groups.length){
  for(const k of ['a','b']){
   if(!by[k]?.startsWith('catalog-'))continue;
   const choice=CITIES[Number(by[k].slice(8))];
   const hit=rateData().find(r=>choice&&[choice.name,choice.nameGe].includes(k==='a'?r.from:r.to));
   if(hit)by[k]=hit[k];
  }
 }
 const restore=home.contains(document.activeElement)&&document.activeElement.closest('.rsource');
 paint();
 if(restore)Q('.rsource .on')?.focus({preventScroll:true});
 if(modal.open&&dialogMode==='rFilter')ratesPopup('rFilter');
}
function sync(){
 if(!section.classList.contains('active')){
  if(!activeScope)return;
  request?.abort();
  activeScope='';
  closePopup();
  return;
 }
 const next=scopeButton.classList.contains('active')?'intl':'local';
 const changed=language!==document.documentElement.lang;
 language=document.documentElement.lang==='ka'?'ka':'ru';
 if(next!==activeScope){
  activeScope=next;
  reset();
  refresh();
 }else if(changed){
  paint();
  if(modal.open)ratesPopup(dialogMode);
 }
}
const observer=new MutationObserver(sync);
for(const el of [section,scopeButton])observer.observe(el,{attributes:true,attributeFilter:['class']});
observer.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
document.addEventListener('visibilitychange',()=>{
 if(document.hidden||!activeScope||modal.open||!checkedAt)return;
 const now=Date.now();
 if(now-checkedAt>300000||Math.floor((now+14400000)/86400000)!==Math.floor((checkedAt+14400000)/86400000))refresh();
});
function chooseR(a){
 if(a==='close'){closePopup();return;}
 if(a==='retry'){refresh();return;}
 if(a==='load'){openPostLoad();return;}
 if(a==='loads'){showSection('loads',Q('.nav-tab[aria-controls="sec-loads"]'));window.scrollTo(0,0);return;}
 if(a.startsWith('item-')){
  const row=currentRows.find(r=>r.i===selected);
  const item=row?.items[Number(a.slice(5))];
  if(!item)return;
  closePopup();
  if(offers)openTransportDetails(item.id,Q('#rateView .rsee'),item.raw);
  else openCargo(mapServerLoad(item.raw));
  return;
 }
 if(a==='prices'||a==='budgets'){
  if(offers===(a==='prices'))return;
  offers=a==='prices';
  reset();
  refresh(true);
  return;
 }
 if(['rHelp','rFilter','rDetail'].includes(a)){ratesPopup(a);return;}
 if(a==='rSwap'){
  const f=Q(modal.open?'#rMobile':'#rSearch').elements;
  [f.a.value,f.b.value]=[f.b.value,f.a.value];
  for(const sel of [f.a,f.b])sel.dispatchEvent(new Event('change',{bubbles:true}));
  return;
 }
 const moveTop=a.startsWith('route-');
 if(moveTop)selected=Number(a.slice(6));
 else if(a==='rNext'||a==='rPrev'){
  const n=currentRows.length;
  if(!n)return;
  selected=currentRows[(currentRows.findIndex(r=>r.i===selected)+(a==='rNext'?1:n-1))%n].i;
 }else if(a==='rClear')reset();
 else return;
 paint();
 home.querySelector('[data-a="'+a+'"]')?.focus({preventScroll:true});
 if(moveTop&&innerWidth<=768)Q('.rfocus')?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth',block:'start'});
}
for(const root of [home,modal]){
 root.addEventListener('click',e=>{
  const btn=e.target.closest('button[data-a]');
  if(btn)chooseR(btn.dataset.a);
  else if(e.target===modal)closePopup();
 });
 root.addEventListener('submit',e=>{
  e.preventDefault();
  by=Object.fromEntries(new FormData(e.target));
  closePopup();
  if(!groups.length||Date.now()-checkedAt>300000)refresh();
  else paint();
  window.scrollTo(0,0);
 });
 root.addEventListener('change',e=>{
  const sel=e.target;
  if(sel.closest('.rselect'))sel.previousElementSibling.textContent=sel.selectedOptions[0].textContent;
  if(sel.id==='rSort'){order=sel.value;paint();Q('#rSort').focus({preventScroll:true});}
 });
}
let touchOrigin;
home.addEventListener('touchstart',e=>{touchOrigin=e.touches.length===1&&e.target.closest('.rfocus')&&!e.target.closest('button')?e.touches[0]:null},{passive:true});
home.addEventListener('touchend',e=>{
 if(!touchOrigin||currentRows.length<2||innerWidth>768||!e.changedTouches.length)return;
 const x=e.changedTouches[0].clientX-touchOrigin.clientX,y=e.changedTouches[0].clientY-touchOrigin.clientY;
 touchOrigin=null;
 if(Math.abs(x)>55&&Math.abs(x)>Math.abs(y)*1.7)chooseR(x<0?'rNext':'rPrev');
},{passive:true});

sync();
})();
