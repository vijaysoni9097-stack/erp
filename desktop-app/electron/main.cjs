const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, safeStorage, session, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Backend, deepLinkPath, isLocalUrl, isMainWindowRequest } = require('./runtime.cjs');

const licensing = require('./licensing.cjs');
const { GoogleDriveBackup } = require('./google-drive-backup.cjs');
const project = path.resolve(__dirname, '..');
const smoke = process.argv.includes('--smoke-test');
const development = process.argv.includes('--development-backend');
app.setName('Pre-clinic');
if (smoke) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'pharma-desktop-smoke-')));
else {
  // Keep the installed data and licence location across the product rename.
  const userData = path.join(app.getPath('appData'), 'PHARMA ERP');
  fs.mkdirSync(userData, { recursive: true, mode: 0o700 });
  app.setPath('userData', userData);
}
const dataDir = path.join(app.getPath('userData'), 'data');
let backend, window, log, googleDriveBackup, quitting = false, finishing = false, maintenance = false;
let pendingLink = process.argv.map(deepLinkPath).find(Boolean);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('open-url', (event, url) => { event.preventDefault(); openDeepLink(url); });
  app.on('second-instance', (_event, argv) => {
    const target = argv.find(value => deepLinkPath(value));
    if (target) openDeepLink(target);
    if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); }
  });
  app.whenReady().then(start).catch(fatal);
}

function openDeepLink(url) {
  const route = deepLinkPath(url);
  if (!route) return;
  if (window && backend && !backend.setupRequired && !maintenance) window.loadURL(backend.origin + route).catch(fatal);
  else pendingLink = route;
}

async function launchBackend() {
  backend = new Backend({ project, resources: process.resourcesPath, packaged: app.isPackaged,
    development, dataDir, log });
  await backend.start();
  backend.child.on('exit', () => {
    if (!backend.stopping && !quitting) fatal(new Error('The local service stopped unexpectedly. Your database is saved; restart Pre-clinic.'));
  });
}

function secureSession() {
  const desktop = session.fromPartition('pharma-erp-desktop');
  desktop.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  desktop.setPermissionCheckHandler(() => false);
  desktop.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'file://*/*'] }, (details, callback) => {
    callback({ cancel: !backend || !isLocalUrl(details.url, backend.origin) });
  });
  desktop.webRequest.onBeforeSendHeaders((details, callback) => {
    if (backend && isLocalUrl(details.url, backend.origin)) details.requestHeaders['X-Pharma-Desktop-Key'] = backend.key;
    callback({ requestHeaders: details.requestHeaders });
  });
  desktop.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({ title: 'Save file', defaultPath: path.join(app.getPath('downloads'), path.basename(item.getFilename())) });
  });
  return desktop;
}

