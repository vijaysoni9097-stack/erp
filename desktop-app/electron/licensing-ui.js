'use strict';
const el=id=>document.getElementById(id);
function render(state){el('registration').hidden=state.registered;el('activation').hidden=!state.registered;el('continue').hidden=!state.active;el('details').textContent=(state.active?'Activated':'Pending activation or renewal')+' · '+(state.reference||state.installationId)+(state.expiresAt?' · Expires '+new Date(state.expiresAt).toLocaleString():'');}
async function call(action,body){document.querySelectorAll('button').forEach(b=>b.disabled=true);el('message').textContent='Connecting…';try{render(await window.licensing.call(action,body));el('message').textContent=action==='register'?'Registered. Engineer Square can now see this computer.':'Updated.';}catch(e){el('message').textContent=e.message;}finally{document.querySelectorAll('button').forEach(b=>b.disabled=false);}}
el('registration').addEventListener('submit',e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.target));data.consent=e.target.elements.consent.checked;void call('register',data);});
el('code-form').addEventListener('submit',e=>{e.preventDefault();void call('activate',{code:e.target.elements.code.value});});
for(const action of ['refresh','import','continue'])el(action).addEventListener('click',()=>void call(action));
void call('state');
