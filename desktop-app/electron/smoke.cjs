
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
  const output = process.env.ERP_DESKTOP_SMOKE_OUTPUT ||
    (app.isPackaged
      ? path.join(os.tmpdir(), 'pharma-desktop-validation')
      : path.join(project, 'test-output'));

  fs.mkdirSync(output, { recursive: true });

  const expectedLegalNotice =
    'Licensed software. Use requires a valid license. Unauthorized use, copying, or distribution, or unlawful handling of personal data, may result in legal action under applicable law. (c) EngineerSquare.';

  const assertLegalNotice = async () => {
    // Wait for the expected legal copy to appear. The container can also
    // contain transient text such as "Loading offers…".
    await until(
      window,
      `document.querySelector('.legal-notice')?.textContent.includes(${JSON.stringify(expectedLegalNotice)})`,
      'legal notice text'
    );

    const notice = await window.webContents.executeJavaScript(`(async () => {
      await document.fonts.ready;

      const footers = document.querySelectorAll('.legal-notice');
      const footer = footers[0];

      if (!footer) return { count: 0 };

      const style = getComputedStyle(footer);
      const bounds = footer.getBoundingClientRect();
      const fullText = footer.textContent || '';
      const expected = ${JSON.stringify(expectedLegalNotice)};
      const index = fullText.indexOf(expected);

      return {
        count: footers.length,
        text: index >= 0
          ? fullText.slice(index, index + expected.length)
          : fullText,
        size: style.fontSize,
        family: style.fontFamily,
        color: style.color,
        align: style.textAlign,
        loaded: document.fonts.check('9px "Preclinic Legal Inter"'),
        bottom: bounds.bottom,
        left: bounds.left,
        right: bounds.right,
        viewport: innerHeight,
        width: innerWidth
      };
    })()`);

    assert.equal(notice.count, 1, 'one legal footer on each screen');
    assert.equal(notice.text, expectedLegalNotice);
    assert.equal(notice.size, '9px');
    assert.ok(notice.family.includes('Preclinic Legal Inter'));
    assert.equal(notice.loaded, true, 'bundled Inter font loads offline');
    assert.equal(notice.color, 'rgb(82, 96, 121)');
    assert.equal(notice.align, 'center');
    assert.ok(
      Math.abs(notice.bottom - notice.viewport) < 1,
      'footer stays at the window bottom'
    );
    assert.ok(
      notice.left >= 0 && notice.right <= notice.width,
      'footer fits the screen'
    );
  };

  const capture = async name => {
    await window.webContents.executeJavaScript(
      `document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))`
    );
    await assertLegalNotice();
    fs.writeFileSync(
      path.join(output, name + '.png'),
      (await window.capturePage()).toPNG()
    );
  };

  await until(window, `document.querySelector('#setup-phone') !== null`, 'initial setup');
  await capture('01-first-run');

  const credentials = {
    first_name: 'Desktop',
    last_name: 'Owner',
    phone: '9123456780',
    email: '',
    pharmacy_name: 'Desktop Test Pharmacy',
    license_number: 'DESKTOP-TEST',
    password: '12345',
    confirm_password: '12345'
  };

  await window.webContents.executeJavaScript(`(() => {
    const values = ${JSON.stringify(credentials)};
    for (const [name, value] of Object.entries(values)) {
      document.querySelector('#setup-' + name).value = value;
    }
    document.querySelector('form').requestSubmit();
  })()`);

  await until(window, `document.querySelector('#login-username') !== null`, 'mobile login screen');
  await capture('02-login');

  const login = async () => {
    await window.webContents.executeJavaScript(`(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;

      for (const [id, value] of [
        ['login-username', ${JSON.stringify(credentials.phone)}],
        ['login-password', ${JSON.stringify(credentials.password)}]
      ]) {
        const input = document.getElementById(id);
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }

      await new Promise(requestAnimationFrame);
      document.querySelector('form').requestSubmit();
    })()`);

    await until(
      window,
      `document.querySelector('.navbar-top') !== null && location.pathname === '/dashboard'`,
      'login and dashboard'
    );
  };

  await login();
  await until(window, `document.querySelector('.dashboard-update')?.textContent.includes('Updated ')`, 'dashboard data');
  await capture('03-dashboard');

  assert.equal(
    await window.webContents.executeJavaScript(`typeof window.require`),
    'undefined'
  );

  const nativeBridge = await window.webContents.executeJavaScript(`({
    desktop: Object.keys(window.pharmaDesktop).sort(),
    googleDrive: Object.keys(window.pharmaDesktop.googleDrive).sort(),
  })`);

  assert.deepEqual(nativeBridge, {
    desktop: ['googleDrive', 'offers', 'resetOwnerPassword'],
    googleDrive: ['backupNow', 'connect', 'disconnect', 'list', 'restore', 'status'],
  });

  const image = await window.webContents.executeJavaScript(
    `fetch('/assets/login-showcase.jpg').then(response => response.status)`
  );
  assert.equal(image, 200);
  assert.equal((await fetch(backend.origin + '/desktop/status')).status, 403);

  let auth = await backend.request('/api/v1/auth/login', {
    method: 'POST',
    body: { mobile: credentials.phone, password: credentials.password }
  });

  const medicine = await backend.request('/api/v1/medicines', {
    method: 'POST',
    bearer: auth.access_token,
    body: {
      name: 'Desktop Medicine',
      sku: 'DESKTOP-1',
      batch_number: 'LOCAL-B1',
      expiry_date: '2035-12-31',
      purchase_price: '5.00',
      selling_price: '10.00',
      gst_rate: '12',
      hsn_code: '3004',
      stock_quantity: 20
    }
  });

  const checkout = {
    request_id: randomUUID(),
    patient_name: 'Desktop Patient',
    customer_mobile: '9876543210',
    items: [{ medicine_id: medicine.id, quantity: 2 }],
    payment: { method: 'cash', tendered: '20', confirmed: true }
  };

  const gstSale = await backend.request('/api/v1/sales/checkout', {
    method: 'POST',
    bearer: auth.access_token,
    body: checkout
  });

  assert.equal(Number(gstSale.total_amount), 20);
  assert.equal(Number(gstSale.tax_amount), 2.14);
  assert.equal(Number(gstSale.subtotal), 17.86);

  await window.loadURL(backend.origin + '/dispense');
  await until(
    window,
    `document.querySelector('[aria-label="Add Desktop Medicine, batch LOCAL-B1"]') !== null`,
    'GST medicine in dispensing'
  );

  await window.webContents.executeJavaScript(
    `document.querySelector('[aria-label="Add Desktop Medicine, batch LOCAL-B1"]').click()`
  );

  await until(
    window,
    `document.querySelector('.dispense-cart')?.textContent.includes('GST 12% included')`,
    'GST-inclusive bill preview'
  );

  await window.webContents.executeJavaScript(
    `document.querySelector('.dispense-totals').scrollIntoView({block:'center'})`
  );
  await capture('07-gst-inclusive-dispensing');

  await window.webContents.executeJavaScript(
    `document.querySelector('[aria-label="Remove Desktop Medicine"]').click()`
  );
  await until(window, `document.querySelector('.dispense-cart-empty') !== null`, 'cleared disposable bill');

  const pages = [
    '/reference-library', '/medicines', '/stock-management', '/suppliers',
    '/orders', '/purchase-orders', '/expiry-alerts', '/users',
    '/settings/company', '/settings/import'
  ];

  for (const route of pages) {
    await window.loadURL(backend.origin + route);
    await until(
      window,
      `document.querySelector('.navbar-top') !== null && document.querySelector('main h1') !== null`,
      route
    );
    await assertLegalNotice();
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
      const transfer = new DataTransfer();
      transfer.items.add(new File(
        [${JSON.stringify(content)}],
        'desktop-' + ${JSON.stringify(kind)} + '.csv',
        { type: 'text/csv' }
      ));
      const input = document.getElementById('import-file');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);

    await window.webContents.executeJavaScript(
      `document.querySelector('.data-import form').requestSubmit()`
    );

    await until(
      window,
      `document.querySelector('.import-review .primary-button') !== null`,
      kind + ' CSV preview'
    );

    await capture('04-import-' + kind);

    await window.webContents.executeJavaScript(
      `document.querySelector('.import-review .primary-button').click()`
    );

    await until(
      window,
      `document.querySelector('.data-import')?.textContent.includes('Imported 1 records successfully')`,
      kind + ' CSV commit'
    );
  };

  await importCsv('suppliers', ['name', 'Desktop Imported Supplier', ''].join(String.fromCharCode(10)));

  for (const kind of ['opening_stock', 'opening_cash']) {
    const sample = await fetch(
      backend.origin + '/api/v1/data-import/templates/' + kind + '?sample=true',
      {
        headers: {
          'X-Pharma-Desktop-Key': backend.key,
          Authorization: 'Bearer ' + auth.access_token
        }
      }
    );

    assert.equal(sample.status, 200);
    await importCsv(kind, await sample.text());
  }

  const reference = await backend.request('/api/v1/reference-library/medicines', {
    bearer: auth.access_token
  });
  assert.equal(reference.supplied_count, 6736);

  const suppliers = await backend.request('/api/v1/suppliers', {
    bearer: auth.access_token
  });

  const order = await backend.request('/api/v1/purchase-orders', {
    method: 'POST',
    bearer: auth.access_token,
    body: {
      request_id: randomUUID(),
      supplier_id: suppliers[0].id,
      currency: 'INR',
      items: [{ medicine_name: 'Desktop New Item', unit: 'bottle', quantity: 2 }]
    }
  });

  assert.equal(order.items[0].medicine_id, null);
  assert.equal(order.status, 'pending_approval');
  assert.equal((await backend.request('/api/v1/medicines', {
    bearer: auth.access_token
  })).length, 2);

  const backup = await backend.request('/desktop/control/backup', {
    method: 'POST',
    control: true
  });
  assert.ok(fs.existsSync(backup.path));

  await backend.stop();
  await launchBackend();
  backend = getBackend();

  assert.equal(backend.setupRequired, false);

  auth = await backend.request('/api/v1/auth/login', {
    method: 'POST',
    body: { mobile: credentials.phone, password: credentials.password }
  });

  const saved = await backend.request('/api/v1/medicines', {
    bearer: auth.access_token
  });

  assert.equal(saved.find(item => item.id === medicine.id).stock_quantity, 18);
  assert.equal(saved.find(item => item.sku === 'EXAMPLE-001').stock_quantity, 25);
  assert.equal((await backend.request('/api/v1/data-import/opening-cash', {
    bearer: auth.access_token
  })).amount, '1000.00');

  assert.equal((await backend.request('/api/v1/purchase-orders', {
    bearer: auth.access_token
  }))[0].items[0].medicine_id, null);

  assert.equal((await backend.request('/api/v1/sales', {
    bearer: auth.access_token
  })).length, 1);

  assert.equal((await backend.request('/api/v1/suppliers', {
    bearer: auth.access_token
  })).length, 1);

  const supplier = (await backend.request('/api/v1/suppliers', {
    bearer: auth.access_token
  }))[0];

  await backend.request(`/api/v1/suppliers/${supplier.id}`, {
    method: 'PUT',
    bearer: auth.access_token,
    body: { name: supplier.name, gstin: '27ABCDE1234F1Z5' }
  });

  await window.loadURL(backend.origin + '/login');
  await until(window, `document.querySelector('#login-username') !== null`, 'sign-in after backend port change');

  await login();
  await window.loadURL(backend.origin + '/suppliers');

  await until(
    window,
    `document.querySelector('.suppliers-table')?.textContent.includes('27ABCDE1234F1Z5')`,
    'supplier GSTIN'
  );
  await capture('08-supplier-gstin');

  await window.loadURL(backend.origin + '/purchase-orders?new=1');

  await until(
    window,
    `document.querySelector('.purchase-order-dialog[open] select option[value="${supplier.id}"]') !== null`,
    'new purchase order catalog'
  );

  await window.webContents.executeJavaScript(`(() => {
    const select = document.querySelector('.purchase-order-dialog[open] select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, '${supplier.id}');
    select.dispatchEvent(new Event('change', { bubbles:true }));

    const search = document.querySelector('.purchase-order-dialog[open] input[type="search"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'Desktop Medicine');
    search.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);

  await until(
    window,
    `Array.from(document.querySelectorAll('.purchase-order-search-results button')).some(button => button.querySelector('strong')?.textContent === 'Desktop Medicine' && button.textContent.includes('LOCAL-B1'))`,
    'PO medicine search'
  );

  await window.webContents.executeJavaScript(
    `Array.from(document.querySelectorAll('.purchase-order-search-results button')).find(button => button.querySelector('strong')?.textContent === 'Desktop Medicine' && button.textContent.includes('LOCAL-B1')).click()`
  );

  await until(
    window,
    `document.querySelector('[aria-label="Free units for Desktop Medicine"]') !== null`,
    'purchase deal inputs'
  );

  await window.webContents.executeJavaScript(`(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;

    for (const [label, value] of [
      ['Quantity','10'], ['Unit cost','100'], ['Free units','1'],
      ['Discount','10'], ['GST','12']
    ]) {
      const input = document.querySelector('[aria-label="' + label + ' for Desktop Medicine"]');
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles:true }));
    }
  })()`);

  await capture('09-purchase-deal-preview');

  await window.webContents.executeJavaScript(
    `document.querySelector('.purchase-order-dialog[open] form').requestSubmit()`
  );

  await until(
    window,
    `document.querySelector('[aria-labelledby="purchase-order-detail-title"][open]')?.textContent.includes('10% discount')`,
    'saved purchase deal'
  );

  const deal = (await backend.request('/api/v1/purchase-orders', {
    bearer: auth.access_token
  }))[0];

  assert.equal(Number(deal.total_amount), 1008);
  assert.equal(deal.items[0].free_quantity, 1);
  assert.equal(deal.supplier_gstin, '27ABCDE1234F1Z5');
  await capture('10-saved-purchase-deal');

  await window.webContents.executeJavaScript(`localStorage.removeItem('erp_session')`);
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

    assert.equal(
      await window.webContents.executeJavaScript(`location.pathname`),
      '/login'
    );

    await window.loadURL(backend.origin + '/forgot-password');
    await until(window, `document.querySelector('.offline-recovery-button') !== null`, 'offline recovery on Forgot password');
    await capture('06-offline-recovery-forgot');

    await window.webContents.executeJavaScript(`window.pharmaDesktop.resetOwnerPassword()`);

    assert.equal(
      await window.webContents.executeJavaScript(`location.pathname`),
      '/forgot-password'
    );

    dialog.showMessageBox = async () => ({ response: 1 });

    await window.webContents.executeJavaScript(
      `document.querySelector('.offline-recovery-button').click()`
    );

    await until(window, `document.querySelector('#reset-password') !== null`, 'offline owner recovery form');
  } finally {
    dialog.showMessageBox = originalDialog;
  }

  await capture('06-local-owner-password-reset');

  credentials.password = 'new55';

  await window.webContents.executeJavaScript(`(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;

    for (const id of ['reset-password', 'reset-confirmation']) {
      const input = document.getElementById(id);
      setter.call(input, 'new55');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    await new Promise(requestAnimationFrame);
    document.querySelector('form').requestSubmit();
  })()`);

  await until(
    window,
    `document.querySelector('.recovery-page')?.textContent.includes('Your password has been reset')`,
    'offline password saved'
  );

  await window.loadURL(backend.origin + '/login');
  await until(window, `document.querySelector('#login-username') !== null`, 'new password sign-in');

  await login();
  await until(window, `document.querySelector('.dashboard-update')?.textContent.includes('Updated ')`, 'persistent dashboard data');
  await capture('05-persistent-dashboard');

  auth = await backend.request('/api/v1/auth/login', {
    method: 'POST',
    body: { mobile: credentials.phone, password: credentials.password }
  });

  const soon = new Date();
  soon.setDate(soon.getDate() + 7);

  const expiry = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;

  await backend.request('/api/v1/medicines', {
    method: 'POST',
    bearer: auth.access_token,
    body: {
      name: 'Footer Expiry Test',
      sku: 'FOOTER-EXPIRY',
      batch_number: 'FOOTER-1',
      expiry_date: expiry,
      purchase_price: '5.00',
      selling_price: '10.00',
      stock_quantity: 1
    }
  });

  await window.loadURL(backend.origin + '/dashboard');
  await until(window, `document.querySelector('.expiry-ticker') !== null`, 'expiry ticker above legal notice');
  await capture('12-expiry-ticker-legal-footer');

  assert.ok(
    await window.webContents.executeJavaScript(
      `document.querySelector('.expiry-ticker').getBoundingClientRect().bottom <= document.querySelector('.legal-notice').getBoundingClientRect().top`
    ),
    'expiry ticker never overlaps the notice'
  );

  window.setMinimumSize(320, 480);
  window.setContentSize(390, 844);

  await until(
    window,
    `innerWidth === 390 && document.querySelector('.sidebar').getBoundingClientRect().right <= 0`,
    'mobile sidebar transition'
  );

  await capture('11-mobile-legal-footer');

  window.setContentSize(1440, 960);

  fs.writeFileSync(
    path.join(output, 'smoke-result.json'),
    JSON.stringify({
      passed: true,
      checks: [
        'HisabPro legal notice, bundled Inter font and bottom alignment across pages and mobile',
        'first-run UI',
        'login UI',
        'superadmin dashboard',
        'renderer isolation',
        'bundled login image',
        'loopback API guard',
        'billing and stock ledger',
        ...pages,
        'supplier CSV preview and commit',
        'sample CSV templates',
        'opening stock import',
        'opening cash import',
        'name-only PO',
        'offline reference library',
        'database backup',
        'GST-inclusive dispensing',
        'supplier GSTIN',
        'purchase discounts and free units',
        'offline recovery on sign-in and Forgot password',
        'native recovery cancellation',
        'offline owner password reset through screen button',
        'persistence after backend restart'
      ],
      platform: process.platform,
      architecture: process.arch,
      version: app.getVersion()
    }, null, 2) + '\n'
  );

  process.stdout.write(`Desktop smoke test passed. Screenshots and report: ${output}\n`);
  app.quit();
}

module.exports = { run };
