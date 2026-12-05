import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url),{JSDOM}=require('jsdom');
const read=path=>readFileSync(new URL('../../../'+path,import.meta.url),'utf8');
const main=read('frontend/main.js'),html=read('frontend/index.html');
const section=(from,to)=>{
  const start=main.indexOf(from),end=main.indexOf(to,start);
  assert.ok(start>=0&&end>start);return main.slice(start,end);
};
const fields=[['ptNotes','ptNotesPrivacyHint'],['pDesc','pDescPrivacyHint']];

function harness(t){
  const source=new JSDOM(html);
  const forms=['postOverlay','postTransportOverlay'].map(id=>source.window.document.getElementById(id).outerHTML).join('');
  source.window.close();
  const dom=new JSDOM(forms,{url:'http://fixture.test/',runScripts:'outside-only'}),w=dom.window;
  t.after(()=>w.close());
  Object.assign(w,{lang:'ru',scope:'local',_applyPaywallLang(){}});
  w.eval(section('const TRANSLATIONS =','function applyLang('));
  w.eval(section('function applyLang(l) {','function setLang('));
  return w;
}

for(const locale of ['ru','ge'])test('publication phone hints explain privacy in '+locale+' without changing either draft',t=>{
  const w=harness(t),draft='Связь: +995 555 000 000; 2500 кг';
  for(const [id]of fields)w.document.getElementById(id).value=draft;
  w.applyLang(locale);
  for(const [id,hintId]of fields){
    const input=w.document.getElementById(id),hint=w.document.getElementById(hintId);
    assert.equal(input.value,draft,'Language and privacy hints must preserve the owner draft');
    assert.equal(hint.textContent,w.TRANSLATIONS[locale].public_phone_text_hint);
    assert.equal(input.getAttribute('aria-describedby'),hint.id);
    assert.equal(input.parentElement,hint.parentElement);
    assert.equal(input.nextElementSibling,hint);
    assert.equal(hint.hidden,false);
    assert.equal(input.type,'text');
    if(locale==='ge'){assert.match(hint.textContent,/[ა-ჰ]/u);assert.doesNotMatch(hint.textContent,/[А-Яа-яЁё]/u);}
    else assert.match(hint.textContent,/Телефоны.+скрываются.+профиле/u);
  }
  w.applyLang(locale==='ru'?'ge':'ru');
  for(const [id]of fields)assert.equal(w.document.getElementById(id).value,draft);
});

test('the transport public renderer preserves the neutral server mask and escapes surrounding notes',t=>{
  const dom=new JSDOM('<section id="sec-trucks" class="active"></section><div id="transportList"></div><div id="transportCount"></div>',
    {url:'http://fixture.test/',runScripts:'outside-only'}),w=dom.window;
  t.after(()=>w.close());
  Object.assign(w,{lang:'ge',scope:'local',getToken:()=>null,getTypeLabel:()=> 'ფურგონი',
    requestAnimationFrame:callback=>{callback();return null;},cancelAnimationFrame(){}});
  w.eval(section('const TRANSLATIONS =','function applyLang('));
  w.eval(section('function esc(s) {','// ── SAFE LOCALSTORAGE'));
  w.eval(section('var _transportOffers = []','// Открыть модалку отклика'));
  const notes='Готов к загрузке · ••• · 2500 кг <b>без звонка</b>';
  w._transportOffers=[{id:17,user_id:7,from_city:'თბილისი',to_city:'ბათუმი',truck_type:'gazel',capacity_kg:2500,notes}];
  w._transportTotal=1;w.renderTransportOffers();
  const card=w.document.querySelector('.transport-card');
  assert.ok(card);assert.ok(card.textContent.includes(notes));
  assert.equal(card.querySelector('b'),null);
  assert.equal(card.querySelector('a[href^="tel:"]'),null);
  assert.ok(card.querySelector('.row-desktop .route'));
  assert.ok(card.querySelector('.row-mobile .card-route-new'));
});
