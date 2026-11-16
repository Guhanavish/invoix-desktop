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
  Info,
  ArrowRight,
  Sparkles,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import Toast from '../components/Toast';

export default function RecurringInvoices() {
  const navigate = useNavigate();
  const [schedules, setSchedules] = useState([]);
  const [occurrences, setOccurrences] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [toast, setToast] = useState(null);
  const [activeTab, setActiveTab] = useState('schedules'); // 'schedules' | 'drafts'
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Form state
  const [formName, setFormName] = useState('');
  const [formCustomerId, setFormCustomerId] = useState('');
  const [formFrequency, setFormFrequency] = useState('monthly');
  const [formInterval, setFormInterval] = useState(1);
  const [formStartDate, setFormStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [formEndDate, setFormEndDate] = useState('');
  const [formItemDesc, setFormItemDesc] = useState('Monthly Retainer');
  const [formItemQty, setFormItemQty] = useState(1);
  const [formItemPrice, setFormItemPrice] = useState(1000);
  const [formItemGstRate, setFormItemGstRate] = useState(18);

  const todayStr = new Date().toISOString().slice(0, 10);

  const loadData = async () => {
    try {
      setLoading(true);
      const [schedList, occList, custList] = await Promise.all([
        window.electronAPI.recurringListSchedules({ companyId: 1 }),
        window.electronAPI.recurringListOccurrences(),
        window.electronAPI.customersGetAll ? window.electronAPI.customersGetAll() : [],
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

  const pendingCount = schedules.filter(
    (s) => !s.is_paused && s.next_occurrence && s.next_occurrence <= todayStr
  ).length;

  const handleGenerateDrafts = async () => {
    try {
      setGenerating(true);
      const res = await window.electronAPI.recurringGenerateDrafts({ companyId: 1, asOfDate: todayStr });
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
        company_id: 1,
        customer_id: formCustomerId ? Number(formCustomerId) : null,
        name: formName.trim(),
        template,
        frequency: formFrequency,
        interval_value: Number(formInterval) || 1,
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
    setFormStartDate(new Date().toISOString().slice(0, 10));
    setFormEndDate('');
    setFormItemDesc('Monthly Retainer');
    setFormItemQty(1);
    setFormItemPrice(1000);
    setFormItemGstRate(18);
  };

  const handleOpenDraft = async (occurrence) => {
    try {
      let payload = {};
      try {
        payload = typeof occurrence.draft_payload === 'string'
          ? JSON.parse(occurrence.draft_payload)
          : occurrence.draft_payload;
      } catch (_) {
        payload = {};
      }

      // Save draft into draftService so NewInvoice automatically restores it
      if (window.electronAPI.saveDraft) {
        await window.electronAPI.saveDraft({
          ...payload,
          is_recurring_draft: true,
          recurring_occurrence_id: occurrence.id,
        });
      }
      navigate('/invoices/new');
    } catch (e) {
      setToast({ type: 'error', message: 'Could not load draft into editor: ' + e.message });
    }
  };

  return (
    <div style={{ padding: '24px 32px', maxWidth: '1200px', margin: '0 auto', color: 'var(--ink)' }}>
      {toast && <Toast toast={toast} onDismiss={() => setToast(null)} />}

      <PageHeader
        title="Recurring Invoices"
        subtitle="Schedule automated draft invoices for retainers, subscriptions, and periodic billing."
        badge="Feature H"
      >
        <button
          onClick={() => setShowCreateModal(true)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '8px 16px',
            backgroundColor: 'var(--accent)',
            color: '#fff',
            borderRadius: '6px',
            fontWeight: 500,
            border: 'none',
            cursor: 'pointer',
          }}
        >
          <Plus size={16} /> New Schedule
        </button>
      </PageHeader>

      {/* Honest Offline Notice */}
      <div
        style={{
          display: 'flex',
          gap: '12px',
          alignItems: 'flex-start',
          padding: '12px 16px',
          backgroundColor: 'var(--paper)',
          border: '1px solid var(--border)',
          borderRadius: '8px',
          marginBottom: '20px',
          fontSize: '13px',
          color: 'var(--stone)',
          lineHeight: '1.5',
        }}
      >
        <Info size={18} style={{ color: 'var(--accent)', flexShrink: 0, marginTop: '2px' }} />
        <div>
          <strong style={{ color: 'var(--ink)' }}>Local Desktop Scheduling: </strong>
          Invoix runs completely offline on your device. Invoices are generated as reviewable drafts when Invoix is open.
          Drafts are never automatically sent or charged without your explicit review and approval.
        </div>
      </div>

      {/* Pending Due Banner */}
      {pendingCount > 0 && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '16px 20px',
            backgroundColor: '#fffbeb',
            border: '1px solid #fef3c7',
            borderRadius: '8px',
            marginBottom: '24px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <Clock size={20} style={{ color: '#d97706' }} />
            <div>
              <div style={{ fontWeight: 600, color: '#92400e', fontSize: '14px' }}>
                {pendingCount} schedule{pendingCount > 1 ? 's' : ''} due for draft generation
              </div>
              <div style={{ fontSize: '13px', color: '#b45309' }}>
                Review pending occurrences up to today ({todayStr}).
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
              backgroundColor: '#d97706',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              fontWeight: 500,
              fontSize: '13px',
              cursor: generating ? 'not-allowed' : 'pointer',
            }}
          >
            {generating ? <RefreshCw size={14} className="animate-spin" /> : <Sparkles size={14} />}
            Generate Drafts
          </button>
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--border)', marginBottom: '20px' }}>
        <button
          onClick={() => setActiveTab('schedules')}
          style={{
            padding: '10px 18px',
            fontWeight: 500,
            fontSize: '14px',
            border: 'none',
            background: 'none',
            borderBottom: activeTab === 'schedules' ? '2px solid var(--accent)' : '2px solid transparent',
            color: activeTab === 'schedules' ? 'var(--accent)' : 'var(--stone)',
            cursor: 'pointer',
          }}
        >
          Schedules ({schedules.length})
        </button>
        <button
          onClick={() => setActiveTab('drafts')}
          style={{
            padding: '10px 18px',
            fontWeight: 500,
            fontSize: '14px',
            border: 'none',
            background: 'none',
            borderBottom: activeTab === 'drafts' ? '2px solid var(--accent)' : '2px solid transparent',
            color: activeTab === 'drafts' ? 'var(--accent)' : 'var(--stone)',
            cursor: 'pointer',
          }}
        >
          Generated Drafts ({occurrences.length})
        </button>
      </div>

      {loading ? (
        <div style={{ padding: '40px', textAlign: 'center', color: 'var(--stone)' }}>
          <RefreshCw size={24} className="animate-spin" style={{ margin: '0 auto 12px' }} />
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
                border: '1px dashed var(--border)',
                borderRadius: '8px',
              }}
            >
              <Calendar size={36} style={{ color: 'var(--stone)', margin: '0 auto 12px' }} />
              <h3 style={{ fontSize: '16px', fontWeight: 600, marginBottom: '6px' }}>No recurring schedules yet</h3>
              <p style={{ fontSize: '13px', color: 'var(--stone)', marginBottom: '16px' }}>
                Create a recurring schedule to automatically prepare drafts on monthly or weekly cycles.
              </p>
              <button
                onClick={() => setShowCreateModal(true)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 16px',
                  backgroundColor: 'var(--accent)',
                  color: '#fff',
                  borderRadius: '6px',
                  fontWeight: 500,
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                <Plus size={16} /> New Schedule
              </button>
            </div>
          ) : (
            <div style={{ backgroundColor: 'var(--paper)', border: '1px solid var(--border)', borderRadius: '8px', overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', backgroundColor: 'var(--table-header, #f9fafb)', color: 'var(--stone)' }}>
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
                    <tr key={s.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '14px 16px', fontWeight: 600 }}>{s.name}</td>
                      <td style={{ padding: '14px 16px', color: 'var(--ink)' }}>{s.customer_name || 'Generic / Walk-in'}</td>
                      <td style={{ padding: '14px 16px', textTransform: 'capitalize' }}>
                        {s.interval_value > 1 ? `Every ${s.interval_value} ${s.frequency}s` : s.frequency}
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <span style={{ fontWeight: 500, color: s.next_occurrence <= todayStr && !s.is_paused ? '#d97706' : 'inherit' }}>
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
                            backgroundColor: s.is_paused ? '#f3f4f6' : '#ecfdf5',
                            color: s.is_paused ? '#6b7280' : '#059669',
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
                              border: '1px solid var(--border)',
                              borderRadius: '4px',
                              background: '#fff',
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
                              border: '1px solid var(--border)',
                              borderRadius: '4px',
                              background: '#fff',
                              cursor: 'pointer',
                              color: '#ef4444',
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
                border: '1px dashed var(--border)',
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
            <div style={{ backgroundColor: 'var(--paper)', border: '1px solid var(--border)', borderRadius: '8px', overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', backgroundColor: 'var(--table-header, #f9fafb)', color: 'var(--stone)' }}>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Schedule</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Occurrence Key</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Target Date</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Status</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {occurrences.map((occ) => (
                    <tr key={occ.id} style={{ borderBottom: '1px solid var(--border)' }}>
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
                            backgroundColor: occ.status === 'converted' ? '#ecfdf5' : '#eff6ff',
                            color: occ.status === 'converted' ? '#059669' : '#2563eb',
                          }}
                        >
                          {occ.status === 'converted' ? 'Converted' : 'Drafted'}
                        </span>
                      </td>
                      <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                        <button
                          onClick={() => handleOpenDraft(occ)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '6px 12px',
                            backgroundColor: 'var(--accent)',
                            color: '#fff',
                            border: 'none',
                            borderRadius: '4px',
                            fontSize: '12px',
                            fontWeight: 500,
                            cursor: 'pointer',
                          }}
                        >
                          Review & Edit <ArrowRight size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modal: New Recurring Schedule */}
      {showCreateModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '20px',
          }}
        >
          <div
            style={{
              backgroundColor: '#fff',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '560px',
              padding: '24px',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)',
            }}
          >
            <h3 style={{ fontSize: '18px', fontWeight: 600, marginBottom: '4px' }}>Create Recurring Schedule</h3>
            <p style={{ fontSize: '13px', color: 'var(--stone)', marginBottom: '20px' }}>
              Define periodicity and template items. Drafts will be prepared automatically on due dates.
            </p>

            <form onSubmit={handleCreateSchedule}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '4px' }}>
                    Schedule Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Acme Corp Retainer"
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      border: '1px solid var(--border)',
                      borderRadius: '6px',
                      fontSize: '13px',
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '4px' }}>
                    Customer
                  </label>
                  <select
                    value={formCustomerId}
                    onChange={(e) => setFormCustomerId(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      border: '1px solid var(--border)',
                      borderRadius: '6px',
                      fontSize: '13px',
                      backgroundColor: '#fff',
                    }}
                  >
                    <option value="">-- Generic / Walk-in Customer --</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.gstin ? `(${c.gstin})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '4px' }}>
                      Frequency
                    </label>
                    <select
                      value={formFrequency}
                      onChange={(e) => setFormFrequency(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        border: '1px solid var(--border)',
                        borderRadius: '6px',
                        fontSize: '13px',
                        backgroundColor: '#fff',
                      }}
                    >
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '4px' }}>
                      Interval
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={formInterval}
                      onChange={(e) => setFormInterval(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        border: '1px solid var(--border)',
                        borderRadius: '6px',
                        fontSize: '13px',
                      }}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '4px' }}>
                      Start Date *
                    </label>
                    <input
                      type="date"
                      required
                      value={formStartDate}
                      onChange={(e) => setFormStartDate(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        border: '1px solid var(--border)',
                        borderRadius: '6px',
                        fontSize: '13px',
                      }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '4px' }}>
                      End Date (Optional)
                    </label>
                    <input
                      type="date"
                      value={formEndDate}
                      onChange={(e) => setFormEndDate(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        border: '1px solid var(--border)',
                        borderRadius: '6px',
                        fontSize: '13px',
                      }}
                    />
                  </div>
                </div>

                {/* Template Item */}
                <div style={{ borderTop: '1px solid var(--border)', paddingTop: '12px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '8px' }}>
                    Template Item
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: '8px' }}>
                    <input
                      type="text"
                      placeholder="Item Description"
                      value={formItemDesc}
                      onChange={(e) => setFormItemDesc(e.target.value)}
                      style={{ padding: '8px', border: '1px solid var(--border)', borderRadius: '6px', fontSize: '12px' }}
                    />
                    <input
                      type="number"
                      min="1"
                      placeholder="Qty"
                      value={formItemQty}
                      onChange={(e) => setFormItemQty(e.target.value)}
                      style={{ padding: '8px', border: '1px solid var(--border)', borderRadius: '6px', fontSize: '12px' }}
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Price"
                      value={formItemPrice}
                      onChange={(e) => setFormItemPrice(e.target.value)}
                      style={{ padding: '8px', border: '1px solid var(--border)', borderRadius: '6px', fontSize: '12px' }}
                    />
                    <select
                      value={formItemGstRate}
                      onChange={(e) => setFormItemGstRate(e.target.value)}
                      style={{ padding: '8px', border: '1px solid var(--border)', borderRadius: '6px', fontSize: '12px', backgroundColor: '#fff' }}
                    >
                      <option value="0">0%</option>
                      <option value="5">5%</option>
                      <option value="12">12%</option>
                      <option value="18">18%</option>
                      <option value="28">28%</option>
                    </select>
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '24px' }}>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  style={{
                    padding: '8px 16px',
                    border: '1px solid var(--border)',
                    borderRadius: '6px',
                    backgroundColor: '#fff',
                    color: 'var(--stone)',
                    fontSize: '13px',
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    padding: '8px 18px',
                    backgroundColor: 'var(--accent)',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '6px',
                    fontWeight: 500,
                    fontSize: '13px',
                    cursor: 'pointer',
                  }}
                >
                  Create Schedule
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
