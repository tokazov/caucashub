import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../../../frontend/main.js',import.meta.url),'utf8').replaceAll('\r','');
function section(start,end){
  const i=source.indexOf(start),j=source.indexOf(end,i+start.length);
  assert.ok(i>=0&&j>i,start);
  return source.slice(i,j);
}
const actions=[
  section('async function acceptResponse(','function updateRespondCount()'),
  ...['rejectTransportReq','cancelMyTransportReq'].map(name=>section('window.'+name+' =','\n};')+'\n};')
].join('\n');
const response=(data,ok=true)=>({ok,json:async()=>data});

function setup(){
  const requests=[],warnings=[],updates=[],timers=[],confirms=[];
  const record={id:73,serverId:31,loadId:12,status:'pending'};
  const incoming={id:31,status:'pending'};
  let resolve;
  const delayed=new Promise(r=>resolve=r);
  const c={
    lang:'ru',TRANSLATIONS:{ru:{},ge:{}},user:{id:1},token:'session1',getToken:()=>c.token,
    API_BASE:'https://example.test',_orders:[record],_loadResponses:{12:[incoming]},
    _transportAcceptEpoch:7,transportAcceptState:()=>null,
    fetch:(url,opts)=>{requests.push({url,...opts});return c.respond();},respond:()=>delayed,
    confirm:text=>{confirms.push(text);return false;},
    showToastWarn:text=>warnings.push(text),showToast:text=>updates.push(text),
    persistOrders:()=>updates.push('persist'),_renderOrders:()=>updates.push('orders'),renderLoads:()=>updates.push('loads'),
    loadMyTransportRequestsOut:async()=>updates.push('outgoing'),loadIncomingTransportRequests:async()=>updates.push('incoming'),
    renderCabLoads:()=>updates.push('cabinet'),refreshNotifications:()=>updates.push('notifications'),
    showSection:section=>updates.push(section),loadCabinetData:()=>updates.push('reload'),
    document:{querySelector:()=>null},switchCabTab:tab=>updates.push(tab),
    CaucasDeals:{open:id=>updates.push(id)},setTimeout:fn=>timers.push(fn)
  };
  c.window=c;
  vm.runInNewContext(actions,c);
  return {c,record,incoming,requests,warnings,updates,timers,confirms,resolve};
}

