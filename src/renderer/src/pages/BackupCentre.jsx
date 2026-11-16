import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  HardDrive,
  Cloud,
  CloudOff,
  CloudUpload,
  RefreshCw,
  Clock,
  AlertTriangle,
  CheckCircle2,
  FileText,
  KeyRound,
  RotateCcw,
  Eye,
  Loader2,
  Lock,
  Download,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Toast from '../components/Toast';
import DriveRestoreDialog from '../components/DriveRestoreDialog';
import ProposalReviewModal from '../components/ProposalReviewModal';
import Modal from '../components/Modal';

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

export default function BackupCentre() {
  const [driveStatus, setDriveStatus] = useState(null);
  const [snapshots, setSnapshots] = useState([]);
  const [safetyCopies, setSafetyCopies] = useState([]);
  const [proposals, setProposals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [backupBusy, setBackupBusy] = useState(false);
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
      const [st, snapRes, propRes, safeRes] = await Promise.all([
        window.electronAPI?.driveStatus?.() || null,
        window.electronAPI?.driveList?.() || null,
        window.electronAPI?.driveListProposals?.() || null,
        window.electronAPI?.driveListSafetyCopies?.() || [],
      ]);

      setDriveStatus(st);
      if (snapRes?.snapshots) setSnapshots(snapRes.snapshots);
      if (propRes?.proposals) setProposals(propRes.proposals);
      if (Array.isArray(safeRes)) setSafetyCopies(safeRes);
    } catch (err) {
      showToast('Error loading backup diagnostics: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const unsubscribe = window.electronAPI?.onDriveEvent?.(() => loadAll());
    return () => unsubscribe?.();
  }, [loadAll]);

  const handleBackupNow = async () => {
    setBackupBusy(true);
    showToast('Starting encrypted backup to Google Drive...', 'info');
    try {
      const result = await window.electronAPI?.driveBackup?.();
      if (result?.success) {
        showToast('Backup completed and verified in Google Drive.', 'success');
        await loadAll();
      } else {
        showToast(result?.error || 'Backup could not be completed.', 'error');
      }
    } catch (err) {
      showToast('Backup failed: ' + err.message, 'error');
    } finally {
      setBackupBusy(false);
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
  const pendingCount = proposals.filter((p) => p.status === 'pending').length;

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
            {connected && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleBackupNow}
                disabled={backupBusy}
              >
                {backupBusy ? <Loader2 size={14} className="spin" /> : <CloudUpload size={14} />}
                {backupBusy ? 'Uploading Encrypted Backup…' : 'Backup Now'}
              </button>
            )}
          </div>
        }
      />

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
            value: connected ? 'Connected' : 'Disconnected',
            meta: connected ? driveStatus?.email || 'Google Account' : 'Connect in Settings',
            icon: connected ? Cloud : CloudOff,
            accent: connected,
          },
          {
            label: 'Sync key status',
            value: driveStatus?.hasSyncKey ? 'Active' : 'Unconfigured',
            meta: driveStatus?.keyFingerprint ? `Key ${driveStatus.keyFingerprint}` : 'AES-256-GCM',
            icon: KeyRound,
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
              <div style={{ width: 36, height: 36, borderRadius: '50%', background: connected ? 'var(--ok-soft, #ecfdf5)' : 'var(--paper-2)', color: connected ? 'var(--ok, #047857)' : 'var(--stone)', display: 'grid', placeItems: 'center' }}>
                <Cloud size={20} />
              </div>
              <div>
                <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, fontFamily: 'var(--font-display)' }}>Google Drive Vault</h3>
                <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                  {connected ? driveStatus?.email : 'Not connected'}
                </div>
              </div>
            </div>
            <span className={`badge ${connected ? 'badge-success' : 'badge-neutral'}`} style={{ fontSize: 11 }}>
              {connected ? 'Sync Enabled' : 'Offline'}
            </span>
          </div>

          <div style={{ display: 'grid', gap: 8, fontSize: 13, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--stone)' }}>Last confirmed backup:</span>
              <span style={{ fontWeight: 600 }}>{formatDate(driveStatus?.lastBackupAt)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--stone)' }}>Auto-backup policy:</span>
              <span>{driveStatus?.autoBackup !== false ? 'Automatic on change' : 'Manual only'}</span>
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
              <div style={{ width: 36, height: 36, borderRadius: '50%', background: 'var(--accent-faint, #fef3c7)', color: 'var(--accent, #d97706)', display: 'grid', placeItems: 'center' }}>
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

      {/* Available Restore Points Table */}
      <div className="card" style={{ padding: 24, marginBottom: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, fontFamily: 'var(--font-display)' }}>
              Cloud Restore Points ({snapshots.length})
            </h3>
            <div style={{ fontSize: 12, color: 'var(--stone)' }}>
              Verified point-in-time snapshots stored in your Google Drive application folder.
            </div>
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
            <table className="table" style={{ width: '100%' }}>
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
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontFamily: 'var(--font-mono)', fontSize: 12 }}>{copy.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)' }}>Created {formatDate(copy.mtime)}</div>
                </div>
                <div style={{ fontSize: 12, color: 'var(--stone)', fontFamily: 'var(--font-mono)' }}>
                  {formatSize(copy.size)}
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
          proposalId={reviewProposalId}
          onClose={() => setReviewProposalId(null)}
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
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ok, #047857)', background: 'var(--ok-soft, #ecfdf5)', padding: '10px 14px', borderRadius: 6, fontSize: 13, fontWeight: 600 }}>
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

                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>Snapshot Contents Breakdown:</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, textAlign: 'center' }}>
                  <div style={{ padding: 10, background: 'var(--paper-2)', borderRadius: 6 }}>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>{previewData.preview.counts?.companyCount || 0}</div>
                    <div style={{ fontSize: 11, color: 'var(--stone)' }}>Companies</div>
                  </div>
                  <div style={{ padding: 10, background: 'var(--paper-2)', borderRadius: 6 }}>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>{previewData.preview.counts?.voucherCount || 0}</div>
                    <div style={{ fontSize: 11, color: 'var(--stone)' }}>Vouchers</div>
                  </div>
                  <div style={{ padding: 10, background: 'var(--paper-2)', borderRadius: 6 }}>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>{previewData.preview.counts?.customerCount || 0}</div>
                    <div style={{ fontSize: 11, color: 'var(--stone)' }}>Customers</div>
                  </div>
                  <div style={{ padding: 10, background: 'var(--paper-2)', borderRadius: 6 }}>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>{previewData.preview.counts?.productCount || 0}</div>
                    <div style={{ fontSize: 11, color: 'var(--stone)' }}>Products</div>
                  </div>
                </div>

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

      {toast && <Toast message={toast.message} type={toast.type} />}
    </div>
  );
}
