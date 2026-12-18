import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X, ChevronDown, ChevronUp, AlertTriangle, Check, Loader2, PackagePlus } from 'lucide-react';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

const COMMON_UNITS = ['Nos', 'Pcs', 'Kg', 'Gm', 'Mtr', 'Box', 'Set', 'Ltr', 'Hours', 'Days'];
const GST_RATES = [0, 5, 12, 18, 28];

const INITIAL_FORM = {
  is_service: 0,
  name: '',
  description: '',
  hsn_code: '',
  unit: 'Nos',
  price: 0,
  gst_rate: 18,
  cess: 0,
  stock_quantity: 0,
  reorder_level: 0,
};

export default function ProductQuickAddModal({
  isOpen,
  lineId = null,
  initialName = '',
  initialQuantity = 1,
  initialRate = 0,
  existingProducts = [],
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
        price: initialRate > 0 ? Number(initialRate) : 0,
      });
      setIsExpanded(false);
      isDirtyRef.current = Boolean(initialName || initialRate > 0);
    }
  }, [isOpen, initialName, initialRate, restoredFormData, restoredExpanded]);

  const handleChange = (field, value) => {
    isDirtyRef.current = true;
    setFormData((prev) => {
      const next = { ...prev, [field]: value };
      if (onFormStateChange) {
        onFormStateChange({ lineId, formData: next, isExpanded });
      }
      return next;
    });
  };

  const toggleExpand = () => {
    setIsExpanded((prev) => {
      const next = !prev;
      if (onFormStateChange) onFormStateChange({ lineId, formData, isExpanded: next });
      return next;
    });
  };

  // Duplicate detection
  const potentialDuplicate = useMemo(() => {
    const trimmedName = (formData.name || '').trim().toLowerCase();
    if (trimmedName && trimmedName.length >= 2) {
      const match = existingProducts.find(
        (p) => (p.name || '').trim().toLowerCase() === trimmedName
      );
      if (match) return match;
    }
    return null;
  }, [formData.name, existingProducts]);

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
      setErrorMessage('Item name is required.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');
    try {
      const payload = {
        name: cleanName,
        is_service: Number(formData.is_service) ? 1 : 0,
        description: (formData.description || '').trim(),
        hsn_code: (formData.hsn_code || '').trim(),
        unit: formData.unit || (formData.is_service ? 'Hours' : 'Nos'),
        price: Number(formData.price) || 0,
        gst_rate: Number(formData.gst_rate) || 0,
        cess: Number(formData.cess) || 0,
        stock_quantity: Number(formData.stock_quantity) || 0,
        reorder_level: Number(formData.reorder_level) || 0,
      };

      const result = await onSave(payload, lineId);
      isDirtyRef.current = false;
      if (onFormStateChange) onFormStateChange(null);
      onClose(result, lineId);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to create product. Please check fields.');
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
        aria-labelledby="product-quick-add-title"
        tabIndex={-1}
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: 520,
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
        {/* Header */}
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
            <PackagePlus size={18} color="var(--accent)" />
            <h3 id="product-quick-add-title" style={{ margin: 0, fontSize: 16, fontWeight: 600, color: 'var(--ink)' }}>
              Add Product / Service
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

        {/* Form Body */}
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

          {/* Duplicate Detection Alert */}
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
                <span>Existing item detected</span>
              </div>
              <div>
                A product named <b>{potentialDuplicate.name}</b> already exists (₹{potentialDuplicate.price}, {potentialDuplicate.gst_rate}% GST).
              </div>
              <div style={{ marginTop: 2 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ fontSize: 12, padding: '4px 8px' }}
                  onClick={() => {
                    if (onSelectExisting) {
                      onSelectExisting(potentialDuplicate, lineId);
                      if (onFormStateChange) onFormStateChange(null);
                      onClose();
                    }
                  }}
                >
                  <Check size={13} style={{ marginRight: 4 }} />
                  Select Existing Item ({potentialDuplicate.name})
                </button>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} id="product-quick-add-form">
            {/* Type selector: Goods vs Service */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
              <button
                type="button"
                className={`btn btn-sm ${!formData.is_service ? 'btn-primary' : 'btn-ghost'}`}
                style={{ flex: 1 }}
                onClick={() => handleChange('is_service', 0)}
              >
                Goods
              </button>
              <button
                type="button"
                className={`btn btn-sm ${formData.is_service ? 'btn-primary' : 'btn-ghost'}`}
                style={{ flex: 1 }}
                onClick={() => handleChange('is_service', 1)}
              >
                Service
              </button>
            </div>

            {/* Essential Fields */}
            <div className="field" style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>
                Item Name *
              </label>
              <input
                className="input"
                style={{ width: '100%', marginTop: 4 }}
                placeholder="Product title or service name"
                value={formData.name}
                autoFocus
                onChange={(e) => handleChange('name', e.target.value)}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 12, marginBottom: 12 }}>
              <div className="field">
                <label style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>
                  {formData.is_service ? 'SAC Code' : 'HSN Code'}
                </label>
                <input
                  className="input mono"
                  style={{ width: '100%', marginTop: 4 }}
                  placeholder={formData.is_service ? 'e.g. 9983' : 'e.g. 8471'}
                  value={formData.hsn_code}
                  onChange={(e) => handleChange('hsn_code', e.target.value)}
                />
              </div>
              <div className="field">
                <label style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>Unit</label>
                <select
                  className="select"
                  style={{ width: '100%', marginTop: 4 }}
                  value={formData.unit}
                  onChange={(e) => handleChange('unit', e.target.value)}
                >
                  {COMMON_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 12, marginBottom: 14 }}>
              <div className="field">
                <label style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>
                  Selling Price (₹)
                </label>
                <input
                  className="input mono"
                  type="number"
                  step="0.01"
                  min="0"
                  style={{ width: '100%', marginTop: 4 }}
                  value={formData.price}
                  onChange={(e) => handleChange('price', e.target.value)}
                />
              </div>
              <div className="field">
                <label style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>
                  GST Rate (%)
                </label>
                <select
                  className="select mono"
                  style={{ width: '100%', marginTop: 4 }}
                  value={formData.gst_rate}
                  onChange={(e) => handleChange('gst_rate', Number(e.target.value))}
                >
                  {GST_RATES.map((r) => (
                    <option key={r} value={r}>
                      {r}%
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Expandable Section */}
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
                  {isExpanded ? 'Hide additional inventory & tax details' : 'More options (Description, Cess, Stock)'}
                </span>
                {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>

              {isExpanded && (
                <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="field">
                    <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--stone)' }}>
                      Description
                    </label>
                    <textarea
                      className="textarea"
                      rows={2}
                      style={{ width: '100%', marginTop: 4 }}
                      placeholder="Line item description details"
                      value={formData.description}
                      onChange={(e) => handleChange('description', e.target.value)}
                    />
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <div className="field">
                      <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--stone)' }}>
                        Cess Rate (%)
                      </label>
                      <input
                        className="input mono"
                        type="number"
                        step="0.1"
                        min="0"
                        style={{ width: '100%', marginTop: 4 }}
                        value={formData.cess}
                        onChange={(e) => handleChange('cess', e.target.value)}
                      />
                    </div>
                    {!formData.is_service && (
                      <div className="field">
                        <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--stone)' }}>
                          Initial Stock
                        </label>
                        <input
                          className="input mono"
                          type="number"
                          step="1"
                          min="0"
                          style={{ width: '100%', marginTop: 4 }}
                          value={formData.stock_quantity}
                          onChange={(e) => handleChange('stock_quantity', e.target.value)}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </form>
        </div>

        {/* Footer */}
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
            form="product-quick-add-form"
            className="btn btn-primary btn-sm"
            disabled={isSubmitting || !(formData.name || '').trim()}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={14} className="spin" style={{ marginRight: 6 }} />
                Saving Item...
              </>
            ) : (
              'Save & Insert Item'
            )}
          </button>
        </div>

        {/* Unsaved Changes Confirmation Dialog */}
        {showConfirmDiscard && (
          <div
            ref={confirmRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="product-discard-title"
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
            <h4 id="product-discard-title" style={{ margin: '0 0 6px 0', fontSize: 15, fontWeight: 600, color: 'var(--ink)' }}>
              Discard unsaved item details?
            </h4>
            <p style={{ margin: '0 0 16px 0', fontSize: 13, color: 'var(--stone)', maxWidth: 320 }}>
              The product information you typed will be discarded and your invoice will remain unchanged.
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
