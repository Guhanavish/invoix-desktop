import React, { useState, useEffect, useCallback } from 'react';
import { Wallet, Plus, Search } from 'lucide-react';

const formatCurrency = (val) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);

export default function Ledger() {
  const [entries, setEntries] = useState([]);
  const [balances, setBalances] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [selectedCustomer, setSelectedCustomer] = useState('');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const [entryForm, setEntryForm] = useState({ customer_id: '', entry_date: new Date().toISOString().slice(0, 10), particulars: '', debit: '', credit: '' });

  const companyId = localStorage.getItem('activeCompanyId');

  const loadBalances = useCallback(async () => {
    const data = await window.electronAPI?.getLedgerBalances(companyId);
    setBalances(data || []);
  }, [companyId]);

  const loadEntries = useCallback(async () => {
    const filters = { company_id: companyId };
    if (selectedCustomer) filters.customer_id = selectedCustomer;
    if (search) filters.search = search;
    if (fromDate) filters.from = fromDate;
    if (toDate) filters.to = toDate;
    const data = await window.electronAPI?.getLedgerEntries(filters);
    setEntries(data || []);
  }, [companyId, selectedCustomer, search, fromDate, toDate]);

  const loadCustomers = useCallback(async () => {
    const data = await window.electronAPI?.getCustomers();
    setCustomers(data || []);
  }, []);

  useEffect(() => { loadBalances(); loadCustomers(); }, [loadBalances, loadCustomers]);
  useEffect(() => { loadEntries(); }, [loadEntries]);

  const handleAddEntry = async () => {
    if (!entryForm.customer_id) { setToast({ message: 'Select a customer', severity: 'error' }); setTimeout(() => setToast(null), 4000); return; }
    if (!entryForm.debit && !entryForm.credit) { setToast({ message: 'Enter debit or credit amount', severity: 'error' }); setTimeout(() => setToast(null), 4000); return; }
    await window.electronAPI?.addLedgerEntry({
      company_id: parseInt(companyId), customer_id: parseInt(entryForm.customer_id),
      entry_date: entryForm.entry_date, particulars: entryForm.particulars,
      debit: parseFloat(entryForm.debit) || 0, credit: parseFloat(entryForm.credit) || 0,
    });
    setDialogOpen(false);
    setEntryForm({ customer_id: '', entry_date: new Date().toISOString().slice(0, 10), particulars: '', debit: '', credit: '' });
    loadEntries(); loadBalances();
    setToast({ message: 'Entry added', severity: 'success' }); setTimeout(() => setToast(null), 4000);
  };

  const runningBalances = [];
  let running = 0;
  entries.forEach(e => { running += e.debit - e.credit; runningBalances.push(running); });

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Wallet size={24} color="var(--accent)" />
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700 }}>Ledger</h1>
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => setDialogOpen(true)}><Plus size={14} /> Add Entry</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12, marginBottom: 20 }}>
        {balances.map((b) => (
          <div key={b.id} className="card card-pad" style={{ cursor: 'pointer', borderLeft: `4px solid ${b.balance >= 0 ? 'var(--success)' : 'var(--danger)'}` }}
            onClick={() => setSelectedCustomer(b.id)}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>{b.name}</div>
            {b.gstin && <div style={{ fontSize: 12, color: 'var(--stone-light)', marginBottom: 8 }}>GSTIN: {b.gstin}</div>}
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
              <div><div style={{ fontSize: 10, fontFamily: 'var(--font-mono)', textTransform: 'uppercase', color: 'var(--stone-light)' }}>Debit</div><div style={{ fontWeight: 600, color: 'var(--danger)', fontFamily: 'var(--font-mono)', fontSize: 12 }}>₹ {formatCurrency(b.total_debit)}</div></div>
              <div><div style={{ fontSize: 10, fontFamily: 'var(--font-mono)', textTransform: 'uppercase', color: 'var(--stone-light)' }}>Credit</div><div style={{ fontWeight: 600, color: 'var(--success)', fontFamily: 'var(--font-mono)', fontSize: 12 }}>₹ {formatCurrency(b.total_credit)}</div></div>
              <div><div style={{ fontSize: 10, fontFamily: 'var(--font-mono)', textTransform: 'uppercase', color: 'var(--stone-light)' }}>Balance</div><div style={{ fontWeight: 700, color: b.balance >= 0 ? 'var(--success)' : 'var(--danger)', fontFamily: 'var(--font-mono)', fontSize: 12 }}>{b.balance >= 0 ? 'Dr' : 'Cr'} ₹ {formatCurrency(Math.abs(b.balance))}</div></div>
            </div>
          </div>
        ))}
        {balances.length === 0 && <div className="card card-pad" style={{ gridColumn: '1 / -1', textAlign: 'center', padding: 32, color: 'var(--stone)' }}>No ledger entries yet. Create invoices or add manual entries.</div>}
      </div>

      <div className="card" style={{ overflow: 'hidden' }}>
        <div style={{ padding: 12, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 14, flex: 1 }}>Entry Details</span>
          <div style={{ position: 'relative', width: 200 }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--stone-light)' }} />
            <input className="input" placeholder="Search entries..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ paddingLeft: 32 }} />
          </div>
          <select className="select" style={{ width: 200 }} value={selectedCustomer} onChange={(e) => setSelectedCustomer(e.target.value)}>
            <option value="">All Customers</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input className="input" type="date" style={{ width: 150 }} value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <input className="input" type="date" style={{ width: 150 }} value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </div>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Date</th><th>Customer</th><th>Particulars</th><th style={{ textAlign: 'right' }}>Debit (₹)</th><th style={{ textAlign: 'right' }}>Credit (₹)</th><th style={{ textAlign: 'right' }}>Balance (₹)</th></tr>
            </thead>
            <tbody>
              {entries.map((e, idx) => (
                <tr key={e.id}>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{e.entry_date}</td>
                  <td style={{ fontWeight: 500 }}>{e.customer_name}</td>
                  <td>{e.particulars} {e.reference_type === 'invoice' && <span className="badge badge-neutral" style={{ marginLeft: 6 }}>Invoice</span>}</td>
                  <td style={{ textAlign: 'right', color: 'var(--danger)', fontWeight: e.debit > 0 ? 600 : 400, fontFamily: 'var(--font-mono)' }}>{e.debit > 0 ? formatCurrency(e.debit) : '-'}</td>
                  <td style={{ textAlign: 'right', color: 'var(--success)', fontWeight: e.credit > 0 ? 600 : 400, fontFamily: 'var(--font-mono)' }}>{e.credit > 0 ? formatCurrency(e.credit) : '-'}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: runningBalances[idx] >= 0 ? 'var(--success)' : 'var(--danger)', fontFamily: 'var(--font-mono)' }}>{runningBalances[idx] >= 0 ? 'Dr ' : 'Cr '}{formatCurrency(Math.abs(runningBalances[idx]))}</td>
                </tr>
              ))}
              {entries.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--stone)' }}>{search || selectedCustomer || fromDate ? 'No matching entries' : 'No ledger entries found'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {dialogOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}
          onClick={() => setDialogOpen(false)}>
          <div className="card" style={{ padding: 24, width: '100%', maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700, marginBottom: 16 }}>Add Manual Ledger Entry</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="field" style={{ gridColumn: '1 / -1' }}><label>Customer *</label>
                <select className="select" value={entryForm.customer_id} onChange={(e) => setEntryForm({ ...entryForm, customer_id: e.target.value })}>
                  <option value="">Select Customer</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></div>
              <div className="field"><label>Date</label><input className="input" type="date" value={entryForm.entry_date} onChange={(e) => setEntryForm({ ...entryForm, entry_date: e.target.value })} /></div>
              <div className="field"><label>Particulars</label><input className="input" value={entryForm.particulars} onChange={(e) => setEntryForm({ ...entryForm, particulars: e.target.value })} /></div>
              <div className="field"><label>Debit Amount (₹)</label><input className="input" type="number" value={entryForm.debit} onChange={(e) => setEntryForm({ ...entryForm, debit: e.target.value })} /></div>
              <div className="field"><label>Credit Amount (₹)</label><input className="input" type="number" value={entryForm.credit} onChange={(e) => setEntryForm({ ...entryForm, credit: e.target.value })} /></div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn btn-ghost" onClick={() => setDialogOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleAddEntry}>Add Entry</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={toast.severity === 'error' ? 'toast toast-error' : 'toast'}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
