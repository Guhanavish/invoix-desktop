import React, { useState, useEffect, useCallback } from 'react';
import { ShieldCheck, Check, X, RefreshCw, Clock, User, Mail, Phone, Building2, MapPin, Loader2 } from 'lucide-react';

export default function Approvals() {
  const [approvals, setApprovals] = useState(null);
  const [busy, setBusy] = useState('');
  const [toast, setToast] = useState(null);

  const load = useCallback(async () => {
    setBusy('_load');
    try {
      const list = await window.electronAPI?.getApprovals();
      setApprovals(list || []);
    } catch (e) {
      setApprovals([]);
      setToast({ message: e.message || 'Failed to load approvals', severity: 'error' });
      setTimeout(() => setToast(null), 4000);
    } finally {
      setBusy('');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleApprove = async (id) => {
    setBusy(id);
    try {
      const res = await window.electronAPI?.approveApproval(id);
      if (res && res.status === 'approved') {
        setToast({ message: 'Approved — changes synced to web', severity: 'success' });
      } else {
        setToast({ message: 'Approved', severity: 'success' });
      }
    } catch (e) {
      setToast({ message: e.message || 'Approve failed', severity: 'error' });
    } finally {
      setBusy('');
      load();
      setTimeout(() => setToast(null), 4000);
    }
  };

  const handleReject = async (id) => {
    setBusy(id);
    try {
      await window.electronAPI?.rejectApproval(id);
      setToast({ message: 'Rejected', severity: 'success' });
    } catch (e) {
      setToast({ message: e.message || 'Reject failed', severity: 'error' });
    } finally {
      setBusy('');
      load();
      setTimeout(() => setToast(null), 4000);
    }
  };

  if (approvals === null) {
    return <div style={{ padding: 32, color: 'var(--stone)', display: 'flex', alignItems: 'center', gap: 8 }}><Loader2 size={16} className="spin" /> Loading approvals…</div>;
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <ShieldCheck size={24} color="var(--accent)" />
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700 }}>Approvals</h1>
          <span className="badge badge-neutral" style={{ marginLeft: 8 }}>{approvals.length} pending</span>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={load} disabled={busy === '_load'}><RefreshCw size={14} /> Refresh</button>
      </div>

      <div style={{ background: 'var(--paper-2)', border: '1px solid var(--line)', borderRadius: 10, padding: 12, marginBottom: 16, fontSize: 13, color: 'var(--stone)', lineHeight: 1.6 }}>
        Profile changes requested from the web appear here. <b>Approve</b> to apply them to the website and sync them to this app, or <b>Reject</b> to discard. Email changes will require re-verification.
      </div>

      {approvals.length === 0 ? (
        <div className="card card-pad" style={{ textAlign: 'center', padding: 40, color: 'var(--stone)' }}>
          <Clock size={32} color="var(--stone-light)" style={{ marginBottom: 12 }} />
          <div style={{ fontWeight: 600, marginBottom: 4 }}>No pending approvals</div>
          <div style={{ fontSize: 13 }}>When you edit your profile on the website, the request appears here for verification.</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {approvals.map((a) => (
            <div key={a.id} className="card card-pad" style={{ borderLeft: '4px solid var(--accent)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--stone-light)' }}>
                  {new Date(a.createdAt).toLocaleString()} · {a.userId}
                </div>
                <span className="badge badge-pending">pending</span>
              </div>

              <div style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
                {Object.entries(a.changes).map(([k, v]) => {
                  const current = a.current ? a.current[k] : null;
                  const Icon = k === 'email' ? Mail : k === 'phone' ? Phone : k === 'businessName' ? Building2 : k === 'address' || k === 'city' ? MapPin : User;
                  return (
                    <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', background: 'var(--paper-2)', border: '1px solid var(--line)', borderRadius: 8 }}>
                      <Icon size={14} color="var(--stone)" />
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, textTransform: 'uppercase', color: 'var(--stone)', minWidth: 110 }}>{k}</span>
                      <span style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                        <span style={{ color: 'var(--stone-light)', textDecoration: 'line-through' }}>{String(current || '—')}</span>
                        <span style={{ color: 'var(--ink)', fontWeight: 600 }}>→ {String(v)}</span>
                      </span>
                    </div>
                  );
                })}
              </div>

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button className="btn btn-ghost btn-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }} onClick={() => handleReject(a.id)} disabled={!!busy}>
                  {busy === a.id ? <Loader2 size={14} className="spin" /> : <X size={14} />} Reject
                </button>
                <button className="btn btn-primary btn-sm" onClick={() => handleApprove(a.id)} disabled={!!busy}>
                  {busy === a.id ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Approve
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {toast && (
        <div className={toast.severity === 'error' ? 'toast toast-error' : 'toast'}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
