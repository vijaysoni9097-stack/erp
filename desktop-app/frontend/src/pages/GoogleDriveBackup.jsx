import React, { useCallback, useEffect, useState } from 'react';
import { readSession } from '../services/api';

function desktopDrive() {
  return window.pharmaDesktop?.googleDrive;
}

function displayError(error) {
  return error instanceof Error ? error.message : 'Google Drive could not complete the request.';
}

function GoogleDriveBackup() {
  const [status, setStatus] = useState(null);
  const [backups, setBackups] = useState([]);
  const [selectedBackup, setSelectedBackup] = useState('');
  const [connectPassphrase, setConnectPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const isDesktop = Boolean(desktopDrive());

  const refreshStatus = useCallback(async () => {
    const token = readSession()?.access_token;
    if (!token) throw new Error('Sign in again before managing Google Drive backups.');
    const drive = desktopDrive();
    if (!drive) throw new Error('Google Drive backup is available only in the Preclinic desktop app.');
    setStatus(await drive.status(token));
  }, []);

  const refreshBackups = useCallback(async () => {
    const token = readSession()?.access_token;
    if (!token) throw new Error('Sign in again before managing Google Drive backups.');
    const drive = desktopDrive();
    if (!drive) throw new Error('Google Drive backup is available only in the Preclinic desktop app.');
    const files = await drive.list(token);
    setBackups(files);
    setSelectedBackup(current => files.some(file => file.id === current) ? current : files[0]?.id || '');
  }, []);

  useEffect(() => {
    let active = true;
    const check = () => {
      const token = readSession()?.access_token;
      const drive = desktopDrive();
      if (!token || !drive) return;
      drive.status(token)
        .then(value => { if (active) setStatus(value); })
        .catch(cause => { if (active) setError(displayError(cause)); });
    };
    check();
    const timer = setInterval(check, 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!status?.connected) return;
    refreshBackups().catch(cause => setError(displayError(cause)));
  }, [status?.connected, refreshBackups]);

  async function perform(action, successMessage) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await action();
      setNotice(result?.cancelled ? 'Restore cancelled. Your local data was not changed.' : successMessage);
      await refreshStatus();
    } catch (cause) {
      setError(displayError(cause));
      try {
        await refreshStatus();
      } catch (refreshError) {
        setError(`${displayError(cause)} ${displayError(refreshError)}`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function connect(event) {
    event.preventDefault();
    if (connectPassphrase !== confirmPassphrase) {
      setError('The recovery passphrases do not match.');
      return;
    }
    const passphrase = connectPassphrase;
    setConnectPassphrase('');
    setConfirmPassphrase('');
    await perform(async () => {
      const token = readSession()?.access_token;
      if (!token) throw new Error('Sign in again before connecting Google Drive.');
      const drive = desktopDrive();
      await drive.connect(token, passphrase);
      await refreshBackups();
    }, 'Google Drive connected and the first encrypted backup was verified.');
  }

  async function backupNow() {
    await perform(async () => {
      const token = readSession()?.access_token;
      if (!token) throw new Error('Sign in again before backing up.');
      await desktopDrive().backupNow(token);
      await refreshBackups();
    }, 'The encrypted Google Drive backup was verified.');
  }

  async function disconnect() {
    if (!window.confirm('Disconnect Google Drive on this computer? Existing Drive backups will be kept.')) return;
    await perform(async () => {
      const token = readSession()?.access_token;
      if (!token) throw new Error('Sign in again before disconnecting Google Drive.');
      await desktopDrive().disconnect(token);
      setBackups([]);
      setSelectedBackup('');
    }, 'Google Drive was disconnected on this computer. Existing Drive backups were kept.');
  }

  async function restore(event) {
    event.preventDefault();
    if (!selectedBackup) {
      setError('Refresh the list and choose a Google Drive backup to restore.');
      return;
    }
    const passphrase = restorePassphrase;
    setRestorePassphrase('');
    await perform(async () => {
      const token = readSession()?.access_token;
      if (!token) throw new Error('Sign in again before restoring a backup.');
      const result = await desktopDrive().restore(token, selectedBackup, passphrase);
      if (!result?.cancelled) setBackups([]);
      return result;
    }, 'The backup was restored. Sign in again to continue.');
  }

  return (
    <>
      <h2>Google Drive Backup</h2>
      {!isDesktop && <p role="alert">Google Drive backup is available only in the Preclinic desktop app.</p>}
      <div className="settings-section">
        <p>
          Connect your own Google account. Preclinic encrypts a consistent copy of this computer’s
          database before uploading it. Automatic backups run once per local calendar day while
          Preclinic is open and catch up when you reopen the app.
        </p>
        <p role="status">{status?.message || (isDesktop ? 'Checking Google Drive settings…' : 'Desktop app required.')}</p>
        {status?.lastSuccess && (
          <p>Last verified backup: {new Date(status.lastSuccess).toLocaleString()}</p>
        )}
        {status?.needsReminder && (
          <p role="alert">No verified Google Drive backup in the last seven days. Check the internet connection and retry.</p>
        )}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </div>

      {!status?.connected ? (
        <form className="settings-section" onSubmit={connect}>
          <div className="field-group">
            <label htmlFor="drive-connect-passphrase">Recovery passphrase</label>
            <input
              id="drive-connect-passphrase"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={256}
              value={connectPassphrase}
              onChange={event => setConnectPassphrase(event.target.value)}
              disabled={busy || !status?.configured}
              required
            />
          </div>
          <div className="field-group">
            <label htmlFor="drive-confirm-passphrase">Confirm recovery passphrase</label>
            <input
              id="drive-confirm-passphrase"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={256}
              value={confirmPassphrase}
              onChange={event => setConfirmPassphrase(event.target.value)}
              disabled={busy || !status?.configured}
              required
            />
          </div>
          <p>
            Keep this passphrase safe and separate from this computer. It is needed to restore
            a Drive backup on any computer; lost passphrases cannot be recovered. Preclinic
            protects it on this computer so daily backups can run without asking again.
          </p>
          <div className="form-actions">
            <button type="submit" className="primary-button" disabled={busy || !status?.configured}>
              {busy ? 'Connecting…' : 'Connect Google Drive'}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="settings-section">
            <p>Drive keeps the latest two successful backup days for this computer. Backups from another computer can also be restored here.</p>
            <div className="form-actions">
              <button type="button" className="primary-button" onClick={backupNow} disabled={busy}>
                {busy ? 'Working…' : 'Back up now'}
              </button>
              <button type="button" className="secondary-button" onClick={() => perform(refreshBackups, 'Google Drive backup list refreshed.')} disabled={busy}>
                Refresh backups
              </button>
              <button type="button" className="secondary-button" onClick={disconnect} disabled={busy}>
                Disconnect Google Drive
              </button>
            </div>
          </div>

          <form className="settings-section" onSubmit={restore}>
            <h3>Restore from Google Drive</h3>
            <div className="settings-row">
              <div className="field-group">
                <label htmlFor="drive-backup-file">Backup file</label>
                <select
                  id="drive-backup-file"
                  value={selectedBackup}
                  onChange={event => setSelectedBackup(event.target.value)}
                  disabled={busy || backups.length === 0}
                >
                  {backups.length === 0 && <option value="">Refresh backups to list available files</option>}
                  {backups.map(file => <option key={file.id} value={file.id}>{file.name}</option>)}
                </select>
              </div>
              <div className="field-group">
                <label htmlFor="drive-restore-passphrase">Recovery passphrase</label>
                <input
                  id="drive-restore-passphrase"
                  type="password"
                  autoComplete="current-password"
                  minLength={12}
                  maxLength={256}
                  value={restorePassphrase}
                  onChange={event => setRestorePassphrase(event.target.value)}
                  disabled={busy}
                  required
                />
              </div>
            </div>
            <p className="muted">Restoring replaces this computer’s local data. Preclinic will ask you to confirm before it changes anything.</p>
            <div className="form-actions">
              <button type="submit" className="secondary-button" disabled={busy || !selectedBackup}>
                Restore selected backup
              </button>
            </div>
          </form>
        </>
      )}
    </>
  );
}

export default GoogleDriveBackup;
