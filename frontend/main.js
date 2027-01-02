// ═══════════════════════════════════════════════════════
// CaucasHub.ge — main.js
// Весь JS фронтенда (кроме api.js и ai-dispatcher.js)
// 
// СТРУКТУРА:
//   1. LocalStorage helpers (_lsSet, _lsGet, _lsDel)
//   2. Адресный поиск (addrSearch, selectAddr)
//   3. Города и карта (filterCity, showRouteMap)
//   4. Подписки и доступ (canSeeContact, canRespond)
//   5. Рендер грузов (renderLoads, renderTrucks)
//   6. Отклики (doRespond, addToOrders, acceptResponse)
//   7. Кабинет (showCabinet, switchCabTab, loadCabinetData)
//   8. Авторизация (openAuth, doLogin, doRegister)
//   9. Размещение груза (openPostLoad, doPostLoad)
//  10. Сделки (renderDealCard, loadDeals)
//  11. Уведомления (pushNotif, _renderOrders)
//  12. Навигация (showSection, setScope, setLang)
// ═══════════════════════════════════════════════════════

// ── Password strength indicator (Фикс 4) ─────────────
const _WEAK_PASS = new Set(["password","password1","123456","12345678","qwerty","abc123",
  "letmein","monkey","iloveyou","master","sunshine","passw0rd","shadow","123123",
  "superman","football","welcome","hello","hello123","admin","root","test","demo",
  "pass","pass123","qwerty123","1q2w3e4r","qwertyuiop"]);

function updatePassStrength(val, barId) {
  const bar = document.getElementById(barId);
  if (!bar) return;
  const inner = bar.firstElementChild;
  if (!inner) return;
  const v = val || '';
  let score = 0;
  if (v.length >= 8) score++;
  if (v.length >= 12) score++;
  if (/[A-Z]/.test(v)) score++;
  if (/[0-9]/.test(v)) score++;
  if (/[^A-Za-z0-9]/.test(v)) score++;
  if (_WEAK_PASS.has(v.toLowerCase())) score = 0;
  const pct = Math.min(100, score * 20) + '%';
  const color = score <= 1 ? '#e74c3c' : score <= 2 ? '#f39c12' : score <= 3 ? '#f7b731' : '#2ecc71';
  inner.style.width = v.length > 0 ? pct : '0';
  inner.style.background = color;
}
window.updatePassStrength = updatePassStrength;

// ── XSS ESCAPE (Part A security fix) ────────────────
/**
 * esc(s) — экранирует пользовательский контент для безопасной вставки в innerHTML.
 * Заменяет &, <, >, ", ' на HTML-entities.
 * Использовать для: имён, описаний, городов, телефонов, email, любых строк из БД.
 */
function esc(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}
function publicUserName(name,userId){
  return typeof window!=='undefined'&&typeof window.CaucasPublicProfile?.link==='function'
    ?window.CaucasPublicProfile.link(name,userId):esc(name);
}

// ── SAFE LOCALSTORAGE ─────────────────────────────────
function _lsSet(k,v){try{localStorage.setItem(k,v);}catch(e){window["_ls_"+k]=v;}}
function _lsGet(k){try{return localStorage.getItem(k);}catch(e){return window["_ls_"+k]||null;}}
function _lsDel(k){try{localStorage.removeItem(k);}catch(e){delete window["_ls_"+k];}}
let _myLoads = [];
let _deals   = []; // сделки из API
// ── ADDRESS AUTOCOMPLETE (Nominatim) ─────────────────
let addrTimers={};
let addrRequests={};
let addrSelected={pFrom:null, pTo:null};

function geocodedPublicationAddress(obj){
  const get=path=>typeof obj.properties?.get==='function'?obj.properties.get(path):undefined;
  const metadata=get('metaDataProperty.GeocoderMetaData')||{};
  const address=obj.address||metadata.address||{};
  const localities=typeof obj.getLocalities==='function'?obj.getLocalities():[];
  const components=metadata.Address?.Components||[];
  const locality=components.find(part=>part.kind==='locality');
  const city=String(address.city||address.town||address.village||
    localities?.[0]||locality?.name||'').trim();
  const addr=String(typeof obj.getAddressLine==='function'?obj.getAddressLine():obj.display_name||'').trim();
  const rawId=obj.city_id??(obj.canonical_key?obj.id:null);
  return {addr,city,
    city_id:Number.isSafeInteger(Number(rawId))&&Number(rawId)>0?Number(rawId):null,
    canonical_key:typeof obj.canonical_key==='string'?obj.canonical_key:null};
}

function addrSearch(field, val){
  if(window.CaucasLocations){addrSelected[field]=null;return window.CaucasLocations.search(field,val);}
  clearTimeout(addrTimers[field]);
  addrSelected[field]=null;
  const revision=(addrRequests[field]||0)+1;
  addrRequests[field]=revision;
  const requestedScope=scope;
  const current=()=>addrRequests[field]===revision&&scope===requestedScope&&
    document.getElementById(field+'Addr')?.value.trim()===val.trim();
  const coordEl=document.getElementById('coordsP'+(field==='pFrom'?'From':'To'));
  if(coordEl)coordEl.style.display='none';
  const dropId='dropP'+field.slice(1,2).toUpperCase()+field.slice(2);
  const drop=document.getElementById('drop'+field.slice(0,1).toUpperCase()+field.slice(1).replace('p','P'));
  const dropEl=document.getElementById('dropP'+(field==='pFrom'?'From':'To'));
  if(!dropEl) return;
  if(val.trim().length<2){dropEl.classList.remove('open');return;}
  dropEl.innerHTML='<div class="addr-loading">🔍 Ищем адрес...</div>';
  dropEl.classList.add('open');
  addrTimers[field]=setTimeout(()=>{
    loadYmapsLazy(()=>{ ymaps.ready(()=>{
      ymaps.geocode(requestedScope==='intl'?val:val+', Грузия',{results:6,lang:'ru_RU'}).then(res=>{
        if(!current())return;
        const objs=res.geoObjects;
        if(!objs.getLength()){
          dropEl.innerHTML='<div class="addr-loading">Ничего не найдено</div>';
          return;
        }
        let html='';
        window._addrCache = window._addrCache || {};
        let _addrIdx = 0;
        objs.each(obj=>{
          const fullAddr=obj.getAddressLine();
          const name=obj.properties.get('name')||fullAddr.split(',')[0];
          const sub=fullAddr.split(',').slice(1,3).join(',').trim();
          const coords=obj.geometry.getCoordinates();
          // XSS-2 fix: store data in cache, pass only key to onmousedown
          const key = field + '_' + Date.now() + '_' + (_addrIdx++);
          window._addrCache[key] = {name,...geocodedPublicationAddress(obj),lat:coords[0],lng:coords[1]};
          html+=`<div class="addr-item" data-key="${esc(key)}" onmousedown="selectAddrByKey('${esc(field)}',this.dataset.key)"><div class="addr-main">${esc(name)}</div><div class="addr-sub">${esc(sub)}</div></div>`;
        });
        dropEl.innerHTML=html;
      }).catch(()=>{
        if(!current())return;
        dropEl.innerHTML='<div class="addr-loading">Ошибка геокодера</div>';
      });
    }); }); // ymaps.ready + loadYmapsLazy
  },400);
}

// XSS-2: safe wrapper — retrieves cached addr data by key, no user data in onclick
function selectAddrByKey(field, key) {
  const a = window._addrCache && window._addrCache[key];
  if (!a) return;
  selectAddr(field, a.addr||a.name, a.lat, a.lng, a);
}
window.selectAddrByKey = selectAddrByKey;

function selectAddr(field, addr, lat, lng, metadata){
  const inputId=field+'Addr';
  const dropId='dropP'+(field==='pFrom'?'From':'To');
  const coordId='coordsP'+(field==='pFrom'?'From':'To');
  document.getElementById(inputId).value=addr.replace(/`/g,"'");
  document.getElementById(dropId).classList.remove('open');
  const coordEl=document.getElementById(coordId);
  coordEl.textContent=`✅ Координаты: ${parseFloat(lat).toFixed(4)}, ${parseFloat(lng).toFixed(4)}`;
  coordEl.style.display='block';
  // Street/road names are display labels, never a populated locality.
  const parts=addr.replace(/`/g,"'").split(',').map(s=>s.trim());
  // Ищем известные города Грузии в адресе
  // Расширенный список городов — используем CITIES если доступны
  const knownCities = typeof CITIES !== 'undefined'
    ? CITIES.map(c => c.name)
    : ['Тбилиси','Батуми','Кутаиси','Рустави','Зугдиди','Гори','Поти','Мцхета','Сенаки','Боржоми','Ахалцихе','Телави','Сигнахи','Хашури','Кобулети','Озургети','Марнеули','Самтредиа','Ткибули','Сагареджо','Гурджаани','Кварели','Лагодехи','Дедоплисцкаро','Цхинвали','Каспи','Мцхета','Ахмета'];
  let cityName=metadata?.city||'';
  if(!metadata){
    cityName=parts.find(p=>knownCities.some(c=>p.toLowerCase()===c.toLowerCase()))||'';
  }
  addrSelected[field]={addr:addr.replace(/`/g,"'"),city:cityName,lat:parseFloat(lat),lng:parseFloat(lng),
    city_id:metadata?.city_id??null,canonical_key:metadata?.canonical_key||null};

  // Если оба адреса выбраны — показываем мини-карту
  if(addrSelected.pFrom&&addrSelected.pTo){
    selectedFrom=addrSelected.pFrom;
    selectedTo=addrSelected.pTo;
  }
}
function closeAddrDrop(field){
  const dropId='dropP'+(field==='pFrom'?'From':'To');
  const el=document.getElementById(dropId);
  if(el) el.classList.remove('open');
}

// ── CITIES ───────────────────────────────────────────
// nameGe — официальное грузинское название города
const CITIES = [
  // Грузия — все города и посёлки
  {name:'Тбилиси', nameGe:'თბილისი', lat:41.6938, lng:44.8015, region:'Тбилиси'},
  {name:'Рустави', nameGe:'რუსთავი', lat:41.55, lng:45.0, region:'Квемо Картли'},
  {name:'Марнеули', nameGe:'მარნეული', lat:41.4667, lng:44.8, region:'Квемо Картли'},
  {name:'Болниси', nameGe:'ბოლნისი', lat:41.45, lng:44.5167, region:'Квемо Картли'},
  {name:'Гардабани', nameGe:'გარდაბანი', lat:41.35, lng:45.0833, region:'Квемо Картли'},
  {name:'Дманиси', nameGe:'დმანისი', lat:41.3333, lng:44.2, region:'Квемо Картли'},
  {name:'Тетри Цкаро', nameGe:'თეთრი წყარო', lat:41.55, lng:44.4667, region:'Квемо Картли'},
  {name:'Цалка', nameGe:'წალკა', lat:41.5833, lng:44.1, region:'Квемо Картли'},
  {name:'Манглиси', nameGe:'მანგლისი', lat:41.6833, lng:44.4167, region:'Квемо Картли'},
  {name:'Казрети', nameGe:'ყაზრეთი', lat:41.4, lng:44.4167, region:'Квемо Картли'},
  {name:'Мцхета', nameGe:'მცხეთა', lat:41.8451, lng:44.7201, region:'Мцхета-Мтианети'},
  {name:'Душети', nameGe:'დუშეთი', lat:42.0833, lng:44.7, region:'Мцхета-Мтианети'},
  {name:'Пасанаури', nameGe:'პასანაური', lat:42.35, lng:44.6833, region:'Мцхета-Мтианети'},
  {name:'Жинвали', nameGe:'ჟინვალი', lat:42.15, lng:44.8333, region:'Мцхета-Мтианети'},
  {name:'Степанцминда', nameGe:'სტეფანწმინდა', lat:42.6583, lng:44.6397, region:'Мцхета-Мтианети'},
  {name:'Ананури', nameGe:'ანანური', lat:42.0667, lng:44.7, region:'Мцхета-Мтианети'},
  {name:'Млета', nameGe:'მლეთა', lat:42.45, lng:44.5333, region:'Мцхета-Мтианети'},
  {name:'Ахалгори', nameGe:'ახალგორი', lat:42.2833, lng:44.5667, region:'Мцхета-Мтианети'},
  {name:'Гудаури', nameGe:'გუდაური', lat:42.4833, lng:44.4833, region:'Мцхета-Мтианети'},
  {name:'Телави', nameGe:'თელავი', lat:41.92, lng:45.48, region:'Кахетия'},
  {name:'Ахмета', nameGe:'ახმეტა', lat:42.03, lng:45.21, region:'Кахетия'},
  {name:'Сигнахи', nameGe:'სიღნაღი', lat:41.6167, lng:45.9167, region:'Кахетия'},
  {name:'Гурджаани', nameGe:'გურჯაანი', lat:41.7453, lng:45.7931, region:'Кахетия'},
  {name:'Кварели', nameGe:'ყვარელი', lat:41.9667, lng:45.8167, region:'Кахетия'},
  {name:'Лагодехи', nameGe:'ლაგოდეხი', lat:41.8333, lng:46.2833, region:'Кахетия'},
  {name:'Дедоплисцкаро', nameGe:'დედოფლისწყარო', lat:41.4667, lng:46.1, region:'Кахетия'},
  {name:'Сагареджо', nameGe:'საგარეჯო', lat:41.7333, lng:45.3333, region:'Кахетия'},
  {name:'Цинандали', nameGe:'წინანდალი', lat:41.85, lng:45.5167, region:'Кахетия'},
  {name:'Напареули', nameGe:'ნაფარეული', lat:41.8833, lng:45.65, region:'Кахетия'},
  {name:'Тианети', nameGe:'თიანეთი', lat:42.1167, lng:45.0167, region:'Кахетия'},
  {name:'Бодбе', nameGe:'ბოდბე', lat:41.6667, lng:45.8833, region:'Кахетия'},
  {name:'Шилда', nameGe:'შილდა', lat:41.95, lng:45.95, region:'Кахетия'},
  {name:'Велисцихе', nameGe:'ველისციხე', lat:41.8, lng:45.3833, region:'Кахетия'},
  {name:'Матани', nameGe:'მატანი', lat:41.9, lng:45.6333, region:'Кахетия'},
  {name:'Гори', nameGe:'გორი', lat:41.985, lng:44.1114, region:'Шида Картли'},
  {name:'Хашури', nameGe:'ხაშური', lat:41.9908, lng:43.5975, region:'Шида Картли'},
  {name:'Каспи', nameGe:'კასპი', lat:41.9167, lng:44.4167, region:'Шида Картли'},
  {name:'Карели', nameGe:'ქარელი', lat:41.9667, lng:43.8167, region:'Шида Картли'},
  {name:'Цхинвали', nameGe:'ცხინვალი', lat:42.2167, lng:43.9667, region:'Шида Картли'},
  {name:'Сурами', nameGe:'სურამი', lat:42.0333, lng:43.55, region:'Шида Картли'},
  {name:'Агара', nameGe:'აგარა', lat:41.9167, lng:43.7333, region:'Шида Картли'},
  {name:'Хвелосани', nameGe:'ხველოსანი', lat:41.9833, lng:43.9, region:'Шида Картли'},
  {name:'Ахалцихе', nameGe:'ახალციხე', lat:41.6397, lng:42.9844, region:'Самцхе-Джавахети'},
  {name:'Боржоми', nameGe:'ბორჯომი', lat:41.8333, lng:43.3833, region:'Самцхе-Джавахети'},
  {name:'Аспиндза', nameGe:'ასპინძა', lat:41.5333, lng:43.25, region:'Самцхе-Джавахети'},
  {name:'Адигени', nameGe:'ადიგენი', lat:41.65, lng:42.7833, region:'Самцхе-Джавахети'},
  {name:'Ниноцминда', nameGe:'ნინოწმინდა', lat:41.2167, lng:43.5833, region:'Самцхе-Джавахети'},
  {name:'Ахалкалаки', nameGe:'ახალქალაქი', lat:41.4, lng:43.4833, region:'Самцхе-Джавахети'},
  {name:'Абастумани', nameGe:'აბასთუმანი', lat:41.7333, lng:42.8333, region:'Самцхе-Джавахети'},
  {name:'Бакуриани', nameGe:'ბაკურიანი', lat:41.75, lng:43.5167, region:'Самцхе-Джавахети'},
  {name:'Вале', nameGe:'ვალე', lat:41.55, lng:43.15, region:'Самцхе-Джавахети'},
  {name:'Хертвиси', nameGe:'ხერთვისი', lat:41.5667, lng:43.1167, region:'Самцхе-Джавахети'},
  {name:'Вардзиа', nameGe:'ვარძია', lat:41.3833, lng:43.2333, region:'Самцхе-Джавахети'},
  {name:'Поцхо-Эцери', nameGe:'პოცხო-ეწერი', lat:41.6833, lng:42.9167, region:'Самцхе-Джавахети'},
  {name:'Кутаиси', nameGe:'ქუთაისი', lat:42.2679, lng:42.7181, region:'Имеретия'},
  {name:'Самтредиа', nameGe:'სამტრედია', lat:42.15, lng:42.35, region:'Имеретия'},
  {name:'Зестафони', nameGe:'ზესტაფონი', lat:42.1, lng:43.05, region:'Имеретия'},
  {name:'Ткибули', nameGe:'ტყიბული', lat:42.35, lng:42.9833, region:'Имеретия'},
  {name:'Тержола', nameGe:'თერჯოლა', lat:42.1167, lng:43.0, region:'Имеретия'},
  {name:'Сачхере', nameGe:'საჩხერე', lat:42.35, lng:43.4, region:'Имеретия'},
  {name:'Чиатура', nameGe:'ჭიათურა', lat:42.2833, lng:43.2833, region:'Имеретия'},
  {name:'Хони', nameGe:'ხონი', lat:42.3167, lng:42.6, region:'Имеретия'},
  {name:'Багдати', nameGe:'ბაღდათი', lat:42.0833, lng:42.8333, region:'Имеретия'},
  {name:'Вани', nameGe:'ვანი', lat:42.1, lng:42.5167, region:'Имеретия'},
  {name:'Харагаули', nameGe:'ხარაგაული', lat:42.0167, lng:43.2, region:'Имеретия'},
  {name:'Цхалтубо', nameGe:'წყალტუბო', lat:42.35, lng:42.6, region:'Имеретия'},
  {name:'Шорапани', nameGe:'შორაპანი', lat:42.15, lng:43.1, region:'Имеретия'},
  {name:'Зеда Горди', nameGe:'ზედა გორდი', lat:42.2167, lng:42.55, region:'Имеретия'},
  {name:'Симонети', nameGe:'სიმონეთი', lat:42.0667, lng:43.15, region:'Имеретия'},
  {name:'Озургети', nameGe:'ოზურგეთი', lat:41.9333, lng:42.0, region:'Гурия'},
  {name:'Ланчхути', nameGe:'ლანჩხუთი', lat:41.9833, lng:42.25, region:'Гурия'},
  {name:'Чохатаури', nameGe:'ჩოხატაური', lat:41.9667, lng:42.4333, region:'Гурия'},
  {name:'Шекветили', nameGe:'შეკვეთილი', lat:41.7667, lng:41.9667, region:'Гурия'},
  {name:'Уреки', nameGe:'ურეკი', lat:41.95, lng:41.95, region:'Гурия'},
  {name:'Набегови', nameGe:'ნაბეღვი', lat:41.9167, lng:42.15, region:'Гурия'},
  {name:'Лигонаки', nameGe:'ლიგონაქი', lat:41.8833, lng:42.1833, region:'Гурия'},
  {name:'Батуми', nameGe:'ბათუმი', lat:41.6168, lng:41.6367, region:'Аджария'},
  {name:'Кобулети', nameGe:'ქობულეთი', lat:41.8167, lng:41.7833, region:'Аджария'},
  {name:'Хуло', nameGe:'ხულო', lat:41.5833, lng:42.4833, region:'Аджария'},
  {name:'Шуахеви', nameGe:'შუახევი', lat:41.5, lng:42.3833, region:'Аджария'},
  {name:'Кеда', nameGe:'კედა', lat:41.45, lng:42.2667, region:'Аджария'},
  {name:'Сарпи', nameGe:'სარფი', lat:41.4, lng:41.55, region:'Аджария'},
  {name:'Гонио', nameGe:'გონიო', lat:41.5, lng:41.6167, region:'Аджария'},
  {name:'Чакви', nameGe:'ჩაქვი', lat:41.6833, lng:41.6833, region:'Аджария'},
  {name:'Цихисдзири', nameGe:'ციხისძირი', lat:41.7167, lng:41.7, region:'Аджария'},
  {name:'Квариати', nameGe:'კვარიათი', lat:41.55, lng:41.5833, region:'Аджария'},
  {name:'Махинджаури', nameGe:'მახინჯაური', lat:41.65, lng:41.65, region:'Аджария'},
  {name:'Зеленый Мыс', nameGe:'მწვანე კონცხი', lat:41.6667, lng:41.6333, region:'Аджария'},
  {name:'Диди Аджара', nameGe:'დიდი აჭარა', lat:41.5667, lng:42.5833, region:'Аджария'},
  {name:'Зугдиди', nameGe:'ზუგდიდი', lat:42.5082, lng:41.8709, region:'Самегрело'},
  {name:'Поти', nameGe:'ფოთი', lat:42.15, lng:41.6667, region:'Самегрело'},
  {name:'Сенаки', nameGe:'სენაკი', lat:42.2667, lng:42.0667, region:'Самегрело'},
  {name:'Хоби', nameGe:'ხობი', lat:42.3167, lng:41.9, region:'Самегрело'},
  {name:'Абаша', nameGe:'აბაშა', lat:42.2, lng:42.2, region:'Самегрело'},
  {name:'Мартвили', nameGe:'მარტვილი', lat:42.4333, lng:42.35, region:'Самегрело'},
  {name:'Чхороцку', nameGe:'ჩხოროწყუ', lat:42.4667, lng:42.1667, region:'Самегрело'},
  {name:'Цаленджиха', nameGe:'წალენჯიხა', lat:42.6, lng:42.0667, region:'Самегрело'},
  {name:'Анаклиа', nameGe:'ანაკლია', lat:42.3833, lng:41.5667, region:'Самегрело'},
  {name:'Джвари', nameGe:'ჯვარი', lat:42.6833, lng:42.15, region:'Самегрело'},
  {name:'Ингири', nameGe:'ინგირი', lat:42.45, lng:41.8333, region:'Самегрело'},
  {name:'Амбролаури', nameGe:'ამბროლაური', lat:42.5167, lng:43.15, region:'Рача-Лечхуми'},
  {name:'Они', nameGe:'ონი', lat:42.5833, lng:43.4333, region:'Рача-Лечхуми'},
  {name:'Цагери', nameGe:'წაგერი', lat:42.5667, lng:42.7167, region:'Рача-Лечхуми'},
  {name:'Лентехи', nameGe:'ლენტეხი', lat:42.7833, lng:42.7167, region:'Рача-Лечхуми'},
  {name:'Шови', nameGe:'შოვი', lat:42.65, lng:43.5, region:'Рача-Лечхуми'},
  {name:'Цхваришвилеби', nameGe:'ცხვარიჭმელი', lat:42.55, lng:43.0667, region:'Рача-Лечхуми'},
  {name:'Местиа', nameGe:'მესტია', lat:43.05, lng:42.7167, region:'Сванети'},
  {name:'Ушгули', nameGe:'უშგული', lat:43.1167, lng:42.8667, region:'Сванети'},
  {name:'Хаиши', nameGe:'ხაიში', lat:42.8167, lng:42.4833, region:'Сванети'},
  {name:'Лесели', nameGe:'ლეჩხუმი', lat:42.7, lng:42.8, region:'Сванети'},
  {name:'Мазери', nameGe:'მაზერი', lat:43.1167, lng:42.6667, region:'Сванети'},
  {name:'край Кахетия', nameGe:'კახეთის მხარე', lat:41.8, lng:45.5, region:'Кахетия'},
  {name:'край Имеретия', nameGe:'იმერეთის მხარე', lat:42.2, lng:42.9, region:'Имеретия'},
  {name:'край Аджария', nameGe:'აჭარის მხარე', lat:41.6, lng:42.0, region:'Аджария'},
  {name:'край Самегрело', nameGe:'სამეგრელოს მხარე', lat:42.3, lng:41.9, region:'Самегрело'},
  {name:'край Самцхе-Джавахети', nameGe:'სამცხე-ჯავახეთის მხარე', lat:41.5, lng:43.3, region:'Самцхе-Джавахети'},
  {name:'край Шида Картли', nameGe:'შიდა ქართლის მხარე', lat:41.95, lng:44.0, region:'Шида Картли'},
  {name:'край Квемо Картли', nameGe:'ქვემო ქართლის მხარე', lat:41.5, lng:44.7, region:'Квемо Картли'},
  {name:'край Мцхета-Мтианети', nameGe:'მცხეთა-მთიანეთის მხარე', lat:42.0, lng:44.7, region:'Мцхета-Мтианети'},
  {name:'край Гурия', nameGe:'გურიის მხარე', lat:41.95, lng:42.1, region:'Гурия'},
  {name:'край Рача-Лечхуми', nameGe:'რაჭა-ლეჩხუმის მხარე', lat:42.55, lng:43.1, region:'Рача-Лечхуми'},
  {name:'край Сванети', nameGe:'სვანეთის მხარე', lat:43.0, lng:42.7, region:'Сванети'},
  // Россия
  {name:'Измир', nameGe:'იზმირი', lat:38.4192, lng:27.1287, region:'Турция 🇹🇷'},
  {name:'Бурса', nameGe:'ბურსა', lat:40.1885, lng:29.061, region:'Турция 🇹🇷'},
  {name:'Адана', nameGe:'ადანა', lat:37.0, lng:35.3213, region:'Турция 🇹🇷'},
  {name:'Газиантеп', nameGe:'გაზიანთეფი', lat:37.0662, lng:37.3833, region:'Турция 🇹🇷'},
  {name:'Мерсин', nameGe:'მერსინი', lat:36.8121, lng:34.6415, region:'Турция 🇹🇷'},
  {name:'Конья', nameGe:'ქონია', lat:37.8667, lng:32.4833, region:'Турция 🇹🇷'},
  {name:'Эрзурум', nameGe:'ერზრუმი', lat:39.9055, lng:41.2658, region:'Турция 🇹🇷'},
  {name:'Ван', nameGe:'ვანი', lat:38.4891, lng:43.4089, region:'Турция 🇹🇷'},
  {name:'Диярбакыр', nameGe:'დიარბაქირი', lat:37.9144, lng:40.2306, region:'Турция 🇹🇷'},
  {name:'Самсун', nameGe:'სამსუნი', lat:41.2867, lng:36.33, region:'Турция 🇹🇷'},
  {name:'Ризе', nameGe:'რიზე', lat:41.0201, lng:40.5234, region:'Турция 🇹🇷'},
  {name:'Артвин', nameGe:'არტვინი', lat:41.1828, lng:41.8183, region:'Турция 🇹🇷'},
  {name:'Хопа', nameGe:'ხოფა', lat:41.4086, lng:41.4139, region:'Турция 🇹🇷'},
  {name:'Сарыкамыш', nameGe:'სარიქამიში', lat:40.3339, lng:42.5869, region:'Турция 🇹🇷'},
  {name:'Ванадзор', nameGe:'ვანაძორი', lat:40.8128, lng:44.4883, region:'Армения 🇦🇲'},
  {name:'Абовян', nameGe:'აბოვიანი', lat:40.2686, lng:44.6328, region:'Армения 🇦🇲'},
  {name:'Капан', nameGe:'ყაფანი', lat:39.2072, lng:46.405, region:'Армения 🇦🇲'},
  {name:'Мегри', nameGe:'მეგრი', lat:38.9047, lng:46.2339, region:'Армения 🇦🇲'},
  {name:'Сумгайыт', nameGe:'სუმგაითი', lat:40.5897, lng:49.6686, region:'Азербайджан 🇦🇿'},
  {name:'Нахчыван', nameGe:'ნახჭევანი', lat:39.2092, lng:45.4117, region:'Азербайджан 🇦🇿'},
  {name:'Лянкяран', nameGe:'ლენქორანი', lat:38.7529, lng:48.848, region:'Азербайджан 🇦🇿'},
  {name:'Гах', nameGe:'ღახი', lat:41.4258, lng:46.9322, region:'Азербайджан 🇦🇿'},
  {name:'Загатала', nameGe:'ზაქათალა', lat:41.6331, lng:46.6408, region:'Азербайджан 🇦🇿'},
  {name:'Балакен', nameGe:'ბალაქანი', lat:41.7239, lng:46.4047, region:'Азербайджан 🇦🇿'},
  {name:'Шеки', nameGe:'შაქი', lat:41.1994, lng:47.1706, region:'Азербайджан 🇦🇿'},
  {name:'Владикавказ', nameGe:'ვლადიკავკაზი', lat:43.0248, lng:44.6814, region:'Россия 🇷🇺'},
  {name:'Нальчик', nameGe:'ნალჩიკი', lat:43.4986, lng:43.6156, region:'Россия 🇷🇺'},
  {name:'Махачкала', nameGe:'მახაჩყალა', lat:42.9849, lng:47.5047, region:'Россия 🇷🇺'},
  {name:'Грозный', nameGe:'გროზნო', lat:43.3178, lng:45.6984, region:'Россия 🇷🇺'},
  {name:'Минеральные Воды', nameGe:'მინერალური წყლები', lat:44.2028, lng:43.1378, region:'Россия 🇷🇺'},
  {name:'Ставрополь', nameGe:'სტავროპოლი', lat:45.0428, lng:41.9734, region:'Россия 🇷🇺'},
  {name:'Новороссийск', nameGe:'ნოვოროსიისკი', lat:44.7239, lng:37.7685, region:'Россия 🇷🇺'},
  {name:'Черкесск', nameGe:'ჩერქესკი', lat:44.2286, lng:42.0606, region:'Россия 🇷🇺'},
  {name:'Астрахань', nameGe:'ასტრახანი', lat:46.3497, lng:48.0408, region:'Россия 🇷🇺'},
  {name:'Волгоград', nameGe:'ვოლგოგრადი', lat:48.708, lng:44.5133, region:'Россия 🇷🇺'},
  {name:'Саратов', nameGe:'სარატოვი', lat:51.5924, lng:46.0342, region:'Россия 🇷🇺'},
  {name:'Казань', nameGe:'ყაზანი', lat:55.8304, lng:49.0661, region:'Россия 🇷🇺'},
  {name:'Екатеринбург', nameGe:'ეკატერინბურგი', lat:56.8389, lng:60.6057, region:'Россия 🇷🇺'},
  {name:'Новосибирск', nameGe:'ნოვოსიბირსკი', lat:54.9924, lng:82.9086, region:'Россия 🇷🇺'},
  {name:'Воронеж', nameGe:'ვორონეჟი', lat:51.672, lng:39.1843, region:'Россия 🇷🇺'},
  {name:'Самара', nameGe:'სამარა', lat:53.2038, lng:50.1606, region:'Россия 🇷🇺'},
  {name:'Пермь', nameGe:'პერმი', lat:58.0105, lng:56.2502, region:'Россия 🇷🇺'},
  {name:'Уфа', nameGe:'უფა', lat:54.7388, lng:55.9721, region:'Россия 🇷🇺'},
  {name:'Челябинск', nameGe:'ჩელიაბინსკი', lat:55.1644, lng:61.4368, region:'Россия 🇷🇺'},
  {name:'Харьков', nameGe:'ხარკოვი', lat:49.9935, lng:36.2304, region:'Украина 🇺🇦'},
  {name:'Днепр', nameGe:'დნეპრი', lat:48.4647, lng:35.0462, region:'Украина 🇺🇦'},
  {name:'Запорожье', nameGe:'ზაპოროჟიე', lat:47.8388, lng:35.1396, region:'Украина 🇺🇦'},
  {name:'Львов', nameGe:'ლვოვი', lat:49.8397, lng:24.0297, region:'Украина 🇺🇦'},
  {name:'Актау', nameGe:'აქტაუ', lat:43.6528, lng:51.1978, region:'Казахстан 🇰🇿'},
  {name:'Актобе', nameGe:'აქტობე', lat:50.2839, lng:57.1669, region:'Казахстан 🇰🇿'},
  {name:'Атырау', nameGe:'ათირაუ', lat:47.0945, lng:51.9236, region:'Казахстан 🇰🇿'},
  {name:'Урумчи', nameGe:'ურუმჩი', lat:43.8256, lng:87.6168, region:'Китай 🇨🇳'},
  {name:'Кашгар', nameGe:'ქაშგარი', lat:39.4704, lng:75.9895, region:'Китай 🇨🇳'},
  {name:'Тебриз', nameGe:'თებრიზი', lat:38.08, lng:46.2919, region:'Иран 🇮🇷'},
  {name:'Ардебиль', nameGe:'არდებილი', lat:38.2498, lng:48.2933, region:'Иран 🇮🇷'},
  {name:'Астара', nameGe:'ასტარა', lat:38.4272, lng:48.8722, region:'Иран 🇮🇷'},
  {name:'Стамбул', nameGe:'სტამბული', lat:41.0082, lng:28.9784, region:'Турция 🇹🇷'},
  {name:'Рим', nameGe:'რომი', lat:41.9028, lng:12.4964, region:'Италия 🇮🇹'},
  {name:'Милан', nameGe:'მილანი', lat:45.4654, lng:9.1859, region:'Италия 🇮🇹'},
  {name:'Амстердам', nameGe:'ამსტერდამი', lat:52.3676, lng:4.9041, region:'Нидерланды 🇳🇱'},
  {name:'Прага', nameGe:'პრაღა', lat:50.0755, lng:14.4378, region:'Чехия 🇨🇿'},
  {name:'Братислава', nameGe:'ბრატისლავა', lat:48.1486, lng:17.1077, region:'Словакия 🇸🇰'},
  {name:'Белград', nameGe:'ბელგრადი', lat:44.8125, lng:20.4612, region:'Сербия 🇷🇸'},

  // Международные города — часто встречаются в грузах
  {name:'Стамбул', nameGe:'სტამბული', lat:41.0082, lng:28.9784, region:'Турция 🇹🇷'},
  {name:'Анкара', nameGe:'ანკარა', lat:39.9334, lng:32.8597, region:'Турция 🇹🇷'},
  {name:'Трабзон', nameGe:'ტრაბზონი', lat:41.0015, lng:39.7178, region:'Турция 🇹🇷'},
  {name:'Карс', nameGe:'ყარსი', lat:40.6013, lng:43.0975, region:'Турция 🇹🇷'},
  {name:'Ереван', nameGe:'ერევანი', lat:40.1872, lng:44.5152, region:'Армения 🇦🇲'},
  {name:'Гюмри', nameGe:'გიუმრი', lat:40.7942, lng:43.8453, region:'Армения 🇦🇲'},
  {name:'Баку', nameGe:'ბაქო', lat:40.4093, lng:49.8671, region:'Азербайджан 🇦🇿'},
  {name:'Гянджа', nameGe:'განჯა', lat:40.6828, lng:46.3606, region:'Азербайджан 🇦🇿'},
  {name:'Москва', nameGe:'მოსკოვი', lat:55.7558, lng:37.6176, region:'Россия 🇷🇺'},
  {name:'Санкт-Петербург', nameGe:'სანქტ-პეტერბურგი', lat:59.9343, lng:30.3351, region:'Россия 🇷🇺'},
  {name:'Сочи', nameGe:'სოჭი', lat:43.5992, lng:39.7257, region:'Россия 🇷🇺'},
  {name:'Ростов-на-Дону', nameGe:'როსტოვ-დონზე', lat:47.2357, lng:39.7015, region:'Россия 🇷🇺'},
  {name:'Краснодар', nameGe:'კრასნოდარი', lat:45.0355, lng:38.9753, region:'Россия 🇷🇺'},
  // Казахстан
  {name:'Алматы', nameGe:'ალმათი', lat:43.2220, lng:76.8512, region:'Казахстан 🇰🇿'},
  {name:'Астана', nameGe:'ასტანა', lat:51.1801, lng:71.4460, region:'Казахстан 🇰🇿'},
  {name:'Шымкент', nameGe:'შიმქენთი', lat:42.3000, lng:69.6000, region:'Казахстан 🇰🇿'},
  // Узбекистан
  {name:'Ташкент', nameGe:'ტაშქენტი', lat:41.2995, lng:69.2401, region:'Узбекистан 🇺🇿'},
  {name:'Самарканд', nameGe:'სამარყანდი', lat:39.6542, lng:66.9597, region:'Узбекистан 🇺🇿'},
  // СНГ
  {name:'Минск', nameGe:'მინსკი', lat:53.9045, lng:27.5615, region:'Беларусь 🇧🇾'},
  {name:'Киев', nameGe:'კიევი', lat:50.4501, lng:30.5234, region:'Украина 🇺🇦'},
  {name:'Одесса', nameGe:'ოდესა', lat:46.4825, lng:30.7233, region:'Украина 🇺🇦'},
  // Средний Восток
  {name:'Дубай', nameGe:'დუბაი', lat:25.2048, lng:55.2708, region:'ОАЭ 🇦🇪'},
  {name:'Абу-Даби', nameGe:'აბუ-დაბი', lat:24.4539, lng:54.3773, region:'ОАЭ 🇦🇪'},
  {name:'Тегеран', nameGe:'თეირანი', lat:35.6892, lng:51.3890, region:'Иран 🇮🇷'},
  // Европа
  {name:'Берлин', nameGe:'ბერლინი', lat:52.5200, lng:13.4050, region:'Германия 🇩🇪'},
  {name:'Варшава', nameGe:'ვარშავა', lat:52.2297, lng:21.0122, region:'Польша 🇵🇱'},
  {name:'Бухарест', nameGe:'ბუქარესტი', lat:44.4268, lng:26.1025, region:'Румыния 🇷🇴'},
  {name:'София', nameGe:'სოფია', lat:42.6977, lng:23.3219, region:'Болгария 🇧🇬'},
  {name:'Афины', nameGe:'ათენი', lat:37.9838, lng:23.7275, region:'Греция 🇬🇷'},
];

// ── Транслитерация RU → GE (фоллбек для неизвестных городов) ────────
const RU_TO_GE_MAP = {
  'а':'ა','б':'ბ','в':'ვ','г':'გ','д':'დ','е':'ე','ё':'ო','ж':'ჟ',
  'з':'ზ','и':'ი','й':'ი','к':'კ','л':'ლ','м':'მ','н':'ნ','о':'ო',
  'п':'პ','р':'რ','с':'ს','т':'ტ','у':'უ','ф':'ფ','х':'ხ','ц':'ც',
  'ч':'ჩ','ш':'შ','щ':'შ','ъ':'','ы':'ი','ь':'','э':'ე','ю':'იუ','я':'ია',
  'А':'ა','Б':'ბ','В':'ვ','Г':'გ','Д':'დ','Е':'ე','Ё':'ო','Ж':'ჟ',
  'З':'ზ','И':'ი','Й':'ი','К':'კ','Л':'ლ','М':'მ','Н':'ნ','О':'ო',
  'П':'პ','Р':'რ','С':'ს','Т':'ტ','У':'უ','Ф':'ფ','Х':'ხ','Ц':'ც',
  'Ч':'ჩ','Ш':'შ','Щ':'შ','Ъ':'','Ы':'ი','Ь':'','Э':'ე','Ю':'იუ','Я':'ია',
};

function transliterateRuToGe(text) {
  if (!text) return text;
  // Если нет кириллицы — не трогаем
  if (!/[а-яёА-ЯЁ]/.test(text)) return text;
  // Обрабатываем посимвольно — кириллицу транслитерируем, грузинский и латиницу оставляем
  let result = '';
  for (let i = 0; i < text.length; i++) {
    result += RU_TO_GE_MAP[text[i]] !== undefined ? RU_TO_GE_MAP[text[i]] : text[i];
  }
  return result;
}


let selectedFrom=null, selectedTo=null, map=null, routeLine=null, markers=[];

// Перевод регионов Грузии
const REGION_NAMES_GE = {
  // Административные префиксы
  'посёлок городского типа ': '',
  'поселок городского типа ': '',
  'посёлок ': '',
  'поселок ': '',
  'деревня ': '',
  'село ': '',
  'город ': '',
  'пгт ': '',
  'пгт. ': '',
  // Регионы Грузии
  'край Имеретия': 'იმერეთის მხარე',
  'край Кахетия': 'კახეთის მხარე',
  'край Самегрело': 'სამეგრელოს მხარე',
  'край Самцхе-Джавахети': 'სამცხე-ჯავახეთის მხარე',
  'край Шида Картли': 'შიდა ქართლის მხარე',
  'край Квемо Картли': 'ქვემო ქართლის მხარე',
  'Автономная Республика Аджария': 'აჭარის ავტ. რესპ.',
  'Квемо Картли': 'ქვემო ქართლი',
  // Страны
  'Грузия': 'საქართველო',
  'Турция': 'თურქეთი',
  'Армения': 'სომხეთი',
  'Азербайджан': 'აზერბაიჯანი',
  'Россия': 'რუსეთი',
  'Украина': 'უკრაინა',
  'Казахстан': 'ყაზახეთი',
  'Узбекистан': 'უზბეკეთი',
  'Беларусь': 'ბელარუსი',
  'Германия': 'გერმანია',
  'Польша': 'პოლონეთი',
  'Румыния': 'რუმინეთი',
  'Болгария': 'ბულგარეთი',
  'Греция': 'საბერძნეთი',
  'Иран': 'ირანი',
  'ОАЭ': 'არაბ. საამ.',
  'Любое направление': 'ნებისმიერი მიმართულება',
  'Любое': 'ნებისმიერი',
  'Сегодня': 'დღეს',
  'Завтра': 'ხვალ',
};

// Перевод типа кузова на текущий язык
function getTypeLabel(type) {
  var key = 'type_' + (type||'tent');
  var tr = (typeof TRANSLATIONS !== 'undefined' && typeof lang !== 'undefined') ? (TRANSLATIONS[lang]||TRANSLATIONS['ru']) : (typeof TRANSLATIONS !== 'undefined' ? TRANSLATIONS['ru'] : null);
  if (tr && tr[key]) return tr[key];
  var fallback = {tent:'Тент',ref:'Рефриж.',bort:'Борт',termos:'Термос',gazel:'Фургон',container:'Контейнер',auto:'Автовоз',other:'Другой',dump:'Самосвал',evacuator:'Эвакуатор',cistern:'Цистерна',grain:'Зерновоз',reftent:'Рефтент',megatent:'Мегатент'};
  return fallback[type] || type || 'Тент';
}

// Перевод названия города/региона на текущий язык


function tripsWord(n, lang) {
  if (lang === 'ge') return (typeof TRANSLATIONS !== 'undefined' && TRANSLATIONS.ge) ? TRANSLATIONS.ge.unit_trips||'გზა' : 'გზა';
  if (n % 10 === 1 && n % 100 !== 11) return 'рейс';
  if (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)) return 'рейса';
  return 'рейсов';
}

function translatePay(pay) {
  if (lang !== 'ge' || !pay) return pay;
  const T = TRANSLATIONS['ge'];
  const map = {
    'Наличные сразу': T.pay_cash||pay,
    'Наличные': T.pay_cash_short||'ნაღდი',
    'Нал': T.pay_cash_short||'ნაღდი',
    'Безнал 3 дня': T.pay_cashless3||pay,
    'Безнал 7 дней': T.pay_cashless7||pay,
    '50% предоплата': T.pay_prepay||pay,
    'Безнал': T.pay_cashless||'უნაღდო',
    'Доска': T.pay_board||'დაფა',
    'Бартер': T.pay_barter||'ბარტერი',
  };
  return map[pay] || pay;
}

function _capitalize(s){ return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

function translateCity(name, location) {
  if(location&&window.CaucasAddressPresentation){
    const shown=window.CaucasAddressPresentation.routeLabel(location,lang);
    if(shown)return shown;
  }
  if(location?.kind==='border_checkpoint'){
    const canonical=[location.name_ru,location.name_ge,location.name_en].filter(Boolean);
    if(location.label&&!canonical.includes(location.label))return location.label;
    return (typeof lang!=='undefined'&&lang==='ge'?location.name_ge:location.name_ru)||location.label||name;
  }
  if(location?.kind==='point'&&!location.settlement_key)return location.label||name;
  if (!name) return name;
  // Нормализуем: если всё lowercase (из БД) — капитализируем первую букву
  if (name === name.toLowerCase() && /^[a-zа-яё]/.test(name)) name = _capitalize(name);
  try {
  // На RU: если текст содержит грузинские символы — конвертируем обратно в RU
  if (lang !== 'ge') {
    if (/[\u10d0-\u10ff]/.test(name)) {
      let result = name;
      for (const city of CITIES) {
        if (city.nameGe && result.includes(city.nameGe)) {
          result = result.split(city.nameGe).join(city.name);
        }
      }
      for (const [ru, ge] of Object.entries(REGION_NAMES_GE)) {
        // Empty values remove RU prefixes only in the forward direction.
        if (ge && result.includes(ge)) result = result.split(ge).join(ru);
      }
      return result;
    }
    return name;
  }
  // На GE: переводим RU → GE
  let result = name;
  for (const [ru, ge] of Object.entries(REGION_NAMES_GE)) {
    if (result.includes(ru)) result = result.split(ru).join(ge);
  }
  for (const city of CITIES) {
    if (city.nameGe && result.includes(city.name)) {
      result = result.split(city.name).join(city.nameGe);
    }
  }
  // Фоллбек: если всё ещё есть кириллица — транслитерируем
  if (/[а-яёА-ЯЁ]/.test(result)) {
    result = transliterateRuToGe(result);
  }
  return result;
  } catch(e) { return name; }
}

// Получить наиболее конкретный город из полного адреса
// "край Имеретия, Зестафони" → "Зестафони"
function _cityShort(addr2, addr){
  // The API's locality is authoritative; the full address may end with a house number.
  if(addr&&String(addr).trim()) return String(addr).trim();
  const src = addr2 || addr || '';
  const parts = src.split(',').map(s=>s.trim()).filter(Boolean);
  return parts[parts.length-1] || addr || '';
}

// ── Q-014: filterCity debounce timers ─────────────────
const _filterCityTimers = {};
const _filterCityRequests = {};
// Allowed OSM types for city autocomplete (Q-014 §2)
const _CITY_TYPES = new Set(['city','town','village','suburb','administrative','hamlet','locality']);

// dir → dropId/inputId mapping (расширяемо для subFrom/subTo и др.)
function _dirToDropId(dir){ return dir==='from'?'dropFrom': dir==='to'?'dropTo': dir==='subFrom'?'dropSubFrom': dir==='subTo'?'dropSubTo': dir==='tsFrom'?'dropTsFrom': dir==='tsTo'?'dropTsTo': 'drop'+dir.charAt(0).toUpperCase()+dir.slice(1); }
function _dirToInputId(dir){ return dir==='from'?'fFrom': dir==='to'?'fTo': dir==='subFrom'?'subFromCity': dir==='subTo'?'subToCity': dir==='tsFrom'?'tsSubFrom': dir==='tsTo'?'tsSubTo': dir; }

function filterCity(dir, val){
  if(typeof window!=='undefined' && window.CaucasMobileSearch?.suggest(dir,val)) return;
  const q=val.trim();
  const id=_dirToDropId(dir);
  const drop=document.getElementById(id);
  const input=document.getElementById(_dirToInputId(dir));
  const request=(_filterCityRequests[dir]||0)+1;
  _filterCityRequests[dir]=request;
  clearTimeout(_filterCityTimers[dir]);
  if(input?.dataset&&input.dataset.cityLabel!==q){
    delete input.dataset.cityId;delete input.dataset.cityKey;delete input.dataset.cityLabel;
  }
  if(dir==='from'&&selectedFrom?.inputLabel!==q) selectedFrom=null;
  if(dir==='to'&&selectedTo?.inputLabel!==q) selectedTo=null;
  if(q.length<1){if(drop) drop.classList.remove('open');return;}
  if(!drop) return;

  if(scope==='intl'){
    // Международные — показываем только страны (без изменений)
    const found=(typeof COUNTRIES!=='undefined'?COUNTRIES:[]).filter(c=>c.name.toLowerCase().includes(q.toLowerCase())).slice(0,12);
    let html=found.map(c=>`<div class="city-option" style="font-size:14px;padding:10px 12px" onmousedown="selectCity('${dir}','${c.name}',null,null,true)">${c.name}</div>`).join('');
    if(!html) html=`<div class="city-option" style="color:#3498db;font-style:italic" onmousedown="selectCity('${dir}','${val.trim()}',null,null,true)">📍 Использовать: "${val.trim()}"</div>`;
    drop.innerHTML=html;
    drop.classList.add('open');
    return;
  }

  // Локальные — города Грузии: меньше 2 символов — не запрашиваем API
  if(q.length<2){drop.classList.remove('open');return;}

  // Debounce 300 мс (Q-014 §1)
  const requestedScope=scope;
  _filterCityTimers[dir]=setTimeout(function(){
    _fetchCitySuggestionsFiltered(q, lang||'ru', function(results){
      if(_filterCityRequests[dir]!==request||scope!==requestedScope||input?.value.trim()!==q) return;
      if(!results.length){
        // Нет результатов — fallback на CITIES
        const qLo=q.toLowerCase();
        const fb=CITIES.filter(c=>c.name.toLowerCase().includes(qLo)||(c.nameGe&&c.nameGe.toLowerCase().includes(qLo))).slice(0,8);
        if(!fb.length){drop.classList.remove('open');return;}
        const fbHtml=fb.map(c=>{
          const dn=lang==='ge'&&c.nameGe?c.nameGe:c.name;
          const dr=lang==='ge'?translateCity(c.region):c.region;
          return `<div class="city-option" onmousedown="selectCity('${dir}','${c.name}',${c.lat||null},${c.lng||null})">${dn} <span class="region">${dr}</span></div>`;
        }).join('');
        const freeOpt=`<div class="city-option" style="color:#3498db;font-style:italic" onmousedown="selectCity('${dir}','${q}',null,null)">📍 Использовать: "${q}"</div>`;
        drop.innerHTML=fbHtml+'<div style="height:1px;background:#f0f0f0;margin:2px 0"></div>'+freeOpt;
        drop.classList.add('open');
        return;
      }
      // Рендерим результаты API — дедупликация по nameRu
      var _seenRu={};
      results=results.filter(function(r){ var k=(r.name_ru||r.display_name.split(',')[0]).toLowerCase(); if(_seenRu[k]) return false; _seenRu[k]=1; return true; });
      let dropHtml=results.map(r=>{
        const nameRu=r.name_ru||r.display_name.split(',')[0];
        const nameLocal=r.name_local||'';
        const safeNameRu=nameRu.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,"\\'").replace(/</g,'&lt;');
        const safeLat=r.lat!=null?r.lat:'null';
        const safeLon=r.lon!=null?r.lon:'null';
        const cityKey=typeof r.canonical_key==='string'?r.canonical_key:'';
        const rawId=r.city_id??(cityKey?r.id:null);
        const cityId=Number.isSafeInteger(Number(rawId))&&Number(rawId)>0?String(rawId):'';
        return `<div class="city-option" data-city-id="${esc(cityId)}" data-city-key="${esc(cityKey)}" onmousedown="selectCity('${dir}','${safeNameRu}',${safeLat},${safeLon},'','${safeNameRu}',this.dataset.cityId,this.dataset.cityKey)">` +
          `${nameRu}` +
          (nameLocal&&nameLocal!==nameRu?` <span class="region">${nameLocal}</span>`:'') +
          `</div>`;
      }).join('');
      const freeOpt=`<div class="city-option" style="color:#3498db;font-style:italic" onmousedown="selectCity('${dir}','${q}',null,null)">📍 Использовать: "${q}"</div>`;
      drop.innerHTML=dropHtml+'<div style="height:1px;background:#f0f0f0;margin:2px 0"></div>'+freeOpt;
      drop.classList.add('open');
    });
  },300);
}

// Обёртка с фильтрацией по type (Q-014 §2) и timeout 3 сек (Q-014 §4)
function _fetchCitySuggestionsFiltered(q, langCode, callback){
  var done=false;
  var timer=setTimeout(function(){
    if(done) return;
    done=true;
    // Timeout — fallback на CITIES
    callback([]);
  },3000);
  fetch(API_BASE+'/api/cities/search?q='+encodeURIComponent(q)+'&lang='+langCode+'&limit=10')
    .then(function(r){return r.json();})
    .then(function(d){
      if(done) return;
      done=true;
      clearTimeout(timer);
      var all=d.results||[];
      var filtered=all.filter(function(r){ return _CITY_TYPES.has((r.type||'').toLowerCase()); }).slice(0,8);
      // Если после фильтрации пусто — вернуть всё (кроме явных poi/pub/restaurant/shop)
      if(!filtered.length){
        var skip=new Set(['pub','restaurant','shop','fast_food','cafe','bar','food_court','attraction','museum']);
        filtered=all.filter(function(r){ return !skip.has((r.type||'').toLowerCase()); }).slice(0,8);
      }
      callback(filtered);
    })
    .catch(function(){
      if(done) return;
      done=true;
      clearTimeout(timer);
      callback([]);
    });
}
function openDrop(dir){
  const inputEl=document.getElementById(_dirToInputId(dir));
  const val=inputEl?inputEl.value:'';
  if(val) filterCity(dir,val);
}
function closeDrop(dir){ const el=document.getElementById(_dirToDropId(dir)); if(el) el.classList.remove('open'); }
// Q-014 §3: nameRu — нормализованное имя из API (для матчинга подписок)
function selectCity(dir, name, lat, lng, isCountry, nameRu, cityId, cityKey){
  // Приоритет: nameRu (из API) > name из CITIES > сырое имя
  const normalizedName = nameRu || name;
  const cityFromArr=CITIES.find(c=>c.name===name);
  const city=cityFromArr
    ? {...cityFromArr, name: normalizedName}
    : {name:normalizedName, lat:lat?parseFloat(lat):null, lng:lng?parseFloat(lng):null, region:''};
  const inputEl = document.getElementById(_dirToInputId(dir));
  const dropEl  = document.getElementById(_dirToDropId(dir));
  const displayName = (lang==='ge'&&cityFromArr?.nameGe) ? cityFromArr.nameGe : normalizedName;
  city.inputLabel=displayName.trim();
  if(Number.isSafeInteger(Number(cityId))&&Number(cityId)>0) city.city_id=Number(cityId);
  if(typeof cityKey==='string'&&cityKey) city.canonical_key=cityKey;
  if(inputEl){
    inputEl.value = displayName;
    if(inputEl.dataset){
      delete inputEl.dataset.cityId;delete inputEl.dataset.cityKey;
      if(city.city_id)inputEl.dataset.cityId=String(city.city_id);
      if(city.canonical_key)inputEl.dataset.cityKey=city.canonical_key;
      inputEl.dataset.cityLabel=city.inputLabel;
    }
  }
  if(dropEl)  dropEl.classList.remove('open');
  if(dir==='from'){ selectedFrom=city; }
  else if(dir==='to'){ selectedTo=city; }
  // subFrom/subTo — сохраняем в window как резерв
  else if(dir==='subFrom'){ window._subFromValue = normalizedName; var elSF=document.getElementById('subFromCity'); if(elSF){ elSF.removeAttribute('readonly'); elSF.value=displayName; } }
  else if(dir==='subTo'){   window._subToValue   = normalizedName; var elST=document.getElementById('subToCity');   if(elST){ elST.removeAttribute('readonly'); elST.value=displayName; } }
  // tsFrom/tsTo — сохраняем русское имя и явно пишем в поле
  else if(dir==='tsFrom'){ window._tsSubFromValue = normalizedName; var el=document.getElementById('tsSubFrom'); if(el) el.value=normalizedName; }
  else if(dir==='tsTo'){   window._tsSubToValue   = normalizedName; var el2=document.getElementById('tsSubTo');   if(el2) el2.value=normalizedName; }
  // subFrom/subTo — только ставим значение (не трогаем карту)
  if(selectedFrom&&selectedTo&&selectedFrom.lat&&selectedTo.lat&&dir!=='subFrom'&&dir!=='subTo'&&dir!=='tsFrom'&&dir!=='tsTo') showRouteMap();
}

// ── YANDEX MAP ────────────────────────────────────────
let ymap=null, ymapRoute=null;

function showRouteMap(){
  if(typeof window!=='undefined' && window.CaucasMobileSearch?.deferMap()) return;
  const wrap=document.getElementById('mapWrap');
  wrap.classList.add('open');
  const f=selectedFrom, t=selectedTo;
  document.getElementById('mapRouteLabel').textContent=`${f.name||f.addr} → ${t.name||t.addr}`;
  document.getElementById('mapDist').textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).map_building||'⏳ Строим маршрут...';

  loadYmapsLazy(()=>{ ymaps.ready(()=>{
    if(!ymap){
      ymap=new ymaps.Map('routeMap',{
        center:[f.lat,f.lng], zoom:7,
        controls:['zoomControl','typeSelector']
      });
    } else {
      ymap.geoObjects.removeAll();
    }

    // Маркер А (откуда) — зелёный
    const pmA=new ymaps.Placemark([f.lat,f.lng],{balloonContent:`<b>${f.name||f.addr}</b>`},{
      preset:'islands#greenDotIconWithCaption',
      iconCaption:'A'
    });
    // Маркер B (куда) — красный
    const pmB=new ymaps.Placemark([t.lat,t.lng],{balloonContent:`<b>${t.name||t.addr}</b>`},{
      preset:'islands#redDotIconWithCaption',
      iconCaption:'B'
    });
    ymap.geoObjects.add(pmA).add(pmB);

    // Existing road-route provider; never substitute a straight-line estimate.
    const mapForRoute=ymap,controller=new AbortController(),routeTimer=setTimeout(()=>controller.abort(),8000);
    const current=()=>ymap===mapForRoute&&selectedFrom===f&&selectedTo===t;
    const drawLine=(coords,dist,time)=>{
      if(!current())return;
      const poly=new ymaps.Polyline(coords,{},{
        strokeColor:'#f7b731', strokeWidth:5, strokeOpacity:.9
      });
      ymap.geoObjects.add(poly);
      document.getElementById('mapDist').textContent=time?`${dist} км · ~${time} ч`:`~${dist} км`;
      const bounds=ymaps.util.bounds.fromPoints(coords);
      ymap.setBounds(bounds,{checkZoomRange:true,zoomMargin:50});
    };

    // OSRM — реальные дороги
    fetch(`https://router.project-osrm.org/route/v1/driving/${f.lng},${f.lat};${t.lng},${t.lat}?overview=full&geometries=geojson`,{signal:controller.signal})
      .then(r=>r.json())
      .then(data=>{
        if(data.routes&&data.routes[0]&&Number.isFinite(data.routes[0].distance)&&data.routes[0].distance>=0){
          const route=data.routes[0];
          const dist=Math.round(route.distance/1000);
          const time=Math.round(route.duration/3600*10)/10;
          const coords=route.geometry.coordinates.map(c=>[c[1],c[0]]);
          drawLine(coords,dist,time);
        } else { throw new Error('no route'); }
      })
      .catch(()=>{
        if(current())document.getElementById('mapDist').textContent=lang==='ge'?'საავტომობილო მარშრუტი მიუწვდომელია':'Дорожный маршрут недоступен';
      }).finally(()=>clearTimeout(routeTimer));
  }); }); // ymaps.ready + loadYmapsLazy
}

function closeMap(){
  document.getElementById('mapWrap').classList.remove('open');
  if(typeof window!=='undefined' && window.CaucasMobileSearch?.hideMap()) return;
  selectedFrom=null; selectedTo=null;
  document.getElementById('fFrom').value='';
  document.getElementById('fTo').value='';
  if(ymap){ ymap.geoObjects.removeAll(); }
}

// ── DATA ────────────────────────────────────────────
const LOCAL = [];
// Экспортируем shared переменные в window для api.js
Object.defineProperty(window, 'LOCAL', { get: ()=>LOCAL, set: (v)=>{ LOCAL.length=0; v.forEach(x=>LOCAL.push(x)); } });
Object.defineProperty(window, 'INTL', { get: ()=>INTL, set: (v)=>{ INTL.length=0; v.forEach(x=>INTL.push(x)); } });

const INTL = [];
const TRUCKS = []; // Public empty states must not fall back to sample carriers.

// ══════════════════════════════════════════════════════
// В пилоте доступ не зависит от старого тарифа. Права проверяет API.
function canSeeContact(){ return !!user; }
function canRespond(){ return !!user; }

let scope='local', lang='ru', user=null, cargoData=[...LOCAL];
window._truckCache = {}; // кеш данных грузовиков для безопасного onclick (fix: JSON.stringify в атрибуте)
window.__getLang = function() { return lang; };
Object.defineProperty(window, 'scope', { get: ()=>scope });
Object.defineProperty(window, 'currentUserId', { get: ()=>currentUserId, set: (v)=>{ currentUserId=v; } });
Object.defineProperty(window, 'user', { get: ()=>user, set: (v)=>{ user=v; } });
let currentUserId=null; // user_id из JWT

// ── DATE RANGE SYNC ───────────────────────────────────
function syncDateMin(){
  const d1=document.getElementById('pDate');
  const d2=document.getElementById('pDate2');
  if(d2&&d1.value){
    d2.min=d1.value;
    if(d2.value&&d2.value<d1.value) d2.value=d1.value;
  }
}

// ── DATE HELPERS ──────────────────────────────────────
function fmtD(s){
  if(!s) return null;
  // already formatted dd.mm
  if(/^\d{2}\.\d{2}/.test(s)) return s;
  const now=new Date();
  if(s==='today'){const d=new Date(now);return pad(d.getDate())+'.'+pad(d.getMonth()+1)+'.'+d.getFullYear().toString().slice(2);}
  if(s==='tomorrow'){const d=new Date(now);d.setDate(d.getDate()+1);return pad(d.getDate())+'.'+pad(d.getMonth()+1)+'.'+d.getFullYear().toString().slice(2);}
  // "28 мар" style
  const months={янв:'01',фев:'02',мар:'03',апр:'04',май:'05',июн:'06',июл:'07',авг:'08',сен:'09',окт:'10',ноя:'11',дек:'12'};
  const m=s.match(/(\d+)\s+([а-я]+)/i);
  if(m) return pad(m[1])+'.'+(months[m[2].toLowerCase()]||'??')+'.'+now.getFullYear().toString().slice(2);
  return s;
}
function pad(n){return String(n).padStart(2,'0');}
function formatDateRange(d1,d2){
  const a=fmtD(d1);
  const b=fmtD(d2);
  if(!a) return '—';
  if(!b||a===b) return a;
  return a+' – '+b;
}

// ── RENDER LOADS ─────────────────────────────────────
// ── Рекламные блоки ───────────────────────────────────────────────────────────
var _adCache = {};     // placement → {ad, _ts}
var _adFetching = {};  // placement → Promise (дедупликация параллельных запросов)

async function _fetchAd(placement) {
  if(_adCache[placement] && _adCache[placement]._ts > Date.now() - 300000) {
    return _adCache[placement].ad; // 5 мин кэш
  }
  // Если уже идёт запрос — возвращаем тот же Promise
  if(_adFetching[placement]) return _adFetching[placement];
  _adFetching[placement] = (async function() {
    try {
      var r = await fetch(API_BASE + '/api/ads/' + placement);
      var d = await r.json();
      _adCache[placement] = {ad: d.ad, _ts: Date.now()};
      return d.ad;
    } catch(e) { return null; }
    finally { delete _adFetching[placement]; }
  })();
  return _adFetching[placement];
}

function _adDefaultCta() {
  return lang === 'ge' ? 'დეტალები →' : 'Подробнее →';
}

function _adLangField(ad, fieldRu, fieldGe) {
  // Возвращает GE поле если язык GE и поле существует, иначе RU
  if(lang === 'ge' && ad[fieldGe]) return ad[fieldGe];
  return ad[fieldRu] || '';
}

function _adHtml(ad) {
  if(!ad) return '';
  var isGe = lang === 'ge';
  var adLabel = isGe ? 'რეკლამა' : 'Реклама';
  var title = isGe ? (ad.title_ge || ad.title || ad.advertiser) : (ad.title || ad.advertiser);
  var desc = isGe ? (ad.description_ge || ad.description || '') : (ad.description || '');
  var cta = isGe ? (ad.cta_text_ge || _adDefaultCta()) : (ad.cta_text || _adDefaultCta());
  var img = ad.image_url
    ? '<img src="' + ad.image_url + '" style="width:36px;height:36px;border-radius:8px;object-fit:contain;background:#f0f2f5;flex-shrink:0" onerror="this.style.display=\'none\'">'
    : '';
  return '<div style="display:flex;align-items:center;gap:10px;padding:10px 14px;background:#fffbf0;border:1px solid #f7e8b0;border-radius:10px">'
    + img
    + '<div style="flex:1;min-width:0">'
    + '<div style="font-size:13px;font-weight:700;color:#1a1a2e;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + title + '</div>'
    + (desc ? '<div style="font-size:11px;color:#666;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + desc + '</div>' : '')
    + '<a href="#" onclick="openAdvertisePage();return false" style="font-size:9px;color:#bbb;font-weight:500;margin-top:2px;text-decoration:none;display:block">' + adLabel + '</a>'
    + '</div>'
    + '<button class="card-btn-resp" style="flex-shrink:0" onclick="_adClick('+ad.id+',\''+ad.link_url+'\')">' + cta + '</button>'
    + '</div>';
}

function _adHtmlWide(ad) {
  if(!ad) return '';
  var isGe = lang === 'ge';
  var adLabel = isGe ? 'რეკლამა' : 'Реклама';
  var title = isGe ? (ad.title_ge || ad.title || ad.advertiser) : (ad.title || ad.advertiser);
  var desc = isGe ? (ad.description_ge || ad.description || '') : (ad.description || '');
  var cta = isGe ? (ad.cta_text_ge || _adDefaultCta()) : (ad.cta_text || _adDefaultCta());
  var img = ad.image_url
    ? '<img src="' + ad.image_url + '" style="width:44px;height:44px;border-radius:8px;object-fit:contain;background:#f0f2f5;flex-shrink:0" onerror="this.style.display=\'none\'">'
    : '';
  return '<div style="display:flex;align-items:center;gap:10px;padding:10px 14px;background:#fffbf0;border:1px solid #f7e8b0;border-radius:12px;margin:8px 0">'
    + img
    + '<div style="flex:1;min-width:0">'
    + '<div style="font-size:13px;font-weight:700;color:#1a1a2e;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + title + '</div>'
    + (desc ? '<div style="font-size:11px;color:#666;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + desc + '</div>' : '')
    + '<a href="#" onclick="openAdvertisePage();return false" style="font-size:9px;color:#bbb;font-weight:500;margin-top:2px;text-decoration:none;display:block">' + adLabel + '</a>'
    + '</div>'
    + '<button class="card-btn-resp" style="flex-shrink:0" onclick="_adClick('+ad.id+',\''+ad.link_url+'\')">' + cta + '</button>'
    + '</div>';
}

window._adClick = function(adId, url) {
  fetch(API_BASE + '/api/ads/' + adId + '/click', {method:'POST'}).catch(function(){});
  window.open(url, '_blank', 'noopener');
};

function _insertAdSlot(container, placement) {
  // Создаём placeholder синхронно — чтобы место было зарезервировано сразу
  var adEl = document.createElement('div');
  adEl.className = 'ad-slot-feed';
  adEl.style.cssText = 'padding:4px 0;position:relative;min-height:0';
  container.appendChild(adEl);
  // Заполняем async
  _fetchAd(placement).then(function(ad) {
    if(!ad) { adEl.remove(); return; }
    adEl.innerHTML = _adHtml(ad);
  });
}

function cargoEndpointLabel(load,side){
  const location=load[side+'_location'];
  if(window.CaucasAddressPresentation)return window.CaucasAddressPresentation.routeLabel(location||{label:load[side]||load[side+'_city']||load[side+'2']||'',address:load[side+'2']||''},lang)||load[side]||load[side+'_city']||'';
  if(location?.label&&(location.kind==='point'||location.label_mode==='custom'))return location.label;
  return translateCity(load[side]||load[side+'2']||'',location);
}
function cargoSamePlace(first,second){
  const normalized=value=>String(value||'').normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g,' ');
  const a=normalized(first),b=normalized(second);if(!a||!b)return false;if(a===b)return true;
  const cities=typeof CITIES!=='undefined'&&Array.isArray(CITIES)?CITIES:[];
  return cities.some(city=>{const names=[city.name,city.name_ru,city.name_ge,city.nameGe,city.name_en,city.nameEn,...(Array.isArray(city.aliases)?city.aliases:[])].filter(Boolean).map(normalized);return names.includes(a)&&names.includes(b);});
}
function cargoEndpointDetails(load,side){
  const location=load[side+'_location'],presentation=window.CaucasAddressPresentation;
  const displayLocation=location||{label:load[side]||load[side+'_city']||load[side+'2']||'',address:load[side+'2']||''};
  const label=presentation?presentation.label(displayLocation,lang):cargoEndpointLabel(load,side);
  const address=presentation?presentation.address(displayLocation,lang):location?.address||load[side+'2']||'';
  const context=location&&presentation?presentation.contextLabel(location,lang):'';
  const showAddress=address&&String(address).trim()!==String(label).trim()&&!(!location&&cargoSamePlace(displayLocation.label,address));
  const originalAddress=showAddress&&presentation?.isOriginal(displayLocation,'address',lang);
  const originalLabel=presentation?.isOriginal(displayLocation,'label',lang);
  return '<div data-cargo-endpoint-label style="font-size:14px;font-weight:700">'+esc(label)+'</div>'+
    (context&&!String(label).includes(context)?'<div data-cargo-endpoint-context class="address-context">'+esc(context)+'</div>':'')+
    (showAddress?'<div data-cargo-endpoint-address style="font-size:11px;color:#777;margin-top:3px">'+esc(address)+'</div>':'')+
    (originalAddress||originalLabel?'<div data-address-original class="address-original">'+(originalAddress?(lang==='ge'?'მისამართი საწყის ენაზე':'Адрес на исходном языке'):(lang==='ge'?'სახელი საწყის ენაზე':'Название на исходном языке'))+'</div>':'');
}
function refreshOpenCargoAddresses(){
  const overlay=document.getElementById('cargoOverlay'),load=window.currentCargoData;
  if(!overlay?.classList.contains('on')||!load)return;
  document.getElementById('mTitle').textContent=cargoEndpointLabel(load,'from')+' → '+cargoEndpointLabel(load,'to');
  const grid=document.getElementById('mGrid'),T=TRANSLATIONS[lang]||TRANSLATIONS.ru;
  ['from','to'].forEach((side,index)=>{if(grid?.children[index])grid.children[index].innerHTML='<div style="font-size:10px;color:#aaa;text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">'+esc(T[side==='from'?'modal_from':'modal_to']||(side==='from'?'Откуда':'Куда'))+'</div>'+cargoEndpointDetails(load,side);});
  const km=document.getElementById('mKm');if(km)bindCargoRoadDistance(load,[km]);
}
let _cargoRoadObserver=null,_cargoRoadSequence=0;
const _cargoRoadWaiting=new Map();
function resetCargoRoadObserver(){_cargoRoadObserver?.disconnect();_cargoRoadWaiting.clear();}
function bindCargoRoadDistance(load,elements,lazyTarget){
  const nodes=elements.filter(Boolean),api=window.CaucasRouteDistance,routeKey=api?.key(load),ticket=String(++_cargoRoadSequence);
  for(const element of nodes){element.dataset.roadDistanceRequest=ticket;element.dataset.roadDistanceKey=routeKey||'';}
  function paint(result,pending){
    const ge=typeof lang!=='undefined'&&lang==='ge';
    for(const element of nodes){
      if(!element.isConnected||element.dataset.roadDistanceRequest!==ticket)continue;
      const compact=element.hasAttribute('data-road-distance');
      const km=result?result.km.toLocaleString(ge?'ka-GE':'ru-RU',{maximumFractionDigits:result.km<1?1:0}):'';
      element.textContent=result?'≈'+km+' '+(ge?'კმ':'км'):pending?(compact?(ge?'კმ…':'Км…'):(ge?'ვითვლით…':'Считаем…')):(compact?(ge?'კმ: —':'Км: —'):(ge?'ვერ გამოითვალა':'Не рассчитано'));
      element.title=pending?(ge?'საავტომობილო მარშრუტის გამოთვლა':'Расчёт автомобильного маршрута'):result?(result.precision==='settlement'?(ge?'საავტომობილო მარშრუტი დასახლებების ცენტრებს შორის':'Автомобильный маршрут между центрами населённых пунктов'):(ge?'მანძილი საავტომობილო გზით':'Расстояние по автомобильному маршруту')):(routeKey?(ge?'საავტომობილო მარშრუტი მიუწვდომელია':'Автомобильный маршрут недоступен'):(ge?'მონიშნეთ მარშრუტის ზუსტი წერტილები':'Для расчёта нужны точные точки маршрута'));
      element.dataset.roadDistanceStatus=pending?'loading':result?'ready':'unavailable';
      if(result)element.dataset.roadDistanceMeters=String(result.meters);else delete element.dataset.roadDistanceMeters;
    }
  }
  if(!routeKey||!api){paint(null,false);return;}
  const cached=api.peek(load);if(cached){paint(cached,false);return;}
  paint(null,true);
  const start=()=>{
    if(!nodes.some(element=>element.isConnected&&element.dataset.roadDistanceRequest===ticket))return;
    api.getDistance(load).then(result=>paint(result,false)).catch(()=>paint(null,false));
  };
  if(lazyTarget&&typeof IntersectionObserver==='function'){
    if(!_cargoRoadObserver)_cargoRoadObserver=new IntersectionObserver(entries=>{
      for(const entry of entries)if(entry.isIntersecting){const run=_cargoRoadWaiting.get(entry.target);_cargoRoadWaiting.delete(entry.target);_cargoRoadObserver.unobserve(entry.target);run?.();}
    },{rootMargin:'100px'});
    _cargoRoadWaiting.set(lazyTarget,start);_cargoRoadObserver.observe(lazyTarget);
  }else start();
}

function renderLoads(data){
  // Если data не передан — берём текущий список по scope
  if (!data) data = (scope === 'intl' ? INTL : LOCAL);
  if (!data) data = [];
  // Apply the same search after refreshes and language changes.
  if(typeof filterLoadData==='function') data=filterLoadData(data);
  // Фильтруем занятые грузы
  data = listingOrder(data.filter(d=>d.status!=='taken'),false);
  const _l = (typeof lang !== 'undefined' && lang) || 'ru'; const T = (typeof TRANSLATIONS !== 'undefined' && (TRANSLATIONS[_l] || TRANSLATIONS['ru'])) || {};
  document.getElementById('fcount').textContent = data.length + ' ' + (T.fcount_suffix || 'грузов');
  const list=document.getElementById('cargoList');
  resetCargoRoadObserver();
  list.innerHTML='';
  if(!data.length){
    if(window._loadsLoading){
      list.innerHTML='<div id="cargoLoader" style="text-align:center;padding:40px 20px;color:#aaa;font-size:14px">⏳ Загружаем грузы...</div>';
    } else {
      list.innerHTML=publicListingEmpty('loads');
    }
    return;
  }
  data.forEach((d, _dataIdx)=>{
    const isOwn = currentUserId && d.userId === currentUserId;
    const dateStr = formatDateRange(d.date, d.date2);

    // Класс карточки
    let cardCls = 'card-load';
    if(d.is_demo) cardCls += ' card-demo';
    else if(d.badge==='urgent') cardCls += ' card-urgent';
    else if(d.badge==='new') cardCls += ' card-fresh';
    else if(d.scope==='intl') cardCls += ' card-intl';

    // Бейдж
    let badgeHtml = '';
    if(d.is_demo) badgeHtml = `<span class="badge-demo">🟡 ДЕМО</span>`;
    if(d.is_promoted) badgeHtml = '<span style="background:#f7b731;color:#1a1a2e;font-size:9px;font-weight:800;padding:2px 6px;border-radius:4px;margin-right:4px">⭐ ТОП</span>' + badgeHtml;
    else if(d.badge==='urgent') badgeHtml = `<span class="badge-urgent-new">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).badge_urgent||'СРОЧНО'}</span>`;
    else if(d.badge==='new') badgeHtml = `<span class="badge-fresh-new">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).badge_new||'НОВЫЙ'}</span>`;
    else if(d.scope==='intl') badgeHtml = `<span class="badge-intl-new">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).badge_intl||'МЕЖД.'}</span>`;

    // Кнопки справа
    const _alreadyResponded = typeof _orders !== 'undefined' && _orders.some(o => o.loadId === d.id);
    const rightBtns = isOwn
      ? `<div style="display:flex;gap:6px">
           <button class="card-btn-edit" aria-label="${lang==='ge'?'რედაქტირება':'Изменить'}" onclick="event.stopPropagation();editMyLoad(${Number(d.id)})">✏️</button>
           <button class="card-btn-del" aria-label="${lang==='ge'?'წაშლა':'Удалить'}" onclick="event.stopPropagation();deleteMyLoad(${Number(d.id)})">🗑</button>
         </div>`
      : d.is_demo
        ? `<button class="card-btn-resp" style="background:#f0f2f5;color:#999;font-size:11px;cursor:pointer" onclick="event.stopPropagation();openAuth('register')">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).card_register_to_respond||'🔒 Зарегистрируйтесь'}</button>`
        : _alreadyResponded
        ? `<button class="card-btn-resp" style="background:#2ecc71;color:#fff;font-size:12px;cursor:default" disabled onclick="event.stopPropagation()">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).card_sent||'✅ Отправлено'}</button>`
        : `<button class="card-btn-resp" onclick="event.stopPropagation();openCargo(window.allLoads?.find(x=>x.id==${Number(d.id)})||this.closest('.card-load')._load)">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).card_respond||'Отклик'}</button>`;

    const row = document.createElement('div');
    row.className = cardCls;
    row.onclick = () => openCargo(d);

    row._load=d;
    row.tabIndex=0;
    row.onkeydown=e=>{
      if(e.target===row&&(e.key==='Enter'||e.key===' ')){e.preventDefault();openCargo(d);}
    };
    const id=d.userId??d.user_id;
    const rating=publicRatingLabel(d);
    row.innerHTML=listingBody(d,{
      route:esc(cargoEndpointLabel(d,'from'))+' <span class="arrow">→</span> '+esc(cargoEndpointLabel(d,'to')),
      owner:publicUserName(d.co,id)+' '+publicUserName(rating===T.public_new_carrier?T.list_unrated:rating,id),
      when:dateStr,badges:badgeHtml,actions:rightBtns
    });
    list.appendChild(row);
    bindCargoRoadDistance(d,[...row.querySelectorAll('[data-road-distance]')],row);

    // ── Рекламный блок каждые 6 грузов (Блок 1) ──
    // Используем _dataIdx (индекс в массиве данных), не list.children.length
    // чтобы избежать дублирования из-за асинхронно вставленных ad-слотов
    if((_dataIdx + 1) % 6 === 0 && !d.is_demo) {
      _insertAdSlot(list, 'feed');
    }
  });
  // Кнопка "Загрузить ещё"
  const _total = window._serverTotal || 0;
  if(_total > data.length){
    const lm = document.createElement('div');
    lm.className = 'load-more';
    lm.innerHTML = `<button onclick="alert('Загружаем ещё...')">Загрузить ещё ${_total - data.length} груз ↓</button>`;
    list.appendChild(lm);
  }
}

// ── RENDER TRUCKS ─────────────────────────────────────
let _myTrucks = [];
// Legacy unscoped drafts stay in storage, outside the public catalogue.

function renderTrucks(){
  const list=document.getElementById('truckList');
  if(!list) return;
  list.innerHTML='';
  window._truckCache = {}; // сбрасываем кеш перед каждым рендером
  const publicOwnTrucks=_myTrucks.filter(t=>t.publicText===true);
  const allTrucks = [...publicOwnTrucks, ...(window._serverTrucks||[]), ...((publicOwnTrucks.length||(window._serverTrucks||[]).length)?[]:TRUCKS)];
  const countEl = document.getElementById('truckCount');
  if(countEl) countEl.textContent = allTrucks.length + ' ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).trucks_free||'машин свободно');
  allTrucks.forEach((t, _ti)=>{
    const isOwn = t.isOwn;
    const row=document.createElement('div');
    row.className='truck-row';
    row.style.borderLeft = isOwn ? '3px solid #2ecc71' : '3px solid transparent';
    const phone = t.phone ? t.phone : '+995 555 *** ***';
    // Кешируем данные грузовика — безопасный onclick без JSON.stringify в атрибуте (fix: XSS/HTML-injection)
    const _tKey = _ti;
    window._truckCache[_tKey] = {co: t.co, plate: t.plate||'—', phone: phone};
    row.innerHTML=`
      <div>
        <div class="route">${esc(typeof translateCity==="function"?translateCity(t.from,t.from_location):t.from)} <span class="arrow">→</span> ${esc(typeof translateCity==="function"?translateCity(t.to,t.to_location):t.to)}</div>
        <div class="sub">${esc(t.plate||'—')}</div>
      </div>
      <div>
        <div style="font-size:13px;font-weight:600">${publicUserName(t.co,t.userId??t.user_id)}</div>
        <div class="sub">${publicUserName(publicRatingLabel(t),t.userId??t.user_id)}${t.trips ? ' · ' + t.trips + ' ' + tripsWord(t.trips, lang) : ''}</div>
      </div>
      <div style="font-size:13px">${(t.kg||0).toLocaleString()} ${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).unit_kg||'кг'}</div>
      <div style="font-size:12px;color:#555">${typeof getTypeLabel==='function'?getTypeLabel(t.type||'tent'):t.type}</div>
      <div style="font-size:12px;color:#2ecc71;font-weight:600">${(function(d){const T=(typeof TRANSLATIONS!=="undefined"&&TRANSLATIONS[lang])||{};return d==="Сегодня"?(T.opt_today||d):d==="Завтра"?(T.opt_tomorrow||d):d;})(t.date)}</div>
      <div style="display:flex;gap:4px">
        ${isOwn
          ? `<button class="btn-resp" style="background:#fce4ec;color:#c62828;border:none;padding:5px 8px;border-radius:6px;font-size:11px;cursor:pointer" onclick="deleteMyTruck('${t.id}')">🗑️</button>`
          : `<button class="btn-resp" onclick="callTruckByKey(${_tKey})">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_contact||'Связаться'}</button>`
        }
      </div>
    `;
    list.appendChild(row);
  });
  if(allTrucks.length === 0){
    list.innerHTML='<div style="text-align:center;padding:32px;color:#aaa">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_trucks||'Нет машин. Добавьте первую!') + '</div>';
  }
}

function callTruck(co, plate, phone){
  if(!user){ openAuth('login'); return; }
  showToast('📞 Связаться: ' + co + ' | ' + plate + ' | ' + phone, '#1a1a2e');
}
// Безопасный вызов через кеш — данные не передаются через HTML-атрибут (fix: JSON.stringify crash)
window.callTruckByKey = function(key){
  var d = window._truckCache && window._truckCache[key];
  if(!d){ return; }
  callTruck(d.co, d.plate, d.phone);
};

function openPostTruck(){
  if(!user){ openAuth('register'); return; }
  document.getElementById('postTruckSuccess').style.display='none';
  var _ptOvr = document.getElementById('postTruckOverlay'); _ptOvr.classList.add('on'); var _ptMdl = _ptOvr.querySelector('.modal'); if(_ptMdl) trapFocus(_ptMdl);
}

function doPostTruck(){
  const from  = document.getElementById('tFrom').value.trim() || 'Тбилиси';
  const to    = document.getElementById('tTo').value.trim() || 'Любое направление';
  // Собираем все выбранные типы
  const selectedTypes = Array.from(document.querySelectorAll('#tTypeCheckboxes input:checked')).map(cb=>cb.value);
  if(selectedTypes.length === 0){ document.getElementById('tTypeError').style.display='block'; return; }
  document.getElementById('tTypeError').style.display='none';
  const type = selectedTypes[0]; // первый тип для основной записи
  const kg    = parseInt(document.getElementById('tKg').value) || 20000;
  const plate = document.getElementById('tPlate').value.trim() || '—';
  const date  = document.getElementById('tDate').value;
  const phone = document.getElementById('tPhone').value.trim();

  const truck = {
    id: 't_' + Date.now(),
    from, to, type, kg, plate, date, phone,
    co: user.name || user.email?.split('@')[0] || (TRANSLATIONS[lang]||TRANSLATIONS['ru']).role_carrier||'Перевозчик',
    rat: null, review_count:0, rating_verified:false, trips: 0, isOwn: true,
  };
  const _tk = getToken ? getToken() : localStorage.getItem('ch_token');
  // Добавляем машину для каждого выбранного типа
  if(_tk){
    selectedTypes.forEach(t => {
      fetch(API_BASE+'/api/trucks/', {
        method:'POST',headers:{'Authorization':'Bearer '+_tk,'Content-Type':'application/json'},
        body:JSON.stringify({truck_type:t,capacity_kg:kg,available_from:from,available_to:to,plate:plate,phone:phone,available_date:date||null,volume_m3:null})
      }).then(r=>r.ok?r.json():null).then(d=>{if(d&&d.id) syncTrucksFromServer();}).catch(()=>{});
    });
  }
  // Добавляем в локальный список
  selectedTypes.forEach((t,i)=>{
    _myTrucks.unshift({...truck, id:'t_'+Date.now()+i, type:t});
  });
  try { localStorage.setItem('ch_my_trucks', JSON.stringify(_myTrucks)); } catch(e){}
  renderTrucks();
  document.getElementById('postTruckSuccess').style.display='block';
  setTimeout(()=>closeModal('postTruckOverlay'), 1200);
}

async function syncTrucksFromServer(){
  const tk = getToken ? getToken() : localStorage.getItem('ch_token');
  const owner=user,current=()=>user===owner&&getToken()===tk;
  if(!owner)return;
  if(!tk) return;
  try{
    const r = await fetch(API_BASE+'/api/trucks/', {headers:{'Authorization':'Bearer '+tk}});
    if(r.ok){
      const d = await r.json();
      if(!current())return;
      const uid = currentUserId;
      const all = (d.trucks||[]).map(t=>({
        id:'srv_'+t.id,publicText:true,userId:t.user_id,from:t.available_from||'Тбилиси',to:t.available_to||'Любое',
        type:t.truck_type,kg:t.capacity_kg,plate:t.plate||'—',phone:t.phone||'',
        co:t.company||(TRANSLATIONS[lang]||TRANSLATIONS['ru']).role_carrier||'Перевозчик',rat:t.rating??null,review_count:t.review_count??0,rating_verified:t.rating_verified===true,trips:t.trips||0,
        isOwn:(t.user_id==uid),date:t.available_date||''
      }));
      _myTrucks = all.filter(t=>t.isOwn);
      window._serverTrucks = all.filter(t=>!t.isOwn);
      renderTrucks();
    }
  }catch(e){}
}

function deleteMyTruck(id){
  if(!confirm(((TRANSLATIONS[lang]||TRANSLATIONS['ru'])).confirm_delete_truck||'Удалить машину из списка?')) return;
  const _tk = getToken ? getToken() : localStorage.getItem('ch_token');
  if(id.startsWith('srv_') && _tk){
    fetch(API_BASE+'/api/trucks/'+id.replace('srv_',''),{method:'DELETE',headers:{'Authorization':'Bearer '+_tk}}).then(()=>syncTrucksFromServer());
    return;
  }
  _myTrucks = _myTrucks.filter(t=>t.id!==id);
  try{localStorage.setItem('ch_my_trucks',JSON.stringify(_myTrucks));}catch(e){}
  renderTrucks();
}

// ── OPEN CARGO MODAL ─────────────────────────────────

// Загружаем сохранённые грузы из localStorage
(function loadPersistedLoads(){
  try {
    const saved = JSON.parse(localStorage.getItem('ch_my_loads')||'[]');
    if(saved.length){
      // Только в _myLoads — LOCAL заполняется с сервера, не из localStorage
      saved.forEach(l=>{ _myLoads.unshift(l); });
    }
  } catch(e){}
  try {
    const savedOrders = JSON.parse(localStorage.getItem('ch_orders')||'[]');
    if(savedOrders.length && typeof _orders !== 'undefined') {
      savedOrders.forEach(o=>_orders.push(o));
    }
  } catch(e){}
})();

window.allLoads=[...LOCAL,...INTL];
let currentCargoId=null;
function openCargo(d){
  currentCargoId=d.id;
  window.currentCargoData=d; // сохраняем данные для addToOrders
  // Сбрасываем карту — каждый груз открывается без старой карты
  const _prevMapBlock = document.getElementById('routeMapBlock');
  if(_prevMapBlock){ _prevMapBlock.style.display='none'; }
  if(typeof _routeMap !== 'undefined' && _routeMap){ try{ _routeMap.destroy(); }catch(e){} _routeMap=null; }
  const _mapBtn = document.querySelector('[onclick="openRouteMap()"]');
  if(_mapBtn){ var _T0=TRANSLATIONS[lang]||TRANSLATIONS['ru']; _mapBtn.textContent=_T0.btn_show_route||'🗺️ Показать маршрут на карте'; }

  // ADR-012: показываем/скрываем демо-плашку
  const _demoBanner = document.getElementById('demoBanner');
  if(_demoBanner){
    if(d.is_demo){
      const _demoText = lang==='ge'
        ? 'დემო-განცხადება, არ არის გამოხმაურებისთვის'
        : 'Демо-объявление, не для отклика';
      document.getElementById('demoBannerText').textContent = _demoText;
      _demoBanner.style.display = '';
    } else {
      _demoBanner.style.display = 'none';
    }
  }

  document.getElementById('mTitle').textContent=`${cargoEndpointLabel(d,'from')} → ${cargoEndpointLabel(d,'to')}`;
  const _loadCreated = d.created_at ? new Date(d.created_at).toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit',year:'2-digit'}) : null;
  const _addedStr = _loadCreated ? `${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).added||'Добавлен'} ${_loadCreated}` : ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).added||'Добавлен') + ' —';
  const _scope = (d.scope||'local').toUpperCase();
  const _co = d.co || d.company || '—';
  document.getElementById('mSub').textContent=`#${_scope}-${String(d.id).padStart(5,'0')} · ${_co} · ${_addedStr}`;
  document.getElementById('mAva').textContent=_co.slice(0,2).toUpperCase();
  document.getElementById('mComp').innerHTML=publicUserName(_co,d.userId??d.user_id);
  // Считаем сколько откликов на этот груз
  const respondCount = (typeof _orders!=='undefined' ? _orders.filter(o=>o.loadId===d.id).length : 0);
  const respondTxt = respondCount > 0 ? ` · 👥 ${respondCount} ${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).unit_respond||'отклик'}` : '';
  // 2.4.4: показываем ✅ только если owner_verified=true
  const _verifiedStr = d.owner_verified
    ? ` · ${(TRANSLATIONS[lang]||TRANSLATIONS["ru"]).verified||"Верифицирован"} ✅`
    : '';
  // 3.1: новый формат «10 сделок · 8 оценок · 4.9★» если есть новые поля
  let _statsStr = publicRatingLabel(d);
  if(d.completed_deals != null && d.completed_deals > 0){
    _statsStr += ` · ${d.completed_deals} ${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).unit_deals||'сделок'}`;
  } else if(d.trips){
    _statsStr += ` · ${d.trips} ${tripsWord(d.trips, lang)}`;
  }
  _statsStr += _verifiedStr + respondTxt;
  document.getElementById('mStats').innerHTML = publicUserName(_statsStr,d.userId??d.user_id);
  document.getElementById('mGrid').innerHTML=`
    <div><div style="font-size:10px;color:#aaa;text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).modal_from||'Откуда'}</div>${cargoEndpointDetails(d,'from')}</div>
    <div><div style="font-size:10px;color:#aaa;text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).modal_to||'Куда'}</div>${cargoEndpointDetails(d,'to')}</div>
    <div><div style="font-size:10px;color:#aaa;text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).modal_date||'Дата загрузки'}</div><div style="font-size:14px;font-weight:700;color:#2ecc71">${esc(formatDateRange(d.date,d.date2))}</div></div>
    <div><div style="font-size:10px;color:#aaa;text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).modal_weight||'Вес'}</div><div style="font-size:14px;font-weight:700">${d.kg.toLocaleString()} ${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).unit_kg||'кг'}</div></div>
    <div><div style="font-size:10px;color:#aaa;text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).modal_truck||'Кузов'}</div><div style="font-size:14px;font-weight:700">${typeof getTypeLabel==='function'?getTypeLabel(d.type):esc(d.typeLabel)}</div></div>
    <div><div style="font-size:10px;color:#aaa;text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).modal_pay||'Оплата'}</div><div style="font-size:14px;font-weight:700">${esc(typeof translatePay==='function'?translatePay(d.pay):d.pay)}</div></div>
  `;
  const _descText = d.desc && d.desc !== 'Груз без описания' ? d.desc : ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).default_desc||'Груз без описания');
  document.getElementById('mDesc').textContent=_descText;

  // Контакты сторон доступны участникам в сделке, а не по тарифу в публичной карточке.
  document.getElementById('mPrice').textContent=`${d.cur||'\$'}${d.price.toLocaleString()}`;
  const _kmBlock = document.getElementById('mKmBlock');
  if(_kmBlock) _kmBlock.style.display = '';
  bindCargoRoadDistance(d,[document.getElementById('mKm')]);
  document.getElementById('respondSuccess').style.display='none';
  // Блок 5: реклама в модале груза (только для чужих грузов)
  var _modalAdSlot = document.getElementById('adSlotModal');
  if(_modalAdSlot) {
    _modalAdSlot.innerHTML = '';
    var _isOwnCheck = currentUserId && d.userId === currentUserId;
    if(!_isOwnCheck && !d.is_demo) {
      _fetchAd('modal').then(function(ad) {
        if(ad && _modalAdSlot) _modalAdSlot.innerHTML = '<div style="position:relative">' + _adHtmlWide(ad) + '</div>';
      });
    }
  }
  // Кнопки: Мой груз → Edit+Delete, чужой → Откликнуться+Телефон
  const _isOwn = currentUserId && d.userId === currentUserId;
  const _actRow = document.getElementById('respondActions');
  if(_actRow){
    // ADR-012: демо-груз — кнопка «Откликнуться» открывает демо-модалку
    if(d.is_demo && !_isOwn){
      const _demoBtn = lang==='ge' ? 'გამოხმაურება' : 'Откликнуться';
      _actRow.innerHTML = `<button onclick="openDemoNotice()" style="flex:1;background:#e8c200;color:#1a1a2e;border:none;padding:14px;border-radius:10px;font-size:15px;font-weight:800;cursor:pointer">🟡 ${_demoBtn}</button>`;
    } else if(_isOwn){
      _actRow.innerHTML = `<div style="display:flex;flex-direction:column;gap:8px;flex:1">
        <div style="display:flex;gap:8px">
          <button onclick="editMyLoad(${d.id})" style="flex:1;background:#1a1a2e;color:#fff;border:none;padding:14px;border-radius:10px;font-size:15px;font-weight:800;cursor:pointer">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_edit||'✏️ Редактировать'}</button>
          <button onclick="closeModal('cargoOverlay');deleteMyLoad(${d.id})" style="background:#e74c3c;color:#fff;border:none;padding:14px;border-radius:10px;font-size:18px;cursor:pointer;min-width:54px">🗑️</button>
        </div>
      </div>`;
    } else if(!currentUserId) {
      // ADR-008: незалогиненный — показываем приглашение войти, кнопки нет
      _actRow.innerHTML = `<div style="text-align:center;padding:14px;background:#f8f9fa;border-radius:10px;font-size:14px;color:#555">
        ${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).respond_login_hint||'Войдите, чтобы откликнуться на груз'} &nbsp;
        <a href="#" onclick="closeModal('cargoOverlay');openAuth('login');return false;" style="color:#f7b731;font-weight:700;text-decoration:none">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_login||'Войти'} →</a>
      </div>`;
    } else {
      const _modalResponded = typeof _orders !== 'undefined' && _orders.some(o => o.loadId === d.id);
      if(_modalResponded){
        const _myOrder = typeof _orders !== 'undefined' && _orders.find(o => o.loadId === d.id);
        const _myOrderId = _myOrder ? _myOrder.id : 0;
        const _myServerId = _myOrder ? (_myOrder.serverId||0) : 0;
        _actRow.innerHTML = `<div style="display:flex;gap:8px;flex:1"><button id="btnRespond" style="flex:1;background:#2ecc71;color:#fff;border:none;padding:14px;border-radius:10px;font-size:15px;font-weight:800;cursor:default" disabled>${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).respond_sent||'✅ Заявка отправлена'}</button><button onclick="cancelMyResponse(${_myOrderId},${_myServerId});closeModal('cargoOverlay')" style="background:#fee;color:#e74c3c;border:1px solid #fcc;padding:14px 16px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_cancel||'✕ Отменить'}</button></div>`;
        document.getElementById('respondSuccess').style.display='block';
      } else {
        _actRow.innerHTML = `<div style="display:flex;flex-direction:column;gap:10px;flex:1"><div style="display:flex;gap:8px;align-items:center"><div style="flex:1;position:relative"><span style="position:absolute;left:12px;top:50%;transform:translateY(-50%);font-weight:700;color:#888">₾</span><input id="respondPrice" type="number" placeholder="${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).ph_your_price||'Ваша цена (необязат.)'}" min="0" style="width:100%;padding:12px 12px 12px 26px;border:1.5px solid #e0e0e0;border-radius:10px;font-size:14px;box-sizing:border-box" onfocus="this.style.borderColor='#f7b731'" onblur="this.style.borderColor='#e0e0e0'"></div><button id="btnRespond" style="background:#f7b731;color:#1a1a2e;border:none;padding:14px 18px;border-radius:10px;font-size:15px;font-weight:800;cursor:pointer;white-space:nowrap" onclick="doRespond()">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_respond||'Откликнуться'}</button></div><div style="font-size:12px;color:#888;text-align:center">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).respond_hint||'📞 После принятия отклика грузовладелец свяжется с вами'}</div></div>`;
      }
    }
  } else {
    const btn = document.getElementById('btnRespond');
    if(btn){ btn.disabled=false; btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_respond_load||'Откликнуться на груз'; }
  }
  var _cgOvr = document.getElementById('cargoOverlay'); _cgOvr.classList.add('on'); var _cgMdl = _cgOvr.querySelector('.modal'); if(_cgMdl) trapFocus(_cgMdl);
}

// ── RESPOND ───────────────────────────────────────────
var _roleIntent=null;
function roleActionText(key){return (TRANSLATIONS[lang]||TRANSLATIONS.ru)[key]||key;}
function renderRoleIntent(){
  const intent=_roleIntent,panel=document.getElementById('roleIntentOverlay');if(!intent||!panel)return;
  document.getElementById('roleIntentTitle').textContent=roleActionText('role_intent_title');
  document.getElementById('roleIntentMessage').textContent=roleActionText(intent.required==='shipper'?'role_intent_carrier':'role_intent_shipper');
  const actions=document.getElementById('roleIntentActions');actions.replaceChildren();
  const options=intent.required==='shipper'?[['find-load','role_find_load'],['post-transport','role_post_transport'],['settings','role_need_shipper']]:[['find-transport','role_find_transport'],['post-load','role_post_load'],['settings','role_need_carrier']];
  for(const [action,key]of options){const button=document.createElement('button');button.type='button';button.className='cab-btn '+(action==='settings'?'edit':'primary');button.dataset.roleIntentAction=action;button.textContent=roleActionText(key);
    button.addEventListener('click',()=>{if(_roleIntent!==intent||user!==intent.owner||getToken()!==intent.token)return;closeModal('roleIntentOverlay');_roleIntent=null;
      if(action==='settings'){openSettings();const hint=document.getElementById('sRoleHint');if(hint)hint.textContent=roleActionText('role_both_save_hint');if(globalThis.accountSettings)globalThis.accountSettings.focusRole();else document.getElementById('sRole')?.focus();}
      else if(action==='find-load')showSection('loads',null);else if(action==='find-transport')showSection('trucks',null);else if(action==='post-transport')openPostTransportOffer();else if(action==='post-load')openPostLoad();
    });actions.appendChild(button);
  }
}
function ensureActionRole(required,serverDenied=false){
  if(!serverDenied&&user&&[required,'both'].includes(user.role))return true;
  if(!user||!getToken()){openAuth('login');return false;}
  _roleIntent={required,owner:user,token:getToken()};
  for(const id of ['cargoOverlay','postOverlay','postTransportOverlay','transportRequestOverlay'])if(document.getElementById(id)?.classList.contains('on'))closeModal(id);
  renderRoleIntent();const panel=document.getElementById('roleIntentOverlay');if(panel){panel.classList.add('on');const modal=panel.querySelector('.modal');if(modal)trapFocus(modal);}return false;
}
function doRespond(){
  const _tk = getToken ? getToken() : localStorage.getItem('ch_token');
  if(!user || !user.email || !_tk){ closeModal('cargoOverlay'); openAuth('login'); return; }
  if(typeof ensureActionRole==='function'&&!ensureActionRole('carrier'))return;
  if(typeof window!=='undefined'&&window.CaucasLegal&&!window.CaucasLegal.allowAction())return;
  const _respondOwner=user,_respondToken=_tk;
  const _responseCurrent=()=>user===_respondOwner&&getToken()===_respondToken;

  // Проверка профиля — только для перевозчиков (carrier)
  // shipper и both могут откликаться без заполнения профиля перевозчика
  if(user.role === 'carrier'){
    const missingFields=[];
    if(!user.inn) missingFields.push('ИНН / ID код компании');
    if(missingFields.length){
      showToastWarn('❌ Заполните профиль: ' + missingFields.join(', '));
      closeModal('cargoOverlay');
      if(typeof openSettings==='function'){openSettings();globalThis.accountSettings?.show('legal');document.getElementById('sInnAll')?.focus?.();}
      return;
    }
  }

  if(!canRespond()){ openPaywall('respond'); return; }
  const btn=document.getElementById('btnRespond');
  if(!btn || btn.disabled) return;
  btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).lbl_sending||'Отправляем...'; btn.disabled=true;

  // Реальный запрос к API
  const _d = window.currentCargoData || window.allLoads?.find(l=>l.id==currentCargoId);
  const _loadServerId = _d?.serverId || _d?.id;
  if(getToken() && _loadServerId){
    const _priceInput = document.getElementById('respondPrice');
    const _priceVal = _priceInput && _priceInput.value ? parseFloat(_priceInput.value) : null;
    fetch('https://api-production-f3ea.up.railway.app/api/responses/load/'+_loadServerId, {
      method:'POST',
      headers:{'Authorization':'Bearer '+getToken(),'Content-Type':'application/json'},
      body:JSON.stringify({price: _priceVal})
    }).then(async r=>{
      const data=await r.json().catch(()=>null);
      if(_responseCurrent()&&!r.ok&&typeof window!=='undefined'&&window.CaucasLegal?.handleError?.(data?.detail)){btn.disabled=false;btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS.ru).btn_respond_back||'Предложить перевозку';return;}
      if(!_responseCurrent())return;
      if(r.status===403){
        btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS.ru).btn_respond_back||'Откликнуться';btn.disabled=false;
        const detail=data?.detail;
        if(detail?.code==='carrier_role_required'&&typeof ensureActionRole==='function'){ensureActionRole('carrier',true);return;}
        if(detail?.error==='limit_exceeded'||(typeof detail==='string'&&detail.startsWith('respond_limit|'))){
          closeModal('cargoOverlay');openPaywall('respond');return;
        }
        return data?.detail?data:{detail:(TRANSLATIONS[lang]||TRANSLATIONS.ru).err_response_save||'Не удалось отправить отклик'};
      }
      // 401 — токен истёк, открываем логин
      if(r.status === 401){
        if(typeof doLogout==='function')doLogout('local');
        else if(setToken(null)!==false)localStorage.removeItem('ch_user');
        btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_respond_back||'Откликнуться'; btn.disabled=false;
        closeModal('cargoOverlay');
        if(typeof openAuth==='function') openAuth('login');
        return;
      }
      if(!data || (!r.ok&&!data.detail) || (r.ok&&!data.detail&&(!data.ok||!data.response_id))){
        btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS.ru).btn_respond_back||'Откликнуться';btn.disabled=false;
        showToastWarn((TRANSLATIONS[lang]||TRANSLATIONS.ru).err_response_save||'Не удалось отправить отклик. Попробуйте ещё раз.');
        return;
      }
      return data;
    }).then(r=>{
      if(!r||!_responseCurrent()) return;
      // Обрабатываем ошибки от сервера
      if(r?.detail){
        const detail = typeof r.detail === 'string' ? r.detail : JSON.stringify(r.detail);
        btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_respond_back||'Откликнуться'; btn.disabled=false;
        if(detail.includes('|')){
          const code = detail.split('|')[0];
          const msg  = detail.split('|')[1];
          if(code === 'respond_limit'){
            closeModal('cargoOverlay'); openPaywall('respond');
          } else if(code === 'shipper_cannot_respond'){
            if(confirm('⚠️ ' + msg + '\n\nПерейти в настройки?')){
              closeModal('cargoOverlay');
              if(typeof openSettings === 'function'){openSettings();globalThis.accountSettings?.focusRole();}
            }
          } else { alert('⚠️ ' + msg); }
        } else if(detail === 'Cannot respond to your own load'){
          showToastWarn((TRANSLATIONS[lang]||TRANSLATIONS['ru']).warn_own_load||'⚠️ Нельзя откликнуться на собственный груз');
        } else if(detail === 'Already responded'){
          showToastWarn((TRANSLATIONS[lang]||TRANSLATIONS['ru']).warn_already_responded||'⚠️ Вы уже откликались на этот груз');
        } else if(detail === 'Authorization required' || detail === 'Invalid or expired token' || detail.toLowerCase().includes('token')){
          if(typeof doLogout==='function')doLogout('local');
          else if(setToken(null)!==false)localStorage.removeItem('ch_user');
          closeModal('cargoOverlay');
          if(typeof openAuth==='function') openAuth('login');
          return;
        } else {
          showToastWarn('⚠️ ' + detail);
        }
        return;
      }
      const serverResponseId = r?.response_id || null;
      const visibleId=window.currentCargoData?.serverId||window.currentCargoData?.id||currentCargoId;
      if(visibleId==_loadServerId){
        document.getElementById('respondSuccess').style.display='block';btn.textContent='✅ Заявка отправлена';
      }
      addToOrders(serverResponseId,_d);
      if(typeof refreshNotifications==='function')refreshNotifications();
      if(typeof renderLoads === 'function') renderLoads();
    }).catch(()=>{
      if(!_responseCurrent())return;
      // Сетевая ошибка — не показываем "успех", честно сообщаем об ошибке
      btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_respond_back||'Откликнуться'; btn.disabled=false;
      showToastWarn((TRANSLATIONS[lang]||TRANSLATIONS['ru']).warn_network||'⚠️ Ошибка сети. Проверьте интернет-соединение и попробуйте ещё раз.');
    });
  } else {
    // Нет токена — закрываем модалку, открываем логин
    // (кнопка не должна быть видна незалогиненным — это fallback)
    closeModal('cargoOverlay');
    if(typeof openAuth==='function') openAuth('login');
  }
}
function addToOrders(serverResponseId,cargoData=null){
  // Берём данные текущего груза
  const d = cargoData || window.currentCargoData || 
            window.allLoads?.find(l=>l.id===currentCargoId) ||
            window.allLoads?.find(l=>l.id==currentCargoId); // нестрогое сравнение на случай строка/число
  if(!d){ console.warn('[addToOrders] cargo not found, id:', currentCargoId); return; }

  // Добавляем в _orders массив
  const order = {
    id: Date.now(),
    serverId: serverResponseId || null,
    loadId: d.id,
    title: `${d.from} → ${d.to}`,
    price: d.price,
    cur: d.cur||'₾',
    co: d.co,
    status: 'pending',
    created: Date.now()
  };
  if(typeof _orders !== 'undefined') { _orders.push(order); persistOrders(); }

  // Добавляем отклик к грузу (виден грузовладельцу)
  if(d && typeof _loadResponses !== 'undefined'){
    if(!_loadResponses[d.id]) _loadResponses[d.id]=[];
    _loadResponses[d.id].push({
      id: Date.now(),
      name: user?.name || (TRANSLATIONS[lang]||TRANSLATIONS['ru']).role_carrier||'Перевозчик',
      truck: user?.truckType || 'Тент',
      tonnage: user?.tonnage || '?',
      rating: user?.rating??user?.rat??null,
      review_count:user?.review_count??0,rating_verified:user?.rating_verified===true,
      status: 'pending',
      userId: user?.email
    });
  }

  // Обновляем счётчик откликов в профиле
  updateRespondCount();

  // Перерисовываем
  if(typeof _renderOrders === 'function') _renderOrders();
}

async function acceptResponse(loadId, respId){
  var legalResponseOwner=typeof user==='undefined'?null:user;
  if(typeof window!=='undefined'&&window.CaucasLegal&&!window.CaucasLegal.allowAction())return;
  var tk = typeof getToken==='function'?getToken():null;
  if(!tk||!legalResponseOwner){ showToastWarn((TRANSLATIONS[lang]||TRANSLATIONS['ru']).warn_login||(lang==='ge'?'შედით ანგარიშში':'⚠️ Войдите в аккаунт')); return; }
  if(!Number.isSafeInteger(respId)||respId<=0)return;
  const pending=acceptResponse.pending||(acceptResponse.pending=new Set()),key=tk+':'+respId;
  if(pending.has(key)||(typeof rejectResponse==='function'&&rejectResponse.pending?.has(key)))return;
  pending.add(key);
  const current=()=>user===legalResponseOwner&&getToken()===tk;
  try {
    const _accR = await fetch(API_BASE + '/api/responses/accept/' + respId, {
      method: 'POST', credentials:'omit', redirect:'error',
      headers: { 'Authorization': 'Bearer ' + tk }
    });
    // CONTRACT-3: sync with real backend fields
    // accept_response returns: {ok, deal_id, deal_number, status}
    // carrier_name/carrier_phone are NOT in this response (ADR-013)
    // They are visible to shipper via GET /api/deals/my after deal created
    let _ad = null; try { _ad = await _accR.json(); } catch(e){}
    if(!current())return;
    if(!_accR.ok&&typeof window!=='undefined'&&window.CaucasLegal?.handleError?.(_ad?.detail))return;

    // CONTRACT-3 б): navigate ONLY on success (2xx). On 4xx/5xx — stay, show error.
    if (!_accR.ok || _ad?.ok!==true || !Number.isSafeInteger(_ad.deal_id) || _ad.deal_id<=0) {
      const _T = TRANSLATIONS[lang]||TRANSLATIONS['ru'];
      let errDetail = typeof _ad?.detail === 'string' ? _ad.detail : '';
      // Переводим известные английские ошибки бэкенда
      if (errDetail === 'Deal already exists for this load') {
        errDetail = lang === 'ge'
          ? 'ამ ტვირთზე გარიგება უკვე არსებობს'
          : 'По этому грузу уже создана сделка';
      } else {
        errDetail = _T.err_accept_response || (lang==='ge'?'გამოხმაურების მიღება ვერ მოხერხდა':'Ошибка при принятии отклика');
      }
      showToastWarn('⚠️ ' + errDetail);
      return;
    }

    // Fallback chain: real fields → generated from deal_id → empty
    const _dNum = _ad?.deal_number || (_ad?.deal_id ? ('CH-' + String(_ad.deal_id).padStart(4,'0')) : '');
    // CONTRACT-3 UX fix: navigate to Deals tab so user sees carrier contacts immediately
    // (contacts are in GET /api/deals/my, ADR-013 — not in accept_response itself)
    const T = TRANSLATIONS[lang]||TRANSLATIONS['ru'];
    const dealLabel = _dNum ? (' ' + _dNum) : '';
    const msg = (T.deal_created_msg || '✅ Сделка создана') + dealLabel + '. ' + (T.deal_contacts_hint || 'Контакты перевозчика — в разделе «Сделки».');
    if(typeof showToast==='function')showToast(msg.replace('⚠️ ', '✅ '),'#17784f');
    else showToastWarn(msg.replace('⚠️ ', '✅ '));
    if(typeof refreshNotifications==='function')refreshNotifications();
    // Auto-navigate to cabinet → Deals tab so carrier contacts are immediately visible
    if(typeof showSection === 'function') showSection('orders', null);
    if(typeof loadCabinetData === 'function') loadCabinetData();
    // Switch to deals sub-tab after data loads; find button to activate it visually
    setTimeout(function(){
      if(current()&&typeof switchCabTab === 'function'){
        var dealsBtn = document.querySelector('.cab-tab[onclick*=\'deals\']');
        switchCabTab('deals', dealsBtn || null);
        if(typeof window!=='undefined')window.CaucasDeals?.open?.(_ad?.deal_id);
      }
    }, 400);
    return _ad;
  } catch(e) {
    if(current())showToastWarn((TRANSLATIONS[lang]||TRANSLATIONS['ru']).warn_network||(lang==='ge'?'კავშირის შეცდომა. შეამოწმეთ ინტერნეტი.':'⚠️ Ошибка сети. Проверьте интернет-соединение.'));
  } finally { pending.delete(key); }
}

async function cancelMyResponse(orderId, serverId, reviewed=false){
  const owner=user,tk=typeof getToken==='function'?getToken():null;
  if(!owner||!tk){showToastWarn(lang==='ge'?'შედით ანგარიშში':'Войдите в аккаунт');return;}
  const order=_orders.find(o=>o.id===orderId);
  let id=serverId||order?.serverId;
  const fail=()=>showToastWarn(lang==='ge'?'გამოხმაურების გაუქმება ვერ მოხერხდა. განაახლეთ სია.':'Не удалось отозвать отклик. Обновите список.');
  if((order?.serverId&&order.serverId!==id)||(order?.status&&order.status!=='pending')||(!id&&!order?.loadId)){fail();return;}
  const pending=cancelMyResponse.pending||(cancelMyResponse.pending=new Set()),key=tk+':'+orderId;
  if(pending.has(key))return;
  if(!reviewed&&!confirm((TRANSLATIONS[lang]||TRANSLATIONS.ru).confirm_cancel||(lang==='ge'?'გსურთ გამოხმაურების გაუქმება?':'Отозвать отклик?')))return;
  pending.add(key);
  const current=()=>user===owner&&getToken()===tk;
  const options={headers:{Authorization:'Bearer '+tk},credentials:'omit',redirect:'error'};
  try{
    // Older local rows may not yet have their response ID. Resolve it without changing the list.
    if(!id){
      const lookup=await fetch(API_BASE+'/api/responses/my',options);
      const data=lookup.ok?await lookup.json():null;
      if(!current())return;
      id=data?.responses?.find(row=>row.load_id===order.loadId&&row.status==='pending')?.id;
    }
    if(!Number.isSafeInteger(id)||id<=0){fail();return;}
    const response=await fetch(API_BASE+'/api/responses/cancel/'+id,{...options,method:'DELETE'});
    const data=await response.json();
    if(!current())return;
    if(!response.ok||data?.ok!==true||data.status!=='withdrawn'){fail();return;}
    const record=_orders.find(o=>o.serverId===id||(!o.serverId&&o.id===orderId&&o.loadId===order?.loadId));
    if(record){record.serverId=id;record.status=data.status;persistOrders();}
    _renderOrders();
    if(typeof renderLoads==='function')renderLoads();
    if(!reviewed&&typeof showToast==='function')showToast(lang==='ge'?'გამოხმაურება გაუქმდა':'Отклик отозван');
    return true;
  }catch(e){if(current())fail();}
  finally{pending.delete(key);}
}

async function rejectResponse(loadId,respId){
  const token=typeof getToken==='function'?getToken():null,owner=user;
  if(!owner||!token){showToastWarn(lang==='ge'?'შედით ანგარიშში':'Войдите в аккаунт');return;}
  if(!Number.isSafeInteger(respId)||respId<=0)return;
  const pending=rejectResponse.pending||(rejectResponse.pending=new Set()),key=token+':'+respId;
  if(pending.has(key)||(typeof acceptResponse==='function'&&acceptResponse.pending?.has(key)))return;
  pending.add(key);
  const current=()=>user===owner&&getToken()===token;
  try{
    const response=await fetch(API_BASE+'/api/responses/reject/'+respId,{
      method:'POST',credentials:'omit',redirect:'error',headers:{Authorization:'Bearer '+token}
    });
    const data=await response.json().catch(()=>null);
    if(!current())return;
    if(!response.ok||data?.ok!==true){
      showToastWarn(lang==='ge'?'გამოხმაურების უარყოფა ვერ მოხერხდა':'Не удалось отклонить отклик');return;
    }
    const record=(_loadResponses[loadId]||[]).find(row=>row.id===respId);
    if(record)record.status='rejected';
    if(typeof renderCabLoads==='function')renderCabLoads();
    else if(typeof _renderOrders==='function')_renderOrders();
    if(typeof refreshNotifications==='function')refreshNotifications();
    return true;
  }catch(e){if(current())showToastWarn(lang==='ge'?'კავშირის შეცდომა':'Ошибка соединения');}
  finally{pending.delete(key);}
}

function updateRespondCount(){
  const count = typeof _orders !== 'undefined' ? _orders.length : 0;
  if(typeof window!=='undefined')window.CaucasProfileMenu?.sync?.();
  // Бейдж на кнопке "Мои заказы"
  const navTabs = document.querySelectorAll('.nav-tab');
  navTabs.forEach(tab=>{
    if(tab.textContent.includes('Заказы')){
      if(count>0) tab.innerHTML=`📋 Мои заказы <span style="background:#e74c3c;color:#fff;border-radius:10px;font-size:10px;padding:1px 5px;margin-left:2px">${count}</span>`;
    }
  });
}
// Существующие ссылки открывают справку о бесплатном доступе.
// Ответ об ограничении от старого сервера никогда не означает покупку доступа.
function openPaywall(reason){
  if(reason){ showLimitModal(); return; }
  const dialog = document.getElementById('paywallOverlay');
  if(!dialog) return;
  dialog.classList.add('on');
  const body = dialog.querySelector('.modal');
  if(body) trapFocus(body);
}

function getPlanBadge(){
  const label = (TRANSLATIONS[lang] || TRANSLATIONS.ru).free_access;
  return '<span data-i18n="free_access" style="background:#2ecc71;color:#fff;font-size:10px;padding:2px 8px;border-radius:8px;font-weight:700">'+label+'</span>';
}

function showPhone(){
  if(!user){ closeModal('cargoOverlay'); openAuth('login'); return; }
  if(!canSeeContact()){ openPaywall('contact'); return; }
  const d=(window.allLoads||[]).find(x=>x.id===currentCargoId);
  const phoneHref=dealPhoneHref(d?.owner_phone||d?.phone);
  if(!phoneHref){
    showToastWarn(lang==='ge'
      ?'კონტაქტი მიუწვდომელია. გამოხმაურების მიღების შემდეგ გახსენით «გარიგებები».'
      :'Контакт недоступен. После принятия отклика откройте «Сделки».');
    return;
  }
  window.location.href=phoneHref;
}

// ── AUTH ──────────────────────────────────────────────
function openAuth(tab){
  var _authOvr = document.getElementById('authOverlay'); _authOvr.classList.add('on'); var _authMdl = _authOvr.querySelector('.modal'); if(_authMdl) trapFocus(_authMdl);
  switchAuth(tab);
}
function switchAuth(tab){
  document.getElementById('formLogin').style.display=tab==='login'?'block':'none';
  document.getElementById('formRegister').style.display=tab==='register'?'block':'none';
  document.getElementById('formForgot').style.display=tab==='forgot'?'block':'none';
  document.getElementById('tabLogin').classList.toggle('active',tab==='login');
  document.getElementById('tabRegister').classList.toggle('active',tab==='register');
  if(tab==='register') backToStep1();
}

// ── PASSWORD RECOVERY & CHANGE ───────────────────────────
let _forgotEmail='', _recoveryRevision=0, _forgotSending=null, _forgotResetting=null;
let _passwordChanging=null;
function _passwordSession(){return{owner:user,token:typeof getToken==='function'?getToken():null};}
function _passwordSessionCurrent(session){return user===session.owner&&(typeof getToken==='function'?getToken():null)===session.token;}
function _passwordError(data,fallback){
  if(typeof data?.detail==='string')return data.detail;
  if(Array.isArray(data?.detail)&&typeof data.detail[0]?.msg==='string')return data.detail[0].msg;
  return fallback;
}
function _recoveryError(status,reset=false){
  if(status===429)return lang==='ge'?'ძალიან ბევრი მოთხოვნაა. მოგვიანებით სცადეთ ხელახლა.':'Слишком много запросов. Попробуйте позже.';
  if(reset&&status===400)return lang==='ge'?'კოდი არასწორია ან ვადა გაუვიდა. შეამოწმეთ კოდი ან მოითხოვეთ ახალი.':'Код неверный или устарел. Проверьте его или запросите новый.';
  if(reset)return lang==='ge'?'პაროლის შეცვლა ვერ მოხერხდა. მოგვიანებით სცადეთ ხელახლა.':'Не удалось изменить пароль. Попробуйте позже.';
  return lang==='ge'?'კოდის მოთხოვნა ვერ მოხერხდა. მოგვიანებით სცადეთ ხელახლა.':'Не удалось запросить код. Попробуйте позже.';
}
function _newPasswordError(password){
  if([...password].length<8)return lang==='ge'?'პაროლი უნდა შეიცავდეს მინიმუმ 8 სიმბოლოს':'Пароль должен содержать минимум 8 символов';
  if(new TextEncoder().encode(password).length>72)return lang==='ge'?'პაროლი ძალიან გრძელია. გამოიყენეთ უფრო მოკლე პაროლი':'Пароль слишком длинный. Используйте более короткий пароль';
  if(typeof _WEAK_PASS!=='undefined'&&_WEAK_PASS.has(password.toLowerCase()))return lang==='ge'?'აირჩიეთ უფრო საიმედო პაროლი':'Выберите более надёжный пароль';
  return '';
}
function _passwordFieldError(id,message){
  const element=document.getElementById(id);if(element){element.textContent=message;element.style.display=message?'block':'none';}
}
function _recoveryViewCurrent(snapshot){
  return _passwordSessionCurrent(snapshot.session)&&snapshot.revision===_recoveryRevision&&
    document.getElementById('authOverlay')?.classList.contains('on')&&document.getElementById('formForgot')?.style.display==='block';
}
function _recoveryCurrent(snapshot,includePassword=false){
  if(!_passwordSessionCurrent(snapshot.session)||snapshot.revision!==_recoveryRevision||
    !document.getElementById('authOverlay')?.classList.contains('on')||
    document.getElementById('formForgot')?.style.display!=='block')return false;
  if(document.getElementById('forgotEmail')?.value.trim()!==snapshot.email)return false;
  return !includePassword||(document.getElementById('forgotCode')?.value.trim()===snapshot.code&&
    document.getElementById('forgotNewPass')?.value===snapshot.password&&document.getElementById('forgotNewPass2')?.value===snapshot.confirmation);
}
function _clearPasswordInputs(){
  for(const id of ['loginPass','regPass','forgotCode','forgotNewPass','forgotNewPass2','changeOldPass','changeNewPass','changeNewPass2','deletePasswordInput']){
    const field=document.getElementById(id);if(field)field.value='';
  }
}
function _clearCredentialSession(){
  if(typeof doLogout==='function')doLogout('local');
  else{if(typeof setToken==='function')setToken(null);user=null;currentUserId=null;_lsDel('ch_user');}
  _clearPasswordInputs();
}
function _resetPasswordChangeForm(){
  const block=document.getElementById('passwordChangeBlock');if(block)block.open=false;
  for(const id of ['changeOldPass','changeNewPass','changeNewPass2']){const field=document.getElementById(id);if(field)field.value='';}
  _passwordFieldError('changePasswordError','');
  const button=document.getElementById('btnChangePassword');if(button)button.disabled=false;
}
function showForgotForm(){
  _recoveryRevision++;_forgotEmail='';
  document.getElementById('formLogin').style.display='none';
  document.getElementById('formRegister').style.display='none';
  document.getElementById('formForgot').style.display='block';
  document.getElementById('forgotStep1').style.display='block';
  document.getElementById('forgotStep2').style.display='none';
  document.getElementById('forgotSuccess').style.display='none';
  _passwordFieldError('forgotError','');_passwordFieldError('forgotError2','');
  for(const id of ['forgotCode','forgotNewPass','forgotNewPass2'])document.getElementById(id).value='';
  for(const id of ['btnForgotSend','btnForgotReset']){const button=document.getElementById(id);if(button)button.disabled=false;}
  const email=document.getElementById('loginEmail').value.trim();if(email)document.getElementById('forgotEmail').value=email;
  _updateResendCooldown();
}
async function doForgotStep1(){
  const errorId=document.getElementById('forgotStep2').style.display==='block'?'forgotError2':'forgotError';
  const email=document.getElementById('forgotEmail').value.trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){
    _passwordFieldError(errorId,lang==='ge'?'შეიყვანეთ სწორი email':'Введите корректный email');return;
  }
  if(_forgotSending?.revision===_recoveryRevision)return;
  if(_resendRemaining(email)>0){
    _passwordFieldError(errorId,lang==='ge'?'ხელახლა გაგზავნამდე ცოტა ხანს დაელოდეთ':'Подождите перед повторной отправкой кода');return;
  }
  const snapshot={email,revision:_recoveryRevision,session:_passwordSession()};
  const button=document.getElementById('btnForgotSend');
  _forgotSending=snapshot;if(button)button.disabled=true;_updateResendCooldown();_passwordFieldError(errorId,'');
  try{
    const response=await fetch(API_BASE+'/api/auth/forgot-password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email})});
    const data=await response.json().catch(()=>null);
    if(!_recoveryCurrent(snapshot))return;
    if(!response.ok||data?.ok===false||typeof data?.message!=='string'||!data.message.trim()){
      if(response.status===429){const seconds=Number(response.headers?.get('Retry-After'));if(Number.isFinite(seconds)&&seconds>0)_startResendCooldown(Math.min(900,seconds),email);}
      _passwordFieldError(errorId,_recoveryError(response.status));return;
    }
    _forgotEmail=email;
    document.getElementById('forgotEmailShow').textContent=email;
    document.getElementById('forgotStep1').style.display='none';
    document.getElementById('forgotStep2').style.display='block';
    document.getElementById('forgotCode').value='';
    _passwordFieldError('forgotError2','');_startResendCooldown(60,email);
  }catch(e){if(_recoveryCurrent(snapshot))_passwordFieldError(errorId,lang==='ge'?'კავშირის შეცდომა':'Ошибка соединения');}
  finally{
    if(_forgotSending===snapshot)_forgotSending=null;
    if(_recoveryViewCurrent(snapshot)){if(button)button.disabled=false;_updateResendCooldown();}
  }
}
async function doForgotStep2(){
  if(_forgotResetting?.revision===_recoveryRevision)return;
  const email=_forgotEmail,code=document.getElementById('forgotCode').value.trim();
  const password=document.getElementById('forgotNewPass').value,confirmation=document.getElementById('forgotNewPass2').value;
  if(!email){_passwordFieldError('forgotError2',lang==='ge'?'ჯერ მოითხოვეთ კოდი email-ზე':'Сначала запросите код на email');return;}
  if(!/^[0-9]{6}$/.test(code)){_passwordFieldError('forgotError2',lang==='ge'?'შეიყვანეთ 6-ციფრიანი კოდი':'Введите код из 6 цифр');return;}
  const invalid=_newPasswordError(password);
  if(invalid){_passwordFieldError('forgotError2',invalid);return;}
  if(password!==confirmation){_passwordFieldError('forgotError2',lang==='ge'?'პაროლები არ ემთხვევა':'Пароли не совпадают');return;}
  const snapshot={email,code,password,confirmation,revision:_recoveryRevision,session:_passwordSession()};
  const button=document.getElementById('btnForgotReset');
  _forgotResetting=snapshot;if(button)button.disabled=true;_passwordFieldError('forgotError2','');
  try{
    const response=await fetch(API_BASE+'/api/auth/reset-password',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email,code,new_password:password})});
    const data=await response.json().catch(()=>null);
    if(!_passwordSessionCurrent(snapshot.session))return;
    if(!response.ok||!(data?.ok===true||(data?.ok==null&&typeof data?.message==='string'&&data.message.trim()))){
      if(_recoveryCurrent(snapshot,true))_passwordFieldError('forgotError2',_recoveryError(response.status,true));return;
    }
    const currentForm=_recoveryCurrent(snapshot,true);
    _clearCredentialSession();_forgotEmail='';
    if(currentForm){
      document.getElementById('forgotStep2').style.display='none';
      document.getElementById('forgotSuccess').style.display='block';
      document.getElementById('loginEmail').value=email;
    }
  }catch(e){if(_recoveryCurrent(snapshot,true))_passwordFieldError('forgotError2',lang==='ge'?'კავშირის შეცდომა':'Ошибка соединения');}
  finally{
    if(_forgotResetting===snapshot)_forgotResetting=null;
    if(_passwordSessionCurrent(snapshot.session)&&snapshot.revision===_recoveryRevision&&button)button.disabled=false;
  }
}
async function changePassword(){
  const session=_passwordSession();if(!session.owner||!session.token)return;
  const revision=openSettings.revision||0;
  if(_passwordChanging&&_passwordChanging.revision===revision&&_passwordSessionCurrent(_passwordChanging.session))return;
  const oldPassword=document.getElementById('changeOldPass').value;
  const password=document.getElementById('changeNewPass').value,confirmation=document.getElementById('changeNewPass2').value;
  if(!oldPassword){_passwordFieldError('changePasswordError',lang==='ge'?'შეიყვანეთ მიმდინარე პაროლი':'Введите текущий пароль');return;}
  const invalid=_newPasswordError(password);
  if(invalid){_passwordFieldError('changePasswordError',invalid);return;}
  if(password!==confirmation){_passwordFieldError('changePasswordError',lang==='ge'?'პაროლები არ ემთხვევა':'Пароли не совпадают');return;}
  const snapshot={session,revision,oldPassword,password,confirmation};
  const current=()=>_passwordSessionCurrent(session)&&(openSettings.revision||0)===revision&&
    document.getElementById('settingsOverlay')?.classList.contains('on')&&
    document.getElementById('changeOldPass')?.value===oldPassword&&document.getElementById('changeNewPass')?.value===password&&
    document.getElementById('changeNewPass2')?.value===confirmation;
  const button=document.getElementById('btnChangePassword');
  _passwordChanging=snapshot;if(button)button.disabled=true;_passwordFieldError('changePasswordError','');
  try{
    const response=await fetch(API_BASE+'/api/auth/change-password',{method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.token},
      body:JSON.stringify({old_password:oldPassword,new_password:password})});
    const data=await response.json().catch(()=>null);
    if(!_passwordSessionCurrent(session))return;
    if(!response.ok||!(data?.ok===true||(typeof data?.message==='string'&&data.message))){
      if(current())_passwordFieldError('changePasswordError',_passwordError(data,lang==='ge'?'პაროლის შეცვლა ვერ მოხერხდა':'Не удалось изменить пароль'));return;
    }
    const email=session.owner.email||document.getElementById('sEmail')?.value||'';
    _clearCredentialSession();closeModal('settingsOverlay');openAuth('login');
    document.getElementById('loginEmail').value=email;
    showToastWarn(lang==='ge'?'პაროლი შეიცვალა. შედით ახალი პაროლით':'Пароль изменён. Войдите с новым паролем');
  }catch(e){if(current())_passwordFieldError('changePasswordError',lang==='ge'?'კავშირის შეცდომა':'Ошибка соединения');}
  finally{
    if(_passwordChanging===snapshot)_passwordChanging=null;
    if(_passwordSessionCurrent(session)&&(openSettings.revision||0)===revision&&button)button.disabled=false;
  }
}
// ── END PASSWORD RECOVERY & CHANGE ──────────────────────

function selectRegType(type){
  // подсветка выбранной кнопки
  ['rtCarrier','rtShipperCo','rtShipperPerson'].forEach(id=>{
    document.getElementById(id).classList.remove('selected');
  });
  const map={carrier:'rtCarrier',shipper_company:'rtShipperCo',shipper_person:'rtShipperPerson'};
  document.getElementById(map[type]).classList.add('selected');

  document.getElementById('regRole').value=type;
  document.getElementById('regStep1').style.display='none';
  document.getElementById('regStep2').style.display='block';

  // настраиваем поля по типу
  const isCarrier=type==='carrier';
  const isCompany=type==='carrier'||type==='shipper_company';
  const isPerson=type==='shipper_person';

  document.getElementById('regCompanyFields').style.display=isCompany?'block':'none';
  document.getElementById('regCarrierFields').style.display=isCarrier?'block':'none';

  const nameLabel=document.getElementById('regNameLabel');
  const nameInput=document.getElementById('regName');
  if(isCarrier){
    nameLabel.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).lbl_company_name||'Название компании / ФИО ИП';
    nameInput.placeholder='ООО ГрузТранс или Иванов И.И.';
  } else if(type==='shipper_company'){
    nameLabel.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).lbl_company_name||'Название компании / ФИО ИП';
    nameInput.placeholder='ООО СтройКарго или Петров А.В.';
  } else {
    nameLabel.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).lbl_person_name||'Ваше имя';
    nameInput.placeholder='Имя Фамилия';
  }
}

function backToStep1(){
  const shipperChoices=document.getElementById('regShipperChoices');if(shipperChoices)shipperChoices.hidden=true;
  document.getElementById('rtCargoOwner')?.setAttribute('aria-expanded','false');
  document.getElementById('regStep1').style.display='block';
  document.getElementById('regStep2').style.display='none';
  ['rtCarrier','rtShipperCo','rtShipperPerson'].forEach(id=>{
    document.getElementById(id).classList.remove('selected');
  });
}
function applyCarrierProfileDefaults(profile,target,roleReadRevision){
  if(!profile||!target) return;
  if(['carrier','shipper','both'].includes(profile.role)&&(roleReadRevision===undefined||roleReadRevision===(globalThis._profileRoleWriteRevision||0)))target.role=profile.role;
  // Document party names are private server fields, independent of the display name.
  target.legalNameKa=typeof profile.legal_name_ka==='string'?profile.legal_name_ka:'';
  target.legalNameKaConfirmed=!!target.legalNameKa&&profile.legal_name_ka_confirmed===true;
  if(Object.prototype.hasOwnProperty.call(profile,'truck_type')&&profile.truck_type!==undefined)
    target.truckType=profile.truck_type??'';
  if(Object.prototype.hasOwnProperty.call(profile,'tonnage')&&profile.tonnage!==undefined){
    if(profile.tonnage===null) target.tonnage='';
    else {
      try{target.tonnage=carrierTonnageValue(profile.tonnage);}catch(error){}
    }
  }
}
function readCarrierTonnage(inputId){
  const input=document.getElementById(inputId);
  try{return carrierTonnageValue(input?.value??'');}
  catch(error){
    if(input){
      input.classList.add('input-error');
      input.addEventListener('input',()=>input.classList.remove('input-error'),{once:true});
      input.focus();
    }
    showToastWarn(lang==='ge'
      ?'ტვირთამწეობა უნდა იყოს 0-ზე მეტი და არაუმეტეს 100 ტონის'
      :error.message);
    return undefined;
  }
}

async function doLogin(){
  if(typeof CaucasAPI==='undefined'){
    showToastWarn((TRANSLATIONS[lang]||TRANSLATIONS.ru).warn_network||'Нет связи с сервером');return;
  }
  if(document.querySelector('#formLogin .btn-primary')?.disabled) return;
  const email=document.getElementById('loginEmail').value;
  const pass=document.getElementById('loginPass').value;
  if(!email||!pass){alert('Заполните email и пароль');return;}

  const btn=document.querySelector('#formLogin .btn-primary');
  if(btn){btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).lbl_logging||'Входим...';btn.disabled=true;}

  // Пробуем API
  let userData={name:email.split('@')[0],email};
  if(typeof CaucasAPI!=='undefined'){
    const r=await CaucasAPI.login({email,password:pass});
    if(r.ok){
      userData={...userData,userId:r.user_id,role:r.role,token:r.token};
      currentUserId=r.user_id; // обновляем сразу
    } else {
      if(btn){btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_login_submit||'Войти в аккаунт';btn.disabled=false;}
      const loginErr=document.getElementById('loginErrorMsg');
      if(r.status===0){
        if(loginErr){loginErr.textContent='⚠️ Нет связи с сервером. Проверьте интернет.';loginErr.style.display='block';}
        else{alert('Нет связи с сервером.');}
        return;
      } else {
        const msg=typeof r.error==='string'?r.error:'Неверный email или пароль';
        if(loginErr){loginErr.textContent='❌ '+msg;loginErr.style.display='block';}
        else{alert(msg);}
        return;
      }
    }
  }

  if(typeof resetCabinetState==='function')resetCabinetState();
  user=userData;
  if(typeof resetNotifications==='function')resetNotifications();
  if(typeof _stopTelegramPolling==='function')_stopTelegramPolling();
  _lsSet('ch_user',JSON.stringify(user));
  document.getElementById('loginSuccess').style.display='block';
  setTimeout(()=>{
    if(user!==userData||getToken()!==userData.token) return;
    closeModal('authOverlay');
    showUserState();
    if(typeof syncLoadsFromServer==='function') syncLoadsFromServer();
    if(typeof loadDeals==='function') loadDeals();
    // Подгружаем полный профиль с сервера
    const profileToken=userData.token;
    const profileRoleRevision=globalThis._profileRoleWriteRevision||0;
    if(profileToken) fetch(API_BASE+'/api/users/me',{
      headers:{'Authorization':'Bearer '+profileToken}
    }).then(r=>r.ok?r.json():null).then(d=>{
      if(d?.id&&user===userData&&getToken()===profileToken&&Number(d.id)===Number(userData.userId)){
        user.inn=d.inn||user.inn; user.orgType=d.org_type||user.orgType;
        user.city=d.city||user.city; user.phone=d.phone||user.phone;
        user.name=d.company_name||user.name;
        applyCarrierProfileDefaults(d,user,profileRoleRevision);
        _lsSet('ch_user',JSON.stringify(user));
        showUserState();
      }
    }).catch(()=>{});
  },400);
  if(btn){btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_login_submit||'Войти в аккаунт';btn.disabled=false;}
}

async function doRegister(){
  const registrationNavigationRevision=typeof window!=='undefined'?(window.__marketplaceNavigationRevision||0):0;
  if(typeof CaucasAPI==='undefined'){
    showToastWarn((TRANSLATIONS[lang]||TRANSLATIONS.ru).warn_network||'Нет связи с сервером');return;
  }
  if(document.querySelector('#formRegister .btn-primary')?.disabled) return;
  const role=document.getElementById('regRole').value;
  if(!role){alert('Выберите тип аккаунта');return;}
  const name=document.getElementById('regName').value;
  const email=document.getElementById('regEmail').value;
  const pass=document.getElementById('regPass').value;
  const phone=document.getElementById('regPhone').value;
  if(!name||!email||!pass){alert('Заполните все обязательные поля');return;}
  const agreeBox=document.getElementById('regAgree');
  if(agreeBox && !agreeBox.checked){
    const T=TRANSLATIONS[lang]||TRANSLATIONS['ru'];
    showToastWarn(T['reg_agree_required']||'Необходимо согласиться с правилами');
    return;
  }
  const inn=document.getElementById('regInn')?.value||'';
  const orgType=document.getElementById('regOrgType')?.value||'';
  const city=document.getElementById('regCity')?.value||'';
  const truckType=document.getElementById('regTruckType')?.value||'';
  const tonnage=readCarrierTonnage('regTonnage');
  if(tonnage===undefined) return;

  const btn=document.querySelector('#formRegister .btn-primary');
  if(btn)btn.disabled=true;
  const legalRegistrationOwner=user,legalRegistrationToken=getToken();
  let legalAcceptance;
  try{if(typeof window!=='undefined'&&window.CaucasLegal)legalAcceptance=await window.CaucasLegal.registrationAcceptance();}
  catch(error){if(btn)btn.disabled=false;showToastWarn(error.message);return;}
  if(user!==legalRegistrationOwner||getToken()!==legalRegistrationToken){if(btn)btn.disabled=false;return;}
  if(btn){btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).lbl_creating||'Создаём...';btn.disabled=true;}

  let userData={name,email,phone,role,inn,orgType,city,truckType,tonnage};

  if(typeof CaucasAPI!=='undefined'){
    const r=await CaucasAPI.register({email,password:pass,name,phone,role,inn,orgType,city,truckType,tonnage,legalAcceptance});
    if(r.ok){
      userData={...userData,userId:r.user_id,token:r.token};
      applyCarrierProfileDefaults(r,userData);
      currentUserId=r.user_id; // обновляем сразу
    } else {
      if(btn){btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_register_submit||'Создать аккаунт';btn.disabled=false;}
      if(typeof window!=='undefined'&&window.CaucasLegal?.handleError?.(r.error)){return;}
      if(r.status===0){
        // Нет связи с сервером — показываем понятную ошибку
        const errEl=document.getElementById('regErrorMsg');
        if(errEl){ errEl.textContent='⚠️ Нет связи с сервером. Проверьте интернет и попробуйте снова.'; errEl.style.display='block'; }
        else { alert('Нет связи с сервером. Проверьте интернет.'); }
        return;
      } else if(r.status===422){
        // CONTRACT-2: 422 Pydantic validation — highlight field, show specific msg
        const det = Array.isArray(r.error) ? r.error : (r.data?.detail || []);
        const first = Array.isArray(det) ? det[0] : null;
        const fieldName = first?.loc ? first.loc[first.loc.length - 1] : null;
        const msg422 = first?.msg || (typeof r.error==='string'?r.error:'Проверьте введённые данные');
        // Map backend field name → form element id
        const fieldMap = { inn:'regInn',email:'regEmail',password:'regPass',name:'regName',company_name:'regName',phone:'regPhone',truck_type:'regTruckType',tonnage:'regTonnage' };
        const inputId = fieldMap[fieldName] || ('reg' + (fieldName ? fieldName.charAt(0).toUpperCase() + fieldName.slice(1) : ''));
        const inputEl = document.getElementById(inputId);
        if(inputEl){ inputEl.classList.add('input-error'); inputEl.addEventListener('input', function(){ inputEl.classList.remove('input-error'); }, {once: true}); }
        showToastWarn('⚠️ ' + msg422);
        return;
      } else {
        const errMsg=Array.isArray(r.error)?r.error.map(e=>e.msg).join(', '):(r.error||'Ошибка регистрации');
        const errEl=document.getElementById('regErrorMsg');
        if(errEl){ errEl.textContent='❌ '+errMsg; errEl.style.display='block'; }
        else { alert(errMsg); }
        return;
      }
    }
  }

  if(typeof resetCabinetState==='function')resetCabinetState();
  user=userData;
  if(typeof resetNotifications==='function')resetNotifications();
  if(typeof _stopTelegramPolling==='function')_stopTelegramPolling();
  _lsSet('ch_user',JSON.stringify(user));
  document.getElementById('regSuccess').style.display='block';
  setTimeout(()=>{
    if(user!==userData||getToken()!==userData.token)return;
    closeModal('authOverlay');
    showUserState();
    if(typeof syncLoadsFromServer==='function') syncLoadsFromServer();
    let claimedDraft=false;
    // 3.4: Если после регистрации есть сохранённый груз от Мари — открываем форму заполненной
    try{
      const _aiLoad = JSON.parse(localStorage.getItem('ch_ai_parsed_load')||'null');
      if(_aiLoad && (_aiLoad.from || _aiLoad.to)){
        claimedDraft=true;
        if(userData.role==='shipper'||userData.role==='both'){
        setTimeout(()=>{
          if(user!==userData||getToken()!==userData.token)return;
          if(typeof window!=='undefined'&&(window.__marketplaceNavigationRevision||0)!==registrationNavigationRevision)return;
          if(typeof window!=='undefined'&&(window.location.hash||/\/(admin|payment)(\/|$)/.test(window.location.pathname)))return;
          if(document.querySelector('.overlay.on:not(#authOverlay)')||document.getElementById('sec-orders')?.classList.contains('active'))return;
          if(typeof openPostLoad==='function') openPostLoad();
          if(!document.getElementById('postOverlay')?.classList.contains('on'))return;
          localStorage.removeItem('ch_ai_parsed_load');
          // Заполняем поля формы если элементы есть
          const fill = (id, v) => { const el=document.getElementById(id); if(el&&v&&v!=='—') el.value=v; };
          fill('pFromAddr', _aiLoad.from);
          fill('pToAddr', _aiLoad.to);
          fill('pDesc', _aiLoad.desc);
          const kg = parseInt((_aiLoad.weight||'').replace(/[^\d]/g,''));
          if(kg>0) fill('pWeight', kg);
          const price = parseInt((_aiLoad.price||'').replace(/[^\d]/g,''));
          if(price>0) fill('pPrice', price);
        }, 500);
        }
      }
    }catch(e){}
    if(typeof window!=='undefined')window.CaucasMarketplace?.afterRegistration?.(userData,userData.token,{claimed:claimedDraft,navigationRevision:registrationNavigationRevision});
  },400);
  if(btn){btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_register_submit||'Создать аккаунт';btn.disabled=false;}
}
function resetCabinetState(clearDraft=false){
  globalThis.CaucasAnalytics?.close(false);
  globalThis.CaucasCabinet?.reset();
  if(typeof _roleIntent!=='undefined')_roleIntent=null;
  if(typeof saveSettings==='function'){saveSettings.pending=false;saveSettings.attempt=null;}
  if(typeof _transportRequestEpoch!=='undefined'){_transportRequestEpoch++;_transportRequestSubmitting=false;}
  for(const id of ['trDesc','trWeight','trMsg']){const input=document.getElementById(id);if(input)input.value='';}
  if(typeof resetTransportBumpState==='function')resetTransportBumpState();
  if(typeof window!=='undefined')window.CaucasDeals?.reset?.();
  if(typeof window!=='undefined')window.CaucasMessages?.reset?.();
  if(typeof window!=='undefined')window.CaucasMarketplace?.reset?.();
  if(typeof window!=='undefined')window.CaucasLegal?.reset?.();
  if(typeof resetTransportAcceptState==='function')resetTransportAcceptState();
  if(typeof invalidateLoadEditor==='function')invalidateLoadEditor();
  window._loadsSyncSequence=(window._loadsSyncSequence||0)+1;
  window._postLoadSaveSequence=(window._postLoadSaveSequence||0)+1;
  if(typeof _postLoadSubmitting!=='undefined')_postLoadSubmitting=false;
  if(typeof _postLoadIdempotencyKey!=='undefined')_postLoadIdempotencyKey=null;
  for(const rows of [typeof LOCAL!=='undefined'?LOCAL:null,typeof INTL!=='undefined'?INTL:null])if(Array.isArray(rows))rows.splice(0);
  window.allLoads=[];
  if(typeof _transportOffers!=='undefined')_transportOffers=[];
  if(typeof _transportTotal!=='undefined')_transportTotal=0;
  if(typeof _transportErrorKey!=='undefined')_transportErrorKey=null;
  if(typeof _transportRequestRevision!=='undefined')_transportRequestRevision++;
  if(typeof _transportLoading!=='undefined')_transportLoading=false;
  if(typeof _cancelTransportRender==='function')_cancelTransportRender();
  for(const id of ['cargoList','transportList','truckList']){const list=document.getElementById(id);if(list)list.innerHTML='';}
  for(const id of ['pFromAddr','pToAddr','pWeight','pPrice','pDesc','pDate','pDate2']){
    const input=document.getElementById(id);if(input)input.value='';
  }
  const urgent=document.getElementById('pUrgent');if(urgent)urgent.checked=false;
  if(typeof addrSelected!=='undefined'){addrSelected.pFrom=null;addrSelected.pTo=null;}
  window.CaucasLocations?.close?.(false);
  for(const field of ['pFrom','pTo'])window.CaucasLocations?.search?.(field,'');
  if(typeof resetTransportOfferEditor==='function')resetTransportOfferEditor(true);
  if(typeof stopCabRefresh==='function')stopCabRefresh();
  if(typeof _myLoads!=='undefined')_myLoads=[];
  if(typeof _orders!=='undefined')_orders=[];
  if(typeof _deals!=='undefined')_deals=[];
  if(typeof _loadResponses!=='undefined')_loadResponses={};
  if(typeof _myTrucks!=='undefined')_myTrucks=[];
  if(typeof _subscriptions!=='undefined')_subscriptions=[];
  if(typeof dealsData!=='undefined')dealsData=[];
  window._serverTrucks=[];window._truckCache={};window.currentCargoData=null;window.currentCargoId=null;
  if(typeof currentCargoId!=='undefined')currentCargoId=null;
  for(const key of ['ch_my_loads','ch_orders','ch_my_trucks','ch_notifs'])_lsDel(key);
  if(clearDraft)_lsDel('ch_ai_parsed_load');
  for(const id of ['myLoadsList','myResponsesList','myDealsList','myTransportList','myTransportRequestsIn','myTransportRequestsOut',
    'myTransportSubsList','subscriptionsList','paymentsList','ordersList','dealsList','cabUserName','cabUserSub','cabAvatar']){
    const element=document.getElementById(id);if(element)element.innerHTML='';
  }
  for(const id of ['cabStatLoads','cabStatResponses','cabStatDeals','cabStatRevenue']){
    const element=document.getElementById(id);if(element)element.textContent='0';
  }
  if(typeof setNotificationFields==='function')setNotificationFields();
  const panel=document.getElementById('cabinetPanel');if(panel)panel.style.display='none';
  const phone=document.getElementById('phoneChangeBlock');
  if(phone){phone.style.display='none';phone.querySelectorAll?.('button').forEach(button=>{button.disabled=false;});}
  for(const id of ['sPhoneNew','sPhoneCode']){const input=document.getElementById(id);if(input)input.value='';}
  for(const id of ['profileOverlay','settingsOverlay','cargoOverlay','postOverlay','postTruckOverlay','postTransportOverlay','transportRequestOverlay','roleIntentOverlay']){
    if(document.getElementById(id)&&typeof closeModal==='function')closeModal(id);
  }
}

function showUserState(){
  document.getElementById('btnLogin').style.display='none';
  document.getElementById('btnReg').style.display='none';
  const ab=document.getElementById('authBtns');
  if(ab) ab.style.display='none';
  document.getElementById('userAvatar').style.display='flex';
  document.getElementById('userAvatar').textContent=user.name.slice(0,2).toUpperCase();
  document.getElementById('profileName').textContent=user.name;
  if(typeof window!=='undefined')window.CaucasProfileMenu?.sync?.();
  // показываем заказы
  document.getElementById('ordersEmpty').innerHTML='<div class="icon">📋</div><div style="font-size:18px;font-weight:700;color:#555;margin-bottom:8px">'+(TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_orders||'Нет активных заказов'+'</div><div style="font-size:14px">Откликайтесь на грузы — они появятся здесь</div>';
  const nb=document.getElementById('notifBtn');if(nb)nb.style.display='inline-flex';
  if(typeof startNotificationPolling==='function')startNotificationPolling();
  if(typeof window!=='undefined')window.CaucasMessages?.start?.();
  if(typeof window!=='undefined')window.CaucasMarketplace?.sync?.();
  if(typeof window!=='undefined')window.CaucasLegal?.start?.();
  const od=document.getElementById('onlineDot');if(od)od.style.display='inline-block';
}
function doLogout(reason='explicit'){
  if(typeof appSession!=='undefined' && appSession && !appSession.current())return;
  const departing=reason==='explicit' && typeof revokeDepartingSession==='function' ? getToken() : null;
  if(typeof _clearPasswordInputs==='function')_clearPasswordInputs();
  if(typeof resetCabinetState==='function')resetCabinetState(true);
  if(typeof resetNotifications==='function')resetNotifications();
  if(typeof _stopTelegramPolling==='function')_stopTelegramPolling();
  if(typeof setToken==='function' && setToken(null)===false)return;
  const revoked=departing ? revokeDepartingSession(departing) : undefined;
  currentUserId=null;
  user=null;
  if(typeof window!=='undefined')window.CaucasMarketplace?.sync?.();
  const nb=document.getElementById('notifBtn');if(nb)nb.style.display='none';
  _lsDel('ch_user');
  for(const id of ['userAvatar','profileName','profilePlanBadge','profileAva','profileRole']){
    const el=document.getElementById(id);if(el)el.textContent='';
  }
  for(const id of ['loginEmail','forgotEmail','regEmail','regPhone','regName','regInn','regCity',
    'sName','sPhone','sEmail','sTelegram','sInn','sInnAll','sCityAll','sLegalNameKa','sTruckType','sTonnage']){
    const el=document.getElementById(id);if(el)el.value='';
  }
  const confirmed=document.getElementById('sLegalNameKaConfirmed');if(confirmed)confirmed.checked=false;
  const od2=document.getElementById('onlineDot');
  if(od2)od2.style.display='none';
  document.getElementById('btnLogin').style.display='';
  document.getElementById('btnReg').style.display='';
  const ab2=document.getElementById('authBtns');
  if(ab2) ab2.style.display='flex';
  document.getElementById('userAvatar').style.display='none';
  document.getElementById('ordersList').innerHTML='';
  document.getElementById('ordersEmpty').style.display='block';
  document.getElementById('ordersEmpty').innerHTML='<div class="icon">📋</div><div style="font-size:18px;font-weight:700;color:#555;margin-bottom:8px">'+(TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_orders||'Нет активных заказов'+'</div><div style="font-size:14px;margin-bottom:20px">Войдите в аккаунт чтобы видеть свои заказы</div><button class="btn-primary" style="max-width:200px;margin:0 auto" onclick="openAuth(\'login\')">Войти</button>';
  document.getElementById('ordersList').style.display='none';
  closeModal('profileOverlay');
  if(typeof syncLoadsFromServer==='function')syncLoadsFromServer();
  if(typeof loadTransportOffers==='function')loadTransportOffers();
  return revoked;
}
function openProfile(){
  if(!user){openAuth('login');return;}
  window.CaucasProfileMenu.open();
}
window.openMyPublicProfile=function(trigger){
  if(!user){openAuth('login');return;}
  const id=user.userId??user.id??currentUserId;
  if(window.CaucasPublicProfile)window.CaucasPublicProfile.open(id,trigger);
};

// ── POST LOAD ─────────────────────────────────────────
// Idempotency key для текущей открытой формы.
// Генерируется один раз при openPostLoad, сбрасывается после успешного создания.
// Повторные submit (retry) используют тот же ключ — сервер вернёт тот же id.
let _postLoadIdempotencyKey = null;
let _postLoadSubmitting = false;
function _genUUID(){
  // RFC4122 v4 UUID (crypto.randomUUID если есть, иначе Math.random fallback)
  if(typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{
    const r=Math.random()*16|0; return (c==='x'?r:(r&0x3|0x8)).toString(16);
  });
}


function readPostLoadingDates() {
  const dates=loadingDatesPayload({
    load_date:document.getElementById('pDate').value,
    load_date_end:document.getElementById('pDate2').value || null
  });
  if((dates.load_date_end || dates.load_date)<loadingDayToday())
    throw new Error('Период загрузки уже закончился');
  return dates;
}

function readPublicationEndpoint(field,raw){
  const text=String(raw||'').trim();
  const picked=window.CaucasLocations?.read(field,text);
  if(picked)return picked;
  const selected=addrSelected[field];
  // A typed edit must never inherit the prior address's locality, coordinates or ID.
  const current=selected&&selected.addr===text;
  const city=current?String(selected.city||'').trim():text.split(',')[0].trim();
  if(current&&!city){
    throw new Error(typeof lang!=='undefined'&&lang==='ge'
      ?'მისამართის ქალაქი ვერ განისაზღვრა. მიუთითეთ დასახლება ან აირჩიეთ სხვა მისამართი.'
      :'Не удалось определить город адреса. Укажите населённый пункт или выберите другой адрес.');
  }
  const endpoint={city};
  if(current){
    const id=Number(selected.city_id);
    if(Number.isSafeInteger(id)&&id>0)endpoint.city_id=id;
    if(selected.canonical_key)endpoint.canonical_key=selected.canonical_key;
    endpoint.lat=selected.lat;endpoint.lng=selected.lng;
  }
  return endpoint;
}

function openPostLoad(){
  if(_postLoadSubmitting) return;
  if(typeof invalidateLoadEditor==='function')invalidateLoadEditor();
  if(!user){openAuth('register');return;}
  if(typeof ensureActionRole==='function'&&!ensureActionRole('shipper'))return;
  // Новый ключ идемпотентности для каждого открытия формы
  _postLoadIdempotencyKey = _genUUID();
  const overlay=document.getElementById('postOverlay'),postSuccess=document.getElementById('postSuccess');
  // Closing a modal invalidates its async session, but its fields survive in the shared form.
  const reset=overlay.dataset?.editingLoad==='true'||postSuccess.style.display==='block';
  if(reset){
    delete overlay.dataset.editingLoad;
    for(const id of ['pFromAddr','pToAddr','pWeight','pPrice','pDesc','pDate','pDate2'])document.getElementById(id).value='';
    for(const field of ['pFrom','pTo']){
      addrSelected[field]=null;
      window.CaucasLocations?.search?.(field,'');
    }
    overlay.querySelectorAll('.addr-coords,.addr-drop').forEach(el=>{
      el.textContent='';el.classList.remove('open');
    });
    for(const id of ['pFromCountry','pToCountry','pTruck','pPay'])document.getElementById(id).selectedIndex=0;
    document.getElementById('pUrgent').checked=false;
  }
  postSuccess.style.display='none';
  _editingLoadId=null;
  const T=TRANSLATIONS[lang]||TRANSLATIONS.ru;
  const title=document.getElementById('postModalTitle'),postButton=document.querySelector('#postOverlay .btn-primary');
  if(title){title.dataset.i18n='modal_post_title';title.textContent=T.modal_post_title;}
  if(postButton){
    postButton.disabled=false;postButton.onclick=doPostLoad;
    if(postButton.dataset)postButton.dataset.i18n='btn_post_submit';
    postButton.textContent=T.btn_post_submit||'Разместить груз';
  }
  const first=document.getElementById('pDate'),last=document.getElementById('pDate2');
  first.min=loadingDayToday();
  if(!first.value||first.value<first.min)first.value=first.min;
  last.min=first.value;
  if(last.value&&last.value<first.value)last.value='';
  // БАГ-FORM-2 fix: дефолтная цена 350 (совпадает с placeholder)
  const _priceEl=document.getElementById('pPrice'); if(_priceEl&&!_priceEl.value) _priceEl.value='350';
  if(typeof updateFormForIntl==='function') updateFormForIntl();
  overlay.classList.add('on');
  const modal=overlay.querySelector('.modal');if(modal)trapFocus(modal);
  if(window.CaucasLocations)window.CaucasLocations.warm();
  return true;
}
async function doPostLoad(){
  if(_postLoadSubmitting) return;
  const T=TRANSLATIONS[lang]||TRANSLATIONS.ru;
  if(!user || !getToken()){
    showToastWarn(T.warn_login||'Войдите в аккаунт');openAuth('login');return;
  }
  if(typeof ensureActionRole==='function'&&!ensureActionRole('shipper'))return;
  if(typeof window!=='undefined'&&window.CaucasLegal&&!window.CaucasLegal.allowAction())return;
  if(typeof CaucasAPI==='undefined'){
    showToastWarn(T.warn_network||'Нет связи с сервером');return;
  }
  // Anti-double-submit: блокируем кнопку сразу
  const _submitBtn = document.querySelector('#postOverlay .btn-primary');
  if(_submitBtn){
    if(_submitBtn.disabled) return; // уже отправляем — игнорируем второй клик
  }
  const fromAddr=document.getElementById('pFromAddr').value.trim();
  const toAddr=document.getElementById('pToAddr').value.trim();
  if(!fromAddr || !toAddr){showToastWarn(T.err_load_route||'Укажите маршрут груза');return;}
  let fromEndpoint,toEndpoint;
  try{fromEndpoint=readPublicationEndpoint('pFrom',fromAddr);toEndpoint=readPublicationEndpoint('pTo',toAddr);}
  catch(error){showToastWarn(error.message);return;}
  const from=fromEndpoint.city,to=toEndpoint.city;
  if(!from || !to){showToastWarn(T.err_load_route||'Укажите маршрут груза');return;}
  const kg=Number(document.getElementById('pWeight').value);
  if(!Number.isFinite(kg) || kg<1 || kg>50000){
    showToastWarn(T.err_load_weight||'Укажите вес от 1 до 50 000 кг');return;
  }
  const priceRaw=Number(document.getElementById('pPrice').value);
  if(!Number.isFinite(priceRaw) || priceRaw < 1){
    const _errLang=(TRANSLATIONS[lang]||TRANSLATIONS['ru']);
    showToastWarn(_errLang.err_price_required||'⚠️ Укажите ставку (цену) груза');
    if(_submitBtn){_submitBtn.disabled=false;_submitBtn.textContent=_errLang.btn_post_submit||'📦 Разместить груз';}
    return;
  }
  const price=priceRaw;
  // БАГ-FORM-1 fix: select уже хранит API enum (tent/ref/bort/…) — маппинг не нужен
  const truckTypeApi = document.getElementById('pTruck').value || 'tent';
  // typeLabel — берём текст выбранного option
  const _pTruckEl = document.getElementById('pTruck');
  const truck = _pTruckEl.options[_pTruckEl.selectedIndex]?.text || 'Тент';
  const desc=document.getElementById('pDesc').value||((TRANSLATIONS[lang]||TRANSLATIONS['ru']).default_desc||'Груз без описания');
  const pay=document.getElementById('pPay').value;
  const urgent=document.getElementById('pUrgent').checked;
  // Цвета для типа кузова по API enum
  const typeColorMap={tent:{typeClr:'#f3e5f5',typeClrT:'#6a1b9a'},ref:{typeClr:'#e3f2fd',typeClrT:'#1565c0'},reftent:{typeClr:'#e3f2fd',typeClrT:'#1565c0'},megatent:{typeClr:'#f3e5f5',typeClrT:'#6a1b9a'},bort:{typeClr:'#e8f5e9',typeClrT:'#2e7d32'},termos:{typeClr:'#fff3e0',typeClrT:'#bf360c'},gazel:{typeClr:'#fce4ec',typeClrT:'#880e4f'},container:{typeClr:'#f0f2f5',typeClrT:'#555'},auto:{typeClr:'#e8eaf6',typeClrT:'#283593'},other:{typeClr:'#f0f2f5',typeClrT:'#555'}};
  const tc=typeColorMap[truckTypeApi]||typeColorMap['tent'];
  const rawDate=document.getElementById('pDate').value;
  const rawDate2=document.getElementById('pDate2').value;
  function toDisplay(s){if(!s)return null;const[y,m,d]=s.split('-');return `${d}.${m}.${y.slice(2)}`;}
  let loadingDates;
  try { loadingDates=readPostLoadingDates(); }
  catch(e) { showToastWarn(e.message);if(_submitBtn){_submitBtn.disabled=false;_submitBtn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS.ru).btn_post_submit||'Разместить груз';}return; }
  const loadDate=toDisplay(rawDate);
  const loadDate2=rawDate2?toDisplay(rawDate2):null;
  const cur = scope==='intl' ? '$' : '₾';
  const submittedScope=scope==='intl'?'intl':'local';
  const submittedUserId=currentUserId;
  const submittedOwner=user,submittedToken=getToken();
  const formRevision=typeof _loadEditorOpenId==='undefined'?0:_loadEditorOpenId;
  const saveSequence=(window._postLoadSaveSequence||0)+1;window._postLoadSaveSequence=saveSequence;
  const current=()=>user===submittedOwner&&getToken()===submittedToken&&window._postLoadSaveSequence===saveSequence
    &&(typeof _loadEditorOpenId==='undefined'?0:_loadEditorOpenId)===formRevision;
  const newLoad={from,to,kg,type:truckTypeApi,typeLabel:truck,...tc,price,cur,date:loadDate,date2:loadDate2,...loadingDates,urgent,scope:submittedScope,desc,co:user.name,pay,from2:fromAddr,to2:toAddr,badge:urgent?'urgent':'new',ownerId:user.email,userId:submittedUserId};
  for(const [side,endpoint] of [['from',fromEndpoint],['to',toEndpoint]]){
    if(endpoint.location)newLoad[side+'_location']=endpoint.location;
    if(endpoint.address)newLoad[side+'2']=endpoint.address;
    if(endpoint.city_id)newLoad[side+'_city_id']=endpoint.city_id;
    if(endpoint.canonical_key)newLoad[side+'_city_key']=endpoint.canonical_key;
  }
  _postLoadSubmitting=true;
  if(!_postLoadIdempotencyKey) _postLoadIdempotencyKey=_genUUID();
  if(_submitBtn){_submitBtn.disabled=true;_submitBtn.textContent=T.lbl_sending||'Отправляем...';}
  document.getElementById('postSuccess').style.display='none';
  let saved=false;
  try {
    const r=await CaucasAPI.createLoad(newLoad,_postLoadIdempotencyKey);
    if(!current())return;
    if(!r?.ok || !r.load?.serverId){
      if(typeof window!=='undefined'&&window.CaucasLegal?.handleError?.(r?.detail))return;
      if(r?.error==='session_expired'){
        if(typeof doLogout==='function')doLogout('local');
        else if(typeof setToken==='function')setToken(null);
        showToastWarn(T.warn_login||'Войдите в аккаунт');openAuth('login');
      } else if(r?.error==='limit_exceeded' && typeof showLimitModal==='function'){
        showLimitModal(r.limitData);
      } else if(r?.error==='idempotency_payload_mismatch'){
        showToastWarn(T.err_load_duplicate_payload||'Груз уже сохранён с другими данными. Проверьте «Мои грузы».');
      } else if(r?.status===0){
        showToastWarn(T.warn_network||'Нет связи с сервером');
      } else {
        showToastWarn(r?.error || T.err_load_save || 'Не удалось сохранить груз');
      }
      return;
    }
    const confirmed={...newLoad,...r.load,id:r.load.serverId,fromServer:true,userId:submittedUserId};
    if(currentUserId===submittedUserId){
      const ownIndex=_myLoads.findIndex(l=>(l.serverId||l.id)===confirmed.serverId);
      if(ownIndex<0) addMyLoad(confirmed);
      else {_myLoads[ownIndex]=confirmed;persistMyLoads();}
    }
    saved=true;
    if(typeof syncLoadsFromServer==='function')syncLoadsFromServer();
    _postLoadIdempotencyKey=null;
    window._cabinetFetching=false;window._tabRestored=false;
    const visible=scope==='intl'?INTL:LOCAL;
    renderLoads(visible);
    const count=document.getElementById('fcount');
    if(count) count.textContent=visible.length+' '+(T.fcount_suffix||'грузов');
    document.getElementById('postSuccess').style.display='block';
    setTimeout(()=>{
      // An old completion timer must not close a newly opened form.
      if(current()&&_postLoadIdempotencyKey===null && !_editingLoadId) closeModal('postOverlay');
    },1200);
  } catch(error) {
    if(current())showToastWarn(T.warn_network||'Нет связи с сервером');
  } finally {
    if(window._postLoadSaveSequence===saveSequence)_postLoadSubmitting=false;
    if(current()&&!saved && _submitBtn){_submitBtn.disabled=false;_submitBtn.textContent=T.btn_post_submit||'Разместить груз';}
  }
}

// Массив своих грузов (отдельно от откликов)

// ── Статусы сделок ─────────────────────────────────────────────────
function getDealStatus() {
  const T = (typeof TRANSLATIONS !== 'undefined' && TRANSLATIONS[typeof lang!=='undefined'?lang:'ru']) || {};
  return {
    rated:      { label: T.status_rated||'⭐ Оценено',         color:'#f7b731', border:'#f7b731' },
    confirmed:  { label: T.status_confirmed||'✅ Подтверждена', color:'#2ecc71', border:'#2ecc71' },
    loading:    { label: T.status_loading||'📦 Загрузка',       color:'#3498db', border:'#3498db' },
    in_transit: { label: T.status_in_transit||'🚛 В пути',      color:'#9b59b6', border:'#9b59b6' },
    delivered:  { label: T.status_delivered||'🏁 Доставлен',    color:'#f7b731', border:'#f7b731' },
    completed:  { label: T.status_completed||'🎉 Завершена',    color:'#27ae60', border:'#27ae60' },
    disputed:   { label: '⚠️ Спор',                             color:'#e74c3c', border:'#e74c3c' },
    canceled:   { label: '✕ Отменена',                          color:'#aaa',    border:'#ddd'    },
  };
}
const DEAL_STATUS = new Proxy({}, { get: (_, key) => getDealStatus()[key] });

function renderDealCard(d){
  const pendingOrder=dealOrderPending(d);
  const st = pendingOrder&&d.status==='confirmed'?{label:dealCounterpartySelectedLabel(),color:'#946415',border:'#d69c28'}:DEAL_STATUS[d.status] || DEAL_STATUS.confirmed;
  const isShipper = user && d.shipper_id === user.userId;
  const isCarrier = user && d.carrier_id === user.userId;
  const basePrice = d.agreed_price ? `${d.currency==='GEL'?'₾':'$'}${Number(d.agreed_price).toLocaleString()}` : '—';
  const price=(pendingOrder?dealProposalLabel()+': ':'')+basePrice;

  // Кнопки действий в зависимости от статуса и роли
  let actions = '';
  if(d.status === 'confirmed' && isCarrier){
    actions = `<div><button onclick="dealAction(${d.id},'loading')" style="background:#3498db;color:#fff;border:none;padding:7px 14px;border-radius:8px;font-size:13px;cursor:pointer;font-weight:600">📦 Приступил к загрузке</button><div style="font-size:11px;color:#888;margin-top:4px">Нажмите когда начали грузить товар</div></div>`;
  } else if(d.status === 'confirmed' && isShipper){
    actions = `<div style="font-size:12px;color:#e67e22;background:#fff3e0;padding:8px 12px;border-radius:8px;margin-top:4px">⏳ Ожидаем перевозчика — он должен нажать "Приступил к загрузке"</div>`;
  } else if(d.status === 'loading' && isCarrier){
    actions = `<div><button onclick="dealAction(${d.id},'in_transit')" style="background:#9b59b6;color:#fff;border:none;padding:7px 14px;border-radius:8px;font-size:13px;cursor:pointer;font-weight:600">🚛 Груз отправлен</button><div style="font-size:11px;color:#888;margin-top:4px">Нажмите когда машина выехала с грузом</div></div>`;
  } else if(d.status === 'loading' && isShipper){
    actions = `<div style="font-size:12px;color:#2980b9;background:#e3f2fd;padding:8px 12px;border-radius:8px;margin-top:4px">📦 Перевозчик грузит — ожидайте отправки</div>`;
  } else if(d.status === 'in_transit'){
    const _isCarrierDeal = user && d.carrier_id === user.userId;
    const _isShipperDeal = user && d.shipper_id === user.userId;
    actions = _isCarrierDeal
      ? `<div><button onclick="dealAction(${d.id},'delivered')" style="background:#f7b731;color:#1a1a2e;border:none;padding:7px 14px;border-radius:8px;font-size:13px;cursor:pointer;font-weight:700">🏁 Я доставил груз</button><div style="font-size:11px;color:#888;margin-top:4px">Нажмите когда груз передан получателю</div></div>`
      : `<span style="font-size:13px;color:#888">⏳ Ожидаем подтверждения доставки от перевозчика</span>`;
  } else if(d.status === 'delivered'){
    const myConfirmed = (isShipper && d.shipper_confirmed) || (isCarrier && d.carrier_confirmed);
    actions = myConfirmed
      ? `<span style="font-size:12px;color:#2ecc71">✅ Вы подтвердили — ждём вторую сторону</span>`
      : `<div><button onclick="confirmDelivery(${d.id})" style="background:#2ecc71;color:#fff;border:none;padding:7px 14px;border-radius:8px;font-size:13px;cursor:pointer;font-weight:700">✅ Я получил груз</button><div style="font-size:11px;color:#888;margin-top:4px">Подтвердите получение груза от перевозчика</div></div>`;
  } else if(d.status === 'completed' || d.status === 'rated'){
    const _showRate = d.status === 'completed';
    actions = `<div style="display:flex;gap:8px;flex-wrap:wrap">
      ${_showRate ? `<button onclick="rateDealPrompt(${d.id},'${d.act_number||d.id}')" style="background:#f7b731;color:#1a1a2e;border:none;padding:7px 14px;border-radius:8px;font-size:13px;cursor:pointer;font-weight:700">⭐ Оценить</button>` : '<span style="font-size:12px;color:#2ecc71;font-weight:700">⭐ Оценено</span>'}
      <button type="button" onclick="downloadDealAct(${Number(d.id)},null,this)" style="display:inline-block;background:#1a1a2e;color:#fff;border:0;padding:7px 14px;border-radius:8px;font-size:13px;font-weight:700;cursor:pointer">📄 Скачать акт</button>
    </div>`;
  }

  return `
  <div style="padding:14px 16px;background:#fff;border-bottom:1px solid #f2f2f2;border-left:3px solid ${st.border}">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px">
      <div>
        <div style="font-weight:700;font-size:14px">${esc(d.from_city||'—')} → ${esc(d.to_city||'—')}</div>
        <div style="font-size:12px;color:#888;margin-top:2px">Акт № ${esc(d.act_number||'—')} · ${esc(price)}</div>
      </div>
      <span style="background:${st.border}22;color:${st.color};padding:4px 9px;border-radius:10px;font-size:11px;font-weight:700;white-space:nowrap">${st.label}</span>
    </div>
    ${actions ? `<div style="margin-top:8px">${actions}</div>` : ''}
    ${(isCarrier||isShipper)&&typeof platformChatButton==='function'?platformChatButton('deal_id',d.id):''}
    ${renderDealDocumentState(d)}
  </div>`;
}

async function rateDealPrompt(dealId, num){
  const tk=typeof getToken==='function'?getToken():null;
  if(!user||!tk){ showToastWarn((TRANSLATIONS[lang]||TRANSLATIONS.ru).warn_login||'Войдите в аккаунт'); return; }
  const owner=user;
  const current=()=>user===owner&&getToken()===tk;
  const deal=_deals.find(d=>d.id===dealId);
  if(!deal||!dealCanRate(deal)) return;
  const ge=lang==='ge';
  const title=dealViewerRole(deal)==='carrier'
    ?(ge?'შეაფასეთ გამგზავნი':'Оцените отправителя')
    :(ge?'შეაფასეთ გადამზიდველი':'Оцените перевозчика');
  const review=await new Promise(resolve=>{
    const old=document.getElementById('ratePopup');
    if(old){ if(typeof window._rateResolve==='function') window._rateResolve(null); old.remove(); }
    const popup=document.createElement('div');
    popup.id='ratePopup';
    popup.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;';
    popup.innerHTML=`
      <div style="background:#fff;border-radius:16px;padding:28px 24px;max-width:368px;width:90%;box-sizing:border-box;max-height:90dvh;overflow-y:auto;text-align:center;box-shadow:0 8px 32px rgba(0,0,0,.2)">
        <div style="font-size:18px;font-weight:800;color:#1a1a2e;margin-bottom:6px">${esc(title)}</div>
        <div style="font-size:13px;color:#888;margin-bottom:20px">${ge?'გარიგება №':'Сделка №'} ${esc(num)}</div>
        <div id="starRow" style="display:flex;justify-content:center;gap:8px;margin-bottom:24px">
          ${[1,2,3,4,5].map(i=>`<span data-v="${i}" style="font-size:36px;cursor:pointer;filter:grayscale(1);transition:.15s" onclick="[...document.querySelectorAll('#starRow span')].forEach((s,j)=>{s.style.filter=j<${i}?'none':'grayscale(1)';s.style.transform=j<${i}?'scale(1.1)':'scale(1)'});document.getElementById('rateVal').value='${i}'">⭐</span>`).join('')}
        </div>
        <input type="hidden" id="rateVal" value="5">
        <label for="rateComment" style="display:block;text-align:left;font-size:13px;color:#888;margin-bottom:6px">${ge?'გამოხმაურება (არასავალდებულო)':'Отзыв (необязательно)'}</label>
        <textarea id="rateComment" maxlength="2000" rows="3" style="width:100%;box-sizing:border-box;border:1.5px solid #ddd;border-radius:10px;padding:10px;font:inherit;resize:vertical;margin-bottom:14px"></textarea>
        <label style="display:flex;gap:8px;align-items:flex-start;text-align:left;font-size:12px;color:#555;margin-bottom:14px"><input type="checkbox" id="ratePublicComment" style="margin-top:2px">${ge?'ჩემი კომენტარი საჯარო პროფილში გამოჩნდეს':'Показывать текст моего отзыва в публичном профиле'}</label>
        <div style="display:flex;gap:10px">
          <button id="rateCancel" onclick="window._rateResolve(null)" style="flex:1;padding:12px;border:1.5px solid #ddd;border-radius:10px;background:#fff;font-size:14px;cursor:pointer;font-weight:600;color:#888">${ge?'გაუქმება':'Отмена'}</button>
          <button id="rateSubmit" onclick="window._rateResolve(parseInt(document.getElementById('rateVal').value,10))" style="flex:1;padding:12px;border:none;border-radius:10px;background:#f7b731;color:#1a1a2e;font-size:14px;font-weight:800;cursor:pointer">${ge?'შეფასება ⭐':'Оценить ⭐'}</button>
        </div>
      </div>`;
    const finish=score=>{
      const comment=document.getElementById('rateComment')?.value||'';
      const public_comment=document.getElementById('ratePublicComment')?.checked===true;
      popup.remove();
      if(window._rateResolve===finish) delete window._rateResolve;
      resolve(score===null?null:{score,comment,public_comment});
    };
    window._rateResolve=finish;
    document.body.appendChild(popup);
    setTimeout(()=>{
      if(document.getElementById('ratePopup')!==popup) return;
      [...document.querySelectorAll('#starRow span')].forEach(s=>{s.style.filter='none';s.style.transform='scale(1.1)';});
    },50);
  });
  if(!review||!current()) return;
  if(!Number.isInteger(review.score)||review.score<1||review.score>5||review.comment.length>2000){
    showToastWarn(ge?'შეამოწმეთ შეფასება და გამოხმაურება (მაქსიმუმ 2000 სიმბოლო)':'Проверьте оценку и отзыв (не более 2000 символов)'); return;
  }
  try{
    const r=await fetch('https://api-production-f3ea.up.railway.app/api/deals/'+dealId+'/rate',{
      method:'POST',headers:{'Authorization':'Bearer '+tk,'Content-Type':'application/json'},
      body:JSON.stringify({score:review.score,comment:review.comment.trim()||null,public_comment:review.public_comment===true})
    });
    let data=null;try{data=await r.json();}catch(e){}
    if(!current()) return;
    if(!r.ok){
      showToastWarn('❌ '+(typeof data?.detail==='string'?data.detail:(ge?'შეფასება ვერ შეინახა':'Не удалось сохранить оценку'))); return;
    }
    if(data){
      const idx=_deals.findIndex(d=>d.id===dealId);
      if(idx>-1) _deals[idx]=Object.assign({},_deals[idx],data);
      renderCabDeals();
    }
    const toast=document.createElement('div');
    toast.style.cssText='position:fixed;bottom:100px;left:50%;transform:translateX(-50%);background:#2ecc71;color:#fff;padding:12px 24px;border-radius:10px;font-weight:700;font-size:14px;z-index:9999;box-shadow:0 4px 16px rgba(0,0,0,.2)';
    toast.textContent=ge?'⭐ გმადლობთ შეფასებისთვის!':'⭐ Спасибо за оценку!';
    document.body.appendChild(toast);setTimeout(()=>toast.remove(),3000);
    try{
      const refreshed=await fetch('https://api-production-f3ea.up.railway.app/api/deals/my',{headers:{'Authorization':'Bearer '+tk}});
      const payload=refreshed.ok?await refreshed.json():null;
      if(current()&&Array.isArray(payload?.deals)){_deals=payload.deals;renderCabDeals();}
    }catch(e){}
  }catch(e){if(current()) showToastWarn(ge?'კავშირის შეცდომა':'Ошибка соединения');}
}
async function loadDeals(){
  if(!user || !getToken()) return;
  try{
    const r = await fetch('https://api-production-f3ea.up.railway.app/api/deals/my', {
      headers: {'Authorization': 'Bearer ' + getToken()}
    });
    if(r.ok){
      const data = await r.json();
      // Обогащаем сделки данными о грузе
      _deals = await Promise.all((data.deals||[]).map(async d => {
        try{
          const lr = await fetch(`https://api-production-f3ea.up.railway.app/api/loads/${d.load_id}`);
          if(lr.ok){ const ld = await lr.json(); d.from_city=ld.from; d.to_city=ld.to; }
        }catch(e){}
        return d;
      }));
      _renderOrders();
      // Показываем панель экспорта если есть завершённые сделки
      const _ep = document.getElementById('exportPanel');
      const _hasFinishedDeals = _deals.some(d => d.status==='completed'||d.status==='rated');
      if(_ep) _ep.style.display = _hasFinishedDeals ? 'flex' : 'none';
    }
  }catch(e){ console.warn('[Deals]', e); }
}

async function dealAction(dealId, status){
  var legalStatusOwner=typeof user==='undefined'?null:user,legalStatusToken=getToken();
  if(!legalStatusToken) return;
  try{
    const r = await fetch(`https://api-production-f3ea.up.railway.app/api/deals/${dealId}/status`, {
      method:'POST',
      headers:{'Authorization':'Bearer '+getToken(),'Content-Type':'application/json'},
      body: JSON.stringify({status})
    });
    if((typeof user==='undefined'?null:user)!==legalStatusOwner||getToken()!==legalStatusToken)return;
    if(!r.ok){var failure=await r.json().catch(()=>null);if((typeof user==='undefined'?null:user)!==legalStatusOwner||getToken()!==legalStatusToken)return;if(typeof window!=='undefined'&&window.CaucasLegal?.handleError?.(failure?.detail,dealId))return;}
    if(r.ok){
      const d = await r.json();
      if((typeof user==='undefined'?null:user)!==legalStatusOwner||getToken()!==legalStatusToken)return;
      const idx = _deals.findIndex(x=>x.id===dealId);
      if(idx>-1) Object.assign(_deals[idx], d);
      _renderOrders();
      if(typeof refreshNotifications==='function')refreshNotifications();
    }
  }catch(e){ alert('Ошибка: '+e.message); }
}

async function confirmDelivery(dealId){
  var _T = TRANSLATIONS[lang]||TRANSLATIONS['ru'];
  if(!dealId){ showToastWarn('⚠️ ID сделки не найден'); return; }
  var tk = typeof getToken==='function' ? getToken() : null;
  if(!user||!tk){ showToastWarn(_T.warn_login||'⚠️ Войдите в аккаунт'); return; }
  const owner=user;
  const current=()=>user===owner&&getToken()===tk;
  var _btn = document.querySelector('[onclick*="confirmDelivery('+dealId+')"]');
  if(_btn&&_btn.disabled) return;
  if(_btn){ _btn.disabled = true; _btn.style.opacity = '0.6'; }
  try{
    const r = await fetch('https://api-production-f3ea.up.railway.app/api/deals/'+dealId+'/confirm', {
      method:'POST', headers:{'Authorization':'Bearer '+tk}
    });
    let d = null; try{ d = await r.json(); }catch(e){}
    if(!current()) return;
    if(!r.ok&&typeof window!=='undefined'&&window.CaucasLegal?.handleError?.(d?.detail,dealId))return;
    if(r.ok && d){
      const idx = _deals.findIndex(x=>x.id===dealId);
      if(idx>-1) _deals[idx] = Object.assign({}, _deals[idx], d);
      if(d.status==='completed'||d.status==='rated'){

        (typeof showToast==='function'?showToast:showToastWarn)(_T.deal_completed||'Сделка завершена!', '#15734d');
      } else {

        (typeof showToast==='function'?showToast:showToastWarn)(_T.deal_confirmed||'Подтверждено', '#15734d');
      }
      if(typeof renderCabDeals==='function') renderCabDeals();
      if(typeof refreshNotifications==='function')refreshNotifications();
      setTimeout(function(){
        if(!current()) return;
        fetch('https://api-production-f3ea.up.railway.app/api/deals/my', {headers:{'Authorization':'Bearer '+tk}})
          .then(function(rr){ return rr.ok ? rr.json() : null; })
          .then(function(dd){
            if(!current()||!dd||!Array.isArray(dd.deals)) return;
            _deals = dd.deals;
            if(typeof renderCabDeals==='function') renderCabDeals();
          }).catch(function(){});
      }, 300);
    } else {
      var errMsg = (d && typeof d.detail==='string') ? d.detail : (_T.err_confirm_delivery||'Ошибка подтверждения');
      showToastWarn('⚠️ ' + errMsg);
    }
  }catch(e){
    if(current()) showToastWarn('⚠️ ' + (_T.warn_network||'Ошибка сети'));
  }finally{
    if(current()&&_btn){ _btn.disabled = false; _btn.style.opacity = ''; }
  }
}
// Отклики на мои грузы: {loadId: [{id, name, truck, tonnage, rating, status}]}
let _loadResponses = {};

// Сохранение данных
function persistMyLoads(){ try{localStorage.setItem('ch_my_loads',JSON.stringify(_myLoads));}catch(e){} }

function renderMyDeals(){
  const sec = document.getElementById('sDeals');
  if(!sec) return;
  if(!user){ sec.innerHTML='<div style="text-align:center;padding:40px;color:#999">Войдите чтобы увидеть сделки</div>'; return; }
  if(!_deals||!_deals.length){ sec.innerHTML='<div style="text-align:center;padding:40px;color:#999"><div style="font-size:32px">🤝</div><div style="margin-top:8px">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_deals||'Нет сделок') + '</div><div style="font-size:13px;margin-top:4px;color:#bbb">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_deals_sub||'Примите отклик на груз чтобы создать сделку') + '</div></div>'; return; }
  sec.innerHTML = _deals.map(d=>`<div style="background:#fff;border-radius:12px;padding:16px;margin-bottom:12px;box-shadow:0 2px 8px rgba(0,0,0,.06)">
    <div style="font-weight:800;font-size:15px">${typeof translateCity==='function'?translateCity(d.load_from||d.from||''): (d.load_from||d.from||'')} → ${typeof translateCity==='function'?translateCity(d.load_to||d.to||''): (d.load_to||d.to||'')}</div>
    <div style="font-size:12px;color:#aaa;margin-top:2px">${d.deal_number||'#'+d.id} · ${new Date(d.created_at).toLocaleDateString('ru')}</div>
    <div style="margin-top:8px;font-size:13px"><span style="color:#aaa">Сумма: </span><strong>${d.currency||'₾'}${(d.price||0).toLocaleString()}</strong></div>
    <div style="font-size:12px;margin-top:4px;background:#e8f5e9;color:#2e7d32;display:inline-block;padding:2px 10px;border-radius:10px;font-weight:700">${d.status||'active'}</div>
  </div>`).join('');
}

function persistOrders(){ try{localStorage.setItem('ch_orders',JSON.stringify(_orders||[]));}catch(e){} }

function addMyLoad(load){
  _myLoads.unshift(load);
  persistMyLoads();
  _renderOrders();
}

async function deleteMyLoad(id){
  if(!confirm(lang==='ge'?'მოხსნით ტვირთს ბირჟიდან? ის თქვენი ტვირთების სიიდანაც გაქრება.':'Снять груз с биржи? Он исчезнет и из списка ваших грузов.'))return;
  const load=_myLoads.find(l=>l.id===id);
  const owner=user,token=getToken(),current=()=>user===owner&&getToken()===token;
  if(!load||!owner||!token)return;

  // SILENT-1: check server result BEFORE removing from UI
  if(load?.serverId && typeof CaucasAPI!=='undefined'){
    try {
      const r = await CaucasAPI.deleteLoad(load.serverId);
      if(!current())return;
      if(!r || !r.ok){
        if(r && r.status === 403){
          showToastWarn(lang==='ge'?'ამ ტვირთის მოხსნის უფლება არ გაქვთ':'Нет прав на снятие этого груза');
        } else if(r && r.status === 404){
          showToastWarn(lang==='ge'?'ტვირთი ვერ მოიძებნა':'Груз не найден на сервере');
        } else {
          showToastWarn(lang==='ge'?'ტვირთი ვერ მოიხსნა. სცადეთ მოგვიანებით.':'Не удалось снять груз, попробуйте позже');
        }
        return; // do NOT remove from UI on error
      }
    } catch(e) {
      if(current())showToastWarn(lang==='ge'?'კავშირის შეცდომა. ტვირთი ვერ მოიხსნა.':'Ошибка соединения. Груз не снят.');
      return;
    }
  }

  // Only remove from UI after successful server response
  for(const list of [LOCAL,INTL]){
    const idx=list.findIndex(l=>l.id===id);
    if(idx>-1)list.splice(idx,1);
  }
  delete _loadResponses[id];
  window.allLoads=[...LOCAL,...INTL];
  _myLoads=_myLoads.filter(l=>l.id!==id);
  persistMyLoads();
  renderLoads(scope==='local'?LOCAL:INTL);
  document.getElementById('fcount').textContent=(scope==='local'?LOCAL:INTL).length+' '+(((typeof TRANSLATIONS!=='undefined')?TRANSLATIONS[lang]||TRANSLATIONS['ru']:TRANSLATIONS['ru']).fcount_suffix||'грузов');
  _renderOrders();
  if(globalThis.CaucasMyLoads)loadCabinetData();
}

// Редактирование своего груза
let _editingLoadId = null;
var _loadEditorOpenId=0;
var _loadEditorSession=null;
function invalidateLoadEditor(){
  if(_loadEditorSession){
    for(const option of _loadEditorSession.extraOptions)option.remove();
    _loadEditorSession.paymentOption?.removeAttribute('value');
  }
  _loadEditorOpenId++;_loadEditorSession=null;_editingLoadId=null;
}
async function editMyLoad(id){
  if(_postLoadSubmitting)return;
  const owner=user,token=typeof getToken==='function'?getToken():null;
  if(!owner||!token){openAuth('login');return;}
  let load = _myLoads.find(l=>l.id===id) || LOCAL.find(l=>l.id===id) || INTL.find(l=>l.id===id);
  if(!load) return;
  const publicLoad=LOCAL.find(l=>l.id===id)||INTL.find(l=>l.id===id);
  const serverId=load.serverId||(load.fromServer?load.id:null)||publicLoad?.serverId||(publicLoad?.fromServer?publicLoad.id:null);
  let ticket=++_loadEditorOpenId;
  const current=()=>ticket===_loadEditorOpenId&&user===owner&&getToken()===token;
  if(serverId){
    try{
      const response=await fetch(API_BASE+'/api/loads/my/loads',{
        headers:{Authorization:'Bearer '+token},credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)
      });
      const data=await response.json();if(!current())return;
      if(!response.ok||!Array.isArray(data?.loads))throw Error('Owner loads unavailable');
      const raw=data.loads.find(row=>row&&row.id===Number(serverId));
      const ownerId=Number(owner.userId??owner.id??currentUserId);
      if(!raw||(Number.isSafeInteger(ownerId)&&ownerId>0&&raw.user_id!=null&&Number(raw.user_id)!==ownerId))throw Error('Own load unavailable');
      load={...(typeof mapServerLoad==='function'?mapServerLoad(raw):raw),id,serverId:Number(serverId),fromServer:true};
    }catch(error){
      if(current())showToastWarn((TRANSLATIONS[lang]||TRANSLATIONS.ru).load_edit_load_error||'Не удалось загрузить данные груза. Попробуйте ещё раз.');
      return;
    }
  }
  if(!current())return;

  // Закрываем модал груза перед открытием формы редактирования
  if(typeof closeModal === 'function') closeModal('cargoOverlay');

  // Открываем форму размещения с данными груза
  if(!openPostLoad())return;
  ticket=_loadEditorOpenId;
  if(!current())return;
  if(serverId){
    const index=_myLoads.findIndex(row=>row.id===id||(row.serverId||row.id)===Number(serverId));
    if(index===-1)_myLoads.push(load);else _myLoads[index]=load;
  }
  _editingLoadId=id;
  _loadEditorSession={owner,token,ticket,load,extraOptions:[]};
  document.getElementById('postOverlay').dataset.editingLoad='true';
  updateFormForIntl();

    const fill = (elId, val) => { const el=document.getElementById(elId); if(el&&val!=null) el.value=val; };
    fill('pFromAddr', load.from2||load.from);
    fill('pToAddr',   load.to2||load.to);
    window.CaucasLocations?.restore('pFrom',load.from_location);
    window.CaucasLocations?.restore('pTo',load.to_location);
    fill('pWeight',   load.kg);
    fill('pPrice',    load.price);
    fill('pDesc',     load.desc);
    // Keep the server's payment code while displaying the translated option.
    const payKey=new Map([['cash','pay_cash'],['bank_3d','pay_cashless3'],['bank_7d','pay_cashless7'],['prepay_50','pay_prepay']]).get(load.pay);
    if(payKey){
      const option=document.querySelector('#pPay option[data-i18n="'+payKey+'"]');
      if(option&&!option.hasAttribute('value')){
        option.value=load.pay;
        _loadEditorSession.paymentOption=option;
      }
    }
    for(const [id,value] of [['pPay',load.pay],['pTruck',load.type]]){
      if(!value)continue;
      const field=document.getElementById(id);
      if(!Array.from(field.options).some(option=>option.value===value)){
        const label=id==='pPay'&&value==='prepay_100'?(lang==='ge'?'100% წინასწარ':'100% предоплата'):value;
        const extra=new Option(label,value);
        _loadEditorSession.extraOptions.push(extra);field.add(extra);
      }
      field.value=value;
    }
    fill('pFromCountry',load.from_country_iso);
    fill('pToCountry',load.to_country_iso);
    fill('pDate',     load.load_date || loadDateISO(load.date));
    fill('pDate2',    load.load_date_end || loadDateISO(load.date2) || '');
    document.getElementById('pDate').min=load.load_date || loadDateISO(load.date) || loadingDayToday();
    document.getElementById('pDate2').min=document.getElementById('pDate').min;
    addrSelected.pFrom={city:load.from,addr:load.from2||load.from,
      city_id:load.from_city_id??null,canonical_key:load.from_city_key||null};
    addrSelected.pTo={city:load.to,addr:load.to2||load.to,
      city_id:load.to_city_id??null,canonical_key:load.to_city_key||null};
    document.getElementById('pUrgent').checked=!!load.urgent;

    // Меняем заголовок и кнопку
    const title = document.querySelector('#postOverlay .modal-title');
    if(title){title.dataset.i18n='modal_edit_title';title.textContent=(TRANSLATIONS[lang]||TRANSLATIONS.ru).modal_edit_title;}
    const btn = document.querySelector('#postOverlay .btn-primary');
    if(btn){btn.dataset.i18n='post_transport_save';btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS.ru).post_transport_save;btn.onclick=saveEditedLoad;}
}


async function saveEditedLoad(){
  if(!_editingLoadId) return doPostLoad();
  const session=typeof _loadEditorSession==='undefined'?null:_loadEditorSession;
  const current=()=>!session||(session===_loadEditorSession&&user===session.owner&&getToken()===session.token&&_loadEditorOpenId===session.ticket);
  if(!current())return;
  const editId=_editingLoadId;
  const original=session?.load||_myLoads.find(l=>l.id===editId)
    || LOCAL.find(l=>l.id===_editingLoadId) || INTL.find(l=>l.id===_editingLoadId);
  const serverId=original && (original.serverId || (original.fromServer ? original.id : null));
  if(!serverId || !getToken()){
    showToastWarn('Войдите в аккаунт и загрузите объявление перед редактированием');
    return;
  }
  const btn=document.querySelector('#postOverlay .btn-primary');
  if(btn && btn.disabled) return;
  let dates;
  try { dates=readPostLoadingDates(); }
  catch(e) { showToastWarn(e.message); return; }
  const fromAddr=document.getElementById('pFromAddr').value.trim();
  const toAddr=document.getElementById('pToAddr').value.trim();
  let fromEndpoint,toEndpoint;
  try{fromEndpoint=readPublicationEndpoint('pFrom',fromAddr);toEndpoint=readPublicationEndpoint('pTo',toAddr);}
  catch(error){showToastWarn(error.message);return;}
  const updates={
    from:fromEndpoint.city,
    to:toEndpoint.city,
    from2:fromAddr,to2:toAddr,
    kg:Number(document.getElementById('pWeight').value),
    price:Number(document.getElementById('pPrice').value),cur:original.cur || '₾',
    type:document.getElementById('pTruck').value || 'tent',
    desc:document.getElementById('pDesc').value,
    pay:document.getElementById('pPay').value,
    urgent:document.getElementById('pUrgent').checked,...dates
  };
  for(const [side,endpoint] of [['from',fromEndpoint],['to',toEndpoint]]){
    // An edited route explicitly clears the old identity if no new ID was selected.
    updates[side+'_location']=endpoint.location||null;
    if(endpoint.address)updates[side+'2']=endpoint.address;
    updates[side+'_city_id']=endpoint.city_id??null;
    if(endpoint.canonical_key)updates[side+'_city_key']=endpoint.canonical_key;
  }
  if(!updates.from || !updates.to || !Number.isFinite(updates.kg) || updates.kg<=0
      || !Number.isFinite(updates.price) || updates.price<=0){
    showToastWarn('Проверьте маршрут, вес и цену');return;
  }
  if(btn) btn.disabled=true;
  try {
    const result=await CaucasAPI.updateLoad(serverId,updates);
    if(!current())return;
    if(!result.ok) { showToastWarn(result.error || 'Не удалось сохранить изменения'); return; }
    const changed={...original,...result.load};
    for(const list of [_myLoads]){
      const i=list.findIndex(l=>l.id===editId || l.serverId===serverId);
      if(i!==-1) list[i]={...changed,id:list[i].id,serverId};
    }
    persistMyLoads();
    if(typeof syncLoadsFromServer==='function')syncLoadsFromServer();
    _editingLoadId=null;
    closeModal('postOverlay');
    renderLoads(scope==='local'?LOCAL:INTL);
    if(typeof _renderOrders==='function') _renderOrders();
  } catch(e) {
    if(current())showToastWarn('Нет соединения. Изменения не сохранены');
  } finally {
    if(current()&&btn)btn.disabled=false;
  }
}


// ── FILTER ─────────────────────────────────────────────
function clearLoadRouteSelection(direction){
  if(direction==='from') selectedFrom=null;
  if(direction==='to') selectedTo=null;
  const input=document.getElementById(direction==='from'?'fFrom':'fTo');
  if(input?.dataset){delete input.dataset.cityId;delete input.dataset.cityKey;delete input.dataset.cityLabel;}
  var wrap=document.getElementById('mapWrap');
  if(wrap) wrap.classList.remove('open');
  if(typeof ymap!=='undefined'&&ymap&&ymap.geoObjects) ymap.geoObjects.removeAll();
}

function resetLoadFilters(){
  ['fFrom','fTo','fType','fWeight','fPrice','fDate','fDateFrom','fDateTo','fCountry'].forEach(function(id){
    var field=document.getElementById(id);if(field)field.value='';
  });
  var dateSelect=document.getElementById('fDate');
  var rangeOption=dateSelect&&dateSelect.querySelector('option[value="pick_range"]');
  if(rangeOption)rangeOption.remove();
  var pop=document.getElementById('datePeriodPop');if(pop)pop.style.display='none';
  clearLoadRouteSelection('from');clearLoadRouteSelection('to');
  if(typeof closeDrop==='function'){closeDrop('from');closeDrop('to');}
  filterLoads();
}

function _loadFilterKey(value){
  return String(value??'').normalize('NFC').toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim();
}
function _loadRouteText(value){
  let text=_loadFilterKey(value);
  const cities=typeof CITIES!=='undefined'?CITIES:[];
  const regions=typeof REGION_NAMES_GE!=='undefined'?REGION_NAMES_GE:{};
  // Only explicit, non-empty dictionary aliases can be reversed.
  const aliases=cities.filter(c=>c.name&&c.nameGe).map(c=>[c.name,c.nameGe])
    .concat(Object.entries(regions).filter(([ru,ge])=>ru&&ge))
    .sort((a,b)=>b[1].length-a[1].length);
  for(const [ru,ge] of aliases){
    const source=_loadFilterKey(ge);
    if(source) text=text.split(source).join(_loadFilterKey(ru));
  }
  for(const [ru,ge] of Object.entries(regions)){
    const prefix=_loadFilterKey(ru);
    if(ge===''&&prefix&&text.startsWith(prefix+' ')) text=text.slice(prefix.length).trim();
  }
  const flags=typeof COUNTRY_FLAGS!=='undefined'?COUNTRY_FLAGS:{};
  for(const flag of Object.values(flags)) if(flag) text=text.split(flag).join('');
  return _loadFilterKey(text);
}
function _loadCountryAliases(code){
  const flags=typeof COUNTRY_FLAGS!=='undefined'?COUNTRY_FLAGS:{};
  if(!Object.prototype.hasOwnProperty.call(flags,code)) return [];
  const names=typeof COUNTRY_NAMES!=='undefined'?COUNTRY_NAMES:{};
  const namesGe=typeof COUNTRY_NAMES_GE!=='undefined'?COUNTRY_NAMES_GE:{};
  const aliases=[code,flags[code],names[code],namesGe[code]].filter(Boolean);
  // Country names already associated with a flag in the existing city dictionary.
  for(const city of (typeof CITIES!=='undefined'?CITIES:[])){
    if(flags[code]&&city.region?.includes(flags[code])) aliases.push(city.region.split(flags[code]).join('').trim());
  }
  for(const [ru,ge] of Object.entries(typeof REGION_NAMES_GE!=='undefined'?REGION_NAMES_GE:{})){
    if(ge&&aliases.some(a=>_loadFilterKey(a)===_loadFilterKey(ru)||_loadFilterKey(a)===_loadFilterKey(ge))) aliases.push(ru,ge);
  }
  return [...new Set(aliases.map(_loadFilterKey).filter(Boolean))];
}
function findCountryCode(value){
  const query=_loadFilterKey(value);
  if(!query) return null;
  const flags=typeof COUNTRY_FLAGS!=='undefined'?COUNTRY_FLAGS:{};
  return Object.keys(flags).find(code=>{
    const aliases=_loadCountryAliases(code);
    return aliases.includes(query)||aliases.includes(_loadFilterKey(query.split(flags[code]).join('')));
  })||null;
}
function filterByCountryCode(data,code,field){
  const aliases=_loadCountryAliases(String(code||'').toUpperCase());
  if(!aliases.length) return [];
  const matches=value=>{
    const text=_loadFilterKey(value);
    return aliases.some(alias=>alias.length===2&&/^[a-z]+$/.test(alias)
      ?text.split(/[\s,;\/()]+/).includes(alias):text.includes(alias));
  };
  return data.filter(d=>field?matches(d[field]):matches(d.from)||matches(d.to));
}
function _loadCityMatches(row,field,query,selected){
  const expected=_loadFilterKey(query);
  if(!expected) return true;
  if(!_loadSelectionMatches(selected,query)) selected=null;
  const rowKey=row[field+'_city_key'];
  const selectedKey=selected&&(selected.canonical_key||selected.canonicalKey);
  if(selectedKey&&rowKey) return selectedKey===rowKey;
  const rowId=row[field+'_city_id'];
  const selectedId=selected&&(selected.city_id||selected.cityId);
  if(selectedId!=null&&rowId!=null) return Number(selectedId)===Number(rowId);
  const aliases=Array.isArray(row[field+'_city_aliases'])?row[field+'_city_aliases']:[];
  if(aliases.some(alias=>_loadFilterKey(alias).includes(expected))) return true;
  const normalized=_loadRouteText(query);
  return !!normalized&&_loadRouteText(row[field]).includes(normalized);
}
function _loadSelectionMatches(selected,query){
  if(!selected) return false;
  const expected=_loadFilterKey(query);
  const names=[selected.inputLabel,selected.name,selected.nameGe,selected.name_ru,selected.name_local,
    ...(Array.isArray(selected.aliases)?selected.aliases:[])];
  return names.some(name=>name&&_loadFilterKey(String(name).split(',')[0])===expected);
}
function filterLoadData(data,countryCode,draft){
  const value=id=>draft?.[id]??document.getElementById(id)?.value??'';
  const from=value('fFrom').split(',')[0].trim(),to=value('fTo').split(',')[0].trim();
  const type=value('fType'),weightRange=value('fWeight'),priceRange=value('fPrice');
  let result=(data||[]).filter(d=>d&&d.status!=='taken');
  for(const [field,query] of [['from',from],['to',to]]){
    if(!query) continue;
    const code=scope==='intl'?findCountryCode(query):null;
    result=code?filterByCountryCode(result,code,field)
      :result.filter(d=>_loadCityMatches(d,field,query,field==='from'?selectedFrom:selectedTo));
  }
  if(scope==='intl'){
    const country=countryCode===undefined?value('fCountry'):countryCode;
    if(country) result=filterByCountryCode(result,findCountryCode(country)||country);
  }
  if(type&&type!=='🚛 Кузов') result=result.filter(d=>(d.type||d.truck_type||'')===type);
  if(weightRange){
    const [min,max]=weightRange.split('-').map(Number);
    result=result.filter(d=>d.kg>=min&&d.kg<=max);
  }
  if(priceRange){
    const [min,max]=priceRange.split('-').map(Number);
    result=result.filter(d=>d.price>=min&&d.price<=max);
  }
  return filterLoadingDates(result,draft?searchDateRange(draft):loadingDateRange());
}

function submitLoadSearch(){
  if(document.getElementById('fDate')?.value==='pick') applyDatePeriod();
  else filterLoads();
}

function filterLoads(){
  const fromVal=document.getElementById('fFrom')?.value||'';
  const toVal=document.getElementById('fTo')?.value||'';
  const data=filterLoadData(scope==='local'?[...LOCAL]:[...INTL]);
  renderLoads(data);
  document.getElementById('fcount').textContent=data.length+' '+((TRANSLATIONS[lang]||TRANSLATIONS.ru).fcount_suffix||'грузов');

  if(typeof window!=='undefined' && window.CaucasMobileSearch?.deferMap()) return;
  const routeScope=scope;
  const sameRoute=()=>scope===routeScope&&(document.getElementById('fFrom')?.value||'')===fromVal&&
    (document.getElementById('fTo')?.value||'')===toVal;
  // Карта если оба города выбраны
  if(fromVal&&toVal){
    const fromCity=fromVal.split(',')[0].trim();
    const toCity=toVal.split(',')[0].trim();
    var cf=(_loadSelectionMatches(selectedFrom,fromCity)?selectedFrom:null)||CITIES.find(c=>c.name.toLowerCase().includes(fromCity.toLowerCase())||(c.nameGe&&c.nameGe.toLowerCase().includes(fromCity.toLowerCase())));
    var ct=(_loadSelectionMatches(selectedTo,toCity)?selectedTo:null)||CITIES.find(c=>c.name.toLowerCase().includes(toCity.toLowerCase())||(c.nameGe&&c.nameGe.toLowerCase().includes(toCity.toLowerCase())));
    if(cf&&ct){ selectedFrom=cf; selectedTo=ct; showRouteMap(); }
    else if(fromCity&&toCity){
      // Город не в CITIES (например Натахтари) — геокодируем через LocationIQ
      _fetchCitySuggestions(fromCity,'ru',function(rf){
        if(!sameRoute()) return;
        if(rf&&rf[0]){ selectedFrom={name:fromCity,inputLabel:fromCity,lat:rf[0].lat,lng:rf[0].lon,
          city_id:rf[0].city_id??null,canonical_key:rf[0].canonical_key||null}; }
        _fetchCitySuggestions(toCity,'ru',function(rt){
          if(!sameRoute()) return;
          if(rt&&rt[0]){ selectedTo={name:toCity,inputLabel:toCity,lat:rt[0].lat,lng:rt[0].lon,
            city_id:rt[0].city_id??null,canonical_key:rt[0].canonical_key||null}; }
          if(selectedFrom&&selectedTo&&selectedFrom.lat&&selectedTo.lat) showRouteMap();
          else if(typeof window!=='undefined') window.CaucasMobileSearch?.mapUnavailable();
        });
      });
    }
  }
}


// ═══ КАБИНЕТ — внутренние вкладки ═══
var _currentCabTab = 'loads';

function switchCabTab(tab, el){
 const modernRoutes=globalThis.CaucasRouteSubscriptions && globalThis.CaucasCabinet;
 if(modernRoutes && tab==='transport-subs' && !['shipper','both'].includes(user?.role)){
   tab='subscriptions';el=null;
 }
 _currentCabTab = tab;
 document.querySelectorAll('.cab-tab').forEach(function(b){
 b.classList.remove('active');
 if(!b.classList.contains('cab-tab-btn')){
 b.style.color = '#aaa';
 b.style.borderBottomColor = 'transparent';
 }
 });
 if(el){
 el.classList.add('active');
 if(!el.classList.contains('cab-tab-btn')){
 el.style.color = '#f7b731';
 el.style.borderBottomColor = '#f7b731';
 }
 }
 document.querySelectorAll('.cab-tab-content').forEach(function(d){ d.style.display = 'none'; });
 var content = document.getElementById('cabTab-' + tab);
 if(content) content.style.display = 'block';
 localStorage.setItem('ch_cab_tab', tab);
 if(tab === 'deals') renderCabDeals();
 if(tab === 'loads') renderCabLoads();
 if(tab === 'responses') renderCabResponses();
 if(tab === 'subscriptions' && !modernRoutes) { loadSubscriptions(); if(typeof applyLang==='function') applyLang(lang); }
 if(tab === 'my-transport'){
   if(globalThis.CaucasMyTransport&&globalThis.CaucasCabinet)loadIncomingTransportRequests();
   else loadMyTransportOffers();
 }
 if(tab === 'transport-requests-in') loadIncomingTransportRequests();
 if(tab === 'transport-requests-out') loadMyTransportRequestsOut();
 if(tab === 'transport-subs' && !modernRoutes) { loadMyTransportSubs(); if(typeof applyLang==='function') applyLang(lang); var _T2=TRANSLATIONS[lang]||TRANSLATIONS['ru']; var _f=document.getElementById('tsSubFrom'); if(_f&&_T2.transport_sub_from_ph) _f.placeholder=_T2.transport_sub_from_ph; var _t=document.getElementById('tsSubTo'); if(_t&&_T2.transport_sub_to_ph) _t.placeholder=_T2.transport_sub_to_ph; }
 if(tab === 'payments') { loadMyPayments(); }
 globalThis.CaucasCabinet?.select(tab);
 if(typeof window!=='undefined'){
  window.CaucasMessages?.visibilityChanged?.();
  if(tab === 'messages')window.CaucasMessages?.show?.();
 }
}

function showCabinet(){
  var empty = document.getElementById('ordersEmpty');
  var panel = document.getElementById('cabinetPanel');
  var tk = getToken ? getToken() : localStorage.getItem('ch_token');
  if(!tk||!user){ if(empty) empty.style.display='block'; if(panel) panel.style.display='none'; return; }
  if(empty) empty.style.display='none';
  // Скрываем старый ordersList — он не нужен пока открыт новый кабинет
  var oldList = document.getElementById('ordersList');
  if(oldList){ oldList.style.display='none'; oldList.innerHTML=''; }
  if(panel) panel.style.display='block';
 // Заполняем шапку кабинета
 var u = user;
 if(u){
 var nameEl = document.getElementById('cabUserName');
 var subEl = document.getElementById('cabUserSub');
 var avatarEl = document.getElementById('cabAvatar');
 if(nameEl) nameEl.textContent = u.name || u.company_name || u.email || '';
 var _TR = TRANSLATIONS[lang]||TRANSLATIONS['ru'];
 if(subEl) subEl.textContent = (u.email || '') + (u.role ? ' · ' + (u.role === 'carrier' ? _TR.role_carrier||'Перевозчик' : u.role === 'both' ? _TR.role_both||'Перевозчик и грузовладелец' : _TR.role_shipper||'Грузовладелец') : '');
 if(avatarEl){
 var nm = u.name || u.company_name || u.email || '?';
 avatarEl.textContent = nm.charAt(0).toUpperCase();
 }
 }
  // Восстанавливаем последнюю вкладку
  var savedCabTab = localStorage.getItem('ch_cab_tab') || (globalThis.CaucasCabinet?'overview':'loads');
  if(!/^[a-z-]+$/.test(savedCabTab)||!document.getElementById('cabTab-'+savedCabTab))savedCabTab=globalThis.CaucasCabinet?'overview':'loads';
  var tabBtn = document.querySelector('.cab-tab[onclick*="switchCabTab(\''+savedCabTab+'\'"]');
  switchCabTab(savedCabTab, tabBtn);
  globalThis.CaucasCabinet?.opened();
  // Грузим данные
  loadCabinetData();
}

// Авто-обновление кабинета каждые 30 секунд когда он открыт
var _cabRefreshInterval = null;
function startCabRefresh(){
  if(_cabRefreshInterval) return;
  _cabRefreshInterval = setInterval(function(){
    if(user && getToken() && _currentCabTab){
      loadCabinetData();
    }
  }, 30000);
}
function stopCabRefresh(){
  if(_cabRefreshInterval){ clearInterval(_cabRefreshInterval); _cabRefreshInterval = null; }
}

function loadCabinetData(){
  var tk = getToken ? getToken() : localStorage.getItem('ch_token');
  const owner=user,current=()=>user===owner&&getToken()===tk;
  if(!owner||!tk)return;
  const dealsRevision=(loadCabinetData.dealsRevision||0)+1;
  loadCabinetData.dealsRevision=dealsRevision;
  const currentLoads=()=>current()&&loadCabinetData.dealsRevision===dealsRevision;
  const loadsFailed=()=>{if(currentLoads())globalThis.CaucasCabinet?.failed('loads');};
  // Мои грузы
  fetch('https://api-production-f3ea.up.railway.app/api/loads/my/loads',{headers:{'Authorization':'Bearer '+tk}})
    .then(r=>r.ok?r.json():null).then(data=>{
      if(!currentLoads())return;
      if(!Array.isArray(data?.loads))return loadsFailed();
      var loads = data.loads || [];
      var serverLoads = loads.map(l=>typeof mapServerLoad==='function'?{...mapServerLoad(l),status:l.status}:l);
      // Дедублируем — убираем из localStorage те что уже есть на сервере
      var serverIds = new Set(serverLoads.map(l=>l.id));
      var localOnly = _myLoads.filter(l=>!serverIds.has(l.id) && !l.fromServer);
      _myLoads = [...serverLoads, ...localOnly];
      globalThis.CaucasCabinet?.loads(loads.length);
      // Отклики на каждый груз
      loads.forEach(l=>{
        fetch('https://api-production-f3ea.up.railway.app/api/responses/load/'+l.id,{headers:{'Authorization':'Bearer '+tk}})
          .then(r=>r.ok?r.json():null).then(d=>{
            if(!currentLoads())return;
            if(!Array.isArray(d?.responses))return loadsFailed();
            _loadResponses[l.id]=d.responses.map(r=>({id:r.id,userId:r.carrier_id,name:r.carrier_name||null,phone:r.carrier_phone||null,message:r.message||null,price:r.price||null,status:r.status||'pending',currency:r.currency,created_at:r.created_at}));
            globalThis.CaucasCabinet?.responses();
            if(_currentCabTab==='loads') renderCabLoads();
          }).catch(loadsFailed);
      });
      if(_currentCabTab==='loads') renderCabLoads();
    }).catch(loadsFailed);
  // Мои отклики как перевозчик
  fetch('https://api-production-f3ea.up.railway.app/api/responses/my',{headers:{'Authorization':'Bearer '+tk}})
    .then(r=>r.ok?r.json():null).then(d=>{
      if(!currentLoads())return;
      if(!Array.isArray(d?.responses)){globalThis.CaucasResponses?.failed('sent');return;}
      globalThis.CaucasResponses?.sent(d.responses,d.total);
      _orders = (d.responses||[]).map(r=>({id:r.id,serverId:r.id,loadId:r.load_id,userId:r.shipper_id,title:(r.from||'?')+' → '+(r.to||'?'),from:r.from,to:r.to,price:r.price,cur:r.currency==='USD'?'$':'₾',co:r.company_name||'—',status:r.status,created:r.created_at}));
      persistOrders();
      if(_currentCabTab==='responses') renderCabResponses();
    }).catch(()=>{if(currentLoads())globalThis.CaucasResponses?.failed('sent');});
  // Сделки
  return fetch('https://api-production-f3ea.up.railway.app/api/deals/my',{headers:{'Authorization':'Bearer '+tk}})
    .then(r=>r.ok?r.json():null).then(d=>{
      if(!current()||loadCabinetData.dealsRevision!==dealsRevision||!Array.isArray(d?.deals)) return false;
      _deals = d.deals;
      globalThis.CaucasCabinet?.update();
      // Keep the existing tab and its counters ready before it is opened.
      renderCabDeals(d.total);
      return true;
    }).catch(()=>false);
}

function platformChatButton(source,id){
 if(!['transport_request_id','response_id','deal_id'].includes(source)||!Number.isSafeInteger(Number(id))||Number(id)<=0)return '';
 return '<button type="button" class="cab-btn edit platform-chat-open" data-platform-chat-source="'+source+'" data-platform-chat-id="'+Number(id)+'">💬 '+(lang==='ge'?'მიწერა':'Написать')+'</button>';
}
function renderCabLoads(){
 globalThis.CaucasCabinet?.update();
 var el = document.getElementById('myLoadsList');
 if(!el) return;
 var cabStat = document.getElementById('cabStatLoads');
 if(cabStat) cabStat.textContent = _myLoads.length;
 if(globalThis.CaucasMyLoads&&globalThis.CaucasCabinet)return;
 if(!_myLoads.length){
 el.innerHTML = '<div class="cab-empty"><div class="cab-empty-icon">📦</div><div class="cab-empty-title">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_myloads||'Нет размещённых грузов') + '</div><div class="cab-empty-sub">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_myloads_sub||'Разместите груз и перевозчики сразу увидят его') + '</div><div style="margin-top:14px"><button onclick="openPostLoad()" class="cab-btn primary" style="padding:10px 24px;font-size:14px">+ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_place||'Разместить') + '</button></div></div>';
 return;
 }
 el.innerHTML = _myLoads.map(function(l){
 var responses = _loadResponses[l.id] || [];
 var isIntl = l.scope === 'intl';
 var borderCls = l.urgent ? 'urgent' : (isIntl ? 'intl' : '');
 var respBadge = responses.length
 ? '<span class="cab-resp-badge has">' + responses.length + ' ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).unit_respond_short||'откл.') + '</span>'
 : '<span class="cab-resp-badge none">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).no_responses||'Нет откликов') + '</span>';
 var respBlock = '';
 if(responses.length){
 respBlock = '<div class="cab-inline-resps"><div class="cab-inline-resp-label">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).lbl_responses||'Отклики') + ' (' + responses.length + ')</div>'
 + responses.map(function(r){
 var actions = '';
 if(r.status === 'pending'){
 actions = '<div class="cab-inline-resp-actions"><button onclick="acceptResponse(' + l.id + ',' + r.id + ')" class="cab-accept-btn">✓ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_accept||'Принять') + '</button><button onclick="rejectResponse(' + l.id + ',' + r.id + ')" class="cab-reject-btn">✕</button></div>';
 } else if(r.status === 'accepted'){
 actions = '<span class="cab-status-badge accepted">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).resp_accepted||'Принят') + '</span>';
 } else {
 actions = '<span class="cab-status-badge rejected">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).resp_rejected||'Отклонён') + '</span>';
 }
 return '<div class="cab-inline-resp-row"><div><div class="cab-inline-resp-name">' + publicUserName(r.name||(lang==='ge'?'გადამზიდავი':'Перевозчик'),r.userId) + '</div>' + (r.price ? '<div class="cab-inline-resp-price">₾' + esc(r.price) + '</div>' : '') + (r.status==='accepted'&&r.phone ? '<a href="tel:' + esc(r.phone) + '" style="font-size:11px;color:#1a6ec0;text-decoration:none;display:block">📞 ' + esc(r.phone) + '</a>' : '') + '</div><div class="platform-context-actions">' + (['pending','accepted'].includes(r.status)&&typeof platformChatButton==='function'?platformChatButton('response_id',r.id):'') + actions + '</div></div>';
 }).join('') + '</div>';
 } else {
 respBlock = '<div style="font-size:12px;color:#ccc;padding:6px 0;text-align:center">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).no_responses_yet||'Откликов пока нет') + '</div>';
 }
 return '<div class="cab-load-card ' + borderCls + '">'
 + '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">'
 + '<div style="flex:1"><div class="cab-load-route">' + esc(typeof translateCity==="function"?translateCity(l.from,l.from_location):l.from) + ' → ' + esc(typeof translateCity==="function"?translateCity(l.to,l.to_location):l.to) + '</div>'
 + '<div class="cab-load-meta"><span>' + (l.kg||0).toLocaleString() + ' ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).unit_kg||'кг') + '</span><span>' + (typeof getTypeLabel==='function'?getTypeLabel(l.type||'tent'):(l.typeLabel||'')) + '</span><span>' + (l.cur||'₾') + (l.price||0) + '</span>' + (l.date ? '<span>' + l.date + '</span>' : '') + '</div></div>'
 + '<div style="display:flex;flex-direction:column;gap:4px;flex-shrink:0">'
 + '<button onclick="editMyLoad(' + l.id + ')" class="cab-btn edit">✏️ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_edit_short||'Изменить') + '</button>'
 + '<button onclick="deleteMyLoad(' + l.id + ')" class="cab-btn del">✕ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_delete||'Удалить') + '</button>'
 + '</div></div>'
 + '<div class="cab-load-footer" style="margin-top:10px">' + respBadge + '</div>'
 + respBlock
 + '</div>';
 }).join('')
 + '<div class="cab-add-btn"><button onclick="openPostLoad()" class="cab-btn primary" style="padding:9px 20px;font-size:13px">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_post_new||'+ Разместить новый груз') + '</button></div>';
}
function renderCabResponses(){
 var el = document.getElementById('myResponsesList');
 if(!el) return;
 if(!_orders || !_orders.length){
 el.innerHTML = '<div class="cab-empty"><div class="cab-empty-icon">🚛</div>' + '<div class="cab-empty-title">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_responses||'Нет активных откликов') + '</div><div class="cab-empty-sub">Откликнитесь на грузы — они появятся здесь</div></div>';
 var badge = document.getElementById('cabRespBadge');
 if(badge) badge.style.display = 'none';
 return;
 }
 var pendingCount = _orders.filter(function(o){ return o.status === 'pending'; }).length;
 var badge = document.getElementById('cabRespBadge');
 if(badge){
 if(pendingCount > 0){ badge.style.display = 'inline'; badge.textContent = pendingCount; }
 else badge.style.display = 'none';
 }
 el.innerHTML = _orders.map(function(o){
 var statusCls = o.status === 'accepted' ? 'accepted' : o.status === 'rejected' ? 'rejected' : 'pending';
 var statusLabel = o.status === 'accepted' ? '✅ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).resp_accepted||'Принят') : o.status === 'rejected' ? '❌ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).resp_rejected||'Отклонён') : '⏳ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).resp_pending||'Ожидание');
 var ts = '';
 try { ts = new Date(o.created).toLocaleString('ru', {day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'}); } catch(e){}
 var cancelBtn = o.status === 'pending'
 ? '<div style="margin-top:8px"><button onclick="cancelMyResponse(' + o.id + ',' + (o.serverId||0) + ')" class="cab-btn del" style="width:100%;padding:7px;font-size:13px">✕ '+((TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_cancel_req||'Отменить заявку')+'</button></div>'
 : '';
 // Переводим маршрут
 var _rt = o.title || '';
 if(typeof translateCity==='function' && _rt.includes(' → ')){ var _p=_rt.split(' → '); _rt=translateCity(_p[0].trim())+' → '+translateCity(_p[1].trim()); }
 return '<div class="cab-resp-item">'
 + '<div><div class="cab-resp-route">🚛 ' + esc(_rt) + '</div>'
 + '<div class="cab-resp-meta">' + (o.price && o.price !== 'null' && o.price !== null ? '₾' + o.price + ' · ' : '') + publicUserName(o.co,o.userId) + (ts ? ' · ' + ts : '') + '</div>'
 + (['pending','accepted'].includes(o.status)&&typeof platformChatButton==='function'?platformChatButton('response_id',o.serverId):'') + cancelBtn + '</div>'
 + '<span class="cab-status-badge ' + statusCls + '">' + statusLabel + '</span>'
 + '</div>';
 }).join('');
}
function dealPhoneHref(value){
  if(typeof value!=='string'||!/^[+\d\s().-]+$/.test(value)) return '';
  const phone=value.replace(/[^\d+]/g,'');
  return /^\+?\d{5,20}$/.test(phone)?'tel:'+phone:'';
}
function dealViewerRole(deal){
  if(!user) return '';
  const viewerId=Number(user.userId??user.id??currentUserId);
  if(!Number.isFinite(viewerId)||viewerId<=0) return '';
  const shipperId=Number(deal.shipper_id??deal.shipper?.id);
  const carrierId=Number(deal.carrier_id??deal.carrier?.id);
  if(viewerId===shipperId&&viewerId!==carrierId) return 'shipper';
  if(viewerId===carrierId&&viewerId!==shipperId) return 'carrier';
  return '';
}
function renderDealDocumentState(deal){
  if(!dealViewerRole(deal)||!['completed','rated'].includes(deal.status))return '';
  const archived=deal.document_archive?.issued===true;
  let date='';
  if(archived&&typeof deal.document_archive.issued_at==='string'){
    const stamp=new Date(deal.document_archive.issued_at);
    if(Number.isFinite(stamp.getTime())){
      const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Asia/Tbilisi'}).formatToParts(stamp).map(part=>[part.type,part.value]));
      date=parts.day+'.'+parts.month+'.'+parts.year+' '+parts.hour+':'+parts.minute;
    }
  }
  const text=archived
    ?(lang==='ge'?'აქტი შენახულია':'Архивный акт сохранён')+(date?' · '+date:'')
    :(lang==='ge'?'პირველი ჩამოტვირთვისას აქტი მიმდინარე რეკვიზიტებით შეინახება.':'При первом скачивании акт сохранится с текущими реквизитами.');
  return '<div data-deal-document-state="'+(archived?'archived':'unissued')+'" style="font-size:11px;color:#777;margin-top:6px">'+esc(text)+'</div>';
}
function dealCanRate(deal){
  if(!dealViewerRole(deal)||!['completed','rated'].includes(deal.status)) return false;
  if(Object.prototype.hasOwnProperty.call(deal,'viewer_can_rate')) return deal.viewer_can_rate===true;
  return deal.status==='completed'&&!deal.viewer_has_rated;
}
function renderDealReviews(deal){
  if(!dealViewerRole(deal)) return '';
  const labels=lang==='ge'?['თქვენი შეფასება','მეორე მხარის შეფასება']:['Ваша оценка','Оценка второй стороны'];
  return [['mine',deal.my_review],['counterparty',deal.counterparty_review]].map(([kind,review],i)=>{
    if(!review||!Number.isInteger(review.score)||review.score<1||review.score>5) return '';
    const comment=typeof review.comment==='string'?review.comment.trim():'';
    const id=Number(deal.id),isPublic=review.public_comment===true;
    const visibility=comment?'<span style="display:block;font-size:11px;color:#777;margin-top:3px">'+(lang==='ge'?(isPublic?'კომენტარის საჯაროდ გამოჩენა ნებადართულია':'კომენტარი მხოლოდ გარიგების მონაწილეებისთვისაა'):(isPublic?'Разрешён показ текста в профиле':'Текст виден только участникам сделки'))+'</span>':'';
    const control=kind==='mine'&&comment&&Number.isSafeInteger(id)&&id>0?'<button type="button" class="cab-btn" data-review-visibility-deal="'+id+'" onclick="setReviewVisibility('+id+','+(!isPublic)+',this)" aria-pressed="'+isPublic+'" style="font-size:11px;margin-top:4px">'+(lang==='ge'?(isPublic?'კომენტარის დამალვა':'პროფილში გამოჩენა'):(isPublic?'Скрыть текст из профиля':'Показать текст в профиле'))+'</button>':'';
    return '<span class="cab-deal-review" data-review="'+kind+'">'+esc(labels[i])+': '+review.score+'/5'+(comment?' · '+esc(comment):'')+visibility+control+'</span>';
  }).join('');
}
const _reviewVisibilityPending=new Set();
async function setReviewVisibility(dealId,makePublic,button){
  const owner=user,tk=typeof getToken==='function'?getToken():null,id=Number(dealId);
  const current=()=>user===owner&&getToken()===tk;
  if(!owner||!tk||!Number.isSafeInteger(id)||id<=0||typeof makePublic!=='boolean')return;
  const deal=_deals.find(item=>Number(item.id)===id);
  if(!dealViewerRole(deal)||!deal?.my_review?.comment?.trim()||deal.my_review.public_comment===makePublic||_reviewVisibilityPending.has(id))return;
  _reviewVisibilityPending.add(id);if(button)button.disabled=true;
  try{
    const response=await fetch(API_BASE+'/api/deals/'+id+'/review-visibility',{method:'PATCH',headers:{Authorization:'Bearer '+tk,'Content-Type':'application/json'},body:JSON.stringify({public_comment:makePublic})});
    let data;try{data=await response.json();}catch{}
    if(!current())return;
    if(!response.ok||typeof data?.my_review?.public_comment!=='boolean')throw Error(typeof data?.detail==='string'?data.detail:(lang==='ge'?'პარამეტრის შენახვა ვერ მოხერხდა':'Не удалось изменить видимость отзыва'));
    const saved=_deals.find(item=>Number(item.id)===id);if(saved)saved.my_review={...saved.my_review,...data.my_review};
    renderCabDeals();
  }catch(error){if(current())showToastWarn(error.message||(lang==='ge'?'კავშირის შეცდომა':'Ошибка соединения'));}
  finally{_reviewVisibilityPending.delete(id);if(current()&&button?.isConnected!==false)button.disabled=false;}
}
window.setReviewVisibility=setReviewVisibility;

function renderDealCounterpartyContacts(deal){
  if(!user) return '';
  const viewerId=Number(user?.userId??user?.id??currentUserId);
  if(!Number.isFinite(viewerId)||viewerId<=0) return '';
  const shipper=deal.shipper||{},carrier=deal.carrier||{};
  const shipperId=Number(shipper.id??deal.shipper_id);
  const carrierId=Number(carrier.id??deal.carrier_id);
  let other,label;
  const T=TRANSLATIONS[lang]||TRANSLATIONS.ru;
  if(viewerId===shipperId&&viewerId!==carrierId){
    other=carrier;label=T.sig_carrier||'Перевозчик';
  } else if(viewerId===carrierId&&viewerId!==shipperId){
    other=shipper;label=T.sig_shipper||'Отправитель';
  } else return '';
  const links=[];
  const phoneHref=dealPhoneHref(other.phone);
  if(phoneHref) links.push('<a href="'+esc(phoneHref)+'">'+esc(other.phone)+'</a>');
  const email=typeof other.email==='string'?other.email.trim():'';
  if(/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email))
    links.push('<a href="mailto:'+esc(encodeURIComponent(email).replace(/'/g,'%27'))+'">'+esc(email)+'</a>');
  return links.length?'<span class="cab-deal-contact">'+esc(label)+': '+links.join(' · ')+'</span>':'';
}

function dealOrderPending(deal){
  const agreement=deal&&deal.order_agreement;
  return !!deal&&(agreement?.required===true||deal.legal_workflow_required===true)&&agreement?.status!=='confirmed';
}
function dealCounterpartySelectedLabel(){return lang==='ge'?'კონტრაგენტი არჩეულია':'Контрагент выбран';}
function dealProposalLabel(){return lang==='ge'?'შეთავაზება':'Предложение';}

function renderCabDeals(available){
 var el = document.getElementById('myDealsList');
 if(!el) return;
 var cabDeals = document.getElementById('cabStatDeals');
 if(cabDeals) cabDeals.textContent = (_deals||[]).length;
 var total = (_deals||[]).reduce(function(s,d){ return s + (d.price||d.agreed_price||0); }, 0);
 var cabRev = document.getElementById('cabStatRevenue');
 if(cabRev) cabRev.textContent = '₾' + total.toLocaleString();
 if(typeof window!=='undefined'&&window.CaucasDeals?.render){window.CaucasDeals.render(_deals||[],available);return;}
 if(!_deals || !_deals.length){
 el.innerHTML = '<div class="cab-empty"><div class="cab-empty-icon">🤝</div><div class="cab-empty-title">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_deals||'Нет сделок') + '</div><div class="cab-empty-sub">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_deals_sub||'Примите отклик на груз чтобы создать сделку') + '</div></div>';
 return;
 }
 var _tr = TRANSLATIONS[lang]||TRANSLATIONS['ru'];
 var ST = {
 confirmed:{l:'✅ ' + (_tr.deal_confirmed||'Подтверждена'),cls:'accepted'},
 loading:{l:'🔄 ' + (_tr.deal_loading||'Загрузка'),cls:'pending'},
 in_transit:{l:'🚛 ' + (_tr.deal_in_transit||'В пути'),cls:'pending'},
 delivered:{l:'📍 ' + (_tr.deal_delivered||'Доставлено'),cls:'accepted'},
 completed:{l:'🏆 ' + (_tr.deal_completed||'Завершена'),cls:'accepted'},
 rated:{l:'⭐ ' + (_tr.deal_rated||'Оценено'),cls:'accepted'},
 canceled:{l:'❌ ' + (_tr.deal_cancelled||(lang==='ge'?'გაუქმებულია':'Отменена')),cls:'rejected'},
 cancelled:{l:'❌ ' + (_tr.deal_cancelled||(lang==='ge'?'გაუქმებულია':'Отменена')),cls:'rejected'},
 disputed:{l:'⚠️ ' + (_tr.deal_disputed||(lang==='ge'?'დავა':'Спор')),cls:'rejected'}
 };
 var tk = getToken ? getToken() : localStorage.getItem('ch_token');
 el.innerHTML = _deals.map(function(d){
 var pendingOrder=dealOrderPending(d);
 var st = pendingOrder&&d.status==='confirmed'?{l:dealCounterpartySelectedLabel(),cls:'pending'}:ST[d.status] || {l:d.status,cls:'pending'};
 var carrier = d.carrier_name || (d.carrier && d.carrier.name) || '';
 var shipper = d.shipper_name || (d.shipper && d.shipper.name) || '';
 return '<div class="cab-deal-card">'
 + '<div class="cab-deal-header">'
 + '<div><div class="cab-deal-num">' + esc(d.deal_number||'#'+d.id) + '</div>'
 + '<div class="cab-deal-route">' + esc(typeof translateCity==='function'?translateCity(d.load_from||'?'):d.load_from||'?') + ' → ' + esc(typeof translateCity==='function'?translateCity(d.load_to||'?'):d.load_to||'?') + '</div></div>'
 + '<div style="text-align:right"><div class="cab-deal-price">' + (pendingOrder?dealProposalLabel()+': ':'')+'₾' + (d.price||d.agreed_price||0).toLocaleString() + '</div>'
 + '<span class="cab-status-badge ' + st.cls + '">' + st.l + '</span></div>'
 + '</div>'
 + '<div class="cab-deal-meta">'
 + (d.load_kg ? '<span>⚖️ ' + d.load_kg.toLocaleString() + ' ' + (_tr.unit_kg||'кг') + '</span>' : '')
 + (carrier ? '<span>🚛 ' + publicUserName(carrier,d.carrier_id??d.carrier?.id) + '</span>' : '')
 + (shipper ? '<span>📦 ' + publicUserName(shipper,d.shipper_id??d.shipper?.id) + '</span>' : '')
 + renderDealCounterpartyContacts(d)
 + renderDealReviews(d)
 + '</div>'
 + '<div class="cab-deal-actions">'
 + (dealViewerRole(d)&&typeof platformChatButton==='function'?platformChatButton('deal_id',d.id):'')
 + (dealViewerRole(d)&&typeof window!=='undefined'&&window.CaucasLegal?window.CaucasLegal.orderButton(d.id,d.order_agreement):'')
 + (dealViewerRole(d) ? ((d.status==='completed'||d.status==='rated') ? '<button type="button" onclick="downloadDealAct(' + Number(d.id) + ',null,this)" class="cab-btn pdf" style="display:inline-block;padding:7px 14px;font-size:12px">📄 ' + (_tr.btn_download_act||'Скачать акт PDF') + '</button>' : '<span style="font-size:12px;color:#888">'+(lang==='ge'?'აქტი ხელმისაწვდომი იქნება ორივე მხარის დადასტურების შემდეგ':'Акт доступен после подтверждения обеих сторон')+'</span>') : '')
 + (!pendingOrder && (d.status === 'confirmed' || d.status === 'loading' || d.status === 'in_transit' || d.status === 'delivered') && dealViewerRole(d)
 ? (function(){
     // Определяем роль текущего пользователя в этой сделке
     var role = dealViewerRole(d);
     var iAmShipper = role === 'shipper';
     var iAmCarrier = role === 'carrier';
     // Уже подтвердил?
     var alreadyConfirmed = (iAmShipper && d.shipper_confirmed) || (iAmCarrier && d.carrier_confirmed);
     if(alreadyConfirmed){
       return '<div style="display:inline-flex;align-items:center;gap:6px;padding:7px 14px;background:#e8f8f0;border-radius:8px;font-size:12px;color:#2ecc71;font-weight:600">⏳ ' + (_tr.deal_waiting_confirm||'Ожидаем подтверждения второй стороны') + '</div>';
     }
     return d.id ? '<button onclick="confirmDelivery(' + d.id + ')" class="cab-btn primary" style="font-size:12px;padding:7px 14px">✅ ' + (_tr.btn_confirm_delivery||'Подтвердить доставку') + '</button>' : '';
   })()
 : '')
 + (dealCanRate(d)
 ? '<button onclick="rateDealPrompt(' + d.id + ',\'' + (d.act_number||d.id) + '\')" class="cab-btn" style="background:#f7b731;color:#1a1a2e;font-size:12px;padding:7px 14px;border:none;border-radius:8px;cursor:pointer;font-weight:700;margin-left:6px">⭐ ' + (_tr.btn_rate||'Оценить') + '</button>'
 : '')
 + ((d.viewer_has_rated || (d.status === 'rated' && !dealCanRate(d))) ? '<span style="font-size:12px;color:#2ecc71;font-weight:700;margin-left:6px">⭐ ' + (_tr.deal_rated||'Оценено') + '</span>' : '')
 + '</div>'
 + renderDealDocumentState(d)
 + '</div>';
 }).join('');
}
function showSection(name, el){
  if(typeof window!=='undefined')window.__marketplaceNavigationRevision=(window.__marketplaceNavigationRevision||0)+1;
  if(name!=='trucks'&&typeof _cancelTransportRender==='function') _cancelTransportRender();
  _userClickedTab = true;
  window._tabRestored = true; // fix P1: предотвращаем повторный вызов из api.js finally
  document.querySelectorAll('.section').forEach(s=>s.classList.remove('active'));
  const _secEl = document.getElementById('sec-'+name);
  if(_secEl) _secEl.classList.add('active');
  if(typeof window!=='undefined')window.CaucasMessages?.visibilityChanged?.();
  // fix P1: скрываем/показываем фильтры грузов — они вне .section, видны всегда
  var _filtersEl = document.querySelector('.filters');
  if(_filtersEl) _filtersEl.style.display = (name === 'trucks' || name === 'rates' || name === 'orders' || name === 'cabinet') ? 'none' : '';
  if(name==='deals') setTimeout(loadDeals, 50);
  if(name==='trucks') { setTimeout(syncTrucksFromServer, 50); if(typeof loadTransportOffers==='function') loadTransportOffers(); }
  if(name==='rates') {
    // Блок 4: реклама под таблицей ставок
    var _ratesAdSlot = document.getElementById('adSlotRates');
    if(_ratesAdSlot && !_ratesAdSlot._loaded) {
      _ratesAdSlot._loaded = true;
      _fetchAd('rates').then(function(ad) {
        if(ad) _ratesAdSlot.innerHTML = '<div style="position:relative">' + _adHtmlWide(ad) + '</div>';
      });
    }
  }
  const sectionId = 'sec-' + (name === 'cabinet' ? 'orders' : name);
  // Keep the same tab selected when rotating across the mobile breakpoint.
  document.querySelectorAll('.nav-tab').forEach(tab => {
    tab.classList.toggle('active', tab.getAttribute('aria-controls') === sectionId);
  });
  localStorage.setItem('ch_tab', name);
  document.querySelectorAll('.bnav .bitem').forEach((button, slot) => {
    const current = button.getAttribute('aria-controls') === sectionId;
    button.classList.toggle('active', current);
    if(current) {
      button.setAttribute('aria-current', 'page');
      button.parentElement.style.setProperty('--bnav-slot', slot);
    } else {
      button.removeAttribute('aria-current');
    }
  });
  if(name==='trucks') renderTrucks();
  if(name==='cabinet' || name==='orders'){
    // sec-orders содержит cabinetPanel — принудительно показываем
    var _secOrders = document.getElementById('sec-orders');
    if(_secOrders) _secOrders.classList.add('active');
    if(typeof showCabinet === 'function') showCabinet();
    else setTimeout(function(){ if(typeof showCabinet==='function') showCabinet(); }, 100);
  }
  if(typeof window!=='undefined')window.CaucasMarketplace?.sync?.();
}

// ── SCOPE ─────────────────────────────────────────────
function setScope(s, el){
  scope=s;
  document.querySelectorAll('.scope-tab').forEach(t=>{
    t.classList.remove('active');
    t.setAttribute?.('aria-pressed',String(t===el));
  });
  el.classList.add('active');
  const data=s==='local'?LOCAL:INTL;
  // statLoads updated by syncLoadsFromServer
  // statTrucks updated by syncLoadsFromServer
  // Показываем фильтр стран для международных
  const cf=document.getElementById('fCountry');
  if(cf) cf.style.display=s==='intl'?'block':'none';
  if(typeof updateFormForIntl==='function') updateFormForIntl();
  // Меняем placeholder полей откуда/куда
  const pfrom=document.getElementById('fFrom');
  const pto=document.getElementById('fTo');
  const _T = (typeof TRANSLATIONS !== 'undefined') ? (TRANSLATIONS[lang] || TRANSLATIONS['ru']) : {};
  if(pfrom) pfrom.placeholder = s==='intl'
    ? (_T.ph_country_from || '🌍 Страна отправки')
    : (_T.ph_from || '📍 Откуда');
  if(pto) pto.placeholder = s==='intl'
    ? (_T.ph_country_to || '🌍 Страна назначения')
    : (_T.ph_to || '🏁 Куда');
  // Очищаем поля при смене scope
  if(pfrom) pfrom.value='';
  if(pto) pto.value='';
  for(const input of [pfrom,pto]){
    if(input?.dataset){delete input.dataset.cityId;delete input.dataset.cityKey;delete input.dataset.cityLabel;}
  }
  selectedFrom=null; selectedTo=null;
  document.getElementById('mapWrap').classList.remove('open');
  renderLoads(data);
  syncLoadsFromServer(); // Reload after clearing the previous scope route.
  ['tFilterFrom','tFilterTo'].forEach(function(id){var input=document.getElementById(id);if(input){input.value='';if(input.dataset){delete input.dataset.cityId;delete input.dataset.cityKey;delete input.dataset.cityLabel;}}});
  var transportSection=document.getElementById('sec-trucks');
  if(transportSection&&transportSection.classList.contains('active')&&typeof filterAndLoadTransport==='function')filterAndLoadTransport();
  if(typeof window!=='undefined')window.CaucasMobileSearch?.scopeChanged();
}

// ── LANG / i18n ───────────────────────────────────────
const TRANSLATIONS = {
  ru: {
    role_intent_title: "Что вы хотите сделать?",
    role_intent_carrier: "Вы вошли как перевозчик. Найдите груз или разместите свою машину. Для перевозки собственного груза выберите обе роли в настройках.",
    role_intent_shipper: "Вы вошли как грузовладелец. Найдите транспорт или разместите груз. Чтобы предлагать перевозку, выберите обе роли в настройках.",
    role_find_load: "Найти груз",
    role_post_transport: "Разместить свой транспорт",
    role_need_shipper: "Мне нужно перевезти свой груз",
    role_find_transport: "Найти транспорт",
    role_post_load: "Разместить свой груз",
    role_need_carrier: "Я хочу перевозить грузы",
    role_both_save_hint: "Выберите «Обе роли», сохраните настройки и повторите нужное действие.",
    transport_req_description_label: "Что нужно перевезти?",
    transport_req_weight_label: "Вес перевозимого груза",
    transport_req_weight_hint: "2 тонны = 2000 кг",
    transport_req_message_label: "Сообщение перевозчику",
    weight_unit_kg: "кг",
    weight_unit_t: "т",
    transport_req_desc_required: "Опишите груз: от 1 до 2000 символов.",
    transport_req_weight_required: "Укажите вес груза больше нуля в выбранной единице.",
    transport_req_text_long: "Сообщение должно быть не длиннее 2000 символов.",
    public_new_carrier: "Новый перевозчик",
    public_reviews: "отзывов",
    load_empty_help: "По выбранным фильтрам пока нет грузов. Разместите груз или запросите помощь.",
    public_phone_text_hint: 'Телефоны в публичном тексте скрываются. Номер для связи укажите в профиле.',
    load_edit_load_error: 'Не удалось загрузить данные груза. Попробуйте ещё раз.',
    empty_post_request: "Оставить заявку на перевозку",
    empty_ask_help: "Помощь Мари",
    transport_expired: "Срок доступности истёк",
    transport_stale: "Доступность давно не подтверждалась",
    transport_unconfirmed: "Доступность не подтверждена",
    transport_confirmed: "Доступность подтверждена",
    transport_last_confirmed: "Подтверждено",
    transport_capacity_review: "Параметры транспорта требуют проверки",
    rates_unavailable: "Проверенных данных о ставках и объёмах пока нет. Запросите предложения по своему маршруту.",
    sub_created: 'Подписка создана',
    sub_deleted: 'Подписка удалена',
    err_create_sub: 'Не удалось создать подписку',
    offer_removed: 'Снято с публикации',
    offer_removed_sub: 'Предложение транспорта снято с публикации',
    truck_gazel: 'Фургон',
    truck_ref: 'Рефрижератор',
    truck_open: 'Бортовой',
    truck_container: 'Контейнер',
    pay_board: 'Бортовой',
    pay_barter: 'Бартер',
    loading_map: '⏳ Карта загружается...',
    map_building: '⏳ Строим маршрут...',
    loading_generic: '⏳ Загрузка...',
    nav_exchange: 'Биржа',
    nav_orders: 'Мои заказы',
    nav_transport: 'Транспорт',
    nav_rates: 'Ставки',
    nav_deals: 'Мои сделки',
    hero_title: 'Биржа грузов',
    hero_sub: 'Кавказа',
    hero_desc: 'Грузы по Грузии и СНГ — быстро и надёжно',
    btn_post: 'Разместить груз',
    btn_find: 'Найти машину',
    btn_find_load: 'Найти груз',
    load_search_found: 'Найдено:',
    load_search_reset: 'Сбросить фильтры',
    load_search_empty: 'Грузов не найдено',
    tab_local: 'Локальные',
    header_local: 'По Грузии',
    header_code: 'RU', header_language: 'Язык', header_profile: 'Мой профиль',
    header_notifications: 'Уведомления', header_read: 'Прочитать все',
    header_continue: 'Выберите, как продолжить', header_close: 'Закрыть',
    tab_intl: 'Международные',
    btn_respond: 'Предложить перевозку',
    btn_login: 'Войти',
    btn_register: 'Регистрация',
    btn_place: 'Разместить',
    btn_filters: 'Фильтры',
    btn_search: 'Найти',
    lbl_from: 'Откуда',
    lbl_to: 'Куда',
    lbl_weight: 'Вес (кг)',
    lbl_trucktype: 'Тип кузова',
    lbl_price: 'Стоимость',
    lbl_desc: 'Описание груза',
    lbl_urgent: 'Срочно',
    status_confirmed: 'Подтверждено',
    status_loading: 'Загрузка',
    status_in_transit: 'В пути',
    status_delivered: 'Доставлено',
    status_completed: 'Завершено',
    status_rated: '⭐ Оценено',
    deal_confirmed: 'Подтверждена',
    deal_loading: 'Загрузка',
    deal_in_transit: 'В пути',
    deal_delivered: 'Доставлено',
    deal_completed: 'Завершена',
    deal_rated: 'Оценено',
    deal_cancelled: 'Отменена',
    btn_download_act: 'Скачать акт PDF',
    btn_confirm_delivery: 'Подтвердить доставку',
    opt_date: '📅 Дата',
    opt_today: 'Сегодня',
    opt_tomorrow: 'Завтра',
    opt_week: 'На неделе',
    opt_trucktype: '🚛 Кузов',
    opt_tonnage: '⚖️ Тоннаж',
    opt_price: '💰 Стоимость',
    ph_from: '📍 Откуда',
    ph_to: '🏁 Куда',
    ph_country_from: '🌍 Страна отправки',
    ph_country_to: '🌍 Страна назначения',
    badge_urgent: 'СРОЧНО',
    badge_new: 'НОВЫЙ',
    badge_intl: 'МЕЖД.',
    unit_kg: 'кг',
    cargo_label: 'Груз',
    label_sum: 'Сумма',
    sig_shipper: 'Отправитель',
    sig_carrier: 'Перевозчик',
    card_respond: 'Откликнуться',
    list_route:'Маршрут', list_price:'Цена', list_cargo:'Груз и кузов', list_vehicle:'Транспорт',
    list_loading:'Загрузка', list_available:'Доступность', list_unrated:'Без отзывов',
    list_sort:'Сортировка', list_recent:'Сначала новые', list_low:'Сначала дешевле', list_high:'Сначала дороже',
    card_register_to_respond: '🔒 Зарегистрируйтесь',
    card_sent: '✅ Отправлено',
    warn_already_responded: '⚠️ Вы уже откликались на этот груз',
    warn_own_load: '⚠️ Нельзя откликнуться на собственный груз',
    warn_network: '⚠️ Ошибка сети. Проверьте интернет-соединение и попробуйте ещё раз.',
    warn_login: '⚠️ Войдите в аккаунт',
    deal_created_msg: '✅ Сделка создана',
    deal_contacts_hint: 'Контакты перевозчика — в разделе «Сделки».',
    deal_created_notif: '✅ Сделка',
    bnav_loads: 'Грузы',
    bnav_trucks: 'Транспорт',
    bnav_rates: 'Ставки',
    bnav_cabinet: 'Кабинет',
    bnav_post: 'Груз',
    nav_loads: '📦 Грузы',
    nav_rates2: '📊 Ставки',
    nav_cabinet: '📋 Кабинет',
    stat_loads: 'грузов',
    stat_trucks: 'публикаций транспорта за 24ч',
    stat_companies: 'профилей',
    stat_users: 'пользователей',
    stat_online: 'онлайн',
    type_tent: 'Тент',
    type_ref: 'Рефриж.',
    type_bort: 'Борт',
    type_termos: 'Термос',
    type_gazel: 'Фургон',
    type_container: 'Контейнер',
    type_auto: 'Автовоз',
    type_other: 'Другой',
    type_dump: 'Самосвал',
    type_evacuator: 'Эвакуатор',
    type_cistern: 'Цистерна',
    type_grain: 'Зерновоз',
    type_reftent: 'Рефтент',
    type_megatent: 'Мегатент',
    transport_load_err: 'Не удалось загрузить транспорт',
    transport_load_err_sub: 'Проверьте интернет и попробуйте снова',
    btn_retry: 'Повторить',
    modal_from: 'Откуда',
    modal_to: 'Куда',
    modal_date: 'Дата загрузки',
    modal_weight: 'Вес',
    modal_truck: 'Кузов',
    modal_pay: 'Оплата',
    fcount_suffix: 'грузов',
    stat_deals: 'сделок',
    stat_turnover: 'оборот',
    th_route: 'ОТКУДА → КУДА',
    th_weight: 'ВЕС',
    th_truck: 'КУЗОВ',
    th_price: 'ЦЕНА',
    th_date: 'ДАТА ЗАГРУЗКИ',
    th_truck_route: 'МАШИНА / МАРШРУТ',
    th_company: 'КОМПАНИЯ',
    th_tonnage: 'ТОННАЖ',
    th_date2: 'ДАТА',
    th_route2: 'МАРШРУТ',
    th_tent_rate: 'ТЕНТ $/км',
    th_ref_rate: 'РЕФРИЖ $/км',
    th_trend: 'ТРЕНД',
    th_volume: 'ОБЪЁМ/НЕД',
    pay_cash: 'Наличные сразу',
    pay_cashless3: 'Безнал 3 дня',
    pay_cashless7: 'Безнал 7 дней',
    pay_prepay: '50% предоплата',
    unit_trips: 'рейсов',
    verified: 'Верифицирован',
    empty_loads: 'Грузов не найдено',
    empty_responses: 'Нет активных откликов',
    empty_trucks: 'Нет машин. Добавьте первую!',
    empty_myloads: 'Нет размещённых грузов',
    empty_deals: 'Нет сделок',
    empty_deals_sub: 'Примите отклик на груз чтобы создать сделку',
    login_for_deals: 'Войдите чтобы увидеть сделки',
    rates_subtitle: 'Ставки публикуются только с источником и датой обновления',
    map_choose_route: 'Выберите маршрут',
    pop_routes: '🗺️ Популярные маршруты',
    loading_loads: '⏳ Загружаем грузы...',
    btn_add_truck: '+ Добавить машину',
    btn_add_truck2: '🚛 Добавить машину',
    btn_post_truck: '📤 Разместить машину',
    online_indicator: '● Онлайн 24/7',
    trips_suffix: 'рейсов',
    empty_orders: 'Нет активных заказов',
    empty_orders_sub: 'Откликайтесь на грузы — они появятся здесь',
    cab_my_loads: '📦 Мои грузы',
    cab_my_responses: '🚛 Мои отклики',
    transport_req_out_title: 'Мои отклики на транспортные предложения',
    badge_my_load: '📦 Мой груз',
    no_responses_yet: 'Откликов пока нет',
    empty_myloads_sub: 'Разместите груз и перевозчики сразу увидят его',
    btn_post_load: '+ Разместить груз',
    btn_post_new: '+ Разместить новый груз',
    btn_respond_load: 'Предложить перевозку',
    role_carrier: 'Перевозчик', role_shipper: 'Грузовладелец', role_both: 'Перевозчик и грузовладелец',
    role_shipper: 'Грузовладелец',
    role_both: 'Оба',
    btn_rate: '⭐ Оценить',
    btn_rated: '⭐ Оценено',
    btn_pdf: '📄 Акт PDF',
    status_confirmed: 'Подтверждено',
    status_loading: 'Загрузка',
    status_in_transit: 'В пути',
    status_delivered: 'Доставлено',
    status_completed: 'Завершено',
    status_rated: 'Оценено',
    reg_who: 'Что вам нужно?',
    reg_intent_driver: 'У меня машина — ищу груз',
    reg_intent_driver_sub: 'Перевозчик: компания или ИП',
    reg_intent_shipper: 'У меня груз — нужна машина',
    reg_intent_shipper_sub: 'Отправка груза, переезд или перевозка автомобиля',
    reg_shipper_choose: 'Кто отправляет груз?',
    nav_market_loads: '📦 Грузы для перевозки',
    nav_market_transport: '🚛 Транспорт для груза',
    transport_details: 'Подробнее',
    reg_shipper_company: 'Грузовладелец — компания / ИП',
    reg_shipper_private: 'Грузовладелец — частное лицо',
    login_title: 'Войти в аккаунт',
    btn_register2: 'Зарегистрироваться',
    already_account: 'Уже есть аккаунт?',
    auth_change_title:'Сменить пароль',auth_old_password:'Текущий пароль',auth_new_password:'Новый пароль',auth_repeat_password:'Повторите новый пароль',
    auth_change_submit:'Сменить пароль и войти заново',auth_recovery_notice:'Запрос принят. Если письма нет, проверьте папку «Спам» и повторите запрос позже.',auth_resend:'Отправить код повторно',auth_password_changed:'Пароль изменён!',auth_password_placeholder:'Минимум 8 символов',auth_seconds:'с',
    auth_request_code: 'Получить код',
    phone_change_title: '📱 Смена номера телефона',
    phone_new_hint: 'Новый номер (+995...)',
    phone_request_code: 'Отправить код на почту',
    phone_code_hint: 'Введите код из письма для подтверждения номера.',
    phone_code_input: 'Код из 6 цифр',
    phone_code_confirm: 'Подтвердить',
    tg_unknown: 'Не удалось проверить связь с Telegram. Откройте настройки позже.',
    forgot_pwd: 'Забыли пароль?',
    btn_back: '← Назад',
    btn_back_login: '← Назад ко входу',
    login_new_pwd: 'Войдите с новым паролем',
    forgot_hint: 'Для восстановления пароля нужен код из письма.',
    code_label: 'Код подтверждения (6 цифр)',
    pwd_reset_title: '🔑 Сброс пароля',
    reg_company_label: 'Название компании / ФИО ИП',
    reg_name_label: 'Имя / Название компании',
    reg_city_label: 'Город / регион работы',
    ph_reg_name: 'ООО ГрузТранс или Иванов И.И.',
    ph_reg_phone: '+995 555 ___',
    ph_reg_email: 'your@email.com',
    ph_reg_inn: '123456789',
    ph_reg_city: 'Тбилиси',
    ph_reg_pass: 'Минимум 8 символов',
    reg_truck_type: 'Тип транспорта',
    reg_capacity_t: 'Грузоподъёмность (т)',
    reg_capacity_kg: 'Грузоподъёмность (кг)',
    reg_inn_ge: 'ИНН / ID код Грузия',
    reg_inn: 'ИНН / ID код',
    reg_org_form2: 'Форма организации',
    lbl_pay_type: 'Тип оплаты',
    btn_create_account: 'Создать аккаунт',
    reg_sub_carrier: 'Компания или ИП — ищу грузы',
    reg_sub_carrier2: 'Частный перевозчик',
    reg_private: 'Частное лицо',
    reg_choose_type: 'Выберите хотя бы один тип',
    reg_choose_all: '(выбери все свои)',
    post_hint: 'Заполните данные — перевозчики увидят ваш груз сразу',
    post_date_hint: 'Если груз гибкий — укажите диапазон',
    post_when: 'Когда готова',
    post_weight_label: 'Вес (кг)',
    post_date_label: 'Дата загрузки',
    date_from_label: 'Дата с',
    date_to_label: 'Дата по',
    pick_period: 'Выберите период',
    post_data_title: '📋 Данные груза:',
    post_addr_from: '📍 Точный адрес отправки',
    post_addr_to: '🏁 Точный адрес доставки',
    post_country_from: '🌍 Страна отправки',
    post_country_to: '🌍 Страна доставки',
    cab_my_orders: '📋 Мои заказы',
    cab_responses: '🚛 Отклики',
    cab_deals: '🤝 Сделки',
    cab_analytics: '📊 Моя аналитика',
    cab_settings: '⚙️ Настройки аккаунта',
    cab_notifications: '🔔 Уведомления',
    cab_pricing: '💳 Условия доступа',
    free_access: 'Сейчас доступ к CaucasHub бесплатный',
    free_info: '📊 Как работает платформа →',
    free_listing_title: 'Объявления и отклики',
    free_listing: 'Размещайте грузы и транспорт, откликайтесь на объявления и общайтесь в чате бесплатно.',
    free_routes_title: 'Уведомления по маршрутам',
    free_routes: 'Подпишитесь в кабинете на нужный маршрут. Уведомления о новых грузах и машинах бесплатны.',
    free_payment_title: 'Оплата перевозки',
    free_payment: 'Заказчик согласует цену с перевозчиком и платит ему напрямую. CaucasHub не принимает оплату за перевозку.',
    free_back: 'Вернуться к регистрации',
    free_route_limit: 'Достигнут предел подписок на маршруты. Удалите ненужную подписку и попробуйте снова.',
    free_action_limit: 'Действие временно недоступно. Попробуйте позже или обратитесь в поддержку.',
    ad_label: 'Реклама',
    details_link: 'Подробнее →',
    rules_title: '📋 Правила использования',
    rules_updated: 'Информационная редакция: декабрь 2026',
    rules_close: 'Понятно',
    rules_h1: '1. Общие положения',
    rules_h2: '2. Ответственность платформы',
    rules_h3: '3. Обязанности грузовладельца',
    rules_h4: '4. Обязанности перевозчика',
    rules_h5: '5. Запрещённые грузы',
    rules_h6: '6. Разрешение споров',
    rules_h7: '7. Конфиденциальность',
    rules_h8: '8. Изменение правил',
    rules_p1: 'CaucasHub.ge — информационная платформа для поиска грузов и перевозчиков. Условия конкретной перевозки согласуются между заказчиком и перевозчиком. Принятие правил платформы отдельно от согласования заказа и не подтверждает выполнение перевозки.',
    rules_p2: 'Каждая сторона отвечает за собственные действия и обязательства. Платформа отвечает за свою работу в объёме, предусмотренном применимым законодательством. Размещение предложения пользователя само по себе не означает гарантию платформы. Эти правила не исключают обязательные права пользователей и потребителей или ответственность, которую закон не позволяет ограничить.',
    rules_p3_1: 'Предоставлять достоверную информацию о грузе (вес, габариты, характер)',
    rules_p3_2: 'Своевременно оплачивать услуги перевозчика согласно договорённости',
    rules_p3_3: 'Обеспечить надлежащую упаковку груза',
    rules_p3_4: 'Не размещать заведомо ложные объявления',
    rules_p4_1: 'Иметь документы и разрешения, необходимые для соответствующего вида перевозки',
    rules_p4_2: 'Принимать груз только при наличии надлежащих документов',
    rules_p4_3: 'Соблюдать сроки доставки и условия договора',
    rules_p4_4: 'Немедленно уведомлять грузовладельца о форс-мажоре',
    rules_p5: 'Запрещено размещать: наркотики, оружие, взрывчатые вещества, незадекларированные товары, а также любые грузы, перевозка которых нарушает законодательство Грузии или страны назначения.',
    rules_p6: 'Стороны могут обсуждать разногласия напрямую и сообщать поддержке о нарушениях на платформе. Обращение в поддержку не ограничивает право обратиться в компетентный орган или суд. Платформа рассматривает сообщения о нарушениях в пределах своей роли и не заменяет суд или государственный орган.',
    rules_p7: 'Публичный профиль не содержит контактов и реквизитов для актов. Выданные акты с реквизитами доступны только участникам соответствующей сделки и сохраняются после изменения или удаления профиля.',
    delete_retention_hint: 'Удаление необратимо. Активные грузы будут отменены. Профиль будет обезличен; выданные акты с реквизитами сохранятся у участников сделок.',
    delete_retention_history: 'Профиль будет обезличен. Выданные акты с реквизитами останутся в истории у участников сделок',
    rules_p8: 'Изменения условий предназначены для будущих действий. О существенных изменениях пользователям сообщается до их применения; отдельное явное подтверждение запрашивается, когда оно необходимо. Новая редакция не переписывает уже сохранённые условия заказа и подтверждения сторон.',
    rules_contact: 'По вопросам: caucashub.ge · @caucashub_bot',
    footer_slogan: 'Биржа грузов и транспорта',
    footer_rules: '📋 Правила и ответственность',
    reg_agree: 'Регистрируясь, я соглашаюсь с',
    reg_agree_link: 'правилами использования',
    reg_agree_required: 'Необходимо согласиться с правилами использования',
    cab_logout: '🚪 Выйти',
    cab_settings_sub: 'Управление профилем и уведомлениями',
    cab_rs_hint: 'Данные о сделках для налоговой Грузии',
    cab_rs_format: 'Формат совместим с rs.ge · Грузия',
    cab_export: 'Экспорт для rs.ge',
    cab_report: '📊 Отчёт',
    cab_payments: '🧾 История',
    cab_subscriptions: '🔔 Подписки',
    cab_transport_offers: '🚛 Мой транспорт',
    cab_transport_requests_in: '📥 Запросы',
    cab_transport_requests_out: '📤 На транспорт',
    cab_transport_subs: '🔔 Подп. транспорт',
    cab_my_transport: '🚛 Мой транспорт',
    cab_transport_req_in: '📥 Запросы',
    cab_transport_req_out: '📤 На транспорт',
    transport_offer_new_title: '🚛 Предложение транспорта',
    transport_offer_subtitle: 'Укажите маршрут и характеристики машины',
    transport_offer_posted: '✅ Предложение размещено!',
    transport_filter_from: 'Откуда',
    transport_filter_to: 'Куда',
    transport_filter_type: 'Любой кузов',
    transport_btn_find: '🔍 Найти',
    transport_btn_offer: '+ Предложить транспорт',
    err_transport_save: 'Не удалось сохранить предложение транспорта',
    err_transport_request: 'Не удалось отправить запрос',
    err_load_route: 'Укажите маршрут груза',
    err_load_weight: 'Укажите вес от 1 до 50 000 кг',
    err_load_save: 'Не удалось сохранить груз',
    err_load_duplicate_payload: 'Груз уже сохранён с другими данными. Проверьте «Мои грузы».',
    err_response_save: 'Не удалось отправить отклик. Попробуйте ещё раз.',
    transport_confirm_availability: 'Уточнить доступность',
    transport_count_suffix: 'машин',
    transport_empty_title: 'Предложений нет',
    transport_empty_sub: 'По выбранному маршруту пока нет транспорта. Оставьте заявку на перевозку или запросите помощь.',
    transport_interested: "Мне нужно перевезти груз",
    transport_capacity: 'Грузопод.',
    my_transport_title: 'Мои предложения транспорта',
    my_transport_add: '+ Добавить',
    my_transport_empty: 'Предложений нет',
    my_transport_empty_sub: 'Разместите предложение транспорта',
    transport_status_active: '🟢 Активен',
    transport_status_taken: '🔵 Занят',
    transport_status_completed: '✅ Завершён',
    transport_status_canceled: '⛔ Отменён',
    transport_btn_remove: 'Отменить',
    transport_req_in_title: 'Запросы от грузовладельцев',
    transport_req_empty: 'Запросов нет',
    transport_req_empty_sub: 'Когда грузовладелец откликнется — запрос появится здесь',
    transport_req_offer_label: 'На предложение:',
    transport_req_status_pending: '⏳ Ожидание',
    transport_req_status_accepted: '✅ Принят',
    transport_req_status_rejected: '❌ Отклонён',
    transport_req_status_canceled: '⛔ Отменён',
    transport_req_btn_accept: '✓ Принять',
    transport_req_accept_sending: 'Принимаем…',
    transport_req_accept_success: '✅ Сделка создана. Откройте «Сделки».',
    transport_req_accept_error: 'Не удалось принять запрос. Попробуйте ещё раз.',
    transport_req_accept_auth: 'Сессия истекла. Войдите в аккаунт ещё раз.',
    transport_req_accept_forbidden: 'Этот запрос недоступен вашему аккаунту.',
    transport_req_accept_missing: 'Запрос не найден. Обновите список.',
    transport_req_accept_conflict: 'Запрос уже обработан или транспорт недоступен. Обновите список.',
    transport_req_accept_rate: 'Слишком много попыток. Попробуйте позже.',
    transport_req_accept_uncertain: 'Не удалось подтвердить результат. Проверьте «Сделки» перед повторной попыткой.',
    transport_req_accept_network: 'Связь прервалась. Проверьте «Сделки» перед повторной попыткой.',
    transport_req_offer_unavailable: 'Предложение занято или недоступно. Принять этот запрос нельзя.',
    transport_req_btn_reject: '✕ Отклонить',
    transport_req_cargo: 'Груз:',
    transport_req_weight: 'Вес:',
    transport_req_weight_ph: '5000',
    transport_req_cargo_ph: "Мебель или автомобиль для перевозки эвакуатором",
    transport_req_msg_ph: "Когда и откуда нужно забрать груз?",
    transport_req_out_title: 'Мои отклики на предложения транспорта',
    transport_req_out_empty: 'Откликов нет',
    transport_req_out_empty_sub: 'Перейдите в раздел «Транспорт»',
    transport_req_accepted_hint: '✅ Перевозчик принял — проверьте «Сделки»',
    transport_req_btn_cancel: 'Отменить',
    transport_req_btn_send: "📤 Отправить заявку перевозчику",
    transport_req_err_network: 'Ошибка сети',
    transport_req_modal_title: "📦 Заявка на перевозку груза",
    transport_req_modal_sub: "Укажите груз, который нужно перевезти. Автомобиль для перевозки тоже может быть грузом.",
    transport_sub_title: '➕ Подписка на транспорт',
    transport_sub_from_ph: 'Тбилиси',
    transport_sub_to_ph: 'Батуми',
    transport_sub_btn: '🔔 Подписаться',
    transport_sub_empty: 'Подписок на транспорт нет',
    transport_sub_empty_sub: 'Подпишитесь на маршрут — получайте уведомления',
    transport_sub_active: '● Активна',
    transport_sub_inactive: '● Отключена',
    transport_sub_tg: 'TG:',
    transport_sub_email: 'Email:',
    post_transport_title: '🚛 Предложение транспорта',
    post_transport_edit_title: '✏️ Редактировать транспорт',
    post_transport_save: '💾 Сохранить изменения',
    post_transport_saved: '✅ Изменения сохранены',
    transport_edit_unavailable: 'Предложение недоступно для редактирования. Обновите список.',
    transport_edit_load_error: 'Не удалось загрузить предложение. Попробуйте ещё раз.',
    transport_edit_unchanged: 'Измените нужные поля перед сохранением.',
    transport_edit_clear_price: 'Чтобы убрать указанную цену, введите 0.',
    transport_edit_select_location: 'Выберите новый адрес из подсказок или на карте.',
    transport_date_error: 'Проверьте даты: конец периода должен быть позже начала.',
    transport_duplicate: 'Такое предложение транспорта уже есть. Откройте его, чтобы изменить данные.',
    transport_duplicate_open: 'Открыть предложение',
    transport_bump: '↑ Поднять',
    transport_bump_pending: 'Поднимаем…',
    transport_bump_success: 'Предложение поднято.',
    transport_bump_error: 'Не удалось подтвердить поднятие. Повторите попытку.',
    transport_bump_auth: 'Поднятие недоступно. Проверьте вход в аккаунт.',
    transport_bump_unavailable: 'Поднятие недоступно для этого предложения. Обновите список.',
    transport_include_expired: 'Показать также объявления с истёкшим сроком',
    transport_bump_expired: 'Измените даты, если машина свободна в другой день.',
    transport_today: 'Подтвердить на сегодня',
    transport_recheck: 'Подтвердить доступность',
    transport_rechecked: 'Доступность подтверждена. Даты сохранены.',
    transport_needs_check: 'Подтвердите, если машина ещё свободна',
    transport_count_one: 'машина',
    transport_count_few: 'машины',
    transport_today_pending: 'Подтверждаем…',
    transport_today_success: 'Машина доступна до конца дня по Тбилиси.',
    transport_today_error: 'Не удалось подтвердить доступность. Обновите список и проверьте объявление.',
    transport_today_duplicate: 'На сегодня уже есть такое объявление.',
    transport_today_invalid: 'Проверьте маршрут, кузов и грузоподъёмность в редакторе.',
    transport_today_role: 'Для подтверждения выберите роль перевозчика в профиле.',
    transport_today_legal: 'Примите актуальные условия платформы в кабинете.',
    transport_bump_demo: 'Демо-предложение нельзя поднять.',
    transport_bump_next: 'Снова можно поднять: ',
    post_transport_sub: 'Укажите маршрут и характеристики машины',
    post_transport_lbl_from: 'Откуда',
    post_transport_lbl_to: 'Куда',
    post_transport_lbl_type: 'Тип кузова',
    post_transport_lbl_capacity: 'Грузоподъёмность (кг)',
    post_transport_lbl_date_from: 'Дата от',
    post_transport_lbl_date_to: 'Дата до (необяз.)',
    post_transport_lbl_price: 'Цена (₾, необяз.)',
    post_transport_lbl_notes: 'Примечание (необяз.)',
    post_transport_lbl_urgent: '⚡ Срочно',
    post_transport_ph_price: '800',
    post_transport_ph_notes: 'Готов к загрузке сразу',
    post_transport_btn: '📤 Разместить',
    tr_weight_exceeded: 'Вес превышает грузоподъёмность машины',
    filter_period: '📆 Период...',
    filter_ton_0_1: 'До 1 т', filter_ton_1_5: '1–5 т', filter_ton_5_10: '5–10 т', filter_ton_10_20: '10–20 т', filter_ton_20: '20+ т',
    filter_price_0_300: 'До ₾300', filter_price_300_700: '₾300–700', filter_price_700_1500: '₾700–1500', filter_price_1500: '₾1500+',
    btn_delete_account: '⚠️ Удалить аккаунт', btn_delete_account2: '🗑️ Удалить аккаунт',
    role_hint_private: 'Разовая отправка, без ИП',
    transport_offer_btn_remove: 'Снять',
    filter_up_to: 'до ', unit_t: ' т',
    deal_completed: 'Сделка завершена!', deal_completed_sub: 'Акт выполненных работ доступен для скачивания',
    deal_confirmed: 'Подтверждено', deal_confirmed_sub: 'Ожидаем подтверждения второй стороны',
    deal_waiting_confirm: 'Ожидаем подтверждения второй стороны',
    err_confirm_delivery: 'Ошибка подтверждения доставки',
    post_transport_err_route: 'Укажите маршрут',
    post_transport_err_capacity: 'Укажите грузоподъёмность (мин. 100 кг)',
    post_transport_err_date: 'Укажите дату',
    post_transport_err_network: 'Ошибка сети',
    lbl_responses: 'Отклики',
    no_responses: 'Откликов нет',
    no_responses_yet: 'Откликов пока нет',
    resp_accepted: 'Принят',
    resp_pending: 'В ожидании',
    resp_rejected: 'Отклонён',
    btn_delete: 'Удалить',
    btn_edit_short: 'Ред.',
    unit_respond_short: 'откл.',
    this_month: 'В этом месяце',
    earned_march: 'Заработано (март)',
    analytics_note: 'Полная аналитика будет доступна после первых реальных сделок на платформе',
    analytics_sub: 'Статистика аккаунта',
    analytics_trips_total: 'Рейсов всего',
    analytics_rating: 'Рейтинг',
    footer_support: 'Поддержка',
    footer_advertise: '📢 Реклама на сайте',
    advertise_title: 'Реклама на CaucasHub.ge',
    advertise_subtitle: 'Ваша реклама — грузовладельцам и перевозчикам Кавказа',
    advertise_audience: '👥 Кто видит вашу рекламу',
    advertise_formats: '📋 Форматы размещения',
    advertise_contact: 'Как разместить рекламу',
    advertise_tg_btn: '📱 Написать в Telegram @caucashub_bot',
    advertise_price_month: '/мес',
    adv_order_btn: 'Заказать',
    adv_email_btn: '✉️ caucashub.ge@gmail.com',
    adv_includes_title: '✅ Что входит в размещение',
    adv_aud_carrier: 'Перевозчики — ищут грузы для машин',
    adv_aud_shipper: 'Грузовладельцы — отправляют товары',
    adv_aud_companies: '74+ компании на платформе',
    adv_aud_routes: 'Грузия, Армения, Азербайджан, РФ, Турция',
    adv_fmt_feed_title: 'Лента грузов',
    adv_fmt_feed_desc: 'Вставка каждые 6 строк — каждый посетитель видит баннер',
    adv_fmt_rates_title: 'Таблица ставок',
    adv_fmt_rates_desc: 'Под таблицей рыночных цен — самая активная аудитория',
    adv_fmt_modal_title: 'Карточка груза',
    adv_fmt_modal_desc: 'Внутри модала груза — перевозчик рассматривает конкретный заказ',
    adv_inc_1: 'Размещение баннера на выбранном месте',
    adv_inc_2: 'Трекинг показов и кликов — отчёт раз в месяц',
    adv_inc_3: 'Ротация с другими рекламодателями',
    adv_inc_4: 'Поддержка RU и GE языков',
    adv_inc_5: 'Минимальный срок — 1 месяц',
    adv_step_1: 'Напишите нам — укажите формат и сроки',
    adv_step_2: 'Пришлите материалы — логотип, заголовок, ссылку',
    adv_step_3: 'Разместим баннер в течение 1 рабочего дня',
    adv_step_4: 'Получайте клиентов с CaucasHub.ge',
    adv_materials_title: '📎 Что прислать для размещения',
    adv_mat_logo_label: 'Логотип',
    adv_mat_logo_val: 'PNG или SVG · мин. 100×100 px · прозрачный или белый фон',
    adv_mat_banner_label: 'Баннер',
    adv_mat_banner_val: 'JPG/PNG · 728×90 px · необязательно, сделаем сами',
    adv_mat_title_label: 'Заголовок',
    adv_mat_title_val: 'до 7 слов · пример: "Таможенный брокер №1 в Грузии"',
    adv_mat_desc_label: 'Описание',
    adv_mat_desc_val: '1 строка · до 60 символов · пример: "Растаможка за 1 день"',
    adv_mat_cta_label: 'Текст кнопки',
    adv_mat_cta_val: 'до 4 слов · пример: "Узнать цену →"',
    adv_mat_link_label: 'Ссылка',
    adv_mat_link_val: 'URL вашего сайта или страницы для перехода',
    truck_carrier_data: '🚛 Данные перевозчика',
    company_requisites: '📋 Реквизиты компании',
    tg_label: 'Telegram (для уведомлений)',
    btn_save: '💾 Сохранить',
    msg_registered: '✅ Аккаунт создан! Добро пожаловать!',
    msg_logged_in: '✅ Вход выполнен успешно!',
    msg_load_posted: '✅ Груз размещён! Перевозчики уже видят ваше объявление.',
    msg_respond_sent: '✅ Заявка отправлена! Заказчик получит уведомление.',
    msg_truck_added: '✅ Машина добавлена в список!',
    login_for_orders: 'Войдите в аккаунт чтобы видеть свои заказы',
    login_for_cab: 'Войдите чтобы видеть свои грузы, отклики и сделки',
    no_notifs: 'Уведомлений нет',
    sub_loads_find: 'Грузы находят тебя сами',
    notif_my_routes: 'Грузы и транспорт по моим подпискам',
    notif_rate_changes: 'Изменение ставок (пока недоступно)',
    loading_text: 'Загрузка...',
    added: 'Добавлен',
    added_today: 'Добавлен сегодня',
    unit_respond: 'отклик',
    default_desc: 'Груз без описания',
    ph_your_price: 'Ваша цена (необязат.)',
    respond_hint: '📞 После принятия отклика грузовладелец свяжется с вами',
    respond_login_hint: 'Войдите, чтобы откликнуться на груз',
    btn_show_route: '🗺️ Показать маршрут на карте',
    map_hide: '🗺️ Скрыть карту',
    respond_sent: '✅ Заявка отправлена',
    btn_cancel: '✕ Отменить',
    opt_any_body: 'Любой кузов',
    btn_find_transport: '🔍 Найти транспорт',
    btn_offer_transport: '+ Предложить транспорт',
    th_route_transport: 'МАРШРУТ',
    th_carrier: 'ПЕРЕВОЗЧИК',
    th_capacity: 'ВМЕСТИМОСТЬ',
    th_body: 'КУЗОВ',
    th_date_short: 'ДАТА',
    transport_loading: '⏳ Загружаем предложения...',
    transport_timeout: 'Запрос занял слишком долго',
    unit_capacity: 'вмест.',
    cabinet_title: 'Личный кабинет',
    auth_tab_register: 'Регистрация',
    no_account_q: 'Нет аккаунта?',
    lbl_email: 'EMAIL',
    lbl_password: 'ПАРОЛЬ',
    lbl_password_lc: 'Пароль',
    sub_new_title: '➕ Новая подписка',
    lbl_trucktype_opt: 'Тип кузова (опц.)',
    lbl_maxweight_opt: 'Макс. вес (т, опц.)',
    opt_any: 'Любой',
    opt_choose: '— выберите —',
    sub_btn_subscribe: '🔔 Подписаться',
    sub_empty_title: 'Нет подписок',
    sub_empty_sub: 'Подпишитесь на маршрут — получите уведомление когда появится новый груз',
    btn_disable: 'Отключить',
    btn_enable: 'Включить',
    btn_cancel_req: 'Отменить заявку',
    confirm_cancel: 'Отменить заявку?',
    sub_status_active: 'Активна',
    sub_status_inactive: 'Отключена',
    sub_notify_label: 'Уведомления',
    sub_notify_none: 'нет',
    confirm_delete_sub: 'Удалить подписку?',
    err_fill_cities: 'Заполните города Откуда и Куда',
    err_network: 'Ошибка сети',
    btn_edit: '✏️ Редактировать',
    lbl_rate_modal: 'Ставка',
    lbl_distance: 'По дороге',
    pay_cash_short: 'Наличные',
    pay_cashless: 'Безнал',
    modal_post_title: 'Разместить груз',
    modal_edit_title: '✏️ Редактировать груз',
    lbl_weight_form: 'Вес (кг)',
    lbl_trucktype_form: 'Тип кузова',
    lbl_load_date: 'Дата загрузки',
    lbl_rate_form: 'Ставка (₾)', lbl_rate_intl: 'Ставка ($)',
    lbl_cargo_desc: 'Описание груза',
    lbl_pay_type: 'Тип оплаты',
    lbl_urgent_check: 'Срочный груз',
    ph_addr_from: 'Введите адрес, склад, район...',
    ph_addr_to: 'Введите адрес, склад, район...',
    ph_cargo_desc: 'Стройматериалы, паллеты, документы готовы...',
    date_separator: 'по',
    btn_cancel_form: 'Отмена',
    btn_post_submit: '📦 Разместить груз',
    hint_flexible_date: 'Если груз гибкий — укажите диапазон',
    truck_tent: 'Тент', truck_ref_full: 'Рефрижератор',
    truck_reftent: 'Рефтент', truck_megatent: 'Мегатент',
    truck_bort_full: 'Бортовой', truck_termos_full: 'Термос',
    truck_gazel_full: 'Фургон (до 3.5т)', truck_container_full: 'Контейнер',
    truck_auto_full: 'Автовоз', truck_evac: 'Эвакуатор',
    truck_cistern: 'Цистерна', truck_grain: 'Зерновоз',
    truck_dump: 'Самосвал', truck_other_full: 'Другой',
    role_carrier: 'Перевозчик', role_shipper: 'Грузовладелец', role_both: 'Перевозчик и грузовладелец', role_shipper_co: 'Грузовладелец — компания / ИП',
    role_shipper_person: 'Грузовладелец — частное лицо',
    role_carrier_sub: 'Компания или ИП — ищу грузы',
    role_person_sub: 'Разовые отправки, без ИП',
    role_shipper_co_sub: 'Регулярные отправки, договор',
    lbl_company_name: 'Имя / Название компании', lbl_name: 'Имя',
    lbl_city: 'Город / регион работы',
    lbl_capacity: 'Грузоподъёмность (т)', lbl_capacity_kg: 'Грузоподъёмность (кг)',
    lbl_inn: 'ИНН / ID код', lbl_inn_ge: 'ИНН / ID код Грузия',
    btn_register_submit: 'Зарегистрироваться', btn_login_submit: 'Войти в аккаунт',
    lbl_logging: 'Входим...',
    lbl_creating: 'Создаём...',
    err_wrong_code: 'Неверный код',
    lbl_company_name: 'Название компании / ФИО ИП',
    lbl_person_name: 'Ваше имя',
    btn_delete_confirm: 'Подтвердить удаление',
    link_forgot: 'Забыли пароль?',
    hint_forgot_email: 'Для восстановления пароля нужен код из письма.',
    lbl_code: 'Код подтверждения (6 цифр)', hint_new_pass: 'Войдите с новым паролем',
    btn_login_short: 'Войти', carrier_promo: 'Грузы находят тебя сами',
    trucks_free: 'машин свободно',
    btn_contact: 'Связаться',
    btn_more: 'Подробнее →',
    any_direction: 'Любое направление',
    any_short: 'Любое',
    // динамические строки (кнопки в процессе)
    lbl_sending: 'Отправляем...',
    btn_respond_back: 'Предложить перевозку',
    btn_connecting: 'Подключить',
    err_enter_email: 'Введите email',
    err_enter_code: 'Введите 6-значный код',
    err_password_min: 'Пароль минимум 6 символов',
    err_password_match: 'Пароли не совпадают',
    lbl_changing: 'Меняем...',
    btn_change_pass: 'Сменить пароль',
    btn_change_phone: '✏️ Изменить',
    lbl_phone: 'Телефон',
    lbl_you: 'Вы:',
    role_carrier_opt: '🚛 Перевозчик',
    role_shipper_opt: '📦 Грузовладелец',
    role_both_opt: '🔄 Перевозчик и грузовладелец',
    tg_connected: 'Telegram подключён',
    tg_connected_sub: 'Выберите нужные уведомления в настройках.',
    btn_tg_disconnect: 'Отключить',
    notif_new_responses: 'Новые отклики на груз и запросы на транспорт',
    notif_my_status: 'Статус заявок и сделок',
    btn_push_enable: 'Настройки касаются почты и Telegram. Уведомления в кабинете сохраняются. Push пока недоступен.',
    btn_push_disable: '🔕 Отключить уведомления',
    lbl_get_code: 'Получить код',
    err_connection: 'Ошибка соединения',
    lbl_enter_open: 'Откройте доступ',
  },
  ge: {
    role_intent_title: "რისი გაკეთება გსურთ?",
    role_intent_carrier: "ანგარიშში შესული ხართ როგორც გადამზიდველი. იპოვეთ ტვირთი ან განათავსეთ თქვენი ტრანსპორტი. საკუთარი ტვირთის გადასაზიდად პარამეტრებში აირჩიეთ ორივე როლი.",
    role_intent_shipper: "ანგარიშში შესული ხართ როგორც ტვირთმფლობელი. იპოვეთ ტრანსპორტი ან განათავსეთ ტვირთი. გადაზიდვის შესათავაზებლად პარამეტრებში აირჩიეთ ორივე როლი.",
    role_find_load: "ტვირთის მოძებნა",
    role_post_transport: "ჩემი ტრანსპორტის განთავსება",
    role_need_shipper: "ჩემი ტვირთის გადაზიდვა მჭირდება",
    role_find_transport: "ტრანსპორტის მოძებნა",
    role_post_load: "ჩემი ტვირთის განთავსება",
    role_need_carrier: "ტვირთების გადაზიდვა მსურს",
    role_both_save_hint: "აირჩიეთ „ორივე როლი“, შეინახეთ პარამეტრები და გაიმეორეთ სასურველი მოქმედება.",
    transport_req_description_label: "რა არის გადასაზიდი?",
    transport_req_weight_label: "გადასაზიდი ტვირთის წონა",
    transport_req_weight_hint: "2 ტონა = 2000 კგ",
    transport_req_message_label: "შეტყობინება გადამზიდველს",
    weight_unit_kg: "კგ",
    weight_unit_t: "ტ",
    transport_req_desc_required: "აღწერეთ ტვირთი: 1-დან 2000 სიმბოლომდე.",
    transport_req_weight_required: "მიუთითეთ ნულზე მეტი წონა არჩეულ ერთეულში.",
    transport_req_text_long: "შეტყობინება არ უნდა აღემატებოდეს 2000 სიმბოლოს.",
    public_new_carrier: "ახალი გადამზიდველი",
    public_reviews: "შეფასება",
    load_empty_help: "არჩეული ფილტრებით ტვირთები ჯერ არ არის. განათავსეთ ტვირთი ან ითხოვეთ დახმარება.",
    public_phone_text_hint: 'საჯარო ტექსტში ტელეფონის ნომრები იმალება. საკონტაქტო ნომერი პროფილში მიუთითეთ.',
    load_edit_load_error: 'ტვირთის მონაცემების ჩატვირთვა ვერ მოხერხდა. სცადეთ ხელახლა.',
    empty_post_request: "გადაზიდვის განაცხადის დატოვება",
    empty_ask_help: "მარის დახმარება",
    transport_expired: "ხელმისაწვდომობის ვადა ამოიწურა",
    transport_stale: "ხელმისაწვდომობა დიდი ხანია არ დადასტურებულა",
    transport_unconfirmed: "ხელმისაწვდომობა არ არის დადასტურებული",
    transport_confirmed: "ხელმისაწვდომობა დადასტურებულია",
    transport_last_confirmed: "დადასტურებულია",
    transport_capacity_review: "ტრანსპორტის პარამეტრები შესამოწმებელია",
    rates_unavailable: "ტარიფებისა და მოცულობების გადამოწმებული მონაცემები ჯერ არ არის. მოითხოვეთ შეთავაზებები თქვენს მარშრუტზე.",
    nav_exchange: 'ბირჟა',
    nav_orders: 'ჩემი შეკვეთები',
    nav_transport: 'ტრანსპორტი',
    nav_rates: 'ტარიფები',
    nav_deals: 'ჩემი გარიგებები',
    hero_title: 'სატვირთო ბირჟა',
    hero_sub: 'კავკასიის',
    hero_desc: 'ტვირთები საქართველოს მასშტაბით — სწრაფად და საიმედოდ',
    btn_post: 'ტვირთის განთავსება',
    btn_find: 'მანქანის პოვნა',
    btn_find_load: 'ტვირთის მოძებნა',
    load_search_found: 'ნაპოვნია:',
    load_search_reset: 'ფილტრების გასუფთავება',
    load_search_empty: 'ტვირთები ვერ მოიძებნა',
    tab_local: 'ადგილობრივი',
    header_local: 'საქართველოში',
    header_code: 'GE', header_language: 'ენა', header_profile: 'ჩემი პროფილი',
    header_notifications: 'შეტყობინებები', header_read: 'ყველას წაკითხულად მონიშვნა',
    header_continue: 'აირჩიეთ, როგორ გააგრძელოთ', header_close: 'დახურვა',
    tab_intl: 'საერთაშორისო',
    btn_respond: 'გადაზიდვის შეთავაზება',
    btn_login: 'შესვლა',
    btn_register: 'რეგისტრაცია',
    btn_place: 'განთავსება',
    btn_filters: 'ფილტრები',
    btn_search: 'ძებნა',
    lbl_from: 'საიდან',
    lbl_to: 'სად',
    lbl_weight: 'წონა (კგ)',
    lbl_trucktype: 'კუზოვის ტიპი',
    lbl_price: 'ღირებულება',
    lbl_desc: 'ტვირთის აღწერა',
    lbl_urgent: 'სასწრაფო',
    status_confirmed: 'დადასტურებული',
    status_loading: 'დატვირთვა',
    status_in_transit: 'გზაში',
    status_delivered: 'მიტანილია',
    status_completed: 'დასრულებული',
    opt_date: '📅 თარიღი',
    opt_today: 'დღეს',
    opt_tomorrow: 'ხვალ',
    opt_week: 'კვირაში',
    opt_trucktype: '🚛 კუზოვი',
    opt_tonnage: '⚖️ ტონაჟი',
    opt_price: '💰 ღირებულება',
    ph_from: '📍 საიდან',
    ph_to: '🏁 სად',
    ph_country_from: '🌍 გაგზავნის ქვეყანა',
    ph_country_to: '🌍 მიღების ქვეყანა',
    badge_urgent: 'სასწრაფო',
    badge_new: 'ახალი',
    badge_intl: 'საერთ.',
    unit_kg: 'კგ',
    cargo_label: 'ტვირთი',
    label_sum: 'თანხა',
    sig_shipper: 'გამგზავნი',
    sig_carrier: 'გადამზიდველი',
    card_respond: 'გამოხმაურება',
    list_route:'მარშრუტი', list_price:'ფასი', list_cargo:'ტვირთი და ძარა', list_vehicle:'ტრანსპორტი',
    list_loading:'ჩატვირთვა', list_available:'ხელმისაწვდომობა', list_unrated:'შეფასებების გარეშე',
    list_sort:'დალაგება', list_recent:'ჯერ ახალი', list_low:'ჯერ იაფი', list_high:'ჯერ ძვირი',
    card_register_to_respond: '🔒 დარეგისტრირდით',
    card_sent: '✅ გაგზავნილია',
    warn_already_responded: '⚠️ ამ ტვირთზე უკვე გამოეხმაურეთ',
    warn_own_load: '⚠️ საკუთარ ტვირთზე გამოხმაურება შეუძლებელია',
    warn_network: '⚠️ ქსელის შეცდომა. შეამოწმეთ ინტერნეტი და სცადეთ ხელახლა.',
    warn_login: '⚠️ გაიარეთ ავტორიზაცია',
    deal_created_msg: '✅ გარიგება შეიქმნა',
    deal_contacts_hint: 'გადამზიდველის კონტაქტი — «გარიგებები» განყოფილებაში.',
    deal_created_notif: '✅ გარიგება',
    bnav_loads: 'ტვირთები',
    bnav_trucks: 'ტრანსპორტი',
    bnav_rates: 'ტარიფები',
    bnav_cabinet: 'კაბინეტი',
    bnav_post: 'ტვირთი',
    nav_loads: '📦 ტვირთები',
    nav_rates2: '📊 ტარიფები',
    nav_cabinet: '📋 კაბინეტი',
    stat_loads: 'ტვირთი',
    stat_trucks: 'ტრანსპორტის განცხადება 24სთ-ში',
    stat_companies: 'პროფილი',
    stat_users: 'მომხმარებელი',
    stat_online: 'ონლაინ',
    type_tent: 'ტენტი',
    type_ref: 'რეფრიჟ.',
    type_bort: 'ბორტი',
    type_termos: 'თერმოსი',
    type_gazel: 'ფურგონი',
    type_container: 'კონტეინერი',
    type_auto: 'ავტოვოზი',
    type_other: 'სხვა',
    type_dump: 'თვითმცლელი',
    type_evacuator: 'ევაკუატორი',
    type_cistern: 'ცისტერნა',
    type_grain: 'მარცვლეულის',
    type_reftent: 'რეფ-ტენტი',
    type_megatent: 'მეგა-ტენტი',
    transport_load_err: 'ტრანსპორტის ჩატვირთვა ვერ მოხერხდა',
    transport_load_err_sub: 'შეამოწმეთ ინტერნეტი და სცადეთ ისევ',
    btn_retry: 'სცადეთ ისევ',
    modal_from: 'საიდან',
    modal_to: 'სად',
    modal_date: 'ჩატვირთვის თარიღი',
    modal_weight: 'წონა',
    modal_truck: 'კუზოვი',
    modal_pay: 'გადახდა',
    fcount_suffix: 'ტვირთი',
    stat_deals: 'გარიგება',
    stat_turnover: 'ბრუნვა',
    th_route: 'საიდან → სად',
    th_weight: 'წონა',
    th_truck: 'კუზოვი',
    th_price: 'ფასი',
    th_date: 'ჩატვირთვის თარიღი',
    th_truck_route: 'მანქანა / მარშრუტი',
    th_company: 'კომპანია',
    th_tonnage: 'ტონაჟი',
    th_date2: 'თარიღი',
    th_route2: 'მარშრუტი',
    th_tent_rate: 'ტენტი $/კმ',
    th_ref_rate: 'რეფრიჟ. $/კმ',
    th_trend: 'ტენდენცია',
    th_volume: 'მოცულობა/კვ',
    pay_cash: 'ნაღდი ანგარიშსწორება',
    pay_cashless3: 'უნაღდო 3 დღე',
    pay_cashless7: 'უნაღდო 7 დღე',
    pay_prepay: '50% წინასწარი გადახდა',
    unit_trips: 'გზა',
    verified: 'ვერიფიცირებული',
    empty_loads: 'ტვირთი ვერ მოიძებნა',
    empty_responses: 'გამოხმაურებები არ არის',
    empty_trucks: 'მანქანები არ არის. დაამატეთ პირველი!',
    empty_myloads: 'განთავსებული ტვირთი არ არის',
    empty_deals: 'გარიგებები არ არის',
    sub_empty_title: 'გამოწერები არ არის',
    sub_created: 'გამოწერა შეიქმნა',
    sub_deleted: 'გამოწერა წაიშალა',
    err_create_sub: 'გამოწერის შექმნის შეცდომა',
    offer_removed: 'მოხსნილია',
    offer_removed_sub: 'ტრანსპორტის შეთავაზება მოხსნილია',
    cab_my_transport: '🚛 ჩემი ტრანსპორტი',
    cab_transport_req_in: '📥 მოთხოვნებები',
    cab_transport_req_out: '📤 ტრანსპორტზე',
    cab_transport_subs: '🔔 გამოწ. ტრ.',
    loading_loads: '⏳ ტვირთები იტვირთება...',
    truck_tent: 'ტენტი',
    truck_gazel: 'ფურგონი',
    truck_ref: 'რეფრიჟერატორი',
    truck_open: 'ღია',
    truck_container: 'კონტეინერი',
    empty_deals_sub: 'მიიღეთ გამოხმაურება ტვირთზე გარიგების შესაქმნელად',
    login_for_deals: 'შედით გარიგებების სანახავად',
    rates_subtitle: 'ტარიფები ქვეყნდება წყაროსა და განახლების თარიღით',
    map_choose_route: 'აირჩიეთ მარშრუტი',
    pop_routes: '🗺️ პოპულარული მარშრუტები',
    loading_loads: '⏳ იტვირთება...',
    btn_add_truck: '+ მანქანის დამატება',
    btn_add_truck2: '🚛 მანქანის დამატება',
    btn_post_truck: '📤 მანქანის განთავსება',
    online_indicator: '● ონლაინ 24/7',
    trips_suffix: 'გზა',
    empty_orders: 'შეკვეთები არ არის',
    empty_orders_sub: 'გამოხმაურება — ტვირთები აქ გამოჩნდება',
    empty_myloads_sub: 'განათავსეთ ტვირთი და გადამზიდველები დაუყოვნებლივ დაინახავენ',
    btn_post_load: '+ ტვირთის განთავსება',
    btn_post_new: '+ ახალი ტვირთის განთავსება',
    btn_respond_load: 'გადაზიდვის შეთავაზება',
    role_carrier: 'გადამზიდველი', role_shipper: 'ტვირთის მფლობელი', role_both: 'გადამზიდველი და ტვირთის მფლობელი',
    role_shipper: 'ტვირთის მფლობელი',
    role_both: 'ორივე',
    btn_rate: '⭐ შეფასება',
    btn_rated: '⭐ შეფასებულია',
    btn_pdf: '📄 აქტი PDF',
    status_confirmed: 'დადასტურებული',
    status_loading: 'დატვირთვა',
    status_in_transit: 'გზაში',
    status_delivered: 'მიტანილია',
    status_completed: 'დასრულებული',
    status_rated: 'შეფასებულია',
    deal_confirmed: 'დადასტურებულია',
    btn_edit_short: 'შეცვლა',
    btn_delete: 'წაშლა',
    lbl_responses: 'გამოხმაურებები',
    no_responses: 'გამ. არ არის',
    no_responses_yet: 'გამოხმაურება ჯერ არ არის',
    cab_my_loads: '📦 ჩემი ტვირთები',
    cab_my_responses: '🚛 ჩემი გამოხმაურებები',
    badge_my_load: '📦 ჩემი ტვირთი',
    unit_respond_short: 'გამ.',
    resp_accepted: 'მიღებულია',
    resp_rejected: 'უარყოფილია',
    resp_pending: 'მოლოდინში',
    deal_loading: 'იტვირთება',
    deal_in_transit: 'გზაშია',
    deal_delivered: 'მიტანილია',
    deal_completed: 'დასრულებულია',
    deal_rated: 'შეფასებულია',
    deal_cancelled: 'გაუქმებულია',
    btn_download_act: 'PDF აქტის გადმოწერა',
    btn_confirm_delivery: 'მიტანის დადასტურება',
    reg_who: 'რა გჭირდებათ?',
    reg_intent_driver: 'მანქანა მყავს — ტვირთს ვეძებ',
    reg_intent_driver_sub: 'გადამზიდავი: კომპანია ან ინდ. მეწარმე',
    reg_intent_shipper: 'ტვირთი მაქვს — მანქანა მჭირდება',
    reg_intent_shipper_sub: 'ტვირთის გაგზავნა, საცხოვრებლის შეცვლა ან ავტომობილის გადაზიდვა',
    reg_shipper_choose: 'ვინ აგზავნის ტვირთს?',
    nav_market_loads: '📦 ტვირთები გადასაზიდად',
    nav_market_transport: '🚛 ტრანსპორტი ტვირთისთვის',
    transport_details: 'დეტალები',
    reg_shipper_company: 'ტვირთის მფლობელი — კომპ./ინდ.მ.',
    reg_shipper_private: 'ტვირთის მფლობელი — კერძო პირი',
    login_title: 'ანგარიშში შესვლა',
    btn_register2: 'რეგისტრაცია',
    already_account: 'უკვე გაქვთ ანგარიში?',
    auth_change_title:'პაროლის შეცვლა',auth_old_password:'მიმდინარე პაროლი',auth_new_password:'ახალი პაროლი',auth_repeat_password:'გაიმეორეთ ახალი პაროლი',
    auth_change_submit:'პაროლის შეცვლა და ხელახლა შესვლა',auth_recovery_notice:'მოთხოვნა მიღებულია. თუ წერილი არ მიგიღიათ, შეამოწმეთ სპამის საქაღალდე და მოგვიანებით სცადეთ ხელახლა.',auth_resend:'კოდის ხელახლა გაგზავნა',auth_password_changed:'პაროლი შეიცვალა!',auth_password_placeholder:'მინიმუმ 8 სიმბოლო',auth_seconds:'წმ',
    auth_request_code: 'კოდის მოთხოვნა',
    phone_change_title: '📱 ტელეფონის ნომრის შეცვლა',
    phone_new_hint: 'ახალი ნომერი (+995...)',
    phone_request_code: 'კოდის ელფოსტაზე გაგზავნა',
    phone_code_hint: 'ნომრის დასადასტურებლად შეიყვანეთ ელფოსტით მიღებული კოდი.',
    phone_code_input: '6-ნიშნა კოდი',
    phone_code_confirm: 'დადასტურება',
    tg_unknown: 'Telegram-თან კავშირის შემოწმება ვერ მოხერხდა. მოგვიანებით ხელახლა გახსენით პარამეტრები.',
    forgot_pwd: 'დაგავიწყდათ პაროლი?',
    btn_back: '← უკან',
    btn_back_login: '← შესვლასთან დაბრუნება',
    login_new_pwd: 'შედით ახალი პაროლით',
    forgot_hint: 'პაროლის აღსადგენად საჭიროა ელფოსტით მიღებული კოდი.',
    code_label: 'დამადასტურებელი კოდი (6 ციფრი)',
    pwd_reset_title: '🔑 პაროლის აღდგენა',
    reg_company_label: 'კომპანიის სახელი / სახელი',
    reg_name_label: 'სახელი / კომპანიის სახელი',
    reg_city_label: 'ქალაქი / სამუშაო რეგიონი',
    ph_reg_name: 'შპს ტრანსი ან ივანოვი ი.ი.',
    ph_reg_phone: '+995 555 ___',
    ph_reg_email: 'your@email.com',
    ph_reg_inn: '123456789',
    ph_reg_city: 'თბილისი',
    ph_reg_pass: 'მინიმუმ 8 სიმბოლო',
    reg_truck_type: 'სატრანსპორტო სახეობა',
    reg_capacity_t: 'ტვირთამწეობა (ტ)',
    reg_capacity_kg: 'ტვირთამწეობა (კგ)',
    reg_inn_ge: 'სხ / ID კოდი',
    reg_inn: 'სხ / ID კოდი',
    reg_org_form2: 'ორგანიზაციის ფორმა',
    lbl_pay_type: 'გადახდის ტიპი',
    btn_create_account: 'ანგარიშის შექმნა',
    reg_sub_carrier: 'კომპანია ან ინდ.მ. — ვეძებ ტვირთებს',
    reg_sub_carrier2: 'კერძო გადამზიდველი',
    reg_private: 'კერძო პირი',
    reg_choose_type: 'აირჩიეთ მინიმუმ ერთი ტიპი',
    reg_choose_all: '(ყველა თქვენი)',
    post_hint: 'შეავსეთ მონაცემები — გადამზიდველები დაუყოვნებლივ დაინახავენ',
    post_date_hint: 'თუ თარიღი მოქნილია — მიუთითეთ დიაპაზონი',
    post_when: 'როდის არის მზად',
    post_weight_label: 'წონა (კგ)',
    post_date_label: 'ჩატვირთვის თარიღი',
    date_from_label: 'თარიღი-დან',
    date_to_label: 'თარიღი-მდე',
    pick_period: 'აირჩიეთ პერიოდი',
    post_data_title: '📋 ტვირთის მონაცემები:',
    post_addr_from: '📍 ზუსტი მისამართი (გაგზავნა)',
    post_addr_to: '🏁 ზუსტი მისამართი (მიტანა)',
    post_country_from: '🌍 გაგზავნის ქვეყანა',
    post_country_to: '🌍 მიტანის ქვეყანა',
    cab_my_orders: '📋 ჩემი შეკვეთები',
    cab_responses: '🚛 გამოხმაურებები',
    cab_deals: '🤝 გარიგებები',
    cab_analytics: '📊 ჩემი ანალიტიკა',
    cab_settings: '⚙️ ანგარიშის პარამეტრები',
    cab_notifications: '🔔 შეტყობინებები',
    cab_pricing: '💳 წვდომის პირობები',
    free_access: 'CaucasHub-ზე წვდომა ამჟამად უფასოა',
    free_info: '📊 როგორ მუშაობს პლატფორმა →',
    free_listing_title: 'განცხადებები და გამოხმაურებები',
    free_listing: 'განათავსეთ ტვირთისა და ტრანსპორტის განცხადებები, გამოეხმაურეთ შეთავაზებებს და ისარგებლეთ ჩატით უფასოდ.',
    free_routes_title: 'შეტყობინებები მარშრუტებზე',
    free_routes: 'პირად გვერდზე გამოიწერეთ სასურველი მარშრუტი. ახალი ტვირთისა და ტრანსპორტის შესახებ შეტყობინებები უფასოა.',
    free_payment_title: 'გადაზიდვის საფასური',
    free_payment: 'დამკვეთი ფასს გადამზიდავთან ათანხმებს და მას პირდაპირ უხდის. CaucasHub გადაზიდვის საფასურს არ იღებს.',
    free_back: 'რეგისტრაციაზე დაბრუნება',
    free_route_limit: 'მარშრუტების გამოწერების მაქსიმალურ რაოდენობას მიაღწიეთ. წაშალეთ არასაჭირო გამოწერა და სცადეთ ხელახლა.',
    free_action_limit: 'მოქმედება დროებით მიუწვდომელია. სცადეთ მოგვიანებით ან დაუკავშირდით მხარდაჭერის გუნდს.',
    ad_label: 'რეკლამა',
    details_link: 'დეტალურად →',
    rules_title: '📋 გამოყენების წესები',
    rules_updated: 'საინფორმაციო რედაქცია: დეკემბერი 2026',
    rules_close: 'გასაგებია',
    rules_h1: '1. ზოგადი დებულებები',
    rules_h2: '2. პლატფორმის პასუხისმგებლობა',
    rules_h3: '3. დამქირავებლის ვალდებულებები',
    rules_h4: '4. გადამზიდის ვალდებულებები',
    rules_h5: '5. აკრძალული ტვირთი',
    rules_h6: '6. დავების გადაწყვეტა',
    rules_h7: '7. კონფიდენციალობა',
    rules_h8: '8. წესების ცვლილება',
    rules_p1: 'CaucasHub.ge არის ტვირთებისა და გადამზიდავების საძიებო საინფორმაციო პლატფორმა. კონკრეტული გადაზიდვის პირობებს დამკვეთი და გადამზიდავი ათანხმებენ. პლატფორმის წესების მიღება შეკვეთის შეთანხმებისგან ცალკე მოქმედებაა და არ ადასტურებს გადაზიდვის შესრულებას.',
    rules_p2: 'თითოეული მხარე პასუხისმგებელია საკუთარ მოქმედებებსა და ვალდებულებებზე. პლატფორმა საკუთარ საქმიანობაზე პასუხს აგებს მოქმედი კანონმდებლობით განსაზღვრულ ფარგლებში. მომხმარებლის შეთავაზების განთავსება თავისთავად პლატფორმის გარანტიას არ ნიშნავს. ეს წესები არ გამორიცხავს მომხმარებელთა სავალდებულო უფლებებს ან პასუხისმგებლობას, რომლის შეზღუდვაც კანონით დაუშვებელია.',
    rules_p3_1: 'ტვირთის შესახებ სარწმუნო ინფორმაციის მიწოდება (წონა, გაბარიტები, ხასიათი)',
    rules_p3_2: 'გადამზიდველის მომსახურების დროული გადახდა შეთანხმების შესაბამისად',
    rules_p3_3: 'ტვირთის სათანადო შეფუთვის უზრუნველყოფა',
    rules_p3_4: 'შეგნებულად მცდარი განცხადებების განთავსების აკრძალვა',
    rules_p4_1: 'გქონდეთ შესაბამისი გადაზიდვისთვის საჭირო დოკუმენტები და ნებართვები',
    rules_p4_2: 'ტვირთის მიღება მხოლოდ სათანადო დოკუმენტების არსებობის შემთხვევაში',
    rules_p4_3: 'მიწოდების ვადების და ხელშეკრულების პირობების დაცვა',
    rules_p4_4: 'ტვირთის მფლობელის დაუყოვნებელი შეტყობინება ფორს-მაჟორის შემთხვევაში',
    rules_p5: 'აკრძალულია განთავსება: ნარკოტიკები, იარაღი, ფეთქებადი ნივთიერებები, გაუფორმებელი საქონელი, ასევე ნებისმიერი ტვირთი, რომლის გადაზიდვა არღვევს საქართველოს ან დანიშნულების ქვეყნის კანონმდებლობას.',
    rules_p6: 'მხარეებს შეუძლიათ უთანხმოების პირდაპირ განხილვა და პლატფორმაზე დარღვევის შესახებ მხარდაჭერისთვის შეტყობინება. მხარდაჭერისთვის მიმართვა არ ზღუდავს კომპეტენტური ორგანოსთვის ან სასამართლოსთვის მიმართვის უფლებას. პლატფორმა დარღვევის შეტყობინებებს საკუთარი როლის ფარგლებში განიხილავს და არ ცვლის სასამართლოს ან სახელმწიფო ორგანოს.',
    rules_p7: 'საჯარო პროფილში არ ჩანს კონტაქტები ან აქტისთვის საჭირო რეკვიზიტები. გაცემული აქტები რეკვიზიტებით ხელმისაწვდომია მხოლოდ შესაბამისი გარიგების მონაწილეებისთვის და პროფილის შეცვლის ან წაშლის შემდეგაც ინახება.',
    delete_retention_hint: 'წაშლა შეუქცევადია. აქტიური ტვირთები გაუქმდება. პროფილი ანონიმური გახდება; გაცემული აქტები რეკვიზიტებით გარიგების მონაწილეებს შეუნარჩუნდებათ.',
    delete_retention_history: 'პროფილი ანონიმური გახდება. უკვე გაცემული აქტები რეკვიზიტებით გარიგების მონაწილეების ისტორიაში დარჩება',
    rules_p8: 'პირობების ცვლილებები მომავალ მოქმედებებს ეხება. მნიშვნელოვანი ცვლილებების შესახებ მომხმარებელს ეცნობება მათ გამოყენებამდე; საჭიროების შემთხვევაში მოითხოვება ცალკე მკაფიო დადასტურება. ახალი რედაქცია არ ცვლის უკვე შენახულ შეკვეთის პირობებსა და მხარეთა დადასტურებებს.',
    rules_contact: 'კითხვებისთვის: caucashub.ge · @caucashub_bot',
    footer_slogan: 'ტვირთებისა და ტრანსპორტის ბირჟა',
    footer_rules: '📋 წესები და პასუხისმგებლობა',
    reg_agree: 'რეგისტრაციით ვეთანხმები',
    reg_agree_link: 'გამოყენების წესებს',
    reg_agree_required: 'საჭიროა გამოყენების წესებზე თანხმობა',
    cab_logout: '🚪 გასვლა',
    cab_settings_sub: 'პროფილის მართვა',
    cab_rs_hint: 'გარიგებების მონაცემები rs.ge-სთვის',
    cab_rs_format: 'ფორმატი თავსებადია rs.ge-სთან · საქართველო',
    cab_export: 'ექსპორტი rs.ge-სთვის',
    cab_report: '📊 ანგარიში',
    cab_payments: '🧾 ისტორია',
    cab_subscriptions: '🔔 გამოწერები',
    this_month: 'ამ თვეში',
    earned_march: 'გამომუშავებული (მარ)',
    analytics_note: 'სრული ანალიტიკა ხელმისაწვდომი იქნება პლატფორმაზე პირველი რეალური გარიგებების შემდეგ',
    analytics_sub: 'ანგარიშის სტატისტიკა',
    analytics_trips_total: 'სულ რეისი',
    analytics_rating: 'რეიტინგი',
    footer_support: 'მხარდაჭერა',
    footer_advertise: '📢 რეკლამა საიტზე',
    advertise_title: 'რეკლამა CaucasHub.ge-ზე',
    advertise_subtitle: 'თქვენი რეკლამა — გადამზიდებს და გრუზის მფლობელებს კავკასიაში',
    advertise_audience: '👥 ვინ ხედავს თქვენს რეკლამას',
    advertise_formats: '📋 განთავსების ფორმატები',
    advertise_contact: 'როგორ განათავსოთ რეკლამა',
    advertise_tg_btn: '📱 Telegram-ში წერა @caucashub_bot',
    advertise_price_month: '/თვეში',
    adv_order_btn: 'შეკვეთა',
    adv_email_btn: '✉️ caucashub.ge@gmail.com',
    adv_includes_title: '✅ რა შედის განთავსებაში',
    adv_aud_carrier: 'გადამზიდები — ეძებენ გრუზს',
    adv_aud_shipper: 'გრუზის მფლობელები — აგზავნიან საქონელს',
    adv_aud_companies: '74+ კომპანია პლატფორმაზე',
    adv_aud_routes: 'საქართველო, სომხეთი, აზერბაიჯანი, რუსეთი, თურქეთი',
    adv_fmt_feed_title: 'გრუზების ლენტა',
    adv_fmt_feed_desc: 'ჩასმა ყოველ 6 სტრიქონში — ყველა ვიზიტორი ხედავს',
    adv_fmt_rates_title: 'ტარიფების ცხრილი',
    adv_fmt_rates_desc: 'ბაზრის ფასების ცხრილის ქვეშ — ყველაზე აქტიური აუდიტორია',
    adv_fmt_modal_title: 'გრუზის ბარათი',
    adv_fmt_modal_desc: 'გრუზის მოდალის შიგნით — გადამზიდი განიხილავს კონკრეტულ შეკვეთას',
    adv_inc_1: 'ბანერის განთავსება არჩეულ ადგილზე',
    adv_inc_2: 'ჩვენებებისა და კლიკების ტრეკინგი — ანგარიში თვეში ერთხელ',
    adv_inc_3: 'როტაცია სხვა რეკლამის განმთავსებლებთან',
    adv_inc_4: 'RU და GE ენების მხარდაჭერა',
    adv_inc_5: 'მინიმალური ვადა — 1 თვე',
    adv_step_1: 'მოგვწერეთ — მიუთითეთ ფორმატი და ვადები',
    adv_step_2: 'გამოგვიგზავნეთ მასალები — ლოგო, სათაური, ბმული',
    adv_step_3: 'ბანერს განვათავსებთ 1 სამუშაო დღეში',
    adv_step_4: 'მიიღეთ კლიენტები CaucasHub.ge-დან',
    adv_materials_title: '📎 რა მასალები გამოგვიგზავნოთ',
    adv_mat_logo_label: 'ლოგო',
    adv_mat_logo_val: 'PNG ან SVG · მინ. 100×100 px · გამჭვირვალე ან თეთრი ფონი',
    adv_mat_banner_label: 'ბანერი',
    adv_mat_banner_val: 'JPG/PNG · 728×90 px · სურვილისამებრ, გავაკეთებთ სახვით',
    adv_mat_title_label: 'სათაური',
    adv_mat_title_val: '7 სიტყვამდე',
    adv_mat_desc_label: 'აღწერა',
    adv_mat_desc_val: '1 სტრიქონი · 60 სიმბოლომდე',
    adv_mat_cta_label: 'ღილაკის ტექსტი',
    adv_mat_cta_val: '4 სიტყვამდე · მაგ: "ფასის გაგება →"',
    adv_mat_link_label: 'ბმული',
    adv_mat_link_val: 'თქვენი საიტის URL',
    truck_carrier_data: '🚛 გადამზიდველის მონაცემები',
    company_requisites: '📋 კომპანიის რეკვიზიტები',
    tg_label: 'Telegram (შეტყობინებებისთვის)',
    btn_change_phone: '✏️ შეცვლა',
    lbl_phone: 'ტელეფონი',
    lbl_you: 'თქვენ:',
    role_carrier_opt: '🚛 გადამზიდი',
    role_shipper_opt: '📦 ტვირთის მფლობელი',
    role_both_opt: '🔄 ორივე',
    tg_connected: 'Telegram დაკავშირებულია',
    tg_connected_sub: 'პარამეტრებში აირჩიეთ სასურველი შეტყობინებები.',
    btn_tg_disconnect: 'გათიშვა',
    notif_new_responses: 'ახალი გამოხმაურებები ტვირთზე და მოთხოვნები ტრანსპორტზე',
    notif_my_status: 'განაცხადებისა და გარიგებების სტატუსი',
    btn_push_enable: 'პარამეტრები ეხება ელფოსტასა და Telegram-ს. შეტყობინებები პირად კაბინეტში ინახება. Push ჯერ მიუწვდომელია.',
    btn_push_disable: '🔕 შეტყობინებების გამორთვა',
    btn_save: '💾 შენახვა',
    msg_registered: '✅ ანგარიში შეიქმნა! მოგესალმებით!',
    msg_logged_in: '✅ წარმატებით შეხვედით!',
    msg_load_posted: '✅ ტვირთი განთავსდა!',
    msg_respond_sent: '✅ განაცხადი გაგზავნილია!',
    msg_truck_added: '✅ მანქანა სიაში დაემატა!',
    login_for_orders: 'შედით ანგარიშში შეკვეთების სანახავად',
    login_for_cab: 'შედით ტვირთების სანახავად',
    no_notifs: 'შეტყობინება არ არის',
    sub_loads_find: 'ტვირთები თავად გიპოვიან',
    notif_my_routes: 'ტვირთი და ტრანსპორტი ჩემი გამოწერების მიხედვით',
    notif_rate_changes: 'ტარიფების ცვლილება (ჯერ მიუწვდომელია)',
    loading_text: 'იტვირთება...',
    added: 'დამატებულია',
    added_today: 'დამატებულია დღეს',
    unit_respond: 'გამოხმაურება',
    default_desc: 'აღწერა არ არის',
    ph_your_price: 'თქვენი ფასი (სურვილისამებრ)',
    respond_hint: '📞 გამოხმაურების მიღების შემდეგ ტვირთის მფლობელი დაგიკავშირდებათ',
    respond_login_hint: 'გამოეხმაურეთ ტვირთს შესვლის შემდეგ',
    btn_show_route: '🗺️ მარშრუტის ჩვენება რუკაზე',
    map_hide: '🗺️ რუკის დამალვა',
    respond_sent: '✅ განაცხადი გაგზავნილია',
    btn_cancel: '✕ გაუქმება',
    btn_edit: '✏️ რედაქტირება',
    lbl_rate_modal: 'ტარიფი',
    lbl_distance: 'საავტომობილო მანძილი',
    pay_cash_short: 'ნაღდი',
    pay_cashless: 'უნაღდო',
    pay_board: 'დაფა',
    pay_barter: 'ბარტერი',
    modal_post_title: 'ტვირთის განთავსება',
    modal_edit_title: '✏️ ტვირთის რედაქტირება',
    lbl_weight_form: 'წონა (კგ)',
    lbl_trucktype_form: 'კუზოვის ტიპი',
    lbl_load_date: 'ჩატვირთვის თარიღი',
    lbl_rate_form: 'ტარიფი (₾)', lbl_rate_intl: 'ტარიფი ($)',
    lbl_cargo_desc: 'ტვირთის აღწერა',
    lbl_pay_type: 'გადახდის ტიპი',
    lbl_urgent_check: 'სასწრაფო ტვირთი',
    ph_addr_from: 'შეიყვანეთ მისამართი, საწყობი, რაიონი...',
    ph_addr_to: 'შეიყვანეთ მისამართი, საწყობი, რაიონი...',
    ph_cargo_desc: 'სამშენებლო მასალები, პალეტები, დოკუმენტები...',
    date_separator: 'დან',
    btn_cancel_form: 'გაუქმება',
    btn_post_submit: '📦 ტვირთის განთავსება',
    hint_flexible_date: 'თუ თარიღი მოქნილია — მიუთითეთ დიაპაზონი',
    truck_tent: 'ტენტი', truck_ref_full: 'რეფრიჟერატორი',
    truck_reftent: 'რეფ-ტენტი', truck_megatent: 'მეგა-ტენტი',
    truck_bort_full: 'ბორტიანი', truck_termos_full: 'თერმოსი',
    truck_gazel_full: 'ფურგონი (3.5ტ-მდე)', truck_container_full: 'კონტეინერი',
    truck_auto_full: 'ავტოვოზი', truck_evac: 'ევაკუატორი',
    truck_cistern: 'ცისტერნა', truck_grain: 'მარცვლეულის',
    truck_dump: 'თვითმცლელი', truck_other_full: 'სხვა',
    role_carrier: 'გადამზიდველი', role_shipper: 'ტვირთის მფლობელი', role_both: 'გადამზიდველი და ტვირთის მფლობელი', role_shipper_co: 'ტვირთის მფლობელი — კომპანია / ი/მ',
    role_shipper_person: 'ტვირთის მფლობელი — ფიზიკური პირი',
    role_carrier_sub: 'კომპანია ან ი/მ — ვეძებ ტვირთებს',
    role_person_sub: 'ერთჯერადი გაგზავნები, ი/მ-ის გარეშე',
    role_shipper_co_sub: 'რეგულარული გაგზავნები, ხელშეკრულება',
    lbl_company_name: 'სახელი / კომპანიის დასახელება', lbl_name: 'სახელი',
    lbl_city: 'ქალაქი / სამუშაო რეგიონი',
    lbl_capacity: 'ტვირთამწეობა (ტ)', lbl_capacity_kg: 'ტვირთამწეობა (კგ)',
    lbl_inn: 'საიდენტიფიკაციო კოდი', lbl_inn_ge: 'საიდენტ. კოდი (საქართველო)',
    btn_register_submit: 'ანგარიშის შექმნა', btn_login_submit: 'ანგარიშში შესვლა',
    lbl_logging: 'შესვლა...',
    lbl_creating: 'ვქმნით...',
    err_wrong_code: 'არასწორი კოდი',
    lbl_company_name: 'კომპანიის დასახელება / სახელი',
    lbl_person_name: 'სახელი',
    btn_delete_confirm: 'წაშლის დადასტურება',
    link_forgot: 'დაგავიწყდათ პაროლი?',
    hint_forgot_email: 'პაროლის აღსადგენად საჭიროა ელფოსტით მიღებული კოდი.',
    lbl_code: 'დადასტურების კოდი (6 ციფრი)', hint_new_pass: 'შედით ახალი პაროლით',
    btn_login_short: 'შესვლა', carrier_promo: 'ტვირთები თავად გპოვებენ',
    trucks_free: 'მანქანა თავისუფალია',
    btn_contact: 'დაკავშირება',
    btn_more: 'დეტალები →',
    any_direction: 'ნებისმიერი მიმართულება',
    any_short: 'ნებისმიერი',
    // динамические строки (кнопки в процессе)
    lbl_sending: 'გაგზავნა...',
    btn_respond_back: 'გადაზიდვის შეთავაზება',
    btn_connecting: 'დაკავშირება',
    err_enter_email: 'შეიყვანეთ email',
    err_enter_code: 'შეიყვანეთ 6-ნიშნა კოდი',
    err_password_min: 'პაროლი მინიმუმ 6 სიმბოლო',
    err_password_match: 'პაროლები არ ემთხვევა',
    lbl_changing: 'ვცვლით...',
    btn_change_pass: 'პაროლის შეცვლა',
    lbl_get_code: 'კოდის მიღება',
    err_connection: 'კავშირის შეცდომა',
    lbl_enter_open: 'გახსენით წვდომა',
    // ── transport table headers ──
    th_route_transport: 'მარშრუტი',
    th_carrier: 'გადამზიდველი',
    transport_loading: '⏳ იტვირთება...',
    transport_timeout: 'მოთხოვნას ძალიან დიდი დრო დასჭირდა',
    // ── ADR-016: ტრანსპორტის ბირჟა ──────────────────────────────────────
    cab_transport_offers: '🚛 ჩემი ტრანსპორტი',
    cab_transport_requests_in: '📥 მოთხოვნები',
    cab_transport_requests_out: '📤 ტრანსპორტზე',
    cab_transport_subs: '🔔 გამოწ. ტრ.',
    // ტრანსპორტის ლენტა
    transport_offer_new_title: '🚛 ტრანსპორტის შეთავაზება',
    transport_offer_subtitle: 'მიუთითეთ თქვენი მარშრუტი და მანქანის მახასიათებლები',
    transport_offer_posted: '✅ შეთავაზება განთავსდა!',
    transport_filter_from: 'საიდან',
    transport_filter_to: 'სად',
    transport_filter_type: 'ნებისმიერი კუზოვი',
    transport_btn_find: '🔍 ძიება',
    transport_btn_offer: '+ ტრანსპორტის შეთავაზება',
    err_transport_save: 'ტრანსპორტის შეთავაზების შენახვა ვერ მოხერხდა',
    err_transport_request: 'მოთხოვნის გაგზავნა ვერ მოხერხდა',
    err_load_route: 'მიუთითეთ ტვირთის მარშრუტი',
    err_load_weight: 'მიუთითეთ წონა 1-დან 50 000 კგ-მდე',
    err_load_save: 'ტვირთის შენახვა ვერ მოხერხდა',
    err_load_duplicate_payload: 'ტვირთი უკვე შენახულია სხვა მონაცემებით. შეამოწმეთ „ჩემი ტვირთები“.',
    err_response_save: 'გამოხმაურების გაგზავნა ვერ მოხერხდა. სცადეთ ხელახლა.',
    transport_confirm_availability: 'დააზუსტეთ ხელმისაწვდომობა',
    transport_count_suffix: 'მანქანა',
    transport_empty_title: 'შეთავაზებები არ არის',
    transport_empty_sub: 'არჩეულ მარშრუტზე ტრანსპორტი ჯერ არ არის. დატოვეთ გადაზიდვის განაცხადი ან ითხოვეთ დახმარება.',
    transport_interested: "ტვირთის გადაზიდვა მჭირდება",
    transport_capacity: 'ტვირთამწ.',
    // ტრანსპორტის კაბინეტი
    my_transport_title: 'ჩემი სატრანსპორტო შეთავაზებები',
    my_transport_add: '+ დამატება',
    my_transport_empty: 'შეთავაზებები არ არის',
    my_transport_empty_sub: 'განათავსეთ სატრანსპორტო შეთავაზება',
    transport_status_active: '🟢 აქტიური',
    transport_status_taken: '🔵 დაკავებული',
    transport_status_completed: '✅ დასრულებული',
    transport_status_canceled: '⛔ გაუქმებული',
    transport_btn_remove: 'გაუქმება',
    // შემომავალი მოთხოვნები
    transport_req_in_title: 'ტვირთის მფლობელთა მოთხოვნები',
    transport_req_empty: 'მოთხოვნები არ არის',
    transport_req_empty_sub: 'როცა ტვირთის მფლობელი გამოეხმაურება — მოთხოვნა გამოჩნდება',
    transport_req_offer_label: 'შეთავაზებაზე:',
    transport_req_status_pending: '⏳ მოლოდინი',
    transport_req_status_accepted: '✅ მიღებული',
    transport_req_status_rejected: '❌ უარყოფილი',
    transport_req_status_canceled: '⛔ გაუქმებული',
    transport_req_btn_accept: '✓ მიღება',
    transport_req_accept_sending: 'მიღება მიმდინარეობს…',
    transport_req_accept_success: '✅ გარიგება შეიქმნა. გახსენით «გარიგებები».',
    transport_req_accept_error: 'მოთხოვნის მიღება ვერ მოხერხდა. სცადეთ ხელახლა.',
    transport_req_accept_auth: 'სესია დასრულდა. ანგარიშში ხელახლა შედით.',
    transport_req_accept_forbidden: 'ეს მოთხოვნა თქვენი ანგარიშისთვის მიუწვდომელია.',
    transport_req_accept_missing: 'მოთხოვნა ვერ მოიძებნა. განაახლეთ სია.',
    transport_req_accept_conflict: 'მოთხოვნა უკვე დამუშავებულია ან ტრანსპორტი მიუწვდომელია. განაახლეთ სია.',
    transport_req_accept_rate: 'ძალიან ბევრი მცდელობაა. სცადეთ მოგვიანებით.',
    transport_req_accept_uncertain: 'შედეგის დადასტურება ვერ მოხერხდა. ხელახლა ცდამდე შეამოწმეთ «გარიგებები».',
    transport_req_accept_network: 'კავშირი შეწყდა. ხელახლა ცდამდე შეამოწმეთ «გარიგებები».',
    transport_req_offer_unavailable: 'შეთავაზება დაკავებულია ან მიუწვდომელია. ამ მოთხოვნის მიღება შეუძლებელია.',
    transport_req_btn_reject: '✕ უარყოფა',
    transport_req_cargo: 'ტვირთი:',
    transport_req_weight: 'წონა:',
    // გამავალი მოთხოვნები (ტვირთის მფლობელი)
    transport_req_out_title: 'ჩემი გამოხმაურებები სატრანსპორტო შეთავაზებებზე',
    transport_req_out_empty: 'გამოხმაურებები არ არის',
    transport_req_out_empty_sub: 'გადადით «ტრანსპორტი»-ს განყოფილებაში',
    transport_req_accepted_hint: '✅ გადამზიდველმა მიიღო — შეამოწმეთ «გარიგებები»',
    transport_req_btn_cancel: 'გაუქმება',
    // ტრანსპორტის გამოწერები
    transport_sub_title: '➕ ტრანსპორტის გამოწერა',
    transport_sub_from_ph: 'თბილისი',
    transport_sub_to_ph: 'ბათუმი',
    transport_sub_btn: '🔔 გამოწერა',
    loading_map: '⏳ რუკა იტვირთება...',
    map_building: '⏳ მარშრუტი შენდება...',
    loading_generic: '⏳ იტვირთება...',
    empty_orders: 'აქტიური შეკვეთები არ არის',
    empty_responses: 'აქტიური გამოხმაურებები არ არის',
    empty_deals: 'გარიგებები არ არის',
    opt_any_body: 'ნებისმიერი კუზოვი',
    btn_find_transport: '🔍 ტრანსპორტის ძიება',
    btn_offer_transport: '+ ტრანსპორტის შეთავაზება',
    th_route_transport: 'მარშრუტი',
    th_carrier: 'გადამზიდველი',
    th_capacity: 'ტევადობა',
    th_body: 'კუზოვი',
    th_date_short: 'თარიღი',
    unit_capacity: 'ტევ.',
    cabinet_title: 'კაბინეტი',
    auth_tab_register: 'რეგისტრაცია',
    no_account_q: 'ანგარიში არ გაქვთ?',
    lbl_email: 'ელ-ფოსტა',
    lbl_password: 'პაროლი',
    lbl_password_lc: 'პაროლი',
    sub_new_title: '➕ ახალი გამოწერა',
    lbl_trucktype_opt: 'კუზოვის ტიპი (სურ.)',
    lbl_maxweight_opt: 'მაქს. წონა (ტ, სურ.)',
    opt_any: 'ნებისმიერი',
    opt_choose: '— აირჩიეთ —',
    sub_btn_subscribe: '🔔 გამოწერა',
    sub_empty_title: 'გამოწერები არ არის',
    sub_empty_sub: 'გამოიწერეთ მარშრუტი — მიიღეთ შეტყობინება ახალი ტვირთის გამოჩენისას',
    btn_disable: 'გამორთვა',
    btn_enable: 'ჩართვა',
    btn_cancel_req: 'განაცხადის გაუქმება',
    confirm_cancel: 'განაცხადის გაუქმება?',
    sub_status_active: 'აქტიური',
    sub_status_inactive: 'გამორთული',
    sub_notify_label: 'შეტყობინებები',
    sub_notify_none: 'არ არის',
    confirm_delete_sub: 'წაშლა?',
    err_fill_cities: 'შეიყვანეთ ქალაქები',
    err_network: 'ქსელის შეცდომა',
    transport_sub_empty: 'ტრანსპორტის გამოწერები არ არის',
    transport_sub_empty_sub: 'გამოიწერეთ მარშრუტი — მიიღეთ შეტყობინება',
    transport_sub_active: '● აქტიური',
    transport_sub_inactive: '● გამორთული',
    transport_sub_tg: 'TG:',
    transport_sub_email: 'Email:',
    // TransportRequest modal
    transport_req_modal_title: "📦 ტვირთის გადაზიდვის მოთხოვნა",
    transport_req_modal_sub: "მიუთითეთ გადასაზიდი ტვირთი. გადასაყვანი ავტომობილიც შეიძლება იყოს ტვირთი.",
    transport_req_cargo_ph: "ავეჯი ან ევაკუატორით გადასაყვანი ავტომობილი",
    transport_req_weight_ph: '5000',
    transport_req_msg_ph: "როდის და საიდან უნდა აიღონ ტვირთი?",
    transport_req_btn_send: "📤 მოთხოვნის გაგზავნა გადამზიდველთან",
    transport_req_err_network: 'ქსელის შეცდომა',
    // PostTransport modal
    post_transport_title: '🚛 ტრანსპორტის შეთავაზება',
    post_transport_edit_title: '✏️ ტრანსპორტის რედაქტირება',
    post_transport_save: '💾 ცვლილებების შენახვა',
    post_transport_saved: '✅ ცვლილებები შენახულია',
    transport_edit_unavailable: 'შეთავაზების რედაქტირება მიუწვდომელია. განაახლეთ სია.',
    transport_edit_load_error: 'შეთავაზების ჩატვირთვა ვერ მოხერხდა. სცადეთ ხელახლა.',
    transport_edit_unchanged: 'შენახვამდე შეცვალეთ სასურველი ველები.',
    transport_edit_clear_price: 'მითითებული ფასის წასაშლელად შეიყვანეთ 0.',
    transport_edit_select_location: 'აირჩიეთ ახალი მისამართი მინიშნებებიდან ან რუკაზე.',
    transport_date_error: 'შეამოწმეთ თარიღები: პერიოდის დასასრული დასაწყისზე გვიან უნდა იყოს.',
    transport_duplicate: 'ასეთი სატრანსპორტო შეთავაზება უკვე არსებობს. მონაცემების შესაცვლელად გახსენით ის.',
    transport_duplicate_open: 'შეთავაზების გახსნა',
    transport_bump: '↑ აწევა',
    transport_bump_pending: 'იწევა…',
    transport_bump_success: 'შეთავაზება აწეულია.',
    transport_bump_error: 'აწევა ვერ დადასტურდა. სცადეთ ხელახლა.',
    transport_bump_auth: 'აწევა მიუწვდომელია. შეამოწმეთ ანგარიშში შესვლა.',
    transport_bump_unavailable: 'ამ შეთავაზების აწევა მიუწვდომელია. განაახლეთ სია.',
    transport_include_expired: 'ვადაგასული განცხადებების ჩვენებაც',
    transport_bump_expired: 'თუ მანქანა სხვა დღეს არის თავისუფალი, შეცვალეთ თარიღები.',
    transport_today: 'დღეს თავისუფალი ვარ',
    transport_recheck: 'ხელმისაწვდომობის დადასტურება',
    transport_rechecked: 'ხელმისაწვდომობა დადასტურებულია. თარიღები უცვლელია.',
    transport_needs_check: 'თუ მანქანა ჯერ კიდევ თავისუფალია, დაადასტურეთ',
    transport_today_pending: 'დასტურდება…',
    transport_today_success: 'მანქანა ხელმისაწვდომია დღის ბოლომდე თბილისის დროით.',
    transport_today_error: 'ხელმისაწვდომობა ვერ დადასტურდა. განაახლეთ სია და შეამოწმეთ განცხადება.',
    transport_today_duplicate: 'დღევანდელი თარიღით ასეთი განცხადება უკვე არსებობს.',
    transport_today_invalid: 'რედაქტირებისას შეამოწმეთ მარშრუტი, ძარის ტიპი და ტვირთამწეობა.',
    transport_today_role: 'დასადასტურებლად პროფილში აირჩიეთ გადამზიდავის როლი.',
    transport_today_legal: 'პირად კაბინეტში დაეთანხმეთ პლატფორმის განახლებულ პირობებს.',
    transport_bump_demo: 'დემო-შეთავაზების აწევა შეუძლებელია.',
    transport_bump_next: 'ხელახლა აწევა შესაძლებელი იქნება: ',
    post_transport_sub: 'მიუთითეთ მარშრუტი და თქვენი მანქანის მახასიათებლები',
    post_transport_lbl_from: 'საიდან',
    post_transport_lbl_to: 'სად',
    post_transport_lbl_type: 'კუზოვის ტიპი',
    post_transport_lbl_capacity: 'ტვირთამწეობა (კგ)',
    post_transport_lbl_date_from: 'თარიღიდან',
    post_transport_lbl_date_to: 'თარიღამდე (სურვ.)',
    post_transport_lbl_price: 'ფასი (₾, სურვ.)',
    post_transport_lbl_notes: 'შენიშვნა (სურვ.)',
    post_transport_lbl_urgent: '⚡ სასწრაფო',
    post_transport_ph_price: '800',
    post_transport_ph_notes: 'ჩატვირთვისთვის მზად ვარ',
    post_transport_btn: '📤 განთავსება',
    tr_weight_exceeded: 'წონა აღემატება მანქანის ტვირთამწეობას',
    filter_period: '📆 პერიოდი...',
    filter_ton_0_1: '1 ტ-მდე', filter_ton_1_5: '1–5 ტ', filter_ton_5_10: '5–10 ტ', filter_ton_10_20: '10–20 ტ', filter_ton_20: '20 ტ+',
    filter_price_0_300: '₾300-მდე', filter_price_300_700: '₾300–700', filter_price_700_1500: '₾700–1500', filter_price_1500: '₾1500+',
    btn_delete_account: '⚠️ ანგარიშის წაშლა', btn_delete_account2: '🗑️ ანგარიშის წაშლა',
    role_hint_private: 'ერთჯერადი გაგზავნა, ინდ. მეწარმის გარეშე',
    transport_offer_btn_remove: 'მოხსნა',
    filter_up_to: 'მდე ', unit_t: ' ტ',
    deal_completed: 'გარიგება დასრულდა!', deal_completed_sub: 'შესრულებული სამუშაოების აქტი ხელმისაწვდომია',
    deal_confirmed: 'დადასტურდა', deal_confirmed_sub: 'ველოდებით მეორე მხარის დადასტურებას',
    deal_waiting_confirm: 'ველოდებით მეორე მხარის დადასტურებას',
    err_confirm_delivery: 'მიტანის დადასტურების შეცდომა',
    post_transport_err_route: 'მიუთითეთ მარშრუტი',
    post_transport_err_capacity: 'მიუთითეთ ტვირთამწეობა (მინ. 100 კგ)',
    post_transport_err_date: 'მიუთითეთ თარიღი',
    post_transport_err_network: 'ქსელის შეცდომა',
  }
};
window.TRANSLATIONS = TRANSLATIONS;
 // expose for setLang/applyLang

function applyLang(l) {
  const T = TRANSLATIONS[l] || TRANSLATIONS['ru'];
  // textContent по data-i18n
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.dataset.i18n;
    if (T[key]) el.textContent = T[key];
  });
  // placeholder по data-i18n-ph
  document.querySelectorAll('[data-i18n-ph]').forEach(el => {
    const key = el.dataset.i18nPh;
    if (T[key]) el.placeholder = T[key];
  });
  // Города в таблице ставок (data-i18n-city)
  document.querySelectorAll('[data-i18n-city]').forEach(el => {
    const route = el.getAttribute('data-i18n-city');
    if (l === 'ge') {
      el.textContent = route.split(' → ').map(c => translateCity(c)).join(' → ');
    } else {
      el.textContent = route;
    }
  });
  // option с data-i18n (типы оплаты)
  document.querySelectorAll('option[data-i18n]').forEach(el => {
    const key = el.dataset.i18n;
    if (T[key]) el.textContent = T[key];
  });
  // рейсы/гзаt (data-i18n-trips="N")
  document.querySelectorAll('[data-i18n-trips]').forEach(el => {
    const n = el.getAttribute('data-i18n-trips');
    el.textContent = n + ' ' + (T.trips_suffix || 'рейсов');
  });
  // Заголовок страницы
  const titleEl = document.querySelector('title');
  if (titleEl) {
    const key = l === 'ge' ? 'data-i18n-title-ge' : 'data-i18n-title-ru';
    const val = titleEl.getAttribute(key);
    if (val) document.title = val;
  }
  // Обновляем placeholder фильтровых полей при смене языка (учитываем текущий scope)
  // Обновляем placeholder фильтровых полей при смене языка (учитываем текущий scope)
  const _pfrom = document.getElementById('fFrom');
  const _pto = document.getElementById('fTo');
  const _isIntl = (typeof scope !== 'undefined' && scope === 'intl');
  if (_pfrom) _pfrom.placeholder = _isIntl
    ? (T.ph_country_from || '🌍 Страна отправки')
    : (T.ph_from || '📍 Откуда');
  if (_pto) _pto.placeholder = _isIntl
    ? (T.ph_country_to || '🌍 Страна назначения')
    : (T.ph_to || '🏁 Куда');

  // fcount — счётчик грузов
  const fcount = document.getElementById('fcount');
  if (fcount) {
    const m = fcount.textContent.match(/^(\d+)/);
    if (m) fcount.textContent = m[1] + ' ' + (T.fcount_suffix || 'грузов');
  }
  // Semantic document language is synchronized in setLang; both languages share one font stack.
  // БАГ-8: переключение опций формы организации по языку (полная замена innerHTML)
  // Функция замены опций org type по языку
  var _setOrgOptions = function(sel, lang) {
    if(!sel) return;
    var cur = sel.value;
    if(lang === 'ge') {
      sel.innerHTML = '<option value="">— აირჩიეთ —</option>'
        + '<option value="შპს">შпს</option>'
        + '<option value="ს/ს">ს/ს</option>'
        + '<option value="ინდ. მეწარმე">ინდ. მეწარმე</option>'
        + '<option value="კერძო პირი">კერძო პირი</option>';
    } else {
      sel.innerHTML = '<option value="">— выберите —</option>'
        + '<option value="ООО">ООО</option>'
        + '<option value="ИП">ИП</option>'
        + '<option value="АО">АО</option>'
        + '<option value="Частное лицо">Частное лицо</option>';
    }
    if(cur) sel.value = cur;
  };
  _setOrgOptions(document.getElementById('regOrgType'), l);
  // Рендер грузов и транспорта перенесён в setLang→setTimeout(0)
  // чтобы не дублировать вызовы и не нагружать синхронный поток applyLang
}

function setLang(l, btn) {
  var _t0 = performance.now();
  l=l==='ge'?'ge':'ru';
  lang = l;
  if(document.documentElement&&document.documentElement.lang!==(l==='ge'?'ka':'ru'))document.documentElement.lang=l==='ge'?'ka':'ru';
  window.__currentLang = l;
  if(globalThis.CaucasAnalytics)_refreshAnalytics();
  if(typeof user!=='undefined'&&user)window.CaucasProfileMenu?.sync?.();
  localStorage.setItem('ch_lang', l);
  document.querySelectorAll('.lang-btn').forEach(b => {
    b.classList.remove('active');
    b.setAttribute?.('aria-pressed', String(b===btn));
  });
  if (btn) btn.classList.add('active');
  console.log('[T] setLang start:', l);
  applyLang(l);
  document.getElementById('userAvatar')?.setAttribute?.('aria-label',TRANSLATIONS[l].header_profile);
  document.getElementById('mobileAuthClose')?.setAttribute?.('aria-label',TRANSLATIONS[l].header_close);
  window.CaucasLocations?.refreshLanguage?.();
  window.CaucasPublicProfile?.refreshLanguage?.();
  if(typeof renderRoleIntent==='function')renderRoleIntent();
  if(typeof window!=='undefined')window.CaucasMessages?.refreshLanguage?.();
  if(typeof window!=='undefined')window.CaucasMarketplace?.refreshLanguage?.();
  if(typeof window!=='undefined')window.CaucasMobileSearch?.sync();
  if(typeof window!=='undefined')window.CaucasLegal?.refreshLanguage?.();
  if(typeof refreshDocumentNameLanguage==='function')refreshDocumentNameLanguage();
  refreshOpenCargoAddresses();
  console.log('[T] applyLang done:', (performance.now()-_t0).toFixed(0)+'ms');
  // Перерендерим динамические блоки — откладываем через setTimeout
  // чтобы applyLang завершился до следующего рендера (fix: race condition STATUS_BREAKPOINT)
  setTimeout(function() {
    if(typeof renderLoads === 'function') renderLoads();
    if(typeof renderTrucks === 'function') renderTrucks();
    // fix: renderTransportOffers вызываем только если НЕТ активного fetch
    // (иначе loadTransportOffers сам вызовет renderTransportOffers после завершения)
    // Это предотвращает двойной рендер 26KB DOM при GE→RU→Machines = freeze
    var secTrucks = document.getElementById('sec-trucks');
    if(secTrucks && secTrucks.classList.contains('active')) {
      if(!_transportLoading && typeof renderTransportOffers === 'function') {
        renderTransportOffers();
      }
    }
  }, 0);
  globalThis.CaucasCabinet?.language();
  // Перерисовываем все кабинетные вкладки при смене языка (с защитой от ошибок)
  try { if(typeof renderCabLoads === 'function' && document.getElementById('myLoadsList')) renderCabLoads(); } catch(e) {}
  try { if(typeof renderCabResponses === 'function' && document.getElementById('myResponsesList')) renderCabResponses(); } catch(e) {}
  try { if(typeof renderCabDeals === 'function' && document.getElementById('myDealsList')) renderCabDeals(); } catch(e) {}
  if(typeof renderNotifs==='function')renderNotifs();
  // Перерисовываем активную вкладку кабинета при смене языка
  try {
    var _tab = _currentCabTab || 'loads';
    if(_tab === 'subscriptions' && !(globalThis.CaucasRouteSubscriptions && globalThis.CaucasCabinet) && typeof loadSubscriptions === 'function') loadSubscriptions();
    else if(_tab === 'my-transport' && typeof renderMyTransportOffers === 'function') renderMyTransportOffers(_myTransportOffers);
    else if(_tab === 'transport-subs' && !(globalThis.CaucasRouteSubscriptions && globalThis.CaucasCabinet) && typeof loadMyTransportSubs === 'function') loadMyTransportSubs();
    else if(_tab === 'payments' && typeof loadMyPayments === 'function') loadMyPayments();
    else if(_tab === 'loads' && typeof renderCabLoads === 'function') renderCabLoads();
    else if(_tab === 'responses' && typeof renderCabResponses === 'function') renderCabResponses();
    else if(_tab === 'deals' && typeof renderCabDeals === 'function') renderCabDeals();
  } catch(e) {}
  // AI чат placeholder и приветствие
  var aiInp = document.getElementById('aiInput');
  if(aiInp){ var phs={ru:'Напишите о грузе...',ge:'დაწერეთ ტვირთის შესახებ...',en:'Describe your cargo...'}; aiInp.placeholder=phs[l]||phs['ru']; }
  var _t1=performance.now(); if(typeof aiReset === 'function') aiReset();
  console.log('[T] aiReset done:', (performance.now()-_t0).toFixed(0)+'ms TOTAL');
}


// ── Страница рекламы ──────────────────────────────────────────────────────────
window.openAdvertisePage = function() {
  var el = document.getElementById('advertiseOverlay');
  if(!el) return;
  el.style.display = 'block';
  document.body.style.overflow = 'hidden';
  // Применяем текущий язык
  if(typeof applyLang === 'function') applyLang(lang);
  _applyAdvertiseLang();
};

window.closeAdvertisePage = function() {
  var el = document.getElementById('advertiseOverlay');
  if(!el) return;
  el.style.display = 'none';
  document.body.style.overflow = '';
};

function _applyAdvertiseLang() {
  var isGe = lang === 'ge';
  var _T = TRANSLATIONS[lang] || TRANSLATIONS['ru'];
  // Кнопки "Заказать"
  var orderBtns = document.querySelectorAll('[data-i18n="adv_order_btn"]');
  orderBtns.forEach(function(b) { b.textContent = isGe ? 'შეკვეთა' : 'Заказать'; });
  // /мес
  var perMonth = document.querySelectorAll('#advertiseOverlay [data-i18n="advertise_price_month"]');
  perMonth.forEach(function(e) { e.textContent = isGe ? '/თვეში' : '/мес'; });
}

// Закрытие по Escape
document.addEventListener('keydown', function(e) {
  if(e.key === 'Escape') {
    var el = document.getElementById('advertiseOverlay');
    if(el && el.style.display !== 'none') closeAdvertisePage();
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── ADMIN PANEL (desktop sidebar + mobile bottomnav) ─────────────────────────
// ══════════════════════════════════════════════════════════════════════════════

var ADMIN_SECRET_KEY = 'ch_admin_token';
var ADMIN_API = API_BASE;
var _admCurrentTab = 'ads';
var _admEditingAdId = null;
var _admAdsCache = [];
var PLACEMENT_LABELS = {feed:'Лента', rates:'Ставки', modal:'Модал'};
var PLACEMENT_PRICES = {feed:300, rates:150, modal:200};
var PILL_STYLES = {
  feed:  'padding:3px 8px;border-radius:10px;font-size:10px;font-weight:500;flex-shrink:0;background:#E6F1FB;color:#185FA5',
  rates: 'padding:3px 8px;border-radius:10px;font-size:10px;font-weight:500;flex-shrink:0;background:#EAF3DE;color:#3B6D11',
  modal: 'padding:3px 8px;border-radius:10px;font-size:10px;font-weight:500;flex-shrink:0;background:#EEEDFE;color:#534AB7'
};

function _admToken() { return localStorage.getItem(ADMIN_SECRET_KEY) || ''; }
function _isMobile() { return window.innerWidth <= 768; }

window.admRefreshTab = function() { switchAdminTab(_admCurrentTab, null); };

window.openAdminPanel = function() {
  var el = document.getElementById('adminOverlay');
  if(!el) return;
  el.style.display = 'block';
  document.body.style.overflow = 'hidden';
  if(window.location.hash !== '#admin') history.replaceState(null,'','#admin');
  if(_admToken()) {
    _showAdminCabinet();
  } else {
    el.classList.remove('adm-logged-in');
    setTimeout(function(){ var p=document.getElementById('adminPassInput'); if(p) p.focus(); }, 100);
  }
};

window.closeAdminPanel = function() {
  var el = document.getElementById('adminOverlay');
  if(el) el.style.display = 'none';
  document.body.style.overflow = '';
  if(window.location.hash === '#admin') history.replaceState(null,'','/');
};

window.adminLogin = async function() {
  var pass = (document.getElementById('adminPassInput')||{}).value || '';
  var errEl = document.getElementById('adminLoginErr');
  try {
    var r = await fetch(ADMIN_API + '/api/ads/admin/list', {headers:{'X-Admin-Secret': pass}});
    if(r.ok) {
      localStorage.setItem(ADMIN_SECRET_KEY, pass);
      if(errEl) errEl.style.display = 'none';
      _showAdminCabinet();
    } else {
      if(errEl) { errEl.textContent = 'Неверный пароль'; errEl.style.display = 'block'; }
    }
  } catch(e) {
    if(errEl) { errEl.textContent = 'Ошибка сети'; errEl.style.display = 'block'; }
  }
};

function _showAdminCabinet() {
  var overlay = document.getElementById('adminOverlay');
  if(overlay) overlay.classList.add('adm-logged-in');
  switchAdminTab('ads', null);
}

window.admLogoutBtn = function() {
  localStorage.removeItem(ADMIN_SECRET_KEY);
  var overlay = document.getElementById('adminOverlay');
  if(overlay) { overlay.classList.remove('adm-logged-in'); overlay.style.display = 'none'; }
  document.body.style.overflow = '';
};

// ── TAB SWITCHING ─────────────────────────────────────────────────────────────
window.switchAdminTab = function(tab, el) {
  _admCurrentTab = tab;
  var titles = {ads:'Рекламные баннеры', stats:'Статистика', payments:'Платежи', users:'Пользователи'};

  // Desktop sidebar highlight
  ['dNavAds','dNavStats','dNavPayments','dNavUsers'].forEach(function(id){
    var n = document.getElementById(id);
    if(!n) return;
    n.style.background = 'transparent'; n.style.color = '#888'; n.style.fontWeight = '400';
  });
  var dNavMap = {ads:'dNavAds', stats:'dNavStats', payments:'dNavPayments', users:'dNavUsers'};
  var dNav = document.getElementById(dNavMap[tab]);
  if(dNav) { dNav.style.background='#f4f3ef'; dNav.style.color='#1a1a2e'; dNav.style.fontWeight='600'; }

  // Desktop title & main btn
  var dTitle = document.getElementById('dPageTitle');
  if(dTitle) dTitle.textContent = titles[tab] || tab;
  var dBtn = document.getElementById('dMainBtn');
  if(dBtn) dBtn.style.display = tab === 'ads' ? '' : 'none';

  // Desktop tabs
  ['dTabAds','dTabStats','dTabPayments','dTabUsers'].forEach(function(id){
    var d = document.getElementById(id); if(d) d.style.display='none';
  });
  var dTabMap = {ads:'dTabAds', stats:'dTabStats', payments:'dTabPayments', users:'dTabUsers'};
  var dTab = document.getElementById(dTabMap[tab]);
  if(dTab) dTab.style.display='';

  // Mobile bottomnav highlight
  ['bnavAds','bnavPayments','bnavUsers','bnavStats'].forEach(function(id){
    var b = document.getElementById(id); if(!b) return;
    b.style.color = '#8a9bb0'; b.style.fontWeight = '500';
  });
  var mNavMap = {ads:'bnavAds', payments:'bnavPayments', users:'bnavUsers', stats:'bnavStats'};
  var mNav = document.getElementById(mNavMap[tab]);
  if(mNav) { mNav.style.color='#0f1923'; mNav.style.fontWeight='600'; }

  // Mobile title & main btn
  var mTitle = document.getElementById('mPageTitle');
  if(mTitle) mTitle.textContent = titles[tab] || tab;
  var mBtn = document.getElementById('mMainBtn');
  if(mBtn) mBtn.style.display = tab === 'ads' ? 'block' : 'none';

  // Mobile tabs
  ['mTabAds','mTabPayments','mTabUsers','mTabStats'].forEach(function(id){
    var d = document.getElementById(id); if(d) d.style.display='none';
  });
  var mTabMap = {ads:'mTabAds', payments:'mTabPayments', users:'mTabUsers', stats:'mTabStats'};
  var mTab = document.getElementById(mTabMap[tab]);
  if(mTab) mTab.style.display='';

  var mContent = document.getElementById('mContent');
  if(mContent) mContent.scrollTop=0;

  if(tab === 'ads') admLoadAds();
  if(tab === 'payments') admLoadPayments('pending');
  if(tab === 'users') admLoadUsers('');
  if(tab === 'stats') admLoadStats();
};

// ── KPI ───────────────────────────────────────────────────────────────────────
function _admUpdateKpi(ads) {
  var totalImp = ads.reduce(function(s,a){return s+(a.impressions||0);},0);
  var totalClk = ads.reduce(function(s,a){return s+(a.clicks||0);},0);
  var avgCtr = totalImp>0?(totalClk/totalImp*100).toFixed(1)+'%':'0%';
  var revenue = ads.filter(function(a){return a.active;}).reduce(function(s,a){return s+(PLACEMENT_PRICES[a.placement]||0);},0);
  var vals = [totalImp,totalClk,avgCtr,'₾'+revenue];
  // Desktop KPI
  vals.forEach(function(v,i){ var e=document.getElementById('dKpi'+i); if(e)e.textContent=v; });
  // Mobile KPI
  vals.forEach(function(v,i){ var e=document.getElementById('mKpi'+i); if(e)e.textContent=v; });
}

// ── ADS ───────────────────────────────────────────────────────────────────────
var _adCardStyle = 'background:#fff;border-radius:12px;margin-bottom:10px;border:0.5px solid #e0ddd6;overflow:hidden';
var _adCardStyleD = 'background:#fff;border-radius:12px;margin-bottom:8px;border:1px solid #e8e8e0;overflow:hidden';

async function admLoadAds() {
  var mList = document.getElementById('mAdsList');
  var dList = document.getElementById('admAdsList');
  var loading = '<div style="padding:32px;text-align:center;color:#aaa;font-size:13px">Загрузка...</div>';
  if(mList) mList.innerHTML = loading;
  if(dList) dList.innerHTML = loading;
  try {
    var r = await fetch(ADMIN_API+'/api/ads/admin/list', {headers:{'X-Admin-Secret':_admToken()}});
    if(r.status===403){ localStorage.removeItem(ADMIN_SECRET_KEY); var lg=document.getElementById('adminLoginBox'); if(lg) lg.style.display='flex'; return; }
    var d = await r.json();
    _admAdsCache = d.ads||[];
    _admUpdateKpi(_admAdsCache);

    if(!_admAdsCache.length){
      var empty='<div style="padding:32px;text-align:center;color:#aaa;font-size:13px">Нет баннеров. Нажмите + Новый.</div>';
      if(mList) mList.innerHTML=empty;
      if(dList) dList.innerHTML=empty;
      return;
    }

    var html = _admAdsCache.map(function(a){
      var imp=a.impressions||0, clk=a.clicks||0;
      var ctr=imp>0?(clk/imp*100).toFixed(1)+'%':'0%';
      var initials=a.advertiser.split(/\s+/).map(function(w){return w[0]||'';}).join('').substring(0,2).toUpperCase();
      var pill=PILL_STYLES[a.placement]||PILL_STYLES.feed;
      return '<div style="'+_adCardStyle+'">'
        +'<div style="padding:12px;display:flex;align-items:center;gap:10px;border-bottom:0.5px solid #f0ede6">'
        +'<div style="width:38px;height:38px;border-radius:8px;background:#f0ede6;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;color:#0f1923;flex-shrink:0">'+initials+'</div>'
        +'<div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:500;color:#0f1923">'+a.advertiser+'</div>'
        +'<div style="font-size:11px;color:#8a9bb0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px">'+(a.title||a.link_url||'')+'</div></div>'
        +'<span style="'+pill+'">'+PLACEMENT_LABELS[a.placement]+'</span></div>'
        // Dates row
        +(function(){
          var fmt = function(s){ if(!s) return null; var d=new Date(s); return d.toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit',year:'2-digit'}); };
          var start = fmt(a.created_at||a.start_date);
          var end = a.end_date ? fmt(a.end_date) : 'бессрочно';
          var txt = (start ? '📅 с '+start : '') + (end ? ' — '+end : '');
          return txt ? '<div style="font-size:10px;color:#8a9bb0;margin-top:2px;padding-left:60px">'+txt+'</div>' : '';
        })()
        +'<div style="display:grid;grid-template-columns:1fr 1fr 1fr;padding:10px 12px;gap:4px;border-bottom:0.5px solid #f0ede6">'
        +'<div style="text-align:center"><div style="font-size:15px;font-weight:500;color:#0f1923">'+imp+'</div><div style="font-size:10px;color:#8a9bb0;margin-top:2px">Показы</div></div>'
        +'<div style="text-align:center"><div style="font-size:15px;font-weight:500;color:#0f1923">'+clk+'</div><div style="font-size:10px;color:#8a9bb0;margin-top:2px">Клики</div></div>'
        +'<div style="text-align:center"><div style="font-size:15px;font-weight:500;color:#0f1923">'+ctr+'</div><div style="font-size:10px;color:#8a9bb0;margin-top:2px">CTR</div></div></div>'
        +'<div style="display:flex">'
        +'<button style="flex:1;padding:9px 4px;border:none;background:transparent;font-size:11px;color:#0f1923;font-weight:500;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:4px;border-right:0.5px solid #f0ede6" onclick="admEditAd('+a.id+')">✏️ Изменить</button>'
        +'<button style="flex:1;padding:9px 4px;border:none;background:transparent;font-size:11px;color:#8a9bb0;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:4px;border-right:0.5px solid #f0ede6" onclick="admToggleAd('+a.id+','+(!a.active)+')">'+(a.active?'⏸ Пауза':'▶️ Вкл')+'</button>'
        +'<button style="flex:1;padding:9px 4px;border:none;background:transparent;font-size:11px;color:#A32D2D;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:4px" onclick="admDeleteAd('+a.id+')">🗑️ Удалить</button>'
        +'</div></div>';
    }).join('');

    if(mList) mList.innerHTML = html;
    if(dList) dList.innerHTML = html;
  } catch(e) {
    var err='<div style="padding:32px;text-align:center;color:#e74c3c;font-size:13px">Ошибка загрузки</div>';
    if(mList) mList.innerHTML=err;
    if(dList) dList.innerHTML=err;
  }
}

window.admEditAd = function(id) {
  var ad=_admAdsCache.find(function(a){return a.id===id;});
  admOpenAdForm(ad||null);
};
window.admOpenAdForm = function(ad) {
  _admEditingAdId = ad?(ad.id||null):null;
  var modal=document.getElementById('admAdFormModal');
  if(!modal) return;
  document.getElementById('admAdFormTitle').textContent = ad?('✏️ Редактировать #'+ad.id):'Новый баннер';
  ['advertiser','title','title_ge','description','description_ge','cta_text','cta_text_ge','link_url','image_url'].forEach(function(f){
    var el=document.getElementById('admF_'+f); if(el) el.value=(ad&&ad[f])?ad[f]:'';
  });
  // Даты — конвертируем ISO в yyyy-mm-dd для input[type=date]
  var sdEl=document.getElementById('admF_start_date');
  if(sdEl) sdEl.value=(ad&&ad.start_date)?ad.start_date.substring(0,10):'';
  var edEl=document.getElementById('admF_end_date');
  if(edEl) edEl.value=(ad&&ad.end_date)?ad.end_date.substring(0,10):'';
  var plEl=document.getElementById('admF_placement'); if(plEl) plEl.value=(ad&&ad.placement)?ad.placement:'feed';
  var actEl=document.getElementById('admF_active'); if(actEl) actEl.checked=ad?(ad.active!==false):true;
  modal.style.display='flex';
};
window.admCloseAdForm = function() {
  var m=document.getElementById('admAdFormModal'); if(m) m.style.display='none'; _admEditingAdId=null;
};
window.admSaveAd = async function() {
  var body={};
  ['advertiser','placement','title','title_ge','description','description_ge','cta_text','cta_text_ge','link_url','image_url'].forEach(function(f){
    var el=document.getElementById('admF_'+f); if(el) body[f]=el.value.trim()||null;
  });
  var actEl=document.getElementById('admF_active'); body.active=actEl?actEl.checked:true;
  var sdEl=document.getElementById('admF_start_date'); if(sdEl) body.start_date=sdEl.value||null;
  var edEl=document.getElementById('admF_end_date'); if(edEl) body.end_date=edEl.value||null;
  if(!body.advertiser||!body.link_url){alert('Рекламодатель и ссылка обязательны');return;}
  var url=_admEditingAdId?(ADMIN_API+'/api/ads/admin/'+_admEditingAdId):(ADMIN_API+'/api/ads/admin/create');
  var method=_admEditingAdId?'PATCH':'POST';
  try{
    var r=await fetch(url,{method:method,headers:{'X-Admin-Secret':_admToken(),'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(r.ok){admCloseAdForm();admLoadAds();}else{alert('Ошибка: '+r.status);}
  }catch(e){alert('Ошибка сети');}
};
window.admToggleAd = async function(id,active){
  await fetch(ADMIN_API+'/api/ads/admin/'+id,{method:'PATCH',headers:{'X-Admin-Secret':_admToken(),'Content-Type':'application/json'},body:JSON.stringify({active:active})});
  admLoadAds();
};
window.admDeleteAd = async function(id){
  if(!confirm('Удалить баннер #'+id+'?')) return;
  await fetch(ADMIN_API+'/api/ads/admin/'+id,{method:'DELETE',headers:{'X-Admin-Secret':_admToken()}});
  admLoadAds();
};

// ── PAYMENTS ─────────────────────────────────────────────────────────────────
var TYPE_NAMES_ADM={plan_pro:'Pro план',plan_business:'Business план',promote_24h:'Топ 24ч',promote_72h:'Топ 3дн',promote_168h:'Топ 7дн'};

window.dPayFilter = function(el) {
  ['dPayF1','dPayF2'].forEach(function(id){
    var b=document.getElementById(id); if(!b) return;
    if(b===el){b.style.background='#1a1a2e';b.style.color='#fff';b.style.borderColor='#1a1a2e';}
    else{b.style.background='transparent';b.style.color='#888';b.style.borderColor='#e0e0e0';}
  });
};
window.mPayFilter = function(el) {
  ['mPayF1','mPayF2'].forEach(function(id){
    var b=document.getElementById(id); if(!b) return;
    if(b===el){b.style.background='#0f1923';b.style.color='#fff';b.style.borderColor='#0f1923';}
    else{b.style.background='transparent';b.style.color='#8a9bb0';b.style.borderColor='#e0ddd6';}
  });
};

window.admLoadPayments = async function(statusFilter) {
  var mList=document.getElementById('mPaymentsList');
  var dList=document.getElementById('admPaymentsList');
  var loading='<div style="padding:32px;text-align:center;color:#aaa;font-size:13px">Загрузка...</div>';
  if(mList) mList.innerHTML=loading;
  if(dList) dList.innerHTML=loading;
  try {
    var url=ADMIN_API+'/api/payments/admin/payments/list'+(statusFilter?'?status='+statusFilter:'');
    var r=await fetch(url,{headers:{'X-Admin-Secret':_admToken()}});
    var d=await r.json();
    var payments=d.payments||[];
    var badge=document.getElementById('pendingBadge');
    var dBadge=document.getElementById('dPendingBadge');
    if(badge&&statusFilter==='pending') badge.style.display=payments.length?'':'none';
    if(dBadge&&statusFilter==='pending'){dBadge.style.display=payments.length?'':'none';dBadge.textContent=payments.length;}
    if(!payments.length){
      var empty='<div style="padding:32px;text-align:center;color:#aaa;font-size:13px">Нет платежей</div>';
      if(mList)mList.innerHTML=empty; if(dList)dList.innerHTML=empty; return;
    }
    var html=payments.map(function(p){
      var dt=p.created_at?new Date(p.created_at).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'2-digit'}):'—';
      var isPending=p.status==='pending';
      return '<div style="padding:12px;border-bottom:0.5px solid #f0ede6">'
        +'<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">'
        +'<div style="font-size:13px;font-weight:500;color:#1a1a2e">'+(TYPE_NAMES_ADM[p.type]||p.type)+'</div>'
        +'<div style="font-size:15px;font-weight:600;color:#1a1a2e">₾'+p.amount_gel+'</div></div>'
        +'<div style="font-size:11px;color:#888;margin-bottom:8px">id:'+p.user_id+' · '+dt+'</div>'
        +'<div style="display:flex;align-items:center;justify-content:space-between">'
        +'<span style="padding:3px 9px;border-radius:10px;font-size:11px;font-weight:500;background:'+(isPending?'#FAEEDA':'#EAF3DE')+';color:'+(isPending?'#854F0B':'#3B6D11')+'">'+(isPending?'Ожидает':'Оплачен')+'</span>'
        +(isPending?'<button id="admPay'+p.id+'" onclick="admActivatePayment('+p.id+')" style="background:#1a1a2e;color:#f7b731;border:none;border-radius:7px;padding:6px 14px;font-size:12px;font-weight:600;cursor:pointer">✅ Активировать</button>'
                   :'<span style="font-size:11px;color:#aaa">'+dt+'</span>')
        +'</div></div>';
    }).join('');
    var card='<div style="background:#fff;border-radius:12px;overflow:hidden;border:0.5px solid #e0ddd6">'+html+'</div>';
    if(mList) mList.innerHTML=card;
    if(dList) dList.innerHTML=card;
  }catch(e){
    var err='<div style="padding:32px;text-align:center;color:#e74c3c;font-size:13px">Ошибка</div>';
    if(mList)mList.innerHTML=err; if(dList)dList.innerHTML=err;
  }
};
window.admActivatePayment = async function(id){
  if(!confirm('Активировать платёж #'+id+'?')) return;
  try{
    var r=await fetch(ADMIN_API+'/api/payments/admin/payments/'+id+'/activate',{method:'POST',headers:{'X-Admin-Secret':_admToken()}});
    if(r.ok){var btn=document.getElementById('admPay'+id);if(btn){btn.textContent='✓ Готово';btn.disabled=true;btn.style.background='#3B6D11';btn.style.color='#fff';}}
    else{alert('Ошибка: '+r.status);}
  }catch(e){alert('Ошибка сети');}
};

// ── STATS ─────────────────────────────────────────────────────────────────────
async function admLoadStats(){
  try{
    if(!_admAdsCache.length){var r=await fetch(ADMIN_API+'/api/ads/admin/list',{headers:{'X-Admin-Secret':_admToken()}});var d=await r.json();_admAdsCache=d.ads||[];}
    // Платформенная статистика
    fetch(ADMIN_API+'/api/admin/stats',{headers:{'X-Admin-Secret':_admToken()}})
      .then(function(r2){return r2.json();}).then(function(ps){
        var dpU=document.getElementById('dpStatUsers'); if(dpU) dpU.textContent=ps.total_users||'—';
        var dpN=document.getElementById('dpStatNew'); if(dpN) dpN.textContent='+'+(ps.new_this_month||0);
        var dpO=document.getElementById('dpStatOnline'); if(dpO) dpO.textContent=ps.online_users!==undefined?ps.online_users:'—';
      }).catch(function(){});
    // Также из counters для online_users
    fetch(ADMIN_API+'/api/stats/counters').then(function(r3){return r3.json();}).then(function(ct){
      var dpO=document.getElementById('dpStatOnline'); if(dpO&&ct.online_users!=null) dpO.textContent=ct.online_users;
    }).catch(function(){});
    var now=new Date();
    var months=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
    var month=months[now.getMonth()]+' '+now.getFullYear();
    ['admStatsMonth','mStatsMonth'].forEach(function(id){var e=document.getElementById(id);if(e)e.textContent='Отчёт — '+month;});
    var revenue=_admAdsCache.filter(function(a){return a.active;}).reduce(function(s,a){return s+(PLACEMENT_PRICES[a.placement]||0);},0);
    var html='<div style="background:#fff;border-radius:12px;overflow:hidden;border:0.5px solid #e0ddd6">'
      +_admAdsCache.map(function(a){
        var imp=a.impressions||0,clk=a.clicks||0;
        var ctr=imp>0?(clk/imp*100).toFixed(1)+'%':'0%';
        var pill=PILL_STYLES[a.placement]||PILL_STYLES.feed;
        return '<div style="padding:12px;border-bottom:0.5px solid #f0ede6">'
          +'<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">'
          +'<div style="font-size:13px;font-weight:500;color:#1a1a2e">'+a.advertiser+'</div>'
          +'<span style="'+pill+'">'+PLACEMENT_LABELS[a.placement]+' · ₾'+(PLACEMENT_PRICES[a.placement]||0)+'</span>'
          +'</div>'
          +'<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px">'
          +'<div style="text-align:center"><div style="font-size:14px;font-weight:500;color:#1a1a2e">'+imp+'</div><div style="font-size:10px;color:#888">Показы</div></div>'
          +'<div style="text-align:center"><div style="font-size:14px;font-weight:500;color:#1a1a2e">'+clk+'</div><div style="font-size:10px;color:#888">Клики</div></div>'
          +'<div style="text-align:center"><div style="font-size:14px;font-weight:500;color:#1a1a2e">'+ctr+'</div><div style="font-size:10px;color:#888">CTR</div></div>'
          +'</div></div>';
      }).join('')
      +'<div style="padding:10px 14px;background:#f8f7f3;display:flex;justify-content:space-between;font-size:12px;border-top:0.5px solid #e0ddd6">'
      +'<span style="color:#888">Итого за месяц</span><span style="font-weight:600;color:#854F0B">₾'+revenue+'</span></div></div>';
    ['admStatsTable','mStatsTable'].forEach(function(id){var e=document.getElementById(id);if(e)e.innerHTML=html;});
  }catch(e){}
}
window.admCopyReport = function(){
  var now=new Date();
  var months=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
  var lines=['Отчёт CaucasHub.ge · '+months[now.getMonth()]+' '+now.getFullYear(),''];
  _admAdsCache.forEach(function(a){
    var imp=a.impressions||0,clk=a.clicks||0;
    var ctr=imp>0?(clk/imp*100).toFixed(1):0;
    lines.push(a.advertiser+' · '+PLACEMENT_LABELS[a.placement]+' · '+imp+' показов · '+clk+' кликов · CTR '+ctr+'% · ₾'+PLACEMENT_PRICES[a.placement]+'/мес');
  });
  var text=lines.join('\n');
  navigator.clipboard.writeText(text).then(function(){
    ['admCopyBtn','mCopyBtn'].forEach(function(id){
      var btn=document.getElementById(id);
      if(!btn)return;
      var orig=btn.innerHTML;
      btn.innerHTML='✓ Скопировано';
      setTimeout(function(){btn.innerHTML=orig;},2000);
    });
  }).catch(function(){alert(text);});
};

// ── USERS ─────────────────────────────────────────────────────────────────────
window.admLoadUsers = async function(search){
  var mList=document.getElementById('mUsersList');
  var dList=document.getElementById('admUsersList');
  var loading='<div style="padding:32px;text-align:center;color:#aaa;font-size:13px">Загрузка...</div>';
  if(mList)mList.innerHTML=loading; if(dList)dList.innerHTML=loading;
  try{
    var url=ADMIN_API+'/api/admin/users'+(search?'?search='+encodeURIComponent(search):'');
    var r=await fetch(url,{headers:{'X-Admin-Secret':_admToken()}});
    var d=await r.json();
    var users=d.users||[];
    if(!users.length){
      var empty='<div style="padding:32px;text-align:center;color:#aaa;font-size:13px">Не найдено</div>';
      if(mList)mList.innerHTML=empty; if(dList)dList.innerHTML=empty; return;
    }
    var html=users.map(function(u){
      var initials=(u.email||'').substring(0,2).toUpperCase();
      return '<div style="background:#fff;border-radius:12px;margin-bottom:10px;border:0.5px solid #e0ddd6;padding:12px">'
        +'<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">'
        +'<div style="width:38px;height:38px;border-radius:50%;background:#1a1a2e;color:#f7b731;font-size:13px;font-weight:600;display:flex;align-items:center;justify-content:center;flex-shrink:0">'+initials+'</div>'
        +'<div><div style="font-size:12px;font-weight:500;color:#1a1a2e;word-break:break-all">'+u.email+'</div>'
        +'<div style="font-size:10px;color:#888;margin-top:2px">'+(u.role||'—')+' · id:'+u.id+(u.tg_chat_id?' · ✓ TG':'')+'</div></div></div>'
        +'</div>';
    }).join('');
    if(mList)mList.innerHTML=html; if(dList)dList.innerHTML=html;
  }catch(e){
    var err='<div style="padding:32px;text-align:center;color:#e74c3c;font-size:13px">Ошибка</div>';
    if(mList)mList.innerHTML=err; if(dList)dList.innerHTML=err;
  }
};
// ── OPEN/CLOSE ────────────────────────────────────────────────────────────────
(function(){
  if(window.location.pathname==='/admin'||window.location.hash==='#admin'){
    setTimeout(window.openAdminPanel,1000);
  }
  window.addEventListener('hashchange',function(){
    if(window.location.hash==='#admin') window.openAdminPanel();
  });
})();


// ── ACCESSIBILITY: focusTrap ──────────────────────────────────────────────────
/**
 * Traps keyboard focus inside a modal element (Tab cycles within).
 * Esc closes the modal (closes first parent overlay with class "on").
 * Call trapFocus(modalEl) whenever a modal is opened.
 */
function trapFocus(modalEl) {
  const focusable = modalEl.querySelectorAll(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
  );
  if (!focusable.length) return;
  const first = focusable[0];
  const last  = focusable[focusable.length - 1];

  // Remove any previous listener to avoid duplicates
  if (modalEl._trapFocusHandler) {
    modalEl.removeEventListener('keydown', modalEl._trapFocusHandler);
  }

  modalEl._trapFocusHandler = function(e) {
    if (e.key === 'Escape') {
      // Close the overlay
      const overlay = modalEl.closest('.overlay');
      if (overlay && overlay.id) {
        if(overlay.id==='settingsOverlay' && globalThis.accountSettings){
          e.preventDefault();
          e.stopPropagation();
          globalThis.accountSettings.requestClose();
        } else closeModal(overlay.id);
      }
      return;
    }
    if (e.key !== 'Tab') return;
    if(modalEl.classList?.contains('as-shell')){
      const visible=[...modalEl.querySelectorAll('button,input,select,summary,[href]')]
        .filter(el=>!el.disabled && el.getClientRects().length && (el.type!=='radio'||el.checked));
      const target=e.shiftKey?visible.at(-1):visible[0];
      if(target && (document.activeElement===(e.shiftKey?visible[0]:visible.at(-1)) ||
          (e.shiftKey && !visible.includes(document.activeElement)))){
        e.preventDefault();
        target.focus();
      }
      return;
    }
    if (e.shiftKey) {
      if (document.activeElement === first) { e.preventDefault(); last.focus(); }
    } else {
      if (document.activeElement === last)  { e.preventDefault(); first.focus(); }
    }
  };
  modalEl.addEventListener('keydown', modalEl._trapFocusHandler);
  // Move focus to the first focusable element
  setTimeout(function() {
    if(!modalEl.isConnected || !modalEl.getClientRects().length || modalEl.contains(document.activeElement)) return;
    first.focus();
  }, 50);
}
window.trapFocus = trapFocus;

// ── MODALS ────────────────────────────────────────────
function closeModal(id){
  if(id==='analyticsOverlay'&&globalThis.CaucasAnalytics)return globalThis.CaucasAnalytics.close();
  if(id==='transportRequestOverlay'&&typeof _transportRequestEpoch!=='undefined'){_transportRequestEpoch++;_transportRequestSubmitting=false;}
  if(id==='postOverlay'&&typeof invalidateLoadEditor==='function')invalidateLoadEditor();
  if(id==='postTransportOverlay'&&typeof resetTransportOfferEditor==='function')resetTransportOfferEditor();
  var el = document.getElementById(id);
  if(!el) return;
  const returnToAvatar=id==='profileOverlay'&&el.classList.contains('on')&&user;
  el.classList.remove('on');
  if(returnToAvatar)document.getElementById('userAvatar')?.focus?.({preventScroll:true});
  // Сбрасываем инлайн стили (которые мы ставим для мобиля)
  el.style.cssText = '';
  if(id==='cargoOverlay'){
    const km=document.getElementById('mKm');if(km)km.dataset.roadDistanceRequest=String(++_cargoRoadSequence);
    if(typeof _routeMap!=='undefined'&&_routeMap){try{_routeMap.destroy();}catch{} _routeMap=null;}
  }
  var modal = el.querySelector('.modal');
  if(modal) modal.style.cssText = '';
  // Сбрасываем danger zone в настройках
  if(id==='settingsOverlay'){
    if(typeof closePhoneChange==='function')closePhoneChange();
    if(typeof _resetPasswordChangeForm==='function')_resetPasswordChangeForm();
    globalThis.accountSettings?.close();
    globalThis.CaucasRouteSubscriptions?.settingsClosed();
  }
  if(id==='settingsOverlay'){ var dz=document.getElementById('dangerZone'); if(dz){ dz.style.display='none'; var tb=dz.previousElementSibling; if(tb&&tb.tagName==='BUTTON') tb.style.display=''; } }
}
function closeOverlay(id,e){ if(e.target===document.getElementById(id)) closeModal(id); }

// ── COUNTRY FILTER ────────────────────────────────────
const COUNTRY_FLAGS={'GE':'🇬🇪','TR':'🇹🇷','AM':'🇦🇲','AZ':'🇦🇿','RU':'🇷🇺','UA':'🇺🇦','CN':'🇨🇳','DE':'🇩🇪','PL':'🇵🇱','IT':'🇮🇹','BG':'🇧🇬','KZ':'🇰🇿','UZ':'🇺🇿','TM':'🇹🇲','KG':'🇰🇬','TJ':'🇹🇯','MD':'🇲🇩','BY':'🇧🇾','IL':'🇮🇱','IR':'🇮🇷','AE':'🇦🇪','GR':'🇬🇷','RO':'🇷🇴'};
const COUNTRY_NAMES={'GE':'Грузия','TR':'Турция','AM':'Армения','AZ':'Азербайджан','RU':'Россия','UA':'Украина','CN':'Китай','DE':'Германия','PL':'Польша','IT':'Италия','BG':'Болгария'};
const COUNTRY_NAMES_GE={'GE':'საქართველო','TR':'თურქეთი','AM':'სომხეთი','AZ':'აზერბაიჯანი','RU':'რუსეთი','UA':'უკრაინა','CN':'ჩინეთი','DE':'გერმანია','PL':'პოლონეთი','IT':'იტალია','BG':'ბულგარეთი','KZ':'ყაზახეთი','UZ':'უზბეკეთი','BY':'ბელარუსი','IL':'ისრაელი','IR':'ირანი','AE':'არაბეთის გაერთიანებული საამიროები','GR':'საბერძნეთი','RO':'რუმინეთი'};

// Показываем/скрываем фильтр стран при переключении Local/Intl
// setScope расширен в оригинале

function filterByCountry(code){
  const field=document.getElementById('fCountry');
  if(field) field.value=code||'';
  const data=filterLoadData([...INTL],code||'');
  renderLoads(data);
  document.getElementById('fcount').textContent=data.length+' '+((TRANSLATIONS[lang]||TRANSLATIONS.ru).fcount_suffix||'грузов');
}


function updateFormForIntl(){
  const load=_loadEditorSession?.load;
  const isIntl=(load?.scope||scope)==='intl';
  const wFrom=document.getElementById('countryFromWrap');
  const wTo=document.getElementById('countryToWrap');
  if(wFrom) wFrom.style.display=isIntl?'block':'none';
  if(wTo) wTo.style.display=isIntl?'block':'none';
  const cl=document.getElementById('priceCurLabel');
  if(cl){
    const dollars=load?load.cur==='$':isIntl;
    cl.dataset.i18n=dollars?'lbl_rate_intl':'lbl_rate_form';
    cl.textContent=(TRANSLATIONS[lang]||TRANSLATIONS.ru)[cl.dataset.i18n];
  }
}

// ── DATE FILTER ────────────────────────────────────────

function loadingDateRange(){
  return searchDateRange();
}
function searchDateRange(draft){
  const value=draft?.fDate??document.getElementById('fDate')?.value??'';
  const today=loadingDayToday();
  if(value==='today') return [today,today];
  if(value==='tomorrow') { const day=shiftLoadingDay(today,1); return [day,day]; }
  if(value==='week') return [today,shiftLoadingDay(today,6)];
  if(value==='pick_range') return [
    (draft?.fDateFrom??document.getElementById('fDateFrom')?.value) || null,
    (draft?.fDateTo??document.getElementById('fDateTo')?.value) || null
  ];
  return null;
}
function filterLoadingDates(data,range){
  if(!range) return data;
  return data.filter(function(d){
    try {
      const start=loadDateISO(d.load_date || d.date);
      const end=loadDateISO(d.load_date_end || d.date2) || start;
      return start && (!range[0] || end>=range[0]) && (!range[1] || start<=range[1]);
    } catch(e) { return false; }
  });
}
function filterByDate(val){
  const pop=document.getElementById('datePeriodPop');
  if(val==='pick') { if(pop) pop.style.display=pop.style.display==='none'?'block':'none'; return; }
  if(pop) pop.style.display='none';
  filterLoads();
}
function applyDatePeriod(){
  const fromStr=document.getElementById('fDateFrom').value;
  const toStr=document.getElementById('fDateTo').value;
  if(fromStr && toStr && toStr<fromStr) { showToastWarn('Дата окончания не может быть раньше даты начала'); return; }
  document.getElementById('datePeriodPop').style.display='none';
  const sel=document.getElementById('fDate');
  if(!fromStr && !toStr) { sel.value=''; filterLoads(); return; }
  let opt=sel.querySelector('option[value="pick_range"]');
  if(!opt) { opt=document.createElement('option');opt.value='pick_range';sel.appendChild(opt); }
  opt.textContent=(fromStr?displayLoadingDay(fromStr):'…')+' — '+(toStr?displayLoadingDay(toStr):'…');
  sel.value='pick_range';
  filterLoads();
}
function clearDatePeriod(){
  document.getElementById('fDateFrom').value='';
  document.getElementById('fDateTo').value='';
  document.getElementById('datePeriodPop').style.display='none';
  document.getElementById('fDate').value='';
  filterLoads();
}

// Закрываем попап при клике вне
document.addEventListener('click', function(e){
  var pop = document.getElementById('datePeriodPop');
  var sel = document.getElementById('fDate');
  if(pop && !pop.contains(e.target) && e.target !== sel){
    pop.style.display = 'none';
  }
});


// ── PRIVATE GEORGIAN DOCUMENT REQUISITES ─────────────────
let _documentNameSettings=null,_documentRequisitesProblem=null;
function documentNameError(message){
  if(message)globalThis.accountSettings?.show('legal');
  const error=document.getElementById('sLegalNameKaError');if(error){error.textContent=message||'';error.hidden=!message;}
  const field=document.getElementById('sLegalNameKa');if(field)field.setAttribute('aria-invalid',message?'true':'false');
}
function refreshDocumentNameLanguage(){
  const ge=lang==='ge';
  const values={sLegalNameKaLabel:ge?'სახელი და გვარი / დასახელება დოკუმენტებისთვის ქართულად':'Имя и фамилия / название для документов на грузинском',sLegalNameKaHint:ge?'გადმოწერეთ ზუსტად პირადობის მოწმობიდან ან რეესტრის ამონაწერიდან. ეს მონაცემი საჯარო სახელისგან დამოუკიდებელია.':'Перепишите точно из удостоверения личности или выписки реестра. Это отдельное поле, независимое от имени на сайте.',sLegalNameKaConfirmLabel:ge?'სახელი ან დასახელება დოკუმენტს შევადარე':'Проверил написание по документу',documentRequisitesOwnLabel:ge?'ჩემი რეკვიზიტების შევსება':'Заполнить мои реквизиты'};
  for(const[id,value]of Object.entries(values)){const el=document.getElementById(id);if(el)el.textContent=value;}
  const close=document.getElementById('documentRequisitesClose');if(close)close.setAttribute('aria-label',ge?'შეტყობინების დახურვა':'Закрыть сообщение');
  if(_documentRequisitesProblem)showDocumentRequisitesRequired(_documentRequisitesProblem);
}
function setNotificationFields(prefs){
  for(const key of ['new_responses','routes','status']){
    const field=document.getElementById('pref_'+key);
    if(!field)continue;
    field.disabled=typeof prefs?.[key]!=='boolean';
    field.checked=!field.disabled&&prefs[key];
    field.defaultChecked=field.checked;
  }
}

function initializeDocumentNameSettings(){
  setNotificationFields();
  const input=document.getElementById('sLegalNameKa'),checkbox=document.getElementById('sLegalNameKaConfirmed');if(!input||!checkbox)return Promise.resolve();
  const owner=user,token=getToken(),revision=openSettings.revision||0;
  const state={owner,token,revision,loaded:false,edited:false,baseline:'',baselineConfirmed:false};_documentNameSettings=state;
  input.value=typeof owner?.legalNameKa==='string'?owner.legalNameKa:typeof owner?.legal_name_ka==='string'?owner.legal_name_ka:'';
  checkbox.checked=false;checkbox.disabled=!input.value.trim();documentNameError('');refreshDocumentNameLanguage();
  if(!input.dataset.documentNameBound){input.dataset.documentNameBound='1';input.addEventListener('input',()=>{if(_documentNameSettings)_documentNameSettings.edited=true;checkbox.checked=false;checkbox.disabled=!input.value.trim();documentNameError('');});checkbox.addEventListener('change',()=>{if(_documentNameSettings)_documentNameSettings.edited=true;documentNameError('');});}
  const current=()=>_documentNameSettings===state&&user===owner&&getToken()===token&&(openSettings.revision||0)===revision&&document.getElementById('settingsOverlay')?.classList.contains('on');
  if(!owner||!token)return Promise.resolve();
  return fetch(API_BASE+'/api/users/me',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(8000)}).then(response=>response.ok?response.json():null).then(profile=>{
    if(!current()||!profile?.id||Number(profile.id)!==Number(owner.userId??owner.id??currentUserId))return;
    setNotificationFields(profile.notification_preferences);
    const roleState=openSettings.roleState,roleField=document.getElementById('sRole');
    if(roleState?.owner===owner&&roleState.token===token&&roleState.revision===revision&&roleState.writeRevision===(globalThis._profileRoleWriteRevision||0)&&['carrier','shipper','both'].includes(profile.role)){
      owner.role=profile.role;_lsSet('ch_user',JSON.stringify(owner));
      if(!roleState.edited&&roleField?.value===roleState.baseline){roleField.value=profile.role;roleState.baseline=profile.role;const fields=document.getElementById('sCarrierFields');if(fields)fields.style.display=profile.role==='shipper'?'none':'block';}
    }
    globalThis.accountSettings?.syncRole();
    owner.legalNameKa=typeof profile.legal_name_ka==='string'?profile.legal_name_ka:'';owner.legalNameKaConfirmed=!!owner.legalNameKa&&profile.legal_name_ka_confirmed===true;
    state.loaded=true;state.baseline=owner.legalNameKa;state.baselineConfirmed=owner.legalNameKaConfirmed;
    if(!state.edited){input.value=owner.legalNameKa;checkbox.checked=owner.legalNameKaConfirmed;checkbox.disabled=!input.value.trim();}
  }).catch(()=>{});
}
function readDocumentNameDraft(){
  const input=document.getElementById('sLegalNameKa'),checkbox=document.getElementById('sLegalNameKaConfirmed'),state=_documentNameSettings;
  if(!input||!checkbox)return {};
  if(!state||state.owner!==user||state.token!==getToken()||state.revision!==(openSettings.revision||0))return {};
  if(!state.loaded&&!state.edited)return {};
  const raw=input.value,name=raw.trim(),confirmed=checkbox.checked===true;
  if(!name)return{legal_name_ka:null,legal_name_ka_confirmed:false};
  const normalized=name.normalize('NFC'),letters=[...normalized].filter(char=>/\p{Script=Georgian}/u.test(char)&&/\p{L}/u.test(char)).length;
  const punctuation=' 0123456789\'"„“”«»‘’().,-–—';
  const invalid=/\p{C}/u.test(raw)||[...raw].length>255||letters<2||[...normalized].some(char=>!(/\p{Script=Georgian}/u.test(char)&&/\p{L}/u.test(char))&&!punctuation.includes(char)&&!/\s/u.test(char));
  if(invalid){documentNameError(lang==='ge'?'შეიყვანეთ მინიმუმ ორი ქართული ასო, მაქსიმუმ 255 სიმბოლო. გამოიყენეთ დოკუმენტში მითითებული ზუსტი დასახელება.':'Укажите точное грузинское имя или название: минимум две грузинские буквы, максимум 255 символов.');input.focus();return null;}
  if((!state.loaded||name!==state.baseline)&&!confirmed){documentNameError(lang==='ge'?'შეადარეთ დოკუმენტს და მონიშნეთ დადასტურება.':'Сверьте написание с документом и отметьте подтверждение.');checkbox.focus();return null;}
  documentNameError('');
  if(state.loaded&&name===state.baseline&&!confirmed)return state.baselineConfirmed?{legal_name_ka_confirmed:false}:{};
  return{legal_name_ka:name,legal_name_ka_confirmed:confirmed};
}
function hideDocumentRequisitesNotice(){_documentRequisitesProblem=null;const el=document.getElementById('documentRequisitesNotice');if(el)el.hidden=true;}
function showDocumentRequisitesRequired(detail){
  _documentRequisitesProblem=detail;
  const missing=Array.isArray(detail?.missing_parties)?detail.missing_parties:[],own=missing.some(party=>party.is_current_user===true),other=missing.some(party=>party.is_current_user===false);
  const message=(lang==='ge'?detail?.message_ge:detail?.message_ru)||(lang==='ge'?'დოკუმენტისთვის ორივე მხარის დადასტურებული ქართული რეკვიზიტებია საჭირო.':'Для документа нужны подтверждённые грузинские реквизиты обеих сторон.');
  const explanation=other?(lang==='ge'?'სთხოვეთ მეორე მხარეს, თავის ანგარიშში შეავსოს და დაადასტუროს ქართული სახელი ან დასახელება.':'Попросите вторую сторону заполнить и подтвердить грузинское имя или название в своём аккаунте.') : '';
  const el=document.getElementById('documentRequisitesNotice'),text=document.getElementById('documentRequisitesMessage'),help=document.getElementById('documentRequisitesCounterparty'),button=document.getElementById('documentRequisitesOwn');
  if(!el||!text){showToastWarn(message+(explanation?' '+explanation:''));return;}
  text.textContent=message;if(help){help.textContent=explanation;help.hidden=!explanation;}if(button)button.hidden=!own;el.hidden=false;
}
function openOwnDocumentRequisites(){
  if(!user||!getToken()){showToastWarn(lang==='ge'?'გთხოვთ, შეხვიდეთ ანგარიშში':'Войдите в аккаунт повторно');return;}
  hideDocumentRequisitesNotice();if(!document.getElementById('settingsOverlay')?.classList.contains('on'))openSettings();
  globalThis.accountSettings?.show('legal');
  const input=document.getElementById('sLegalNameKa');if(input){input.focus();input.scrollIntoView?.({block:'center'});}
}
window.openOwnDocumentRequisites=openOwnDocumentRequisites;
// ── SETTINGS & ANALYTICS ──────────────────────────────
function openSettings(){
  openSettings.revision=(openSettings.revision||0)+1;
  if(typeof _resetPasswordChangeForm==='function')_resetPasswordChangeForm();
  closeModal('profileOverlay');
  // Безопасное заполнение — не падаем если элемент не найден
  function _sfill(id, v){ const el=document.getElementById(id); if(el) el.value=v||''; }
  if(user){
    _sfill('sName', user.name);
    _sfill('sEmail', user.email);
    _sfill('sPhone', user.phone);
    _sfill('sTelegram', user.telegram);
    const sr=document.getElementById('sRole'); if(sr&&user.role) sr.value=user.role;
    _sfill('sInnAll', user.inn);
    const sotAll=document.getElementById('sOrgTypeAll'); if(sotAll) sotAll.value=user.orgType||'';
    _sfill('sCityAll', user.city);
    _sfill('sTruckType',user.truckType);
    _sfill('sTonnage', user.tonnage);
  }
  // Показываем поля перевозчика только для carrier/both
  const cf=document.getElementById('sCarrierFields');
  const role=document.getElementById('sRole');
  const roleState={owner:user,token:getToken(),revision:openSettings.revision,baseline:role?.value,edited:false,writeRevision:globalThis._profileRoleWriteRevision||0};openSettings.roleState=roleState;
  const roleHint=document.getElementById('sRoleHint');if(roleHint&&typeof roleActionText==='function')roleHint.textContent=roleActionText('role_both_save_hint');
  if(cf&&role) cf.style.display=(role.value==='shipper')?'none':'block';
  if(role) role.onchange=()=>{roleState.edited=true;if(cf)cf.style.display=(role.value==='shipper')?'none':'block';};
  _setupCityAutocomplete('sCityAll', {lang: typeof lang==='string'?lang:'ru'});
  var _so = document.getElementById('settingsOverlay');
  _so.classList.add('on'); var _soMdl = _so.querySelector('.modal'); if(_soMdl) trapFocus(_soMdl);
  globalThis.accountSettings?.open(lang, user?.orgType);
  // Инициализируем статус TG-подключения
  _initTgStatus();
  if(document.getElementById('sLegalNameKa'))openSettings.documentRequisitesReady=initializeDocumentNameSettings();
}
async function saveSettings(){
  if(saveSettings.pending) return;
  const token=getToken();
  if(!token){ showToastWarn(lang==='ge'?'გთხოვთ, შეხვიდეთ ანგარიშში':'Войдите в аккаунт повторно'); return; }
  const name=document.getElementById('sName').value;
  const phone=document.getElementById('sPhone').value;
  const tg=(document.getElementById('sTelegram')?.value)||'';
  const role=document.getElementById('sRole').value;
  if(!['carrier','shipper','both'].includes(role)){showToastWarn(lang==='ge'?'აირჩიეთ ანგარიშის როლი':'Выберите роль аккаунта');return;}
  const inn=document.getElementById('sInnAll')?.value||'';
  const orgType=globalThis.accountSettings?.organization()??document.getElementById('sOrgTypeAll')?.value??'';
  const city=document.getElementById('sCityAll').value;
  const truckType=document.getElementById('sTruckType').value;
  const tonnage=readCarrierTonnage('sTonnage');
  if(tonnage===undefined){
    if(role==='shipper')globalThis.accountSettings?.focusRole();
    else {globalThis.accountSettings?.show('transport');document.getElementById('sTonnage')?.focus?.();}
    return;
  }
  const legalDraft=document.getElementById('sLegalNameKa')?readDocumentNameDraft():{};
  if(legalDraft===null)return;
  const profileOwner=user;
  const profileOwnerId=profileOwner?.userId??profileOwner?.id??currentUserId;

  const revision=openSettings.revision||0;
  const draftIds=['sName','sPhone','sTelegram','sRole','sInnAll','sOrgTypeAll','sCityAll','sTruckType','sTonnage','sLegalNameKa'];
  const draft=draftIds.map(id=>document.getElementById(id)?.value||'');
  const legalChecked=document.getElementById('sLegalNameKaConfirmed')?.checked;
  const readPreferences=()=>{
    const changes={};
    for(const key of ['new_responses','routes','status']){
      const field=document.getElementById('pref_'+key);
      if(field&&!field.disabled&&field.checked!==field.defaultChecked)changes[key]=field.checked;
    }
    return changes;
  };
  const preferences=readPreferences();
  const sameDraft=()=>getToken()===token && user===profileOwner && (openSettings.revision||0)===revision &&
    document.getElementById('settingsOverlay')?.classList.contains('on') &&
    JSON.stringify(preferences)===JSON.stringify(readPreferences())&&
    draftIds.every((id,i)=>(document.getElementById(id)?.value||'')===draft[i])&&document.getElementById('sLegalNameKaConfirmed')?.checked===legalChecked;
  saveSettings.pending=true;
  const attempt={};saveSettings.attempt=attempt;
  const saveButton=document.getElementById('saveSettingsBtn');if(saveButton)saveButton.disabled=true;
  try {
    const r=await fetch(API_BASE+'/api/users/me', {
      method:'PUT',
      headers:{'Authorization':'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({
        company_name:name||null, phone:phone||null, inn:inn||null,
        org_type:orgType||null, city:city||null, telegram:tg||null,role,
        truck_type:truckType||null, tonnage:tonnage||null,...legalDraft,
        ...(Object.keys(preferences).length?{notification_preferences:preferences}:{})
      })
    });
    const data=await r.json().catch(()=>null);
    if(!r.ok){
      if(!sameDraft()) return;
      if(r.status===422){
        const first=Array.isArray(data?.detail)?data.detail[0]:null;
        const field=first?.loc?.[first.loc.length-1];
        const fieldMap={inn:['sInnAll'],org_type:['sOrgTypeAll'],city:['sCityAll'],company_name:['sName'],phone:['sPhone'],truck_type:['sTruckType'],tonnage:['sTonnage'],legal_name_ka:['sLegalNameKa'],legal_name_ka_confirmed:['sLegalNameKaConfirmed']};
        const candidates=(fieldMap[field]||[]).map(id=>document.getElementById(id)).filter(Boolean);
        globalThis.accountSettings?.reveal(candidates[0]);
        const input=candidates.find(el=>el.getClientRects().length>0);
        if(input){
          input.classList.add('input-error');
          input.addEventListener('input',()=>input.classList.remove('input-error'),{once:true});
          input.focus();
        }
        showToastWarn('⚠️ '+(first?.msg||(typeof data?.detail==='string'?data.detail:(lang==='ge'?'შეამოწმეთ შეყვანილი მონაცემები':'Проверьте введённые данные'))));
      } else {
        showToastWarn(r.status===401
          ?(lang==='ge'?'გთხოვთ, ხელახლა შეხვიდეთ ანგარიშში':'Войдите в аккаунт повторно')
          :(lang==='ge'?'პროფილის შენახვა ვერ მოხერხდა. სცადეთ ხელახლა':'Не удалось сохранить профиль. Попробуйте ещё раз'));
      }
      return;
    }
    if(!data||data.ok!==true||!data.id){
      if(!sameDraft()) return;
      showToastWarn(lang==='ge'?'სერვერმა შენახვა ვერ დაადასტურა':'Сервер не подтвердил сохранение');
      return;
    }
    if(getToken()!==token||!profileOwner||user!==profileOwner||
      (profileOwnerId!=null&&Number(data.id)!==Number(profileOwnerId))) return;
    if(Object.keys(preferences).some(key=>data.notification_preferences?.[key]!==preferences[key])){
      if(sameDraft())showToastWarn(lang==='ge'?'სერვერმა შეტყობინებების პარამეტრების შენახვა ვერ დაადასტურა':'Сервер не подтвердил сохранение настроек уведомлений');
      return;
    }
    if(!['carrier','shipper','both'].includes(data.role)&&role!==profileOwner.role){if(sameDraft())showToastWarn(lang==='ge'?'სერვერმა როლის ცვლილება ვერ დაადასტურა':'Сервер не подтвердил изменение роли');return;}
    user.name=data.company_name||user.name||'Пользователь';
    user.phone=data.phone; user.telegram=data.telegram??user.telegram;
    if(['carrier','shipper','both'].includes(data.role))user.role=data.role;
    globalThis._profileRoleWriteRevision=(globalThis._profileRoleWriteRevision||0)+1;
    user.inn=data.inn; user.orgType=data.org_type; user.city=data.city;
    applyCarrierProfileDefaults(data,user);
    _lsSet('ch_user',JSON.stringify(user));
    if(typeof _showTransportTabs==='function')_showTransportTabs();
    if(typeof window!=='undefined')window.CaucasMarketplace?.sync?.();

    // Обновляем UI
    const av=document.getElementById('userAvatar');
    if(av&&user.name) av.textContent=user.name.slice(0,2).toUpperCase();
    const pn=document.getElementById('profileName');
    if(pn&&user.name) pn.textContent=user.name;
    if(typeof window!=='undefined')window.CaucasProfileMenu?.sync?.();

    if(!sameDraft()){
      // A second edit during PUT must be compared against the value just accepted.
      if((openSettings.revision||0)===revision){
        for(const [key,value] of Object.entries(preferences)){
          const field=document.getElementById('pref_'+key);
          if(field&&!field.disabled)field.defaultChecked=value;
        }
      }
      return;
    }
    closeModal('settingsOverlay');
    // Показываем подтверждение прямо на экране
    const toast = document.createElement('div');
    toast.textContent = lang==='ge'?'✅ პარამეტრები შენახულია':'✅ Настройки сохранены';
    toast.style.cssText = 'position:fixed;bottom:var(--bnav-clearance,80px);left:50%;transform:translateX(-50%);background:#2ecc71;color:#fff;padding:12px 24px;border-radius:30px;font-weight:700;font-size:15px;z-index:9999;box-shadow:0 4px 20px rgba(0,0,0,.2)';
    document.body.appendChild(toast);
    setTimeout(()=>toast.remove(), 2500);
    pushNotif(toast.textContent, lang==='ge'?'პროფილი განახლებულია':'Профиль обновлён', []);
  } catch(e) {
    if(sameDraft()) showToastWarn(lang==='ge'?'კავშირის შეცდომა. სცადეთ ხელახლა':'Ошибка соединения. Попробуйте ещё раз');
  } finally {
    if(saveSettings.attempt===attempt){saveSettings.pending=false;saveSettings.attempt=null;if(getToken()===token&&user===profileOwner&&saveButton)saveButton.disabled=false;}
  }
}

function _refreshAnalytics(){
  globalThis.CaucasAnalytics?.refresh();
}

function openAnalytics(){
  closeModal('profileOverlay');
  if(globalThis.CaucasAnalytics)return globalThis.CaucasAnalytics.open();
  showToastWarn(lang==='ge'?'განაახლეთ გვერდი და სცადეთ ხელახლა.':'Обновите страницу и попробуйте ещё раз.');
}

// ── NOTIFICATIONS ─────────────────────────────────────
let _notifs=[], _orders=[];
// Восстанавливаем заявки из localStorage
try {
  const _savedOrd = JSON.parse(localStorage.getItem('ch_orders')||'[]');
  if(_savedOrd.length) _savedOrd.forEach(o=>_orders.push(o));
} catch(e){}
const _STATUS={pending:{l:'⏳ Ожидание',c:'s-pending'},accepted:{l:'✅ Принят',c:'s-accepted'},transit:{l:'🚛 В пути',c:'s-transit'},done:{l:'✔️ Завершён',c:'s-done'},rated:{l:'⭐ Оценён',c:'s-rated'}};

// ── AUTHENTICATED NOTIFICATIONS ─────────────────────────────
let _notificationOwner=null, _notificationToken=null, _notificationUserId=null;
let _notificationGeneration=0, _notificationTimer=null, _notificationPending=null;
let _notificationServerUnread=0, _notificationReadRevision=0, _notificationLocalId=0;
let _notificationReadQueue=Promise.resolve(), _notificationReads=new Map();
window._notifActions=window._notifActions||{};

function _notificationIdentity(){
  const token=typeof getToken==='function'?getToken():null;
  const id=Number(user?.userId??user?.id??currentUserId);
  return user&&token&&Number.isSafeInteger(id)&&id>0?{owner:user,token,id}:null;
}
function _notificationSnapshot(){
  return{owner:_notificationOwner,token:_notificationToken,id:_notificationUserId,generation:_notificationGeneration};
}
function _notificationCurrent(snapshot){
  const identity=_notificationIdentity();
  return !!identity&&identity.owner===snapshot.owner&&identity.token===snapshot.token&&identity.id===snapshot.id&&
    snapshot.generation===_notificationGeneration;
}
function resetNotifications(){
  _notificationGeneration++;
  _notificationView=notificationView();
  notificationTouch=null;
  if(_notificationTimer!==null) clearInterval(_notificationTimer);
  _notificationTimer=null;_notificationPending=null;
  _notificationOwner=null;_notificationToken=null;_notificationUserId=null;
  _notificationServerUnread=0;_notificationReadRevision++;
  _notificationReadQueue=Promise.resolve();_notificationReads=new Map();_notifs=[];
  window._notifActions={};
  const panel=document.getElementById('notifPanel');
  if(panel){panel.classList.remove('open');panel.style.display='';}
  renderNotifs();
}
function _ensureNotificationOwner(){
  const identity=_notificationIdentity();
  if(!identity){if(_notificationOwner||_notifs.length)resetNotifications();return null;}
  if(identity.owner!==_notificationOwner||identity.token!==_notificationToken||identity.id!==_notificationUserId){
    resetNotifications();
    _notificationOwner=identity.owner;_notificationToken=identity.token;_notificationUserId=identity.id;
  }
  return _notificationSnapshot();
}
function startNotificationPolling(){
  const snapshot=_ensureNotificationOwner();
  if(!snapshot)return;
  if(document.visibilityState==='hidden'){
    if(_notificationTimer!==null)clearInterval(_notificationTimer);
    _notificationTimer=null;return;
  }
  if(_notificationTimer===null)_notificationTimer=setInterval(()=>refreshNotifications(),30000);
  refreshNotifications();
}
function notificationView(){
  return {filter:'all',limit:10,total:0,ready:false,error:'',loading:false,html:null};
}
let _notificationView=notificationView(),notificationTouch=null;
function notificationFilter(filter){
  _notificationView.filter=filter==='new'?'new':'all';
  _notificationView.limit=10;
  const list=document.getElementById('notifList');
  if(list)list.scrollTop=0;
  renderNotifs();
}
function filteredNotifications(records){
  return _notificationView.filter==='new'?records.filter(n=>!n.read_at):records;
}
async function moreNotifications(){
  const snapshot=_ensureNotificationOwner();
  if(!snapshot)return;
  const view=_notificationView;
  if(_notificationPending)await _notificationPending;
  if(!_notificationCurrent(snapshot)||view!==_notificationView)return;
  const list=document.getElementById('notifList');
  const previous=list?.scrollTop||0;
  const tab=view.filter;
  const cached=filteredNotifications(_notifs).length;
  if(view.limit>=cached&&_notifs.filter(n=>n.server).length<view.total){
    await refreshNotifications(true,true);
    if(!_notificationCurrent(snapshot)||view.error)return;
  }
  if(view.filter!==tab)return;
  view.limit+=10;
  renderNotifs();
  if(list?.clientHeight)list.scrollTop=previous+Math.max(0,list.clientHeight-50);
}
function mergeNotificationPage(payload,append){
  const old=_notifs.filter(n=>n.server);
  const records=new Map(append?old.map(row=>[row.key,row]):[]);
  for(const row of payload.notifications){
    if(!row||!Number.isSafeInteger(row.id)||row.id<=0)continue;
    records.set('server:'+row.id,{id:row.id,key:'server:'+row.id,server:true,
      type:typeof row.type==='string'?row.type:'',
      created_at:typeof row.created_at==='string'?row.created_at:'',
      read_at:typeof row.read_at==='string'?row.read_at:null,
      data:row.data&&typeof row.data==='object'&&!Array.isArray(row.data)?row.data:{},
      target:row.target?.type==='conversation'&&Number.isSafeInteger(row.target.id)&&row.target.id>0?{type:'conversation',id:row.target.id}:null});
  }
  // A new head page can overlap expanded history. Only keep a contiguous tail.
  const view=_notificationView;
  const total=Number.isSafeInteger(payload.total)?payload.total:records.size;
  const unread=Number.isSafeInteger(payload.unread_count)&&payload.unread_count>=0?payload.unread_count:0;
  if(!append&&records.size<total&&total>=view.total){
    const last=old.findIndex(n=>n.id===payload.notifications.at(-1)?.id);
    if(last>=0){
      const tail=old.slice(last+1);
      const unseen=[...records.values(),...tail].filter(n=>!n.read_at).length;
      if(unseen<=unread && (records.size+tail.length<total || unseen===unread)){
        for(const row of tail)records.set(row.key,row);
      }
    }
  }
  const local=_notifs.filter(n=>!n.server);
  _notifs=[...records.values(),...local].sort((a,b)=>(Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0));
  _notificationServerUnread=unread;
  view.total=payload.notifications.length?total:records.size;
  view.ready=true;
}
async function refreshNotifications(force=false,append=false){
  const snapshot=_ensureNotificationOwner();
  if(!snapshot||(!force&&document.visibilityState==='hidden'))return;
  if(_notificationPending)return _notificationPending;
  if(_notificationReads.size)await _notificationReadQueue;
  if(!_notificationCurrent(snapshot)||_notificationPending)return _notificationPending;
  const view=_notificationView,revision=_notificationReadRevision;
  const offset=append?_notifs.filter(n=>n.server).length:0;
  const current=()=>_notificationCurrent(snapshot)&&revision===_notificationReadRevision;
  view.error='';view.loading=true;
  if(!view.ready||append)renderNotifs();
  const request=(async()=>{
    try{
      const response=await fetch(API_BASE+'/api/notifications?limit=50&offset='+offset,{
        headers:{Authorization:'Bearer '+snapshot.token},cache:'no-store'
      });
      const payload=response.ok?await response.json():null;
      if(!current())return;
      if(!Array.isArray(payload?.notifications))throw new Error('Invalid notifications response');
      mergeNotificationPage(payload,append);
    }catch(e){
      if(current())view.error=append?'more':'initial';
    }finally{
      if(current()){view.loading=false;renderNotifs();}
    }
  })();
  _notificationPending=request;
  try{await request;}finally{if(_notificationPending===request)_notificationPending=null;}
}
function pushNotif(title,body,actions){
  if(!_ensureNotificationOwner())return;
  const key='local:'+Date.now()+':'+(++_notificationLocalId);
  _notifs.unshift({id:key,key,server:false,title:String(title||''),body:String(body||''),actions:actions||[],
    created_at:new Date().toISOString(),read_at:null});
  const local=_notifs.filter(n=>!n.server).slice(0,20);
  _notifs=[..._notifs.filter(n=>n.server),...local].sort((a,b)=>(Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0));
  renderNotifs();
}
function notifLabel(ru,ka){return lang==='ge'?ka:ru;}
function _notificationText(notification){
  if(!notification.server)return {icon:'done',title:notification.title,body:notification.body};
  const data=notification.data;
  if(notification.type==='new_message')return {
    icon:'chat',title:notifLabel('Новое сообщение','ახალი შეტყობინება'),
    body:_notificationTarget(notification)?notifLabel('Открыть переписку','მიმოწერის გახსნა'):''
  };
  const labels={
    new_response:['box','Отклик на ваш груз','გამოხმაურება თქვენს ტვირთზე'],
    new_transport_request:['truck','Запрос на ваш транспорт','მოთხოვნა თქვენს ტრანსპორტზე'],
    deal_created:['file','Сделка создана','გარიგება შეიქმნა'],
    delivery_waiting:['file','Ожидаем подтверждения доставки','ველოდებით მიწოდების დადასტურებას'],
    delivery_confirmation_required:['confirm','Подтвердите доставку','დაადასტურეთ მიწოდება'],
    deal_completed:['done','Сделка завершена','გარიგება დასრულებულია'],
    response_rejected:['rejected','Отклик отклонён','გამოხმაურება უარყოფილია'],
    transport_request_rejected:['rejected','Запрос на транспорт отклонён','ტრანსპორტის მოთხოვნა უარყოფილია']
  };
  const [icon,ru,ka]=Object.hasOwn(labels,notification.type)?labels[notification.type]:['file','Уведомление','შეტყობინება'];
  const city=value=>typeof translateCity==='function'?translateCity(String(value)):String(value);
  const body=data.from_city&&data.to_city?city(data.from_city)+' → '+city(data.to_city):'';
  const amount=Number(data.price);
  const currency=data.currency==='USD'?'$':data.currency==='GEL'?'₾':'';
  const price=!data.deal_number&&currency&&Number.isFinite(amount)&&amount>0
    ?amount.toLocaleString(lang==='ge'?'ka-GE':'ru-RU',{maximumFractionDigits:2})+' '+currency:'';
  return {icon,title:notifLabel(ru,ka),body,price,reference:data.deal_number,actor:data.actor_name};
}
function _notificationTarget(notification){
  if(!notification.server)return null;
  if(notification.type==='new_message'&&notification.target?.type==='conversation'&&Number.isSafeInteger(notification.target.id)&&notification.target.id>0&&notification.data.conversation_id===notification.target.id)return notification.target;
  if(notification.type==='new_response'&&notification.data.source==='cargo')return 'loads';
  if(notification.type==='new_transport_request'&&notification.data.source==='transport')return 'transport-requests-in';
  if(notification.type==='response_rejected'&&notification.data.source==='cargo')return 'responses';
  if(notification.type==='transport_request_rejected'&&notification.data.source==='transport')return 'transport-requests-out';
  if(['deal_created','delivery_waiting','delivery_confirmation_required','deal_completed'].includes(notification.type)&&
    ['cargo','transport'].includes(notification.data.source)&&Number.isSafeInteger(notification.data.deal_id)&&notification.data.deal_id>0)return 'deals';
  return null;
}
function notificationItem(row,time){
  const text=_notificationText(row),target=_notificationTarget(row);
  const detail=[esc(text.body),text.price?'<b>'+esc(text.price)+'</b>':'',
    text.reference?'<small>'+esc(text.reference)+'</small>':''].filter(Boolean).join('<em>·</em>');
  const actions=row.actions?.length?'<div class="ni-actions">'+row.actions.map(action=>
    '<button type="button" data-action="'+esc(action.actionId||'')+'" data-notif="'+esc(row.key)+'">'+esc(action.label||action.l||'')+'</button>'
  ).join('')+'</div>':'';
  return '<button type="button" class="notif-item '+(row.read_at?'':'unread fresh ')+'note" data-notification-key="'+esc(row.key)+'" data-notification-type="'+esc(row.type||'local')+'"'+
    (text.actor?' title="'+esc(text.actor)+'"':'')+'>'+
    '<span aria-hidden="true" class="kind '+text.icon+'"></span><span class="copy">'+
    '<span class="what"><strong>'+(row.read_at?'':'<span class="header-sr">'+notifLabel('Новое. ','ახალი. ')+'</span>')+esc(text.title)+'</strong><time>'+esc(time)+'</time></span>'+
    '<span class="leg"><span class="'+(text.icon==='chat'?'chatLink':'detail-text')+'">'+detail+'</span>'+
    (target?'<span aria-hidden="true" class="chev"></span>':'')+'</span></span></button>'+actions;
}
function notificationPlaceholder(error,fresh,older){
  const tr=notifLabel;
  const title=error?tr('Не удалось загрузить уведомления','შეტყობინებები ვერ ჩაიტვირთა'):
    older?tr('Новые уведомления есть в истории','წაუკითხავი შეტყობინებები ისტორიაშია'):
    fresh?tr('Всё прочитано','ყველა წაკითხულია'):tr('Уведомлений пока нет','შეტყობინებები ჯერ არ გაქვთ');
  const desc=error?tr('Проверьте соединение и попробуйте ещё раз.','შეამოწმეთ კავშირი და სცადეთ ხელახლა.'):
    older?tr('Нажмите «Показать ещё», чтобы загрузить их.','მათ სანახავად დააჭირეთ „მეტის ნახვა“.'):
    fresh?tr('История доступна во вкладке «Все».','ისტორია იხილეთ ჩანართში „ყველა“.'):
    tr('Здесь появятся отклики на грузы, запросы на транспорт и новости по сделкам.','აქ გამოჩნდება გამოხმაურებები ტვირთებზე, მოთხოვნები ტრანსპორტზე და გარიგებების სიახლეები.');
  const action=error?'<button type="button" class="act" data-a="retry">'+tr('Повторить','ხელახლა ცდა')+'</button>':
    fresh&&!older?'<button type="button" class="act" data-a="history">'+tr('Все уведомления','ყველა შეტყობინება')+'</button>':'';
  return '<div class="blank" role="status">'+(error?'<span class="kind rejected" aria-hidden="true"></span>':
    '<img class="vista" alt="" src="/notification-empty.svg">')+'<h3>'+title+'</h3><p>'+desc+'</p>'+action+'</div>';
}
function notificationControls(unread,more){
  const panel=document.getElementById('notifPanel');
  const heading=document.getElementById('notifHeading');
  if(!heading||!panel)return;
  const view=_notificationView,tr=notifLabel;
  const control=key=>panel.querySelector('[data-a="'+key+'"]');
  panel.lang=lang==='ge'?'ka':'ru';
  heading.textContent=tr('Уведомления','შეტყობინებები');
  for(const [key,label] of [['close',tr('Закрыть','დახურვა')],['settings',tr('Настройки уведомлений','შეტყობინებების პარამეტრები')]]){
    control(key).title=label;control(key).setAttribute('aria-label',label);
  }
  for(const key of ['new','all'])control(key).setAttribute('aria-pressed',String(key===view.filter));
  control('new').firstElementChild.textContent=tr('Новые','ახალი');
  control('all').textContent=tr('Все','ყველა');
  const count=panel.querySelector('.count');
  count.hidden=!unread;count.textContent=unread>99?'99+':String(unread);
  const read=control('read');
  read.hidden=!_notifs.length&&!unread;
  read.disabled=!unread;
  read.querySelector('span').textContent=unread?tr('Прочитать все','ყველას წაკითხვა'):tr('Всё прочитано','ყველა წაკითხულია');
  const next=control('more');
  next.hidden=!more;
  next.disabled=view.loading;
  next.querySelector('span').textContent=view.loading?tr('Загрузка…','იტვირთება…'):tr('Показать ещё','მეტის ნახვა');
}
function renderNotifs(){
  const list=document.getElementById('notifList');
  const current=_notificationOwner&&_notificationCurrent(_notificationSnapshot());
  const records=current?_notifs:[];
  const unread=current?_notificationServerUnread+records.filter(n=>!n.server&&!n.read_at).length:0;
  const badge=document.getElementById('notifBadge');
  if(badge){badge.textContent=unread>9?'9+':(unread?String(unread):'');badge.classList.toggle('has',unread>0);}
  if(!list)return;
  const view=_notificationView,filtered=filteredNotifications(records),fresh=view.filter==='new';
  const older=records.filter(n=>n.server).length<view.total&&(!fresh||filtered.length<unread);
  notificationControls(unread,!!current&&(older||filtered.length>view.limit));
  if(!current){list.innerHTML='';view.html=null;return;}
  let html='';
  if(!filtered.length){
    if(!view.ready&&view.loading)html='<div class="loading" role="status" aria-label="'+notifLabel('Загрузка','იტვირთება')+'">'+'<div></div>'.repeat(6)+'</div>';
    else html=notificationPlaceholder(view.error,fresh,older);
  }else{
    if(view.error)html='<div class="notice" role="status">'+notifLabel('Не удалось обновить список','სია ვერ განახლდა')+
      '<button type="button" data-a="retry">'+notifLabel('Повторить','ხელახლა ცდა')+'</button></div>';
    const tr=notifLabel;
    const today=new Date(),yesterday=new Date();
    yesterday.setDate(today.getDate()-1);
    const clock=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit'});
    const shortDate=new Intl.DateTimeFormat('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric'});
    let group='';
    for(const row of filtered.slice(0,view.limit)){
      const date=new Date(row.created_at),day=date.toDateString();
      const title=day===today.toDateString()?tr('Сегодня','დღეს'):day===yesterday.toDateString()?tr('Вчера','გუშინ'):
        Number.isFinite(+date)?shortDate.format(date):tr('Ранее','ადრე');
      if(group!==title){group=title;html+='<h3 class="date">'+title+'</h3>';}
      html+=notificationItem(row,Number.isFinite(+date)?clock.format(date):'');
    }
  }
  // Do not disturb focus or scrolling when the background poll has not changed the rows.
  if(view.html===html)return;
  const focus=document.activeElement?.dataset?.notificationKey;
  const top=list.scrollTop;
  list.innerHTML=html;view.html=html;
  list.scrollTop=top||0;
  if(focus){
    const same=[...list.querySelectorAll('[data-notification-key]')].find(el=>el.dataset.notificationKey===focus);
    (same||list).focus({preventScroll:true});
  }
}
function _updateBadge(){renderNotifs();}
function _notificationRead(key,all=false){
  const snapshot=_ensureNotificationOwner();
  if(!snapshot)return Promise.resolve(false);
  const record=all?null:_notifs.find(n=>n.key===key||n.id===key);
  if(!all&&!record)return Promise.resolve(false);
  if(record&&!record.server){record.read_at=new Date().toISOString();renderNotifs();return Promise.resolve(true);}
  if(record?.read_at)return Promise.resolve(true);
  const pendingKey=all?'all':record.key;
  if(_notificationReads.has(pendingKey))return _notificationReads.get(pendingKey);
  const task=_notificationReadQueue.then(async()=>{
    if(!_notificationCurrent(snapshot))return false;
    _notificationReadRevision++;_notificationPending=null;_notificationView.loading=false;
    try{
      const endpoint=all?'/api/notifications/read-all':'/api/notifications/'+record.id+'/read';
      const response=await fetch(API_BASE+endpoint,{method:'POST',headers:{Authorization:'Bearer '+snapshot.token}});
      const payload=response.ok?await response.json():null;
      if(!_notificationCurrent(snapshot))return false;
      if(!payload?.ok||typeof payload.read_at!=='string'||(!all&&payload.id!==record.id)){
        showToastWarn(lang==='ge'?'შეტყობინების წაკითხვის შენახვა ვერ მოხერხდა':'Не удалось отметить уведомление прочитанным');return false;
      }
      if(all){
        const readTime=Date.parse(payload.read_at);
        for(const row of _notifs)if(!row.server||((Date.parse(row.created_at)||0)<=readTime))row.read_at=payload.read_at;
      } else {
        const existing=_notifs.find(n=>n.key===record.key);if(existing)existing.read_at=payload.read_at;
      }
      _notificationServerUnread=Number.isSafeInteger(payload.unread_count)&&payload.unread_count>=0?payload.unread_count:_notificationServerUnread;
      renderNotifs();return true;
    }catch(e){
      if(_notificationCurrent(snapshot))showToastWarn(lang==='ge'?'კავშირის შეცდომა':'Ошибка соединения');
      return false;
    }finally{
      if(_notificationCurrent(snapshot))_notificationReadRevision++;
    }
  });
  _notificationReadQueue=task.catch(()=>false);
  _notificationReads.set(pendingKey,task);
  task.finally(()=>{if(_notificationCurrent(snapshot)&&_notificationReads.get(pendingKey)===task)_notificationReads.delete(pendingKey);});
  return task;
}
function markRead(id){return _notificationRead(id);}
function _markRead(id){return markRead(id);}
function clearNotifs(){return _notificationRead(null,true);}
async function openNotification(key){
  const snapshot=_ensureNotificationOwner();
  const record=_notifs.find(n=>n.key===key);
  if(!snapshot||!record)return;
  const target=_notificationTarget(record);
  await markRead(key);
  if(!_notificationCurrent(snapshot)||!target)return;
  closeNotifications();
  if(target.type==='conversation'){
    if(_notificationCurrent(snapshot)&&typeof window!=='undefined'&&typeof window.openPlatformConversation==='function')window.openPlatformConversation(target.id);
    return;
  }
  if(typeof showSection==='function')showSection('orders',null);
  if(typeof switchCabTab==='function'){
    const button=document.querySelector('.cab-tab[onclick*="switchCabTab(\''+target+'\'"]');
    switchCabTab(target,button||null);
    if(record.type==='response_rejected'||record.type==='transport_request_rejected')globalThis.CaucasResponses?.archive();
    if(target==='deals'&&typeof window!=='undefined')window.CaucasDeals?.open?.(record.data.deal_id);
  }
}
function positionNotifications(){
  const panel=document.getElementById('notifPanel'),bell=document.getElementById('notifBtn');
  if(!panel?.classList.contains('open')||!bell?.getBoundingClientRect)return;
  const box=bell.getBoundingClientRect(),width=document.documentElement.clientWidth;
  const top=Math.round(bell.closest('.header').getBoundingClientRect().bottom)+'px';
  const distance=width-box.left-box.width/2;
  const right=Math.max(16,distance-76);
  panel.style.setProperty('--nc-top',top);
  panel.style.setProperty('--nc-right',right+'px');
  panel.style.setProperty('--nc-tip',Math.max(16,distance-right-8)+'px');
  document.getElementById('notifShade')?.style.setProperty('--nc-top',top);
}
function closeNotifications(restore=false){
  document.getElementById('notifPanel')?.classList.remove('open');
  const bell=document.getElementById('notifBtn');
  bell?.setAttribute?.('aria-expanded','false');
  if(restore)bell?.focus?.({preventScroll:true});
}
function toggleNotifs(){
  const panel=document.getElementById('notifPanel');
  if(!panel)return;
  if(!_ensureNotificationOwner()||panel.classList.contains('open')){closeNotifications();return;}
  panel.style.display='';panel.classList.add('open');
  document.getElementById('notifBtn')?.setAttribute?.('aria-expanded','true');
  positionNotifications();
  notificationFilter('all');
  refreshNotifications(true);
  panel.querySelector?.('[data-a="all"]')?.focus({preventScroll:true});
}
function toggleNotifPanel(){toggleNotifs();}
document.addEventListener('click',function(event){
  const action=event.target.closest('.ni-actions button[data-action]');
  if(action){event.stopPropagation();const fn=window._notifActions[action.dataset.action];if(typeof fn==='function')fn(action.dataset.notif);return;}
  const item=event.target.closest('[data-notification-key]');
  if(item){openNotification(item.dataset.notificationKey);return;}
  const panel=document.getElementById('notifPanel'),button=document.getElementById('notifBtn');
  if(!panel?.classList.contains('open'))return;
  if(!panel.contains(event.target)){
    if(!button?.contains(event.target))closeNotifications(event.target.id==='notifShade');
    return;
  }
  const control=event.target.closest('button[data-a]');
  if(!control)return;
  switch(control.dataset.a){
    case 'close': closeNotifications(true);break;
    case 'new': case 'all': notificationFilter(control.dataset.a);break;
    case 'history':
      notificationFilter('all');
      panel.querySelector('[data-a="all"]').focus({preventScroll:true});break;
    case 'retry':
      if(_notificationView.error==='more')moreNotifications();
      else refreshNotifications(true);
      break;
    case 'more': moreNotifications();break;
    case 'settings':
      if(!_ensureNotificationOwner())return;
      closeNotifications(true);openSettings();globalThis.accountSettings?.show('notifications',true);break;
  }
});
window.addEventListener?.('resize',positionNotifications);
document.addEventListener('keydown',event=>{
  const panel=document.getElementById('notifPanel');
  if(!panel?.classList.contains('open'))return;
  if(event.key==='Escape'){closeNotifications(true);return;}
  if(event.key!=='Tab')return;
  const buttons=[...panel.querySelectorAll('button:enabled:not([hidden]),[tabindex="0"]')];
  const first=buttons[0],last=buttons.at(-1);
  if(!panel.contains(event.target)||event.target===(event.shiftKey?first:last)){
    event.preventDefault();(event.shiftKey?last:first)?.focus();
  }
});
// A swipe on the title dismisses the sheet. Swipes on rows only scroll.

document.addEventListener('touchstart',event=>{
  notificationTouch=event.touches.length===1&&event.target.closest?.('#notifPanel .grab,#notifPanel .nhead')&&
    !event.target.closest('button')&&window.matchMedia('(max-width:768px)').matches?event.touches[0]:null;
},{passive:true});
document.addEventListener('touchend',event=>{
  const from=notificationTouch,to=event.changedTouches[0];notificationTouch=null;
  if(from&&to&&to.clientY-from.clientY>62&&Math.abs(to.clientX-from.clientX)<55)closeNotifications(true);
},{passive:true});
document.addEventListener('visibilitychange',function(){
  if(document.visibilityState==='hidden'){
    if(_notificationTimer!==null)clearInterval(_notificationTimer);_notificationTimer=null;
  }else if(_notificationIdentity())startNotificationPolling();
});
setTimeout(renderNotifs,100);
// ── END AUTHENTICATED NOTIFICATIONS ─────────────────────────

// Статусы заявок
function _renderOrders(){
  globalThis.CaucasCabinet?.update();
  // Новый кабинет с вкладками активен — очищаем старый рендер
  var cab = document.getElementById('cabinetPanel');
  var cabVisible = cab && (cab.style.display === 'block' || getComputedStyle(cab).display !== 'none');
  if(cabVisible) {
    // Скрываем все старые элементы кабинета
    var oldList = document.getElementById('ordersList');
    if(oldList) { oldList.style.display='none'; oldList.innerHTML=''; }
    var oldEmpty = document.getElementById('ordersEmpty');
    if(oldEmpty) oldEmpty.style.display='none';
    var oldEp = document.getElementById('exportPanel');
    if(oldEp) oldEp.style.display='none';
    // Обновляем новый кабинет
    var tab = window._currentCabTab || 'loads';
    if(tab==='loads' && typeof renderCabLoads==='function'){
      renderCabLoads();
      // Обновляем бейдж новых откликов
      const _allNewResps = Object.values(_loadResponses||{}).flat().filter(r=>r.status==='pending').length;
      const _loadsBadge = document.getElementById('cabLoadsBadge');
      if(_loadsBadge){ if(_allNewResps>0){_loadsBadge.textContent=_allNewResps;_loadsBadge.style.display='inline';}else _loadsBadge.style.display='none'; }
    }
    if(tab==='responses' && typeof renderCabResponses==='function') renderCabResponses();
    if(tab==='deals' && typeof renderCabDeals==='function') renderCabDeals();
    return;
  }
  const empty=document.getElementById('ordersEmpty'),list=document.getElementById('ordersList');
  const hasContent=_orders.length||_myLoads.length||_deals.length;
  // Показываем exportPanel только если есть завершённые сделки
  const _ep=document.getElementById('exportPanel');
  const _tok = getToken ? getToken() : localStorage.getItem('ch_token');
  const _hasFinished = (_deals||[]).some(d => d.status==='completed'||d.status==='rated');
  if(_ep) _ep.style.display = (_tok && _hasFinished) ? 'flex' : 'none';
  if(!hasContent){
    if(empty){
      empty.style.display='block';
      if(_tok){
        empty.innerHTML='<div class="icon">📋</div><div style="font-size:18px;font-weight:700;color:#555;margin-bottom:8px">'+(TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_orders||'Нет активных заказов'+'</div><div style="font-size:14px">Откликайтесь на грузы — они появятся здесь</div>';
      } else {
        empty.innerHTML='<div class="icon">📋</div><div style="font-size:18px;font-weight:700;color:#555;margin-bottom:8px">'+(TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_orders||'Нет активных заказов'+'</div><div style="font-size:14px;margin-bottom:20px">Войдите в аккаунт чтобы видеть свои заказы</div><button class="btn-primary" style="max-width:200px;margin:0 auto" onclick="openAuth(\'login\')">Войти</button>';
      }
    }
    if(list)list.style.display='none';
    return;
  }
  if(empty)empty.style.display='none';
  if(!list)return;
  list.style.display='block';
  const ds=document.getElementById('dealsSection');
  if(ds){ds.style.display=getToken()?'block':'none';if(getToken())loadDeals();}

  // Мои размещённые грузы
  const myLoadsHtml=_myLoads.map(l=>{
    // Отклики на этот груз
    const responses = (_loadResponses[l.id]||[]);
    const respHtml = responses.length ? `
      <div style="margin-top:10px;border-top:1px solid #f0f0f0;padding-top:10px">
        <div style="font-size:12px;font-weight:700;color:#555;margin-bottom:8px">👥 Отклики (${responses.length}):</div>
        ${responses.map(r=>`
          <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:#f8f9fa;border-radius:8px;margin-bottom:6px">
            <div>
              <div style="font-weight:600;font-size:13px">${publicUserName(r.name,r.userId??r.carrier_id)}</div>
              <div style="font-size:11px;color:#888">${r.truck} · ${r.tonnage}т · ${esc(publicRatingLabel(r))}</div>
            </div>
            <div style="display:flex;gap:6px">
              ${r.status==='pending'?`
                <button onclick="acceptResponse(${l.id},${r.id})" style="background:#2ecc71;color:#fff;border:none;padding:5px 10px;border-radius:6px;font-size:12px;cursor:pointer">✓ Принять</button>
                <button onclick="rejectResponse(${l.id},${r.id})" style="background:#fee;color:#e74c3c;border:1px solid #fcc;padding:5px 8px;border-radius:6px;font-size:12px;cursor:pointer">✕</button>
              `:r.status==='accepted'?`<span style="color:#2ecc71;font-size:12px;font-weight:700">✅ Принят</span>`:
               `<span style="color:#aaa;font-size:12px">Отклонён</span>`}
            </div>
          </div>
        `).join('')}
      </div>` : `<div style="font-size:12px;color:#aaa;margin-top:8px;text-align:center">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).no_responses_yet||"Откликов пока нет"}</div>`;

    return `
    <div id="myload-${l.id}" style="padding:14px 16px;background:#fff;border-bottom:1px solid #f2f2f2;border-left:3px solid #2ecc71">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div style="flex:1">
          <div style="font-weight:700">${typeof translateCity==="function"?translateCity(l.from):l.from} → ${typeof translateCity==="function"?translateCity(l.to):l.to}</div>
          <div style="font-size:12px;color:#888;margin-top:2px">${l.kg.toLocaleString()} кг · ${l.cur||'₾'}${l.price} · ${l.date}</div>
          <div style="font-size:12px;color:#888;margin-top:1px">${l.desc||''}</div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;flex-shrink:0">
          <span style="background:#e8f5e9;color:#2e7d32;padding:4px 8px;border-radius:10px;font-size:11px;white-space:nowrap">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).badge_my_load||"📦 Мой груз"}</span>
          <div style="display:flex;flex-direction:column;gap:4px">
            <button onclick="editMyLoad(${l.id})" style="background:#f0f7ff;color:#1a6ec0;border:1px solid #bee3f8;border-radius:8px;padding:5px 10px;cursor:pointer;font-size:11px;font-weight:600;white-space:nowrap">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_edit||'✏️ Редактировать'}</button>
            <button onclick="deleteMyLoad(${l.id})" style="background:#fee;border:1px solid #fcc;color:#e74c3c;border-radius:8px;padding:5px 10px;cursor:pointer;font-size:11px;font-weight:600;white-space:nowrap">✕ ${((TRANSLATIONS[lang]||TRANSLATIONS['ru'])).btn_delete||"Удалить"}</button>
          </div>
        </div>
      </div>
      ${respHtml}
    </div>`;
  }).join('');

  const ordersHtml = _orders.map(o=>{
    const s=_STATUS[o.status]||_STATUS.pending;
    let act='';
    if(o.status==='pending') act=`<button onclick="cancelMyResponse(${o.id},${o.serverId||0})" style="margin-top:8px;background:#fee;color:#e74c3c;border:1px solid #fcc;padding:6px 14px;border-radius:6px;font-size:13px;cursor:pointer;font-weight:600">✕ ${(TRANSLATIONS[lang]||TRANSLATIONS["ru"]).btn_cancel_req||"Отменить заявку"}</button>`;
    if(o.status==='accepted') act=`<div style="margin-top:8px;font-size:12px;color:#2980b9;background:#e3f2fd;padding:6px 12px;border-radius:6px">✅ ${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).resp_accepted||'Принят'} — ${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).resp_accepted_hint||'следите за статусом в разделе'} <strong>${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).nav_deals||'Сделки'}</strong></div>`;
    if(o.status==='done') act=`<button onclick="_rate(${o.id})" style="margin-top:8px;background:#f0f2f5;border:none;padding:5px 14px;border-radius:6px;font-size:13px;cursor:pointer">⭐ Оставить отзыв</button>`;
    const ts=new Date(o.created).toLocaleString('ru',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
    const bc=o.status==='accepted'?'#3498db':o.status==='done'?'#2ecc71':o.status==='transit'?'#9b59b6':'#f7b731';
    return `<div style="padding:14px 16px;background:#fff;border-bottom:1px solid #f2f2f2;border-left:3px solid ${bc}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:4px">
        <div style="font-weight:700;font-size:14px">🚛 ${o.title}</div>
        <span class="sbadge ${s.c}">${s.l}</span>
      </div>
      <div style="font-size:12px;color:#888">${o.cur||'₾'}${o.price} · ${o.co||''} · ${ts}</div>
      ${act}
    </div>`;
  }).join('');

  // Рендерим сделки из API
  const dealsSection = _deals.length ? `
    <div style="padding:10px 16px 6px;background:#f8f9fa;border-bottom:1px solid #eee">
      <div style="font-size:11px;font-weight:700;color:#555;text-transform:uppercase;letter-spacing:.5px">🤝 Активные сделки</div>
    </div>
    ${_deals.map(d => renderDealCard(d)).join('')}
    <div style="height:8px;background:#f8f9fa"></div>
  ` : '';

  const myLoadsHeader = _myLoads.length ? `
    <div style="padding:10px 16px 6px;background:#f8f9fa;border-bottom:1px solid #eee">
      <div style="font-size:11px;font-weight:700;color:#555;text-transform:uppercase;letter-spacing:.5px">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).cab_my_loads||"📦 Мои грузы"}</div>
    </div>
  ` : '';

  const ordersHeader = _orders.length ? `
    <div style="padding:10px 16px 6px;background:#f8f9fa;border-bottom:1px solid #eee">
      <div style="font-size:11px;font-weight:700;color:#555;text-transform:uppercase;letter-spacing:.5px">${(TRANSLATIONS[lang]||TRANSLATIONS['ru']).cab_my_responses||"🚛 Мои отклики"}</div>
    </div>
  ` : '';

  list.innerHTML = dealsSection + myLoadsHeader + myLoadsHtml + ordersHeader + ordersHtml;
}
// XSS-4: register notif actions — no fn strings, only actionId
window._notifActions['delivered'] = function(notifId){ const id = parseInt(notifId); _delivered(id); };
window._notifActions['rate']      = function(notifId){ const id = parseInt(notifId); _rate(id); };

function _acceptOrder(id){const o=_orders.find(x=>x.id===id);if(!o)return;o.status='accepted';_renderOrders();pushNotif('✅ Принято!',`Груз "${o.title}" принят.`,[{l:'🚛 Доставлен',c:'ni-done',actionId:'delivered'}]);}
function _delivered(id){const o=_orders.find(x=>x.id===id);if(!o)return;o.status='done';_renderOrders();pushNotif('🎉 Доставлен!',`"${o.title}" доставлен. Оставьте отзыв.`,[{l:(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_rate||'⭐ Оценить',c:'ni-done',actionId:'rate'}]);}
function _rate(id){const o=_orders.find(x=>x.id===id);if(!o)return;const r=prompt(`Оцените "${o.title}" (1-5):`,'5');if(r&&+r>=1&&+r<=5){o.status='rated';_renderOrders();pushNotif('⭐ Спасибо!',`Оценка ${r}/5 сохранена.`,[]);}}

// Переопределяем showUserState чтобы показывать колокольчик


// Переопределяем doRespond чтобы добавлять в _orders
// doRespond расширена выше

// showSection расширен через оригинал выше

// ── INIT ──────────────────────────────────────────────
// Проверяем не истёк ли токен
function _isTokenValid(tok){
  try{
    const p = tok.split('.')[1];
    const d = JSON.parse(atob(p.replace(/-/g,'+').replace(/_/g,'/')));
    return d.exp && d.exp > Math.floor(Date.now()/1000);
  }catch(e){ return false; }
}

// Восстанавливаем сессию безопасно. Только ch_token задаёт сессию.
// Запись ch_user может остаться от старой вкладки или ещё не быть записана.
{
  const _tok = typeof getToken==='function' ? getToken() : null;
  if(_tok){
    const _restoreOwner=user;
    const _restoreRoleRevision=globalThis._profileRoleWriteRevision||0;
    const _sameRestoreSession=()=>getToken()===_tok&&user===_restoreOwner;
    fetch(API_BASE+'/api/users/me',{headers:{'Authorization':'Bearer '+_tok},cache:'no-store',signal:AbortSignal.timeout(5000)})
      .then(r=>{
        if(!_sameRestoreSession()) return null;
        if(r.status===401||r.status===403){
          if(typeof doLogout==='function')doLogout('local');
          else{_lsDel('ch_user');localStorage.removeItem('ch_token');user=null;currentUserId=null;}
          return null;
        }
        return r.ok?r.json():null;
      })
      .then(d=>{
        if(!d?.id||!_sameRestoreSession())return;
        let cached;
        try{cached=JSON.parse(_lsGet('ch_user'));}catch{}
        const saved=cached?.token===_tok&&Number(cached.userId)===Number(d.id)?cached:{};
        user={...saved,token:_tok,userId:d.id,name:d.company_name||saved.name||d.email||'',
          email:d.email??saved.email,phone:d.phone??saved.phone,inn:d.inn??saved.inn,
          plan:d.plan??saved.plan,orgType:d.org_type??saved.orgType,city:d.city??saved.city};
        applyCarrierProfileDefaults(d,user,_restoreRoleRevision);
        currentUserId=Number(d.id);
        _lsSet('ch_user',JSON.stringify(user));
        showUserState();
        // The user may have selected the cabinet while /me was pending.
        if(document.getElementById('sec-orders')?.classList?.contains('active')&&typeof showCabinet==='function')showCabinet();
        setTimeout(()=>{if(getToken()===_tok&&typeof syncLoadsFromServer==='function')syncLoadsFromServer();},300);
      })
      .catch(()=>{}); // Недоступность сервера не даёт права показывать сохранённые данные.
  }
}
// Устанавливаем min дату для календаря
const _dateInput=document.getElementById('fDate');
if(_dateInput){
  const _today=new Date();
  _dateInput.min=_today.toISOString().split('T')[0];
}
// Язык восстанавливается ниже через setLang() вместе с рендером

// Гарантируем рендер после загрузки DOM
// The desktop and mobile controls share the same language, auth and notification state.
function initMobileHeader(){
  const language=document.getElementById('mobileLangBtn');
  if(!language || typeof window.matchMedia!=='function')return;
  const menu=document.getElementById('mobileLangMenu');
  const auth=document.getElementById('mobileAuthChoice');
  const bell=document.getElementById('notifBtn');
  const notifications=document.getElementById('notifPanel');
  const mobile=window.matchMedia('(max-width:768px)');
  const expanded=()=>language.getAttribute('aria-expanded')==='true';
  function closeLanguage(restore=false){
    if(!expanded())return;
    language.setAttribute('aria-expanded','false');
    if(restore)language.focus({preventScroll:true});
  }
  language.addEventListener('click',()=>{
    if(expanded()){closeLanguage();return;}
    language.setAttribute('aria-expanded','true');
    menu.querySelector('.active')?.focus({preventScroll:true});
  });
  menu.addEventListener('click',()=>closeLanguage(true));
  function dismissLanguage(event){
    if(expanded()&&!language.parentElement.contains(event.target))closeLanguage();
  }
  document.addEventListener('click',dismissLanguage);
  document.addEventListener('focusin',dismissLanguage);
  document.addEventListener('keydown',event=>{
    if(!mobile.matches)return;
    if(event.key==='Tab')document.body.classList.remove('header-compact');
    if(event.key!=='Escape')return;
    if(expanded())closeLanguage(true);
    else if(notifications.classList.contains('open')){
      notifications.classList.remove('open');
      bell.focus({preventScroll:true});
    }
  });
  new MutationObserver(()=>{
    bell.setAttribute('aria-expanded',String(notifications.classList.contains('open')));
  }).observe(notifications,{attributes:true,attributeFilter:['class']});

  document.getElementById('mobileAuthBtn').addEventListener('click',()=>{
    if(typeof auth.showModal==='function')auth.showModal();
    else openAuth('login');
  });
  auth.addEventListener('click',event=>{
    if(event.target===auth)auth.close();
  });
  for(const [id,tab] of [['mobileSignIn','login'],['mobileRegister','register']]){
    document.getElementById(id).addEventListener('click',()=>{
      auth.close();
      openAuth(tab);
    });
  }

  // Measure actual page movement, not changes to the height of the mobile browser chrome.
  const body=document.body;
  let anchor=0;
  function onScroll(){
    if(!mobile.matches)return;
    const y=Math.max(0,Math.min(window.scrollY,document.documentElement.scrollHeight-window.innerHeight));
    const compact=body.classList.contains('header-compact');
    if(y<24 || body.classList.contains('platform-chat-mobile-active')){
      body.classList.remove('header-compact');
      anchor=y;
      return;
    }
    if(auth.open || notifications.classList.contains('open') || document.querySelector('.overlay.on')){
      anchor=y;
      return;
    }
    if(compact && anchor-y>=10){
      body.classList.remove('header-compact');
      anchor=y;
    }else if(!compact && y>64 && y-anchor>=16){
      closeLanguage();
      body.classList.add('header-compact');
      anchor=y;
    }else anchor=compact?Math.max(anchor,y):Math.min(anchor,y);
  }
  window.addEventListener('scroll',onScroll,{passive:true});
  function resetHeader(){
    closeLanguage();
    if(auth.open)auth.close();
    body.classList.remove('header-compact');
    anchor=window.scrollY;
  }
  if(mobile.addEventListener)mobile.addEventListener('change',resetHeader);
  else mobile.addListener?.(resetHeader);
  window.addEventListener('pageshow',resetHeader);
}
initMobileHeader();

// Always restore a supported language, including RU on a returning visit.
(function() {
  const saved = localStorage.getItem('ch_lang');
  const device = (navigator.language || navigator.userLanguage || '').toLowerCase();
  const pathIsGe=typeof location!=='undefined'&&/^\/ka\/?$/.test(location.pathname);
  const initial = pathIsGe ? 'ge' : (saved === 'ru' || saved === 'ge' ? saved : (device.startsWith('ka') ? 'ge' : 'ru'));
  const button = document.querySelector('.lang-btn[onclick*="' + initial + '"]');
  setLang(initial, button || null);
})();

if(document.readyState==='loading'){
  document.addEventListener('DOMContentLoaded',()=>{
    // Язык уже установлен выше — renderLoads и sync подхватят его
    if(LOCAL.length) renderLoads(LOCAL);
    syncLoadsFromServer();
    // Q-014: fFrom/fTo autocomplete теперь в filterCity() — _setupCityAutocomplete не нужен
  });
} else {
  if(LOCAL.length) renderLoads(LOCAL);
  syncLoadsFromServer();
  // Q-014: fFrom/fTo autocomplete теперь в filterCity() — _setupCityAutocomplete не нужен
}

function openPlansModal(e){
  if(e) e.stopPropagation();
  closeModal('authOverlay');
  openPaywall();
}

function resumeFreeRegistration(){
  closeModal('paywallOverlay');
  if(user) return;
  // Сохраняем уже выбранную роль и шаг регистрации.
  const auth = document.getElementById('authOverlay');
  auth.classList.add('on');
  trapFocus(auth.querySelector('.modal'));
}

// ═══ DEALS (Мои сделки) ═══
const DEAL_STATUS_MAP = {
  pending:   {label:'⏳ Ожидание',    color:'#e67e22', bg:'#fff3e0'},
  confirmed: {label:'✅ Подтверждена',color:'#27ae60', bg:'#e8f5e9'},
  loading:   {label:'📦 Погрузка',    color:'#2980b9', bg:'#e3f2fd'},
  in_transit:{label:'🚛 В пути',      color:'#8e44ad', bg:'#f3e5f5'},
  delivered: {label:'📍 Доставлено',  color:'#16a085', bg:'#e0f2f1'},
  completed: {label:'🏆 Завершена',   color:'#27ae60', bg:'#e8f5e9'},
  cancelled: {label:'❌ Отменена',    color:'#e74c3c', bg:'#fce4ec'},
};
const DEAL_NEXT_MAP = {confirmed:'loading',loading:'in_transit',in_transit:'delivered'};
let dealsData = [], exportDateFrom='', exportDateTo='';

async function loadDeals(){
  const tk = getToken ? getToken() : localStorage.getItem('ch_token');
  const owner=user,current=()=>user===owner&&getToken()===tk;
  // The current cabinet has #myDealsList; these legacy containers are optional.
  const loading=document.getElementById('dealsLoading');
  const list=document.getElementById('dealsList');
  if(!owner||!tk){if(loading) loading.style.display='none'; return;}
  if(loading) loading.style.display='block';
  if(list) list.innerHTML='';
  try{
    const r = await fetch(API_BASE+'/api/deals/my',{headers:{'Authorization':'Bearer '+tk}});
    if(r.ok){const d=await r.json();if(!current())return;dealsData=d.deals||d||[];renderDeals();}
  }catch(e){}
  if(current()&&loading) loading.style.display='none';
}

function renderDeals(){
  const el=document.getElementById('dealsList');
  if(!el) return;
  if(!dealsData.length){
    el.innerHTML='<div style="text-align:center;padding:40px;background:#fff;border-radius:12px;color:#999"><div style="font-size:32px;margin-bottom:8px">📂</div><div>' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_deals||'Нет сделок') + '</div><div style="font-size:13px;margin-top:4px">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).empty_deals_sub||'Примите отклик на груз чтобы создать сделку') + '</div></div>';
    return;
  }
  el.innerHTML='';
  dealsData.forEach(function(deal){
    const pendingOrder=dealOrderPending(deal);
    const st=pendingOrder&&deal.status==='confirmed'?{label:dealCounterpartySelectedLabel(),color:'#946415',bg:'#fff5d9'}:DEAL_STATUS_MAP[deal.status]||{label:deal.status,color:'#555',bg:'#f0f2f5'};
    const next=DEAL_NEXT_MAP[deal.status];
    const uid=currentUserId;
    const iS=uid&&deal.shipper&&deal.shipper.id==uid;
    const iC=uid&&deal.carrier&&deal.carrier.id==uid;
    const myConf=iS?deal.shipper_confirmed:iC?deal.carrier_confirmed:false;
    const card=document.createElement('div');
    card.style.cssText='background:#fff;border-radius:12px;padding:16px;margin-bottom:12px;box-shadow:0 2px 8px rgba(0,0,0,.06)';
    card.innerHTML='<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px">'
      +'<div><div style="font-size:16px;font-weight:900">'+(typeof translateCity==='function'?translateCity(deal.load_from||'?'):(deal.load_from||'?'))+' → '+(typeof translateCity==='function'?translateCity(deal.load_to||'?'):(deal.load_to||'?'))+'</div>'
      +'<div style="font-size:12px;color:#999;margin-top:2px">'+(deal.deal_number||'')+' · '+new Date(deal.created_at).toLocaleDateString('ru')+'</div></div>'
      +'<span style="background:'+st.bg+';color:'+st.color+';padding:4px 10px;border-radius:20px;font-size:12px;font-weight:700">'+st.label+'</span></div>'
      +'<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;font-size:13px">'
      +'<div><span style="color:#aaa">'+((TRANSLATIONS[lang]||TRANSLATIONS['ru']).cargo_label||'Груз')+': </span>'+((deal.load_kg||0)).toLocaleString()+' '+((TRANSLATIONS[lang]||TRANSLATIONS['ru']).unit_kg||'кг')+'</div>'
      +'<div><span style="color:#aaa">'+(pendingOrder?dealProposalLabel():((TRANSLATIONS[lang]||TRANSLATIONS['ru']).label_sum||'Сумма'))+': </span><strong>'+(deal.currency||"₾")+((deal.price||0)).toLocaleString()+'</strong></div>'
      +'<div><span style="color:#aaa">'+((TRANSLATIONS[lang]||TRANSLATIONS['ru']).sig_shipper||'Отправитель')+': </span>'+publicUserName(deal.shipper&&deal.shipper.name||'—',deal.shipper_id??deal.shipper?.id)+'</div>'
      +'<div><span style="color:#aaa">'+((TRANSLATIONS[lang]||TRANSLATIONS['ru']).sig_carrier||'Перевозчик')+': </span>'+publicUserName(deal.carrier&&deal.carrier.name||'—',deal.carrier_id??deal.carrier?.id)+'</div></div>'
      +'<div id="deal-btns-'+deal.id+'" style="display:flex;gap:8px;flex-wrap:wrap"></div>'+renderDealDocumentState(deal);
    el.appendChild(card);
    const btns=document.getElementById('deal-btns-'+deal.id);
    if(dealViewerRole(deal)&&typeof platformChatButton==='function')btns.insertAdjacentHTML('beforeend',platformChatButton('deal_id',deal.id));
    if(dealViewerRole(deal)&&typeof window!=='undefined'&&window.CaucasLegal)btns.insertAdjacentHTML('beforeend',window.CaucasLegal.orderButton(deal.id,deal.order_agreement));
    if(next && deal.status !== 'in_transit'){const b=document.createElement('button');b.textContent='→ '+(DEAL_STATUS_MAP[next]&&DEAL_STATUS_MAP[next].label||next);b.style.cssText='background:#1a1a2e;color:#fff;border:none;padding:8px 14px;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer';b.onclick=function(){updateDealStatus(deal.id,next);};btns.appendChild(b);} if(deal.status==='in_transit'){const isCa=currentUserId&&deal.carrier&&deal.carrier.id==currentUserId;if(isCa){const b=document.createElement('button');b.textContent='🏁 Груз доставлен';b.style.cssText='background:#f7b731;color:#1a1a2e;border:none;padding:8px 14px;border-radius:8px;font-size:13px;font-weight:700;cursor:pointer';b.onclick=function(){updateDealStatus(deal.id,'delivered');};btns.appendChild(b);}}
    if(deal.status==='delivered'&&!myConf){const b=document.createElement('button');b.textContent='✅ Подтвердить получение';b.style.cssText='background:#2ecc71;color:#fff;border:none;padding:8px 14px;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer';b.onclick=function(){confirmDeal(deal.id);};btns.appendChild(b);}
    if(deal.status==='completed'){const b=document.createElement('button');b.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_rate||'⭐ Оценить';b.style.cssText='background:#f7b731;color:#1a1a2e;border:none;padding:8px 14px;border-radius:8px;font-size:13px;cursor:pointer';b.onclick=function(){rateDealDialog(deal.id,deal.deal_number||'');};btns.appendChild(b);}
    const bp=document.createElement('button');bp.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_pdf||'📄 Акт PDF';bp.style.cssText='background:#f0f2f5;color:#333;border:none;padding:8px 14px;border-radius:8px;font-size:13px;cursor:pointer';bp.onclick=function(){downloadPDF(deal.id,deal.deal_number||'deal',this);};btns.appendChild(bp);
  });
}

async function updateDealStatus(id,status){
  const tk=getToken?getToken():localStorage.getItem('ch_token');
  if(!tk)return;
  await fetch(API_BASE+'/api/deals/'+id+'/status',{method:'POST',headers:{'Authorization':'Bearer '+tk,'Content-Type':'application/json'},body:JSON.stringify({status})});
  loadDeals();
}
async function confirmDeal(id){
  const tk=getToken?getToken():localStorage.getItem('ch_token');
  await fetch(API_BASE+'/api/deals/'+id+'/confirm',{method:'POST',headers:{'Authorization':'Bearer '+tk}});
  loadDeals();
}
// ── AUTHENTICATED DOCUMENT DOWNLOADS ────────────────────
const _dealDocumentDownloads=new Map();
function _documentFilename(value,fallback){const safe=String(value||fallback).replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g,'_').slice(0,100);return safe||fallback;}
async function _downloadDealDocument(path,filename,mime,trigger){
  const token=getToken(),owner=user,ownerId=owner?.userId??owner?.id??currentUserId;
  if(!owner||!token){showToastWarn(lang==='ge'?'გთხოვთ, ხელახლა შეხვიდეთ ანგარიშში':'Войдите в аккаунт повторно');return false;}
  const current=()=>user===owner&&getToken()===token&&(user?.userId??user?.id??currentUserId)===ownerId;
  const prior=_dealDocumentDownloads.get(path);if(prior&&prior.current())return false;prior?.abort.abort();
  const abort=new AbortController(),snapshot={abort,current};_dealDocumentDownloads.set(path,snapshot);
  const timer=setTimeout(()=>abort.abort(),15000),button=trigger&&typeof trigger==='object'?trigger:null,wasDisabled=button?.disabled;
  if(button){button.disabled=true;button.setAttribute?.('aria-busy','true');}
  try{
    const origin=new URL(API_BASE,window.location?.href||document.URL).origin;
    const response=await fetch(new URL(path,origin).href,{method:'GET',headers:{Authorization:'Bearer '+token},credentials:'omit',redirect:'error',signal:abort.signal});
    if(!current())return false;
    if(!response.ok){
      const data=await response.json().catch(()=>null);if(!current())return false;
      if(typeof window!=='undefined'&&window.CaucasLegal?.handleError?.(data?.detail))return false;
      if(response.status===409&&data?.detail?.code==='document_requisites_required'){showDocumentRequisitesRequired(data.detail);return false;}
      if(data?.detail?.code==='document_archive_unavailable'){showToastWarn(lang==='ge'?'შენახული აქტი მიუწვდომელია. დაუკავშირდით მხარდაჭერას.':'Сохранённый акт недоступен. Обратитесь в поддержку.');return false;}
      showToastWarn(response.status===401?(lang==='ge'?'სესია დასრულდა. ხელახლა შედით ანგარიშში':'Сессия истекла. Войдите повторно'):response.status===403?(lang==='ge'?'ამ დოკუმენტზე წვდომა არ გაქვთ':'Нет доступа к этому документу'):(lang==='ge'?'დოკუმენტი ვერ ჩამოიტვირთა. სცადეთ ხელახლა':'Не удалось скачать документ. Попробуйте ещё раз'));return false;
    }
    if(!(response.headers.get('Content-Type')||'').toLowerCase().includes(mime)){showToastWarn(lang==='ge'?'სერვერმა დოკუმენტი ვერ დააბრუნა. სცადეთ ხელახლა':'Сервер не вернул документ. Попробуйте ещё раз');return false;}
    const blob=await response.blob();if(!current())return false;
    const url=URL.createObjectURL(blob),anchor=document.createElement('a');
    try{anchor.href=url;anchor.download=filename;document.body.appendChild(anchor);anchor.click();hideDocumentRequisitesNotice();}
    finally{anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    return true;
  }catch(error){if(current())showToastWarn(lang==='ge'?'ჩამოტვირთვა ვერ მოხერხდა. შეამოწმეთ კავშირი და სცადეთ ხელახლა':'Не удалось скачать документ. Проверьте соединение и повторите');return false;}
  finally{clearTimeout(timer);if(_dealDocumentDownloads.get(path)===snapshot)_dealDocumentDownloads.delete(path);if(button){button.disabled=wasDisabled;button.removeAttribute?.('aria-busy');}}
}
function downloadDealAct(id,num,trigger){
  if(!((typeof id==='number'&&Number.isSafeInteger(id)&&id>0)||(typeof id==='string'&&/^[1-9]\d*$/.test(id)&&Number.isSafeInteger(Number(id)))))return Promise.resolve(false);
  const deal=(typeof _deals!=='undefined'&&_deals.find(d=>Number(d.id)===Number(id)))||(typeof dealsData!=='undefined'&&dealsData.find(d=>Number(d.id)===Number(id)));
  const filename='act_'+_documentFilename(num||deal?.deal_number,Number(id))+'.pdf';
  const owner=user,token=getToken();
  return _downloadDealDocument('/api/deals/'+Number(id)+'/act.pdf?lang='+(lang==='ge'?'ge':'ru'),filename,'application/pdf',trigger).then(async saved=>{
    if(saved&&user===owner&&getToken()===token&&deal){
      deal.document_archive={issued:true,issued_at:deal.document_archive?.issued_at||null};
      if(typeof renderCabDeals==='function')renderCabDeals();
      try{
        const response=await fetch(API_BASE+'/api/deals/my',{method:'GET',headers:{Authorization:'Bearer '+token},credentials:'omit',redirect:'error',signal:AbortSignal.timeout(5000)});
        if(!response.ok||user!==owner||getToken()!==token)return saved;
        const data=await response.json();if(user!==owner||getToken()!==token)return saved;
        const archive=(Array.isArray(data.deals)?data.deals:[]).find(item=>Number(item.id)===Number(id))?.document_archive;
        if(archive?.issued===true&&typeof archive.issued_at==='string'&&Number.isFinite(new Date(archive.issued_at).getTime())){
          for(const list of[typeof _deals!=='undefined'?_deals:[],typeof dealsData!=='undefined'?dealsData:[]]){
            const item=list.find(item=>Number(item.id)===Number(id));if(item)item.document_archive={issued:true,issued_at:archive.issued_at};
          }
          if(typeof renderCabDeals==='function')renderCabDeals();
        }
      }catch(error){/* The saved PDF remains available; a later refresh retrieves its issue date. */}
    }
    return saved;
  });
}
function downloadPDF(id,num,trigger){return downloadDealAct(id,num,trigger);}
window.downloadDealAct=downloadDealAct;window.downloadPDF=downloadPDF;
async function rateDealDialog(id,num){
  const s=prompt('Оцените сделку '+num+'\nВведите оценку от 1 до 5:');
  if(s&&!isNaN(s)&&s>=1&&s<=5){
    const tk=getToken?getToken():localStorage.getItem('ch_token');
    await fetch(API_BASE+'/api/deals/'+id+'/rate',{method:'POST',headers:{'Authorization':'Bearer '+tk,'Content-Type':'application/json'},body:JSON.stringify({score:parseInt(s)})});
    showToast('✅ Спасибо за оценку!', '#2ecc71');loadDeals();
  }
}
async function exportDealsData(fmt){
  if(!['json','csv'].includes(fmt))return false;
  // БАГ-NEW-5: валидация дат
  var _fromEl = document.getElementById('exportFrom');
  var _toEl = document.getElementById('exportTo');
  var _fromVal = (_fromEl&&_fromEl.value) || exportDateFrom || '';
  var _toVal = (_toEl&&_toEl.value) || exportDateTo || '';
  if(!_fromVal || !_toVal){
    showToastWarn('⚠️ Укажите период (дата с и дата по)');
    return;
  }
  if(new Date(_fromVal) > new Date(_toVal)){
    showToastWarn('⚠️ Дата "по" не может быть раньше даты "с"');
    return;
  }
  const query=new URLSearchParams({format:fmt,from:_fromVal,to:_toVal});
  return _downloadDealDocument('/api/deals/export?'+query,'caucashub-deals-'+_documentFilename(_fromVal,'period')+'.'+fmt,fmt==='csv'?'text/csv':'application/json',null);
}

// Восстановление вкладки теперь в api.js → syncLoadsFromServer finally блок

// ═══ ЯНДЕКС КАРТА В МОДАЛЕ ═══
window.openRouteMap = function(){
  // Берём from/to из текущего открытого груза
  let from = '', to = '',fromLocation=null,toLocation=null;
  const cargo=window.currentCargoData||(window.allLoads&&window.allLoads.find(l=>l.id===(typeof currentCargoId!=='undefined'?currentCargoId:window.currentCargoId)));
  if(cargo){from=cargo.from2||cargo.from||'';to=cargo.to2||cargo.to||'';fromLocation=cargo.from_location;toLocation=cargo.to_location;}
  // fallback: читаем из mGrid
  if(!from || !to){
    const cells = document.querySelectorAll('#mGrid [data-cargo-endpoint-label]');
    if(cells.length >= 2){ from = cells[0].textContent.trim(); to = cells[1].textContent.trim(); }
  }
  if(!from || !to){ alert('Не указан маршрут'); return; }
  
  const block = document.getElementById('routeMapBlock');
  if(!block) return;
  
  if(block.style.display !== 'none'){
    block.style.display = 'none';
    if(_routeMap){ _routeMap.destroy(); _routeMap=null; }
    const _mapBtn2 = document.querySelector('[onclick="openRouteMap()"]'); if(_mapBtn2) _mapBtn2.textContent = (TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_show_route||'🗺️ Показать маршрут на карте';
    return;
  }
  
  block.style.display = 'block';
  var _T = (TRANSLATIONS[lang]||TRANSLATIONS['ru']); document.querySelector('[onclick="openRouteMap()"]').textContent = '🗺️ ' + (_T.map_hide||'Скрыть карту');
  
  if(_routeMap){ _routeMap.destroy(); _routeMap=null; }
  
  var mapEl = document.getElementById('routeMapModal');
  mapEl.innerHTML='<div style="padding:30px;text-align:center;color:#aaa;font-size:14px">⏳ Загружаем карту...</div>';
  
  // fix: убираем бесконечный _initMap loop — используем loadYmapsLazy напрямую (с лимитом 6 сек)
  loadYmapsLazy(function(){
    ymaps.ready(function(){
      mapEl.innerHTML='';
      _routeMap = new ymaps.Map('routeMapModal', {center:[41.7151,44.8271],zoom:7});
      const selectedMap=_routeMap;
      const current=()=>_routeMap===selectedMap&&block.style.display!=='none'&&(!cargo||window.currentCargoData===cargo||!window.currentCargoData);
      const locate=(location,text)=>location&&Number.isFinite(Number(location.lat))&&Number.isFinite(Number(location.lon))
        ?Promise.resolve([Number(location.lat),Number(location.lon)])
        :ymaps.geocode(text,{results:1}).then(result=>result.geoObjects.get(0)?.geometry?.getCoordinates());
      locate(fromLocation,from).then(fromCoords=>locate(toLocation,to).then(toCoords=>{
        if(!current()||!fromCoords||!toCoords)return;
        const route=new ymaps.multiRouter.MultiRoute({referencePoints:[fromCoords,toCoords],params:{routingMode:'auto'}},
          {wayPointFinishIconColor:'#e74c3c',routeActiveStrokeWidth:5,routeActiveStrokeColor:'#f7b731'});
        selectedMap.geoObjects.add(route);
        route.model.events.add('requestsuccess',()=>{if(current())selectedMap.setBounds(route.getBounds(),{checkZoomRange:true,zoomMargin:40});});
        route.model.events.add('requestfail',()=>{if(current())mapEl.innerHTML='<div style="padding:24px">'+(lang==='ge'?'საავტომობილო მარშრუტი მიუწვდომელია':'Дорожный маршрут недоступен')+'</div>';});
      })).catch(()=>{if(current())mapEl.innerHTML='<div style="padding:24px">Не удалось построить маршрут</div>';});
    });
  }, function(errMsg) {
    // Яндекс недоступен (макс 6 сек ожидания) — показываем сообщение
    mapEl.innerHTML = '<div style="text-align:center;padding:30px;color:#e74c3c;font-size:14px">🗺️ Карта недоступна — Яндекс не отвечает</div>';
  });
}


// Явно регистрируем все функции как глобальные
window.showSection = showSection;
window.setScope = setScope;
window.setLang = setLang;
window.openAuth = openAuth;
window.switchAuth = switchAuth;
// ── DEMO NOTICE MODAL (ADR-012) ────────────────────────
function openDemoNotice(){
  const T = (typeof TRANSLATIONS !== 'undefined' && TRANSLATIONS[typeof lang!=='undefined'?lang:'ru']) || {};
  const titleEl = document.getElementById('demoNoticeTitle');
  const textEl  = document.getElementById('demoNoticeText');
  const dismissEl = document.getElementById('demoNoticeDismiss');
  const regEl   = document.getElementById('demoNoticeRegister');
  if(lang === 'ge'){
    if(titleEl) titleEl.textContent = 'დემო-განცხადება';
    if(textEl)  textEl.textContent  = 'ეს არის სადემო განცხადება. დარეგისტრირდით და მოძებნეთ რეალური ტვირთები.';
    if(dismissEl) dismissEl.textContent = 'გასაგებია';
    if(regEl)   regEl.textContent   = 'რეგისტრაცია';
  } else {
    if(titleEl) titleEl.textContent = 'Демо-объявление';
    if(textEl)  textEl.textContent  = 'Это демо-объявление. Зарегистрируйтесь и ищите реальные грузы.';
    if(dismissEl) dismissEl.textContent = 'Понятно';
    if(regEl)   regEl.textContent   = 'Регистрация';
  }
  var _dnOvr = document.getElementById('demoNoticeOverlay'); _dnOvr.classList.add('on'); var _dnMdl = _dnOvr.querySelector('.modal'); if(_dnMdl) trapFocus(_dnMdl);
}
window.openDemoNotice = openDemoNotice;

window.doLogout = doLogout;
window.openPostLoad = openPostLoad;
window.doPostLoad = doPostLoad;
window.openCargo = openCargo;
window.doRespond = doRespond;
window.showCabinet = showCabinet;
window.switchCabTab = switchCabTab;
window.filterLoads = filterLoads;
window.openPostTruck = openPostTruck;
window.doPostTruck = doPostTruck;
window.deleteMyLoad = deleteMyLoad;
window.editMyLoad = editMyLoad;
window.saveEditedLoad = saveEditedLoad;
window.acceptResponse = acceptResponse;
window.rejectResponse = rejectResponse;
window.openProfile = openProfile;
window.showForgotForm = showForgotForm;
window.closeModal = closeModal;
window.closeOverlay = closeOverlay;
window.openPaywall = openPaywall;
window.showPhone = showPhone;
window.callTruck = callTruck;
window.deleteMyTruck = deleteMyTruck;
window.filterByCountry = filterByCountry;
window.selectRegType = selectRegType;
window.backToStep1 = backToStep1;
window.openDrop = openDrop;
window.closeDrop = closeDrop;
window.selectCity = selectCity;
window.addrSearch = addrSearch;
window.selectAddr = selectAddr;
window.closeAddrDrop = closeAddrDrop;
window.showRouteMap = showRouteMap;
window.closeMap = closeMap;
window.updateFormForIntl = updateFormForIntl;
window.syncDateMin = syncDateMin;
window.renderLoads = renderLoads;
window.clearNotifs = clearNotifs;
window.toggleNotifPanel = toggleNotifPanel;

// Дополнительные регистрации (правильные имена)
window.doLogin = doLogin;
window.doRegister = doRegister;
window.cancelMyResponse = cancelMyResponse;
window.doForgotStep1 = doForgotStep1;
window.doForgotStep2 = doForgotStep2;

// Recovery resend cooldown applies only after a confirmed request.
let _resendTimer=null;
const _resendCooldowns=new Map();
function _resendRemaining(email){return Math.max(0,Math.ceil(((_resendCooldowns.get(email)||0)-Date.now())/1000));}
function _resendTick(){
  if(document.getElementById('formForgot')?.style.display!=='block'||!document.getElementById('authOverlay')?.classList.contains('on')){
    clearInterval(_resendTimer);_resendTimer=null;return;
  }
  _updateResendCooldown();
}
function _updateResendCooldown(){
  const email=_forgotEmail||document.getElementById('forgotEmail')?.value.trim()||'';
  const left=_resendRemaining(email),button=document.getElementById('btnResendCode');
  const count=document.getElementById('resendCountdown'),text=document.getElementById('resendCooldownText');
  if(button)button.disabled=left>0||!!(_forgotSending?.revision===_recoveryRevision);
  if(count)count.textContent=String(left);
  if(text)text.style.display=left>0?'':'none';
  if(left<=0&&_resendTimer!==null){clearInterval(_resendTimer);_resendTimer=null;}
  else if(left>0&&_resendTimer===null&&document.getElementById('formForgot')?.style.display==='block')_resendTimer=setInterval(_resendTick,1000);
}
function _startResendCooldown(seconds,email=_forgotEmail){
  _resendCooldowns.set(email,Date.now()+seconds*1000);_updateResendCooldown();
}
async function doResendCode(){
  if(!_forgotEmail||_resendRemaining(_forgotEmail)>0)return;
  document.getElementById('forgotEmail').value=_forgotEmail;
  await doForgotStep1();
}
window.doResendCode=doResendCode;
window.changePassword=changePassword;

window.dealAction = dealAction;
window.confirmDelivery = confirmDelivery;
window.exportDealsData = typeof exportDealsData !== 'undefined' ? exportDealsData : function(){};

// ── TELEGRAM CONNECT ──────────────────────────────────
let _telegramPoll=null, _telegramRevision=0, _telegramConnecting=null;
function _telegramSession(){
  const token=typeof getToken==='function'?getToken():null;
  return user&&token?{owner:user,token,revision:_telegramRevision}:null;
}
function _telegramCurrent(session){
  return !!session&&user===session.owner&&getToken()===session.token&&_telegramRevision===session.revision;
}
function _clearTelegramPoll(){if(_telegramPoll!==null)clearInterval(_telegramPoll);_telegramPoll=null;}
function _stopTelegramPolling(){
  _telegramRevision++;_clearTelegramPoll();_telegramConnecting=null;
  const button=document.getElementById('tgConnectBtn');
  if(button){button.disabled=false;button.textContent=lang==='ge'?'📲 Telegram-ის დაკავშირება':'📲 Подключить Telegram';}
}
async function _telegramRequest(route,method,session){
  if(!_telegramCurrent(session))return null;
  const response=await fetch(API_BASE+route,{method,headers:{Authorization:'Bearer '+session.token}});
  const payload=response.ok?await response.json():null;
  return _telegramCurrent(session)?payload:null;
}
async function connectTelegram(){
  if(_telegramConnecting&&_telegramCurrent(_telegramConnecting))return;
  if(!_telegramSession())return;
  _stopTelegramPolling();
  const session=_telegramSession(),button=document.getElementById('tgConnectBtn');
  _telegramConnecting=session;
  if(button){button.disabled=true;button.textContent=lang==='ge'?'⏳ ბმულის შექმნა...':'⏳ Генерируем ссылку...';}
  try{
    const payload=await _telegramRequest('/api/tg/generate-link','POST',session);
    if(!_telegramCurrent(session))return;
    let link=null;
    try{
      const parsed=new URL(payload?.link);
      if(parsed.protocol==='https:'&&parsed.hostname==='t.me'&&!parsed.username&&!parsed.password&&/^\/[A-Za-z0-9_]+$/.test(parsed.pathname)&&parsed.searchParams.get('start'))link=parsed.href;
    }catch(e){}
    if(!link){showToastWarn(lang==='ge'?'ბმულის შექმნა ვერ მოხერხდა':'Не удалось создать ссылку Telegram');return;}
    window.open(link,'_blank');
    let attempts=0,checking=false;
    _telegramPoll=setInterval(async()=>{
      if(!_telegramCurrent(session)||++attempts>20){_stopTelegramPolling();return;}
      if(checking)return;
      checking=true;
      try{
        const status=await _telegramRequest('/api/tg/status','GET',session);
        if(_telegramCurrent(session)&&status?.linked===true){
          _clearTelegramPoll();_renderTgStatus(true);
          pushNotif(lang==='ge'?'✅ Telegram დაკავშირებულია':'✅ Telegram подключён',
            lang==='ge'?'შეტყობინებებს მიიღებთ Telegram-ში':'Теперь вы получаете уведомления в Telegram',[]);
        }
      }catch(e){}finally{checking=false;}
    },3000);
  }catch(e){
    if(_telegramCurrent(session))showToastWarn(lang==='ge'?'კავშირის შეცდომა':'Ошибка соединения');
  }finally{
    if(_telegramConnecting===session)_telegramConnecting=null;
    if(_telegramCurrent(session)&&button){button.disabled=false;button.textContent=lang==='ge'?'📲 Telegram-ის დაკავშირება':'📲 Подключить Telegram';}
  }
}
async function unlinkTelegram(){
  if(!_telegramSession()||!confirm(lang==='ge'?'გამორთოთ Telegram შეტყობინებები?':'Отключить Telegram-уведомления?'))return;
  _stopTelegramPolling();const session=_telegramSession();
  try{
    const payload=await _telegramRequest('/api/tg/unlink','DELETE',session);
    if(!_telegramCurrent(session))return;
    if(payload?.ok!==true){showToastWarn(lang==='ge'?'Telegram-ის გათიშვა ვერ მოხერხდა':'Не удалось отключить Telegram');return;}
    _renderTgStatus(false);
    pushNotif(lang==='ge'?'ℹ️ Telegram გამორთულია':'ℹ️ Telegram отключён',
      lang==='ge'?'Telegram შეტყობინებები გამორთულია':'Уведомления в Telegram отключены',[]);
  }catch(e){if(_telegramCurrent(session))showToastWarn(lang==='ge'?'კავშირის შეცდომა':'Ошибка соединения');}
}
function _renderTgStatus(linked,unavailable=false){
  const button=document.getElementById('tgConnectBtn'),block=document.getElementById('tgLinkedBlock');
  const notice=document.getElementById('tgStatusUnavailable');
  if(notice)notice.hidden=!unavailable;
  if(button)button.style.display=linked===false?'block':'none';
  if(block)block.style.display=linked===true?'flex':'none';
}
let _telegramStatusRead=0;
async function _initTgStatus(){
  const read=++_telegramStatusRead;
  _renderTgStatus(null);
  const session=_telegramSession();if(!session)return;
  let status;
  try{status=await _telegramRequest('/api/tg/status','GET',session);}catch(e){}
  if(read!==_telegramStatusRead||!_telegramCurrent(session))return;
  if(typeof status?.linked==='boolean')_renderTgStatus(status.linked);
  else _renderTgStatus(null,true);
}
window.connectTelegram=connectTelegram;
window.unlinkTelegram=unlinkTelegram;

// Язык восстанавливается раньше — см. блок перед syncLoadsFromServer

// ═══ ADVERTISING SYSTEM ═══
// Данные рекламы — редактируй этот массив чтобы добавить/убрать баннеры
const ADS = [
  // Пример записи (пока пусто — показывает блок только если есть реклама):
  // {
  //   id: 1,
  //   logo: '🏢',        // emoji или URL картинки
  //   logoUrl: '',       // если есть URL картинки
  //   title: 'Название компании — краткий заголовок',
  //   desc: 'Описание услуги · Город · от ₾XXX',
  //   btnText: 'Узнать →',
  //   url: 'https://example.com',
  //   bgColor: '#fff8e6',   // цвет фона слайда
  //   type: 'top',          // 'top' = топ-баннер, 'native' = нативная карточка
  //   nativePosition: 8,    // для native: после какого груза показывать
  // }
];

// ── Топ-баннер ротатор ─────────────────────────────────────────────
function _initAdBanner() {
  const topAds = ADS.filter(a => a.type === 'top');
  const banner = document.getElementById('adBanner');
  const slides = document.getElementById('adSlides');
  const dots = document.getElementById('adDots');
  if (!banner || !slides || topAds.length === 0) return;

  banner.style.display = 'block';

  // Создаём слайды
  topAds.forEach((ad, i) => {
    const slide = document.createElement('div');
    slide.className = 'ad-slide' + (i === 0 ? ' active' : '');
    slide.style.background = ad.bgColor || '#fff8e6';
    slide.innerHTML = `
      <div class="ad-slide-logo">
        ${ad.logoUrl ? `<img src="${ad.logoUrl}" alt="">` : ad.logo || '📢'}
      </div>
      <div class="ad-slide-text">
        <div class="ad-slide-title">${ad.title}</div>
        <div class="ad-slide-desc">${ad.desc}</div>
      </div>
      <a href="${ad.url}" class="ad-slide-btn" target="_blank" rel="noopener">${ad.btnText || (TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_more||'Подробнее →'}</a>
    `;
    slides.appendChild(slide);

    // Точка-индикатор
    if (topAds.length > 1) {
      const dot = document.createElement('div');
      dot.className = 'ad-dot' + (i === 0 ? ' active' : '');
      dot.onclick = () => _showAdSlide(i);
      dots.appendChild(dot);
    }
  });

  // Автоматическая ротация каждые 5 секунд (fix: clearInterval при повторном вызове)
  if (topAds.length > 1) {
    if (window._adBannerInterval) clearInterval(window._adBannerInterval);
    let current = 0;
    window._adBannerInterval = setInterval(() => {
      current = (current + 1) % topAds.length;
      _showAdSlide(current);
    }, 5000);
  }
}

function _showAdSlide(idx) {
  const allSlides = document.querySelectorAll('.ad-slide');
  const allDots = document.querySelectorAll('.ad-dot');
  allSlides.forEach((s, i) => s.classList.toggle('active', i === idx));
  allDots.forEach((d, i) => d.classList.toggle('active', i === idx));
}

// ── Нативная реклама в списке грузов ──────────────────────────────
function _injectNativeAds(cargoItems) {
  const nativeAds = ADS.filter(a => a.type === 'native');
  if (nativeAds.length === 0) return cargoItems;

  const template = document.getElementById('adNativeTemplate');
  if (!template) return cargoItems;

  const result = [...cargoItems];
  // Вставляем нативные карточки в нужные позиции
  nativeAds.forEach(ad => {
    const pos = ad.nativePosition || 8;
    const card = template.content.cloneNode(true).querySelector('.ad-native-card');
    card.querySelector('.ad-native-title').textContent = ad.title;
    card.querySelector('.ad-native-desc').textContent = ad.desc;
    const btn = card.querySelector('.ad-native-btn');
    btn.href = ad.url;
    btn.textContent = ad.btnText || (TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_more||'Подробнее →';
    card.onclick = () => window.open(ad.url, '_blank');
    result.splice(Math.min(pos, result.length), 0, { _isAd: true, _el: card });
  });
  return result;
}

// Инициализируем при загрузке
setTimeout(_initAdBanner, 500);

// Экспортируем для использования в renderLoads
window._injectNativeAds = _injectNativeAds;
window.ADS = ADS;

// ── ADR-010: Удаление аккаунта ────────────────────────────────────────────────
function openDeleteAccountModal(){
  if(!getToken()){ openAuth('login'); return; }
  const inp = document.getElementById('deleteConfirmInput');
  if(inp) inp.value = '';
  const pwdInp = document.getElementById('deletePasswordInput');
  if(pwdInp) pwdInp.value = '';
  const btn = document.getElementById('btnDeleteConfirm');
  if(btn){ btn.disabled = true; btn.style.opacity = '0.5'; btn.style.cursor = 'not-allowed'; }
  closeModal('settingsOverlay');
  var _daOvr = document.getElementById('deleteAccountOverlay'); _daOvr.classList.add('on'); var _daMdl = _daOvr.querySelector('.modal'); if(_daMdl) trapFocus(_daMdl);
}

function checkDeleteConfirm(){
  const val = (document.getElementById('deleteConfirmInput')?.value || '').trim();
  const pwd = (document.getElementById('deletePasswordInput')?.value || '').trim();
  const btn = document.getElementById('btnDeleteConfirm');
  if(!btn) return;
  const ok = (val === 'УДАЛИТЬ') && pwd.length > 0;
  btn.disabled = !ok;
  btn.style.opacity = ok ? '1' : '0.5';
  btn.style.cursor = ok ? 'pointer' : 'not-allowed';
}

async function doDeleteAccount(){
  const owner=user,token=getToken();
  if(!owner||!token)return;
  const btn = document.getElementById('btnDeleteConfirm');
  const val = (document.getElementById('deleteConfirmInput')?.value || '').trim();
  const pwd = (document.getElementById('deletePasswordInput')?.value || '').trim();
  if(val !== 'УДАЛИТЬ'){
    showToastWarn('⚠️ Введите слово УДАЛИТЬ для подтверждения');
    return;
  }
  if(!pwd){ alert('⚠️ Введите текущий пароль'); return; }
  if(btn){ btn.textContent = '⏳ Удаляем...'; btn.disabled = true; }

  try {
    const r = await fetch('https://api-production-f3ea.up.railway.app/api/users/me', {
      method: 'DELETE',
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation: 'УДАЛИТЬ', current_password: pwd })
    });
    const data = await r.json();
    if(user!==owner||getToken()!==token)return;

    if(r.status === 429){
      const pwdErr = document.getElementById('deletePasswordError');
      if(pwdErr){ pwdErr.textContent = '⏳ Слишком много попыток. Попробуйте через час.'; pwdErr.style.display='block'; }
      else { alert('⏳ Слишком много попыток удаления. Попробуйте через час.'); }
      if(btn){ btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_delete_confirm||'Подтвердить удаление'; btn.disabled=false; }
      return;
    }
    // CONTRACT-1: handle 422 Pydantic validation (e.g. password too short)
    if(r.status === 422){
      const field = data?.detail?.[0]?.loc?.join('.') || '';
      const detailMsg = data?.detail?.[0]?.msg || 'проверьте введённые данные';
      showToastWarn('⚠️ Ошибка валидации: ' + detailMsg);
      if(btn){ btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_delete_confirm||'Подтвердить удаление'; btn.disabled=false; }
      return;
    }
    if(r.status === 400 && data?.detail?.active_deal_ids){
      const ids = data.detail.active_deal_ids.join(', ');
      showToastWarn('❌ ' + data.detail.message + ' Активные сделки: #' + ids);
      if(btn){ btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_delete_confirm||'Подтвердить удаление'; btn.disabled=false; }
      return;
    }
    if(r.status === 400 && typeof data?.detail === 'string' && data.detail.includes('пароль')){
      const pwdErr = document.getElementById('deletePasswordError');
      if(pwdErr){ pwdErr.textContent = '❌ ' + data.detail; pwdErr.style.display='block'; }
      else { alert('❌ ' + data.detail); }
      if(btn){ btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_delete_confirm||'Подтвердить удаление'; btn.disabled=false; }
      return;
    }
    if(!r.ok){
      const msg = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
      showToastWarn('❌ ' + msg);
      if(btn){ btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_delete_confirm||'Подтвердить удаление'; btn.disabled=false; }
      return;
    }

    // Успешное удаление — чистим сессию
    if(typeof doLogout==='function')doLogout('local');
    else if(setToken(null)!==false)localStorage.removeItem('ch_user');
    closeModal('deleteAccountOverlay');
    // Показываем прощальное сообщение и редирект на главную
    const msg = document.createElement('div');
    msg.innerHTML = `
      <div style="position:fixed;inset:0;background:rgba(0,0,0,0.8);z-index:99999;display:flex;align-items:center;justify-content:center">
        <div style="background:#fff;border-radius:16px;padding:40px;text-align:center;max-width:400px">
          <div style="font-size:48px;margin-bottom:16px">👋</div>
          <h3 style="margin:0 0 8px">Аккаунт удалён</h3>
          <p style="color:#666;margin:0 0 24px">Ваши данные анонимизированы. До свидания!</p>
          <button onclick="location.reload()" style="background:#f7b731;color:#1a1a2e;border:none;padding:12px 24px;border-radius:8px;font-weight:800;font-size:15px;cursor:pointer">На главную</button>
        </div>
      </div>`;
    document.body.appendChild(msg);
    setTimeout(()=>location.reload(), 3000);

  } catch(e) {
    showToastWarn('❌ Ошибка сети. Попробуйте ещё раз.');
    if(btn){ btn.textContent=(TRANSLATIONS[lang]||TRANSLATIONS['ru']).btn_delete_confirm||'Подтвердить удаление'; btn.disabled=false; }
  }
}

window.openDeleteAccountModal = openDeleteAccountModal;
window.checkDeleteConfirm = checkDeleteConfirm;
window.doDeleteAccount = doDeleteAccount;

// ── Фикс 3: Смена телефона с подтверждением (4.6.4) ────────────────────────
let _phoneChangeRevision=0;
function _phoneError(step,message=''){
  const el=document.getElementById('phoneChangeErr'+step);
  if(el){el.textContent=message;el.style.display=message?'':'none';}
}
function _phoneBusy(step,busy){
  const button=document.getElementById(step===1?'btnPhoneSend':'btnPhoneConfirm');
  const input=document.getElementById(step===1?'sPhoneNew':'sPhoneCode');
  if(input)input.readOnly=busy;
  if(!button)return;
  button.disabled=busy;
  const ge=lang==='ge';
  if(step===1)button.textContent=busy?(ge?'იგზავნება…':'Отправляем…'):(ge?'კოდის ელფოსტაზე გაგზავნა':'Отправить код на почту');
  else button.textContent=busy?(ge?'მოწმდება…':'Проверяем…'):(ge?'დადასტურება':'Подтвердить');
}
function _phoneFailure(step,status,detail){
  const ge=lang==='ge';
  if(status===401||status===403)return ge?'ხელახლა შედით ანგარიშში.':'Войдите в аккаунт повторно.';
  if(status===429)return ge?'ძალიან ბევრი მოთხოვნაა. მოგვიანებით სცადეთ ხელახლა.':'Слишком много запросов. Попробуйте позже.';
  if(step===1){
    if(status===422)return ge?'შეამოწმეთ ტელეფონის ნომერი.':'Проверьте номер телефона.';
    if(status===400)return ge?'ამ ნომრის გამოყენება შეუძლებელია.':'Этот номер нельзя использовать.';
    if(status===409)return ge?'მოთხოვნა აღარ არის აქტუალური. თავიდან სცადეთ.':'Запрос устарел. Повторите его.';
    if(status===503&&detail==='Нет email для подтверждения смены телефона.')return ge?'ნომრის დასადასტურებლად საჭიროა ელფოსტა. მიმართეთ მხარდაჭერას.':'Для подтверждения номера нужна почта. Обратитесь в поддержку.';
    return ge?'კოდის გაგზავნა ვერ მოხერხდა. მოგვიანებით სცადეთ ხელახლა.':'Не удалось отправить код. Попробуйте позже.';
  }
  if(status===400||status===422)return ge?'კოდი არასწორია ან ვადა გაუვიდა. შეამოწმეთ კოდი ან მოითხოვეთ ახალი.':'Код неверный или устарел. Проверьте его или запросите новый.';
  return ge?'ნომრის ცვლილება ვერ დადასტურდა. შეამოწმეთ პროფილი.':'Не удалось подтвердить смену номера. Проверьте профиль.';
}
function closePhoneChange(){
  _phoneChangeRevision++;
  const block=document.getElementById('phoneChangeBlock');
  if(block)block.style.display='none';
  for(const id of ['sPhoneNew','sPhoneCode']){
    const field=document.getElementById(id);if(field)field.value='';
  }
  for(const step of [1,2]){_phoneError(step);_phoneBusy(step,false);}
}
window.closePhoneChange=closePhoneChange;
function openPhoneChange(){
  closePhoneChange();
  document.getElementById('phoneChangeBlock').style.display='';
  document.getElementById('phoneChangeStep1').style.display='';
  document.getElementById('phoneChangeStep2').style.display='none';
}
window.openPhoneChange=openPhoneChange;

async function _submitPhoneStep(step){
  const first=step===1;
  const input=document.getElementById(first?'sPhoneNew':'sPhoneCode');
  const value=input?.value.trim()||'';
  if(input?.readOnly)return;
  if(first&&!value)return _phoneError(step,lang==='ge'?'შეიყვანეთ ახალი ნომერი.':'Введите новый номер телефона.');
  if(!first&&!/^[0-9]{6}$/.test(value))return _phoneError(step,lang==='ge'?'შეიყვანეთ 6-ნიშნა კოდი.':'Введите шестизначный код.');
  const owner=user,token=getToken(),revision=_phoneChangeRevision;
  if(!owner||!token)return _phoneError(step,_phoneFailure(step,401));
  const current=()=>user===owner&&getToken()===token&&revision===_phoneChangeRevision;
  _phoneError(step);_phoneBusy(step,true);
  try{
    const response=await fetch(API_BASE+'/api/users/me/'+(first?'request-phone-change':'confirm-phone-change'),{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(first?{new_phone:value}:{code:value})
    });
    const data=await response.json().catch(()=>null);
    if(!current()||input.value.trim()!==value)return;
    if(first&&response.ok&&data?.ok!==false&&typeof data?.message==='string'&&data.message.trim()){
      document.getElementById('phoneChangeStep1').style.display='none';
      document.getElementById('phoneChangeStep2').style.display='';
      return;
    }
    if(!first&&response.ok&&data?.ok===true&&typeof data.phone==='string'&&data.phone.trim()){
      document.getElementById('sPhone').value=data.phone;
      owner.phone=data.phone;_lsSet('ch_user',JSON.stringify(owner));
      closePhoneChange();
      pushNotif(lang==='ge'?'✅ ტელეფონის ნომერი შეიცვალა':'✅ Телефон изменён',
        lang==='ge'?'პროფილი განახლდა':'Профиль обновлён',[]);
      return;
    }
    _phoneError(step,_phoneFailure(step,response.status,data?.detail));
  }catch(e){
    if(current())_phoneError(step,lang==='ge'?'კავშირის შეცდომა. სცადეთ ხელახლა.':'Ошибка соединения. Повторите попытку.');
  }finally{
    if(current())_phoneBusy(step,false);
  }
}
async function sendPhoneCode(){
  return _submitPhoneStep(1);
}
window.sendPhoneCode=sendPhoneCode;
async function confirmPhoneCode(){
  return _submitPhoneStep(2);
}
window.confirmPhoneCode=confirmPhoneCode;

// ── 3.8.3: Глобальный Escape handler — закрывает верхнюю открытую модалку ──
document.addEventListener('keydown', function(e) {
  if (e.key !== 'Escape') return;
  // Закрываем первую найденную открытую модалку в порядке приоритета
  const modalOrder = [
    'deleteAccountOverlay',
    'cargoOverlay',
    'postOverlay',
    'settingsOverlay',
    'authOverlay',
    'profileOverlay',
    'analyticsOverlay',
    'paywallOverlay',
    'mapOverlay',
    'postTruckOverlay',
    'rulesOverlay',
    'rulesModal',
  ];
  for (const id of modalOrder) {
    const el = document.getElementById(id);
    if (el && el.classList.contains('on')) {
      if(id==='settingsOverlay'&&globalThis.accountSettings)globalThis.accountSettings.requestClose();
      else el.classList.remove('on');
      break;
    }
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ПОДПИСКИ НА МАРШРУТЫ (ADR-014 Этап 3 — UI)
// ══════════════════════════════════════════════════════════════════════════════

var _subscriptions = [];

async function loadSubscriptions() {
  var tk = typeof getToken==='function' ? getToken() : localStorage.getItem('ch_token');
  const owner=user,current=()=>user===owner&&getToken()===tk;
  if(!owner)return;
  if(!tk) { console.warn('[SUB] no token, skip'); return; }
  try {
    var r = await fetch(API_BASE + '/api/subscriptions/', {headers:{'Authorization':'Bearer '+tk}});
    var d = await r.json();
    if(!r.ok||!current())return;
    // removed console.log
    _subscriptions = d.subscriptions || [];
    renderSubscriptions();
  } catch(e) {
    console.warn('[SUB] loadSubscriptions error', e);
  }
}

function renderSubscriptions() {
  var list = document.getElementById('subscriptionsList');
  if(!list) { console.warn('[SUB] subscriptionsList not found in DOM'); return; }
  // removed console.log
  if(!_subscriptions.length) {
    list.innerHTML = '<div class="cab-empty"><div class="cab-empty-icon">🔔</div>' + '<div class="cab-empty-title">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).sub_empty_title||'Нет подписок') + '</div><div class="cab-empty-sub">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).sub_empty_sub||'Подпишитесь на маршрут — получите уведомление когда появится новый груз') + '</div></div>';
    return;
  }
  var html = '';
  _subscriptions.forEach(function(s) {
    var statusColor = s.is_active ? '#2ecc71' : '#aaa';
    var _T2 = TRANSLATIONS[lang]||TRANSLATIONS['ru'];
    var statusText  = s.is_active ? (_T2.sub_status_active||'Активна') : (_T2.sub_status_inactive||'Отключена');
    var channels = [];
    if(s.notify_tg)    channels.push('TG');
    if(s.notify_email) channels.push('Email');
    var filters = [];
    if(s.truck_type)   filters.push(s.truck_type);
    if(s.max_weight_t) filters.push((_T2.filter_up_to||'до ')+s.max_weight_t+(_T2.unit_t||' т'));
    html += '<div style="background:#fff;border:1px solid #e8eaf0;border-radius:10px;padding:14px;margin-bottom:10px;position:relative">';
    html += '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">';
    html += '<div style="font-size:15px;font-weight:700;color:#1a1a2e">'+(typeof translateCity==='function'?translateCity(s.from_city):esc(s.from_city))+' → '+(typeof translateCity==='function'?translateCity(s.to_city):esc(s.to_city))+'</div>';
    html += '<span style="font-size:11px;color:'+statusColor+';font-weight:600">● '+statusText+'</span>';
    html += '</div>';
    if(filters.length) {
      html += '<div style="font-size:12px;color:#888;margin-bottom:6px">'+filters.join(' · ')+'</div>';
    }
    html += '<div style="font-size:12px;color:#aaa;margin-bottom:10px">' + (_T2.sub_notify_label||'Уведомления') + ': '+(channels.join(', ')||(_T2.sub_notify_none||'нет'))+'</div>';
    html += '<div style="display:flex;gap:8px">';
    if(s.is_active) {
      html += '<button onclick="toggleSubscription('+s.id+',false)" style="flex:1;background:#f0f2f5;border:none;padding:7px;border-radius:8px;font-size:12px;cursor:pointer;color:#666">⏸ ' + (_T2.btn_disable||'Отключить') + '</button>';
    } else {
      html += '<button onclick="toggleSubscription('+s.id+',true)" style="flex:1;background:#e8f8f0;border:none;padding:7px;border-radius:8px;font-size:12px;cursor:pointer;color:#2ecc71;font-weight:600">▶ ' + (_T2.btn_enable||'Включить') + '</button>';
    }
    html += '<button onclick="deleteSubscription('+s.id+')" style="flex:1;background:#fff5f5;border:1px solid #ffd5d5;padding:7px;border-radius:8px;font-size:12px;cursor:pointer;color:#e74c3c">🗑 ' + (_T2.btn_delete||'Удалить') + '</button>';
    html += '</div>';
    html += '</div>';
  });
  list.innerHTML = html;
}

// Нормализует название города: грузинский → русский (для хранения в БД)
function _cityToRu(name) {
  if(!name) return name;
  if(!/[\u10d0-\u10ff]/.test(name)) return name; // уже не грузинский
  var found = (typeof CITIES!=='undefined'?CITIES:[]).find(function(c){ return c.nameGe && c.nameGe === name.trim(); });
  return found ? found.name : name;
}

window.createSubscription = async function() {
  var fromCity = _cityToRu((document.getElementById('subFromCity')||{}).value||(window._subFromValue||''));
  var toCity   = _cityToRu((document.getElementById('subToCity')||{}).value||(window._subToValue||''));
  var errEl    = document.getElementById('subError');
  if(!fromCity.trim() || !toCity.trim()) {
    if(errEl){ errEl.textContent='Заполните города Откуда и Куда'; errEl.style.display='block'; }
    return;
  }
  if(errEl) errEl.style.display='none';
  var tk = typeof getToken==='function' ? getToken() : localStorage.getItem('ch_token');
  if(!tk){ openAuth('login'); return; }
  var payload = {
    from_city:    fromCity.trim(),
    to_city:      toCity.trim(),
    notify_tg:    (document.getElementById('subNotifyTg')||{}).checked !== false,
    notify_email: !!((document.getElementById('subNotifyEmail')||{}).checked),
    truck_type:   (document.getElementById('subTruckType')||{}).value || null,
    max_weight_t: parseInt((document.getElementById('subMaxWeight')||{}).value)||null,
  };
  if(!payload.truck_type) delete payload.truck_type;
  if(!payload.max_weight_t) delete payload.max_weight_t;
  try {
    var r = await fetch(API_BASE + '/api/subscriptions/', {
      method:'POST',
      headers:{'Authorization':'Bearer '+tk,'Content-Type':'application/json'},
      body: JSON.stringify(payload)
    });
    var d = await r.json();
    if(r.status === 201) {
      // Сбрасываем форму
      if(document.getElementById('subFromCity')) document.getElementById('subFromCity').value='';
      if(document.getElementById('subToCity'))   document.getElementById('subToCity').value='';
      if(document.getElementById('subMaxWeight')) document.getElementById('subMaxWeight').value='';
      if(document.getElementById('subTruckType')) document.getElementById('subTruckType').value='';
      window._subFromValue=''; window._subToValue='';
      await loadSubscriptions();
      pushNotif('✅ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).sub_created||'Подписка создана'), fromCity+' → '+toCity, []);
    } else {
      if((r.status===400 && typeof d.detail==='string' && d.detail.startsWith('Превышен лимит подписок')) ||
         (r.status===403 && d.detail?.error==='limit_exceeded')) {
        if(errEl){ errEl.textContent=(TRANSLATIONS[lang]||TRANSLATIONS.ru).free_route_limit; errEl.style.display='block'; }
        else showLimitModal({resource:'subscriptions'});
      } else {
        var msg = d.detail || ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).err_create_sub||'Ошибка создания подписки');
        if(typeof msg==='object') msg = JSON.stringify(msg);
        if(errEl){ errEl.textContent=msg; errEl.style.display='block'; }
      }
      // Даже при ошибке (409 дубликат и др.) — перезагрузить список,
      // чтобы показать уже существующие подписки
      await loadSubscriptions();
    }
  } catch(e) {
    if(errEl){ errEl.textContent='Ошибка сети. Попробуйте ещё раз.'; errEl.style.display='block'; }
  }
};

window.toggleSubscription = async function(subId, active) {
  var tk = typeof getToken==='function' ? getToken() : localStorage.getItem('ch_token');
  if(!tk) return;
  try {
    await fetch(API_BASE + '/api/subscriptions/'+subId, {
      method:'PATCH',
      headers:{'Authorization':'Bearer '+tk,'Content-Type':'application/json'},
      body: JSON.stringify({is_active: active})
    });
    await loadSubscriptions();
  } catch(e) {}
};

window.deleteSubscription = async function(subId) {
  if(!confirm((TRANSLATIONS[lang]||TRANSLATIONS['ru']).confirm_delete_sub||'Удалить подписку?')) return;
  var tk = typeof getToken==='function' ? getToken() : localStorage.getItem('ch_token');
  if(!tk) return;
  try {
    await fetch(API_BASE + '/api/subscriptions/'+subId, {
      method:'DELETE',
      headers:{'Authorization':'Bearer '+tk}
    });
    await loadSubscriptions();
    pushNotif('ℹ️ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).sub_deleted||'Подписка удалена'), '', []);
  } catch(e) {}
};

// ══════════════════════════════════════════════════════════════════════════════
// ЛЕНТА ТРАНСПОРТА (ADR-016 Этап 4 — UI)
// ══════════════════════════════════════════════════════════════════════════════

var _transportOffers = [];
var _transportTotal  = 0;
var _transportErrorKey = null;
var _transportFetchCtrl = null; // AbortController для отмены предыдущего fetch
var _transportRendering = false; // guard против concurrent renders
var _transportRequestRevision = 0;
var _transportLoading = false;  // флаг: запрос в процессе (предотвращает concurrent calls)

window.filterAndLoadTransport = async function() {
  var from = (document.getElementById('tFilterFrom') || {}).value || '';
  var to   = (document.getElementById('tFilterTo')   || {}).value || '';
  var type = (document.getElementById('tFilterType') || {}).value || '';
  await loadTransportOffers(from, to, type);
};

window.loadTransportOffers = async function(fromCity, toCity, truckType, offset) {
  var request=++_transportRequestRevision;
  if(_transportFetchCtrl) { try { _transportFetchCtrl.abort(); } catch(e){} }
  var controller=typeof AbortController!=='undefined'?new AbortController():null;
  _transportFetchCtrl=controller;
  _transportLoading=true;
  _transportErrorKey=null;
  _cancelTransportRender();
  var section=document.getElementById('sec-trucks');
  var isCurrent=function(){return request===_transportRequestRevision;};
  var isVisible=function(){return !section||section.classList.contains('active');};
  var list=document.getElementById('transportList');
  var cnt=document.getElementById('transportCount');
  if(isVisible())listingOrder([],true);
  if(cnt&&isVisible()) cnt.textContent='';
  if(list&&isVisible()) list.innerHTML='<div style="text-align:center;padding:40px;color:#aaa">'+esc((TRANSLATIONS[lang]||TRANSLATIONS.ru).transport_loading||'⏳ Загружаем...')+'</div>';
  var params=transportSearchParams(fromCity,toCity,truckType,offset);
  var timer;
  function showError(key){
    if(!isCurrent()) return;
    // A later language switch must not restore offers from the previous filter.
    _transportOffers=[];
    _transportTotal=0;
    _transportErrorKey=key||'transport_load_err';
    if(isVisible()) renderTransportOffers();
  }
  try {
    var result=await Promise.race([
      (async function(){
        var response=await fetch(API_BASE+'/api/transport/?'+params.toString(),controller?{signal:controller.signal}:{});
        var data=response.ok?await response.json():null;
        return {response:response,data:data};
      })(),
      new Promise(function(_,reject){
        timer=setTimeout(function(){
          var error=new Error('Transport request timed out');error.name='TimeoutError';
          reject(error);
          if(controller) controller.abort();
        },8000);
      })
    ]);
    if(!isCurrent()) return;
    var response=result.response,data=result.data;
    if(response.status===401){showError('warn_login');return;}
    if(!response.ok){showError();return;}
    if(!data||!Array.isArray(data.offers)||data.offers.some(function(o){return !o||typeof o!=='object'||Array.isArray(o);})){
      showError();return;
    }
    _transportOffers=data.offers;
    _transportTotal=Number.isFinite(Number(data.total))?Math.max(0,Number(data.total)):data.offers.length;
    if(isVisible()) renderTransportOffers();
  } catch(error) {
    if(!isCurrent()) return;
    showError(error&&error.name==='TimeoutError'?'transport_timeout':null);
  } finally {
    clearTimeout(timer);
    if(isCurrent()){
      _transportLoading=false;
      _transportFetchCtrl=null;
    }
  }
};

// The preview and the listing must query the same route, scope and expiry rules.
function transportSearchParams(fromCity,toCity,truckType,offset,includeExpired){
  var params=new URLSearchParams({limit:50,offset:offset||0,scope:typeof scope!=='undefined'&&scope==='intl'?'intl':'local'});
  if(includeExpired==null) includeExpired=document.getElementById('tIncludeExpired')?.checked===true;
  params.set('available_only',String(!includeExpired));
  function addCityFilter(side,value){
    var input=document.getElementById(side==='from'?'tFilterFrom':'tFilterTo');
    var cityText=value!=null?String(value):(input?.value||'');
    var identity=input?.dataset;
    var same=identity&&identity.cityLabel===cityText.trim();
    if(same&&/^\d+$/.test(identity.cityId||''))params.set(side+'_city_id',identity.cityId);
    else if(same&&identity.cityKey)params.set(side+'_city_key',identity.cityKey);
    else if(cityText)params.set(side+'_city',cityText);
  }
  addCityFilter('from',fromCity);
  addCityFilter('to',toCity);
  if(truckType==null) truckType=document.getElementById('tFilterType')?.value;
  if(truckType) params.set('truck_type',truckType);
  return params;
}

function renderTransportOffers() {
  var revision=_cancelTransportRender();
  var section=document.getElementById('sec-trucks');
  if(section&&!section.classList.contains('active')) return;
  var formatter=renderTransportOffers._dateFormat||(renderTransportOffers._dateFormat=new Intl.DateTimeFormat('ru',{day:'2-digit',month:'2-digit',timeZone:'Asia/Tbilisi'}));
  var formatDate=function(value){var date=new Date(/[zZ]$|[+-]\d\d:\d\d$/.test(value)?value:value+'Z');return Number.isNaN(date.getTime())?'':formatter.format(date);};
  var count = document.getElementById('transportCount');
  var list = document.getElementById('transportList');
  if(!list) return;
  if(typeof _transportErrorKey!=='undefined' && _transportErrorKey){
    var T=TRANSLATIONS[lang]||TRANSLATIONS.ru;
    list.innerHTML='<div class="cab-empty" style="padding:40px 20px"><div class="cab-empty-icon">⚠️</div>'+
      '<div class="cab-empty-title">'+esc(T[_transportErrorKey]||T.transport_load_err||'Не удалось загрузить транспорт')+'</div>'+
      '<div class="cab-empty-sub" style="margin-bottom:16px">'+esc(T.transport_load_err_sub||'Проверьте интернет и попробуйте снова')+'</div>'+
      '<button onclick="filterAndLoadTransport()" style="background:#1a1a2e;color:#f7b731;border:none;padding:10px 24px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer">🔄 '+esc(T.btn_retry||'Повторить')+'</button></div>';
    if(count) count.textContent='';
    return;
  }
  if(count){
    var words=TRANSLATIONS[lang]||TRANSLATIONS.ru;
    var form=lang==='ru'?new Intl.PluralRules('ru').select(_transportTotal):'other';
    count.textContent=_transportTotal+' '+(words['transport_count_'+form]||words.transport_count_suffix);
  }
  if(!_transportOffers.length) {
    listingOrder([],true);
    list.innerHTML = publicListingEmpty('transport');
    return;
  }
  var html = listingOrder(_transportOffers,true).map(function(o) {
    var datesExpired = o.dates_expired === true || o.availability_status==='expired';
    var freshness = transportAvailabilityLabel(datesExpired?{...o,availability_status:'expired'}:o);
    var status = datesExpired?'expired':o.availability_status||'unconfirmed';
    var needsReview = o.capacity_valid===false;
    var qualityWarning = (TRANSLATIONS[lang]||TRANSLATIONS.ru).transport_capacity_review||'Параметры транспорта требуют проверки';
    var availabilityText = (TRANSLATIONS[lang]||TRANSLATIONS.ru).transport_confirm_availability || 'Уточнить доступность';
    var urgBadge = o.urgent && !datesExpired && status==='confirmed' ? '<span class="badge-urgent-new">⚡ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).badge_urgent||'СРОЧНО') + '</span>' : '';
    var dateFrom = o.available_from ? formatDate(o.available_from) : '';
    var dateTo   = o.available_to   ? ' – ' + formatDate(o.available_to) : '';
    var availability = datesExpired ? availabilityText : dateFrom + dateTo;
    var actionBtn = '<button onclick="openTransportDetails(' + Number(o.id) + ',this)" class="card-btn-resp">' + esc((TRANSLATIONS[lang]||TRANSLATIONS.ru).transport_details||'Подробнее') + '</button>';

    // null-guard: from_city/to_city/truck_type могут быть null
    var fromCity = esc(typeof translateCity==='function'?translateCity(o.from_city||'',o.from_location):o.from_city||'—');
    var toCity   = esc(typeof translateCity==='function'?translateCity(o.to_city||'',o.to_location):o.to_city||'—');
    var carrier  = publicUserName(o.company_name || ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).carrier_default||'Перевозчик'),o.user_id);
    var rating   = publicUserName(publicRatingLabel(o),o.user_id);
    var cardClick = 'onclick="openTransportDetails(' + Number(o.id) + ',this)" onkeydown="if(event.target===this&&(event.key===\'Enter\'||event.key===\' \')){event.preventDefault();openTransportDetails(' + Number(o.id) + ',this)}"';
    return '<div class="card-load transport-card transport-status-'+esc(status)+'" data-offer-id="'+esc(o.id)+'" tabindex="0" aria-label="'+esc((TRANSLATIONS[lang]||TRANSLATIONS.ru).transport_details||'Подробнее')+'" '+cardClick+'>'+
      listingBody(o,{
        truck:true,route:fromCity+' <span class="arrow">→</span> '+toCity,owner:carrier+' '+rating,
        when:availability,confirmation:freshness,badges:urgBadge,actions:actionBtn,
        warning:needsReview?'<span class="listing-warning">⚠ '+esc(qualityWarning)+'</span>':''
      })+'</div>';
  }).join('');
  var commit=function(){
    if(revision!==renderTransportOffers._revision||(section&&!section.classList.contains('active'))) return;
    renderTransportOffers._frame=null;
    list.innerHTML=html;
  };
  renderTransportOffers._frame=(window.requestAnimationFrame||function(cb){return setTimeout(cb,16);})(commit);
}

// Keep the server's order (including renewals) until an explicit price sort.
// Compare only like currencies, keep expired offers last and never mutate listings.
function listingOrder(items,truck){
  const input=document.getElementById(truck?'transportSort':'loadSort');
  if(!input)return items;
  const price=d=>Number(d.price||d.price_usd)||0;
  const currency=d=>truck?(d.price?'₾':'$'):d.cur||'₾';
  const currencies=new Set(items.filter(d=>price(d)>0).map(currency));
  const canSort=items.length>1 && currencies.size===1;
  input.closest('.listing-sort').hidden=!canSort;
  if(!canSort || input.value==='recent')return items;
  const direction=input.value==='low'?1:-1;
  return [...items].sort((a,b)=>{
    const expiry=Number(a.dates_expired===true||a.availability_status==='expired')-Number(b.dates_expired===true||b.availability_status==='expired');
    return expiry || Number(!price(a))-Number(!price(b)) || direction*(price(a)-price(b));
  });
}

// Only public values go to the shared list. Route, owner, badges and actions
// have already been built by the respective listing renderer.
function listingBody(d,{truck=false,route,owner,when,badges,actions,confirmation='',warning=''}){
  const ka=lang==='ge'||lang==='ka',locale=ka?'ka-GE':'ru-RU';
  const tr=(ru,ge)=>ka?ge:ru;
  const type=truck?d.truck_type||'other':d.type||'tent';
  const desc=String(d.desc||'').trim();
  const body=esc(getTypeLabel(type));
  const image=truck
    ? ({__proto__:null,ref:'cold',reftent:'cold',container:'container',tent:'tent',megatent:'tent',gazel:'van'})[type]||'truck'
    : /мебел|диван|ავეჯ|დივან|furniture/i.test(desc)?'furniture'
    : /овощ|фрукт|мандарин|яблок|ხილ|ბოსტნ|ვაშლ|მანდარინ|fruit|vegetable/i.test(desc)?'produce'
    : /бытов.+техн|стиральн|ტექნიკ|appliance/i.test(desc)?'appliance'
    : /паллет|поддон|პალეტ|pallet/i.test(desc)?'pallet':'boxes';
  const art=`<img class="listing-art" src="/listing-icons/${esc(image)}.svg" width="54" height="56" alt="" loading="lazy">`;
  const kg=Number(truck?d.capacity_kg:d.kg);
  const weight=kg>0?(kg>=1000?(kg/1000).toLocaleString(locale,{maximumFractionDigits:6})+tr(' т',' ტ')
    :kg.toLocaleString(locale,{maximumFractionDigits:3})+tr(' кг',' კგ')):'—';
  const capacity=kg>0?tr('до '+weight,weight+'-მდე'):weight;
  const title=truck?body:esc(desc&&desc!=='Груз без описания'?desc:tr('Груз','ტვირთი'));
  const meta=truck?capacity:weight+' · '+body;
  const value=Number(d.price||d.price_usd);
  const currency=truck?(d.price?'₾':'$'):esc(d.cur||'₾');
  const amount=value>0?value.toLocaleString(locale,{maximumFractionDigits:2})+' '+currency:tr('Договорная','შეთანხმებით');
  const price=`<div class="listing-amount${value>0?'':' flexible'}">${amount}${value>0?'<small>'+tr('за рейс','რეისზე')+'</small>':''}</div>`;
  const distance=truck?'':'<span class="road-distance-badge" data-road-distance></span>';
  const dateIcon='<svg class="listing-calendar" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="16" rx="2.5"/><path d="M8 3v5m8-5v5M4 11h16M8 15h3"/></svg>';
  const date=esc(when||'—');
  const start=truck?d.available_from:d.load_date;
  const timestamp=truck&&start&&!/[zZ]$|[+-]\d\d:\d\d$/.test(start)?start+'Z':start;
  let day='';
  if(start&&!d.dates_expired&&d.availability_status!=='expired'&&Number.isFinite(Date.parse(timestamp))
    &&typeof loadingDayToday==='function'&&typeof shiftLoadingDay==='function'){
    const today=loadingDayToday();
    const iso=truck?loadingDayToday(new Date(timestamp)):start;
    day=iso===today?tr('Сегодня','დღეს'):iso===shiftLoadingDay(today,1)?tr('Завтра','ხვალ'):'';
  }
  const concise=confirmation.split(' · ')[0];
  const status=confirmation?`<div class="transport-confirmation" title="${esc(confirmation)}">${esc(concise)}</div>`:'';
  const details=`<div class="listing-spec"><span>${title}</span><small>${meta}</small></div>`;
  const flags=badges||warning?`<div class="listing-flags">${badges}${warning}</div>`:'';
  const note=truck&&d.notes?`<span class="listing-note">${esc(String(d.notes).slice(0,60))}</span>`:'';
  const cta=`<div class="listing-action" onclick="event.stopPropagation()">${actions}</div>`;
  return `<div class="row-desktop market-listing">
    <div class="listing-start">${art}<div><div class="route">${route}</div>${flags}
      <div class="listing-party">${distance}${owner}</div>${note}</div></div>
    <div class="listing-time"><div>${dateIcon}${day||date}</div>${day?'<small>'+date+'</small>':''}${status}</div>
    ${details}${price}${cta}
  </div>
  <div class="row-mobile market-listing">
    <div class="listing-top"><div class="card-route-new">${route}</div>${price}</div>${flags}
    <div class="listing-mid">${art}<div>${details}
      <div class="listing-time"><div>${dateIcon}${day&&!date.includes('–')?day:date}</div>${distance}${status}</div>${note}
    </div></div>
    <div class="listing-base"><div class="listing-party">${owner}</div>${cta}</div>
  </div>`;
}


function _cancelTransportRender(){
  renderTransportOffers._revision=(renderTransportOffers._revision||0)+1;
  if(renderTransportOffers._frame!=null){
    if(window.cancelAnimationFrame) window.cancelAnimationFrame(renderTransportOffers._frame);
    else clearTimeout(renderTransportOffers._frame);
    renderTransportOffers._frame=null;
  }
  return renderTransportOffers._revision;
}


/* Public reputation is based on an explicit review count, never a legacy default. */
function publicRatingLabel(record) {
  var T=(typeof TRANSLATIONS!=='undefined'&&(TRANSLATIONS[lang]||TRANSLATIONS.ru))||{};
  var r=record||{};
  var count=Number(r.review_count!=null?r.review_count:r.ratings_received);
  var score=Number(r.rating!=null?r.rating:r.rat);
  if(Number.isInteger(count)&&count>0&&Number.isFinite(score)&&score>=1&&score<=5&&r.rating_verified===true){
    return '⭐ '+score.toFixed(1)+' · '+count+' '+(T.public_reviews||'отзывов');
  }
  return T.public_new_carrier||'Новый перевозчик';
}

function publicListingEmpty(kind) {
  if(kind!=='transport'&&typeof window!=='undefined'){var driverEmpty=window.CaucasMarketplace?.emptyLoadsHtml?.();if(driverEmpty)return driverEmpty;}
  var T=(TRANSLATIONS[lang]||TRANSLATIONS.ru)||{};
  var transport=kind==='transport';
  var title=transport?(T.transport_empty_title||'Нет предложений'):(T.load_search_empty||'Грузов не найдено');
  var text=transport?(T.transport_empty_sub||'По выбранному маршруту пока нет транспорта. Оставьте заявку на перевозку или запросите помощь.')
    :(T.load_empty_help||'По выбранным фильтрам пока нет грузов. Разместите груз или запросите помощь.');
  var action='openPostLoad()';
  var label=transport?(T.empty_post_request||'Оставить заявку на перевозку'):(T.btn_post_load||'+ Разместить груз');
  return '<div class="cab-empty listing-empty"><div class="cab-empty-icon">'+(transport?'🚛':'📦')+'</div>'+
    '<div class="cab-empty-title">'+esc(title)+'</div><div class="cab-empty-sub">'+esc(text)+'</div>'+
    '<div class="listing-empty-actions"><button type="button" class="listing-empty-action" onclick="'+action+'">'+esc(label)+'</button>'+
    '<button type="button" class="listing-empty-action secondary" onclick="toggleAI()">'+esc(T.empty_ask_help||'Помощь Мари')+'</button></div></div>';
}

function transportAvailabilityLabel(offer) {
  var T=(TRANSLATIONS[lang]||TRANSLATIONS.ru)||{};
  var o=offer||{};
  var status=o.availability_status||(o.dates_expired===true?'expired':'unconfirmed');
  var texts={
    expired:T.transport_expired||'Срок доступности истёк',
    stale:T.transport_stale||'Доступность давно не подтверждалась',
    unconfirmed:T.transport_unconfirmed||'Доступность не подтверждена',
    confirmed:T.transport_confirmed||'Доступность подтверждена'
  };
  var text=texts[status]||texts.unconfirmed;
  if(o.last_confirmed_at){
    var date=new Date(o.last_confirmed_at);
    if(Number.isFinite(date.getTime())){
      var locale=lang==='ge'?'ka-GE':'ru-RU';
      var formats=transportAvailabilityLabel._formats||(transportAvailabilityLabel._formats={});
      var formatter=formats[locale]||(formats[locale]=new Intl.DateTimeFormat(locale,
        {day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Asia/Tbilisi'}));
      text+=' · '+(T.transport_last_confirmed||'Подтверждено')+' '+formatter.format(date);
    }
  }
  return text;
}

// Открыть модалку отклика на транспортное предложение
var _currentTransportOfferId = null;
var _currentTransportMaxKg = null;
var _transportRequestSubmitting=false;
var _transportRequestEpoch=0;
var _transportOfferSubmitting=false;
function clearTransportRequestError(){
  const error=document.getElementById('trError');if(error){error.textContent='';error.style.display='none';}
}
function updateTransportWeightUnit(){
  clearTransportRequestError();
  const input=document.getElementById('trWeight');if(!input)return;
  const factor=document.getElementById('trWeightUnit')?.value==='t'?1000:1;
  if(_currentTransportMaxKg){input.max=String(_currentTransportMaxKg/factor);input.placeholder=input.max;}else input.removeAttribute('max');
}
window.openTransportRequest = function(offerId, publicOffer) {
  if(_transportRequestSubmitting) return;
  var tk = typeof getToken === 'function' ? getToken() : null;
  if(!tk) { openAuth('register'); return; }
  if(typeof ensureActionRole==='function'&&!ensureActionRole('shipper'))return;
  if(typeof window!=='undefined'&&window.CaucasMarketplace&&!window.CaucasMarketplace.allowTransportRequest(offerId))return;
  _transportRequestEpoch++;
  _currentTransportOfferId = offerId;
  // Найти оффер в массиве и запомнить максимальный вес
  var offer = publicOffer && Number(publicOffer.id) === offerId ? publicOffer : (_transportOffers || []).find(function(o){ return o.id === offerId; });
  _currentTransportMaxKg = offer && offer.capacity_kg ? offer.capacity_kg : null;
  for(const id of ['trDesc','trMsg']){const input=document.getElementById(id);if(input)input.value='';}
  const unit=document.getElementById('trWeightUnit');if(unit)unit.value='kg';
  if(unit)unit.onchange=updateTransportWeightUnit;
  for(const id of ['trDesc','trWeight','trMsg']){const input=document.getElementById(id);if(input)input.oninput=clearTransportRequestError;}
  const submit=document.querySelector('#transportRequestOverlay .btn-primary');if(submit)submit.disabled=false;
  // Обновить placeholder и max у поля веса
  var wInput = document.getElementById('trWeight');
  if(wInput) {
    if(_currentTransportMaxKg) {
      wInput.max = _currentTransportMaxKg;
      wInput.placeholder = String(_currentTransportMaxKg);
    } else {
      wInput.removeAttribute('max');
      wInput.placeholder = '5000';
    }
    wInput.value = '';
  }
  // Сбросить ошибку
  var errEl = document.getElementById('trError');
  if(errEl){ errEl.style.display='none'; errEl.textContent=''; }
  var overlay = document.getElementById('transportRequestOverlay');
  if(overlay) {
    overlay.classList.add('on');
    if(window.innerWidth <= 540) {
      overlay.style.display='flex'; overlay.style.alignItems='flex-end'; overlay.style.padding='0';
      var m=overlay.querySelector('.modal'); if(m){ m.style.width='100%'; m.style.maxWidth='100%'; m.style.borderRadius='20px 20px 0 0'; m.style.maxHeight='70vh'; }
    }
  }
};

window.submitTransportRequest = async function() {
  if(_transportRequestSubmitting) return;
  if(!_currentTransportOfferId) return;
  var tk = typeof getToken === 'function' ? getToken() : null;
  if(!tk) { openAuth('login'); return; }
  if(typeof ensureActionRole==='function'&&!ensureActionRole('shipper'))return;
  if(typeof window!=='undefined'&&window.CaucasMarketplace&&!window.CaucasMarketplace.allowTransportRequest(_currentTransportOfferId))return;
  if(typeof window!=='undefined'&&window.CaucasLegal&&!window.CaucasLegal.allowAction())return;
  var owner=user,epoch=_transportRequestEpoch,offerId=_currentTransportOfferId;
  var current=()=>user===owner&&getToken()===tk&&_transportRequestEpoch===epoch&&_currentTransportOfferId===offerId;
  var desc   = String(document.getElementById('trDesc')?.value||'').trim();
  var rawWeight=String(document.getElementById('trWeight')?.value||'').trim();
  var weight = Number(rawWeight)*(document.getElementById('trWeightUnit')?.value==='t'?1000:1);
  var msg    = String(document.getElementById('trMsg')?.value||'').trim();
  var errEl  = document.getElementById('trError');
  var T=TRANSLATIONS[lang]||TRANSLATIONS.ru;
  function error(key,fallback){if(errEl){errEl.textContent=T[key]||fallback;errEl.style.display='block';}}
  if(!desc||[...desc].length>2000){error('transport_req_desc_required','Опишите груз');return;}
  if(!rawWeight||!Number.isFinite(weight)||weight<=0){error('transport_req_weight_required','Укажите вес груза больше нуля');return;}
  if([...msg].length>2000){error('transport_req_text_long','Сообщение слишком длинное');return;}
  // Валидация веса
  if(weight && _currentTransportMaxKg && weight > _currentTransportMaxKg) {
    if(errEl){
      errEl.textContent = (T.tr_weight_exceeded || 'Вес превышает грузоподъёмность машины') + ': ' + _currentTransportMaxKg.toLocaleString() + ' '+(T.weight_unit_kg||'кг');
      errEl.style.display='block';
    }
    return;
  }

  var submitButton=document.querySelector('#transportRequestOverlay .btn-primary');
  _transportRequestSubmitting=true;
  if(submitButton) submitButton.disabled=true;
  try {
    var r = await fetch(API_BASE + '/api/transport/' + offerId + '/request', {
      method: 'POST',
      headers: {'Authorization': 'Bearer ' + tk, 'Content-Type': 'application/json'},
      body: JSON.stringify({cargo_description: desc, weight_kg: weight, message: msg}),
    });
    var d = await r.json();
    if(!current())return;
    if(!r.ok&&typeof window!=='undefined'&&window.CaucasLegal?.handleError?.(d?.detail))return;
    if(r.status===403&&d?.detail?.code==='shipper_role_required'){if(typeof ensureActionRole==='function')ensureActionRole('shipper',true);return;}
    if(r.ok && d.ok && d.request?.id) {
      closeModal('transportRequestOverlay');
      showToastWarn(lang==='ge'?'გამოხმაურება გაგზავნილია':'✅ Отклик отправлен');
      if(typeof refreshNotifications==='function')refreshNotifications();
    } else {
      error('err_transport_request',lang==='ge'?'მოთხოვნა ვერ გაიგზავნა. შეამოწმეთ ველები.':'Не удалось отправить запрос. Проверьте поля.');
    }
  } catch(e) {
    if(current())error('transport_req_err_network',lang==='ge'?'ქსელის შეცდომა':'Ошибка сети');
  } finally {
    if(current()){_transportRequestSubmitting=false;if(submitButton)submitButton.disabled=false;}
  }
};

// Форма размещения транспортного предложения
var _editingTransportOffer=null;
var _transportOfferPosted=false;
var _transportOfferOpenId=0;
var _transportOfferSaveId=0;
var _myTransportOffers=[];
var _myTransportReadSequence=0;
var _transportBumpEpoch=0;
var _transportBumpStates=Object.create(null);

function transportOfferText(key,fallback){return (TRANSLATIONS[lang]||TRANSLATIONS.ru)[key]||fallback;}
function transportOfferError(message){
  var element=document.getElementById('ptError');
  if(element){element.textContent=message;element.style.display=message?'block':'none';}
}
function transportOfferDuplicateError(id,isCurrent){
  if(!Number.isSafeInteger(id)||id<=0)return false;
  var element=document.getElementById('ptError');if(!element)return false;
  element.textContent=transportOfferText('transport_duplicate',lang==='ge'?'ასეთი სატრანსპორტო შეთავაზება უკვე არსებობს.':'Такое предложение транспорта уже есть.')+' ';
  var button=document.createElement('button');button.type='button';button.className='cab-btn edit';button.dataset.transportDuplicateId=String(id);
  button.textContent=transportOfferText('transport_duplicate_open',lang==='ge'?'შეთავაზების გახსნა':'Открыть предложение');
  button.addEventListener('click',function(){if(isCurrent())editMyTransportOffer(id);});element.appendChild(button);element.style.display='block';return true;
}
function resetTransportBumpState(){
  _transportBumpEpoch=(_transportBumpEpoch||0)+1;_myTransportReadSequence=(_myTransportReadSequence||0)+1;
  for(const state of Object.values(_transportBumpStates||{}))state.cancel?.();
  _transportBumpStates=Object.create(null);
}
function transportBumpState(id){
  var state=_transportBumpStates[id];
  var ownerId=Number(user?.userId??user?.id??(typeof currentUserId==='undefined'?null:currentUserId));
  return state&&state.epoch===_transportBumpEpoch&&state.owner===user&&state.token===getToken()&&(!Number.isSafeInteger(state.ownerId)||state.ownerId<=0||state.ownerId===ownerId)?state:null;
}
function transportBumpDate(value){
  if(typeof value!=='string')return '';
  var date=new Date(value);if(!Number.isFinite(date.getTime()))return '';
  return new Intl.DateTimeFormat(lang==='ge'?'ka-GE':'ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Tbilisi'}).format(date);
}
function transportBumpControls(offer){
  if(offer.status!=='active'||!Number.isSafeInteger(offer.id)||offer.id<=0)return '';
  var state=transportBumpState(offer.id),pending=!!state?.pending;
  var next=transportBumpDate(offer.can_bump===true?offer.next_bump_at:(state?.nextBumpAt||offer.next_bump_at));
  var expired=offer.dates_expired===true||offer.availability_status==='expired';
  var eligible=offer.can_bump===true&&!offer.is_demo&&!expired;
  var feedback=state?.key?transportOfferText(state.key,''):'';
  // A reload or another tab can replace the schedule under the same listing id.
  if(state?.confirmedAt&&(state.confirmedAt!==offer.last_confirmed_at||offer.availability_status!=='confirmed'||
      state.from!==offer.available_from||state.to!==offer.available_to))feedback='';
  if(expired&&!offer.is_demo){
    var canConfirm=offer.capacity_valid!==false;
    if(!canConfirm)feedback=transportOfferText('transport_today_invalid','');
    else if(!state?.today||state.key==='transport_today_success')feedback=transportOfferText('transport_bump_expired','Измените даты, если машина свободна в другой день.');
    var label=transportOfferText(pending?'transport_today_pending':'transport_today','Подтвердить на сегодня');
    return (canConfirm?'<button type="button" class="cab-btn edit" style="white-space:normal" data-transport-today-id="'+offer.id+'" onclick="confirmMyTransportToday('+offer.id+')"'+(pending?' disabled aria-busy="true"':'')+'>'+esc(label)+'</button>':'')+
      '<div data-transport-bump-feedback="'+offer.id+'" role="status" aria-live="polite" style="font-size:11px;color:#666;max-width:200px;text-align:right">'+esc(feedback)+'</div>';
  }
  else if(offer.is_demo)feedback=transportOfferText('transport_bump_demo',lang==='ge'?'დემო-შეთავაზების აწევა შეუძლებელია.':'Демо-предложение нельзя поднять.');
  else if(!eligible&&next)feedback+=(feedback?' ':'')+transportOfferText('transport_bump_next',lang==='ge'?'ხელახლა აწევა: ':'Снова можно поднять: ')+next;
  else if(!eligible&&!pending&&!feedback)feedback=transportOfferText('transport_bump_unavailable',lang==='ge'?'აწევა მიუწვდომელია.':'Поднятие недоступно.');
  var recheck=!offer.is_demo&&offer.capacity_valid!==false&&['stale','unconfirmed'].includes(offer.availability_status);
  var recheckButton=recheck?'<button type="button" class="cab-btn edit" data-transport-recheck-id="'+offer.id+'" onclick="recheckMyTransport('+offer.id+')"'+(pending?' disabled':'')+'>'+esc(transportOfferText(pending&&state.recheck?'transport_today_pending':'transport_recheck','Подтвердить доступность'))+'</button>':'';
  return recheckButton+'<button type="button" class="cab-btn edit" data-transport-bump-id="'+offer.id+'" onclick="bumpMyTransportOffer('+offer.id+')"'+(!eligible||pending?' disabled':'')+(pending?' aria-busy="true"':'')+'>'+esc(transportOfferText(pending&&!state.recheck?'transport_bump_pending':'transport_bump',pending?(lang==='ge'?'იწევა…':'Поднимаем…'):(lang==='ge'?'↑ აწევა':'↑ Поднять')))+'</button>'+
    '<div data-transport-bump-feedback="'+offer.id+'" role="status" aria-live="polite" style="font-size:11px;color:#666;max-width:200px;text-align:right">'+esc(feedback)+'</div>';
}
window.bumpMyTransportOffer=function(offerId){return submitTransportOwnerAction(offerId,'bump');};
window.confirmMyTransportToday=function(offerId){return submitTransportOwnerAction(offerId,'today');};
window.recheckMyTransport=function(offerId){return submitTransportOwnerAction(offerId,'recheck');};
async function submitTransportOwnerAction(offerId,action){
  var today=action==='today',recheck=action==='recheck',confirmation=today||recheck;
  if(!confirmation&&action!=='bump')return;
  var id=Number(offerId),owner=typeof user==='undefined'?null:user,tk=typeof getToken==='function'?getToken():null;
  if(!owner||!tk||!Number.isSafeInteger(id)||id<=0)return;
  var offer=_myTransportOffers.find(row=>row.id===id),ownerId=Number(owner.userId??owner.id??(typeof currentUserId==='undefined'?null:currentUserId));
  var expired=offer?.dates_expired===true||offer?.availability_status==='expired';
  if(recheck&&(expired||!['stale','unconfirmed'].includes(offer?.availability_status)))return;
  if(!offer||offer.status!=='active'||offer.is_demo||(confirmation?(today!==expired||offer.capacity_valid===false):(expired||offer.can_bump!==true))||
    (Number.isSafeInteger(ownerId)&&ownerId>0&&offer.user_id!=null&&Number(offer.user_id)!==ownerId)||transportBumpState(id)?.pending)return;
  if(confirmation&&typeof ensureActionRole==='function'&&!ensureActionRole('carrier'))return;
  if(confirmation&&window.CaucasLegal?.allowAction?.()===false)return;
  var state={owner,ownerId,token:tk,epoch:_transportBumpEpoch,today,recheck,pending:true,key:confirmation?'transport_today_pending':'transport_bump_pending',nextBumpAt:null};
  _transportBumpStates[id]=state;
  var current=()=>user===owner&&getToken()===tk&&transportBumpState(id)===state;
  _myTransportReadSequence++;renderMyTransportOffers(_myTransportOffers);
  var controller=typeof AbortController==='function'?new AbortController():null,timer,cancel;
  var cancellation=new Promise((_,reject)=>{cancel=()=>{controller?.abort();reject(Error('stale'));};});state.cancel=cancel;
  var confirmed=false;
  try{
    var result=await Promise.race([
      (async function(){
        var headers={Authorization:'Bearer '+tk,Accept:'application/json'};
        var options={method:confirmation?'PATCH':'POST',credentials:'omit',redirect:'error',cache:'no-store',headers,...(controller?{signal:controller.signal}:{})};
        if(confirmation){headers['Content-Type']='application/json';options.body=JSON.stringify(today?{confirm_today:true}:{confirm_availability:true});}
        var response=await fetch(API_BASE+'/api/transport/'+id+(confirmation?'':'/bump'),options);
        var data=await response.json();return{response,data};
      })(),
      new Promise((_,reject)=>{timer=setTimeout(()=>{controller?.abort();reject(Error('timeout'));},15000);}),cancellation
    ]);
    if(!current())return;
    var response=result.response,data=result.data;
    var resultOffer=data?.offer;
    var verified=confirmation
      ?resultOffer?.status==='active'&&resultOffer.dates_expired===false&&resultOffer.availability_status==='confirmed'&&
       !!resultOffer.available_from&&!!transportBumpDate(resultOffer.last_confirmed_at)&&
       (today?resultOffer.available_to===null:
         resultOffer.available_from===offer.available_from&&resultOffer.available_to===offer.available_to)
      :transportBumpDate(resultOffer?.bumped_at)&&transportBumpDate(resultOffer?.next_bump_at);
    if(response.status===200&&data?.ok===true&&resultOffer?.id===id&&typeof resultOffer.can_bump==='boolean'&&verified&&
      !(Number.isSafeInteger(ownerId)&&ownerId>0&&data.offer.user_id!=null&&Number(data.offer.user_id)!==ownerId)){
      if(confirmation)Object.assign(state,{confirmedAt:resultOffer.last_confirmed_at,from:resultOffer.available_from,to:resultOffer.available_to});
      confirmed=true;state.pending=false;state.key=recheck?'transport_rechecked':today?'transport_today_success':'transport_bump_success';state.nextBumpAt=data.offer.next_bump_at;
      renderMyTransportOffers(_myTransportOffers.map(row=>row.id===id?data.offer:row));
      Promise.allSettled([loadMyTransportOffers,loadTransportOffers].map(async refresh=>{if(current())await refresh();}));return;
    }
    if(confirmation){
      state.key='transport_today_error';
      if(data?.detail?.code==='duplicate_transport_offer')state.key='transport_today_duplicate';
      else if(data?.detail?.code==='carrier_role_required'){
        state.key='transport_today_role';
        if(typeof ensureActionRole==='function')ensureActionRole('carrier',true);
      }
      else if(data?.detail?.code==='platform_legal_acceptance_required'){
        state.key='transport_today_legal';
        window.CaucasLegal?.handleError?.(data.detail);
      }
      else if(response.status===422)state.key='transport_today_invalid';
      else if(response.status===401)state.key='warn_login';
      else if(response.status===409||response.status===400)loadMyTransportOffers();
      return;
    }
    state.key=response.status===401||response.status===403?'transport_bump_auth':'transport_bump_error';
    if(response.status===429&&data?.detail?.code==='bump_cooldown'&&transportBumpDate(data.detail.next_bump_at)){
      state.key='';state.nextBumpAt=data.detail.next_bump_at;
      _myTransportOffers=_myTransportOffers.map(row=>row.id===id?{...row,can_bump:false,next_bump_at:state.nextBumpAt}:row);
    }else if(response.status===409&&data?.detail?.code==='transport_offer_not_bumpable'){
      state.key='transport_bump_unavailable';_myTransportOffers=_myTransportOffers.map(row=>row.id===id?{...row,can_bump:false}:row);
    }
  }catch(error){if(current()&&!confirmed)state.key=confirmation?'transport_today_error':'transport_bump_error';}
  finally{clearTimeout(timer);state.cancel=null;if(current()){state.pending=false;renderMyTransportOffers(_myTransportOffers);}}
}
function transportOfferFormValues(){
  var result={};
  for(const [key,id] of Object.entries({from_city:'ptFrom',to_city:'ptTo',truck_type:'ptTruckType',capacity_kg:'ptCapacity',available_from:'ptDateFrom',available_to:'ptDateTo',price:'ptPrice',notes:'ptNotes'})){
    result[key]=String(document.getElementById(id)?.value||'').trim();
  }
  result.urgent=!!document.getElementById('ptUrgent')?.checked;
  return result;
}
function transportOfferDateInput(value){
  if(!value)return '';
  var text=String(value),date=new Date(/[zZ]$|[+-]\d\d:\d\d$/.test(text)?text:text+'Z');
  if(!Number.isFinite(date.getTime()))return '';
  return typeof loadingDayToday==='function'?loadingDayToday(date):date.toISOString().slice(0,10);
}
function transportOfferDateISO(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error(transportOfferText('transport_date_error','Проверьте даты'));
  var date=new Date(value+'T00:00:00.000Z');
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==value)throw Error(transportOfferText('transport_date_error','Проверьте даты'));
  return date.toISOString();
}
function transportOfferFormLabels(){
  var editing=!!_editingTransportOffer;
  for(const [element,key,fallback] of [
    [document.getElementById('postTransportTitle'),editing?'post_transport_edit_title':'post_transport_title',editing?'✏️ Редактировать транспорт':'🚛 Предложение транспорта'],
    [document.querySelector('#postTransportOverlay .btn-primary'),editing?'post_transport_save':'post_transport_btn',editing?'💾 Сохранить изменения':'📤 Разместить'],
    [document.getElementById('postTransportSuccess'),editing?'post_transport_saved':'transport_offer_posted',editing?'✅ Изменения сохранены':'✅ Предложение размещено!']
  ])if(element){element.textContent=transportOfferText(key,fallback);element.setAttribute('data-i18n',key);}
}
function resetTransportOfferEditor(clearDraft=false){
  var wasEditing=!!_editingTransportOffer;
  _transportOfferOpenId++;_editingTransportOffer=null;
  if(clearDraft){_transportOfferSaveId++;_transportOfferSubmitting=false;_myTransportOffers=[];}
  if(wasEditing||clearDraft||_transportOfferPosted){
    _transportOfferPosted=false;
    window.CaucasLocations?.close?.(false);
    for(const id of ['ptFrom','ptTo','ptCapacity','ptDateFrom','ptDateTo','ptPrice','ptNotes']){
      var input=document.getElementById(id);if(input)input.value='';
    }
    for(const id of ['ptFrom','ptTo'])window.CaucasLocations?.search?.(id,'');
    var type=document.getElementById('ptTruckType');
    type?.querySelectorAll?.('[data-transport-legacy]').forEach(option=>option.remove());
    if(type)type.value='tent';
    var urgent=document.getElementById('ptUrgent');if(urgent)urgent.checked=false;
  }
  var success=document.getElementById('postTransportSuccess');if(success)success.style.display='none';
  transportOfferError('');transportOfferFormLabels();
}
function showTransportOfferForm(){
  var button=document.querySelector('#postTransportOverlay .btn-primary');if(button)button.disabled=false;
  var overlay=document.getElementById('postTransportOverlay');
  if(overlay){
    overlay.classList.add('on');var modal=overlay.querySelector('.modal');if(modal)trapFocus(modal);
    if(window.innerWidth<=540){
      overlay.style.display='flex';overlay.style.alignItems='flex-end';overlay.style.padding='0';
      if(modal){modal.style.width='100%';modal.style.maxWidth='100%';modal.style.borderRadius='20px 20px 0 0';modal.style.maxHeight='92vh';modal.style.overflowY='auto';}
    }
  }
  if(window.CaucasLocations)window.CaucasLocations.warm();
  else{_setupCityAutocomplete('ptFrom',{lang:lang});_setupCityAutocomplete('ptTo',{lang:lang});}
}
// /my returns 50 rows by default. Older offers must remain editable even when
// the latest 50 ads are all archived. Never mix pages from different sessions.
async function completeTransportPages(first,tk,current){
  const rows=first.offers.slice(),ids=new Set(rows.map(row=>row.id));
  if(!rows.length||!Number.isSafeInteger(first.total)||ids.size!==rows.length)throw Error('Incomplete transport list');
  while(rows.length<first.total){
    if(!current())return [];
    const result=await fetch(API_BASE+'/api/transport/my?limit=200&offset='+rows.length,{
      headers:{Authorization:'Bearer '+tk},cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)
    });
    const page=await result.json();
    if(!current())return [];
    if(!result.ok||page?.total!==first.total||!Array.isArray(page.offers)||!page.offers.length)throw Error('Incomplete transport list');
    for(const offer of page.offers){
      if(ids.has(offer.id))throw Error('Transport list changed');
      ids.add(offer.id);rows.push(offer);
    }
  }
  if(rows.length!==first.total)throw Error('Incomplete transport list');
  return rows;
}
window.editMyTransportOffer=async function(offerId){
  if(_transportOfferSubmitting)return;
  var id=Number(offerId),tk=typeof getToken==='function'?getToken():null,owner=user;
  if(!tk||!owner){openAuth('login');return;}
  if(!Number.isSafeInteger(id)||id<=0)return;
  var ticket=++_transportOfferOpenId;
  const ownerId=Number(owner.userId??owner.id??globalThis.currentUserId);
  var current=()=>ticket===_transportOfferOpenId&&user===owner&&getToken()===tk&&
    (!ownerId||Number(user.userId??user.id??globalThis.currentUserId)===ownerId);
  try{
    var response=await fetch(API_BASE+'/api/transport/my',{headers:{Authorization:'Bearer '+tk},cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
    var data=await response.json();if(!current())return;
    if(!response.ok||!Array.isArray(data?.offers))throw Error(transportOfferText('transport_edit_load_error','Не удалось загрузить предложение'));
    if(data.total>data.offers.length)data.offers=await completeTransportPages(data,tk,current);
    if(!current())return;
    var offer=data.offers.find(row=>row&&row.id===id);
    if(!offer||offer.status!=='active'||(Number.isSafeInteger(ownerId)&&ownerId>0&&offer.user_id!=null&&Number(offer.user_id)!==ownerId)){
      showToastWarn(transportOfferText('transport_edit_unavailable','Предложение недоступно для редактирования'));return;
    }
    const snapshot=_myTransportOffers.some(row=>row.id===id)?_myTransportOffers:[..._myTransportOffers,offer];
    resetTransportOfferEditor(true);
    ticket=_transportOfferOpenId;
    // Opening this editor must not replace the current list with an older read.
    _myTransportOffers=snapshot;
    var editor={id,owner,token:tk,original:offer,baseline:null,endpoints:{}};
    _editingTransportOffer=editor;
    for(const [key,field]of Object.entries({from_city:'ptFrom',to_city:'ptTo',truck_type:'ptTruckType',capacity_kg:'ptCapacity',price:'ptPrice',notes:'ptNotes'})){
      var input=document.getElementById(field);if(input)input.value=offer[key]??'';
    }
    var type=document.getElementById('ptTruckType');
    if(type&&type.value!==offer.truck_type&&offer.truck_type){
      var option=document.createElement('option');option.value=offer.truck_type;option.textContent=offer.truck_type;option.setAttribute('data-transport-legacy','1');type.appendChild(option);type.value=offer.truck_type;
    }
    document.getElementById('ptDateFrom').value=transportOfferDateInput(offer.available_from);
    document.getElementById('ptDateFrom').min='';
    document.getElementById('ptDateTo').value=transportOfferDateInput(offer.available_to);
    document.getElementById('ptUrgent').checked=!!offer.urgent;
    for(const [side,field]of [['from','ptFrom'],['to','ptTo']]){
      window.CaucasLocations?.restore(field,offer[side+'_location']);
      editor.endpoints[side]=JSON.stringify(window.CaucasLocations?.read(field,document.getElementById(field).value)||null);
    }
    editor.baseline=transportOfferFormValues();transportOfferFormLabels();showTransportOfferForm();
  }catch(error){if(current())showToastWarn(transportOfferText('transport_edit_load_error','Не удалось загрузить предложение'));}
};

window.openPostTransportOffer = function() {
  if(_transportOfferSubmitting) return;
  if(user&&typeof ensureActionRole==='function'&&!ensureActionRole('carrier'))return;
  resetTransportOfferEditor();
  var submitButton=document.querySelector('#postTransportOverlay .btn-primary');
  if(submitButton) submitButton.disabled=false;
  var success=document.getElementById('postTransportSuccess');
  if(success) success.style.display='none';
  var tk = typeof getToken === 'function' ? getToken() : null;
  if(!tk) { openAuth('register'); return; }
  // Устанавливаем min дату
  var today = typeof loadingDayToday==='function'?loadingDayToday():new Date().toISOString().split('T')[0];
  var df = document.getElementById('ptDateFrom'); if(df) { df.min = today; if(!df.value) df.value = today; }
  showTransportOfferForm();
};

window.submitTransportOffer = async function() {
  if(_transportOfferSubmitting) return;
  var editor=_editingTransportOffer,values=transportOfferFormValues();
  if(!editor&&typeof ensureActionRole==='function'&&!ensureActionRole('carrier'))return;
  if(!editor&&typeof window!=='undefined'&&window.CaucasLegal&&!window.CaucasLegal.allowAction())return;
  var submitButton=document.querySelector('#postTransportOverlay .btn-primary');
  if(submitButton?.disabled) return;
  var from     = (document.getElementById('ptFrom')      || {}).value || '';
  var to       = (document.getElementById('ptTo')        || {}).value || '';
  var type     = (document.getElementById('ptTruckType') || {}).value || '';
  var cap      = parseFloat((document.getElementById('ptCapacity') || {}).value) || 0;
  var dateFrom = (document.getElementById('ptDateFrom')  || {}).value || '';
  var dateTo   = (document.getElementById('ptDateTo')    || {}).value || '';
  var rawPrice = String((document.getElementById('ptPrice') || {}).value || '').trim();
  var price    = rawPrice===''?null:Number(rawPrice);
  var notes    = (document.getElementById('ptNotes')     || {}).value || '';
  var urgent   = !!((document.getElementById('ptUrgent') || {}).checked);
  var errEl    = document.getElementById('ptError');
  if(errEl) errEl.style.display = 'none';

  if(!from.trim() || !to.trim()){transportOfferError(lang==='ge'?'მიუთითეთ მარშრუტი':'Укажите маршрут');return;}
  if((!editor||values.capacity_kg!==editor.baseline.capacity_kg)&&(!Number.isFinite(cap)||cap<=0||cap>100000||(!editor&&cap<100))){ if(errEl){ errEl.textContent=transportOfferText('err_transport_save','Проверьте вместимость'); errEl.style.display='block'; } return; }
  if(!dateFrom){transportOfferError(lang==='ge'?'მიუთითეთ თარიღი':'Укажите дату');return;}
  if(price!==null&&(!Number.isFinite(price)||price<0)){transportOfferError(transportOfferText('err_transport_save','Проверьте цену'));return;}

  var tk = typeof getToken === 'function' ? getToken() : null;
  if(!tk) { openAuth('register'); return; }
  var owner=typeof user==='undefined'?null:user;
  if(editor&&(owner!==editor.owner||tk!==editor.token)){transportOfferError(transportOfferText('warn_login','Войдите в аккаунт'));return;}
  var fromISO,toISO;
  try{fromISO=transportOfferDateISO(dateFrom);toISO=dateTo?transportOfferDateISO(dateTo):null;}
  catch(error){transportOfferError(error.message);return;}

  var payload = {
    from_city: from.trim(), to_city: to.trim(),
    truck_type: type, capacity_kg: cap,
    available_from: fromISO,
    available_to: toISO,
    price: price, urgent: urgent,
    notes: notes.trim() || null,
  };

  var endpoints={};
  if(window.CaucasLocations){
    try{for(const [side,field]of [['from','ptFrom'],['to','ptTo']]){
      const endpoint=window.CaucasLocations.read(field,side==='from'?from.trim():to.trim());
      endpoints[side]=endpoint;
      if(endpoint){
        payload[side+'_city']=endpoint.city;
        if(endpoint.location)payload[side+'_location']=endpoint.location;
        if(endpoint.city_id)payload[side+'_city_id']=endpoint.city_id;
        if(endpoint.canonical_key)payload[side+'_city_key']=endpoint.canonical_key;
      }
    }}catch(error){if(errEl){errEl.textContent=error.message;errEl.style.display='block';}return;}
  }
  if(editor){
    for(const key of ['truck_type','capacity_kg','available_from','available_to','price','urgent','notes'])if(values[key]===editor.baseline[key])delete payload[key];
    for(const side of ['from','to']){
      var samePoint=endpoints[side]&&JSON.stringify(endpoints[side])===editor.endpoints[side];
      if(samePoint||(!endpoints[side]&&values[side+'_city']===editor.baseline[side+'_city'])){
        for(const field of ['_city','_location','_city_id','_city_key'])delete payload[side+field];
      }else{
        var endpoint=endpoints[side];
        var explicitPlace=endpoint?.location||endpoint?.canonical_key||(endpoint?.city_id&&Number(endpoint.city_id)!==Number(editor.original[side+'_city_id']));
        if(editor.original[side+'_location']&&!explicitPlace&&payload[side+'_city']===String(editor.original[side+'_city']).trim()){
          transportOfferError(transportOfferText('transport_edit_select_location','Выберите новый адрес из подсказок или на карте'));return;
        }
        if(!endpoint){payload[side+'_location']=null;payload[side+'_city_id']=null;}
      }
    }
    if(Object.hasOwn(payload,'notes'))payload.notes=notes.trim();
    if(Object.hasOwn(payload,'price')&&!values.price&&editor.original.price!=null){transportOfferError(transportOfferText('transport_edit_clear_price','Чтобы убрать цену, введите 0'));return;}
    if(!Object.keys(payload).length){transportOfferError(transportOfferText('transport_edit_unchanged','Измените нужные поля'));return;}
  }
  var start=payload.available_from??editor?.original.available_from;
  var end=Object.hasOwn(payload,'available_to')?payload.available_to:editor?.original.available_to;
  var asUTC=value=>new Date(/[zZ]$|[+-]\d\d:\d\d$/.test(value)?value:value+'Z');
  if((!editor||Object.hasOwn(payload,'available_from')||Object.hasOwn(payload,'available_to'))&&end&&asUTC(end)<=asUTC(start)){
    transportOfferError(transportOfferText('transport_date_error','Проверьте даты'));return;
  }
  var openId=_transportOfferOpenId,saveId=++_transportOfferSaveId;
  const ownerId=Number(owner?.userId??owner?.id??globalThis.currentUserId);
  var current=()=>_transportOfferOpenId===openId&&_transportOfferSaveId===saveId&&(typeof user==='undefined'?null:user)===owner&&getToken()===tk&&
    (!ownerId||Number(owner?.userId??owner?.id??globalThis.currentUserId)===ownerId);
  _transportOfferSubmitting=true;
  if(submitButton) submitButton.disabled=true;
  var confirmed=false;
  try {
    var r = await fetch(API_BASE + '/api/transport/'+(editor?editor.id:''), {
      method: editor?'PATCH':'POST',
      headers: {'Authorization': 'Bearer ' + tk, 'Content-Type': 'application/json'},
      body: JSON.stringify(payload),cache:'no-store',credentials:'omit',redirect:'error',
      signal:AbortSignal.timeout(10000),
    });
    var d = await r.json().catch(function(){ return {}; });
    if(!current())return;
    if(!r.ok&&typeof window!=='undefined'&&window.CaucasLegal?.handleError?.(d?.detail))return;
    // SILENT-2: handle specific error codes
    if(r.status === 401){
      showToastWarn('⚠️ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).warn_login||'Войдите в аккаунт'));
      transportOfferError(transportOfferText('warn_login','Войдите в аккаунт'));
      return;
    }
    if(r.status===403&&d?.detail?.code==='carrier_role_required'&&typeof ensureActionRole==='function'){ensureActionRole('carrier',true);return;}
    if(r.status === 422){
      var msg422 = typeof d.detail==='string'?d.detail:((d.detail && d.detail[0] && d.detail[0].msg) ? d.detail[0].msg : 'Проверьте поля формы');
      if(errEl){ errEl.textContent = msg422; errEl.style.display = 'block'; }
      return;
    }
    if(r.status===409&&d?.detail?.code==='duplicate_transport_offer'&&transportOfferDuplicateError(d.detail.offer_id,current))return;
    if(r.ok && r.status === (editor?200:201) && d?.ok===true && Number.isSafeInteger(d.offer?.id) && d.offer.id>0 &&
        (!editor||d.offer.id===editor.id) && (!ownerId||d.offer.user_id==null||Number(d.offer.user_id)===ownerId)) {
      confirmed=true;
      _myTransportReadSequence++;
      if(editor){
        renderMyTransportOffers(_myTransportOffers.map(offer=>offer.id===editor.id?d.offer:offer));
        closeModal('postTransportOverlay');
        loadMyTransportOffers();loadTransportOffers();return;
      }
      _transportOfferPosted=true;
      renderMyTransportOffers([d.offer,..._myTransportOffers.filter(offer=>offer.id!==d.offer.id)]);
      var succ = document.getElementById('postTransportSuccess');
      if(succ) { succ.style.display = 'block'; setTimeout(function(){ if(current())succ.style.display='none'; }, 2000); }
      setTimeout(function(){ if(current()){closeModal('postTransportOverlay');loadMyTransportOffers();loadTransportOffers();} }, 1500);
    } else {
      var errMsg = (typeof d.detail === 'string') ? d.detail : ((TRANSLATIONS[lang]||TRANSLATIONS.ru).err_transport_save||'Не удалось сохранить предложение транспорта');
      if(errEl){ errEl.textContent = errMsg; errEl.style.display = 'block'; }
    }
  } catch(e) {
    if(current())transportOfferError(transportOfferText('err_connection','Ошибка соединения'));
  } finally {
    if(saveId===_transportOfferSaveId){_transportOfferSubmitting=false;if(current()&&submitButton)submitButton.disabled=confirmed;}
  }
};

// ══════════════════════════════════════════════════════════════════════════════
// КАБИНЕТ: ТРАНСПОРТНЫЕ ВКЛАДКИ (ADR-016 Этап 5)
// ══════════════════════════════════════════════════════════════════════════════

function _showTransportTabs() {
  var role = (user && user.role) ? user.role : '';
  var isCarrier = !!user;
  var isShipper = !!user;
  document.querySelectorAll('.cab-tab-carrier').forEach(function(el) {
    el.style.display = isCarrier ? '' : 'none';
  });
  document.querySelectorAll('.cab-tab-shipper').forEach(function(el) {
    el.style.display = (el.getAttribute?.('onclick')?.includes("'transport-subs'")?!['shipper','both'].includes(role):!isShipper)?'none':'';
  });
}

// Вызываем при открытии кабинета
var _origShowCabinet = window.showCabinet;
window.showCabinet = function() {
  if(typeof _origShowCabinet === 'function') _origShowCabinet();
  _showTransportTabs();
};

// ── Мои транспортные предложения ─────────────────────────────────────────────
async function loadMyTransportOffers(forRequests) {
  const tk=typeof getToken==='function'?getToken():null,owner=user;
  if(!owner||!tk)return;
  const version=globalThis._myTransportReadSequence=(globalThis._myTransportReadSequence||0)+1;
  const ownerId=Number(owner.userId??owner.id??globalThis.currentUserId);
  const incoming=typeof forRequests==='function';
  const current=()=>user===owner&&getToken()===tk&&(!ownerId||Number(user.userId??user.id??globalThis.currentUserId)===ownerId)
    &&(incoming?forRequests():version===globalThis._myTransportReadSequence);
  try{
    const response=await fetch(API_BASE+'/api/transport/my',{
      headers:{Authorization:'Bearer '+tk},cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)
    });
    const data=await response.json();
    if(!current())return;
    if(!response.ok||!Array.isArray(data?.offers))throw Error('Unavailable transport list');
    const offers=data.total>data.offers.length?await completeTransportPages(data,tk,current):data.offers;
    if(!current())return;
    if(offers.some(row=>!Number.isSafeInteger(row?.id)||row.id<=0||
       (ownerId&&row.user_id!=null&&Number(row.user_id)!==ownerId)))throw Error('Invalid transport list');
    if((!incoming||globalThis.CaucasCabinet)&&version===globalThis._myTransportReadSequence)renderMyTransportOffers(offers);
    return offers;
  }catch(e){
    if(current())globalThis.CaucasCabinet?.failed('transport');
  }
}

function renderMyTransportOffers(offers) {
  _myTransportOffers=Array.isArray(offers)?offers:[];offers=_myTransportOffers;
  globalThis.CaucasCabinet?.update();
  if(globalThis.CaucasMyTransport&&globalThis.CaucasCabinet)return;
  var list = document.getElementById('myTransportList');
  if(!list) return;
  if(!offers.length) {
    list.innerHTML = '<div class="cab-empty"><div class="cab-empty-icon">🚛</div><div class="cab-empty-title">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).my_transport_empty||'Нет предложений') + '</div></div>';
    return;
  }
  var labels=TRANSLATIONS[lang]||TRANSLATIONS.ru;
  var statusLabels={active:labels.transport_status_active||'Активно',taken:labels.transport_status_taken||'Занято',
    completed:labels.transport_status_completed||'Завершено',canceled:labels.transport_status_canceled||'Снято'};
  list.innerHTML = offers.map(function(o) {
    var cap = o.capacity_kg ? Number(o.capacity_kg/1000).toLocaleString(lang==='ge'?'ka-GE':'ru-RU',{maximumFractionDigits:6}) + ((TRANSLATIONS[lang]||TRANSLATIONS.ru).unit_t||' т') : '';
    var price = o.price ? o.price + ' ₾' : '';
    var expired=o.status==='active'&&(o.dates_expired===true||o.availability_status==='expired');
    var recheck=o.status==='active'&&['stale','unconfirmed'].includes(o.availability_status)&&!o.is_demo&&o.capacity_valid!==false;
    var status=expired?(labels.transport_expired||'Срок доступности истёк'):recheck?labels.transport_needs_check:(statusLabels[o.status]||o.status);
    var dateFrom=o.available_from?new Date(/[zZ]$|[+-]\d\d:\d\d$/.test(o.available_from)?o.available_from:o.available_from+'Z').toLocaleDateString('ru',{day:'2-digit',month:'2-digit',timeZone:'Asia/Tbilisi'}):'';
    if(o.available_to)dateFrom+=' – '+new Date(/[zZ]$|[+-]\d\d:\d\d$/.test(o.available_to)?o.available_to:o.available_to+'Z').toLocaleDateString('ru',{day:'2-digit',month:'2-digit',timeZone:'Asia/Tbilisi'});
    return '<div'+(Number.isSafeInteger(o.id)&&o.id>0?' data-transport-offer-id="'+o.id+'"':'')+' style="padding:14px 16px;background:#fff;border-bottom:1px solid #f2f2f2;border-left:3px solid #2ecc71">' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-start">' +
        '<div><div style="font-weight:700">' + esc(typeof translateCity==='function'?translateCity(o.from_city,o.from_location):o.from_city) + ' → ' + esc(typeof translateCity==='function'?translateCity(o.to_city,o.to_location):o.to_city) + '</div>' +
          '<div style="font-size:12px;color:#888;margin-top:2px">' + esc(typeof getTypeLabel==="function"?getTypeLabel(o.truck_type||''):o.truck_type||'') + (cap?' · '+cap:'') + (price?' · '+price:'') + (dateFrom?' · '+dateFrom:'') + '</div>' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">' +
          '<span style="font-size:11px">' + esc(status) + '</span>' +
          (typeof transportBumpControls==='function'?transportBumpControls(o):'') +
          (o.status === 'active' && Number.isSafeInteger(o.id) && o.id>0 ? '<button onclick="editMyTransportOffer(' + o.id + ')" class="cab-btn edit">' + esc(transportOfferText('btn_edit','✏️ Редактировать')) + '</button><button onclick="deleteMyTransportOffer(' + o.id + ')" style="background:#fee;border:1px solid #fcc;color:#e74c3c;border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer">' + esc(transportOfferText('transport_offer_btn_remove','Снять')) + '</button>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }).join('');
}

window.deleteMyTransportOffer = async function(offerId) {
  const tk=typeof getToken==='function'?getToken():null,owner=user,id=Number(offerId);
  if(!owner||!tk||!Number.isSafeInteger(id)||id<=0||transportBumpState(id)?.pending)return;
  const offer=_myTransportOffers.find(row=>row.id===id),ownerId=Number(owner.userId??owner.id??globalThis.currentUserId);
  if(offer?.status!=='active'||(ownerId&&offer.user_id!=null&&Number(offer.user_id)!==ownerId))return;
  if(!confirm(transportOfferText('transport_offer_confirm_remove','Снять предложение?')))return;
  const state={owner,ownerId,token:tk,epoch:_transportBumpEpoch,pending:true,removing:true};
  const current=()=>transportBumpState(id)===state;
  _transportBumpStates[id]=state;
  globalThis.CaucasCabinet?.update();
  try{
    const response=await fetch(API_BASE+'/api/transport/'+id,{
      method:'DELETE',headers:{Authorization:'Bearer '+tk},credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)
    });
    const data=await response.json();
    if(!current())return;
    if(!response.ok||data?.ok!==true||data.offer_id!==id||data.status!=='canceled')throw Error('Transport not withdrawn');
  }catch(e){
    if(current()){
      delete _transportBumpStates[id];
      globalThis.CaucasCabinet?.update();
      showToastWarn(lang==='ge'?'განცხადების მოხსნა ვერ დადასტურდა. განაახლეთ სია.':'Не удалось подтвердить снятие. Обновите список.');
    }
    return;
  }
  delete _transportBumpStates[id];
  _myTransportReadSequence++;
  renderMyTransportOffers(_myTransportOffers.map(row=>row.id===id?{...row,status:'canceled',can_bump:false}:row));
  pushNotif('ℹ️ '+transportOfferText('offer_removed','Снято'),transportOfferText('offer_removed_sub','Предложение транспорта снято'),[]);
  loadIncomingTransportRequests();
  loadTransportOffers();
  return true;
};

// ── Входящие запросы на мой транспорт ────────────────────────────────────────
async function loadIncomingTransportRequests() {
  var tk = typeof getToken === 'function' ? getToken() : null;
  const revision=loadIncomingTransportRequests.revision=(loadIncomingTransportRequests.revision||0)+1;
  const owner=user,ownerId=Number(owner?.userId??owner?.id??globalThis.currentUserId);
  const current=()=>user===owner&&getToken()===tk&&revision===loadIncomingTransportRequests.revision&&
    (!ownerId||Number(user.userId??user.id??globalThis.currentUserId)===ownerId);
  if(!owner||!tk)return;
  globalThis.CaucasCabinet?.loadingTransport?.();
  try{
    // The same private snapshot feeds My Transport and its incoming requests.
    const rows=await loadMyTransportOffers(current);
    if(!current()||!rows)return;
    const offers=rows.filter(row=>row.status==='active'||row.status==='taken');
    const byOffer=[];
    let next=0,partial=false;
    async function readRequests(){
      while(current()&&next<offers.length){
        const index=next++,offer=offers[index];
        try{
          const response=await fetch(API_BASE+'/api/transport/'+offer.id+'/requests',{
            headers:{Authorization:'Bearer '+tk},cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)
          });
          const data=await response.json();
          if(!current())return;
          if(!response.ok||!Array.isArray(data?.requests)||data.requests.some(req=>!Number.isSafeInteger(req?.id)||
            req.id<=0||req.transport_offer_id!=null&&Number(req.transport_offer_id)!==offer.id)){partial=true;continue;}
          byOffer[index]=data.requests.map(req=>({...req,_offer:offer}));
        }catch(e){partial=true;}
      }
    }
    await Promise.all(Array.from({length:Math.min(3,offers.length)},readRequests));
    if(!current())return;
    const allRequests=byOffer.flat();
    // Avoid mirroring conversations and accepted contacts in a second hidden list.
    if(!globalThis.CaucasCabinet||!globalThis.CaucasResponses)renderIncomingTransportRequests(allRequests);
    globalThis.CaucasCabinet?.incoming(allRequests,partial);
  }catch(e){if(current())globalThis.CaucasCabinet?.failed('transport');}
}

// Transport request acceptance state belongs to one account/session only.
var _transportAcceptEpoch=0;
var _transportAcceptPending=Object.create(null);
function resetTransportAcceptState(){_transportAcceptEpoch++;_transportAcceptPending=Object.create(null);}
function transportAcceptText(key){return (TRANSLATIONS[lang]||TRANSLATIONS.ru)[key]||TRANSLATIONS.ru[key]||'Не удалось принять запрос. Попробуйте ещё раз.';}
function transportAcceptState(id){
  var state=_transportAcceptPending[id];
  return state&&state.owner===user&&state.token===getToken()&&state.epoch===_transportAcceptEpoch?state:null;
}
function paintTransportAccept(id){
  var state=transportAcceptState(id),key=state?(state.accepted?'transport_req_status_accepted':'transport_req_accept_sending'):'transport_req_btn_accept';
  document.querySelectorAll('[data-transport-accept="'+id+'"]').forEach(function(button){
    button.disabled=!!state;button.textContent=transportAcceptText(key);
    if(state&&!state.accepted)button.setAttribute('aria-busy','true');else button.removeAttribute('aria-busy');
  });
  document.querySelectorAll('[data-transport-reject="'+id+'"]').forEach(function(button){button.disabled=!!state;});
}
function transportAcceptFeedback(id,key){
  var message=transportAcceptText(key);
  document.querySelectorAll('[data-transport-accept-feedback="'+id+'"]').forEach(function(element){element.textContent=message;});
  if(key==='transport_req_accept_success')showToast(message,'#17784f');
  else showToastWarn(message);
}

function renderIncomingTransportRequests(requests) {
  var list = document.getElementById('myTransportRequestsIn');
  if(!list) return;
  var pending = requests.filter(function(r){ return r.status === 'pending'; });
  if(!requests.length) {
    list.innerHTML = '<div class="cab-empty"><div class="cab-empty-icon">📥</div><div class="cab-empty-title">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_req_empty||'Нет запросов') + '</div></div>';
    return;
  }
  var statusLabels = {pending:'⏳ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_req_status_pending||'Ожидает'), accepted:'✅ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_req_status_accepted||'Принят'), rejected:'❌ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_req_status_rejected||'Отклонён'), canceled:'⛔ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_req_status_canceled||'Отозван')};
  list.innerHTML = requests.map(function(req) {
    var offer = req._offer || {};
    var actions = '';
    if(req.status === 'pending') {
      var accept=offer.status==='active'&&Number.isSafeInteger(req.id)&&req.id>0;
      var state=transportAcceptState(req.id);
      actions = '<div style="display:flex;gap:6px;margin-top:8px">' +
        (accept?'<button data-transport-accept="'+req.id+'" onclick="acceptTransportReq(' + req.id + ')"'+(state?' disabled':'')+(state&&!state.accepted?' aria-busy="true"':'')+' style="flex:1;background:#2ecc71;color:#fff;border:none;padding:7px;border-radius:8px;font-size:12px;cursor:pointer;font-weight:600">' + esc(transportAcceptText(state?(state.accepted?'transport_req_status_accepted':'transport_req_accept_sending'):'transport_req_btn_accept')) + '</button>':'') +
        '<button data-transport-reject="'+req.id+'" onclick="rejectTransportReq(' + req.id + ')"'+(state?' disabled':'')+' style="flex:1;background:#fee;border:1px solid #fcc;color:#e74c3c;border-radius:8px;padding:7px;font-size:12px;cursor:pointer">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_req_btn_reject||'✕ Отклонить') + '</button>' +
        '</div><div data-transport-accept-feedback="'+req.id+'" role="status" aria-live="polite" style="font-size:12px;color:#666;margin-top:6px">'+(accept?'':esc(transportAcceptText('transport_req_offer_unavailable')))+'</div>';
    }
    return '<div style="padding:14px 16px;background:#fff;border-bottom:1px solid #f2f2f2;border-left:3px solid #f7b731">' +
      '<div style="font-size:12px;color:#888;margin-bottom:4px">'+ ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_req_offer_label||'По предложению:') + ' ' + esc(offer.from_city||'') + ' → ' + esc(offer.to_city||'') + '</div>' +
      '<div style="font-weight:700">' + publicUserName(req.shipper_name||((TRANSLATIONS[lang]||TRANSLATIONS['ru']).role_shipper||'Грузовладелец'),req.shipper_id??req.user_id) + ' <span style="font-size:11px;color:#888">' + (statusLabels[req.status]||req.status) + '</span></div>' +
      (req.cargo_description ? '<div style="font-size:12px;color:#888;margin-top:2px">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_req_cargo||'Груз:') + ' ' + esc(req.cargo_description) + '</div>' : '') +
      (req.weight_kg ? '<div style="font-size:12px;color:#888">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_req_weight||'Вес:') + ' ' + req.weight_kg + ' ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).unit_kg||'кг') + '</div>' : '') +
      (req.message ? '<div style="font-size:12px;color:#888;margin-top:2px">' + esc(req.message) + '</div>' : '') +
      (req.status === 'accepted' && req.shipper_phone ? '<a href="tel:' + req.shipper_phone + '" style="font-size:12px;color:#1a6ec0;display:block;margin-top:4px">📞 ' + req.shipper_phone + '</a>' : '') +
      (['pending','accepted'].includes(req.status)&&typeof platformChatButton==='function'?platformChatButton('transport_request_id',req.id):'') + actions +
    '</div>';
  }).join('');
}

window.acceptTransportReq = async function(reqId) {
  if(typeof window!=='undefined'&&window.CaucasLegal&&!window.CaucasLegal.allowAction())return;
  var tk = typeof getToken === 'function' ? getToken() : null;
  var id=Number(reqId),owner=user,epoch=_transportAcceptEpoch;
  if(!Number.isSafeInteger(id)||id<=0)return;
  if(!owner||!tk){transportAcceptFeedback(id,'transport_req_accept_auth');return;}
  if(transportAcceptState(id)||window.rejectTransportReq?.pending?.has(tk+':'+id))return;
  var state={owner,token:tk,epoch,accepted:false};_transportAcceptPending[id]=state;
  const current=()=>user===owner&&getToken()===tk&&epoch===_transportAcceptEpoch&&_transportAcceptPending[id]===state;
  paintTransportAccept(id);
  var controller=typeof AbortController==='function'?new AbortController():null,timer;
  try {
    var result=await Promise.race([
      (async function(){
        var options={method:'POST',headers:{'Authorization':'Bearer '+tk},credentials:'omit',redirect:'error'};
        if(controller)options.signal=controller.signal;
        var response=await fetch(API_BASE + '/api/transport-requests/' + id + '/accept',options);
        return {response,data:await response.json().catch(function(){return null;})};
      })(),
      new Promise(function(_,reject){timer=setTimeout(function(){
        if(controller)controller.abort();
        var error=new Error('Transport acceptance timed out');error.name='TimeoutError';reject(error);
      },15000);})
    ]);
    clearTimeout(timer);timer=null;
    var r=result.response,d=result.data;
    if(!current()) return;
    if(!r.ok){
      if(typeof window!=='undefined'&&window.CaucasLegal?.handleError?.(d?.detail))return;
      var key=r.status===401?'transport_req_accept_auth':r.status===403?'transport_req_accept_forbidden':r.status===404?'transport_req_accept_missing':r.status===400||r.status===409?'transport_req_accept_conflict':r.status===429?'transport_req_accept_rate':'transport_req_accept_error';
      transportAcceptFeedback(id,key);return;
    }
    if(r.status!==200||d?.ok!==true||!Number.isSafeInteger(d.deal_id)||d.deal_id<=0){transportAcceptFeedback(id,'transport_req_accept_uncertain');return;}
    state.accepted=true;paintTransportAccept(id);
    transportAcceptFeedback(id,'transport_req_accept_success');
    if(typeof refreshNotifications==='function'){try{Promise.resolve(refreshNotifications()).catch(function(){});}catch{}}
    // The POST is already committed. Refresh failures must not turn it into an error.
    await Promise.allSettled([loadIncomingTransportRequests,loadCabinetData].map(async function(refresh){if(current())await refresh();}));
    if(current())return d;
  } catch(e) {
    if(current()&&!state.accepted)transportAcceptFeedback(id,'transport_req_accept_network');
  } finally {
    clearTimeout(timer);
    if(current()&&!state.accepted){delete _transportAcceptPending[id];paintTransportAccept(id);}
  }
};

window.rejectTransportReq = async function(reqId, reviewed=false) {
  const owner=user,tk=typeof getToken==='function'?getToken():null,epoch=_transportAcceptEpoch;
  if(!owner||!tk){showToastWarn(lang==='ge'?'შედით ანგარიშში':'Войдите в аккаунт');return;}
  if(!Number.isSafeInteger(reqId)||reqId<=0||transportAcceptState(reqId))return;
  const pending=window.rejectTransportReq.pending||(window.rejectTransportReq.pending=new Set()),key=tk+':'+reqId;
  if(pending.has(key))return;
  if(!reviewed&&!confirm((TRANSLATIONS[lang]||TRANSLATIONS.ru).transport_req_confirm_reject||'Отклонить запрос?'))return;
  pending.add(key);
  const current=()=>user===owner&&getToken()===tk&&epoch===_transportAcceptEpoch;
  const fail=()=>showToastWarn(lang==='ge'?'მოთხოვნის უარყოფა ვერ მოხერხდა. განაახლეთ სია.':'Не удалось отклонить запрос. Обновите список.');
  try{
    const response=await fetch(API_BASE+'/api/transport-requests/'+reqId+'/reject',{
      method:'POST',headers:{Authorization:'Bearer '+tk},credentials:'omit',redirect:'error'
    });
    const data=await response.json();
    if(!current())return;
    if(!response.ok||data?.ok!==true||data.request_id!==reqId||data.status!=='rejected'){fail();return;}
    await loadIncomingTransportRequests();
    if(!current())return;
    if(typeof refreshNotifications==='function')refreshNotifications();
    return true;
  }catch(e){if(current())fail();}
  finally{pending.delete(key);}
};

// ── Мои отклики на транспорт (грузовладелец) ─────────────────────────────────
async function loadMyTransportRequestsOut() {
  var tk = typeof getToken === 'function' ? getToken() : null;
  if(!user||!tk)return;
  const seq=(loadMyTransportRequestsOut.seq||0)+1;
  loadMyTransportRequestsOut.seq=seq;
  const owner=user,current=()=>user===owner&&getToken()===tk&&loadMyTransportRequestsOut.seq===seq;
  try {
    var r = await fetch(API_BASE + '/api/transport-requests/my', {headers: {'Authorization': 'Bearer ' + tk}});
    var d = await r.json();
    if(!current())return;
    if(!r.ok||!Array.isArray(d.requests)){globalThis.CaucasResponses?.failed('requests');return;}
    globalThis.CaucasResponses?.requests(d.requests,d.total);
    renderMyTransportRequestsOut(d.requests);
  } catch(e) {if(current())globalThis.CaucasResponses?.failed('requests');}
}

function renderMyTransportRequestsOut(requests) {
  var list = document.getElementById('myTransportRequestsOut');
  if(!list) return;
  if(!requests.length) {
    list.innerHTML = '<div class="cab-empty"><div class="cab-empty-icon">📤</div><div class="cab-empty-title">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_req_out_empty||'Нет откликов') + '</div></div>';
    return;
  }
  const ge=lang==='ge';
  var statusLabels = ge?{pending:"მოლოდინში",accepted:"მიღებულია",rejected:"უარყოფილია",canceled:"გაუქმებულია"}:{pending:'⏳ Ожидает', accepted:'✅ Принят', rejected:'❌ Отклонён', canceled:'⛔ Отозван'};
  list.innerHTML = requests.map(function(req) {
    var cancelBtn = req.status === 'pending' ? '<button onclick="cancelMyTransportReq(' + req.id + ')" style="margin-top:6px;background:#fee;border:1px solid #fcc;color:#e74c3c;border-radius:6px;padding:5px 12px;font-size:11px;cursor:pointer">'+(ge?'გაუქმება':'Отозвать')+'</button>' : '';
    return '<div style="padding:14px 16px;background:#fff;border-bottom:1px solid #f2f2f2;border-left:3px solid #3498db">' +
      '<div style="font-weight:700">'+(ge?'შეთავაზება':'Предложение')+' #' + esc(req.transport_offer_id) + ' <span style="font-size:11px;color:#888">' + esc(statusLabels[req.status]||req.status) + '</span></div>' +
      (req.cargo_description ? '<div style="font-size:12px;color:#888;margin-top:2px">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_req_cargo||'Груз:') + ' ' + esc(req.cargo_description) + '</div>' : '') +
      (req.message ? '<div style="font-size:12px;color:#888">' + esc(req.message) + '</div>' : '') +
      (req.status === 'accepted' ? '<div style="font-size:12px;color:#2ecc71;margin-top:4px">'+(ge?'გადამზიდავმა მოთხოვნა მიიღო. ნახეთ „გარიგებები“.':'Перевозчик принял запрос. Откройте «Сделки».')+'</div>' : '') +
      (['pending','accepted'].includes(req.status)&&typeof platformChatButton==='function'?platformChatButton('transport_request_id',req.id):'') + cancelBtn +
    '</div>';
  }).join('');
}

window.cancelMyTransportReq = async function(reqId, reviewed=false) {
  const owner=user,tk=typeof getToken==='function'?getToken():null,epoch=_transportAcceptEpoch;
  if(!owner||!tk){showToastWarn(lang==='ge'?'შედით ანგარიშში':'Войдите в аккаунт');return;}
  if(!Number.isSafeInteger(reqId)||reqId<=0)return;
  const pending=window.cancelMyTransportReq.pending||(window.cancelMyTransportReq.pending=new Set()),key=tk+':'+reqId;
  if(pending.has(key))return;
  if(!reviewed&&!confirm((TRANSLATIONS[lang]||TRANSLATIONS.ru).transport_req_confirm_cancel||'Отозвать отклик?'))return;
  pending.add(key);
  const current=()=>user===owner&&getToken()===tk&&epoch===_transportAcceptEpoch;
  const fail=()=>showToastWarn(lang==='ge'?'მოთხოვნის გაუქმება ვერ მოხერხდა. განაახლეთ სია.':'Не удалось отозвать запрос. Обновите список.');
  try{
    const response=await fetch(API_BASE+'/api/transport-requests/'+reqId,{
      method:'DELETE',headers:{Authorization:'Bearer '+tk},credentials:'omit',redirect:'error'
    });
    const data=await response.json();
    if(!current())return;
    if(!response.ok||data?.ok!==true||data.request_id!==reqId||data.status!=='canceled'){fail();return;}
    await loadMyTransportRequestsOut();
    if(!current())return;
    if(!reviewed&&typeof showToast==='function')showToast(lang==='ge'?'მოთხოვნა გაუქმდა':'Запрос отозван');
    return true;
  }catch(e){if(current())fail();}
  finally{pending.delete(key);}
};

// ── Подписки на транспорт ─────────────────────────────────────────────────────
async function loadMyTransportSubs() {
  var tk = typeof getToken === 'function' ? getToken() : null;
  const owner=user,current=()=>user===owner&&getToken()===tk;
  if(!owner)return;
  if(!tk) return;
  try {
    var r = await fetch(API_BASE + '/api/transport-subscriptions/', {headers: {'Authorization': 'Bearer ' + tk}});
    var d = await r.json();
    if(!r.ok||!current())return;
    renderMyTransportSubs(d.subscriptions || []);
  } catch(e) {}
}

function renderMyTransportSubs(subs) {
  var list = document.getElementById('myTransportSubsList');
  if(!list) return;
  if(!subs.length) {
    list.innerHTML = '<div class="cab-empty"><div class="cab-empty-icon">🔔</div><div class="cab-empty-title">' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).transport_sub_empty||'Нет подписок на транспорт') + '</div></div>';
    return;
  }
  var _curLang = (typeof lang !== 'undefined' ? lang : null) || 'ru';
  var _T3 = TRANSLATIONS[_curLang] || TRANSLATIONS['ru'];
  list.innerHTML = subs.map(function(s) {
    /* Always pass through translateCity — it handles both ka→ru and ru→ka based on lang */
    var fromDisp = typeof translateCity==='function' ? translateCity(s.from_city) : s.from_city;
    var toDisp   = typeof translateCity==='function' ? translateCity(s.to_city)   : s.to_city;
    var statusColor = s.is_active ? '#2ecc71' : '#aaa';
    var statusText  = s.is_active ? (_T3.sub_active||'Активна') : (_T3.sub_inactive||'Отключена');
    return '<div style="background:#fff;border:1px solid #e8eaf0;border-radius:10px;padding:14px;margin:8px 16px">' +
      '<div style="display:flex;justify-content:space-between;align-items:center">' +
        '<div style="font-weight:700">' + esc(fromDisp) + ' → ' + esc(toDisp) +
          ' <span style="color:' + statusColor + ';font-size:11px">● ' + statusText + '</span></div>' +
        '<button onclick="deleteTransportSub(' + s.id + ')" style="background:#fee;border:1px solid #fcc;color:#e74c3c;border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer">✕</button>' +
      '</div>' +
      '<div style="font-size:12px;color:#aaa;margin-top:4px">TG: ' + (s.notify_tg?'✅':'—') + ' · Email: ' + (s.notify_email?'✅':'—') + '</div>' +
    '</div>';
  }).join('');
}

window.createTransportSub = async function() {
  var from = _cityToRu((document.getElementById('tsSubFrom')||{}).value||window._tsSubFromValue||'');
  var to   = _cityToRu((document.getElementById('tsSubTo')  ||{}).value||window._tsSubToValue  ||'');
  var errEl = document.getElementById('tsSubError');
  if(!from.trim()||!to.trim()){ if(errEl){errEl.textContent=((TRANSLATIONS[lang]||TRANSLATIONS['ru']).err_fill_cities||'Заполните оба города');errEl.style.display='block';} return; }
  if(errEl) errEl.style.display='none';
  var tk = typeof getToken==='function' ? getToken() : null;
  if(!tk){ openAuth('login'); return; }
  try {
    var r = await fetch(API_BASE + '/api/transport-subscriptions/', {
      method:'POST', headers:{'Authorization':'Bearer '+tk,'Content-Type':'application/json'},
      body: JSON.stringify({from_city: from.trim(), to_city: to.trim()}),
    });
    var d = await r.json();
    if(r.status===201) {
      if(document.getElementById('tsSubFrom')) document.getElementById('tsSubFrom').value='';
      if(document.getElementById('tsSubTo'))   document.getElementById('tsSubTo').value='';
      window._tsSubFromValue=''; window._tsSubToValue='';
      await loadMyTransportSubs();
      pushNotif('✅ ' + ((TRANSLATIONS[lang]||TRANSLATIONS['ru']).sub_created||'Подписка создана'), from+' → '+to, []);
    } else {
      if((r.status===400 && typeof d.detail==='string' && d.detail.startsWith('Превышен лимит подписок')) ||
         (r.status===403 && d.detail?.error==='limit_exceeded')) {
        if(errEl){ errEl.textContent=(TRANSLATIONS[lang]||TRANSLATIONS.ru).free_route_limit; errEl.style.display='block'; }
        else showLimitModal({resource:'subscriptions'});
      } else {
        var msg=d.detail||'Ошибка'; if(typeof msg==='object') msg=JSON.stringify(msg);
        if(errEl){errEl.textContent=msg;errEl.style.display='block';}
      }
    }
  } catch(e) { if(errEl){errEl.textContent=((TRANSLATIONS[lang]||TRANSLATIONS['ru']).err_network||'Ошибка сети');errEl.style.display='block';} }
};

window.deleteTransportSub = async function(subId) {
  if(!confirm((TRANSLATIONS[lang]||TRANSLATIONS['ru']).confirm_delete_sub||'Удалить подписку?')) return;
  var tk = typeof getToken==='function' ? getToken() : null;
  if(!tk) return;
  try {
    await fetch(API_BASE + '/api/transport-subscriptions/' + subId, {method:'DELETE', headers:{'Authorization':'Bearer '+tk}});
    await loadMyTransportSubs();
  } catch(e) {}
};

// ─── Q-014: City Autocomplete ─────────────────────────────────────────────────
function _setupCityAutocomplete(inputId, options) {
  // options: { lang: 'ru', onSelect: function(city){} }
  var input = document.getElementById(inputId);
  if(!input) return;
  // Идемпотентность — повторный вызов не создаёт дубли
  if(input.dataset.autocompleteReady) return;
  input.dataset.autocompleteReady = '1';

  // Создаём выпадающий список
  var dropdown = document.createElement('div');
  dropdown.className = 'city-autocomplete-dropdown';
  dropdown.style.cssText = 'position:absolute;z-index:9999;background:#fff;border:1px solid #e0e0e0;border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,.1);max-height:200px;overflow-y:auto;display:none;min-width:200px;width:100%;top:100%;left:0;margin-top:2px';
  input.parentElement.style.position = 'relative';
  input.parentElement.appendChild(dropdown);

  var debounceTimer = null;
  var lastValue = '';

  input.addEventListener('input', function() {
    var q = this.value.trim();
    delete input.dataset.cityId;delete input.dataset.cityKey;delete input.dataset.cityLabel;
    if(q === lastValue) return;
    lastValue = q;
    clearTimeout(debounceTimer);
    if(q.length < 2) { dropdown.style.display='none'; return; }
    debounceTimer = setTimeout(function() {
      _fetchCitySuggestions(q, typeof lang!=='undefined'?lang:(options.lang||'ru'), function(results) {
        if(input.value.trim()!==q)return;
        // БАГ-3 fix: дедупликация по name_ru
        var seen = {}; results = results.filter(function(r){ var k = r.name_ru||r.display_name; if(seen[k]) return false; seen[k]=1; return true; });
        if(!results.length) { dropdown.style.display='none'; return; }
        dropdown.innerHTML = results.map(function(r) {
          var nameRu=r.name_ru||r.name||String(r.display_name||'').split(',')[0];
          var nameLocal=r.name_local||r.name_ge||'';
          var display=r.display_name||nameRu;
          var cityKey=typeof r.canonical_key==='string'?r.canonical_key:'';
          var cityId=cityKey&&Number.isSafeInteger(Number(r.city_id||r.id))&&Number(r.city_id||r.id)>0?String(r.city_id||r.id):'';
          return '<div class="city-autocomplete-item" style="padding:8px 12px;cursor:pointer;font-size:13px;border-bottom:1px solid #f5f5f5" data-name="'+esc(display)+'" data-ru="'+esc(nameRu)+'" data-city-id="'+esc(cityId)+'" data-city-key="'+esc(cityKey)+'">'+
            '<span style="font-weight:600">'+esc(nameRu)+'</span>'+
            (nameLocal&&nameLocal!==nameRu?'<span style="font-size:11px;color:#aaa;margin-left:6px">'+esc(nameLocal)+'</span>':'')+'</div>';
        }).join('');
        dropdown.querySelectorAll('.city-autocomplete-item').forEach(function(item) {
          item.addEventListener('click', function() {
            var name=this.getAttribute('data-ru')||this.getAttribute('data-name').split(',')[0];
            input.value=name;
            var id=this.getAttribute('data-city-id'),key=this.getAttribute('data-city-key');
            if(id)input.dataset.cityId=id;
            if(key)input.dataset.cityKey=key;
            input.dataset.cityLabel=name.trim();
            dropdown.style.display='none';
            if(options.onSelect)options.onSelect({name:name,display:this.getAttribute('data-name'),city_id:id?Number(id):null,canonical_key:key||null});
          });
          item.addEventListener('mouseover', function(){this.style.background='#f8f9fa';});
          item.addEventListener('mouseout', function(){this.style.background='';});
        });
        dropdown.style.display = 'block';
      });
    }, 300);
  });

  document.addEventListener('click', function(e) {
    if(!input.contains(e.target) && !dropdown.contains(e.target)) {
      dropdown.style.display = 'none';
    }
  });
}

function _fetchCitySuggestions(q, lang, callback) {
  // Q-014 §4: timeout 3 сек — fallback на CITIES без сообщения об ошибке
  var done=false;
  var timer=setTimeout(function(){
    if(done) return; done=true;
    var fallback=(typeof CITIES!=='undefined'?CITIES:[])
      .filter(function(c){return c.name.toLowerCase().includes(q.toLowerCase());})
      .slice(0,6)
      .map(function(c){return {name_ru:c.name,name_local:c.nameGe||c.name,display_name:c.name};});
    callback(fallback);
  },3000);
  fetch(API_BASE + '/api/cities/search?q=' + encodeURIComponent(q) + '&lang=' + lang + '&limit=6')
    .then(function(r){ return r.json(); })
    .then(function(d){
      if(done) return; done=true; clearTimeout(timer);
      callback(d.results || []);
    })
    .catch(function() {
      if(done) return; done=true; clearTimeout(timer);
      // Fallback на CITIES при недоступности API
      var fallback = (typeof CITIES !== 'undefined' ? CITIES : [])
        .filter(function(c){ return c.name.toLowerCase().includes(q.toLowerCase()); })
        .slice(0,6)
        .map(function(c){ return {name_ru: c.name, name_local: c.nameGe||c.name, display_name: c.name}; });
      callback(fallback);
    });
}

// ── TOAST WARN ─────────────────────────────────────────────────────────────
// Кастомный warning toast — заменяет нативный alert() для локализованных сообщений
// Универсальный toast (нейтральный/синий) — вместо alert()
function showToast(msg, color) {
  color = color || '#1a1a2e';
  var t = document.createElement('div');
  t.style.cssText = [
    'position:fixed','bottom:max(90px,var(--bnav-clearance,0px))','left:50%','transform:translateX(-50%)',
    'background:'+color,'color:#fff','padding:13px 22px','border-radius:12px',
    'font-weight:700','font-size:14px','z-index:99999',
    'box-shadow:0 4px 20px rgba(0,0,0,.25)',
    'max-width:90vw','text-align:center','pointer-events:none','white-space:pre-line'
  ].join(';');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(function(){ t.remove(); }, 4000);
}
window.showToast = showToast;

function showToastWarn(msg) {
  const t = document.createElement('div');
  t.textContent = msg;
  t.style.cssText = [
    'position:fixed',
    'bottom:max(90px,var(--bnav-clearance,0px))',
    'left:50%',
    'transform:translateX(-50%)',
    'background:#e74c3c',
    'color:#fff',
    'padding:13px 22px',
    'border-radius:12px',
    'font-weight:700',
    'font-size:14px',
    'z-index:99999',
    'box-shadow:0 4px 20px rgba(0,0,0,.25)',
    'max-width:90vw',
    'text-align:center',
    'pointer-events:none'
  ].join(';');
  document.body.appendChild(t);
  setTimeout(function(){ t.remove(); }, 3500);
}
window.showToastWarn = showToastWarn;

// Защитные ограничения и ответы старых версий API. Не показываем сырой ответ сервера.
function showLimitModal(errData) {
  const t = TRANSLATIONS[lang] || TRANSLATIONS.ru;
  const routes = ['subscriptions','transport_subscriptions'].includes(errData?.resource);
  showToastWarn(routes ? t.free_route_limit : t.free_action_limit);
}
window.showLimitModal = showLimitModal;

// Обёртка: разбирает 403 ответ от API и показывает модал если limit_exceeded
async function handleApiLimitError(response) {
  if(response.status !== 403) return false;
  try {
    var d = await response.clone().json();
    if(d.detail && d.detail.error === 'limit_exceeded') {
      showLimitModal(d.detail);
      return true;
    }
  } catch(e) {}
  return false;
}

// ── Страница /payment/success ─────────────────────────────────────────────────
(function() {
  var params = new URLSearchParams(window.location.search);
  var pid = params.get('pid');
  if(!pid || !window.location.pathname.includes('payment')) return;

  var overlay = document.getElementById('paymentSuccessOverlay');
  if(overlay) {
    overlay.style.display = 'flex';
    var icon  = document.getElementById('paySuccessIcon');
    var title = document.getElementById('paySuccessTitle');
    var text  = document.getElementById('paySuccessText');
    var acts  = document.getElementById('paySuccessActions');

    var attempts = 0;
    var maxAttempts = 90; // 3 мин polling
    var tk = typeof getToken==='function' ? getToken() : localStorage.getItem('ch_token');

    function poll() {
      attempts++;
      if(!tk) { showResult(false, 'Войдите в аккаунт чтобы проверить статус.'); return; }
      fetch(API_BASE + '/api/payments/status/' + pid, {headers:{'Authorization':'Bearer '+tk}})
        .then(function(r){ return r.json(); })
        .then(function(d) {
          if(d.status === 'paid') {
            showResult(true, d.type);
          } else if(d.status === 'failed' || d.status === 'cancelled') {
            showResult(false, 'Оплата не прошла. Обратитесь в поддержку.');
          } else if(attempts >= maxAttempts) {
            showResult(false, 'Время ожидания истекло. Напишите нам: @caucashub_bot (укажите Payment ID: ' + pid + ')');
          } else {
            setTimeout(poll, 2000);
          }
        })
        .catch(function() {
          if(attempts < maxAttempts) setTimeout(poll, 3000);
          else showResult(false, 'Ошибка связи. Напишите @caucashub_bot');
        });
    }

    function showResult(ok, typeOrMsg) {
      var TYPE_NAMES = {
        plan_pro:'Pro план', plan_business:'Business план',
        promote_24h:'продвижение на 24 часа', promote_72h:'продвижение на 3 дня', promote_168h:'продвижение на 7 дней'
      };
      if(ok) {
        icon.textContent = '✅';
        title.textContent = 'Оплата прошла успешно!';
        text.textContent = 'Услуга "' + (TYPE_NAMES[typeOrMsg]||typeOrMsg) + '" активирована.';
        acts.style.display = 'block';
        // Обновляем данные пользователя
        if(tk) fetch(API_BASE + '/api/users/me', {headers:{'Authorization':'Bearer '+tk}})
          .then(function(r){ return r.json(); })
          .then(function(u){ if(u&&u.id&&user&&getToken()===tk&&Number(u.id)===Number(user.userId??user.id??currentUserId)){ user=u; } })
          .catch(function(){});
        setTimeout(function(){ window.location.href = '/#cabinet'; }, 4000);
      } else {
        icon.textContent = '❌';
        title.textContent = 'Что-то пошло не так';
        text.textContent = typeOrMsg;
        acts.style.display = 'block';
      }
    }

    setTimeout(poll, 1000);
  }
})();

// ── История платежей ─────────────────────────────────────────────────────────
async function loadMyPayments() {
  var list = document.getElementById('paymentsList');
  if(!list) return;
  var isGe = lang === 'ge';
  var tk = typeof getToken==='function' ? getToken() : null;
  const owner=user,current=()=>user===owner&&getToken()===tk;
  if(!owner)return;
  if(!tk) {
    list.innerHTML = '<div style="text-align:center;color:#aaa;padding:32px">' + (isGe ? 'შედით ანგარიშში' : 'Войдите в аккаунт') + '</div>';
    return;
  }

  // Заголовок вкладки
  var titleEl = list.previousElementSibling;
  if(titleEl && titleEl.style && titleEl.tagName === 'DIV') {
    // ищем h3 или первый div с заголовком
  }
  var cabTitle = document.querySelector('#cabTab-payments [style*="font-weight:700"]');
  if(cabTitle) cabTitle.textContent = isGe ? '🧾 გადახდების ისტორია' : '🧾 История платежей';

  try {
    var r = await fetch(API_BASE + '/api/payments/my', {headers:{'Authorization':'Bearer '+tk}});
    var d = await r.json();
    if(!r.ok||!current())return;
    var payments = d.payments || [];

    if(!payments.length) {
      list.innerHTML = '<div style="text-align:center;color:#aaa;padding:32px;font-size:14px">'
        + (isGe ? 'გადახდების ისტორია ცარიელია' : 'История платежей пуста') + '</div>';
      return;
    }

    var TYPE_NAMES = isGe ? {
      plan_pro:'Pro გეგმა', plan_business:'Business გეგმა',
      promote_24h:'ტოპი 24 საათი', promote_72h:'ტოპი 3 დღე', promote_168h:'ტოპი 7 დღე'
    } : {
      plan_pro:'Pro план', plan_business:'Business план',
      promote_24h:'Топ 24 часа', promote_72h:'Топ 3 дня', promote_168h:'Топ 7 дней'
    };
    var STATUS_COLORS = {pending:'#f7b731', paid:'#2ecc71', failed:'#e74c3c', cancelled:'#aaa'};
    var STATUS_LABELS = isGe
      ? {pending:'მოლოდინში', paid:'გადახდილია', failed:'შეცდომა', cancelled:'გაუქმდა'}
      : {pending:'Ожидает', paid:'Оплачен', failed:'Ошибка', cancelled:'Отменён'};

    var dtLocale = isGe ? 'ka-GE' : 'ru-RU';
    list.innerHTML = payments.map(function(p) {
      var dt = p.created_at ? new Date(p.created_at).toLocaleString(dtLocale,{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'}) : '—';
      return '<div style="display:flex;justify-content:space-between;align-items:center;padding:12px;border-bottom:1px solid #f0f2f5">'
        + '<div>'
        + '<div style="font-size:13px;font-weight:600;color:#1a1a2e">' + (TYPE_NAMES[p.type]||p.type) + '</div>'
        + '<div style="font-size:11px;color:#aaa;margin-top:2px">' + dt + ' · #' + p.id + '</div>'
        + '</div>'
        + '<div style="text-align:right">'
        + '<div style="font-size:13px;font-weight:700">₾' + p.amount_gel + '</div>'
        + '<div style="font-size:11px;color:' + (STATUS_COLORS[p.status]||'#aaa') + ';font-weight:600">' + (STATUS_LABELS[p.status]||p.status) + '</div>'
        + '</div>'
        + '</div>';
    }).join('');
  } catch(e) {
    if(!current())return;
    list.innerHTML = '<div style="text-align:center;color:#e74c3c;padding:32px">'
      + (isGe ? 'ჩატვირთვის შეცდომა' : 'Ошибка загрузки') + '</div>';
  }
}
