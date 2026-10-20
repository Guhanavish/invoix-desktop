import React, { useState, useEffect } from 'react';
import { BarChart3, Download, FileText, CheckCircle2, AlertTriangle, RefreshCw } from 'lucide-react';

const formatCurrency = (val) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);

export default function GstReports() {
  const [tab, setTab] = useState('gstr1'); // 'gstr1' | 'gstr3b' | 'gstr2a'
  const [from, setFrom] = useState(() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 10); });
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [gstr1, setGstr1] = useState(null);
  const [gstr3b, setGstr3b] = useState(null);
  const [portal2aText, setPortal2aText] = useState('');
  const [reconReport, setReconReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const companyId = localStorage.getItem('activeCompanyId') || '1';

  useEffect(() => {
    loadReports();
  }, [tab, from, to, companyId]);

  async function loadReports() {
    setLoading(true);
    try {
      if (tab === 'gstr1') {
        const data = await window.electronAPI?.getGSTR1(from, to, companyId || null);
        setGstr1(data || null);
      } else if (tab === 'gstr3b') {
        const data = await window.electronAPI?.getGSTR3B(from, to, companyId || null);
        setGstr3b(data || null);
      }
    } finally {
      setLoading(false);
    }
  }

  // Export GSTR-1 as Portal JSON
  async function handleExportGstr1Json() {
    try {
      const jsonStr = await window.electronAPI?.exportGstr1?.({
        companyId: Number(companyId),
        from,
        to,
        format: 'json'
      });
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `GSTR1_${from}_${to}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert('Failed to export GSTR-1 JSON: ' + e.message);
    }
  }

  // Export GSTR-1 as Official Flat CSV
  async function handleExportGstr1Csv() {
    try {
      const csvStr = await window.electronAPI?.exportGstr1?.({
        companyId: Number(companyId),
        from,
        to,
        format: 'csv'
      });
      const blob = new Blob([csvStr], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `GSTR1_B2B_${from}_${to}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert('Failed to export GSTR-1 CSV: ' + e.message);
    }
  }

  // Run GSTR-2A Reconciliation
  async function handleRun2aRecon() {
    if (!portal2aText.trim()) {
      alert('Please paste GSTR-2A or GSTR-2B JSON data');
      return;
    }
    setLoading(true);
    try {
      let parsed = JSON.parse(portal2aText);
      const report = await window.electronAPI?.reconcileGstr2a?.({
        companyId: Number(companyId),
        from,
        to,
        portalJson: parsed
      });
      setReconReport(report);
    } catch (e) {
      alert('Failed to reconcile GSTR-2A: ' + e.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <BarChart3 size={24} color="var(--accent)" />
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700 }}>GST Statutory & Portal Compliance</h1>
        </div>
        {tab === 'gstr1' && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-secondary" onClick={handleExportGstr1Json}>
              <Download size={14} /> Download Portal JSON (vGST3.0.4)
            </button>
            <button className="btn btn-secondary" onClick={handleExportGstr1Csv}>
              <Download size={14} /> Export Portal Flat CSV
            </button>
          </div>
        )}
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <select className="select" style={{ width: 240 }} value={tab} onChange={(e) => setTab(e.target.value)}>
            <option value="gstr1">GSTR-1 (Outward Supplies)</option>
            <option value="gstr3b">GSTR-3B (Summary & ITC)</option>
            <option value="gstr2a">GSTR-2A/2B (ITC Reconciliation)</option>
          </select>
          <input className="input" type="date" style={{ width: 160 }} value={from} onChange={(e) => setFrom(e.target.value)} />
          <input className="input" type="date" style={{ width: 160 }} value={to} onChange={(e) => setTo(e.target.value)} />
          <button className="btn btn-ghost" onClick={loadReports} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {/* --- GSTR-1 --- */}
      {tab === 'gstr1' && gstr1 && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 16 }}>
            {[
              ['Total Invoices', gstr1.count],
              ['Total Taxable Value', formatCurrency(gstr1.totalTaxable)],
              ['CGST+SGST', formatCurrency((gstr1.totalCgst || 0) + (gstr1.totalSgst || 0))],
              ['IGST', formatCurrency(gstr1.totalIgst)],
            ].map(([label, value]) => (
              <div key={label} className="card card-pad" style={{ textAlign: 'center' }}>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, color: 'var(--ink)' }}>{value}</div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)' }}>{label}</div>
              </div>
            ))}
          </div>

          <div className="card" style={{ overflow: 'hidden', marginBottom: 16 }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14 }}>
              Table 4: B2B Invoices ({gstr1.b2b?.length || 0})
            </div>
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Invoice No</th>
                    <th>Date</th>
                    <th>Customer</th>
                    <th>GSTIN</th>
                    <th style={{ textAlign: 'right' }}>Taxable</th>
                    <th style={{ textAlign: 'right' }}>CGST</th>
                    <th style={{ textAlign: 'right' }}>SGST</th>
                    <th style={{ textAlign: 'right' }}>IGST</th>
                    <th style={{ textAlign: 'right' }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {(gstr1.b2b || []).map((inv, i) => (
                    <tr key={i}>
                      <td style={{ fontWeight: 600 }}>{inv.invoice_no}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{inv.invoice_date}</td>
                      <td>{inv.customer_name}</td>
                      <td><span className="badge badge-neutral">{inv.customer_gstin || 'URP'}</span></td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.sub_total)}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{inv.cgst_total > 0 ? formatCurrency(inv.cgst_total) : '-'}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{inv.sgst_total > 0 ? formatCurrency(inv.sgst_total) : '-'}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{inv.igst_total > 0 ? formatCurrency(inv.igst_total) : '-'}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.grand_total)}</td>
                    </tr>
                  ))}
                  {(gstr1.b2b || []).length === 0 && (
                    <tr><td colSpan={9} style={{ textAlign: 'center', padding: 24, color: 'var(--stone)' }}>No B2B invoices in this period</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {(gstr1.b2c || []).length > 0 && (
            <div className="card" style={{ overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14 }}>
                Table 7: B2C Invoices ({gstr1.b2c.length})
              </div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Invoice No</th>
                      <th>Date</th>
                      <th>Customer</th>
                      <th style={{ textAlign: 'right' }}>Taxable</th>
                      <th style={{ textAlign: 'right' }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gstr1.b2c.map((inv, i) => (
                      <tr key={i}>
                        <td style={{ fontWeight: 600 }}>{inv.invoice_no}</td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{inv.invoice_date}</td>
                        <td>{inv.customer_name}</td>
                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.sub_total)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.grand_total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* --- GSTR-3B --- */}
      {tab === 'gstr3b' && gstr3b && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16 }}>
            <div className="card card-pad">
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)', marginBottom: 4 }}>
                Table 3.1: Outward Supplies (Sales)
              </div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, color: 'var(--ink)', margin: '8px 0' }}>
                {formatCurrency(gstr3b.sales.taxable)}
              </div>
              <div style={{ fontSize: 13, marginBottom: 8 }}>Invoices: {gstr3b.sales.count}</div>
              <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                <div>CGST: {formatCurrency(gstr3b.sales.cgst)}</div>
                <div>SGST: {formatCurrency(gstr3b.sales.sgst)}</div>
                <div>IGST: {formatCurrency(gstr3b.sales.igst)}</div>
                <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: '4px 0' }} />
                <div style={{ fontWeight: 600 }}>Total Tax: {formatCurrency(gstr3b.sales.totalTax)}</div>
              </div>
            </div>

            <div className="card card-pad">
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)', marginBottom: 4 }}>
                Table 4: Eligible ITC (Purchases)
              </div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, color: 'var(--ink)', margin: '8px 0' }}>
                {formatCurrency(gstr3b.purchases.taxable)}
              </div>
              <div style={{ fontSize: 13, marginBottom: 8 }}>Invoices: {gstr3b.purchases.count}</div>
              <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                <div>CGST: {formatCurrency(gstr3b.purchases.cgst)}</div>
                <div>SGST: {formatCurrency(gstr3b.purchases.sgst)}</div>
                <div>IGST: {formatCurrency(gstr3b.purchases.igst)}</div>
                <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: '4px 0' }} />
                <div style={{ fontWeight: 600 }}>Total ITC: {formatCurrency(gstr3b.purchases.totalTax)}</div>
              </div>
            </div>

            <div className="card card-pad" style={{ border: `2px solid ${gstr3b.netTaxLiability >= 0 ? 'var(--success)' : 'var(--danger)'}` }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)', marginBottom: 4 }}>
                Table 6.1: Net Tax Liability
              </div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700, color: gstr3b.netTaxLiability >= 0 ? 'var(--success)' : 'var(--danger)', margin: '8px 0' }}>
                {formatCurrency(Math.abs(gstr3b.netTaxLiability))}
              </div>
              <div style={{ fontSize: 13 }}>
                {gstr3b.netTaxLiability >= 0 ? 'Payable in Cash (Output - ITC Claimed)' : 'Refundable / Excess ITC Available'}
              </div>
            </div>
          </div>
        </>
      )}

      {/* --- GSTR-2A / 2B RECONCILIATION --- */}
      {tab === 'gstr2a' && (
        <div>
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 8 }}>
              Offline GSTR-2A / 2B ITC Reconciliation Matcher
            </div>
            <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>
              Paste the supplier filing JSON downloaded from the GST portal. Invoix will compare your purchase vouchers against the portal data, detect discrepancies, and report unfiled or mismatched ITC.
            </p>
            <textarea
              className="input"
              style={{ height: 120, fontFamily: 'var(--font-mono)', fontSize: 12, marginBottom: 12 }}
              placeholder='Paste portal JSON payload {"b2b": [...]} here...'
              value={portal2aText}
              onChange={e => setPortal2aText(e.target.value)}
            />
            <button className="btn btn-primary" onClick={handleRun2aRecon} disabled={loading}>
              {loading ? 'Reconciling...' : 'Run Fuzzy ITC Reconciliation (±3 Days, ±₹1)'}
            </button>
          </div>

          {reconReport && (
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 12, marginBottom: 16 }}>
                <div className="card card-pad" style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 20, fontWeight: 700 }}>{reconReport.summary.total_books_invoices}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>Books Invoices</div>
                </div>
                <div className="card card-pad" style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--success)' }}>{reconReport.summary.matched_count}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>Matched (Safe ITC)</div>
                </div>
                <div className="card card-pad" style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--warning)' }}>{reconReport.summary.value_differs_count}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>Value Differs</div>
                </div>
                <div className="card card-pad" style={{ textAlign: 'center', borderLeft: '3px solid var(--danger)' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--danger)' }}>
                    ₹{formatCurrency(reconReport.summary.itc_at_risk_unfiled)}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>ITC at Risk (Missing in 2A)</div>
                </div>
                <div className="card card-pad" style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--accent)' }}>
                    ₹{formatCurrency(reconReport.summary.itc_unclaimed_in_books)}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>Unclaimed in Books</div>
                </div>
              </div>

              <div className="card" style={{ overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14 }}>
                  Reconciliation Line Audit ({reconReport.rows.length} Records)
                </div>
                <div className="table-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Status</th>
                        <th>Supplier GSTIN</th>
                        <th>Invoice No</th>
                        <th>Books Taxable</th>
                        <th>Portal Taxable</th>
                        <th style={{ textAlign: 'right' }}>Tax Difference</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reconReport.rows.map((row, i) => (
                        <tr key={i}>
                          <td>
                            <span className={`badge ${
                              row.status === 'MATCHED' ? 'badge-success' :
                              (row.status === 'MISSING_IN_2A' ? 'badge-danger' :
                              (row.status === 'VALUE_DIFFERS' ? 'badge-warning' : 'badge-neutral'))
                            }`}>
                              {row.status}
                            </span>
                          </td>
                          <td style={{ fontFamily: 'var(--font-mono)' }}>
                            {row.books ? row.books.supplier_gstin : (row.portal ? row.portal.supplier_gstin : '-')}
                          </td>
                          <td style={{ fontWeight: 600 }}>
                            {row.books ? row.books.invoice_no : (row.portal ? row.portal.invoice_no : '-')}
                          </td>
                          <td style={{ fontFamily: 'var(--font-mono)' }}>
                            {row.books ? formatCurrency(row.books.taxable_value) : '-'}
                          </td>
                          <td style={{ fontFamily: 'var(--font-mono)' }}>
                            {row.portal ? formatCurrency(row.portal.taxable_value) : '-'}
                          </td>
                          <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600, color: row.tax_delta !== 0 ? 'var(--danger)' : 'var(--success)' }}>
                            {formatCurrency(row.tax_delta)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
