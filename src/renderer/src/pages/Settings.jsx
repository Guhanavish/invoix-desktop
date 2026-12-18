import React, { useState, useEffect } from 'react';
import {
  Save, Plus, Trash2, FolderOpen, Image, Upload, Download, Moon, Sun, RefreshCw, Inbox,
  Check, X, Loader2, Rocket, Activity, AlertTriangle, ShieldCheck, FileArchive, Mail,
  Building2, Landmark, Hash, Palette, Cloud, HardDrive, Wrench,
} from 'lucide-react';
import { useThemeMode } from '../contexts/ThemeContext';
import BillThemeEditor, { normalizeTheme } from '../components/BillThemeEditor';
import Toast from '../components/Toast';
import ConfirmDialog from '../components/ConfirmDialog';
import DriveBackupCard from '../components/DriveBackupCard';
import { deriveUpdateUiState } from '../lib/updateState';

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

const sectionLinks = [
  ['identity', 'Business identity'],
  ['bank', 'Bank details'],
  ['invoicing', 'Invoice & export'],
  ['theme', 'Bill theme'],
  ['sync', 'Sync & backup'],
  ['app', 'Updates & diagnostics'],
];

// Windows path -> valid file URL. `file://C:\...` is parsed as a host named
// "C", so the drive letter must become `/C:/...` (three slashes).
function toFileUrl(filePath) {
  if (!filePath) return '';
  let normalized = String(filePath).replace(/\\/g, '/');
  if (/^[a-zA-Z]:/.test(normalized)) normalized = `/${normalized}`;
  if (!normalized.startsWith('/')) normalized = `/${normalized}`;
  return encodeURI(`file://${normalized}`);
}

function notifyCompanyChanged(companyId) {
  try {
    window.dispatchEvent(new CustomEvent('invoix:company-changed', { detail: { companyId } }));
  } catch (e) {}
}

