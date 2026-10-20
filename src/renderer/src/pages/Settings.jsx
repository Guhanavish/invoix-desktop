import React, { useState, useEffect } from 'react';
import { Save, Plus, Trash2, FolderOpen, Image, Upload, Download, Moon, Sun, CloudUpload, CloudCheck, CloudOff, RefreshCw, Inbox, Check, X, Loader2, Rocket } from 'lucide-react';
import { useThemeMode } from '../contexts/ThemeContext';
import BillThemeEditor, { normalizeTheme } from '../components/BillThemeEditor';

const states = [
  { code: 1, name: 'Jammu & Kashmir' }, { code: 2, name: 'Himachal Pradesh' }, { code: 3, name: 'Punjab' },
  { code: 4, name: 'Chandigarh' }, { code: 5, name: 'Uttarakhand' }, { code: 6, name: 'Haryana' },
  { code: 7, name: 'Delhi' }, { code: 8, name: 'Rajasthan' }, { code: 9, name: 'Uttar Pradesh' },
  { code: 10, name: 'Bihar' }, { code: 11, name: 'Sikkim' }, { code: 12, name: 'Arunachal Pradesh' },
  { code: 13, name: 'Nagaland' }, { code: 14, name: 'Mizoram' }, { code: 15, name: 'Manipur' },
  { code: 16, name: 'Meghalaya' }, { code: 17, name: 'Tripura' }, { code: 18, name: 'Assam' },
  { code: 19, name: 'West Bengal' }, { code: 20, name: 'Jharkhand' }, { code: 21, name: 'Odisha' },
  { code: 22, name: 'Chhattisgarh' }, { code: 23, name: 'Madhya Pradesh' }, { code: 24, name: 'Gujarat' },
  { code: 25, name: 'Daman & Diu' }, { code: 26, name: 'Dadra & Nagar Haveli' }, { code: 27, name: 'Maharashtra' },
  { code: 28, name: 'Andhra Pradesh (Old)' }, { code: 29, name: 'Karnataka' }, { code: 30, name: 'Goa' },
  { code: 31, name: 'Lakshadweep' }, { code: 32, name: 'Kerala' }, { code: 33, name: 'Tamil Nadu' },
  { code: 34, name: 'Puducherry' }, { code: 35, name: 'Andaman & Nicobar' }, { code: 36, name: 'Telangana' },
  { code: 37, name: 'Andhra Pradesh' },
];

