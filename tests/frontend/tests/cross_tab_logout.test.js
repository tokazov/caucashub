import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=name=>readFileSync(new URL('../../../frontend/'+name,import.meta.url),'utf8');
const api=source('api.js'), main=source('main.js');
const restore=main.slice(main.indexOf('// Восстанавливаем сессию безопасно'),main.indexOf('// Устанавливаем min дату'));
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function tab(token='session-A',kind='application'){
 const keys=new Map(),events={},calls=[];
 const localStorage={
  getItem:k=>keys.get(k)??null,
  setItem:(k,v)=>keys.set(k,v),
  removeItem:k=>keys.delete(k)
 };
 if(token)keys.set('ch_token',token);
 const addEventListener=(type,fn)=>{events[type]=fn;};
 const window={addEventListener,location:{reload:()=>calls.push('reload')}};
 const document={addEventListener,hidden:false,body:{dataset:{document:kind},
  replaceChildren:()=>calls.push('cleared')}};
 const c=vm.createContext({window,document,localStorage,AbortSignal,setTimeout:()=>{},
  fetch:()=>{throw new Error('unexpected request');},user:null,currentUserId:null,
  _lsGet:localStorage.getItem,_lsSet:localStorage.setItem,_lsDel:localStorage.removeItem,
  applyCarrierProfileDefaults(){},showUserState(){calls.push('signed-in');}});
 vm.runInContext(api.slice(0,api.indexOf('// ── SYNC'))+'\nthis.client=CaucasAPI;',c);
 return {c,keys,events,calls,storage:(key,area=localStorage)=>events.storage({key,storageArea:area})};
}

test('Other tab signs out or clears storage: clear DOM before one reload, even while hidden',()=>{
 for(const key of ['ch_token',null]){
  const {c,keys,calls,storage,events}=tab();
  c.document.hidden=true;
  keys.clear();storage(key);events.focus();events.pageshow({persisted:false});
  assert.deepEqual(calls,['cleared','reload']);
  assert.equal(c.getToken(),null);
 }
});

test('No missed sign-out on resume or before the next authenticated request',async()=>{
 for(const trigger of ['focus','pageshow','visibilitychange','request']){
  const {c,keys,calls,events}=tab();
  keys.set('ch_token','session-B');keys.set('ch_user','profile-B');
  if(trigger==='request'){
   let sent=false;
   c.fetch=()=>{sent=true;};
   assert.equal((await c.apiRequest('GET','/private')).ok,false);
   assert.equal(sent,false);
  }else events[trigger]({persisted:false});
  assert.deepEqual(calls,['cleared','reload']);
  assert.equal(c.getToken(),null);
  c.client.logout();
  assert.equal(keys.get('ch_token'),'session-B');
  assert.equal(keys.get('ch_user'),'profile-B');
 }
});

test('Ignore unrelated storage, duplicate events, current profile edits and own sign-in/out',()=>{
 const {c,keys,calls,storage,events}=tab(null);
 c.setToken('new');keys.set('ch_user','new-profile');
 storage('ch_user');storage('ch_token');storage('ch_lang');events.focus();
 assert.equal(c.getToken(),'new');
 c.setToken(null);storage(null);events.pageshow({persisted:false});
 assert.equal(c.getToken(),null);assert.deepEqual(calls,[]);
 keys.set('ch_token','remote');storage('ch_token',{});
 assert.deepEqual(calls,[]);storage('ch_token');
 assert.deepEqual(calls,['cleared','reload']);
});

test('Commercial document does not attach session listeners',()=>{
 const {events}=tab(null,'commercial');
 assert.deepEqual(events,{});
});

test('Late login or registration cannot overwrite a new session or restore after local logout',async()=>{
 for(const op of ['login','register'])for(const remote of [false,true]){
  const {c,keys,calls}=tab(null);
  const pending=Promise.withResolvers();c.fetch=()=>pending.promise;
  const auth=c.client[op]({email:'a@example.test',password:'test-only'});
  if(remote)keys.set('ch_token','session-B');else c.client.logout();
  pending.resolve({ok:true,status:200,json:async()=>({token:'session-A',user_id:1})});
  assert.equal((await auth).ok,false);
  assert.equal(keys.get('ch_token'),remote?'session-B':undefined);
  assert.deepEqual(calls,remote?['cleared','reload']:[]);
 }
});

test('A leftover profile is never a credential and an unavailable server cannot restore private UI',async()=>{
 for(const token of [null,'session-A']){
  const {c,keys,calls}=tab(token);
  keys.set('ch_user',JSON.stringify({token:'session-A',name:'A',userId:1}));
  let requests=0;
  c.fetch=async()=>{requests++;throw new Error('offline');};
  vm.runInContext(restore,c);await tick();
  assert.equal(requests,token?1:0);assert.equal(c.user,null);assert.deepEqual(calls,[]);
  assert.equal(c.getToken(),token);
 }
});

test('A new token restores only the verified account even when the old profile is still present',async()=>{
 const {c,keys,calls}=tab('session-B');
 keys.set('ch_user',JSON.stringify({name:'A',token:'session-A',phone:'old-phone',userId:1}));
 c.fetch=async(url,options)=>{
  assert.equal(options.cache,'no-store');
  assert.equal(options.headers.Authorization,'Bearer session-B');
  return {ok:true,status:200,json:async()=>({id:2,company_name:'B',email:'b@example.test'})};
 };
 vm.runInContext(restore,c);await tick();
 assert.equal(c.currentUserId,2);assert.equal(c.user.name,'B');assert.equal(c.user.phone,undefined);
 assert.equal(keys.get('ch_user').includes('old-phone'),false);
 assert.deepEqual(calls,['signed-in']);
});

test('Late denied or successful /me must never sign out or overwrite the next account',async()=>{
 for(const status of [200,401,403]){
  const {c,keys,calls}=tab();
  const delayed=Promise.withResolvers();c.fetch=()=>delayed.promise;
  vm.runInContext(restore,c);
  keys.set('ch_token','session-B');keys.set('ch_user','profile-B');
  delayed.resolve({ok:status===200,status,json:async()=>({id:1,company_name:'A'})});
  await tick();
  assert.deepEqual(calls,['cleared','reload']);
  assert.equal(keys.get('ch_token'),'session-B');assert.equal(keys.get('ch_user'),'profile-B');
  assert.equal(c.user,null);
 }
});

test('History restore rechecks the current session after removing the private document',()=>{
 for(const changed of [true,false]){
  const {keys,events,calls}=tab();
  events.pagehide({persisted:false});assert.deepEqual(calls,[]);
  events.pagehide({persisted:true});assert.deepEqual(calls,['cleared']);
  if(changed)keys.set('ch_token','session-B');
  events.pageshow({persisted:true});
  assert.equal(calls.filter(x=>x==='reload').length,1);
  assert.equal(keys.get('ch_token'),changed?'session-B':'session-A');
 }
});
