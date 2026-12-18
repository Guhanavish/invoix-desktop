import React, { useState, useEffect, useMemo } from 'react';
import {
  Search,
  Copy,
  RefreshCw,
  CheckCircle2,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import Modal from '../components/Modal';
import Toast from '../components/Toast';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const monthName = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' });

export default function Collections() {
  const companyId = Number(localStorage.getItem('activeCompanyId')) || 1;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timeout);
  }, [toast]);
  const [search, setSearch] = useState('');
  const [bucketFilter, setBucketFilter] = useState('ALL');

  // Drilldown & Reminder state
  const [selectedCustomerId, setSelectedCustomerId] = useState(null);
  const [customerStatement, setCustomerStatement] = useState(null);
  const [loadingStatement, setLoadingStatement] = useState(false);
  const [reminderCustomer, setReminderCustomer] = useState(null);

  const loadWorkspace = async () => {
    try {
      setLoadError('');
      setLoading(true);
      const res = await window.electronAPI.collectionsGetWorkspace({ companyId });
      setData(res || {});
    } catch (e) {
      setLoadError('Unable to load collections. Use Refresh to try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkspace();
  }, []);

  useEffect(() => {
    if (!selectedCustomerId) return;
    let current = true;
    setLoadingStatement(true);
    window.electronAPI.collectionsGetCustomerStatement({ companyId, customerId: selectedCustomerId })
      .then(statement => { if (current) setCustomerStatement(statement); })
      .catch(error => {
        if (!current) return;
        setToast({ type: 'error', message: 'Failed to load customer statement: ' + error.message });
        setSelectedCustomerId(null);
      })
      .finally(() => { if (current) setLoadingStatement(false); });
    return () => { current = false; };
  }, [companyId, selectedCustomerId]);

  const closeStatement = () => {
    setSelectedCustomerId(null);
    setCustomerStatement(null);
  };

  const filteredInvoices = useMemo(() => {
    if (!data?.invoices) return [];
    return data.invoices.filter((inv) => {
      const matchSearch =
        !search ||
        (inv.customer_name && inv.customer_name.toLowerCase().includes(search.toLowerCase())) ||
        (inv.invoice_no && inv.invoice_no.toLowerCase().includes(search.toLowerCase())) ||
        (inv.customer_phone && inv.customer_phone.includes(search));
      const matchBucket = bucketFilter === 'ALL' || inv.bucket === bucketFilter;
      return matchSearch && matchBucket;
    });
  }, [data?.invoices, search, bucketFilter]);

  const { buckets, totalOutstanding } = useMemo(() => {
    const sums = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
    let total = 0;
    for (const invoice of data?.invoices || []) {
      const paise = Math.round(Number(invoice.balance || 0) * 100);
      if (sums[invoice.bucket] !== undefined) sums[invoice.bucket] += paise;
      total += paise;
    }
    return { buckets: sums, totalOutstanding: total };
  }, [data?.invoices]);

  const handleCopyReminder = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setToast({ type: 'success', message: 'Reminder copied.' });
    } catch {
      setToast({ type: 'error', message: 'Copy failed. Select the reminder text and copy it manually.' });
    }
  };

  const generateReminderText = (cust, invs) => {
    const comp = data?.company || {};
    const totalDue = invs.reduce((acc, i) => acc + (Number(i.balance) || 0), 0);
    const invoiceList = invs.map((i) => ` • Invoice #${i.invoice_no} (${i.invoice_date}): ${money.format(Number(i.balance) || 0)} (Due: ${i.due_date || 'immediate'})`).join('\n');

    const paymentDetails = comp.bank_account ? [
      'Please arrange payment to the following account.',
      comp.bank_name && 'Bank: ' + comp.bank_name,
      'Account: ' + comp.bank_account,
      comp.bank_ifsc && 'IFSC: ' + comp.bank_ifsc,
    ].filter(Boolean).join('\n') : 'Please contact us if you need payment details.';

    return `Dear ${cust.name},

Greetings from ${comp.name || 'our team'}.

This is a gentle payment reminder regarding outstanding balance of ${money.format(totalDue)} for the following invoice(s):
${invoiceList}

${paymentDetails}

If payment has already been initiated, kindly disregard this notice. Thank you for your continued business.

Best regards,
${comp.name || 'Accounts Team'}`;
  };

  return (
    <div className="page register-page">
      {toast && <Toast message={toast.message} type={toast.type} />}

      <PageHeader
        title="Collections"
        actions={<button type="button" className="btn btn-ghost" onClick={loadWorkspace} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
        </button>}
      />

      <section className="card register-panel" aria-labelledby="collections-register-title">
        <h2 className="register-title" id="collections-register-title">Open invoices</h2>
      <div className="toolbar collections-filters">
        <div className="search-wrap">
          <Search size={15} aria-hidden="true" />
          <input className="input" type="search" aria-label="Search collections"
            placeholder="Search customer, invoice number or phone"
            value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <div className="collections-buckets" role="group" aria-label="Filter by age">
          {['ALL', '0-30', '31-60', '61-90', '90+'].map(bucket => (
            <button key={bucket} type="button" className="btn btn-ghost btn-sm"
              aria-pressed={bucketFilter === bucket} onClick={() => setBucketFilter(bucket)}>
              {bucket === 'ALL' ? 'All invoices' : `${bucket} days`}
            </button>
          ))}
        </div>
      </div>

      {/* Invoices Table */}
      {loading ? (
        <div style={{ padding: '40px', textAlign: 'center', color: 'var(--stone)' }}>
          <RefreshCw size={24} className="spin" style={{ margin: '0 auto 12px' }} />
          Loading collections...
        </div>
      ) : loadError ? <p className="card card-pad" role="alert">{loadError}</p> : filteredInvoices.length === 0 ? (
        <div
          style={{
            padding: '48px 24px',
            textAlign: 'center',
            backgroundColor: 'var(--paper)',
            border: '1px dashed var(--line)',
            borderRadius: '8px',
          }}
        >
          <CheckCircle2 size={36} style={{ color: 'var(--success)', margin: '0 auto 12px' }} />
          <h3 style={{ fontSize: '16px', fontWeight: 600, marginBottom: '6px' }}>{data?.invoices?.length ? 'No matching invoices' : 'No open invoices'}</h3>
          <p style={{ fontSize: '13px', color: 'var(--stone)' }}>
            {data?.invoices?.length ? 'Try another search or age range.' : 'Outstanding sales invoices will appear here.'}
          </p>
        </div>
      ) : (
        <ul className="directory-rows">
          {filteredInvoices.map(inv => {
            const dueDate = new Date(inv.due_date || inv.invoice_date);
            const dateValid = !Number.isNaN(dueDate.getTime());
            const status = inv.days_overdue > 0 ? `${inv.days_overdue}d overdue` : inv.due_date ? 'Open' : 'Due on receipt';
            return <li className="directory-row collection-row" key={inv.id}>
              {dateValid ? <time dateTime={inv.due_date || inv.invoice_date} className="collection-date">
                <small>{monthName.format(dueDate)}</small><strong>{dueDate.getUTCDate()}</strong>
              </time> : <span className="collection-date">—</span>}
              <div className="directory-identity">
                <strong>{inv.customer_name}</strong>
                <div className="directory-details">
                  <span>{inv.invoice_no}</span>
                  <span className={inv.days_overdue > 0 ? 'collection-overdue' : undefined}>{status}</span>
                  {(inv.customer_phone || inv.customer_email) && <span>{inv.customer_phone || inv.customer_email}</span>}
                </div>
              </div>
              <div className="directory-price">
                <strong>{money.format(inv.balance)}</strong>
                {Number(inv.grand_total) !== Number(inv.balance) && <small>of {money.format(inv.grand_total)}</small>}
              </div>
              <div className="directory-actions">
                <button type="button" className="btn btn-ghost btn-sm" disabled={!inv.customer_id}
                  title={!inv.customer_id ? 'Statement needs a linked customer on this invoice' : 'Open customer statement'}
                  onClick={() => setSelectedCustomerId(inv.customer_id)}>Statement</button>
                <button type="button" className="btn btn-accent btn-sm" onClick={() => {
                  const customer = { id: inv.customer_id, name: inv.customer_name || 'customer', phone: inv.customer_phone, email: inv.customer_email };
                  const invoices = inv.customer_id ? data.invoices.filter(item => item.customer_id === inv.customer_id) : [inv];
                  setReminderCustomer({ customer, invoices });
                }}>Reminder</button>
              </div>
            </li>;
          })}
        </ul>
      )}
      </section>

      {data && !loadError && <div className="collections-summary" aria-label="Accounts receivable by age">
        {[
          ['ALL', 'Total receivables', totalOutstanding],
          ['0-30', '0–30 days', buckets['0-30']],
          ['31-60', '31–60 days', buckets['31-60']],
          ['61-90', '61–90 days', buckets['61-90']],
          ['90+', '90+ days', buckets['90+']],
        ].map(([key, label, amount]) => (
          <div key={key} className="card collections-metric">
            <span>{label}</span>
            <strong>{money.format(amount / 100)}</strong>
          </div>
        ))}
      </div>}

      <Modal open={Boolean(selectedCustomerId)} onClose={closeStatement} title="Customer statement" size="modal-lg"
        subtitle={customerStatement?.customer?.name}
        footer={<button type="button" className="btn btn-ghost" onClick={closeStatement}>Close</button>}>
              {loadingStatement || !customerStatement ? (
                <div style={{ padding: '40px', textAlign: 'center', color: 'var(--stone)' }}>
                  <RefreshCw size={24} className="spin" style={{ margin: '0 auto 12px' }} />
                  Loading customer ledger...
                </div>
              ) : (
                <div>
                  <h4 style={{ fontSize: '13px', fontWeight: 600, marginBottom: '8px' }}>Unpaid Invoices</h4>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', marginBottom: '20px' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--line)', backgroundColor: 'var(--paper-2)', color: 'var(--stone)' }}>
                          <th style={{ padding: '8px' }}>Invoice No</th>
                          <th style={{ padding: '8px' }}>Date</th>
                          <th style={{ padding: '8px' }}>Due Date</th>
                          <th style={{ padding: '8px', textAlign: 'right' }}>Total</th>
                          <th style={{ padding: '8px', textAlign: 'right' }}>Paid</th>
                          <th style={{ padding: '8px', textAlign: 'right' }}>Balance</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(customerStatement?.openInvoices || []).map((i) => (
                          <tr key={i.id} style={{ borderBottom: '1px solid var(--line)' }}>
                            <td style={{ padding: '8px', fontFamily: 'monospace' }}>{i.invoice_no}</td>
                            <td style={{ padding: '8px' }}>{i.invoice_date}</td>
                            <td style={{ padding: '8px' }}>{i.due_date || '—'}</td>
                            <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace' }}>₹{Number(i.grand_total).toFixed(2)}</td>
                            <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace' }}>₹{Number(i.paid_amount).toFixed(2)}</td>
                            <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600, color: 'var(--danger)' }}>
                              ₹{Number(i.balance).toFixed(2)}
                            </td>
                          </tr>
                        ))}
                        {(customerStatement?.openInvoices || []).length === 0 && (
                          <tr><td colSpan={6} style={{ padding: '16px', textAlign: 'center', color: 'var(--stone)' }}>No unpaid invoices.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <h4 style={{ fontSize: '13px', fontWeight: 600, marginBottom: '8px' }}>Ledger Activity</h4>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--line)', backgroundColor: 'var(--paper-2)', color: 'var(--stone)' }}>
                          <th style={{ padding: '8px' }}>Date</th>
                          <th style={{ padding: '8px' }}>Particulars</th>
                          <th style={{ padding: '8px', textAlign: 'right' }}>Debit (₹)</th>
                          <th style={{ padding: '8px', textAlign: 'right' }}>Credit (₹)</th>
                          <th style={{ padding: '8px', textAlign: 'right' }}>Balance (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(customerStatement?.entries || []).map((e) => (
                          <tr key={e.id} style={{ borderBottom: '1px solid var(--line)' }}>
                            <td style={{ padding: '8px' }}>{e.entry_date}</td>
                            <td style={{ padding: '8px' }}>{e.particulars}</td>
                            <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace' }}>{e.debit ? Number(e.debit).toFixed(2) : '—'}</td>
                            <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace' }}>{e.credit ? Number(e.credit).toFixed(2) : '—'}</td>
                            <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>
                              {Number(e.balance).toFixed(2)}
                            </td>
                          </tr>
                        ))}
                        {(customerStatement?.entries || []).length === 0 && (
                          <tr><td colSpan={5} style={{ padding: '16px', textAlign: 'center', color: 'var(--stone)' }}>No ledger activity.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
      </Modal>
      {reminderCustomer && <Modal open onClose={() => setReminderCustomer(null)} title="Payment reminder"
        subtitle={'Review the message for ' + reminderCustomer.customer.name + ' before copying it.'}
        footer={<>
          <button type="button" className="btn btn-ghost" onClick={() => setReminderCustomer(null)}>Close</button>
          <button type="button" className="btn btn-accent"
            onClick={() => handleCopyReminder(generateReminderText(reminderCustomer.customer, reminderCustomer.invoices))}>
            <Copy size={14} /> Copy reminder
          </button>
        </>}>
        <textarea className="textarea reminder-message" aria-label="Payment reminder text" readOnly rows={12}
          value={generateReminderText(reminderCustomer.customer, reminderCustomer.invoices)} />
      </Modal>}
    </div>
  );
}
