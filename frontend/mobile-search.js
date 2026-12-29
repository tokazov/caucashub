// Mobile presentation of the existing search. Keep one set of submitted fields.
(function () {
  'use strict';
  const mobile = matchMedia('(max-width: 768px)');
  const byId = id => document.getElementById(id);
  const tr = (ru, ge) => lang === 'ge' ? ge : ru;
  const resetText = () => tr('Сбросить','გასუფთავება');
  const filtersText = () => tr('Фильтры','ფილტრები');
  const loadFields = ['fDate','fType','fWeight','fPrice'];
  const transportFields = ['tFilterType','tIncludeExpired'];
  const truckIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"> <path d="M4 17H2V6a1.5 1.5 0 0 1 1.5-1.5H14V8h4.4a1.5 1.5 0 0 1 1.3.8L22 13v4h-2M15 17H9"/> <path d="M14 8v9m0-4.5h7.4"/> <circle cx="6.5" cy="17.5" r="2.4"/><circle cx="17.5" cy="17.5" r="2.4"/> </svg>';
  const icons={
   down:'<path d="m6 9 6 6 6-6"/>',close:'<path d="M5 5l14 14M19 5 5 19"/>',
   swap:'<path d="M7 20V4L3 8m4-4 4 4M17 4v16l-4-4m4 4 4-4"/>',
   pin:'<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.3"/>',
   search:'<circle cx="10.5" cy="10.5" r="7.5"/><path d="M16 16l5 5"/>',
   slider:'<path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>',
   undo:'<path d="M4 10a8 8 0 1 1 .5 5M4 4v6h6"/>',check:'<path d="m4 12 5 5L20 6"/>',
   arrow:'<path d="M3 12h18m-6-6 6 6-6 6"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-14 5h3"/>',
   map:'<path d="m3 5 6-2 6 3 6-2v15l-6 2-6-3-6 2ZM9 3v15m6-12v15"/>',
   pencil:'<path d="M4 16 16 4a2.9 2.9 0 0 1 4 4L8 20l-5 1 1-5Zm10-10 4 4"/>',
  }
  const ico=(id)=>`<svg aria-hidden="true" viewBox="0 0 24 24">${icons[id]}</svg>`;

  function element(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }

  function button(id, cls, action) {
    const b = element('button', cls);
    b.type = 'button';
    if (id) b.id = id;
    b.addEventListener('click', action);
    return b;
  }

  function caption(el, icon, text, iconOnly = false) {
    el.innerHTML = ico(icon);
    el.setAttribute('aria-label', text);
    if (!iconOnly) el.append(element('span', '', text));
  }

  let panels = [], restore = [], events, openSheet;
  let mapWanted = false;
  function hideMap() {
    mapWanted = false;
    byId('mapWrap').classList.remove('open');
    panels[0]?.mapButton.setAttribute('aria-expanded','false');
    return true;
  }

  // Remember the exact desktop positions. Nothing is cloned or rebound on resize.
  function move(node, target) {
    const anchor = document.createComment('search');
    node.before(anchor);
    target.append(node);
    restore.push(() => anchor.replaceWith(node));
  }

  function on(el, name, fn, capture = false) {
    el.addEventListener(name, fn, {capture, signal:events.signal});
  }

  const identityKeys = ['cityId','cityKey','cityLabel','cityRu','cityGe'];
  function loadCount() {
    const counter = byId('fcount');
    const match = /^(\d+) груз(?:ов|а)?$/.exec(counter.textContent);
    if (!match || lang !== 'ru') return;
    const word = {one:'груз',few:'груза'}[new Intl.PluralRules('ru').select(+match[1])] || 'грузов';
    const label = match[1]+' '+word;
    if (label !== counter.textContent) counter.textContent = label;
  }

  function writePoint(input, value, data = {}) {
    input.value = value;
    for (const key of identityKeys) {
      if (data[key]) input.dataset[key] = data[key];
      else delete input.dataset[key];
    }
  }

  let revision = 0, debounce;
  function closeOptions() {
    clearTimeout(debounce);
    revision++;
    for (const p of panels) for (const point of p.points) {
      point.drop.classList.remove('open');
      point.input.setAttribute('aria-expanded','false');
    }
  }

  function suggest(p, index, value) {
    closeOptions();
    const {input, drop} = p.points[index];
    const query = value.trim().toLowerCase();
    const initial = revision;
    const countries = !p.truck && scope === 'intl';
    if (query.length < (countries ? 1 : 2)) return;

    function show(rows) {
      if (initial !== revision || input.value !== value || document.activeElement !== input) return;
      drop.replaceChildren();
      const seen = new Set();
      for (const row of rows) {
        const ru = row.name_ru || row.name || row.display_name?.split(',')[0];
        if (!ru || seen.has(ru)) continue;
        seen.add(ru);
        const ge = row.name_local || row.nameGe || CITIES.find(c => c.name === ru)?.nameGe;
        const label = tr(ru, ge || ru);
        const key = row.canonical_key;
        const id = row.city_id ?? (key ? row.id : null);
        const opt = button('', 'city-option', () => {
          if (initial !== revision) return;
          const direction = index ? 'to' : 'from';
          const data = {cityKey:key, cityRu:ru, cityGe:ge, cityLabel:label};
          if (Number.isSafeInteger(Number(id)) && Number(id)>0) data.cityId = String(id);
          if (!p.truck) {
            selectCity(direction, ru, row.lat, row.lon ?? row.lng, countries, ru, id, key);
            (index ? selectedTo : selectedFrom).inputLabel = label;
          }
          writePoint(input, label, data);
          closeOptions();
          input.blur();
          p.refresh();
        });
        opt.textContent = label;
        opt.addEventListener('mousedown', e => e.preventDefault());
        drop.append(opt);
      }
      drop.classList.toggle('open', !!drop.childElementCount);
      input.setAttribute('aria-expanded',String(!!drop.childElementCount));
    }
    if (countries) {
      show(Object.keys(COUNTRY_NAMES).filter(k => [k, COUNTRY_NAMES[k], COUNTRY_NAMES_GE[k]]
        .some(n => n?.toLowerCase().includes(query))).slice(0,10)
        .map(k => ({name:COUNTRY_NAMES[k],nameGe:COUNTRY_NAMES_GE[k]})));
    } else {
      debounce = setTimeout(() => _fetchCitySuggestionsFiltered(query, lang, rows => {
        show(rows.length ? rows : CITIES.filter(c => [c.name,c.nameGe].some(n =>
          n?.toLowerCase().includes(query))).slice(0,8));
      }), 270);
    }
  }

  function buildPanel(truck) {
    const id = truck ? 'transport' : 'load';
    const row = document.querySelector(truck ? '.transport-filter-row' : '.load-filters');
    const panel = element('div','ms-panel');
    const buttons = element('div','buttons');
    const path = element('div','path');
    const chips = element('div','applied');
    const title = element('div','formtitle');
    const heading = element('h2');
    const compact = element('div','mini');
    const route = button('', 'edit', () => expand());
    const edit = button(id+'SearchEdit','outline', () => expand());
    const p = {truck,id,fields:truck ? transportFields : loadFields, refresh, expand, submit};
    const filters = button(id+'FiltersOpen','outline', () => filtersDialog(p));
    filters.setAttribute('aria-haspopup','dialog');
    const find = byId(truck ? 'btnFindTransport' : 'loadSearchBtn');
    const reset = truck ? button('transportSearchReset','minor', () => {
      for (const {input} of p.points) writePoint(input,'');
      byId('tFilterType').value = '';
      byId('tIncludeExpired').checked = false;
      filterAndLoadTransport();
      expand();
    }) : row.querySelector('.load-search-reset');
    const summary = truck ? byId('transportCount').parentElement : row.querySelector('.load-search-summary');
    const mapButton = button(truck ? 'transportFreshness' : 'loadSearchMap', '', () => {
      if (truck) filtersDialog(p);
      else if (mapWanted) hideMap();
      else {
        mapWanted = true;
        mapButton.setAttribute('aria-expanded','true');
        filterLoads();
      }
    });
    p.mapButton = mapButton;
    if (!truck) {
      mapButton.setAttribute('aria-controls','mapWrap');
      mapButton.setAttribute('aria-expanded','false');
      reset.classList.add('minor');
      move(reset,title);
      on(reset, 'click', () => { hideMap(); expand(); });
      on(row, 'submit', collapse);
    } else {
      title.append(reset);
      on(find,'click',collapse);
      // Keep the direct publishing action available as well as the bottom "+".
      const post = element('div','ms-post');
      byId('transportList').after(post);
      restore.push(() => post.remove());
      move(byId('btnOfferTransport'),post);
      row.parentElement.classList.add('ms-trucks');
    }
    title.prepend(heading);
    summary.classList.add('ms-summary');
    summary.append(mapButton);
    row.classList.add('ms-row');
    row.prepend(panel);
    panel.append(title, path, buttons, compact, chips);
    compact.append(route,edit);
    buttons.append(filters);
    move(find, buttons);
    find.classList.add('primary');
    const swap = button(id+'Swap','swap',() => {
      closeOptions();
      const [a,b] = p.points.map(pt=>pt.input);
      const data = {...a.dataset}, value = a.value;
      writePoint(a,b.value,b.dataset);
      writePoint(b,value,data);
      if (!truck) {
        [selectedFrom,selectedTo] = [selectedTo,selectedFrom];
        hideMap();
      }
      refresh();
    });
    p.points = ['From','To'].map((side,i) => {
      const input = byId((truck?'tFilter':'f')+side);
      const wrap = truck ? element('div','city-input-wrap') : input.parentElement;
      const drop = truck ? element('div','city-dropdown') : byId('drop'+side);
      const label = element('label');
      label.htmlFor = input.id;
      const marker = element('span','node '+(i?'finish':'start'));
      if (i) marker.innerHTML = ico('pin');
      if (truck) {
        drop.id = 'dropT'+side;
        path.append(wrap);
        move(input,wrap);
        wrap.append(drop);
        on(input, 'keydown', e => {
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            find.click();
          }
        });
      } else move(wrap,path);
      wrap.append(marker,label);
      const original = {placeholder:input.placeholder, blur:input.onblur};
      input.onblur = null;
      input.setAttribute('aria-controls',drop.id);
      input.setAttribute('aria-expanded','false');
      input.setAttribute('role','combobox');
      input.setAttribute('aria-haspopup','dialog');
      drop.setAttribute('role','dialog');
      drop.setAttribute('aria-labelledby',input.id);
      on(input,'input',() => {
        if (truck) {
          writePoint(input,input.value);
          suggest(p,i,input.value);
        } else {
          delete input.dataset.cityGe;
          delete input.dataset.cityRu;
          hideMap();
        }
        refresh();
      });
      on(wrap,'keydown',e => {
        if (e.key === 'Escape') closeOptions();
        if (e.key === 'ArrowDown' && drop.classList.contains('open')) {
          e.preventDefault();
          (document.activeElement.nextElementSibling?.matches('.city-option')
            ? document.activeElement.nextElementSibling : drop.firstElementChild)?.focus();
        }
      });
      on(wrap,'focusout',e => {
        if (!wrap.contains(e.relatedTarget)) closeOptions();
      });
      restore.push(() => {
        marker.remove(); label.remove();
        delete input.dataset.cityRu;
        delete input.dataset.cityGe;
        input.onblur = original.blur;
        input.placeholder = TRANSLATIONS[lang][!truck && scope==='intl'
          ? (i?'ph_country_to':'ph_country_from') : input.dataset.i18nPh] || original.placeholder;
        for (const key of ['aria-controls','aria-expanded','aria-haspopup','role']) input.removeAttribute(key);
        drop.removeAttribute('role');
        drop.removeAttribute('aria-labelledby');
        drop.replaceChildren();
      });
      return {input, drop, label};
    });
    path.append(swap);
    restore.push(() => {
      row.classList.remove('ms-row');
      row.parentElement.classList.remove('ms-trucks');
      summary.classList.remove('ms-summary');
      find.classList.remove('primary');
      mapButton.remove();
      if (!truck) {
        reset.classList.remove('minor');
        reset.hidden = false;
        reset.removeAttribute('aria-label');
        find.firstElementChild.textContent = '🔍';
        reset.textContent = TRANSLATIONS[lang].load_search_reset;
      } else {
        find.removeAttribute('aria-label');
        find.textContent = TRANSLATIONS[lang].btn_find_transport;
      }
    });
    restore.unshift(() => panel.remove());

    function submit() {
      if (truck) find.click();
      else row.requestSubmit(find);
    }
    function expand() {
      panel.classList.remove('is-compact');
      refresh();
    }
    function collapse() {
      closeOptions();
      panel.classList.add('is-compact');
      refresh();
      edit.focus({preventScroll:true});
    }


    function refresh() {
      const [a,b] = p.points.map(pt => pt.input.value.trim());
      const active = p.fields.filter(k => k === 'tIncludeExpired' ? byId(k).checked : byId(k).value);
      const intl = !truck && scope === 'intl';
      heading.textContent = truck ? tr('Транспорт для груза','ტრანსპორტი ტვირთისთვის')
        : tr('Грузы для перевозки','ტვირთები გადასაზიდად');
      const names = intl ? [tr('Страна отправки','გამგზავნი ქვეყანა'),tr('Страна назначения','დანიშნულების ქვეყანა')]
        : [tr('Откуда','საიდან'),tr('Куда','სად')];
      p.points.forEach(({input,label},i) => {
        label.textContent = input.placeholder = names[i];
      });
      caption(reset,'undo',resetText());
      reset.hidden = !(active.length || a || b);
      caption(swap,'swap',tr('Поменять местами','ადგილების გაცვლა'),true);
      caption(filters,'slider',filtersText());
      if (active.length) {
        filters.append(element('span','num',String(active.length)));
        filters.setAttribute('aria-label',filtersText()+' · '+active.length);
      }
      if (truck) {
        caption(find,'search',tr('Найти транспорт','ტრანსპორტის ძიება'));
        mapButton.hidden = byId('tIncludeExpired').checked;
        caption(mapButton,'check',tr('Только актуальные','მხოლოდ აქტუალური'));
      } else {
        find.firstElementChild.innerHTML = ico('search');
        mapButton.hidden = !a || !b || intl || !panel.classList.contains('is-compact');
        caption(mapButton,'map',tr('На карте','რუკაზე'));
      }
      caption(edit,'pencil',tr('Изменить','შეცვლა'));
      const title = element('small','',truck ? tr('Транспорт','ტრანსპორტი') : tr('Грузы','ტვირთები'));
      const line = element('strong');
      if (a || b) {
        line.innerHTML = ico('arrow');
        line.prepend(element('span','',a || tr('Откуда угодно','ნებისმიერი ადგილიდან')));
        line.append(element('span','',b || tr('Куда угодно','ნებისმიერი მიმართულებით')));
      } else line.textContent = tr('Все направления','ყველა მიმართულება');
      route.replaceChildren(title,line);
      chips.replaceChildren();
      for (const key of active) {
        const expired = key === 'tIncludeExpired';
        const text = expired ? tr('С просроченными','ვადაგასულებიც') : byId(key).selectedOptions[0].textContent;
        const chip = button('', '', () => {
          if (expired) byId(key).checked = false;
          else byId(key).value = '';
          if (key === 'fDate') clearPeriod();
          refresh();
          if (truck) filterAndLoadTransport();
          else filterLoads();
        });
        const label = element('span','',text);
        label.insertAdjacentHTML('beforeend',ico('close'));
        chip.append(label);
        chip.setAttribute('aria-label',tr('Убрать ','წაშლა ')+text);
        chips.append(chip);
      }
    }
    refresh();
    return p;
  }

  function clearPeriod() {
    byId('fDateFrom').value = byId('fDateTo').value = '';
    byId('fDate').querySelector('option[value="pick_range"]')?.remove();
  }

  function filtersDialog(p) {
    closeOptions();
    const {truck,id} = p;
    const dialog = element('dialog','ms-dialog');
    const sheet = element('form','sheet');
    const header = element('div','sheethead');
    const title = element('h3','',truck ? tr('Фильтры транспорта','ტრანსპორტის ფილტრები')
      : tr('Фильтры грузов','ტვირთის ფილტრები'));
    title.id = id+'FiltersTitle';
    const close = button(id+'FiltersClose', '', () => dialog.close());
    caption(close,'close',tr('Закрыть','დახურვა'),true);
    header.append(title,close);
    dialog.setAttribute('aria-labelledby',title.id);
    const body = element('div','sheetcontent');
    const footer = element('div','sheetfoot');
    const apply = element('button','primary');
    apply.type = 'submit';
    apply.id = id+'FiltersApply';
    const reset = button(id+'FiltersReset','minor',() => {
      for (const key of Object.keys(draft)) draft[key] = '';
      type.value = start.value = end.value = '';
      expired.checked = false;
      update();
    });
    reset.textContent = resetText();
    footer.append(reset,apply);
    sheet.append(header, body, footer);
    dialog.append(sheet);
    const draft = {};
    const typeKey = truck ? 'tFilterType' : 'fType';
    const type = element('select');
    type.id = id+'FiltersType';
    for (const opt of byId(typeKey).options) {
      type.add(new Option(opt.value ? opt.textContent : tr('Любой кузов','ნებისმიერი ძარა'),opt.value));
    }
    type.value = byId(typeKey).value;
    const field = element('label','group fieldname');
    const box = element('span','selectbox');
    box.innerHTML = truckIcon + ico('down');
    box.firstChild.after(type);
    field.append(element('span','fieldname',tr('Тип кузова','ძარის ტიპი')),box);
    const expired = element('input');
    expired.type = 'checkbox';
    expired.id = 'transportFiltersExpired';
    const period = element('div','period');
    const start = element('input'), end = element('input');
    function choices(key,name,any) {
      const group = element('div','group');
      const dates = key === 'fDate';
      const tags = element('div',dates ? 'tags dates' : 'tags');
      tags.setAttribute('role','group');
      tags.setAttribute('aria-label',name);
      draft[key] = byId(key).value;
      for (const opt of byId(key).options) {
        if (opt.value === 'pick_range') continue;
        const pick = dates && opt.value === 'pick';
        const value = pick ? 'pick_range' : opt.value;
        const b = button('','',() => { draft[key] = value; update(); });
        b.dataset.searchField = key;
        b.dataset.value = value;
        if (pick) b.innerHTML = ico('calendar');
        b.append(pick ? tr('Выбрать период','პერიოდის არჩევა') : value ? opt.textContent : any);
        tags.append(b);
      }
      group.append(element('h4','',name),tags);
      body.append(group);
    }
    if (truck) {
      expired.checked = byId('tIncludeExpired').checked;
      const label = element('label','expire');
      const text = element('span','',tr('Показать просроченные','ვადაგასულების ჩვენება'));
      text.append(element('small','',tr('Доступность таких машин нужно уточнить у перевозчика.',
        'ასეთი მანქანის ხელმისაწვდომობა გადაამოწმეთ გადამზიდველთან.')));
      label.append(text,expired);
      body.append(field,label);
    } else {
      choices('fDate',tr('Дата загрузки','ჩატვირთვის თარიღი'),tr('Любая дата','ნებისმიერი თარიღი'));
      [start,end].forEach((input,i) => {
        const label = element('label','',i ? tr('По','მდე') : tr('С','დან'));
        input.type = 'date';
        input.id = 'loadFilters'+(i?'End':'Start');
        input.value = byId(i?'fDateTo':'fDateFrom').value;
        label.append(input);
        period.append(label);
      });
      body.append(period,field);
      choices('fWeight',tr('Вес груза','ტვირთის წონა'),tr('Любой','ყველა'));
      choices('fPrice',tr('Цена перевозки','გადაზიდვის ფასი'),tr('Любая','ყველა'));
    }

    let timer, pending;
    const applyLabel = tr('Применить','გამოყენება');
    function count(n) {
      if (!Number.isSafeInteger(n) || n < 1) { apply.textContent = applyLabel; return; }
      const many = n%100 >= 11 && n%100 <= 14;
      const forms = truck ? ['машину','машины','машин'] : ['груз','груза','грузов'];
      const form = !many && n%10 === 1 ? 0 : !many && n%10 >= 2 && n%10 <= 4 ? 1 : 2;
      apply.textContent = tr('Показать '+n+' '+forms[form],n+(truck?' მანქანის ნახვა':' ტვირთის ნახვა'));
    }
    function cancelPreview() {
      clearTimeout(timer);
      pending?.abort();
    }
    function update() {
      if (truck) {
        cancelPreview();
        count(null);
        const params = transportSearchParams(null,null,type.value,0,expired.checked);
        params.set('limit','1');
        timer = setTimeout(async () => {
          const controller = pending = new AbortController();
          try {
            const response = await fetch(API_BASE+'/api/transport/?'+params,{signal:controller.signal});
            const data = response.ok ? await response.json() : null;
            if (!controller.signal.aborted) count(data?.total);
          } catch { /* Preview is optional. The normal search still reports errors. */ }
        }, 320);
        return;
      }
      draft.fType = type.value;
      draft.fDateFrom = start.value;
      draft.fDateTo = end.value;
      for (const b of body.querySelectorAll('[data-search-field]')) {
        b.setAttribute('aria-pressed',String(draft[b.dataset.searchField] === b.dataset.value));
      }
      const custom = draft.fDate === 'pick_range';
      period.hidden = !custom;
      start.disabled = end.disabled = !custom;
      start.required = custom && !end.value;
      end.min = start.value;
      count(custom && ((!start.value && !end.value) || !end.validity.valid) ? 0
        : filterLoadData(scope === 'local' ? LOCAL : INTL,undefined,draft).length);
    }

    sheet.addEventListener('input',update);
    sheet.addEventListener('submit',e => {
      e.preventDefault();
      if (truck) byId('tIncludeExpired').checked = expired.checked;
      else {
        byId('fWeight').value = draft.fWeight;
        byId('fPrice').value = draft.fPrice;
        if (draft.fDate === 'pick_range') {
          byId('fDateFrom').value = start.value;
          byId('fDateTo').value = end.value;
          byId('fDate').value = 'pick';
        } else {
          clearPeriod();
          byId('fDate').value = draft.fDate;
        }
      }
      byId(typeKey).value = type.value;
      dialog.close();
      p.submit();
    });
    dialog.addEventListener('click',e => { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener('close',() => {
      cancelPreview();
      dialog.remove();
      if (openSheet === dialog) openSheet = null;
    });
    openSheet = dialog;
    document.body.append(dialog);
    update();
    dialog.showModal();
  }


  function sync() {
    closeOptions();
    for (const p of panels) {
      p.points.forEach(({input},i) => {
        const d = input.dataset;
        if (!d.cityRu || d.cityLabel !== input.value.trim()) return;
        input.value = d.cityLabel = tr(d.cityRu,d.cityGe || d.cityRu);
        const selected = i ? selectedTo : selectedFrom;
        if (!p.truck && selected) selected.inputLabel = d.cityLabel;
      });
      p.refresh();
    }
  }

  function resize() {
    if (!mobile.matches) {
      if (!panels.length) return;
      openSheet?.close();
      closeOptions();
      events.abort();
      for (const fn of restore.reverse()) fn();
      panels = [];
      restore = [];
      document.documentElement.classList.remove('ms-ready');
      window.CaucasMobileSearch = undefined;
      return;
    }
    if (panels.length) return;
    events = new AbortController();
    mapWanted = byId('mapWrap').classList.contains('open');
    panels = [buildPanel(false),buildPanel(true)];
    const counter = new MutationObserver(loadCount);
    counter.observe(byId('fcount'),{childList:true});
    loadCount();
    restore.push(() => counter.disconnect());
    // Keep statistics, but below both result lists instead of splitting the search.
    const stats = byId('statsBar').parentElement;
    const anchor = document.createComment('stats');
    stats.before(anchor);
    byId('sec-trucks').after(stats);
    restore.push(() => anchor.replaceWith(stats));
    on(byId('marketplaceTaskBar'),'click',event => {
      const action = event.target.closest('[data-marketplace-action]')?.dataset.marketplaceAction;
      if (action === 'find-load') panels[0].expand();
      if (action === 'find-transport') panels[1].expand();
    },true);
    on(document,'pointerdown',e => {
      if (!e.target.closest('.ms-panel .city-input-wrap')) closeOptions();
    },true);
    window.CaucasMobileSearch = {
      sync, hideMap, deferMap:() => !mapWanted,
      mapUnavailable() {
        if (!mapWanted) return;
        hideMap();
        showToastWarn(tr('Не удалось найти точки маршрута. Выберите города из списка.',
          'მარშრუტი ვერ მოიძებნა. აირჩიეთ ქალაქები სიიდან.'));
      },
      scopeChanged() {
        closeOptions();
        hideMap();
        panels.forEach(p => p.expand());
      },
      suggest(dir, value) {
        if (dir !== 'from' && dir !== 'to') return false;
        suggest(panels[0], dir === 'to' ? 1 : 0, value);
        return true;
      }
    };
    document.documentElement.classList.add('ms-ready');
    sync();
  }
  mobile.addEventListener('change',resize);
  resize();
})();
