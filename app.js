
(function(){
  const $ = id => document.getElementById(id);
  let db = null, texts = [], cur = null, marks = {}, marksExist = false, answers = {};
  let selKey = null, selGloss = null, restArmed = false, qFor = null;
  let tts = null, rate = 1;
  const hasWS = typeof window.speechSynthesis!=='undefined' && typeof window.SpeechSynthesisUtterance!=='undefined';
  const AUD_TEXTS=new Set();
  function hasFiles(){return !!(cur&&AUD_TEXTS.has(cur.id))}
  const bl={};
  function pre(u){if(bl[u])return; bl[u]='loading'; fetch(u).then(r=>r.ok?r.blob():Promise.reject('HTTP '+r.status)).then(b=>{bl[u]=URL.createObjectURL(b)}).catch(e=>{bl[u]='none'})}
  function bsrc(u){const v=bl[u]; return v&&v!=='loading'&&v!=='none'?v:null}
  function unusedPreloadAudio(){if(!cur)return; Object.keys(cur.glossary||{}).forEach(k=>pre('audio/w/'+aslug(k)+'.mp3')); if(hasFiles())(cur.paragraphs||[]).forEach((_,i)=>pre('audio/'+cur.id+'/p'+i+'.mp3'))}
  function canSpeak(){return !!tts||hasWS||hasFiles()}
  function aslug(s){return String(s).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')}
  const AU=new Audio(); AU.preload='auto'; let aq=[],ai=0,afb=null;
  function aNext(){if(ai>=aq.length){aq=[];return} const s=bsrc(aq[ai]); if(!s){aFail();return} AU.src=s; AU.playbackRate=rate; const pr=AU.play(); if(pr&&pr.catch)pr.catch(aFail)}
  function aFail(e){if(e&&e.name)$('dbStatus').textContent='Звук не включился: '+e.name; if(!aq.length)return; const rest=afb?afb.slice(ai):null; aq=[]; if(rest&&rest.length)speakLines(rest)}
  AU.addEventListener('ended',()=>{if(!aq.length)return; ai++; aNext()});
  AU.addEventListener('error',aFail);
  function playFiles(urls,fb){stopSpeak(); aq=urls; ai=0; afb=fb; aNext()}
  function say1(i){const t=plain((cur.paragraphs||[])[i]||''); if(hasFiles())playFiles(['audio/'+cur.id+'/p'+i+'.mp3'],[t]); else speakLines([t])}
  function sayAll(){const ls=(cur.paragraphs||[]).map(plain); if(hasFiles())playFiles(ls.map((_,i)=>'audio/'+cur.id+'/p'+i+'.mp3'),ls); else speakLines(ls)}
  function plain(p){return String(p).replace(/\{\{([^|}]+)\|[^}]*\}\}/g,'$1')}
  function wsVoice(){try{const v=speechSynthesis.getVoices();return v.find(x=>/^en-US/i.test(x.lang))||v.find(x=>/^en/i.test(x.lang))||null}catch(e){return null}}
  function wsSpeak(lines){try{speechSynthesis.cancel();const v=wsVoice();lines.forEach(t=>{const u=new SpeechSynthesisUtterance(t);u.lang='en-US';if(v)u.voice=v;u.rate=rate*0.95;u.onerror=e=>{if(!['canceled','interrupted'].includes(e.error))voiceError()};speechSynthesis.speak(u)})}catch(e){voiceError()}}
  function speakLines(lines){lines=lines.filter(Boolean); if(!lines.length)return;
    if(tts){tts.speak(lines.map(t=>({text:t.slice(0,1900),language:'en',rate}))).catch(e=>{if(e&&e.code!=='viewer_stopped'&&hasWS)wsSpeak(lines)})}
    else if(hasWS) wsSpeak(lines)}
  // Word voice: every word is its own small mp3 inside the page (artifact files are not reachable in the phone app).
  // All <script type="text/plain" data-audio> blocks are read (one block per book), plus the old #wordAudio block.
  let wa=null, DICT=null, WAU=null;
  Promise.resolve(document.getElementById('dictCsv').textContent).then(t=>{if(!t)return; const o={}; t.split('\n').slice(1).forEach(l=>{const i=l.indexOf(','); if(i>0)o[l.slice(0,i)]=l.slice(i+1).trim()}); DICT=o}).catch(()=>{});
  function audMap(){return window.SHELF_AUDIO||{}}
  function normK(k){k=String(k||'').toLowerCase().replace(/’/g,"'"); if(/^lie-/.test(k))k='lie'; return k}
  function hasVoice(k){return !!audMap()[normK(k)]}
  function prefetchWord(k){} // Запись загружается только по нажатию.
  function voiceError(){const m='Озвучка не сработала на этом устройстве. Попробуй нажать 🔊 ещё раз.';$('dbStatus').textContent=m;$('sErr').textContent=m;$('sErr').hidden=false}
  function sayWord(k,txt){const A=audMap(), file=(txt&&!/\s/.test(txt)&&A[normK(txt)])||A[normK(k)]; if(!file)return false; stopSpeak();
    const a=new Audio('audio/'+file);wa=a;a.preload='none';
    let failed=false;const fail=()=>{if(failed)return;failed=true;const m='Не удалось включить запись. Пробую голос телефона.'; $('sDiag').textContent=m; $('sErr').textContent=m; $('sErr').hidden=false;speakLines([txt||k])};
    a.addEventListener('error',fail,{once:true});const p=a.play();if(p&&p.catch)p.catch(fail);return true}
  function stopSpeak(){aq=[]; try{wa&&wa.pause()}catch(e){} try{AU.pause()}catch(e){} try{tts&&tts.stop()}catch(e){} try{hasWS&&speechSynthesis.cancel()}catch(e){}}
  let store=null, translations={}, currentAnchor=null, fullCtx='', activePhrase=null, phraseStart=null, sheetRequest=0, failedMark=null;
  let openRevision=0;
  const cfg=ShelfStorage.config();
  function syncStatus(message,error){$('syncStatus').textContent=message;$('syncStatus').dataset.error=String(!!error)}
  function report(e){$('dbStatus').textContent=e.message||'Не удалось сохранить изменение.';if(!$('sheet').hidden){$('sErr').textContent=$('dbStatus').textContent;$('sErr').hidden=false}}
  function meta(t){const {id,title,order,own,read,checked}=t;return {id,title,order:order||0,own:!!own,read:!!read,checked:!!checked,t:Date.now()}}
  async function writeDoc(path,value){
    if(path.startsWith('answers/')){
      const id=path.slice(8),index=texts.findIndex(t=>t.id===id),updated=meta({...texts[index],id,read:true});
      store.enqueueMany([[path+'.json',{...value,t:Date.now()}],['texts/index.json',[updated]]]);
      if(index>=0)texts[index]={...texts[index],...updated};return;
    }
    if(path.startsWith('texts/')){
      const id=path.slice(6),old=texts.find(t=>t.id===id)||{id},next={...old,...value,id};
      store.enqueueMany([['texts/'+id+'.json',value],['texts/index.json',[meta(next)]]]);
      const i=texts.findIndex(t=>t.id===id);if(i<0)texts.push(meta(next));else texts[i]={...texts[i],...meta(next)};
      if(value.paragraphs){await openText(id,next);savePos(0);switchTo=null;}return;
    }
    store.enqueue(path+'.json',{...value,t:Date.now()});
  }
  async function openText(id,provided){
    if(closeSheet()===false)throw new Error('Сначала сохрани отметку в открытом окне.');
    const revision=++openRevision;stopSpeak();$('dbStatus').textContent='Загружаю текст…';
    try{
      const [text,ans]=await Promise.all([provided?Promise.resolve(provided):store.read('texts/'+id+'.json'),provided?Promise.resolve(answers[id]||null):store.read('answers/'+id+'.json',true)]);
      if(revision!==openRevision)return;
      if(!text||!Array.isArray(text.paragraphs))throw new Error('Файл текста имеет неверный формат.');
      cur={...texts.find(t=>t.id===id),...text,id};if(ans)answers[id]=ans;
      qFor=null;renderPicker();render();$('dbStatus').textContent='';window.scrollTo(0,0);restored=true;
    }catch(e){if(revision===openRevision){report(e);renderPicker();}throw e;}
  }


  const TOK = /\{\{([^|}]+)\|([^|}]+)(?:\|([^}]+))?\}\}|([A-Za-z]+(?:['’][A-Za-z]+)?)|([^A-Za-z{]+|\{)/g;
  function esc(s){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
  // one word = all its forms: sailed/sailing/sails -> sail, islands -> island
  const LEM={}; (document.getElementById('lemCsv').textContent||'').split('\n').forEach(l=>{const i=l.indexOf(','); if(i>0)LEM[l.slice(0,i)]=l.slice(i+1).trim()});
  const IRR={}; (document.getElementById('irrCsv').textContent||'').split('\n').forEach(l=>{const p=l.split(','); if(p.length>=3)IRR[p[0]]={base:p[1],parts:p.slice(2).join(',')}});
  const BASES=new Set(Object.values(LEM)); Object.values(IRR).forEach(x=>BASES.add(x.base));
  const ADJ=new Set(["excited", "exciting", "bored", "boring", "interested", "interesting", "surprised", "surprising", "tired", "tiring", "worried", "worrying", "pleased", "pleasing", "frightened", "frightening", "amazed", "amazing", "annoyed", "annoying", "confused", "confusing", "disappointed", "disappointing", "embarrassed", "embarrassing", "relaxed", "relaxing", "scared", "scary", "satisfied", "satisfying", "shocked", "shocking", "terrified", "terrifying", "exhausted", "exhausting", "depressed", "depressing", "amused", "amusing", "worrying", "puzzled", "stressed", "thrilled", "delighted", "upset"]);
  function edBase(k){if(!/ed$/.test(k)||k.length<5||IRR[k]||ADJ.has(k))return null; const c=[k.slice(0,-2),k.slice(0,-1),k.slice(0,-3)+'y',k.slice(0,-3)];
    for(const b of c){if(b.length>1&&(BASES.has(b)||(DICT&&DICT[b])||marks[b]))return b} return null}
  function lemOf(k){return LEM[k]||edBase(k)||k}
  function keyOf(w){return lemOf(w.toLowerCase().replace(/’/g,"'").replace(/[^a-z0-9'_-]/g,''))}
  let MK={}; function rebuildMK(){MK={}; Object.entries(marks).forEach(([k,m])=>{const L=lemOf(k); if(!MK[L]||(m.t||0)>=(MK[L].t||0))MK[L]=m})}

  function statusOf(k){const m=MK[k]||marks[k];return m&&m.s&&m.s!=='none'?m.s:null}

  function renderPicker(){
    const p=$('textPick'); p.innerHTML='';
    // Скрытые книги в список не попадают; открытый сейчас текст остаётся, пока не выбран другой.
    const list=texts.filter(t=>!isHidden(t)||(cur&&t.id===cur.id));
    list.forEach(t=>{const o=document.createElement('option');o.value=t.id;o.textContent=(answers[t.id]||t.read||t.checked?'✓ ':'')+t.title;p.appendChild(o)});
    p.hidden = list.length<2;
    if(cur) p.value=cur.id;
  }

  function render(){
    if(!cur){return}
    $('title').textContent=cur.title; {const bk=bookInfo(); if(bk.n>1){const s=document.createElement('div'); s.style.cssText='font-size:14px;font-weight:400;opacity:.65;margin-top:4px;font-family:system-ui,sans-serif'; s.textContent='Часть '+bk.i+' из '+bk.n; $('title').appendChild(s)}} updBadge();
    const gl=cur.glossary||{};
    const html=(cur.paragraphs||[]).map(par=>{
      let out='',m; TOK.lastIndex=0;
      while((m=TOK.exec(par))){
        if(m[1]){const k=m[2].trim(), g=gl[k]||{}; const st=statusOf(k);
          const grp=m[3]?` data-grp="${esc(m[3].trim())}"`:'';
          out+=`<span class="w g-${g.kind||'new'}${st?' s-'+st:''}" tabindex="0" data-k="${esc(k)}" data-g="1"${grp}>${esc(m[1])}</span>`}
        else if(m[4]){const k=keyOf(m[4]); const st=statusOf(k);
          out+=`<span class="w${st?' s-'+st:''}" tabindex="0" data-k="${esc(k)}">${esc(m[4])}</span>`}
        else out+=esc(m[5]);
      }
      return `<p>${canSpeak()?'<button class="say" type="button" aria-label="Прослушать абзац"><svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4z"/></svg></button>':''}${out}</p>`}).join('');
    $('audioBar').hidden=!canSpeak();
    $('body').innerHTML=`<article>${html}</article>`;
    applyLinks();renderStats(); if(qFor!==cur.id){qFor=cur.id; renderQs();}
    $('restBox').hidden=false; renderNext();

  }

  function bookOf(t){return /^u\d{13}$/.test(t.id)?t.id.slice(0,12):/^t\d+$/.test(t.id)?'t':t.id}
  // ---- Полка: какие книги показывать в списке (state/books.json, синхронизируется) ----
  let BOOKS={};
  function isHidden(t){const b=BOOKS[bookOf(t)];return !!(b&&b.hidden)}
  function bookList(){const m=new Map();texts.forEach(t=>{const k=bookOf(t);if(!m.has(k))m.set(k,[]);m.get(k).push(t)});
    return [...m].map(([code,arr])=>{const f=String(arr[0].title||'').trim();
      const name=code==='t'?'Короткие тексты':arr.length>1?(f.replace(/\s+\d+\.\s.*$/,'')||f):f;
      return {code,name,n:arr.length,done:arr.filter(t=>t.read||t.checked||answers[t.id]).length,hidden:isHidden(arr[0]),open:!!cur&&bookOf(cur)===code}})}
  function setHidden(codes,hidden){const t=Date.now(),patch={};codes.forEach(c=>{patch[c]={hidden,t}});
    store.enqueue('state/books.json',patch);Object.assign(BOOKS,patch);renderPicker()}
  function renderBooks(){const bs=bookList();
    $('booksList').innerHTML=bs.map(b=>`<label class="bk"><span class="bk-t"><b>${esc(b.name||'Без названия')}</b><small>${b.n>1?`прочитано ${b.done} из ${b.n}`:b.done?'прочитано':'не прочитано'}${b.open?' · открыта сейчас':''}</small></span><input type="checkbox" role="switch" class="sw-in" data-code="${esc(b.code)}"${b.hidden?'':' checked'}></label>`).join('')||'<div class="note">Пока нет книг.</div>';
    const h=bs.filter(b=>b.hidden).length;$('booksSum').textContent=bs.length?`На полке: ${bs.length-h} · скрыто: ${h}`:''}
  function booksError(e){$('booksMsg').textContent=e.message||'Не удалось сохранить.'}
  function bookInfo(){const b=bookOf(cur), arr=texts.filter(t=>bookOf(t)===b); return {arr,i:arr.findIndex(t=>t.id===cur.id)+1,n:arr.length}}
  function renderNext(){let nv=$('nextNav'); if(!nv){nv=document.createElement('div'); nv.id='nextNav'; nv.style.cssText='margin:18px 0 8px'; const rb=$('restBox'); rb.parentNode.insertBefore(nv,rb.nextSibling)}
    const bk=bookInfo(); const nx=bk.i>0&&bk.i<bk.n?bk.arr[bk.i]:null;
    if(nx){nv.innerHTML=`<button class="btn" type="button" id="nextBtn" style="width:100%;padding:14px;font-size:17px">Следующая часть →<div style="font-size:13px;opacity:.7;margin-top:3px">${esc(nx.title)}</div></button>`;
      $('nextBtn').onclick=()=>openText(nx.id).then(()=>savePos(0)).catch(()=>{})}
    else if(bk.n>1){nv.innerHTML='<div style="text-align:center;opacity:.75;padding:10px">Книга дочитана ✓</div>'}
    else nv.innerHTML=''}
  function updBadge(){if(!cur)return; $('doneBadge').textContent=cur.checked?'✓ Пройден: ответы проверены':answers[cur.id]?'✓ Прочитан: ответы сохранены, жду проверки':cur.read?'✓ Прочитан':''}
  function markRead(){if(!db||!cur||cur.read)return; const id=cur.id; cur.read=true; updBadge(); renderPicker(); db.doc('texts/'+id).update({read:true,readAt:new Date().toISOString()}).catch(()=>{$('dbStatus').textContent='Не получилось отметить текст прочитанным.'})}

  function textKeys(){
    const all=new Set(), gl=new Set();
    document.querySelectorAll('#body .w').forEach(el=>{const key=el.dataset.phrase||el.dataset.k;all.add(key); if(el.dataset.g) gl.add(key)});
    return {all,gl};
  }

  function renderStats(){
    const {all,gl}=textKeys();
    let learn=0,nw=0,unk=0,kn=0,pas=0,act=0,none=0;
    Object.entries(cur.glossary||{}).forEach(([k,g])=>{if(g.kind==='learning')learn++;else if(g.kind==='new')nw++});
    all.forEach(k=>{const s=statusOf(k); if(s==='active')act++; else if(s==='unknown')unk++; else if(s==='known')kn++; else if(s==='passive')pas++; else if(!gl.has(k))none++});
    $('stats').innerHTML=`<span>Учу: <b>${learn}</b></span><span>Новых: <b>${nw}</b></span><span>Не знаю: <b>${unk}</b></span><span>Знаю пассивно: <b>${act}</b></span><span>Вроде знаю: <b>${pas}</b></span><span>Знаю: <b>${kn}</b></span><span>Без отметки: <b>${none}</b></span>`;
    $('statsEnd').innerHTML=[['Знаю',kn,'known'],['Знаю пассивно',act,'active'],['Вроде знаю',pas,'passive'],['Не знаю',unk,'unknown'],['Без отметки',none,'none']].map(([t,n,s])=>`<span>${t}<b class="st-${s}">${n}</b></span>`).join('');
    restArmed=false; $('restBtn').textContent='Все остальные слова в тексте я знаю';
  }

  function renderQs(){
    const qs=cur.questions||[]; $('qBox').hidden=!qs.length;
    const saved=(answers[cur.id]&&answers[cur.id].answers)||[];
    $('qList').innerHTML=qs.map((q,i)=>`<div class="qitem"><span class="qkind">${esc(q.kind||'')}</span><label for="q${i}">${i+1}. ${esc(q.q)}</label><textarea id="q${i}" rows="2">${esc(saved[i]||'')}</textarea></div>`).join('');
    $('ansStatus').textContent=answers[cur.id]?'Ответы сохранены. Напиши Claude в чате «проверь ответы».':'';
  }

  // ---- Word sheet v2 (27.11.2026): bottom sheet with header, scrollable middle, fixed status grid + big Close ----
  let pickedWord='', selCtx=null, selMeans=[], selForms=[], selTxt='', decided=false, closing=false;
  function openSheet(el,opts={}){
    if(closing)return;
    currentAnchor=el;activePhrase=null;sheetRequest++;resetExtras();
    document.querySelectorAll('.w.sel').forEach(e=>e.classList.remove('sel'));
    const grpEls=el.dataset.grp?[...el.closest('p').querySelectorAll('.w')].filter(e=>e.dataset.grp===el.dataset.grp):[el];
    // opts.word — открыли отдельное слово внутри размеченной фразы: обычное окно слова, а не фразы.
    const one=opts.word||'', word=one||el.textContent; pickedWord=one;
    (one?[el]:grpEls).forEach(e=>e.classList.add('sel')); selTxt=one||grpEls.map(e=>e.textContent).join(' ');
    selKey=one?keyOf(one):el.dataset.k; let g=(cur.glossary||{})[selKey]; if(one&&g&&g.kind!=='new'&&g.kind!=='learning')g=null; prefetchWord(selKey);
    const form=word.toLowerCase().replace(/’/g,"'"); const ir=!g&&IRR[form];
    const head=g?(g.show||selKey):ir?word:((el.dataset.grp&&!one)||form===selKey?word:word+' → '+selKey);
    if(one)$('sWord').textContent=head; else headWords(head,grpEls);
    const dt=!g&&DICT&&(DICT[form]||DICT[selKey]||(ir&&DICT[ir.base]));
    $('sKind').textContent='Перевод: '+(g?(g.kind==='learning'?'слово из списка «учу сейчас»':g.kind==='phrasal'?'фразовый глагол (части могут стоять в разных местах предложения)':g.kind==='expr'?'устойчивое выражение (переводится целиком)':'новое слово из словарика текста'):dt?'из общего словаря':'перевода пока нет');
    $('sDiag').textContent=(hasVoice(form)||hasVoice(selKey))?'Голос: есть запись этого слова':'Голос: записи этого слова нет, прочитает телефон';
    selCtx=ctxOf(el); fullCtx=ctxOf(el,true)?.ctx||''; selMeans=[]; selForms=[]; decided=false;
    $('sErr').hidden=true; $('sErr').textContent=''; $('sInfo').hidden=true;
    const tr=g?g.ru:dt; const hasM=showMeans(tr); $('sTr').hidden=hasM;
    if(!hasM)$('sTr').innerHTML=tr?fmtAll(tr):'<span class="kind">Перевода пока нет. Отметь «Не знаю», и Claude добавит перевод.</span>';
    showForms(ir,form); showAdj(ir,form); updHint(); updCur();
    showDef(selKey);
    const sh=$('sheet'); sh.style.transform=''; sh.style.transition=''; $('scrim').hidden=!!opts.noScrim; sh.hidden=false; $('sMid').scrollTop=0;
    // Слово внутри фразового глагола или сохранённой фразы: рамка вокруг всей фразы.
    if(el.dataset.grp)drawFrames(grpEls,el.style.getPropertyValue('--group-color'));
    if(opts.back)backChip(opts.back);
    else if(el.dataset.grp){}
    else if(el.dataset.phrase){const parts=phraseParts(el);drawFrames(parts,el.style.getPropertyValue('--group-color'));const ch=$('phChip');ch.hidden=false;ch.innerHTML='<span>Во фразе: <b>'+esc(rangeText(parts[0],parts.at(-1)))+'</b></span><span aria-hidden="true">›</span>';ch.onclick=()=>openSavedPhrase(el);}
  }
  // Заголовок фразы: каждое слово в рамке, нажатие открывает именно это слово (26.12.2026).
  const PLACEHOLDER=new Set(['someone',"someone's",'something','somebody','your','yourself','one',"one's",'…']);
  function headWords(head,els){
    const box=$('sWord'), toks=[]; els.forEach(e=>(e.textContent.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)||[]).forEach(w=>toks.push({e,w,used:false})));
    const words=String(head).split(/\s+/).filter(Boolean);
    if(toks.length<2||words.length<2||words.length>8){box.textContent=head;return}
    const low=w=>w.toLowerCase().replace(/’/g,"'").replace(/[^a-z'-]/g,''), base=w=>{const l=low(w);return IRR[l]?IRR[l].base:keyOf(l)};
    const hit=words.map(w=>{const t=toks.find(t=>!t.used&&low(t.w)===low(w))||toks.find(t=>!t.used&&base(t.w)===base(w)); if(t)t.used=true; return t||null});
    const phrase=currentPhrase(els,head); box.textContent='';
    words.forEach((w,i)=>{if(i)box.append(' '); const t=hit[i];
      if(!t&&(PLACEHOLDER.has(low(w))||!low(w))){box.append(w);return}
      const b=document.createElement('button'), st=statusOf(keyOf(t?t.w:w)); b.type='button'; b.className='hw'+(st?' hw-'+st:''); b.textContent=w; b.setAttribute('aria-label',w+': открыть это слово'+(st?', отмечено: '+(SLBL[st]||''):''));
      b.onclick=()=>{if(dragMoved||closing)return; const at=wordIndex((t||toks[0]).e); if(!keepPicked())return; const e=wordAt(at); if(e)openSheet(e,{word:t?t.w:w,back:phrase,noScrim:$('scrim').hidden})}; box.append(b)});
  }
  function wordIndex(e){return [...document.querySelectorAll('#body .w')].indexOf(e)}
  function wordAt(i){return document.querySelectorAll('#body .w')[i]}
  // Выбранные значения/формы без отметки сохраняются как «Не знаю» — так же, как при закрытии окна.
  function keepPicked(){return !(selKey&&!decided&&(selMeans.length||selForms.length))||setMark([selKey],'unknown')!==false}
  function currentPhrase(els,head){const idx=els.map(wordIndex), ph=activePhrase&&{...activePhrase}, ctx=fullCtx, noScrim=()=>$('scrim').hidden;
    return {text:head,open(){const e=idx.map(wordAt); if(!e[0])return; if(ph)openPhrase(e,ph.text,ph.key,{noScrim:noScrim(),ctx}); else openSheet(e[0],{noScrim:noScrim()})}}}
  function backChip(b){const ch=$('phChip');ch.hidden=false;ch.innerHTML='<span>‹ Вся фраза: <b>'+esc(b.text)+'</b></span>';ch.onclick=()=>{if(dragMoved||closing)return;if(keepPicked())b.open()}}
  // Пояснение слова на английском в окне слова (отдельная настройка читалки, как на карточках).
  function showDef(key){
    const c=store&&store.cfg,mode=(c&&c.readerExpl)||'ru';if(mode==='ru'||!(c.groqKey||c.geminiKey)||!key)return;
    const box=$('defBox'),tg=$('ruToggle'),rev=sheetRequest;box.hidden=false;box.innerHTML='<div class="ai-wait">Готовлю пояснение…</div>';
    if(mode==='en'){$('sheet').classList.add('ru-collapsed');tg.hidden=false;tg.onclick=()=>{$('sheet').classList.remove('ru-collapsed');tg.hidden=true;};}
    const hl=t=>esc(t).replace(/[A-Za-z]+(?:['’][A-Za-z]+)?/g,w=>{const k=keyOf(w);return (k===key||key.split(' ').includes(w.toLowerCase()))?'<b>'+w+'</b>':w});
    ShelfTranslations.define(store,translations,key,fullCtx).then(d=>{if(rev!==sheetRequest)return;
      box.innerHTML='<div class="ai-main">'+(d.pos?'<i class="ai-pos">'+esc(d.pos)+'</i> ':'')+hl(d.definition)+'</div>'+(d.examples&&d.examples.length?'<ul>'+d.examples.map(x=>'<li>'+hl(x)+'</li>').join('')+'</ul>':'');})
    .catch(e=>{if(rev!==sheetRequest)return;box.innerHTML='<div class="ai-err">Пояснение не получилось: '+esc(e.message||'ошибка')+'</div>';$('sheet').classList.remove('ru-collapsed');tg.hidden=true;});
  }
  function curMark(){return marks[selKey]||MK[selKey]||{}}
  const SLBL={unknown:'не знаю',passive:'вроде знаю',active:'знаю пассивно',known:'знаю'};
  function updHint(){$('sHint').hidden=!(selMeans.length||selForms.length)}
  function updCur(){const s=statusOf(selKey); $('sCur').textContent='Сейчас у слова: '+(s?'«'+SLBL[s]+'»':'без отметки');
    ['bKnow:known','bAct:active','bPas:passive','bDk:unknown'].forEach(p=>{const [id,st]=p.split(':'); $(id).classList.toggle('cur',s===st); $(id).setAttribute('aria-pressed',s===st?'true':'false')})}
  const ADJB={delight:'восхищать, радовать',bore:'наскучить, надоедать',excite:'волновать, возбуждать',interest:'интересовать',tire:'утомлять',worry:'беспокоить',frighten:'пугать',scare:'пугать',amaze:'поражать',annoy:'раздражать',confuse:'сбивать с толку',disappoint:'разочаровывать',embarrass:'смущать',relax:'расслаблять',surprise:'удивлять',please:'радовать',amuse:'забавлять, смешить',shock:'шокировать',terrify:'ужасать',exhaust:'изматывать',depress:'угнетать',satisfy:'удовлетворять',puzzle:'озадачивать',thrill:'приводить в восторг',stress:'напрягать'};
  function baseTr(b){if(ADJB[b])return ADJB[b]; const v=DICT&&DICT[b]; if(!v)return ''; const p=splitTop(v).map(s=>s.trim()).find(s=>/^гл\./.test(s))||''; return p.replace(/^гл\.\s*/,'').replace(/\s*\([^()]*\)/g,'').replace(/^\d\)\s*/,'').split(/\s\d\)\s/)[0]}
  function ctxOf(el,full=false){try{const p=el.closest('p'); if(!p)return null; const tw=document.createTreeWalker(p,NodeFilter.SHOW_TEXT); let n,s='',pos=-1;
    while((n=tw.nextNode())){if(n.parentElement&&n.parentElement.closest('.say'))continue; if(pos<0&&el.contains(n))pos=s.length; s+=n.nodeValue}
    if(pos<0)return null; let a=pos,b=pos; while(a>0&&!/[.!?]/.test(s[a-1]))a--; while(b<s.length&&!/[.!?]/.test(s[b]))b++; b=Math.min(s.length,b+1); while(b<s.length&&/["'”’)]/.test(s[b]))b++;
    let c=s.slice(a,b).replace(/\s+/g,' ').trim(); if(!full&&c.length>300)c=s.slice(Math.max(0,pos-150),pos+150).replace(/\s+/g,' ').trim();
    return {ctx:c,para:[...document.querySelectorAll('#body p')].indexOf(p)}}catch(e){return null}}
  function splitTop(t){const out=[]; let d=0,cur=''; for(const ch of String(t)){if(ch==='(')d++; if(ch===')'&&d>0)d--; if(ch===';'&&d===0){out.push(cur);cur=''}else cur+=ch} out.push(cur); return out}
  function meansOf(t){if(!t)return[]; const out=[]; let ps='';
    splitTop(t).forEach(part=>{part=part.trim(); if(!part)return; const m=part.match(/^(сущ\.|гл\.|прил\.|нареч\.|предл\.|мест\.|союз|межд\.|числ\.)\s*/); if(m){ps=m[1]; part=part.slice(m[0].length)}
      part.split(/\s*\b\d\)\s*/).map(x=>x.trim()).filter(Boolean).forEach(x=>out.push((ps?ps+' ':'')+x))});
    return out.length>1?out:[]}
  function showAdj(ir,form){const box=$('sAdj'); box.innerHTML=''; box.hidden=true;
    if(ir||!ADJ.has(form)||!/(ed|ing)$/.test(form))return;
    const ed=/ed$/.test(form), stem=ed?form.slice(0,-2):form.replace(/ing$/,'');
    const cands=ed?[form.slice(0,-1),stem,form.replace(/ied$/,'y'),stem.replace(/(.)\1$/,'$1')]:[stem,stem+'e',stem.replace(/(.)\1$/,'$1')];
    const base=cands.find(c=>c&&c!==form&&ADJB[c])||cands.find(c=>c&&c!==form&&(DICT&&DICT[c]||BASES.has(c)))||null; const pair=ed?(base?base.replace(/e$/,'')+'ing':''):(base?(base.replace(/e$/,'')+'ed').replace(/([^aeiou])yed$/,'$1ied'):''); const PAIR={scared:'scary'}; const pr=PAIR[form]||pair;
    const pairOk=pr&&(ADJ.has(pr)||(DICT&&DICT[pr]));
    const full=`<b>Прилагательное</b>${base?` — от глагола <b>to ${esc(base)}</b>${baseTr(base)?' ('+esc(baseTr(base))+')':''}`:''}.<br>${ed?`На <b>-ed</b>: что человек <b>чувствует</b> (I'm ${esc(form)}).`:`На <b>-ing</b>: что <b>вызывает</b> это чувство (it's ${esc(form)}).`}${pairOk?`<br>Пара: <b>${esc(pr)}</b> — ${ed?'что вызывает это чувство':'что человек чувствует'}.`:''}`;
    box.hidden=false;
    box.innerHTML=`<button type="button" class="adjline" id="adjT" aria-expanded="false"><span><b>${esc(form)}</b>${pairOk?' ↔ <b>'+esc(pr)+'</b>':''} · в чём разница?</span><span aria-hidden="true" id="adjA">▸</span></button><div class="adjbox" id="adjB" hidden>${full}</div>`;
    $('adjT').onclick=()=>{const o=$('adjB').hidden; $('adjB').hidden=!o; $('adjT').setAttribute('aria-expanded',o?'true':'false'); $('adjA').textContent=o?'▾':'▸'}}
  function showForms(ir,form){const box=$('sForms'); box.innerHTML=''; box.hidden=true; if(!ir)return;
    const parts=String(ir.parts).split(/\s*[–-]\s*/).filter(Boolean); const pf=curMark().fs||{};
    if(parts.length===3&&new Set(parts.map(p=>p.toLowerCase())).size===1){box.hidden=false;box.innerHTML='<div class="same-forms">'+parts.map(esc).join(' · ')+'<small>все три формы одинаковые</small></div>';return}
    box.hidden=false;
    box.innerHTML=parts.map((p,i)=>`${i?'<span class="dot" aria-hidden="true">·</span>':''}<button type="button" class="frm${p.toLowerCase()===form?' open':''}" data-i="${i}" aria-pressed="false" aria-label="${esc(p)}${p.toLowerCase()===form?' (из текста)':''}${pf[p]?', отмечено: '+(SLBL[pf[p]]||''):''}">${pf[p]?`<span class="sd bg-${esc(pf[p])}" aria-hidden="true"></span>`:''}${esc(p)}</button>`).join('');
    box.querySelectorAll('.frm').forEach(b=>b.onclick=()=>{const p=parts[+b.dataset.i]; const j=selForms.indexOf(p); if(j<0)selForms.push(p); else selForms.splice(j,1); const on=j<0; b.classList.toggle('on',on); b.setAttribute('aria-pressed',on?'true':'false'); updHint()})}
  const PCOL={'сущ.':'#6aa9ff','гл.':'#5fcf8f','прил.':'#f0a75a','нареч.':'#5fd0d0','предл.':'#c79bff','мест.':'#c79bff','союз':'#c79bff','межд.':'#c79bff','числ.':'#c79bff'};
  const POSRE=/^(сущ\.|гл\.|прил\.|нареч\.|предл\.|мест\.|союз|межд\.|числ\.)\s*/;
  // split one meaning into: part-of-speech badge, translation html, examples (English in brackets)
  function partsOf(x){x=String(x); let pos=''; const m=x.match(POSRE); if(m){pos=m[1]; x=x.slice(m[0].length)}
    const ex=[]; const h=esc(x).replace(/\s*\(([^()]*)\)/g,(all,inn)=>{if(/[A-Za-z]/.test(inn)&&!/^[a-z\/]+ – [a-z\/]+ – [a-z\/]+$/i.test(inn)){ex.push(inn);return ''} return ` <span class="nt">(${inn})</span>`});
    return {pos,h,ex}}
  function badge(pos){return pos?`<span class="pos" style="color:${PCOL[pos]||'#aaa'}">${pos.replace('.','')}</span>`:''}
  function fmtMean(x){const p=partsOf(x); return (p.pos?badge(p.pos)+' ':'')+p.h+p.ex.map(e=>`<div class="ex">${e}</div>`).join('')}
  function fmtAll(t){return splitTop(t).map(s=>s.trim()).filter(Boolean).map(s=>`<div style="padding:3px 0">${fmtMean(s)}</div>`).join('')}
  function showMeans(t){const box=$('sMeans'); const ms=meansOf(t); if(!ms.length){box.innerHTML='';box.hidden=true;return false} box.hidden=false;
    const pm=curMark().ms||{};
    box.innerHTML=ms.map((x,i)=>{const p=partsOf(x); return `<button type="button" class="mean" data-i="${i}" aria-pressed="false">${badge(p.pos)}<span class="mt"><span class="tx">${p.h}</span>${pm[x]?`<span class="mst st-${esc(pm[x])}">${SLBL[pm[x]]||''}</span>`:''}${p.ex.map(e=>`<div class="ex">${e}</div>`).join('')}</span><span class="chk" aria-hidden="true">✓</span></button>`}).join('');
    box.querySelectorAll('.mean').forEach(b=>b.onclick=()=>{if(dragMoved)return; const x=ms[+b.dataset.i]; const j=selMeans.indexOf(x); if(j<0)selMeans.push(x); else selMeans.splice(j,1); const on=j<0; b.classList.toggle('on',on); b.setAttribute('aria-pressed',on?'true':'false'); updHint()}); return true}
  // one shared close: saves "unknown" only if something is selected and no status/reset was chosen
  function closeSheet(){ if(failedMark&&setMark(failedMark.keys,failedMark.s,failedMark.payload)===false){closing=false;$('sheet').style.transform='';$('sheet').style.transition='';return false} if(selKey&&!decided&&(selMeans.length||selForms.length)&&!$('sheet').hidden){if(setMark([selKey],'unknown')===false){closing=false;$('sheet').style.transform='';$('sheet').style.transition='';return false}}
    sheetRequest++;activePhrase=null;currentAnchor=null;resetExtras();clearFrames();if(fromSelection){fromSelection=false;try{getSelection().removeAllRanges()}catch(_){}}
    const sh=$('sheet'); sh.hidden=true; sh.style.transform=''; sh.style.transition=''; $('scrim').hidden=true; $('sInfo').hidden=true;
    document.querySelectorAll('.w.sel').forEach(e=>e.classList.remove('sel')); selKey=null; selMeans=[]; selForms=[]; decided=false; closing=false }
  function animClose(){if(closing||$('sheet').hidden)return; const sh=$('sheet'); closing=true;
    sh.style.transition='transform .18s ease-in'; sh.style.transform='translateY(100%)'; setTimeout(closeSheet,190)}
  // swipe down on the handle / header
  let drag=null, dragMoved=false;
  (function(){const top=$('sTop'), sh=$('sheet');
    function y(e){return e.touches?e.touches[0].clientY:e.clientY}
    function start(e){if(closing)return; if(e.touches&&e.touches.length>1)return; drag={y0:y(e),y:y(e),t:Date.now(),v:0,on:false}; dragMoved=false}
    function move(e){if(!drag)return; const cy=y(e), dy=cy-drag.y0, now=Date.now();
      if(!drag.on){if(dy>10){drag.on=true; sh.style.transition='none'} else if(dy<-10){drag=null; return} else return}
      if(e.cancelable)e.preventDefault(); dragMoved=true; drag.v=(cy-drag.y)/Math.max(1,now-drag.t); drag.y=cy; drag.t=now; sh.style.transform='translateY('+Math.max(0,dy)+'px)'}
    function end(){if(!drag)return; const d=drag; drag=null; if(!d.on)return; const dy=d.y-d.y0;
      if(dy>90||(dy>40&&d.v>0.5)){animClose()} else {sh.style.transition='transform .18s ease-out'; sh.style.transform=''}
      setTimeout(()=>{dragMoved=false},50)}
    if('ontouchstart' in window){top.addEventListener('touchstart',start,{passive:true}); top.addEventListener('touchmove',move,{passive:false}); top.addEventListener('touchend',end); top.addEventListener('touchcancel',end)}
    else {top.addEventListener('pointerdown',e=>{if(e.button)return; start(e); try{top.setPointerCapture(e.pointerId)}catch(_){}}); top.addEventListener('pointermove',move); top.addEventListener('pointerup',end); top.addEventListener('pointercancel',end)}
    top.addEventListener('click',e=>{if(dragMoved){e.preventDefault();e.stopPropagation()}},true);
    // tap on the dimmed reader: only closes (never opens the word under the finger)
    const sc=$('scrim'); sc.addEventListener('click',e=>{e.preventDefault(); e.stopPropagation(); animClose()});
    sc.addEventListener('touchmove',e=>{if(e.cancelable)e.preventDefault()},{passive:false});
    sc.addEventListener('wheel',e=>e.preventDefault(),{passive:false});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!sh.hidden){if(!$('sInfo').hidden)$('sInfo').hidden=true; else animClose()}});
  })();

  function queueWrite(words){store.enqueue('marks.json',{words})}
  function setMark(keys,s,retryPayload=null){
    const now=Math.max(Date.now(),...keys.map(k=>(marks[k]?.t||0)+1)), w=retryPayload||{};
    if(!retryPayload)keys.forEach(k=>{w[k]={s,t:now,text:cur.id}; if(keys.length===1&&k===selKey&&s!=='none'){if(activePhrase)w[k].kind='phrase';if(selCtx){w[k].ctx=selCtx.ctx; w[k].para=selCtx.para} const pv=marks[k]||MK[k]; const pms=Object.assign({},(pv&&pv.ms)||{}); if(selMeans.length){w[k].m=selMeans.join(' | '); selMeans.forEach(x=>{pms[x]=s})} if(Object.keys(pms).length)w[k].ms=pms; 
      const pfs=Object.assign({},(pv&&pv.fs)||{}); if(selForms.length){w[k].f=selForms.join(' | '); selForms.forEach(x=>{pfs[x]=s})} if(Object.keys(pfs).length)w[k].fs=pfs; }});
    try{queueWrite(w)}catch(e){failedMark=keys.length===1&&keys[0]===selKey?{keys:[...keys],s,payload:w}:null;report(e);return false}
    failedMark=null;selMeans=[];selForms=[];Object.assign(marks,w);rebuildMK();render();return true;
  }

  $('body').addEventListener('click',e=>{
    const b=e.target.closest('.say'); if(b){const i=[...document.querySelectorAll('#body p')].indexOf(b.closest('p')); say1(i); return}
    const el=e.target.closest('.w'); if(el){const s=getSelection&&getSelection(); if(s&&!s.isCollapsed&&$('body').contains(s.anchorNode))return; if(!$('sheet').hidden){fromSelection=false;if(closeSheet()===false)return;} openSheet(el)}});
  $('playAll').onclick=sayAll;
  $('stopAll').onclick=stopSpeak;
  $('rateBtn').onclick=()=>{rate=rate===1?0.8:1; try{AU.playbackRate=rate}catch(e){} $('rateBtn').textContent='Скорость: '+(rate===1?'обычная':'медленная')};
  $('bSay').onclick=()=>{if(dragMoved||!selKey)return; const s=document.querySelectorAll('.w.sel'); const txt=pickedWord&&!activePhrase?pickedWord:s.length?[...s].map(e=>e.textContent).join(' '):selTxt; $('sErr').hidden=true; if(!sayWord(selKey,txt)){if(!tts&&!hasWS){$('sErr').textContent='Озвучка недоступна на этом устройстве.'; $('sErr').hidden=false} else speakLines([txt])}};
  $('body').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.classList.contains('w')){e.preventDefault();openSheet(e.target)}});
  function pick(s){if(!selKey||closing)return; decided=true; if(setMark([selKey],s))closeSheet()}
  $('bKnow').onclick=()=>pick('known');
  $('bDk').onclick=()=>pick('unknown');
  $('bAct').onclick=()=>pick('active');
  $('bPas').onclick=()=>pick('passive');
  // reset = "no mark": drop the current selection first, so closing never writes "unknown" over it
  $('bReset').onclick=()=>{if(!selKey||closing)return; decided=true; if(setMark([selKey],'none'))closeSheet()};
  $('bClose').onclick=()=>animClose();
  $('bInfo').onclick=()=>{if(dragMoved)return; updCur(); $('sInfo').hidden=false};
  $('bInfoX').onclick=()=>{$('sInfo').hidden=true};
  $('bInfoBack').onclick=()=>{$('sInfo').hidden=true};
  $('textPick').onchange=e=>openText(e.target.value).then(()=>savePos(0)).catch(()=>{});
  $('restBtn').onclick=()=>{
    const {all,gl}=textKeys(); const rest=[...all].filter(k=>!gl.has(k)&&!statusOf(k));
    if(!rest.length){$('restBtn').textContent='Все слова уже отмечены'; markRead(); return}
    if(!restArmed){restArmed=true;$('restBtn').textContent=`Да, отметить ${rest.length} слов как «знаю»`;return}
    if(setMark(rest,'known'))markRead();
  };
  let switchTo=null;
  $('addText').onclick=async()=>{
    if(!db)return; const body=$('newBody').value.trim(); if(!body){$('addStatus').textContent='Вставь текст.';return}
    const id='u'+Date.now(); const paras=body.replace(/[{}]/g,'').split(/\n\s*\n|\r?\n/).map(s=>s.trim()).filter(Boolean);
    $('addStatus').textContent='Сохраняю…';
    try{switchTo=id; await db.doc('texts/'+id).set({title:$('newTitle').value.trim()||'Мой текст',order:Date.now(),own:true,paragraphs:paras,glossary:{},questions:[]});
      $('newBody').value='';$('newTitle').value='';$('addStatus').textContent='Добавлено. Напиши Claude, если нужны перевод слов и вопросы.';window.scrollTo(0,0)}
    catch(e){switchTo=null;$('addStatus').textContent='Не получилось сохранить. Попробуй ещё раз.'}
  };
  $('saveAns').onclick=async()=>{
    if(!db||!cur)return;
    const arr=(cur.questions||[]).map((_,i)=>$('q'+i).value.trim());
    $('ansStatus').textContent='Сохраняю…';
    try{await db.doc('answers/'+cur.id).set({answers:arr,savedAt:new Date().toISOString(),text:cur.title});
      answers[cur.id]={answers:arr}; updBadge(); renderPicker(); $('ansStatus').textContent='Ответы сохранены. Напиши Claude в чате «проверь ответы».'}
    catch(e){$('ansStatus').textContent='Не получилось сохранить. Попробуй ещё раз.'}
  };

  $('expBtn').onclick=async()=>{
    try{
      if(!store||!texts.length)throw new Error('Сначала подключи репозиторий с данными.');
      $('expStatus').textContent='Загружаю полные тексты для экспорта…';
      const full=[],allAnswers={};
      for(const t of texts){full.push({...t,...await store.read('texts/'+t.id+'.json')});const a=await store.read('answers/'+t.id+'.json',true);if(a)allAnswers[t.id]=a;}
      const data={exportedAt:new Date().toISOString(),app:'English Shelf',version:1,texts:full,marks:{words:marks},answers:allAnswers,pos:POS||null};
      const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='english-shelf-export-'+new Date().toISOString().slice(0,10)+'.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);$('expStatus').textContent='Файл экспорта подготовлен.';
    }catch(e){$('expStatus').textContent=e.message||'Не удалось подготовить экспорт.';}
  };

  // remember where she stopped: text + paragraph (DB doc state/pos, plus localStorage as backup)
  let POS=null, restored=false, posTimer=null;
  function lsGet(){try{return JSON.parse(localStorage.getItem('englishShelf.pos:'+store.key)||'null')}catch(e){return null}}
  function lsSet(v){try{localStorage.setItem('englishShelf.pos:'+store.key,JSON.stringify(v))}catch(e){}}
  function topPara(){const ps=document.querySelectorAll('#body article > p'); for(let i=0;i<ps.length;i++){if(ps[i].getBoundingClientRect().bottom>60)return i} return 0}
  function savePos(i){if(!cur)return; const v={text:cur.id,para:(i==null?topPara():i),t:Date.now()}; POS=v; lsSet(v);
    if(db){try{db.doc('state/pos').set(v).catch(report)}catch(e){report(e)}}}
  window.addEventListener('scroll',()=>{if(!restored)return; clearTimeout(posTimer); posTimer=setTimeout(()=>savePos(),1200)},{passive:true});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&restored)savePos();if(document.hidden&&store)store.flush()});
  function goPara(i){const ps=document.querySelectorAll('#body article > p'); const p=ps[Math.min(i||0,ps.length-1)]; if(p&&i>0)window.scrollTo(0,p.getBoundingClientRect().top+window.scrollY-70); else window.scrollTo(0,0)}
  function readPosOnce(){return new Promise(res=>{let done=false; const fin=v=>{if(!done){done=true;res(v)}}; setTimeout(()=>fin(null),4000);
    try{const ref=db.doc('state/pos'); if(ref.get){ref.get().then(s=>fin(s&&s.exists?s.data():null)).catch(()=>fin(null))}
      else{let un=null; un=ref.onSnapshot(s=>{fin(s&&s.exists?s.data():null); try{un&&un()}catch(e){}},()=>fin(null))}}catch(e){fin(null)}})}

  // Расширения: фразы и перевод. Токенизатор и окно выше сохранены из исходника.
  function colour(key){let n=0;for(const c of key)n=(n*31+c.charCodeAt(0))>>>0;return 'hsl('+(n%360)+' 65% 72%)'}
  function normalizePhrase(t){return t.toLowerCase().replace(/’/g,"'").replace(/\s+/g,' ').trim()}
  function rangeText(first,last){const r=document.createRange();r.setStartBefore(first);r.setEndAfter(last);return r.toString().replace(/\s+/g,' ').trim()}
  function applyLinks(){
    document.querySelectorAll('#body p').forEach((p,pi)=>{
      const words=[...p.querySelectorAll('.w')];
      words.filter(w=>w.dataset.grp).forEach(w=>{w.classList.add('linked');w.style.setProperty('--group-color',colour(w.dataset.k+'|'+w.dataset.grp));});
      Object.entries(marks).filter(([k,m])=>m.kind==='phrase'&&m.s!=='none').sort((a,b)=>b[0].length-a[0].length).forEach(([key,m])=>{
        const count=(key.match(/[A-Za-z]+(?:['’][A-Za-z]+)?/g)||[]).length;if(!count)return;
        for(let i=0;i+count<=words.length;i++){
          const part=words.slice(i,i+count);if(part.some(w=>w.dataset.phrase))continue;
          if(normalizePhrase(rangeText(part[0],part.at(-1)))!==key)continue;
          part.forEach(w=>{w.dataset.phrase=key;w.dataset.phraseGroup=pi+':'+i;w.classList.add('linked');w.style.setProperty('--group-color',colour(key));['known','active','passive','unknown'].forEach(s=>w.classList.remove('s-'+s));if(m.s&&m.s!=='none')w.classList.add('s-'+m.s)});
        }
      });
    });
  }
  function phraseParts(el){return [...el.closest('p').querySelectorAll('.w')].filter(w=>w.dataset.phraseGroup===el.dataset.phraseGroup)}
  function openSavedPhrase(el){const chosen=phraseParts(el);openPhrase(chosen,rangeText(chosen[0],chosen.at(-1)),el.dataset.phrase);}
  function resetExtras(){const db=$('defBox');db.hidden=true;db.innerHTML='';$('ruToggle').hidden=true;$('sheet').classList.remove('ru-collapsed');const b=$('aiBox');b.hidden=true;b.innerHTML='';$('phChip').hidden=true;$('phChip').onclick=null;$('sheet').classList.remove('nomark');}
  // Рамки: по одной на каждый непрерывный кусок фразы, по строкам (getClientRects).
  function clearFrames(){document.querySelectorAll('.phframe').forEach(f=>f.remove());document.querySelectorAll('.w.inph').forEach(w=>w.classList.remove('inph'))}
  function drawFrames(parts,color){
    clearFrames(); if(!parts||parts.length<2)return;
    parts.forEach(w=>w.classList.add('inph'));
    const runs=[];let run=[];
    parts.forEach(w=>{const all=[...w.closest('p').querySelectorAll('.w')];const prev=run.at(-1);
      if(prev&&prev.closest('p')===w.closest('p')&&all.indexOf(w)===all.indexOf(prev)+1)run.push(w);else{if(run.length)runs.push(run);run=[w]}});
    if(run.length)runs.push(run);
    runs.forEach(r=>{try{const rg=document.createRange();rg.setStartBefore(r[0]);rg.setEndAfter(r.at(-1));
      const lines=[];[...rg.getClientRects()].forEach(x=>{if(x.width<1)return;const l=lines.find(o=>Math.abs(o.top-x.top)<6);if(l){l.left=Math.min(l.left,x.left);l.right=Math.max(l.right,x.right);l.bottom=Math.max(l.bottom,x.bottom)}else lines.push({top:x.top,left:x.left,right:x.right,bottom:x.bottom})});
      lines.forEach(l=>{const f=document.createElement('div');f.className='phframe';if(color)f.style.setProperty('--group-color',color);
        f.style.left=(l.left+window.scrollX-4)+'px';f.style.top=(l.top+window.scrollY-3)+'px';f.style.width=(l.right-l.left+8)+'px';f.style.height=(l.bottom-l.top+6)+'px';document.body.appendChild(f)})}catch(_){}});
  }
  window.addEventListener('resize',()=>{if(!$('sheet').hidden&&currentAnchor){const el=currentAnchor;if(el.dataset.grp)drawFrames([...el.closest('p').querySelectorAll('.w')].filter(e=>e.dataset.grp===el.dataset.grp),el.style.getPropertyValue('--group-color'));else if(el.dataset.phrase&&!activePhrase)drawFrames(phraseParts(el),el.style.getPropertyValue('--group-color'));}});
  function openPhrase(chosen,text,key,opts={}){
    if(closing)return;
    document.querySelectorAll('.w.sel').forEach(w=>w.classList.remove('sel'));if(!opts.noScrim)chosen.forEach(w=>w.classList.add('sel'));
    currentAnchor=chosen[0];selKey=key;selTxt=text;activePhrase={key,text};selCtx=ctxOf(chosen[0]);fullCtx=opts.ctx||ctxOf(chosen[0],true)?.ctx||'';selMeans=[];selForms=[];decided=false;sheetRequest++;resetExtras();clearFrames();
    pickedWord='';if(text.length>140||chosen.length>6)$('sWord').textContent=text.length>140?text.slice(0,137)+'…':text;else headWords(text,chosen);$('sForms').hidden=true;$('sAdj').hidden=true;$('sMeans').hidden=true;$('sTr').hidden=true;$('sInfo').hidden=true;$('sErr').hidden=true;
    $('sKind').textContent='Фраза: перевод с учётом контекста';$('sDiag').textContent=hasVoice(key)?'Голос: есть запись':'Голос: прочитает телефон';updCur();updHint();
    // Длинный кусок (больше 6 слов) — это не «фраза для словарика»: только перевод, без отметок.
    $('sheet').classList.toggle('nomark',chosen.length>6);
    $('sheet').style.transform='';$('sheet').style.transition='';$('sheet').hidden=false;$('scrim').hidden=!!opts.noScrim;$('sMid').scrollTop=0;
    if(opts.noScrim)drawFrames(chosen);
    requestTranslation(selTxt,fullCtx);
  }
  // Текст абзаца без кнопок озвучки + позиция слова в нём.
  function paraText(p){const tw=document.createTreeWalker(p,NodeFilter.SHOW_TEXT);let n,s='';const pos=new Map();
    while((n=tw.nextNode())){if(n.parentElement&&n.parentElement.closest('.say'))continue;const w=n.parentElement&&n.parentElement.closest('.w');if(w&&!pos.has(w))pos.set(w,s.length);s+=n.nodeValue}return {s,pos}}
  // Предложение(я), в которых лежит выделение: от начала предложения первого слова до конца предложения последнего.
  function sentenceSpan(first,last){
    const ps=[...document.querySelectorAll('#body p')],a=ps.indexOf(first.closest('p')),b=ps.indexOf(last.closest('p'));const out=[];
    for(let i=a;i<=b;i++){const {s,pos}=paraText(ps[i]);let x=i===a?pos.get(first):0,y=i===b?pos.get(last)+last.textContent.length:s.length;
      if(x==null)x=0;if(y==null)y=s.length;while(x>0&&!/[.!?]/.test(s[x-1]))x--;while(y<s.length&&!/[.!?]/.test(s[y-1]||''))y++;while(y<s.length&&/["'”’)]/.test(s[y]))y++;
      out.push(s.slice(x,y))}
    let c=out.join(' ').replace(/\s+/g,' ').trim();if(c.length>900)c=c.slice(0,900);return c}
  // Обычное выделение текста → перевод. Долгое нажатие не открывает слово (на iOS оно не даёт click).
  let selTimer=null,touching=false,lastSel='',fromSelection=false;
  document.addEventListener('touchstart',()=>{touching=true},{passive:true,capture:true});
  document.addEventListener('touchend',()=>{touching=false;if(selTimer){clearTimeout(selTimer);selTimer=setTimeout(handleSelection,250)}},{passive:true,capture:true});
  document.addEventListener('touchcancel',()=>{touching=false},{passive:true,capture:true});
  document.addEventListener('selectionchange',()=>{clearTimeout(selTimer);selTimer=setTimeout(handleSelection,550)});
  function hasSel(){try{const s=getSelection();return !!(s&&!s.isCollapsed&&$('body').contains(s.anchorNode))}catch(_){return false}}
  function selectedWords(){const s=getSelection();if(!s||s.isCollapsed||!s.rangeCount)return null;const r=s.getRangeAt(0),art=$('body').querySelector('article');
    if(!art||!art.contains(r.commonAncestorContainer))return null;const ws=[...art.querySelectorAll('.w')].filter(w=>{try{return r.intersectsNode(w)}catch(_){return false}});
    if(!ws.length||!r.toString().trim())return null;
    return ws}
  function handleSelection(){
    selTimer=null;if(touching){selTimer=setTimeout(handleSelection,400);return}
    if(!store||closing)return;const ws=selectedWords();if(!ws)return;
    const text=rangeText(ws[0],ws.at(-1)),ctx=sentenceSpan(ws[0],ws.at(-1)),sig=text+'|'+ctx;
    if(sig===lastSel&&!$('sheet').hidden)return;lastSel=sig;
    if(!$('sheet').hidden){fromSelection=false;if(closeSheet()===false)return;}
    fromSelection=true;
    if(ws.length===1){openSheet(ws[0],{noScrim:true});fromSelection=true;requestTranslation(ws[0].textContent,ctx,'В этом предложении');}
    else openPhrase(ws,text,normalizePhrase(text),{noScrim:true,ctx});
  }
  function aiRender(r,label){
    const box=$('aiBox');box.hidden=false;
    const same=normalizePhrase(r.input)===normalizePhrase(r.ctx);
    box.innerHTML=(label?'<div class="ai-lbl">'+esc(label)+'</div>':'')+'<div class="ai-main">'+esc(r.fragment_translation)+'</div>'+
      (r.expression?'<div class="ai-expr">Выражение: <b>'+esc(r.expression.text)+'</b>'+(r.expression.meaning?' — '+esc(r.expression.meaning):'')+'</div>':'')+
      (r.notes&&r.notes.length?'<ul>'+r.notes.map(n=>'<li>'+esc(n)+'</li>').join('')+'</ul>':'')+
      (!same&&r.sentence_translation?'<div class="ai-sent"><span>Всё предложение</span>'+esc(r.sentence_translation)+'</div>':'');
  }
  async function requestTranslation(input,context,label){
    if(!store||!cur)return;const revision=sheetRequest,id=cur.id,box=$('aiBox');
    if(!input||!context){box.hidden=false;box.innerHTML='<div class="ai-err">Не удалось определить предложение.</div>';return;}
    box.hidden=false;box.innerHTML='<div class="ai-wait">Перевожу…</div>';
    try{const r=await ShelfTranslations.translate(store,translations,'sel',id,input,context);if(revision!==sheetRequest)return;aiRender(r,label);}
    catch(e){if(revision!==sheetRequest)return;box.innerHTML='<div class="ai-err">'+esc(e.message||'Не удалось перевести.')+'</div>'+(e.detail?'<div class="ai-det">'+esc(e.detail)+'</div>':'')+'<button type="button" class="ai-retry" id="aiRetry">Повторить</button>';
      $('aiRetry').onclick=()=>{if(revision===sheetRequest)requestTranslation(input,context,label)};}
  }

  // Настройки — единственное место ввода ключей.
  const dialog=$('settingsDialog'),form=$('settingsForm');
  function showSettings(){closeMenu();const c=ShelfStorage.config();Object.keys(ShelfStorage.defaults).forEach(k=>{const el=form.elements.namedItem(k);if(el)el.value=c[k]});if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');}
  function formConfig(){const cur0=ShelfStorage.config(),c={};Object.keys(ShelfStorage.defaults).forEach(k=>{const el=form.elements.namedItem(k);c[k]=el?el.value.trim():cur0[k]});return c;}
  // ---- Верхняя полоса: меню ☰ и скрытие меток ----
  const menu=$('menuPanel');
  function closeMenu(){menu.hidden=true;$('menuOpen').setAttribute('aria-expanded','false')}
  $('menuOpen').onclick=e=>{e.stopPropagation();const open=menu.hidden;menu.hidden=!open;$('menuOpen').setAttribute('aria-expanded',String(open));if(open){$('mMarks').checked=!document.body.classList.contains('nomarks');$('mExpl').value=ShelfStorage.config().readerExpl||'ru';}};
  document.addEventListener('click',e=>{if(!menu.hidden&&!e.target.closest('#menuPanel,#menuOpen'))closeMenu()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden)closeMenu()});
  function setMarks(show){document.body.classList.toggle('nomarks',!show);$('marksToggle').setAttribute('aria-pressed',String(!show));$('marksToggle').setAttribute('aria-label',show?'Скрыть метки в тексте':'Показать метки в тексте');$('mMarks').checked=show;try{localStorage.setItem('englishShelf.hideMarks',show?'0':'1')}catch(_){}}
  try{setMarks(localStorage.getItem('englishShelf.hideMarks')!=='1')}catch(_){setMarks(true)}
  $('marksToggle').onclick=()=>setMarks(document.body.classList.contains('nomarks'));
  $('mMarks').onchange=e=>setMarks(e.target.checked);
  $('mExpl').onchange=e=>{try{const c=ShelfStorage.config();c.readerExpl=e.target.value;localStorage.setItem(ShelfStorage.CONFIG,JSON.stringify(c));if(store&&store.cfg)store.cfg.readerExpl=e.target.value;}catch(_){}};
  const bdlg=$('booksDialog');
  $('booksOpen').onclick=()=>{closeMenu();if(!store||!texts.length){$('dbStatus').textContent='Список книг появится, когда загрузится библиотека.';return}$('booksMsg').textContent='';renderBooks();if(bdlg.showModal)bdlg.showModal();else bdlg.setAttribute('open','')};
  $('booksClose').onclick=()=>bdlg.close?bdlg.close():bdlg.removeAttribute('open');
  $('booksList').onchange=e=>{const el=e.target.closest('input[data-code]');if(!el)return;$('booksMsg').textContent='';try{setHidden([el.dataset.code],!el.checked)}catch(err){booksError(err)}
    const code=el.dataset.code;renderBooks();[...$('booksList').querySelectorAll('input')].find(i=>i.dataset.code===code)?.focus({preventScroll:true})};
  $('booksDone').onclick=()=>{const c=bookList().filter(b=>b.done===b.n&&!b.hidden&&!b.open).map(b=>b.code);if(!c.length){$('booksMsg').textContent='Полностью прочитанных книг на полке нет.';return}
    try{setHidden(c,true);$('booksMsg').textContent='Скрыто прочитанных: '+c.length+'.'}catch(err){booksError(err)}renderBooks()};
  $('booksAll').onclick=()=>{const c=bookList().filter(b=>b.hidden).map(b=>b.code);$('booksMsg').textContent='';if(c.length)try{setHidden(c,false)}catch(err){booksError(err)}renderBooks()};
  function validate(c){if(!/^[A-Za-z0-9-]+$/.test(c.owner)||!/^[A-Za-z0-9_.-]+$/.test(c.repo)||!c.branch||!c.token)throw new Error('Укажи пользователя, репозиторий, ветку и токен GitHub.');if(!/^[A-Za-z0-9_.-]+$/.test(c.model))throw new Error('Проверь имя модели Gemini.');if(c.groqModel&&!/^[A-Za-z0-9_.\/-]+$/.test(c.groqModel))throw new Error('Проверь имя модели Groq.');}
  $('settingsOpen').onclick=showSettings;$('settingsClose').onclick=()=>dialog.close?dialog.close():dialog.removeAttribute('open');
  form.onsubmit=e=>{e.preventDefault();try{const c=formConfig();validate(c);localStorage.setItem(ShelfStorage.CONFIG,JSON.stringify(c));store?.stop();location.reload();}catch(e){$('settingsStatus').textContent=e.message||'Не удалось сохранить настройки.';}};
  $('forgetKeys').onclick=()=>{try{localStorage.removeItem(ShelfStorage.CONFIG);store?.stop();form.elements.namedItem('token').value='';form.elements.namedItem('geminiKey').value='';location.reload();}catch(e){$('settingsStatus').textContent='Не удалось забыть ключи.';}};
  $('testConnection').onclick=async()=>{
    $('settingsStatus').textContent='Проверяю…';let test=null;
    try{
      const c=formConfig();validate(c);test=new ShelfStorage.Store(c,{delay:3600000});test.stop();
      const repo=await test.request(test.url());
      if(!repo.private)throw new Error('Репозиторий данных должен быть приватным. Проверь его видимость в GitHub.');
      const index=await test.read('texts/index.json');if(!Array.isArray(index))throw new Error('В texts/index.json должен быть список.');
      let msg='GitHub: подключено, репозиторий приватный. ';
      if(c.groqKey){try{const used=await ShelfTranslations.ping(test,'groq');msg+='\nGroq: работает (модель '+used+').';}catch(g){msg+='\nGroq: '+(g.message||'ошибка')+(g.detail?'\n'+g.detail:'');}}
      if(c.geminiKey){try{const used=await ShelfTranslations.ping(test,'gemini');msg+='\nGemini: работает (модель '+used+').';}catch(g){msg+='\nGemini: '+(g.message||'ошибка')+(g.detail?'\n'+g.detail:'');}}
      if(!c.groqKey&&!c.geminiKey)msg+='\nДля перевода введи ключ Groq или Gemini.';
      $('settingsStatus').textContent=msg;
    }catch(e){$('settingsStatus').textContent=e.message||'Нет подключения. Проверь интернет.';}finally{test?.stop();}
  };
  // ---- Карточки (cards.js) ----
  const glossCache={};
  async function glossFor(id){if(!id)return null;if(cur&&cur.id===id)return cur.glossary||{};if(glossCache[id])return glossCache[id];try{const t=await store.read('texts/'+id+'.json');glossCache[id]=t&&t.glossary||{};}catch(_){glossCache[id]={}}return glossCache[id]}
  const cardsApi={
    marks:()=>MK, keyOf, store:()=>store, fmtAll, fmtMean,
    display:k=>k, textTitle:id=>{const t=texts.find(x=>x.id===id);return t?t.title:''},
    forms:k=>IRR[k]?IRR[k].parts:'',
    plain:x=>String(x).replace(/^[A-Za-z][A-Za-z' -]*\s+[–-]\s+/,'').replace(/^(сущ\.|гл\.|прил\.|нареч\.|предл\.|мест\.|союз|межд\.|числ\.)\s*/,'').replace(/\s*\([^()]*\)/g,'').replace(/^\d\)\s*/,'').trim(),
    firstMeaning:t=>{if(!t)return '';const ms=meansOf(t);return cardsApi.plain(ms[0]||splitTop(t)[0]||'')},
    say:k=>{if(!sayWord(k,k))speakLines([k])},
    define:(k,ctx)=>ShelfTranslations.define(store,translations,k,ctx),
    cachedDef:k=>ShelfTranslations.cachedDef(translations,k),
    hasAI:()=>{const c=store&&store.cfg;return !!(c&&(c.groqKey||c.geminiKey))},
    // Основная форма для карточки: tyres → tyre (по словарю «tyre – шина», лемме или простому -s/-es/-ies).
    base:k=>{const D=DICT||{};const d=D[k];const m=d&&d.match(/^([a-z][a-z' -]*?)\s+[–-]\s+/i);if(m&&m[1].toLowerCase()!==k&&!/\s/.test(k)===!/\s/.test(m[1]))return m[1].toLowerCase();
      const L=lemOf(k);if(L&&L!==k)return L;
      if(/[^s]s$/.test(k)&&!d){for(const b of [k.replace(/ies$/,'y'),k.replace(/es$/,''),k.slice(0,-1)])if(b!==k&&(D[b]||hasVoice(b)))return b;}
      return k},
    async translationOf(key,m){
      if(DICT&&DICT[key])return DICT[key];
      if(m&&m.orig&&DICT&&DICT[m.orig])return DICT[m.orig];
      const ir=IRR[key];if(ir&&DICT&&DICT[ir.base])return DICT[ir.base];
      const g=await glossFor(m&&m.text);if(g&&g[key]&&g[key].ru)return g[key].ru;
      const tr=Object.values(translations).filter(x=>x&&normalizePhrase(x.input||'')===key).sort((x,y)=>(y.t||0)-(x.t||0))[0];
      if(tr)return tr.fragment_translation||tr.translation||'';
      return '';
    }
  };
  function setMode(cards){
    if(cards&&!$('sheet').hidden){fromSelection=false;if(closeSheet()===false)return;}
    document.body.classList.toggle('mode-cards',cards);$('cardsView').hidden=!cards;
    $('tabRead').classList.toggle('on',!cards);$('tabCards').classList.toggle('on',cards);$('tabRead').setAttribute('aria-selected',String(!cards));$('tabCards').setAttribute('aria-selected',String(cards));
    try{localStorage.setItem('englishShelf.mode',cards?'cards':'read')}catch(_){}
    if(cards){window.scrollTo(0,0);if(window.ShelfCards&&store)ShelfCards.show();}
    else{ShelfCards.badge();if(POS)requestAnimationFrame(()=>goPara(POS.para||0));}
  }
  $('tabRead').onclick=()=>setMode(false);$('tabCards').onclick=()=>setMode(true);
  (async()=>{
    if(!cfg.token||!cfg.owner){$('title').textContent='English Shelf';['addBox','expBox','textPick','stats'].forEach(id=>$(id).hidden=true);$('body').innerHTML='<div class="empty">Введи ключи в настройках ⚙, чтобы открыть свою библиотеку.</div>';return;}
    try{
      store=new ShelfStorage.Store(cfg,{autostart:false,onStatus:syncStatus,onSynced:(path,value)=>{if(path==='marks.json'){marks=ShelfStorage.merge(path,value,store.pending[path]?.data).words;rebuildMK();if(cur&&$('sheet').hidden&&!hasSel())render();}if(path==='translations.json')Object.assign(translations,value);if(path==='state/books.json'){BOOKS=ShelfStorage.merge(path,value,store.pending[path]?.data);renderPicker();if(bdlg.open)renderBooks();}if(path==='cards.json')ShelfCards.synced(value);if(path==='revlog.json')ShelfCards.syncedLog(value);if(path==='marks.json')ShelfCards.badge();}});
      db={doc:path=>({set:value=>writeDoc(path,value),update:value=>writeDoc(path,value)})};
      const repo=await store.request(store.url());if(!repo.private)throw new Error('Репозиторий данных должен быть приватным. Измени видимость в GitHub.');
      store.resume();
      const [index,marksFile,pos,cache,cardsFile,revFile,booksFile]=await Promise.all([store.read('texts/index.json'),store.read('marks.json',true),store.read('state/pos.json',true),store.read('translations.json',true),store.read('cards.json',true),store.read('revlog.json',true),store.read('state/books.json',true)]);
      if(!Array.isArray(index))throw new Error('В texts/index.json должен быть список текстов.');
      texts=index.sort((a,b)=>(a.order||0)-(b.order||0));marks=marksFile?.words||{};rebuildMK();translations=cache||{};BOOKS=booksFile||{};ShelfCards.init(cardsApi,cardsFile,revFile);
      const local=lsGet();POS=pos&&local?((local.t||0)>(pos.t||0)?local:pos):(pos||local);
      if(!texts.length){$('title').textContent='Пока нет текстов';$('body').innerHTML='<div class="empty">Добавь свой текст ниже или импортируй экспорт в приватный репозиторий.</div>';return;}
      const shown=texts.filter(t=>!isHidden(t)),saved=POS&&(shown.length?shown:texts).find(t=>t.id===POS.text),first=saved||shown.find(t=>!t.read&&!t.checked)||shown[0]||texts[0];
      await openText(first.id);restored=true;requestAnimationFrame(()=>setTimeout(()=>goPara(saved?POS.para:0),50));
      try{if(localStorage.getItem('englishShelf.mode')==='cards')setMode(true);}catch(_){}
      window.addEventListener('online',()=>store.schedule());
    }catch(e){$('title').textContent='English Shelf';report(e);$('body').innerHTML='<div class="empty">Не удалось загрузить библиотеку. Проверь подключение в настройках ⚙ и обнови страницу.</div>';}
  })();
})();
