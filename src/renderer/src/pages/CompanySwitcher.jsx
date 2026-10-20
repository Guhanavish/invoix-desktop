import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, Plus, BadgeCheck, LogIn, UserPlus, LogOut, Loader2, KeyRound, Check } from 'lucide-react';

const gradients = [
  ['var(--accent)', 'var(--accent-dark)'],
  ['var(--ink)', 'var(--sidebar-bg-2)'],
  ['var(--success)', 'var(--ink)'],
  ['var(--accent-dark)', 'var(--ink)'],
  ['var(--sidebar-bg-2)', 'var(--accent)'],
  ['var(--ink-2)', 'var(--success)'],
];

const inputStyle = {
  width: '100%', padding: '11px 14px', borderRadius: 10,
  border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(255,255,255,0.07)',
  color: '#fff', fontSize: 14, outline: 'none',
};

const PORTAL = 'https://invoixweb.vercel.app';

function LoginGate({ initialUser, forceRelogin, onDone }) {
  const [username, setUsername] = useState(initialUser || '');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState('');
  const [verifyEmail, setVerifyEmail] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password) { setError('Enter your user id and password.'); return; }
    setBusy(true); setError(''); setVerifyEmail('');
    try {
      const r = await window.electronAPI?.authLogin({ username: username.trim(), password, remember });
      if (r && r.success) { onDone(r.status); return; }
      if (r && r.code === 'EMAIL_NOT_VERIFIED') {
        setVerifyEmail(r.email || '');
        setError('');
      } else {
        setError((r && r.error) || 'Sign in failed. Check your details and connection.');
      }
    } catch (err) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  };

  const google = async () => {
    setGoogleBusy(true); setError(''); setVerifyEmail('');
    try {
      const r = await window.electronAPI?.authGoogle(remember);
      if (r && (r.success || (r.status && r.status.hasToken))) { onDone(r.status || null); return; }
      setError((r && r.error) || 'Google sign-in failed.');
    } catch (err) {
      setError(err.message || 'Google sign-in failed.');
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div style={{ width: '100%', maxWidth: 380, margin: '0 auto', textAlign: 'left' }}>
      <button
        type="button"
        onClick={google}
        disabled={googleBusy || busy}
        style={{
          width: '100%', padding: '12px', fontSize: 14, fontWeight: 600, cursor: 'pointer',
          borderRadius: 10, border: '1px solid rgba(255,255,255,0.25)', marginBottom: 14,
          background: googleBusy ? 'rgba(255,255,255,0.12)' : '#fff', color: '#0f172a',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
        }}
      >
        {googleBusy ? <Loader2 size={16} className="spin" /> : (
          <svg width="16" height="16" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.3H12v4.5h6.5c-.1 1.1-.8 2.7-2.4 3.8l-.1.1 3.5 2.7.2.1c2.2-2 3.8-5 3.8-8.9z" /><path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.8-2.9c-1 .7-2.4 1.2-4.1 1.2-3.1 0-5.8-2.1-6.8-5l-.1.1-3.6 2.8v.1C3.5 21.3 7.5 24 12 24z" /><path fill="#FBBC05" d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4l-.1-.1-3.6-2.8-.1.1C.5 8.6 0 10.2 0 12s.5 3.4 1.4 4.9l3.8-2.5z" /><path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.5 0 3.5 2.7 1.4 6.7l3.8 2.9c1-2.9 3.7-4.9 6.8-4.9z" /></svg>
        )}
        {googleBusy ? 'Waiting for Google sign-in…' : 'Continue with Google'}
      </button>
      <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', textAlign: 'center', marginBottom: 14, lineHeight: 1.5 }}>
        First time with Google? You will set your User ID and password on the next screen.
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.15)' }} />
        <span style={{ fontSize: 11, letterSpacing: '0.1em', color: 'rgba(255,255,255,0.5)' }}>OR USER ID</span>
        <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.15)' }} />
      </div>
      <form onSubmit={submit}>
        <div style={{ marginBottom: 12 }}>
          <label style={{ display: 'block', fontSize: 11, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>User ID</label>
          <input className="gate-input" style={inputStyle} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. mehta-fabrics" autoComplete="username" autoFocus />
        </div>
        <div style={{ marginBottom: 12 }}>
          <label style={{ display: 'block', fontSize: 11, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Password</label>
          <input className="gate-input" style={inputStyle} type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" autoComplete="current-password" />
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'rgba(255,255,255,0.75)', cursor: 'pointer', marginBottom: 16 }}>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} style={{ width: 16, height: 16, accentColor: '#f59e0b' }} />
          Remember me on this device
        </label>
        {verifyEmail !== '' || error ? (
          <div style={{ fontSize: 13, lineHeight: 1.5, borderRadius: 10, padding: '10px 14px', marginBottom: 12, background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.4)', color: '#fde68a' }}>
            {verifyEmail !== '' ? (
              <>Email not verified yet. Open the website, sign in{verifyEmail ? ` as ${verifyEmail}` : ''}, enter the code, then sign in here.</>
            ) : error}
          </div>
        ) : null}
        {verifyEmail !== '' && (
          <button type="button" className="btn btn-ghost btn-sm" style={{ width: '100%', marginBottom: 10, borderColor: 'rgba(255,255,255,0.25)', color: '#fff' }} onClick={() => window.electronAPI?.authSignup('login')}>
            Open website to verify
          </button>
        )}
        <button type="submit" className="btn btn-primary" style={{ width: '100%', padding: '12px', fontSize: 14 }} disabled={busy || googleBusy}>
          {busy ? <Loader2 size={16} className="spin" /> : <LogIn size={16} />}
          {busy ? 'Signing in…' : forceRelogin ? 'Sign in and remember' : 'Sign in'}
        </button>
      </form>
      <div style={{ textAlign: 'center', marginTop: 14, fontSize: 13, color: 'rgba(255,255,255,0.6)' }}>
        New here?{' '}
        <button type="button" onClick={() => window.electronAPI?.authSignup('register')} style={{ background: 'none', border: 'none', color: '#fbbf24', fontWeight: 600, cursor: 'pointer', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <UserPlus size={14} /> Create account
        </button>
      </div>
      <div style={{ textAlign: 'center', marginTop: 10, fontSize: 11, color: 'rgba(255,255,255,0.4)' }}>
        {remember ? 'Stay signed in across restarts.' : 'You will be asked to sign in on every launch.'} · via {PORTAL.replace('https://', '')}
      </div>
    </div>
  );
}

export default function CompanySwitcher() {
  const navigate = useNavigate();
  const [companies, setCompanies] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [entering, setEntering] = useState(false);
  const [auth, setAuth] = useState(null); // sync-service status
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [relogin, setRelogin] = useState(false); // force fresh login (remember toggle)
  const [togglingRemember, setTogglingRemember] = useState(false);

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

  useEffect(() => {
    (async () => {
      await refreshAuth();
      setCheckingAuth(false);
      window.electronAPI?.getCompanies().then(setCompanies);
      const stored = localStorage.getItem('activeCompanyId');
      if (stored) setSelectedId(parseInt(stored));
    })();
  }, []);

  const loggedIn = Boolean(auth && auth.loggedIn);

  const handleSelect = async (id) => {
    localStorage.setItem('activeCompanyId', String(id));
    sessionStorage.setItem('companySelected', 'true');
    setSelectedId(id);
    setEntering(true);
    await new Promise(r => setTimeout(r, 600));
    navigate('/');
  };

  const handleAdd = async () => {
    const result = await window.electronAPI?.createCompany({ name: 'New Company', invoice_prefix: 'INV-', invoice_last_number: 0 });
    if (result) {
      const list = await window.electronAPI?.getCompanies();
      setCompanies(list || []); setSelectedId(result.id);
      localStorage.setItem('activeCompanyId', String(result.id));
      sessionStorage.setItem('companySelected', 'true');
      setEntering(true); await new Promise(r => setTimeout(r, 600)); navigate('/settings');
    }
  };

  const handleLogout = async () => {
    await window.electronAPI?.authLogout();
    sessionStorage.removeItem('companySelected');
    localStorage.removeItem('activeCompanyId');
    setSelectedId(null);
    await refreshAuth();
  };

  const handleRememberToggle = async (checked) => {
    if (!checked) {
      // Turn OFF: wipe persisted secrets now. This run keeps working until quit.
      setTogglingRemember(true);
      try {
        const s = await window.electronAPI?.authSetRemember(false);
        if (s && s.success) setAuth(s.status);
      } finally {
        setTogglingRemember(false);
      }
      return;
    }
    // Turn ON: force a fresh login first, then the session is permanent.
    setRelogin(true);
  };

  const shell = (inner) => (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
      background: 'var(--sidebar-bg)',
      padding: 'clamp(20px, 4vw, 40px) clamp(16px, 4vw, 32px)', position: 'relative', overflow: 'hidden auto',
      opacity: entering ? 0 : 1, transition: 'opacity 240ms cubic-bezier(0.23,1,0.32,1)',
      boxSizing: 'border-box',
    }}>
      <div className="dot-grid" style={{ position: 'absolute', inset: 0, opacity: 0.5, pointerEvents: 'none' }} />
      <div style={{ position: 'absolute', width: 500, height: 500, borderRadius: '50%', background: 'radial-gradient(circle, rgba(245,158,11,0.14) 0%, transparent 70%)', top: '-10%', left: '-5%', pointerEvents: 'none' }} />
      <div style={{ position: 'absolute', width: 400, height: 400, borderRadius: '50%', background: 'radial-gradient(circle, rgba(245,158,11,0.08) 0%, transparent 70%)', bottom: '-10%', right: '-5%', pointerEvents: 'none' }} />
      <div style={{ maxWidth: 860, width: '100%', position: 'relative', zIndex: 1, margin: 'auto 0' }}>{inner}</div>
    </div>
  );

  if (checkingAuth) {
    return shell(
      <div style={{ textAlign: 'center', color: 'rgba(255,255,255,0.6)' }}>
        <Loader2 size={28} className="spin" />
      </div>
    );
  }

  // ── Not signed in (or remember-me off): the login gate ──
  if (!loggedIn || relogin) {
    return shell(
      <div style={{ textAlign: 'center', marginBottom: 32 }}>
        <KeyRound size={40} color="rgba(255,255,255,0.9)" style={{ marginBottom: 12 }} />
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 700, color: '#fff', marginBottom: 4 }}>
          {relogin ? 'Confirm it is you' : 'Sign in to Invoix'}
        </h1>
        <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: 14, fontWeight: 400, marginBottom: 28, maxWidth: 420, margin: '0 auto 28px' }}>
          {relogin
            ? 'Sign in again to make “remember me” permanent on this device.'
            : 'One sign-in connects sync, app updates and the web portal.'}
        </p>
        <LoginGate
          initialUser={auth?.username || ''}
          forceRelogin={relogin}
          onDone={(status) => { setAuth(status); setRelogin(false); window.electronAPI?.getCompanies().then(setCompanies); }}
        />
        {relogin && (
          <button onClick={() => setRelogin(false)} style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.5)', cursor: 'pointer', marginTop: 16, fontSize: 13 }}>
            Cancel
          </button>
        )}
      </div>
    );
  }

  // ── Signed in: company selection (existing UI, untouched) ──
  return shell(
    <>
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 20, padding: '0 8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center', gap: 8, maxWidth: '100%', background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 999, padding: '8px 12px', fontSize: 13, color: '#fff', boxSizing: 'border-box' }}>
          {/* Per-device identity: auth.username comes from this machine's own
              sign-in (sync-config.json), never a hardcoded name — every user
              sees only their own User ID here. */}
          <span style={{ opacity: 0.85 }}>Signed in as <b>{auth.username || auth.email || 'you'}</b></span>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', background: 'rgba(255,255,255,0.08)', borderRadius: 999, padding: '5px 12px', fontSize: 12 }} title="When on, you stay signed in across restarts. When off, the app asks for login on every launch.">
            <input
              type="checkbox"
              checked={auth.rememberMe !== false}
              disabled={togglingRemember}
              onChange={(e) => handleRememberToggle(e.target.checked)}
              style={{ width: 14, height: 14, accentColor: '#f59e0b' }}
            />
            Remember me{togglingRemember ? '…' : ''}
          </label>
          <button onClick={handleLogout} title="Sign out" style={{ background: 'none', border: '1px solid rgba(255,255,255,0.2)', color: 'rgba(255,255,255,0.75)', borderRadius: 999, padding: '5px 10px', cursor: 'pointer', fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}>
            <LogOut size={12} /> Sign out
          </button>
        </div>
      </div>

      <div style={{ textAlign: 'center', marginBottom: 40 }}>
        <Building2 size={48} color="rgba(255,255,255,0.9)" style={{ marginBottom: 12 }} />
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 700, color: '#fff', marginBottom: 4 }}>Welcome to Invoix</h1>
        <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: 16, fontWeight: 400 }}>Select a company to continue</p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 20, padding: '4px 4px 8px' }}>
        {companies.map((c, i) => {
          const g = gradients[i % gradients.length];
          const isSelected = selectedId === c.id;
          return (
            <div key={c.id} onClick={() => handleSelect(c.id)} className="card spot pressable" style={{
              borderRadius: 16, background: 'var(--paper)', color: 'var(--ink)',
              padding: 20, cursor: 'pointer', width: '100%', position: 'relative',
              borderLeft: `4px solid ${g[0]}`,
              outline: isSelected ? '2px solid var(--accent)' : 'none',
              outlineOffset: 2,
              boxShadow: isSelected ? '0 16px 48px rgba(245,158,11,0.25)' : undefined,
            }}>
              {isSelected && <div style={{ position: 'absolute', top: 10, right: 10, background: 'var(--success)', color: '#fff', borderRadius: '50%', width: 28, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 2px 8px rgba(0,0,0,0.3)' }} aria-hidden="true"><Check size={14} /></div>}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <BadgeCheck size={24} style={{ opacity: 0.9, color: 'var(--accent-dark)' }} />
                <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 16, lineHeight: 1.3 }}>{c.name}</span>
              </div>
              {c.gstin && <div style={{ fontSize: 13, opacity: 0.8, marginBottom: 4, fontFamily: 'var(--font-mono)' }}>GSTIN: {c.gstin}</div>}
              {c.city && <div style={{ fontSize: 12, color: 'var(--stone-light)' }}>{c.city}{c.state ? `, ${c.state}` : ''}</div>}
            </div>
          );
        })}

        <div onClick={handleAdd} style={{
          borderRadius: 16, border: '2px dashed rgba(255,255,255,0.3)', background: 'transparent',
          color: 'rgba(255,255,255,0.6)', cursor: 'pointer', width: '100%', minHeight: 120,
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
        }}>
          <div style={{ textAlign: 'center' }}>
            <Plus size={40} style={{ marginBottom: 4 }} />
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 500, fontSize: 16 }}>Add Company</div>
          </div>
        </div>
      </div>

      {companies.length === 0 && (
        <div style={{ textAlign: 'center', marginTop: 32 }}>
          <p style={{ color: 'rgba(255,255,255,0.5)', marginBottom: 16, fontSize: 14 }}>No companies yet. Create your first company to get started.</p>
          <button className="btn btn-primary" onClick={handleAdd} style={{ padding: '12px 32px', fontSize: 14 }}>
            <Plus size={16} /> Create Company
          </button>
        </div>
      )}
    </>
  );
}
