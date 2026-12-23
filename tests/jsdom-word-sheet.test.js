const {JSDOM}=require('jsdom');
const fs=require('node:fs'),path=require('node:path');
const {TextEncoder,TextDecoder}=require('node:util');
const {webcrypto}=require('node:crypto');
const root=path.resolve(__dirname,'..');
let html=fs.readFileSync(path.join(root,'index.html'),'utf8');
html=html.replace(/<script src="([^"]+)"><\/script>/g,(_,p)=>'<script>'+fs.readFileSync(path.join(root,p.split('?')[0]),'utf8')+'</script>');
const fixture={id:'t01',title:'Проверка',order:1,glossary:{'look up':{kind:'phrasal',ru:'гл. найти в словаре'}},questions:[{kind:'Вопрос',q:'Who took a key?'}],paragraphs:[
  'Mary looked at the garden. She had taken a key and it got dark. He was bored, it was boring. A xyzzq word.',
  'He shut the door at once. She {{looked|look up|p1}} a word {{up|look up|p1}}.',
  'He {{looked|look up|p1}} her number {{up|look up|p1}}.'
]};
const files={
  'texts/index.json':[{id:'t01',title:'Проверка',order:1},{id:'t02',title:'Часть 2',order:2}],
  'texts/t01.json':fixture,'texts/t02.json':{id:'t02',title:'Часть 2',paragraphs:['A second text.'],questions:[],glossary:{}},
  'marks.json':{words:{taken:{s:'passive',t:1,text:'x',ms:{'гл. брать, взять':'known'},fs:{took:'unknown'}}}},
  'state/pos.json':null,'translations.json':{}
};
const writes=[],reads=[];let groqCalls=0,geminiCalls=0,lastGemini=null,failGemini=false;
function response(data,status=200){return {ok:status>=200&&status<300,status,json:async()=>data,text:async()=>JSON.stringify(data)}}
function pendingPath(p){const op=JSON.parse(dom.window.localStorage.getItem('englishShelf.outbox.v1:tester%2Fenglish-shelf-data%2Fmain')||'{}')[p];return op?.data||{}}
const domOptions={url:'https://tester.github.io/english-shelf/',runScripts:'dangerously',pretendToBeVisual:true,beforeParse(w){
  w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;w.AbortController=AbortController;
  Object.defineProperty(w,'crypto',{value:webcrypto});
  w.scrollTo=()=>{};w.HTMLMediaElement.prototype.play=function(){w.__played=(w.__played||0)+1;return Promise.resolve()};w.HTMLMediaElement.prototype.pause=()=>{};
  w.localStorage.setItem('englishShelf.config.v1',JSON.stringify({owner:'tester',token:'fake-github',geminiKey:'fake-gemini',groqKey:'fake-groq',groqModel:'llama-test',repo:'english-shelf-data',branch:'main',model:'gemini-test-flash'}));
  const set=w.Storage.prototype.setItem;let revision=null;
  w.Storage.prototype.setItem=function(k,v){set.call(this,k,v);if(k.startsWith('englishShelf.outbox.v1:')){const p=JSON.parse(v)['marks.json'];if(p&&p.rev!==revision){revision=p.rev;writes.push(['set','marks/all',JSON.parse(JSON.stringify(p.data))])}}};
  w.fetch=async(url,init={})=>{
    if(url.includes('api.groq.com')){groqCalls++;const req=JSON.parse(init.body);const pt=req.messages[0].content;if(pt.includes('{"word"')){const wd=JSON.parse(pt.slice(pt.indexOf('{"word"'))).word;return response({choices:[{message:{content:JSON.stringify({pos:'verb',definition:'To '+wd+' means something simple.',examples:['I '+wd+' every day.']})}}]});}lastGemini=pt.includes('{"fragment"')?JSON.parse(pt.slice(pt.indexOf('{"fragment"'))):{ping:true};if(failGemini)return response({error:{message:'Rate limit reached'}},429);if(lastGemini.ping)return response({choices:[{message:{content:'{"ok":true}'}}]});return response({choices:[{message:{content:JSON.stringify({fragment_translation:'Перевод: '+lastGemini.fragment,expression:/at once/.test(lastGemini.fragment)?{text:'at once',meaning:'сразу'}:null,notes:['Пояснение по контексту'],sentence_translation:'Всё: '+lastGemini.sentence})}}]});}
    if(url.includes('generativelanguage.googleapis.com')){geminiCalls++;const req=JSON.parse(init.body);const pt=req.contents[0].parts[0].text;lastGemini=pt.includes('{"fragment"')?JSON.parse(pt.slice(pt.indexOf('{"fragment"'))):{ping:true};if(failGemini)return response({error:{message:'Resource exhausted'}},429);if(lastGemini.ping)return response({candidates:[{content:{parts:[{text:'{"ok":true}'}]}}]});return response({candidates:[{content:{parts:[{text:'```json\n'+JSON.stringify({fragment_translation:'Перевод: '+lastGemini.fragment,expression:/at once/.test(lastGemini.fragment)?{text:'at once',meaning:'сразу'}:null,notes:['Пояснение по контексту'],sentence_translation:'Всё: '+lastGemini.sentence})+'\n```'}]}}]});}
    if(!url.includes('/contents/'))return response({private:true});
    const p=decodeURIComponent(url.split('/contents/')[1].split('?')[0]);
    if(init.method==='PUT'){files[p]=JSON.parse(Buffer.from(JSON.parse(init.body).content,'base64').toString('utf8'));return response({content:{sha:'next'}})}
    reads.push(p);if(!(p in files))return response({},404);
    return response({sha:'sha-'+p,content:Buffer.from(JSON.stringify(files[p])).toString('base64')});
  };
}};
const dom=new JSDOM(html,domOptions);
const w=dom.window, d=w.document, $=id=>d.getElementById(id);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let checks=0;
const ok=(c,m)=>{checks++;console.log((c?'PASS ':'FAIL ')+m); if(!c)process.exitCode=1};
const word=t=>[...d.querySelectorAll('#body .w')].find(e=>e.textContent===t);
const click=el=>el.dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true}));
const lastWrite=()=>writes[writes.length-1];
(async()=>{
  await sleep(300);
  ok(!!word('looked'),'текст отрисован');
  // 1 looked -> look
  click(word('looked')); ok(!$('sheet').hidden&&!$('scrim').hidden,'окно и затемнение открыты');
  ok($('sWord').textContent==='looked → look','заголовок looked → look: '+$('sWord').textContent);
  ok(d.querySelectorAll('#sMeans .mean').length===4,'look: 4 строки = '+d.querySelectorAll('#sMeans .mean').length);
  ok([...d.querySelectorAll('#sMeans .pos')].map(e=>e.textContent).join(',')==='гл,гл,сущ,сущ','бейджи частей речи');
  ok(d.querySelector('#sMeans .ex')&&d.querySelector('#sMeans .ex').textContent==='you look tired','пример отдельной строкой');
  ok(!d.querySelector('#sMeans .mean.on'),'первое значение не выбрано автоматически');
  ok($('sHint').hidden,'подсказки нет без выбора');
  // close without selection -> no write
  let n=writes.length; click($('bClose')); await sleep(250); ok($('sheet').hidden&&$('scrim').hidden,'«Закрыть» закрывает'); ok(writes.length===n,'закрытие без выбора не пишет отметку');
  // 2 taken
  click(word('taken')); ok($('sWord').textContent==='taken','заголовок taken');
  const fr=[...d.querySelectorAll('#sForms .frm')]; ok(fr.map(e=>e.textContent).join('|')==='take|took|taken','формы take · took · taken');
  ok(fr[2].classList.contains('open')&&!fr[0].classList.contains('open'),'форма из текста выделена');
  ok(fr[1].querySelector('.sd.bg-unknown'),'сохранённый статус формы took виден');
  ok(d.querySelectorAll('#sMeans .mean').length===4,'take: 4 значения');
  ok(d.querySelector('#sMeans .mst.st-known'),'сохранённый статус значения виден');
  click(fr[0]); click(fr[1]); ok(fr[0].classList.contains('on')&&fr[1].classList.contains('on'),'две формы выбраны');
  click(fr[0]); ok(!fr[0].classList.contains('on'),'повторное нажатие снимает форму');
  const ms=[...d.querySelectorAll('#sMeans .mean')]; click(ms[1]); click(ms[2]);
  ok(ms[1].classList.contains('on')&&ms[2].classList.contains('on')&&!ms[0].classList.contains('on'),'два значения выбраны отдельно');
  ok(!$('sHint').hidden,'подсказка появилась при выборе');
  // info open/close keeps selection
  click($('bInfo')); ok(!$('sInfo').hidden,'справка открыта'); ok(/общего словаря/.test($('sKind').textContent)&&/Голос/.test($('sDiag').textContent),'в справке источник и голос: '+$('sKind').textContent+' / '+$('sDiag').textContent);
  ok(/вроде знаю/.test($('sCur').textContent),'текущий статус в справке');
  click($('bInfoBack')); ok($('sInfo').hidden&&ms[1].classList.contains('on')&&!$('sheet').hidden,'справка закрылась, выбор цел');
  // say
  w.__played=0; click($('bSay')); await sleep(10); ok(w.__played===1,'озвучка: встроенная запись проиграна');
  // status -> passive
  n=writes.length; click($('bPas')); await sleep(50);
  ok($('sheet').hidden,'статус закрывает окно');
  const wr=lastWrite(); const e=wr&&wr[2].words&&wr[2].words.taken;
  ok(writes.length===n+1&&e&&e.s==='passive','записано passive (одна запись)');
  ok(e&&e.m==='гл. отвести, отвезти (take her home) | гл. занимать (о времени: it takes an hour)','m = выбранные значения, ключи прежние: '+(e&&e.m));
  ok(e&&e.f==='took'&&e.fs.took==='passive','f/fs: '+JSON.stringify(e&&e.fs));
  ok(e&&e.ms['гл. брать, взять']==='known','старые ms сохранены');
  ok(e&&/taken a key/.test(e.ctx),'контекст: '+(e&&e.ctx));
  // 3 close with selection -> unknown once (scrim)
  click(word('looked')); click(d.querySelectorAll('#sMeans .mean')[0]); n=writes.length;
  click($('scrim')); await sleep(250);
  ok($('sheet').hidden,'тап по затемнению закрывает'); ok(writes.length===n+1&&lastWrite()[2].words.look.s==='unknown','незавершённый выбор → unknown');
  // scrim click does not open a word: scrim is outside #body
  ok(!$('scrim').closest('#body'),'затемнение вне текста — слово под пальцем не откроется');
  // 4 reset after selection
  click(word('looked')); click(d.querySelectorAll('#sMeans .mean')[1]); n=writes.length;
  click($('bInfo')); click($('bReset')); await sleep(250);
  ok($('sheet').hidden&&writes.length===n+1,'сброс: ровно одна запись'); ok(lastWrite()[2].words.look.s==='none','сброс = none, unknown поверх не записан');
  // reset after form selection
  click(word('taken')); click(d.querySelectorAll('#sForms .frm')[0]); n=writes.length; click($('bReset')); await sleep(250);
  ok(writes.length===n+1&&lastWrite()[2].words.taken.s==='none','сброс после выбора формы = none');
  // 5 bored
  click(word('bored')); ok($('sAdj').hidden===false&&$('adjB').hidden,'bored: пояснение свернуто');
  ok(/bored ↔ boring · в чём разница/.test($('adjT').textContent),'строка: '+$('adjT').textContent);
  click($('adjT')); ok(!$('adjB').hidden&&/to bore/.test($('adjB').textContent)&&/чувствует/.test($('adjB').textContent),'раскрыто: '+$('adjB').textContent.slice(0,80));
  ok($('adjB').closest('#sMid'),'пояснение в прокручиваемой области');
  click($('bClose')); await sleep(250);
  // 6 one translation / none
  click(word('garden')); ok($('sMeans').hidden&&!$('sTr').hidden&&/сад, огород/.test($('sTr').textContent),'одно значение — строка перевода');
  click($('bClose')); await sleep(250);
  click(word('xyzzq')); ok(/Перевода пока нет/.test($('sTr').textContent),'без перевода — сообщение'); 
  // no-voice word: say -> phone tts fallback; with no TTS -> visible error
  click($('bSay')); ok(!$('sErr').hidden&&/недоступна/.test($('sErr').textContent),'ошибка озвучки видна на основном экране');
  click($('bClose')); await sleep(250);
  // long list: got -> get
  click(word('got')); const nm=d.querySelectorAll('#sMeans .mean').length; ok(nm>=4,'длинный список get: '+nm+' строк в прокручиваемой области #sMid');
  ok($('bClose').closest('.sh-bot')&&!$('bClose').closest('#sMid'),'кнопки внизу вне прокрутки');
  // swipe down short -> stays; long -> closes; meanings selected -> unknown
  click(d.querySelectorAll('#sMeans .mean')[0]); n=writes.length;
  const top=$('sTop'); const T='ontouchstart' in w; console.log('touch path:',T); const MAP={pointerdown:'touchstart',pointermove:'touchmove',pointerup:'touchend'}; const P=(t,y)=>{const ev=new w.Event(T?MAP[t]:t,{bubbles:true,cancelable:true}); ev.clientY=y; if(T&&t!=='pointerup')ev.touches=[{clientY:y}]; ev.button=0; ev.pointerId=1; top.dispatchEvent(ev)};
  top.setPointerCapture=()=>{};
  P('pointerdown',100); P('pointermove',106); P('pointerup',106); await sleep(250); ok(!$('sheet').hidden,'короткое движение не закрывает');
  P('pointerdown',100); P('pointermove',130); P('pointermove',180); P('pointermove',230); P('pointerup',230); await sleep(300);
  ok($('sheet').hidden,'свайп вниз закрывает'); ok(writes.length===n+1&&lastWrite()[2].words.got.s==='unknown','свайп: тот же механизм (unknown при выборе)');
  // status after status: no double write
  click(word('garden')); n=writes.length; click($('bKnow')); await sleep(250); ok(writes.length===n+1&&lastWrite()[2].words.garden.s==='known','Знаю → одна запись known');
  // 4 buttons
  ok(['bKnow','bAct','bPas','bDk'].map(i=>$(i).textContent).join('|')==='Знаю|Знаю пассивно|Вроде знаю|Не знаю','сетка статусов');
  click(word('garden')); ok($('bKnow').classList.contains('cur'),'текущий статус подсвечен на кнопке'); click($('bClose')); await sleep(250);
  // Новые сценарии — только синтетические данные.
  click(word('shut')); ok(/shut · shut · shut/.test($('sForms').textContent),'три одинаковые формы показаны');
  ok(/все три формы одинаковые/.test($('sForms').textContent)&&!d.querySelector('#sForms .frm'),'одинаковые формы без выбора');
  ok(/гл/.test($('sTr').textContent),'shut: глагольная метка');click($('bClose'));await sleep(250);
  const grouped=[...d.querySelectorAll('#body [data-grp="p1"]')];
  ok(grouped.length===4,'два независимых фразовых глагола с одинаковым p1');
  ok(grouped.every(e=>e.classList.contains('linked'))&&grouped[0].style.getPropertyValue('--group-color')===grouped[1].style.getPropertyValue('--group-color'),'части связаны одним цветом');
  click(grouped[0]);ok(d.querySelectorAll('.w.sel').length===2,'p1 связан только внутри своего абзаца');
  ok(/найти в словаре/.test($('sTr').textContent),'glossary важнее общего словаря');click($('bClose'));await sleep(250);
  // Верхняя полоса: метки и меню
  click($('marksToggle'));ok(d.body.classList.contains('nomarks')&&w.localStorage.getItem('englishShelf.hideMarks')==='1','👁 скрывает все метки в тексте');
  click($('menuOpen'));ok(!$('menuPanel').hidden&&$('mMarks').checked===false,'меню ☰ открывается, переключатель меток в нём синхронен');
  $('mMarks').checked=true;$('mMarks').dispatchEvent(new w.Event('change'));ok(!d.body.classList.contains('nomarks'),'метки снова видны из меню');
  $('mExpl').value='both';$('mExpl').dispatchEvent(new w.Event('change'));ok(JSON.parse(w.localStorage.getItem('englishShelf.config.v1')).readerExpl==='both','пояснение в тексте настраивается из меню');
  $('mExpl').value='ru';$('mExpl').dispatchEvent(new w.Event('change'));
  click(d.body);ok($('menuPanel').hidden,'меню закрывается нажатием вне его');
  // Перевод обычным выделением текста
  const selectRange=(a,b)=>{const r=d.createRange();r.setStart(a.firstChild,1);r.setEnd(b.firstChild,Math.max(1,b.textContent.length-1));const s=w.getSelection();s.removeAllRanges();s.addRange(r);d.dispatchEvent(new w.Event('selectionchange'))};
  const sg=[...d.querySelectorAll('#body .w')];const W=(t,from=0)=>sg.slice(from).find(e=>e.textContent===t);
  selectRange(W('looked'),W('garden'));await sleep(900);
  ok(!$('sheet').hidden&&$('scrim').hidden,'выделение открывает лист без затемнения (можно править выделение)');
  ok($('sWord').textContent==='looked at the garden','границы расширены до целых слов: '+$('sWord').textContent);
  ok(groqCalls===1&&geminiCalls===0&&lastGemini.fragment==='looked at the garden'&&lastGemini.sentence==='Mary looked at the garden.','в Gemini ушли фрагмент и всё предложение');
  ok(/Перевод: looked at the garden/.test($('aiBox').textContent)&&/Всё предложение/.test($('aiBox').textContent),'показан перевод фрагмента и всего предложения');
  ok(Object.keys(pendingPath('translations.json')).length===1,'кэш переводов в долговечной очереди');
  click($('bClose'));await sleep(250);ok(w.getSelection().isCollapsed,'закрытие снимает выделение');
  selectRange(W('looked'),W('garden'));await sleep(900);ok(groqCalls===1&&/Перевод/.test($('aiBox').textContent),'повторное выделение — из кэша');click($('bClose'));await sleep(250);
  selectRange(W('garden'),W('garden'));await sleep(900);
  ok($('sWord').textContent==='garden'&&/сад/.test($('sTr').textContent)&&/В этом предложении/.test($('aiBox').textContent),'одно слово: обычное окно слова + перевод по контексту');
  click($('bClose'));await sleep(250);
  // целое длинное предложение: только перевод, без кнопок статуса
  const p0=d.querySelectorAll('#body p')[0].querySelectorAll('.w');selectRange(p0[0],p0[8]);await sleep(900);
  ok(d.getElementById('sheet').classList.contains('nomark'),'длинный кусок: без отметок');click($('bClose'));await sleep(250);
  const at=[...d.querySelectorAll('#body .w')].find(e=>e.textContent==='at'&&e.closest('p').textContent.includes('once'));
  const once=[...d.querySelectorAll('#body .w')].find(e=>e.textContent==='once');
  selectRange(at,once);await sleep(900);
  ok($('sWord').textContent==='at once'&&/Выражение: at once — сразу/.test($('aiBox').textContent),'фраза: перевод и выражение');
  click($('bDk'));const phrase=lastWrite()[2].words['at once'];
  ok(phrase.kind==='phrase'&&phrase.s==='unknown'&&phrase.text==='t01'&&/at once/.test(phrase.ctx),'фраза сохраняется с kind/ctx/text');
  const linked=[...d.querySelectorAll('[data-phrase="at once"]')];ok(linked.length===2&&linked.every(e=>e.classList.contains('s-unknown')),'сохранённая фраза подсвечена как целое');
  click(linked[1]);ok($('sWord').textContent==='once'&&linked.every(e=>e.classList.contains('inph'))&&!$('phChip').hidden&&/at once/.test($('phChip').textContent),'тап по слову фразы: слово + рамка всей фразы + «Во фразе»');
  const calls=groqCalls;click($('phChip'));await sleep(100);ok($('sWord').textContent==='at once'&&groqCalls===calls,'«Во фразе» открывает фразу из кэша');
  click($('bReset'));ok(lastWrite()[2].words['at once'].s==='none'&&!d.querySelector('[data-phrase="at once"]')&&!d.querySelector('.inph'),'удаление отметки фразы = none, рамка снята');
  const gp=[...d.querySelectorAll('#body [data-grp="p1"]')];click(gp[0]);ok(gp.slice(0,2).every(e=>e.classList.contains('inph')),'фразовый глагол: рамка вокруг обеих частей');click($('bClose'));await sleep(250);
  ok(!d.querySelector('.inph'),'рамка снимается при закрытии');
  failGemini=true;{const f=[...d.querySelectorAll('#body .w')];selectRange(f.find(e=>e.textContent==='xyzzq'),f.find(e=>e.textContent==='word'))};await sleep(900);ok(/Лимит Gemini/.test($('aiBox').textContent)&&/код 429/.test($('aiBox').textContent)&&!!$('aiRetry')&&!$('sheet').hidden,'лимит: понятная ошибка с кодом и «Повторить»');ok(/Groq: Лимит Groq/.test($('aiBox').textContent),'видно, что Groq тоже не ответил');click($('bClose'));await sleep(250);failGemini=false;
  // Переполнение localStorage не должно незаметно закрыть несохранённый выбор.
  const normalSet=w.Storage.prototype.setItem;
  w.Storage.prototype.setItem=function(k,v){if(k.startsWith('englishShelf.outbox.v1:'))throw new Error('quota');return normalSet.call(this,k,v)};
  click(word('looked'));click(d.querySelector('#sMeans .mean'));click($('bClose'));await sleep(250);
  ok(!$('sheet').hidden&&!!d.querySelector('#sMeans .mean.on')&&!$('sErr').hidden,'quota: окно, выбор и ошибка остаются видимыми');
  w.Storage.prototype.setItem=normalSet;click($('bClose'));await sleep(250);
  ok($('sheet').hidden&&lastWrite()[2].words.look.s==='unknown'&&!!lastWrite()[2].words.look.m,'quota: повторное закрытие сохраняет выбранное значение');
  click(word('taken'));click(d.querySelector('#sForms .frm'));
  w.Storage.prototype.setItem=function(k,v){if(k.startsWith('englishShelf.outbox.v1:'))throw new Error('quota');return normalSet.call(this,k,v)};
  click($('bReset'));ok(!$('sheet').hidden,'quota: неудачный сброс оставляет окно открытым');
  w.Storage.prototype.setItem=normalSet;click($('bClose'));await sleep(250);
  ok(lastWrite()[2].words.taken.s==='none','quota: повтор после сброса сохраняет none без unknown поверх');
  $('q0').value='Mary';click($('saveAns'));await sleep(100);
  ok(pendingPath('answers/t01.json').answers[0]==='Mary'&&pendingPath('texts/index.json')[0].read,'ответ и флаг прочтения атомарно в очереди');
  ok([...$('textPick').options].find(o=>o.value==='t01').textContent.startsWith('✓'),'прочитанный текст виден в списке без загрузки всех ответов');
  ok(!reads.includes('texts/t02.json'),'тексты загружаются по одному');
  ok(/Часть 1 из 2/.test($('title').textContent)&&!!$('nextBtn'),'навигация частей сохранена');
  click($('nextBtn'));await sleep(150);ok(reads.includes('texts/t02.json')&&/Книга дочитана/.test($('nextNav').textContent),'следующая часть загружается по нажатию');
  ok(reads.every(p=>!p.includes('audio/')),'нет массовой загрузки голоса');
  // Карточки по логике Anki
  click($('tabCards'));await sleep(150);
  ok(d.body.classList.contains('mode-cards')&&!$('cardsView').hidden,'вкладка «Карточки» открывается');
  const cnt=()=>[...$('cdCounts').children].map(e=>+e.textContent);const c0=cnt();
  ok(c0[0]>0&&c0[1]===0&&c0[2]===0,'новые карточки собраны из отметок: '+c0.join('/'));
  ok(!!d.querySelector('.cd-word')&&!!$('cdShow')&&!d.querySelector('.cd-r'),'лицо карточки: слово, кнопка «Показать ответ»');
  {const w0=d.querySelector('.cd-word').firstChild.textContent;ok(!!$('cdLater'),'у новой карточки есть «Пока не учить»');click($('cdLater'));await sleep(80);
   const w1=d.querySelector('.cd-word')&&d.querySelector('.cd-word').firstChild.textContent;const fq=w.ShelfCards.counts().q.fresh;
   ok(w1!==w0&&fq[fq.length-1].key===w0,'«Пока не учить»: слово ушло в конец очереди новых');click($('cdUndo'));await sleep(80);}
  const firstWord=d.querySelector('.cd-word').firstChild.textContent;
  click($('cdShow'));await sleep(50);
  const rb=[...d.querySelectorAll('.cd-r')];ok(rb.length===4&&/Снова/.test(rb[0].textContent)&&/1 мин/.test(rb[0].textContent)&&/10 мин/.test(rb[2].textContent),'четыре кнопки с интервалами: '+rb.map(b=>b.textContent).join(' | '));
  ok(!$('cdBack').hidden&&$('cdBack').textContent.length>0,'оборот показан');
  click(rb[2]);await sleep(80);
  const pc=pendingPath('cards.json').cards||{};const saved=pc[firstWord+'|f'];
  ok(saved&&saved.state===1&&saved.first&&saved.key===firstWord,'«Хорошо» на новой → изучаемая, сохранено в cards.json');
  ok(cnt()[1]===1&&cnt()[0]===c0[0]-1,'счётчики: новых меньше, изучаемых 1');
  ok(!$('cdUndo').hidden,'можно отменить');click($('cdUndo'));await sleep(80);
  ok((pendingPath('cards.json').cards||{})[firstWord+'|f'].reset===true&&cnt()[0]===c0[0],'отмена возвращает карточку в новые');
  const f=$('cdSetForm');f.elements.dir.value='both';f.elements.newPerDay.value='200';f.dispatchEvent(new w.Event('submit',{cancelable:true}));await sleep(80);
  ok(cnt()[0]===c0[0]*2||cnt()[0]>c0[0],'обратные карточки добавляются: '+cnt()[0]);
  ok(pendingPath('cards.json').settings.dir==='both','настройки карточек сохраняются');
  f.elements.dir.value='r';f.dispatchEvent(new w.Event('submit',{cancelable:true}));await sleep(80);ok(/Вспомни по-английски/.test($('cardsBox').textContent),'направление рус→англ: на лицевой стороне русский');
  // Знакомство → заучивание
  {const D=w.ShelfCards._data();const k='zzstage';const y=new Date(Date.now()-2*86400000).toISOString();
   D.cards[k+'|f']={state:2,last_review:new Date().toISOString(),due:new Date(Date.now()+5*86400000).toISOString(),key:k,dir:'f',t:1};
   ok(!w.ShelfCards.unlocked(k),'обратная не открывается в тот же день, когда прямая перешла в повторение');
   D.cards[k+'|f'].last_review=y;ok(w.ShelfCards.unlocked(k),'на следующий день обратная карточка открыта');delete D.cards[k+'|f'];}
  f.elements.dir.value='f';f.elements.expl.value='en';f.dispatchEvent(new w.Event('submit',{cancelable:true}));await sleep(80);
  click($('cdShow'));await sleep(150);ok(/means something simple/.test($('cdDef').textContent)&&/every day/.test($('cdDef').textContent)&&!!d.querySelector('.cd-rutr'),'пояснение на английском на обороте, перевод — по нажатию');
  f.elements.dir.value='r';f.elements.expl.value='en';f.dispatchEvent(new w.Event('submit',{cancelable:true}));await sleep(120);
  {const q=w.ShelfCards.counts().q.fresh;ok(q.some(i=>i.dir==='r')&&q.some(i=>i.dir==='d'),'две отдельные карточки: рус → англ и пояснение → англ');}
  ok(/Вспомни по-английски/.test($('cardsBox').textContent),'карточка рус → англ: лицевая по-русски даже при пояснении на английском');
  click($('cdShow'));await sleep(80);click(d.querySelector('.cd-r[data-r="3"]'));await sleep(200);
  ok(/Какое это слово\?/.test($('cardsBox').textContent)||w.ShelfCards._data().cards[Object.keys(w.ShelfCards._data().cards).find(k=>k.endsWith('|d'))||'']?.bury,'карточка «пояснение → слово»: лицевая — английское определение (или отложена до завтра как родственная)');
  const defs=Object.values(pendingPath('translations.json')).filter(e=>e.kind==='def');ok(defs.length===1,'пояснение сохранено (повторно не запрашивается)');
  ok(w.ShelfCards.intersperse(['r1','r2','r3','r4'],['n1','n2']).join(',')==='r1,n1,r2,r3,n2,r4','новые равномерно среди повторений (Intersperser из Anki)');
  ok(w.ShelfCards.leechMet(8,8)&&!w.ShelfCards.leechMet(9,8)&&w.ShelfCards.leechMet(12,8)&&!w.ShelfCards.leechMet(7,8),'порог пиявки: 8, затем каждые 4 (как в Anki)');
  const rl=Object.values(pendingPath('revlog.json')||{});ok(rl.length>=1&&rl.some(e=>e.r===3&&e.type===0&&e.ms>=0)&&rl.some(e=>e.undone),'журнал ответов: запись и отметка отмены');
  // знаю → уходит из колоды
  click($('tabRead'));await sleep(100);ok(!d.body.classList.contains('mode-cards'),'назад к чтению');
  // Полка: скрыть / показать книги. Отдельная сессия с двумя книгами.
  {
    const keep={i:files['texts/index.json'],p:files['state/pos.json']};
    files['texts/index.json']=[{id:'t01',title:'Проверка',order:1,read:true},{id:'t02',title:'Часть 2',order:2,read:true},{id:'u1799900000001',title:'Test Book 1. One',order:3},{id:'u1799900000002',title:'Test Book 2. Two',order:4}];
    files['texts/u1799900000001.json']={id:'u1799900000001',title:'Test Book 1. One',paragraphs:['The first part.'],questions:[],glossary:{}};
    files['state/pos.json']={text:'t01',para:0,t:Date.now()+1e6};
    const sess=async()=>{const x=new JSDOM(html,domOptions);await sleep(250);return x};
    const opts=x=>[...x.window.document.getElementById('textPick').options].map(o=>o.value).join(',');
    const flip=(x,code)=>{const i=[...x.window.document.querySelectorAll('#booksList input')].find(e=>e.dataset.code===code);i.checked=!i.checked;i.dispatchEvent(new x.window.Event('change',{bubbles:true}))};
    let b=await sess(),bd=b.window.document;bd.getElementById('booksOpen').click();
    ok([...bd.querySelectorAll('#booksList b')].map(e=>e.textContent).join('|')==='Короткие тексты|Test Book','полка: книги сгруппированы и названы');
    ok(/прочитано 2 из 2/.test(bd.getElementById('booksList').textContent)&&/прочитано 0 из 2/.test(bd.getElementById('booksList').textContent),'полка: виден прогресс');
    flip(b,'u17999000000');ok(opts(b)==='t01,t02','скрытая книга исчезла из списка: '+opts(b));
    const q=()=>JSON.parse(b.window.localStorage.getItem('englishShelf.outbox.v1:tester%2Fenglish-shelf-data%2Fmain')||'{}')['state/books.json'];
    ok(q()?.data.u17999000000.hidden===true,'решение попало в очередь сохранения');
    flip(b,'u17999000000');ok(opts(b).includes('u1799900000001')&&q().data.u17999000000.hidden===false,'книга вернулась в список');
    flip(b,'t');ok(opts(b)==='t01,u1799900000001,u1799900000002','открытый текст остаётся в списке, пока не выбран другой: '+opts(b));
    bd.getElementById('booksAll').click();ok(opts(b).split(',').length===4,'«Показать все» возвращает всё');b.window.close();
    files['state/books.json']={t:{hidden:true,t:5}};
    b=await sess();ok(opts(b)==='u1799900000001,u1799900000002'&&/Test Book/.test(b.window.document.getElementById('title').textContent),'после перезапуска скрытая книга не открывается сама: '+opts(b));b.window.close();
    files['state/books.json']={t:{hidden:true,t:5},u17999000000:{hidden:true,t:5}};
    b=await sess();ok(/Проверка/.test(b.window.document.getElementById('title').textContent)&&!!b.window.document.querySelector('#body .w'),'если скрыто всё, читалка не ломается');b.window.close();
    delete files['state/books.json'];files['texts/index.json']=keep.i;files['state/pos.json']=keep.p;
  }
  // Отдельная сессия с действительно пустым начальным index.
  dom.window.close();files['texts/index.json']=[];files['state/pos.json']=null;
  const emptyDom=new JSDOM(html,domOptions);await sleep(100);const ed=emptyDom.window.document;
  ok(ed.querySelectorAll('#body .w').length===0,'первоначальная библиотека действительно пуста');
  ed.getElementById('newTitle').value='Первый свой текст';ed.getElementById('newBody').value='First paragraph.\n\nSecond paragraph.';ed.getElementById('addText').click();await sleep(100);
  const localQueue=()=>JSON.parse(emptyDom.window.localStorage.getItem('englishShelf.outbox.v1:tester%2Fenglish-shelf-data%2Fmain')||'{}');
  ok(!!localQueue()['state/pos.json']?.data.text,'добавление первого своего текста сразу сохраняет позицию');
  const paragraphs=[...ed.querySelectorAll('#body article > p')];paragraphs.forEach((p,i)=>p.getBoundingClientRect=()=>({bottom:i===0?-10:150,top:100}));
  emptyDom.window.dispatchEvent(new emptyDom.window.Event('scroll'));await sleep(1300);
  ok(localQueue()['state/pos.json']?.data.para===1,'после пустого старта scroll сохраняет новый абзац');emptyDom.window.close();
  console.log('Word sheet checks:',checks,'; local mutations:',writes.length);
  dom.window.close();
  process.exit(process.exitCode||0);
})().catch(e=>{console.error(e);dom.window.close();process.exit(1)});
