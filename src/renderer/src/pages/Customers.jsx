import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Pencil, Trash2, Search, Upload, Download, Users, BadgeCheck, MapPin, Mail, RotateCw } from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import Toast from '../components/Toast';
import { GSTIN_REGEX } from '../lib/invoicePreflight';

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

const emptyCustomer = { name: '', gstin: '', address: '', city: '', state_code: 0, state: '', pincode: '', phone: '', email: '' };
const TOAST_MS = 4000;

function validateGstin(gstin, stateCode) {
  const clean = String(gstin || '').trim().toUpperCase();
  if (!clean) return { error: '', warning: '' };
  if (!GSTIN_REGEX.test(clean)) {
    return { error: 'Invalid GSTIN — use 15 characters, e.g. 27AAAAA0000A1Z5.', warning: '' };
  }
  const gstState = Number(clean.slice(0, 2));
  const chosen = Number(stateCode) || 0;
  if (chosen && gstState !== chosen) {
    const gstName = states.find((s) => s.code === gstState)?.name || `code ${gstState}`;
    const chosenName = states.find((s) => s.code === chosen)?.name || `code ${chosen}`;
    return { error: '', warning: `GSTIN belongs to ${gstName} (${gstState}) but the selected state is ${chosenName} (${chosen}).` };
  }
  return { error: '', warning: '' };
}

