import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const version=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version;
const sourceCommit=process.env.GITHUB_SHA;
if(!/^[a-f0-9]{40}$/.test(sourceCommit||''))throw Error('A committed source identity is required.');
function digest(file){return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');}
const mode=process.argv[2];
async function pruneArtifacts(){
 const repository=process.env.GITHUB_REPOSITORY,token=process.env.GITHUB_TOKEN,runId=process.env.GITHUB_RUN_ID,ref=process.env.GITHUB_REF;
 if(!repository||!token||!/^\d+$/.test(runId||'')||ref!=='refs/heads/main')throw Error('Artifact cleanup requires a token and a main-branch workflow run.');
 const api='https://api.github.com/repos/'+repository;
 async function request(url,options={}){const response=await fetch(url,{...options,headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28',...(options.headers||{})}});if(!response.ok)throw Error('GitHub API '+response.status+' for '+url+': '+await response.text());return response.status===204?null:response.json();}
 const current=await request(api+'/actions/runs/'+runId);
 const artifacts=[];for(let page=1;;page++){const result=await request(api+'/actions/artifacts?per_page=100&page='+page);artifacts.push(...result.artifacts);if(artifacts.length>=result.total_count||result.artifacts.length===0)break;}
 const appNames=new Set(['PharmaERP-desktop-release','pharma-erp-windows-x64','pharma-erp-macos-arm64']);
 const matching=artifacts.filter(a=>appNames.has(a.name)&&!a.expired);
 if(!matching.some(a=>a.name==='PharmaERP-desktop-release'&&String(a.workflow_run?.id)===String(runId)))throw Error('Current verified release artifact is missing; preserving existing artifacts.');
 const runs=new Map([[String(runId),current]]);
 for(const artifact of matching){const id=String(artifact.workflow_run?.id||'');if(id&&!runs.has(id))runs.set(id,await request(api+'/actions/runs/'+id));}
 for(const artifact of matching){
  if(artifact.name==='PharmaERP-desktop-release'&&String(artifact.workflow_run?.id)===String(runId))continue;
  const owner=runs.get(String(artifact.workflow_run?.id||''));
  if(!owner||owner.workflow_id!==current.workflow_id||Date.parse(owner.created_at)>Date.parse(current.created_at))continue;
  if(String(owner.id)!==String(runId)&&owner.status!=='completed')continue;
  await request(api+'/actions/artifacts/'+artifact.id,{method:'DELETE'});
  console.log('Deleted older '+artifact.name+' artifact '+artifact.id+' from run '+owner.id);
 }
}
if(mode==='prune'){await pruneArtifacts();}else if(mode==='combine'){
 const incoming=path.resolve(process.argv[3]),output=path.resolve(process.argv[4]);
 const files=[];
 fs.mkdirSync(output,{recursive:true});
 for(const platform of ['windows-x64','macos-arm64']){
  const directory=path.join(incoming,'pharma-erp-'+platform);
  const m=JSON.parse(fs.readFileSync(path.join(directory,'platform-manifest.json'),'utf8'));
  if(m.productId!=='pharma-erp'||m.version!==version||m.sourceCommit!==sourceCommit||m.files.length!==1)throw Error('Mixed or incomplete release.');
  const p=m.files[0],filename=p.fileName;
  if(path.basename(filename)!==filename||p.version!==version||p.platform!==(platform==='windows-x64'?'windows':'macos')||p.architecture!==(platform==='windows-x64'?'x64':'arm64'))throw Error('Invalid platform manifest.');
  const file=path.join(directory,filename);
  if(fs.statSync(file).size!==p.bytes||digest(file)!==p.sha256)throw Error('Package checksum mismatch.');
  fs.copyFileSync(file,path.join(output,filename));files.push(p);
 }
 fs.writeFileSync(path.join(output,'release-manifest.json'),JSON.stringify({schemaVersion:1,productId:'pharma-erp',version,sourceCommit,files},null,2)+'\n');
 fs.writeFileSync(path.join(output,'SHA256SUMS'),files.map(p=>p.sha256+'  '+p.fileName).join('\n')+'\n');
 console.log('Verified complete Windows and Mac pair from '+sourceCommit);
}else{
 if(!['windows-x64','macos-arm64'].includes(mode))throw Error('Unsupported platform.');
 const windows=mode==='windows-x64';
 const fileName=windows?`pre-clinic-${version}-windows-x64-setup.exe`:`pre-clinic-${version}-mac-arm64.zip`;
 const file=path.join(root,'release',fileName),data=fs.readFileSync(file);
 if(data.subarray(0,2).toString()!==(windows?'MZ':'PK'))throw Error('Unexpected installer file format.');
 const item={productId:'pharma-erp',version,platform:windows?'windows':'macos',architecture:windows?'x64':'arm64',fileName,sha256:digest(file),bytes:data.length};
 fs.writeFileSync(path.join(root,'release/platform-manifest.json'),JSON.stringify({schemaVersion:1,productId:'pharma-erp',version,sourceCommit,files:[item]},null,2)+'\n');
 console.log('Recorded '+fileName);
}
