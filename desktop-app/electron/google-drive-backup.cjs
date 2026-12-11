const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const zlib = require('node:zlib');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const PRODUCT = 'preclinic-desktop';
const FOLDER_NAME = 'Preclinic Backups';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const MAGIC = Buffer.from('PRECLINIC-DESKTOP-DRIVE-1\n');
const TAG_BYTES = 16;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const CHUNK_BYTES = 8 * 1024 * 1024;
const REMINDER_MS = 7 * 24 * 60 * 60 * 1000;
const RETRY_MS = 15 * 60 * 1000;

class DriveRequestError extends Error {
  constructor(status) {
    super(status === 401
      ? 'Google Drive authorization expired. Disconnect and reconnect your Google account.'
      : status === 403
        ? 'Google Drive denied access. Check that Drive is enabled for your Google account.'
        : status === 404
          ? 'That Google Drive backup is no longer available.'
          : status === 429 || status >= 500
            ? 'Google Drive is temporarily unavailable. Try again later.'
            : `Google Drive request failed (HTTP ${status}).`);
    this.status = status;
  }
}

function localDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function compareFiles(a, b) {
  return b.date.localeCompare(a.date) ||
    String(b.createdTime || '').localeCompare(String(a.createdTime || '')) ||
    String(b.id).localeCompare(String(a.id));
}

function afterUpload(files, backupSet) {
  const ownFiles = files
    .filter(file => file.backupSet === backupSet && isValidDate(file.date))
    .sort(compareFiles);
  const keepDates = new Set();
  for (const file of ownFiles) {
    keepDates.add(file.date);
    if (keepDates.size === 2) break;
  }
  const retained = new Set();
  const remove = [];
  for (const file of ownFiles) {
    if (!keepDates.has(file.date) || retained.has(file.date)) remove.push(file.id);
    else retained.add(file.date);
  }
  return remove;
}

function validatePassphrase(passphrase) {
  if (typeof passphrase !== 'string' || Array.from(passphrase).length < 12 || Array.from(passphrase).length > 256) {
    throw new Error('Use a recovery passphrase between 12 and 256 characters.');
  }
}

