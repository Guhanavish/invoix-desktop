import Modal from '../components/Modal';
import { getCurrentDraftUserId } from '../lib/draftUser';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  Clock,
  Plus,
  Play,
  Pause,
  Trash2,
  FileText,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  ArrowRight,
  Sparkles,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import Tabs from '../components/Tabs';
import Toast from '../components/Toast';
import { todayLocal } from '../lib/date';
import { findPendingOccurrences } from '../lib/recurringEngine';

export default function RecurringInvoices() {
  const companyId = Number(localStorage.getItem('activeCompanyId')) || 1;
  const navigate = useNavigate();
  const [schedules, setSchedules] = useState([]);
  const [occurrences, setOccurrences] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timeout);
  }, [toast]);
  const [activeTab, setActiveTab] = useState('schedules'); // 'schedules' | 'drafts'
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Form state
  const [formName, setFormName] = useState('');
  const [formCustomerId, setFormCustomerId] = useState('');
  const [formFrequency, setFormFrequency] = useState('monthly');
  const [formInterval, setFormInterval] = useState(1);
  const [formStartDate, setFormStartDate] = useState(todayLocal());
  const [formEndDate, setFormEndDate] = useState('');
  const [formItemDesc, setFormItemDesc] = useState('Monthly Retainer');
  const [formItemQty, setFormItemQty] = useState(1);
  const [formItemPrice, setFormItemPrice] = useState(1000);
  const [formItemGstRate, setFormItemGstRate] = useState(18);

  const todayStr = todayLocal();

  const loadData = async () => {
    try {
      setLoading(true);
      const [schedList, occList, custList] = await Promise.all([
        window.electronAPI.recurringListSchedules({ companyId }),
        window.electronAPI.recurringListOccurrences({ companyId }),
        window.electronAPI.getCustomers(),
      ]);
      setSchedules(schedList || []);
      setOccurrences(occList || []);
      setCustomers(custList || []);
    } catch (e) {
      setToast({ type: 'error', message: 'Failed to load recurring data: ' + e.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const existingOccurrenceKeys = new Set(occurrences.map((o) => o.occurrence_key));
  const pendingInfo = schedules.reduce(
    (acc, s) => {
      try {
        const pending = findPendingOccurrences({
          schedule: s,
          asOfDate: todayStr,
          existingKeys: existingOccurrenceKeys,
        });
        acc.count += pending.length;
        if (pending.truncated) acc.truncated = true;
      } catch (e) {
        // A malformed schedule date should not take the whole page down.
      }
      return acc;
    },
    { count: 0, truncated: false }
  );
  const pendingCount = pendingInfo.count;

  const handleGenerateDrafts = async () => {
    try {
      setGenerating(true);
      const res = await window.electronAPI.recurringGenerateDrafts({ companyId, asOfDate: todayStr });
      if (res.count > 0) {
        setToast({ type: 'success', message: `Generated ${res.count} recurring draft invoice(s) for review.` });
      } else {
        setToast({ type: 'info', message: 'No pending recurring drafts due today.' });
      }
      await loadData();
      if (res.count > 0) setActiveTab('drafts');
    } catch (e) {
      setToast({ type: 'error', message: 'Failed to generate drafts: ' + e.message });
    } finally {
      setGenerating(false);
    }
  };

  const handleTogglePause = async (schedule) => {
    try {
      await window.electronAPI.recurringPauseResume(schedule.id, !schedule.is_paused);
      setToast({
        type: 'success',
        message: `Schedule "${schedule.name}" is now ${schedule.is_paused ? 'active' : 'paused'}.`,
      });
      loadData();
    } catch (e) {
      setToast({ type: 'error', message: 'Failed to update schedule: ' + e.message });
    }
  };

  const handleDeleteSchedule = async (id, name) => {
    if (!window.confirm(`Delete recurring schedule "${name}" and its history?`)) return;
    try {
      await window.electronAPI.recurringDeleteSchedule(id);
      setToast({ type: 'success', message: 'Schedule deleted.' });
      loadData();
    } catch (e) {
      setToast({ type: 'error', message: 'Failed to delete schedule: ' + e.message });
    }
  };

  const handleCreateSchedule = async (e) => {
    e.preventDefault();
    if (!formName.trim()) {
      setToast({ type: 'error', message: 'Schedule name is required.' });
      return;
    }
    if (!formStartDate) {
      setToast({ type: 'error', message: 'Start date is required.' });
      return;
    }
    const interval = Number(formInterval);
    if (!Number.isInteger(interval) || interval < 1) {
      setToast({ type: 'error', message: 'Repeat interval must be a whole number of 1 or more.' });
      return;
    }
    if (formEndDate && formEndDate < formStartDate) {
      setToast({ type: 'error', message: 'End date cannot be before the start date.' });
      return;
    }

    const customerObj = customers.find((c) => String(c.id) === String(formCustomerId));
    const template = {
      customer_id: formCustomerId ? Number(formCustomerId) : null,
      customer: customerObj || null,
      type: 'Sales',
      supply_type: 'B2C',
      items: [
        {
          id: 'item_1',
          description: formItemDesc,
          quantity: Number(formItemQty) || 1,
          price: Number(formItemPrice) || 0,
          gst_rate: Number(formItemGstRate) || 0,
          cess_rate: 0,
          discount_percent: 0,
        },
      ],
      notes: `Recurring schedule: ${formName}`,
    };

    try {
      await window.electronAPI.recurringCreateSchedule({
        company_id: companyId,
        customer_id: formCustomerId ? Number(formCustomerId) : null,
        name: formName.trim(),
        template,
        frequency: formFrequency,
        interval_value: interval,
        start_date: formStartDate,
        end_date: formEndDate || '',
        next_occurrence: formStartDate,
        is_paused: 0,
      });

      setToast({ type: 'success', message: `Recurring schedule "${formName}" created.` });
      setShowCreateModal(false);
      resetForm();
      loadData();
    } catch (err) {
      setToast({ type: 'error', message: 'Failed to create schedule: ' + err.message });
    }
  };

  const resetForm = () => {
    setFormName('');
    setFormCustomerId('');
    setFormFrequency('monthly');
    setFormInterval(1);
    setFormStartDate(todayLocal());
    setFormEndDate('');
    setFormItemDesc('Monthly Retainer');
    setFormItemQty(1);
    setFormItemPrice(1000);
    setFormItemGstRate(18);
  };

  const handleOpenDraft = async (occurrence) => {
    try {
      const payload = typeof occurrence.draft_payload === 'string'
        ? JSON.parse(occurrence.draft_payload)
        : occurrence.draft_payload;
      if (!Array.isArray(payload?.items) || !payload.items.length) {
        throw new Error('This occurrence has no invoice items.');
      }
      const options = { userId: getCurrentDraftUserId() };
      const existing = await window.electronAPI.getInvoiceDraft(companyId, options);
      if (existing) {
        const replace = window.confirm(
          'An invoice draft is already open in the editor.\n\nOK: discard it and load this recurring draft.\nCancel: open the existing draft instead.'
        );
        if (!replace) {
          navigate('/invoices/new');
          return;
        }
        await window.electronAPI.clearInvoiceDraft(companyId, options);
      }
      const result = await window.electronAPI.saveInvoiceDraft(companyId, {
        customer: payload.customer || customers.find(c => String(c.id) === String(payload.customer_id)) || {},
        invoice: {
          invoice_date: payload.invoice_date,
          type: payload.type,
          supply_type: payload.supply_type,
          place_of_supply: payload.place_of_supply,
          notes: payload.notes,
          terms: payload.terms,
        },
        items: payload.items.map(item => ({
          ...item,
          rate: item.rate ?? item.price ?? 0,
          cess: item.cess ?? item.cess_rate ?? 0,
        })),
      }, options);
      if (!result?.success) throw new Error(result?.message || 'The draft could not be saved.');
      navigate('/invoices/new');
    } catch (e) {
      setToast({ type: 'error', message: 'Could not load draft into editor: ' + e.message });
    }
  };

  return (
    <div className="page">
      {toast && <Toast message={toast.message} type={toast.type} />}

      <PageHeader
        title="Recurring invoices"
        subtitle="Invoix prepares drafts for review when the app is open."
        actions={<button type="button" className="btn btn-accent" onClick={() => setShowCreateModal(true)}>
          <Plus size={16} /> New schedule
        </button>}
      />

      {/* Pending Due Banner */}
      {pendingCount > 0 && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '16px 20px',
            backgroundColor: 'var(--accent-soft)',
            border: '1px solid var(--line)',
            borderRadius: '8px',
            marginBottom: '24px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <Clock size={20} style={{ color: 'var(--warn-ink)' }} />
            <div>
              <div style={{ fontWeight: 600, color: 'var(--warn-ink)', fontSize: '14px' }}>
                {pendingCount} occurrence{pendingCount > 1 ? 's' : ''} due for draft generation
              </div>
              <div style={{ fontSize: '13px', color: 'var(--warn-ink)' }}>
                Review pending occurrences up to today ({todayStr}).
                {pendingInfo.truncated && ' More are pending than one run can generate; run Generate Drafts again after this batch.'}
              </div>
            </div>
          </div>
          <button
            onClick={handleGenerateDrafts}
            disabled={generating}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 16px',
              backgroundColor: 'var(--warn-ink)',
              color: 'var(--on-accent)',
              border: 'none',
              borderRadius: '6px',
              fontWeight: 500,
              fontSize: '13px',
              cursor: generating ? 'not-allowed' : 'pointer',
            }}
          >
            {generating ? <RefreshCw size={14} className="spin" /> : <Sparkles size={14} />}
            Generate Drafts
          </button>
        </div>
      )}

      <Tabs ariaLabel="Recurring invoices" value={activeTab} onChange={setActiveTab} tabs={[
        { id: 'schedules', label: 'Schedules', count: schedules.length, icon: Calendar },
        { id: 'drafts', label: 'Generated drafts', count: occurrences.length, icon: FileText },
      ]} />
      <div role="tabpanel" id={'panel-' + activeTab} aria-labelledby={'tab-' + activeTab}>
      {loading ? (
        <div style={{ padding: '40px', textAlign: 'center', color: 'var(--stone)' }}>
          <RefreshCw size={24} className="spin" style={{ margin: '0 auto 12px' }} />
          Loading schedules...
        </div>
      ) : activeTab === 'schedules' ? (
        <div>
          {schedules.length === 0 ? (
            <div
              style={{
                padding: '48px 24px',
                textAlign: 'center',
                backgroundColor: 'var(--paper)',
                border: '1px dashed var(--line)',
                borderRadius: '8px',
              }}
            >
              <Calendar size={36} style={{ color: 'var(--stone)', margin: '0 auto 12px' }} />
              <h3 style={{ fontSize: '16px', fontWeight: 600, marginBottom: '6px' }}>No recurring schedules yet</h3>
              <p style={{ fontSize: '13px', color: 'var(--stone)', marginBottom: '16px' }}>
                Choose New schedule to set a customer, frequency and invoice amount.
              </p>

            </div>
          ) : (
            <div style={{ backgroundColor: 'var(--paper)', border: '1px solid var(--line)', borderRadius: '8px', overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--line)', backgroundColor: 'var(--paper-2)', color: 'var(--stone)' }}>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Schedule Name</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Customer</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Frequency</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Next Occurrence</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Status</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {schedules.map((s) => (
                    <tr key={s.id} style={{ borderBottom: '1px solid var(--line)' }}>
                      <td style={{ padding: '14px 16px', fontWeight: 600 }}>{s.name}</td>
                      <td style={{ padding: '14px 16px', color: 'var(--ink)' }}>{s.customer_name || 'Generic / Walk-in'}</td>
                      <td style={{ padding: '14px 16px', textTransform: 'capitalize' }}>
                        {s.interval_value > 1 ? `Every ${s.interval_value} ${s.frequency}s` : s.frequency}
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <span style={{ fontWeight: 500, color: s.next_occurrence <= todayStr && !s.is_paused ? 'var(--warn-ink)' : 'inherit' }}>
                          {s.next_occurrence || '—'}
                        </span>
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 8px',
                            borderRadius: '12px',
                            fontSize: '11px',
                            fontWeight: 600,
                            backgroundColor: s.is_paused ? 'var(--paper-2)' : 'var(--success-soft)',
                            color: s.is_paused ? 'var(--stone)' : 'var(--success)',
                          }}
                        >
                          {s.is_paused ? 'Paused' : 'Active'}
                        </span>
                      </td>
                      <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: '8px' }}>
                          <button
                            onClick={() => handleTogglePause(s)}
                            title={s.is_paused ? 'Resume' : 'Pause'}
                            style={{
                              padding: '6px',
                              border: '1px solid var(--line)',
                              borderRadius: '4px',
                              background: 'var(--paper)',
                              cursor: 'pointer',
                              color: 'var(--stone)',
                            }}
                          >
                            {s.is_paused ? <Play size={14} /> : <Pause size={14} />}
                          </button>
                          <button
                            onClick={() => handleDeleteSchedule(s.id, s.name)}
                            title="Delete"
                            style={{
                              padding: '6px',
                              border: '1px solid var(--line)',
                              borderRadius: '4px',
                              background: 'var(--paper)',
                              cursor: 'pointer',
                              color: 'var(--danger)',
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div>
          {occurrences.length === 0 ? (
            <div
              style={{
                padding: '48px 24px',
                textAlign: 'center',
                backgroundColor: 'var(--paper)',
                border: '1px dashed var(--line)',
                borderRadius: '8px',
              }}
            >
              <FileText size={36} style={{ color: 'var(--stone)', margin: '0 auto 12px' }} />
              <h3 style={{ fontSize: '16px', fontWeight: 600, marginBottom: '6px' }}>No generated drafts yet</h3>
              <p style={{ fontSize: '13px', color: 'var(--stone)' }}>
                When schedules reach their occurrence dates, use "Generate Drafts" to prepare them for review.
              </p>
            </div>
          ) : (
            <div style={{ backgroundColor: 'var(--paper)', border: '1px solid var(--line)', borderRadius: '8px', overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--line)', backgroundColor: 'var(--paper-2)', color: 'var(--stone)' }}>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Schedule</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Occurrence Key</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Target Date</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Status</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {occurrences.map((occ) => (
                    <tr key={occ.id} style={{ borderBottom: '1px solid var(--line)' }}>
                      <td style={{ padding: '14px 16px', fontWeight: 600 }}>{occ.schedule_name || 'Recurring Schedule'}</td>
                      <td style={{ padding: '14px 16px', fontFamily: 'monospace', fontSize: '12px', color: 'var(--stone)' }}>
                        {occ.occurrence_key}
                      </td>
                      <td style={{ padding: '14px 16px' }}>{occ.occurrence_date}</td>
                      <td style={{ padding: '14px 16px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 8px',
                            borderRadius: '12px',
                            fontSize: '11px',
                            fontWeight: 600,
                            backgroundColor: occ.status === 'converted' ? 'var(--success-soft)' : 'var(--paper-2)',
                            color: occ.status === 'converted' ? 'var(--success)' : 'var(--info-ink)',
                          }}
                        >
                          {occ.status === 'converted' ? 'Converted' : 'Drafted'}
                        </span>
                      </td>
                      <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                        {occ.status === 'converted' ? (
                          <button
                            type="button"
                            disabled
                            title="This occurrence was already converted to an invoice. Open it from the Invoices page."
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '6px 12px',
                              backgroundColor: 'var(--paper-2)',
                              color: 'var(--stone)',
                              border: '1px solid var(--line)',
                              borderRadius: '4px',
                              fontSize: '12px',
                              fontWeight: 500,
                              cursor: 'not-allowed',
                            }}
                          >
                            Converted <CheckCircle2 size={12} />
                          </button>
                        ) : (
                          <button
                            onClick={() => handleOpenDraft(occ)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '6px 12px',
                              backgroundColor: 'var(--accent)',
                              color: 'var(--on-accent)',
                              border: 'none',
                              borderRadius: '4px',
                              fontSize: '12px',
                              fontWeight: 500,
                              cursor: 'pointer',
                            }}
                          >
                            Review & Edit <ArrowRight size={12} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      </div>

      <Modal
        open={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        title="New recurring schedule"
        subtitle="Set the billing frequency and the line item used in each draft."
        size="modal-lg"
        footer={<>
          <button type="button" className="btn btn-ghost" onClick={() => setShowCreateModal(false)}>Cancel</button>
          <button type="submit" form="recurring-schedule-form" className="btn btn-accent">Create schedule</button>
        </>}
      >
        <form id="recurring-schedule-form" className="form-grid" onSubmit={handleCreateSchedule}>
          <label className="field">
            <span>Schedule name</span>
            <input className="input" required value={formName} onChange={e => setFormName(e.target.value)} placeholder="Monthly design retainer" />
          </label>
          <label className="field">
            <span>Customer</span>
            <select className="select" value={formCustomerId} onChange={e => setFormCustomerId(e.target.value)}>
              <option value="">Walk-in customer</option>
              {customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Frequency</span>
            <select className="select" value={formFrequency} onChange={e => setFormFrequency(e.target.value)}>
              {['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly'].map(frequency => (
                <option key={frequency} value={frequency.toLowerCase()}>{frequency}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Repeat every</span>
            <input className="input" type="number" min="1" value={formInterval} onChange={e => setFormInterval(e.target.value)} />
          </label>
          <label className="field">
            <span>Start date</span>
            <input className="input" type="date" required value={formStartDate} onChange={e => setFormStartDate(e.target.value)} />
          </label>
          <label className="field">
            <span>End date (optional)</span>
            <input className="input" type="date" min={formStartDate || undefined} value={formEndDate} onChange={e => setFormEndDate(e.target.value)} />
          </label>
          <fieldset className="recurring-line span-2">
            <legend>Invoice line item</legend>
            <div className="form-grid">
              <label className="field">
                <span>Description</span>
                <input className="input" value={formItemDesc} onChange={e => setFormItemDesc(e.target.value)} />
              </label>
              <label className="field">
                <span>Quantity</span>
                <input className="input" type="number" min="1" value={formItemQty} onChange={e => setFormItemQty(e.target.value)} />
              </label>
              <label className="field">
                <span>Unit price (₹)</span>
                <input className="input" type="number" min="0" step="0.01" value={formItemPrice} onChange={e => setFormItemPrice(e.target.value)} />
              </label>
              <label className="field">
                <span>GST rate</span>
                <select className="select" value={formItemGstRate} onChange={e => setFormItemGstRate(e.target.value)}>
                  {[0, 5, 12, 18, 28].map(rate => <option key={rate} value={rate}>{rate}%</option>)}
                </select>
              </label>
            </div>
          </fieldset>
        </form>
      </Modal>
    </div>
  );
}
