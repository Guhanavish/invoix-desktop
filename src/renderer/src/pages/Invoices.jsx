import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Trash2, Search, FileText, IndianRupee, CheckCircle2, AlertTriangle } from 'lucide-react';
import InvoiceStatus from '../components/InvoiceStatus';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import ConfirmDialog from '../components/ConfirmDialog';
import Toast from '../components/Toast';

export default function Invoices() {
  const formatDate = (dateStr) => {
    if (!dateStr) return '';
    const p = String(dateStr).slice(0, 10).split('-');
    return p.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : dateStr;
  };
  const [invoices, setInvoices] = useState([]);
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [toast, setToast] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const navigate = useNavigate();

  const load = useCallback(() => {
    const filters = {};
    if (search) filters.search = search;
    if (from) filters.from = from;
    if (to) filters.to = to;
    if (typeFilter) filters.type = typeFilter;
    const cid = localStorage.getItem('activeCompanyId');
    if (cid) filters.company_id = parseInt(cid);
    window.electronAPI?.getInvoices(filters).then(setInvoices);
  }, [search, from, to, typeFilter]);

  useEffect(() => { load(); }, [load]);

  const showToast = (message, severity = 'success') => {
    setToast({ message, severity });
    setTimeout(() => setToast(null), 4000);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await window.electronAPI?.deleteInvoice(deleteTarget.id);
      showToast(`Invoice ${deleteTarget.invoice_no} deleted.`);
      setDeleteTarget(null);
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const formatCurrency = (val) =>
    new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);

  const hasFilters = search || from || to || typeFilter;

  const today = new Date().toISOString().slice(0, 10);
  const pressedValue = invoices.reduce((sum, invoice) => sum + Number(invoice.grand_total || 0), 0);
  const collectedValue = invoices.reduce((sum, invoice) => sum + Number(invoice.paid_amount || 0), 0);
  const overdueCount = invoices.filter((invoice) => {
    const due = invoice.due_date ? String(invoice.due_date).slice(0, 10) : '';
    const outstanding = Number(invoice.grand_total || 0) - Number(invoice.paid_amount || 0);
    return due && due < today && outstanding > 0.005;
  }).length;

  return (
    <div className="page register-page">
      <PageHeader
        icon={FileText}
        title={<>Invoice <em>register</em></>}
        actions={
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/invoices/new')}>
            <Plus size={14} /> New Invoice
          </button>
        }
      />

      <section className="card register-panel" aria-labelledby="invoices-register-title">
        <h2 className="register-title" id="invoices-register-title">All invoices</h2>
      <div className="toolbar">
        <div className="filter-grid">
          <div className="search-wrap">
            <Search size={15} />
            <input
              className="input"
              placeholder="Search invoice number or customer..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search invoices"
            />
          </div>
          <select
            className="select"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by voucher type"
          >
            <option value="">All Types</option>
            <option value="Sales">Sales</option>
            <option value="Purchase">Purchase</option>
          </select>
          <input
            className="input"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            aria-label="From date"
          />
          <input
            className="input"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            aria-label="To date"
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => { setSearch(''); setFrom(''); setTo(''); setTypeFilter(''); }}
            disabled={!hasFilters}
          >
            Clear
          </button>
        </div>
        <span className="toolbar-meta">{invoices.length} {invoices.length === 1 ? 'invoice' : 'invoices'}</span>
      </div>

        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Customer</th>
                <th>Status</th>
                <th className="num">Amount</th>
                <th className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {invoices.length === 0 ? (
                <tr>
                  <td colSpan={5} className="tbl-empty">
                    No invoices found{hasFilters ? ' for the current filters' : ''}.
                  </td>
                </tr>
              ) : (
                invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td>
                      <button type="button" className="atelier-invoice-link mono strong" onClick={() => navigate(`/invoices/${invoice.id}`)}>{invoice.invoice_no}</button>
                      <small className="record-detail">{formatDate(invoice.invoice_date)} · {invoice.type || 'Sales'}</small>
                    </td>
                    <td>{invoice.customer_name}</td>
                    <td className="register-status">
                      <InvoiceStatus invoice={invoice} />
                      <div className="register-statutory">
                      {invoice.einvoice_status === 'REGISTERED' || (invoice.irn && invoice.einvoice_status !== 'FAILED') ? (
                        <span className="badge badge-success" title={`IRN: ${invoice.einvoice_irn || invoice.irn}`}>
                          Registered (IRN)
                        </span>
                      ) : invoice.einvoice_status === 'QUEUED' ? (
                        <span className="badge badge-warn">Queued</span>
                      ) : invoice.einvoice_status === 'FAILED' ? (
                        <span className="badge badge-danger" title={invoice.einvoice_error || 'Portal error'}>
                          Failed — retry
                        </span>
                      ) : (
                        <span className="badge badge-info">Not registered</span>
                      )}
                      </div>
                    </td>
                    <td className="num mono strong">₹{formatCurrency(invoice.grand_total)}</td>
                    <td className="num">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm text-danger"
                        onClick={() => setDeleteTarget(invoice)}
                        aria-label={`Delete invoice ${invoice.invoice_no}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <FolioStrip
        items={[
          {
            label: 'Vouchers',
            value: invoices.length,
            meta: hasFilters ? 'Filtered view' : 'All types on file',
            icon: FileText,
          },
          {
            label: 'Total invoiced',
            value: `₹${formatCurrency(pressedValue)}`,
            meta: 'Gross of tax',
            icon: IndianRupee,
            accent: true,
          },
          {
            label: 'Collected',
            value: `₹${formatCurrency(collectedValue)}`,
            meta: pressedValue > 0 ? `${Math.round((collectedValue / pressedValue) * 100)}% of total` : 'No receipts yet',
            icon: CheckCircle2,
          },
          {
            label: 'Overdue',
            value: overdueCount,
            meta: overdueCount ? 'Past the due date' : 'Nothing past due',
            icon: AlertTriangle,
          },
        ]}
      />


      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete invoice?"
        message={
          deleteTarget
            ? `This permanently removes invoice ${deleteTarget.invoice_no} and its ledger postings. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete Invoice"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <Toast message={toast?.message} type={toast?.severity === 'error' ? 'error' : 'success'} />
    </div>
  );
}