function SettingsSection({ id, index, icon: Icon, title, subtitle, actions, children }) {
  return (
    <section id={id} className="settings-block">
      <div className="settings-block-head">
        <span className="settings-index" aria-hidden="true">{index}</span>
        <div className="settings-block-copy">
          <h2 className="settings-block-title">
            {Icon && <Icon size={16} aria-hidden="true" />}
            {title}
          </h2>
          {subtitle && <p className="settings-block-sub">{subtitle}</p>}
        </div>
        {actions && <div className="settings-block-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export default function Settings() {
  const { darkMode, setDarkMode } = useThemeMode();
  const [companies, setCompanies] = useState([]);
  const [company, setCompany] = useState(null);
  const [form, setForm] = useState({});
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingCompanyId, setPendingCompanyId] = useState(null);
  const [newCompanyName, setNewCompanyName] = useState(null);
  const [addBusy, setAddBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [pendingInvoices, setPendingInvoices] = useState(null);
  const [pendingError, setPendingError] = useState('');
  const [pendingBusy, setPendingBusy] = useState('');
  const [expandedPending, setExpandedPending] = useState('');
  const [pendingRejectId, setPendingRejectId] = useState(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [singleRestoreBusy, setSingleRestoreBusy] = useState(false);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [updateBusy, setUpdateBusy] = useState('');
  const [updateProgress, setUpdateProgress] = useState(null);
  const [applyUpdateOpen, setApplyUpdateOpen] = useState(false);
  const [theme, setTheme] = useState(null);
  const [themeMeta, setThemeMeta] = useState(null);
  const [diagnostics, setDiagnostics] = useState(null);
  const [crashReports, setCrashReports] = useState([]);
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);
  const showToast = (message, severity = 'success') => { setToast({ message, severity }); setTimeout(() => setToast(null), 4000); };

  const applyCompany = (next, meta) => {
    setCompany(next);
    setForm({ ...next });
    setTheme(normalizeTheme(next.bill_theme, meta || themeMeta));
  };

  const loadCompanies = async (meta, preferredId) => {
    const list = await window.electronAPI?.getCompanies();
    const rows = Array.isArray(list) ? list : [];
    setCompanies(rows);
    const storedId = preferredId !== undefined && preferredId !== null ? preferredId : localStorage.getItem('activeCompanyId');
    const active = rows.find((c) => c.id === parseInt(storedId, 10)) || rows[0];
    if (active) {
      applyCompany(active, meta);
      setLoadError('');
    } else {
      setLoadError('No company profile was found on this PC. Create one to continue.');
    }
    return rows;
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const meta = await window.electronAPI?.getBillThemeMeta?.().catch(() => null);
        if (cancelled) return;
        if (meta) setThemeMeta(meta);
        await loadCompanies(meta);
      } catch (err) {
        if (!cancelled) setLoadError(err.message || 'Could not load company settings.');
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        const event = payload.event || '';
        if (event === 'update:downloading') {
          setUpdateProgress(payload);
        } else if (event === 'update:error') {
          setUpdateProgress(null);
          setUpdateBusy('');
          loadUpdateStatus();
          showToast(payload.error || payload.message || 'Update failed', 'error');
        } else if (event === 'update:downloaded' || event === 'update:checked') {
          setUpdateProgress(null);
          setUpdateBusy('');
          loadUpdateStatus();
        } else if (event === 'update:backed-up') {
          setUpdateProgress(null);
          loadUpdateStatus();
          showToast('Company data backed up. Installing update…');
        } else if (event === 'update:backing-up') {
          setUpdateBusy('apply');
          showToast('Backing up company data before installing…');
        } else if (event === 'update:applying') {
          setUpdateBusy('apply');
        }
      });
    } catch (e) {}
    return () => { try { off && off(); } catch (e) {} };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCheckUpdates = async () => {
    setUpdateBusy('check');
    try {
      const r = await window.electronAPI?.checkForUpdates();
      await loadUpdateStatus();
      if (r?.error) showToast(r.error, 'error');
      else if (r?.eligible && r?.available) showToast(`v${r.latest} available — download it below.`);
      else showToast(r?.eligibility?.message || 'You are on the latest version.');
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
      else if (r?.error) showToast(r.error, 'error');
      else showToast(r?.message || 'No update available.', 'error');
    } catch (e) { showToast(e.message || 'Download failed', 'error'); }
    finally { setUpdateBusy(''); setUpdateProgress(null); }
  };

  const handleApplyUpdate = async () => {
    setApplyUpdateOpen(false);
    setUpdateBusy('apply');
    try {
      await window.electronAPI?.applyUpdate();
    } catch (e) { showToast(e.message || 'Could not start installer', 'error'); setUpdateBusy(''); }
  };

  const handleChannelChange = async (event) => {
    const nextChannel = event.target.value;
    setUpdateBusy('channel');
    try {
      const res = await window.electronAPI?.setUpdateChannel?.(nextChannel);
      if (res && res.error) {
        showToast(res.error, 'error');
      } else {
        showToast(`Update channel set to ${nextChannel}`);
        const check = await window.electronAPI?.checkForUpdates?.();
        if (check?.error) showToast(check.error, 'error');
      }
    } catch (err) {
      showToast(err.message || 'Could not change the update channel', 'error');
    } finally {
      await loadUpdateStatus();
      setUpdateBusy('');
    }
  };

  const loadDiagnostics = async (cid) => {
    try {
      const targetId = cid || company?.id || 1;
      const d = await window.electronAPI?.collectDiagnostics({ companyId: targetId, redact: true });
      if (d) setDiagnostics(d);
    } catch (e) {}
  };

  const loadCrashReports = async () => {
    try {
      const list = await window.electronAPI?.listCrashReports();
      setCrashReports(list || []);
    } catch (e) {}
  };

  useEffect(() => {
    loadCrashReports();
  }, []);

  useEffect(() => {
    if (company?.id) {
      loadDiagnostics(company.id);
    }
  }, [company?.id]);

  const handleExportDiagnostics = async () => {
    setDiagnosticsBusy(true);
    try {
      const res = await window.electronAPI?.exportDiagnostics({ companyId: company?.id || 1, redact: true });
      if (res?.success) {
        showToast(`Diagnostics saved: ${res.filePath}`);
      } else {
        showToast(res?.error || 'Export failed', 'error');
      }
    } catch (err) {
      showToast(`Export error: ${err.message}`, 'error');
    } finally {
      setDiagnosticsBusy(false);
    }
  };

  const loadPendingInvoices = async () => {
    setPendingBusy('_load');
    setPendingError('');
    try { const list = await window.electronAPI?.getPendingInvoices(); setPendingInvoices(list || []); }
    catch (err) { setPendingInvoices(null); setPendingError(err.message || 'Could not load pending invoices'); }
    finally { setPendingBusy(''); }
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

  const persistedTheme = company ? JSON.stringify(normalizeTheme(company.bill_theme, themeMeta)) : '';
  const draftTheme = theme ? JSON.stringify(theme) : '';
  const isDirty = Boolean(company) && (JSON.stringify(form) !== JSON.stringify(company) || draftTheme !== persistedTheme);

  const handleSave = async () => {
    if (!company?.id || saving) return;
    setSaving(true);
    try {
      const stateInfo = states.find(s => s.code === Number(form.state_code));
      const data = { ...form, id: company.id, state: stateInfo?.name || '' };
      if (theme) data.bill_theme = JSON.stringify(theme);
      const result = await window.electronAPI?.updateCompany(data);
      if (!result || typeof result !== 'object' || !result.id) {
        showToast(result?.error || 'Save failed: the app did not return the saved company.', 'error');
        return;
      }
      setCompany(result);
      setForm({ ...result });
      setTheme(normalizeTheme(result.bill_theme, themeMeta));
      localStorage.setItem('activeCompanyId', String(result.id));
      notifyCompanyChanged(result.id);
      await loadCompanies(themeMeta, result.id);
      showToast('Settings saved successfully');
    } catch (err) {
      showToast(`Save failed: ${err.message}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const discardChanges = () => {
    if (!company) return;
    setForm({ ...company });
    setTheme(normalizeTheme(company.bill_theme, themeMeta));
  };

  const requestCompanySwitch = (id) => {
    if (!company || id === company.id) return;
    if (isDirty) {
      setPendingCompanyId(id);
      return;
    }
    const next = companies.find((item) => item.id === id);
    if (next) applyCompany(next);
  };

  const handleAddCompany = async () => {
    const name = (newCompanyName || '').trim();
    if (!name) {
      showToast('Enter a name for the new company', 'error');
      return;
    }
    setAddBusy(true);
    try {
      const result = await window.electronAPI?.createCompany({ name, invoice_prefix: 'INV-', invoice_last_number: 0 });
      if (!result?.id) {
        showToast(result?.error || 'Could not create the company', 'error');
        return;
      }
      setNewCompanyName(null);
      localStorage.setItem('activeCompanyId', String(result.id));
      notifyCompanyChanged(result.id);
      await loadCompanies(themeMeta, result.id);
      showToast('New company created. Fill in the details below.');
    } catch (err) {
      showToast(`Could not create company: ${err.message}`, 'error');
    } finally {
      setAddBusy(false);
    }
  };

  const retryThemeMeta = async () => {
    try {
      const meta = await window.electronAPI?.getBillThemeMeta?.();
      if (!meta) { showToast('Bill theme metadata is still unavailable', 'error'); return; }
      setThemeMeta(meta);
      if (company) setTheme(normalizeTheme(company.bill_theme, meta));
    } catch (err) {
      showToast(err.message || 'Could not load bill theme metadata', 'error');
    }
  };

  if (!company) {
    if (loadError) {
      return (
        <div className="page" style={{ padding: 32 }}>
          <div className="card card-pad" role="alert" style={{ maxWidth: 520 }}>
            <div className="row" style={{ gap: 8, color: 'var(--danger)', fontWeight: 600, marginBottom: 6 }}>
              <AlertTriangle size={16} /> Could not load settings
            </div>
            <p className="small text-muted" style={{ marginTop: 0 }}>{loadError}</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { loadCompanies(themeMeta).catch((err) => setLoadError(err.message || 'Could not load company settings.')); }}>
              <RefreshCw size={14} /> Retry
            </button>
          </div>
        </div>
      );
    }
    return (
      <div style={{ padding: 32, color: 'var(--stone)' }} aria-busy="true">
        <Loader2 size={16} className="spin" style={{ marginRight: 8 }} /> Loading settings…
      </div>
    );
  }

  const activeState = states.find(s => s.code === Number(form.state_code));
  const nextInvoice = `${form.invoice_prefix || 'INV-'}${String((Number(form.invoice_last_number) || 0) + 1).padStart(4, '0')}`;
  const unsavedBadge = (changed) =>
    changed ? <span className="badge badge-warn" style={{ marginLeft: 6, fontSize: 9 }}>unsaved</span> : null;

  return (
    <div className="page settings-page">
      <header className="settings-head">
        <div>
          <span className="settings-eyebrow">Workspace · {company.name}</span>
          <h1 className="settings-title">
            Company <i>settings</i>
          </h1>
          <p className="settings-sub">
            Business identity, invoice numbering, bill theme, Google Drive sync, backups, and diagnostics.
          </p>
        </div>
        <div className="page-actions">
          {companies.length > 1 && (
            <select
              className="select"
              style={{ width: 200 }}
              value={company.id}
              aria-label="Company being edited"
              onChange={(e) => requestCompanySwitch(Number(e.target.value))}
            >
              {companies.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          )}
          {newCompanyName === null ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNewCompanyName('')}>
              <Plus size={14} /> Add Company
            </button>
          ) : (
            <div className="row" style={{ gap: 6 }}>
              <input
                className="input"
                style={{ width: 160 }}
                placeholder="New company name"
                aria-label="New company name"
                value={newCompanyName}
                autoFocus
                onChange={(e) => setNewCompanyName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddCompany();
                  if (e.key === 'Escape') setNewCompanyName(null);
                }}
              />
              <button type="button" className="btn btn-primary btn-sm" onClick={handleAddCompany} disabled={addBusy || !newCompanyName.trim()}>
                {addBusy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Create
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNewCompanyName(null)} disabled={addBusy}>
                <X size={14} />
              </button>
            </div>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save Settings
          </button>
        </div>
      </header>

      <div className="settings-layout">
        <div className="settings-main">
          <SettingsSection
            id="identity"
            index="01"
            icon={Building2}
            title="Business identity"
            subtitle="The name, tax ids, and address printed on every invoice."
          >
            <div className="card card-pad settings-surface">
              <div className="form-grid">
                <div className="field"><label>Company Name</label><input className="input" value={form.name || ''} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                <div className="field"><label>GSTIN</label><input className="input" value={form.gstin || ''} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} /></div>
                <div className="field"><label>PAN</label><input className="input" value={form.pan || ''} onChange={(e) => setForm({ ...form, pan: e.target.value.toUpperCase() })} /></div>
                <div className="field"><label>Website</label><input className="input" value={form.website || ''} onChange={(e) => setForm({ ...form, website: e.target.value })} /></div>
                <div className="field span-2"><label>Address</label><textarea className="textarea" rows={2} value={form.address || ''} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
                <div className="field"><label>Locality / Post / Taluk</label><input className="input" value={form.locality || ''} onChange={(e) => setForm({ ...form, locality: e.target.value })} /></div>
                <div className="field"><label>District</label><input className="input" value={form.district || ''} onChange={(e) => setForm({ ...form, district: e.target.value })} /></div>
                <div className="field"><label>City</label><input className="input" value={form.city || ''} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
                <div className="field">
                  <label>State</label>
                  <select className="select" value={form.state_code || 0} onChange={(e) => setForm({ ...form, state_code: e.target.value })}>
                    <option value={0}>Select State</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                  </select>
                </div>
                <div className="field"><label>Pincode</label><input className="input" value={form.pincode || ''} onChange={(e) => setForm({ ...form, pincode: e.target.value })} /></div>
                <div className="field"><label>Phone</label><input className="input" value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
                <div className="field"><label>Secondary Phone</label><input className="input" value={form.alt_phone || ''} onChange={(e) => setForm({ ...form, alt_phone: e.target.value })} /></div>
                <div className="field"><label>Email</label><input className="input" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
                <div className="field span-2">
                  <label>Company Logo</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    {(form.logo_data || form.logo_path) && (
                      <div style={{ width: 64, height: 64, border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--paper-2)' }}>
                        <img src={form.logo_data || toFileUrl(form.logo_path)} alt="Logo" style={{ maxWidth: '100%', maxHeight: '100%' }} />
                      </div>
                    )}
                    <div>
                      <button className="btn btn-ghost btn-sm" onClick={async () => {
                        const filePath = await window.electronAPI?.selectFile([{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp'] }]);
                        if (filePath) setForm({ ...form, logo_path: filePath, logo_data: '' });
                      }}><Image size={14} /> {(form.logo_data || form.logo_path) ? 'Change Logo' : 'Upload Logo'}</button>
                      {(form.logo_data || form.logo_path) && <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)', marginLeft: 6 }} onClick={() => setForm({ ...form, logo_path: '', logo_data: '' })}><Trash2 size={14} /> Remove</button>}
                      <div className="field-hint" style={{ marginTop: 4 }}>Embedded directly into your database &amp; cloud backups. Recommended 200 × 200 px.</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection
            id="bank"
            index="02"
            icon={Landmark}
            title="Bank details"
            subtitle="The account printed in the payment instructions on your bills."
          >
            <div className="card card-pad settings-surface">
              <div className="form-grid">
                <div className="field span-2"><label>Account Holder Name</label><input className="input" value={form.bank_account_holder || ''} onChange={(e) => setForm({ ...form, bank_account_holder: e.target.value })} placeholder="Legal payee / company name on bank account" /></div>
                <div className="field"><label>Bank Name</label><input className="input" value={form.bank_name || ''} onChange={(e) => setForm({ ...form, bank_name: e.target.value })} /></div>
                <div className="field"><label>Account Number</label><input className="input" value={form.bank_account || ''} onChange={(e) => setForm({ ...form, bank_account: e.target.value })} /></div>
                <div className="field"><label>Branch</label><input className="input" value={form.bank_branch || ''} onChange={(e) => setForm({ ...form, bank_branch: e.target.value })} /></div>
                <div className="field"><label>IFSC Code</label><input className="input" value={form.bank_ifsc || ''} onChange={(e) => setForm({ ...form, bank_ifsc: e.target.value.toUpperCase() })} /></div>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection
            id="invoicing"
            index="03"
            icon={Hash}
            title="Invoice & export"
            subtitle="Numbering, jurisdiction wording, closing defaults, and where PDFs are written."
          >
            <div className="card card-pad settings-surface">
              <div className="form-grid-3">
                <div className="field"><label>Invoice Prefix</label><input className="input" value={form.invoice_prefix || 'INV-'} onChange={(e) => setForm({ ...form, invoice_prefix: e.target.value })} /></div>
                <div className="field"><label>Last Invoice Number</label><input className="input" type="number" value={form.invoice_last_number || 0} onChange={(e) => setForm({ ...form, invoice_last_number: parseInt(e.target.value) || 0 })} /></div>
                <div className="field"><label>Jurisdiction Text</label><input className="input" value={form.jurisdiction_text || ''} onChange={(e) => setForm({ ...form, jurisdiction_text: e.target.value })} placeholder="e.g. Kangayem" /></div>
              </div>
              <div className="form-grid" style={{ marginTop: 12 }}>
                <div className="field"><label>Authorised Signatory Name</label><input className="input" value={form.authorised_signatory || ''} onChange={(e) => setForm({ ...form, authorised_signatory: e.target.value })} placeholder="Signatory printed above label" /></div>
                <div className="field"><label>Signatory Designation</label><input className="input" value={form.signatory_designation || ''} onChange={(e) => setForm({ ...form, signatory_designation: e.target.value })} placeholder="e.g. Proprietor / Director" /></div>
                <div className="field span-2"><label>Default Declaration Text</label><textarea className="textarea" rows={2} value={form.declaration_text || ''} onChange={(e) => setForm({ ...form, declaration_text: e.target.value })} placeholder="We declare that this invoice shows the actual price of the goods described..." /></div>
                <div className="field span-2"><label>Computer-Generated Invoice Note</label><input className="input" value={form.computer_generated_note || ''} onChange={(e) => setForm({ ...form, computer_generated_note: e.target.value })} placeholder="This is a computer-generated invoice" /></div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginTop: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.default_e_and_oe !== 0} onChange={(e) => setForm({ ...form, default_e_and_oe: e.target.checked ? 1 : 0 })} />
                <span>Print E. &amp; O.E. on new invoices by default</span>
              </label>
              <div className="field" style={{ marginTop: 14, marginBottom: 0 }}>
                <label>PDF Save Path <span className="badge badge-neutral" style={{ marginLeft: 6 }}>Device-only setting</span></label>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input className="input" value={form.pdf_path || ''} onChange={(e) => setForm({ ...form, pdf_path: e.target.value })} placeholder="Leave empty to use Documents\\Invoix PDFs" />
                  <button className="btn btn-ghost btn-sm" onClick={async () => {
                    const folder = await window.electronAPI?.selectFolder();
                    if (folder) setForm({ ...form, pdf_path: folder });
                  }}><FolderOpen size={14} /> Browse</button>
                </div>
                <div className="field-hint">This folder path applies strictly to this PC and is never synced or overwritten on other devices. Next invoice: {nextInvoice}.</div>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection
            id="theme"
            index="04"
            icon={Palette}
            title="Bill theme"
            subtitle="Type, rules, and the ink used on the printed invoice."
          >
            {theme && themeMeta ? (
              <BillThemeEditor key={company?.id} companyId={company?.id || 1} theme={theme} meta={themeMeta} onChange={setTheme} />
            ) : (
              <div className="card card-pad settings-surface small text-muted">
                Bill theme metadata could not be loaded, so the editor is hidden rather than guessing at defaults.{' '}
                <button type="button" className="btn btn-ghost btn-sm" onClick={retryThemeMeta}>
                  <RefreshCw size={13} /> Retry
                </button>
              </div>
            )}
          </SettingsSection>

          <SettingsSection
            id="sync"
            index="05"
            icon={Cloud}
            title="Sync & backup"
            subtitle="Google Drive is the only accounting-data target. Snapshots are encrypted on this PC before they leave it."
          >
            <div className="settings-stack">
              <DriveBackupCard onToast={showToast} />

              <div className="card card-pad settings-surface">
                <div className="section-head">
                  <div>
                    <div className="section-title">Single-company zip backup &amp; restore</div>
                    <div className="section-sub">Export or replace one company cleanly in a .zip file (including embedded logo) without touching unrelated companies. Drive snapshots cover the whole workspace.</div>
                  </div>
                  <HardDrive size={18} style={{ color: 'var(--stone)' }} aria-hidden="true" />
                </div>
                <div className="grid-2">
                  <button className="btn btn-primary" disabled={backupBusy} onClick={async () => {
                    setBackupBusy(true);
                    try {
                      const result = await window.electronAPI?.exportBackup(company.id);
                      if (result?.success) showToast(`Single-company backup saved: ${result.filePath}`);
                      else if (!result?.canceled) showToast(result?.error || 'Backup failed', 'error');
                    } catch (err) {
                      showToast(`Backup failed: ${err.message}`, 'error');
                    } finally {
                      setBackupBusy(false);
                    }
                  }}>
                    {backupBusy ? <Loader2 size={14} className="spin" /> : <Upload size={14} />} Export {company.name} (.zip)
                  </button>
                  <button className="btn btn-ghost" disabled={singleRestoreBusy} onClick={async () => {
                    setSingleRestoreBusy(true);
                    try {
                      const result = await window.electronAPI?.restoreCompanyBackup?.();
                      if (result?.success) {
                        showToast(`Restored "${result.companyName}" (other companies preserved) — ${result.invoicesRestored} invoices`);
                        await loadCompanies(themeMeta, result.companyId);
                      } else if (!result?.canceled) {
                        showToast(result?.error || 'Restore failed', 'error');
                      }
                    } catch (err) {
                      showToast(`Restore failed: ${err.message}`, 'error');
                    } finally {
                      setSingleRestoreBusy(false);
                    }
                  }}>
                    {singleRestoreBusy ? <Loader2 size={14} className="spin" /> : <Download size={14} />} Restore Single Company (.zip)
                  </button>
                </div>
              </div>

              <div className="card card-pad settings-surface">
                <div className="section-head">
                  <div>
                    <div className="section-title">Web drafts awaiting review</div>
                    <div className="section-sub">Drafts created in the web portal arrive here. Approve to create them in this app, or reject to delete.</div>
                  </div>
                  <div className="row">
                    <Inbox size={18} style={{ color: 'var(--stone)' }} aria-hidden="true" />
                    <button className="btn btn-ghost btn-sm" onClick={loadPendingInvoices} disabled={Boolean(pendingBusy)}><RefreshCw size={14} /> Refresh</button>
                  </div>
                </div>

                {pendingError && (
                  <div className="small" role="alert" style={{ color: 'var(--danger)', marginBottom: 8 }}>
                    <AlertTriangle size={13} style={{ marginRight: 5, verticalAlign: '-2px' }} />
                    {pendingError}{' '}
                    <button className="btn btn-ghost btn-sm" onClick={loadPendingInvoices}>Retry</button>
                  </div>
                )}
                {pendingInvoices === null && !pendingError && <div className="small text-muted"><Loader2 size={14} className="spin" style={{ marginRight: 6 }} /> Loading…</div>}
                {pendingInvoices !== null && pendingInvoices.length === 0 && <div className="small text-muted">No pending invoices.</div>}

                {pendingInvoices !== null && pendingInvoices.length > 0 && (
                  <div className="settings-stack">
                    {pendingInvoices.map((p) => (
                      <div key={p.id} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 14 }}>
                        <div className="row" style={{ gap: 12 }}>
                          <div style={{ flex: 1, minWidth: 200 }}>
                            <div style={{ fontWeight: 600, fontSize: 14 }}>{p.customer?.name || 'Unknown customer'}</div>
                            <div className="small text-muted">{p.customer?.gstin ? `GSTIN ${p.customer.gstin} · ` : ''}Created {p.createdAt ? new Date(p.createdAt).toLocaleString() : ''}</div>
                          </div>
                          <div className="small text-muted">{p.type || 'Sales'} · {p.supply_type || 'B2B'} · {(p.items || []).length} {(p.items || []).length === 1 ? 'item' : 'items'}</div>
                          <div style={{ fontWeight: 600, fontFamily: 'var(--font-display)' }}>₹{pendingTotal(p).toLocaleString('en-IN', { maximumFractionDigits: 0 })}</div>
                          <div className="row" style={{ gap: 6 }}>
                            <button className="btn btn-primary btn-sm" disabled={Boolean(pendingBusy)} onClick={() => handleApprovePending(p.id)}>
                              {pendingBusy === p.id ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Approve
                            </button>
                            <button className="btn btn-ghost btn-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }} disabled={Boolean(pendingBusy)} onClick={() => setPendingRejectId(p.id)}>
                              {pendingBusy === p.id ? <Loader2 size={14} className="spin" /> : <X size={14} />} Reject
                            </button>
                          </div>
                        </div>
                        {expandedPending === p.id ? (
                          <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed var(--line)' }}>
                            <div className="small text-muted" style={{ marginBottom: 6 }}>{p.customer?.address ? `${p.customer.address}, ` : ''}{p.customer?.city || ''} {p.customer?.state || ''} {p.customer?.pincode || ''}</div>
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
            </div>
          </SettingsSection>

          <SettingsSection
            id="app"
            index="06"
            icon={Wrench}
            title="Updates & diagnostics"
            subtitle="Keep the app current and export a redacted bundle when something needs a closer look."
          >
            <div className="settings-stack">
              <div className="card card-pad settings-surface">
                <div className="section-head">
                  <div>
                    <div className="section-title">App updates</div>
                    <div className="section-sub">
                      Current version <b style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>v{updateInfo?.current || '…'}</b>
                      {updateInfo?.latest ? <> · latest <b style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>v{updateInfo.latest}</b></> : null}
                      {updateInfo?.lastCheck ? <span style={{ color: 'var(--stone-light)' }}> · checked {new Date(updateInfo.lastCheck).toLocaleString()}</span> : null}
                    </div>
                  </div>
                  {(() => {
                    const uiUpd = deriveUpdateUiState(updateInfo);
                    return (
                      <>
                        <div className="row">
                          {uiUpd.badge && (
                            <span className={`badge ${uiUpd.badge.cls}`}>{uiUpd.badge.label}</span>
                          )}
                          <Rocket size={18} style={{ color: 'var(--stone)' }} aria-hidden="true" />
                        </div>
                      </>
                    );
                  })()}
                </div>
                {(() => {
                  const uiUpd = deriveUpdateUiState(updateInfo);
                  return uiUpd.statusMessage ? (
                    <div className="small" style={{ color: uiUpd.badge?.cls === 'badge-overdue' ? 'var(--danger)' : 'var(--stone)', marginTop: 8 }}>
                      {uiUpd.statusMessage}
                    </div>
                  ) : null;
                })()}
                {updateInfo?.lastError ? <div className="small" style={{ color: 'var(--danger)', marginBottom: 10 }}>Last check failed: {updateInfo.lastError}</div> : null}
                {deriveUpdateUiState(updateInfo).canOfferUpdate && updateInfo?.notes ? (
                  <div style={{ fontSize: 13, background: 'var(--paper-2)', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 12px', marginBottom: 12 }}>
                    <span style={{ fontWeight: 600 }}>What&apos;s new: </span>{updateInfo.notes}
                  </div>
                ) : null}
                {updateProgress ? (
                  <div style={{ marginBottom: 12 }}>
                    <div style={{ height: 8, borderRadius: 999, background: 'var(--paper-3)', overflow: 'hidden', border: '1px solid var(--line)' }}>
                      {updateProgress.total ? (
                        <div style={{
                          height: '100%',
                          width: `${Math.min(100, Math.round((updateProgress.received / updateProgress.total) * 100))}%`,
                          background: 'var(--accent)',
                          transition: 'width 0.3s',
                        }} />
                      ) : (
                        <div className="skel" style={{ height: '100%', width: '100%' }} />
                      )}
                    </div>
                    <div className="small text-muted" style={{ marginTop: 4 }}>
                      Downloading v{updateProgress.version}… {updateProgress.total
                        ? `${(updateProgress.received / 1048576).toFixed(1)} / ${(updateProgress.total / 1048576).toFixed(1)} MB`
                        : `${(updateProgress.received / 1048576).toFixed(1)} MB`}
                    </div>
                  </div>
                ) : null}
                {(() => {
                  const uiUpd = deriveUpdateUiState(updateInfo);
                  return (
                    <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
                      <button className="btn btn-ghost btn-sm" onClick={handleCheckUpdates} disabled={Boolean(updateBusy)}>
                        {updateBusy === 'check' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check for updates
                      </button>
                      <select
                        className="select"
                        aria-label="Update channel"
                        style={{ width: 'auto', minWidth: 160, padding: '4px 10px', fontSize: 12 }}
                        value={updateInfo?.channel || 'stable'}
                        disabled={Boolean(updateBusy)}
                        onChange={handleChannelChange}
                      >
                        <option value="stable">Channel: Stable</option>
                        <option value="preview">Channel: Preview / Beta</option>
                      </select>
                      {uiUpd.showDownload && (
                        <button className="btn btn-primary btn-sm" onClick={handleDownloadUpdate} disabled={Boolean(updateBusy)}>
                          {updateBusy === 'download' ? <Loader2 size={14} className="spin" /> : <Download size={14} />} Download v{uiUpd.candidate}
                        </button>
                      )}
                      {uiUpd.showInstall && (
                        <button className="btn btn-primary btn-sm" onClick={() => setApplyUpdateOpen(true)} disabled={updateBusy === 'apply'}>
                          {updateBusy === 'apply' ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Restart & install v{uiUpd.downloadedVersion || updateInfo?.downloadedVersion}
                        </button>
                      )}
                    </div>
                  );
                })()}
                {updateInfo?.lastBackup ? (
                  <div className="small" style={{ color: 'var(--success)', marginTop: 8 }}>
                    Last safety backup: v{updateInfo.lastBackup.version} · {new Date(updateInfo.lastBackup.at).toLocaleString()}
                  </div>
                ) : null}
                <div className="field-hint" style={{ marginTop: 8 }}>Before every install the app automatically backs up your company database. Updates replace only app files — companies, invoices and settings are never touched. The app checks automatically on startup.</div>
              </div>

              <div className="card card-pad settings-surface">
                <div className="section-head">
                  <div>
                    <div className="section-title">Diagnostics & crash recovery</div>
                    <div className="section-sub">Inspect and export redacted diagnostics. Raw party names and amounts are cryptographically redacted — sensitive accounting data never leaves this computer.</div>
                  </div>
                  <div className="row">
                    <Activity size={18} style={{ color: 'var(--stone)' }} aria-hidden="true" />
                    <button className="btn btn-ghost btn-sm" onClick={() => { loadDiagnostics(); loadCrashReports(); }}><RefreshCw size={14} /> Refresh</button>
                  </div>
                </div>

                {diagnostics && (
                  <div style={{ background: 'var(--paper-2)', border: '1px solid var(--line)', borderRadius: 8, padding: 12, marginBottom: 14, fontSize: 12 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
                      <div><b>App Version:</b> {diagnostics.appVersion}</div>
                      <div><b>Electron / Node:</b> v{diagnostics.electronVersion} / v{diagnostics.nodeVersion}</div>
                      <div><b>Database Integrity:</b> <span style={{ color: diagnostics.dbIntegrity ? 'var(--success)' : 'var(--danger)', fontWeight: 600 }}>{diagnostics.dbIntegrity ? '✓ Healthy' : '⚠ Corrupt'}</span></div>
                      <div><b>Schema Version:</b> v{diagnostics.schemaVersion}</div>
                      <div><b>Rule Digest:</b> <span style={{ fontFamily: 'var(--font-mono)' }}>{diagnostics.ruleDigest?.slice(0, 8)}…</span></div>
                      <div><b>Entities:</b> {diagnostics.redactedSummary?.invoiceCount || 0} invoices · {diagnostics.redactedSummary?.voucherCount || 0} vouchers</div>
                    </div>
                  </div>
                )}

                <div className="row" style={{ marginBottom: 16 }}>
                  <button className="btn btn-primary btn-sm" disabled={diagnosticsBusy} onClick={handleExportDiagnostics}>
                    {diagnosticsBusy ? <><Loader2 size={14} className="spin" /> Exporting...</> : <><FileArchive size={14} /> Export Diagnostics</>}
                  </button>
                  <span className="small text-muted">Creates an encrypted/redacted bundle with recent logs and schema health.</span>
                </div>

                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                  <div className="row" style={{ marginBottom: 8 }}>
                    <AlertTriangle size={15} style={{ color: 'var(--stone)' }} aria-hidden="true" />
                    <span style={{ fontWeight: 600, fontSize: 13 }}>Native Crashpad dumps</span>
                    <span className="badge badge-info">Local only</span>
                  </div>
                  <p className="small text-muted" style={{ marginBottom: 10 }}>
                    Native crash dumps are stored locally on your device and are never uploaded automatically without explicit user action.
                  </p>

                  {crashReports.length === 0 ? (
                    <div className="small text-muted row" style={{ gap: 6 }}>
                      <ShieldCheck size={14} style={{ color: 'var(--success)' }} /> No crash dumps detected. Your native runtime is stable.
                    </div>
                  ) : (
                    <div className="settings-stack">
                      {crashReports.map((c, i) => (
                        <div key={i} className="row" style={{ justifyContent: 'space-between', padding: '6px 10px', background: 'var(--paper-2)', border: '1px solid var(--line)', borderRadius: 6, fontSize: 12 }}>
                          <div style={{ fontFamily: 'var(--font-mono)' }}>
                            <span>{c.filename}</span>
                            <span style={{ marginLeft: 8, color: 'var(--stone-light)' }}>({Math.round(c.size / 1024)} KB · {new Date(c.mtime).toLocaleString()})</span>
                          </div>
                          <div className="row" style={{ gap: 6 }}>
                            <button className="btn btn-ghost btn-sm" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => window.electronAPI?.openCrashLocation(c.path)}>
                              <FolderOpen size={12} /> Show in folder
                            </button>
                            <a className="btn btn-ghost btn-sm" style={{ padding: '2px 8px', fontSize: 11, textDecoration: 'none' }} href={`mailto:support@invoix.in?subject=Invoix%20Crash%20Report&body=Attached%20dump:%20${encodeURIComponent(c.filename)}`}>
                              <Mail size={12} /> Email support
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </SettingsSection>

          {isDirty && (
            <div
              className="card card-pad"
              style={{ position: 'sticky', bottom: 16, zIndex: 20, marginTop: 18, boxShadow: 'var(--shadow-card)' }}
            >
              <div className="row between" style={{ gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13 }}>
                  <b>Unsaved changes</b> · Saving also makes “{company.name}” the active company.
                </span>
                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={discardChanges} disabled={saving}>
                    Discard
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={handleSave} disabled={saving}>
                    {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save changes
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <aside className="settings-rail" aria-label="Settings summary">
          <div className="rail-card">
            <span className="rail-eyebrow">At a glance</span>
            <div className="rail-company">{company.name}</div>
            <div className="rail-rule" />
            <dl className="rail-kv">
              <div className="rail-kv-row"><dt>GSTIN</dt><dd>{form.gstin || 'Not set'}{unsavedBadge((company.gstin || '') !== (form.gstin || ''))}</dd></div>
              <div className="rail-kv-row"><dt>State</dt><dd>{activeState?.name || 'Not set'}{unsavedBadge((states.find(s => s.code === Number(company.state_code))?.name || '') !== (activeState?.name || ''))}</dd></div>
              <div className="rail-kv-row"><dt>Next invoice</dt><dd>{nextInvoice}{unsavedBadge(String(company.invoice_prefix || '') !== String(form.invoice_prefix || '') || Number(company.invoice_last_number || 0) !== Number(form.invoice_last_number || 0))}</dd></div>
            </dl>
          </div>

          <nav className="rail-card rail-nav" aria-label="Settings sections">
            <span className="rail-eyebrow">On this page</span>
            {sectionLinks.map(([id, label], index) => (
              <a key={id} href={`#${id}`}>
                <span className="n">{String(index + 1).padStart(2, '0')}</span>
                {label}
              </a>
            ))}
          </nav>

          <div className="rail-card">
            <span className="rail-eyebrow">Appearance</span>
            <div className="seg" role="group" aria-label="Theme">
              <button
                type="button"
                aria-pressed={!darkMode}
                onClick={() => setDarkMode(false)}
                title="Switch to light theme"
                style={!darkMode ? { background: 'var(--ink)', color: 'var(--paper)' } : undefined}
              >
                <Sun size={14} /> Light
              </button>
              <button
                type="button"
                aria-pressed={darkMode}
                onClick={() => setDarkMode(true)}
                title="Switch to dark theme"
                style={darkMode ? { background: 'var(--accent)', color: 'var(--sidebar-bg)' } : undefined}
              >
                <Moon size={14} /> Dark
              </button>
            </div>
            <p className="rail-note">
              {darkMode ? 'Dark theme — charcoal ink, amber accent.' : 'Light theme — warm paper, copper ink.'} Saved automatically.
            </p>
            <div className="rail-version">Invoix v{updateInfo?.current || '…'}</div>
          </div>
        </aside>
      </div>

      <ConfirmDialog
        open={pendingCompanyId !== null}
        title="Discard unsaved changes?"
        message={`You have unsaved edits for "${company.name}". Switching company now discards them.`}
        confirmLabel="Discard & switch"
        danger
        onConfirm={() => {
          const next = companies.find((item) => item.id === pendingCompanyId);
          setPendingCompanyId(null);
          if (next) applyCompany(next);
        }}
        onCancel={() => setPendingCompanyId(null)}
      />

      <ConfirmDialog
        open={pendingRejectId !== null}
        title="Delete this web draft?"
        message="The draft is permanently deleted from this PC and cannot be undone. Approve it instead if you want to keep the invoice."
        confirmLabel="Delete draft"
        danger
        busy={Boolean(pendingBusy)}
        onConfirm={() => {
          const id = pendingRejectId;
          setPendingRejectId(null);
          if (id !== null) handleRejectPending(id);
        }}
        onCancel={() => setPendingRejectId(null)}
      />

      <ConfirmDialog
        open={applyUpdateOpen}
        title="Install the update now?"
        message="The app backs up your company data automatically first, then restarts on the new version. Companies, invoices, and settings are never touched."
        confirmLabel="Restart & Install"
        onConfirm={handleApplyUpdate}
        onCancel={() => setApplyUpdateOpen(false)}
      />

      <Toast message={toast?.message} type={toast?.severity === 'error' ? 'error' : 'success'} />
    </div>
  );
}
