import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  HardDrive,
  Cloud,
  CloudOff,
  CloudUpload,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  FileText,
  KeyRound,
  RotateCcw,
  Eye,
  Loader2,
  Lock,
  Download,
  FolderOpen,
  Trash2,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Toast from '../components/Toast';
import DriveRestoreDialog from '../components/DriveRestoreDialog';
import ProposalReviewModal from '../components/ProposalReviewModal';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';

function formatDate(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function formatSize(bytes) {
  const size = Number(bytes || 0);
  if (!size) return '—';
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

const BACKUP_STAGE_LABELS = {
  preparing: 'Preparing database snapshot',
  encrypting: 'Encrypting backup',
  uploading: 'Uploading to Google Drive',
  verifying: 'Verifying upload',
  catalog: 'Updating Drive catalog',
  pruning: 'Pruning old backups',
};

export default function BackupCentre() {
  const navigate = useNavigate();
  const [driveStatus, setDriveStatus] = useState(null);
  const [snapshots, setSnapshots] = useState([]);
  const [safetyCopies, setSafetyCopies] = useState([]);
  const [proposals, setProposals] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStartedAt, setBackupStartedAt] = useState(0);
  const [backupElapsed, setBackupElapsed] = useState(0);
  const [backupStage, setBackupStage] = useState('');
  const [backupCancelling, setBackupCancelling] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [singleRestoreBusy, setSingleRestoreBusy] = useState(false);
  const [singleExportBusy, setSingleExportBusy] = useState(false);
  const [safetyTarget, setSafetyTarget] = useState(null);
  const [safetyDeleteTarget, setSafetyDeleteTarget] = useState(null);
  const [safetyBusy, setSafetyBusy] = useState(false);
  const [toast, setToast] = useState(null);

  // Restore & Proposal Modals
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState('');
  const [reviewProposalId, setReviewProposalId] = useState(null);

  // Preview Modal
  const [previewData, setPreviewData] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const showToast = (message, type = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const results = await Promise.allSettled([
        window.electronAPI?.driveStatus?.() || Promise.resolve(null),
        window.electronAPI?.driveList?.() || Promise.resolve(null),
        window.electronAPI?.driveListProposals?.() || Promise.resolve(null),
        window.electronAPI?.driveListSafetyCopies?.() || Promise.resolve([]),
        window.electronAPI?.getCompanies?.() || Promise.resolve([]),
      ]);

      const val = (i, fallback) => (results[i].status === 'fulfilled' ? results[i].value : fallback);
      const st = val(0, null);
      const snapRes = val(1, null);
      const propRes = val(2, null);
      const safeRes = val(3, []);
      const compRes = val(4, []);

      setDriveStatus(st);
      if (snapRes?.success === false && snapRes?.error) {
        showToast(snapRes.error, 'error');
      } else if (snapRes?.snapshots) {
        setSnapshots(snapRes.snapshots);
      }
      if (propRes?.proposals) setProposals(propRes.proposals);
      if (Array.isArray(safeRes)) setSafetyCopies(safeRes);
      if (Array.isArray(compRes)) setCompanies(compRes);
    } catch (err) {
      showToast('Error loading backup diagnostics: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const unsubscribe = window.electronAPI?.onDriveEvent?.((payload) => {
      // Progress ticks are frequent; never re-list Drive for them.
      if (payload?.type === 'drive-backup-progress') {
        if (payload.stage) setBackupStage(payload.stage);
        return;
      }
      loadAll();
    });
    return () => unsubscribe?.();
  }, [loadAll]);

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

  const handleBackupNow = async () => {
    setBackupBusy(true);
    setBackupStartedAt(Date.now());
    setBackupStage('');
    setBackupCancelling(false);
    try {
      const result = await window.electronAPI?.driveBackup?.();
      if (result?.success) {
        showToast('Backup completed and verified in Google Drive.', 'success');
        await loadAll();
      } else if (result?.code === 'E_DRIVE_CANCELLED') {
        showToast('Backup cancelled.', 'info');
        await loadAll();
      } else {
        showToast(result?.error || 'Backup could not be completed.', 'error');
      }
    } catch (err) {
      showToast('Backup failed: ' + err.message, 'error');
    } finally {
      setBackupBusy(false);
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
        showToast('No backup is running.', 'info');
        setBackupCancelling(false);
      }
    } catch (err) {
      showToast(err.message || 'Could not cancel the backup.', 'error');
      setBackupCancelling(false);
    }
  };

  const handlePreviewRestore = async (snapshot) => {
    setPreviewLoading(true);
    setPreviewData({ snapshot, loading: true });
    try {
      const res = await window.electronAPI?.drivePreviewRestore?.({ fileId: snapshot.id });
      if (res?.success) {
        setPreviewData({ snapshot, preview: res.preview });
      } else {
        setPreviewData({ snapshot, error: res?.error || 'Failed to inspect backup envelope' });
      }
    } catch (err) {
      setPreviewData({ snapshot, error: err.message });
    } finally {
      setPreviewLoading(false);
    }
  };

  const connected = Boolean(driveStatus?.connected);
  const vaultLocked = Boolean(driveStatus?.vaultLocked);
  const keyConflict = Boolean(driveStatus?.keyConflict);
  const paused = Boolean(driveStatus?.paused);
  const pauseReason = driveStatus?.pauseReason || '';
  const needsAttention = vaultLocked || keyConflict || paused;
  const attentionText = vaultLocked
    ? 'Vault locked — enter your Recovery Key in Settings'
    : keyConflict
      ? 'Sync key conflict — review in Settings'
      : paused
        ? pauseReason === 'conflict'
          ? 'A newer backup is waiting in Google Drive'
          : pauseReason === 'reconnect'
            ? 'Drive access expired — reconnect'
            : `Backups paused${pauseReason ? ` (${pauseReason})` : ''}`
        : '';
  const pendingCount = proposals.filter((p) => p.status === 'pending').length;
  const companyCount = companies.length || 1;
  const wholeWorkspaceLabel = `Whole workspace — all ${companyCount} ${companyCount === 1 ? 'company' : 'companies'}`;

  const handleRetryPendingPublish = async () => {
    setPublishBusy(true);
    try {
      const res = await window.electronAPI?.driveRetryPendingPublish?.();
      if (res?.success) {
        showToast('Accepted proposal published cleanly to Drive.', 'success');
        await loadAll();
      } else {
        showToast(res?.error || 'Could not publish yet — still waiting to publish.', 'error');
        await loadAll();
      }
    } catch (err) {
      showToast(err.message || 'Retry publish failed.', 'error');
    } finally {
      setPublishBusy(false);
    }
  };

  const handleSingleCompanyBackup = async (companyId) => {
    setSingleExportBusy(true);
    try {
      const res = await window.electronAPI?.exportBackup?.(companyId);
      if (res?.success) showToast(`Single-company backup saved: ${res.filePath}`, 'success');
      else if (!res?.canceled) showToast(res?.error || 'Company backup failed', 'error');
    } catch (err) {
      showToast(err.message || 'Company backup failed', 'error');
    } finally {
      setSingleExportBusy(false);
    }
  };

  const handleSingleCompanyRestore = async () => {
    setSingleRestoreBusy(true);
    try {
      const res = await window.electronAPI?.restoreCompanyBackup?.();
      if (res?.success) {
        showToast(`Restored "${res.companyName}" (other companies untouched)`, 'success');
        await loadAll();
      } else if (!res?.canceled) {
        showToast(res?.error || 'Single-company restore failed', 'error');
      }
    } catch (err) {
      showToast(err.message || 'Single-company restore failed', 'error');
    } finally {
      setSingleRestoreBusy(false);
    }
  };

  const handleRestoreSafetyCopy = async () => {
    if (!safetyTarget) return;
    setSafetyBusy(true);
    try {
      const ok = await window.electronAPI?.restoreBackup?.(safetyTarget.file);
      if (ok) {
        showToast('Safety copy restored. Invoix will restart now.', 'success');
        await window.electronAPI?.driveRestart?.();
      } else {
        showToast('Restore from safety copy failed.', 'error');
      }
    } catch (err) {
      showToast(err.message || 'Restore from safety copy failed.', 'error');
    } finally {
      setSafetyBusy(false);
      setSafetyTarget(null);
    }
  };

  const handleDeleteSafetyCopy = async () => {
    if (!safetyDeleteTarget) return;
    setSafetyBusy(true);
    try {
      const res = await window.electronAPI?.deleteSafetyCopy?.(safetyDeleteTarget.file);
      if (res && res.success === false) {
        showToast(res.error || 'Could not delete the safety copy.', 'error');
      } else {
        showToast('Safety copy deleted.', 'success');
        await loadAll();
      }
    } catch (err) {
      showToast(err.message || 'Could not delete the safety copy.', 'error');
    } finally {
      setSafetyBusy(false);
      setSafetyDeleteTarget(null);
    }
  };

  return (
    <div className="page" style={{ maxWidth: 1100, margin: '0 auto', paddingBottom: 60 }}>
      <PageHeader
        icon={HardDrive}
        title="Backup & Recovery Centre"
        subtitle="Client-side encrypted cloud backups, local safety snapshots, and verified point-in-time restore."
        actions={
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={loadAll}
              disabled={loading || backupBusy}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
            </button>
            {connected && needsAttention && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('/settings')}>
                <AlertTriangle size={14} /> Fix in Settings
              </button>
            )}
            {connected && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleBackupNow}
                disabled={backupBusy || needsAttention}
                title={needsAttention ? attentionText : 'Create an encrypted backup now'}
              >
                {backupBusy ? <Loader2 size={14} className="spin" /> : <CloudUpload size={14} />}
                {backupBusy ? `Backing up… ${backupElapsed}s` : 'Backup Now'}
              </button>
            )}
          </div>
        }
      />

      {backupBusy && (
        <div style={{ marginBottom: 16 }} aria-live="polite">
          <div className="skel" style={{ height: 8, borderRadius: 999 }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: 'var(--stone)', flex: 1, minWidth: 200 }}>
              {backupCancelling
                ? `Cancelling backup… ${backupElapsed}s`
                : `${BACKUP_STAGE_LABELS[backupStage] || 'Starting backup'}… ${backupElapsed}s`}
              {!backupCancelling && ' The backup runs in the main process and continues if you leave this page.'}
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

      {connected && needsAttention && (
        <div className="alert alert-warn" style={{ marginBottom: 16 }}>
          <AlertTriangle size={15} />
          <span>
            {attentionText}. New backups are blocked until this is resolved.{' '}
            <button type="button" className="btn btn-link" style={{ padding: 0 }} onClick={() => navigate('/settings')}>
              Open Settings
            </button>
          </span>
        </div>
      )}

      <FolioStrip
        items={[
          {
            label: 'Local persistence',
            value: 'SQLite Encrypted',
            meta: `${safetyCopies.length} safety copies on disk`,
            icon: HardDrive,
          },
          {
            label: 'Drive Cloud Backup',
            value: connected ? (needsAttention ? 'Needs attention' : 'Connected') : 'Disconnected',
            meta: connected ? (attentionText || driveStatus?.email || 'Google Account') : 'Connect in Settings',
            icon: connected && !needsAttention ? Cloud : CloudOff,
            accent: connected && !needsAttention,
          },
          {
            label: 'Sync key status',
            value: vaultLocked ? 'Locked' : keyConflict ? 'Conflict' : driveStatus?.hasSyncKey ? 'Active' : 'Unconfigured',
            meta: vaultLocked
              ? 'Unlock with Recovery Key'
              : keyConflict
                ? 'Two keys found'
                : driveStatus?.keyFingerprint
                  ? `Key ${driveStatus.keyFingerprint}`
                  : 'AES-256-GCM',
            icon: vaultLocked || keyConflict ? Lock : KeyRound,
          },
          {
            label: 'Pending proposals',
            value: `${pendingCount} pending`,
            meta: pendingCount > 0 ? 'Awaiting desktop approval' : 'Books synchronized',
            icon: FileText,
          },
        ]}
        className="mb-4"
      />

      {/* Grid: Status Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, marginBottom: 24 }}>
        {/* Card 1: Cloud Backup Details */}
        <div className="card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 36, height: 36, borderRadius: '50%', background: connected ? 'var(--success-soft)' : 'var(--paper-2)', color: connected ? 'var(--success)' : 'var(--stone)', display: 'grid', placeItems: 'center' }}>
                <Cloud size={20} />
              </div>
              <div>
                <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, fontFamily: 'var(--font-display)' }}>Google Drive Vault</h3>
                <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                  {connected ? driveStatus?.email : 'Not connected'}
                </div>
              </div>
            </div>
            <span className={`badge ${connected && !needsAttention ? 'badge-success' : needsAttention ? 'badge-warn' : 'badge-neutral'}`} style={{ fontSize: 11 }}>
              {connected ? (needsAttention ? 'Paused' : 'Sync Enabled') : 'Offline'}
            </span>
          </div>

          <div style={{ display: 'grid', gap: 8, fontSize: 13, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--stone)' }}>Last confirmed backup:</span>
              <span style={{ fontWeight: 600 }}>{formatDate(driveStatus?.lastBackupAt)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--stone)' }}>Auto-backup policy:</span>
              <span>
                {needsAttention
                  ? `Paused${pauseReason ? ` (${pauseReason})` : ''}`
                  : driveStatus?.autoBackup !== false
                    ? 'Automatic on change'
                    : 'Manual only'}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--stone)' }}>Available restore points:</span>
              <span style={{ fontWeight: 600 }}>{snapshots.length} cloud snapshots</span>
            </div>
          </div>
        </div>

        {/* Card 2: Local Persistence & Protection */}
        <div className="card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 36, height: 36, borderRadius: '50%', background: 'var(--accent-soft)', color: 'var(--accent)', display: 'grid', placeItems: 'center' }}>
                <ShieldCheck size={20} />
              </div>
              <div>
                <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, fontFamily: 'var(--font-display)' }}>Local Safety Copies</h3>
                <div style={{ fontSize: 12, color: 'var(--stone)' }}>Rollback protection on this PC</div>
              </div>
            </div>
            <span className="badge badge-neutral" style={{ fontSize: 11 }}>
              {safetyCopies.length} Copies Saved
            </span>
          </div>

          <div style={{ display: 'grid', gap: 8, fontSize: 13, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--stone)' }}>Pre-restore snapshots:</span>
              <span style={{ fontWeight: 600 }}>Created automatically before each restore</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--stone)' }}>Database engine:</span>
              <span>SQLite with AES-256 encryption</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--stone)' }}>Safety retention:</span>
              <span>Last 3 pre-restore copies retained</span>
            </div>
          </div>
        </div>
      </div>

      {/* Pending publish retry notice when local proposal accept succeeded offline */}
      {driveStatus?.pendingPublish && (
        <div
          className="card"
          style={{
            padding: 16,
            marginBottom: 20,
            borderColor: 'var(--warn-ink)',
            background: 'var(--accent-soft)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>
              Applied locally — waiting to publish
            </div>
            <div style={{ fontSize: 12, color: 'var(--stone)', marginTop: 2 }}>
              Changes from <b>{driveStatus.pendingPublish.proposalName || 'proposal'}</b> are active in local books.
              Click Retry Publish when online (ledger and stock will not be double-posted).
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={publishBusy}
            onClick={handleRetryPendingPublish}
          >
            {publishBusy ? <Loader2 size={14} className="spin" /> : <CloudUpload size={14} />}
            Retry Publish
          </button>
        </div>
      )}

      {/* Pending Web Proposals */}
      {pendingCount > 0 && (
        <div className="card" style={{ padding: 20, marginBottom: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div>
              <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, fontFamily: 'var(--font-display)' }}>
                Pending Web Proposals ({pendingCount})
              </h3>
              <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                Review changes submitted from Invoix Web before updating desktop books.
              </div>
            </div>
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {proposals.filter((p) => p.status === 'pending').map((p) => (
              <div
                key={p.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '10px 14px',
                  borderRadius: 8,
                  background: 'var(--paper-2)',
                  gap: 10,
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{p.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)' }}>
                    From {p.deviceId || 'web'} · {formatDate(p.createdTime)}
                    {p.isStale ? ' · Stale base' : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setReviewProposalId(p.id)}
                >
                  Review & Apply
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Available Restore Points Table */}
      <div className="card" style={{ padding: 24, marginBottom: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, fontFamily: 'var(--font-display)' }}>
              Cloud Restore Points ({snapshots.length}) · <span className="badge badge-info">{wholeWorkspaceLabel}</span>
            </h3>
            <div style={{ fontSize: 12, color: 'var(--stone)' }}>
              Drive snapshots cover your <b>{wholeWorkspaceLabel}</b>. Use single-company zip actions below to back up or restore one company without touching others.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => handleSingleCompanyBackup(Number(localStorage.getItem('activeCompanyId')) || companies[0]?.id || 1)}
              disabled={singleExportBusy}
            >
              {singleExportBusy ? <Loader2 size={13} className="spin" /> : <Download size={13} />} Export Single Company (.zip)
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleSingleCompanyRestore}
              disabled={singleRestoreBusy}
            >
              {singleRestoreBusy ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />} Restore Single Company
            </button>
          </div>
        </div>

        {snapshots.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '36px 0', color: 'var(--stone)' }}>
            <HardDrive size={32} style={{ margin: '0 auto 8px', opacity: 0.5 }} />
            <div>No remote snapshots found in Google Drive.</div>
            <div style={{ fontSize: 12, marginTop: 4 }}>
              Click "Backup Now" above to create your first encrypted cloud snapshot.
            </div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Snapshot Timestamp</th>
                  <th>Origin Device</th>
                  <th>Format / Encryption</th>
                  <th>Size</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{formatDate(s.createdAt)}</div>
                      <div style={{ fontSize: 11, color: 'var(--stone)', fontFamily: 'var(--font-mono)' }}>{s.name}</div>
                    </td>
                    <td>{s.deviceName || 'Desktop Workspace'}</td>
                    <td>
                      <span className="badge badge-neutral" style={{ fontSize: 10 }}>
                        {Number(s.format) === 1 ? 'Legacy Passphrase' : 'v2 Sync Key (AES-256)'}
                      </span>
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{formatSize(s.size)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => handlePreviewRestore(s)}
                        style={{ marginRight: 6 }}
                      >
                        <Eye size={13} /> Preview
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          setSelectedSnapshotId(s.id);
                          setRestoreOpen(true);
                        }}
                      >
                        <RotateCcw size={13} /> Restore
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pre-Restore Safety Snapshots on Disk */}
      {safetyCopies.length > 0 && (
        <div className="card" style={{ padding: 24, marginBottom: 24 }}>
          <div style={{ marginBottom: 14 }}>
            <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, fontFamily: 'var(--font-display)' }}>
              Local Safety Copies on Disk ({safetyCopies.length})
            </h3>
            <div style={{ fontSize: 12, color: 'var(--stone)' }}>
              Created immediately before previous database restores to prevent any data loss.
            </div>
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {safetyCopies.map((copy, idx) => (
              <div
                key={idx}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '10px 14px',
                  borderRadius: 6,
                  background: 'var(--paper-2)',
                  fontSize: 13,
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontFamily: 'var(--font-mono)', fontSize: 12 }}>{copy.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)' }}>Created {formatDate(copy.mtime)}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--stone)', fontFamily: 'var(--font-mono)' }}>
                    {formatSize(copy.size)}
                  </span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSafetyTarget(copy)}>
                    <RotateCcw size={13} /> Restore
                  </button>
                  {typeof window.electronAPI?.showSafetyCopyLocation === 'function' && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.electronAPI.showSafetyCopyLocation(copy.file)}>
                      <FolderOpen size={13} /> Show in folder
                    </button>
                  )}
                  {typeof window.electronAPI?.deleteSafetyCopy === 'function' && (
                    <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => setSafetyDeleteTarget(copy)}>
                      <Trash2 size={13} /> Delete
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Restore Dialog Modal */}
      <DriveRestoreDialog
        open={restoreOpen}
        initialFileId={selectedSnapshotId}
        onClose={() => setRestoreOpen(false)}
        onRestored={() => {
          setRestoreOpen(false);
          loadAll();
        }}
      />

      {/* Proposal Review Modal */}
      {reviewProposalId && (
        <ProposalReviewModal
          open={Boolean(reviewProposalId)}
          proposalId={reviewProposalId}
          onClose={() => setReviewProposalId(null)}
          onApplied={() => {
            setReviewProposalId(null);
            loadAll();
          }}
          onDecision={() => {
            setReviewProposalId(null);
            loadAll();
          }}
        />
      )}

      {/* Restore Preview Modal */}
      {previewData && (
        <Modal
          open={Boolean(previewData)}
          onClose={() => setPreviewData(null)}
          title="Backup Restore Preview"
        >
          <div style={{ padding: 4 }}>
            {previewData.error ? (
              <div style={{ color: 'var(--danger)', display: 'flex', alignItems: 'center', gap: 8, padding: 12, background: 'var(--danger-soft)', borderRadius: 6 }}>
                <AlertTriangle size={16} /> {previewData.error}
              </div>
            ) : previewData.preview ? (
              <div style={{ display: 'grid', gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--success)', background: 'var(--success-soft)', padding: '10px 14px', borderRadius: 6, fontSize: 13, fontWeight: 600 }}>
                  <CheckCircle2 size={16} /> Envelope verified: integrity and encryption keys valid
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
                  <div className="card" style={{ padding: 12 }}>
                    <div style={{ fontSize: 11, color: 'var(--stone)' }}>Schema Version</div>
                    <div style={{ fontSize: 16, fontWeight: 700, marginTop: 2 }}>v{previewData.preview.schemaVersion}</div>
                  </div>
                  <div className="card" style={{ padding: 12 }}>
                    <div style={{ fontSize: 11, color: 'var(--stone)' }}>File Size</div>
                    <div style={{ fontSize: 16, fontWeight: 700, marginTop: 2 }}>{formatSize(previewData.preview.size)}</div>
                  </div>
                </div>

                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                  Snapshot Contents ({previewData.preview.scopeLabel || wholeWorkspaceLabel}):
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8, textAlign: 'center' }}>
                  <div style={{ padding: 10, background: 'var(--paper-2)', borderRadius: 6 }}>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>{previewData.preview.counts?.companyCount ?? 'unavailable'}</div>
                    <div style={{ fontSize: 11, color: 'var(--stone)' }}>Companies</div>
                  </div>
                  <div style={{ padding: 10, background: 'var(--paper-2)', borderRadius: 6 }}>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>{previewData.preview.counts?.invoiceCount ?? 'unavailable'}</div>
                    <div style={{ fontSize: 11, color: 'var(--stone)' }}>Invoices</div>
                  </div>
                  <div style={{ padding: 10, background: 'var(--paper-2)', borderRadius: 6 }}>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>{previewData.preview.counts?.voucherCount ?? 'unavailable'}</div>
                    <div style={{ fontSize: 11, color: 'var(--stone)' }}>Vouchers</div>
                  </div>
                  <div style={{ padding: 10, background: 'var(--paper-2)', borderRadius: 6 }}>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>{previewData.preview.counts?.customerCount ?? 'unavailable'}</div>
                    <div style={{ fontSize: 11, color: 'var(--stone)' }}>Customers</div>
                  </div>
                  <div style={{ padding: 10, background: 'var(--paper-2)', borderRadius: 6 }}>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>{previewData.preview.counts?.productCount ?? 'unavailable'}</div>
                    <div style={{ fontSize: 11, color: 'var(--stone)' }}>Products</div>
                  </div>
                </div>
                {Array.isArray(previewData.preview.companies) && previewData.preview.companies.length > 0 && (
                  <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                    Companies included:{' '}
                    <b>{previewData.preview.companies.map((c) => `${c.name}${c.gstin ? ` (${c.gstin})` : ''}`).join(', ')}</b>
                  </div>
                )}

                <div style={{ fontSize: 12, color: 'var(--stone)', background: 'var(--paper-2)', padding: 10, borderRadius: 6 }}>
                  Restoring will safely replace current active books with this snapshot. A local safety copy will be created before replacement.
                </div>
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: 20 }}>
                <Loader2 size={24} className="spin" style={{ margin: '0 auto 8px' }} />
                <div>Inspecting backup envelope...</div>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 20, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
              <button type="button" className="btn btn-ghost" onClick={() => setPreviewData(null)}>
                Close
              </button>
              {previewData.preview && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    const snapId = previewData.snapshot.id;
                    setPreviewData(null);
                    setSelectedSnapshotId(snapId);
                    setRestoreOpen(true);
                  }}
                >
                  Proceed to Restore
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}

      <ConfirmDialog
        open={Boolean(safetyTarget)}
        title="Restore this safety copy?"
        message={
          safetyTarget
            ? `"${safetyTarget.name}" (${formatDate(safetyTarget.mtime)}) will replace the current books. A new safety copy is kept and Invoix restarts immediately. Unsaved changes are lost.`
            : ''
        }
        confirmLabel="Restore & restart"
        danger
        busy={safetyBusy}
        onConfirm={handleRestoreSafetyCopy}
        onCancel={() => setSafetyTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(safetyDeleteTarget)}
        title="Delete this safety copy?"
        message={
          safetyDeleteTarget
            ? `"${safetyDeleteTarget.name}" is permanently removed. This is the rollback protection for a previous restore and cannot be undone.`
            : ''
        }
        confirmLabel="Delete copy"
        danger
        busy={safetyBusy}
        onConfirm={handleDeleteSafetyCopy}
        onCancel={() => setSafetyDeleteTarget(null)}
      />

      {toast && <Toast message={toast.message} type={toast.type} />}
    </div>
  );
}