async function start() {
  nativeTheme.themeSource = 'light';
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const logPath = path.join(dataDir, 'desktop.log');
  if (fs.existsSync(logPath) && fs.statSync(logPath).size > 2 * 1024 * 1024) fs.renameSync(logPath, logPath + '.previous');
  log = fs.createWriteStream(logPath, { flags: 'a', mode: 0o600 });
  const config = path.join(dataDir, 'integrations.env');
  if (!fs.existsSync(config)) fs.copyFileSync(path.join(project, 'resources/integrations.env.example'), config);
  fs.chmodSync(config, 0o600);
  if (!smoke) {
    if (process.defaultApp) app.setAsDefaultProtocolClient('pharma-erp', process.execPath, [project]);
    else app.setAsDefaultProtocolClient('pharma-erp');
  }
  if (!smoke || app.isPackaged) { licensing.init(dataDir); await licensing.ensure(); }
  await launchBackend();
  googleDriveBackup = new GoogleDriveBackup({
    dataDir,
    storageDir: path.join(app.getPath('userData'), 'google-drive-backup'),
    project,
    resources: process.resourcesPath,
    packaged: app.isPackaged,
    safeStorage,
    shell,
    getBackend: () => backend,
    log: message => log?.write(message),
  });
  googleDriveBackup.startSchedule();
  window = new BrowserWindow({ width: 1440, height: 960, minWidth: 900, minHeight: 650,
    icon: path.join(project, 'resources/icon.png'),
    title: 'Pre-clinic', show: false, backgroundColor: '#f6f7fa', autoHideMenuBar: true,
    webPreferences: { session: secureSession(), preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, spellcheck: false, devTools: !app.isPackaged || smoke } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => { if (!isLocalUrl(event.url, backend.origin)) event.preventDefault(); });
  window.webContents.on('will-frame-navigate', event => {
    if (!isLocalUrl(event.url, backend.origin) && !(event.url === 'about:blank' && !event.isMainFrame)) event.preventDefault();
  });
  window.on('close', event => { if (maintenance && !quitting) event.preventDefault(); });
  window.on('closed', () => { window = null; if (!quitting) app.quit(); });
  ipcMain.handle('pharma:reset-owner-password', async (event) => {
    if (!isMainWindowRequest(event, window, backend.origin)) throw new Error('Native desktop action required');
    await guarded(resetLocalOwnerPassword)();
  });
  ipcMain.handle('pharma:load-offers', async (event) => {
    if (!isMainWindowRequest(event, window, backend.origin)) throw new Error('Desktop window required');
    const response = await fetch('https://www.engineersquare.in/api/offers?product=pharma-erp', {
      method: 'GET', cache: 'no-store', redirect: 'error',
      headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Offers service is unavailable.');
    return response.json();
  });
  ipcMain.handle('pharma:google-drive-status', async (event, accessToken) => {
    await authorizeGoogleDrive(event, accessToken);
    return googleDriveBackup.status();
  });
  ipcMain.handle('pharma:google-drive-connect', async (event, accessToken, passphrase) => {
    await authorizeGoogleDrive(event, accessToken);
    await googleDriveBackup.connect(passphrase);
    await googleDriveBackup.runBackup(true);
    return googleDriveBackup.status();
  });
  ipcMain.handle('pharma:google-drive-backup', async (event, accessToken) => {
    await authorizeGoogleDrive(event, accessToken);
    await googleDriveBackup.runBackup(true);
    return googleDriveBackup.status();
  });
  ipcMain.handle('pharma:google-drive-list', async (event, accessToken) => {
    await authorizeGoogleDrive(event, accessToken);
    return googleDriveBackup.listBackups();
  });
  ipcMain.handle('pharma:google-drive-disconnect', async (event, accessToken) => {
    await authorizeGoogleDrive(event, accessToken);
    return googleDriveBackup.disconnect();
  });
  ipcMain.handle('pharma:google-drive-restore', async (event, accessToken, fileId, passphrase) => {
    await authorizeGoogleDrive(event, accessToken);
    return restoreGoogleDrive(fileId, passphrase);
  });
  installMenu();
  await window.loadURL(backend.origin + (backend.setupRequired ? '/desktop/setup' : pendingLink || '/'));
  window.show();
  if (!smoke || app.isPackaged) licensing.watch(() => { app.relaunch(); app.exit(0); });
  if (smoke) await require('./smoke.cjs').run({ app, window, backend, launchBackend, getBackend: () => backend, project, dataDir });
}

async function authorizeGoogleDrive(event, accessToken) {
  if (!isMainWindowRequest(event, window, backend.origin)) throw new Error('Native desktop action required');
  if (typeof accessToken !== 'string' || !/^[A-Za-z0-9_-]{32,256}$/.test(accessToken)) {
    throw new Error('Sign in again before managing Google Drive backups.');
  }
  const profile = await backend.request('/api/v1/auth/me', { bearer: accessToken });
  if (!['admin', 'superadmin'].includes(profile.role)) {
    throw new Error('Only an administrator can manage Google Drive backups.');
  }
}

function guarded(action) {
  return async () => {
    if (maintenance) return;
    maintenance = true;
    try { await action(); }
    catch (error) { await dialog.showMessageBox(window, { type: 'error', title: 'Pre-clinic', message: error.message }); }
    finally { maintenance = false; }
  };
}

function installMenu() {
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'Activation & Renewal…', click: () => licensing.open() },
      { label: 'Reset Local Owner Password…', click: guarded(resetLocalOwnerPassword) },
      { type: 'separator' },
      { label: 'Back Up Database…', click: guarded(backupDatabase) },
      { label: 'Restore Database…', click: guarded(restoreDatabase) }, { type: 'separator' },
      { label: 'Open Data Folder', click: () => shell.openPath(dataDir) },
      { label: 'Email and WhatsApp Settings…', click: guarded(async () => {
        await shell.openPath(path.join(dataDir, 'integrations.env'));
        await dialog.showMessageBox(window, { message: 'Save the integration settings and restart Pre-clinic to apply them.' });
      }) }, { type: 'separator' }, { role: 'quit' },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
    { label: 'Help', submenu: [{ label: 'Desktop Guide', click: () => shell.openPath(app.isPackaged ? path.join(process.resourcesPath, 'desktop-guide.html') : path.join(project, 'build/desktop-guide.html')) }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function resetLocalOwnerPassword() {
  const choice = await dialog.showMessageBox(window, { type: 'question', title: 'Reset local owner password',
    message: 'Reset the owner account password for this installation?',
    detail: 'You will choose a new password in the next screen. This works offline on this computer and keeps pharmacy records intact. Other employee passwords can be reset by the superadmin in User Management.',
    buttons: ['Cancel', 'Choose New Password'], defaultId: 0, cancelId: 0 });
  if (choice.response !== 1) return;
  const result = await backend.request('/desktop/control/owner-password-reset', { method: 'POST', control: true });
  await window.loadURL(backend.origin + result.path);
}

async function backupDatabase() {
  const choice = await dialog.showSaveDialog(window, { title: 'Back up Pre-clinic database',
    defaultPath: `Pre-clinic-backup-${new Date().toISOString().slice(0, 10)}.sqlite3`, filters: [{ name: 'SQLite database', extensions: ['sqlite3'] }] });
  if (choice.canceled) return;
  const result = await backend.request('/desktop/control/backup', { method: 'POST', control: true });
  if (path.resolve(choice.filePath) === path.join(dataDir, 'pharma-erp.sqlite3')) throw new Error('Choose a backup location other than the live database.');
  fs.copyFileSync(result.path, choice.filePath); fs.chmodSync(choice.filePath, 0o600);
  await dialog.showMessageBox(window, { message: 'Database backup saved successfully.' });
}

function moveDatabaseAside(folder) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (const suffix of ['', '-wal', '-shm']) {
    const source = path.join(dataDir, 'pharma-erp.sqlite3' + suffix);
    if (fs.existsSync(source)) fs.renameSync(source, path.join(folder, path.basename(source)));
  }
}

async function restoreDatabase() {
  const choice = await dialog.showOpenDialog(window, { title: 'Restore Pre-clinic database', properties: ['openFile'], filters: [{ name: 'SQLite database', extensions: ['sqlite3', 'sqlite', 'db'] }] });
  if (choice.canceled) return;
  await restoreFromPath(choice.filePaths[0]);
}

async function restoreGoogleDrive(fileId, passphrase) {
  if (maintenance) throw new Error('Database maintenance is already running.');
  const confirmation = await dialog.showMessageBox(window, {
    type: 'warning',
    title: 'Restore Google Drive backup',
    message: 'Replace this computer’s pharmacy data with the selected Google Drive backup?',
    detail: 'Finish any billing or data entry first. The app will restart its local service. A safety backup of the current data is kept automatically.',
    buttons: ['Cancel', 'Restore Database'],
    defaultId: 0,
    cancelId: 0,
  });
  if (confirmation.response !== 1) return { cancelled: true };

  maintenance = true;
  googleDriveBackup.pauseSchedule();
  let restoredPath = '';
  try {
    if (googleDriveBackup.running) await googleDriveBackup.running;
    restoredPath = await googleDriveBackup.downloadAndDecrypt(fileId, passphrase);
    return await applyDatabaseRestore(restoredPath);
  } finally {
    try {
      if (restoredPath) fs.rmSync(restoredPath, { force: true });
    } finally {
      googleDriveBackup.resumeSchedule();
      maintenance = false;
    }
  }
}

async function restoreFromPath(sourcePath) {
  if (maintenance) throw new Error('Database maintenance is already running.');
  const confirm = await dialog.showMessageBox(window, { type: 'warning', title: 'Restore database',
    message: 'Replace this computer’s pharmacy data with the selected backup?',
    detail: 'Finish any billing or data entry first. The app will restart its local service. A safety backup of the current data is kept automatically.',
    buttons: ['Cancel', 'Restore Database'], defaultId: 0, cancelId: 0 });
  if (confirm.response !== 1) return { cancelled: true };

  maintenance = true;
  googleDriveBackup.pauseSchedule();
  try {
    return await applyDatabaseRestore(sourcePath);
  } finally {
    googleDriveBackup.resumeSchedule();
    maintenance = false;
  }
}

async function applyDatabaseRestore(sourcePath) {
  let prepared;
  let hidden = false;
  try {
    prepared = await backend.request('/desktop/control/prepare-restore', { method: 'POST', control: true, body: { path: sourcePath } });
    const recovery = path.join(dataDir, 'recovery', String(Date.now()));
    window.hide();
    hidden = true;
    await backend.stop();
    try {
      moveDatabaseAside(recovery);
      fs.copyFileSync(prepared.staged, path.join(dataDir, 'pharma-erp.sqlite3'));
      fs.chmodSync(path.join(dataDir, 'pharma-erp.sqlite3'), 0o600);
      await launchBackend();
      await window.webContents.session.clearStorageData();
      await window.loadURL(backend.origin + (backend.setupRequired ? '/desktop/setup' : '/login'));
    } catch (error) {
      await backend.stop();
      moveDatabaseAside(path.join(recovery, 'failed-restore'));
      fs.copyFileSync(prepared.safety, path.join(dataDir, 'pharma-erp.sqlite3'));
      await launchBackend();
      await window.loadURL(backend.origin + '/login');
      throw new Error(`Restore failed; the previous database was recovered. ${error.message}`);
    }
    return { restored: true };
  } finally {
    if (prepared?.staged) fs.rmSync(prepared.staged, { force: true });
    if (hidden && window && !window.isDestroyed()) window.show();
  }
}

async function fatal(error) {
  if (finishing) return;
  log?.write(`Desktop error: ${error.message}\n`);
  if (!smoke) dialog.showErrorBox('Pre-clinic could not continue', `${error.message}\n\nData and logs: ${dataDir}`);
  else { process.stderr.write(`Desktop smoke test failed: ${error.stack}\n`); process.exitCode = 1; }
  app.quit();
}

app.on('before-quit', event => {
  if (finishing) return;
  event.preventDefault();
  if (quitting) return;
  quitting = true;
  googleDriveBackup?.stopSchedule();
  (async () => {
    await backend?.stop();
    if (log) await new Promise(resolve => log.end(resolve));
    if (smoke) {
      try { fs.rmSync(app.getPath('userData'), { recursive: true, force: true }); }
      catch { /* Windows releases Chromium's temporary cache handles after process exit. */ }
    }
    finishing = true; app.exit(process.exitCode || 0);
  })().catch(() => { finishing = true; app.exit(1); });
});
app.on('window-all-closed', () => app.quit());
