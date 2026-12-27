import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
const require=createRequire(import.meta.url),{JSDOM}=require('jsdom');
const read=path=>readFileSync(new URL('../../../'+path,import.meta.url),'utf8'),main=read('frontend/main.js');
const page=new JSDOM(read('frontend/index.html')),overlay=page.window.document.getElementById('postTransportOverlay').outerHTML;page.window.close();
const clone=value=>JSON.parse(JSON.stringify(value));
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>clone(data)});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const settle=async()=>{for(let i=0;i<50;i++)await Promise.resolve();};
const slice=(a,b)=>{const start=main.indexOf(a),end=main.indexOf(b,start);assert.ok(start>=0&&end>start);return main.slice(start,end);};
const fn=name=>{const start=main.indexOf('function '+name+'('),end=main.indexOf('\n}',start)+2;assert.ok(start>=0&&end>start);return main.slice(start,end);};
const offer=(extra={})=>({id:17,user_id:7,status:'active',is_demo:false,dates_expired:false,availability_status:'confirmed',
 from_city:'Тбилиси',to_city:'Батуми',truck_type:'tent',capacity_kg:2000,price:500,urgent:false,notes:'Private phone +995555123456',
 created_at:'2035-10-01T10:00:00Z',available_from:'2035-11-05T08:00:00Z',available_to:'2035-11-06T08:00:00Z',
 availability_confirmed_at:'2035-11-04T10:00:00Z',from_location:null,to_location:null,bumped_at:null,next_bump_at:null,can_bump:true,...extra});
