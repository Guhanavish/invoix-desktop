import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  CloudOff,
  HardDrive,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import Modal from './Modal';

function formatDate(value) {
  if (!value) return 'Unknown date';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function formatSize(bytes) {
  const size = Number(bytes || 0);
  if (!size) return '';
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

const notice = (tone) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: 8,
  padding: '10px 12px',
  borderRadius: 8,
  fontSize: 13,
  lineHeight: 1.5,
  marginBottom: 12,
  background: tone === 'danger' ? 'var(--danger-soft)' : tone === 'ok' ? 'var(--success-soft)' : 'var(--accent-soft)',
  color: tone === 'danger' ? 'var(--danger)' : tone === 'ok' ? 'var(--success)' : 'var(--accent-dark)',
});

const RESTORE_STEPS = [
  'Verifying the encrypted backup',
  'Creating a safety copy of this PC',
  'Replacing the books',
  'Restarting Invoix',
];

/**
 * Restore flow shared by Settings and the first-run sign-in screen.
 *
 * If this PC is not connected yet, the dialog offers to connect first. That
 * matters on a new machine: the user signs in with Google, the key file is
 * adopted, and the existing Drive snapshots are listed without anything being
 * uploaded over them.
 *
 * v2 snapshots open with the sync key. Only an older v1 snapshot asks for the
 * passphrase it was created with. When the vault is locked, the dialog asks for
 * the Recovery Key / Sync Key instead of claiming there are no backups.
 */
