// Private analytics. The snapshot lives only while this account's dialog is open.
(function () {
'use strict';
const overlay = document.getElementById('analyticsOverlay');
const screen = document.getElementById('chAnalytics');
if (!overlay || !screen) return;
const phone=matchMedia('(max-width: 768px)');
let session=null, model=null, state=null;
const t=(ru,ge)=>lang==='ge'?ge:ru;
const ka=()=>lang==='ge';
const drawings={
 route:'<circle cx="5.6" cy="5.5" r="2.65"/><circle cx="18.5" cy="18.5" r="2.65"/><path d="M8.5 5.5H17a3.3 3.3 0 0 1 0 6.6H7a3.2 3.2 0 1 0 0 6.4h8.5"/>',
 "cross": "<path d=\"M5.5 5.5 18.5 18.5M5.5 18.5l13-13\"/>",
 "my-transport": "<path d=\"M2 17V5h12v12H8m-4 0H2m12-9h4l4 5v4h-2m-6 0h2m-2-4h8\"/><circle cx=\"6\" cy=\"17\" r=\"2.5\"/><circle cx=\"18\" cy=\"17\" r=\"2.5\"/>",
 "shield": "<path d=\"M12 2q4 3 8 3v6q0 7-8 11-8-4-8-11V5q4 0 8-3Z\"/><path d=\"m8.5 11.5 2.5 2.6 4.6-5\"/>",
 "next": "<path d=\"m9 5.5 6.5 6.5L9 18.5\"/>",
 "info": "<circle cx=\"12\" cy=\"12\" r=\"9.5\"/><path d=\"M12 11v5m0-9v.5\"/>",
 "loads": "<path d=\"M12 2 2.8 7v10l9.2 5 9.2-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5V13\"/>",
 "down": "<path d=\"m6 9 6 6 6-6\"/>",
};
const scenery="<svg class=\"vista\" viewBox=\"0 0 510 140\" fill=\"none\" aria-hidden=\"true\">\n<circle cx=\"373\" cy=\"56\" r=\"36\" fill=\"#ffdc85\"/>\n<path d=\"M97 66h64m-38-5h17m130-37h42m-10-5h23m69 14h55m-15-6h59\" stroke=\"#fff\" stroke-width=\"3\" stroke-linecap=\"round\"/>\n<path d=\"m0 119 83-31 32 6 46-36 19 8 25-13 23 6 30-22 37 22 24-10 20 8 19 12 85-26 67 32v65H0\" fill=\"#d7e3f2\"/>\n<path d=\"m117 98 50-21 28-4 49-25 24 4 53 30 15-8 30-14 30-26 18 8 18-17 24 24 12-6 42 26v71H60\" fill=\"#b7cbe0\"/>\n<path d=\"m343 78 33-22 20-22 18 8 18-17 24 24 12-6 42 26-49-15 5-3-17 4-22-19 6 13-5-4-8 10-6-9-7 6-11-12-10 16-1-6z\" fill=\"#f8fcff\"/>\n<path d=\"M-9 134 87 113l61-20 75-47 25 9 53-41 39 43 31 8 21 17 19-15 25-10 29 14 45 17v52H-9Z\" fill=\"#9db6d2\"/>\n<path d=\"m147 94 48-29 28-19 25 9 53-41-22 42-33 17-21 29-38 8z\" fill=\"#c4d6ea\"/>\n<path d=\"m248 55 53-41 39 43 31 8 21 17-37-12-20-4-31-31 5 14-12-8-16 19 11-30-25 21 2-5-22 15-9-4-16 16 5-17-29 11 25-21z\" fill=\"#f8fcff\"/>\n<path d=\"M74 133c35-17 58-4 90-28 21-16 54-9 88-23s57-17 75-12c35 9 75 34 111 6 27-20 48-14 72-17v81H74\" fill=\"#859fbe\"/>\n<path d=\"m39 129 91-13 16-6 32 3 34-8 29 4 64-7 72-12 69 7 42-11 22 1v53H39\" fill=\"#56769a\"/>\n<g fill=\"#385778\"><path transform=\"translate(143 119) scale(0.525)\" d=\"M-10 0l6-12h-4l6-12h-3l5-16 6 16H3l6 12H5L11 0Z\"/><path transform=\"translate(183 119) scale(0.8)\" d=\"M-10 0l6-12h-4l6-12h-3l5-16 6 16H3l6 12H5L11 0Z\"/><path transform=\"translate(170 119) scale(0.475)\" d=\"M-10 0l6-12h-4l6-12h-3l5-16 6 16H3l6 12H5L11 0Z\"/><path transform=\"translate(224 119) scale(0.55)\" d=\"M-10 0l6-12h-4l6-12h-3l5-16 6 16H3l6 12H5L11 0Z\"/><path transform=\"translate(236 119) scale(0.775)\" d=\"M-10 0l6-12h-4l6-12h-3l5-16 6 16H3l6 12H5L11 0Z\"/><path transform=\"translate(209 119) scale(0.4)\" d=\"M-10 0l6-12h-4l6-12h-3l5-16 6 16H3l6 12H5L11 0Z\"/><path transform=\"translate(456 119) scale(0.575)\" d=\"M-10 0l6-12h-4l6-12h-3l5-16 6 16H3l6 12H5L11 0Z\"/><path transform=\"translate(466 119) scale(0.875)\" d=\"M-10 0l6-12h-4l6-12h-3l5-16 6 16H3l6 12H5L11 0Z\"/><path transform=\"translate(480 119) scale(1.225)\" d=\"M-10 0l6-12h-4l6-12h-3l5-16 6 16H3l6 12H5L11 0Z\"/><path transform=\"translate(498 119) scale(0.925)\" d=\"M-10 0l6-12h-4l6-12h-3l5-16 6 16H3l6 12H5L11 0Z\"/><path transform=\"translate(508 119) scale(1.1)\" d=\"M-10 0l6-12h-4l6-12h-3l5-16 6 16H3l6 12H5L11 0Z\"/></g>\n<path d=\"M0 119h510v21H0z\" fill=\"#344361\"/><path d=\"M50 119h460\" stroke=\"#fff\" stroke-width=\"2\"/>\n<path d=\"M73 130h437\" stroke=\"#9cafc6\" stroke-width=\"1.8\" stroke-dasharray=\"25 17\"/>\n<g transform=\"translate(247,54)\">\n<ellipse cx=\"102\" cy=\"65\" rx=\"104\" ry=\"2.2\" fill=\"#23334a\" opacity=\".32\"/>\n<rect x=\"1\" y=\"2\" width=\"135\" height=\"48\" rx=\"2.8\" fill=\"#fafdff\" stroke=\"#33466a\" stroke-width=\"1.8\"/>\n<path d=\"M3 5h130v4H3zm0 37h130v5H3z\" fill=\"#e0e9f2\"/>\n<path d=\"M10 11v29m114-29v29\" stroke=\"#c1d3e3\" stroke-width=\"1.35\"/>\n<path d=\"M52 31h9l6-6-6-6h-9l5.8 6Z\" fill=\"#283c5c\"/>\n<path d=\"M65 31h9l6-6-6-6h-9l6 6Z\" fill=\"#ffbd3d\"/>\n<path d=\"M1 50h176v8H1zm0 8h5v4H1z\" fill=\"#172541\"/>\n<path d=\"M129 56h17V10c0-4 4-5 8-5 11 0 17 4 26 11l11 17v21h-8l-7-6h-15l-6 8z\" fill=\"#ffbc32\" stroke=\"#253551\" stroke-width=\"2\"/>\n<path d=\"M152 18h27l9 16h-36z\" fill=\"#263550\"/>\n<path d=\"M155 20h13v11h-13zm17 0h6l6 11h-12z\" fill=\"#69849c\"/>\n<path d=\"M149 47V15h29m-17 21h-6m11-21v31m-17-5h36\" stroke=\"#996514\" stroke-width=\"1.25\"/>\n<path d=\"M188 39h4v9h-4zm-6 13h12v5h-12z\" fill=\"#263550\"/>\n<path d=\"M185 49h7v3h-7z\" fill=\"white\"/>\n<path d=\"M42 53h49v7H42zm54 0h21v7H96z\" fill=\"#8194a9\"/>\n<path d=\"M3 51h7m16 0h6m61 0h7m20 0h5\" stroke=\"#ffb73a\" stroke-width=\"1.8\"/>\n<circle cx=\"17\" cy=\"57\" r=\"8.5\" fill=\"#182239\"/><circle cx=\"17\" cy=\"57\" r=\"4.6\" fill=\"#e2e7ee\"/><circle cx=\"17\" cy=\"57\" r=\"2.4\" fill=\"#546989\"/><circle cx=\"34\" cy=\"57\" r=\"8.5\" fill=\"#182239\"/><circle cx=\"34\" cy=\"57\" r=\"4.6\" fill=\"#e2e7ee\"/><circle cx=\"34\" cy=\"57\" r=\"2.4\" fill=\"#546989\"/><circle cx=\"122\" cy=\"57\" r=\"8.5\" fill=\"#182239\"/><circle cx=\"122\" cy=\"57\" r=\"4.6\" fill=\"#e2e7ee\"/><circle cx=\"122\" cy=\"57\" r=\"2.4\" fill=\"#546989\"/><circle cx=\"140\" cy=\"57\" r=\"8.5\" fill=\"#182239\"/><circle cx=\"140\" cy=\"57\" r=\"4.6\" fill=\"#e2e7ee\"/><circle cx=\"140\" cy=\"57\" r=\"2.4\" fill=\"#546989\"/><circle cx=\"170\" cy=\"57\" r=\"8.5\" fill=\"#182239\"/><circle cx=\"170\" cy=\"57\" r=\"4.6\" fill=\"#e2e7ee\"/><circle cx=\"170\" cy=\"57\" r=\"2.4\" fill=\"#546989\"/>\n</g>\n</svg>";
const ic=k=>'<svg class="i '+k+'" viewBox="0 0 24 24" aria-hidden="true">'+drawings[k]+'</svg>';

Object.assign(drawings,{
 cal:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4m8-4v4"/>',
 right:'<path d="M3 12h18m-7-7 7 7-7 7"/>',
 star:'<path d="M11 2.2a1.1 1.1 0 0 1 2 0l2.8 5.6 6.1.9a1.1 1.1 0 0 1 .6 1.9l-4.4 4.3 1 6.1a1.1 1.1 0 0 1-1.6 1.1L12 19.2l-5.5 2.9A1.1 1.1 0 0 1 5 21l1-6.1-4.4-4.3a1.1 1.1 0 0 1 .6-1.9l6.1-.9Z"/>',
 wallet:'<path d="M19 8V6a2 2 0 0 0-2.6-2L5 7a3 3 0 0 0-2 3v8a3 3 0 0 0 3 3h13a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2H5"/><path d="M21 12h-5a2.5 2.5 0 1 0 0 5h5Z"/>',
 up:'<path d="m2 17 7-7 4 4 9-9m-6 0h6v6"/>',
 fall:'<path d="m2 6 7 7 4-4 9 9m-6 0h6v-6"/>',

});
const $=(q,p=document)=>p.querySelector(q),all=(q,p=document)=>[...p.querySelectorAll(q)];
const svgLogo='<span class="logomark"><svg viewBox="0 0 24 24" aria-hidden="true"><path stroke="#ffbf35" stroke-linecap="round" stroke-width="3.4" d="M5 19v-4m7 4V9m7 10V4"/></svg></span>';
const mark=()=>t('Моя аналитика','ჩემი ანალიტიკა');

const names=()=>[t('Перевозчик','გადამზიდველი'),t('Заказчик','დამკვეთი')];
// Some mobile browsers return M01...M12 when Georgian ICU data is missing.
const monthsRu=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const monthsKa=['იანვარი','თებერვალი','მარტი','აპრილი','მაისი','ივნისი','ივლისი','აგვისტო','სექტემბერი','ოქტომბერი','ნოემბერი','დეკემბერი'];
function monthName(index,short=false) {
 const [year,m]=model.months[index].split('-');
 const name=t(monthsRu,monthsKa)[Number(m)-1];
 if(short)return !ka()&&['06','07'].includes(m)?name:name.slice(0,3);
 return name+' '+year;
}
const period=()=>state.month<0?t('За всё время','მთელი პერიოდი'):monthName(state.month);
const comparison=i=>t('к '+['январю','февралю','марту','апрелю','маю','июню','июлю','августу','сентябрю','октябрю','ноябрю','декабрю'][Number(model.months[i].slice(-2))-1],'წინა თვესთან შედარებით');
const formatDate=r=>String(r.day).padStart(2,'0')+'.'+model.months[r.month].split('-').reverse().join('.');
function number(n,precision=2){const [v,dec]=Number(n.toFixed(precision)).toString().split('.');return v.replace(/\B(?=(\d{3})+(?!\d))/g,' ')+(dec?(ka()?'.':',')+dec:'')}
function countLabel(n,forms){return n+' '+forms[(n%100>=11&&n%100<=14)?2:(n%10===1?0:(n%10>=2&&n%10<=4?1:2))]}
const trips=n=>ka()?n+' რეისი':countLabel(n,['рейс','рейса','рейсов']);
const unit=()=>state.usd?'$':'₾';
const money=n=>n==null?'—':number(n)+' '+unit();
const city=s=>esc(typeof translateCity==='function'?translateCity(s):s);
const route=i=>'<span class="rname"><span>'+city(model.routes[i][0])+'</span>'+ic('right')+'<span>'+city(model.routes[i][1])+'</span></span>';
const closeBtn=action=>'<button class="round" data-action="'+action+'" aria-label="'+t('Закрыть','დახურვა')+'">'+ic('cross')+'</button>';

function total(rows){
 const priced=rows.filter(row=>row.cents!=null);
 return priced.length || !rows.length ? priced.reduce((sum,r)=>sum+r.cents,0)/100 : null;
}
function stats(){
 const selected=model.rows.filter(r=>r.role===state.role&&r.currency===(state.usd?'USD':'GEL'));
 const hist=model.months.map(()=>[]);
 for(const row of selected) hist[row.month].push(row);
 const month=state.month<0?selected:hist[state.month];
 const priced=month.filter(r=>r.cents!=null).length;
 const groups=new Map();
 for(const row of month) {
  if(!groups.has(row.route)) groups.set(row.route,[]);
  groups.get(row.route).push(row);
 }
 const top=Array.from(groups,([route,rows])=>({route,count:rows.length,sum:total(rows)}))
   .sort((a,b)=>b.count-a.count||b.sum-a.sum);
 const windowRows=hist.slice(state.start,state.start+6);
 const prev=state.month>0?total(hist[state.month-1]):0;
 return {month,amount:total(month),n:month.length,priced,top,prev,
   sums:windowRows.map(total),counts:windowRows.map(rows=>rows.length),any:!!selected.length};
}
function choose(attr,items,icon,label){
 const key=state[attr];
 return '<label class="choose '+attr+'">'+(icon?ic(icon):'')+'<span>'+items.find(x=>x[0]===key)[1]+'</span>'+ic('down')+'<select aria-label="'+label+'" data-what="'+attr+'">'+items.map(([v,s])=>'<option value="'+v+'" '+(v===key?'selected':'')+'>'+s+'</option>').join('')+'</select></label>';
}
function top(){
 const dates=model.months.map((_,i)=>[i,monthName(i)]).reverse().concat([[-1,t('За всё время','მთელი პერიოდი')]]);
 return '<div class="top"><div class="title">'+svgLogo+'<h2 id="analyticsTitle">'+mark()+'</h2></div><div class="an-filters">'+
 choose('role',names().map((s,i)=>[i,s]),state.role?'loads':'my-transport',t('Моя роль','ჩემი როლი'))+
 choose('month',dates,'cal',t('Период','პერიოდი'))+
 choose('usd',[[0,'GEL'],[1,'USD']],'',t('Валюта сделок','გარიგების ვალუტა'))+'</div>'+closeBtn('close')+'</div>';
}
function hero(d){
 let dif=d.prev&&d.amount!=null?(d.amount-d.prev)/d.prev*100:0;
 let change=d.n&&d.prev&&d.amount!=null?'<span class="delta '+(dif<0?'less':dif===0?'same':'')+'">'+(dif?ic(dif>0?'up':'fall'):'')+(dif>0?'+':dif<0?'−':'')+number(Math.abs(dif),1)+'%</span>'+comparison(state.month-1):
 state.month<0?t('За весь период','ყველა თვე'):!d.n?t('Нет завершённых рейсов','რეისები არ დასრულებულა'):t('Нет данных для сравнения','შედარება შეუძლებელია');
 return '<section class="hero">'+scenery+'<button class="hero-label" data-action="basis">'+t('Сумма сделок','გარიგებების ჯამი')+ic('info')+'</button><div class="amount">'+(d.amount==null?'—':number(d.amount))+' <span>'+unit()+'</span></div><div class="change'+(d.prev&&d.n?'':' quiet')+'">'+change+'</div></section>';
}
function metrics(d,mobile){
 const items=[['route',d.n,t('Завершено рейсов','დასრულებული რეისები')],['wallet',d.priced?money(d.amount/d.priced):'—',t('Средняя цена','საშუალო ფასი')],['star',model.rating?number(model.rating.value,1):'—',t('Рейтинг профиля','პროფილის რეიტინგი')]];
 return '<section class="metrics">'+items.map(([i,v,l],k)=>'<button class="metric'+(k===1&&v.length>6?' wide':'')+'" data-action="'+['deals','avg','rating'][k]+'">'+(!mobile?'<span class="tile">'+ic(i)+'</span>':'')+'<div><div class="kval">'+(mobile&&k===0?ic(i):'')+v+(k===2?(mobile?ic(i)+ic('next'):!model.rating?'':'<small>'+reviewLabel()+'</small>'):'')+'</div><span class="kname">'+l+'</span></div>'+(k===2&&!mobile?ic('next'):'')+'</button>').join('')+'</section>';
}
function analytics(d,mobile){
 const metrics=[t('Сумма','თანხა'),t('Рейсы','რეისები')], buttons=metrics.map((m,i)=>'<button data-measure="'+i+'" aria-pressed="'+(i===state.measure)+'">'+m+'</button>').join('');
 const trend='<section class="trend"><div class="line"><h3>'+t('По месяцам','დინამიკა')+'</h3><div class="switch">'+buttons+'</div></div><div class="graph"></div></section>';
 const rows=d.top.slice(0,3).map(r=>'<button class="route" data-action="route" data-index="'+r.route+'"><div class="rinfo">'+route(r.route)+'<span class="amt">'+money(r.sum)+'</span></div><div class="trackline"><span class="track"><b style="--share:'+100*r.count/d.n+'%"></b></span><span class="times">'+trips(r.count)+'</span></div></button>').join('');
 const other='<section class="routes"><div class="line"><h3>'+t('Маршруты','მარშრუტები')+'</h3>'+(d.n?'<button class="linkbtn" data-action="routes">'+t('Все ','ყველა ')+d.top.length+ic('next')+'</button>':'')+'</div>'+
 (rows||'<div class="blank"><p>'+t('За этот месяц нет завершённых перевозок. Выберите другой месяц.','ამ თვეში დასრულებული გადაზიდვები არ არის. აირჩიეთ სხვა თვე.')+'</p></div>')+'</section>';
 return '<div class="charts">'+trend+other+'</div><div class="bottom"><div class="hint">'+ic('shield')+t('В расчёте только завершённые перевозки','მხოლოდ დასრულებული გადაზიდვები')+'</div>'+(d.n?'<button class="viewall" data-action="deals">'+t('Посмотреть сделки','გარიგებების ნახვა')+ic('right')+'</button>':'')+'</div>';
}


function drawGraph(host,d){
 if(!host||!host.clientWidth)return;
 const data=state.measure?d.counts:d.sums;
 const w=host.clientWidth,h=host.clientHeight,baseline=h-25,plot=baseline-10;
 const compact=n=>n>=1e9?number(n/1e9,1)+'G':n>=1e6?number(n/1e6,1)+'M':n>=10000?number(n/1e3,1)+'k':number(n);
 const peak=Math.max(...data),tick=[1,2,3,4,5,10,15,20,25,50,100,200,250,500,750,1000,1500,2000,2500,3000,5000,6000,10000].find(x=>x*3>=peak)||Math.ceil(peak/30000)*10000;
 const axis=Math.max(42,compact(tick*3).length*7+8),step=(w-axis)/6;
 host.style.setProperty('--axis',axis+'px');
 const uid=host.closest('.surface').id+'-gradient';
 const pt=data.map((v,i)=>[axis+step*(i+.5),baseline-v/(3*tick)*plot]);
 const grid=[0,1,2,3].map(v=>{
   const y=baseline-plot*v/3,j=v*tick;
   return '<text x="0" y="'+(y+4)+'" font-size="11.5" fill="#65748d">'+compact(j)+'</text><line x1="'+axis+'" x2="'+w+'" y1="'+y+'" y2="'+y+'" stroke="#dbe4ee" stroke-dasharray="'+(v?'3 4':'0')+'"/>';
 }).join('');
 let path='M'+pt[0].join(' ');
 const slopes=pt.map(([x,y],i)=>{if(!i||i===5)return 0;const a=y-pt[i-1][1],b=pt[i+1][1]-y;return a*b>0?2*a*b/(a+b):0});
 for(let i=1;i<6;i++)path+=' C'+(pt[i-1][0]+step/3)+' '+(pt[i-1][1]+slopes[i-1]/3)+' '+(pt[i][0]-step/3)+' '+(pt[i][1]-slopes[i]/3)+' '+pt[i].join(' ');
 const color='#058769';
 host.innerHTML='<svg width="'+w+'" height="'+h+'" aria-hidden="true"><defs><linearGradient id="'+uid+'" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#13b493" stop-opacity=".27"/><stop offset="100%" stop-color="#13b493" stop-opacity=".02"/></linearGradient></defs>'+grid+
 '<path d="'+path+' L'+pt[5][0]+' '+baseline+' H'+pt[0][0]+'Z" fill="url(#'+uid+')"/><path d="'+path+'" fill="none" stroke="'+color+'" stroke-linecap="round" stroke-width="3"/>'+
 pt.map(([x,y],i)=>i+state.start===state.month?'<path stroke="#12856f" stroke-dasharray="3 3" d="M'+x+' '+(y+5)+' V'+baseline+'"/><circle cx="'+x+'" cy="'+y+'" r="11" fill="#ffb51b" opacity=".22"/><circle cx="'+x+'" cy="'+y+'" r="6.2" stroke="#fff" stroke-width="2" fill="#f9af16"/>':'<circle cx="'+x+'" cy="'+y+'" r="3.8" fill="white" stroke="'+color+'" stroke-width="2.25"/>').join('')+
 '</svg><div class="points">'+pt.map(([x,y],i)=>{
 const txt=state.measure?trips(data[i]):money(data[i]);
 return '<button class="point" data-month="'+(i+state.start)+'" aria-label="'+monthName(i+state.start)+', '+txt+'" aria-pressed="'+(state.month===i+state.start)+'" style="--at:'+y+'px"><span>'+monthName(i+state.start,true)+'</span><b class="tip">'+txt+'</b></button>';
 }).join('')+'</div>';
}
function noActivity(){
 if(model.rows.length) return '<div class="blank"><div class="tile">'+ic('route')+'</div><h3>'+t('Нет рейсов по выбранным фильтрам','არჩეული ფილტრებით რეისები ვერ მოიძებნა')+'</h3><p>'+t('Попробуйте другую роль или валюту.','სცადეთ სხვა როლი ან ვალუტა.')+'</p></div>';
 return '<div class="blank"><div class="tile">'+ic('route')+'</div><h3>'+t('Пока нет завершённых перевозок','დასრულებული გადაზიდვები ჯერ არ გაქვთ')+'</h3><p>'+t('После того как обе стороны подтвердят доставку, здесь появятся суммы, график и маршруты.','როცა ორივე მხარე დაადასტურებს მიწოდებას, აქ გამოჩნდება თანხები, გრაფიკი და მარშრუტები.')+'</p></div>'}
function panel(screen,action,id){
 const d=stats(),sub=period()+' · '+names()[state.role]+' · '+(state.usd?'USD':'GEL');
 let head='',html='',subtitle=sub,summary='';
 if(action==='basis'||action==='avg'){
 head=action==='basis'?t('Как считается сумма','როგორ ითვლება თანხა'):t('Средняя цена за рейс','რეისის საშუალო ფასი');
 if(action==='avg')html=d.priced?'<p><strong>'+money(d.amount)+' ÷ '+d.priced+' = '+money(d.amount/d.priced)+'</strong></p>':'<p>'+t('Нет рейсов с указанной ценой.','ფასის მქონე რეისები არ არის.')+'</p>';
 html+='<p>'+t('Учитываются согласованные цены перевозок, завершение которых подтвердили обе стороны. Месяц определяем по дате завершения, по времени Тбилиси.','ითვლება მხოლოდ იმ გადაზიდვების შეთანხმებული ფასი, რომელთა დასრულებაც ორივე მხარემ დაადასტურა. თვე განისაზღვრება დასრულების თარიღით, თბილისის დროით.')+'</p><p>'+t('Рейсы без цены не входят в сумму и среднюю цену. Сумма сделок не подтверждает оплату. Лари и доллары считаются отдельно.','ფასის გარეშე რეისები ჯამსა და საშუალო ფასში არ ითვლება. გარიგებების ჯამი გადახდას არ ადასტურებს. ლარი და დოლარი ცალ-ცალკე ითვლება.')+'</p>';
 }else if(action==='rating'){
  head=t('Рейтинг профиля','პროფილის რეიტინგი');subtitle=t('За всё время · Все роли','მთელი პერიოდი · ყველა როლი');
  html=!model.rating?'<p>'+t('Пока без оценок','ჯერ შეუფასებელია')+'</p>':'<p><strong>'+number(model.rating.value,1)+' / 5 · '+reviewLabel()+'</strong></p>'+
   model.rating.counts.map((v,i)=>'<div class="leg">'+(5-i)+ic('star')+'<span class="track"><b style="--share:'+100*v/model.rating.n+'%"></b></span><small>'+v+'</small></div>').join('');
  html+='<p>'+t('Это средняя оценка по всем завершённым перевозкам с отзывами. Выбор месяца, роли и валюты её не меняет.','ეს არის ყველა დასრულებულ გადაზიდვაზე მიღებული შეფასებების საშუალო ქულა. თვე, როლი და ვალუტა მასზე არ მოქმედებს.')+'</p>';
 }else if(action==='routes'){
  head=t('Все маршруты','ყველა მარშრუტი');
  html=d.top.map(r=>'<button class="detail-row" data-action="route" data-index="'+r.route+'"><span>'+route(r.route)+'<small>'+trips(r.count)+'</small></span><strong class="amt">'+money(r.sum)+' ›</strong></button>').join('');
  summary=money(d.amount);
 }else{
  head=action==='route'?route(id):t('Завершённые сделки','დასრულებული გარიგებები');
  const rows=d.month.filter(x=>action!=='route'||id===x.route).reverse();
  html=rows.map(r=>'<div class="detail-row"><div>'+route(r.route)+'<small>'+formatDate(r)+'</small></div><span class="amt">'+money(r.sum)+'</span></div>').join('')||'<p>'+t('За этот период нет завершённых сделок.','ამ პერიოდში დასრულებული გარიგებები არ არის.')+'</p>';
  summary=money(total(rows));
 }
 const root=screen.closest('.surface');
 const prev=$('.layer',root);
 if(prev)prev.remove();else{root.lastTrigger=document.activeElement;$('.inner',root).inert=true}
 root.insertAdjacentHTML('beforeend','<div class="layer"><section class="panel" role="dialog" aria-modal="true" aria-labelledby="'+root.id+'-title"><div class="panel-head"><div><h3 id="'+root.id+'-title">'+head+'</h3><p>'+subtitle+'</p></div>'+closeBtn('dismiss')+'</div><div class="panel-body">'+html+'</div>'+(summary?'<div class="sumrow">'+t('Итого','სულ')+'<span>'+summary+'</span></div>':'')+'</section></div>');
 $('.layer button',root).focus({preventScroll:true});
}

function reviewLabel(){
 const n=model.rating.n;
 return ka()?n+' შეფასება':countLabel(n,['отзыв','отзыва','отзывов']);
}
function dismiss(){
 $('.layer',screen)?.remove();
 $('.inner',screen).inert=false;
 screen.lastTrigger?.focus({preventScroll:true});
 screen.lastTrigger=null;
}
function close(restore=true){
 if(!session)return;
 session=null; model=null; state=null;
 overlay.classList.remove('on');
 screen.replaceChildren();
 screen.lastTrigger=null;
 if(restore)document.getElementById('userAvatar')?.focus({preventScroll:true});
}
function current(ticket){
 return session===ticket && user===ticket.owner && getToken()===ticket.token
   && Number(user?.userId??user?.id)===ticket.id && overlay.classList.contains('on');
}
function render(focusSelector){
 if(!session)return;
 if(!current(session))return close(false);
 const pos=$('.inner',screen)?.scrollTop||0;
 let html, snapshot;
 if(!model){
   const failed=session.failed;
   const info=failed?t('Не удалось загрузить сделки','გარიგებები ვერ ჩაიტვირთა'):t('Загружаем сделки…','გარიგებები იტვირთება…');
   html='<div class="top"><div class="title">'+svgLogo+'<h2 id="analyticsTitle">'+mark()+'</h2></div>'+closeBtn('close')+'</div>'+
    '<div class="blank" role="status"><h3>'+info+'</h3>'+
    (failed?'<button class="viewall" data-action="retry">'+t('Повторить','ხელახლა ცდა')+'</button>':'')+'</div>';
 }else{
   const d=snapshot=stats();
   html=top()+hero(d)+metrics(d,phone.matches)+(d.any?analytics(d,phone.matches):noActivity());
 }
 screen.innerHTML='<div class="inner">'+html+'</div>';
 if(snapshot) drawGraph($('.graph',screen),snapshot);
 $('.inner',screen).scrollTop=pos;
 if(focusSelector)($(focusSelector,screen)||$('[data-action=close]',screen))?.focus({preventScroll:true});
}
async function open(){
 close(false);
 const id=Number(user?.userId??user?.id),token=getToken();
 if(!user||!token||!Number.isSafeInteger(id)||id<=0){
   if(typeof openAuth==='function')openAuth('login');
   return;
 }
 const ticket=session={id,owner:user,token,failed:false};
 overlay.classList.add('on');
 render('[data-action=close]');
 try {
   // Do not reuse the paginated cabinet list or display a partial total.
   const deals=[],seen=new Set();
   let total;
   do {
     const response=await apiRequest('GET','/api/deals/my?limit=200&offset='+deals.length);
     if(!current(ticket))return;
     const page=response.data;
     if(!response.ok||!Array.isArray(page?.deals)||page.offset!==deals.length||
        !Number.isSafeInteger(page.total)||page.total<0||(total!==undefined&&total!==page.total)||
        (page.total>deals.length&&!page.deals.length)||deals.length+page.deals.length>page.total)
       throw Error('Invalid deals page');
     total=page.total;
     for(const item of page.deals){
       if(!item?.id||seen.has(item.id))throw Error('Inconsistent deals page');
       seen.add(item.id);
       deals.push(item);
     }
   } while(deals.length<total);
   const result=window.CaucasMetrics.build(deals,id);
   const n=result.scores.length;
   result.rating=n?{n,value:result.scores.reduce((a,b)=>a+b,0)/n,
     counts:[5,4,3,2,1].map(score=>result.scores.filter(s=>s===score).length)}:null;
   model=result;
   const last=model.rows.at(-1),month=last?.month??model.months.length-1;
   state={role:last?.role??(user.role==='shipper'?1:0),usd:last?.currency==='USD'?1:0,month,measure:0,
          start:Math.max(0,month-5)};
   render('[data-action=close]');
 }catch{
   if(!current(ticket))return;
   ticket.failed=true;
   model=null;
   render('[data-action=retry]');
 }
}
overlay.addEventListener('change',event=>{
 const key=event.target.dataset.what;
 if(!state||!['role','usd','month'].includes(key))return;
 state[key]=Number(event.target.value);
 if(key==='month')state.start=state.month<0?model.months.length-6:Math.max(0,state.month-5);
 render('[data-what="'+key+'"]');
});
overlay.addEventListener('click',event=>{
 if(event.target===overlay)return close();
 if(event.target.matches('.layer'))return dismiss();
 const el=event.target.closest('button');
 if(!el||!session)return;
 const {action,index,month,measure}=el.dataset;
 if(action==='close')return close();
 if(action==='retry')return open();
 if(action==='dismiss')return dismiss();
 if(!state||!current(session))return;
 if(month!==undefined||measure!==undefined){
   const key=month!==undefined?'month':'measure';
   state[key]=Number(el.dataset[key]);
   render('[data-'+key+'="'+state[key]+'"]');
 }else if(action)panel(screen,action,Number(index));
});
document.addEventListener('keydown',event=>{
 if(!session||!overlay.classList.contains('on'))return;
 const layer=$('.layer',screen);
 if(event.key==='Escape'){
   event.preventDefault();event.stopPropagation();
   if(layer)dismiss();else close();
 }else if(event.key==='Tab'){
   const controls=all('button,select',layer||screen);
   const first=controls[0],last=controls[controls.length-1];
   if(!screen.contains(document.activeElement)||document.activeElement===(event.shiftKey?first:last)){
     event.preventDefault();
     (event.shiftKey?last:first)?.focus({preventScroll:true});
   }
 }
},true);
phone.addEventListener('change',()=>{if(session&&!$('.layer',screen))render()});
window.addEventListener('resize',()=>{if(model)drawGraph($('.graph',screen),stats())});
window.addEventListener('pagehide',()=>close(false));
window.CaucasAnalytics={open,close,refresh:()=>render()};
})();
