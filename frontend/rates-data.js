/* Public listing prices only. No account data, history, quotes or exchange rates. */
(function () {
  'use strict';

  const PAGE_SIZE = 200;
  const MAX_PAGES = 50;
  const DAY = 86400000;
  const types = new Set(['tent','ref','reftent','megatent','bort','termos','gazel','container',
    'auto','evacuator','cistern','grain','dump','other']);
  const testMarker = /(?:^|[^\p{L}])(?:test|demo|тест(?:ов(?:ая|ый|ое))?|демо|ტესტი?|სატესტო|დემო)(?!\p{L})/iu;
  const validId = n => Number.isSafeInteger(n) && n > 0;

  // Match listing_freshness.py: database timestamps without an offset are UTC;
  // load_date is already a calendar day. Georgia is UTC+04 throughout the year.
  const localDay = ms => new Date(ms + 4 * 3600000).toISOString().slice(0, 10);
  function validDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
    const ms = Date.parse(value);
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
  }
  function timestamp(value) {
    if (typeof value !== 'string' || !validDay(value.slice(0, 10)) ||
        !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?$/.test(value)) return NaN;
    return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + 'Z');
  }
  function day(value) {
    if (validDay(value)) return value;
    const ms = timestamp(value);
    return Number.isFinite(ms) ? localDay(ms) : null;
  }
  function listingPeriod(row, transport, now) {
    const start = day(transport ? row.available_from : row.load_date);
    const endValue = transport ? row.available_to : row.load_date_end;
    const end = endValue == null ? start : day(endValue);
    if (!start || !end || end < start || end < localDay(now)) return null;
    if (transport) {
      const confirmed = timestamp(row.last_confirmed_at);
      if (row.dates_expired !== false || row.availability_status !== 'confirmed' ||
          !Number.isFinite(confirmed) || confirmed > now || confirmed < now - 7 * DAY) return null;
    }
    return start === end ? {date:start} : {date:start,dateEnd:end};
  }

  // Only the canonical country-qualified settlement is a grouping key. A pin
  // can include its owner's free-text label first in the aliases. Never use it.
  function city(row, side) {
    const key = row[side + '_city_key'], country = row[side + '_country_iso'];
    const location = row[side + '_location'], aliases = row[side + '_city_aliases'];
    if (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country) ||
        typeof key !== 'string' || key.length > 150 || !key.startsWith(country.toLowerCase() + ':') ||
        !/^[a-z]{2}:[\p{L}\d-]+$/u.test(key) || !Array.isArray(aliases)) return null;
    if (location && (location.settlement_key !== key || location.country_iso !== country ||
        !['settlement','point'].includes(location.kind))) return null;
    const names = aliases.filter(name => typeof name === 'string' && name.length <= 90 &&
      /^[\p{L}][\p{L} .’'-]*$/u.test(name) && !(location?.kind === 'point' && location.label === name));
    // public_aliases() sorts historical short forms (Батум / ბათუმ) before
    // canonical names. Prefer the bilingual catalogue pair when both match.
    if (typeof CITIES !== 'undefined' && Array.isArray(CITIES)) {
      const match = CITIES.find(entry => names.includes(entry.name) && names.includes(entry.nameGe));
      if (match) return {ru:match.name, ka:match.nameGe};
    }
    names.sort((a,b) => b.length - a.length);
    const ru = names.find(name => /^[А-ЯЁ]/.test(name)) || names.find(name => /[а-яё]/i.test(name));
    const ka = names.find(name => /\p{Script=Georgian}/u.test(name));
    const latin = names.find(name => /^[A-Z]/.test(name));
    if (!ru && !ka && !latin) return null;
    return {ru:ru || latin || ka, ka:ka || latin || ru};
  }

  // Allow only fields consumed by the existing public detail dialogs.
  const commonFields = ['id','user_id','created_at','status','is_demo','urgent','route_scope',
    'from_city_id','to_city_id','from_city_key','to_city_key','from_country_iso','to_country_iso',
    'from_city_aliases','to_city_aliases','from_location','to_location','rating','review_count','rating_verified'];
  const offerFields = commonFields.concat(['from_city','to_city','truck_type','capacity_kg','company_name','notes',
    'available_from','available_to','availability_status','last_confirmed_at','dates_expired','capacity_valid','trips_count']);
  const loadFields = commonFields.concat(['from','to','from2','to2','scope','kg','type','co','desc','pay','cur',
    'date','date2','load_date','load_date_end','rat','trips','owner_verified','completed_deals','ratings_received']);
  function publicItem(row, transport, price, currency, period) {
    const raw = {};
    for (const field of transport ? offerFields : loadFields) {
      if (Object.hasOwn(row, field)) raw[field] = row[field];
    }
    if (transport && currency === '$') raw.price_usd = price;
    else raw.price = price;
    // Only pass this to the native listing dialog. Never serialize it in a rate summary.
    return Object.defineProperty({id:row.id, price, ...period}, 'raw', {value:raw});
  }

  // Database NUMERIC(12,2) can arrive as a JSON number or a decimal string.
  function amount(value) {
    if (typeof value === 'string' && /^\d{1,10}(?:\.\d{1,2})?$/.test(value)) value = Number(value);
    return Number.isFinite(value) && value >= 0 && value < 1e10 &&
      Math.round(value * 100) / 100 === value ? value : NaN;
  }

  function group(rows, source, scope, now) {
    const transport = source === 'transport', buckets = new Map();
    for (const row of rows) {
      if (row.is_demo !== false || row.is_test || row.status !== 'active' || row.route_scope !== scope ||
          !validId(row.user_id) || [row.company_name, row.co, row.notes, row.desc].some(
            text => typeof text === 'string' && testMarker.test(text))) continue;
      if (scope === 'local' ? row.from_country_iso !== 'GE' || row.to_country_iso !== 'GE'
                           : row.from_country_iso === row.to_country_iso) continue;
      const fromKey = row.from_city_key, toKey = row.to_city_key;
      const from = city(row, 'from'), to = city(row, 'to');
      if (!from || !to || fromKey === toKey) continue;
      const type = transport ? row.truck_type : row.type, kg = transport ? row.capacity_kg : row.kg;
      if (!types.has(type) || !Number.isFinite(kg) || kg <= 0 || (type === 'gazel' && kg > 3500) ||
          (transport ? row.capacity_valid !== true || kg > 100000 : kg < 1 || kg > 50000)) continue;
      const created = timestamp(row.created_at), period = listingPeriod(row, transport, now);
      if (!period || !Number.isFinite(created) || created > now) continue;
      // Use the same displayed denomination as the public listing. Never infer it from scope.
      const usd = transport && (row.price == null || amount(row.price) === 0);
      const currency = transport ? (usd ? '$' : '₾') : row.cur;
      const price = amount(usd ? row.price_usd : row.price);
      if (!(price > 0) || (currency !== '₾' && currency !== '$')) continue;
      const key = [source,scope,fromKey,toKey,type,kg,currency].join('|');
      if (!buckets.has(key)) {
        buckets.set(key, {key,fromKey,toKey,from,to,type,kg,currency,authors:new Map(),latest:-Infinity});
      }
      const bucket = buckets.get(key), prior = bucket.authors.get(row.user_id);
      // Promotions change feed order but must not let one account set several prices.
      if (prior && (prior.created > created || (prior.created === created && prior.item.id >= row.id))) continue;
      bucket.authors.set(row.user_id, {created, item:publicItem(row, transport, price, currency, period)});
      bucket.latest = Math.max(bucket.latest, created);
    }
    const groups = [];
    for (const {authors, ...summary} of buckets.values()) {
      const n = authors.size;
      if (n < 3) continue;
      const items = Array.from(authors.values(), entry => entry.item)
        .sort((a,b) => a.price - b.price || a.id - b.id);
      const prices = items.map(item => item.price);
      const mid = Math.floor(n / 2);
      const med = n % 2 ? prices[mid] : (Math.round(prices[mid - 1] * 100) + Math.round(prices[mid] * 100)) / 200;
      groups.push({...summary,n,items,prices,min:prices[0],max:prices[n-1],med});
    }
    return groups.sort((a,b) => b.n - a.n || b.latest - a.latest || a.key.localeCompare(b.key));
  }

  async function fetchRates({scope, source, signal}) {
    if (!['local','intl'].includes(scope) || !['loads','transport'].includes(source)) {
      throw new TypeError('Invalid rates feed');
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (signal?.aborted) cancel();
    signal?.addEventListener('abort', cancel, {once:true});
    const timeout = setTimeout(cancel, 20000);
    const seen = new Set(), rows = [];
    const transport = source === 'transport';
    const feed = API_BASE + '/api/' + source + '/?scope=' + scope + (transport ? '&available_only=true' : '');
    let total;
    try {
      do {
        const offset = rows.length;
        const response = await fetch(feed + '&limit=' + PAGE_SIZE + '&offset=' + offset, {
          method:'GET', credentials:'omit', cache:'no-store', redirect:'error', signal:controller.signal
        });
        if (!response.ok) throw new Error('Rates feed unavailable');
        const data = await response.json(), page = data?.[transport ? 'offers' : 'loads'];
        // Reject inconsistent or truncated pagination rather than report a biased sample.
        if (!Array.isArray(page) || !Number.isSafeInteger(data.total) || data.total < 0 ||
            data.total > MAX_PAGES * PAGE_SIZE || (total !== undefined && total !== data.total) ||
            (data.offset != null && data.offset !== offset) ||
            page.length !== Math.min(PAGE_SIZE, data.total - offset)) throw new Error('Incomplete rates feed');
        total = data.total;
        for (const row of page) {
          if (!validId(row?.id) || seen.has(row.id)) throw new Error('Invalid rates page');
          seen.add(row.id);
          rows.push(row);
        }
      } while (rows.length < total);
      const updatedAt = Date.now();
      return {groups:group(rows, source, scope, updatedAt), updatedAt};
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
    }
  }

  window.CaucasRatesData = Object.freeze({fetch:fetchRates});
})();