export default function DriveRestoreDialog({ open, onClose, onRestored, initialFileId = '' }) {
  const [status, setStatus] = useState(null);
  const [snapshots, setSnapshots] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [noticeText, setNoticeText] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [needPassphrase, setNeedPassphrase] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [restored, setRestored] = useState(false);
  const [restoredResult, setRestoredResult] = useState(null);
  const [vaultLocked, setVaultLocked] = useState(false);
  const [unlockKey, setUnlockKey] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const connected = Boolean(status?.connected);

  useEffect(() => {
    if (busy !== 'restore') return undefined;
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const loadSnapshots = async (preferredId) => {
    const result = await window.electronAPI?.driveList();
    if (!result || result.success === false) {
      if (result?.code === 'E_DRIVE_NOT_CONNECTED' || result?.code === 'E_DRIVE_REAUTH') {
        setStatus((current) => ({ ...(current || {}), connected: false }));
        return;
      }
      if (result?.code === 'E_SYNC_KEY_REQUIRED' || result?.code === 'E_VAULT_RECOVERY_REQUIRED') {
        setVaultLocked(true);
        return;
      }
      setError(result?.error || 'Could not read the backups in Google Drive.');
      return;
    }
    const list = result.snapshots || [];
    setSnapshots(list);
    setSelectedId(preferredId || initialFileId || list[0]?.id || '');
  };

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;

    setError('');
    setNoticeText('');
    setSnapshots(null);
    setSelectedId('');
    setPassphrase('');
    setNeedPassphrase(false);
    setConfirming(false);
    setRestored(false);
    setRestoredResult(null);
    setVaultLocked(false);
    setUnlockKey('');
    setUnlockError('');
    setLoading(true);

    (async () => {
      try {
        const current = await window.electronAPI?.driveStatus();
        if (cancelled) return;
        setStatus(current || null);
        if (current?.vaultLocked) setVaultLocked(true);
        if (current?.connected) {
          await loadSnapshots(initialFileId);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not check Google Drive.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialFileId]);

  const handleConnect = async () => {
    setBusy('connect');
    setError('');
    setNoticeText('');
    try {
      const result = await window.electronAPI?.driveConnect({ skipInitialBackup: true });
      if (!result?.success) {
        setError(result?.error || 'Could not connect Google Drive.');
        return;
      }
      setStatus(result.status || null);
      if (result.warning) setNoticeText(result.warning);
      if (result.vaultLocked) {
        // Never fall through to "No backups found" while the vault is locked:
        // the snapshots exist, this PC just cannot read them yet.
        setVaultLocked(true);
        setSnapshots(null);
        return;
      }
      if (result.emptyDrive) {
        setSnapshots([]);
        return;
      }
      if (result.needsLegacyMigration) {
        setNeedPassphrase(true);
        setNoticeText(
          'The newest backup uses the old passphrase format. Enter its passphrase to restore it, or restore an older backup.'
        );
      }
      await loadSnapshots(result.remote?.newest?.id);
    } catch (err) {
      setError(err.message || 'Could not connect Google Drive.');
    } finally {
      setBusy('');
    }
  };

  const handleUnlock = async () => {
    const value = unlockKey.trim();
    if (!value) {
      setUnlockError('Enter your Recovery Key (INVR-…) or Sync Key (INVX-…).');
      return;
    }
    setUnlocking(true);
    setUnlockError('');
    try {
      const payload = value.toUpperCase().startsWith('INVX-')
        ? { syncKeyText: value }
        : { recoveryKey: value };
      const res = await window.electronAPI?.driveUnlockVault?.(payload);
      if (res?.status) setStatus(res.status);
      if (!res?.success) {
        setUnlockError(res?.error || 'Could not unlock the vault with that key.');
        return;
      }
      setVaultLocked(false);
      setUnlockKey('');
      setError('');
      await loadSnapshots();
    } catch (err) {
      setUnlockError(err.message || 'Could not unlock the vault.');
    } finally {
      setUnlocking(false);
    }
  };

  const handleRestore = async () => {
    if (!selectedId) return;
    setBusy('restore');
    setError('');
    try {
      const result = await window.electronAPI?.driveRestore({
        fileId: selectedId,
        passphrase: passphrase.trim() || undefined,
      });
      if (!result?.success) {
        if (result?.code === 'E_BACKUP_PASSPHRASE') {
          setNeedPassphrase(true);
          setError('This is an older backup. Enter the passphrase it was created with.');
        } else if (result?.code === 'E_BACKUP_AUTH') {
          setNeedPassphrase(true);
          setError('That passphrase does not open this backup.');
        } else if (result?.code === 'E_SYNC_KEY_REQUIRED' || result?.code === 'E_VAULT_RECOVERY_REQUIRED') {
          setVaultLocked(true);
          setError('This PC cannot unlock that backup yet. Enter your Recovery Key or Sync Key below.');
        } else {
          setError(result?.error || 'Restore failed.');
        }
        return;
      }
      setRestored(true);
      setRestoredResult(result);
    } catch (err) {
      setError(err.message || 'Restore failed.');
    } finally {
      setBusy('');
    }
  };

  const finishRestore = () => {
    onRestored?.(restoredResult);
    setRestoredResult(null);
  };

  const selected = (snapshots || []).find((snapshot) => snapshot.id === selectedId) || null;
  const selectedIsLegacy = Number(selected?.format) === 1;
  const showPassphrase = !connected || needPassphrase || selectedIsLegacy;
  const restoring = busy === 'restore';

  const footer = restored ? (
    <>
      <button type="button" className="btn btn-secondary" onClick={() => { finishRestore(); onClose(); }}>
        Close
      </button>
      <button
        type="button"
        className="btn btn-primary"
        onClick={async () => {
          finishRestore();
          await window.electronAPI?.driveRestart?.();
        }}
      >
        Restart now
      </button>
    </>
  ) : confirming ? (
    <>
      <button type="button" className="btn btn-secondary" onClick={() => setConfirming(false)} disabled={restoring}>
        Back
      </button>
      <button type="button" className="btn btn-danger" onClick={handleRestore} disabled={restoring}>
        {restoring ? <><Loader2 size={14} className="spin" /> Restoring… {elapsed}s</> : <><RotateCcw size={14} /> Replace and restart</>}
      </button>
    </>
  ) : (
    <>
      <button type="button" className="btn btn-secondary" onClick={onClose}>
        {restoring ? 'Hide' : 'Cancel'}
      </button>
      {connected ? (
        <button
          type="button"
          className="btn btn-primary"
          disabled={!selectedId || Boolean(busy) || vaultLocked}
          onClick={() => setConfirming(true)}
        >
          <CloudDownload size={14} /> Restore this backup
        </button>
      ) : (
        <button type="button" className="btn btn-primary" onClick={handleConnect} disabled={busy === 'connect'}>
          {busy === 'connect' ? <><Loader2 size={14} className="spin" /> Connecting…</> : <><HardDrive size={14} /> Connect Google Drive</>}
        </button>
      )}
    </>
  );

  return (
    <Modal
      open={open}
      onClose={restoring ? () => {} : restored ? () => { finishRestore(); onClose(); } : onClose}
      title="Restore from Google Drive"
      subtitle="Replace this PC's books with an encrypted backup from your own Drive."
      size="modal-lg"
      footer={footer}
    >
      {restored ? (
        <div style={{ textAlign: 'center', padding: '20px 0' }}>
          <CheckCircle2 size={36} color="var(--success)" style={{ marginBottom: 10 }} />
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 16, marginBottom: 6 }}>
            Backup restored
          </div>
          <p style={{ fontSize: 13, color: 'var(--stone)', margin: 0 }}>
            Invoix restarts automatically in a few seconds. Your previous database was saved as a safety copy in
            the app data folder.
          </p>
        </div>
      ) : (
        <>
          {loading && (
            <div style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>
              <Loader2 size={14} className="spin" style={{ marginRight: 6 }} /> Checking Google Drive…
            </div>
          )}

          {restoring && (
            <div style={{ ...notice('warn'), display: 'block' }} aria-live="polite">
              <div style={{ fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Loader2 size={14} className="spin" /> Restoring backup… {elapsed}s
              </div>
              <div style={{ display: 'grid', gap: 3 }}>
                {RESTORE_STEPS.map((step, index) => (
                  <div key={step} style={{ fontSize: 12, opacity: index === 0 ? 1 : 0.6 }}>
                    {index === 0 ? '…' : '·'} {step}
                  </div>
                ))}
              </div>
              <div style={{ fontSize: 12, marginTop: 6, opacity: 0.8 }}>
                You can hide this window: the restore finishes in the background and Invoix restarts.
              </div>
            </div>
          )}

          {!loading && !connected && (
            <div style={{ ...notice('warn'), display: 'block' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, marginBottom: 4 }}>
                <ShieldCheck size={15} /> Connect the Google account that holds your backups
              </div>
              Sign in with Google. Invoix adopts the sync key stored in Drive, then lists the encrypted backups.
              Nothing on this PC is uploaded over your existing backups.
            </div>
          )}

          {vaultLocked && !restored && (
            <div style={{ ...notice('warn'), display: 'block' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, marginBottom: 4 }}>
                <KeyRound size={15} /> Unlock your Drive vault on this PC
              </div>
              <div style={{ fontSize: 12, marginBottom: 8 }}>
                Your backups are in Drive, but this PC needs your Recovery Key (<code>INVR-…</code>) or Sync Key
                (<code>INVX-…</code>) to read them.
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="input"
                  type="password"
                  aria-label="Recovery Key or Sync Key"
                  value={unlockKey}
                  onChange={(e) => setUnlockKey(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleUnlock(); }}
                  placeholder="INVR-... or INVX-..."
                  style={{ flex: 1, minWidth: 220 }}
                />
                <button type="button" className="btn btn-primary btn-sm" onClick={handleUnlock} disabled={unlocking}>
                  {unlocking ? <Loader2 size={14} className="spin" /> : <KeyRound size={14} />} Unlock
                </button>
              </div>
              {unlockError && <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 6 }}>{unlockError}</div>}
            </div>
          )}

          {noticeText && <div style={notice('warn')}><AlertTriangle size={15} /> <span>{noticeText}</span></div>}
          {error && <div style={notice('danger')}><AlertTriangle size={15} /> <span>{error}</span></div>}

          {showPassphrase && !loading && (
            <div className="field">
              <label htmlFor="drive-restore-passphrase">Backup passphrase</label>
              <input
                id="drive-restore-passphrase"
                className="input"
                type="password"
                autoComplete="current-password"
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
                placeholder="Only for backups made before the sync key"
              />
              <span className="field-hint">
                Newer backups open with your sync key. This passphrase is only for an older snapshot.
              </span>
            </div>
          )}

          {connected && !loading && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>
                <CheckCircle2 size={14} color="var(--success)" />
                Connected as <b style={{ color: 'var(--ink)' }}>{status?.email || 'your Google account'}</b>
                {status?.hasSyncKey ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginLeft: 4 }}>
                    <KeyRound size={12} /> key {status.keyFingerprint || 'ready'}
                  </span>
                ) : null}
              </div>

              {snapshots === null && !vaultLocked && (
                <div style={{ fontSize: 13, color: 'var(--stone)' }}>
                  <Loader2 size={14} className="spin" style={{ marginRight: 6 }} /> Reading backups…
                </div>
              )}

              {!vaultLocked && snapshots && snapshots.length === 0 && (
                <div style={{ fontSize: 13, color: 'var(--stone)', padding: '14px 0' }}>
                  <CloudOff size={16} style={{ marginRight: 6, verticalAlign: '-2px' }} />
                  No backups found in this Google account yet. Create one from Settings → Backup &amp; Sync first.
                </div>
              )}

              {snapshots && snapshots.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 300, overflowY: 'auto' }}>
                  {snapshots.map((snapshot) => (
                    <label
                      key={snapshot.id}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 10,
                        padding: '10px 12px',
                        border: `1px solid ${snapshot.id === selectedId ? 'var(--accent)' : 'var(--line)'}`,
                        background: snapshot.id === selectedId ? 'var(--accent-soft)' : 'var(--paper)',
                        borderRadius: 8,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="radio"
                        name="drive-snapshot"
                        value={snapshot.id}
                        checked={snapshot.id === selectedId}
                        onChange={() => {
                          setSelectedId(snapshot.id);
                          setConfirming(false);
                          setError('');
                          setNeedPassphrase(Number(snapshot.format) === 1);
                        }}
                        style={{ marginTop: 2 }}
                      />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                          {formatDate(snapshot.createdAt)}
                        </span>
                        <span style={{ display: 'block', fontSize: 12, color: 'var(--stone)' }}>
                          {snapshot.deviceName || 'Another device'}
                          {snapshot.schemaVersion ? ` · schema v${snapshot.schemaVersion}` : ''}
                          {Number(snapshot.format) === 1 ? ' · older format' : ' · sync key'}
                          {formatSize(snapshot.size) ? ` · ${formatSize(snapshot.size)}` : ''}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              )}

              {confirming && selected && (
                <div style={{ ...notice('danger'), display: 'block', marginTop: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, marginBottom: 4 }}>
                    <AlertTriangle size={15} /> This replaces the books on this PC
                  </div>
                  Restoring <b>{formatDate(selected.createdAt)}</b> ({selected.deviceName || 'another device'}) will
                  overwrite the current database. A safety copy is kept, then Invoix restarts. Continue?
                </div>
              )}
            </>
          )}

          {connected && (
            <button
              type="button"
              className="btn btn-link"
              style={{ marginTop: 4, padding: 0 }}
              onClick={() => loadSnapshots(selectedId)}
              disabled={Boolean(busy)}
            >
              <RefreshCw size={13} /> Refresh list
            </button>
          )}
        </>
      )}
    </Modal>
  );
}
