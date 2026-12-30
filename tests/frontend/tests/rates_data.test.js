import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../../../frontend/rates-data.js', import.meta.url), 'utf8');
const base = 'https://public.example.invalid';
const now = Date.parse('2026-05-13T20:00:00.000Z'); // Midnight in Tbilisi
const origin = {from_country_iso:'GE',from_city_key:'ge:tbilisi',from_city_aliases:['Tbilisi','Тбилиси','თბილისი']};
const destination = {to_country_iso:'GE',to_city_key:'ge:batumi',
  to_city_aliases:['Batum','Batumi','Батум','Батуми','ბათუმ','ბათუმი']};
const international = {route_scope:'intl',to_country_iso:'AM',to_city_key:'am:yerevan',to_city_aliases:['Yerevan','Ереван','ერევანი']};
const listing = id => ({
  ...origin, ...destination, id, user_id:id, is_demo:false, status:'active', route_scope:'local',
  price:100 + id, created_at:'2026-05-12T12:00:00.000000'
});
const offer = (id, extra = {}) => ({
  ...listing(id), from_city:'Тбилиси',to_city:'Батуми',truck_type:'tent',capacity_kg:3500,
  availability_status:'confirmed', last_confirmed_at:'2026-05-06T20:00:00+00:00', dates_expired:false,
  capacity_valid:true, available_from:'2026-05-13T20:00:00', ...extra
});
const load = (id, extra = {}) => ({
  ...listing(id), from:'თბილისი',to:'Batumi',type:'tent',kg:3500,cur:'₾',load_date:'2026-05-14', ...extra
});
const response = data => ({ok:true, json:async () => data});
function engine(fetch) {
  const window = {};
  vm.runInNewContext(code, {window, API_BASE:base, fetch, AbortController, setTimeout, clearTimeout,
    CITIES:[{name:'Батуми',nameGe:'ბათუმი'}],
    Date:class extends Date { static now() { return now; } }
  });
  return window.CaucasRatesData;
}
const local = {scope:'local',source:'transport'};
async function read(rows, source = 'transport', scope = 'local') {
  const data = {total:rows.length, [source === 'transport' ? 'offers' : 'loads']:rows};
  return (await engine(async () => response(data)).fetch({source,scope})).groups;
}

test('rates require three independent authors, choosing one latest listing even after promotion', async () => {
  const a = offer(1,{price:88,bumped_at:'2026-05-13T19:30:00Z'});
  const b = offer(2,{price:65});
  const newer = offer(3,{user_id:1,price:80,created_at:'2026-05-13T19:00:00Z'});
  const sameInstant = offer(4,{user_id:1,price:71,created_at:'2026-05-13T19:00:00Z'});
  const c = offer(5,{price:'110.20'});
  assert.equal((await read([a,b,newer,sameInstant])).length, 0);
  for (const rows of [[a,b,newer,sameInstant,c],[c,sameInstant,newer,b,a]]) {
    const [group] = await read(rows);
    assert.equal(group.n, 3);
    assert.deepEqual(Array.from(group.prices), [65,71,110.2]);
    assert.deepEqual(Array.from(group.items, item => item.id), [2,4,5]);
    assert.deepEqual([group.min,group.med,group.max], [65,71,110.2]);
    assert.equal(group.currency, '₾');
    assert.equal(group.from.ru, 'Тбилиси');
    assert.equal(group.to.ru, 'Батуми');
    assert.equal(group.to.ka, 'ბათუმი');
  }
});

