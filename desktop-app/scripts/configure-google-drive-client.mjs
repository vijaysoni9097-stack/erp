import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { root } from './common.mjs';

const required = process.argv.includes('--required');
const clientJson = process.env.PRECLINIC_DESKTOP_GOOGLE_DRIVE_CLIENT_JSON;
const destination = path.join(root, 'build/google-drive-client.json');
let contents;

if (clientJson) {
  let configuration;
  try {
    configuration = JSON.parse(clientJson);
  } catch {
    throw new Error('The desktop Google Drive OAuth client configuration is not valid JSON.');
  }
  const client = configuration?.installed;
  if (!client || typeof client.client_id !== 'string' || !client.client_id.trim() ||
      typeof client.client_secret !== 'string' || !client.client_secret.trim()) {
    throw new Error('Provide a Google OAuth Desktop app JSON with installed client_id and client_secret fields.');
  }
  contents = `${JSON.stringify(configuration, null, 2)}\n`;
} else if (required) {
  throw new Error('Set the PRECLINIC_DESKTOP_GOOGLE_DRIVE_CLIENT_JSON Actions secret before publishing desktop downloads.');
} else {
  contents = readFileSync(path.join(root, 'resources/google-drive-client.example.json'));
}

mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
writeFileSync(destination, contents, { mode: 0o600 });
chmodSync(destination, 0o600);
console.log(clientJson ? 'Configured desktop Google Drive OAuth client.' : 'Google Drive OAuth is disabled for this build.');
