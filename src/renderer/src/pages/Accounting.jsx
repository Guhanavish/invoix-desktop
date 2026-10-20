import React, { useState, useEffect } from 'react';
import { BookOpen, PlusCircle, CheckCircle2, AlertTriangle, FileSpreadsheet, RefreshCw, Upload, Download, ArrowRightLeft } from 'lucide-react';

const formatCurrency = (val) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);

export default function Accounting() {
  const [tab, setTab] = useState('vouchers'); // 'vouchers' | 'chart' | 'trial_balance' | 'day_book' | 'bank_recon' | 'legacy'
  const companyId = localStorage.getItem('activeCompanyId') || '1';

  // Common masters
  const [voucherTypes, setVoucherTypes] = useState([]);
  const [chart, setChart] = useState({ groups: [], ledgers: [] });
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState(null);

  // Voucher entry state
  const [selectedTypeKey, setSelectedTypeKey] = useState('SALES');
  const [voucherDate, setVoucherDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [partyId, setPartyId] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [narration, setNarration] = useState('');
  const [items, setItems] = useState([
    { product_id: '', description: '', quantity: 1, rate: 0, discount_percent: 0, gst_rate: 18 }
  ]);
  const [journalEntries, setJournalEntries] = useState([
    { ledger_id: '', debit: 0, credit: 0 },
    { ledger_id: '', debit: 0, credit: 0 }
  ]);

  // Trial balance & Day book state
  const [asOfDate, setAsOfDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [trialBalanceData, setTrialBalanceData] = useState(null);
  const [dayBookData, setDayBookData] = useState(null);

  // Bank recon state
  const [bankFileContent, setBankFileContent] = useState('');
  const [bankFormat, setBankFormat] = useState('MT940');
  const [reconResults, setReconResults] = useState(null);

  // Legacy XML state
  const [legacyXml, setLegacyXml] = useState('');
  const [importResult, setImportResult] = useState(null);

  // Reports catalogue state (§6.5)
  const [reportsList, setReportsList] = useState([]);
  const [selectedReportId, setSelectedReportId] = useState('trial-balance');
  const [reportResult, setReportResult] = useState(null);
  const [reportFromDate, setReportFromDate] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10));
  const [reportToDate, setReportToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reportLedgerId, setReportLedgerId] = useState('');

  // Load masters on mount
  useEffect(() => {
    loadMasters();
  }, [companyId]);

  async function loadMasters() {
    try {
      const [vts, ch, custs, prods] = await Promise.all([
        window.electronAPI?.getVoucherTypes?.(companyId) || [],
        window.electronAPI?.getChartOfAccounts?.(companyId) || { groups: [], ledgers: [] },
        window.electronAPI?.getCustomers?.() || [],
        window.electronAPI?.getProducts?.() || []
      ]);
      setVoucherTypes(vts || []);
      setChart(ch || { groups: [], ledgers: [] });
      setCustomers(custs || []);
      setProducts(prods || []);
    } catch (e) {
      console.error('Failed to load accounting masters:', e);
    }
  }

  // Load Trial Balance
  async function loadTrialBalance() {
    setLoading(true);
    try {
      const res = await window.electronAPI?.getTrialBalance?.({ companyId, asOfDate });
      setTrialBalanceData(res);
    } catch (e) {
      setMessage({ type: 'error', text: 'Error loading trial balance: ' + e.message });
    } finally {
      setLoading(false);
    }
  }

  // Load Day Book
  async function loadDayBook() {
    setLoading(true);
    try {
      const res = await window.electronAPI?.getDayBook?.({ companyId, date: asOfDate });
      setDayBookData(res);
    } catch (e) {
      setMessage({ type: 'error', text: 'Error loading day book: ' + e.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (tab === 'trial_balance') loadTrialBalance();
    if (tab === 'day_book') loadDayBook();
  }, [tab, asOfDate]);

  // Selected voucher type object
  const currentVt = voucherTypes.find(v => v.internal_key === selectedTypeKey) || voucherTypes[0] || {};
  const requiresItems = Boolean(currentVt.requires_items);

  // Compute live totals for item vouchers
  const subTotal = items.reduce((acc, itm) => acc + (Number(itm.quantity || 0) * Number(itm.rate || 0) * (1 - (Number(itm.discount_percent || 0) / 100))), 0);
  const taxTotal = items.reduce((acc, itm) => {
    const lineTaxable = Number(itm.quantity || 0) * Number(itm.rate || 0) * (1 - (Number(itm.discount_percent || 0) / 100));
    return acc + (lineTaxable * Number(itm.gst_rate || 0) / 100);
  }, 0);
  const grandTotal = subTotal + taxTotal;

  // Journal entry totals
  const journalDebitTotal = journalEntries.reduce((s, e) => s + Number(e.debit || 0), 0);
  const journalCreditTotal = journalEntries.reduce((s, e) => s + Number(e.credit || 0), 0);
  const isJournalBalanced = Math.abs(journalDebitTotal - journalCreditTotal) < 0.01;

  // Submit Voucher
  async function handleSubmitVoucher(e) {
    e.preventDefault();
    setLoading(true);
    setMessage(null);
    try {
      let payload = {
        company_id: Number(companyId),
        voucher_type_id: currentVt.id,
        voucher_type_key: currentVt.internal_key,
        voucher_date: voucherDate,
        party_id: partyId ? Number(partyId) : 0,
        reference_no: referenceNo,
        narration
      };

      if (requiresItems) {
        payload.items = items.map(itm => ({
          product_id: itm.product_id ? Number(itm.product_id) : 0,
          description: itm.description,
          quantity: Number(itm.quantity),
          rate: Number(itm.rate),
          discount_percent: Number(itm.discount_percent || 0),
          gst_rate: Number(itm.gst_rate || 0),
          godown_id: 1
        }));
      } else {
        // Direct journal / payment / receipt
        if (!isJournalBalanced) {
          throw new Error(`Double-entry unbalanced: Debits ₹${journalDebitTotal.toFixed(2)} ≠ Credits ₹${journalCreditTotal.toFixed(2)}`);
        }
        payload.entries = journalEntries.filter(e => e.ledger_id && (e.debit > 0 || e.credit > 0));
        payload.grand_total = journalDebitTotal;
      }

      const res = await window.electronAPI?.createVoucher?.(payload);
      setMessage({ type: 'success', text: `Voucher ${res.voucher_no} created and balanced successfully! (Entries: ${res.entries_count})` });
      // Reset form
      setReferenceNo('');
      setNarration('');
      setItems([{ product_id: '', description: '', quantity: 1, rate: 0, discount_percent: 0, gst_rate: 18 }]);
      loadMasters();
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Failed to post voucher' });
    } finally {
      setLoading(false);
    }
  }

  // Bank reconciliation execution
  async function handleBankReconcile() {
    if (!bankFileContent.trim()) {
      setMessage({ type: 'error', text: 'Please paste bank statement content' });
      return;
    }
    setLoading(true);
    try {
      await window.electronAPI?.importBankStatement?.({
        companyId: Number(companyId),
        bankAccountId: 1,
        fileContent: bankFileContent,
        format: bankFormat
      });
      const res = await window.electronAPI?.reconcileBank?.({
        companyId: Number(companyId),
        bankAccountId: 1
      });
      setReconResults(res);
      setMessage({ type: 'success', text: `Reconciliation processed: ${res.summary.matched_count} matched lines!` });
    } catch (e) {
      setMessage({ type: 'error', text: e.message || 'Reconciliation failed' });
    } finally {
      setLoading(false);
    }
  }

  // Legacy XML import execution
  async function handleLegacyImport() {
    if (!legacyXml.trim()) {
      setMessage({ type: 'error', text: 'Please paste legacy XML' });
      return;
    }
    setLoading(true);
    try {
      const res = await window.electronAPI?.importLegacyXml?.({
        companyId: Number(companyId),
        xmlContent: legacyXml
      });
      setImportResult(res);
      setMessage({ type: 'success', text: `Successfully imported ${res.createdCount} new records!` });
      loadMasters();
    } catch (e) {
      setMessage({ type: 'error', text: e.message || 'Import failed' });
    } finally {
      setLoading(false);
    }
  }

  // Legacy XML export execution
  async function handleLegacyExport(entity = 'ledgers') {
    try {
      const xml = await window.electronAPI?.exportLegacyXml?.({ companyId: Number(companyId), entity });
      const blob = new Blob([xml], { type: 'application/xml' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${entity}_export.xml`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setMessage({ type: 'error', text: e.message || 'Export failed' });
    }
  }

  // Reports catalogue handlers (§6.5)
  async function loadReportsCatalogue() {
    try {
      const list = await window.electronAPI?.listReports?.();
      setReportsList(list || []);
    } catch (e) {
      console.error('Failed to list reports:', e);
    }
  }

  async function handleRunCatalogueReport(repId = selectedReportId) {
    setLoading(true);
    try {
      const res = await window.electronAPI?.executeReport?.({
        reportId: repId,
        options: {
          companyId: Number(companyId),
          asOfDate,
          fromDate: reportFromDate,
          toDate: reportToDate,
          ledgerId: reportLedgerId ? Number(reportLedgerId) : undefined,
        }
      });
      setReportResult(res);
    } catch (e) {
      setMessage({ type: 'error', text: 'Error running report: ' + e.message });
    } finally {
      setLoading(false);
    }
  }

  async function handleExportCatalogueReport(format = 'csv') {
    try {
      const exported = await window.electronAPI?.exportReport?.({
        reportId: selectedReportId,
        options: {
          companyId: Number(companyId),
          asOfDate,
          fromDate: reportFromDate,
          toDate: reportToDate,
          ledgerId: reportLedgerId ? Number(reportLedgerId) : undefined,
        },
        format
      });

      if (!exported) return;
      let blob;
      if (format === 'csv') {
        blob = new Blob([exported.data], { type: 'text/csv;charset=utf-8;' });
      } else if (format === 'json') {
        blob = new Blob([exported.data], { type: 'application/json' });
      } else if (format === 'xlsx') {
        blob = new Blob([exported.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      } else {
        blob = new Blob([JSON.stringify(exported.docDefinition, null, 2)], { type: 'application/json' });
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${selectedReportId}.${format === 'pdf' ? 'docDef.json' : format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setMessage({ type: 'error', text: 'Export error: ' + e.message });
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <BookOpen size={24} color="var(--accent)" />
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700 }}>Accounting & Double-Entry Suite</h1>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className={`btn ${tab === 'vouchers' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('vouchers')}>
            Voucher Entry
          </button>
          <button className={`btn ${tab === 'chart' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('chart')}>
            Chart of Accounts
          </button>
          <button className={`btn ${tab === 'trial_balance' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('trial_balance')}>
            Trial Balance
          </button>
          <button className={`btn ${tab === 'day_book' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('day_book')}>
            Day Book
          </button>
          <button className={`btn ${tab === 'reports' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setTab('reports'); loadReportsCatalogue(); }}>
            All Reports (25)
          </button>
          <button className={`btn ${tab === 'bank_recon' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('bank_recon')}>
            Bank Recon
          </button>
          <button className={`btn ${tab === 'legacy' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('legacy')}>
            Legacy XML
          </button>
        </div>
      </div>

      {message && (
        <div className={`card card-pad`} style={{ marginBottom: 16, borderLeft: `4px solid ${message.type === 'success' ? 'var(--success)' : 'var(--danger)'}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: message.type === 'success' ? 'var(--success)' : 'var(--danger)', fontWeight: 600 }}>
            {message.type === 'success' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
            {message.text}
          </div>
        </div>
      )}

      {/* --- TAB 1: VOUCHER ENTRY --- */}
      {tab === 'vouchers' && (
        <div className="card card-pad">
          <form onSubmit={handleSubmitVoucher}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 16 }}>
              <div>
                <label className="label">Voucher Type</label>
                <select className="select" value={selectedTypeKey} onChange={e => setSelectedTypeKey(e.target.value)}>
                  {voucherTypes.map(vt => (
                    <option key={vt.id} value={vt.internal_key}>{vt.name} ({vt.internal_key})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Date</label>
                <input className="input" type="date" value={voucherDate} onChange={e => setVoucherDate(e.target.value)} required />
              </div>
              <div>
                <label className="label">Party (Customer / Supplier)</label>
                <select className="select" value={partyId} onChange={e => setPartyId(e.target.value)}>
                  <option value="">-- Direct / Walk-in / Cash --</option>
                  {customers.map(c => (
                    <option key={c.id} value={c.id}>{c.name} {c.gstin ? `(${c.gstin})` : ''}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Reference / Bill No</label>
                <input className="input" placeholder="e.g. REF-101" value={referenceNo} onChange={e => setReferenceNo(e.target.value)} />
              </div>
            </div>

            {requiresItems ? (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8 }}>Item Details & Taxes</div>
                <table className="tbl" style={{ width: '100%', marginBottom: 12 }}>
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Description</th>
                      <th style={{ width: 100 }}>Qty</th>
                      <th style={{ width: 120 }}>Rate</th>
                      <th style={{ width: 90 }}>Disc %</th>
                      <th style={{ width: 100 }}>GST %</th>
                      <th style={{ textAlign: 'right', width: 130 }}>Line Total</th>
                      <th style={{ width: 50 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((itm, idx) => {
                      const taxable = Number(itm.quantity || 0) * Number(itm.rate || 0) * (1 - (Number(itm.discount_percent || 0) / 100));
                      const lineTot = taxable * (1 + (Number(itm.gst_rate || 0) / 100));
                      return (
                        <tr key={idx}>
                          <td>
                            <select
                              className="select"
                              value={itm.product_id}
                              onChange={e => {
                                const pid = e.target.value;
                                const p = products.find(prod => String(prod.id) === String(pid));
                                const updated = [...items];
                                updated[idx].product_id = pid;
                                if (p) {
                                  updated[idx].description = p.name;
                                  updated[idx].rate = p.price || 0;
                                  updated[idx].gst_rate = p.gst_rate || 18;
                                }
                                setItems(updated);
                              }}
                            >
                              <option value="">-- Select Product --</option>
                              {products.map(p => (
                                <option key={p.id} value={p.id}>{p.name}</option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <input
                              className="input"
                              value={itm.description}
                              onChange={e => {
                                const updated = [...items];
                                updated[idx].description = e.target.value;
                                setItems(updated);
                              }}
                            />
                          </td>
                          <td>
                            <input
                              className="input"
                              type="number"
                              min="0.01"
                              step="any"
                              value={itm.quantity}
                              onChange={e => {
                                const updated = [...items];
                                updated[idx].quantity = e.target.value;
                                setItems(updated);
                              }}
                            />
                          </td>
                          <td>
                            <input
                              className="input"
                              type="number"
                              step="any"
                              value={itm.rate}
                              onChange={e => {
                                const updated = [...items];
                                updated[idx].rate = e.target.value;
                                setItems(updated);
                              }}
                            />
                          </td>
                          <td>
                            <input
                              className="input"
                              type="number"
                              value={itm.discount_percent}
                              onChange={e => {
                                const updated = [...items];
                                updated[idx].discount_percent = e.target.value;
                                setItems(updated);
                              }}
                            />
                          </td>
                          <td>
                            <select
                              className="select"
                              value={itm.gst_rate}
                              onChange={e => {
                                const updated = [...items];
                                updated[idx].gst_rate = e.target.value;
                                setItems(updated);
                              }}
                            >
                              <option value="0">0%</option>
                              <option value="5">5%</option>
                              <option value="12">12%</option>
                              <option value="18">18%</option>
                              <option value="28">28%</option>
                            </select>
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 600, fontFamily: 'var(--font-mono)' }}>
                            {formatCurrency(lineTot)}
                          </td>
                          <td>
                            {items.length > 1 && (
                              <button
                                type="button"
                                className="btn btn-ghost"
                                style={{ color: 'var(--danger)', padding: '4px 8px' }}
                                onClick={() => setItems(items.filter((_, i) => i !== idx))}
                              >
                                ×
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setItems([...items, { product_id: '', description: '', quantity: 1, rate: 0, discount_percent: 0, gst_rate: 18 }])}
                >
                  + Add Line Item
                </button>
              </div>
            ) : (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8 }}>Double-Entry Ledger Lines</div>
                <table className="tbl" style={{ width: '100%', marginBottom: 12 }}>
                  <thead>
                    <tr>
                      <th>Ledger Account</th>
                      <th style={{ width: 160 }}>Debit (₹)</th>
                      <th style={{ width: 160 }}>Credit (₹)</th>
                      <th style={{ width: 50 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {journalEntries.map((je, idx) => (
                      <tr key={idx}>
                        <td>
                          <select
                            className="select"
                            value={je.ledger_id}
                            onChange={e => {
                              const updated = [...journalEntries];
                              updated[idx].ledger_id = e.target.value;
                              setJournalEntries(updated);
                            }}
                          >
                            <option value="">-- Select Ledger --</option>
                            {chart.ledgers.map(l => (
                              <option key={l.id} value={l.id}>{l.name} ({l.group_name})</option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input
                            className="input"
                            type="number"
                            step="any"
                            value={je.debit}
                            onChange={e => {
                              const updated = [...journalEntries];
                              updated[idx].debit = e.target.value;
                              if (Number(e.target.value) > 0) updated[idx].credit = 0;
                              setJournalEntries(updated);
                            }}
                          />
                        </td>
                        <td>
                          <input
                            className="input"
                            type="number"
                            step="any"
                            value={je.credit}
                            onChange={e => {
                              const updated = [...journalEntries];
                              updated[idx].credit = e.target.value;
                              if (Number(e.target.value) > 0) updated[idx].debit = 0;
                              setJournalEntries(updated);
                            }}
                          />
                        </td>
                        <td>
                          {journalEntries.length > 2 && (
                            <button
                              type="button"
                              className="btn btn-ghost"
                              style={{ color: 'var(--danger)', padding: '4px 8px' }}
                              onClick={() => setJournalEntries(journalEntries.filter((_, i) => i !== idx))}
                            >
                              ×
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setJournalEntries([...journalEntries, { ledger_id: '', debit: 0, credit: 0 }])}
                  >
                    + Add Ledger Line
                  </button>
                  <div style={{ display: 'flex', gap: 16, fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                    <div>Total Debit: {formatCurrency(journalDebitTotal)}</div>
                    <div>Total Credit: {formatCurrency(journalCreditTotal)}</div>
                    <div style={{ color: isJournalBalanced ? 'var(--success)' : 'var(--danger)' }}>
                      {isJournalBalanced ? '✓ Balanced' : `Diff: ₹${Math.abs(journalDebitTotal - journalCreditTotal).toFixed(2)}`}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div style={{ marginBottom: 16 }}>
              <label className="label">Narration</label>
              <textarea
                className="input"
                style={{ height: 60 }}
                placeholder="Voucher narration..."
                value={narration}
                onChange={e => setNarration(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--line)', paddingTop: 16 }}>
              {requiresItems && (
                <div style={{ display: 'flex', gap: 20 }}>
                  <div>Subtotal: <strong>{formatCurrency(subTotal)}</strong></div>
                  <div>Tax: <strong>{formatCurrency(taxTotal)}</strong></div>
                  <div style={{ fontSize: 18 }}>Grand Total: <strong style={{ color: 'var(--accent)' }}>{formatCurrency(grandTotal)}</strong></div>
                </div>
              )}
              {!requiresItems && <div />}
              <button type="submit" className="btn btn-primary" disabled={loading || (!requiresItems && !isJournalBalanced)}>
                {loading ? 'Posting...' : 'Post Balanced Voucher'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* --- TAB 2: CHART OF ACCOUNTS --- */}
      {tab === 'chart' && (
        <div className="card" style={{ overflow: 'hidden' }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 15 }}>
            Chart of Accounts ({chart.ledgers.length} Ledgers)
          </div>
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Account Name</th>
                  <th>Group</th>
                  <th>Kind</th>
                  <th style={{ textAlign: 'right' }}>Current Balance</th>
                </tr>
              </thead>
              <tbody>
                {chart.ledgers.map(l => (
                  <tr key={l.id}>
                    <td style={{ fontWeight: 600 }}>{l.name}</td>
                    <td><span className="badge badge-neutral">{l.group_name}</span></td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{l.kind}</td>
                    <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600, color: (l.current_balance || 0) < 0 ? 'var(--danger)' : 'var(--ink)' }}>
                      {formatCurrency(l.current_balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* --- TAB 3: TRIAL BALANCE --- */}
      {tab === 'trial_balance' && (
        <div>
          <div className="card card-pad" style={{ marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center' }}>
            <span style={{ fontWeight: 600 }}>As of Date:</span>
            <input className="input" type="date" style={{ width: 180 }} value={asOfDate} onChange={e => setAsOfDate(e.target.value)} />
            <button className="btn btn-secondary" onClick={loadTrialBalance} disabled={loading}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>

          {trialBalanceData && (
            <div className="card" style={{ overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 700, fontSize: 15 }}>Trial Balance as at {trialBalanceData.as_of_date}</span>
                <span className={`badge ${trialBalanceData.is_balanced ? 'badge-success' : 'badge-danger'}`}>
                  {trialBalanceData.is_balanced ? '✓ Perfectly Balanced' : 'Unbalanced'}
                </span>
              </div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Account Name</th>
                      <th>Group</th>
                      <th style={{ textAlign: 'right' }}>Debit (₹)</th>
                      <th style={{ textAlign: 'right' }}>Credit (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trialBalanceData.rows.map((r, i) => (
                      <tr key={i}>
                        <td style={{ fontWeight: 600 }}>{r.ledger_name}</td>
                        <td><span className="badge badge-neutral">{r.group_name}</span></td>
                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{r.debit > 0 ? formatCurrency(r.debit) : '-'}</td>
                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{r.credit > 0 ? formatCurrency(r.credit) : '-'}</td>
                      </tr>
                    ))}
                    <tr style={{ background: 'var(--bg-muted)', fontWeight: 700 }}>
                      <td colSpan={2}>Grand Total</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(trialBalanceData.total_debit)}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(trialBalanceData.total_credit)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* --- TAB 4: DAY BOOK --- */}
      {tab === 'day_book' && (
        <div>
          <div className="card card-pad" style={{ marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center' }}>
            <span style={{ fontWeight: 600 }}>Date:</span>
            <input className="input" type="date" style={{ width: 180 }} value={asOfDate} onChange={e => setAsOfDate(e.target.value)} />
            <button className="btn btn-secondary" onClick={loadDayBook} disabled={loading}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>

          {dayBookData && (
            <div className="card" style={{ overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 700, fontSize: 15 }}>
                Day Book for {dayBookData.date} ({dayBookData.count} Vouchers)
              </div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Voucher No</th>
                      <th>Type</th>
                      <th>Party / Ledger</th>
                      <th>Narration</th>
                      <th style={{ textAlign: 'right' }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dayBookData.vouchers.map(v => (
                      <tr key={v.id}>
                        <td style={{ fontWeight: 600 }}>{v.voucher_no}</td>
                        <td><span className="badge badge-neutral">{v.voucher_type_name}</span></td>
                        <td>{v.party_name || '-'}</td>
                        <td style={{ color: 'var(--stone)' }}>{v.narration || '-'}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{formatCurrency(v.grand_total)}</td>
                      </tr>
                    ))}
                    {dayBookData.vouchers.length === 0 && (
                      <tr><td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--stone)' }}>No vouchers posted on this date</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* --- TAB 5: BANK RECONCILIATION --- */}
      {tab === 'bank_recon' && (
        <div>
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 8 }}>Import Statement & Scored Match</div>
            <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
              <select className="select" style={{ width: 180 }} value={bankFormat} onChange={e => setBankFormat(e.target.value)}>
                <option value="MT940">SWIFT MT940 (.sta)</option>
                <option value="CSV">Bank CSV</option>
              </select>
            </div>
            <textarea
              className="input"
              style={{ height: 120, fontFamily: 'var(--font-mono)', fontSize: 12 }}
              placeholder={bankFormat === 'MT940' ? 'Paste MT940 message text (:20:, :25:, :61:, etc.)...' : 'Paste CSV lines (Date, Narration, Ref, Debit, Credit)...'}
              value={bankFileContent}
              onChange={e => setBankFileContent(e.target.value)}
            />
            <div style={{ marginTop: 12 }}>
              <button className="btn btn-primary" onClick={handleBankReconcile} disabled={loading}>
                {loading ? 'Reconciling...' : 'Run Auto-Reconciliation'}
              </button>
            </div>
          </div>

          {reconResults && (
            <div className="card" style={{ overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', display: 'flex', gap: 16 }}>
                <div>Total Lines: <strong>{reconResults.summary.total_statement_lines}</strong></div>
                <div>Matched: <strong style={{ color: 'var(--success)' }}>{reconResults.summary.matched_count}</strong></div>
                <div>Suggested: <strong style={{ color: 'var(--accent)' }}>{reconResults.summary.suggested_count}</strong></div>
                <div>Unmatched: <strong style={{ color: 'var(--danger)' }}>{reconResults.summary.unmatched_count}</strong></div>
              </div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th>Date</th>
                      <th>Description</th>
                      <th>Ref</th>
                      <th style={{ textAlign: 'right' }}>Debit</th>
                      <th style={{ textAlign: 'right' }}>Credit</th>
                      <th>Score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reconResults.results.map((r, i) => (
                      <tr key={i}>
                        <td>
                          <span className={`badge ${r.status === 'MATCHED' ? 'badge-success' : (r.status === 'SUGGESTED' ? 'badge-warning' : 'badge-danger')}`}>
                            {r.status}
                          </span>
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{r.line.statementDate}</td>
                        <td>{r.line.description}</td>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{r.line.reference || '-'}</td>
                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{r.line.debit > 0 ? formatCurrency(r.line.debit) : '-'}</td>
                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{r.line.credit > 0 ? formatCurrency(r.line.credit) : '-'}</td>
                        <td style={{ fontWeight: 600 }}>{r.match_score || 0}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* --- TAB 6: LEGACY XML MIGRATION --- */}
      {tab === 'legacy' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          <div className="card card-pad">
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Upload size={18} /> Ingest Legacy XML Envelope
            </div>
            <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>
              Paste an XML request or response envelope exported from your legacy package. Invoix will parse ledgers, items, and vouchers into the double-entry database.
            </p>
            <textarea
              className="input"
              style={{ height: 180, fontFamily: 'var(--font-mono)', fontSize: 11, marginBottom: 12 }}
              placeholder="<ENVELOPE><BODY><EXPORTDATA>...</EXPORTDATA></BODY></ENVELOPE>"
              value={legacyXml}
              onChange={e => setLegacyXml(e.target.value)}
            />
            <button className="btn btn-primary" onClick={handleLegacyImport} disabled={loading}>
              {loading ? 'Importing...' : 'Parse & Ingest XML'}
            </button>

            {importResult && (
              <div style={{ marginTop: 12, padding: 10, background: 'var(--bg-muted)', borderRadius: 6, fontSize: 12 }}>
                <div>Ledgers detected: {importResult.ledgersCount}</div>
                <div>Stock items detected: {importResult.productsCount}</div>
                <div>Created rows: {importResult.createdCount}</div>
              </div>
            )}
          </div>

          <div className="card card-pad">
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Download size={18} /> Export Legacy XML Envelope
            </div>
            <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 16 }}>
              Generate standard legacy accounting XML envelopes from Invoix so third-party tools, auditors, or migration utilities can consume your accounts.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button className="btn btn-secondary" onClick={() => handleLegacyExport('ledgers')}>
                <Download size={14} /> Export Ledgers XML (LedgerList)
              </button>
              <button className="btn btn-secondary" onClick={() => handleLegacyExport('products')}>
                <Download size={14} /> Export Stock Items XML (StockItemList)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- TAB 7: ALL 25 CATALOGUE REPORTS (§6.3, §6.5) --- */}
      {tab === 'reports' && (
        <div>
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, alignItems: 'flex-end' }}>
              <div>
                <label className="label">Select Report (25 Available)</label>
                <select
                  className="select"
                  value={selectedReportId}
                  onChange={e => {
                    setSelectedReportId(e.target.value);
                    handleRunCatalogueReport(e.target.value);
                  }}
                >
                  {reportsList.map(r => (
                    <option key={r.id} value={r.id}>{r.name} ({r.id})</option>
                  ))}
                  {reportsList.length === 0 && <option value="trial-balance">Trial Balance</option>}
                </select>
              </div>
              <div>
                <label className="label">From Date</label>
                <input className="input" type="date" value={reportFromDate} onChange={e => setReportFromDate(e.target.value)} />
              </div>
              <div>
                <label className="label">To / As-Of Date</label>
                <input className="input" type="date" value={reportToDate} onChange={e => setReportToDate(e.target.value)} />
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn btn-primary" onClick={() => handleRunCatalogueReport()} disabled={loading} style={{ flex: 1 }}>
                  {loading ? 'Running...' : 'Run Report'}
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                {reportResult?.meta && (
                  <span>
                    Report: <strong>{reportResult.meta.report}</strong> | Rows: <strong>{reportResult.meta.row_count}</strong> | Coverage: <strong>{reportResult.meta.coverage?.status}</strong> | Rule Digest: <span style={{ fontFamily: 'var(--font-mono)' }}>{reportResult.meta.rule_digest?.slice(0, 10)}...</span>
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-ghost btn-sm" onClick={() => handleExportCatalogueReport('csv')}>
                  <Download size={14} /> Export CSV
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => handleExportCatalogueReport('xlsx')}>
                  <FileSpreadsheet size={14} /> Export XLSX
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => handleExportCatalogueReport('json')}>
                  Export JSON
                </button>
              </div>
            </div>
          </div>

          {/* Report Data Display */}
          {reportResult && (
            <div className="card card-pad" style={{ overflowX: 'auto' }}>
              <div style={{ fontWeight: 600, fontSize: 16, marginBottom: 12 }}>
                {selectedReportId.toUpperCase().replace(/-/g, ' ')}
              </div>

              {/* Rows Table */}
              {Array.isArray(reportResult.data?.rows || reportResult.data?.accounts || reportResult.data?.items || reportResult.data?.bills || reportResult.data?.vouchers || reportResult.data?.parties || reportResult.data?.godowns || reportResult.data?.entries) ? (
                <div className="table-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        {Object.keys((reportResult.data.rows || reportResult.data.accounts || reportResult.data.items || reportResult.data.bills || reportResult.data.vouchers || reportResult.data.parties || reportResult.data.godowns || reportResult.data.entries)[0] || {}).slice(0, 8).map(k => (
                          <th key={k}>{k.toUpperCase().replace(/_/g, ' ')}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(reportResult.data.rows || reportResult.data.accounts || reportResult.data.items || reportResult.data.bills || reportResult.data.vouchers || reportResult.data.parties || reportResult.data.godowns || reportResult.data.entries).slice(0, 200).map((row, idx) => (
                        <tr key={idx}>
                          {Object.keys(row).slice(0, 8).map(k => (
                            <td key={k} style={{ fontFamily: typeof row[k] === 'number' ? 'var(--font-mono)' : 'inherit' }}>
                              {typeof row[k] === 'number' ? formatCurrency(row[k]) : String(row[k] !== undefined && row[k] !== null ? (typeof row[k] === 'object' ? JSON.stringify(row[k]) : row[k]) : '-')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <pre style={{ fontSize: 11, fontFamily: 'var(--font-mono)', background: 'var(--bg-muted)', padding: 12, borderRadius: 6, maxHeight: 400, overflowY: 'auto' }}>
                  {JSON.stringify(reportResult.data, null, 2)}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
