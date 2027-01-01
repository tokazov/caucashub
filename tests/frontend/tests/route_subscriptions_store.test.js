import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const code=readFileSync(new URL('../../../frontend/route-subscriptions-store.js',import.meta.url),'utf8');
const load='/api/subscriptions/', truck='/api/transport-subscriptions/';
const profile='/api/users/me', tg='/api/tg/status';
const route=(id,fields={})=>({id,from_city:'Поти',to_city:'Батуми',is_active:true,
  notify_tg:true,notify_email:false,truck_type:'tent',max_weight_t:5,...fields});
const response=(body,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body});
const list=rows=>response({subscriptions:rows,total:rows.length});
const next=()=>new Promise(resolve=>setImmediate(resolve));

function fixture(t,role='both'){
  let version=0,token='synthetic-A',changes=0;
  const calls=[];
  const ctx={
    window:{},user:{userId:41,role},API_BASE:'https://mock.invalid',
    AbortController,setTimeout,clearTimeout,appSession:{stamp:()=>version},getToken:()=>token,
    fetch:async(url,options)=>{
      const call={path:new URL(url).pathname,...options,body:options.body?JSON.parse(options.body):null};
      calls.push(call);
      return h.reply(call);
    }
  };
  runInNewContext(code,ctx);
  const store=ctx.window.CaucasRouteStore;
  const h={
    store,calls,ctx,updated:()=>changes,start:()=>store.start(()=>changes++),
    rotate:()=>{token='synthetic-B';},retire:()=>{version++;},
    reply:({path})=>{
      if(path===profile)return response({id:ctx.user.userId,notification_preferences:{routes:false},email:'not-for-store'});
      if(path===tg)return response({linked:true,telegram_id:'not-for-store'});
      return list([route(11,{from_city:path===truck?'поти':'Поти',privateField:'not-for-store'})]);
    }
  };
  t.after(()=>store.reset());
  return h;
}

test('Route store reads both resources once and projects only the needed account flags',async t=>{
  const h=fixture(t);
  const pending=h.start();
  assert.equal(h.store.state().loading.loads,true);
  assert.equal(h.store.state().loading.trucks,true);
  await Promise.all([pending,h.start()]);
  await h.start();
  assert.deepEqual(h.calls.map(c=>c.path).sort(),[profile,tg,load,truck].sort());
  assert.ok(h.calls.every(c=>c.method==='GET'&&c.cache==='no-store'&&c.headers.Authorization==='Bearer synthetic-A'));
  const data=h.store.state();
  assert.equal(data.canTrucks,true);
  assert.equal(data.loads[0].from_city,'Поти');
  assert.equal(data.trucks[0].from_city,'поти');
  assert.equal(data.linked,true);
  assert.equal(data.routesEnabled,false);
  assert.equal(data.loading.loads,false);
  assert.ok(!JSON.stringify(data).includes('not-for-store'));
  assert.ok(h.updated()>0);
});

test('Carrier and signed-out views cannot request or mutate shipper subscriptions',async t=>{
  const h=fixture(t,'carrier');
  await h.start();
  assert.equal(h.store.state().canTrucks,false);
  assert.equal((await h.store.save('trucks',0,route(0))).code,'forbidden');
  assert.equal((await h.store.remove('trucks',11)).code,'forbidden');
  assert.ok(!h.calls.some(c=>c.path.startsWith(truck)));
  h.ctx.user=null;
  await h.start();
  assert.equal((await h.store.save('loads',11,{is_active:false})).code,'session');
  assert.equal(h.store.state().loads.length,0);
  assert.equal(h.calls.length,3);
});

for(const [kind,path] of [['loads',load],['trucks',truck]]){
  test(kind+' create, clear filters, pause, resume and delete only after matching acknowledgements',async t=>{
    const h=fixture(t,'shipper');
    await h.start();
    const rows=h.store.state(),other=kind==='loads'?'trucks':'loads';
    h.reply=c=>response({ok:true,subscription:route(12,kind==='trucks'
      ?{...c.body,from_city:'гори',to_city:'батуми'}:c.body)},201);
    const created=await h.store.save(kind,0,{...route(0),from_city:' Гори ',user_id:10});
    assert.ok(created.ok);
    assert.equal(created.id,12);
    assert.equal(rows[kind][0].id,12);
    const post=h.calls.at(-1);
    assert.equal(post.method,'POST');
    assert.equal(post.path,path);
    assert.deepEqual(post.body,{from_city:'Гори',to_city:'Батуми',notify_tg:true,notify_email:false,truck_type:'tent',max_weight_t:5});
    h.reply=c=>response({ok:true,subscription:route(11,c.body)});
    assert.ok((await h.store.save(kind,11,{max_weight_t:null,truck_type:null,notify_email:true,from_city:'ignored'})).ok);
    assert.deepEqual(h.calls.at(-1).body,{max_weight_t:0,truck_type:'',notify_email:true});
    assert.equal(rows[kind][1].max_weight_t,0);
    for(const is_active of [false,true]){
      assert.ok((await h.store.save(kind,11,{is_active})).ok);
      assert.equal(rows[kind][1].is_active,is_active);
      assert.equal(h.calls.at(-1).method,'PATCH');
      assert.deepEqual(h.calls.at(-1).body,{is_active});
      assert.equal(rows[other][0].is_active,true);
    }
    h.reply=()=>response({ok:true,deleted_id:11});
    assert.ok((await h.store.remove(kind,11)).ok);
    assert.equal(h.calls.at(-1).method,'DELETE');
    assert.equal(h.calls.at(-1).path,path+'11');
    assert.equal(rows[kind].length,1);
    assert.equal(rows[kind][0].id,12);
    assert.equal(rows[other][0].id,11);
    assert.ok(h.calls.every(c=>c.cache==='no-store'));
  });
}

