/* GitHub Contents + долговечная очередь. Секреты не входят в URL/логи. */
(function (root) {
  'use strict';
  const CONFIG = 'englishShelf.config.v1';
  const defaults = {owner:'', repo:'english-shelf-data', branch:'main', token:'', geminiKey:'', model:'gemini-3.8-flash', groqKey:'', groqModel:'llama-3.3-70b-versatile', readerExpl:'ru'};
  function config(ls=localStorage) { try { return {...defaults,...JSON.parse(ls.getItem(CONFIG)||'{}')}; } catch (_) { return {...defaults}; } }
  function newer(a,b) { return !a || Number(b.t||0)>=Number(a.t||0) ? b : a; }
  function merge(path,a,b) {
    if(path==='marks.json') {
      const words={...(a&&a.words||{})};
      Object.entries(b&&b.words||{}).forEach(([k,v])=>{words[k]=newer(words[k],v)});
      return {words};
    }
    if(path==='translations.json') {
      const out={...(a||{})}; Object.entries(b||{}).forEach(([k,v])=>out[k]=newer(out[k],v)); return out;
    }
    if(path==='texts/index.json') {
      const map=new Map((a||[]).map(v=>[v.id,v]));
      (b||[]).forEach(v=>map.set(v.id,{...map.get(v.id),...newer(map.get(v.id),v)}));
      return [...map.values()].sort((x,y)=>(x.order||0)-(y.order||0));
    }
    if(path==='cards.json') {
      const cards={...(a&&a.cards||{})}; Object.entries(b&&b.cards||{}).forEach(([k,v])=>{cards[k]=newer(cards[k],v)});
      const sa=a&&a.settings,sb=b&&b.settings;return {cards,settings:sb?newer(sa,sb):(sa||{})};
    }
    if(path==='state/pos.json') return newer(a,b);
    // Полка: {<код книги>:{hidden,t}} — по каждой книге побеждает более свежее решение.
    if(path==='state/books.json') {const out={...(a||{})}; Object.entries(b||{}).forEach(([k,v])=>out[k]=newer(out[k],v)); return out;}
    if(path.startsWith('answers/')) return newer(a,b);
    return {...(a||{}),...(b||{})};
  }
  function encode(v) { const bytes=new TextEncoder().encode(JSON.stringify(v,null,2)); let s=''; for(const b of bytes)s+=String.fromCharCode(b); return btoa(s); }
  function decode(s) { const bytes=Uint8Array.from(atob(s.replace(/\s/g,'')),c=>c.charCodeAt(0)); return JSON.parse(new TextDecoder().decode(bytes)); }
  class Store {
    constructor(cfg,options={}) {
      this.cfg={...defaults,...cfg}; this.ls=options.storage||localStorage; this.fetch=options.fetch||root.fetch.bind(root);
      this.onStatus=options.onStatus||(()=>{}); this.onSynced=options.onSynced||(()=>{});
      this.key='englishShelf.outbox.v1:'+encodeURIComponent([this.cfg.owner.toLowerCase(),this.cfg.repo.toLowerCase(),this.cfg.branch].join('/'));
      try { this.pending=JSON.parse(this.ls.getItem(this.key)||'{}'); } catch (_) { throw new Error('Не удалось прочитать очередь. Не очищай данные Safari; сохрани резервную копию.'); }
      this.cache={}; this.timer=null; this.running=false; this.stopped=false; this.paused=options.autostart===false; this.delay=options.delay??7000;
      this.status(); if(Object.keys(this.pending).length)this.schedule();
    }
    url(path='') { return 'https://api.github.com/repos/'+encodeURIComponent(this.cfg.owner)+'/'+encodeURIComponent(this.cfg.repo)+(path?'/contents/'+path.split('/').map(encodeURIComponent).join('/'):''); }
    async request(url,init={}) {
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
      let r; try { r=await this.fetch(url,{...init,signal:controller.signal,headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+this.cfg.token,'X-GitHub-Api-Version':'2022-11-28',...init.headers}}); }
      catch (_) { throw new Error('Нет связи с GitHub. Проверь интернет.'); }
      finally{clearTimeout(timer);}
      if(!r.ok){const e=new Error(r.status===401||r.status===403?'GitHub не разрешил доступ. Проверь токен, срок действия и права Contents.':r.status===404?'Файл или репозиторий не найден. Проверь импорт и настройки.':'Не удалось сохранить данные в GitHub. Повторю.');e.status=r.status;throw e;}
      return r.json();
    }
    async check() {
      const r=await this.request(this.url());
      if(!r.private)throw new Error('Репозиторий данных должен быть приватным. Выбери english-shelf-data.');
      await this.remote('texts/index.json'); return true;
    }
    async remote(path,missing=false) {
      try {
        const f=await this.request(this.url(path)+'?ref='+encodeURIComponent(this.cfg.branch)+'&_='+Date.now(),{cache:'no-store'});
        let value;
        if(f.content) value=decode(f.content);
        else if(f.size>1000000) {
          // Contents >1 MB: запрос raw с тем же Authorization, без download_url.
          let r=await this.fetch(this.url(path)+'?ref='+encodeURIComponent(this.cfg.branch),{headers:{Accept:'application/vnd.github.raw+json',Authorization:'Bearer '+this.cfg.token}});
          if(!r.ok)throw new Error('Не удалось загрузить большой файл GitHub.'); value=JSON.parse(await r.text());
        } else throw new Error('Файл GitHub пуст или имеет неверный формат.');
        return {value,sha:f.sha};
      } catch(e) { if(missing&&e.status===404)return {value:null,sha:null}; throw e; }
    }
    async read(path,missing=false) {
      this.refresh();
      try{
        const {value}=await this.remote(path,missing);this.cache[path]=value;this.refresh();
        return this.pending[path]?merge(path,value,this.pending[path].data):value;
      }catch(e){
        this.refresh();const data=this.pending[path]?.data;
        // Полный новый текст уже сохранён на телефоне, PUT мог ещё не завершиться.
        if(path.startsWith('texts/')&&path!=='texts/index.json'&&Array.isArray(data?.paragraphs))return data;
        throw e;
      }
    }
    refresh(){try{this.pending=JSON.parse(this.ls.getItem(this.key)||'{}');}catch(_){throw new Error('Не удалось прочитать очередь Safari. Не очищай данные браузера.');}}
    persist(next) {
      try { this.ls.setItem(this.key,JSON.stringify(next)); }
      catch (_) { throw new Error('Память Safari заполнена. Изменение не сохранено на телефоне. Освободи место и повтори отметку.'); }
      this.pending=next;
    }
    enqueue(path,data) {
      this.enqueueMany([[path,data]]);return data;
    }
    enqueueMany(entries) {
      if(this.stopped)throw new Error('Подключение остановлено. Открой настройки.');
      this.refresh();
      const next={...this.pending};
      for(const [path,data] of entries){const old=next[path];const rev=(root.crypto&&root.crypto.randomUUID)?root.crypto.randomUUID():Date.now()+':'+Math.random();next[path]={rev,data:merge(path,old&&old.data,data)};}
      this.persist(next);this.status();this.schedule();
    }
    schedule() { if(this.stopped||this.paused||this.timer)return;this.timer=setTimeout(()=>{this.timer=null;this.flush()},this.delay); }
    status(error=false) { this.onStatus(Object.keys(this.pending).length?'Не сохранено, повторю':'Сохранено',error); }
    async flush() {
      if(this.running||this.stopped||this.paused||!this.cfg.token)return;
      clearTimeout(this.timer);this.timer=null;this.running=true;
      try {
        this.refresh();
        const snapshot=Object.entries(this.pending).sort(([a],[b])=>(a==='texts/index.json'?1:0)-(b==='texts/index.json'?1:0));
        for(const [path,op] of snapshot) {
          if(this.stopped)break;
          let sent=false;
          for(let attempt=0;attempt<4;attempt++) {
            const latest=await this.remote(path,true), value=merge(path,latest.value,op.data);
            try {
              await this.request(this.url(path),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'English Shelf: сохранение',branch:this.cfg.branch,content:encode(value),...(latest.sha?{sha:latest.sha}:{})})});
              this.cache[path]=value;
              this.refresh();
              if(this.pending[path]&&this.pending[path].rev===op.rev) {const next={...this.pending};delete next[path];this.persist(next);}
              this.onSynced(path,value);sent=true;break;
            } catch(e) {if(![409,422].includes(e.status)||attempt===3)throw e;await new Promise(r=>setTimeout(r,700*(attempt+1)+Math.random()*400));}
          }
          if(!sent)throw new Error('Конфликт сохранения. Повторю.');
        }
        this.status();
      } catch (_) { this.status(true); }
      finally {this.running=false;if(Object.keys(this.pending).length)this.schedule();}
    }
    stop(){this.stopped=true;clearTimeout(this.timer);}
    resume(){this.paused=false;if(Object.keys(this.pending).length)this.schedule();}
  }
  root.ShelfStorage={Store,merge,config,defaults,CONFIG,encode,decode};
  if(typeof module!=='undefined')module.exports=root.ShelfStorage;
})(typeof window!=='undefined'?window:globalThis);
