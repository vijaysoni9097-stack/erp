import { useState } from 'react';

export default function OfflinePasswordRecovery() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!window.pharmaDesktop?.resetOwnerPassword) return null;

  async function recover() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await window.pharmaDesktop.resetOwnerPassword();
    } catch {
      setError('Unable to open recovery. Try File → Reset Local Owner Password.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="offline-recovery" aria-label="Offline password recovery">
    <h3>No internet or email?</h3>
    <p>Reset the installation owner’s password on this computer. Other employees can ask their superadmin to reset their password.</p>
    <button type="button" className="offline-recovery-button" disabled={busy} onClick={recover}>
      {busy ? 'Opening recovery…' : 'Offline owner password reset'}
    </button>
    {error && <p role="alert">{error}</p>}
  </section>;
}