const cases=[
  {name:'cancelMyResponse',args:[73,31,true],method:'DELETE',path:'/responses/cancel/31',
   result:{ok:true,status:'withdrawn'},updates:['persist','orders','loads']},
  {name:'cancelMyTransportReq',args:[31,true],method:'DELETE',path:'/transport-requests/31',
   result:{ok:true,status:'canceled',request_id:31},updates:['outgoing']},
  {name:'rejectTransportReq',args:[31,true],method:'POST',path:'/transport-requests/31/reject',
   result:{ok:true,status:'rejected',request_id:31},updates:['incoming','notifications']},
  {name:'rejectResponse',args:[12,31],method:'POST',path:'/responses/reject/31',
   result:{ok:true},updates:['cabinet','notifications']},
  {name:'acceptResponse',args:[12,31],method:'POST',path:'/responses/accept/31',
   result:{ok:true,deal_id:44,status:'active'},updates:['✅ Сделка создана CH-0044. Контакты перевозчика — в разделе «Сделки».','notifications','orders','reload']}
];
for(const {name,args,method,path,result,updates} of cases){
  test(name+': concurrent clicks send only one request, update only after a valid response',async()=>{
    const h=setup();
    const action=h.c[name](...args);
    assert.ok(!await h.c[name](...args));
    assert.equal(h.requests.length,1);
    const req=h.requests[0];
    assert.equal(req.method,method);
    assert.equal(req.url,h.c.API_BASE+'/api'+path);
    assert.equal(req.headers.Authorization,'Bearer session1');
    assert.equal(req.redirect,'error');
    assert.deepEqual(h.confirms,[]);
    assert.deepEqual(h.updates,[]);
    assert.equal(h.record.status,'pending');
    assert.equal(h.incoming.status,'pending');
    h.resolve(response(result));
    assert.equal(await action,name==='acceptResponse'?result:true);
    assert.deepEqual(h.updates,updates);
    assert.deepEqual(h.c._orders,[h.record]);
    assert.equal(h.record.status,name==='cancelMyResponse'?'withdrawn':'pending');
    assert.equal(h.incoming.status,name==='rejectResponse'?'rejected':'pending');
    if(name==='acceptResponse'){
      h.timers[0]();
      assert.deepEqual(h.updates.slice(-2),['deals',44]);
    }
  });
  test(name+': RU and KA warnings for refused, malformed or offline requests, safe retry',async()=>{
    for(const lang of ['ru','ge']){
      const h=setup();
      h.c.lang=lang;
      for(const failed of [()=>response(result,false),()=>response({}),()=>{throw Error('offline');}]){
        h.c.respond=async()=>failed();
        assert.ok(!await h.c[name](...args));
        assert.match(h.warnings.at(-1),lang==='ge'?/[ა-ჰ]/:/[а-я]/i);
        assert.equal(h.warnings.length,h.requests.length);
        assert.deepEqual(h.updates,[]);
        assert.equal(h.record.status,'pending');
        assert.equal(h.incoming.status,'pending');
        assert.equal(h.c._orders.length,1);
        assert.equal(h.timers.length,0);
      }
      h.c.respond=async()=>response(result);
      assert.ok(await h.c[name](...args));
    }
  });
  test(name+': old session cannot update a new account or report old errors',async()=>{
    for(const ok of [true,false]){
      const h=setup(),action=h.c[name](...args);
      if(ok)h.c.user={id:2};else h.c.token='session2';
      h.resolve(response(result,ok));
      assert.ok(!await action);
      assert.deepEqual(h.updates,[]);
      assert.deepEqual(h.warnings,[]);
      assert.equal(h.record.status,'pending');
      assert.equal(h.incoming.status,'pending');
      assert.equal(h.timers.length,0);
    }
  });
  if(args.at(-1)===true)test(name+': native confirmation remains for legacy callers',async()=>{
    const h=setup();
    assert.ok(!await h.c[name](...args.slice(0,-1)));
    assert.equal(h.confirms.length,1);
    assert.equal(h.requests.length,0);
  });
}

test('cargo cancellation resolves a local-only ID through the current user’s pending responses',async()=>{
  for(const switchSession of [false,true]){
    const h=setup();
    h.record.serverId=null;
    const action=h.c.cancelMyResponse(73,0,true);
    assert.equal(h.requests[0].url,h.c.API_BASE+'/api/responses/my');
    if(switchSession)h.c.token='another';
    h.c.respond=async()=>response({ok:true,status:'withdrawn'});
    h.resolve(response({responses:[{id:1,load_id:12,status:'rejected'},{id:2,load_id:14,status:'pending'},{id:31,load_id:12,status:'pending'}]}));
    assert.equal(Boolean(await action),!switchSession);
    assert.equal(h.requests.length,switchSession?1:2);
    if(!switchSession)assert.equal(h.requests[1].url,h.c.API_BASE+'/api/responses/cancel/31');
    assert.equal(h.record.status,switchSession?'pending':'withdrawn');
  }
});

test('mismatched request IDs or a pending status cannot confirm a transport mutation',async()=>{
  for(const {name,args,result} of cases.filter(c=>c.name.includes('Transport'))){
    const h=setup();
    for(const data of [{...result,request_id:99},{...result,status:'pending'}]){
      h.c.respond=async()=>response(data);
      assert.ok(!await h.c[name](...args));
    }
    assert.deepEqual(h.updates,[]);
    assert.equal(h.warnings.length,2);
  }
});

test('accept and reject cannot race for the same cargo, delayed navigation respects logout',async()=>{
  const h=setup(),action=h.c.acceptResponse(12,31);
  assert.ok(!await h.c.rejectResponse(12,31));
  assert.equal(h.requests.length,1);
  h.resolve(response({ok:true,deal_id:44}));
  await action;
  h.c.token=null;
  h.timers[0]();
  assert.ok(!h.updates.includes('deals'));
});
