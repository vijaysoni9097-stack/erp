const assert = require('node:assert/strict');
const { test } = require('node:test');
const { deepLinkPath, isLocalUrl, isMainWindowRequest, readyMessage } = require('../electron/runtime.cjs');

test('native recovery accepts only the main frame of the app window at the local origin', () => {
  const origin = 'http://127.0.0.1:43210';
  const frame = { url: origin + '/login' };
  const contents = { mainFrame: frame };
  const window = { webContents: contents, isDestroyed: () => false };
  const event = { sender: contents, senderFrame: frame };
  assert.equal(isMainWindowRequest(event, window, origin), true);
  assert.equal(isMainWindowRequest(event, null, origin), false);
  assert.equal(isMainWindowRequest(event, { ...window, isDestroyed: () => true }, origin), false);
  assert.equal(isMainWindowRequest({ ...event, sender: {} }, window, origin), false);
  assert.equal(isMainWindowRequest({ ...event, senderFrame: { url: frame.url } }, window, origin), false);
  assert.equal(isMainWindowRequest({ ...event, senderFrame: null }, window, origin), false);
  frame.url = 'https://evil.test/login';
  assert.equal(isMainWindowRequest(event, window, origin), false);
});

test('only validated desktop reset links become local routes', () => {
  const token = 'A'.repeat(43);
  assert.equal(deepLinkPath(`pharma-erp://reset-password?token=${token}`), `/reset-password?token=${token}`);
  for (const url of ['https://evil.test/reset-password?token=' + token, 'pharma-erp://other?token=' + token,
    'pharma-erp://reset-password?token=short', 'pharma-erp://reset-password/extra?token=' + token,
    'pharma-erp://reset-password?token=%22%3Cscript%3E', 'invalid']) assert.equal(deepLinkPath(url), null);
});

test('local access is limited to the selected backend origin', () => {
  const origin = 'http://127.0.0.1:43210';
  assert.ok(isLocalUrl(origin + '/api/v1/sales', origin));
  for (const url of ['http://127.0.0.1:43211/', 'https://127.0.0.1:43210/',
    'http://127.0.0.1.evil.test:43210/', 'file:///etc/passwd', 'http://evil.test/']) assert.equal(isLocalUrl(url, origin), false);
});

test('backend startup accepts only a complete validated readiness signal', () => {
  const ready = { event: 'ready', port: 12345, setup_required: true };
  assert.deepEqual(readyMessage(JSON.stringify(ready)), ready);
  for (const line of ['log text', '{}', JSON.stringify({ ...ready, port: 0 }),
    JSON.stringify({ ...ready, port: 999999 }), JSON.stringify({ ...ready, setup_required: undefined })]) assert.equal(readyMessage(line), null);
});

test('renamed desktop keeps installed data and licences while smoke runs stay isolated', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const os = require('node:os');
  const vm = require('node:vm');
  const filename = path.resolve(__dirname, '../electron/main.cjs');
  const source = fs.readFileSync(filename, 'utf8');
  const appData = path.join(os.tmpdir(), 'existing-app-data');
  const temporary = path.join(os.tmpdir(), 'isolated-smoke-data');
  for (const smoke of [false, true]) {
    const paths = { appData };
    const created = [];
    let name;
    const app = {
      setName(value) { name = value; },
      setPath(key, value) { paths[key] = value; },
      getPath(key) { assert.ok(paths[key]); return paths[key]; },
      requestSingleInstanceLock() { return false; },
      quit() {}, on() {},
    };
    vm.runInNewContext(source, {
      __dirname: path.dirname(filename),
      process: { argv: smoke ? ['electron', '--smoke-test'] : ['electron'] },
      require(module) {
        if (module === 'electron') return { app };
        if (module === 'node:fs') return {
          mkdirSync(folder) { created.push(folder); },
          mkdtempSync() { return temporary; },
        };
        if (module === './licensing.cjs') return {};
        if (module === './google-drive-backup.cjs') return { GoogleDriveBackup: class {} };
        if (module === './runtime.cjs') return { deepLinkPath: () => null };
        return require(module);
      },
    }, { filename });
    assert.equal(name, 'pre-clinic');
    assert.equal(paths.userData, smoke ? temporary : path.join(appData, 'PHARMA ERP'));
    assert.deepEqual(created, smoke ? [] : [paths.userData]);
  }
});
