// Desktop presentation only. All submitted fields, sign-in actions and matching
// remain owned by the existing forms and marketplace role checks.
(function () {
  'use strict';
  const media=matchMedia('(min-width: 769px)');
  const id=k=>document.getElementById(k);
  const $=s=>document.querySelector(s);
  const tr=(ru,ka)=>lang==='ge'?ka:ru;
  const icon={
    swap:'<path d="M3 8h18l-4-4m4 12H3l4 4"/>',
    pin:'<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.4"/>',
    start:'<circle cx="12" cy="12" r="7" stroke-width="4"/>',
    sliders:'<path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-14 5h3"/>',
    route:'<circle cx="5.5" cy="6" r="2.5"/><circle cx="18.5" cy="18" r="2.5"/><path d="M8 6h9a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h9"/>',
    globe:'<circle cx="12" cy="12" r="9.7"/><ellipse cx="12" cy="12" rx="4.3" ry="9.7"/><path d="M2.5 12h19"/>',
    search:'<circle cx="10.5" cy="10.5" r="7.5"/><path d="M16 16l5 5"/>',
    close:'<path d="M5 5l14 14M19 5 5 19"/>'
  };
  const el=(tag,cls,text)=>{
    const node=document.createElement(tag);
    node.className=cls;
    if(text)node.textContent=text;
    return node;
  };
  function svg(key){
    const s=el('span','dm-icon');
    s.setAttribute('aria-hidden','true');
    if(icon[key])s.innerHTML='<svg viewBox="0 0 24 24">'+icon[key]+'</svg>';
    else {
      const original=document.querySelector('.bitem[aria-controls="sec-'+key+'"] svg');
      if(original){const clone=original.cloneNode(true);clone.removeAttribute('class');s.append(clone);}
    }
    return s;
  }
  function btn(cls,fn,text){
    const b=el('button',cls,text);
    b.type='button';
    b.addEventListener('click',fn);
    return b;
  }
  const resetText=()=>tr('Сбросить','გასუფთავება');
  const filterText=()=>tr('Фильтры','ფილტრები');
  const typeText=()=>tr('Тип кузова','ძარის ტიპი');
  const expiredText=()=>tr('Показать истёкшие объявления','ვადაგასული განცხადებების ჩვენება');
  const fieldName=k=>({
    fType:typeText(),tFilterType:typeText(),fDate:tr('Дата загрузки','თარიღი'),
    fWeight:tr('Вес','წონა'),fPrice:tr('Цена','ფასი')
  })[k];
  const identity=['cityId','cityKey','cityLabel','cityRu','cityGe'];
  function write(input,text,data={}){
    input.value=text;
    for(const key of identity){
      if(data[key])input.dataset[key]=data[key];
      else delete input.dataset[key];
    }
  }
  let cleanup,dialog;
  function filters(truck){
    const fields=truck?['tFilterType']:['fType','fWeight','fPrice'];
    const head=el('div','dm-head'),body=el('div','dm-body'),foot=el('div','dm-foot');
    const close=btn('dm-close',()=>dialog.close());
    close.setAttribute('aria-label',tr('Закрыть','დახურვა'));
    close.append(svg('close'));
    head.append(el('h2','',filterText()),close);
    const choices=new Map();
    for(const key of fields){
      const label=el('label','',fieldName(key));
      const select=el('select','');
      for(const opt of id(key).options)select.add(new Option(opt.value?opt.textContent:tr('Любой вариант','ნებისმიერი'),opt.value));
      select.value=id(key).value;
      choices.set(key,select);
      label.append(select);body.append(label);
    }
    const expired=el('input','');expired.type='checkbox';
    if(truck){
      const label=el('label','dm-expired',expiredText());
      expired.checked=id('tIncludeExpired').checked;
      label.prepend(expired);body.append(label);
    }
    const clear=btn('',()=>{choices.forEach(s=>s.value='');expired.checked=false;},resetText());
    const apply=btn('dm-apply',()=>{
      choices.forEach((s,key)=>id(key).value=s.value);
      if(truck)id('tIncludeExpired').checked=expired.checked;
      dialog.close();search(truck);
    },tr('Применить','გამოყენება'));
    foot.append(clear,apply);
    dialog.replaceChildren(head,body,foot);
    dialog.setAttribute('aria-label',filterText());
    dialog.showModal();
  }
  function search(truck){
    if(truck)filterAndLoadTransport();else submitLoadSearch();
    update();
  }
  let update=()=>{};
  function activate(){
    if(!media.matches){cleanup?.();cleanup=null;return}
    if(cleanup)return;
    const disposers=[],events=new AbortController();
    const on=(node,event,fn)=>node.addEventListener(event,fn,{signal:events.signal});
    function append(target,child){
      target.append(child);disposers.push(()=>child.remove());return child;
    }
    function moveBefore(node,target){
      const anchor=document.createComment('desktop');
      node.before(anchor);target.before(node);
      disposers.push(()=>anchor.replaceWith(node));
    }
    const bar=$('.market-nav'),nav=$('.nav-tabs');
    moveBefore(nav,$('.header .hright'));
    moveBefore(id('marketplaceTaskBar'),bar);
    const title=append(bar,el('h1','dm-title'));
    const tabs=Array.from(nav.querySelectorAll('.nav-tab')).map(button=>{
      const section=button.getAttribute('aria-controls').slice(4);
      append(button,svg(section));
      const label=append(button,el('span','dm-tab-name'));
      label.setAttribute('aria-hidden','true');
      return {label,section};
    });
    append(id('sLocal'),svg('route'));append(id('sIntl'),svg('globe'));
    dialog=append(document.body,el('dialog','dm-dialog'));
    on(dialog,'click',e=>{if(e.target===dialog&&e.clientX<dialog.getBoundingClientRect().left)dialog.close()});
    function build(truck){
      const row=$(truck?'.transport-filter-row':'.load-filters');
      const points=['From','To'].map((side,i)=>{
        const input=id((truck?'tFilter':'f')+side);
        const label=append(row,el('label','dm-label dm-'+side));
        label.htmlFor=input.id;
        const text=el('span','');
        label.append(svg(i?'pin':'start'),text);
        if(truck){
          on(input,'input',()=>write(input,input.value));
          on(input,'keydown',ev=>{if(ev.key==='Enter'&&!ev.isComposing){ev.preventDefault();search(true)}});
        }
        return {input,text};
      });
      const swap=append(row,btn('dm-swap',()=>{
        const [a,b]=points.map(p=>p.input);
        const data={...a.dataset},value=a.value;
        write(a,b.value,b.dataset);write(b,value,data);
        if(!truck){
          [selectedFrom,selectedTo]=[selectedTo,selectedFrom];
          id('mapWrap').classList.remove('open');
          closeDrop('from');closeDrop('to');
        }
        swap.focus();
      }));
      swap.append(svg('swap'));
      const fields=truck?['tFilterType']:['fDate','fType'];
      const selects=fields.map(key=>{
        const label=append(row,el('label','dm-label dm-'+key));
        label.htmlFor=key;
        const text=el('span',''),value=el('strong','');
        value.setAttribute('aria-hidden','true');
        label.append(svg(key==='fDate'?'calendar':'trucks'),text,value);
        return {key,text,value};
      });
      const extra=append(row,btn('dm-more',()=>filters(truck)));
      extra.setAttribute('aria-haspopup','dialog');
      const chips=append(row,el('div','dm-chips'));
      const find=append(row,el('span','dm-find'));
      find.setAttribute('aria-hidden','true');
      find.append(svg('search'),el('span',''));
      const reset=truck?append(id('transportCount').parentElement,btn('dm-reset',()=>{
        points.forEach(({input})=>write(input,''));
        id('tFilterType').value='';id('tIncludeExpired').checked=false;search(true);
      })):row.querySelector('.load-search-reset');
      on(row,'change',()=>queueMicrotask(update));
      if(!truck)on(reset,'click',()=>queueMicrotask(update));
      return ()=>{
        const intl=!truck&&scope==='intl';
        points.forEach(({input,text},i)=>{
          text.textContent=intl?(i?tr('Страна назначения','დანიშნულების ქვეყანა'):tr('Страна отправки','გამგზავნი ქვეყანა')):(i?tr('Куда','სად'):tr('Откуда','საიდან'));
          input.placeholder=intl?tr('Любая страна','ყველა ქვეყანა'):tr('Любой город','ყველა ქალაქი');
        });
        const hint=tr('Поменять местами','ადგილების გაცვლა');
        swap.title=hint;swap.setAttribute('aria-label',hint);
        selects.forEach(({key,text,value})=>{
          const select=id(key);
          text.textContent=fieldName(key);
          value.textContent=select.value?select.selectedOptions[0]?.textContent:
            key==='fDate'?tr('Любая дата','ყველა თარიღი'):tr('Любой кузов','ყველა ძარა');
          text.parentElement.title=value.textContent;
        });
        reset.textContent=resetText();
        find.lastChild.textContent=truck?tr('Найти транспорт','ტრანსპორტის ძიება'):id('loadSearchLabel').textContent;
        const list=truck?['tIncludeExpired']:['fWeight','fPrice'];
        const active=list.filter(k=>k==='tIncludeExpired'?id(k).checked:id(k).value);
        extra.replaceChildren(svg('sliders'),filterText());
        if(active.length)extra.append(el('span','dm-count',String(active.length)));
        chips.replaceChildren();
        active.forEach(key=>{
          const select=id(key);
          const text=truck?tr('С просроченными','ვადაგასულებიც'):fieldName(key)+' · '+select.selectedOptions[0].textContent;
          const chip=btn('',()=>{
            if(truck)select.checked=false;else select.value='';
            search(truck);extra.focus();
          },text);
          chip.append(svg('close'));
          chip.setAttribute('aria-label',tr('Убрать','წაშლა')+' '+text);
          chips.append(chip);
        });
        if(truck&&!active.length)chips.append(btn('dm-fresh',()=>filters(true),tr('Только актуальные','მხოლოდ აქტუალური')));
      };
    }
    const load=build(false),truck=build(true);
    update=()=>{
      if(!media.matches)return;
      const counter=id('fcount');
      const n=/^(\d+) груз(?:ов|а)?$/.exec(counter.textContent);
      if(n&&lang==='ru'){
        const word={one:'груз',few:'груза'}[new Intl.PluralRules('ru').select(+n[1])]||'грузов';
        if(counter.textContent!==n[1]+' '+word)counter.textContent=n[1]+' '+word;
      }
      title.textContent=id('sec-trucks').classList.contains('active')?tr('Транспорт для груза','ტრანსპორტი ტვირთისთვის'):tr('Грузы для перевозки','ტვირთები გადასაზიდად');
      const labels={loads:tr('Грузы','ტვირთები'),trucks:tr('Транспорт','ტრანსპორტი'),rates:tr('Ставки','ტარიფები'),orders:tr('Кабинет','კაბინეტი')};
      for(const {label,section} of tabs)label.textContent=labels[section];
      load();truck();
    };
    const observer=new MutationObserver(update);
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
    for(const k of ['sec-loads','sec-trucks','sLocal'])observer.observe(id(k),{attributes:true,attributeFilter:['class']});
    for(const k of ['fcount','transportCount','fDate','loadSearchLabel'])observer.observe(id(k),{childList:true,subtree:true});
    cleanup=()=>{
      observer.disconnect();events.abort();
      if(dialog.open)dialog.close();
      for(const fn of disposers.reverse())fn();
      document.documentElement.classList.remove('dm-ready');
      update=()=>{};
    };
    document.documentElement.classList.add('dm-ready');
    update();
  }
  media.addEventListener('change',activate);
  activate();
})();
