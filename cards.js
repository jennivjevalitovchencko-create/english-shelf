// Карточки по логике Anki (сверено с исходниками Anki: rslib/src/scheduler, deckconfig/mod.rs).
//  • Состояния: новая → изучаемая (шаги 1м, 10м) → повторение ↔ забытая (шаг 10м). Интервалы — FSRS-6 (ts-fsrs).
//  • Настройки по умолчанию как в Anki: 20 новых/день, 200 повторений/день, запоминание 90%, макс. интервал 36500 дн.,
//    «пиявка» после 8 забываний (и каждые 4 после) — только метка, родственные карточки не откладываются.
//  • Очередь как в Anki v3: сначала изучаемые, у которых подошло время; затем основная очередь —
//    повторения (по дате) вперемешку с новыми (Intersperser), строится один раз на день; затем изучаемые «заранее» (20 мин).
//  • Новые идут в порядке «тип карточки, затем порядок добавления» (сначала прямые, потом обратные).
//  • Лимит повторений распространяется и на новые (как в Anki по умолчанию). День начинается в 4:00.
//  • Журнал ответов (revlog.json) — как revlog в Anki: кнопка, интервалы, сложность, устойчивость, время ответа.
(function(root){
  'use strict';
  const F=root.FSRS;
  const DAY_START_H=4, LEARN_AHEAD_MS=20*60000, CAP_MS=60000;
  const DEF={newPerDay:20,reviewsPerDay:200,retention:0.9,dir:'stage',expl:'ru',autoplay:true,newMix:'mix',buryNew:true,buryReviews:false,leechThreshold:8,leechAction:'tag'};
  let api=null, data={cards:{},settings:{}}, revlog={}, scheduler=null, current=null, shown=false, undo=[], extraNew=0, extraDay='', shownAt=0;
  let mainOrder=null, mainDay='', mainSig='';
  const $=id=>document.getElementById(id);
  const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  function settings(){const s={...DEF,...(data.settings||{})};if(!data.settings||!data.settings.dir)s.dir=s.reverse?'stage':DEF.dir;return s}
  function makeScheduler(){const s=settings();const w=Array.isArray(s.w)&&s.w.length>=19&&s.w.every(x=>typeof x==='number'&&isFinite(x))?s.w:undefined;scheduler=F.fsrs(F.generatorParameters({...(w?{w}:{}),enable_fuzz:true,enable_short_term:true,request_retention:Math.min(0.97,Math.max(0.7,Number(s.retention)||0.9)),learning_steps:['1m','10m'],relearning_steps:['10m'],maximum_interval:36500}));}
  // «День» как в Anki: начинается в 4 утра по местному времени.
  function dayKey(d){const x=new Date(+new Date(d)-DAY_START_H*3600000);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')}
  function toCard(c){return {...c,due:new Date(c.due),last_review:c.last_review?new Date(c.last_review):undefined}}
  function fromCard(c){const o={...c,due:new Date(c.due).toISOString()};if(c.last_review)o.last_review=new Date(c.last_review).toISOString();else delete o.last_review;return o}
  function hash(s){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return h>>>0}
  // Колода: всё, что отмечено «не знаю», «вроде знаю», «знаю пассивно» (слова и фразы). Ключ слова = «заметка», прямая/обратная = «тип карточки».
  const IN_DECK={unknown:1,passive:1,active:1};
  function deck(){
    const marks=api.marks(),s=settings(),out=[];
    // Одна карточка на основную форму слова (tyres → tyre); при совпадении берём самую свежую отметку.
    const byBase={};Object.entries(marks).forEach(([k,m])=>{if(!m||!IN_DECK[m.s])return;const b=api.base?api.base(k):k;if(!byBase[b]||(m.t||0)>(byBase[b].t||0))byBase[b]={...m,orig:k};});
    Object.entries(byBase).forEach(([key,m])=>{if(m.orig!==key)['f','r'].forEach(d=>{const o=data.cards[m.orig+'|'+d];if(o&&!data.cards[key+'|'+d])data.cards[key+'|'+d]={...o,key};});
      if(s.dir!=='r')out.push({id:key+'|f',key,dir:'f',m});
      if(s.dir==='r'||s.dir==='both')out.push({id:key+'|r',key,dir:'r',m});
      // «Знакомство → заучивание»: обратная карточка открывается, когда прямая перешла в повторение (не в тот же день).
      else if(s.dir==='stage'&&unlocked(key))out.push({id:key+'|r',key,dir:'r',m,unlock:true});
      // При пояснении на английском — ещё отдельная карточка «пояснение → слово» (своё расписание), открывается вместе с «рус → англ».
      if(s.expl!=='ru'&&api.hasAI()&&(s.dir==='r'||s.dir==='both'||(s.dir==='stage'&&unlocked(key))))out.push({id:key+'|d',key,dir:'d',m,unlock:s.dir==='stage'});});
    return out;
  }
  const rec=it=>data.cards[it.id]||null;
  const deckIds=()=>new Set(deck().map(i=>i.id));
  function unlocked(key){for(const d of ['r','d']){const r=data.cards[key+'|'+d];if(r&&r.state!=null&&!r.reset)return true;}const f=data.cards[key+'|f'];return !!(f&&!f.reset&&f.state===2&&f.last_review&&dayKey(f.last_review)<dayKey(new Date()))}
  function stateOf(it){const c=rec(it);return c&&c.state!=null&&!c.reset?c:null}
  const live=()=>Object.values(revlog).filter(r=>r&&!r.undone);
  function todayLog(){const t=dayKey(new Date());return live().filter(r=>dayKey(r.at)===t)}
  // Anki: две очереди (Intersperser) — элементы второй равномерно распределяются между элементами первой.
  function intersperse(one,two){const out=[],ratio=(one.length+1)/(two.length+1);let i=0,j=0;
    while(i<one.length||j<two.length){if(i<one.length&&j<two.length){if((j+1)*ratio<(i+1))out.push(two[j++]);else out.push(one[i++]);}else if(i<one.length)out.push(one[i++]);else out.push(two[j++]);}
    return out}
  function counts(now=new Date()){
    const today=dayKey(now),s=settings(),items=deck(),log=todayLog();
    const newToday=Object.values(data.cards).filter(c=>!c.reset&&c.first&&dayKey(c.first)===today).length;
    const revToday=log.filter(r=>r.type===2).length;
    const q={learn:[],review:[],fresh:[],ahead:[]};let susp=0,buried=0;
    items.forEach(it=>{const r=rec(it);if(r&&r.susp){susp++;return}if(r&&r.bury===today){buried++;return}
      const c=stateOf(it);if(!c){q.fresh.push(it);return}
      const due=+new Date(c.due);
      if(c.state===1||c.state===3){if(dayKey(c.due)>today)return;if(due<=+now)q.learn.push(it);else if(due<=+now+LEARN_AHEAD_MS)q.ahead.push(it);else q.later=(q.later||0)+1;}
      else if(c.state===2&&dayKey(c.due)<=today)q.review.push(it);});
    const dueOf=it=>+new Date(data.cards[it.id].due);
    q.learn.sort((a,b)=>dueOf(a)-dueOf(b));q.ahead.sort((a,b)=>dueOf(a)-dueOf(b));
    // Повторения: по дню, внутри дня — случайно (как ORDER BY due, fnvhash в Anki).
    q.review.sort((a,b)=>dayKey(data.cards[a.id].due).localeCompare(dayKey(data.cards[b.id].due))||hash(a.id+today)-hash(b.id+today));
    // Новые: тип карточки (прямые раньше обратных), затем порядок добавления.
    // В режиме «оба» — порядок добавления (прямая и обратная одного слова рядом, вторая откладывается до завтра).
    const lat=i=>(data.cards[i.id]&&data.cards[i.id].later)||0; // «пока не учить» — в конец очереди новых
    q.fresh.sort((a,b)=>(lat(a)?1:0)-(lat(b)?1:0)||lat(a)-lat(b)||(a.m.t||0)-(b.m.t||0)||'frd'.indexOf(a.dir)-'frd'.indexOf(b.dir));
    if(s.dir==='stage'){const ff=q.fresh.filter(i=>i.dir==='f'),fr=q.fresh.filter(i=>i.dir!=='f');q.fresh=intersperse(ff,fr);} // новые английские и открывшиеся русские — вперемешку
    const revLeft=Math.max(0,s.reviewsPerDay-revToday);
    q.review=q.review.slice(0,revLeft);
    let newLeft=Math.max(0,s.newPerDay+(extraDay===today?extraNew:0)-newToday);
    newLeft=Math.min(newLeft,Math.max(0,revLeft-q.review.length)+(extraDay===today?extraNew:0)); // лимит повторений касается и новых
    q.fresh=q.fresh.slice(0,newLeft);
    // Основная очередь строится раз в день (как в Anki), чтобы новые были равномерно распределены среди повторений.
    const sig=today+'|'+s.newMix+'|'+s.dir;
    if(!mainOrder||mainSig!==sig){const seq=s.newMix==='after'?[...q.review,...q.fresh]:s.newMix==='before'?[...q.fresh,...q.review]:intersperse(q.review,q.fresh);mainOrder=new Map(seq.map((it,i)=>[it.id,i]));mainSig=sig;}
    const ord=it=>mainOrder.has(it.id)&&!(data.cards[it.id]&&data.cards[it.id].later)?mainOrder.get(it.id):1e6+(it.dir!=='f'?5e5:0)+((it.m.t||0)/1e13);
    const main=[...q.review,...q.fresh].sort((a,b)=>ord(a)-ord(b));
    return {q,main,nw:q.fresh.length,lrn:q.learn.length+q.ahead.length,rev:q.review.length,total:items.length,susp,buried,newToday,revToday};
  }
  function next(){const c=counts();return c.q.learn[0]||c.main[0]||c.q.ahead[0]||null}
  function fmtIv(ms){const m=ms/60000;if(m<1)return '<1 мин';if(m<60)return Math.round(m)+' мин';const h=m/60;if(h<24)return Math.round(h)+' ч';const d=h/24;if(d<30)return Math.round(d)+' дн';const mo=d/30.4;if(mo<12)return (Math.round(mo*10)/10).toString().replace('.',',')+' мес';return (Math.round(d/365*10)/10).toString().replace('.',',')+' г'}
  function badge(){const c=counts();const n=c.nw+c.lrn+c.rev;const b=$('tabCardsN');if(b){b.textContent=n?String(n):'';b.hidden=!n}}
  function markCtx(ctx,key,blank){
    const parts=key.split(/\s+/);
    return esc(ctx).replace(/[A-Za-z]+(?:['’][A-Za-z]+)?/g,w=>{const k=api.keyOf(w);const hit=parts.length===1?k===key:parts.includes(w.toLowerCase())||parts.includes(k);return hit?(blank?'<span class="cz">_____</span>':'<b class="cw">'+w+'</b>'):w});
  }
  // На лицевой стороне «рус → англ» не должно быть подсказки по-английски (ни самого слова, ни его форм).
  function hideEn(text,it){const t=String(text).replace(/^[A-Za-z][A-Za-z' -]*\s+[–-]\s+/,'');const keys=[it.key,it.m.orig].filter(Boolean);
    return esc(t).replace(/[A-Za-z]+(?:['’][A-Za-z]+)?/g,w=>{const lw=w.toLowerCase(),k=api.keyOf(w);return keys.some(x=>x===lw||x===k||x.split(' ').includes(lw)||lw.startsWith(x.slice(0,Math.max(4,x.length-2))))?'<span class="cz">___</span>':w})}
  async function meaning(it){const t=await api.translationOf(it.key,it.m);const chosen=it.m.m?String(it.m.m).split(' | ').filter(Boolean):[];return {full:t,chosen}}
  async function show(){
    const box=$('cardsBox');if(!box)return;current=next();shown=false;badge();
    const c=counts();$('cdCounts').innerHTML='<span class="cn-new" title="Новые">'+c.nw+'</span><span class="cn-lrn" title="Изучаемые">'+c.lrn+'</span><span class="cn-rev" title="Повторить">'+c.rev+'</span>';
    $('cdUndo').hidden=!undo.length;stats();
    if(!current){
      const fut=Object.values(data.cards).filter(x=>!x.reset&&!x.susp&&x.state!=null).map(x=>+new Date(x.due)).filter(x=>x>Date.now()).sort((a,b)=>a-b)[0];
      box.innerHTML='<div class="cd-done"><div class="cd-big">На сегодня всё ✓</div><div class="cd-note">Карточек в колоде: '+c.total+(fut?'. Следующая — через '+fmtIv(fut-Date.now()):'')+'.</div>'+(c.total?'<button class="btn" id="cdMore" type="button">Учить ещё 10 новых</button>':'<div class="cd-note">Колода собирается из слов, отмеченных «Не знаю», «Вроде знаю» и «Знаю пассивно».</div>')+'</div>';
      const more=$('cdMore');if(more)more.onclick=()=>{const t=dayKey(new Date());if(extraDay!==t){extraDay=t;extraNew=0}extraNew+=10;mainOrder=null;show()};
      return;
    }
    const it=current,{full,chosen}=await meaning(it);if(it!==current)return;
    const sx=settings();let defFront=null;
    // Карточка «английское пояснение → слово» (dir d): лицевая — английское определение со скрытым словом. «Рус → англ» (dir r) — всегда русский.
    if(it.dir==='d'&&api.hasAI()){defFront=await api.cachedDef(it.key);if(!defFront){box.innerHTML='<div class="cd-card"><div class="cd-note">Готовлю пояснение…</div></div>';try{defFront=await api.define(it.key,it.m.ctx||'')}catch(_){defFront=null}if(it!==current)return;}}
    const ctx=it.m.ctx||'',st=stateOf(it),r=rec(it);
    const front=it.dir==='f'
      ?'<div class="cd-word">'+esc(api.display(it.key))+'<button class="ico cd-say" id="cdSay" type="button" aria-label="Произнести">🔊</button></div>'+(ctx?'<div class="cd-ctx">'+markCtx(ctx,it.key,false)+'</div>':'')
      :(defFront?'<div class="cd-kind">Какое это слово?</div><div class="cd-def">'+(defFront.pos?'<i>'+esc(defFront.pos)+'</i> ':'')+markCtx(defFront.definition,it.key,true)+'</div>'
        :'<div class="cd-kind">Вспомни по-английски</div><div class="cd-ru">'+hideEn(chosen[0]?api.plain(chosen[0]):(api.firstMeaning(full)||'—'),it)+'</div>')+(ctx?'<div class="cd-ctx">'+markCtx(ctx,it.key,true)+'</div>':'');
    const tag=(it.unlock&&!st?'<span class="cd-tag new">новая · '+(it.dir==='d'?'пояснение → англ':'рус → англ')+'</span>':'')+(it.unlock&&!st?'':!st?'<span class="cd-tag new">новая</span>':(st.state===2?'<span class="cd-tag rev">повторение</span>':st.state===3?'<span class="cd-tag lrn">забытая</span>':'<span class="cd-tag lrn">изучаемая</span>'));
    box.innerHTML='<div class="cd-card">'+tag+(r&&r.leech?'<span class="cd-leech" title="Пиявка: забыта много раз">🩸 пиявка</span>':'')+front+'<div class="cd-back" id="cdBack" hidden></div></div>'+
      '<div class="cd-actions" id="cdActions"><button class="bclose cd-showbtn" id="cdShow" type="button">Показать ответ</button></div>'+
      '<div class="cd-more">'+(!st?'<button type="button" class="btn" id="cdLater">Пока не учить</button>':'')+'<button type="button" class="btn" id="cdBury">Отложить до завтра</button><button type="button" class="btn" id="cdSusp">Приостановить</button>'+(st?'<button type="button" class="btn" id="cdForget">Сбросить в новые</button>':'')+'</div>';
    const say=()=>api.say(it.key);if($('cdSay'))$('cdSay').onclick=say;
    if(it.dir==='f'&&settings().autoplay)say();
    shownAt=Date.now();
    $('cdShow').onclick=()=>reveal(it,full,chosen);
    if($('cdLater'))$('cdLater').onclick=()=>{mainOrder=null;manual(it,{later:Date.now()},'Слово ушло в конец очереди новых');};
    $('cdBury').onclick=()=>manual(it,{bury:dayKey(new Date())},'Отложено до завтра');
    $('cdSusp').onclick=()=>manual(it,{susp:true},'Приостановлено. Вернуть — в настройках карточек.');
    if($('cdForget'))$('cdForget').onclick=()=>{undo.push({id:it.id,prev:rec(it)});save(it.id,{key:it.key,dir:it.dir,reset:true,t:Date.now()});show();};
  }
  function manual(it,patch,msg){const prev=rec(it);undo.push({id:it.id,prev});save(it.id,{...(prev||{key:it.key,dir:it.dir}),...patch,t:Date.now()});note(msg);show();}
  function note(msg){const n=$('cdNote');if(!n)return;n.textContent=msg;clearTimeout(note.t);note.t=setTimeout(()=>n.textContent='',2500)}
  function reveal(it,full,chosen){
    if(shown||it!==current)return;shown=true;const back=$('cdBack');back.hidden=false;
    const forms=api.forms(it.key);
    back.innerHTML=(it.dir!=='f'?'<div class="cd-word">'+esc(api.display(it.key))+'<button class="ico cd-say" id="cdSay2" type="button" aria-label="Произнести">🔊</button></div>':'')+
      (forms?'<div class="cd-forms">'+esc(forms)+'</div>':'')+
      (chosen.length?'<div class="cd-chosen"><span>Ты отмечала значение:</span>'+chosen.map(x=>'<div>'+api.fmtMean(x)+'</div>').join('')+'</div>':'')+
      (settings().expl!=='ru'&&api.hasAI()?'<div class="cd-def" id="cdDef"><span class="cd-note">Готовлю пояснение…</span></div>':'')+
      (settings().expl==='en'&&api.hasAI()?'<details class="cd-rutr"><summary>Перевод на русский</summary><div class="cd-tr">'+(full?api.fmtAll(full):'—')+'</div></details>'
        :'<div class="cd-tr">'+(full?api.fmtAll(full):'<span class="cd-note">Перевода пока нет — выдели слово в тексте, чтобы получить перевод.</span>')+'</div>')+
      (it.m.text&&api.textTitle(it.m.text)?'<div class="cd-src">'+esc(api.textTitle(it.m.text))+'</div>':'');
    if($('cdSay2')){$('cdSay2').onclick=()=>api.say(it.key);if(settings().autoplay)api.say(it.key);}
    if($('cdDef'))api.define(it.key,it.m.ctx||'').then(d=>{if(it!==current||!$('cdDef'))return;$('cdDef').innerHTML=(d.pos?'<i>'+esc(d.pos)+'</i> ':'')+markCtx(d.definition,it.key,false)+(d.examples.length?'<ul>'+d.examples.map(x=>'<li>'+markCtx(x,it.key,false)+'</li>').join('')+'</ul>':'');}).catch(e=>{if($('cdDef'))$('cdDef').innerHTML='<span class="cd-note">Пояснение не получилось: '+esc(e.message||'ошибка')+'</span>';});
    const now=new Date(),st=stateOf(it),c=st?toCard(st):F.createEmptyCard(now),pre=scheduler.repeat(c,now);
    const B=[[1,'Снова','again'],[2,'Трудно','hard'],[3,'Хорошо','good'],[4,'Легко','easy']];
    $('cdActions').innerHTML='<div class="cd-rate">'+B.map(([r,l,cls])=>'<button type="button" class="cd-r '+cls+'" data-r="'+r+'"><small>'+fmtIv(+pre[r].card.due-+now)+'</small>'+l+'</button>').join('')+'</div>';
    $('cdActions').querySelectorAll('.cd-r').forEach(b=>b.onclick=()=>answer(it,+b.dataset.r,c,now));
  }
  function save(id,obj){data.cards[id]=obj;api.store().enqueue('cards.json',{cards:{[id]:obj}});}
  function leechMet(lapses,th){if(!th)return false;const half=Math.max(1,Math.ceil(th/2));return lapses>=th&&(lapses-th)%half===0}
  function answer(it,r,c,now){
    if(it!==current)return;const prev=rec(it),s=settings(),at=new Date();
    const res=scheduler.repeat(c,now)[r];const card=res.card;
    const obj={...fromCard(card),key:it.key,dir:it.dir,t:Date.now(),first:prev&&prev.first&&!prev.reset?prev.first:at.toISOString()};
    if(prev&&prev.leech)obj.leech=true;
    // Пиявка (как в Anki): забыта на повторении 8 раз, потом каждые 4 раза.
    let leechNow=false;if(c.state===2&&r===1&&leechMet(card.lapses,s.leechThreshold)){obj.leech=true;leechNow=true;if(s.leechAction==='suspend')obj.susp=true;}
    // Журнал ответа (как revlog в Anki).
    const lid=at.getTime()+'-'+it.id;
    const entry={cid:it.id,at:at.toISOString(),r,type:c.state,ivl:card.scheduled_days||-Math.round((+card.due-+at)/1000),lastIvl:c.scheduled_days||0,st:Math.round(card.stability*1000)/1000,d:Math.round(card.difficulty*1000)/1000,ms:Math.min(CAP_MS,Date.now()-shownAt),t:Date.now()};
    revlog[lid]=entry;api.store().enqueue('revlog.json',{[lid]:entry});
    const buried=[];
    // Родственные карточки (прямая/обратная) — отложить до завтра, если включено.
    ['f','r','d'].filter(d=>d!==it.dir).forEach(d=>{const sib=it.key+'|'+d,sr=data.cards[sib]||null,sst=sr&&sr.state!=null&&!sr.reset?sr:null;
      if(!deckIds().has(sib))return;
      if(((!sst&&s.buryNew)||(sst&&sst.state===2&&s.buryReviews))&&!(sr&&sr.bury===dayKey(at))){buried.push({id:sib,prev:sr});save(sib,{...(sr||{key:it.key,dir:d}),bury:dayKey(at),t:Date.now()});}});
    undo.push({id:it.id,prev,lid,buried});if(undo.length>30)undo.shift();
    save(it.id,obj);
    if(leechNow)note(s.leechAction==='suspend'?'Карточка стала «пиявкой» и приостановлена — разбери это слово отдельно.':'Карточка стала «пиявкой» 🩸 — забыта уже '+card.lapses+' раз. Стоит разобрать слово отдельно.');
    show();
  }
  function doUndo(){const u=undo.pop();if(!u)return;
    save(u.id,u.prev?{...u.prev,t:Date.now()}:{key:u.id.split('|')[0],dir:u.id.split('|')[1],reset:true,t:Date.now()});
    if(u.lid&&revlog[u.lid]){const e={...revlog[u.lid],undone:true,t:Date.now()};revlog[u.lid]=e;api.store().enqueue('revlog.json',{[u.lid]:e});}
    (u.buried||[]).forEach(b=>save(b.id,b.prev?{...b.prev,t:Date.now()}:{key:b.id.split('|')[0],dir:b.id.split('|')[1],reset:true,t:Date.now()}));
    show();}
  function stats(){
    const el=$('cdStats');if(!el)return;const log=todayLog(),c=counts();
    const rev=log.filter(r=>r.type===2),ok=rev.filter(r=>r.r>1).length,min=Math.round(log.reduce((a,r)=>a+(r.ms||0),0)/60000);
    const states={0:0,1:0,2:0,3:0};let leech=0;deck().forEach(it=>{const s=stateOf(it);states[s?s.state:0]++;if(rec(it)&&rec(it).leech)leech++;});
    const days=[0,0,0,0,0,0,0],t0=new Date();Object.values(data.cards).forEach(x=>{if(x.reset||x.susp||x.state!==2)return;const d=Math.round((new Date(dayKey(x.due))-new Date(dayKey(t0)))/86400000);if(d>=1&&d<=7)days[d-1]++;});
    el.innerHTML='<div><b>Сегодня:</b> '+log.length+' ответов, ~'+min+' мин'+(rev.length?', верно на повторениях '+Math.round(ok/rev.length*100)+'%':'')+'</div>'+
      '<div><b>В колоде:</b> новых '+states[0]+', изучаемых '+(states[1]+states[3])+', на повторении '+states[2]+(c.susp?', приостановлено '+c.susp:'')+(leech?', пиявок '+leech:'')+'</div>'+
      '<div><b>Повторения на 7 дней:</b> '+days.map((n,i)=>(i===0?'завтра ':'')+n).join(' · ')+'</div>'+
      '<div class="cd-note">Всего ответов в журнале: '+live().length+'.</div>';
  }
  function settingsForm(){
    const s=settings(),f=$('cdSetForm');if(!f)return;const e=f.elements;
    e.newPerDay.value=s.newPerDay;e.reviewsPerDay.value=s.reviewsPerDay;e.dir.value=s.dir;e.expl.value=s.expl;e.retention.value=Math.round(s.retention*100);e.autoplay.checked=!!s.autoplay;
    e.newMix.value=s.newMix;e.buryNew.checked=!!s.buryNew;e.buryReviews.checked=!!s.buryReviews;e.leechAction.value=s.leechAction;
    const n=Object.values(data.cards).filter(x=>x.susp).length;$('cdUnsusp').hidden=!n;$('cdUnsusp').textContent='Вернуть приостановленные ('+n+')';
  }
  function bind(){
    $('cdUndo').onclick=doUndo;
    $('cdSetForm').onsubmit=e=>{e.preventDefault();const f=e.target.elements,num=(v,a,b,d)=>Math.max(a,Math.min(b,parseInt(v,10)||d));
      const s={newPerDay:num(f.newPerDay.value,0,999,20),reviewsPerDay:num(f.reviewsPerDay.value,0,9999,200),dir:f.dir.value,expl:f.expl.value,w:(data.settings&&data.settings.w)||undefined,retention:num(f.retention.value,70,97,90)/100,autoplay:f.autoplay.checked,newMix:f.newMix.value,buryNew:f.buryNew.checked,buryReviews:f.buryReviews.checked,leechThreshold:8,leechAction:f.leechAction.value,t:Date.now()};
      data.settings=s;api.store().enqueue('cards.json',{settings:s});makeScheduler();mainOrder=null;$('cdSetMsg').textContent='Сохранено';setTimeout(()=>$('cdSetMsg').textContent='',1500);show();};
    $('cdUnsusp').onclick=()=>{Object.entries(data.cards).forEach(([id,x])=>{if(x.susp)save(id,{...x,susp:false,t:Date.now()})});settingsForm();show();};
    document.addEventListener('keydown',e=>{if(!document.body.classList.contains('mode-cards')||e.target.closest('input,textarea,select'))return;
      if(!shown&&(e.key===' '||e.key==='Enter')&&$('cdShow')){e.preventDefault();$('cdShow').click();}
      else if(shown&&/^[1-4]$/.test(e.key)){const b=document.querySelector('.cd-r[data-r="'+e.key+'"]');if(b)b.click();}
      else if(e.key==='z'&&(e.metaKey||e.ctrlKey)&&undo.length){e.preventDefault();doUndo();}});
  }
  function init(a,file,log){api=a;data={cards:(file&&file.cards)||{},settings:(file&&file.settings)||{}};revlog=log||{};makeScheduler();bind();settingsForm();badge();}
  function synced(value){if(!value)return;const pend=api.store().pending['cards.json'];const v=pend?ShelfStorage.merge('cards.json',value,pend.data):value;data={cards:v.cards||{},settings:v.settings||{}};makeScheduler();settingsForm();if(!document.body.classList.contains('mode-cards'))badge();}
  function syncedLog(value){if(value)Object.assign(revlog,value)}
  root.ShelfCards={unlocked,init,show,badge,synced,syncedLog,dayKey,counts,intersperse,leechMet,_data:()=>data,_revlog:()=>revlog};
})(window);
