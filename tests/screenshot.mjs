// Локальный screenshot с синтетическими данными. Реальный GitHub/Gemini не вызывается.
import {chromium,webkit} from 'playwright';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const fixture={id:'t01',title:'Вечернее чтение',order:1,paragraphs:['Mary looked at the garden. She had taken a key. He shut the door at once. She {{looked|look up|p1}} a word {{up|look up|p1}}.'],glossary:{'look up':{kind:'phrasal',ru:'гл. найти в словаре'}},questions:[]};
const files={'texts/index.json':[{id:'t01',title:fixture.title,order:1}],'texts/t01.json':fixture,'marks.json':{words:{}},'translations.json':{},'state/pos.json':null};
const server=createServer(async(req,res)=>{try{const p=decodeURIComponent(new URL(req.url,'http://local').pathname),full=path.resolve(root,'.'+(p==='/'?'/index.html':p));if(!full.startsWith(root+path.sep))throw Error();const content=await readFile(full);res.setHeader('Content-Type',full.endsWith('.html')?'text/html; charset=utf-8':full.endsWith('.js')?'text/javascript; charset=utf-8':full.endsWith('.css')?'text/css; charset=utf-8':'application/octet-stream');res.end(content);}catch(_){res.statusCode=404;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const engine=process.env.SHELF_BROWSER==='webkit'?webkit:chromium;
let browser;
try{
 const options=process.env.SHELF_CHANNEL?{channel:process.env.SHELF_CHANNEL}:{};browser=await engine.launch({headless:true,...options});
 const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,colorScheme:'dark'});
 await page.route('https://fonts.googleapis.com/**',r=>r.abort());await page.route('https://fonts.gstatic.com/**',r=>r.abort());
 await page.route('https://api.github.com/**',async route=>{const req=route.request(),u=req.url();if(!u.includes('/contents/'))return route.fulfill({json:{private:true}});const p=decodeURIComponent(u.split('/contents/')[1].split('?')[0]);if(req.method()==='PUT'){files[p]=JSON.parse(Buffer.from(req.postDataJSON().content,'base64').toString('utf8'));return route.fulfill({json:{content:{sha:'next'}}});}if(!(p in files))return route.fulfill({status:404,json:{}});return route.fulfill({json:{sha:'test',content:Buffer.from(JSON.stringify(files[p])).toString('base64')}});});
 await page.route('https://generativelanguage.googleapis.com/**',r=>r.fulfill({json:{candidates:[{content:{parts:[{text:JSON.stringify({translation:'Мэри смотрела на сад.',notes:'look at — смотреть на'})}]}}]}}));
 await page.addInitScript(()=>localStorage.setItem('englishShelf.config.v1',JSON.stringify({owner:'synthetic',repo:'english-shelf-data',token:'fake',geminiKey:'fake',model:'test',branch:'main'})));
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(url);await page.locator('#body .w').first().waitFor();
 await mkdir(path.join(root,'test-results'),{recursive:true});
 await page.screenshot({path:path.join(root,'test-results/iphone-reader.png'),fullPage:true});
 await page.getByText('taken',{exact:true}).click();await page.screenshot({path:path.join(root,'test-results/iphone-word-sheet.png')});
 const grid=await page.locator('.sgrid').boundingBox(),close=await page.locator('#bClose').boundingBox();if(!grid||!close||close.y+close.height>844)throw Error('Кнопки окна за пределами экрана');
 await page.locator('#translateSentence').click();await page.locator('#translationResult').filter({hasText:'Мэри'}).waitFor();await page.screenshot({path:path.join(root,'test-results/iphone-translation.png')});
 await page.locator('#bClose').click();await page.locator('#sheet').waitFor({state:'hidden'});
 await page.getByText('shut',{exact:true}).click();await page.getByText('все три формы одинаковые').waitFor();
 if(errors.length)throw Error(errors.join('\n'));console.log('Скриншоты и mobile layout: PASS ('+engine.name()+')');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
