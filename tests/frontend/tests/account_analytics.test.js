const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

const read = name => fs.readFileSync(path.resolve(__dirname, '../../../frontend', name), 'utf8');
const html = read('index.html');
const scripts = ['account-metrics.js','account-analytics.js'].map(read);
const tick = () => new Promise(resolve => setImmediate(resolve));
const endpoint = offset => '/api/deals/my?limit=200&offset=' + offset;
const page = (deals, total = deals.length, offset = 0) => ({ok:true, data:{deals,total,limit:200,offset}});
const deal = (id, fields = {}) => ({
  id, carrier_id:7, shipper_id:12, status:'completed', shipper_confirmed:true, carrier_confirmed:true,
  completed_at:'2026-06-05T10:00:00Z', agreed_price:'120.50', currency:'GEL',
  load_from:'Tbilisi', load_to:'Batumi', ...fields
});

function fixture(t, responses, mobile = false) {
  const dom = new JSDOM(html, {runScripts:'outside-only', pretendToBeVisual:true, url:'https://example.test/'});
  const w = dom.window, doc = w.document, calls = [], errors = [];
  t.after(() => { w.close(); assert.deepEqual(errors,[]); });
  w.addEventListener('error', e => errors.push(e.message));
  Object.assign(w, {
    lang:'ru', user:{userId:7,role:'both'}, getToken:()=>'session-' + w.user?.userId,
    apiRequest:async (method,url) => { calls.push([method,url]); return responses.shift(); },
    esc:value => String(value ?? '').replace(/[&<>"']/g, ch => '&#'+ch.charCodeAt(0)+';'),
    matchMedia:() => ({matches:mobile, addEventListener(){}, removeEventListener(){}}),
    innerWidth:mobile ? 390 : 1280,
    scrollTo(){}
  });
  for (const source of scripts) w.eval(source);
  const root = doc.querySelector('#chAnalytics');
  const find = selector => root.querySelector(selector);
  function choose(key, value) {
    const field = find('[data-what="'+key+'"]');
    assert.ok(field, key + ' filter is present');
    field.value = String(value);
    assert.equal(field.value,String(value));
    field.dispatchEvent(new w.Event('change', {bubbles:true}));
  }
  const amount = () => parseFloat(find('.amount').textContent.replace(/\s/g,'').replace(',','.'));
  return {w,doc,calls,root,find,choose,amount,
    open:async () => { w.CaucasAnalytics.open(); await tick(); },
    close:() => w.CaucasAnalytics.close(false)};
}

test('analytics reads the complete paginated history, then switches role and currency locally', async t => {
  const first = Array.from({length:200}, (_,i) => deal(i+1,{status:'delivered',shipper_confirmed:false}));
  first[0] = deal(1);
  first[1] = deal(2,{currency:'USD',agreed_price:29});
  first[2] = deal(3,{shipper_id:7,carrier_id:12,agreed_price:74});
  first[3] = deal(4,{carrier_id:99,agreed_price:900});
  const f = fixture(t,[page(first,201),page([deal(201,{status:'rated',agreed_price:'30.75'})],201,200)]);
  await f.open();
  assert.ok(f.doc.querySelector('#analyticsOverlay.on #chAnalytics'));
  f.choose('month',-1);
  f.choose('role',0);
  f.choose('usd',0);
  assert.equal(f.amount(),151.25);
  assert.equal(f.find('.metrics .kval').textContent.trim(),'2');
  f.choose('usd',1);
  assert.equal(f.amount(),29);
  f.choose('usd',0);
  f.choose('role',1);
  assert.equal(f.amount(),74);
  assert.deepEqual(f.calls,[['GET',endpoint(0)],['GET',endpoint(200)]]);
});

test('a failed second page never shows partial figures and retry starts from page one', async t => {
  const first = Array.from({length:200}, (_,i) => deal(i+1));
  const f = fixture(t,[page(first,201), {ok:false,status:503}, page([deal(400,{agreed_price:50})])],true);
  await f.open();
  assert.equal(f.find('.amount'),null);
  f.find('[data-action="retry"]').click();
  await tick();
  assert.deepEqual(f.calls,[['GET',endpoint(0)],['GET',endpoint(200)],['GET',endpoint(0)]]);
  f.choose('month',-1);
  assert.equal(f.amount(),50);
  assert.equal(f.find('[data-action="retry"]'),null);
});

test('closing before a response arrives keeps the overlay closed and private details cleared', async t => {
  let resolve;
  const f = fixture(t,[new Promise(done => {resolve=done;})]);
  await f.open();
  assert.equal(f.calls.length,1);
  f.close();
  resolve(page([deal(1,{load_from:'OldAccountCity'})]));
  await tick();
  assert.equal(f.doc.querySelector('#analyticsOverlay.on'),null);
  assert.equal(f.find('.amount'),null);
  assert.doesNotMatch(f.root.textContent,/OldAccountCity/);
});

test('account switch during pagination stops the old session before its next request', async t => {
  let resolve;
  const f = fixture(t,[new Promise(done => {resolve=done;})]);
  await f.open();
  f.w.user = {userId:99,role:'both'};
  resolve(page(Array.from({length:200}, (_,i) => deal(i+1,{load_from:'OldAccountCity'})),201));
  await tick();
  assert.deepEqual(f.calls,[['GET',endpoint(0)]]);
  assert.equal(f.find('.amount'),null);
  assert.doesNotMatch(f.root.textContent,/OldAccountCity/);
});

test('route labels are text in both summary and details, including HTML-like city names', async t => {
  const city = 'Tbilisi <img data-attack="1" src="invalid">';
  const f = fixture(t,[page([deal(10,{load_from:city})])], true);
  await f.open();
  f.choose('month',-1);
  const route = f.find('.route[data-action="route"]');
  assert.match(route.textContent,/Tbilisi/);
  assert.equal(f.find('[data-attack]'),null);
  route.click();
  assert.match(f.find('.layer').textContent,/Tbilisi/);
  assert.equal(f.find('[data-attack]'),null);
});
