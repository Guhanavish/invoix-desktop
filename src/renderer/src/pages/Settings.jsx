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
import { BRAND_ICON_SCHEMES } from '../lib/brandIcons';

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
  ['appearance', 'App & taskbar icon'],
  ['sync', 'Sync & backup'],
  ['app', 'Updates & diagnostics'],
];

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
  const [toast, setToast] = useState(null);
  const [pendingInvoices, setPendingInvoices] = useState(null);
  const [pendingBusy, setPendingBusy] = useState('');
  const [expandedPending, setExpandedPending] = useState('');
  const [updateInfo, setUpdateInfo] = useState(null);
  const [updateBusy, setUpdateBusy] = useState('');
  const [updateProgress, setUpdateProgress] = useState(null);
  const [applyUpdateOpen, setApplyUpdateOpen] = useState(false);
  const [theme, setTheme] = useState(null);
  const [themeMeta, setThemeMeta] = useState(null);
  const [diagnostics, setDiagnostics] = useState(null);
  const [crashReports, setCrashReports] = useState([]);
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);
  const [activeIconScheme, setActiveIconScheme] = useState(() => (typeof localStorage !== 'undefined' && localStorage.getItem('invoixAppIcon')) || 'blue-gradient');

  useEffect(() => {
    window.electronAPI?.getAppIcon?.().then((res) => {
      if (res?.current) {
        setActiveIconScheme(res.current);
        localStorage.setItem('invoixAppIcon', res.current);
      }
    }).catch(() => {});
  }, []);

  const handleSelectIconScheme = async (schemeId) => {
    setActiveIconScheme(schemeId);
    localStorage.setItem('invoixAppIcon', schemeId);
    window.dispatchEvent(new CustomEvent('invoix-icon-changed', { detail: schemeId }));
    try {
      const res = await window.electronAPI?.setAppIcon(schemeId);
      if (res?.success) {
        const scheme = BRAND_ICON_SCHEMES.find((s) => s.id === schemeId);
        showToast(`Taskbar & application icon updated to ${scheme?.name || schemeId}.`);
      }
    } catch (e) {
      showToast('Could not update taskbar icon', 'error');
    }
  };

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
    setApplyUpdateOpen(false);
    setUpdateBusy('apply');
    try {
      await window.electronAPI?.applyUpdate();
    } catch (e) { showToast(e.message || 'Could not start installer', 'error'); setUpdateBusy(''); }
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
        showToast('Export failed', 'error');
      }
    } catch (err) {
      showToast(`Export error: ${err.message}`, 'error');
    } finally {
      setDiagnosticsBusy(false);
    }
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

  const activeState = states.find(s => s.code === Number(form.state_code));
  const nextInvoice = `${form.invoice_prefix || 'INV-'}${String((Number(form.invoice_last_number) || 0) + 1).padStart(4, '0')}`;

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
              aria-label="Active company"
              onChange={(e) => {
                const id = e.target.value;
                localStorage.setItem('activeCompanyId', id);
                const next = companies.find((item) => item.id === parseInt(id));
                if (next) {
                  setCompany(next);
                  setForm({ ...next });
                  setTheme(normalizeTheme(next.bill_theme, themeMeta));
                }
              }}
            >
              {companies.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleAddCompany}>
            <Plus size={14} /> Add Company
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={handleSave}>
            <Save size={14} /> Save Settings
          </button>
        </div>
      </header>

      <div className="settings-layout">
        <main className="settings-main">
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
                <div className="field"><label>City</label><input className="input" value={form.city || ''} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
                <div className="field">
                  <label>State</label>
                  <select className="select" value={form.state_code || 0} onChange={(e) => setForm({ ...form, state_code: e.target.value })}>
                    <option value={0}>Select State</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                  </select>
                </div>
                <div className="field"><label>Pincode</label><input className="input" value={form.pincode || ''} onChange={(e) => setForm({ ...form, pincode: e.target.value })} /></div>
                <div className="field"><label>Phone</label><input className="input" value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
                <div className="field"><label>Email</label><input className="input" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
                <div className="field span-2">
                  <label>Company Logo</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    {form.logo_path && (
                      <div style={{ width: 64, height: 64, border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--paper-2)' }}>
                        <img src={`file://${form.logo_path}`} alt="Logo" style={{ maxWidth: '100%', maxHeight: '100%' }} />
                      </div>
                    )}
                    <div>
                      <button className="btn btn-ghost btn-sm" onClick={async () => {
                        const filePath = await window.electronAPI?.selectFile([{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp'] }]);
                        if (filePath) setForm({ ...form, logo_path: filePath });
                      }}><Image size={14} /> {form.logo_path ? 'Change Logo' : 'Upload Logo'}</button>
                      {form.logo_path && <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)', marginLeft: 6 }} onClick={() => setForm({ ...form, logo_path: '' })}><Trash2 size={14} /> Remove</button>}
                      <div className="field-hint" style={{ marginTop: 4 }}>Appears top-left on invoices. Recommended 200 × 200 px.</div>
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
            subtitle="Numbering, jurisdiction wording, and where PDFs are written."
          >
            <div className="card card-pad settings-surface">
              <div className="form-grid-3">
                <div className="field"><label>Invoice Prefix</label><input className="input" value={form.invoice_prefix || 'INV-'} onChange={(e) => setForm({ ...form, invoice_prefix: e.target.value })} /></div>
                <div className="field"><label>Last Invoice Number</label><input className="input" type="number" value={form.invoice_last_number || 0} onChange={(e) => setForm({ ...form, invoice_last_number: parseInt(e.target.value) || 0 })} /></div>
                <div className="field"><label>Jurisdiction Text</label><input className="input" value={form.jurisdiction_text || ''} onChange={(e) => setForm({ ...form, jurisdiction_text: e.target.value })} placeholder="e.g. Kangayem" /></div>
              </div>
              <div className="field" style={{ marginTop: 14, marginBottom: 0 }}>
                <label>PDF Save Path</label>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input className="input" value={form.pdf_path || ''} onChange={(e) => setForm({ ...form, pdf_path: e.target.value })} placeholder="Leave empty to use Documents\\Invoix PDFs" />
                  <button className="btn btn-ghost btn-sm" onClick={async () => {
                    const folder = await window.electronAPI?.selectFolder();
                    if (folder) setForm({ ...form, pdf_path: folder });
                  }}><FolderOpen size={14} /> Browse</button>
                </div>
                <div className="field-hint">The next invoice will be {nextInvoice}.</div>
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
            {theme && themeMeta && (
              <BillThemeEditor theme={theme} meta={themeMeta} onChange={setTheme} />
            )}
          </SettingsSection>

          <SettingsSection
            id="appearance"
            index="05"
            icon={Palette}
            title="App & taskbar icon"
            subtitle="Choose your preferred brand icon color scheme for the Windows taskbar, window title, and application."
          >
            <div className="card card-pad settings-surface">
              <div className="section-head">
                <div>
                  <div className="section-title">Taskbar & app icon color scheme</div>
                  <div className="section-sub">
                    Changes take effect live immediately on your running taskbar and persist across launches.
                  </div>
                </div>
              </div>
              <div className="icon-scheme-grid">
                {BRAND_ICON_SCHEMES.map((scheme) => {
                  const isSelected = activeIconScheme === scheme.id;
                  return (
                    <button
                      key={scheme.id}
                      type="button"
                      className={`icon-scheme-card ${isSelected ? 'selected' : ''}`}
                      onClick={() => handleSelectIconScheme(scheme.id)}
                    >
                      <div className="icon-scheme-thumb">
                        <img src={scheme.icon} alt={scheme.name} />
                      </div>
                      <div className="icon-scheme-info">
                        <div className="icon-scheme-name">{scheme.name}</div>
                        <div className="icon-scheme-desc">{scheme.description}</div>
                      </div>
                      {isSelected && (
                        <span className="icon-scheme-check">
                          <Check size={12} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </SettingsSection>

          <SettingsSection
            id="sync"
            index="06"
            icon={Cloud}
            title="Sync & backup"
            subtitle="Google Drive is the only accounting-data target. Snapshots are encrypted on this PC before they leave it."
          >
            <div className="settings-stack">
              <DriveBackupCard onToast={showToast} />

              <div className="card card-pad settings-surface">
                <div className="section-head">
                  <div>
                    <div className="section-title">File backup & restore</div>
                    <div className="section-sub">A portable .invb file for this company, independent of Google Drive.</div>
                  </div>
                  <HardDrive size={18} style={{ color: 'var(--stone)' }} aria-hidden="true" />
                </div>
                <div className="grid-2">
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

                {pendingInvoices === null && <div className="small text-muted"><Loader2 size={14} className="spin" style={{ marginRight: 6 }} /> Loading…</div>}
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
                            <button className="btn btn-ghost btn-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }} disabled={Boolean(pendingBusy)} onClick={() => handleRejectPending(p.id)}>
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
            index="07"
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
                  <div className="row">
                    {updateInfo?.latest && updateInfo.latest !== updateInfo.current && (
                      <span className="badge badge-unpaid">v{updateInfo.latest} available</span>
                    )}
                    {updateInfo?.latest && updateInfo.latest === updateInfo.current && (
                      <span className="badge badge-paid">up to date</span>
                    )}
                    <Rocket size={18} style={{ color: 'var(--stone)' }} aria-hidden="true" />
                  </div>
                </div>
                {updateInfo?.lastError ? <div className="small" style={{ color: 'var(--danger)', marginBottom: 10 }}>Last check failed: {updateInfo.lastError}</div> : null}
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
                    <div className="small text-muted" style={{ marginTop: 4 }}>
                      Downloading v{updateProgress.version}… {updateProgress.total
                        ? `${(updateProgress.received / 1048576).toFixed(1)} / ${(updateProgress.total / 1048576).toFixed(1)} MB`
                        : `${(updateProgress.received / 1048576).toFixed(1)} MB`}
                    </div>
                  </div>
                ) : null}
                <div className="row">
                  <button className="btn btn-ghost btn-sm" onClick={handleCheckUpdates} disabled={updateBusy === 'check'}>
                    {updateBusy === 'check' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check for updates
                  </button>
                  {updateInfo?.latest && updateInfo.latest !== updateInfo.current && !updateInfo?.ready && (
                    <button className="btn btn-primary btn-sm" onClick={handleDownloadUpdate} disabled={updateBusy === 'download'}>
                      {updateBusy === 'download' ? <Loader2 size={14} className="spin" /> : <Download size={14} />} Download v{updateInfo.latest}
                    </button>
                  )}
                  {updateInfo?.ready && (
                    <button className="btn btn-primary btn-sm" onClick={() => setApplyUpdateOpen(true)} disabled={updateBusy === 'apply'}>
                      {updateBusy === 'apply' ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Restart & install v{updateInfo.downloadedVersion}
                    </button>
                  )}
                </div>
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
        </main>

        <aside className="settings-rail" aria-label="Settings summary">
          <div className="rail-card">
            <span className="rail-eyebrow">At a glance</span>
            <div className="rail-company">{company.name}</div>
            <div className="rail-rule" />
            <dl className="rail-kv">
              <div className="rail-kv-row"><dt>GSTIN</dt><dd>{form.gstin || 'Not set'}</dd></div>
              <div className="rail-kv-row"><dt>State</dt><dd>{activeState?.name || 'Not set'}</dd></div>
              <div className="rail-kv-row"><dt>Next invoice</dt><dd>{nextInvoice}</dd></div>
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
                aria-selected={!darkMode}
                onClick={() => setDarkMode(false)}
                title="Switch to light theme"
              >
                <Sun size={14} /> Light
              </button>
              <button
                type="button"
                aria-selected={darkMode}
                onClick={() => setDarkMode(true)}
                title="Switch to dark theme"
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