/** Debounce a fast-changing value (search input) so the register loads once per pause. */
function useDebouncedValue(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export default function Customers() {
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState(emptyCustomer);
  const [editId, setEditId] = useState(null);
  const [toast, setToast] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [showDiscard, setShowDiscard] = useState(false);
  const [gstinError, setGstinError] = useState('');
  const [gstinWarning, setGstinWarning] = useState('');
  const [highlightId, setHighlightId] = useState(null);
  const requestSeq = useRef(0);
  const toastTimer = useRef(null);
  const baselineRef = useRef(JSON.stringify(emptyCustomer));
  const deepLinkHandled = useRef(null);
  const [searchParams] = useSearchParams();
  const deepLinkId = searchParams.get('id');

  const isDirty = dialogOpen && JSON.stringify(form) !== baselineRef.current;

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setLoadError('');
    try {
      const list = await window.electronAPI?.getCustomers(debouncedSearch || null);
      if (seq !== requestSeq.current) return;
      setCustomers(Array.isArray(list) ? list : []);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setCustomers([]);
      setLoadError(err?.message || 'Could not load customers.');
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [debouncedSearch]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const showToast = (message, severity = 'success') => {
    setToast({ message, severity });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  };

  const openCreate = () => {
    setForm(emptyCustomer);
    baselineRef.current = JSON.stringify(emptyCustomer);
    setEditId(null);
    setGstinError('');
    setGstinWarning('');
    setShowDiscard(false);
    setDialogOpen(true);
  };

  const handleEdit = useCallback((customer) => {
    setForm(customer);
    baselineRef.current = JSON.stringify(customer);
    setEditId(customer.id);
    setGstinError('');
    setGstinWarning(validateGstin(customer.gstin, customer.state_code).warning);
    setShowDiscard(false);
    setDialogOpen(true);
  }, []);

  // Deep link from the command palette: /customers?id=42 opens that record.
  useEffect(() => {
    if (!deepLinkId || deepLinkHandled.current === deepLinkId || loading || loadError || debouncedSearch) return;
    const target = customers.find((customer) => String(customer.id) === String(deepLinkId));
    deepLinkHandled.current = deepLinkId;
    if (target) {
      setHighlightId(target.id);
      handleEdit(target);
    } else {
      showToast(`Customer #${deepLinkId} was not found.`, 'error');
    }
  }, [deepLinkId, customers, loading, loadError, debouncedSearch, handleEdit]);

  const requestClose = () => {
    if (isDirty) {
      setShowDiscard(true);
      return;
    }
    setDialogOpen(false);
  };

  const discardAndClose = () => {
    setShowDiscard(false);
    setForm(emptyCustomer);
    setEditId(null);
    setDialogOpen(false);
  };

  const handleGstinChange = (value) => {
    const clean = String(value || '').toUpperCase();
    setForm((prev) => ({ ...prev, gstin: clean }));
    if (gstinError) setGstinError('');
    if (gstinWarning) setGstinWarning('');
  };

  const handleGstinBlur = () => {
    const result = validateGstin(form.gstin, form.state_code);
    setGstinError(result.error);
    setGstinWarning(result.warning);
  };

  const handleSave = async (event) => {
    event?.preventDefault();
    const gstinCheck = validateGstin(form.gstin, form.state_code);
    if (gstinCheck.error) {
      setGstinError(gstinCheck.error);
      showToast(gstinCheck.error, 'error');
      return;
    }
    setSaving(true);
    try {
      const data = { ...form, gstin: String(form.gstin || '').trim().toUpperCase() };
      const stateInfo = states.find((s) => s.code === Number(data.state_code));
      data.state = stateInfo?.name || '';
      if (editId) {
        await window.electronAPI?.updateCustomer(editId, data);
        showToast('Customer updated.');
      } else {
        await window.electronAPI?.createCustomer(data);
        showToast('Customer created.');
      }
      baselineRef.current = JSON.stringify(form);
      setShowDiscard(false);
      setDialogOpen(false);
      setForm(emptyCustomer);
      setEditId(null);
      load();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await window.electronAPI?.deleteCustomer(deleteTarget.id);
      showToast(`Customer “${deleteTarget.name}” deleted.`);
      setDeleteTarget(null);
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleImport = async () => {
    if (importing) return;
    setImporting(true);
    try {
      const result = await window.electronAPI?.importCustomers();
      if (result?.canceled) { showToast('Import cancelled.', 'info'); return; }
      if (!result) return;
      if (result.success) {
        showToast(`${result.imported} customers imported`);
        load();
      } else {
        showToast(result.error || 'Import failed.', 'error');
      }
    } catch (err) {
      showToast(err?.message || 'Import failed.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const result = await window.electronAPI?.exportCustomers();
      if (result?.canceled) { showToast('Export cancelled.', 'info'); return; }
      if (!result) return;
      if (result.success) showToast(`${result.count} customers exported`);
      else showToast(result.error || 'Export failed.', 'error');
    } catch (err) {
      showToast(err?.message || 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const withGstin = customers.filter((customer) => customer.gstin).length;
  const cities = new Set(customers.map((customer) => customer.city).filter(Boolean)).size;
  const reachable = customers.filter((customer) => customer.email || customer.phone).length;
  const scopedMeta = (text) => (search ? `Filtered · ${text}` : text);

  return (
    <div className="page register-page">
      <PageHeader
        icon={Users}
        title="Customers"
        actions={
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleImport} disabled={importing}>
              <Upload size={14} /> {importing ? 'Importing…' : 'Import'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleExport} disabled={exporting}>
              <Download size={14} /> {exporting ? 'Exporting…' : 'Export'}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
              <Plus size={14} /> Add Customer
            </button>
          </>
        }
      />

      <section className="card register-panel" aria-labelledby="customers-register-title">
        <h2 className="register-title" id="customers-register-title">Customer directory</h2>
        <div className="toolbar">
          <div className="search-wrap">
            <Search size={15} />
            <input
              className="input"
              placeholder="Search customers..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search customers"
            />
          </div>
          <span className="toolbar-meta">{customers.length} {customers.length === 1 ? 'customer' : 'customers'}</span>
        </div>

        {loading ? (
          <p className="register-empty" role="status">Loading customers…</p>
        ) : loadError ? (
          <div className="register-empty" role="alert">
            <p style={{ margin: 0 }}>{loadError}</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={load} style={{ marginTop: 8 }}>
              <RotateCw size={13} /> Retry
            </button>
          </div>
        ) : customers.length === 0 ? (
          <p className="register-empty">No customers found{search ? ' for this search' : ''}.</p>
        ) : (
          <ul className="directory-rows">
            {customers.map(customer => (
              <li
                className="directory-row"
                key={customer.id}
                style={highlightId === customer.id ? { boxShadow: 'inset 0 0 0 2px var(--accent)' } : undefined}
              >
                <div className="directory-identity">
                  <strong>{customer.name}</strong>
                  <div className="directory-details"><span>{[customer.city, customer.state].filter(Boolean).join(', ') || 'No billing location'}</span>
                  {customer.phone && <span>{customer.phone}</span>}
                  {customer.gstin && <span className="mono">{customer.gstin}</span>}</div>
                </div>

                <div className="directory-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => handleEdit(customer)}
                        aria-label={`Edit ${customer.name}`}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm text-danger"
                        onClick={() => setDeleteTarget(customer)}
                        aria-label={`Delete ${customer.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <FolioStrip
        items={[
          {
            label: search ? 'Parties (filtered)' : 'Parties',
            value: customers.length,
            meta: scopedMeta('On the customer master'),
            icon: Users,
            accent: true,
          },
          {
            label: search ? 'GST registered (filtered)' : 'GST registered',
            value: withGstin,
            meta: scopedMeta(customers.length ? `${Math.round((withGstin / customers.length) * 100)}% carry a GSTIN` : 'No parties yet'),
            icon: BadgeCheck,
          },
          {
            label: search ? 'Cities (filtered)' : 'Cities',
            value: cities,
            meta: scopedMeta('Distinct billing towns'),
            icon: MapPin,
          },
          {
            label: search ? 'Reachable (filtered)' : 'Reachable',
            value: reachable,
            meta: scopedMeta('With an email or phone'),
            icon: Mail,
          },
        ]}
      />

      <Modal
        open={dialogOpen}
        onClose={requestClose}
        beforeClose={() => {
          if (isDirty) {
            setShowDiscard(true);
            return false;
          }
          return true;
        }}
        title={editId ? 'Edit Customer' : 'Add Customer'}
        subtitle="GSTIN and state determine the place-of-supply treatment on invoices."
        size="modal-lg"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={requestClose}>
              Cancel
            </button>
            <button type="submit" form="customer-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : editId ? 'Update Customer' : 'Save Customer'}
            </button>
          </>
        }
      >
        {showDiscard && (
          <div
            role="alertdialog"
            aria-label="Discard unsaved customer details?"
            style={{ border: '1px solid var(--accent)', background: 'var(--accent-soft)', color: 'var(--warn-ink)', borderRadius: 8, padding: 12, marginBottom: 12 }}
          >
            <p className="small" style={{ margin: 0 }}>Discard the details you typed?</p>
            <div className="row" style={{ gap: 8, marginTop: 8 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowDiscard(false)}>Keep editing</button>
              <button type="button" className="btn btn-danger btn-sm" onClick={discardAndClose}>Discard details</button>
            </div>
          </div>
        )}
        <form id="customer-form" onSubmit={handleSave} className="form-grid">
          <div className="field">
            <label htmlFor="customer-name">Name *</label>
            <input
              id="customer-name"
              className="input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="customer-gstin">GSTIN</label>
            <input
              id="customer-gstin"
              className="input mono"
              value={form.gstin}
              maxLength={15}
              onChange={(e) => handleGstinChange(e.target.value)}
              onBlur={handleGstinBlur}
              aria-invalid={Boolean(gstinError)}
              aria-describedby={gstinError || gstinWarning ? 'customer-gstin-note' : undefined}
              placeholder="27AABCS1429B1Z1"
            />
            {gstinError ? (
              <span className="field-error" id="customer-gstin-note" role="alert">{gstinError}</span>
            ) : gstinWarning ? (
              <span className="field-hint" id="customer-gstin-note" style={{ color: 'var(--warn-ink)' }}>{gstinWarning}</span>
            ) : null}
          </div>
          <div className="field span-2">
            <label htmlFor="customer-address">Address</label>
            <textarea
              id="customer-address"
              className="textarea"
              rows={2}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="customer-city">City</label>
            <input
              id="customer-city"
              className="input"
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="customer-state">State</label>
            <select
              id="customer-state"
              className="select"
              value={form.state_code}
              onChange={(e) => {
                const next = { ...form, state_code: e.target.value };
                setForm(next);
                setGstinWarning(validateGstin(next.gstin, next.state_code).warning);
              }}
            >
              <option value={0}>Select State</option>
              {states.map((state) => (
                <option key={state.code} value={state.code}>{state.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="customer-pincode">Pincode</label>
            <input
              id="customer-pincode"
              className="input mono"
              value={form.pincode}
              onChange={(e) => setForm({ ...form, pincode: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="customer-phone">Phone</label>
            <input
              id="customer-phone"
              className="input"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div className="field span-2">
            <label htmlFor="customer-email">Email</label>
            <input
              id="customer-email"
              type="email"
              className="input"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete customer?"
        message={
          deleteTarget
            ? `This permanently removes “${deleteTarget.name}” from the customer master. Existing invoices keep their historical snapshot.`
            : ''
        }
        confirmLabel="Delete Customer"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <Toast
        message={toast?.message}
        type={toast?.severity || 'success'}
      />
    </div>
  );
}
