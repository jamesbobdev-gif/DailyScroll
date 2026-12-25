import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import {publish} from './scripts/publish-release.mjs';

const V='1.2.3',EXE=`Daily-Scroll-Setup-${V}.exe`,MAP=EXE+'.blockmap',SUMS='SHA256SUMS-windows.txt';
const sha=(algorithm,text,as)=>createHash(algorithm).update(text).digest(as);
const feed=(name=EXE,version=V)=>`version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha('sha512','installer','base64')}\n    size: 9\npath: ${name}\n`;
function built(extra={}){
  const dir=mkdtempSync(join(tmpdir(),'daily-scroll-publish-'));
  for(const [f,text] of Object.entries({[EXE]:'installer',[MAP]:'map','latest.yml':feed(),...extra}))writeFileSync(join(dir,f),text);
  return dir;
}
// a releases page that only exists here; has: {name: content} already on it, or null for no release yet
function page(has=null){
  const p={assets:has&&new Map(Object.entries(has)),uploads:[]};
  p.gh=(args)=>{
    if(args[1].includes('/releases/tags/')){if(p.assets)return '{"id":7}';throw Object.assign(new Error('Command failed'),{stderr:'gh: Not Found (HTTP 404)'});}
    if(args[1].includes('/releases/7/assets'))return JSON.stringify([...p.assets].map(([name,text])=>({name,digest:'sha256:'+sha('sha256',text,'hex')})));
    if(args[1]==='create'){p.assets=new Map();return '';}
    const files=args.slice(5);p.uploads.push(files.map((f)=>basename(f)));
    for(const f of files){assert.ok(!p.assets.has(basename(f)),'replaced '+f);p.assets.set(basename(f),readFileSync(f,'utf8'));}
    return '';
  };
  return p;
}
const run=(dir,p)=>publish({dir,version:V,repo:'someone/releases',gh:p.gh,log(){}});

test('publishes only its own files, with latest.yml last',()=>{
  const p=page();
  assert.equal(run(built({'other.exe':'x','builder-debug.yml':'x'}),p),'published');
  assert.deepEqual(p.uploads,[[EXE,MAP,SUMS],['latest.yml']]);
  assert.equal(p.assets.get(SUMS),`${sha('sha256','installer','hex')}  ${EXE}\n`);
});

test('nothing goes up when a file is missing or latest.yml does not match',()=>{
  for(const [spoil,says] of [
    [(d)=>rmSync(join(d,EXE)),/Not built/],
    [(d)=>writeFileSync(join(d,EXE),'swapped'),/not the file it describes/],
    [(d)=>writeFileSync(join(d,'latest.yml'),feed(EXE,'9.9.9')),/not for 1\.2\.3/],
    [(d)=>writeFileSync(join(d,'latest.yml'),feed('other.exe')),/not published/]
  ]){const p=page(),dir=built();spoil(dir);assert.throws(()=>run(dir,p),says);assert.equal(p.assets,null);}
});

test('a re-run adds what is missing and never replaces or mixes builds',()=>{
  const half=page({[EXE]:'installer'});
  assert.equal(run(built(),half),'published');
  assert.deepEqual(half.uploads,[[MAP,SUMS],['latest.yml']]);
  assert.equal(run(built(),half),'already there');
  const mixed=page({[EXE]:'another build'});
  assert.throws(()=>run(built(),mixed),/another build/);
  const done=page({[EXE]:'another build','latest.yml':'its own'});
  assert.equal(run(built(),done),'already there');
  assert.deepEqual([...mixed.uploads,...done.uploads],[]);
});

test('no job with the releases token runs npm packages',()=>{
  const text=readFileSync(new URL('./.github/workflows/release.yml',import.meta.url),'utf8').replace(/\r\n/g,'\n').replace(/^\s*#.*$/gm,'');
  const jobs=text.slice(text.indexOf('\njobs:\n')+6).split(/\n(?= {2}[\w-]+:\n)/);
  const holds=jobs.filter((j)=>j.includes('RELEASES_TOKEN'));
  assert.deepEqual(holds.map((j)=>/[\w-]+/.exec(j)[0]),['token','publish']);
  for(const j of holds)assert.doesNotMatch(j,/\b(npm|npx|gradlew|setup-node|cache)\b/);
  assert.doesNotMatch(text,/--publish (?!never)|toJSON\(\s*secrets/);
});
