/* Private saved routes. Keep both collections in memory only for this cabinet session.
   Load and transport subscriptions are distinct resources even when their IDs coincide. */
(function () {
  'use strict';
  const paths = {loads:'/api/subscriptions/', trucks:'/api/transport-subscriptions/'};
  const validId = n => Number.isSafeInteger(n) && n > 0;
  const bool = v => typeof v === 'boolean' ? v : null;
  const fail = code => ({ok:false, code});
  const empty = canTrucks => ({
    loads:[], trucks:[], canTrucks, linked:null, routesEnabled:null, busy:false,
    loading:{loads:false, trucks:false}, error:{loads:false, trucks:false}
  });
  let active = null;

  function identity() {
    const owner = typeof user === 'undefined' ? null : user;
    const token = typeof getToken === 'function' && getToken();
    const id = Number(owner?.userId ?? owner?.id ?? (typeof currentUserId !== 'undefined' ? currentUserId : null));
    if (!owner || !validId(id) || !token || (owner.token && owner.token !== token)) return null;
    const revision = typeof appSession !== 'undefined' ? appSession?.stamp() : undefined;
    return {owner, token, id, role:owner.role, revision};
  }

  function current(ticket) {
    if (!ticket || ticket !== active) return false;
    const now = identity();
    return !!now && ticket.owner === now.owner && ticket.id === now.id &&
      ticket.role === now.role && ticket.token === now.token && ticket.revision === now.revision;
  }

  function state() {
    return current(active) ? active.data : empty(false);
  }

  function reset() {
    const old = active;
    active = null;
    if (!old) return;
    old.callback = null;
    old.requests.forEach(controller => controller.abort());
    Object.assign(old.data, empty(false));
  }

  function emit(ticket) {
    if (current(ticket)) ticket.callback?.();
  }

  async function request(ticket, path, method = 'GET', payload) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    ticket.requests.add(controller);
    try {
      const headers = {Authorization:'Bearer ' + ticket.token};
      const options = {method, headers, cache:'no-store', signal:controller.signal};
      if (payload) {
        headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(payload);
      }
      const response = await fetch(API_BASE + path, options);
      const body = await response.json().catch(() => null);
      return {status:response.status, ok:response.ok, body};
    } catch {
      return {ok:false, status:0, body:null};
    } finally {
      clearTimeout(timeout);
      ticket.requests.delete(controller);
    }
  }

  const rowFields = ['id','from_city','to_city','notify_tg','notify_email','is_active','truck_type','max_weight_t','created_at'];
  function record(row, ticket) {
    if (!validId(row?.id) || (row.user_id != null && Number(row.user_id) !== ticket.id) ||
        ![row.from_city,row.to_city].every(v => typeof v === 'string' && v.trim()) ||
        ![row.is_active,row.notify_tg,row.notify_email].every(v => typeof v === 'boolean') ||
        (row.truck_type != null && typeof row.truck_type !== 'string') ||
        (row.max_weight_t != null && !Number.isSafeInteger(row.max_weight_t))) return null;
    return Object.fromEntries(rowFields.map(key => [key,row[key]]));
  }

  async function readList(ticket, kind) {
    const {ok, status, body} = await request(ticket, paths[kind]);
    if (!current(ticket)) return;
    const rows = ok && status === 200 && Array.isArray(body?.subscriptions)
      ? body.subscriptions.map(row => record(row, ticket)) : null;
    const valid = rows && rows.every(Boolean) && (body.total == null || body.total === rows.length) &&
      new Set(rows.map(row => row.id)).size === rows.length;
    ticket.data[kind] = valid ? rows : [];
    ticket.data.error[kind] = !valid;
    ticket.data.loading[kind] = false;
    emit(ticket);
  }

  async function readChannels(ticket) {
    const [tg, profile] = await Promise.all([
      request(ticket, '/api/tg/status'), request(ticket, '/api/users/me')
    ]);
    if (!current(ticket)) return;
    ticket.data.linked = tg.ok ? bool(tg.body?.linked) : null;
    ticket.data.routesEnabled = profile.ok && profile.body?.id === ticket.id
      ? bool(profile.body.notification_preferences?.routes) : null;
    emit(ticket);
  }

  function reload() {
    const ticket = active;
    if (!current(ticket) || ticket.data.busy) return Promise.resolve();
    if (ticket.reading) return ticket.reading;
    const kinds = ticket.data.canTrucks ? ['loads','trucks'] : ['loads'];
    for (const kind of kinds) {
      ticket.data.loading[kind] = true;
      ticket.data.error[kind] = false;
    }
    ticket.reading = Promise.all([...kinds.map(kind => readList(ticket, kind)), readChannels(ticket)])
      .finally(() => {ticket.reading = null;});
    return ticket.reading;
  }

  function start(callback) {
    if (current(active)) {
      active.callback = callback;
      return active.reading || Promise.resolve();
    }
    reset();
    const ticket = identity();
    if (!ticket) return Promise.resolve();
    active = {...ticket, callback, requests:new Set(), data:empty(['shipper','both'].includes(ticket.role))};
    return reload();
  }

  // PATCH null means "keep the old field" on both APIs. Empty string and zero
  // explicitly remove the body and tonnage filters.
  function fields(input, creating) {
    if (!input || typeof input !== 'object') return null;
    const payload = {};
    if (creating) {
      for (const key of ['from_city','to_city']) {
        const value = input[key];
        if (typeof value !== 'string' || !value.trim() || value.trim().length > 100) return null;
        payload[key] = value.trim();
      }
    }
    const keys = creating ? ['notify_tg','notify_email'] : ['is_active','notify_tg','notify_email'];
    for (const key of keys) {
      if (!(key in input)) continue;
      if (bool(input[key]) === null) return null;
      payload[key] = input[key];
    }
    if ('truck_type' in input) {
      const type = input.truck_type ?? '';
      if (typeof type !== 'string' || type.length > 50) return null;
      payload.truck_type = type.trim() || (creating ? null : '');
    }
    if ('max_weight_t' in input) {
      const n = input.max_weight_t ?? 0;
      if (!Number.isSafeInteger(n) || n < 0 || n > 100) return null;
      payload.max_weight_t = n || (creating ? null : 0);
    }
    return Object.keys(payload).length ? payload : null;
  }

  function matchesPayload(row, payload) {
    // The transport API stores lower-case city names. Both matchers treat zero
    // tonnage and blank body type as unrestricted.
    return Object.keys(payload).every(key => {
      if (key === 'from_city' || key === 'to_city') return row[key].toLowerCase() === payload[key].toLowerCase();
      if (key === 'max_weight_t') return (row[key] ?? 0) === (payload[key] ?? 0);
      if (key === 'truck_type') return (row[key] ?? '') === (payload[key] ?? '');
      return row[key] === payload[key];
    });
  }

  function failure(status, detail) {
    if (status === 401) return fail('session');
    if (status === 409) return fail('duplicate');
    if ((status === 400 && typeof detail === 'string' && detail.includes('лимит подписок')) ||
        (status === 403 && detail?.error === 'limit_exceeded')) return fail('limit');
    if (status === 403) return fail('forbidden');
    if (status === 404) return fail('stale');
    if (status === 400 || status === 422) return fail('invalid');
    return fail('failed');
  }

  async function mutate(kind, id, method, input) {
    const ticket = active;
    if (!current(ticket)) return fail('session');
    const data = ticket.data;
    if (kind !== 'loads' && kind !== 'trucks') return fail('invalid');
    if (kind === 'trucks' && !data.canTrucks) return fail('forbidden');
    if (data.busy || data.loading[kind]) return fail('busy');
    if (data.error[kind]) return fail('failed');
    const creating = method === 'POST', deleting = method === 'DELETE';
    if (!creating && !validId(id)) return fail('invalid');
    if (!creating && !data[kind].some(row => row.id === id)) return fail('stale');
    const payload = deleting ? null : fields(input, creating);
    if (!deleting && !payload) return fail('invalid');

    data.busy = true;
    try {
      const {status, ok, body} = await request(ticket, paths[kind] + (creating ? '' : id), method, payload);
      if (!current(ticket)) return fail('session');
      if (!ok) return failure(status, body?.detail);
      if (status !== (creating ? 201 : 200) || body?.ok !== true) return fail('failed');
      if (deleting) {
        if (body.deleted_id !== id) return fail('failed');
        data[kind] = data[kind].filter(row => row.id !== id);
        return {ok:true, id};
      }
      const row = record(body.subscription, ticket);
      if (!row || !matchesPayload(row, payload)) return fail('failed');
      if (creating ? !row.is_active || data[kind].some(item => item.id === row.id) : row.id !== id) return fail('failed');
      data[kind] = creating ? [row, ...data[kind]] : data[kind].map(item => item.id === id ? row : item);
      return {ok:true, id:row.id};
    } finally {
      if (current(ticket)) {
        data.busy = false;
        emit(ticket);
      }
    }
  }

  window.CaucasRouteStore = {
    start, reload, reset, state,
    save:(kind,id,input) => mutate(kind,id,id === 0 ? 'POST' : 'PATCH',input),
    remove:(kind,id) => mutate(kind,id,'DELETE')
  };
})();
