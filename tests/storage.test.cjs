const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Store,merge,encode,decode}=require('../storage.js');
class MemoryStorage{constructor(){this.map=new Map()}getItem(k){return this.map.get(k)||null}setItem(k,v){this.map.set(k,v)}}
const cfg={owner:'test',repo:'english-shelf-data',branch:'main',token:'fake'};
function api(initial={},hook){const files=structuredClone(initial),puts=[];let version=1;
  return {files,puts,fetch:async(url,init={})=>{
    const path=decodeURIComponent(url.split('/contents/')[1]?.split('?')[0]||'');
    if(hook){const response=await hook(path,init,files);if(response)return response;}
    if(init.method==='PUT'){const body=JSON.parse(init.body);puts.push({path,body});files[path]=decode(body.content);version++;return response({content:{sha:String(version)}})}
    return path in files?response({sha:String(version),content:encode(files[path])}):response({},404);
  }};
}
function response(data,status=200){return {ok:status<300,status,json:async()=>data}}
test('очередь долговечная; изменения пишутся пачкой после задержки',async()=>{
 const ls=new MemoryStorage(),server=api({'marks.json':{words:{old:{s:'known',t:1}}}}),store=new Store(cfg,{storage:ls,fetch:server.fetch,delay:35});
 store.enqueue('marks.json',{words:{one:{s:'unknown',t:2}}});store.enqueue('marks.json',{words:{two:{s:'passive',t:3}}});
 assert.equal(server.puts.length,0);assert.equal(Object.keys(JSON.parse(ls.getItem(store.key))['marks.json'].data.words).length,2);
 await new Promise(r=>setTimeout(r,60));assert.equal(server.puts.length,1);assert.deepEqual(Object.keys(server.files['marks.json'].words).sort(),['old','one','two']);assert.deepEqual(store.pending,{});store.stop();
});
test('409 → перечитать, слить t, none остаётся tombstone',async()=>{
 let first=true;const server=api({'marks.json':{words:{same:{s:'known',t:9},remote:{s:'known',t:7}}}},async(p,init,files)=>{
  if(init.method==='PUT'&&first){first=false;files[p].words.other={s:'unknown',t:11};return response({},409)}
 });
 const store=new Store(cfg,{storage:new MemoryStorage(),fetch:server.fetch});
 store.enqueue('marks.json',{words:{same:{s:'none',t:10},remote:{s:'unknown',t:2}}});await store.flush();
 assert.equal(server.files['marks.json'].words.same.s,'none');assert.equal(server.files['marks.json'].words.remote.s,'known');assert.equal(server.files['marks.json'].words.other.t,11);assert.deepEqual(store.pending,{});store.stop();
});
test('новая правка во время PUT остаётся в очереди до своего подтверждения',async()=>{
 let store,once=true;const server=api({'marks.json':{words:{}}},async(p,init)=>{
  if(init.method==='PUT'&&once){once=false;store.enqueue(p,{words:{x:{s:'known',t:3},y:{s:'active',t:4}}})}
 });
 store=new Store(cfg,{storage:new MemoryStorage(),fetch:server.fetch});store.enqueue('marks.json',{words:{x:{s:'unknown',t:2}}});await store.flush();
 assert.equal(store.pending['marks.json'].data.words.x.s,'known');await store.flush();assert.equal(server.files['marks.json'].words.x.s,'known');assert.equal(server.files['marks.json'].words.y.s,'active');assert.deepEqual(store.pending,{});store.stop();
});
test('сбой и перезапуск Safari сохраняют очередь; репозитории изолированы',async()=>{
 const ls=new MemoryStorage(),bad=new Store(cfg,{storage:ls,fetch:async()=>{throw new TypeError('offline')}});bad.enqueue('marks.json',{words:{x:{s:'passive',t:5}}});await bad.flush();assert.ok(bad.pending['marks.json']);bad.stop();
 const other=new Store({...cfg,repo:'other'},{storage:ls,fetch:api().fetch});assert.deepEqual(other.pending,{});other.stop();
 const server=api(),restarted=new Store(cfg,{storage:ls,fetch:server.fetch});await restarted.flush();assert.equal(server.files['marks.json'].words.x.s,'passive');assert.deepEqual(restarted.pending,{});restarted.stop();
});
test('все записи сериализованы; новый текст раньше индекса; кэш сливается',async()=>{
 let active=0,peak=0;const server=api({'translations.json':{remote:{translation:'сеть',t:1}}},async(_,init)=>{if(init.method==='PUT'){active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));active--}});
 const store=new Store(cfg,{storage:new MemoryStorage(),fetch:server.fetch});store.enqueue('texts/index.json',[{id:'one'}]);store.enqueue('texts/one.json',{id:'one',paragraphs:['Test.']});store.enqueue('translations.json',{local:{translation:'локально',t:2}});await store.flush();
 assert.equal(peak,1);assert.ok(server.puts.findIndex(v=>v.path==='texts/one.json')<server.puts.findIndex(v=>v.path==='texts/index.json'));assert.ok(server.files['translations.json'].remote);assert.ok(server.files['translations.json'].local);store.stop();
});
test('quota не подтверждает несохранённую операцию; приватность проверяется до отправки',async()=>{
 const storage={getItem:()=>null,setItem:()=>{throw new Error('quota')}};const store=new Store(cfg,{storage,fetch:api().fetch});assert.throws(()=>store.enqueue('marks.json',{words:{x:{s:'known',t:1}}}),/Память Safari/);assert.deepEqual(store.pending,{});store.stop();
 const ls=new MemoryStorage(),server=api(),paused=new Store(cfg,{storage:ls,fetch:server.fetch,autostart:false});paused.enqueue('marks.json',{words:{}});await paused.flush();assert.equal(server.puts.length,0);paused.resume();await paused.flush();assert.equal(server.puts.length,1);paused.stop();
});
test('UTF-8 и newest merge не теряют русские строки и несвязанные ключи',()=>{
 assert.deepEqual(decode(encode({русский:'учусь 📚'})),{русский:'учусь 📚'});
 assert.equal(merge('state/pos.json',{text:'one',t:9},{text:'two',t:2}).text,'one');
 assert.equal(merge('texts/index.json',[{id:'one',checked:true,t:10}],[{id:'one',read:true,t:2}])[0].checked,true);
});
test('ошибка чтения localStorage не блокирует writer навсегда',async()=>{
 const ls=new MemoryStorage(),server=api(),store=new Store(cfg,{storage:ls,fetch:server.fetch});store.enqueue('marks.json',{words:{x:{s:'known',t:3}}});
 const get=ls.getItem.bind(ls);ls.getItem=()=>{throw new Error('unavailable')};await store.flush();assert.equal(store.running,false);ls.getItem=get;await store.flush();assert.equal(server.files['marks.json'].words.x.s,'known');store.stop();
});
test('полный новый текст из durable очереди открывается до первого PUT',async()=>{
 const ls=new MemoryStorage(),server=api(),first=new Store(cfg,{storage:ls,fetch:server.fetch});first.enqueue('texts/new.json',{id:'new',title:'Новый',paragraphs:['Pending text.']});first.stop();
 const second=new Store(cfg,{storage:ls,fetch:server.fetch});const text=await second.read('texts/new.json');assert.equal(text.paragraphs[0],'Pending text.');assert.equal(server.puts.length,0);second.stop();
});

test('полка: по каждой книге побеждает более свежее решение',()=>{
  const m=require('../storage.js').merge('state/books.json',{a:{hidden:true,t:5},b:{hidden:true,t:9}},{a:{hidden:false,t:7},b:{hidden:false,t:8},c:{hidden:true,t:1}});
  assert.deepEqual(m,{a:{hidden:false,t:7},b:{hidden:true,t:9},c:{hidden:true,t:1}});
});
