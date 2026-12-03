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
if(mode==='combine'){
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
 const fileName=windows?`PHARMA-ERP-${version}-windows-x64-setup.exe`:`PHARMA-ERP-${version}-mac-arm64.zip`;
 const file=path.join(root,'release',fileName),data=fs.readFileSync(file);
 if(data.subarray(0,2).toString()!==(windows?'MZ':'PK'))throw Error('Unexpected installer file format.');
 const item={productId:'pharma-erp',version,platform:windows?'windows':'macos',architecture:windows?'x64':'arm64',fileName,sha256:digest(file),bytes:data.length};
 fs.writeFileSync(path.join(root,'release/platform-manifest.json'),JSON.stringify({schemaVersion:1,productId:'pharma-erp',version,sourceCommit,files:[item]},null,2)+'\n');
 console.log('Recorded '+fileName);
}