test('rates separate quoted currencies in each scope and compute even medians in minor units', async () => {
  const gel = [1,2,3].map(id => offer(id,{...international,price_usd:25}));
  const usd = [150,100.11,60,100.12].map((price_usd,i) =>
    offer(i+4,{...international,price:i ? null : 0,price_usd}));
  const groups = await read([...gel,...usd],'transport','intl');
  assert.equal(groups.length, 2);
  assert.equal(groups[0].currency, '$');
  assert.equal(groups[0].med, 100.115);
  assert.equal(groups[0].items[0].raw.price_usd, 60);
  assert.equal(groups[1].currency, '₾');
  assert.equal(groups[1].med, 102);
  assert.equal(groups[1].to.ka, 'ერევანი');
  assert.equal((await read([...gel,...usd])).length, 0);
  const loads = [1,2,3].map(id => load(id,{...international}));
  const dollars = [4,5,6].map(id => load(id,{...international,cur:'$'}));
  assert.equal((await read([...loads,...dollars],'loads','intl')).length, 2);
});

test('rates never pool reverse directions, ambiguous routes, dissimilar weights or truck types', async () => {
  const reverse = {
    from_city_key:destination.to_city_key,from_city_aliases:destination.to_city_aliases,
    to_city_key:origin.from_city_key,to_city_aliases:origin.from_city_aliases
  };
  const mismatches = [
    reverse, {capacity_kg:3500.01}, {truck_type:'ref'}, {truck_type:'unknown'},
    {to_city_key:null},{from_city_key:'ge:batumi'},{from_city_key:'am:tbilisi'},
    {from_country_iso:'AM'},{route_scope:'unverified'},{route_scope:'intl'},
    {from_location:{kind:'point',label:'Warehouse',country_iso:'GE',settlement_key:null}},
    {from_city_aliases:['<img src=x>', 'street 11','town@example.invalid']}
  ];
  const rows = [offer(1),offer(2),...mismatches.map((extra,i) => offer(i+3,extra))];
  assert.equal((await read(rows)).length, 0);
  const [group] = await read([...rows,offer(30,{from_city:'თბილისი'})]);
  assert.equal(group.kg, 3500);
  assert.equal(group.type, 'tent');
  assert.equal(group.n, 3);
});

test('rates exclude inactive, test, invalid and unconfirmed transport and use the Georgian day', async () => {
  const invalid = [
    {is_demo:true},{is_demo:null},{is_test:true},{notes:'ტესტი'},{company_name:'Демо'},{notes:'Test listing'},
    {status:'taken'},{status:'canceled'},{availability_status:'stale'},{availability_status:'unconfirmed'},
    {last_confirmed_at:null},{last_confirmed_at:'2026-05-06T19:59:59Z'},{last_confirmed_at:'2026-05-14T10:00:00Z'},
    {available_from:'2026-05-13T19:59:59'},{available_from:null},{dates_expired:true},{available_to:'2026-05-13'},
    {capacity_valid:false},{capacity_kg:0},{capacity_kg:100001},{capacity_kg:3501,truck_type:'gazel'},
    {price:0},{price:null},{price:-5},{price:'123abc'},{price:5.123},{price:true},{price:Infinity},{price:1e10},
    {user_id:0},{user_id:null},{created_at:'invalid'},{created_at:'2026-02-30T00:00:00Z'}
  ];
  const rows = [offer(1),offer(2),...invalid.map((extra,i) => offer(i+3,extra))];
  assert.equal((await read(rows)).length, 0);
  const [group] = await read([...rows, offer(80,{available_from:'2026-05-12',available_to:'2026-05-14'})]);
  assert.equal(group.n, 3);
  assert.equal(group.items[0].date, '2026-05-14');
  assert.equal(group.items[0].dateEnd, undefined);
  assert.equal(group.items[2].date, '2026-05-12');
  assert.equal(group.items[2].dateEnd, '2026-05-14');
});

test('rates keep active load periods through their last day and exclude bad or missing dates', async () => {
  const invalid = [
    {load_date:null},{load_date:'2026-05-13'},{load_date_end:'2026-05-13'},{load_date_end:'2026-06-31'},
    {load_date:'2026-05-17',load_date_end:'2026-05-16'},{kg:50001},{cur:'EUR'},{price:0},{user_id:false},
    {is_demo:true},{status:'completed'},{desc:'Тестовый груз'}
  ];
  const rows = [load(1),load(2),...invalid.map((extra,i) => load(i+3,extra))];
  assert.equal((await read(rows,'loads')).length, 0);
  const [group] = await read([...rows,load(40,{load_date:'2026-05-12',load_date_end:'2026-05-14'})],'loads');
  assert.equal(group.n, 3);
  assert.equal(group.items[2].raw.user_id, 40);
  assert.equal(group.items[2].dateEnd, '2026-05-14');
});

