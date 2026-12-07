(function(){
  'use strict';
  var root=document.getElementById('legalDocument');
  if(!root)return;
  var query=new URLSearchParams(location.search);
  var locale=query.get('lang')==='ge'?'ge':'ru';
  var localPreview=query.get('preview')==='1'&&['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  var type=root.dataset.document;
  var captions={ru:{loading:'Загружаем документ…',unavailable:'Документ пока не опубликован.',error:'Не удалось загрузить документ. Обновите страницу.',draft:'Предварительный просмотр. Документ ещё не опубликован.',version:'Версия',effective:'Дата вступления в силу',back:'На сайт',language:'Язык документа',operator:'Оператор платформы',operatorInfo:'Сведения об операторе. Новые условия платформы готовятся.',nameKa:'Наименование на грузинском',nameRu:'Наименование на русском',code:'Идентификационный код',addressKa:'Адрес на грузинском',addressRu:'Адрес на русском',email:'Электронная почта',phone:'Телефон',payment:'Оплата перевозки и услуги платформы'},ge:{loading:'დოკუმენტი იტვირთება…',unavailable:'დოკუმენტი ჯერ არ გამოქვეყნებულა.',error:'დოკუმენტის ჩატვირთვა ვერ მოხერხდა. განაახლეთ გვერდი.',draft:'წინასწარი ნახვა. დოკუმენტი ჯერ არ გამოქვეყნებულა.',version:'ვერსია',effective:'ძალაში შესვლის თარიღი',back:'საიტზე დაბრუნება',language:'დოკუმენტის ენა',operator:'პლატფორმის ოპერატორი',operatorInfo:'ინფორმაცია ოპერატორის შესახებ. პლატფორმის ახალი პირობები მზადდება.',nameKa:'დასახელება ქართულად',nameRu:'დასახელება რუსულად',code:'საიდენტიფიკაციო კოდი',addressKa:'მისამართი ქართულად',addressRu:'მისამართი რუსულად',email:'ელფოსტა',phone:'ტელეფონი',payment:'გადაზიდვისა და პლატფორმის მომსახურების გადახდა'}};
  var t=captions[locale];
  document.documentElement.lang=locale==='ge'?'ka':'ru';
  var status=document.getElementById('legalPageStatus');
  status.textContent=t.loading;
  document.getElementById('legalHome').textContent=t.back;
  document.getElementById('legalHome').href=locale==='ge'?'/ka/':'/';
  document.getElementById('legalLanguage').setAttribute('aria-label',t.language);
  document.querySelectorAll('[data-legal-language]').forEach(function(link){var value=link.dataset.legalLanguage;link.href=location.pathname+'?lang='+value+(localPreview?'&preview=1':'');link.setAttribute('aria-current',value===locale?'page':'false');});
  function local(value){if(typeof value==='string')return value;if(value&&typeof value[locale]==='string')return value[locale];return '';}
  function add(parent,tag,value){var el=document.createElement(tag);el.textContent=value;parent.appendChild(el);return el;}
  function lines(parent,values,tag){if(!Array.isArray(values))values=values?[values]:[];values.forEach(function(value){if(typeof value==='string')add(parent,tag||'p',value);});}
  function completeOperatorInfo(bundle){return !!bundle.operator&&['legal_name_ka','legal_name_ru','identification_code','address_ka','address_ru','contact_email','contact_phone'].every(function(key){return typeof bundle.operator[key]==='string'&&!!bundle.operator[key].trim();})&&!!bundle.payment_model&&['ru','ge'].every(function(language){var value=bundle.payment_model.description&&bundle.payment_model.description[language];return typeof value==='string'&&!!value.trim();});}
  function renderFacts(bundle,includeHeading){
    var operator=bundle.operator||{};var entries=[['legal_name_ka','nameKa'],['legal_name_ru','nameRu'],['identification_code','code'],['address_ka','addressKa'],['address_ru','addressRu'],['contact_email','email'],['contact_phone','phone']];if(entries.some(function(entry){return typeof operator[entry[0]]==='string'&&operator[entry[0]].trim();})){var card=document.createElement('section');card.className='legal-page-operator';if(includeHeading!==false)add(card,'h2',t.operator);var info=document.createElement('dl');entries.forEach(function(entry){var value=operator[entry[0]];if(typeof value==='string'&&value.trim()){add(info,'dt',t[entry[1]]);add(info,'dd',value);}});card.appendChild(info);root.appendChild(card);}var payment=local(bundle.payment_model&&bundle.payment_model.description);if(payment){var section=document.createElement('section');section.className='legal-page-payment';add(section,'h2',t.payment);add(section,'p',payment);root.appendChild(section);}
  }
  function render(doc,bundle){
    var title=local(doc.title);if(!title)throw Error('Missing document title');
    add(root,'h1',title);document.title=title+' — CaucasHub.ge';
    if(doc.version)add(root,'p',t.version+': '+String(doc.version)).className='legal-page-meta';
    if(doc.effective_at||doc.effective_date||bundle.effective_at)add(root,'p',t.effective+': '+String(doc.effective_at||doc.effective_date||bundle.effective_at)).className='legal-page-meta';
    var sections=Array.isArray(doc.sections)?doc.sections:doc.body&&doc.body[locale]&&Array.isArray(doc.body[locale].sections)?doc.body[locale].sections:null;
    if(sections){sections.forEach(function(section){var block=document.createElement('section');root.appendChild(block);var heading=local(section.heading||section.title);if(heading)add(block,'h2',heading);var paragraphs=section.paragraphs&&section.paragraphs[locale]!==undefined?section.paragraphs[locale]:section.paragraphs;lines(block,paragraphs);var items=section.list&&section.list[locale]!==undefined?section.list[locale]:section.list;if(Array.isArray(items)){var list=document.createElement('ul');block.appendChild(list);lines(list,items,'li');}});}
    else {var body=doc.body&&doc.body[locale]!==undefined?doc.body[locale]:doc.body;if(typeof body==='string')add(root,'div',body).className='legal-page-text';else if(Array.isArray(body))lines(root,body);else if(body&&Array.isArray(body.paragraphs))lines(root,body.paragraphs);else throw Error('Missing document body');}
    renderFacts(bundle);
    if(doc.sha256)add(root,'p','SHA-256: '+String(doc.sha256)).className='legal-page-digest';
  }
  var controller=typeof AbortController==='function'?new AbortController():null,timer;
  Promise.race([
    fetch('/legal/bundle.json',{cache:'no-store',credentials:'omit',redirect:'error',signal:controller?controller.signal:undefined}).then(function(response){if(!response.ok)throw Error('Unavailable');return response.json();}),
    new Promise(function(_,reject){timer=setTimeout(function(){if(controller)controller.abort();reject(Error('Timeout'));},12000);})
  ]).then(function(bundle){
    var published=bundle.status==='published'||bundle.published===true;
    var preview=localPreview;
    var operatorInfo=bundle.status==='draft'&&bundle.public_operator_information===true&&type==='operator';
    if(operatorInfo){if(!completeOperatorInfo(bundle)){status.textContent=t.error;return;}add(root,'h1',t.operator);document.title=t.operator+' — CaucasHub.ge';renderFacts(bundle,false);status.textContent=t.operatorInfo;return;}
    if(!published&&!preview){status.textContent=t.unavailable;return;}
    if(published&&(!bundle.effective_at||!bundle.operator||['legal_name_ka','legal_name_ru','identification_code','address_ka','address_ru','contact_email','contact_phone'].some(function(key){return typeof bundle.operator[key]!=='string'||!bundle.operator[key].trim();})||!local(bundle.payment_model&&bundle.payment_model.description))){status.textContent=t.error;return;}
    var documents=bundle.documents||{};
    var aliases={order_conditions:'order_terms',documents_help:'documents_help'};
    var id=aliases[type]||type;
    var doc=Array.isArray(documents)?documents.find(function(item){return item.type===id||item.type===type;}):documents[id]||documents[type];
    if(!doc){status.textContent=t.unavailable;return;}
    render(doc,bundle);status.textContent=published?'':t.draft;
  }).catch(function(){root.replaceChildren();status.textContent=t.error;}).finally(function(){clearTimeout(timer);});
})();
