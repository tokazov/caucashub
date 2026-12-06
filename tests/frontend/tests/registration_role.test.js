import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const main=readFileSync(new URL('../../../frontend/main.js',import.meta.url),'utf8'),api=readFileSync(new URL('../../../frontend/api.js',import.meta.url),'utf8');
const fn=name=>{const start=main.search(new RegExp('(?:async )?function '+name+'\\(')),end=main.indexOf('\n}',start)+2;assert.ok(start>=0&&end>start);return main.slice(start,end);};
function harness(alias,canonical){
 const fields={},requests=[],stored=new Map(),timers=[],button={disabled:false},classes=new Set();
 for(const [id,value]of Object.entries({regName:'Synthetic registration',regEmail:'register@example.test',regPass:'SyntheticStrong39!',regPhone:'+995555000001',regRole:alias,regInn:'404123456',regOrgType:'LLC',regCity:'Тбилиси',regTruckType:'',regTonnage:'',pDate:'',pDate2:'',pPrice:''}))fields[id]={value,style:{}};
 fields.regAgree={checked:true};fields.regSuccess={style:{}};fields.postSuccess={style:{}};
 fields.postOverlay={classList:{add:value=>classes.add(value)},querySelector:()=>({})};
 const ctx={window:{},document:{getElementById:id=>fields[id]||null,querySelector:()=>button},user:null,currentUserId:null,scope:'local',lang:'ru',TRANSLATIONS:{ru:{}},_postLoadSubmitting:false,
  localStorage:{getItem:key=>stored.get(key)||null,setItem:(key,value)=>stored.set(key,value),removeItem:key=>stored.delete(key)},
  _lsSet:(key,value)=>stored.set(key,value),_genUUID:()=> 'synthetic-key',trapFocus(){},showToastWarn(){},alert:message=>{throw Error(message);},
  setTimeout:callback=>timers.push(callback),AbortSignal,
  fetch:async(url,options)=>{requests.push({url,options,body:JSON.parse(options.body)});return{ok:true,status:200,json:async()=>({token:'synthetic-token',user_id:7,role:canonical,truck_type:null,tonnage:null})};}};
 vm.createContext(ctx);vm.runInContext(api.slice(0,api.indexOf('// ── SYNC'))+';globalThis.client=CaucasAPI;',ctx);
 const helper=main.indexOf('function applyCarrierProfileDefaults(');vm.runInContext(main.slice(helper,main.indexOf('async function doLogin()',helper)),ctx);
 for(const name of ['doRegister','ensureActionRole','openPostLoad','doPostLoad'])vm.runInContext(fn(name),ctx);
 return{ctx,fields,requests,stored,classes};
}

for(const [alias,canonical]of [['shipper_company','shipper'],['shipper_person','shipper'],['carrier','carrier'],['both','both']])
test('registration '+alias+' immediately hydrates canonical '+canonical+' before any reload or profile read',async()=>{
 const h=harness(alias,canonical);await h.ctx.doRegister();assert.equal(h.requests.length,1);assert.equal(h.requests[0].body.role,alias);
 assert.equal(h.ctx.user.role,canonical);assert.equal(JSON.parse(h.stored.get('ch_user')).role,canonical);assert.equal(h.stored.get('ch_token'),'synthetic-token');
 assert.equal(h.ctx.ensureActionRole(canonical==='carrier'?'carrier':'shipper'),true);
 if(canonical!=='carrier'){h.ctx.openPostLoad();assert.equal(h.classes.has('on'),true,'A new shipper must open cargo publication immediately');}
 assert.equal(h.requests.length,1,'No reload, role change or profile read may be needed to recover the role');
});

for(const role of [undefined,null,'admin','shipper_company'])
test('API client never promotes malformed noncanonical role '+String(role),async()=>{
 const h=harness('shipper_company',role),result=await h.ctx.client.register({email:'register@example.test',password:'Synthetic39!',role:'shipper_company'});
 assert.equal(Object.hasOwn(result,'role'),false);assert.equal(h.requests.length,1);
});
