/* Shared display helpers for the two private offer lists. No account data is cached here. */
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
 Object.assign(icons,{
  up:'<path d="M12 20V4m-7 7 7-7 7 7"/>',
  eye:'<path d="M2 12q9.8-15 20 0-10 15-20 0Z"/><circle cx="12" cy="12" r="3.2"/>',
  verify:'<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5 5.5-5.5"/>',
  snow:'<path d="M12 2v20M3.4 7l17.2 10m0-10L3.4 17M9 4l3 3 3-3m-6 16 3-3 3 3M4 11l4-1-1-4m10 12-1-4 4-1M7 18l1-4-4-1m16-2-4-1 1-4"/>',
  archive:'<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9m-9 5h4"/>',
  inbox:'<path d="m3 14 3-10h12l3 10v6H3zM3 14h5l2 2h4l2-2h5"/>'
 });
 const ic=k=>'<svg class="ml-i" viewBox="0 0 24 24" aria-hidden="true">'+icons[k]+'</svg>';
 const uid=()=>Number(user?.userId??user?.id??(typeof currentUserId!=='undefined'?currentUserId:0));
 const months=['იან','თებ','მარ','აპრ','მაი','ივნ','ივლ','აგვ','სექ','ოქტ','ნოე','დეკ'];
 const dateText=day=>ge()?Number(day.slice(8,10))+' '+months[Number(day.slice(5,7))-1]:new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',day:'numeric',month:'short'}).format(new Date(day+'T00:00:00Z'));
 function dates(a){
  const start=a.load_date,end=a.load_date_end;
  if(!start||start===end||!end)return start||end?dateText(start||end):'—';
  return (start.slice(0,7)===end.slice(0,7)?Number(start.slice(-2)):dateText(start))+'–'+dateText(end);
 }
 const route=r=>'<span>'+esc(r.from)+'</span>'+ic('go')+'<span>'+esc(r.to)+'</span>';
 const number=n=>Number(n).toLocaleString(ge()?'ka-GE':'ru-RU',{maximumFractionDigits:3});
 const weight=n=>n>0?number(n>=1000?n/1000:n)+(n>=1000?t(' т',' ტ'):t(' кг',' კგ')):'—';
 const currency=v=>v==='USD'||v==='$'?'$':v==='GEL'||v==='₾'?'₾':v==='EUR'?'€':v;
 const money=(n,c)=>Number(n)>0?number(n)+' '+esc(currency(c)):'—';
 const join=(...parts)=>parts.filter(Boolean).join(' · ');
 function html(node,value){
  if(node._ml===value)return;
  node.innerHTML=value;node._ml=value;
 }
 window.CaucasListingUI=Object.freeze({valid,ge,t,esc,ic,uid,dates,route,number,weight,money,currency,join,html});
})();
