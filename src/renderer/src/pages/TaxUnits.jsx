import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Pencil, Trash2, Building2, Star } from 'lucide-react';
import PageHeader from '../components/PageHeader';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import Toast from '../components/Toast';
import EmptyState from '../components/EmptyState';

const INDIAN_STATES = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '28', name: 'Andhra Pradesh' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh (New)' },
  { code: '38', name: 'Ladakh' },
  { code: '97', name: 'Other Territory' },
];

const emptyTaxUnit = {
  name: '',
  gstin: '',
  pan: '',
  state_code: 27,
  address: '',
  is_default: 0,
  portal_base_url: '',
  portal_auth_mode: '',
  portal_app_key: '',
  portal_sandbox: 1,
};

export default function TaxUnits() {
  const [taxUnits, setTaxUnits] = useState([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState(emptyTaxUnit);
  const [editId, setEditId] = useState(null);
  const [toast, setToast] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [saving, setSaving] = useState(false);

  const companyId = Number(localStorage.getItem('activeCompanyId') || 1);

  const load = useCallback(async () => {
    try {
      if (window.electronAPI?.listTaxUnits) {
        const list = await window.electronAPI.listTaxUnits(companyId);
        setTaxUnits(list || []);
      }
    } catch (e) {
      console.error('Failed to load tax units:', e);
    }
  }, [companyId]);

  useEffect(() => {
    load();
  }, [load]);

  const showToast = (message, severity = 'success') => {
    setToast({ message, severity });
    setTimeout(() => setToast(null), 4000);
  };

  const handleGstinChange = (gstinVal) => {
    const clean = gstinVal.toUpperCase().trim();
    let pan = form.pan;
    let stateCode = form.state_code;

    if (clean.length >= 2) {
      const code = clean.slice(0, 2);
      if (INDIAN_STATES.some((state) => state.code === code)) {
        stateCode = Number(code);
      }
    }
    if (clean.length >= 12) {
      pan = clean.slice(2, 12);
    }
    setForm((prev) => ({ ...prev, gstin: clean, pan, state_code: stateCode }));
  };

  const handleSave = async (event) => {
    event.preventDefault();
    if (!form.name.trim()) {
      showToast('Name is required', 'error');
      return;
    }

    setSaving(true);
    try {
      if (editId) {
        await window.electronAPI?.updateTaxUnit({ id: editId, ...form, companyId });
        showToast('Tax Unit updated successfully');
      } else {
        await window.electronAPI?.createTaxUnit({ ...form, companyId });
        showToast('Tax Unit created successfully');
      }
      setDialogOpen(false);
      setForm(emptyTaxUnit);
      setEditId(null);
      load();
    } catch (err) {
      showToast(err.message || 'Failed to save Tax Unit', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (unit) => {
    setForm({
      name: unit.name,
      gstin: unit.gstin || '',
      pan: unit.pan || '',
      state_code: unit.state_code || 27,
      address: unit.address || '',
      is_default: unit.is_default || 0,
      portal_base_url: unit.portal_base_url || '',
      portal_auth_mode: unit.portal_auth_mode || '',
      portal_app_key: unit.portal_app_key || '',
      portal_sandbox: unit.portal_sandbox ?? 1,
    });
    setEditId(unit.id);
    setDialogOpen(true);
  };

  const handleMakeDefault = async (unit) => {
    try {
      await window.electronAPI?.updateTaxUnit({ id: unit.id, isDefault: 1, companyId });
      showToast(`${unit.name} is now the default Tax Unit`);
      load();
    } catch (err) {
      showToast(err.message || 'Failed to update default Tax Unit', 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await window.electronAPI?.deleteTaxUnit(deleteTarget.id);
      showToast('Tax Unit removed');
      setDeleteTarget(null);
      load();
    } catch (err) {
      showToast(err.message || 'Failed to delete Tax Unit', 'error');
    }
  };

  return (
    <div className="page">
      <PageHeader
        icon={Building2}
        title="Tax Units & Multi-GSTIN"
        badge={<span className="badge badge-neutral">{taxUnits.length} {taxUnits.length === 1 ? 'registration' : 'registrations'}</span>}
        subtitle="Manage distinct business registrations, branch state GSTINs, and place-of-supply tax invariants."
        actions={
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setForm(emptyTaxUnit);
              setEditId(null);
              setDialogOpen(true);
            }}
          >
            <Plus size={14} /> Add Tax Unit
          </button>
        }
      />

      {taxUnits.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No Tax Units defined for this company"
          subtitle="Add your branch or primary GSTIN to enable CGST/SGST vs IGST tax splitting."
        />
      ) : (
        <div className="table-card">
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Unit Name</th>
                  <th>GSTIN</th>
                  <th>State</th>
                  <th>PAN</th>
                  <th>Address</th>
                  <th className="center">Status</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {taxUnits.map((unit) => {
                  const stateObj = INDIAN_STATES.find((state) => Number(state.code) === Number(unit.state_code));
                  return (
                    <tr key={unit.id}>
                      <td>
                        <div className="row">
                          <Building2 size={15} className="text-accent" />
                          <span className="strong">{unit.name}</span>
                          {Boolean(unit.is_default) && (
                            <span className="badge badge-info">
                              <Star size={10} fill="currentColor" /> Default
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="mono">
                        {unit.gstin || <span className="text-muted">Unregistered</span>}
                      </td>
                      <td>
                        {unit.state_code ? (
                          <span className="badge badge-neutral">
                            {String(unit.state_code).padStart(2, '0')} — {stateObj?.name || 'Unknown'}
                          </span>
                        ) : (
                          <span className="text-muted">Not set</span>
                        )}
                      </td>
                      <td className="mono">{unit.pan || '—'}</td>
                      <td className="small text-muted address-cell">{unit.address || '—'}</td>
                      <td className="center">
                        <span className={`badge ${unit.is_active === 0 ? 'badge-danger' : 'badge-success'}`}>
                          {unit.is_active === 0 ? 'Inactive' : 'Active'}
                        </span>
                      </td>
                      <td className="num">
                        {!unit.is_default && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            title="Set as Default Tax Unit"
                            onClick={() => handleMakeDefault(unit)}
                          >
                            Set Default
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => handleEdit(unit)}
                          title="Edit Tax Unit"
                          aria-label={`Edit ${unit.name}`}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm text-danger"
                          onClick={() => setDeleteTarget(unit)}
                          title="Delete Tax Unit"
                          aria-label={`Delete ${unit.name}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editId ? 'Edit Tax Unit' : 'New Tax Unit'}
        subtitle="The state code on the GSTIN determines CGST/SGST (intra-state) vs IGST (inter-state)."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDialogOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="tax-unit-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save Tax Unit'}
            </button>
          </>
        }
      >
        <form id="tax-unit-form" onSubmit={handleSave} className="form-grid">
          <div className="field span-2">
            <label htmlFor="tax-unit-name">Unit Name *</label>
            <input
              id="tax-unit-name"
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="input"
              placeholder="Head Office Mumbai, Bengaluru Branch"
            />
          </div>

          <div className="field">
            <label htmlFor="tax-unit-gstin">GSTIN (15 characters)</label>
            <input
              id="tax-unit-gstin"
              type="text"
              maxLength={15}
              value={form.gstin}
              onChange={(e) => handleGstinChange(e.target.value)}
              placeholder="27ABCDE1234F1Z5"
              className="input mono"
            />
          </div>
          <div className="field">
            <label htmlFor="tax-unit-pan">PAN (10 characters)</label>
            <input
              id="tax-unit-pan"
              type="text"
              maxLength={10}
              value={form.pan}
              onChange={(e) => setForm({ ...form, pan: e.target.value.toUpperCase() })}
              placeholder="ABCDE1234F"
              className="input mono"
            />
          </div>

          <div className="field span-2">
            <label htmlFor="tax-unit-state">State Code &amp; Name *</label>
            <select
              id="tax-unit-state"
              value={String(form.state_code).padStart(2, '0')}
              onChange={(e) => setForm({ ...form, state_code: Number(e.target.value) })}
              className="select"
            >
              {INDIAN_STATES.map((state) => (
                <option key={state.code} value={state.code}>
                  {state.code} - {state.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field span-2">
            <label htmlFor="tax-unit-address">Address</label>
            <textarea
              id="tax-unit-address"
              rows={2}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="textarea"
            />
          </div>

          <div className="field span-2">
            <label className="check-row" htmlFor="tu_is_default">
              <input
                type="checkbox"
                id="tu_is_default"
                checked={Boolean(form.is_default)}
                onChange={(e) => setForm({ ...form, is_default: e.target.checked ? 1 : 0 })}
              />
              <span>Set as default Tax Unit for outward sales invoices</span>
            </label>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Tax Unit?"
        message={
          deleteTarget
            ? `Remove “${deleteTarget.name}”? Past invoices mapped to this unit retain their historical tax split.`
            : ''
        }
        confirmLabel="Delete Tax Unit"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <Toast message={toast?.message} type={toast?.severity === 'error' ? 'error' : 'success'} />
    </div>
  );
}
