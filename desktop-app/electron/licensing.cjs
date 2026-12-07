'use strict';
const { app, BrowserWindow, ipcMain, dialog, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const PUBLIC_KEY = fs.readFileSync(path.join(__dirname,'licensing-public.pem'),'utf8');
const PRODUCT='pharma-erp';
let root, state, machine, licensingWindow, resolveGate, changed;
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
function device(){
  if(machine)return machine;
  const raw=process.platform==='win32'?execFileSync('reg.exe',['query','HKLM\\SOFTWARE\\Microsoft\\Cryptography','/v','MachineGuid'],{encoding:'utf8',timeout:5000,windowsHide:true}):process.platform==='darwin'?execFileSync('/usr/sbin/ioreg',['-rd1','-c','IOPlatformExpertDevice'],{encoding:'utf8',timeout:5000}):'';
  const match=raw.match(process.platform==='win32'?/MachineGuid\s+REG_SZ\s+([a-f0-9-]+)/i:/"IOPlatformUUID"\s*=\s*"([a-f0-9-]+)"/i);
  if(!match)throw new Error('This computer could not be identified. Contact Engineer Square.');
  return machine=hash(`${PRODUCT}/device/v1/${match[1].toLowerCase()}`);
}
function save(){const temp=path.join(root,'installation.json.tmp');fs.writeFileSync(temp,JSON.stringify(state),{mode:0o600});fs.renameSync(temp,path.join(root,'installation.json'));}
function init(dir){
  root=path.join(dir,'licensing');fs.mkdirSync(root,{recursive:true,mode:0o700});
  const file=path.join(root,'installation.json');
  if(fs.existsSync(file))state=JSON.parse(fs.readFileSync(file,'utf8'));
  else{
    if(!safeStorage.isEncryptionAvailable())throw new Error('Secure credential storage is unavailable. Check Windows or macOS account security.');
    state={installationId:crypto.randomUUID().replaceAll('-',''),token:safeStorage.encryptString(crypto.randomBytes(32).toString('hex')).toString('base64'),installedAt:new Date().toISOString(),registered:false};save();
  }
  device();
  const page=pathToFileURL(path.join(__dirname,'licensing.html')).href;
  ipcMain.handle('es:licensing',async(event,action,body)=>{
    if(!licensingWindow||event.sender!==licensingWindow.webContents||event.senderFrame!==event.sender.mainFrame||event.senderFrame.url!==page)throw new Error('Open the native licensing window.');
    if(action==='state')return view();
    if(action==='register'){
      if(body?.consent!==true)throw new Error('Agree to register this computer.');
      const details={};for(const key of ['customerName','email','phone','businessName']){if(typeof body[key]!=='string'||body[key].length>200)throw new Error('Enter valid contact details.');details[key]=body[key].trim();}
      const response=await send('register',{...details,platform:process.platform==='win32'?'windows':'macos',machineName:os.hostname(),osVersion:os.type()+' '+os.release(),architecture:os.arch(),appVersion:app.getVersion(),installedAt:state.installedAt,consent:true});
      state.registered=true;state.reference=response.id;save();
    }else if(action==='activate'){
      if(typeof body?.code!=='string'||!/^[1-9][0-9]{4}$/.test(body.code))throw new Error('Enter a five-digit code.');
      accept((await send('activate',{code:body.code})).licenseJson);
    }else if(action==='refresh')await refresh();
    else if(action==='import'){
      const selected=await dialog.showOpenDialog(licensingWindow,{title:'Import pre-clinic licence',filters:[{name:'Licence',extensions:['json']}],properties:['openFile']});
      if(!selected.canceled){if(fs.statSync(selected.filePaths[0]).size>32768)throw new Error('Choose a valid licence file.');accept(fs.readFileSync(selected.filePaths[0],'utf8'));}
    }else if(action==='continue'){if(!active())throw new Error('Activate this computer first.');licensingWindow.close();}
    else throw new Error('Unsupported licensing action.');
    if(active()&&resolveGate){resolveGate();resolveGate=null;licensingWindow?.close();}
    return view();
  });
}
function proof(){return{productId:PRODUCT,installationId:state.installationId,deviceId:device(),token:safeStorage.decryptString(Buffer.from(state.token,'base64'))};}
async function send(action,body={}){
  const response=await fetch('https://www.engineersquare.in/api/licensing/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...proof(),...body}),redirect:'error',signal:AbortSignal.timeout(20000)});
  if(Number(response.headers.get('content-length'))>32768)throw new Error('Invalid licensing response.');
  const reader=response.body.getReader();let length=0;const chunks=[];
  while(true){const part=await reader.read();if(part.done)break;length+=part.value.length;if(length>32768){await reader.cancel();throw new Error('Invalid licensing response.');}chunks.push(part.value);}
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!response.ok)throw new Error(data.message||'Licensing is temporarily unavailable.');return data;
}
function verify(json,kind='license'){
  if(typeof json!=='string'||json.length>32768)throw new Error('Invalid licence file.');
  const envelope=JSON.parse(json), raw=envelope.payloadJson;
  if(typeof raw!=='string'||typeof envelope.signature!=='string'||!crypto.verify('sha256',Buffer.from(raw),{key:PUBLIC_KEY,padding:crypto.constants.RSA_PKCS1_PSS_PADDING,saltLength:32},Buffer.from(envelope.signature,'base64')))throw new Error('The licence signature could not be verified.');
  const p=JSON.parse(raw);
  if(p.kind!==kind||p.productId!==PRODUCT||p.deviceId!==device()||p.installationId!==state.installationId||!Number.isFinite(Date.parse(p.issuedAtUtc))||!Number.isFinite(Date.parse(p.expiresAtUtc))||Date.parse(p.expiresAtUtc)<=Date.parse(p.issuedAtUtc))throw new Error('This licence belongs to a different product or computer.');
  return p;
}
function accept(json){const p=verify(json);if(Date.parse(p.expiresAtUtc)<=Date.now())throw new Error('This licence has expired.');if(state.license&&Date.parse(verify(state.license).issuedAtUtc)>Date.parse(p.issuedAtUtc))return;state.license=json;save();}
function active(){try{if(!state.registered||!state.license)return false;const p=verify(state.license);return Date.now()<Date.parse(p.expiresAtUtc)&&(!state.revocation||Date.parse(verify(state.revocation,'revocation').issuedAtUtc)<Date.parse(p.issuedAtUtc));}catch{return false;}}
function view(){let p=null;try{if(state.license)p=verify(state.license);}catch{}return{registered:state.registered,reference:state.reference,active:active(),installationId:state.installationId,expiresAt:p?.expiresAtUtc,customerName:p?.customerName};}
async function refresh(){if(!state.registered)return;const response=await send('status');if(response.revocationJson){verify(response.revocationJson,'revocation');state.revocation=response.revocationJson;save();}if(response.licenseJson)accept(response.licenseJson);}
function open(){
  if(licensingWindow){licensingWindow.focus();return;}
  licensingWindow=new BrowserWindow({width:650,height:850,minWidth:550,minHeight:600,title:'pre-clinic · Activation & renewal',autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'licensing-preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,devTools:!app.isPackaged}});
  licensingWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));licensingWindow.webContents.on('will-navigate',event=>event.preventDefault());
  licensingWindow.on('closed',()=>{licensingWindow=null;if(resolveGate)app.quit();});
  licensingWindow.loadFile(path.join(__dirname,'licensing.html'));
}
async function ensure(){try{await refresh();}catch{}if(active())return;await new Promise(resolve=>{resolveGate=resolve;open();});}
function watch(onBlocked){let ticks=0;const timer=setInterval(async()=>{if(++ticks%15===0)try{await refresh();}catch{}if(!active())onBlocked();},60000);timer.unref();}
module.exports={init,ensure,open,watch};
