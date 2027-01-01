import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const {JSDOM}=createRequire(import.meta.url)('jsdom');
const source=['owner-listing-ui','route-subscriptions-store','route-subscriptions']
  .map(name=>readFileSync(new URL('../../../frontend/'+name+'.js',import.meta.url),'utf8')).join('\n');
const next=()=>new Promise(resolve=>setImmediate(resolve));
const sample={id:12,user_id:5,from_city:'Тбилиси',to_city:'Поти',notify_tg:false,notify_email:true,
  truck_type:'tent',max_weight_t:5,is_active:true};
async function setup(context,{mobile=false,role='both',lang='ru',rows=[sample],linked=true,enabled=true}={}){
  const {window:w}=new JSDOM('<div id="loads"></div><div id="trucks"></div>',{runScripts:'outside-only'});
  const q=selector=>w.document.querySelector(selector);
  const writes=[],reads=[];
  const response=(body,status=200)=>({ok:status<300,status,json:async()=>body});
  const select=tab=>w.CaucasRouteSubscriptions.render(q(tab==='subscriptions'?'#loads':'#trucks'),tab);
  Object.assign(w.HTMLDialogElement.prototype,{showModal(){this.open=true;},close(){this.open=false;}});
  Object.assign(w,{
    matchMedia:()=>({matches:mobile,addEventListener(){}}),lang,user:{userId:5,role},
    getToken:()=>'test-session', API_BASE:'',switchCabTab:select,
    CITIES:[{name:'Тбилиси',nameGe:'თბილისი'},{name:'Поти',nameGe:'ფოთი'}],
    fetch:async(path,options)=>{
      if(options.method==='GET'){
        reads.push(path);
        if(path==='/api/tg/status')return response({linked});
        if(path==='/api/users/me')return response({id:5,notification_preferences:{routes:enabled}});
        if(path==='/api/transport-subscriptions/')return response({subscriptions:[{...sample,to_city:'Батуми'}]});
        if(path==='/api/subscriptions/')return response({subscriptions:rows});
        return response({},404);
      }
      const payload=JSON.parse(options.body||'{}');
      writes.push({path,method:options.method,payload});
      if(options.method==='POST')return response({ok:true,subscription:{...sample,...payload,id:13}},201);
      if(options.method==='DELETE')return response({ok:true,deleted_id:12});
      return response({ok:true,subscription:{...sample,...payload}});
    }
  });
  w.eval(source);
  context.after(()=>{w.CaucasRouteSubscriptions.reset();w.close();});
  select('subscriptions');
  await next();
  const click=name=>q('[data-rs="'+name+'"]').click();
  function input(selector,value){
    const field=q(selector);field.value=value;field.dispatchEvent(new w.Event('input',{bubbles:true}));
  }
  return {q,w,select,click,input,reads,writes};
}

test('route detail edits keep the original cities and update only changed filters',async context=>{
  const {q,input,click,writes}=await setup(context);
  assert.equal(q('input[name=a]'),null);
  input('input[name=n]','8');
  click('save');click('save');
  await next();
  assert.deepEqual(writes,[{path:'/api/subscriptions/12',method:'PATCH',payload:{max_weight_t:8}}]);
  assert.equal(q('input[name=n]').value,'8');
});

test('reverse trip remains a draft until explicit confirmation, including on a phone',async context=>{
  const {q,click,writes}=await setup(context,{mobile:true,lang:'ge'});
  click('open');click('reverse');
  assert.equal(q('[name=a]').value,'Поти');
  assert.equal(q('[name=b]').value,'Тбилиси');
  assert.equal(writes.length,0);
  click('save');
  await next();
  assert.equal(writes.length,1);
  assert.equal(writes[0].path,'/api/subscriptions/');
  assert.equal(writes[0].payload.from_city,'Поти');
  assert.equal(writes[0].payload.to_city,'Тбилиси');
  assert.equal(q('.rs-items').querySelectorAll('[data-rs=open]').length,2);
});

test('alternate city spelling cannot duplicate a paused route',async context=>{
  const {q,input,click,writes}=await setup(context,{rows:[{...sample,is_active:false}]});
  click('add');input('[name=a]',' თბილისი ');input('[name=b]','ფოთი');click('save');
  await next();
  assert.match(q('.rs-err').textContent,/на паузе/);
  assert.equal(writes.length,0);
  click('existing');click('toggle');
  await next();
  assert.deepEqual(writes[0].payload,{is_active:true});
});

test('tabs with coincident IDs keep separate targets and require delete confirmation',async context=>{
  const {q,click,writes}=await setup(context);
  q('[data-v=trucks]').click();
  assert.match(q('#trucks').textContent,/Батуми/);
  click('delete');click('close');
  assert.equal(writes.length,0);
  click('delete');click('remove');
  await next();
  assert.deepEqual(writes,[{path:'/api/transport-subscriptions/12',method:'DELETE',payload:{}}]);
  q('[data-v=loads]').click();
  assert.match(q('#loads').textContent,/Поти/);
});

test('carrier never loads the transport collection and reset removes private content',async context=>{
  const {q,w,reads,select}=await setup(context,{role:'carrier',rows:[{...sample,to_city:'<img onerror=bad()>'}]});
  select('transport-subs');
  assert.equal(q('[data-v=trucks]'),null);
  assert.equal(q('img[onerror]'),null);
  assert.match(q('#routeSubscriptions').textContent,/<img onerror/);
  assert.ok(!reads.includes('/api/transport-subscriptions/'));
  w.user=null;w.CaucasRouteSubscriptions.reset();
  assert.equal(q('#routeSubscriptions'),null);
  assert.equal(w.CaucasRouteStore.state().loads.length,0);
});

test('inactive delivery settings are visible and unavailable Telegram alone cannot be saved',async context=>{
  const {q,click,writes}=await setup(context,{linked:false,enabled:false});
  assert.ok(q('[data-rs=setup]'));
  q('[data-v=mail]').click();q('[data-v=tg]').click();click('save');
  await next();
  assert.match(q('.rs-err').textContent,/канал/);
  assert.equal(writes.length,0);
});
