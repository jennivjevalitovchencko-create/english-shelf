// Карточки по логике Anki: состояния New → Learning → Review (↔ Relearning), шаги 1м/10м,
// лимит новых в день, «следующий день» начинается в 4:00, планировщик FSRS (ts-fsrs, как в Anki 23.10+).
// Подключается из app.js: ShelfCards.init(api).
(function(root){
  'use strict';
  const F=root.FSRS;
  const DAY_START_H=4, LEARN_AHEAD_MS=20*60000, REVIEW_LIMIT=200;
  const DEF={newPerDay:15,reverse:false,retention:0.9,autoplay:true};
  let api=null, data={cards:{},settings:{}}, scheduler=null, current=null, shown=false, undo=[], extraNew=0, extraDay='';
  const $=id=>document.getElementById(id);
  const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  function settings(){return {...DEF,...(data.settings||{})}}
  function makeScheduler(){const s=settings();scheduler=F.fsrs(F.generatorParameters({enable_fuzz:true,request_retention:Math.min(0.97,Math.max(0.7,Number(s.retention)||0.9)),learning_steps:['1m','10m'],relearning_steps:['10m'],maximum_interval:3650}));}
  // «День» как в Anki: начинается в 4 утра по местному времени.
  function dayKey(d){const x=new Date(+new Date(d)-DAY_START_H*3600000);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')}
  function toCard(c){return {...c,due:new Date(c.due),last_review:c.last_review?new Date(c.last_review):undefined}}
  function fromCard(c){const o={...c,due:new Date(c.due).toISOString()};if(c.last_review)o.last_review=new Date(c.last_review).toISOString();else delete o.last_review;return o}
  // Какие слова идут в колоду: всё, что отмечено «не знаю», «вроде знаю», «знаю пассивно» (и такие же фразы).
  const IN_DECK={unknown:1,passive:1,active:1};
  function deck(){
    const marks=api.marks(),s=settings(),out=[];
    Object.entries(marks).forEach(([key,m])=>{if(!m||!IN_DECK[m.s])return;
      out.push({id:key+'|f',key,dir:'f',m});if(s.reverse)out.push({id:key+'|r',key,dir:'r',m});});
    return out;
  }
  function stateOf(item){const c=data.cards[item.id];return c&&c.state!=null&&!c.reset?c:null}
  function counts(now=new Date()){
    const today=dayKey(now),s=settings();let nw=0,lrn=0,rev=0,newToday=0;const items=deck();
    Object.values(data.cards).forEach(c=>{if(!c.reset&&c.first&&dayKey(c.first)===today)newToday++;});
    const newLeft=Math.max(0,s.newPerDay+(extraDay===today?extraNew:0)-newToday),revLeft=REVIEW_LIMIT;
    const queue={learn:[],review:[],fresh:[],ahead:[]};
    items.forEach(it=>{const c=stateOf(it);
      if(!c){queue.fresh.push(it);return}
      const due=+new Date(c.due);
      if(c.state===1||c.state===3){if(due<=+now)queue.learn.push(it);else if(due<=+now+LEARN_AHEAD_MS)queue.ahead.push(it);}
      else if(c.state===2&&dayKey(c.due)<=today)queue.review.push(it);});
    const by=f=>(a,b)=>f(a)-f(b),dueOf=it=>+new Date(data.cards[it.id].due);
    queue.learn.sort(by(dueOf));queue.ahead.sort(by(dueOf));queue.review.sort(by(dueOf));
    queue.fresh.sort((a,b)=>(a.m.t||0)-(b.m.t||0)||(a.dir<b.dir?-1:a.dir>b.dir?1:0));
    queue.review=queue.review.slice(0,revLeft);queue.fresh=queue.fresh.slice(0,newLeft);
    nw=queue.fresh.length;lrn=queue.learn.length+queue.ahead.length;rev=queue.review.length;
    return {queue,nw,lrn,rev,total:items.length};
  }
  function next(){
    const {queue}=counts();
    // Как в Anki: сначала изучаемые, у которых подошло время, потом повторения, потом новые, потом изучаемые «заранее» (до 20 мин).
    return queue.learn[0]||queue.review[0]||queue.fresh[0]||queue.ahead[0]||null;
  }
  function fmtIv(ms){const m=ms/60000;if(m<1)return '<1 мин';if(m<60)return Math.round(m)+' мин';const h=m/60;if(h<24)return Math.round(h)+' ч';const d=h/24;if(d<30)return Math.round(d)+' дн';const mo=d/30.4;if(mo<12)return (Math.round(mo*10)/10).toString().replace('.',',')+' мес';return (Math.round(d/365*10)/10).toString().replace('.',',')+' г'}
  function badge(){const c=counts();const n=c.nw+c.lrn+c.rev;const b=$('tabCardsN');if(b){b.textContent=n?String(n):'';b.hidden=!n}}
  // Подсветить в предложении слово/фразу карточки.
  function markCtx(ctx,key,blank){
    const parts=key.split(/\s+/);
    return esc(ctx).replace(/[A-Za-z]+(?:['’][A-Za-z]+)?/g,w=>{const k=api.keyOf(w);const hit=parts.length===1?k===key:parts.includes(w.toLowerCase())||parts.includes(k);return hit?(blank?'<span class="cz">_____</span>':'<b class="cw">'+w+'</b>'):w});
  }
  async function meaning(it){
    const t=await api.translationOf(it.key,it.m);
    const chosen=it.m.m?String(it.m.m).split(' | ').filter(Boolean):[];
    return {full:t,chosen};
  }
  function source(it){const t=api.textTitle(it.m.text);return t?'<div class="cd-src">'+esc(t)+'</div>':''}
  async function show(){
    const box=$('cardsBox');if(!box)return;current=next();shown=false;badge();
    const c=counts();$('cdCounts').innerHTML='<span class="cn-new" title="Новые">'+c.nw+'</span><span class="cn-lrn" title="Изучаемые">'+c.lrn+'</span><span class="cn-rev" title="Повторить">'+c.rev+'</span>';
    $('cdUndo').hidden=!undo.length;
    if(!current){
      const fut=Object.values(data.cards).filter(x=>!x.reset&&x.state!=null).map(x=>+new Date(x.due)).filter(x=>x>Date.now()).sort((a,b)=>a-b)[0];
      box.innerHTML='<div class="cd-done"><div class="cd-big">На сегодня всё ✓</div><div class="cd-note">Карточек в колоде: '+c.total+(fut?'. Следующая — через '+fmtIv(fut-Date.now()):'')+'.</div>'+(c.total?'<button class="btn" id="cdMore" type="button">Учить ещё 10 новых</button>':'<div class="cd-note">Колода собирается из слов, отмеченных «Не знаю», «Вроде знаю» и «Знаю пассивно».</div>')+'</div>';
      const more=$('cdMore');if(more)more.onclick=()=>{const t=dayKey(new Date());if(extraDay!==t){extraDay=t;extraNew=0}extraNew+=10;show()};
      return;
    }
    const it=current,{full,chosen}=await meaning(it);if(it!==current)return;
    const ctx=it.m.ctx||'';const isNew=!stateOf(it);
    const front=it.dir==='f'
      ?'<div class="cd-word">'+esc(api.display(it.key))+'<button class="ico cd-say" id="cdSay" type="button" aria-label="Произнести">🔊</button></div>'+(ctx?'<div class="cd-ctx">'+markCtx(ctx,it.key,false)+'</div>':'')
      :'<div class="cd-kind">Вспомни по-английски</div><div class="cd-ru">'+esc(chosen[0]?api.plain(chosen[0]):(api.firstMeaning(full)||'—'))+'</div>'+(ctx?'<div class="cd-ctx">'+markCtx(ctx,it.key,true)+'</div>':'');
    const tag=isNew?'<span class="cd-tag new">новая</span>':(stateOf(it).state===2?'<span class="cd-tag rev">повторение</span>':'<span class="cd-tag lrn">изучаемая</span>');
    box.innerHTML='<div class="cd-card">'+tag+front+'<div class="cd-back" id="cdBack" hidden></div></div><div class="cd-actions" id="cdActions"><button class="bclose cd-showbtn" id="cdShow" type="button">Показать ответ</button></div>';
    const say=()=>api.say(it.key);if($('cdSay'))$('cdSay').onclick=say;
    if(it.dir==='f'&&settings().autoplay)say();
    $('cdShow').onclick=()=>reveal(it,full,chosen);
  }
  function reveal(it,full,chosen){
    if(shown||it!==current)return;shown=true;const back=$('cdBack');back.hidden=false;
    const forms=api.forms(it.key);
    back.innerHTML=(it.dir==='r'?'<div class="cd-word">'+esc(api.display(it.key))+'<button class="ico cd-say" id="cdSay2" type="button" aria-label="Произнести">🔊</button></div>':'')+
      (forms?'<div class="cd-forms">'+esc(forms)+'</div>':'')+
      (chosen.length?'<div class="cd-chosen"><span>Ты отмечала значение:</span>'+chosen.map(x=>'<div>'+api.fmtMean(x)+'</div>').join('')+'</div>':'')+
      '<div class="cd-tr">'+(full?api.fmtAll(full):'<span class="cd-note">Перевода пока нет — выдели слово в тексте, чтобы получить перевод.</span>')+'</div>';
    if($('cdSay2')){$('cdSay2').onclick=()=>api.say(it.key);if(settings().autoplay)api.say(it.key);}
    const now=new Date(),c=stateOf(it)?toCard(stateOf(it)):F.createEmptyCard(now),pre=scheduler.repeat(c,now);
    const B=[[1,'Снова','again'],[2,'Трудно','hard'],[3,'Хорошо','good'],[4,'Легко','easy']];
    $('cdActions').innerHTML='<div class="cd-rate">'+B.map(([r,l,cls])=>'<button type="button" class="cd-r '+cls+'" data-r="'+r+'"><small>'+fmtIv(+pre[r].card.due-+now)+'</small>'+l+'</button>').join('')+'</div>';
    $('cdActions').querySelectorAll('.cd-r').forEach(b=>b.onclick=()=>answer(it,+b.dataset.r,c,now));
  }
  function save(id,obj){data.cards[id]=obj;api.store().enqueue('cards.json',{cards:{[id]:obj}});}
  function answer(it,r,c,now){
    if(it!==current)return;const prev=data.cards[it.id]||null;
    const res=scheduler.repeat(c,now)[r].card;const obj={...fromCard(res),key:it.key,dir:it.dir,t:Date.now(),first:prev&&prev.first&&!prev.reset?prev.first:now.toISOString()};
    undo.push({id:it.id,prev});if(undo.length>20)undo.shift();
    save(it.id,obj);show();
  }
  function doUndo(){const u=undo.pop();if(!u)return;save(u.id,u.prev?{...u.prev,t:Date.now()}:{key:u.id.split('|')[0],dir:u.id.split('|')[1],reset:true,t:Date.now()});show();}
  function settingsForm(){
    const s=settings(),f=$('cdSetForm');if(!f)return;
    f.elements.newPerDay.value=s.newPerDay;f.elements.reverse.checked=!!s.reverse;f.elements.retention.value=Math.round(s.retention*100);f.elements.autoplay.checked=!!s.autoplay;
  }
  function bind(){
    $('cdUndo').onclick=doUndo;
    $('cdSetForm').onsubmit=e=>{e.preventDefault();const f=e.target;const s={newPerDay:Math.max(0,Math.min(200,parseInt(f.elements.newPerDay.value,10)||0)),reverse:f.elements.reverse.checked,retention:Math.max(70,Math.min(97,parseInt(f.elements.retention.value,10)||90))/100,autoplay:f.elements.autoplay.checked,t:Date.now()};
      data.settings=s;api.store().enqueue('cards.json',{settings:s});makeScheduler();$('cdSetMsg').textContent='Сохранено';setTimeout(()=>$('cdSetMsg').textContent='',1500);show();};
    document.addEventListener('keydown',e=>{if(!document.body.classList.contains('mode-cards')||e.target.closest('input,textarea,select'))return;
      if(!shown&&(e.key===' '||e.key==='Enter')&&$('cdShow')){e.preventDefault();$('cdShow').click();}
      else if(shown&&/^[1-4]$/.test(e.key)){const b=document.querySelector('.cd-r[data-r="'+e.key+'"]');if(b)b.click();}
      else if(e.key==='z'&&(e.metaKey||e.ctrlKey)&&undo.length){e.preventDefault();doUndo();}});
  }
  function init(a,file){api=a;data={cards:(file&&file.cards)||{},settings:(file&&file.settings)||{}};makeScheduler();bind();settingsForm();badge();}
  function synced(value){if(!value)return;const pend=api.store().pending['cards.json'];const v=pend?ShelfStorage.merge('cards.json',value,pend.data):value;data={cards:v.cards||{},settings:v.settings||{}};makeScheduler();if(!document.body.classList.contains('mode-cards'))badge();}
  root.ShelfCards={init,show,badge,synced,dayKey,counts,_data:()=>data};
})(window);
