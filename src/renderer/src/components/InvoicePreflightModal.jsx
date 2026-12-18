import React from 'react';
import { AlertCircle, AlertTriangle, ArrowRight, CheckCircle2 } from 'lucide-react';
import Modal from './Modal';

export default function InvoicePreflightModal({ preflightResult, isOpen, onClose, onProceed, canOverride = false }) {
  if (!isOpen || !preflightResult) return null;
  const { errors = [], warnings = [], isValid } = preflightResult;
  const ready = !errors.length && !warnings.length;

  function showField(field) {
    // customer_gstin has no control of its own: the customer lookup edits it
    // (the supply-type select used to carry this data-field by mistake).
    const target = field === 'customer_gstin' ? 'customer' : field;
    onClose();
    requestAnimationFrame(() => {
      const element = document.querySelector('[data-field="' + CSS.escape(target) + '"]');
      element?.focus({ preventScroll: true });
      element?.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
  }

  return <Modal open title="Invoice check" onClose={onClose}
    subtitle={errors.length ? 'Resolve the highlighted fields before saving.' : warnings.length ? 'Review the following details before saving.' : undefined}
    footer={<>
      <button type="button" className="btn btn-ghost" onClick={onClose}>Back to editing</button>
      {(isValid || canOverride) && <button type="button" className="btn btn-accent" onClick={onProceed}>
        {warnings.length ? 'Acknowledge & Save Invoice' : 'Confirm & Save'}
      </button>}
    </>}>
    {ready && <div className="invoice-check-ready"><CheckCircle2 size={22} /> Ready to issue.</div>}
    {[{ title: 'Required corrections', entries: errors, icon: AlertCircle, action: 'Fix' },
      { title: 'Warnings', entries: warnings, icon: AlertTriangle, action: 'Inspect' }].filter(group => group.entries.length).map(group =>
      <section className="invoice-check-group" key={group.title}>
        <h3><group.icon size={16} />{group.title} ({group.entries.length})</h3>
        {group.entries.map(entry => <div className="invoice-check-row" key={entry.field + entry.message}>
          <div><strong>{entry.message}</strong>{entry.fixHint && <small>{entry.fixHint}</small>}</div>
          {entry.field && <button type="button" className="btn btn-ghost btn-sm" onClick={() => showField(entry.field)}>
            {group.action} <ArrowRight size={12} />
          </button>}
        </div>)}
      </section>)}
  </Modal>;
}
