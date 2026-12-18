import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudCheck,
  CloudOff,
  CloudUpload,
  Copy,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  Globe,
  QrCode,
} from 'lucide-react';
import Modal from './Modal';
import ConfirmDialog from './ConfirmDialog';
import DriveRestoreDialog from './DriveRestoreDialog';
import ProposalReviewModal from './ProposalReviewModal';
import { generateQrMatrix, generateQrSvgPath } from '../lib/qrSvg';

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

const BACKUP_STAGE_LABELS = {
  preparing: 'Preparing database snapshot',
  encrypting: 'Encrypting backup',
  uploading: 'Uploading to Google Drive',
  verifying: 'Verifying upload',
  catalog: 'Updating Drive catalog',
  pruning: 'Pruning old backups',
};

const notice = (tone) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: 8,
  padding: '10px 12px',
  borderRadius: 8,
  fontSize: 13,
  lineHeight: 1.5,
  marginBottom: 12,
  background: tone === 'danger' ? 'var(--danger-soft)' : 'var(--accent-soft)',
  color: tone === 'danger' ? 'var(--danger)' : 'var(--accent-dark)',
});

const pill = (tone) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  padding: '3px 9px',
  borderRadius: 999,
  fontFamily: 'var(--font-mono)',
  fontSize: 10,
  fontWeight: 600,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  background:
    tone === 'ok' ? 'var(--success-soft)' : tone === 'warn' ? 'var(--accent-soft)' : 'var(--paper-2)',
  color: tone === 'ok' ? 'var(--success)' : tone === 'warn' ? 'var(--accent-dark)' : 'var(--stone)',
});

const keyBoxStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
  padding: '10px 12px',
  border: '1px solid var(--line)',
  borderRadius: 8,
  background: 'var(--paper-2)',
  marginBottom: 10,
};

const monoKeyStyle = {
  fontFamily: 'var(--font-mono)',
  fontSize: 12,
  lineHeight: 1.6,
  color: 'var(--ink)',
  wordBreak: 'break-all',
  flex: 1,
  minWidth: 200,
};

/**
 * Settings → Backup & Sync.
 *
 * Accounting data leaves this PC only as a sync-key-encrypted snapshot in the
 * user's own Google Drive. The sync key is generated once, sealed with Windows
 * DPAPI on this PC, and wrapped for the Google account in
 * `invoix-key-<keyId>.json` inside the same Drive folder. The web app unwraps it
 * after the same Google account signs in, so no key reaches Invoix servers.
 */
