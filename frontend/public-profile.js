/* Anonymous public counterpart profiles. Only the public API allowlist is rendered. */
(function(){
 'use strict';
 const node=id=>document.getElementById(id),PAGE_SIZE=10;
 const validId=value=>typeof value==='number'?Number.isSafeInteger(value)&&value>0:typeof value==='string'&&/^[1-9]\d*$/.test(value)&&Number.isSafeInteger(Number(value));
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const ge=()=>typeof lang!=='undefined'&&['ge','ka'].includes(lang);
 const tr=(ru,ka)=>ge()?ka:ru;
 const count=value=>Number.isSafeInteger(value)&&value>=0?value:null;
 let current=null,sequence=0,controller=null,returnFocus=null,oldOverflow='',historyMarker=null,ignorePop=false;
 function link(name,id){return validId(id)?'<button type="button" class="public-profile-link" data-public-profile-id="'+Number(id)+'" title="'+tr('Открыть публичный профиль','საჯარო პროფილის გახსნა')+'">'+escape(name||tr('Участник','მომხმარებელი'))+'</button>':escape(name||'');}
 function role(value){return {carrier:tr('Перевозчик','გადამზიდველი'),shipper:tr('Грузовладелец','ტვირთმფლობელი'),both:tr('Грузовладелец и перевозчик','ტვირთმფლობელი და გადამზიდველი')}[value]||tr('Участник','მომხმარებელი');}
 function city(value){if(!value)return '';return typeof translateCity==='function'?translateCity(String(value)):String(value);}
 function date(value){
  if(typeof value!=='string'||!value)return '—';
  const parsed=new Date(value);
  if(!Number.isFinite(parsed.getTime()))return '—';
  // Some embedded browsers have no ka-GE month names and render “M12”.
  const parts=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'numeric',year:'numeric',timeZone:'Asia/Tbilisi'}).formatToParts(parsed);
  const {day,month,year}=Object.fromEntries(parts.map(item=>[item.type,item.value]));
  const months=tr('янв. февр. мар. апр. мая июн. июл. авг. сент. окт. нояб. дек.','იან. თებ. მარ. აპრ. მაი. ივნ. ივლ. აგვ. სექ. ოქტ. ნოე. დეკ.').split(' ');
  return Number(day)+' '+months[Number(month)-1]+' '+year;
 }
 const drawings={
  "cross": "<path d=\"M5.5 5.5 18.5 18.5M5.5 18.5l13-13\"/>",
  "me": "<circle cx=\"12\" cy=\"7.4\" r=\"4\"/><path d=\"M4.3 20.5c0-4.1 3.3-6.5 7.7-6.5s7.7 2.4 7.7 6.5\"/>",
  "my-transport": "<path d=\"M2 17V5h12v12H8m-4 0H2m12-9h4l4 5v4h-2m-6 0h2m-2-4h8\"/><circle cx=\"6\" cy=\"17\" r=\"2.5\"/><circle cx=\"18\" cy=\"17\" r=\"2.5\"/>",
  "shield": "<path d=\"M12 2q4 3 8 3v6q0 7-8 11-8-4-8-11V5q4 0 8-3Z\"/><path d=\"m8.5 11.5 2.5 2.6 4.6-5\"/>",
  "next": "<path d=\"m9 5.5 6.5 6.5L9 18.5\"/>",
  "back": "<path d=\"m15 5.5-6.5 6.5 6.5 6.5\"/>",
  "info": "<circle cx=\"12\" cy=\"12\" r=\"9.5\"/><path d=\"M12 11v5m0-9v.5\"/>",
  "loads": "<path d=\"M12 2 2.8 7v10l9.2 5 9.2-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5V13\"/>",
  "both": "<path d=\"M2 6h12v12H8m-4 0H2v-4m12-5h4l4 5v4h-2m-6 0h2m-2-4h8\"/><circle cx=\"6\" cy=\"18\" r=\"2.45\"/><circle cx=\"18\" cy=\"18\" r=\"2.45\"/><path d=\"m1.5 4 4-2 4 2v5l-4 2-4-2V4Zm0 0 4 2 4-2m-4 2v5\" fill=\"var(--fill,white)\"/>",
  "down": "<path d=\"m6 9 6 6 6-6\"/>",
  "pin": "<path d=\"M19.6 10c0 5.5-7.6 11.2-7.6 11.2S4.4 15.5 4.4 10a7.6 7.6 0 0 1 15.2 0Z\"/><circle cx=\"12\" cy=\"10\" r=\"2.6\"/>"
};
Object.assign(drawings,{
 route:'<circle cx="5.6" cy="5.5" r="2.65"/><circle cx="18.5" cy="18.5" r="2.65"/><path d="M8.5 5.5H17a3.3 3.3 0 0 1 0 6.6H7a3.2 3.2 0 1 0 0 6.4h8.5"/>',
 sort:'<path d="M6 19V4m-3.5 3.5L6 4l3.5 3.5M17 5v15m-3.5-3.5L17 20l3.5-3.5"/>',
 arrow:'<path d="M6.5 17.5 17 7M7 7h10v10"/>',
 chat:'<path d="M7 18H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-6l-6 4Z"/><path d="M7 8h10M7 13h5"/>'
});
const ic=k=>'<svg class="pp-icon" viewBox="0 0 24 24" aria-hidden="true">'+drawings[k]+'</svg>';
const rosette='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M10 1.9a3.1 3.1 0 0 1 4 0l1.5 1.3 2-.1a3.1 3.1 0 0 1 3.2 3.2l-.1 2 1.3 1.6a3.1 3.1 0 0 1 0 4.1l-1.3 1.5.1 2a3.1 3.1 0 0 1-3.2 3.2l-2-.1-1.5 1.3a3.1 3.1 0 0 1-4 0l-1.6-1.3-2 .1A3.1 3.1 0 0 1 3.3 17.5l.1-2L2 14a3.1 3.1 0 0 1 0-4.1l1.4-1.6-.1-2a3.1 3.1 0 0 1 3.1-3.2l2 .1Z"/><path d="m7.4 12.2 3.1 3.1 6.1-6.4" fill="none" stroke="#fff" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const star=(off=false)=>'<svg aria-hidden="true" class="pp-star'+(off?' pp-off':'')+'" viewBox="0 0 24 24"><path d="M10.7 2.5a1.45 1.45 0 0 1 2.6 0l2.6 5.3 5.8.8c1.2.2 1.7 1.7.8 2.5l-4.2 4.1 1 5.8a1.43 1.43 0 0 1-2.1 1.5L12 19.7l-5.2 2.8A1.43 1.43 0 0 1 4.7 21l1-5.8-4.2-4.1a1.47 1.47 0 0 1 .8-2.5l5.8-.8Z"/></svg>';

 const qs=(sel,root=node('publicProfileDialog'))=>root.querySelector(sel);
 const action=(type,body,label='',extra='')=>'<button type="button" class="pp-'+type+'" data-public-profile-action="'+type+'" '+
   (label?'aria-label="'+escape(label)+'" title="'+escape(label)+'"':'')+' '+extra+'>'+body+'</button>';
 const sr=text=>'<span class="pp-sr">'+escape(text)+'</span>';
 const anonymous=()=>tr('Участник','მომხმარებელი');
 const display=name=>name&&name!=='Участник CaucasHub'?String(name):anonymous();
 const letters=name=>escape(name.trim().split(/\s+/).map(s=>s.match(/[\p{L}\p{N}]/u)?.[0]).filter(Boolean).slice(0,2).join('').toLocaleUpperCase());
 const ratingTitle=()=>tr('Рейтинг','რეიტინგი');
 const verifyTitle=()=>tr('Профиль подтверждён','პროფილი დადასტურებულია');
 const help=()=>'<p class="pp-help">'+ic('shield')+tr('Отзывы оставляют участники завершённых перевозок.','შეფასების დატოვება შეუძლიათ მხოლოდ დასრულებული გადაზიდვის მონაწილეებს.')+'</p>';
 const reviewCount=n=>ge()?n+' შეფასება':n+' '+(n%100>=11&&n%100<=14?'отзывов':n%10===1?'отзыв':n%10>=2&&n%10<=4?'отзыва':'отзывов');
 const scoreText=score=>score.toLocaleString(ge()?'ka-GE':'ru-RU',{minimumFractionDigits:1,maximumFractionDigits:1});
 const stars=score=>'<span class="pp-stars" aria-hidden="true">'+star(true).repeat(5)+'<span class="pp-lit" style="width:'+(score*20)+'%">'+star().repeat(5)+'</span></span>';
 const sorts=()=>({
  newest:tr('Сначала новые','ჯერ ახალი'),
  oldest:tr('Сначала старые','ჯერ ძველი'),
  lowest:tr('Сначала низкие оценки','ჯერ დაბალი ქულები'),
  highest:tr('Сначала высокие оценки','ჯერ მაღალი ქულები')
 });
 const ancestors=[];
 const isMobile=()=>window.innerWidth<820;
 const area=()=>isMobile()?node('publicProfileBody'):qs('.pp-entries');
 let sheetTrigger=null;
 function identity(data){
  const title=display(data.company_name||data.name);
  const badge=data.is_verified===true?'<span class="public-profile-verified">'+action('seal',rosette+sr(verifyTitle()),verifyTitle())+'</span>':'';
  const roleKey=['carrier','shipper','both'].includes(data.role)?data.role:'';
  const icon={carrier:'my-transport',shipper:'loads',both:'both'}[roleKey]||'me';
  return '<section class="pp-who">'+
    '<svg class="pp-vista" viewBox="0 0 510 140" fill="none" aria-hidden="true"><use href="#chFreightScene"/></svg>'+
    '<span aria-hidden="true" class="pp-avatar">'+letters(title)+'</span>'+
    '<div class="pp-identity"><div class="pp-heading"><h3>'+escape(title)+'</h3>'+badge+'</div>'+
    '<p class="pp-meta" data-public-profile-role="'+roleKey+'"><span class="pp-tag">'+ic(icon)+escape(role(roleKey))+'</span>'+
    (data.city?sr(' · ')+'<span class="pp-tag">'+ic('pin')+escape(city(data.city))+'</span>':'')+'</p></div></section>';
 }
 function bars(){
  const n=count(current.profile.review_count);
  if(!n||!current.counts)return '';
  return '<div class="pp-bars">'+[5,4,3,2,1].map(score=>{
   const amount=current.counts[score-1];
   return action('filter','<span>'+score+'</span>'+star()+'<span class="pp-line"><span style="width:'+100*amount/n+'%"></span></span><small>'+amount+'</small>',
     tr('Оценка ','ქულა ')+score+' · '+reviewCount(amount),'data-score="'+score+'" aria-pressed="'+(current.score===score)+'"'+(!amount?' disabled':''));
  }).join('')+'</div>';
 }
 function summary(data){
  const n=count(data.review_count),rating=data.rating,completed=count(data.completed_deals_count);
  const verified=n>0&&data.rating_verified===true&&typeof rating==='number'&&rating>=1&&rating<=5;
  const score=verified?'<strong class="pp-big">'+scoreText(rating)+'</strong>'+stars(rating):
    '<strong class="pp-no-rating">'+tr('Пока без оценок','ჯერ შეუფასებელია')+'</strong>'+sr(tr('Пока нет подтверждённых отзывов','დადასტურებული შეფასებები ჯერ არ არის'));
  const label=tr('Как считается рейтинг','როგორ ითვლება რეიტინგი');
  return '<aside class="pp-summary"><div class="pp-rating">'+
    '<div class="pp-capline"><h3>'+ratingTitle()+'</h3>'+action('rating',ic('info'),label)+'</div>'+
    '<div class="pp-avgline" data-public-profile-rating>'+score+'</div>'+
    '<p class="pp-basis">'+(verified?reviewCount(n):ratingTitle())+ic('next')+'</p></div>'+
    (verified?bars():'')+
    '<div class="pp-totals"><span class="pp-sq">'+ic('route')+'</span><strong data-public-profile-completed>'+(completed===null?'—':completed)+'</strong>'+
    '<span class="pp-triplabel">'+tr('Завершённые перевозки','დასრულებული გადაზიდვები')+'</span></div>'+help()+'</aside>';
 }

 function reviewHtml(review,index){
  const score=Number.isInteger(review.score)&&review.score>=1&&review.score<=5?review.score:null;
  const author=review.author||{},available=author.available===true;
  const name=available?display(author.name):anonymous();
  const linked=available&&validId(author.id);
  const comment=review.public_comment===true&&available&&typeof review.comment==='string'?review.comment.trim():'';
  const start=linked?'<button type="button" class="pp-author" data-public-profile-id="'+Number(author.id)+'" title="'+tr('Открыть публичный профиль','საჯარო პროფილის გახსნა')+'">':'<span class="pp-author">';
  return '<article class="public-profile-review"'+(validId(review.id)?' data-public-review-id="'+Number(review.id)+'"':'')+'>'+
    '<div class="pp-entrytop">'+start+'<span class="pp-smallava pp-c'+index%4+'" aria-hidden="true">'+letters(name)+'</span>'+
    '<span class="pp-author-text"><span class="pp-link">'+escape(name)+(linked?ic('arrow'):'')+'</span>'+
    '<span class="pp-review-score" data-public-review-score="'+(score||'')+'" role="img" aria-label="'+
    (score?tr('Оценка ','შეფასება ')+score+'/5':tr('Оценка недоступна','შეფასება მიუწვდომელია'))+'">'+(score?stars(score):'—')+'</span>'+
    '</span>'+(linked?'</button>':'</span>')+'<time data-public-review-date="'+escape(typeof review.created_at==='string'?review.created_at:'')+'">'+escape(date(review.created_at))+'</time></div>'+
    (comment?'<p class="public-profile-review-comment">'+escape(comment)+'</p>':'<p class="pp-muted">'+tr('Без публичного комментария','საჯარო კომენტარის გარეშე')+'</p>')+'</article>';
 }
 const retry=()=>action('retry',tr('Повторить','ხელახლა ცდა'));
 function reviewsHtml(){
  const {reviews,sort,score,loading,error,hasMore,total}=current;
  const order=sorts();
  const control=total>1?'<div class="pp-control">'+ic('sort')+'<span>'+order[sort]+'</span>'+ic('down')+
   '<select aria-label="'+tr('Порядок отзывов','შეფასებების დალაგება')+'">'+Object.keys(order).map(key=>
    '<option value="'+key+'" '+(key===sort?'selected':'')+'>'+order[key]+'</option>').join('')+'</select></div>':'';
  const filter=score?action('reset',tr('Оценка ','ქულა ')+score+ic('cross'),tr('Показать все отзывы','ყველა შეფასება')):'';
  const empty='<div class="pp-empty"><div class="pp-sq">'+ic('chat')+'</div><strong>'+
   (score?tr('Нет отзывов с такой оценкой','ამ ქულით შეფასებები არ არის'):tr('Отзывов пока нет','შეფასებები ჯერ არ არის'))+
   '</strong>'+(score?'':'<p>'+tr('Здесь появятся оценки участников после первых завершённых перевозок.','პირველი გადაზიდვების დასრულების შემდეგ აქ გამოჩნდება მონაწილეთა შეფასებები.')+'</p>')+'</div>';
  const footer=error?'<p class="public-profile-page-error" role="alert">'+
    (current.retryOffset?tr('Не удалось загрузить следующие отзывы','შემდეგი შეფასებები ვერ ჩაიტვირთა'):tr('Не удалось загрузить отзывы','შეფასებები ვერ ჩაიტვირთა'))+'</p>'+retry():
   loading?'<p class="pp-status" data-public-profile-status="loading" role="status">'+tr('Загружаем отзывы…','შეფასებები იტვირთება…')+'</p>':
   hasMore?action('more',tr('Ещё отзывы','მეტი შეფასება')+ic('down')):'';
  return '<section class="pp-reviews"><div class="pp-listtop"><div class="pp-profile-title"><h3>'+tr('Отзывы','შეფასებები')+
   '</h3>'+(total===null?'':'<span class="pp-num">'+total+'</span>')+'</div>'+control+'</div>'+filter+
   '<div class="pp-entries">'+(reviews.length?reviews.map(reviewHtml).join(''):footer?'':empty)+footer+'</div>'+
   (reviews.length?help():'')+'</section>';
 }
 function render(){
  if(!current)return;
  node('publicProfileTitle').textContent=tr('Публичный профиль','საჯარო პროფილი');
  node('publicProfileClose').setAttribute('aria-label',tr('Закрыть профиль','პროფილის დახურვა'));
  const back=node('publicProfileBack');
  back.hidden=!ancestors.length;
  back.setAttribute('aria-label',tr('К предыдущему профилю','წინა პროფილზე დაბრუნება'));
  const target=node('publicProfileBody'),data=current.profile;
  const previous=area()?.scrollTop||0;
  const trigger=document.activeElement;
  const focus=trigger?.dataset.publicProfileAction;
  const sortFocused=trigger?.matches('.pp-control select');
  if(!data){
   const status=current.error==='notfound'?'notfound':current.error?'unavailable':'loading';
   const message=status==='loading'?tr('Загружаем профиль…','პროფილი იტვირთება…'):
    status==='notfound'?tr('Профиль недоступен','პროფილი მიუწვდომელია'):tr('Не удалось загрузить профиль','პროფილი ვერ ჩაიტვირთა');
   target.innerHTML='<div class="pp-status" data-public-profile-status="'+status+'" '+(status==='loading'?'role="status"':'role="alert"')+'>'+message+
    (status==='unavailable'?retry():'')+'</div>';
   return;
  }
  target.innerHTML=identity(data)+'<div class="pp-body">'+summary(data)+reviewsHtml()+'</div>';
  if(area())area().scrollTop=previous;
  if(sortFocused)qs('select')?.focus({preventScroll:true});
  else if(focus&&target.contains(trigger)===false&&/^(filter|reset|more|retry|rating|seal)$/.test(focus)){
   const next=focus==='filter'?qs('[data-score="'+Number(trigger.dataset.score)+'"]'):qs('[data-public-profile-action="'+focus+'"]');
   (next||qs('.pp-control select')||node('publicProfileClose')).focus({preventScroll:true});
  }
 }
 function dismissSheet(refocus=true){
  if(!sheetTrigger)return;
  qs('.pp-modalbg')?.remove();
  node('publicProfileBody').inert=false;
  qs('.public-profile-header').inert=false;
  if(refocus)sheetTrigger.focus({preventScroll:true});
  sheetTrigger=null;
 }
 function showSheet(trigger,seal){
  sheetTrigger=trigger;
  const title=seal?verifyTitle():tr('Как считается рейтинг','როგორ ითვლება რეიტინგი');
  const content=seal?tr('Профиль подтверждён администрацией CaucasHub.','პროფილი დადასტურებულია CaucasHub-ის ადმინისტრაციის მიერ.'):
   tr('Рейтинг — средняя оценка по завершённым перевозкам. Учитываются и оценки без текста.','რეიტინგი დასრულებული გადაზიდვების შეფასებების საშუალო ქულაა. ითვლება შეფასებებიც, რომლებსაც კომენტარი არ ახლავს.');
  const rows=seal?'':bars();
  node('publicProfileBody').inert=true;
  qs('.public-profile-header').inert=true;
  node('publicProfileDialog').insertAdjacentHTML('beforeend','<div class="pp-modalbg"><section class="pp-sheet" role="dialog" aria-modal="true" aria-label="'+title+'">'+
    '<div class="pp-sheet-head"><h3>'+title+'</h3>'+action('dismiss',ic('cross'),tr('Закрыть','დახურვა'))+'</div><p>'+content+'</p>'+rows+
    (rows?action('all',tr('Все отзывы','ყველა შეფასება')):action('done',tr('Понятно','გასაგებია')))+'</section></div>');
  qs('.pp-dismiss').focus({preventScroll:true});
 }
 async function loadPage(offset){
  const owner=current;if(!owner||owner.loading)return;
  owner.loading=true;owner.error=null;owner.retryOffset=offset;render();
  const initialSize=isMobile()?2:3;
  const limit=owner.restore?Math.min(Math.max(owner.restore.offset,initialSize),50):offset?PAGE_SIZE:initialSize;
  const query='?offset='+offset+'&limit='+limit+(owner.score?'&score='+owner.score:'')+(owner.sort==='newest'?'':'&sort='+owner.sort);
  const ticket=++sequence,abort=new AbortController();controller?.abort();controller=abort;
  const timer=setTimeout(()=>abort.abort(),8000);
  try{
   const base=typeof API_BASE!=='undefined'?API_BASE:'';
   const response=await fetch(base+'/api/users/'+owner.id+'/profile'+query,{method:'GET',credentials:'omit',headers:{Accept:'application/json'},signal:abort.signal});
   if(current!==owner||sequence!==ticket)return;
   if(!response.ok)throw Object.assign(Error('Public profile unavailable'),{status:response.status});
   const data=await response.json();
   if(current!==owner||sequence!==ticket)return;
   if(!data||!data.profile||Number(data.profile.id)!==owner.id||!Array.isArray(data.reviews)||count(data.offset)!==offset||count(data.total)===null||typeof data.has_more!=='boolean')throw Error('Invalid public profile');
   owner.profile=data.profile;
   owner.total=data.total;
   const counts=data.score_counts;
   owner.counts=Array.isArray(counts)&&counts.length===5&&counts.every(n=>count(n)!==null)&&
     counts.reduce((a,b)=>a+b,0)===data.profile.review_count?counts:null;
   const seen=new Set(offset?owner.reviews.map(review=>review.id):[]),rows=data.reviews.filter(review=>review&&typeof review==='object'&&!seen.has(review.id)&&seen.add(review.id));
   owner.reviews=offset?owner.reviews.concat(rows):rows;owner.offset=offset+data.reviews.length;owner.hasMore=data.has_more&&data.reviews.length>0;owner.loading=false;owner.error=null;
   render();
   if(owner.restore){
    const {top,reviewId}=owner.restore;
    owner.restore=null;
    if(area())area().scrollTop=top;
    qs('[data-public-review-id="'+reviewId+'"] button')?.focus({preventScroll:true});
   }else if(offset>0){
    const next=qs('.pp-entries')?.children[offset];
    if(next){
     next.setAttribute('tabindex','-1');
     next.focus({preventScroll:true});
     next.scrollIntoView?.({block:'nearest'});
    }
   }else if(owner.focus){
    const dest=owner.focus==='sort'?qs('.pp-control select'):qs('.pp-reset');
    (dest||qs('.pp-rating button')).focus({preventScroll:true});
    owner.focus=null;
   }
  }catch(error){
   if(current!==owner||sequence!==ticket)return;
   owner.loading=false;owner.error=error.status===404?'notfound':'unavailable';
   if(error.status===404){owner.profile=null;owner.reviews=[];owner.hasMore=false;}
   render();
  }finally{clearTimeout(timer);if(controller===abort)controller=null;}
 }

 function changeView(score,sort,focus){
  dismissSheet();
  if(score===current.score&&sort===current.sort)return;
  const keepTop=isMobile()&&focus==='sort';
  if(!keepTop&&area())area().scrollTop=0;
  // A pending response belongs to the previous filter, even for the same user.
  Object.assign(current,{score,sort,focus,loading:false,reviews:[],hasMore:false,total:null,restore:null});
  loadPage(0);
 }
 function open(userId,trigger,restore=null){
  if(!validId(userId)||!node('publicProfileOverlay'))return false;
  const id=Number(userId),wasOpen=!!current;
  dismissSheet(false);
  controller?.abort();++sequence;
  if(!wasOpen){returnFocus=trigger instanceof Element?trigger:document.activeElement;oldOverflow=document.body.style.overflow;document.body.style.overflow='hidden';historyMarker='public-profile-'+Date.now()+'-'+sequence;
   try{history.pushState({...history.state,caucasPublicProfile:historyMarker},'',location.href);}catch{historyMarker=null;}
  }
  if(!restore&&wasOpen&&trigger instanceof Element&&node('publicProfileBody').contains(trigger)&&current.profile){
   // Keep only navigation state. Refetch the previous profile in case visibility changed.
   if(ancestors.length>=20)ancestors.shift();
   const reviewId=Number(trigger.closest('[data-public-review-id]')?.dataset.publicReviewId);
   ancestors.push({id:current.id,score:current.score,sort:current.sort,top:area()?.scrollTop||0,offset:current.offset,reviewId});
  }else if(!restore)ancestors.length=0;
  current={id,profile:null,reviews:[],offset:0,hasMore:false,loading:false,error:null,retryOffset:0,
    restore,score:restore?.score||0,sort:restore?.sort||'newest',counts:null,total:null};
  node('publicProfileOverlay').hidden=false;
  node('publicProfileBody').scrollTop=0;
  node('publicProfileClose').focus();
  loadPage(0);return true;
 }
 function previous(){
  const state=ancestors.pop();
  if(state)open(state.id,null,state);
 }
 function dismiss(updateHistory){
  if(!current)return;
  ancestors.length=0;dismissSheet(false);
  controller?.abort();controller=null;++sequence;current=null;
  node('publicProfileOverlay').hidden=true;node('publicProfileBody').innerHTML='';document.body.style.overflow=oldOverflow;
  if(returnFocus?.isConnected)returnFocus.focus();returnFocus=null;
  if(updateHistory&&historyMarker&&history.state?.caucasPublicProfile===historyMarker){ignorePop=true;history.back();}
  historyMarker=null;
 }
 function close(){dismiss(true);}
 function refreshLanguage(){
  const label=node('publicProfileSelfLabel');if(label)label.textContent=tr('Мой публичный профиль','ჩემი საჯარო პროფილი');
  document.querySelectorAll('[data-public-profile-id]').forEach(button=>button.title=tr('Открыть публичный профиль','საჯარო პროფილის გახსნა'));
  if(current){dismissSheet();render();}
 }

 function bind(){
  node('publicProfileClose')?.addEventListener('click',close);
  node('publicProfileOverlay')?.addEventListener('click',event=>{
   if(event.target===node('publicProfileOverlay'))close();
   if(event.target.classList.contains('pp-modalbg'))dismissSheet();
  });
  node('publicProfileDialog')?.addEventListener('click',event=>{
   const button=event.target.closest('[data-public-profile-action]');
   if(!button||!current||button.disabled)return;
   const type=button.dataset.publicProfileAction;
   if(type==='more')loadPage(current.offset);
   else if(type==='retry')loadPage(current.retryOffset);
   else if(type==='back')previous();
   else if(type==='seal'||type==='rating')showSheet(button,type==='seal');
   else if(type==='dismiss'||type==='done')dismissSheet();
   else if(type==='filter'){
    const score=Number(button.dataset.score);
    if(Number.isInteger(score)&&score>=1&&score<=5)changeView(score===current.score?0:score,current.sort,'filter');
   }else if(type==='reset'||type==='all')changeView(0,current.sort,'filter');
  });
  node('publicProfileBody')?.addEventListener('change',event=>{
   if(current&&event.target.matches('.pp-control select')&&Object.hasOwn(sorts(),event.target.value))changeView(current.score,event.target.value,'sort');
  });
  refreshLanguage();
 }
 document.addEventListener('click',event=>{const button=event.target.closest?.('[data-public-profile-id]');if(!button||!validId(button.dataset.publicProfileId))return;event.preventDefault();event.stopImmediatePropagation();open(button.dataset.publicProfileId,button);},true);
 document.addEventListener('keydown',event=>{
  if(!current)return;
  if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();if(sheetTrigger)dismissSheet();else close();return;}
  if(event.key!=='Tab')return;

  const parent=qs('.pp-sheet')||node('publicProfileDialog');
  const focusable=[...parent.querySelectorAll('button:not([disabled]),select,[href],[tabindex]:not([tabindex="-1"])')].filter(element=>!element.hidden&&!element.closest('[hidden]'));
  const first=focusable[0],last=focusable.at(-1);
  if(!first)return;
  if(event.shiftKey&&(document.activeElement===first||!parent.contains(document.activeElement))){event.preventDefault();last.focus();}
  else if(!event.shiftKey&&(document.activeElement===last||!parent.contains(document.activeElement))){event.preventDefault();first.focus();}
 },true);
 document.addEventListener('focusin',event=>{
  if(!current)return;
  const panel=qs('.pp-sheet');
  if(panel&&!panel.contains(event.target))qs('.pp-dismiss').focus();
  else if(!node('publicProfileDialog').contains(event.target))node('publicProfileClose').focus();
 });
 window.addEventListener('popstate',event=>{if(ignorePop){ignorePop=false;event.stopImmediatePropagation();return;}if(current){event.stopImmediatePropagation();dismiss(false);}},true);
 window.CaucasPublicProfile=Object.freeze({open,close,refreshLanguage,link});
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
})();
