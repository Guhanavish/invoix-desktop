import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2, Plus, BadgeCheck, LogOut, Loader2, KeyRound, Check,
  CloudDownload, Sun, Moon, WifiOff, HardDrive, ShieldCheck, AlertTriangle,
} from 'lucide-react';
import DriveRestoreDialog from '../components/DriveRestoreDialog';
import ConfirmDialog from '../components/ConfirmDialog';
import { brandIcon } from '../lib/brandIcons';
import { useThemeMode } from '../contexts/ThemeContext';

const gradients = [
  ['var(--accent)', 'var(--accent-dark)'],
  ['var(--ink)', 'var(--sidebar-bg-2)'],
  ['var(--success)', 'var(--ink)'],
  ['var(--accent-dark)', 'var(--ink)'],
  ['var(--sidebar-bg-2)', 'var(--accent)'],
  ['var(--ink-2)', 'var(--success)'],
];

function EntryGate({ forceRelogin, onDone, onGuest }) {
  const [remember, setRemember] = useState(true);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [guestBusy, setGuestBusy] = useState(false);
  const [error, setError] = useState('');

  const google = async () => {
    setGoogleBusy(true);
    setError('');
    try {
      const r = await window.electronAPI?.authGoogle(remember);
      if (r && (r.success || (r.status && r.status.googleSignedIn))) {
        onDone(r.status || null, r);
        return;
      }
      setError((r && r.error) || 'Google sign-in failed.');
    } catch (err) {
      setError(err.message || 'Google sign-in failed.');
    } finally {
      setGoogleBusy(false);
    }
  };

  const guest = async () => {
    setGuestBusy(true);
    setError('');
    try {
      const r = await window.electronAPI?.authContinueOffline();
      if (r && r.success) {
        onGuest(r.status || null);
        return;
      }
      setError((r && r.error) || 'Could not start offline workspace.');
    } catch (err) {
      setError(err.message || 'Could not start offline workspace.');
    } finally {
      setGuestBusy(false);
    }
  };

  return (
    <div style={{ width: '100%', maxWidth: 380, margin: '0 auto', textAlign: 'left' }}>
      <button
        type="button"
        onClick={google}
        disabled={googleBusy || guestBusy}
        style={{
          width: '100%', padding: '12px', fontSize: 14, fontWeight: 600, cursor: 'pointer',
          borderRadius: 10, border: '1px solid rgba(255,255,255,0.25)', marginBottom: 12,
          background: googleBusy ? 'rgba(255,255,255,0.12)' : 'var(--gate-ink)', color: 'var(--gate-bg)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
        }}
      >
        {googleBusy ? <Loader2 size={16} className="spin" /> : (
          <svg width="16" height="16" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.3H12v4.5h6.5c-.1 1.1-.8 2.7-2.4 3.8l-.1.1 3.5 2.7.2.1c2.2-2 3.8-5 3.8-8.9z" /><path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.8-2.9c-1 .7-2.4 1.2-4.1 1.2-3.1 0-5.8-2.1-6.8-5l-.1.1-3.6 2.8v.1C3.5 21.3 7.5 24 12 24z" /><path fill="#FBBC05" d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4l-.1-.1-3.6-2.8-.1.1C.5 8.6 0 10.2 0 12s.5 3.4 1.4 4.9l3.8-2.5z" /><path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.5 0 3.5 2.7 1.4 6.7l3.8 2.9c1-2.9 3.7-4.9 6.8-4.9z" /></svg>
        )}
        {googleBusy ? 'Waiting for Google authorization…' : 'Continue with Google'}
      </button>

      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'rgba(255,255,255,0.75)', cursor: 'pointer', marginBottom: 14 }}>
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} style={{ width: 16, height: 16, accentColor: 'var(--accent)' }} />
        Stay signed in with Google on this PC
      </label>

      {!forceRelogin && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.15)' }} />
            <span style={{ fontSize: 11, letterSpacing: '0.1em', color: 'rgba(255,255,255,0.62)' }}>OR USE LOCALLY</span>
            <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.15)' }} />
          </div>
          <button
            type="button"
            onClick={guest}
            disabled={googleBusy || guestBusy}
            style={{
              width: '100%', padding: '11px', fontSize: 14, fontWeight: 600, cursor: 'pointer',
              borderRadius: 10, border: '1px solid rgba(255,255,255,0.22)',
              background: 'rgba(255,255,255,0.06)', color: 'var(--gate-ink)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            }}
          >
            {guestBusy ? <Loader2 size={15} className="spin" /> : <WifiOff size={15} />}
            Continue offline
          </button>
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.62)', textAlign: 'center', marginTop: 10, lineHeight: 1.5 }}>
            Full offline GST billing, accounting, PDF export and local backups — no Google account needed.
          </div>
        </>
      )}

      {error ? (
        <div style={{ fontSize: 13, lineHeight: 1.5, borderRadius: 10, padding: '10px 14px', marginTop: 12, background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.4)', color: 'var(--gate-accent-soft)' }}>
          {error}
        </div>
      ) : null}
    </div>
  );
}

