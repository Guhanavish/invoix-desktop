import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  Building2,
  Star,
  BadgeCheck,
  MapPin,
  Percent,
  Calendar,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Tabs from '../components/Tabs';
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
  valid_from: '',
  valid_to: '',
};

const emptyTaxRate = {
  hsn_sac: '',
  name: '',
  rate: 18,
  cgst: 9,
  sgst: 9,
  igst: 18,
  cess: 0,
  effective_from: new Date().toISOString().slice(0, 10),
  effective_to: '',
  autoClosePrevious: true,
};

export default function TaxUnits() {
  const [tab, setTab] = useState('units'); // 'units' | 'rates'
  const [taxUnits, setTaxUnits] = useState([]);
  const [taxRates, setTaxRates] = useState([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState(emptyTaxUnit);
  const [editId, setEditId] = useState(null);
  const [toast, setToast] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [saving, setSaving] = useState(false);

  // Rate Master state
  const [rateDialogOpen, setRateDialogOpen] = useState(false);
  const [rateForm, setRateForm] = useState(emptyTaxRate);
  const [closeTarget, setCloseTarget] = useState(null);
  const [closeEffectiveTo, setCloseEffectiveTo] = useState('');
  const [rateDeleteTarget, setRateDeleteTarget] = useState(null);
  const [savingRate, setSavingRate] = useState(false);

  const companyId = Number(localStorage.getItem('activeCompanyId') || 1);

  const loadUnits = useCallback(async () => {
    try {
      if (window.electronAPI?.listTaxUnits) {
        const list = await window.electronAPI.listTaxUnits(companyId);
        setTaxUnits(list || []);
      }
    } catch (e) {
      console.error('Failed to load tax units:', e);
    }
  }, [companyId]);

  const loadRates = useCallback(async () => {
    try {
      if (window.electronAPI?.listTaxRates) {
        const list = await window.electronAPI.listTaxRates(companyId);
        setTaxRates(list || []);
      }
    } catch (e) {
      console.error('Failed to load tax rates:', e);
    }
  }, [companyId]);

  useEffect(() => {
    loadUnits();
    loadRates();
  }, [loadUnits, loadRates]);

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

  const handleSaveUnit = async (event) => {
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
      loadUnits();
    } catch (err) {
      showToast(err.message || 'Failed to save Tax Unit', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEditUnit = (unit) => {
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
      valid_from: unit.valid_from || '',
      valid_to: unit.valid_to || '',
    });
    setEditId(unit.id);
    setDialogOpen(true);
  };

  const handleMakeDefault = async (unit) => {
    try {
      await window.electronAPI?.updateTaxUnit({ id: unit.id, isDefault: 1, companyId });
      showToast(`${unit.name} is now the default Tax Unit`);
      loadUnits();
    } catch (err) {
      showToast(err.message || 'Failed to update default Tax Unit', 'error');
    }
  };

  const handleDeleteUnit = async () => {
    if (!deleteTarget) return;
    try {
      await window.electronAPI?.deleteTaxUnit(deleteTarget.id);
      showToast('Tax Unit removed');
      setDeleteTarget(null);
      loadUnits();
    } catch (err) {
      showToast(err.message || 'Failed to delete Tax Unit', 'error');
    }
  };

  // --- Rate Master Handlers ---
  const handleRateTotalChange = (valStr) => {
    const val = parseFloat(valStr) || 0;
    const half = Math.round((val / 2) * 100) / 100;
    setRateForm((prev) => ({
      ...prev,
      rate: val,
      cgst: half,
      sgst: half,
      igst: val,
    }));
  };

  const handleSaveRate = async (event) => {
    event.preventDefault();
    if (!rateForm.hsn_sac.trim() || !rateForm.name.trim()) {
      showToast('HSN/SAC classification code and name are required', 'error');
      return;
    }
    if (!rateForm.effective_from) {
      showToast('Effective start date is required', 'error');
      return;
    }

    setSavingRate(true);
    try {
      await window.electronAPI?.createTaxRate({
        ...rateForm,
        companyId,
      });
      showToast(`Rate rule for ${rateForm.hsn_sac.toUpperCase()} created successfully`);
      setRateDialogOpen(false);
      setRateForm(emptyTaxRate);
      loadRates();
    } catch (err) {
      showToast(err.message || 'Failed to save GST rate', 'error');
    } finally {
      setSavingRate(false);
    }
  };

  const handleCloseRate = async (event) => {
    event.preventDefault();
    if (!closeTarget || !closeEffectiveTo) return;

    try {
      await window.electronAPI?.closeTaxRate({
        id: closeTarget.id,
        effectiveTo: closeEffectiveTo,
        companyId,
      });
      showToast(`Period for ${closeTarget.hsn_sac} closed successfully`);
      setCloseTarget(null);
      setCloseEffectiveTo('');
      loadRates();
    } catch (err) {
      showToast(err.message || 'Failed to close period', 'error');
    }
  };

  const handleDeleteRate = async () => {
    if (!rateDeleteTarget) return;
    try {
      await window.electronAPI?.deleteTaxRate(rateDeleteTarget.id, companyId);
      showToast('Tax rate entry removed');
      setRateDeleteTarget(null);
      loadRates();
    } catch (err) {
      showToast(err.message || 'Failed to delete tax rate', 'error');
    }
  };

  // --- Derived Metrics ---
  const registered = taxUnits.filter((unit) => unit.gstin).length;
  const stateCount = new Set(taxUnits.map((unit) => unit.state_code).filter(Boolean)).size;
  const defaultUnit = taxUnits.find((unit) => unit.is_default);

  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const rateMetrics = useMemo(() => {
    const uniqueHsn = new Set(taxRates.map((r) => r.hsn_sac)).size;
    const activeRules = taxRates.filter(
      (r) => r.effective_from <= today && (!r.effective_to || r.effective_to >= today)
    ).length;
    const openEnded = taxRates.filter((r) => !r.effective_to).length;
    const distinctRates = Array.from(new Set(taxRates.map((r) => `${r.rate}%`))).slice(0, 4);

    return {
      uniqueHsn,
      activeRules,
      openEnded,
      distinctRates: distinctRates.length ? distinctRates.join(', ') : 'None yet',
    };
  }, [taxRates, today]);

  return (
    <div className="page">
      <PageHeader
        icon={Building2}
        title="Tax Units & GST Rate Master"
        badge={
          <span className="badge badge-neutral">
            {tab === 'units'
              ? `${taxUnits.length} ${taxUnits.length === 1 ? 'registration' : 'registrations'}`
              : `${taxRates.length} ${taxRates.length === 1 ? 'dated rate' : 'dated rates'}`}
          </span>
        }
        subtitle="Manage business registrations, state GSTINs, and effective-dated HSN/SAC statutory GST rates."
        actions={
          tab === 'units' ? (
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
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setRateForm(emptyTaxRate);
                setRateDialogOpen(true);
              }}
            >
              <Plus size={14} /> Add GST Rate
            </button>
          )
        }
      />

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'units', label: 'Registrations & GSTINs', icon: Building2, count: taxUnits.length },
          { id: 'rates', label: 'GST Rate Master', icon: Percent, count: taxRates.length },
        ]}
      />

      {tab === 'units' && (
        <>
          <FolioStrip
            items={[
              {
                label: 'Registrations',
                value: taxUnits.length,
                meta: 'Tax units on file',
                icon: Building2,
                accent: true,
              },
              {
                label: 'GST registered',
                value: registered,
                meta: taxUnits.length ? `${taxUnits.length - registered} unregistered` : 'No units yet',
                icon: BadgeCheck,
              },
              {
                label: 'States covered',
                value: stateCount,
                meta: 'Place-of-supply codes',
                icon: MapPin,
              },
              {
                label: 'Default unit',
                value: defaultUnit?.name || 'Not set',
                meta: defaultUnit?.gstin || 'Used for new vouchers',
                icon: Star,
              },
            ]}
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
                      <th>Validity Window</th>
                      <th>Address</th>
                      <th className="center">Status</th>
                      <th className="num">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {taxUnits.map((unit) => {
                      const stateObj = INDIAN_STATES.find(
                        (state) => Number(state.code) === Number(unit.state_code)
                      );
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
                          <td>
                            {unit.valid_from || unit.valid_to ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                <span className="small mono">
                                  {unit.valid_from || '—'} → {unit.valid_to || 'Open'}
                                </span>
                                {unit.valid_to && unit.valid_to < today ? (
                                  <span className="badge badge-neutral" style={{ fontSize: '10px' }}>Closed (Historical)</span>
                                ) : unit.valid_from && unit.valid_from > today ? (
                                  <span className="badge badge-info" style={{ fontSize: '10px' }}>Future</span>
                                ) : (
                                  <span className="badge badge-success" style={{ fontSize: '10px' }}>Active</span>
                                )}
                              </div>
                            ) : (
                              <span className="text-muted small">Indefinite</span>
                            )}
                          </td>
                          <td className="small text-muted address-cell">{unit.address || '—'}</td>
                          <td className="center">
                            <span
                              className={`badge ${unit.is_active === 0 ? 'badge-danger' : 'badge-success'}`}
                            >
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
                              onClick={() => handleEditUnit(unit)}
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
        </>
      )}

      {tab === 'rates' && (
        <>
          <FolioStrip
            items={[
              {
                label: 'Classifications',
                value: rateMetrics.uniqueHsn,
                meta: 'Distinct HSN/SAC codes',
                icon: Percent,
                accent: true,
              },
              {
                label: 'Active rules',
                value: rateMetrics.activeRules,
                meta: 'Valid on current date',
                icon: CheckCircle2,
              },
              {
                label: 'Open-ended',
                value: rateMetrics.openEnded,
                meta: 'Current without end date',
                icon: Clock,
              },
              {
                label: 'Rate slabs',
                value: rateMetrics.distinctRates,
                meta: 'Configured tax slabs',
                icon: Calendar,
              },
            ]}
          />

          {taxRates.length === 0 ? (
            <EmptyState
              icon={Percent}
              title="No effective-dated GST rates configured"
              subtitle="Add dated HSN/SAC classifications to ensure automatic rate resolution for current and backdated invoices."
              action={
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setRateForm(emptyTaxRate);
                    setRateDialogOpen(true);
                  }}
                >
                  <Plus size={14} /> Add First GST Rate
                </button>
              }
            />
          ) : (
            <div className="table-card">
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>HSN / SAC</th>
                      <th>Classification Name</th>
                      <th className="num">GST Rate</th>
                      <th>Intra-State Split</th>
                      <th>Inter-State</th>
                      <th>Cess</th>
                      <th>Effective Window</th>
                      <th className="center">Status</th>
                      <th className="num">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {taxRates.map((r) => {
                      const isActive =
                        r.effective_from <= today && (!r.effective_to || r.effective_to >= today);
                      const isFuture = r.effective_from > today;
                      const isOpenEnded = !r.effective_to;

                      return (
                        <tr key={r.id}>
                          <td>
                            <span className="mono strong text-accent">{r.hsn_sac}</span>
                          </td>
                          <td>
                            <span className="strong">{r.name}</span>
                          </td>
                          <td className="num mono strong">{r.rate}%</td>
                          <td className="small mono">
                            CGST {r.cgst}% + SGST {r.sgst}%
                          </td>
                          <td className="small mono">IGST {r.igst}%</td>
                          <td className="small mono">{r.cess > 0 ? `${r.cess}%` : '—'}</td>
                          <td className="small mono">
                            {r.effective_from} →{' '}
                            {isOpenEnded ? (
                              <span className="badge badge-success">Present</span>
                            ) : (
                              r.effective_to
                            )}
                          </td>
                          <td className="center">
                            {isActive && <span className="badge badge-success">Active</span>}
                            {isFuture && <span className="badge badge-info">Future</span>}
                            {!isActive && !isFuture && (
                              <span className="badge badge-neutral">Expired</span>
                            )}
                          </td>
                          <td className="num">
                            {isOpenEnded && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                title="Close this open-ended period"
                                onClick={() => {
                                  setCloseTarget(r);
                                  setCloseEffectiveTo(today);
                                }}
                              >
                                <Clock size={13} /> Close Period
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm text-danger"
                              onClick={() => setRateDeleteTarget(r)}
                              title="Delete Rate Rule"
                              aria-label={`Delete rate ${r.hsn_sac}`}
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
        </>
      )}

      {/* Tax Unit Modal */}
      <Modal
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editId ? 'Edit Tax Unit' : 'New Tax Unit'}
        subtitle="The state code on the GSTIN determines CGST/SGST (intra-state) vs IGST (inter-state)."
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setDialogOpen(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="tax-unit-form"
              className="btn btn-primary"
              disabled={saving}
            >
              {saving ? 'Saving…' : 'Save Tax Unit'}
            </button>
          </>
        }
      >
        <form id="tax-unit-form" onSubmit={handleSaveUnit} className="form-grid">
          <div className="field span-2">
            <label htmlFor="tax-unit-name">Unit Name *</label>
            <input
              id="tax-unit-name"
              type="text"
              className="input"
              required
              placeholder="e.g., Head Office, Factory Unit 2, Mumbai Branch"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="tax-unit-gstin">GSTIN</label>
            <input
              id="tax-unit-gstin"
              type="text"
              className="input mono"
              maxLength={15}
              placeholder="27AAAAA0000A1Z5"
              value={form.gstin}
              onChange={(e) => handleGstinChange(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="tax-unit-pan">PAN</label>
            <input
              id="tax-unit-pan"
              type="text"
              className="input mono"
              maxLength={10}
              placeholder="AAAAA0000A"
              value={form.pan}
              onChange={(e) => setForm({ ...form, pan: e.target.value.toUpperCase() })}
            />
          </div>
          <div className="field span-2">
            <label htmlFor="tax-unit-state">State / Place of Supply *</label>
            <select
              id="tax-unit-state"
              className="select"
              value={form.state_code}
              onChange={(e) => setForm({ ...form, state_code: Number(e.target.value) })}
            >
              {INDIAN_STATES.map((s) => (
                <option key={s.code} value={Number(s.code)}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field span-2">
            <label htmlFor="tax-unit-address">Registered Address</label>
            <textarea
              id="tax-unit-address"
              className="input"
              rows={2}
              placeholder="Plot No, Industrial Area, City, Pincode"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="tax-unit-valid-from">Valid From</label>
            <input
              id="tax-unit-valid-from"
              type="date"
              className="input"
              value={form.valid_from || ''}
              onChange={(e) => setForm({ ...form, valid_from: e.target.value })}
            />
            <span className="small text-muted">Blank = Indefinite / legacy start</span>
          </div>
          <div className="field">
            <label htmlFor="tax-unit-valid-to">Valid To</label>
            <input
              id="tax-unit-valid-to"
              type="date"
              className="input"
              value={form.valid_to || ''}
              onChange={(e) => setForm({ ...form, valid_to: e.target.value })}
            />
            <span className="small text-muted">Blank = Open-ended</span>
          </div>
          <div className="field span-2">
            <p className="small text-muted" style={{ margin: 0, fontStyle: 'italic' }}>
              Note: Validity dates establish internal application validation boundaries for billing and preflight checks. They do not constitute official real-time verification with the statutory GST portal.
            </p>
          </div>
        </form>
      </Modal>

      {/* Tax Rate Modal */}
      <Modal
        open={rateDialogOpen}
        onClose={() => setRateDialogOpen(false)}
        title="New Effective-Dated GST Rate"
        subtitle="Specify dated statutory tax rates by HSN/SAC classification for accurate backdated billing."
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setRateDialogOpen(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="tax-rate-form"
              className="btn btn-primary"
              disabled={savingRate}
            >
              {savingRate ? 'Saving…' : 'Save Rate Rule'}
            </button>
          </>
        }
      >
        <form id="tax-rate-form" onSubmit={handleSaveRate} className="form-grid">
          <div className="field">
            <label htmlFor="rate-hsn">HSN / SAC Code *</label>
            <input
              id="rate-hsn"
              type="text"
              className="input mono"
              required
              placeholder="e.g., 1001 or 998311"
              value={rateForm.hsn_sac}
              onChange={(e) =>
                setRateForm({
                  ...rateForm,
                  hsn_sac: e.target.value.toUpperCase().trim(),
                  code: e.target.value.toUpperCase().trim(),
                })
              }
            />
          </div>
          <div className="field">
            <label htmlFor="rate-name">Classification Name *</label>
            <input
              id="rate-name"
              type="text"
              className="input"
              required
              placeholder="e.g., Wheat and Meslin, Consulting"
              value={rateForm.name}
              onChange={(e) => setRateForm({ ...rateForm, name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="rate-total">Total GST Rate (%) *</label>
            <input
              id="rate-total"
              type="number"
              step="0.01"
              min="0"
              max="100"
              className="input mono"
              required
              value={rateForm.rate}
              onChange={(e) => handleRateTotalChange(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="rate-cess">Cess (%)</label>
            <input
              id="rate-cess"
              type="number"
              step="0.01"
              min="0"
              max="100"
              className="input mono"
              value={rateForm.cess}
              onChange={(e) =>
                setRateForm({ ...rateForm, cess: parseFloat(e.target.value) || 0 })
              }
            />
          </div>
          <div className="field">
            <label htmlFor="rate-cgst">CGST Rate (%)</label>
            <input
              id="rate-cgst"
              type="number"
              step="0.01"
              min="0"
              max="100"
              className="input mono"
              value={rateForm.cgst}
              onChange={(e) =>
                setRateForm({ ...rateForm, cgst: parseFloat(e.target.value) || 0 })
              }
            />
          </div>
          <div className="field">
            <label htmlFor="rate-sgst">SGST Rate (%)</label>
            <input
              id="rate-sgst"
              type="number"
              step="0.01"
              min="0"
              max="100"
              className="input mono"
              value={rateForm.sgst}
              onChange={(e) =>
                setRateForm({ ...rateForm, sgst: parseFloat(e.target.value) || 0 })
              }
            />
          </div>
          <div className="field span-2">
            <label htmlFor="rate-igst">IGST Rate (%) (Inter-State Alternative)</label>
            <input
              id="rate-igst"
              type="number"
              step="0.01"
              min="0"
              max="100"
              className="input mono"
              value={rateForm.igst}
              onChange={(e) =>
                setRateForm({ ...rateForm, igst: parseFloat(e.target.value) || 0 })
              }
            />
          </div>
          <div className="field">
            <label htmlFor="rate-from">Effective From *</label>
            <input
              id="rate-from"
              type="date"
              className="input mono"
              required
              value={rateForm.effective_from}
              onChange={(e) => setRateForm({ ...rateForm, effective_from: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="rate-to">Effective To (Leave blank for indefinite)</label>
            <input
              id="rate-to"
              type="date"
              className="input mono"
              value={rateForm.effective_to}
              onChange={(e) => setRateForm({ ...rateForm, effective_to: e.target.value })}
            />
          </div>
          <div className="field span-2" style={{ marginTop: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={rateForm.autoClosePrevious}
                onChange={(e) =>
                  setRateForm({ ...rateForm, autoClosePrevious: e.target.checked })
                }
              />
              <span>
                Automatically close any active open-ended window on the day before this effective date
              </span>
            </label>
          </div>
        </form>
      </Modal>

      {/* Close Period Modal */}
      <Modal
        open={Boolean(closeTarget)}
        onClose={() => setCloseTarget(null)}
        title="Close Effective Rate Period"
        subtitle={`Set an ending date for the open-ended rate rule on ${closeTarget?.hsn_sac} (${closeTarget?.name}).`}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setCloseTarget(null)}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="close-rate-form"
              className="btn btn-primary"
            >
              Close Period
            </button>
          </>
        }
      >
        <form id="close-rate-form" onSubmit={handleCloseRate} className="form-grid">
          <div className="field span-2">
            <label htmlFor="close-date">Effective Until (Inclusive End Date) *</label>
            <input
              id="close-date"
              type="date"
              className="input mono"
              required
              min={closeTarget?.effective_from}
              value={closeEffectiveTo}
              onChange={(e) => setCloseEffectiveTo(e.target.value)}
            />
            <p className="text-muted small" style={{ marginTop: 6 }}>
              Invoices dated on or before this date will continue to use {closeTarget?.rate}%. Later invoices will fall back to other rules or product defaults.
            </p>
          </div>
        </form>
      </Modal>

      {/* Delete Unit Dialog */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove Tax Unit?"
        description={`Are you sure you want to delete ${deleteTarget?.name}? Existing invoices that reference this tax unit will not be altered.`}
        confirmText="Remove Unit"
        danger
        onConfirm={handleDeleteUnit}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Delete Rate Dialog */}
      <ConfirmDialog
        open={Boolean(rateDeleteTarget)}
        title="Remove GST Rate Rule?"
        description={`Are you sure you want to delete the rate rule for ${rateDeleteTarget?.hsn_sac} (${rateDeleteTarget?.name})? Historical invoices will NOT change because they snapshot their component rates at creation time.`}
        confirmText="Remove Rate Rule"
        danger
        onConfirm={handleDeleteRate}
        onCancel={() => setRateDeleteTarget(null)}
      />

      {toast && <Toast message={toast.message} type={toast.severity} onClose={() => setToast(null)} />}
    </div>
  );
}
