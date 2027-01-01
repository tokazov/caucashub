// Private account analytics. Project /api/deals/my onto only the fields used by the UI.
(function () {
  'use strict';

  const calendar = new Intl.DateTimeFormat('en-US', {
    timeZone:'Asia/Tbilisi', year:'numeric', month:'2-digit', day:'2-digit'
  });

  function localDate(time) {
    const date = {};
    for (const part of calendar.formatToParts(time)) date[part.type] = Number(part.value);
    return {month:date.year * 12 + date.month - 1, day:date.day};
  }

  function idOf(value) {
    if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) value = Number(value);
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  function city(value) {
    return typeof value === 'string' && value.trim() ? value.trim().replace(/\s+/g,' ') : '—';
  }

  function centsOf(value) {
    // Backend Numeric(12,2) can arrive as a decimal string or a JSON number.
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) return null;
    return Math.round(Number(value) * 100);
  }

  function build(deals, userId, now = new Date()) {
    const owner = idOf(userId);
    const current = localDate(new Date(now)).month;
    let first = current - 5;
    const seen = new Set(), routeIds = new Map(), routes = [], rows = [], scores = [];

    for (const deal of Array.isArray(deals) ? deals : []) {
      const id = idOf(deal?.id);
      if (!owner || !id || seen.has(id)) continue;
      const carrier = idOf(deal.carrier_id), shipper = idOf(deal.shipper_id);
      if (!carrier || !shipper || carrier === shipper || (owner !== carrier && owner !== shipper)) continue;
      if (deal.status !== 'completed' && deal.status !== 'rated') continue;
      if (deal.shipper_confirmed !== true || deal.carrier_confirmed !== true) continue;
      seen.add(id);

      // Profile reviews cover both roles and all periods, independently of the quoted currency.
      const score = deal.counterparty_review?.score;
      if (Number.isInteger(score) && score >= 1 && score <= 5) scores.push(score);

      const currency = deal.currency;
      if (currency !== 'GEL' && currency !== 'USD') continue;
      const stamp = deal.completed_at;
      if (typeof stamp !== 'string' || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(stamp)) continue;
      const time = Date.parse(stamp);
      if (!Number.isFinite(time) || new Date(stamp.slice(0,10)).toISOString().slice(0,10) !== stamp.slice(0,10)) continue;
      const {month,day} = localDate(time);
      if (month > current) continue;
      first = Math.min(first, month);

      const pair = [city(deal.load_from),city(deal.load_to)];
      const key = JSON.stringify(pair).toLowerCase();
      if (!routeIds.has(key)) routeIds.set(key, routes.push(pair) - 1);
      const cents = centsOf(deal.agreed_price === undefined ? deal.price : deal.agreed_price);
      rows.push({id, time, month, day, role:owner === carrier ? 0 : 1, currency,
        route:routeIds.get(key), cents, sum:cents === null ? null : cents / 100});
    }

    const months = Array.from({length:current - first + 1}, (_, i) => {
      const m = first + i;
      return Math.floor(m / 12) + '-' + String(1 + m % 12).padStart(2,'0');
    });
    for (const row of rows) row.month -= first;
    rows.sort((a,b) => a.time - b.time || a.id - b.id);
    return {months, routes, rows, scores};
  }

  window.CaucasMetrics = {build};
})();
