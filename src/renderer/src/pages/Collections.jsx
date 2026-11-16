import React, { useState, useEffect, useMemo } from 'react';
import {
  DollarSign,
  Clock,
  AlertTriangle,
  FileText,
  Search,
  Filter,
  Download,
  Copy,
  ExternalLink,
  ChevronRight,
  RefreshCw,
  Info,
  CheckCircle2,
  X,
  Phone,
  Mail,
  Building2,
  Send,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import Toast from '../components/Toast';

export default function Collections() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(null);
  const [search, setSearch] = useState('');
  const [bucketFilter, setBucketFilter] = useState('ALL');

  // Drilldown & Reminder state
  const [selectedCustomerId, setSelectedCustomerId] = useState(null);
  const [customerStatement, setCustomerStatement] = useState(null);
  const [loadingStatement, setLoadingStatement] = useState(false);
  const [reminderCustomer, setReminderCustomer] = useState(null);

  const loadWorkspace = async () => {
    try {
      setLoading(true);
      const res = await window.electronAPI.collectionsGetWorkspace({ companyId: 1 });
      setData(res || {});
    } catch (e) {
      setToast({ type: 'error', message: 'Failed to load collections: ' + e.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkspace();
  }, []);

  const openStatement = async (customerId) => {
    setSelectedCustomerId(customerId);
    try {
      setLoadingStatement(true);
      const res = await window.electronAPI.collectionsGetCustomerStatement({ companyId: 1, customerId });
      setCustomerStatement(res);
    } catch (e) {
      setToast({ type: 'error', message: 'Failed to load customer statement: ' + e.message });
      setSelectedCustomerId(null);
    } finally {
      setLoadingStatement(false);
    }
  };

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

  const buckets = data?.summary?.buckets || { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
  const totalOutstanding = data?.summary?.total_outstanding || 0;

  const handleCopyReminder = (text) => {
    navigator.clipboard.writeText(text);
    setToast({ type: 'success', message: 'Reminder message copied to clipboard.' });
  };

  const generateReminderText = (cust, invs) => {
    const comp = data?.company || {};
    const totalDue = invs.reduce((acc, i) => acc + (Number(i.balance) || 0), 0);
    const invoiceList = invs.map((i) => ` • Invoice #${i.invoice_no} (${i.invoice_date}): ₹${i.balance} (Due: ${i.due_date || 'immediate'})`).join('\n');

    return `Dear ${cust.name},

Greetings from ${comp.name || 'our team'}.

This is a gentle payment reminder regarding outstanding balance of ₹${totalDue.toFixed(2)} for the following invoice(s):
${invoiceList}

Please arrange settlement to our bank account:
Bank: ${comp.bank_name || 'HDFC Bank'}
Account: ${comp.bank_account || '—'}
IFSC: ${comp.bank_ifsc || '—'}

If payment has already been initiated, kindly disregard this notice. Thank you for your continued business.

Best regards,
${comp.name || 'Accounts Team'}`;
  };

  return (
    <div style={{ padding: '24px 32px', maxWidth: '1200px', margin: '0 auto', color: 'var(--ink)' }}>
      {toast && <Toast toast={toast} onDismiss={() => setToast(null)} />}

      <PageHeader
        title="Collections Workspace"
        subtitle="Aging analysis, customer ledger drilldown, and payment reminder preparation."
        badge="Feature J"
      >
        <button
          onClick={loadWorkspace}
          disabled={loading}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '8px 14px',
            backgroundColor: 'var(--paper)',
            border: '1px solid var(--border)',
            borderRadius: '6px',
            fontSize: '13px',
            fontWeight: 500,
            cursor: loading ? 'not-allowed' : 'pointer',
          }}
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </PageHeader>

      {/* Compliance / Policy Notice */}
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
          <strong style={{ color: 'var(--ink)' }}>Responsible Collections Policy: </strong>
          Invoix never sends automated or unsolicited messages without explicit approval. Reminders are prepared for preview and export so you maintain personal customer relationships and audit trails.
        </div>
      </div>

      {/* Aging Metric Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '16px', marginBottom: '24px' }}>
        <div style={{ padding: '16px', backgroundColor: 'var(--paper)', border: '1px solid var(--border)', borderRadius: '8px' }}>
          <div style={{ fontSize: '12px', color: 'var(--stone)', fontWeight: 500, marginBottom: '6px' }}>Total Receivables</div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--ink)' }}>₹{Number(totalOutstanding).toFixed(2)}</div>
          <div style={{ fontSize: '11px', color: 'var(--stone)', marginTop: '4px' }}>Across all open vouchers</div>
        </div>

        <div style={{ padding: '16px', backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px' }}>
          <div style={{ fontSize: '12px', color: '#166534', fontWeight: 500, marginBottom: '6px' }}>0–30 Days (Current)</div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: '#15803d' }}>₹{Number(buckets['0-30'] || 0).toFixed(2)}</div>
          <div style={{ fontSize: '11px', color: '#166534', marginTop: '4px' }}>Within normal terms</div>
        </div>

        <div style={{ padding: '16px', backgroundColor: '#fffbeb', border: '1px solid #fef3c7', borderRadius: '8px' }}>
          <div style={{ fontSize: '12px', color: '#92400e', fontWeight: 500, marginBottom: '6px' }}>31–60 Days</div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: '#b45309' }}>₹{Number(buckets['31-60'] || 0).toFixed(2)}</div>
          <div style={{ fontSize: '11px', color: '#92400e', marginTop: '4px' }}>First follow-up cycle</div>
        </div>

        <div style={{ padding: '16px', backgroundColor: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '8px' }}>
          <div style={{ fontSize: '12px', color: '#9a3412', fontWeight: 500, marginBottom: '6px' }}>61–90 Days</div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: '#c2410c' }}>₹{Number(buckets['61-90'] || 0).toFixed(2)}</div>
          <div style={{ fontSize: '11px', color: '#9a3412', marginTop: '4px' }}>Action required</div>
        </div>

        <div style={{ padding: '16px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px' }}>
          <div style={{ fontSize: '12px', color: '#991b1b', fontWeight: 500, marginBottom: '6px' }}>90+ Days Overdue</div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: '#dc2626' }}>₹{Number(buckets['90+'] || 0).toFixed(2)}</div>
          <div style={{ fontSize: '11px', color: '#991b1b', marginTop: '4px' }}>Critical collection</div>
        </div>
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, maxWidth: '360px', position: 'relative' }}>
          <Search size={14} style={{ position: 'absolute', left: '10px', color: 'var(--stone)' }} />
          <input
            type="text"
            placeholder="Search customer, invoice #, phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              width: '100%',
              padding: '8px 12px 8px 32px',
              border: '1px solid var(--border)',
              borderRadius: '6px',
              fontSize: '13px',
            }}
          />
        </div>

        <div style={{ display: 'flex', gap: '6px' }}>
          {['ALL', '0-30', '31-60', '61-90', '90+'].map((b) => (
            <button
              key={b}
              onClick={() => setBucketFilter(b)}
              style={{
                padding: '6px 12px',
                borderRadius: '6px',
                fontSize: '12px',
                fontWeight: 500,
                border: '1px solid var(--border)',
                backgroundColor: bucketFilter === b ? 'var(--accent)' : '#fff',
                color: bucketFilter === b ? '#fff' : 'var(--stone)',
                cursor: 'pointer',
              }}
            >
              {b === 'ALL' ? 'All Invoices' : `${b} Days`}
            </button>
          ))}
        </div>
      </div>

      {/* Invoices Table */}
      {loading ? (
        <div style={{ padding: '40px', textAlign: 'center', color: 'var(--stone)' }}>
          <RefreshCw size={24} className="animate-spin" style={{ margin: '0 auto 12px' }} />
          Loading collections...
        </div>
      ) : filteredInvoices.length === 0 ? (
        <div
          style={{
            padding: '48px 24px',
            textAlign: 'center',
            backgroundColor: 'var(--paper)',
            border: '1px dashed var(--border)',
            borderRadius: '8px',
          }}
        >
          <CheckCircle2 size={36} style={{ color: '#10b981', margin: '0 auto 12px' }} />
          <h3 style={{ fontSize: '16px', fontWeight: 600, marginBottom: '6px' }}>No overdue invoices found</h3>
          <p style={{ fontSize: '13px', color: 'var(--stone)' }}>
            All customer balances are settled or match the selected aging filter.
          </p>
        </div>
      ) : (
        <div style={{ backgroundColor: 'var(--paper)', border: '1px solid var(--border)', borderRadius: '8px', overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', backgroundColor: 'var(--table-header, #f9fafb)', color: 'var(--stone)' }}>
                <th style={{ padding: '12px 16px', fontWeight: 600 }}>Customer</th>
                <th style={{ padding: '12px 16px', fontWeight: 600 }}>Invoice #</th>
                <th style={{ padding: '12px 16px', fontWeight: 600 }}>Invoice Date</th>
                <th style={{ padding: '12px 16px', fontWeight: 600 }}>Due Date</th>
                <th style={{ padding: '12px 16px', fontWeight: 600 }}>Aging</th>
                <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>Grand Total</th>
                <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>Balance Due</th>
                <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredInvoices.map((inv) => (
                <tr key={inv.id} style={{ borderBottom: '1px solid var(--border)' }}>
                  <td style={{ padding: '14px 16px' }}>
                    <div style={{ fontWeight: 600, color: 'var(--ink)' }}>{inv.customer_name}</div>
                    <div style={{ fontSize: '11px', color: 'var(--stone)' }}>{inv.customer_phone || inv.customer_email || '—'}</div>
                  </td>
                  <td style={{ padding: '14px 16px', fontFamily: 'monospace', fontWeight: 500 }}>
                    {inv.invoice_no}
                  </td>
                  <td style={{ padding: '14px 16px' }}>{inv.invoice_date}</td>
                  <td style={{ padding: '14px 16px' }}>{inv.due_date || 'Immediate'}</td>
                  <td style={{ padding: '14px 16px' }}>
                    <span
                      style={{
                        display: 'inline-block',
                        padding: '2px 8px',
                        borderRadius: '12px',
                        fontSize: '11px',
                        fontWeight: 600,
                        backgroundColor:
                          inv.bucket === '90+'
                            ? '#fef2f2'
                            : inv.bucket === '61-90'
                            ? '#fff7ed'
                            : inv.bucket === '31-60'
                            ? '#fffbeb'
                            : '#f0fdf4',
                        color:
                          inv.bucket === '90+'
                            ? '#dc2626'
                            : inv.bucket === '61-90'
                            ? '#ea580c'
                            : inv.bucket === '31-60'
                            ? '#d97706'
                            : '#16a34a',
                      }}
                    >
                      {inv.days_overdue > 0 ? `${inv.days_overdue}d (${inv.bucket})` : 'Current'}
                    </span>
                  </td>
                  <td style={{ padding: '14px 16px', textAlign: 'right', fontFamily: 'monospace' }}>
                    ₹{Number(inv.grand_total).toFixed(2)}
                  </td>
                  <td style={{ padding: '14px 16px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#b91c1c' }}>
                    ₹{Number(inv.balance).toFixed(2)}
                  </td>
                  <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: '8px' }}>
                      <button
                        onClick={() => openStatement(inv.customer_id)}
                        style={{
                          padding: '6px 10px',
                          border: '1px solid var(--border)',
                          borderRadius: '4px',
                          backgroundColor: '#fff',
                          fontSize: '11px',
                          fontWeight: 500,
                          cursor: 'pointer',
                        }}
                      >
                        Statement
                      </button>
                      <button
                        onClick={() => {
                          const cust = { id: inv.customer_id, name: inv.customer_name, phone: inv.customer_phone, email: inv.customer_email };
                          const custInvoices = data.invoices.filter((i) => i.customer_id === inv.customer_id);
                          setReminderCustomer({ customer: cust, invoices: custInvoices });
                        }}
                        style={{
                          padding: '6px 10px',
                          border: 'none',
                          borderRadius: '4px',
                          backgroundColor: 'var(--accent)',
                          color: '#fff',
                          fontSize: '11px',
                          fontWeight: 500,
                          cursor: 'pointer',
                        }}
                      >
                        Reminder
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Customer Statement Drawer / Modal */}
      {selectedCustomerId && (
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
              maxWidth: '800px',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 24px', borderBottom: '1px solid var(--border)' }}>
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 600 }}>Customer Statement Drilldown</h3>
                <div style={{ fontSize: '12px', color: 'var(--stone)' }}>
                  {customerStatement?.customer?.name} ({customerStatement?.customer?.gstin || 'Unregistered'})
                </div>
              </div>
              <button onClick={closeStatement} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--stone)' }}>
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: '20px 24px', overflowY: 'auto', flex: 1 }}>
              {loadingStatement ? (
                <div style={{ padding: '40px', textAlign: 'center', color: 'var(--stone)' }}>
                  <RefreshCw size={24} className="animate-spin" style={{ margin: '0 auto 12px' }} />
                  Loading customer ledger...
                </div>
              ) : (
                <div>
                  <h4 style={{ fontSize: '13px', fontWeight: 600, marginBottom: '8px' }}>Unpaid Invoices</h4>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', marginBottom: '20px' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border)', backgroundColor: '#f9fafb', color: 'var(--stone)' }}>
                        <th style={{ padding: '8px' }}>Invoice No</th>
                        <th style={{ padding: '8px' }}>Date</th>
                        <th style={{ padding: '8px' }}>Due Date</th>
                        <th style={{ padding: '8px', textAlign: 'right' }}>Total</th>
                        <th style={{ padding: '8px', textAlign: 'right' }}>Paid</th>
                        <th style={{ padding: '8px', textAlign: 'right' }}>Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {customerStatement?.openInvoices?.map((i) => (
                        <tr key={i.id} style={{ borderBottom: '1px solid var(--border)' }}>
                          <td style={{ padding: '8px', fontFamily: 'monospace' }}>{i.invoice_no}</td>
                          <td style={{ padding: '8px' }}>{i.invoice_date}</td>
                          <td style={{ padding: '8px' }}>{i.due_date || '—'}</td>
                          <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace' }}>₹{Number(i.grand_total).toFixed(2)}</td>
                          <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace' }}>₹{Number(i.paid_amount).toFixed(2)}</td>
                          <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600, color: '#b91c1c' }}>
                            ₹{Number(i.balance).toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <h4 style={{ fontSize: '13px', fontWeight: 600, marginBottom: '8px' }}>Ledger Activity</h4>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border)', backgroundColor: '#f9fafb', color: 'var(--stone)' }}>
                        <th style={{ padding: '8px' }}>Date</th>
                        <th style={{ padding: '8px' }}>Particulars</th>
                        <th style={{ padding: '8px', textAlign: 'right' }}>Debit (₹)</th>
                        <th style={{ padding: '8px', textAlign: 'right' }}>Credit (₹)</th>
                        <th style={{ padding: '8px', textAlign: 'right' }}>Balance (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {customerStatement?.entries?.map((e) => (
                        <tr key={e.id} style={{ borderBottom: '1px solid var(--border)' }}>
                          <td style={{ padding: '8px' }}>{e.entry_date}</td>
                          <td style={{ padding: '8px' }}>{e.particulars}</td>
                          <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace' }}>{e.debit ? Number(e.debit).toFixed(2) : '—'}</td>
                          <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace' }}>{e.credit ? Number(e.credit).toFixed(2) : '—'}</td>
                          <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>
                            {Number(e.balance).toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div style={{ padding: '16px 24px', borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                onClick={closeStatement}
                style={{
                  padding: '8px 16px',
                  border: '1px solid var(--border)',
                  borderRadius: '6px',
                  backgroundColor: '#fff',
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payment Reminder Preview Modal */}
      {reminderCustomer && (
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
              maxWidth: '600px',
              padding: '24px',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 600 }}>Payment Reminder Preview</h3>
                <div style={{ fontSize: '12px', color: 'var(--stone)' }}>
                  Recipient: {reminderCustomer.customer.name}
                </div>
              </div>
              <button onClick={() => setReminderCustomer(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--stone)' }}>
                <X size={18} />
              </button>
            </div>

            <textarea
              readOnly
              rows={12}
              value={generateReminderText(reminderCustomer.customer, reminderCustomer.invoices)}
              style={{
                width: '100%',
                padding: '12px',
                border: '1px solid var(--border)',
                borderRadius: '6px',
                fontFamily: 'monospace',
                fontSize: '12px',
                lineHeight: '1.5',
                backgroundColor: '#f9fafb',
                resize: 'none',
              }}
            />

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '16px' }}>
              <span style={{ fontSize: '11px', color: 'var(--stone)', fontStyle: 'italic' }}>
                Note: Copy message to send manually via your email or messaging client.
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  onClick={() => setReminderCustomer(null)}
                  style={{
                    padding: '8px 14px',
                    border: '1px solid var(--border)',
                    borderRadius: '6px',
                    backgroundColor: '#fff',
                    fontSize: '12px',
                    cursor: 'pointer',
                  }}
                >
                  Close
                </button>
                <button
                  onClick={() => handleCopyReminder(generateReminderText(reminderCustomer.customer, reminderCustomer.invoices))}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 16px',
                    backgroundColor: 'var(--accent)',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  <Copy size={13} /> Copy Reminder
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
