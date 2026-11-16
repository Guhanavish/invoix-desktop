import React from 'react';
import { AlertCircle, AlertTriangle, ArrowRight, CheckCircle2, X } from 'lucide-react';

export default function InvoicePreflightModal({
  preflightResult,
  isOpen,
  onClose,
  onProceed,
  canOverride = false,
}) {
  if (!isOpen || !preflightResult) return null;

  const { errors = [], warnings = [], isValid } = preflightResult;

  const jumpToField = (fieldId) => {
    onClose();
    setTimeout(() => {
      // Find element by id, name or data-field
      const el = document.getElementById(fieldId) ||
                 document.querySelector(`[name="${fieldId}"]`) ||
                 document.querySelector(`[data-field="${fieldId}"]`);
      if (el) {
        el.focus();
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 150);
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.6)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10000,
        padding: 16,
      }}
      role="dialog"
      aria-label="Invoice Preflight Checks"
    >
      <div
        className="card"
        style={{
          maxWidth: 520,
          width: '100%',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 24,
          boxShadow: '0 20px 40px rgba(0, 0, 0, 0.3)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {isValid ? (
              <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'var(--ok, #047857)', color: '#fff', display: 'grid', placeItems: 'center' }}>
                <CheckCircle2 size={18} />
              </div>
            ) : (
              <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'var(--danger, #d32f2f)', color: '#fff', display: 'grid', placeItems: 'center' }}>
                <AlertCircle size={18} />
              </div>
            )}
            <div>
              <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, fontFamily: 'var(--font-display)' }}>
                {isValid ? 'Preflight Checks Passed' : 'Invoice Preflight Issues'}
              </h2>
              <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                {isValid
                  ? 'All compliance and validation rules verified successfully.'
                  : `${errors.length} blocking error(s) must be resolved before issuing.`}
              </div>
            </div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{ padding: 4 }}>
            <X size={16} />
          </button>
        </div>

        {/* Scrollable list of errors and warnings */}
        <div style={{ flex: 1, overflowY: 'auto', display: 'grid', gap: 14, paddingRight: 4 }}>
          {/* Blocking Errors */}
          {errors.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--danger, #d32f2f)', marginBottom: 8 }}>
                <AlertCircle size={14} /> Blocking Errors ({errors.length})
              </div>
              <div style={{ display: 'grid', gap: 8 }}>
                {errors.map((err, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'var(--paper-2)',
                      border: '1px solid var(--danger, #d32f2f)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: 8,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{err.message}</div>
                      {err.fixHint && (
                        <div style={{ fontSize: 11, color: 'var(--stone)', marginTop: 2 }}>{err.fixHint}</div>
                      )}
                    </div>
                    {err.field && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => jumpToField(err.field)}
                        style={{ whiteSpace: 'nowrap', fontSize: 11, color: 'var(--accent)', padding: '2px 8px' }}
                      >
                        Fix <ArrowRight size={11} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Advisory Warnings */}
          {warnings.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--warn-ink, #b45309)', marginBottom: 8 }}>
                <AlertTriangle size={14} /> Advisory Recommendations ({warnings.length})
              </div>
              <div style={{ display: 'grid', gap: 8 }}>
                {warnings.map((warn, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'var(--paper-2)',
                      border: '1px solid var(--line-strong)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: 8,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{warn.message}</div>
                      {warn.fixHint && (
                        <div style={{ fontSize: 11, color: 'var(--stone)', marginTop: 2 }}>{warn.fixHint}</div>
                      )}
                    </div>
                    {warn.field && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => jumpToField(warn.field)}
                        style={{ whiteSpace: 'nowrap', fontSize: 11, color: 'var(--stone)', padding: '2px 8px' }}
                      >
                        Inspect <ArrowRight size={11} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {errors.length === 0 && warnings.length === 0 && (
            <div style={{ padding: '20px 0', textAlign: 'center', color: 'var(--ok, #047857)' }}>
              <CheckCircle2 size={36} style={{ margin: '0 auto 8px' }} />
              <div style={{ fontWeight: 600, fontSize: 14 }}>Ready to Issue</div>
              <div style={{ fontSize: 12, color: 'var(--stone)', marginTop: 4 }}>
                All document structure, GST tax mappings, and calendar rules are valid.
              </div>
            </div>
          )}
        </div>

        {/* Action Footer */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Back to Editing
          </button>
          {(isValid || canOverride) && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onProceed}
            >
              {warnings.length > 0 ? 'Acknowledge & Save Invoice' : 'Confirm & Save'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