const bumped=(extra={})=>offer({bumped_at:'2035-11-05T10:00:00Z',next_bump_at:'2035-11-06T10:00:00Z',can_bump:false,...extra});
function harness(t,locale='ru'){
 const dom=new JSDOM(overlay+'<div id="myTransportList"></div>',{url:'http://fixture.test/',runScripts:'outside-only'}),w=dom.window;t.after(()=>w.close());
 const calls={requests:[],warnings:[],own:0,public:0},timers=new Map();let timer=0;
 const rows=[offer(),offer({id:19,to_city:'Кутаиси'})];
 Object.assign(w,{user:{userId:7},currentUserId:7,token:'token-a',lang:locale,scope:'local',API_BASE:'http://fixture.test',_transportOfferSubmitting:false,_transportOffers:[{id:17,notes:'•••'}],
  getToken:()=>w.token,openAuth(){},showToastWarn:value=>calls.warnings.push(value),trapFocus(){},_setupCityAutocomplete(){},_lsDel(){},stopCabRefresh(){},
  esc:value=>String(value??'').replace(/[<>&"]/g,''),
  loadMyTransportOffers:async()=>{calls.own++;},loadTransportOffers:async()=>{calls.public++;},
  closeModal:id=>{w.document.getElementById(id)?.classList.remove('on');w.resetTransportOfferEditor();},
  setTimeout:(cb,ms)=>{timers.set(++timer,{cb,ms});return timer;},clearTimeout:id=>timers.delete(id)});
 w.eval(slice('const TRANSLATIONS =','function applyLang('));
 w.eval(slice('// Форма размещения транспортного предложения','\n// ═'));
 w.eval(fn('renderMyTransportOffers'));w.eval(fn('resetCabinetState'));
 w.respond=async call=>{
  if(call.url.endsWith('/api/transport/my'))return response({offers:rows});
  if(call.url.endsWith('/bump'))return response({ok:true,offer:bumped()});
  throw Error('Unexpected synthetic request '+call.url);
 };
 w.fetch=async(url,options={})=>{const call={url:String(url),options,body:options.body?JSON.parse(options.body):null};calls.requests.push(call);return w.respond(call);};
 w.renderMyTransportOffers(rows);
 return{w,calls,timers,rows,node:id=>w.document.getElementById(id),bump:()=>w.document.querySelector('[data-transport-bump-id="17"]'),
  feedback:()=>w.document.querySelector('[data-transport-bump-feedback="17"]')?.textContent||'',
  bumps:()=>calls.requests.filter(call=>call.url.endsWith('/bump')),
  draft(){w.openPostTransportOffer();for(const [id,value]of Object.entries({ptFrom:'Тбилиси',ptTo:'Батуми',ptTruckType:'tent',ptCapacity:'2000',ptDateFrom:'2035-11-05',ptDateTo:'2035-11-06',ptPrice:'500',ptNotes:'Draft note'}))this.node(id).value=value;},
  async edit(){await w.editMyTransportOffer(17);await settle();},
  runTimeout(ms){for(const entry of [...timers.values()])if(entry.ms===ms)entry.cb();},text:key=>w.TRANSLATIONS[locale][key]};
}

for(const locale of ['ru','ge'])for(const mode of ['POST','PATCH'])
test('duplicate '+mode+' shows localized recovery and opens the existing owner offer in '+locale,async t=>{
 const h=harness(t,locale);if(mode==='PATCH'){await h.edit();h.node('ptNotes').value='Changed note';}else h.draft();
 h.w.respond=async call=>call.options.method===mode?response({detail:{code:'duplicate_transport_offer',offer_id:19,private:'SQL must not display'}},409):response({offers:h.rows});
 await h.w.submitTransportOffer();const button=h.w.document.querySelector('[data-transport-duplicate-id="19"]');assert.ok(button);assert.match(h.node('ptError').textContent,locale==='ge'?/უკვე არსებობს/:/уже есть/);assert.doesNotMatch(h.node('ptError').textContent,/SQL/);
 assert.equal(h.node('ptNotes').value,mode==='PATCH'?'Changed note':'Draft note');assert.equal(h.node('postTransportSuccess').style.display,'none');
 button.click();await settle();assert.equal(h.w._editingTransportOffer.id,19);assert.equal(h.node('ptTo').value,h.rows[1].to_city);
 assert.equal(h.calls.requests.filter(call=>call.options.method===mode).length,1,'Recovery must not auto-retry publication');
});

test('invalid duplicate target stays a safe error and an old recovery button cannot replace a new draft',async t=>{
 const h=harness(t);h.draft();h.w.respond=async()=>response({detail:{code:'duplicate_transport_offer',offer_id:'https://invalid.test/'}},409);await h.w.submitTransportOffer();assert.equal(h.w.document.querySelector('[data-transport-duplicate-id]'),null);
 h.w.respond=async()=>response({detail:{code:'duplicate_transport_offer',offer_id:19}},409);await h.w.submitTransportOffer();const stale=h.w.document.querySelector('[data-transport-duplicate-id]');
 h.w.resetTransportOfferEditor(true);h.draft();const count=h.calls.requests.length;stale.click();await settle();assert.equal(h.calls.requests.length,count);assert.equal(h.w._editingTransportOffer,null);
});

test('late duplicate response cannot affect a later account or its draft',async t=>{
 const h=harness(t),held=deferred();h.draft();h.w.respond=()=>held.promise;const pending=h.w.submitTransportOffer();await settle();
 h.w.resetCabinetState();h.w.user={userId:9};h.w.token='token-b';h.draft();h.node('ptNotes').value='New account draft';held.resolve(response({detail:{code:'duplicate_transport_offer',offer_id:19}},409));await pending;
 assert.equal(h.w.document.querySelector('[data-transport-duplicate-id]'),null);assert.equal(h.node('ptNotes').value,'New account draft');
});

test('first bump sends one body-free owner POST, preserves dates and keeps raw owner data private',async t=>{
 const h=harness(t);await h.w.bumpMyTransportOffer(17);await settle();assert.equal(h.bumps().length,1);
 assert.equal(h.bumps()[0].url,'http://fixture.test/api/transport/17/bump');assert.equal(h.bumps()[0].options.method,'POST');assert.equal(h.bumps()[0].options.headers.Authorization,'Bearer token-a');assert.equal(h.bumps()[0].options.body,undefined);assert.equal(h.bumps()[0].options.redirect,'error');
 assert.equal(h.bumps()[0].options.credentials,'omit');assert.equal(h.bumps()[0].options.cache,'no-store');
 for(const key of ['created_at','available_from','available_to','availability_confirmed_at'])assert.equal(h.w._myTransportOffers[0][key],offer()[key],key+' must remain unchanged');
 assert.equal(h.w._transportOffers[0].notes,'•••');assert.match(h.feedback(),/поднято/);assert.equal(h.bump().disabled,true);assert.equal(h.calls.own,1);assert.equal(h.calls.public,1);
 assert.ok(h.w.document.querySelector('[data-transport-offer-id="17"]'));
});

test('bump confirms before a slow refresh and repeat taps stay disabled during the POST',async t=>{
 const h=harness(t),post=deferred(),refresh=deferred();h.w.respond=()=>post.promise;h.w.loadMyTransportOffers=()=>{h.calls.own++;return refresh.promise;};
 const pending=h.w.bumpMyTransportOffer(17);await settle();await h.w.bumpMyTransportOffer(17);assert.equal(h.bumps().length,1);assert.equal(h.bump().disabled,true);assert.equal(h.bump().getAttribute('aria-busy'),'true');
 h.w.renderMyTransportOffers(h.w._myTransportOffers);assert.equal(h.bump().disabled,true,'Rerender must preserve singleflight state');
 post.resolve(response({ok:true,offer:bumped()}));await pending;await settle();assert.match(h.feedback(),/поднято/);assert.equal(h.calls.public,1);assert.equal(h.bump().getAttribute('aria-busy'),null);
 refresh.reject(Error('Isolated refresh failure'));await settle();assert.match(h.feedback(),/поднято/);assert.doesNotMatch(h.feedback(),/Не удалось/);
});

for(const locale of ['ru','ge'])
test('cooldown uses the server next time and cannot send another bump in '+locale,async t=>{
 const h=harness(t,locale);h.w.respond=async()=>response({detail:{code:'bump_cooldown',next_bump_at:'2035-11-06T10:00:00Z',private:'SQL'}},429);await h.w.bumpMyTransportOffer(17);
 assert.equal(h.bump().disabled,true);assert.match(h.feedback(),locale==='ge'?/ხელახლა აწევა/:/Снова можно поднять/);assert.match(h.feedback(),/14:00/);assert.doesNotMatch(h.feedback(),/SQL/);
 assert.equal(h.bump().textContent,h.text('transport_bump'));await h.w.bumpMyTransportOffer(17);assert.equal(h.bumps().length,1);
});

for(const change of [{dates_expired:true},{availability_status:'expired'},{is_demo:true},{status:'taken'},{status:'completed'},{status:'canceled'},{can_bump:false},{user_id:9}])
test('unavailable or unowned offer never bumps '+JSON.stringify(change),async t=>{
 const h=harness(t);h.w.renderMyTransportOffers([offer(change)]);await h.w.bumpMyTransportOffer(17);assert.equal(h.bumps().length,0);
 if(change.dates_expired||change.availability_status==='expired')assert.match(h.feedback(),/Измените даты/);
 if(change.is_demo)assert.match(h.feedback(),/Демо/);
 if(change.status)assert.equal(h.bump(),null);
});

for(const [status,data]of [[401,{detail:'private'}],[403,{detail:'private'}],[500,{detail:'SQL secret'}],[200,{}],[200,{ok:true,offer:{id:17}}],[201,{ok:true,offer:bumped()}]])
test('failed or malformed bump stays safe and retryable '+status+'/'+JSON.stringify(data),async t=>{
 const h=harness(t);h.w.respond=async()=>response(data,status);await h.w.bumpMyTransportOffer(17);assert.doesNotMatch(h.feedback(),/SQL|secret|private/);assert.equal(h.bump().disabled,false);assert.notEqual(h.feedback(),'');assert.equal(h.w._myTransportOffers[0].bumped_at,null);
 h.w.respond=async()=>response({ok:true,offer:bumped()});await h.w.bumpMyTransportOffer(17);assert.match(h.feedback(),/поднято/);assert.equal(h.bumps().length,2);
});

test('server unavailable conflict disables bump without altering availability',async t=>{
 const h=harness(t);h.w.respond=async()=>response({detail:{code:'transport_offer_not_bumpable'}},409);await h.w.bumpMyTransportOffer(17);
 assert.equal(h.bump().disabled,true);assert.match(h.feedback(),/недоступно/);assert.equal(h.w._myTransportOffers[0].available_from,offer().available_from);
});

test('a browser without AbortSignal.timeout still sends and a hanging JSON body remains bounded',async t=>{
 const h=harness(t);h.w.AbortSignal.timeout=undefined;h.w.AbortController=undefined;
 h.w.respond=async()=>({ok:true,status:200,json:()=>new Promise(()=>{})});const pending=h.w.bumpMyTransportOffer(17);await settle();assert.equal(h.bumps().length,1);h.runTimeout(15000);await pending;
 assert.equal(h.bump().disabled,false);assert.match(h.feedback(),/Не удалось/);assert.equal(h.timers.size,0);
});

for(const boundary of ['logout','owner','same-object-id','token','reset'])
test('late bump cannot change a later session '+boundary,async t=>{
 const h=harness(t),held=deferred();h.w.respond=()=>held.promise;const pending=h.w.bumpMyTransportOffer(17);await settle();
 if(boundary==='logout'){h.w.resetCabinetState();h.w.user=null;h.w.token=null;}
 if(boundary==='owner')h.w.user={userId:9};if(boundary==='same-object-id')h.w.user.userId=9;if(boundary==='token')h.w.token='token-b';if(boundary==='reset')h.w.resetTransportBumpState();
 const before=h.node('myTransportList').innerHTML;held.resolve(response({ok:true,offer:bumped()}));await pending;await settle();assert.equal(h.node('myTransportList').innerHTML,before);assert.equal(h.calls.public,0);assert.equal(h.timers.size,0);
});

test('a stale owner collection read cannot undo a confirmed bump',async t=>{
 const h=harness(t),held=deferred();h.w.eval('async '+fn('loadMyTransportOffers'));const realRead=h.w.loadMyTransportOffers;
 h.w.respond=call=>call.url.endsWith('/api/transport/my')?held.promise:Promise.resolve(response({ok:true,offer:bumped()}));
 const oldRead=realRead();await settle();h.w.loadMyTransportOffers=async()=>{h.calls.own++;};await h.w.bumpMyTransportOffer(17);
 held.resolve(response({offers:[offer()]}));await oldRead;assert.equal(h.w._myTransportOffers[0].bumped_at,bumped().bumped_at);assert.equal(h.bump().disabled,true);
});

test('public transport preserves API bump ranking rather than re-sorting created dates',async()=>{
 const list={innerHTML:''},frames=[],context={window:null,document:{getElementById:id=>id==='transportList'?list:id==='sec-trucks'?{classList:{contains:()=>true}}:null},
  lang:'ru',scope:'local',getToken:()=>null,getTypeLabel:()=> 'Tent',API_BASE:'http://fixture.test',TRANSLATIONS:{ru:{}},URLSearchParams,AbortController,
  setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:cb=>{frames.push(cb);return frames.length;},cancelAnimationFrame(){}};
 context.window=context;vm.createContext(context);vm.runInContext(slice('function esc(s) {','// ── SAFE LOCALSTORAGE'),context);vm.runInContext(slice('var _transportOffers = []','// Открыть модалку отклика'),context);
 const rows=[offer({id:1,company_name:'Raised older',created_at:'2030-01-01',bumped_at:'2035-11-06T10:00:00Z'}),offer({id:2,company_name:'Newer creation',created_at:'2035-11-05'}),offer({id:3,company_name:'Expired lower',created_at:'2035-11-07',dates_expired:true})];
 context.fetch=async()=>response({offers:rows,total:3});await context.loadTransportOffers();frames.forEach(cb=>cb());
 assert.deepEqual(JSON.parse(JSON.stringify(context._transportOffers.map(row=>row.id))),[1,2,3]);assert.ok(list.innerHTML.indexOf('Raised older')<list.innerHTML.indexOf('Newer creation'),list.innerHTML.slice(0,1500));assert.ok(list.innerHTML.indexOf('Newer creation')<list.innerHTML.indexOf('Expired lower'));
});

const expiredOffer=(changes={})=>offer({dates_expired:true,availability_status:'expired',can_bump:false,
 available_from:'2030-01-01T00:00:00Z',available_to:'2030-01-02T00:00:00Z',...changes});
const renewedOffer=()=>bumped({available_from:'2035-11-05T00:00:00Z',available_to:null,last_confirmed_at:'2035-11-05T08:45:00Z'});
for(const lang of ['ru','ge'])
test('expired owner confirms just today once, without posting or bumping '+lang,async t=>{
 const h=harness(t,lang),held=deferred();
 const button=()=>h.w.document.querySelector('[data-transport-today-id="17"]');
 h.w.renderMyTransportOffers([expiredOffer()]);h.w.respond=()=>held.promise;
 assert.equal(button().textContent,h.text('transport_today'));assert.equal(h.bump(),null);
 assert.ok(h.node('myTransportList').textContent.includes(h.text('transport_expired')));
 const first=h.w.confirmMyTransportToday(17);await h.w.confirmMyTransportToday(17);await settle();
 assert.equal(button().disabled,true);assert.equal(h.calls.requests.length,1);
 const {url,options,body}=h.calls.requests[0];
 assert.ok(url.endsWith('/api/transport/17'));assert.equal(options.method,'PATCH');
 assert.equal(options.cache,'no-store');assert.deepEqual(body,{confirm_today:true});
 held.resolve(response({ok:true,offer:renewedOffer()}));await first;await settle();
 assert.equal(button(),null);assert.equal(h.bump().disabled,true);assert.ok(h.feedback().includes(h.text('transport_today_success')));
 assert.equal(h.calls.own,1);assert.equal(h.calls.public,1);
});

test('renewal conflict stays expired, and a later response cannot cross logout',async t=>{
 const h=harness(t);h.w.renderMyTransportOffers([expiredOffer()]);
 h.w.respond=async()=>response({detail:{code:'duplicate_transport_offer',offer_id:19,private:'SQL'}},409);
 await h.w.confirmMyTransportToday(17);
 assert.equal(h.feedback(),h.text('transport_today_duplicate'));assert.equal(h.w._myTransportOffers[0].dates_expired,true);
 const held=deferred();h.w.respond=()=>held.promise;const stale=h.w.confirmMyTransportToday(17);await settle();
 h.w.resetCabinetState();h.w.user=null;h.w.token=null;const before=h.node('myTransportList').innerHTML;
 held.resolve(response({ok:true,offer:renewedOffer()}));await stale;await settle();
 assert.equal(h.node('myTransportList').innerHTML,before);assert.equal(h.calls.public,0);
});

test('confirmation cannot touch future, invalid, demo, taken or foreign offers',async t=>{
 const h=harness(t);
 for(const row of [offer(),expiredOffer({capacity_valid:false}),expiredOffer({is_demo:true}),expiredOffer({status:'taken'}),expiredOffer({user_id:9})]){
  h.w.renderMyTransportOffers([row]);await h.w.confirmMyTransportToday(17);
 }
 assert.equal(h.calls.requests.length,0);
});

test('confirmation respects platform and carrier checks and handles updated terms without automatic retry',async t=>{
 const h=harness(t);h.w.renderMyTransportOffers([expiredOffer()]);
 let blocked=false;
 h.w.CaucasLegal={allowAction:()=>false,handleError:()=>{blocked=true;}};
 await h.w.confirmMyTransportToday(17);
 h.w.CaucasLegal.allowAction=()=>true;h.w.ensureActionRole=role=>role!=='carrier';
 await h.w.confirmMyTransportToday(17);assert.equal(h.calls.requests.length,0);
 h.w.ensureActionRole=()=>true;
 h.w.respond=async()=>response({detail:{code:'platform_legal_acceptance_required'}},409);
 await h.w.confirmMyTransportToday(17);assert.equal(h.calls.requests.length,1);assert.equal(blocked,true);
 assert.equal(h.feedback(),h.text('transport_today_legal'));assert.equal(h.w._myTransportOffers[0].dates_expired,true);
});

test('recheck keeps a valid availability range and does not request promotion',async t=>{
 const h=harness(t,'ge'),row=offer({availability_status:'stale',can_bump:false});
 h.w.renderMyTransportOffers([row]);
 const control=()=>h.node('myTransportList').querySelector('[data-transport-recheck-id="17"]');
 assert.equal(control().textContent,h.text('transport_recheck'));
 h.w.respond=async()=>response({ok:true,offer:offer({last_confirmed_at:'2035-11-04T10:00:00Z',can_bump:false})});
 await h.w.recheckMyTransport(17);await settle();
 assert.deepEqual(h.calls.requests[0].body,{confirm_availability:true});
 assert.equal(h.calls.requests[0].options.method,'PATCH');
 assert.equal(control(),null);assert.ok(h.feedback().includes(h.text('transport_rechecked')));
 assert.equal(h.w._myTransportOffers[0].available_to,row.available_to);
 h.w.renderMyTransportOffers([row]);
 assert.ok(!h.feedback().includes(h.text('transport_rechecked')));
 h.w.renderMyTransportOffers([offer()]);
 await h.w.recheckMyTransport(17);
 h.w.renderMyTransportOffers([expiredOffer()]);await h.w.recheckMyTransport(17);
 assert.equal(h.calls.requests.length,1);
});
