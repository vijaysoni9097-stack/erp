const { contextBridge, ipcRenderer } = require('electron');

// Only offer the native confirmation; no keys, tokens or general IPC access.
contextBridge.exposeInMainWorld('pharmaDesktop', {
  resetOwnerPassword: () => ipcRenderer.invoke('pharma:reset-owner-password'),
});