async function deriveKey(passphrase, salt) {
  return scrypt(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

async function encryptBackupFile(source, destination, passphrase) {
  validatePassphrase(passphrase);
  const salt = crypto.randomBytes(SALT_BYTES);
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const header = Buffer.concat([MAGIC, salt, nonce]);
  const key = await deriveKey(passphrase, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(header);
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  let created = false;
  try {
    const fd = fs.openSync(destination, 'wx', 0o600);
    fs.closeSync(fd);
    created = true;
    fs.writeFileSync(destination, header);
    await pipeline(
      fs.createReadStream(source),
      zlib.createGzip({ level: 9 }),
      cipher,
      fs.createWriteStream(destination, { flags: 'a', mode: 0o600 }),
    );
    fs.appendFileSync(destination, cipher.getAuthTag(), { mode: 0o600 });
    return destination;
  } catch (error) {
    if (created) fs.rmSync(destination, { force: true });
    throw error;
  } finally {
    key.fill(0);
  }
}

async function decryptBackupFile(source, destination, passphrase) {
  validatePassphrase(passphrase);
  const headerLength = MAGIC.length + SALT_BYTES + NONCE_BYTES;
  const fd = await fs.promises.open(source, 'r');
  let header;
  try {
    header = Buffer.alloc(headerLength);
    const { bytesRead } = await fd.read(header, 0, headerLength, 0);
    if (bytesRead !== headerLength || !header.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new Error('Choose a Preclinic Desktop encrypted Google Drive backup.');
    }
    const stats = await fd.stat();
    if (stats.size < headerLength + TAG_BYTES) {
      throw new Error('The Google Drive backup is incomplete.');
    }
  } finally {
    await fd.close();
  }

  const salt = header.subarray(MAGIC.length, MAGIC.length + SALT_BYTES);
  const nonce = header.subarray(MAGIC.length + SALT_BYTES);
  const key = await deriveKey(passphrase, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(header);
  let pending = Buffer.alloc(0);
  let created = false;
  const splitTag = new Transform({
    transform(chunk, _encoding, callback) {
      pending = Buffer.concat([pending, chunk]);
      if (pending.length <= TAG_BYTES) return callback();
      const ciphertext = pending.subarray(0, pending.length - TAG_BYTES);
      pending = pending.subarray(pending.length - TAG_BYTES);
      try {
        callback(null, decipher.update(ciphertext));
      } catch (error) {
        callback(error);
      }
    },
    flush(callback) {
      try {
        if (pending.length !== TAG_BYTES) throw new Error('The Google Drive backup is incomplete.');
        decipher.setAuthTag(pending);
        callback(null, decipher.final());
      } catch {
        callback(new Error('The recovery passphrase is incorrect or this backup is damaged.'));
      }
    },
  });

  try {
    fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
    const output = fs.openSync(destination, 'wx', 0o600);
    fs.closeSync(output);
    created = true;
    await pipeline(
      fs.createReadStream(source, { start: headerLength }),
      splitTag,
      zlib.createGunzip(),
      fs.createWriteStream(destination, { flags: 'w', mode: 0o600 }),
    );
    return destination;
  } catch (error) {
    if (created) fs.rmSync(destination, { force: true });
    if (error.message === 'The recovery passphrase is incorrect or this backup is damaged.' ||
        error.message === 'The Google Drive backup is incomplete.') throw error;
    if (error.code && !['Z_DATA_ERROR', 'Z_BUF_ERROR'].includes(error.code)) throw error;
    throw new Error('The recovery passphrase is incorrect or this backup is damaged.');
  } finally {
    key.fill(0);
  }
}

async function hashFile(filename) {
  const hash = crypto.createHash('md5');
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

function newState(now = new Date()) {
  return {
    version: 1,
    backupSet: crypto.randomUUID().replaceAll('-', ''),
    connected: false,
    enabledAt: now.toISOString(),
    lastSuccess: null,
    lastAttempt: null,
    folderId: null,
    message: 'Connect your Google Drive to enable daily backups.',
  };
}

function isDue(state, now = new Date()) {
  if (!state.connected) return false;
  if (state.lastSuccess && localDate(state.lastSuccess) >= localDate(now)) return false;
  if (state.lastAttempt && now.getTime() - Date.parse(state.lastAttempt) < RETRY_MS) return false;
  return true;
}

class GoogleDriveBackup {
  constructor({ dataDir, storageDir, project, resources, packaged, safeStorage, shell, getBackend, fetchImpl = globalThis.fetch, now = () => new Date(), log = () => {} }) {
    this.dataDir = dataDir;
    this.storageDir = storageDir;
    this.project = project;
    this.resources = resources;
    this.packaged = packaged;
    this.safeStorage = safeStorage;
    this.shell = shell;
    this.getBackend = getBackend;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.log = log;
    this.statePath = path.join(storageDir, 'state.json');
    this.credentialsPath = path.join(storageDir, 'credentials.protected');
    this.running = null;
    this.paused = false;
    this.timer = null;
  }

  readClientConfig() {
    const filename = this.packaged
      ? path.join(this.resources, 'google-drive-client.json')
      : path.join(this.project, 'build/google-drive-client.json');
    if (!fs.existsSync(filename)) {
      throw new Error('Google Drive is not configured in this build. Contact Engineer Square support.');
    }
    let value;
    try {
      value = JSON.parse(fs.readFileSync(filename, 'utf8'));
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error('The Preclinic Desktop Google Drive configuration is invalid.');
      throw error;
    }
    const client = value?.installed;
    if (!client) {
      throw new Error('Use a Google OAuth Desktop app client for Preclinic. Web client credentials are not supported.');
    }
    if (typeof client.client_id !== 'string' || !client.client_id.trim() ||
        typeof client.client_secret !== 'string' || !client.client_secret.trim()) {
      throw new Error('Google Drive is not configured in this build. Contact Engineer Square support.');
    }
    return { clientId: client.client_id, clientSecret: client.client_secret };
  }

  readState() {
    if (!fs.existsSync(this.statePath)) return newState(this.now());
    let state;
    try {
      state = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error('Google Drive settings are damaged. Contact support before deleting them.');
      throw error;
    }
    if (state.version !== 1 || typeof state.backupSet !== 'string' ||
        !/^[a-f0-9]{32}$/.test(state.backupSet) || typeof state.connected !== 'boolean' ||
        typeof state.enabledAt !== 'string' || !Number.isFinite(Date.parse(state.enabledAt)) ||
        (state.lastSuccess !== null && (!Number.isFinite(Date.parse(state.lastSuccess)) || typeof state.lastSuccess !== 'string')) ||
        (state.lastAttempt !== null && (!Number.isFinite(Date.parse(state.lastAttempt)) || typeof state.lastAttempt !== 'string')) ||
        (state.folderId !== null && typeof state.folderId !== 'string') || typeof state.message !== 'string') {
      throw new Error('Google Drive settings are damaged. Contact support before deleting them.');
    }
    return state;
  }

  writePrivate(filename, bytes) {
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    const temporary = `${filename}.${crypto.randomUUID()}.tmp`;
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, bytes);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(temporary, filename);
    } catch (error) {
      fs.rmSync(temporary, { force: true });
      throw error;
    }
  }

  saveState(state) {
    this.writePrivate(this.statePath, Buffer.from(JSON.stringify(state)));
  }

  encryptionAvailable() {
    return Boolean(this.safeStorage?.isEncryptionAvailable?.());
  }

  saveCredentials(credentials) {
    if (!this.encryptionAvailable()) throw new Error('Secure storage is unavailable on this computer. Google Drive was not connected.');
    const encrypted = this.safeStorage.encryptString(JSON.stringify(credentials));
    this.writePrivate(this.credentialsPath, encrypted);
  }

  readCredentials() {
    if (!this.encryptionAvailable()) throw new Error('Secure storage is unavailable. Reconnect Google Drive on this computer.');
    if (!fs.existsSync(this.credentialsPath)) throw new Error('Reconnect Google Drive to continue.');
    let credentials;
    try {
      credentials = JSON.parse(this.safeStorage.decryptString(fs.readFileSync(this.credentialsPath)));
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error('Google Drive credentials are damaged. Reconnect your account.');
      throw error;
    }
    if (typeof credentials.refreshToken !== 'string' || typeof credentials.passphrase !== 'string') {
      throw new Error('Google Drive credentials are damaged. Reconnect your account.');
    }
    return credentials;
  }

  status() {
    const state = this.readState();
    let configurationError = '';
    try {
      this.readClientConfig();
    } catch (error) {
      configurationError = error.message;
    }
    const secureStorageAvailable = this.encryptionAvailable();
    const message = configurationError || (!secureStorageAvailable
      ? 'Secure storage is unavailable on this computer. Google Drive cannot be connected safely.'
      : state.connected && !fs.existsSync(this.credentialsPath)
        ? 'Reconnect Google Drive to continue.'
        : state.message);
    const baseline = state.lastSuccess || state.enabledAt;
    return {
      connected: state.connected,
      configured: !configurationError && secureStorageAvailable,
      lastSuccess: state.lastSuccess,
      message,
      needsReminder: state.connected && this.now().getTime() - Date.parse(baseline) >= REMINDER_MS,
    };
  }

  startSchedule() {
    if (this.timer) return;
    const run = () => {
      this.runBackup(false).catch(error => this.log(`Google Drive backup: ${error.message}\n`));
    };
    run();
    this.timer = setInterval(run, 5 * 60 * 1000);
  }

  stopSchedule() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  pauseSchedule() {
    this.paused = true;
  }

  resumeSchedule() {
    this.paused = false;
  }

  async _authorizationCode(config) {
    const state = crypto.randomBytes(32).toString('base64url');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    let resolveCode;
    let rejectCode;
    const callback = new Promise((resolve, reject) => {
      resolveCode = resolve;
      rejectCode = reject;
    });
    callback.catch(() => {});
    const server = http.createServer((request, response) => {
      if (request.method !== 'GET') {
        response.writeHead(405, { 'Cache-Control': 'no-store' }).end();
        return;
      }
      const callbackUrl = new URL(request.url, 'http://127.0.0.1');
      if (callbackUrl.pathname !== '/' || callbackUrl.searchParams.get('state') !== state) {
        response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
          .end('Invalid Google Drive response. Return to Preclinic Desktop.');
        return;
      }
      const oauthError = callbackUrl.searchParams.get('error');
      if (oauthError) {
        response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
          .end('Google Drive connection was not completed. Return to Preclinic Desktop.');
        rejectCode(new Error(oauthError === 'access_denied'
          ? 'Google Drive connection was cancelled.'
          : 'Google Drive could not complete the connection.'));
        return;
      }
      const code = callbackUrl.searchParams.get('code');
      if (!code) {
        response.writeHead(400, { 'Cache-Control': 'no-store' }).end('Google did not return an authorization code.');
        rejectCode(new Error('Google did not return an authorization code.'));
        return;
      }
      response.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      }).end('Google Drive connected. Return to Preclinic Desktop.');
      resolveCode(code);
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('Could not start the secure Google sign-in listener.');
    }
    const redirectUri = `http://127.0.0.1:${address.port}/`;
    const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorization.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/drive.file',
      access_type: 'offline',
      prompt: 'consent select_account',
      state,
      code_challenge_method: 'S256',
      code_challenge: challenge,
    }).toString();
    const timeout = setTimeout(() => rejectCode(new Error('Google Drive connection timed out. Try again.')), 5 * 60 * 1000);
    try {
      await this.shell.openExternal(authorization.toString());
      return { code: await callback, verifier, redirectUri };
    } finally {
      clearTimeout(timeout);
      await new Promise(resolve => server.close(resolve));
    }
  }

  async _tokenRequest(parameters) {
    let response;
    try {
      response = await this.fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(parameters),
        redirect: 'manual',
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new Error('Cannot reach Google sign-in. Check the internet connection and try again.');
    }
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error('Google sign-in returned an invalid response.');
    }
    if (!response.ok) {
      throw new Error(data.error === 'invalid_grant'
        ? 'Google Drive authorization expired. Disconnect and reconnect your Google account.'
        : 'Google sign-in failed. Check the Desktop app OAuth client and try again.');
    }
    return data;
  }

  async connect(passphrase) {
    if (this.running) throw new Error('Wait for the current Google Drive backup to finish before connecting.');
    validatePassphrase(passphrase);
    if (!this.encryptionAvailable()) throw new Error('Secure storage is unavailable on this computer. Google Drive cannot be connected safely.');
    const config = this.readClientConfig();
    const { code, verifier, redirectUri } = await this._authorizationCode(config);
    const tokens = await this._tokenRequest({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });
    if (typeof tokens.refresh_token !== 'string' || !tokens.refresh_token) {
      throw new Error('Google did not allow offline backups. Reconnect and allow Google Drive access.');
    }
    const state = this.readState();
    this.saveCredentials({ refreshToken: tokens.refresh_token, passphrase });
    state.connected = true;
    state.enabledAt ||= this.now().toISOString();
    state.message = 'Google Drive connected. Daily backups are enabled.';
    this.saveState(state);
    return this.status();
  }

  disconnect() {
    if (this.running) throw new Error('Wait for the current Google Drive backup to finish before disconnecting.');
    const state = this.readState();
    fs.rmSync(this.credentialsPath, { force: true });
    state.connected = false;
    state.message = 'Google Drive disconnected on this computer. Existing Drive backups were kept.';
    this.saveState(state);
    return this.status();
  }

  async _request(url, token, options = {}) {
    let response;
    try {
      response = await this.fetchImpl(url, {
        ...options,
        headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` },
        redirect: 'manual',
        signal: options.signal || AbortSignal.timeout(120_000),
      });
    } catch {
      throw new Error('Cannot reach Google Drive. Check the internet connection and try again.');
    }
    if (!response.ok) throw new DriveRequestError(response.status);
    return response;
  }

  async _json(url, token, options) {
    const response = await this._request(url, token, options);
    try {
      return await response.json();
    } catch {
      throw new Error('Google Drive returned an invalid response.');
    }
  }

  async _accessToken() {
    const config = this.readClientConfig();
    const credentials = this.readCredentials();
    const tokens = await this._tokenRequest({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: 'refresh_token',
    });
    if (typeof tokens.access_token !== 'string' || !tokens.access_token) {
      throw new Error('Google Drive authorization expired. Disconnect and reconnect your Google account.');
    }
    if (tokens.refresh_token && tokens.refresh_token !== credentials.refreshToken) {
      this.saveCredentials({ ...credentials, refreshToken: tokens.refresh_token });
    }
    return tokens.access_token;
  }

  async _listFiles(token, query) {
    const files = [];
    let pageToken = '';
    do {
      const url = new URL(API);
      url.searchParams.set('q', query);
      url.searchParams.set('pageSize', '100');
      url.searchParams.set('fields', 'nextPageToken,files(id,name,createdTime,appProperties,size,md5Checksum,mimeType,parents)');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const data = await this._json(url.toString(), token);
      if (!Array.isArray(data.files)) throw new Error('Google Drive returned an invalid file list.');
      files.push(...data.files);
      pageToken = data.nextPageToken || '';
    } while (pageToken);
    return files;
  }

  async _folder(token, state) {
    if (state.folderId) {
      try {
        const found = await this._json(`${API}/${encodeURIComponent(state.folderId)}?fields=id,name,mimeType,appProperties,trashed`, token);
        if (found.mimeType === FOLDER_MIME && found.trashed !== true &&
            found.appProperties?.product === PRODUCT) return state.folderId;
      } catch (error) {
        if (!(error instanceof DriveRequestError) || error.status !== 404) throw error;
      }
      state.folderId = null;
      this.saveState(state);
    }
    const query = `trashed=false and 'me' in owners and mimeType='${FOLDER_MIME}' and name='${FOLDER_NAME}' and appProperties has { key='product' and value='${PRODUCT}' }`;
    const matches = await this._listFiles(token, query);
    let folder = matches.find(item => item.mimeType === FOLDER_MIME && item.appProperties?.product === PRODUCT);
    if (!folder) {
      folder = await this._json(`${API}?fields=id,name,mimeType,appProperties`, token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME, appProperties: { product: PRODUCT } }),
      });
    }
    if (typeof folder.id !== 'string' || folder.mimeType !== FOLDER_MIME) throw new Error('Google Drive did not create the Preclinic backup folder.');
    state.folderId = folder.id;
    this.saveState(state);
    return folder.id;
  }

  async listBackups() {
    const state = this.readState();
    if (!state.connected) throw new Error('Connect your Google Drive first.');
    const token = await this._accessToken();
    const folderId = await this._folder(token, state);
    const query = `'${folderId.replaceAll("'", "\\'")}' in parents and 'me' in owners and trashed=false and appProperties has { key='product' and value='${PRODUCT}' }`;
    const files = await this._listFiles(token, query);
    return files
      .filter(file => file.appProperties?.product === PRODUCT && isValidDate(file.appProperties?.backupDate || ''))
      .map(file => ({
        id: file.id,
        name: file.name,
        date: file.appProperties.backupDate,
        createdTime: file.createdTime || '',
        backupSet: file.appProperties.backupSet || '',
      }))
      .sort(compareFiles)
      .slice(0, 50)
      .map(({ id, name, date, createdTime }) => ({ id, name, date, createdTime }));
  }

  async _deleteFiles(token, ids) {
    for (const id of ids) {
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Invalid Google Drive file identifier.');
      await this._request(`${API}/${encodeURIComponent(id)}`, token, { method: 'DELETE' });
    }
  }

  async _uploadFile(token, folderId, filename, backupDate, backupSet) {
    const stat = fs.statSync(filename);
    const metadata = {
      name: `Preclinic-${backupDate}.preclinic`,
      mimeType: 'application/octet-stream',
      parents: [folderId],
      appProperties: { product: PRODUCT, backupSet, backupDate },
    };
    const start = await this._request(`${UPLOAD_API}?uploadType=resumable&fields=id,name,size,md5Checksum,appProperties,createdTime`, token, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Upload-Content-Type': 'application/octet-stream',
        'X-Upload-Content-Length': String(stat.size),
      },
      body: JSON.stringify(metadata),
    });
    const location = start.headers.get('location');
    if (!location) throw new Error('Google Drive did not return an upload address.');
    const uploadUrl = new URL(location);
    if (uploadUrl.protocol !== 'https:' || uploadUrl.hostname !== 'www.googleapis.com' ||
        !uploadUrl.pathname.startsWith('/upload/drive/v3/files')) {
      throw new Error('Google Drive returned an invalid upload address.');
    }

    const file = await fs.promises.open(filename, 'r');
    let uploaded;
    try {
      for (let offset = 0; offset < stat.size; offset += CHUNK_BYTES) {
        const length = Math.min(CHUNK_BYTES, stat.size - offset);
        const chunk = Buffer.alloc(length);
        const { bytesRead } = await file.read(chunk, 0, length, offset);
        if (bytesRead !== length) throw new Error('The encrypted backup changed during upload.');
        const end = offset + length - 1;
        const response = await this._request(uploadUrl.toString(), token, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(length),
            'Content-Range': `bytes ${offset}-${end}/${stat.size}`,
          },
          body: chunk,
        }).catch(error => {
          if (error instanceof DriveRequestError && error.status === 308) return { resumable: true };
          throw error;
        });
        if (response.resumable) continue;
        if (offset + length !== stat.size) throw new Error('Google Drive finished the upload before all backup data was sent.');
        try {
          uploaded = await response.json();
        } catch {
          throw new Error('Google Drive returned an invalid upload receipt.');
        }
      }
    } finally {
      await file.close();
    }
    if (!uploaded || uploaded.size !== String(stat.size) || typeof uploaded.id !== 'string') {
      throw new Error('Google Drive did not verify the uploaded backup size.');
    }
    const checksum = await hashFile(filename);
    if (uploaded.md5Checksum !== checksum) throw new Error('Google Drive backup checksum verification failed.');
    return {
      id: uploaded.id,
      date: backupDate,
      createdTime: uploaded.createdTime || this.now().toISOString(),
      backupSet: uploaded.appProperties?.backupSet || backupSet,
    };
  }

  async _downloadFile(token, fileId, destination, expectedSize, expectedChecksum) {
    let url = `${API}/${encodeURIComponent(fileId)}?alt=media`;
    let response;
    for (let redirects = 0; redirects <= 3; redirects++) {
      const headers = redirects === 0 ? { Authorization: `Bearer ${token}` } : {};
      try {
        response = await this.fetchImpl(url, {
          headers,
          redirect: 'manual',
          signal: AbortSignal.timeout(120_000),
        });
      } catch {
        throw new Error('Cannot download the Google Drive backup. Check the internet connection and try again.');
      }
      if (response.status < 300 || response.status >= 400) break;
      const location = response.headers.get('location');
      if (!location || redirects === 3) throw new Error('Google Drive returned an invalid download address.');
      const next = new URL(location, url);
      const host = next.hostname;
      const trusted = host === 'www.googleapis.com' || host === 'drive.google.com' ||
        host === 'drive.usercontent.google.com' || host.endsWith('.googleusercontent.com');
      if (next.protocol !== 'https:' || !trusted) throw new Error('Google Drive returned an untrusted download address.');
      url = next.toString();
    }
    if (!response?.ok) throw new DriveRequestError(response?.status || 500);
    const handle = await fs.promises.open(destination, 'wx', 0o600);
    await handle.close();
    try {
      await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(destination, { flags: 'w', mode: 0o600 }));
      const stat = fs.statSync(destination);
      if (stat.size !== Number(expectedSize) || await hashFile(destination) !== expectedChecksum) {
        throw new Error('The downloaded Google Drive backup failed its integrity check.');
      }
    } catch (error) {
      fs.rmSync(destination, { force: true });
      throw error;
    }
    return destination;
  }

  async downloadAndDecrypt(fileId, passphrase) {
    validatePassphrase(passphrase);
    if (typeof fileId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(fileId)) throw new Error('Invalid Google Drive file identifier.');
    const backups = await this.listBackups();
    const selected = backups.find(file => file.id === fileId);
    if (!selected) throw new Error('That backup is not available in the connected Google account.');
    const state = this.readState();
    const token = await this._accessToken();
    const folderId = await this._folder(token, state);
    const metadata = await this._json(`${API}/${encodeURIComponent(fileId)}?fields=id,name,size,md5Checksum,appProperties,parents`, token);
    if (metadata.id !== fileId || !metadata.parents?.includes(folderId) ||
        metadata.appProperties?.product !== PRODUCT || metadata.name !== selected.name) {
      throw new Error('That file is not a verified Preclinic Desktop backup.');
    }
    const temporaryDirectory = path.join(this.storageDir, 'pending');
    fs.mkdirSync(temporaryDirectory, { recursive: true, mode: 0o700 });
    const encrypted = path.join(temporaryDirectory, `${crypto.randomUUID()}.preclinic`);
    const restored = path.join(temporaryDirectory, `${crypto.randomUUID()}.sqlite3`);
    try {
      await this._downloadFile(token, fileId, encrypted, metadata.size, metadata.md5Checksum);
      await decryptBackupFile(encrypted, restored, passphrase);
      return restored;
    } catch (error) {
      fs.rmSync(encrypted, { force: true });
      fs.rmSync(restored, { force: true });
      throw error;
    } finally {
      fs.rmSync(encrypted, { force: true });
    }
  }

  async runBackup(force = false) {
    if (this.paused) {
      if (force) throw new Error('Wait until database maintenance is complete before backing up.');
      return null;
    }
    if (this.running) {
      if (force) throw new Error('A Google Drive backup is already in progress.');
      return null;
    }
    const state = this.readState();
    if (!state.connected) return null;
    const now = this.now();
    if (!force && !isDue(state, now)) return null;
    this.running = this._runBackup(state, now).finally(() => { this.running = null; });
    return this.running;
  }

  async _runBackup(state, now) {
    let snapshotPath = '';
    let encryptedPath = '';
    let uploaded = false;
    let cleanupError = null;
    state.lastAttempt = now.toISOString();
    state.message = 'Creating an encrypted Google Drive backup…';
    this.saveState(state);
    try {
      const backend = this.getBackend();
      if (!backend) throw new Error('The local database is not ready. Restart Preclinic and try again.');
      const token = await this._accessToken();
      const folderId = await this._folder(token, state);
      const snapshot = await backend.request('/desktop/control/backup', { method: 'POST', control: true });
      snapshotPath = this._validateSnapshotPath(snapshot.path);
      encryptedPath = path.join(this.storageDir, 'pending', `${crypto.randomUUID()}.preclinic`);
      await encryptBackupFile(snapshotPath, encryptedPath, this.readCredentials().passphrase);

      const today = localDate(now);
      const query = `'${folderId.replaceAll("'", "\\'")}' in parents and 'me' in owners and trashed=false and appProperties has { key='product' and value='${PRODUCT}' }`;
      const newFile = await this._uploadFile(token, folderId, encryptedPath, today, state.backupSet);
      uploaded = true;
      state.lastSuccess = now.toISOString();

      try {
        const afterUploadFiles = await this._listFiles(token, query);
        const candidates = afterUploadFiles.map(file => ({
          id: file.id,
          date: file.appProperties?.backupDate || '',
          backupSet: file.appProperties?.backupSet || '',
          createdTime: file.createdTime || '',
        }));
        if (!candidates.some(file => file.id === newFile.id)) candidates.push(newFile);
        await this._deleteFiles(token, afterUpload(candidates, state.backupSet));
        state.message = 'Google Drive backup verified. Daily backups are enabled.';
      } catch (error) {
        state.message = `Backup verified, but older Drive copies could not be cleaned up: ${error.message}`;
        throw error;
      }
    } catch (error) {
      state.message = uploaded
        ? `Backup verified, but cleanup failed: ${error.message}`
        : `Google Drive backup failed: ${error.message}`;
      throw error;
    } finally {
      for (const filename of [snapshotPath, encryptedPath]) {
        if (!filename) continue;
        try {
          fs.rmSync(filename, { force: true });
        } catch (error) {
          cleanupError ||= error;
        }
      }
      if (cleanupError) {
        state.message = uploaded
          ? `Backup verified, but a temporary local backup could not be removed: ${cleanupError.message}`
          : `Google Drive backup failed and a temporary local backup could not be removed: ${cleanupError.message}`;
        this.log(`Google Drive temporary-file cleanup: ${cleanupError.message}\n`);
      }
      this.saveState(state);
    }
    if (cleanupError) throw new Error(state.message);
    return { success: true, lastSuccess: state.lastSuccess };
  }

  _validateSnapshotPath(filename) {
    if (typeof filename !== 'string' || !path.isAbsolute(filename)) throw new Error('The local database did not create a valid backup.');
    const backupsDirectory = path.resolve(this.dataDir, 'backups');
    const resolved = path.resolve(filename);
    const relative = path.relative(backupsDirectory, resolved);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative) ||
        !/^manual-\d{8}T\d+Z\.sqlite3$/.test(path.basename(resolved))) {
      throw new Error('The local database returned an unexpected backup path.');
    }
    const stat = fs.lstatSync(resolved);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('The local database backup is not a regular file.');
    return resolved;
  }
}

module.exports = {
  GoogleDriveBackup,
  afterUpload,
  decryptBackupFile,
  encryptBackupFile,
  isDue,
  isValidDate,
  localDate,
};
