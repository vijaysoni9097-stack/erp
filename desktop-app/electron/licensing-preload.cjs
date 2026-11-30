const { contextBridge,ipcRenderer }=require('electron');
contextBridge.exposeInMainWorld('licensing',{call:(action,body)=>ipcRenderer.invoke('es:licensing',action,body)});
