const { test }=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const vm=require('node:vm');const crypto=require('node:crypto');
test('website licences enforce signature, computer, product, expiry, and signed revocation',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'pharma-license-'));const key=crypto.generateKeyPairSync('rsa',{modulusLength:2048});const source=path.resolve(__dirname,'../electron/licensing.cjs');
 const context={module:{exports:{}},__dirname:path.dirname(source),Buffer,process:{platform:'win32'},setInterval,AbortSignal,URL,console};
 context.require=name=>name==='electron'?{app:{getVersion:()=> '0.2.2'},BrowserWindow:class{},ipcMain:{handle:()=>{}},safeStorage:{isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v),decryptString:v=>v.toString()}}:name==='node:fs'?{...fs,readFileSync:(file,...args)=>file.endsWith('licensing-public.pem')?key.publicKey.export({type:'spki',format:'pem'}):fs.readFileSync(file,...args)}:name==='node:child_process'?{execFileSync:()=> 'MachineGuid REG_SZ 11111111-1111-4111-8111-111111111111'}:require(name);
 vm.runInNewContext(fs.readFileSync(source,'utf8')+'\nmodule.exports.test={get:()=>state,verify,accept,active,save};',context,{filename:source});
 const api=context.module.exports;api.init(root);const state=api.test.get();state.registered=true;
 const device=crypto.createHash('sha256').update('pharma-erp/device/v1/11111111-1111-4111-8111-111111111111').digest('hex');const now=Date.now();
 const payload={kind:'license',licenseId:'a'.repeat(32),customerName:'QA',installationId:state.installationId,issuedAtUtc:new Date(now-10000).toISOString(),expiresAtUtc:new Date(now+86400000).toISOString(),ownerUsername:null,deviceId:device,productId:'pharma-erp'};
 function sign(p){const payloadJson=JSON.stringify(p,null,2);return JSON.stringify({payload:p,payloadJson,signature:crypto.sign('sha256',Buffer.from(payloadJson),{key:key.privateKey,padding:crypto.constants.RSA_PKCS1_PSS_PADDING,saltLength:32}).toString('base64')});}
 try{
  const valid=sign(payload);api.test.accept(valid);assert.equal(api.test.active(),true);
  for(const mismatch of [{productId:'hisabpro'},{deviceId:'b'.repeat(64)},{installationId:'c'.repeat(32)}])assert.throws(()=>api.test.accept(sign({...payload,...mismatch})),/another|different/);
  const tampered=JSON.parse(valid);tampered.payloadJson=tampered.payloadJson.replace('QA','Attacker');assert.throws(()=>api.test.accept(JSON.stringify(tampered)),/signature/);
  state.revocation=sign({...payload,kind:'revocation',issuedAtUtc:new Date(now).toISOString()});assert.equal(api.test.active(),false);
  assert.throws(()=>api.test.accept(sign({...payload,expiresAtUtc:new Date(now-5000).toISOString()})),/expired/);
  api.test.accept(sign({...payload,issuedAtUtc:new Date(now+1000).toISOString()}));assert.equal(api.test.active(),true);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