test('Partial read failure is explicit, channel problems do not imply enabled or disabled',async t=>{
  const h=fixture(t);
  h.reply=c=>{
    if(c.path===tg)throw new Error('unavailable');
    if(c.path===profile)return response({id:42,notification_preferences:{routes:true}});
    return c.path===load?response({subscriptions:[],total:2}):list([route(20)]);
  };
  await h.start();
  const data=h.store.state();
  assert.equal(data.error.loads,true);
  assert.equal(data.error.trucks,false);
  assert.equal(data.trucks[0].id,20);
  assert.equal(data.linked,null);
  assert.equal(data.routesEnabled,null);
  assert.equal((await h.store.save('loads',0,route(0))).code,'failed');
  h.reply=c=>c.path===load?list([]):response({},503);
  await h.store.reload();
  assert.equal(data.error.loads,false);
  assert.equal(data.error.trucks,true);
  assert.equal(data.trucks.length,0);
  assert.equal(data.linked,null);
  assert.equal(data.routesEnabled,null);
});

test('Malformed, cross-owner and duplicate IDs never become manageable rows',async t=>{
  const h=fixture(t);
  for(const rows of [[route(11),route(11)],[route(12,{user_id:7})],[null],[route(0)]]){
    h.reply=()=>list(rows);
    if(!h.calls.length)await h.start();else await h.store.reload();
    assert.equal(h.store.state().error.loads,true);
    assert.equal(h.store.state().loads.length,0);
    assert.equal(h.store.state().error.trucks,true);
  }
});

test('Validation and failed acknowledgements never commit optimistic mutations',async t=>{
  const h=fixture(t);
  await h.start();
  const invalid=[{max_weight_t:101},{notify_tg:'false'},{from_city:'X'},{max_weight_t:-1},{max_weight_t:2.25}];
  for(const payload of invalid)assert.equal((await h.store.save('loads',11,payload)).code,'invalid');
  assert.equal((await h.store.remove('loads',89)).code,'stale');
  assert.equal((await h.store.save('unrelated',0,route(70))).code,'invalid');
  assert.equal(h.calls.length,4);
  for(const [reply,code] of [
    [response({ok:true,subscription:route(11)}),'failed'],
    [response({ok:true,subscription:route(12)}),'failed'],
    [response({ok:true,subscription:route(11,{user_id:7})}),'failed'],
    [response({ok:false,subscription:route(11)}),'failed'],
    [response({detail:'Превышен лимит подписок (50)'},400),'limit'],
    [response({detail:{error:'limit_exceeded'}},403),'limit'],
    [response({},401),'session'],[response({},403),'forbidden'],[response({},404),'stale'],
    [response({},409),'duplicate'],[response({},422),'invalid'],[response({},502),'failed']
  ]){
    h.reply=()=>reply;
    assert.equal((await h.store.save('loads',11,{is_active:false})).code,code);
    assert.equal(h.store.state().loads[0].is_active,true);
    assert.equal(h.store.state().busy,false);
  }
  h.reply=()=>response({ok:true,deleted_id:99});
  assert.equal((await h.store.remove('loads',11)).code,'failed');
  h.reply=()=>{throw new Error('no private errors forwarded')};
  assert.equal((await h.store.remove('loads',11)).code,'failed');
  assert.equal(h.store.state().loads.length,1);
});

test('Writes are serialized and late responses cannot replace the next account',async t=>{
  const h=fixture(t);
  await h.start();
  const previous=h.store.state(),original=h.reply;
  let finish;
  h.reply=()=>new Promise(resolve=>{finish=resolve});
  const pending=h.store.save('loads',11,{is_active:false});
  assert.equal(previous.busy,true);
  assert.equal((await h.store.remove('trucks',11)).code,'busy');
  await h.store.reload();
  assert.equal(h.calls.length,5);
  h.ctx.user={userId:42,role:'both'};h.rotate();
  assert.equal(h.store.state().loads.length,0);
  h.reply=original;await h.start();
  assert.equal(h.calls[4].signal.aborted,true);
  assert.equal(previous.loads.length,0);
  const changes=h.updated();
  finish(response({ok:true,subscription:route(11,{is_active:false})}));
  assert.equal((await pending).code,'session');
  assert.equal(h.updated(),changes);
  assert.equal(h.store.state().loads[0].is_active,true);
});

test('Logout, token change, session revision or role change invalidates delayed lists',async t=>{
  for(const change of ['reset','token','revision','role']){
    const h=fixture(t),resolvers=[];
    h.reply=()=>new Promise(resolve=>resolvers.push(resolve));
    const pending=h.start();
    await next();
    assert.equal((await h.store.remove('loads',11)).code,'busy');
    if(change==='reset')h.store.reset();
    if(change==='token')h.rotate();
    if(change==='revision')h.retire();
    if(change==='role')h.ctx.user.role='carrier';
    resolvers.forEach(resolve=>resolve(list([route(18)])));
    await pending;
    assert.equal(h.updated(),0);
    assert.equal(h.store.state().loads.length,0);
    assert.equal(h.store.state().trucks.length,0);
  }
});