export default function CompanySwitcher() {
  const navigate = useNavigate();
  const { darkMode, toggleDarkMode } = useThemeMode() || {};
  useEffect(() => {
    document.documentElement.dataset.gate = '1';
    return () => { delete document.documentElement.dataset.gate; };
  }, []);
  const [companies, setCompanies] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [entering, setEntering] = useState(false);
  const [auth, setAuth] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [relogin, setRelogin] = useState(false);
  const [togglingRemember, setTogglingRemember] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [linkChoiceBusy, setLinkChoiceBusy] = useState(false);
  const [reconnectBusy, setReconnectBusy] = useState(false);
  const [companyBusy, setCompanyBusy] = useState('');
  const [companyError, setCompanyError] = useState('');
  const [editingCompanyId, setEditingCompanyId] = useState(null);
  const [editName, setEditName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [newCompanyOpen, setNewCompanyOpen] = useState(false);
  const [newCompanyName, setNewCompanyName] = useState('');

  const refreshAuth = async () => {
    try {
      const s = await window.electronAPI?.authStatus();
      setAuth(s || null);
      return s;
    } catch (e) {
      setAuth(null);
      return null;
    }
  };

  const reloadAll = async () => {
    await refreshAuth();
    const list = await window.electronAPI?.getCompanies().catch(() => []);
    setCompanies(list || []);
  };

  useEffect(() => {
    (async () => {
      await refreshAuth();
      setCheckingAuth(false);
      window.electronAPI?.getCompanies().then((list) => setCompanies(list || [])).catch(() => {});
      const stored = localStorage.getItem('activeCompanyId');
      if (stored) setSelectedId(parseInt(stored));
    })();
  }, []);

  const mode = auth?.mode || 'unset';
  const isGuest = mode === 'guest';
  const isGoogle = mode === 'google' && Boolean(auth?.googleSignedIn);
  const workspaceReady = isGuest || isGoogle;

  const handleSelect = async (id) => {
    localStorage.setItem('activeCompanyId', String(id));
    sessionStorage.setItem('companySelected', 'true');
    setSelectedId(id);
    setEntering(true);
    try {
      window.dispatchEvent(new CustomEvent('invoix:company-changed', { detail: { companyId: id } }));
    } catch (e) {}
    await new Promise(r => setTimeout(r, 400));
    navigate('/');
  };

  const handleCreateCompany = async () => {
    const name = newCompanyName.trim();
    if (!name) {
      setCompanyError('Enter a name for the new company.');
      return;
    }
    setCompanyBusy('add');
    setCompanyError('');
    try {
      const result = await window.electronAPI?.createCompany({ name, invoice_prefix: 'INV-', invoice_last_number: 0 });
      if (!result?.id) {
        setCompanyError(result?.error || 'Could not create the company.');
        return;
      }
      const list = await window.electronAPI?.getCompanies();
      setCompanies(list || []);
      setSelectedId(result.id);
      setNewCompanyOpen(false);
      setNewCompanyName('');
      localStorage.setItem('activeCompanyId', String(result.id));
      sessionStorage.setItem('companySelected', 'true');
      try {
        window.dispatchEvent(new CustomEvent('invoix:company-changed', { detail: { companyId: result.id } }));
      } catch (e) {}
      setEntering(true);
      await new Promise(r => setTimeout(r, 400));
      navigate('/settings');
    } catch (err) {
      setCompanyError(err.message || 'Could not create the company.');
    } finally {
      setCompanyBusy('');
    }
  };

  const handleRenameCompany = async () => {
    const name = editName.trim();
    if (!editingCompanyId || !name) return;
    setCompanyBusy(String(editingCompanyId));
    setCompanyError('');
    try {
      const updated = await window.electronAPI?.updateCompany?.({ id: editingCompanyId, name });
      if (!updated?.id) {
        setCompanyError(updated?.error || 'Could not rename the company.');
        return;
      }
      const list = await window.electronAPI?.getCompanies();
      setCompanies(list || []);
      setEditingCompanyId(null);
      setEditName('');
    } catch (err) {
      setCompanyError(err.message || 'Could not rename the company.');
    } finally {
      setCompanyBusy('');
    }
  };

  const handleDeleteCompany = async () => {
    if (!deleteTarget) return;
    setCompanyBusy('delete');
    setCompanyError('');
    try {
      const res = await window.electronAPI?.deleteCompany?.(deleteTarget.id);
      if (res && res.success === false) {
        setCompanyError(res.error || 'Could not delete the company.');
        return;
      }
      if (String(selectedId) === String(deleteTarget.id)) {
        setSelectedId(null);
        localStorage.removeItem('activeCompanyId');
      }
      const list = await window.electronAPI?.getCompanies();
      setCompanies(list || []);
      setDeleteTarget(null);
    } catch (err) {
      setCompanyError(err.message || 'Could not delete the company.');
    } finally {
      setCompanyBusy('');
    }
  };

  const handleReconnectDrive = async () => {
    setReconnectBusy(true);
    setCompanyError('');
    try {
      const res = await window.electronAPI?.driveConnect?.({});
      if (!res?.success) {
        setCompanyError(res?.error || 'Could not reconnect Google Drive.');
      } else {
        await refreshAuth();
      }
    } catch (err) {
      setCompanyError(err.message || 'Could not reconnect Google Drive.');
    } finally {
      setReconnectBusy(false);
    }
  };

  const handleLogout = async () => {
    await window.electronAPI?.authLogout();
    sessionStorage.removeItem('companySelected');
    localStorage.removeItem('activeCompanyId');
    setSelectedId(null);
    await reloadAll();
  };

  const handleRememberToggle = async (checked) => {
    if (!checked) {
      setTogglingRemember(true);
      try {
        const s = await window.electronAPI?.authSetRemember(false);
        if (s && s.success) setAuth(s.status);
      } finally {
        setTogglingRemember(false);
      }
      return;
    }
    setRelogin(true);
  };

  const handleLinkChoice = async (choice) => {
    setLinkChoiceBusy(true);
    setCompanyError('');
    try {
      const r = await window.electronAPI?.authLinkWorkspaceChoice(choice);
      if (r && r.success === false) setCompanyError(r.error || 'Could not link this workspace.');
      if (choice === 'use-drive') {
        setRestoreOpen(true);
      }
      if (r && r.status) setAuth(r.status);
      const list = await window.electronAPI?.getCompanies().catch(() => []);
      setCompanies(list || []);
    } catch (err) {
      setCompanyError(err.message || 'Could not link this workspace.');
    } finally {
      setLinkChoiceBusy(false);
    }
  };

  const shell = (inner) => (
    <div className="gate-shell" style={{ opacity: entering ? 0 : 1 }}>
      <div className="dot-grid gate-dots" aria-hidden="true" />
      <div className="gate-glow gate-glow-a" aria-hidden="true" />
      <div className="gate-glow gate-glow-b" aria-hidden="true" />
      <div className="gate-frame">
        <div className="gate-brand">
          <div className="gate-brand-lockup">
            <span className="gate-brand-mark" style={{ background: 'transparent', padding: 0 }}>
              <img src={brandIcon} alt="Invoix" style={{ width: 32, height: 32, borderRadius: 8, objectFit: 'contain' }} />
            </span>
            <div>
              <div className="gate-brand-name">Invoix</div>
              <div className="gate-brand-sub">Private ledger</div>
            </div>
          </div>
          <span className="gate-brand-meta">Desktop · Offline first</span>
        </div>
        {inner}
      </div>
    </div>
  );

  if (checkingAuth) {
    return shell(
      <div className="gate-loading">
        <Loader2 size={28} className="spin" />
      </div>
    );
  }

  // First-run / signed-out entry gate (Google OR Continue offline)
  if (!workspaceReady || relogin) {
    return shell(
      <>
        <div className="gate-login">
          <section className="gate-editorial">
            <span className="gate-eyebrow"><KeyRound size={13} aria-hidden="true" /> Access · private ledger</span>
            <h1 className="gate-title">
              {relogin ? <>Confirm it is <i>you</i></> : <>Your books, <i>on this PC</i></>}
            </h1>
            <p className="gate-sub">
              {relogin
                ? 'Sign in with Google again to stay signed in across restarts on this device.'
                : 'Sign in with Google to sync encrypted backups to your Drive, or continue offline immediately without an account.'}
            </p>
            <div className="gate-folio">
              <div className="gate-folio-cell">
                <span className="gate-folio-label">Storage</span>
                <span className="gate-folio-value">On this PC</span>
              </div>
              <div className="gate-folio-cell">
                <span className="gate-folio-label">Transport</span>
                <span className="gate-folio-value">Your Google Drive</span>
              </div>
              <div className="gate-folio-cell">
                <span className="gate-folio-label">Envelope</span>
                <span className="gate-folio-value">AES-256-GCM</span>
              </div>
              <div className="gate-folio-cell">
                <span className="gate-folio-label">Offline mode</span>
                <span className="gate-folio-value">Included free</span>
              </div>
            </div>
          </section>

          <section className="gate-card">
            <EntryGate
              forceRelogin={relogin}
              onDone={async (status) => {
                setAuth(status);
                setRelogin(false);
                const list = await window.electronAPI?.getCompanies().catch(() => []);
                setCompanies(list || []);
              }}
              onGuest={async (status) => {
                setAuth(status);
                setRelogin(false);
                const list = await window.electronAPI?.getCompanies().catch(() => []);
                setCompanies(list || []);
              }}
            />
            {relogin && (
              <button onClick={() => setRelogin(false)} className="gate-cancel">Cancel</button>
            )}
            <div className="gate-restore">
              <div className="gate-restore-label">Moving from another PC?</div>
              <button onClick={() => setRestoreOpen(true)} className="gate-ghost">
                <CloudDownload size={14} /> Restore from Google Drive
              </button>
            </div>
          </section>
        </div>
        <DriveRestoreDialog open={restoreOpen} onClose={() => setRestoreOpen(false)} onRestored={() => { setRestoreOpen(false); reloadAll(); }} />
      </>
    );
  }

  // Explicit choice when linking an unlinked local/guest DB to a Google account that already has Drive backups
  if (auth?.needsWorkspaceLinkChoice && auth?.pendingLinkChoice) {
    const choiceInfo = auth.pendingLinkChoice;
    return shell(
      <div style={{ maxWidth: 540, margin: '24px auto', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--gate-line)', borderRadius: 16, padding: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, color: 'var(--accent)' }}>
          <AlertTriangle size={20} />
          <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 20, color: 'var(--gate-ink)' }}>
            Choose workspace for {choiceInfo.candidateEmail || 'Google account'}
          </h2>
        </div>
        <p style={{ color: 'var(--gate-muted)', fontSize: 13.5, lineHeight: 1.6, marginBottom: 20 }}>
          This PC already has offline local books, and your Google Drive already contains encrypted Invoix backups.
          Choose how to proceed — Invoix never overwrites either copy silently.
        </p>
        {companyError && (
          <div style={{ color: 'var(--gate-accent-soft)', fontSize: 13, marginBottom: 12 }}>
            <AlertTriangle size={13} style={{ marginRight: 6, verticalAlign: '-2px' }} />
            {companyError}
          </div>
        )}
        <div style={{ display: 'grid', gap: 10 }}>
          <button type="button" className="btn btn-primary" disabled={linkChoiceBusy} onClick={() => handleLinkChoice('link-local')}>
            <ShieldCheck size={15} /> Link existing local books to this Google account
          </button>
          <button type="button" className="btn btn-secondary" disabled={linkChoiceBusy} onClick={() => handleLinkChoice('use-drive')}>
            <CloudDownload size={15} /> Restore books from Google Drive
          </button>
          <button type="button" className="btn btn-ghost" style={{ borderColor: 'var(--gate-line)', color: 'var(--gate-ink)' }} disabled={linkChoiceBusy} onClick={() => handleLinkChoice('separate-local')}>
            <HardDrive size={15} /> Keep local guest books offline & open separate Google workspace
          </button>
        </div>
        <DriveRestoreDialog open={restoreOpen} onClose={() => setRestoreOpen(false)} onRestored={() => { setRestoreOpen(false); reloadAll(); }} />
      </div>
    );
  }

  return shell(
    <>
      <div className="gate-account-wrap">
        <div className="gate-account">
          {isGoogle ? (
            <>
              <span className="gate-account-id" title={auth.email || undefined}>
                Google: <b>{auth.googleName || auth.email || 'Connected'}</b>
                {auth.driveAuthorized ? ' · Drive ready' : ' · Drive reconnect needed'}
              </span>
              {!auth.driveAuthorized && (
                <button
                  type="button"
                  onClick={handleReconnectDrive}
                  disabled={reconnectBusy}
                  className="gate-account-out"
                  title="Sign in to Google Drive again"
                >
                  {reconnectBusy ? <Loader2 size={12} className="spin" /> : <CloudDownload size={12} />} Reconnect Drive
                </button>
              )}
              <label className="gate-account-toggle" title="When on, stay signed in across restarts.">
                <input
                  type="checkbox"
                  checked={auth.rememberMe !== false}
                  disabled={togglingRemember}
                  onChange={(e) => handleRememberToggle(e.target.checked)}
                  style={{ width: 14, height: 14, accentColor: 'var(--accent)' }}
                />
                Stay signed in{togglingRemember ? '…' : ''}
              </label>
              <button onClick={handleLogout} title="Sign out of Google on this PC" className="gate-account-out">
                <LogOut size={12} /> Sign out
              </button>
            </>
          ) : (
            <>
              <span className="gate-account-id">
                <WifiOff size={12} style={{ marginRight: 5, verticalAlign: '-1px' }} />
                <b>Offline Guest</b> · Local PC only
              </span>
              <button onClick={() => setRelogin(true)} title="Optional Google sign-in for Drive backups" className="gate-account-out">
                Connect Google
              </button>
            </>
          )}
          <button
            type="button"
            onClick={toggleDarkMode}
            title={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="gate-account-out"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            {darkMode ? <Sun size={12} /> : <Moon size={12} />}
            {darkMode ? 'Light' : 'Dark'}
          </button>
        </div>
      </div>

      <header className="gate-head">
        <span className="gate-eyebrow"><Building2 size={13} aria-hidden="true" /> Company folio</span>
        <h1 className="gate-title">Choose a <i>company</i></h1>
        <p className="gate-sub">
          {isGuest
            ? 'Working offline on this device. Your companies, GST invoices, PDFs and local backups stay private on your PC.'
            : 'Select the books you want to open. Each company keeps its own ledger, GST identity and sync scope.'}
        </p>
      </header>

      <div className="gate-companies">
        {companyError && (
          <div style={{ gridColumn: '1 / -1', fontSize: 13, color: 'var(--gate-accent-soft)' }}>
            <AlertTriangle size={13} style={{ marginRight: 6, verticalAlign: '-2px' }} />
            {companyError}
          </div>
        )}
        {companies.map((c, i) => {
          const g = gradients[i % gradients.length];
          const isSelected = selectedId === c.id;
          return (
            <div
              key={c.id}
              className="card spot gate-company"
              style={{
                borderTop: `3px solid ${g[0]}`,
                outline: isSelected ? '2px solid var(--accent)' : undefined,
                boxShadow: isSelected ? '0 16px 48px rgba(245,158,11,0.25)' : undefined,
                textAlign: 'left',
                paddingBottom: 48,
              }}
            >
              <span className="gate-company-index">{String(i + 1).padStart(2, '0')}</span>
              {isSelected && <span className="gate-company-check" aria-hidden="true"><Check size={14} /></span>}
              {editingCompanyId === c.id ? (
                <div style={{ display: 'grid', gap: 8 }}>
                  <input
                    className="gate-input"
                    aria-label={`Rename ${c.name}`}
                    value={editName}
                    autoFocus
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleRenameCompany();
                      if (e.key === 'Escape') setEditingCompanyId(null);
                    }}
                  />
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn btn-primary btn-sm" onClick={handleRenameCompany} disabled={companyBusy === String(c.id)}>
                      {companyBusy === String(c.id) ? <Loader2 size={13} className="spin" /> : <Check size={13} />} Save
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingCompanyId(null)}>Cancel</button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSelect(c.id)}
                  style={{ background: 'none', border: 'none', padding: 0, margin: 0, font: 'inherit', color: 'inherit', textAlign: 'left', width: '100%', cursor: 'pointer' }}
                >
                  <span className="gate-company-name">
                    <BadgeCheck size={22} style={{ opacity: 0.9, color: 'var(--accent-dark)' }} />
                    <span>{c.name}</span>
                  </span>
                  {c.gstin && <span className="gate-company-gstin">GSTIN: {c.gstin}</span>}
                  {c.city && <span className="gate-company-city">{c.city}{c.state ? `, ${c.state}` : ''}</span>}
                </button>
              )}
              {editingCompanyId !== c.id && (
                <div style={{ position: 'absolute', left: 20, bottom: 12, display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="gate-account-out"
                    onClick={() => { setEditingCompanyId(c.id); setEditName(c.name || ''); setCompanyError(''); }}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    className="gate-account-out"
                    style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}
                    onClick={() => setDeleteTarget(c)}
                  >
                    Delete
                  </button>
                </div>
              )}
            </div>
          );
        })}

        {newCompanyOpen ? (
          <div className="gate-tile" style={{ cursor: 'default' }}>
            <div style={{ display: 'grid', gap: 8, width: '100%' }}>
              <input
                className="gate-input"
                aria-label="New company name"
                placeholder="Company name"
                value={newCompanyName}
                autoFocus
                onChange={(e) => setNewCompanyName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateCompany();
                  if (e.key === 'Escape') setNewCompanyOpen(false);
                }}
              />
              <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleCreateCompany} disabled={companyBusy === 'add'}>
                  {companyBusy === 'add' ? <Loader2 size={13} className="spin" /> : <Plus size={13} />} Create
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNewCompanyOpen(false)}>Cancel</button>
              </div>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setNewCompanyOpen(true)} className="gate-tile">
            <span style={{ textAlign: 'center' }}>
              <Plus size={34} style={{ marginBottom: 4 }} />
              <span className="gate-tile-label">Add company</span>
            </span>
          </button>
        )}

        {!isGuest && (
          <button type="button" onClick={() => setRestoreOpen(true)} className="gate-tile">
            <span style={{ textAlign: 'center' }}>
              <CloudDownload size={32} style={{ marginBottom: 6, opacity: 0.85 }} />
              <span className="gate-tile-label">Restore from Drive</span>
            </span>
          </button>
        )}
      </div>

      {companies.length === 0 && (
        <div className="gate-empty">
          <p>No companies yet. Create your first company to get started offline or with Drive.</p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn btn-accent" onClick={() => setNewCompanyOpen(true)} style={{ padding: '12px 32px', fontSize: 14 }}>
              <Plus size={16} /> Create company
            </button>
            {!isGuest && (
              <button className="gate-ghost" onClick={() => setRestoreOpen(true)}>
                <CloudDownload size={16} /> Restore from Google Drive
              </button>
            )}
          </div>
        </div>
      )}

      <DriveRestoreDialog open={restoreOpen} onClose={() => setRestoreOpen(false)} onRestored={() => { setRestoreOpen(false); reloadAll(); }} />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete this company?"
        message={
          deleteTarget
            ? `"${deleteTarget.name}" is removed from this workspace. Its ledger, invoices and masters are deleted with it and cannot be undone. Export a backup first if you might need it.`
            : ''
        }
        confirmLabel="Delete company"
        danger
        busy={companyBusy === 'delete'}
        onConfirm={handleDeleteCompany}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  );
}
