import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  Check,
  X,
  RefreshCw,
  Clock,
  User,
  Users,
  ListChecks,
  Hourglass,
  Mail,
  Phone,
  Building2,
  MapPin,
  Loader2,
  AlertTriangle,
  ArrowRight,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Toast from '../components/Toast';
import EmptyState from '../components/EmptyState';

export default function Approvals() {
  const [approvals, setApprovals] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState('');
  const [toast, setToast] = useState(null);
  const navigate = useNavigate();

  const showToast = (message, severity = 'success') => {
    setToast({ message, severity });
    setTimeout(() => setToast(null), 4000);
  };

  const load = useCallback(async () => {
    setBusy('_load');
    setLoadError('');
    try {
      const list = await window.electronAPI?.getApprovals();
      setApprovals(Array.isArray(list) ? list : []);
    } catch (e) {
      // Keep the previous list (if any) and surface the failure instead of
      // pretending there is nothing pending.
      setLoadError(e.message || 'Failed to load approvals');
    } finally {
      setBusy('');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleApprove = async (id) => {
    setBusy(id);
    try {
      const res = await window.electronAPI?.approveApproval(id);
      const approved = res && (res.status === 'approved' || res.success === true);
      if (approved) {
        showToast('Approved — changes synced to the web portal');
      } else {
        showToast((res && (res.error || res.message)) || 'Approve did not complete', 'error');
      }
    } catch (e) {
      showToast(e.message || 'Approve failed', 'error');
    } finally {
      setBusy('');
      load();
    }
  };

  const handleReject = async (id) => {
    setBusy(id);
    try {
      const res = await window.electronAPI?.rejectApproval(id);
      if (res && res.success === false) {
        showToast(res.error || 'Reject did not complete', 'error');
      } else {
        showToast('Rejected');
      }
    } catch (e) {
      showToast(e.message || 'Reject failed', 'error');
    } finally {
      setBusy('');
      load();
    }
  };

  return (
    <div className="page">
      <PageHeader
        icon={ShieldCheck}
        title="Approvals"
        badge={approvals && approvals.length > 0 ? <span className="badge badge-neutral">{approvals.length} pending</span> : <span className="badge badge-neutral">Retired</span>}
        subtitle="Profile changes requested from the web portal are reviewed and applied here."
        actions={
          <button type="button" className="btn btn-ghost btn-sm" onClick={load} disabled={busy === '_load'}>
            <RefreshCw size={14} className={busy === '_load' ? 'spin' : ''} /> Refresh
          </button>
        }
      />

      {approvals && approvals.length > 0 && (() => {
        const requesters = new Set(approvals.map((approval) => approval.userId)).size;
        const fieldCount = approvals.reduce(
          (sum, approval) => sum + Object.keys(approval.changes || {}).length,
          0
        );
        const oldest = approvals.reduce((min, approval) => {
          const stamp = new Date(approval.createdAt).getTime();
          return Number.isFinite(stamp) ? Math.min(min, stamp) : min;
        }, Infinity);
        const oldestDays = Number.isFinite(oldest)
          ? Math.max(0, Math.floor((Date.now() - oldest) / 86400000))
          : null;
        return (
          <FolioStrip
            items={[
              {
                label: 'Pending',
                value: approvals.length,
                meta: 'Awaiting review',
                icon: Clock,
                accent: true,
              },
              {
                label: 'Requesters',
                value: requesters,
                meta: 'Distinct web accounts',
                icon: Users,
              },
              {
                label: 'Fields changed',
                value: fieldCount,
                meta: 'Across all requests',
                icon: ListChecks,
              },
              {
                label: 'Oldest',
                value: oldestDays === null ? '—' : `${oldestDays}d`,
                meta: oldestDays === null ? 'No timestamp' : 'Since submission',
                icon: Hourglass,
              },
            ]}
          />
        );
      })()}

      <div className="alert alert-info">
        <ShieldCheck size={16} />
        <div>
          Hosted profile approvals are retired. Web portal edits now travel end-to-end encrypted through your own Google Drive folder. Review them in the Backup &amp; Recovery Centre.
        </div>
      </div>

      {loadError ? (
        <div className="card card-pad" role="alert">
          <div className="row" style={{ gap: 8, color: 'var(--danger)', fontWeight: 600, marginBottom: 6 }}>
            <AlertTriangle size={16} /> Could not load approvals
          </div>
          <p className="small text-muted" style={{ marginTop: 0 }}>{loadError}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={load} disabled={busy === '_load'}>
            <RefreshCw size={14} className={busy === '_load' ? 'spin' : ''} /> Retry
          </button>
        </div>
      ) : approvals === null ? (
        <div className="empty-state" aria-busy="true">
          <Loader2 size={24} className="spin" />
          <div className="empty-title">Loading approvals…</div>
        </div>
      ) : approvals.length === 0 ? (
        <div className="stack">
          <EmptyState
            icon={Clock}
            title="No pending approvals"
            subtitle="Hosted profile approvals are retired. Review encrypted web edits in the Backup & Recovery Centre instead."
          />
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/backup-centre')}>
              Open Backup Centre <ArrowRight size={14} />
            </button>
          </div>
        </div>
      ) : (
        <div className="stack">
          {approvals.map((approval) => (
            <div key={approval.id} className="card">
              <div className="card-head">
                <div>
                  <div className="small mono text-muted">
                    {new Date(approval.createdAt).toLocaleString()} · {approval.userId}
                  </div>
                  <h3 className="card-title">Profile change request</h3>
                </div>
                <span className="badge badge-warn">Pending approval</span>
              </div>
              <div className="card-body stack">
                <div className="stack">
                  {Object.entries(approval.changes).map(([key, value]) => {
                    const current = approval.current ? approval.current[key] : null;
                    const Icon =
                      key === 'email'
                        ? Mail
                        : key === 'phone'
                          ? Phone
                          : key === 'businessName'
                            ? Building2
                            : key === 'address' || key === 'city'
                              ? MapPin
                              : User;
                    return (
                      <div key={key} className="change-row">
                        <Icon size={14} className="text-muted" />
                        <span className="change-key">{key}</span>
                        <span className="row">
                          <span className="change-old">{String(current || '—')}</span>
                          <span className="change-new">→ {String(value)}</span>
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="row end">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm text-danger"
                    onClick={() => handleReject(approval.id)}
                    disabled={Boolean(busy)}
                  >
                    {busy === approval.id ? <Loader2 size={14} className="spin" /> : <X size={14} />} Reject
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => handleApprove(approval.id)}
                    disabled={Boolean(busy)}
                  >
                    {busy === approval.id ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Approve
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Toast message={toast?.message} type={toast?.severity === 'error' ? 'error' : 'success'} />
    </div>
  );
}
