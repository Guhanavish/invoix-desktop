import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Eye, Trash2, Search } from 'lucide-react';

export default function Invoices() {
  const [invoices, setInvoices] = useState([]);
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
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

  const handleDelete = async (id) => {
    if (window.confirm('Delete this invoice?')) {
      await window.electronAPI?.deleteInvoice(id);
      load();
    }
  };

  const formatCurrency = (val) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700 }}>Invoices</h1>
        <button className="btn btn-primary btn-sm" onClick={() => navigate('/invoices/new')}>
          <Plus size={14} /> New Invoice
        </button>
      </div>

      <div className="card" style={{ padding: 16, marginBottom: 16 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px 140px 140px 80px', gap: 10 }}>
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--stone-light)' }} />
            <input className="input" placeholder="Search..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ paddingLeft: 32 }} />
          </div>
          <select className="select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All Types</option><option value="Sales">Sales</option><option value="Purchase">Purchase</option>
          </select>
          <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <button className="btn btn-ghost btn-sm" onClick={() => { setSearch(''); setFrom(''); setTo(''); setTypeFilter(''); }}>Clear</button>
        </div>
      </div>

      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Type</th>
                <th>Invoice #</th>
                <th>Date</th>
                <th>Customer</th>
                <th>Statutory Status</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td><span className={`badge ${inv.type === 'Purchase' ? 'badge-unpaid' : 'badge-paid'}`}>{inv.type || 'Sales'}</span></td>
                  <td style={{ fontWeight: 600, fontFamily: 'var(--font-mono)', fontSize: 12 }}>{inv.invoice_no}</td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{inv.invoice_date}</td>
                  <td>{inv.customer_name}</td>
                  <td>
                    {inv.einvoice_status === 'REGISTERED' || (inv.irn && inv.einvoice_status !== 'FAILED') ? (
                      <span className="badge badge-paid" title={`IRN: ${inv.einvoice_irn || inv.irn}`}>
                        Registered (IRN)
                      </span>
                    ) : inv.einvoice_status === 'QUEUED' ? (
                      <span className="badge" style={{ background: '#fef3c7', color: '#92400e' }}>
                        Queued
                      </span>
                    ) : inv.einvoice_status === 'FAILED' ? (
                      <span className="badge badge-unpaid" title={inv.einvoice_error || 'Portal error'}>
                        Failed — retry
                      </span>
                    ) : (
                      <span className="badge" style={{ background: '#f3f4f6', color: '#6b7280' }}>
                        Not registered
                      </span>
                    )}
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.grand_total)}</td>
                  <td style={{ textAlign: 'center' }}>
                    <button className="btn btn-ghost btn-sm" style={{ padding: 6 }} onClick={() => navigate(`/invoices/${inv.id}`)}><Eye size={14} /></button>
                    <button className="btn btn-ghost btn-sm" style={{ padding: 6, color: 'var(--danger)' }} onClick={() => handleDelete(inv.id)}><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
              {invoices.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', padding: 32, color: 'var(--stone-light)' }}>No invoices found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
