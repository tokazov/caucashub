import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const file=name=>new URL('../../../frontend/'+name,import.meta.url);
const main=readFileSync(file('main.js'),'utf8');
function fixture(t){
  const dom=new JSDOM('<div class="listing-sort"><select id="transportSort"><option>recent</option><option>low</option><option>high</option></select></div><section></section>',{runScripts:'outside-only'});
  const w=dom.window;
  t.after(()=>w.close());
  Object.assign(w,{lang:'ru',getTypeLabel:()=> 'Фургон'});
  w.eval(main.slice(main.indexOf('function esc(s) {'),main.indexOf('// ── SAFE LOCALSTORAGE')));
  w.eval(main.slice(main.indexOf('function listingOrder('),main.indexOf('function _cancelTransportRender(')));
  return w;
}

test('local sort preserves API order on reset, expiry tiers and negotiable prices',t=>{
  const w=fixture(t),select=w.document.querySelector('select');
  const offers=[{price:900},{price:0},{price:400},{price:50,dates_expired:true}];
  select.value='low';
  assert.deepEqual(Array.from(w.listingOrder(offers,true),o=>o.price),[400,900,0,50]);
  select.value='high';
  assert.deepEqual(Array.from(w.listingOrder(offers,true),o=>o.price),[900,400,0,50]);
  select.value='recent';
  assert.equal(w.listingOrder(offers,true),offers);
  assert.deepEqual(offers.map(o=>o.price),[900,0,400,50]);
  select.value='low';
  const mixed=[...offers,{price_usd:100}];
  assert.equal(w.listingOrder(mixed,true),mixed);
  assert.ok(select.parentElement.hidden);
});

test('both views use escaped public summaries, known artwork and no private contact fields',t=>{
  const w=fixture(t),section=w.document.querySelector('section');
  const props={route:'A → B',owner:'Owner',actions:'Details',when:'03.01',badges:''};
  for(const truck of [true,false]){
    const marker='<script>bad()</script>';
    section.innerHTML=w.listingBody({desc:marker,notes:marker,truck_type:'constructor',kg:2500,capacity_kg:2500,owner_phone:'PRIVATE'}, {...props,truck});
    assert.equal(section.querySelectorAll('.market-listing').length,2);
    assert.equal(section.querySelectorAll('script').length,0);
    for(const row of section.children){
      assert.ok(row.textContent.includes(marker));
      assert.ok(row.textContent.includes('2,5 т'));
      assert.ok(!row.textContent.includes('PRIVATE'));
      assert.ok(existsSync(file(row.querySelector('img').getAttribute('src').slice(1))));
    }
  }
});
