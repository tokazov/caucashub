import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const {JSDOM}=createRequire(import.meta.url)('jsdom');
const ui=['owner-listing-ui','my-transport'].map(f=>readFileSync(new URL('../../../frontend/'+f+'.js',import.meta.url),'utf8')).join('\n');
const offer=(id,other={})=>({id,user_id:5,truck_type:'tent',status:'active',from_city:'Tbilisi',to_city:'Poti',
 route_scope:'local',capacity_kg:2500,available_from:'2027-01-02T00:00:00Z',can_bump:true,availability_status:'confirmed',...other});
const old=offer(29,{available_from:'2026-12-31T00:00:00Z',dates_expired:true,availability_status:'expired'});
const next=()=>new Promise(resolve=>setImmediate(resolve));
function desk(t,list,requests=[],state='ready'){
 const {window:w}=new JSDOM('<div id="myTransportList"></div>',{url:'https://example.test/',runScripts:'outside-only'});
 const errors=[],calls=[],find=s=>w.document.querySelector(s),root=find('#myTransportList');
 w.addEventListener('error',e=>errors.push(e.message));
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false};
 Object.assign(w,{user:{userId:5,role:'both'},lang:'ru',_myTransportOffers:list,_deals:[],getToken:()=>String(w.user.userId),translateCity:v=>v,getTypeLabel:v=>v,
  loadingDayToday:()=>'2027-01-02',shiftLoadingDay:(_,n)=>'2027-01-0'+(n+2),transportOfferDateInput:v=>v?.slice(0,10)||'',transportOfferDateISO:v=>v+'T00:00:00.000Z',
  transportBumpDate:v=>v||'',transportBumpState:()=>null,ensureActionRole:r=>r==='carrier',API_BASE:'https://example.test',
  loadMyTransportOffers:()=>calls.push('refresh'),loadTransportOffers:()=>calls.push('market'),showToast:()=>calls.push('toast'),
  renderMyTransportOffers:offers=>{w._myTransportOffers=offers},CaucasResponses:{openTransport:(...args)=>calls.push(args)},CaucasDeals:{open:id=>calls.push(id)},
  openPlatformChat:m=>calls.push(m.transport_request_id),switchCabTab:key=>calls.push(key),scrollTo:()=>{},fetch:()=>assert.fail('no live calls')});
 w.eval(ui);
 const render=()=>w.CaucasMyTransport.render(root,requests,state);
 const click=(key,id)=>find('[data-mt="'+key+'"]'+(id?'[data-'+(key==='open'?'id':'key')+'="'+id+'"]':'')).click();
 const ids=()=>[...root.querySelectorAll('.mt-row')].map(r=>+r.dataset.id);
 render();
 t.after(()=>{w.CaucasMyTransport.reset();w.close();assert.deepEqual(errors,[])});
 return {w,click,ids,root,render,calls,find};
}
test('Only own offers are listed, in promotion order. Expiry does not revive withdrawn and completed offers',t=>{
 const h=desk(t,[offer(1),offer(2,{bumped_at:'2027-01-01T00:00:00Z'}),offer(3,{user_id:8}),old,offer(4,{status:'canceled'}),offer(5,{status:'completed'}),offer(2)]);
 assert.deepEqual(h.ids(),[2,1,29,4,5]);h.click('tab','live');assert.deepEqual(h.ids(),[2,1]);
 h.click('tab','archive');assert.deepEqual(h.ids(),[29,4,5]);
 assert.ok(h.find('[data-mt=today]'));assert.ok(h.find('[data-mt=renew]'));
 for(const id of [4,5]){h.click('open',id);assert.equal(h.find('[data-mt=edit],[data-mt=bump],[data-mt=today],[data-mt=renew]'),null)}
 h.w.user.role='shipper';h.render();assert.equal(h.root.textContent,'');
});
test('Only waiting requests for this transport open in the sheet and hand off to this thread/offer',t=>{
 const a=offer(2),other=offer(12),req={id:21,_offer:a,transport_offer_id:2,status:'pending',shipper_phone:'private-value',message:'<b>detail</b>'};
 const h=desk(t,[a,other],[req,{...req,id:22,status:'rejected'},{...req,id:23,_offer:other},{...req,id:24,transport_offer_id:12,_offer:other}]);
 h.click('requests');assert.equal(h.w.document.querySelectorAll('.mt-quote').length,1);
 assert.ok(!h.w.document.body.innerHTML.includes('private-value'));assert.equal(h.find('.mt-quote p').textContent,'<b>detail</b>');
 h.click('chat',21);h.click('requests');h.click('review',21);assert.deepEqual(h.calls,[21,'inbox',[2,21]]);
 h.click('requests');h.w.user={userId:8,role:'carrier'};h.render();assert.deepEqual(h.ids(),[]);assert.equal(h.find('#myTransportDialog'),null);
});
test('A partial read offers retry instead of claiming no requests. A missing confirmation is not an expired date',t=>{
 const h=desk(t,[offer(1),offer(2,{availability_status:'stale'}),offer(3,{capacity_valid:false})],[],'error');
 assert.ok(h.find('[data-mt=retry]'));assert.doesNotMatch(h.root.textContent,/Нет запросов/);
 h.click('open',2);assert.ok(h.find('[data-mt=confirm]'));assert.equal(h.find('[data-mt=today]'),null);
 h.click('open',3);assert.ok(h.find('[data-mt=edit]'));assert.equal(h.find('[data-mt=confirm],[data-mt=renew]'),null);
});
test('Deal link is resolved by carrier and transport id only, not by a matching cargo id',t=>{
 const h=desk(t,[offer(22,{status:'taken'})]);
 h.w._deals=[{id:4,carrier_id:5,load_id:22,deal_source:'cargo'},{id:6,transport_offer_id:22,carrier_id:8,deal_source:'transport'},{id:7,carrier_id:5,transport_offer_id:22,deal_source:'transport'}];h.render();
 h.click('deal');assert.deepEqual(h.calls,['deals',7]);assert.equal(h.find('[data-mt=edit]'),null);
});
test('Renewal updates one existing offer. Duplicate conflict leaves original data and form intact',async t=>{
 const h=desk(t,[old]);h.click('tab','archive');h.click('renew');h.click('quick','2');
 const calls=[];
 h.w.fetch=async (url,init)=>{
  const body=JSON.parse(init.body);calls.push([url,init.method,body]);
  return calls.length===1?{ok:false,json:async()=>({detail:{code:'duplicate_transport_offer'}})}:
    {ok:true,json:async()=>({ok:true,offer:offer(old.id,body)})};
 };
 h.find('button[type=submit]').click();await next();
 assert.ok(h.find('[role=alert]').textContent);assert.deepEqual(h.w._myTransportOffers,[old]);assert.deepEqual(h.calls,[]);
 h.find('button[type=submit]').click();await next();assert.equal(h.find('#myTransportDialog'),null);
 assert.deepEqual(calls[1],['https://example.test/api/transport/29','PATCH',{available_from:'2027-01-04T00:00:00.000Z',available_to:null,confirm_availability:true}]);
 assert.deepEqual(h.ids(),[29]);assert.ok(h.find('[data-mt=bump]'));assert.deepEqual(h.calls,['toast','refresh','market']);
});
test('Delayed renewal cannot update a different account or disclose the old offer',async t=>{
 const h=desk(t,[old]);let resolve;
 h.w.fetch=()=>new Promise(done=>{resolve=done});
 h.click('renew');h.find('button[type=submit]').click();h.w.CaucasMyTransport.reset();h.w.user={userId:9,role:'both'};h.render();
 resolve({ok:true,json:async()=>({ok:true,offer:offer(29,{available_from:'2027-01-03'})})});await next();
 assert.deepEqual(h.calls,[]);assert.deepEqual(h.ids(),[]);assert.equal(h.find('#myTransportDialog'),null);
});
