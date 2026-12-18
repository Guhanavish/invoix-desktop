import React, { useState, useEffect, useCallback } from 'react';
import { AlertTriangle, RefreshCw, Download, ShieldAlert, Copy, RotateCcw } from 'lucide-react';
import { brandIcon } from '../lib/brandIcons';
import ConfirmDialog from './ConfirmDialog';

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

function formatWhen(value) {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('en-IN');
}

/**
 * Startup failure screen.
 *
 * It deliberately does NOT offer a fake "read-only" mode: if the database did
 * not open, the rest of the app cannot work. The user gets honest recovery
 * actions instead (pick a backup, roll back a migration, retry, export
 * diagnostics).
 */
export default function StartupErrorScreen({ error }) {
  const [backups, setBackups] = useState([]);
  const [selectedFile, setSelectedFile] = useState('');
  const [loading, setLoading] = useState('');
  const [notice, setNotice] = useState(null); // { kind: 'success'|'error'|'info', text }
  const [exportedPath, setExportedPath] = useState('');
  const [confirm, setConfirm] = useState(null); // { title, message, action }

  const loadBackups = useCallback(async () => {
    try {
      const list = await window.electronAPI?.listBackups();
      const sorted = (Array.isArray(list) ? list : [])
        .slice()
        .sort((a, b) => new Date(b.mtime).getTime() - new Date(a.mtime).getTime());
      setBackups(sorted);
      setSelectedFile((prev) => prev || sorted[0]?.file || '');
    } catch (e) {
      setBackups([]);
    }
  }, []);

  useEffect(() => { loadBackups(); }, [loadBackups]);

  const copyText = async (text, label) => {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      setNotice({ kind: 'success', text: `${label} copied.` });
    } catch (e) {
      setNotice({ kind: 'error', text: `Could not copy ${label.toLowerCase()}.` });
    }
  };

  const doRestoreBackup = async () => {
    setLoading('restore');
    setNotice(null);
    try {
      const res = await window.electronAPI?.restoreBackup(selectedFile);
      if (res && res.success === false) {
        throw new Error(res.error || 'Restore failed.');
      }
      setNotice({ kind: 'success', text: 'Backup restored. Restart Invoix to open it.' });
      await loadBackups();
    } catch (err) {
      setNotice({ kind: 'error', text: `Restore failed: ${err.message}` });
    } finally {
      setLoading('');
      setConfirm(null);
    }
  };

  const doRestorePremigration = async () => {
    setLoading('premigration');
    setNotice(null);
    try {
      await window.electronAPI?.restorePremigration();
      setNotice({ kind: 'success', text: 'Pre-migration snapshot restored. Restart Invoix to open it.' });
    } catch (err) {
      setNotice({ kind: 'error', text: `Rollback failed: ${err.message}` });
    } finally {
      setLoading('');
      setConfirm(null);
    }
  };

  const handleExportDiagnostics = async () => {
    setLoading('export');
    setNotice(null);
    try {
      const res = await window.electronAPI?.exportDiagnostics();
      if (res?.success) {
        setExportedPath(res.filePath);
        setNotice({ kind: 'success', text: 'Diagnostics export created.' });
      } else {
        setNotice({ kind: 'error', text: `Export failed: ${res?.error || 'unknown error'}` });
      }
    } catch (err) {
      setNotice({ kind: 'error', text: `Export failed: ${err.message}` });
    } finally {
      setLoading('');
    }
  };

  const noticeStyle = notice?.kind === 'error'
    ? { backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }
    : notice?.kind === 'info'
      ? { backgroundColor: 'var(--paper-3)', color: 'var(--ink)' }
      : { backgroundColor: 'var(--success-soft)', color: 'var(--success)' };

  const detailText = typeof error?.detail === 'string' ? error.detail : JSON.stringify(error?.detail || '', null, 2);

  return (
    <div style={{
      position: 'fixed', inset: 0, backgroundColor: 'var(--paper)', color: 'var(--ink)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
      zIndex: 99999, fontFamily: 'var(--font-sans, system-ui, sans-serif)', overflow: 'auto',
    }}>
      <div style={{
        maxWidth: 680, width: '100%', backgroundColor: 'var(--paper-2)',
        border: '1px solid var(--line-strong)', borderRadius: 16, padding: 32,
        boxShadow: '0 20px 40px rgba(0, 0, 0, 0.08)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20, paddingBottom: 16, borderBottom: '1px solid var(--line)' }}>
          <img src={brandIcon} alt="Invoix" style={{ width: 34, height: 34, borderRadius: 8, objectFit: 'contain' }} />
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, fontFamily: 'var(--font-display, serif)' }}>Invoix</div>
            <div style={{ fontSize: 12, color: 'var(--stone)' }}>Ledger · Billing · GST</div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16 }}>
          <div style={{
            width: 44, height: 44, borderRadius: 12, backgroundColor: 'var(--danger-soft)',
            color: 'var(--danger)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <AlertTriangle size={24} />
          </div>
          <div>
            <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0, color: 'var(--danger)' }}>Database Startup Error</h1>
            <div style={{ fontSize: 13, fontFamily: 'monospace', color: 'var(--stone)' }}>
              Error Code: <b>{error?.code || 'E_DB_CORRUPT'}</b>
            </div>
          </div>
        </div>

        <div style={{
          backgroundColor: 'var(--danger-soft)', border: '1px solid var(--danger-border, var(--danger))',
          borderRadius: 8, padding: 14, fontSize: 14, color: 'var(--danger)', lineHeight: 1.5, marginBottom: 20,
        }}>
          {error?.message || 'The database file failed integrity verification or could not be opened safely.'}
        </div>

        {detailText && (
          <div style={{ marginBottom: 20 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--stone)' }}>Technical detail</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyText(detailText, 'Details')}>
                <Copy size={12} /> Copy
              </button>
            </div>
            <div style={{
              fontSize: 12, fontFamily: 'monospace', backgroundColor: 'var(--paper-3)',
              padding: 10, borderRadius: 6, maxHeight: 120, overflowY: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all',
            }}>
              {detailText}
            </div>
          </div>
        )}

        <div style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 16 }}>
          Your data has been preserved. Pick a backup to restore, roll back a failed migration, or export a redacted diagnostic bundle for support.
        </div>

        {notice && (
          <div role="status" style={{ padding: 10, borderRadius: 6, fontSize: 13, marginBottom: 16, ...noticeStyle }}>
            {notice.text}
          </div>
        )}
        {exportedPath && (
          <div style={{ fontSize: 12, fontFamily: 'monospace', marginBottom: 16, wordBreak: 'break-all' }}>
            {exportedPath}
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 8 }} onClick={() => copyText(exportedPath, 'Path')}>
              <Copy size={12} /> Copy path
            </button>
          </div>
        )}

        {backups.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--stone)', marginBottom: 6 }}>
              Available backup generations ({backups.length})
            </div>
            <div role="radiogroup" aria-label="Backup to restore" style={{ display: 'grid', gap: 6, maxHeight: 150, overflowY: 'auto' }}>
              {backups.map((b) => (
                <label key={b.file} style={{
                  display: 'flex', gap: 10, alignItems: 'center', padding: '8px 10px', cursor: 'pointer',
                  border: '1px solid var(--line)', borderRadius: 6,
                  background: selectedFile === b.file ? 'var(--paper-3)' : 'transparent',
                }}>
                  <input
                    type="radio"
                    name="backup"
                    checked={selectedFile === b.file}
                    onChange={() => setSelectedFile(b.file)}
                  />
                  <span style={{ flex: 1, fontSize: 12 }}>
                    Generation {b.index} · {formatBytes(b.size)}
                    {b.mtime ? ` · ${formatWhen(b.mtime)}` : ''}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            className="btn btn-primary"
            disabled={Boolean(loading) || !selectedFile}
            onClick={() => setConfirm({
              title: 'Restore this backup?',
              message: 'The current database will be replaced by the selected backup generation. A pre-restore safety copy is kept on disk.',
              action: doRestoreBackup,
            })}
            style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, height: 40 }}
          >
            <RefreshCw size={16} />
            Restore Selected Backup ({backups.length} available)
          </button>

          {error?.code === 'E_MIGRATION_FAILED' && (
            <button
              className="btn btn-ghost"
              disabled={Boolean(loading)}
              onClick={() => setConfirm({
                title: 'Roll back the migration?',
                message: 'The pre-migration snapshot will replace the current database.',
                action: doRestorePremigration,
              })}
              style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, height: 40 }}
            >
              <ShieldAlert size={16} />
              Restore Pre-Migration Snapshot
            </button>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <button
              className="btn btn-ghost"
              disabled={Boolean(loading)}
              onClick={() => window.location.reload()}
              style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, height: 40 }}
            >
              <RotateCcw size={16} />
              Retry Startup
            </button>
            <button
              className="btn btn-ghost"
              disabled={Boolean(loading)}
              onClick={handleExportDiagnostics}
              style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, height: 40 }}
            >
              <Download size={16} />
              Export Diagnostics ZIP
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.title || 'Please confirm'}
        message={confirm?.message || ''}
        confirmLabel="Restore"
        danger
        busy={Boolean(loading)}
        onConfirm={() => confirm?.action?.()}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
