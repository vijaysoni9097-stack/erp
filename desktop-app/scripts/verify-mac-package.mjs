import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (process.platform !== 'darwin') throw new Error('Verify Mac packages on macOS.');
const archive = path.resolve(process.argv[2] || '');
if (!archive.endsWith('.zip') || !existsSync(archive)) throw new Error('Supply the built Mac ZIP.');
const temporary = mkdtempSync(path.join(os.tmpdir(), 'pre-clinic-signature-check-'));
try {
  execFileSync('/usr/bin/ditto', ['-x', '-k', archive, temporary], { stdio: 'inherit' });
  const applications = readdirSync(temporary).filter(name => name.endsWith('.app'));
  if (applications.length !== 1) throw new Error('Expected one application in the Mac ZIP.');
  const application = path.join(temporary, applications[0]);
  if (!existsSync(path.join(application, 'Contents/_CodeSignature/CodeResources'))) {
    throw new Error('The Mac app has no sealed bundle resources. Refusing an invalid release.');
  }
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', application], { stdio: 'inherit' });
  const identifier = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print:CFBundleIdentifier', path.join(application, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
  if (identifier !== 'com.pharmaerp.desktop') throw new Error('Unexpected Mac application identity.');
  console.log('Mac ZIP: application and nested code signatures verified after extraction.');
  console.log('Ad-hoc signing validates bundle integrity; it does not provide Apple notarization.');
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
