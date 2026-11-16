import React, { useState, useEffect, useCallback } from 'react';
import { Wallet, Plus, Search, Users, ArrowDownLeft, ArrowUpRight, Scale } from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Modal from '../components/Modal';
import Toast from '../components/Toast';
import EmptyState from '../components/EmptyState';

const formatCurrency = (val) =>
  new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);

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
  const [saving, setSaving] = useState(false);
  const [entryForm, setEntryForm] = useState({
    customer_id: '',
    entry_date: new Date().toISOString().slice(0, 10),
    particulars: '',
    debit: '',
    credit: '',
  });

  const companyId = localStorage.getItem('activeCompanyId');

  const showToast = (message, severity = 'success') => {
    setToast({ message, severity });
    setTimeout(() => setToast(null), 4000);
  };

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

  useEffect(() => {
    loadBalances();
    loadCustomers();
  }, [loadBalances, loadCustomers]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  const handleAddEntry = async (event) => {
    event?.preventDefault();
    if (!entryForm.customer_id) {
      showToast('Select a customer', 'error');
      return;
    }
    if (!entryForm.debit && !entryForm.credit) {
      showToast('Enter a debit or credit amount', 'error');
      return;
    }
    setSaving(true);
    try {
      await window.electronAPI?.addLedgerEntry({
        company_id: parseInt(companyId),
        customer_id: parseInt(entryForm.customer_id),
        entry_date: entryForm.entry_date,
        particulars: entryForm.particulars,
        debit: parseFloat(entryForm.debit) || 0,
        credit: parseFloat(entryForm.credit) || 0,
      });
      setDialogOpen(false);
      setEntryForm({
        customer_id: '',
        entry_date: new Date().toISOString().slice(0, 10),
        particulars: '',
        debit: '',
        credit: '',
      });
      loadEntries();
      loadBalances();
      showToast('Ledger entry added.');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const runningBalances = [];
  let running = 0;
  entries.forEach((entry) => {
    running += entry.debit - entry.credit;
    runningBalances.push(running);
  });

  const hasFilters = search || selectedCustomer || fromDate || toDate;

  const totalDebit = balances.reduce((sum, balance) => sum + Number(balance.total_debit || 0), 0);
  const totalCredit = balances.reduce((sum, balance) => sum + Number(balance.total_credit || 0), 0);
  const net = totalDebit - totalCredit;

  return (
    <div className="page">
      <PageHeader
        icon={Wallet}
        title="Ledger"
        subtitle="Party-wise balances and the complete double-entry movement history."
        actions={
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setDialogOpen(true)}>
            <Plus size={14} /> Add Entry
          </button>
        }
      />

      <FolioStrip
        items={[
          {
            label: 'Parties',
            value: balances.length,
            meta: 'With ledger movement',
            icon: Users,
            accent: true,
          },
          {
            label: 'Total debit',
            value: `₹${formatCurrency(totalDebit)}`,
            meta: 'Dr side of the book',
            icon: ArrowDownLeft,
          },
          {
            label: 'Total credit',
            value: `₹${formatCurrency(totalCredit)}`,
            meta: 'Cr side of the book',
            icon: ArrowUpRight,
          },
          {
            label: 'Net position',
            value: Math.abs(net) < 0.005 ? 'Balanced' : `${net > 0 ? 'Dr' : 'Cr'} ₹${formatCurrency(Math.abs(net))}`,
            meta: Math.abs(net) < 0.005 ? 'Both sides agree' : net > 0 ? 'Receivable overall' : 'Payable overall',
            icon: Scale,
          },
        ]}
      />

      {balances.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title="No ledger balances yet"
          subtitle="Create invoices or add a manual entry to start the ledger."
        />
      ) : (
        <div className="balance-grid">
          {balances.map((balance) => {
            const isSelected = String(selectedCustomer) === String(balance.id);
            return (
              <button
                type="button"
                key={balance.id}
                className="stat-card balance-card"
                aria-pressed={isSelected}
                onClick={() => setSelectedCustomer(isSelected ? '' : String(balance.id))}
              >
                <div className="strong">{balance.name}</div>
                {balance.gstin && <div className="small text-muted mono">GSTIN: {balance.gstin}</div>}
                <div className="balance-row">
                  <div>
                    <div className="stat-label">Debit</div>
                    <div className="stat-value-sm text-danger">₹ {formatCurrency(balance.total_debit)}</div>
                  </div>
                  <div>
                    <div className="stat-label">Credit</div>
                    <div className="stat-value-sm text-success">₹ {formatCurrency(balance.total_credit)}</div>
                  </div>
                  <div>
                    <div className="stat-label">Balance</div>
                    <div className={`stat-value-sm ${balance.balance >= 0 ? 'text-success' : 'text-danger'}`}>
                      {balance.balance >= 0 ? 'Dr' : 'Cr'} ₹ {formatCurrency(Math.abs(balance.balance))}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      <div className="toolbar">
        <div className="filter-grid">
          <div className="search-wrap">
            <Search size={15} />
            <input
              className="input"
              placeholder="Search entries..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search ledger entries"
            />
          </div>
          <select
            className="select"
            value={selectedCustomer}
            onChange={(e) => setSelectedCustomer(e.target.value)}
            aria-label="Filter by customer"
          >
            <option value="">All Customers</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>{customer.name}</option>
            ))}
          </select>
          <input
            className="input"
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="From date"
          />
          <input
            className="input"
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="To date"
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => { setSearch(''); setSelectedCustomer(''); setFromDate(''); setToDate(''); }}
            disabled={!hasFilters}
          >
            Clear
          </button>
        </div>
        <span className="toolbar-meta">{entries.length} {entries.length === 1 ? 'entry' : 'entries'}</span>
      </div>

      <div className="table-card">
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Date</th>
                <th>Customer</th>
                <th>Particulars</th>
                <th className="num">Debit (₹)</th>
                <th className="num">Credit (₹)</th>
                <th className="num">Balance (₹)</th>
              </tr>
            </thead>
            <tbody>
              {entries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="tbl-empty">
                    {hasFilters ? 'No matching ledger entries.' : 'No ledger entries found.'}
                  </td>
                </tr>
              ) : (
                entries.map((entry, index) => (
                  <tr key={entry.id}>
                    <td className="mono">{entry.entry_date}</td>
                    <td className="strong">{entry.customer_name}</td>
                    <td>
                      {entry.particulars}{' '}
                      {entry.reference_type === 'invoice' && (
                        <span className="badge badge-neutral">Invoice</span>
                      )}
                    </td>
                    <td className={`num mono ${entry.debit > 0 ? 'text-danger strong' : ''}`}>
                      {entry.debit > 0 ? formatCurrency(entry.debit) : '—'}
                    </td>
                    <td className={`num mono ${entry.credit > 0 ? 'text-success strong' : ''}`}>
                      {entry.credit > 0 ? formatCurrency(entry.credit) : '—'}
                    </td>
                    <td className={`num mono strong ${runningBalances[index] >= 0 ? 'text-success' : 'text-danger'}`}>
                      {runningBalances[index] >= 0 ? 'Dr ' : 'Cr '}
                      {formatCurrency(Math.abs(runningBalances[index]))}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title="Add Manual Ledger Entry"
        subtitle="Use manual entries for opening balances, adjustments, and non-invoice movements."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDialogOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="ledger-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Add Entry'}
            </button>
          </>
        }
      >
        <form id="ledger-form" onSubmit={handleAddEntry} className="form-grid">
          <div className="field span-2">
            <label htmlFor="ledger-customer">Customer *</label>
            <select
              id="ledger-customer"
              className="select"
              value={entryForm.customer_id}
              onChange={(e) => setEntryForm({ ...entryForm, customer_id: e.target.value })}
              required
            >
              <option value="">Select Customer</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>{customer.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ledger-date">Date</label>
            <input
              id="ledger-date"
              className="input"
              type="date"
              value={entryForm.entry_date}
              onChange={(e) => setEntryForm({ ...entryForm, entry_date: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ledger-particulars">Particulars</label>
            <input
              id="ledger-particulars"
              className="input"
              value={entryForm.particulars}
              onChange={(e) => setEntryForm({ ...entryForm, particulars: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ledger-debit">Debit Amount (₹)</label>
            <input
              id="ledger-debit"
              className="input mono"
              type="number"
              step="any"
              value={entryForm.debit}
              onChange={(e) => setEntryForm({ ...entryForm, debit: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ledger-credit">Credit Amount (₹)</label>
            <input
              id="ledger-credit"
              className="input mono"
              type="number"
              step="any"
              value={entryForm.credit}
              onChange={(e) => setEntryForm({ ...entryForm, credit: e.target.value })}
            />
          </div>
        </form>
      </Modal>

      <Toast message={toast?.message} type={toast?.severity === 'error' ? 'error' : 'success'} />
    </div>
  );
}
