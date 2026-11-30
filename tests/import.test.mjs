import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm,readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
test('импорт сохраняет схему, не перезаписывает данные и запрещает публичную папку',async()=>{
 const tmp=await mkdtemp(path.join(os.tmpdir(),'shelf-import-'));
 try{
  const input=path.join(tmp,'synthetic.json'),out=path.join(tmp,'private');
  const fixture={texts:[{id:'x1',title:'Тест',order:2,paragraphs:['Test.'],glossary:{},questions:[]}],marks:{words:{word:{s:'none',t:9,m:'значение',ms:{one:'known'},fs:{went:'passive'},ctx:'Test.',text:'x1'}}},answers:{x1:{answers:['Ответ'],text:'Тест',savedAt:'2026-01-01'}},pos:{text:'x1',para:0,t:8}};
  await writeFile(input,JSON.stringify(fixture));
  const run=(dest)=>spawnSync(process.execPath,[path.join(root,'scripts/import-export.mjs'),input,dest],{encoding:'utf8'});
  const result=run(out);assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(await readFile(path.join(out,'marks.json'),'utf8')),fixture.marks);
  assert.deepEqual(JSON.parse(await readFile(path.join(out,'texts/x1.json'),'utf8')),fixture.texts[0]);
  assert.deepEqual(JSON.parse(await readFile(path.join(out,'answers/x1.json'),'utf8')),fixture.answers.x1);
  assert.equal(JSON.parse(await readFile(path.join(out,'texts/index.json'),'utf8'))[0].read,true);
  assert.match(await readFile(path.join(out,'README.md'),'utf8'),/translations.json/);
  assert.equal(run(out).status,1); // повтор не уничтожает existing
  assert.equal(run(root).status,1); // личное не попадает в public
  const hostile=path.join(tmp,'hostile');fixture.texts[0].id='../escape';await writeFile(input,JSON.stringify(fixture));assert.equal(run(hostile).status,1);assert.deepEqual(await readdir(hostile),[]);
 }finally{await rm(tmp,{recursive:true,force:true});}
});
