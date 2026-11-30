#!/usr/bin/env node
// Только локальный импорт. Ничего не отправляет в сеть и не читает ключи.
import {readFile,mkdir,writeFile,readdir,realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const [inputArg,outputArg]=process.argv.slice(2);
const publicRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
function safeId(id){if(typeof id!=='string'||!/^[A-Za-z0-9_-]+$/.test(id))throw new Error('В экспорте недопустимый id текста. Допустимы латинские буквы, цифры, _ и -.');return id;}
async function json(file,value){await mkdir(path.dirname(file),{recursive:true});await writeFile(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});}
try{
  if(!inputArg||!outputArg)throw new Error('Использование: node scripts/import-export.mjs "путь/экспорт.json" "путь/english-shelf-data"');
  const input=path.resolve(inputArg),out=path.resolve(outputArg);
  await mkdir(out,{recursive:true});
  const realOut=await realpath(out),realPublic=await realpath(publicRoot);
  const relative=path.relative(realPublic,realOut);
  if(!relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))throw new Error('Папка данных должна находиться ВНЕ публичного english-shelf.');
  const existing=(await readdir(out)).filter(n=>n!=='.git'&&n!=='README.md'&&n!=='.gitignore');
  if(existing.length)throw new Error('Папка данных уже содержит файлы. Выбери новую пустую папку: импорт не перезаписывает данные.');
  const data=JSON.parse(await readFile(input,'utf8'));
  if(!Array.isArray(data.texts)||!data.marks||typeof data.marks.words!=='object'||!data.marks.words)throw new Error('Неверный экспорт: нужны texts[] и marks.words.');
  const ids=new Set(),index=[];
  // Сначала проверяем весь экспорт, затем пишем: ошибка id не оставит частичный импорт.
  for(const t of data.texts){safeId(t.id);if(ids.has(t.id))throw new Error('В экспорте повторяется id текста.');ids.add(t.id);if(!Array.isArray(t.paragraphs)||typeof t.title!=='string')throw new Error('В тексте отсутствуют title или paragraphs[].');}
  for(const id of Object.keys(data.answers||{}))safeId(id);
  for(const t of data.texts){
    await json(path.join(out,'texts',t.id+'.json'),t);
    index.push({id:t.id,title:t.title,order:t.order||0,own:!!t.own,read:!!(t.read||data.answers?.[t.id]),checked:!!t.checked});
  }
  await json(path.join(out,'texts/index.json'),index.sort((a,b)=>a.order-b.order));
  await json(path.join(out,'marks.json'),data.marks);
  for(const [id,a] of Object.entries(data.answers||{}))await json(path.join(out,'answers',id+'.json'),a);
  await mkdir(path.join(out,'answers'),{recursive:true});
  await writeFile(path.join(out,'answers/.gitkeep'),'');
  await json(path.join(out,'state/pos.json'),data.pos||null);
  await json(path.join(out,'translations.json'),{});
  await writeFile(path.join(out,'README.md'),await readFile(path.join(publicRoot,'docs/DATA-README.md'),'utf8'));
  await writeFile(path.join(out,'.gitignore'),'*.zip\n*export*.json\n.DS_Store\n');
  console.log('Импорт завершён. Текстов: '+data.texts.length+', отметок: '+Object.keys(data.marks.words).length+'. Загружай эту папку только в ПРИВАТНЫЙ english-shelf-data.');
}catch(e){console.error('Импорт: '+e.message);process.exitCode=1;}
