import React, { useState, useEffect } from 'react';
import { AlertTriangle, RefreshCw, FileText, Download, ShieldAlert, ArrowLeft } from 'lucide-react';
import { getActiveBrandIcon } from '../lib/brandIcons';

export default function StartupErrorScreen({ error, onDismissReadOnly }) {
  const [backups, setBackups] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [exportedPath, setExportedPath] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const list = await window.electronAPI?.listBackups();
        setBackups(list || []);
      } catch (e) {}
    })();
  }, []);

  const handleRestoreNewest = async () => {
    if (backups.length === 0) {
      setMessage('No backup files found on disk.');
      return;
    }
    setLoading(true);
    try {
      const newest = backups[0];
      await window.electronAPI?.restoreBackup(newest.file);
      setMessage(`Successfully restored from ${newest.file}. Reloading app...`);
      setTimeout(() => {
        window.location.reload();
      }, 1500);
    } catch (err) {
      setMessage(`Restore failed: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleRestorePremigration = async () => {
    setLoading(true);
    try {
      await window.electronAPI?.restorePremigration();
      setMessage('Pre-migration snapshot restored successfully. Reloading app...');
      setTimeout(() => {
        window.location.reload();
      }, 1500);
    } catch (err) {
      setMessage(`Rollback failed: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleExportDiagnostics = async () => {
    setLoading(true);
    try {
      const res = await window.electronAPI?.exportDiagnostics();
      if (res?.success) {
        setExportedPath(res.filePath);
        setMessage(`Diagnostics export saved to: ${res.filePath}`);
      }
    } catch (err) {
      setMessage(`Export failed: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'var(--paper)',
      color: 'var(--ink)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
      zIndex: 99999,
      fontFamily: 'var(--font-sans, system-ui, sans-serif)'
    }}>
      <div style={{
        maxWidth: 640,
        width: '100%',
        backgroundColor: 'var(--paper-2)',
        border: '1px solid var(--line-strong)',
        borderRadius: 16,
        padding: 32,
        boxShadow: '0 20px 40px rgba(0, 0, 0, 0.08)'
      }}>
        {/* Brand Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20, paddingBottom: 16, borderBottom: '1px solid var(--line)' }}>
          <img
            src={getActiveBrandIcon()}
            alt="Invoix"
            style={{ width: 34, height: 34, borderRadius: 8, objectFit: 'contain' }}
          />
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, fontFamily: 'var(--font-display, serif)', color: 'var(--ink)' }}>Invoix</div>
            <div style={{ fontSize: 12, color: 'var(--stone)' }}>Ledger · Billing · GST</div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16 }}>
          <div style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            backgroundColor: 'var(--danger-soft)',
            color: 'var(--danger)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}>
            <AlertTriangle size={24} />
          </div>
          <div>
            <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0, color: 'var(--danger)' }}>
              Database Startup Error
            </h1>
            <div style={{ fontSize: 13, fontFamily: 'monospace', color: 'var(--stone)' }}>
              Error Code: <b>{error?.code || 'E_DB_CORRUPT'}</b>
            </div>
          </div>
        </div>

        <div style={{
          backgroundColor: 'var(--danger-soft)',
          border: '1px solid var(--danger-border, var(--danger))',
          borderRadius: 8,
          padding: 14,
          fontSize: 14,
          color: 'var(--danger)',
          lineHeight: 1.5,
          marginBottom: 20
        }}>
          {error?.message || 'The database file failed integrity verification or could not be opened safely.'}
        </div>

        {error?.detail && (
          <div style={{
            fontSize: 12,
            fontFamily: 'monospace',
            backgroundColor: 'var(--paper-3)',
            padding: 10,
            borderRadius: 6,
            marginBottom: 20,
            maxHeight: 100,
            overflowY: 'auto'
          }}>
            {error.detail}
          </div>
        )}

        <div style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 20 }}>
          Your data has been preserved. You can restore from an automatic backup generation, open in read-only mode to view cached records, or export a redacted diagnostic bundle for support.
        </div>

        {message && (
          <div style={{
            padding: 10,
            borderRadius: 6,
            backgroundColor: message.includes('failed') ? 'var(--danger-soft)' : 'var(--success-soft)',
            color: message.includes('failed') ? 'var(--danger)' : 'var(--success)',
            fontSize: 13,
            marginBottom: 16
          }}>
            {message}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            className="btn btn-primary"
            disabled={loading || backups.length === 0}
            onClick={handleRestoreNewest}
            style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, height: 40 }}
          >
            <RefreshCw size={16} />
            Restore Newest Backup ({backups.length} available)
          </button>

          {error?.code === 'E_MIGRATION_FAILED' && (
            <button
              className="btn btn-ghost"
              disabled={loading}
              onClick={handleRestorePremigration}
              style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, height: 40 }}
            >
              <ShieldAlert size={16} />
              Restore Pre-Migration Snapshot
            </button>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <button
              className="btn btn-ghost"
              disabled={loading}
              onClick={onDismissReadOnly}
              style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, height: 40 }}
            >
              <ArrowLeft size={16} />
              Open Anyway (Read-Only)
            </button>
            <button
              className="btn btn-ghost"
              disabled={loading}
              onClick={handleExportDiagnostics}
              style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, height: 40 }}
            >
              <Download size={16} />
              Export Diagnostics ZIP
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
