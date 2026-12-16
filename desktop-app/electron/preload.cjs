const { contextBridge, ipcRenderer } = require('electron');

// Expose only narrow native actions; no keys, tokens or general IPC access.
contextBridge.exposeInMainWorld('pharmaDesktop', {
  resetOwnerPassword: () => ipcRenderer.invoke('pharma:reset-owner-password'),
  offers: { load: () => ipcRenderer.invoke('pharma:load-offers') },
  googleDrive: {
    status: accessToken => ipcRenderer.invoke('pharma:google-drive-status', accessToken),
    connect: (accessToken, passphrase) => ipcRenderer.invoke('pharma:google-drive-connect', accessToken, passphrase),
    backupNow: accessToken => ipcRenderer.invoke('pharma:google-drive-backup', accessToken),
    list: accessToken => ipcRenderer.invoke('pharma:google-drive-list', accessToken),
    disconnect: accessToken => ipcRenderer.invoke('pharma:google-drive-disconnect', accessToken),
    restore: (accessToken, fileId, passphrase) =>
      ipcRenderer.invoke('pharma:google-drive-restore', accessToken, fileId, passphrase),
  },
});