test('rates summaries contain only city names and amounts, keeping native public details separate', async () => {
  const marker = 'Private Owner';
  const row = offer(1,{
    from_location:{kind:'point',label:marker,country_iso:'GE',settlement_key:'ge:tbilisi'},
    from_city_aliases:[marker,...origin.from_city_aliases], company_name:marker,
    owner_email:'private@example.invalid',owner_phone:'123456789',unexpected:marker
  });
  const [group] = await read([row,offer(2),offer(3)]);
  assert.equal(group.from.ru,'Тбилиси');
  assert.doesNotMatch(JSON.stringify(group),/Private Owner|owner_|user_id|private@|123456789/);
  const item = group.items[0];
  assert.equal(item.raw.id,1);
  assert.equal(item.raw.company_name, marker);
  assert.equal(item.raw.from_city, 'Тбилиси');
  assert.equal('owner_phone' in item.raw, false);
  assert.equal('owner_email' in item.raw, false);
  assert.equal('unexpected' in item.raw, false);
});

test('rates read all pages only on the requested public endpoint with no credentials or cached result', async () => {
  for (const source of ['loads','transport']) {
    const rows = Array.from({length:201},(_,i) => (source === 'transport' ? offer : load)(i+1,
      {user_id:i === 200 ? 3 : 1 + i%2}));
    const offsets = [];
    const api = engine(async (url, options) => {
      const u = new URL(url);
      assert.equal(u.origin, base);
      assert.equal(u.pathname, '/api/' + source + '/');
      assert.equal(u.searchParams.get('scope'),'local');
      assert.equal(u.searchParams.get('available_only'),source === 'transport' ? 'true' : null);
      assert.equal(options.method,'GET');
      assert.equal(options.credentials,'omit');
      assert.equal(options.cache,'no-store');
      assert.equal(options.redirect,'error');
      assert.equal(options.headers, undefined);
      const offset = +u.searchParams.get('offset'), size = +u.searchParams.get('limit');
      offsets.push(offset);
      return response({offset,total:rows.length,[source === 'transport' ? 'offers' : 'loads']:rows.slice(offset,offset+size)});
    });
    const result = await api.fetch({scope:'local',source});
    assert.equal(result.updatedAt,now);
    assert.equal(result.groups[0].n,3);
    assert.deepEqual(offsets,[0,200]);
  }
});

test('rates reject failed, invalid, changed, repeated or incomplete pages and propagate cancellation', async () => {
  const rows = Array.from({length:200},(_,i) => offer(i+1));
  for (const page of [
    {ok:false},response(null),response({offers:[]}),response({offers:[],total:1}),
    response({offers:[],total:9999999}),response({offers:[offer(1),offer(1)],total:2}),
    response({offers:[offer(1)],total:1,offset:2})
  ]) await assert.rejects(engine(async () => page).fetch(local));
  for (const second of [{offers:[offer(201)],total:202},{offers:[offer(200)],total:201},{offers:[],total:201}]) {
    let calls = 0;
    const api = engine(async () => response(calls++ === 0 ? {offers:rows,total:201} : second));
    await assert.rejects(api.fetch(local));
    assert.equal(calls,2);
  }
  assert.equal((await read([])).length,0);
  const controller = new AbortController();
  const api = engine(async (url,options) => new Promise((resolve,reject) => {
    options.signal.addEventListener('abort',() => reject(options.signal.reason),{once:true});
  }));
  const pending = api.fetch({...local,signal:controller.signal});
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  await assert.rejects(api.fetch({...local,source:'orders'}),/Invalid rates feed/);
  await assert.rejects(api.fetch({...local,scope:'other'}),/Invalid rates feed/);
});
