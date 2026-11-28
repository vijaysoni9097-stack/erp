const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function until(window, expression, label) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Desktop smoke test timed out: ${label}`);
}

async function run({ app, window, backend, launchBackend, getBackend, project }) {
  const output = process.env.ERP_DESKTOP_SMOKE_OUTPUT || (app.isPackaged ? path.join(os.tmpdir(), 'pharma-desktop-validation') : path.join(project, 'test-output'));
  fs.mkdirSync(output, { recursive: true });
  const capture = async name => {
    await window.webContents.executeJavaScript(`document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))`);
    fs.writeFileSync(path.join(output, name + '.png'), (await window.capturePage()).toPNG());
  };
  await until(window, `document.querySelector('#setup-phone') !== null`, 'initial setup');
  await capture('01-first-run');
  const credentials = { first_name: 'Desktop', last_name: 'Owner', phone: '9123456780', email: '',
    pharmacy_name: 'Desktop Test Pharmacy', license_number: 'DESKTOP-TEST',
    password: '12345', confirm_password: '12345' };
  await window.webContents.executeJavaScript(`(() => {
    const values = ${JSON.stringify(credentials)};
    for (const [name, value] of Object.entries(values)) document.querySelector('#setup-' + name).value = value;
    document.querySelector('form').requestSubmit();
  })()`);
  await until(window, `document.querySelector('#login-username') !== null`, 'mobile login screen');
  await capture('02-login');
  const login = async () => {
    await window.webContents.executeJavaScript(`(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      for (const [id, value] of [['login-username', ${JSON.stringify(credentials.phone)}], ['login-password', ${JSON.stringify(credentials.password)}]]) {
        const input = document.getElementById(id); setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await new Promise(requestAnimationFrame); document.querySelector('form').requestSubmit();
    })()`);
    await until(window, `document.querySelector('.navbar-top') !== null && location.pathname === '/dashboard'`, 'login and dashboard');
  };
  await login();
  await until(window, `document.querySelector('.dashboard-update')?.textContent.includes('Updated ')`, 'dashboard data');
  await capture('03-dashboard');
  assert.equal(await window.webContents.executeJavaScript(`typeof window.require`), 'undefined');
  assert.deepEqual(await window.webContents.executeJavaScript(`Object.keys(window.pharmaDesktop)`), ['resetOwnerPassword']);
  const image = await window.webContents.executeJavaScript(`fetch('/assets/login-showcase.jpg').then(response => response.status)`);
  assert.equal(image, 200);
  assert.equal((await fetch(backend.origin + '/desktop/status')).status, 403);
  let auth = await backend.request('/api/v1/auth/login', { method: 'POST', body: { mobile: credentials.phone, password: credentials.password } });
  const medicine = await backend.request('/api/v1/medicines', { method: 'POST', bearer: auth.access_token,
    body: { name: 'Desktop Medicine', sku: 'DESKTOP-1', batch_number: 'LOCAL-B1', expiry_date: '2035-12-31', purchase_price: '5.00', selling_price: '10.00', stock_quantity: 20 } });
  const checkout = { request_id: randomUUID(), patient_name: 'Desktop Patient', customer_mobile: '9876543210',
    items: [{ medicine_id: medicine.id, quantity: 2 }], payment: { method: 'cash', tendered: '20', confirmed: true } };
  await backend.request('/api/v1/sales/checkout', { method: 'POST', bearer: auth.access_token, body: checkout });
  const pages = ['/reference-library', '/medicines', '/stock-management', '/suppliers', '/orders', '/purchase-orders', '/expiry-alerts', '/users', '/settings/company', '/settings/import'];
  for (const route of pages) {
    await window.loadURL(backend.origin + route);
    await until(window, `document.querySelector('.navbar-top') !== null && document.querySelector('main h1') !== null`, route);
  }
  await until(window, `document.querySelector('#import-file') !== null`, 'migration importer');
  const importCsv = async (kind, content) => {
    await window.webContents.executeJavaScript(`(() => {
      const select = document.getElementById('import-kind');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(kind)});
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await window.webContents.executeJavaScript(`new Promise(requestAnimationFrame)`);
    await window.webContents.executeJavaScript(`(() => {
      const transfer = new DataTransfer(); transfer.items.add(new File([${JSON.stringify(content)}], 'desktop-' + ${JSON.stringify(kind)} + '.csv', { type: 'text/csv' }));
      const input = document.getElementById('import-file'); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await window.webContents.executeJavaScript(`document.querySelector('.data-import form').requestSubmit()`);
    await until(window, `document.querySelector('.import-review .primary-button') !== null`, kind + ' CSV preview');
    await capture('04-import-' + kind);
    await window.webContents.executeJavaScript(`document.querySelector('.import-review .primary-button').click()`);
    await until(window, `document.querySelector('.data-import')?.textContent.includes('Imported 1 records successfully')`, kind + ' CSV commit');
  };
  await importCsv('suppliers', ['name', 'Desktop Imported Supplier', ''].join(String.fromCharCode(10)));
  for (const kind of ['opening_stock', 'opening_cash']) {
    const sample = await fetch(backend.origin + '/api/v1/data-import/templates/' + kind + '?sample=true', {
      headers: { 'X-Pharma-Desktop-Key': backend.key, Authorization: 'Bearer ' + auth.access_token },
    });
    assert.equal(sample.status, 200);
    await importCsv(kind, await sample.text());
  }
  const reference = await backend.request('/api/v1/reference-library/medicines', { bearer: auth.access_token });
  assert.equal(reference.supplied_count, 6736);
  const suppliers = await backend.request('/api/v1/suppliers', { bearer: auth.access_token });
  const order = await backend.request('/api/v1/purchase-orders', { method: 'POST', bearer: auth.access_token,
    body: { request_id: randomUUID(), supplier_id: suppliers[0].id, currency: 'INR',
      items: [{ medicine_name: 'Desktop New Item', unit: 'bottle', quantity: 2 }] } });
  assert.equal(order.items[0].medicine_id, null);
  assert.equal(order.status, 'pending_approval');
  assert.equal((await backend.request('/api/v1/medicines', { bearer: auth.access_token })).length, 2);
  const backup = await backend.request('/desktop/control/backup', { method: 'POST', control: true });
  assert.ok(fs.existsSync(backup.path));
  await backend.stop();
  await launchBackend();
  backend = getBackend();
  assert.equal(backend.setupRequired, false);
  auth = await backend.request('/api/v1/auth/login', { method: 'POST', body: { mobile: credentials.phone, password: credentials.password } });
  const saved = await backend.request('/api/v1/medicines', { bearer: auth.access_token });
  assert.equal(saved.find(item => item.id === medicine.id).stock_quantity, 18);
  assert.equal(saved.find(item => item.sku === 'EXAMPLE-001').stock_quantity, 25);
  assert.equal((await backend.request('/api/v1/data-import/opening-cash', { bearer: auth.access_token })).amount, '1000.00');
  assert.equal((await backend.request('/api/v1/purchase-orders', { bearer: auth.access_token }))[0].items[0].medicine_id, null);
  assert.equal((await backend.request('/api/v1/sales', { bearer: auth.access_token })).length, 1);
  assert.equal((await backend.request('/api/v1/suppliers', { bearer: auth.access_token })).length, 1);
  await window.loadURL(backend.origin + '/login');
  await until(window, `document.querySelector('#login-username') !== null`, 'login after restart');
  await until(window, `document.querySelector('.offline-recovery-button') !== null`, 'offline recovery on sign-in');
  await capture('06-offline-recovery-login');
  const { Menu, dialog } = require('electron');
  const resetItem = Menu.getApplicationMenu().items.find(item => item.label === 'File').submenu.items
    .find(item => item.label === 'Reset Local Owner Password…');
  assert.ok(resetItem);
  const originalDialog = dialog.showMessageBox;
  try {
    dialog.showMessageBox = async () => ({ response: 0 });
    await resetItem.click();
    await window.webContents.executeJavaScript(`window.pharmaDesktop.resetOwnerPassword()`);
    assert.equal(await window.webContents.executeJavaScript(`location.pathname`), '/login');
    await window.loadURL(backend.origin + '/forgot-password');
    await until(window, `document.querySelector('.offline-recovery-button') !== null`, 'offline recovery on Forgot password');
    await capture('06-offline-recovery-forgot');
    await window.webContents.executeJavaScript(`window.pharmaDesktop.resetOwnerPassword()`);
    assert.equal(await window.webContents.executeJavaScript(`location.pathname`), '/forgot-password');
    dialog.showMessageBox = async () => ({ response: 1 });
    await window.webContents.executeJavaScript(`document.querySelector('.offline-recovery-button').click()`);
    await until(window, `document.querySelector('#reset-password') !== null`, 'offline owner recovery form');
  } finally { dialog.showMessageBox = originalDialog; }
  await capture('06-local-owner-password-reset');
  credentials.password = 'new55';
  await window.webContents.executeJavaScript(`(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const id of ['reset-password', 'reset-confirmation']) {
      const input = document.getElementById(id); setter.call(input, 'new55'); input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await new Promise(requestAnimationFrame); document.querySelector('form').requestSubmit();
  })()`);
  await until(window, `document.querySelector('.recovery-page')?.textContent.includes('Your password has been reset')`, 'offline password saved');
  await window.loadURL(backend.origin + '/login');
  await until(window, `document.querySelector('#login-username') !== null`, 'new password sign-in');
  await login();
  await until(window, `document.querySelector('.dashboard-update')?.textContent.includes('Updated ')`, 'persistent dashboard data');
  await capture('05-persistent-dashboard');
  fs.writeFileSync(path.join(output, 'smoke-result.json'), JSON.stringify({ passed: true,
    checks: ['first-run UI', 'login UI', 'superadmin dashboard', 'renderer isolation', 'bundled login image',
      'loopback API guard', 'billing and stock ledger', ...pages, 'supplier CSV preview and commit', 'sample CSV templates', 'opening stock import', 'opening cash import', 'name-only PO', 'offline reference library', 'database backup', 'offline recovery on sign-in and Forgot password', 'native recovery cancellation', 'offline owner password reset through screen button', 'persistence after backend restart'],
    platform: process.platform, architecture: process.arch, version: app.getVersion() }, null, 2) + '\n');
  process.stdout.write(`Desktop smoke test passed. Screenshots and report: ${output}\n`);
  app.quit();
}

module.exports = { run };
