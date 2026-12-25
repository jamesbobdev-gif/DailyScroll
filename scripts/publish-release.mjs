/* Puts the built Windows installer on the public releases page (.github/workflows/release.yml).
   It runs in a job of its own, the only one that is given the token for that page: no npm package runs there,
   so a bad one in the build can't take the token. Needs only Node and the `gh` command.
     node scripts/publish-release.mjs <folder with the built files>
   Only the installer, its blockmap, latest.yml and the checksums are published. latest.yml, which installed
   copies read to update, must match the installer and goes up last. A file already on the release is never
   replaced: a re-run adds only what is missing. */
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const FEED='latest.yml',SUMS='SHA256SUMS-windows.txt';
const hash=(algorithm,file,as)=>createHash(algorithm).update(readFileSync(file)).digest(as);

/* What is wrong with latest.yml, or '' when it is for this version and this installer. */
export function feedProblem(text,version,dir,installer){
  if(!new RegExp(`^version: ['"]?${version.replace(/\./g,'\\.')}['"]?\\s*$`,'m').test(text))return 'it is not for '+version;
  const listed=[...text.matchAll(/^\s+- url: (\S+)\s*\n\s+sha512: (\S+)/gm)];
  if(!listed.length)return 'it lists no files';
  const path=/^path: (\S+)\s*$/m.exec(text);
  for(const name of listed.map((m)=>m[1]).concat(path?path[1]:[]))if(name!==installer)return 'it names a file that is not published: '+name;
  return listed.every((m)=>m[2]===hash('sha512',join(dir,installer),'base64'))?'':`${installer} is not the file it describes`;
}

/* o: {dir, version, repo, gh(args) -> text, log} -> 'published' | 'already there' */
export function publish({dir,version,repo,gh,log}){
  if(!/^\d+\.\d+\.\d+$/.test(version))throw new Error('Not a version: '+version);
  const tag='v'+version,installer=`Daily-Scroll-Setup-${version}.exe`,map=installer+'.blockmap';
  const here=readdirSync(dir);
  for(const f of [installer,FEED])if(!here.includes(f))throw new Error(`Not built: ${f}; nothing published`);
  const bad=feedProblem(readFileSync(join(dir,FEED),'utf8'),version,dir,installer);
  if(bad)throw new Error(`${FEED}: ${bad}; nothing published`);
  writeFileSync(join(dir,SUMS),`${hash('sha256',join(dir,installer),'hex')}  ${installer}\n`);
  log(readFileSync(join(dir,SUMS),'utf8'));
  const files=[installer,...here.includes(map)?[map]:[],SUMS];

  const look=()=>{
    try{return JSON.parse(gh(['api',`repos/${repo}/releases/tags/${tag}`])).id;}
    catch(e){if(/HTTP 404/.test(e.message+(e.stderr||'')))return null;throw e;}
  };
  let id=look();
  if(!id){gh(['release','create',tag,'--repo',repo,'--title',version,'--notes','']);id=look();}
  if(!id)throw new Error(`release ${tag} was made but can't be found`);
  const there=new Map(JSON.parse(gh(['api',`repos/${repo}/releases/${id}/assets?per_page=100`])).map((a)=>[a.name,a.digest||'']));
  const missing=[...files,FEED].filter((f)=>!there.has(f));
  if(!missing.length){log(`${tag} already has every file: nothing uploaded`);return 'already there';}
  // files of two different builds must not mix: latest.yml and the checksum would not match the installer
  if(files.some((f)=>there.get(f)&&there.get(f)!=='sha256:'+hash('sha256',join(dir,f),'hex'))){
    if(there.has(installer)&&there.has(FEED)){log(`${tag} already has another build's files: left as they are`);return 'already there';}
    throw new Error(`${tag} has files of another build; release a new version instead`);
  }
  for(const names of [missing.filter((f)=>f!==FEED),missing.filter((f)=>f===FEED)])
    if(names.length)gh(['release','upload',tag,'--repo',repo,...names.map((f)=>join(dir,f))]);
  log(`${tag}: ${missing.join(', ')}`);
  return 'published';
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const pkg=JSON.parse(readFileSync(new URL('../desktop/package.json',import.meta.url),'utf8'));
  const {owner,repo}=pkg.build.publish,{GH_TOKEN,GITHUB_REF_TYPE,GITHUB_REF_NAME}=process.env;
  try{
    if(!GH_TOKEN)throw new Error('RELEASES_TOKEN secret is not set');
    if(GITHUB_REF_TYPE==='tag'&&GITHUB_REF_NAME!=='v'+pkg.version)throw new Error(`the tag ${GITHUB_REF_NAME} is not the version in desktop/package.json (${pkg.version})`);
    publish({dir:process.argv[2],version:pkg.version,repo:owner+'/'+repo,log:console.log,gh:(args)=>execFileSync('gh',args,{encoding:'utf8',maxBuffer:1e8})});
  }catch(e){console.log('::error::'+e.message);process.exit(1);}
}
