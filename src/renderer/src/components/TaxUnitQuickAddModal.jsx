import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X, ChevronDown, ChevronUp, AlertTriangle, Check, Loader2, Building2 } from 'lucide-react';
import { GSTIN_REGEX } from '../lib/invoicePreflight';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

const INDIAN_STATES = [
  { code: '01', name: 'Jammu and Kashmir' }, { code: '02', name: 'Himachal Pradesh' }, { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' }, { code: '05', name: 'Uttarakhand' }, { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' }, { code: '08', name: 'Rajasthan' }, { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' }, { code: '11', name: 'Sikkim' }, { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' }, { code: '14', name: 'Manipur' }, { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' }, { code: '17', name: 'Meghalaya' }, { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' }, { code: '20', name: 'Jharkhand' }, { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' }, { code: '23', name: 'Madhya Pradesh' }, { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' }, { code: '27', name: 'Maharashtra' },
  { code: '28', name: 'Andhra Pradesh' }, { code: '29', name: 'Karnataka' }, { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' }, { code: '32', name: 'Kerala' }, { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' }, { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' }, { code: '37', name: 'Andhra Pradesh (New)' }, { code: '38', name: 'Ladakh' },
];

const INITIAL_FORM = {
  name: '',
  gstin: '',
  state_code: '',
  address: '',
  pan: '',
  pincode: '',
};

export default function TaxUnitQuickAddModal({
  isOpen,
  companyId = 1,
  initialName = '',
  existingUnits = [],
  onSave,
  onSelectExisting,
  onClose,
  onFormStateChange,
  restoredFormData = null,
  restoredExpanded = false,
}) {
  const [formData, setFormData] = useState(INITIAL_FORM);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [showConfirmDiscard, setShowConfirmDiscard] = useState(false);
  const [gstinError, setGstinError] = useState('');
  const [gstinWarning, setGstinWarning] = useState('');
  const isDirtyRef = useRef(false);
  const panelRef = useRef(null);
  const confirmRef = useRef(null);

  useEffect(() => {
    if (!isOpen) {
      setShowConfirmDiscard(false);
      setErrorMessage('');
      return;
    }

    if (restoredFormData) {
      setFormData({ ...INITIAL_FORM, ...restoredFormData });
      setIsExpanded(Boolean(restoredExpanded));
      isDirtyRef.current = true;
    } else {
      setFormData({
        ...INITIAL_FORM,
        name: initialName || '',
      });
      setIsExpanded(false);
      isDirtyRef.current = Boolean(initialName);
    }
  }, [isOpen, initialName, restoredFormData, restoredExpanded]);

  const handleChange = (field, value) => {
    isDirtyRef.current = true;
    if (field === 'gstin') {
      setGstinError('');
      setGstinWarning('');
    }
    setFormData((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'gstin') {
        const clean = String(value || '').toUpperCase();
        next.gstin = clean;
        if (clean.length >= 2 && !next.state_code) {
          const sc = clean.slice(0, 2);
          if (INDIAN_STATES.some((s) => s.code === sc)) {
            next.state_code = sc;
          }
        }
        if (clean.length >= 12 && !next.pan) {
          next.pan = clean.slice(2, 12);
        }
      }
      if (onFormStateChange) {
        onFormStateChange({ formData: next, isExpanded });
      }
      return next;
    });
  };

  const toggleExpand = () => {
    setIsExpanded((prev) => {
      const next = !prev;
      if (onFormStateChange) onFormStateChange({ formData, isExpanded: next });
      return next;
    });
  };

  const potentialDuplicate = useMemo(() => {
    const cleanGstin = (formData.gstin || '').trim().toUpperCase();
    const cleanName = (formData.name || '').trim().toLowerCase();

    if (cleanGstin && cleanGstin.length >= 10) {
      const match = existingUnits.find((u) => (u.gstin || '').trim().toUpperCase() === cleanGstin);
      if (match) return { type: 'gstin', unit: match };
    }
    if (cleanName && cleanName.length >= 2) {
      const match = existingUnits.find((u) => (u.name || '').trim().toLowerCase() === cleanName);
      if (match) return { type: 'name', unit: match };
    }
    return null;
  }, [formData.name, formData.gstin, existingUnits]);

  const handleRequestClose = () => {
    if (isSubmitting) return;
    if (isDirtyRef.current) {
      setShowConfirmDiscard(true);
    } else {
      if (onFormStateChange) onFormStateChange(null);
      onClose();
    }
  };

  const confirmDiscard = () => {
    setShowConfirmDiscard(false);
    isDirtyRef.current = false;
    if (onFormStateChange) onFormStateChange(null);
    onClose();
  };

  const validateGstinField = () => {
    const clean = String(formData.gstin || '').trim().toUpperCase();
    if (!clean) {
      setGstinError('');
      setGstinWarning('');
      return true;
    }
    if (!GSTIN_REGEX.test(clean)) {
      setGstinError('Invalid GSTIN — use 15 characters, e.g. 27AAAAA0000A1Z5.');
      setGstinWarning('');
      return false;
    }
    const gstState = clean.slice(0, 2);
    const chosen = String(formData.state_code || '');
    if (chosen && Number(gstState) !== Number(chosen)) {
      const gstName = INDIAN_STATES.find((s) => Number(s.code) === Number(gstState))?.name || `code ${gstState}`;
      const chosenName = INDIAN_STATES.find((s) => Number(s.code) === Number(chosen))?.name || `code ${chosen}`;
      setGstinError('');
      setGstinWarning(`GSTIN belongs to ${gstName} (${gstState}) but the selected state is ${chosenName} (${chosen}).`);
    } else {
      setGstinError('');
      setGstinWarning('');
    }
    return true;
  };

  // Keyboard/focus contract for the dialog and its nested discard confirmation.
  useEffect(() => {
    if (!isOpen) return undefined;
    const lastFocus = document.activeElement;
    const timer = window.setTimeout(() => {
      // The name field autofocuses itself; only the nested confirmation needs
      // an explicit focus move so Tab cannot reach the form behind it.
      if (showConfirmDiscard) confirmRef.current?.querySelector('button')?.focus();
    }, 0);

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        if (showConfirmDiscard) setShowConfirmDiscard(false);
        else handleRequestClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const scope = showConfirmDiscard ? confirmRef.current : panelRef.current;
      if (!scope) return;
      const nodes = Array.from(scope.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    };
  }, [isOpen, showConfirmDiscard]);

  const handleSubmit = async (e) => {
    e?.preventDefault();
    const cleanName = (formData.name || '').trim();
    if (!cleanName) {
      setErrorMessage('Branch / Unit name is required.');
      return;
    }
    if (!validateGstinField()) {
      setErrorMessage('Fix the GSTIN before saving.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');
    try {
      const payload = {
        companyId,
        name: cleanName,
        gstin: (formData.gstin || '').trim().toUpperCase(),
        state_code: formData.state_code || '',
        address: (formData.address || '').trim(),
        pan: (formData.pan || '').trim().toUpperCase(),
        pincode: (formData.pincode || '').trim(),
      };

      const result = await onSave(payload);
      isDirtyRef.current = false;
      if (onFormStateChange) onFormStateChange(null);
      onClose(result);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to create tax unit.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: 16,
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleRequestClose();
      }}
    >
      <div
        className="card"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tax-unit-quick-add-title"
        tabIndex={-1}
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: 500,
          background: 'var(--paper)',
          borderRadius: 'var(--radius-md, 8px)',
          border: '1px solid var(--line-strong)',
          boxShadow: '0 8px 30px rgba(0, 0, 0, 0.15)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '90vh',
        }}
      >
        <div
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid var(--line)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'var(--paper-2)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Building2 size={18} color="var(--accent)" />
            <h3 id="tax-unit-quick-add-title" style={{ margin: 0, fontSize: 16, fontWeight: 600, color: 'var(--ink)' }}>
              Add Branch / Tax Unit
            </h3>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ padding: 4 }}
            onClick={handleRequestClose}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '16px 18px', overflowY: 'auto' }}>
          {errorMessage && (
            <div
              style={{
                padding: '8px 12px',
                marginBottom: 12,
                borderRadius: 'var(--radius-sm, 4px)',
                background: 'var(--danger-soft)',
                color: 'var(--danger)',
                fontSize: 13,
                border: '1px solid var(--danger)',
              }}
            >
              {errorMessage}
            </div>
          )}

          {potentialDuplicate && (
            <div
              style={{
                padding: '10px 12px',
                marginBottom: 14,
                borderRadius: 'var(--radius-sm, 4px)',
                background: 'var(--accent-soft)',
                color: 'var(--warn-ink)',
                fontSize: 13,
                border: '1px solid var(--accent)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                <AlertTriangle size={15} color="var(--warn-ink)" />
                <span>Existing tax unit detected</span>
              </div>
              <div>
                A tax unit with {potentialDuplicate.type === 'gstin' ? 'GSTIN ' + formData.gstin : 'name ' + potentialDuplicate.unit.name} already exists.
              </div>
              <div style={{ marginTop: 2 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ fontSize: 12, padding: '4px 8px' }}
                  onClick={() => {
                    if (onSelectExisting) {
                      onSelectExisting(potentialDuplicate.unit);
                      if (onFormStateChange) onFormStateChange(null);
                      onClose();
                    }
                  }}
                >
                  <Check size={13} style={{ marginRight: 4 }} />
                  Select Existing Tax Unit ({potentialDuplicate.unit.name})
                </button>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} id="tax-unit-quick-add-form">
            <div className="field" style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>
                Unit / Branch Name *
              </label>
              <input
                className="input"
                style={{ width: '100%', marginTop: 4 }}
                placeholder="e.g. Mumbai Head Office or Pune Branch"
                value={formData.name}
                autoFocus
                onChange={(e) => handleChange('name', e.target.value)}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 12, marginBottom: 12 }}>
              <div className="field">
                <label style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>GSTIN</label>
                <input
                  className="input mono"
                  style={{ width: '100%', marginTop: 4 }}
                  placeholder="e.g. 27AAAAA0000A1Z5"
                  maxLength={15}
                  value={formData.gstin}
                  onChange={(e) => handleChange('gstin', e.target.value.toUpperCase())}
                  onBlur={validateGstinField}
                  aria-invalid={Boolean(gstinError)}
                />
                {gstinError ? (
                  <span className="field-error" role="alert">{gstinError}</span>
                ) : gstinWarning ? (
                  <span className="field-hint" style={{ color: 'var(--warn-ink)' }}>{gstinWarning}</span>
                ) : null}
              </div>
              <div className="field">
                <label style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>State</label>
                <select
                  className="select"
                  style={{ width: '100%', marginTop: 4 }}
                  value={formData.state_code}
                  onChange={(e) => handleChange('state_code', e.target.value)}
                >
                  <option value="">Select state...</option>
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10, marginBottom: 8 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{
                  width: '100%',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '6px 8px',
                  color: 'var(--stone)',
                }}
                onClick={toggleExpand}
              >
                <span style={{ fontSize: 13, fontWeight: 500 }}>
                  {isExpanded ? 'Hide address details' : 'More options (Address & PAN)'}
                </span>
                {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>

              {isExpanded && (
                <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="field">
                    <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--stone)' }}>
                      Address
                    </label>
                    <textarea
                      className="textarea"
                      rows={2}
                      style={{ width: '100%', marginTop: 4 }}
                      placeholder="Branch registered address"
                      value={formData.address}
                      onChange={(e) => handleChange('address', e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <div className="field">
                      <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--stone)' }}>
                        PAN
                      </label>
                      <input
                        className="input mono"
                        style={{ width: '100%', marginTop: 4 }}
                        placeholder="10-digit PAN"
                        maxLength={10}
                        value={formData.pan}
                        onChange={(e) => handleChange('pan', e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--stone)' }}>
                        Pincode
                      </label>
                      <input
                        className="input mono"
                        style={{ width: '100%', marginTop: 4 }}
                        placeholder="6-digit pincode"
                        maxLength={6}
                        value={formData.pincode}
                        onChange={(e) => handleChange('pincode', e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </form>
        </div>

        <div
          style={{
            padding: '12px 18px',
            borderTop: '1px solid var(--line)',
            background: 'var(--paper-2)',
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 10,
          }}
        >
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={isSubmitting}
            onClick={handleRequestClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            form="tax-unit-quick-add-form"
            className="btn btn-primary btn-sm"
            disabled={isSubmitting || !(formData.name || '').trim()}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={14} className="spin" style={{ marginRight: 6 }} />
                Saving Unit...
              </>
            ) : (
              'Save & Select Unit'
            )}
          </button>
        </div>

        {showConfirmDiscard && (
          <div
            ref={confirmRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="tax-unit-discard-title"
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(255, 255, 255, 0.94)',
              backdropFilter: 'blur(2px)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 24,
              textAlign: 'center',
              zIndex: 10,
            }}
          >
            <AlertTriangle size={32} color="var(--warn-ink)" style={{ marginBottom: 10 }} />
            <h4 id="tax-unit-discard-title" style={{ margin: '0 0 6px 0', fontSize: 15, fontWeight: 600, color: 'var(--ink)' }}>
              Discard unsaved unit details?
            </h4>
            <p style={{ margin: '0 0 16px 0', fontSize: 13, color: 'var(--stone)', maxWidth: 320 }}>
              The tax unit information will be discarded.
            </p>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowConfirmDiscard(false)}
              >
                Keep editing
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={confirmDiscard}
              >
                Discard details
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