export default function DriveBackupCard({ onToast }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState('');
  const [connectOpen, setConnectOpen] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [keyConflictOpen, setKeyConflictOpen] = useState(false);
  const [proposalReviewOpen, setProposalReviewOpen] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [legacyOpen, setLegacyOpen] = useState(false);
  const [legacyPassphrase, setLegacyPassphrase] = useState('');
  const [legacyError, setLegacyError] = useState('');
  const [modalError, setModalError] = useState('');
  const [configOpen, setConfigOpen] = useState(false);
  const [customClientId, setCustomClientId] = useState('');
  const [customClientSecret, setCustomClientSecret] = useState('');
  const [configError, setConfigError] = useState('');
  const [revealedKey, setRevealedKey] = useState('');
  const [keyBusy, setKeyBusy] = useState('');
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrKey, setQrKey] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [vaultSetupOpen, setVaultSetupOpen] = useState(false);
  const [setupRecoveryKey, setSetupRecoveryKey] = useState('');
  const [setupConfirmed, setSetupConfirmed] = useState(false);
  const [setupError, setSetupError] = useState('');
  const [recoveryConfirmed, setRecoveryConfirmed] = useState(false);
  const [recoveryWarn, setRecoveryWarn] = useState('');
  const [qrSeconds, setQrSeconds] = useState(60);
  const [backupStartedAt, setBackupStartedAt] = useState(0);
  const [backupElapsed, setBackupElapsed] = useState(0);
  const [backupStage, setBackupStage] = useState('');
  const [backupCancelling, setBackupCancelling] = useState(false);
  const connectSeq = useRef(0);

  const toast = (message, severity = 'success') => onToast?.(message, severity);

  const refresh = async () => {
    try {
      const current = await window.electronAPI?.driveStatus();
      if (current) setStatus(current);
    } catch (e) {}
  };

  useEffect(() => {
    refresh();
    let off = null;
    try {
      off = window.electronAPI?.onDriveEvent?.((payload) => {
        if (payload?.status) setStatus(payload.status);
        if (payload?.type === 'drive-backup-progress' && payload.stage) {
          setBackupStage(payload.stage);
        }
      });
    } catch (e) {}
    const timer = window.setInterval(refresh, 30000);
    return () => {
      try { off?.(); } catch (e) {}
      window.clearInterval(timer);
    };
  }, []);

  // Elapsed time while a backup runs: the main process does not stream
  // per-byte progress, so an indeterminate bar + honest elapsed time is the
  // only truthful display.
  useEffect(() => {
    if (!backupStartedAt) {
      setBackupElapsed(0);
      return undefined;
    }
    setBackupElapsed(0);
    const timer = window.setInterval(
      () => setBackupElapsed(Math.floor((Date.now() - backupStartedAt) / 1000)),
      1000
    );
    return () => window.clearInterval(timer);
  }, [backupStartedAt]);

  // The sync key is sensitive: hide the QR (and the printed key) after a
  // minute, and clear it whenever the dialog closes.
  const closeQr = () => {
    setQrModalOpen(false);
    setQrKey('');
    setRevealedKey('');
  };

  useEffect(() => {
    if (!qrModalOpen) return undefined;
    setQrSeconds(60);
    const tick = window.setInterval(() => setQrSeconds((s) => Math.max(0, s - 1)), 1000);
    const hide = window.setTimeout(() => closeQr(), 60000);
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(hide);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrModalOpen]);

  const handleSaveConfig = async () => {
    if (!customClientId.trim()) {
      setConfigError('Google Client ID is required.');
      return;
    }
    setBusy('config');
    setConfigError('');
    try {
      const res = await window.electronAPI?.driveSetCustomClientConfig({
        clientId: customClientId.trim(),
        clientSecret: customClientSecret.trim(),
      });
      if (!res?.success) {
        setConfigError(res?.error || 'Could not save configuration.');
        return;
      }
      setStatus(res.status || status);
      setConfigOpen(false);
      toast('Google OAuth Client ID saved.');
    } catch (err) {
      setConfigError(err.message || 'Could not save configuration.');
    } finally {
      setBusy('');
    }
  };

  const handleResetConfig = async () => {
    setBusy('config');
    setConfigError('');
    try {
      const res = await window.electronAPI?.driveClearCustomClientConfig();
      if (!res?.success) {
        setConfigError(res?.error || 'Could not reset configuration.');
        return;
      }
      setStatus(res.status || status);
      setConfigOpen(false);
      toast('Custom Client ID cleared.');
    } catch (err) {
      setConfigError(err.message || 'Could not reset configuration.');
    } finally {
      setBusy('');
    }
  };

  const openConnect = () => {
    setModalError('');
    setConnectOpen(true);
  };

  const handleConnect = async () => {
    const seq = ++connectSeq.current;
    setBusy('connect');
    setModalError('');
    let timeoutId = null;
    try {
      const result = await Promise.race([
        window.electronAPI?.driveConnect({}),
        new Promise((_, reject) => {
          timeoutId = window.setTimeout(
            () => reject(new Error('Google sign-in timed out after 2 minutes. Try again, or cancel and retry later.')),
            120000
          );
        }),
      ]);
      if (seq !== connectSeq.current) return; // the user cancelled this attempt
      if (result?.status) setStatus(result.status);
      if (!result?.success) {
        if (result?.code === 'E_DRIVE_KEY_CONFLICT') {
          setConnectOpen(false);
          setKeyConflictOpen(true);
          return;
        }
        if (result?.code === 'E_DRIVE_CANCELLED') {
          setConnectOpen(false);
          setModalError('');
          toast('Connect cancelled.', 'info');
          refresh();
          return;
        }
        setModalError(result?.error || 'Could not connect Google Drive.');
        return;
      }
      setConnectOpen(false);
      if (result.needsLegacyMigration) {
        setLegacyPassphrase('');
        setLegacyError('');
        setLegacyOpen(true);
        toast(result.warning || 'Convert your old backup to the sync key.', 'error');
      } else if (result.vaultSetupRequired) {
        setSetupRecoveryKey(result.suggestedRecoveryKey || '');
        setSetupConfirmed(false);
        setSetupError('');
        setVaultSetupOpen(true);
      } else if (result.vaultLocked) {
        setRecoveryInput('');
        setUnlockError('');
        toast(result.warning || 'Enter your Recovery Key or Sync Key to unlock Drive sync.', 'info');
      } else if (result.needsRestorePrompt) {
        toast('Google Drive already holds your company books. Restore them before backing up this blank PC.', 'info');
        setRestoreOpen(true);
      } else if (result.warning) {
        toast(result.warning, 'error');
      } else if (result.backup?.success) {
        toast(
          result.keyCreated
            ? 'Google Drive connected. A sync key was created and the first backup saved.'
            : 'Google Drive connected. First backup saved.'
        );
      } else {
        toast('Google Drive connected.');
      }
      if (result.conflict && !result.needsRestorePrompt) setConflictOpen(true);
    } catch (err) {
      if (seq === connectSeq.current) {
        // A timed-out attempt is abandoned; a late success is picked up by refresh().
        connectSeq.current += 1;
        setBusy('');
        setModalError(err.message || 'Could not connect Google Drive.');
        // Do not leave the main-process loopback listener waiting for 5 minutes.
        try { await window.electronAPI?.driveCancelConnect?.(); } catch (e) {}
        refresh();
      }
    } finally {
      if (timeoutId) window.clearTimeout(timeoutId);
      if (seq === connectSeq.current) setBusy('');
    }
  };

  const cancelConnect = async () => {
    connectSeq.current += 1;
    setBusy('');
    setConnectOpen(false);
    setModalError('');
    try {
      const res = await window.electronAPI?.driveCancelConnect?.();
      if (res?.cancelled) toast('Connect cancelled.', 'info');
    } catch (err) {
      toast(err.message || 'Could not cancel the sign-in.', 'error');
    }
    refresh();
  };

  const handleUnlockVault = async () => {
    const val = recoveryInput.trim();
    if (!val) {
      setUnlockError('Enter your Recovery Key (INVR-...) or Sync Key (INVX-...).');
      return;
    }
    setBusy('unlock');
    setUnlockError('');
    try {
      const payload = val.toUpperCase().startsWith('INVX-')
        ? { syncKeyText: val }
        : { recoveryKey: val };
      const res = await window.electronAPI?.driveUnlockVault?.(payload);
      if (res?.status) setStatus(res.status);
      if (!res?.success) {
        setUnlockError(res?.error || 'Could not unlock vault with that key.');
        return;
      }
      setRecoveryInput('');
      toast('Vault unlocked on this PC and sealed with Windows DPAPI.');
    } catch (err) {
      setUnlockError(err.message || 'Could not unlock vault.');
    } finally {
      setBusy('');
    }
  };

  const handleInitializeVault = async () => {
    const val = setupRecoveryKey.trim();
    if (!val) {
      setSetupError('Enter or keep the generated Recovery Key.');
      return;
    }
    if (!setupConfirmed) {
      setSetupError('Please confirm that you have saved your Recovery Key offline.');
      return;
    }
    setBusy('init-vault');
    setSetupError('');
    try {
      const res = await window.electronAPI?.driveInitializeVault?.({ recoveryKey: val });
      if (res?.status) setStatus(res.status);
      if (!res?.success) {
        setSetupError(res?.error || 'Could not initialize Drive vault.');
        return;
      }
      setVaultSetupOpen(false);
      setSetupRecoveryKey('');
      setSetupConfirmed(false);
      toast('Drive vault initialized with v2 Recovery Key protection and first backup saved.');
    } catch (err) {
      setSetupError(err.message || 'Could not initialize Drive vault.');
    } finally {
      setBusy('');
    }
  };

  const handleCancelVaultSetup = async () => {
    setBusy('cancel-setup');
    try {
      const res = await window.electronAPI?.driveCancelVaultSetup?.();
      if (res?.status) setStatus(res.status);
    } catch (_) {}
    setVaultSetupOpen(false);
    setSetupRecoveryKey('');
    setSetupConfirmed(false);
    setSetupError('');
    setBusy('');
    toast('Drive setup cancelled. Your local books remain untouched.', 'info');
  };

  const handleGenerateRecoveryKey = async () => {
    setBusy('recovery');
    try {
      const res = await window.electronAPI?.driveSetupRecoveryKey?.({});
      if (res?.status) setStatus(res.status);
      if (!res?.success) {
        toast(res?.error || 'Failed to generate Recovery Key.', 'error');
        return;
      }
      setGeneratedRecoveryKey(res.recoveryKey || '');
      setRecoveryConfirmed(false);
      setRecoveryWarn('');
      setRecoveryOpen(true);
      toast('v2 Recovery Key enabled cleanly on Google Drive.');
    } catch (err) {
      toast(err.message || 'Failed to enable Recovery Key.', 'error');
    } finally {
      setBusy('');
    }
  };

  const handleBackup = async () => {
    setBusy('backup');
    setBackupStartedAt(Date.now());
    setBackupStage('');
    setBackupCancelling(false);
    try {
      const result = await window.electronAPI?.driveBackup();
      if (result?.success) {
        setStatus(result.status || status);
        toast('Backed up to Google Drive.');
      } else if (result?.code === 'E_DRIVE_CONFLICT') {
        if (result.status) setStatus(result.status);
        setConflictOpen(true);
      } else if (result?.code === 'E_DRIVE_CANCELLED') {
        toast('Backup cancelled.', 'info');
        refresh();
      } else if (result?.code === 'E_SYNC_KEY_REQUIRED') {
        toast('This PC does not have the sync key. Reconnect Google Drive first.', 'error');
      } else {
        toast(result?.error || 'Backup failed.', 'error');
        refresh();
      }
    } catch (err) {
      toast(err.message || 'Backup failed.', 'error');
    } finally {
      setBusy('');
      setBackupStartedAt(0);
      setBackupStage('');
      setBackupCancelling(false);
    }
  };

  const handleCancelBackup = async () => {
    setBackupCancelling(true);
    try {
      const res = await window.electronAPI?.driveCancelBackup?.();
      if (!res?.cancelled) {
        toast('No backup is running.', 'info');
        setBackupCancelling(false);
      }
    } catch (err) {
      toast(err.message || 'Could not cancel the backup.', 'error');
      setBackupCancelling(false);
    }
  };

  const handleAutoBackup = async (enabled) => {
    setBusy('auto');
    try {
      const result = await window.electronAPI?.driveSetAutoBackup(enabled);
      if (result?.status) setStatus(result.status);
    } catch (err) {
      toast(err.message || 'Could not change auto-backup.', 'error');
    } finally {
      setBusy('');
    }
  };

  const handleRequireOnLaunch = async (enabled) => {
    setBusy('launch');
    try {
      const result = await window.electronAPI?.driveSetRequireSyncKeyOnLaunch(enabled);
      if (result?.status) setStatus(result.status);
    } catch (err) {
      toast(err.message || 'Could not change the launch setting.', 'error');
    } finally {
      setBusy('');
    }
  };

  const loadKey = async () => {
    const result = await window.electronAPI?.driveGetSyncKey();
    if (!result?.success) {
      toast(result?.error || 'Could not read the sync key.', 'error');
      return null;
    }
    setRevealedKey(result.key);
    return result.key;
  };

  const handleToggleReveal = async () => {
    if (revealedKey) {
      setRevealedKey('');
      return;
    }
    setKeyBusy('reveal');
    try {
      await loadKey();
    } finally {
      setKeyBusy('');
    }
  };

  const handleCopyKey = async () => {
    setKeyBusy('copy');
    try {
      const key = revealedKey || (await loadKey());
      if (!key) return;
      await navigator.clipboard?.writeText(key);
      toast('Sync key copied. Store it somewhere private.');
    } catch (err) {
      toast(err.message || 'Could not copy the sync key.', 'error');
    } finally {
      setKeyBusy('');
    }
  };

  const handleShowQr = async () => {
    let key = revealedKey || qrKey;
    if (!key) {
      setKeyBusy('qr');
      try {
        key = await loadKey();
      } finally {
        setKeyBusy('');
      }
    }
    if (key) {
      setQrKey(key);
      // Do not leave the key printed in the card behind the QR dialog.
      setRevealedKey('');
      setQrModalOpen(true);
    }
  };

  const handleRotate = async () => {
    setBusy('rotate');
    setRevealedKey('');
    try {
      const result = await window.electronAPI?.driveRotateSyncKey({ deleteOldSnapshots: true });
      if (result?.status) setStatus(result.status);
      if (!result?.success) {
        toast(result?.error || 'Could not rotate the sync key.', 'error');
        return;
      }
      setRotateOpen(false);
      if (result.key) setRevealedKey(result.key);
      toast(`New sync key created (fingerprint ${result.keyFingerprint || 'updated'}).`);
    } catch (err) {
      toast(err.message || 'Could not rotate the sync key.', 'error');
    } finally {
      setBusy('');
    }
  };

  const handleKeyConflict = async (action) => {
    setBusy('key-conflict');
    try {
      const result = await window.electronAPI?.driveResolveKeyConflict({ action });
      if (result?.status) setStatus(result.status);
      if (!result?.success) {
        toast(result?.error || 'Could not resolve the sync key conflict.', 'error');
        return;
      }
      setKeyConflictOpen(false);
      setRevealedKey('');
      toast(action === 'use-drive' ? 'Using the sync key from Google Drive.' : 'This PC\'s sync key is now in Google Drive.');
    } catch (err) {
      toast(err.message || 'Could not resolve the sync key conflict.', 'error');
    } finally {
      setBusy('');
    }
  };

  const handleLegacyMigrate = async () => {
    if (legacyPassphrase.trim().length < 8) {
      setLegacyError('Enter the passphrase the old backup was created with.');
      return;
    }
    setBusy('legacy');
    setLegacyError('');
    try {
      const result = await window.electronAPI?.driveMigrateLegacyBackup({
        passphrase: legacyPassphrase.trim(),
      });
      if (!result?.success) {
        setLegacyError(result?.error || 'Could not convert the old backup.');
        return;
      }
      if (result.status) setStatus(result.status);
      setLegacyOpen(false);
      setLegacyPassphrase('');
      toast('Old backup converted to your sync key.');
    } catch (err) {
      setLegacyError(err.message || 'Could not convert the old backup.');
    } finally {
      setBusy('');
    }
  };

  const handleDisconnect = async () => {
    setBusy('disconnect');
    try {
      const result = await window.electronAPI?.driveDisconnect({ revoke: true });
      if (result?.status) setStatus(result.status);
      setDisconnectOpen(false);
      setRevealedKey('');
      toast('Google Drive disconnected. Existing backups stay in your Drive.');
    } catch (err) {
      toast(err.message || 'Could not disconnect Google Drive.', 'error');
    } finally {
      setBusy('');
    }
  };

  const handleConflict = async (action) => {
    if (action === 'restore') {
      setConflictOpen(false);
      setRestoreOpen(true);
      return;
    }
    if (action === 'cancel') {
      setConflictOpen(false);
      return;
    }
    setBusy('conflict');
    try {
      const result = await window.electronAPI?.driveResolveConflict('overwrite');
      if (result?.status) setStatus(result.status);
      if (result?.success) {
        setConflictOpen(false);
        toast('This PC\'s books were backed up to Google Drive.');
      } else {
        toast(result?.error || 'Backup failed.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Backup failed.', 'error');
    } finally {
      setBusy('');
    }
  };

  const configured = status?.configured !== false;
  const connected = Boolean(status?.connected);
  const paused = Boolean(status?.paused);
  const pausedReason = status?.pauseReason;
  const conflict = status?.conflict;
  const keyConflict = status?.keyConflict;
  const hasSyncKey = Boolean(status?.hasSyncKey);

  const statePill = !configured
    ? pill('off')
    : connected && (paused || keyConflict)
      ? pill('warn')
      : connected
        ? pill('ok')
        : pill('off');

  return (
    <>
      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
          {connected ? (
            <CloudCheck size={18} color="var(--success)" />
          ) : configured ? (
            <CloudUpload size={18} color="var(--accent)" />
          ) : (
            <CloudOff size={18} color="var(--stone)" />
          )}
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 14, flex: 1 }}>
            Backup &amp; Sync
          </span>
          <span style={statePill}>
            {!configured
              ? 'Not configured'
              : connected && (paused || keyConflict)
                ? 'Action needed'
                : connected
                  ? 'Connected'
                  : 'Not connected'}
          </span>
        </div>

        <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12, lineHeight: 1.55 }}>
          Your books are encrypted with a private sync key and saved to a folder in your own Google Drive.
          Invoix servers never receive your accounting data or your key.
        </p>

        {!configured && (
          <>
            <div style={notice('warn')}>
              <AlertTriangle size={15} />
              <span>
                To connect your personal Google Drive, configure your individual Google OAuth Client ID below.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setCustomClientId(status?.customClientId || '');
                setCustomClientSecret('');
                setConfigError('');
                setConfigOpen(true);
              }}
            >
              <KeyRound size={14} /> Configure Google Client ID
            </button>
          </>
        )}

        {configured && !connected && (
          <>
            <div style={notice('warn')}>
              <ShieldCheck size={15} />
              <span>
                {pausedReason === 'reconnect'
                  ? 'Google Drive access expired. Reconnect to resume automatic backups.'
                  : 'Connect your Google account to start backing up. Invoix creates a sync key automatically; there is no passphrase to remember.'}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={openConnect}>
                <HardDrive size={14} /> {pausedReason === 'reconnect' ? 'Reconnect Google Drive' : 'Connect Google Drive'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ opacity: 0.7, fontSize: 12 }}
                onClick={() => {
                  setCustomClientId(status?.customClientId || '');
                  setCustomClientSecret('');
                  setConfigError('');
                  setConfigOpen(true);
                }}
              >
                <KeyRound size={13} /> {status?.isCustomClient ? 'Custom Google Project (Active)' : 'Advanced: Custom Client ID'}
              </button>
            </div>
          </>
        )}

        {connected && (
          <>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13,
                color: 'var(--stone)',
                marginBottom: 10,
                flexWrap: 'wrap',
              }}
            >
              <CheckCircle2 size={14} color="var(--success)" />
              <span>
                Connected as <b style={{ color: 'var(--ink)' }}>{status?.email || 'your Google account'}</b>
                {status?.deviceName ? ` · this PC is “${status.deviceName}”` : ''}
              </span>
            </div>

            {status?.vaultLocked && (
              <div style={{ ...notice('warn'), flexDirection: 'column', alignItems: 'stretch' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <KeyRound size={15} />
                  <span>
                    <b>Vault locked on this PC.</b> Enter your Recovery Key (<code>INVR-…</code> / passphrase) or Sync Key (<code>INVX-…</code>) to unlock your encrypted Drive books:
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <input
                    className="input"
                    type="password"
                    value={recoveryInput}
                    onChange={(e) => setRecoveryInput(e.target.value)}
                    placeholder="INVR-... or INVX-..."
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleUnlockVault}
                    disabled={busy === 'unlock'}
                  >
                    {busy === 'unlock' ? <Loader2 size={14} className="spin" /> : 'Unlock'}
                  </button>
                </div>
                {unlockError && <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 6 }}>{unlockError}</div>}
              </div>
            )}

            {paused && pausedReason === 'restore-prompt' && conflict && (
              <div style={notice('warn')}>
                <AlertTriangle size={15} />
                <span style={{ flex: 1 }}>
                  Existing company books were found in Google Drive (<b>{conflict.name}</b>). Restore them before overwriting with this fresh PC.
                </span>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setRestoreOpen(true)}>
                  Open / Restore Existing Books
                </button>
              </div>
            )}

            {keyConflict && (
              <div style={notice('danger')}>
                <KeyRound size={15} />
                <span style={{ flex: 1 }}>
                  Google Drive holds a different sync key for this account. Backups stay paused until you choose
                  which key to keep.
                </span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setKeyConflictOpen(true)}>
                  Review
                </button>
              </div>
            )}

            {paused && pausedReason === 'conflict' && conflict && (
              <div style={notice('warn')}>
                <AlertTriangle size={15} />
                <span style={{ flex: 1 }}>
                  A newer backup from <b>{conflict.deviceName || 'another device'}</b>
                  {conflict.createdAt ? ` (${formatDate(conflict.createdAt)})` : ''} is waiting in Google Drive.
                  Automatic backups are paused.
                </span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConflictOpen(true)}>
                  Review
                </button>
              </div>
            )}

            {status?.lastResult === 'error' && status?.lastError && (
              <div style={notice('danger')}>
                <AlertTriangle size={15} />
                <span>Last backup failed: {status.lastError}</span>
              </div>
            )}

            <div style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                <KeyRound size={14} color="var(--accent-dark)" />
                <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>Sync key</span>
                <span style={{ ...pill(hasSyncKey ? 'ok' : 'warn') }}>
                  {hasSyncKey ? 'On this PC' : 'Missing'}
                </span>
              </div>

              <div style={keyBoxStyle}>
                <span style={monoKeyStyle}>
                  {revealedKey
                    ? revealedKey
                    : hasSyncKey
                      ? 'INVX-••••-••••-••••-••••-••••-••••-••••-••••-••••-••••-••••-••••'
                      : 'No sync key stored on this PC'}
                </span>
                {hasSyncKey && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={handleToggleReveal}
                    disabled={Boolean(keyBusy)}
                    title={revealedKey ? 'Hide the sync key' : 'Reveal the sync key'}
                  >
                    {keyBusy === 'reveal' ? (
                      <Loader2 size={13} className="spin" />
                    ) : revealedKey ? (
                      <EyeOff size={13} />
                    ) : (
                      <Eye size={13} />
                    )}
                    {revealedKey ? 'Hide' : 'Reveal'}
                  </button>
                )}
                {hasSyncKey && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={handleCopyKey}
                    disabled={Boolean(keyBusy)}
                    title="Copy the sync key"
                  >
                    {keyBusy === 'copy' ? <Loader2 size={13} className="spin" /> : <Copy size={13} />} Copy
                  </button>
                )}
                {hasSyncKey && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={handleShowQr}
                    disabled={Boolean(keyBusy)}
                    title="Show sync key QR code"
                  >
                    {keyBusy === 'qr' ? <Loader2 size={13} className="spin" /> : <QrCode size={13} />} QR
                  </button>
                )}
              </div>

              <div style={{ fontSize: 12, color: 'var(--stone)', lineHeight: 1.6 }}>
                <div>
                  Fingerprint:{' '}
                  <b style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>
                    {status?.keyFingerprint || '—'}
                  </b>
                  {status?.keyId ? (
                    <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--stone)' }}>
                      {' '}· id {status.keyId}
                    </span>
                  ) : null}
                </div>
                <div>
                  {status?.keyFileId
                    ? `Key file in Drive${status.keyFileUpdatedAt ? ` · updated ${formatDate(status.keyFileUpdatedAt)}` : ''}`
                    : 'No key file in Drive yet — reconnect to publish it.'}
                </div>
                <div style={{ marginTop: 2 }}>
                  The web app unlocks this key automatically after you sign in with the same Google account.
                </div>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 12px',
                border: '1px solid var(--line)',
                borderRadius: 8,
                marginBottom: 10,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Automatic backup</div>
                <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                  After every save, and at least every 15 minutes while the app is open.
                </div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={status?.autoBackup !== false}
                  disabled={busy === 'auto'}
                  onChange={(event) => handleAutoBackup(event.target.checked)}
                  style={{ width: 18, height: 18 }}
                />
                {status?.autoBackup !== false ? 'On' : 'Off'}
              </label>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 12px',
                border: '1px solid var(--line)',
                borderRadius: 8,
                marginBottom: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Require sync key on launch</div>
                <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                  Off by default: Windows unlocks the key on this PC automatically.
                </div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={Boolean(status?.requireSyncKeyOnLaunch)}
                  disabled={busy === 'launch'}
                  onChange={(event) => handleRequireOnLaunch(event.target.checked)}
                  style={{ width: 18, height: 18 }}
                />
                {status?.requireSyncKeyOnLaunch ? 'On' : 'Off'}
              </label>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12, fontSize: 12, color: 'var(--stone)' }}>
              <span>
                {status?.lastBackupAt ? `Last backup: ${formatDate(status.lastBackupAt)}` : 'No backup has been saved yet.'}
              </span>
              {status?.lastSize ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{Math.max(1, Math.round(Number(status.lastSize) / 1024))} KB</span>
                </>
              ) : null}
            </div>

            {busy === 'backup' && (
              <div style={{ marginBottom: 10 }} aria-live="polite">
                <div className="skel" style={{ height: 8, borderRadius: 999 }} />
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, color: 'var(--stone)', flex: 1, minWidth: 180 }}>
                    {backupCancelling
                      ? `Cancelling backup… ${backupElapsed}s`
                      : `${BACKUP_STAGE_LABELS[backupStage] || 'Starting backup'}… ${backupElapsed}s`}
                    {!backupCancelling && ' The backup continues in the background if you leave this page.'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={handleCancelBackup}
                    disabled={backupCancelling}
                  >
                    {backupCancelling ? <Loader2 size={13} className="spin" /> : null} Cancel backup
                  </button>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleBackup} disabled={Boolean(busy)}>
                {busy === 'backup' ? <><Loader2 size={14} className="spin" /> Backing up…</> : <><Upload size={14} /> Back up now</>}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRestoreOpen(true)} disabled={Boolean(busy)}>
                <Download size={14} /> Restore from Drive
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setProposalReviewOpen(true)}
                disabled={Boolean(busy)}
                title="Review changes staged from the web portal"
              >
                <Globe size={14} /> Review Web Proposals
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setCustomClientId(status?.customClientId || '');
                  setCustomClientSecret('');
                  setConfigError('');
                  setConfigOpen(true);
                }}
                style={{ opacity: 0.7, fontSize: 12 }}
                disabled={Boolean(busy)}
                title="Configure individual Google Cloud OAuth credentials"
              >
                <KeyRound size={13} /> {status?.isCustomClient ? 'Custom Client' : 'OAuth Client'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleGenerateRecoveryKey}
                disabled={Boolean(busy) || !hasSyncKey}
                title="Wrap your Drive sync key with a printable Recovery Key (v2)"
              >
                {busy === 'recovery' ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} />} Set Recovery Key (v2)
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setRotateOpen(true)}
                disabled={Boolean(busy) || !hasSyncKey}
                title="Create a new sync key and delete old snapshots"
              >
                <RefreshCw size={14} /> Rotate key
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
                onClick={() => setDisconnectOpen(true)}
                disabled={Boolean(busy)}
              >
                <CloudOff size={14} /> Disconnect
              </button>
            </div>
          </>
        )}
      </div>

      <Modal
        open={connectOpen}
        onClose={busy === 'connect' ? cancelConnect : () => setConnectOpen(false)}
        title={pausedReason === 'reconnect' ? 'Reconnect Google Drive' : 'Connect Google Drive'}
        subtitle="A private Invoix folder is created in your Drive. Only this app can see it."
        size="modal-sm"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={busy === 'connect' ? cancelConnect : () => setConnectOpen(false)}>
              {busy === 'connect' ? 'Cancel sign-in' : 'Cancel'}
            </button>
            <button type="button" className="btn btn-primary" onClick={handleConnect} disabled={busy === 'connect'}>
              {busy === 'connect' ? <><Loader2 size={14} className="spin" /> Waiting for browser…</> : <><HardDrive size={14} /> Connect</>}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 13, color: 'var(--stone)', marginTop: 0, lineHeight: 1.55 }}>
          Your browser opens so you can sign in with Google. After consent, you return here automatically.
        </p>
        <div style={notice('warn')}>
          <ShieldCheck size={15} />
          <span>
            Invoix creates a random <b>sync key</b> for this Google account, encrypts it with Windows on this PC,
            and stores a wrapped copy in Drive. You never type it during setup.
          </span>
        </div>
        <p style={{ fontSize: 12, color: 'var(--stone)', margin: 0, lineHeight: 1.5 }}>
          If Drive already holds a sync key for this account, Invoix adopts it instead of creating a new one.
        </p>
        {modalError && <div style={{ ...notice('danger'), marginTop: 12, marginBottom: 0 }}><AlertTriangle size={15} /> <span>{modalError}</span></div>}
      </Modal>

      <Modal
        open={keyConflictOpen}
        onClose={busy ? () => {} : () => setKeyConflictOpen(false)}
        title="Two different sync keys"
        subtitle="Google Drive and this PC do not hold the same key. Choose one; Invoix never merges keys."
        size="modal-sm"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setKeyConflictOpen(false)} disabled={Boolean(busy)}>
              Cancel
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => handleKeyConflict('use-drive')} disabled={Boolean(busy)}>
              {busy === 'key-conflict' ? <><Loader2 size={14} className="spin" /> Working…</> : 'Use Drive key'}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => handleKeyConflict('keep-local')} disabled={Boolean(busy)}>
              Keep this PC&apos;s key
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 10, marginBottom: 12 }}>
          <div style={keyBoxStyle}>
            <span style={{ fontSize: 12, color: 'var(--stone)', minWidth: 110 }}>This PC</span>
            <span style={{ ...monoKeyStyle, fontSize: 11 }}>
              {keyConflict?.localFingerprint || status?.keyFingerprint || '—'}
            </span>
          </div>
          <div style={keyBoxStyle}>
            <span style={{ fontSize: 12, color: 'var(--stone)', minWidth: 110 }}>Google Drive</span>
            <span style={{ ...monoKeyStyle, fontSize: 11 }}>
              {keyConflict?.remoteFingerprint || '—'}
            </span>
          </div>
        </div>
        <ul style={{ margin: '0 0 4px', paddingLeft: 18, fontSize: 13, color: 'var(--stone)', lineHeight: 1.7 }}>
          <li><b>Use Drive key</b> — adopt the key already stored in Drive. Backups from this PC made with the old key become unreadable.</li>
          <li><b>Keep this PC&apos;s key</b> — publish this PC&apos;s key to Drive and back up now. The web app switches to it; older snapshots stay encrypted with the Drive key.</li>
          <li><b>Cancel</b> — leave backups paused until you decide.</li>
        </ul>
      </Modal>

      <Modal
        open={legacyOpen}
        onClose={busy ? () => {} : () => setLegacyOpen(false)}
        title="Convert your old backup"
        subtitle="The newest backup in Drive uses the old passphrase format."
        size="modal-sm"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setLegacyOpen(false)} disabled={Boolean(busy)}>
              Later
            </button>
            <button type="button" className="btn btn-primary" onClick={handleLegacyMigrate} disabled={busy === 'legacy'}>
              {busy === 'legacy' ? <><Loader2 size={14} className="spin" /> Converting…</> : 'Convert to sync key'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 13, color: 'var(--stone)', marginTop: 0, lineHeight: 1.55 }}>
          Enter the passphrase once. Invoix opens the old backup, re-encrypts it with your sync key, and uploads a
          new snapshot. The old snapshot stays in Drive until retention prunes it.
        </p>
        <div className="field">
          <label htmlFor="drive-legacy-passphrase">Old backup passphrase</label>
          <input
            id="drive-legacy-passphrase"
            className="input"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={legacyPassphrase}
            onChange={(event) => setLegacyPassphrase(event.target.value)}
            placeholder="At least 8 characters"
          />
          <span className="field-hint">Invoix cannot recover this passphrase.</span>
        </div>
        {legacyError && <div style={{ ...notice('danger'), marginBottom: 0 }}><AlertTriangle size={15} /> <span>{legacyError}</span></div>}
      </Modal>

      <ConfirmDialog
        open={rotateOpen}
        title="Rotate the sync key?"
        message="A new sync key is created and published to Drive, then this PC backs up immediately. Old snapshots and the old key file are deleted. Other devices and the web app must reconnect to use the new key."
        confirmLabel="Rotate key"
        danger
        busy={busy === 'rotate'}
        onConfirm={handleRotate}
        onCancel={() => setRotateOpen(false)}
      />

      <ConfirmDialog
        open={disconnectOpen}
        title="Disconnect Google Drive?"
        message="This PC stops backing up and the saved Google access is revoked. Existing encrypted backups stay in your Google Drive and can be restored later. The sync key stays sealed on this PC."
        confirmLabel="Disconnect"
        danger
        busy={busy === 'disconnect'}
        onConfirm={handleDisconnect}
        onCancel={() => setDisconnectOpen(false)}
      />

      <Modal
        open={conflictOpen}
        onClose={busy === 'conflict' ? () => {} : () => setConflictOpen(false)}
        title="A newer backup is in Google Drive"
        subtitle="Automatic backups are paused so nothing is overwritten by accident."
        size="modal-sm"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => handleConflict('cancel')} disabled={busy === 'conflict'}>
              Cancel
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => handleConflict('restore')} disabled={busy === 'conflict'}>
              Restore theirs
            </button>
            <button type="button" className="btn btn-primary" onClick={() => handleConflict('overwrite')} disabled={busy === 'conflict'}>
              {busy === 'conflict' ? <><Loader2 size={14} className="spin" /> Backing up…</> : 'Back up anyway'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 13, color: 'var(--stone)', marginTop: 0, lineHeight: 1.55 }}>
          {conflict ? (
            <>
              <b style={{ color: 'var(--ink)' }}>{conflict.deviceName || 'Another device'}</b>
              {conflict.createdAt ? ` saved a backup on ${formatDate(conflict.createdAt)}` : ' saved a backup'}.
              This PC's books have not been uploaded since then.
            </>
          ) : (
            'Another device saved a backup to this Drive.'
          )}
        </p>
        <ul style={{ margin: '0 0 4px', paddingLeft: 18, fontSize: 13, color: 'var(--stone)', lineHeight: 1.7 }}>
          <li><b>Back up anyway</b> — keep this PC's books and overwrite the remote copy.</li>
          <li><b>Restore theirs</b> — replace this PC's books with the Drive backup.</li>
          <li><b>Cancel</b> — leave backups paused until you decide.</li>
        </ul>
      </Modal>

      <Modal
        open={configOpen}
        onClose={busy ? () => {} : () => setConfigOpen(false)}
        title="Google OAuth Client Settings"
        subtitle="Configure your own individual Google Cloud OAuth client so your backups stay 100% unique to you."
        size="modal-sm"
        footer={
          <>
            {status?.isCustomClient && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={handleResetConfig}
                disabled={Boolean(busy)}
                style={{ marginRight: 'auto', borderColor: 'var(--danger)', color: 'var(--danger)' }}
              >
                Reset to Default
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={() => setConfigOpen(false)} disabled={Boolean(busy)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={handleSaveConfig} disabled={busy === 'config'}>
              {busy === 'config' ? <><Loader2 size={14} className="spin" /> Saving…</> : 'Save Client ID'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 13, color: 'var(--stone)', marginTop: 0, lineHeight: 1.55 }}>
          Create a free <b>Web application</b> client ID in the <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" style={{ color: 'var(--accent-dark)' }}>Google Cloud Console</a> and paste it below. The same client is shared with the Invoix web app. Your credentials are encrypted locally with Windows DPAPI.
        </p>
        <div className="field">
          <label htmlFor="custom-client-id">Google Client ID</label>
          <input
            id="custom-client-id"
            className="input"
            type="text"
            value={customClientId}
            onChange={(e) => setCustomClientId(e.target.value)}
            placeholder="e.g. 1234567890-xxx.apps.googleusercontent.com"
            autoFocus
          />
        </div>
        <div className="field">
          <label htmlFor="custom-client-secret">Google Client Secret</label>
          <input
            id="custom-client-secret"
            className="input"
            type="password"
            value={customClientSecret}
            onChange={(e) => setCustomClientSecret(e.target.value)}
            placeholder="Paste the Web client secret"
          />
        </div>
        {configError && <div style={{ ...notice('danger'), marginTop: 12, marginBottom: 0 }}><AlertTriangle size={15} /> <span>{configError}</span></div>}
      </Modal>

      <Modal
        open={qrModalOpen}
        onClose={closeQr}
        title="Sync Key QR Code"
        size="modal-sm"
        footer={
          <button type="button" className="btn btn-primary" onClick={closeQr}>
            Done
          </button>
        }
      >
        <div style={{ textAlign: 'center', padding: '10px 0' }}>
          {qrKey ? (() => {
            try {
              const matrix = generateQrMatrix(qrKey);
              const { d, sizePx } = generateQrSvgPath(matrix, 3, 210);
              return (
                <div
                  style={{
                    display: 'inline-block',
                    padding: 16,
                    background: '#ffffff',
                    borderRadius: 12,
                    boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                    marginBottom: 16,
                  }}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox={`0 0 ${sizePx} ${sizePx}`}
                    width={sizePx}
                    height={sizePx}
                    style={{ display: 'block', shapeRendering: 'crispEdges' }}
                  >
                    <rect width={sizePx} height={sizePx} fill="#ffffff" />
                    <path d={d} fill="#16181d" />
                  </svg>
                </div>
              );
            } catch (e) {
              return <div style={notice('danger')}>Could not render QR code: {e.message}</div>;
            }
          })() : null}
          <div style={keyBoxStyle}>
            <span style={{ ...monoKeyStyle, fontSize: 11, textAlign: 'center' }}>
              {qrKey}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(qrKey);
                  toast('Sync key copied.');
                } catch (err) {
                  toast('Could not copy the sync key.', 'error');
                }
              }}
              disabled={Boolean(keyBusy)}
              title="Copy key"
            >
              <Copy size={13} /> Copy
            </button>
          </div>
          <div style={{ fontSize: 12, color: 'var(--stone)', lineHeight: 1.5, marginTop: 8 }}>
            Scan with the Invoix Web Portal or a camera on another PC to import your encrypted sync key.
            Never share this key with anyone outside your accounting team.
          </div>
          <div style={{ fontSize: 11, color: 'var(--stone)', marginTop: 6 }}>
            This code hides automatically in {qrSeconds}s.
          </div>
        </div>
      </Modal>

      <DriveRestoreDialog
        open={restoreOpen}
        onClose={() => setRestoreOpen(false)}
        onRestored={() => { setRestoreOpen(false); refresh(); }}
        initialFileId={conflict?.fileId || ''}
      />

      <ProposalReviewModal
        open={proposalReviewOpen}
        onClose={() => setProposalReviewOpen(false)}
        onApplied={refresh}
      />

      <Modal
        open={recoveryOpen}
        onClose={() => {
          if (!recoveryConfirmed) {
            setRecoveryWarn('Save or copy the Recovery Key first, then tick the confirmation box.');
            return;
          }
          setRecoveryOpen(false);
          setGeneratedRecoveryKey('');
          setRecoveryConfirmed(false);
          setRecoveryWarn('');
        }}
        title="Recovery Key Saved (v2 Key Protection)"
        subtitle="Store this Recovery Key offline (password manager or paper). Signing into Google on a new browser or PC will require it."
        size="modal-sm"
        footer={
          <button
            type="button"
            className="btn btn-primary"
            disabled={!recoveryConfirmed}
            onClick={() => {
              setRecoveryOpen(false);
              setGeneratedRecoveryKey('');
              setRecoveryConfirmed(false);
              setRecoveryWarn('');
            }}
          >
            I have saved my Recovery Key
          </button>
        }
      >
        <div style={keyBoxStyle}>
          <span style={monoKeyStyle}>{generatedRecoveryKey}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={async () => {
              try {
                await navigator.clipboard?.writeText(generatedRecoveryKey);
                toast('Recovery Key copied.');
              } catch (err) {
                toast('Could not copy the Recovery Key.', 'error');
              }
            }}
          >
            <Copy size={13} /> Copy
          </button>
        </div>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5, marginTop: 10, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={recoveryConfirmed}
            onChange={(e) => setRecoveryConfirmed(e.target.checked)}
            style={{ marginTop: 2 }}
          />
          <span>I have saved this Recovery Key offline and understand Invoix cannot recover it for me.</span>
        </label>
        {recoveryWarn && <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8 }}>{recoveryWarn}</div>}
        <p style={{ fontSize: 12, color: 'var(--stone)', margin: '10px 0 0', lineHeight: 1.5 }}>
          Your Google Drive key file now uses PBKDF2-SHA256 + AES-GCM without storing your email address in Drive metadata.
          On this PC, Windows DPAPI keeps the unlocked key ready after restart.
        </p>
      </Modal>

      <Modal
        open={vaultSetupOpen}
        onClose={handleCancelVaultSetup}
        title="Save Your Recovery Key to Activate Drive Vault"
        subtitle="Invoix encrypts your Drive backup with a zero-knowledge v2 key. A Google sign-in on another PC or browser cannot open it without this Recovery Key."
        size="modal-sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={handleCancelVaultSetup} disabled={busy === 'init-vault'}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleInitializeVault}
              disabled={busy === 'init-vault' || !setupConfirmed}
            >
              {busy === 'init-vault' ? <Loader2 size={14} className="spin" /> : 'Confirm & Create Vault'}
            </button>
          </>
        }
      >
        <div style={keyBoxStyle}>
          <input
            className="input"
            value={setupRecoveryKey}
            onChange={(e) => setSetupRecoveryKey(e.target.value)}
            style={{ ...monoKeyStyle, border: 'none', background: 'transparent', padding: 0 }}
            aria-label="Recovery Key"
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              navigator.clipboard?.writeText(setupRecoveryKey);
              toast('Recovery Key copied.');
            }}
          >
            <Copy size={13} /> Copy
          </button>
        </div>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5, marginTop: 10, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={setupConfirmed}
            onChange={(e) => setSetupConfirmed(e.target.checked)}
            style={{ marginTop: 2 }}
          />
          <span>I have saved this Recovery Key offline (password manager or paper) and understand Invoix cannot recover it for me.</span>
        </label>
        {setupError && <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8 }}>{setupError}</div>}
      </Modal>
    </>
  );
}