export default function Settings() {
  const { darkMode, setDarkMode } = useThemeMode();
  const [companies, setCompanies] = useState([]);
  const [company, setCompany] = useState(null);
  const [form, setForm] = useState({});
  const [toast, setToast] = useState(null);
  const [syncForm, setSyncForm] = useState({ serverUrl: 'http://localhost:3000', username: '', password: '', autoSync: true });
  const [syncStatus, setSyncStatus] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [pendingInvoices, setPendingInvoices] = useState(null);
  const [pendingBusy, setPendingBusy] = useState('');
  const [expandedPending, setExpandedPending] = useState('');
  const [updateInfo, setUpdateInfo] = useState(null);
  const [updateBusy, setUpdateBusy] = useState('');
  const [updateProgress, setUpdateProgress] = useState(null);
  const [theme, setTheme] = useState(null);
  const [themeMeta, setThemeMeta] = useState(null);

  const showToast = (message, severity = 'success') => { setToast({ message, severity }); setTimeout(() => setToast(null), 4000); };

  const loadCompanies = async (meta) => {
    const list = await window.electronAPI?.getCompanies();
    setCompanies(list || []);
    const storedId = localStorage.getItem('activeCompanyId');
    const active = (list || []).find(c => c.id === parseInt(storedId)) || (list || [])[0];
    if (active) { setCompany(active); setForm({ ...active }); setTheme(normalizeTheme(active.bill_theme, meta || themeMeta)); }
  };

  useEffect(() => {
    (async () => {
      const meta = await window.electronAPI?.getBillThemeMeta().catch(() => null);
      if (meta) setThemeMeta(meta);
      loadCompanies(meta);
    })();
  }, []);

  const loadUpdateStatus = async () => {
    try {
      const s = await window.electronAPI?.getUpdateStatus();
      if (s) setUpdateInfo(s);
    } catch (e) {}
  };

  useEffect(() => {
    loadUpdateStatus();
    let off = null;
    try {
      off = window.electronAPI?.onUpdateEvent?.((payload) => {
        if (!payload) return;
        if (payload.event === 'update:downloading') {
          setUpdateProgress(payload);
        } else if (payload.event === 'update:downloaded' || payload.event === 'update:checked' || payload.event === 'update:error' || payload.event === 'update:backed-up') {
          setUpdateProgress(null);
          loadUpdateStatus();
          if (payload.event === 'update:backed-up') showToast('Company data backed up. Installing update…');
        } else if (payload.event === 'update:backing-up') {
          setUpdateBusy('apply');
          showToast('Backing up company data before installing…');
        } else if (payload.event === 'update:applying') {
          setUpdateBusy('apply');
        }
      });
    } catch (e) {}
    return () => { try { off && off(); } catch (e) {} };
  }, []);

  const handleCheckUpdates = async () => {
    setUpdateBusy('check');
    try {
      const r = await window.electronAPI?.checkForUpdates();
      await loadUpdateStatus();
      if (r?.error) showToast(r.error, 'error');
      else if (r?.available) showToast(`v${r.latest} available — download it below.`);
      else showToast('You are on the latest version.');
    } catch (e) { showToast(e.message || 'Update check failed', 'error'); }
    finally { setUpdateBusy(''); }
  };

  const handleDownloadUpdate = async () => {
    setUpdateBusy('download');
    setUpdateProgress({ received: 0, total: null });
    try {
      const r = await window.electronAPI?.downloadUpdate();
      await loadUpdateStatus();
      if (r?.downloaded) showToast(r.cached ? 'Update already downloaded — restart to apply.' : 'Update downloaded — restart to apply.');
      else showToast(r?.message || 'No update available.');
    } catch (e) { showToast(e.message || 'Download failed', 'error'); }
    finally { setUpdateBusy(''); setUpdateProgress(null); }
  };

  const handleApplyUpdate = async () => {
    if (!window.confirm('Install the update now? The app backs up your company data automatically first, then restarts on the new version.')) return;
    setUpdateBusy('apply');
    try {
      await window.electronAPI?.applyUpdate();
    } catch (e) { showToast(e.message || 'Could not start installer', 'error'); setUpdateBusy(''); }
  };

  const loadSyncConfig = async () => {
    try {
      const s = await window.electronAPI?.getSyncConfig();
      if (s) { setSyncForm({ serverUrl: s.serverUrl || 'http://localhost:3000', username: s.username || '', password: '', autoSync: s.autoSync !== false }); setSyncStatus(s); }
    } catch (e) { console.error('Failed to load sync config', e); }
  };

  useEffect(() => { loadSyncConfig(); }, []);

  const loadSyncStatus = async () => {
    try { const s = await window.electronAPI?.getSyncStatus(); if (s) setSyncStatus(s); } catch (e) { console.error('Failed to load sync status', e); }
  };

  const handleGoogleLogin = async () => {
    setGoogleBusy(true);
    try {
      const result = await window.electronAPI?.googleLogin();
      if (!result || result.error) showToast(result?.error || 'Google sign-in failed', 'error');
      else {
        // First-time Google users pick their User ID inside the sign-in window
        // (same chooser as the website) — surface it so they save it for backup.
        const uid = result?.status?.username || syncStatus?.username || '';
        showToast(uid ? `Connected with Google as "${uid}" — save this User ID, it is your backup & sync identity` : 'Connected with Google');
      }
    } catch (e) { showToast(`Google sign-in failed: ${e.message}`, 'error'); }
    finally { setGoogleBusy(false); loadSyncConfig(); loadSyncStatus(); }
  };

  const handleSignOut = async () => {
    try { await window.electronAPI?.signOut(); showToast('Signed out of web sync'); }
    catch (e) { showToast(`Sign out failed: ${e.message}`, 'error'); }
    finally { loadSyncConfig(); loadSyncStatus(); }
  };

  const handleSaveSync = async () => {
    try { const s = await window.electronAPI?.saveSyncConfig(syncForm); setSyncStatus(s || null); setSyncForm({ ...syncForm, password: '' }); showToast('Web sync settings saved'); }
    catch (e) { showToast(`Save failed: ${e.message}`, 'error'); }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const result = await window.electronAPI?.syncNow();
      if (!result || result.success === false) showToast(result?.error || 'Sync failed', 'error');
      else showToast('Sync completed');
    } catch (e) { showToast(`Sync failed: ${e.message}`, 'error'); }
    finally { setSyncing(false); loadSyncConfig(); loadSyncStatus(); }
  };

  const loadPendingInvoices = async () => {
    setPendingBusy('_load');
    try { const list = await window.electronAPI?.getPendingInvoices(); setPendingInvoices(list || []); }
    catch { setPendingInvoices([]); } finally { setPendingBusy(''); }
  };

  useEffect(() => { loadPendingInvoices(); }, []);

  const handleApprovePending = async (id) => {
    setPendingBusy(id);
    try {
      const result = await window.electronAPI?.approvePendingInvoice(id);
      if (result && result.success === false) showToast(result.error || 'Approve failed', 'error');
      else showToast('Invoice approved and created in this app');
    } catch (e) { showToast(`Approve failed: ${e.message}`, 'error'); }
    finally { setPendingBusy(''); loadPendingInvoices(); }
  };

  const handleRejectPending = async (id) => {
    setPendingBusy(id);
    try {
      const result = await window.electronAPI?.rejectPendingInvoice(id);
      if (result && result.success === false) showToast(result.error || 'Reject failed', 'error');
      else showToast('Draft deleted');
    } catch (e) { showToast(`Reject failed: ${e.message}`, 'error'); }
    finally { setPendingBusy(''); loadPendingInvoices(); }
  };

  const pendingTotal = (p) => (p.items || []).reduce((s, it) => {
    const taxable = Number(it.quantity || 0) * Number(it.rate || 0) * (1 - (Number(it.discount_percent) || 0) / 100);
    return s + taxable + taxable * (Number(it.gst_rate) || 0) / 100;
  }, 0);

  const handleSave = async () => {
    const stateInfo = states.find(s => s.code === Number(form.state_code));
    const data = { ...form, id: company.id, state: stateInfo?.name || '' };
    if (theme) data.bill_theme = JSON.stringify(theme);
    const result = await window.electronAPI?.updateCompany(data);
    setCompany(result); setForm({ ...result }); setTheme(normalizeTheme(result.bill_theme, themeMeta));
    localStorage.setItem('activeCompanyId', String(result.id));
    loadCompanies(); showToast('Settings saved successfully');
  };

  const handleAddCompany = async () => {
    const result = await window.electronAPI?.createCompany({ name: 'New Company', invoice_prefix: 'INV-', invoice_last_number: 0 });
    if (result) { localStorage.setItem('activeCompanyId', String(result.id)); loadCompanies(); showToast('New company created. Fill in the details below.'); }
  };

  if (!company) return <div style={{ padding: 32, color: 'var(--stone)' }}>Loading...</div>;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700 }}>Company Settings</h1>
          {companies.length > 1 && (
            <select className="select" style={{ width: 200 }} value={company.id} onChange={(e) => {
              const id = e.target.value; localStorage.setItem('activeCompanyId', id);
              const c = companies.find(c => c.id === parseInt(id));
              if (c) { setCompany(c); setForm({ ...c }); setTheme(normalizeTheme(c.bill_theme, themeMeta)); }
            }}>
              {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-ghost btn-sm" onClick={handleAddCompany}><Plus size={14} /> Add Company</button>
          <button className="btn btn-primary btn-sm" onClick={handleSave}><Save size={14} /> Save Settings</button>
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {darkMode ? <Moon size={18} color="var(--accent)" /> : <Sun size={18} color="var(--accent)" />}
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>Appearance</div>
            <div style={{ fontSize: 12, color: 'var(--stone)' }}>{darkMode ? 'Dark theme — slate ink, amber accent' : 'Light theme — paper, slate ink'} · saved automatically</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            className={`btn ${darkMode ? 'btn-primary' : 'btn-ghost'} btn-sm`}
            onClick={() => setDarkMode(false)}
            disabled={!darkMode}
            title="Switch to light theme"
          >
            <Sun size={14} /> Light
          </button>
          <button
            className={`btn ${darkMode ? 'btn-ghost' : 'btn-primary'} btn-sm`}
            onClick={() => setDarkMode(true)}
            disabled={darkMode}
            title="Switch to dark theme"
          >
            <Moon size={14} /> Dark
          </button>
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
          <Rocket size={18} color="var(--accent)" />
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 15, flex: 1 }}>App Updates</span>
          {updateInfo?.latest && updateInfo.latest !== updateInfo.current && (
            <span className="badge badge-unpaid">v{updateInfo.latest} available</span>
          )}
          {updateInfo?.latest && updateInfo.latest === updateInfo.current && (
            <span className="badge badge-paid">up to date</span>
          )}
        </div>
        <div style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>
          Current version <b style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>v{updateInfo?.current || '…'}</b>
          {updateInfo?.latest ? <> · latest <b style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>v{updateInfo.latest}</b></> : null}
          {updateInfo?.lastCheck ? <span style={{ color: 'var(--stone-light)' }}> · checked {new Date(updateInfo.lastCheck).toLocaleString()}</span> : null}
          {updateInfo?.lastError ? <div style={{ color: 'var(--danger)', marginTop: 4 }}>Last check failed: {updateInfo.lastError}</div> : null}
        </div>
        {updateInfo?.notes ? (
          <div style={{ fontSize: 13, background: 'var(--paper-2)', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 12px', marginBottom: 12 }}>
            <span style={{ fontWeight: 600 }}>What&apos;s new: </span>{updateInfo.notes}
          </div>
        ) : null}
        {updateProgress ? (
          <div style={{ marginBottom: 12 }}>
            <div style={{ height: 8, borderRadius: 999, background: 'var(--paper-3)', overflow: 'hidden', border: '1px solid var(--line)' }}>
              <div style={{
                height: '100%',
                width: updateProgress.total ? `${Math.min(100, Math.round((updateProgress.received / updateProgress.total) * 100))}%` : '30%',
                background: 'var(--accent)',
                transition: 'width 0.3s',
              }} />
            </div>
            <div style={{ fontSize: 12, color: 'var(--stone)', marginTop: 4 }}>
              Downloading v{updateProgress.version}… {updateProgress.total
                ? `${(updateProgress.received / 1048576).toFixed(1)} / ${(updateProgress.total / 1048576).toFixed(1)} MB`
                : `${(updateProgress.received / 1048576).toFixed(1)} MB`}
            </div>
          </div>
        ) : null}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-ghost btn-sm" onClick={handleCheckUpdates} disabled={updateBusy === 'check'}>
            {updateBusy === 'check' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check for updates
          </button>
          {updateInfo?.latest && updateInfo.latest !== updateInfo.current && !updateInfo?.ready && (
            <button className="btn btn-primary btn-sm" onClick={handleDownloadUpdate} disabled={updateBusy === 'download'}>
              {updateBusy === 'download' ? <Loader2 size={14} className="spin" /> : <Download size={14} />} Download v{updateInfo.latest}
            </button>
          )}
          {updateInfo?.ready && (
            <button className="btn btn-primary btn-sm" onClick={handleApplyUpdate} disabled={updateBusy === 'apply'}>
              {updateBusy === 'apply' ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Restart & install v{updateInfo.downloadedVersion}
            </button>
          )}
        </div>
        {updateInfo?.lastBackup ? (
          <div style={{ fontSize: 12, color: 'var(--success)', marginTop: 8 }}>
            Last safety backup: v{updateInfo.lastBackup.version} · {new Date(updateInfo.lastBackup.at).toLocaleString()}
          </div>
        ) : null}
        <div style={{ fontSize: 11, color: 'var(--stone-light)', marginTop: 8 }}>Before every install the app automatically backs up your company database. Updates replace only app files — companies, invoices and settings are never touched. The app checks automatically on startup.</div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, marginBottom: 12 }}>Business Information</h2>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="field"><label>Company Name</label><input className="input" value={form.name || ''} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div className="field"><label>GSTIN</label><input className="input" value={form.gstin || ''} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} /></div>
          <div className="field"><label>PAN</label><input className="input" value={form.pan || ''} onChange={(e) => setForm({ ...form, pan: e.target.value.toUpperCase() })} /></div>
          <div className="field"><label>Website</label><input className="input" value={form.website || ''} onChange={(e) => setForm({ ...form, website: e.target.value })} /></div>
          <div className="field" style={{ gridColumn: '1 / -1' }}><label>Address</label><textarea className="textarea" rows={2} value={form.address || ''} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
          <div className="field"><label>City</label><input className="input" value={form.city || ''} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
          <div className="field"><label>State</label><select className="select" value={form.state_code || 0} onChange={(e) => setForm({ ...form, state_code: e.target.value })}>
            <option value={0}>Select State</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </select></div>
          <div className="field"><label>Pincode</label><input className="input" value={form.pincode || ''} onChange={(e) => setForm({ ...form, pincode: e.target.value })} /></div>
          <div className="field" style={{ gridColumn: '1 / -1', flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            {form.logo_path && <div style={{ width: 80, height: 80, border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><img src={`file://${form.logo_path}`} alt="Logo" style={{ maxWidth: '100%', maxHeight: '100%' }} /></div>}
            <div>
              <button className="btn btn-ghost btn-sm" onClick={async () => {
                const filePath = await window.electronAPI?.selectFile([{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp'] }]);
                if (filePath) setForm({ ...form, logo_path: filePath });
              }}><Image size={14} /> {form.logo_path ? 'Change Logo' : 'Upload Logo'}</button>
              {form.logo_path && <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => setForm({ ...form, logo_path: '' })}><Trash2 size={14} /> Remove</button>}
              <div style={{ fontSize: 11, color: 'var(--stone-light)', marginTop: 4 }}>Logo appears on invoices (top-left). Recommended: 200x200px.</div>
            </div>
          </div>
          <div className="field"><label>Phone</label><input className="input" value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
          <div className="field"><label>Email</label><input className="input" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, marginBottom: 12 }}>Bank Details</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
          <div className="field"><label>Bank Name</label><input className="input" value={form.bank_name || ''} onChange={(e) => setForm({ ...form, bank_name: e.target.value })} /></div>
          <div className="field"><label>Account Number</label><input className="input" value={form.bank_account || ''} onChange={(e) => setForm({ ...form, bank_account: e.target.value })} /></div>
          <div className="field"><label>Branch</label><input className="input" value={form.bank_branch || ''} onChange={(e) => setForm({ ...form, bank_branch: e.target.value })} /></div>
          <div className="field"><label>IFSC Code</label><input className="input" value={form.bank_ifsc || ''} onChange={(e) => setForm({ ...form, bank_ifsc: e.target.value.toUpperCase() })} /></div>
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, marginBottom: 12 }}>Invoice Settings</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
          <div className="field"><label>Invoice Prefix</label><input className="input" value={form.invoice_prefix || 'INV-'} onChange={(e) => setForm({ ...form, invoice_prefix: e.target.value })} /></div>
          <div className="field"><label>Last Invoice Number</label><input className="input" type="number" value={form.invoice_last_number || 0} onChange={(e) => setForm({ ...form, invoice_last_number: parseInt(e.target.value) || 0 })} /></div>
          <div className="field"><label>Jurisdiction Text</label><input className="input" value={form.jurisdiction_text || ''} onChange={(e) => setForm({ ...form, jurisdiction_text: e.target.value })} placeholder="e.g. Kangayem" /></div>
        </div>
      </div>

      {theme && themeMeta && (
        <BillThemeEditor theme={theme} meta={themeMeta} onChange={setTheme} />
      )}

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, marginBottom: 12 }}>PDF Export Location</h2>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
          <div className="field" style={{ flex: 1, marginBottom: 0 }}><label>PDF Save Path</label>
            <input className="input" value={form.pdf_path || ''} onChange={(e) => setForm({ ...form, pdf_path: e.target.value })}
              placeholder="Leave empty to use Documents\Invoix PDFs" />
          </div>
          <button className="btn btn-ghost btn-sm" onClick={async () => {
            const folder = await window.electronAPI?.selectFolder();
            if (folder) setForm({ ...form, pdf_path: folder });
          }}><FolderOpen size={14} /> Browse</button>
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16, borderColor: syncStatus?.lastResult === 'ok' ? 'var(--success)' : undefined }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <CloudUpload size={18} color={syncStatus?.lastResult === 'ok' ? 'var(--success)' : 'var(--accent)'} />
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 14, flex: 1 }}>Web Sync</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 13 }}>Auto-sync</span>
            <input type="checkbox" checked={syncForm.autoSync} onChange={(e) => setSyncForm({ ...syncForm, autoSync: e.target.checked })} style={{ width: 18, height: 18 }} />
          </div>
        </div>
        <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>Sync this app's data to your Invoix web portal. Every invoice, customer, product and ledger entry you create will be visible on the website.</p>

        <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          <button className="btn btn-primary btn-sm" disabled={googleBusy || syncing} onClick={handleGoogleLogin}>
            {googleBusy ? <><Loader2 size={14} className="spin" /> Signing in...</> : <><CloudUpload size={14} /> {syncStatus?.authMethod === 'google' ? 'Reconnect Google Account' : 'Sign in with Google'}</>}
          </button>
          {syncStatus?.authMethod === 'google' && <button className="btn btn-ghost btn-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }} onClick={handleSignOut}>Sign Out</button>}
        </div>
        <div style={{ fontSize: 12, color: 'var(--stone)', marginBottom: 12, lineHeight: 1.5 }}>
          First time with Google? You will set your User ID and password in the sign-in window.
          That User ID is your backup &amp; sync identity (same as on the website).
        </div>

        {syncStatus?.authMethod === 'google' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, color: 'var(--success)', fontSize: 13, flexWrap: 'wrap' }}>
            <CloudCheck size={14} /> Connected with Google{syncStatus.googleEmail ? ` (${syncStatus.googleEmail})` : ''} — your User ID (backup &amp; sync): <b style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>{syncStatus.username || 'g_…'}</b>
          </div>
        )}

        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--stone)', marginBottom: 8 }}>{syncStatus?.authMethod === 'google' ? 'Web Portal URL' : 'or sign in with user id & password'}</div>
        <div style={{ display: 'grid', gridTemplateColumns: syncStatus?.authMethod === 'google' ? '1fr' : 'repeat(3, 1fr)', gap: 12, alignItems: 'flex-end' }}>
          <div className="field"><label>Web Portal URL</label><input className="input" value={syncForm.serverUrl} onChange={(e) => setSyncForm({ ...syncForm, serverUrl: e.target.value })} placeholder="http://localhost:3000" disabled={syncStatus?.authMethod === 'google'} /></div>
          {syncStatus?.authMethod !== 'google' && (<>
            <div className="field"><label>User ID</label><input className="input" value={syncForm.username} onChange={(e) => setSyncForm({ ...syncForm, username: e.target.value })} placeholder="Your web portal user id" /></div>
            <div className="field"><label>Password</label><input className="input" type="password" value={syncForm.password} onChange={(e) => setSyncForm({ ...syncForm, password: e.target.value })} placeholder={syncStatus?.username ? 'Saved (leave blank to keep)' : 'Your web portal password'} /></div>
          </>)}
          <button className="btn btn-ghost" onClick={handleSaveSync}><Save size={14} /> Save</button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <button className="btn btn-primary btn-sm" disabled={syncing || googleBusy} onClick={handleSyncNow}>
            {syncing ? <><Loader2 size={14} className="spin" /> Syncing...</> : <><CloudUpload size={14} /> Sync Now</>}
          </button>
          {syncStatus && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--stone)' }}>
              {syncStatus.lastResult === 'ok' ? <CloudCheck size={14} color="var(--success)" /> : syncStatus.lastResult === 'error' ? <CloudOff size={14} color="var(--danger)" /> : <RefreshCw size={14} />}
              {syncStatus.lastResult === 'ok' ? `Last synced: ${new Date(syncStatus.lastSync).toLocaleString()}` : syncStatus.lastResult === 'error' ? `Last sync failed: ${syncStatus.lastError || 'unknown error'}` : 'Not synced yet'}
            </div>
          )}
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <Inbox size={18} color="var(--accent)" />
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 14, flex: 1 }}>Pending Invoices from Web Portal</span>
          <button className="btn btn-ghost btn-sm" onClick={loadPendingInvoices} disabled={Boolean(pendingBusy)}><RefreshCw size={14} /> Refresh</button>
        </div>
        <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>Invoices created on the website arrive here as drafts. <b>Approve</b> to create them in this app, or <b>Reject</b> to delete.</p>

        {pendingInvoices === null && <div style={{ fontSize: 13, color: 'var(--stone)' }}><Loader2 size={14} className="spin" style={{ marginRight: 6 }} /> Loading...</div>}
        {pendingInvoices !== null && pendingInvoices.length === 0 && <div style={{ fontSize: 13, color: 'var(--stone)' }}>No pending invoices.</div>}

        {pendingInvoices !== null && pendingInvoices.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {pendingInvoices.map((p) => (
              <div key={p.id} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{p.customer?.name || 'Unknown customer'}</div>
                    <div style={{ fontSize: 12, color: 'var(--stone-light)' }}>{p.customer?.gstin ? `GSTIN ${p.customer.gstin} · ` : ''}Created {p.createdAt ? new Date(p.createdAt).toLocaleString() : ''}</div>
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--stone)' }}>{p.type || 'Sales'} · {p.supply_type || 'B2B'} · {(p.items || []).length} item(s)</div>
                  <div style={{ fontWeight: 600, fontFamily: 'var(--font-display)' }}>₹{pendingTotal(p).toLocaleString('en-IN', { maximumFractionDigits: 0 })}</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="btn btn-primary btn-sm" disabled={Boolean(pendingBusy)} onClick={() => handleApprovePending(p.id)}>
                      {pendingBusy === p.id ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Approve
                    </button>
                    <button className="btn btn-ghost btn-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }} disabled={Boolean(pendingBusy)} onClick={() => handleRejectPending(p.id)}>
                      {pendingBusy === p.id ? <Loader2 size={14} className="spin" /> : <X size={14} />} Reject
                    </button>
                  </div>
                </div>
                {expandedPending === p.id ? (
                  <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed var(--line)' }}>
                    <div style={{ fontSize: 12, color: 'var(--stone)', marginBottom: 6 }}>{p.customer?.address ? `${p.customer.address}, ` : ''}{p.customer?.city || ''} {p.customer?.state || ''} {p.customer?.pincode || ''}</div>
                    {(p.items || []).map((it, i) => (
                      <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '3px 0' }}>
                        <span>{it.description || 'Item'} {it.hsn_code ? `(${it.hsn_code})` : ''}</span>
                        <span style={{ fontFamily: 'var(--font-mono)' }}>{it.quantity} × ₹{Number(it.rate || 0).toLocaleString('en-IN')} @ {it.gst_rate || 0}% GST</span>
                      </div>
                    ))}
                  </div>
                ) : <button className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} onClick={() => setExpandedPending(p.id)}>Show items</button>}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card card-pad">
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, marginBottom: 12 }}>Backup & Restore</h2>
        <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>Backup the current company's data to a file. Restore a backup to create a new company with all its data.</p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <button className="btn btn-primary" onClick={async () => {
            const result = await window.electronAPI?.exportBackup(company.id);
            if (result?.success) showToast(`Backup saved: ${result.filePath}`);
            else if (!result?.canceled) showToast('Backup failed', 'error');
          }}><Upload size={14} /> Backup Current Company</button>
          <button className="btn btn-ghost" onClick={async () => {
            try {
              const result = await window.electronAPI?.importBackup();
              if (result?.success) { showToast(`Restored "${result.companyName}" — ${result.invoicesRestored} invoices, ${result.customersRestored} customers, ${result.productsRestored} products`); loadCompanies(); }
            } catch (err) { showToast(`Restore failed: ${err.message}`, 'error'); }
          }}><Download size={14} /> Restore Backup as New Company</button>
        </div>
      </div>

      {toast && (
        <div className={toast.severity === 'error' ? 'toast toast-error' : 'toast'}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
