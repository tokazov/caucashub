const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = {window:{}};
vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../../../frontend/account-metrics.js'), 'utf8'),context);
const build = (deals, userId = 12, now = '2027-01-21T00:00:00Z') =>
  structuredClone(context.window.CaucasMetrics.build(deals, userId, new Date(now)));

const deal = (id, overrides = {}) => ({
  id, shipper_id:15, carrier_id:12, status:'completed', carrier_confirmed:true, shipper_confirmed:true,
  load_from:'თბილისი', load_to:'ბათუმი', agreed_price:'900.10', currency:'GEL',
  created_at:'2026-08-13T13:00:00+00:00', completed_at:'2027-01-12T10:30:00.230125+00:00',
  ...overrides
});

test('empty account gets a six-month Tbilisi calendar with no sample metrics', () => {
  assert.deepEqual(build([], 12, '2026-12-31T20:00:00Z'), {
    months:['2026-08','2026-09','2026-10','2026-11','2026-12','2027-01'],
    rows:[], routes:[], scores:[]
  });
});

test('uses bilateral completion in Tbilisi, retaining earlier history and separating month boundaries', () => {
  const {months, rows} = build([
    deal(2,{completed_at:'2026-12-31T20:00:00Z'}),
    deal(4,{completed_at:'2026-01-10T20:30:00Z'}),
    deal(3,{completed_at:'2026-12-31T19:59:59.999999+00:00'}),
    deal(5,{completed_at:'2026-02-30T12:00:00Z'}),
    deal(6,{completed_at:'2026-06-12T13:45:00'}),
    deal(7,{completed_at:null, delivered_at:'2026-12-10T10:00:00Z'}),
    deal(8,{completed_at:'2027-02-10T10:00:00Z'}),
    deal(9,{completed_at:'not-a-date'})
  ]);
  assert.equal(months.length,13);
  assert.deepEqual(rows.map(r => [r.id,months[r.month],r.day]),[
    [4,'2026-01',11], [3,'2026-12',31], [2,'2027-01',1]
  ]);
});

test('roles come from deal participants, with no unconfirmed, duplicate or foreign rows or reviews', () => {
  const input = [
    deal(1,{carrier_confirmed:false}), deal(2,{shipper_confirmed:false}),
    deal(3,{carrier_confirmed:'false'}), deal(4,{carrier_id:15,shipper_id:16}),
    deal(5,{shipper_id:12}), deal(6,{carrier_id:null}), deal(7,{shipper_id:null}),
    ...['confirmed','loading','in_transit','delivered','disputed','canceled'].map((status,i) => deal(i+8,{status})),
    deal(14,{status:'rated'}), deal('14'), deal(15,{carrier_id:21,shipper_id:'12'})
  ].map(d => ({...d,counterparty_review:{score:4}}));
  const {rows,scores} = build(input,'12');
  assert.deepEqual(rows.map(r => [r.id,r.role]),[[14,0],[15,1]]);
  assert.deepEqual(scores,[4,4]);
  for (const invalid of [null,0,'','12foo',true,12.5,400]) {
    const other = build(input,invalid);
    assert.deepEqual([other.rows,other.scores,other.routes],[[],[],[]]);
  }
});

test('GEL and USD remain separate, fractional amounts retain cents, missing prices are not zero', () => {
  const {rows} = build([
    deal(1,{price:150,final_price_usd:300}), deal(2,{agreed_price:2.35,currency:'USD'}),
    deal(3,{agreed_price:0}), deal(4,{agreed_price:null,price:75}),
    deal(5,{agreed_price:'bad'}), deal(6,{agreed_price:-10}), deal(7,{currency:'EUR'}),
    deal(8,{currency:null}), deal(9,{agreed_price:'9999999999.99'})
  ]);
  assert.deepEqual(rows.map(r => [r.id,r.currency,r.sum,r.cents]),[
    [1,'GEL',900.10,90010],[2,'USD',2.35,235],[3,'GEL',0,0],[4,'GEL',null,null],
    [5,'GEL',null,null],[6,'GEL',null,null],[9,'GEL',9999999999.99,999999999999]
  ]);
});

test('cargo and transport share directed routes without including contacts or review comments', () => {
  const input = [
    deal(1,{deal_source:'cargo', shipper:{phone:'private'},notes:'private',
      counterparty_review:{score:5,comment:'private'},my_review:{score:2}}),
    deal(2,{deal_source:'transport', load_from:' თბილისი ', status:'rated', counterparty_review:{score:1}}),
    deal(3,{load_from:'ბათუმი', load_to:'თბილისი',counterparty_review:{score:6}}),
    deal(4,{load_from:null,load_to:null,legacy_rating:true})
  ];
  const original = structuredClone(input);
  const result = build(input);
  assert.deepEqual(result.routes,[['თბილისი','ბათუმი'],['ბათუმი','თბილისი'],['—','—']]);
  assert.deepEqual(result.rows.map(r=>r.route),[0,0,1,2]);
  assert.deepEqual(result.scores,[5,1]);
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.deepEqual(input,original);
});
