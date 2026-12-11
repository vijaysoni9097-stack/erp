const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  GoogleDriveBackup,
  afterUpload,
  decryptBackupFile,
  encryptBackupFile,
} = require('../electron/google-drive-backup.cjs');

function temporaryDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'preclinic-drive-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('encrypted backups round-trip and reject wrong passphrases or modified tags', async t => {
  const directory = temporaryDirectory(t);
  const original = path.join(directory, 'source.sqlite3');
  const encrypted = path.join(directory, 'backup.preclinic');
  const restored = path.join(directory, 'restored.sqlite3');
  const wrongPassphraseOutput = path.join(directory, 'wrong.sqlite3');
  const tampered = path.join(directory, 'tampered.preclinic');
  const tamperedOutput = path.join(directory, 'tampered.sqlite3');
  const data = Buffer.from('local pharmacy database snapshot');
  fs.writeFileSync(original, data);

  await encryptBackupFile(original, encrypted, 'a sufficiently long passphrase');
  await decryptBackupFile(encrypted, restored, 'a sufficiently long passphrase');
  assert.deepEqual(fs.readFileSync(restored), data);

  await assert.rejects(
    decryptBackupFile(encrypted, wrongPassphraseOutput, 'a different long passphrase'),
    /incorrect or this backup is damaged/,
  );
  assert.equal(fs.existsSync(wrongPassphraseOutput), false);

  const bytes = fs.readFileSync(encrypted);
  bytes[bytes.length - 1] ^= 0xff;
  fs.writeFileSync(tampered, bytes);
  await assert.rejects(
    decryptBackupFile(tampered, tamperedOutput, 'a sufficiently long passphrase'),
    /incorrect or this backup is damaged/,
  );
  assert.equal(fs.existsSync(tamperedOutput), false);
});

test('OAuth configuration accepts installed clients and rejects web clients', t => {
  const directory = temporaryDirectory(t);
  const buildDirectory = path.join(directory, 'build');
  fs.mkdirSync(buildDirectory);
  const filename = path.join(buildDirectory, 'google-drive-client.json');
  const service = new GoogleDriveBackup({
    dataDir: directory,
    storageDir: directory,
    project: directory,
    resources: directory,
    packaged: false,
  });

  fs.writeFileSync(filename, JSON.stringify({
    installed: { client_id: 'desktop-id', client_secret: 'desktop-secret' },
  }));
  assert.deepEqual(service.readClientConfig(), {
    clientId: 'desktop-id',
    clientSecret: 'desktop-secret',
  });

  fs.writeFileSync(filename, JSON.stringify({
    web: { client_id: 'web-id', client_secret: 'web-secret' },
  }));
  assert.throws(service.readClientConfig.bind(service), /Google OAuth Desktop app client/);
});

test('successful upload retention keeps two dates per backup set and preserves other computers', () => {
  const files = [
    { id: 'today', date: '2025-03-10', backupSet: 'computer-a' },
    { id: 'yesterday', date: '2025-03-09', backupSet: 'computer-a' },
    { id: 'older', date: '2025-03-08', backupSet: 'computer-a' },
    { id: 'other-computer', date: '2025-03-01', backupSet: 'computer-b' },
    { id: 'invalid-date', date: '2025-02-31', backupSet: 'computer-a' },
  ];

  assert.deepEqual(afterUpload(files, 'computer-a'), ['older']);
});
