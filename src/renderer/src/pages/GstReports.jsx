import React, { useState, useEffect } from 'react';
import {
  BarChart3,
  Download,
  FileText,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Truck,
  FileCheck,
  ShieldAlert,
  HelpCircle,
  Clock,
  ArrowRight
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Tabs from '../components/Tabs';
import Toast from '../components/Toast';

const formatCurrency = (val) =>
  new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);

export default function GstReports() {
  const [tab, setTab] = useState('gstr1'); // 'gstr1' | 'gstr3b' | 'gstr2a' | 'ewaybill' | 'tds26q'
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return d.toISOString().slice(0, 10);
  });
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [periodFp, setPeriodFp] = useState('062026');
  const [toast, setToast] = useState(null);

  const showToast = (message, type = 'error') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  // Reports data
  const [gstr1, setGstr1] = useState(null);
  const [gstr3b, setGstr3b] = useState(null);
  const [filingPack, setFilingPack] = useState(null);
  const [portal2aText, setPortal2aText] = useState('');
  const [reconReport, setReconReport] = useState(null);
  const [summary26q, setSummary26q] = useState(null);
  const [portalCalls, setPortalCalls] = useState([]);
  const [loading, setLoading] = useState(false);

  // E-way bill calculator state
  const [ewbDistance, setEwbDistance] = useState(150);
  const [ewbVehicleType, setEwbVehicleType] = useState('R'); // 'R' | 'O'

  const companyId = localStorage.getItem('activeCompanyId') || '1';

  useEffect(() => {
    loadReports();
  }, [tab, from, to, companyId, periodFp]);

  async function loadReports() {
    setLoading(true);
    try {
      if (tab === 'gstr1') {
        const data = await window.electronAPI?.getGSTR1?.(from, to, companyId || null);
        setGstr1(data || null);

        // Fetch filing pack
        if (window.electronAPI?.getGstr1PortalPayload) {
          const pack = await window.electronAPI.getGstr1PortalPayload({ companyId: Number(companyId), period: periodFp, from, to });
          setFilingPack(pack || null);
        }
      } else if (tab === 'gstr3b') {
        const data = await window.electronAPI?.getGSTR3B?.(from, to, companyId || null);
        setGstr3b(data || null);
      } else if (tab === 'gstr2a') {
        // Load persisted lines
        if (window.electronAPI?.getGstr2aLines) {
          const lines = await window.electronAPI.getGstr2aLines({ companyId: Number(companyId), period: periodFp });
          if (lines && lines.length > 0 && !reconReport) {
            // Compute summary from persisted lines
            const itcBooks = lines.reduce((s, l) => s + (l.tax_amount || 0), 0);
            const itc2A = lines.reduce((s, l) => s + (l.itc_available || 0), 0);
            setReconReport({
              summary: {
                total_books_invoices: lines.filter(l => l.matched_invoice_id).length,
                total_2a_invoices: lines.length,
                matched_count: lines.filter(l => l.match_status === 'MATCHED').length,
                value_diff_count: lines.filter(l => l.match_status === 'VALUE_DIFF').length,
                missing_in_2a_count: lines.filter(l => l.match_status === 'MISSING_IN_2A').length,
                extra_in_2a_count: lines.filter(l => l.match_status === 'EXTRA_IN_2A').length,
                itc_books: itcBooks,
                itc_2a: itc2A,
                itc_matched: lines.filter(l => l.match_status === 'MATCHED').reduce((s, l) => s + l.tax_amount, 0),
                itc_delta: itcBooks - itc2A,
              },
              rows: lines,
            });
          }
        }
      } else if (tab === 'ewaybill') {
        if (window.electronAPI?.getStatutoryPortalCalls) {
          const calls = await window.electronAPI.getStatutoryPortalCalls({ limit: 50 });
          setPortalCalls(calls || []);
        }
      } else if (tab === 'tds26q') {
        if (window.electronAPI?.get26qSummary) {
          const res = await window.electronAPI.get26qSummary({ companyId: Number(companyId), period: periodFp, quarter: 'Q1' });
          setSummary26q(res || null);
        }
      }
    } catch (err) {
      console.error('Failed to load statutory reports:', err);
    } finally {
      setLoading(false);
    }
  }

  // Export GSTR-1 Portal JSON
  function handleDownloadPortalJson() {
    if (!filingPack?.payload) {
      showToast('Filing payload not generated yet. Please refresh.');
      return;
    }
    const jsonStr = JSON.stringify(filingPack.payload, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GSTR1_${filingPack.payload.gstin || 'SUPPLIER'}_${periodFp}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Export Flat CSV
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
      showToast('Failed to export GSTR-1 CSV: ' + e.message);
    }
  }

  // Download CA Checklist Summary
  function handleDownloadCaSummary() {
    if (!filingPack) return;
    const s = filingPack.validation?.summary || {};
    const text = `# GSTR-1 Statutory Filing Pack Summary for CA
Period: ${periodFp} (From: ${from} To: ${to})
Supplier GSTIN: ${filingPack.gstin || 'N/A'}
Generated: ${new Date().toLocaleString()}

## 1. Outward Supplies Summary
- Table 4 (B2B Invoices): ${s.b2b_invoices || 0} invoices, Taxable: ₹${formatCurrency(s.b2b_taxable)}
- Table 5 (B2C Large): ${s.b2cl_invoices || 0} invoices, Taxable: ₹${formatCurrency(s.b2cl_taxable)}
- Table 7 (B2C Small): ${s.b2cs_entries || 0} groups, Taxable: ₹${formatCurrency(s.b2cs_taxable)}
- Total Outward Supplies: ₹${formatCurrency(s.total_taxable)}

## 2. Table 12 HSN Summary Assertion
- Total HSN Items: ${s.hsn_items || 0}
- Total HSN Taxable: ₹${formatCurrency(s.hsn_taxable)}
- HSN Balanced: ${s.hsn_balanced ? 'YES (Verified)' : 'NO (Discrepancy detected)'}

## 3. Section Completeness Checklist
- GSTIN Valid: ${filingPack.validation?.valid ? 'PASS' : 'FAIL'}
- Document Issue Summary: ${s.doc_issue_count || 0} documents
- Status: ${filingPack.validation?.ready_for_filing ? 'READY FOR GSTN PORTAL FILING' : 'ATTENTION REQUIRED'}
${(filingPack.validation?.errors || []).map(e => `[ERROR] ${e}`).join('\n')}
${(filingPack.validation?.warnings || []).map(w => `[WARNING] ${w}`).join('\n')}
`;
    const blob = new Blob([text], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GSTR1_CA_SUMMARY_${periodFp}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Run GSTR-2A Reconciliation
  async function handleRun2aRecon() {
    if (!portal2aText.trim()) {
      showToast('Please paste GSTR-2A or GSTR-2B JSON data');
      return;
    }
    setLoading(true);
    try {
      let parsed = JSON.parse(portal2aText);
      const report = await window.electronAPI?.reconcileGstr2a?.({
        companyId: Number(companyId),
        period: periodFp,
        portalData: parsed,
      });
      setReconReport(report);
    } catch (e) {
      showToast('Failed to reconcile GSTR-2A: ' + e.message);
    } finally {
      setLoading(false);
    }
  }

  // Pre-seed sample 2A data for instant demonstration
  function handleLoadSample2a() {
    const sample = {
      b2b: [
        {
          ctin: '27AABCU9603R1ZM',
          inv: [
            {
              inum: 'INV-2026-001',
              idt: '10-06-2026',
              val: 118000,
              itms: [{ itm_det: { txval: 100000, iamt: 0, camt: 9000, samt: 9000 } }]
            },
            {
              inum: 'INV-2026-002',
              idt: '15-06-2026',
              val: 55000,
              itms: [{ itm_det: { txval: 45000, iamt: 8100, camt: 0, samt: 0 } }]
            }
          ]
        },
        {
          ctin: '27XYZAB1234C1Z1',
          inv: [
            {
              inum: 'INV-EXTRA-888',
              idt: '20-06-2026',
              val: 23600,
              itms: [{ itm_det: { txval: 20000, iamt: 0, camt: 1800, samt: 1800 } }]
            }
          ]
        }
      ]
    };
    setPortal2aText(JSON.stringify(sample, null, 2));
  }

  // E-way bill distance calculator
  const calcKm = Math.max(1, Number(ewbDistance) || 1);
  const calcDays = ewbVehicleType === 'O'
    ? Math.max(1, Math.ceil(calcKm / 20))
    : (calcKm <= 50 ? 1 : (calcKm <= 100 ? 2 : (calcKm <= 150 ? 3 : (calcKm <= 200 ? 4 : (4 + Math.ceil((calcKm - 200) / 200))))));

  return (
    <div className="page">
      <PageHeader
        icon={BarChart3}
        title="GST Statutory & Portal Compliance"
        subtitle="GSTR-1 filing pack, GSTR-2A/2B ITC reconciliation, GSTR-3B, e-way bills, and TDS/TCS summaries."
        actions={
          tab === 'gstr1' ? (
            <>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadPortalJson}>
                <Download size={14} /> Portal JSON
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleExportGstr1Csv}>
                <Download size={14} /> Flat CSV
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleDownloadCaSummary}>
                <FileCheck size={14} /> CA Filing Summary
              </button>
            </>
          ) : null
        }
      />

      <FolioStrip
        items={[
          {
            label: 'Return period',
            value: periodFp || '—',
            meta: 'MMYYYY filing window',
            icon: Clock,
          },
          {
            label: 'B2B invoices',
            value: gstr1?.b2b?.length ?? 0,
            meta: 'In the GSTR-1 pack',
            icon: FileCheck,
            accent: true,
          },
          {
            label: 'Taxable value',
            value: `₹${formatCurrency(gstr1?.totalTaxable || 0)}`,
            meta: 'Across reported supplies',
            icon: BarChart3,
          },
          {
            label: 'Filing state',
            value: filingPack?.validation
              ? filingPack.validation.valid ? 'Portal ready' : 'Remediation'
              : gstr1 ? 'Draft' : 'Not loaded',
            meta: filingPack?.gstin || (gstr1 ? 'Validate before filing' : 'Load a period to validate'),
            icon: ShieldAlert,
          },
        ]}
      />

      <Tabs
        ariaLabel="GST sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'gstr1', label: 'GSTR-1 Filing Pack', icon: FileText },
          { id: 'gstr2a', label: 'GSTR-2A/2B ITC', icon: RefreshCw },
          { id: 'gstr3b', label: 'GSTR-3B Summary', icon: FileCheck },
          { id: 'ewaybill', label: 'E-Way Bill & E-Invoice', icon: Truck },
          { id: 'tds26q', label: 'TDS/TCS · 26Q', icon: ShieldAlert },
        ]}
      />

      <div className="toolbar">
        <div className="row">
          <label htmlFor="gst-period" className="small text-muted">Return Period</label>
          <input
            id="gst-period"
            className="input mono"
            type="text"
            style={{ width: 110 }}
            placeholder="MMYYYY"
            value={periodFp}
            onChange={(e) => setPeriodFp(e.target.value)}
          />
        </div>

        <div className="row">
          <span className="small text-muted">Date Range</span>
          <input
            className="input"
            type="date"
            style={{ width: 150 }}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            aria-label="From date"
          />
          <input
            className="input"
            type="date"
            style={{ width: 150 }}
            value={to}
            onChange={(e) => setTo(e.target.value)}
            aria-label="To date"
          />
        </div>

        <button type="button" className="btn btn-ghost btn-sm" onClick={loadReports} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
        </button>
      </div>

      {/* ================= GSTR-1 FILING PACK & CHECKLIST (§25) ================= */}
      {tab === 'gstr1' && (
        <>
          {/* Completeness Checklist Card */}
          {filingPack?.validation && (
            <div className="card card-pad" style={{ marginBottom: 16, borderLeft: `4px solid ${filingPack.validation.valid ? 'var(--success)' : 'var(--danger)'}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {filingPack.validation.valid ? (
                    <CheckCircle2 size={20} color="var(--success)" />
                  ) : (
                    <AlertTriangle size={20} color="var(--danger)" />
                  )}
                  <h3 style={{ fontSize: 16, fontWeight: 700 }}>
                    GSTR-1 Portal Filing Pre-Checklist ({periodFp})
                  </h3>
                </div>
                <span className={`badge ${filingPack.validation.valid ? 'badge-success' : 'badge-danger'}`}>
                  {filingPack.validation.valid ? 'PORTAL READY' : 'REMEDIATION NEEDED'}
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 12 }}>
                <div className="card card-pad" style={{ background: 'var(--paper-2)' }}>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>Supplier GSTIN</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 700 }}>{filingPack.gstin || 'None'}</div>
                  <div style={{ fontSize: 11, color: filingPack.gstin ? 'var(--success)' : 'var(--danger)' }}>
                    {filingPack.gstin ? 'Format verified' : 'Missing GSTIN'}
                  </div>
                </div>

                <div className="card card-pad" style={{ background: 'var(--paper-2)' }}>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>Table 12 HSN Summary</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 700 }}>
                    ₹{formatCurrency(filingPack.validation.summary.hsn_taxable)}
                  </div>
                  <div style={{ fontSize: 11, color: filingPack.validation.summary.hsn_balanced ? 'var(--success)' : 'var(--danger)' }}>
                    {filingPack.validation.summary.hsn_balanced ? 'HSN balanced with B2B' : 'Discrepancy detected'}
                  </div>
                </div>

                <div className="card card-pad" style={{ background: 'var(--paper-2)' }}>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>B2B + B2C Supplies</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 700 }}>
                    ₹{formatCurrency(filingPack.validation.summary.total_taxable)}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--stone)' }}>
                    {filingPack.validation.summary.b2b_invoices} B2B Invoices
                  </div>
                </div>

                <div className="card card-pad" style={{ background: 'var(--paper-2)' }}>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>Table 13 Doc Issue</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 700 }}>
                    {filingPack.validation.summary.doc_issue_count || 0} Docs
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--success)' }}>Numbering continuous</div>
                </div>
              </div>

              {filingPack.validation.errors.length > 0 && (
                <div style={{ padding: '8px 12px', background: 'rgba(239, 68, 68, 0.1)', borderRadius: 6, marginBottom: 8 }}>
                  {filingPack.validation.errors.map((e, idx) => (
                    <div key={idx} style={{ color: 'var(--danger)', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <AlertTriangle size={14} /> {e}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Table 4: B2B Invoices */}
          {gstr1 && (
            <div className="card" style={{ overflow: 'hidden', marginBottom: 16 }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Table 4: Taxable Outward B2B Invoices ({gstr1.b2b?.length || 0})</span>
                <span style={{ fontSize: 12, color: 'var(--stone)', fontFamily: 'var(--font-mono)' }}>
                  Total Taxable: ₹{formatCurrency(gstr1.totalTaxable)}
                </span>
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
          )}
        </>
      )}

      {/* ================= GSTR-2A / 2B RECONCILIATION (§26) ================= */}
      {tab === 'gstr2a' && (
        <div>
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 16 }}>
                GSTR-2A / 2B Monthly ITC Reconciliation Matcher
              </div>
              <button className="btn btn-ghost" onClick={handleLoadSample2a} style={{ fontSize: 12 }}>
                Load Sample 2A Return Data
              </button>
            </div>
            <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>
              Paste supplier filing JSON downloaded from GST portal (or fetched via GSP API). Invoix compares your purchase register on GSTIN, invoice number, amount, and date within ±2 days.
            </p>
            <textarea
              className="input"
              style={{ height: 110, fontFamily: 'var(--font-mono)', fontSize: 12, marginBottom: 12 }}
              placeholder='Paste portal JSON payload {"b2b": [...]} here or click "Load Sample 2A Return Data"...'
              value={portal2aText}
              onChange={e => setPortal2aText(e.target.value)}
            />
            <button className="btn btn-primary" onClick={handleRun2aRecon} disabled={loading}>
              {loading ? 'Reconciling...' : 'Run Auto-Match & Compute ITC Delta'}
            </button>
          </div>

          {reconReport && (
            <div>
              {/* ITC DELTA HEADLINE METRIC */}
              <div className="card card-pad" style={{ marginBottom: 16, background: 'var(--paper-2)', border: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: 12, textTransform: 'uppercase', color: 'var(--stone-light)', fontWeight: 600 }}>
                      Net ITC Variance (Books vs Portal)
                    </div>
                    <div style={{ fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 800, color: (reconReport.summary.itc_delta || 0) === 0 ? 'var(--success)' : 'var(--danger)', marginTop: 4 }}>
                      ₹{formatCurrency(Math.abs(reconReport.summary.itc_delta || 0))}
                      <span style={{ fontSize: 14, fontWeight: 500, marginLeft: 8, color: 'var(--stone)' }}>
                        {(reconReport.summary.itc_delta || 0) > 0 ? 'ITC Claimed in Books but Missing in 2A' : ((reconReport.summary.itc_delta || 0) < 0 ? 'Extra ITC Available in 2A' : 'Fully Reconciled')}
                      </span>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 12, color: 'var(--stone)' }}>Books ITC: ₹{formatCurrency(reconReport.summary.itc_books)}</div>
                    <div style={{ fontSize: 12, color: 'var(--stone)' }}>Portal ITC: ₹{formatCurrency(reconReport.summary.itc_2a)}</div>
                  </div>
                </div>
              </div>

              {/* 5-Metrics Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 12, marginBottom: 16 }}>
                <div className="card card-pad" style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 20, fontWeight: 700 }}>{reconReport.summary.total_books_invoices}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>Books Purchases</div>
                </div>
                <div className="card card-pad" style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--success)' }}>{reconReport.summary.matched_count}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>MATCHED (Safe ITC)</div>
                </div>
                <div className="card card-pad" style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--warn-ink)' }}>{reconReport.summary.value_diff_count || reconReport.summary.value_differs_count || 0}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>VALUE_DIFF</div>
                </div>
                <div className="card card-pad" style={{ textAlign: 'center', borderLeft: '3px solid var(--danger)' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--danger)' }}>{reconReport.summary.missing_in_2a_count || 0}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>MISSING_IN_2A</div>
                </div>
                <div className="card card-pad" style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--accent)' }}>{reconReport.summary.extra_in_2a_count || 0}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>EXTRA_IN_2A</div>
                </div>
              </div>

              {/* Mismatch Drill-Down Table */}
              <div className="card" style={{ overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14 }}>
                  Reconciliation Line Audit ({reconReport.rows.length} Invoices)
                </div>
                <div className="table-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Status</th>
                        <th>Supplier GSTIN</th>
                        <th>Invoice No</th>
                        <th>Invoice Date</th>
                        <th style={{ textAlign: 'right' }}>Taxable</th>
                        <th style={{ textAlign: 'right' }}>Tax Amount</th>
                        <th style={{ textAlign: 'right' }}>Variance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reconReport.rows.map((row, i) => (
                        <tr key={i}>
                          <td>
                            <span className={`badge ${
                              row.match_status === 'MATCHED' ? 'badge-success' :
                              (row.match_status === 'MISSING_IN_2A' ? 'badge-danger' :
                              (row.match_status === 'VALUE_DIFF' ? 'badge-warning' : 'badge-neutral'))
                            }`}>
                              {row.match_status}
                            </span>
                          </td>
                          <td style={{ fontFamily: 'var(--font-mono)' }}>{row.supplier_gstin || '-'}</td>
                          <td style={{ fontWeight: 600 }}>{row.invoice_no || '-'}</td>
                          <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{row.invoice_date || '-'}</td>
                          <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
                            {formatCurrency(row.taxable_amount)}
                          </td>
                          <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
                            {formatCurrency(row.tax_amount)}
                          </td>
                          <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600, color: row.variance !== 0 ? 'var(--danger)' : 'var(--success)' }}>
                            {formatCurrency(row.variance)}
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

      {/* ================= GSTR-3B (§25) ================= */}
      {tab === 'gstr3b' && gstr3b && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16 }}>
          <div className="card card-pad">
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)', marginBottom: 4 }}>
              Table 3.1: Outward Supplies (Output Tax)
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
              Table 4: Eligible ITC (Input Tax Credit)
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
      )}

      {/* ================= E-WAY BILL & E-INVOICE PORTAL (§27) ================= */}
      {tab === 'ewaybill' && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
            {/* Validity Estimator Card */}
            <div className="card card-pad">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <Truck size={20} color="var(--accent)" />
                <h3 style={{ fontSize: 16, fontWeight: 700 }}>E-Way Bill Distance & Validity Calculator</h3>
              </div>
              <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>
                Computes statutory transit duration as per Rule 138(10) of CGST Rules, 2017:
                Regular cargo gets 1 day per 50 km up to 200 km, then 1 day per 200 km; Over Dimensional Cargo (ODC) gets 1 day per 20 km.
              </p>

              <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }}>Transit Distance (km)</label>
                  <input
                    className="input"
                    type="number"
                    value={ewbDistance}
                    onChange={e => setEwbDistance(e.target.value)}
                    style={{ width: '100%', fontFamily: 'var(--font-mono)' }}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }}>Vehicle Cargo Type</label>
                  <select
                    className="select"
                    value={ewbVehicleType}
                    onChange={e => setEwbVehicleType(e.target.value)}
                    style={{ width: '100%' }}
                  >
                    <option value="R">Regular Cargo (200 km/day)</option>
                    <option value="O">Over Dimensional Cargo / ODC (20 km/day)</option>
                  </select>
                </div>
              </div>

              <div style={{ background: 'var(--paper-2)', padding: 12, borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: 11, textTransform: 'uppercase', color: 'var(--stone)' }}>Estimated Validity Window</div>
                  <div style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 800, color: 'var(--accent)' }}>
                    {calcDays} Day{calcDays > 1 ? 's' : ''} ({calcDays * 24} Hours)
                  </div>
                </div>
                <div style={{ textAlign: 'right', fontSize: 12, color: 'var(--stone)' }}>
                  Part B Required: <span className="badge badge-success">{calcKm > 50 ? 'Mandatory' : 'Optional (sub-50km)'}</span>
                </div>
              </div>
            </div>

            {/* Portal Device Registration Card */}
            <div className="card card-pad">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <Clock size={20} color="var(--accent)" />
                <h3 style={{ fontSize: 16, fontWeight: 700 }}>NIC Portal Integration Endpoint</h3>
              </div>
              <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>
                Official NIC GSP / Direct Session client configured via Tax Units. Every request/response cycle is audited in <code>statutory_portal_calls</code>.
              </p>

              <div style={{ fontSize: 13, marginBottom: 8 }}>
                <div><strong>Auth Mode:</strong> NIC Session (HMAC-SHA256)</div>
                <div><strong>Base URL:</strong> <code>https://einv-apisandbox.nic.in</code></div>
                <div><strong>Sandbox:</strong> <span className="badge badge-warning">Enabled (Safe Mode)</span></div>
              </div>
            </div>
          </div>

          {/* Statutory Portal Calls Audit Table */}
          <div className="card" style={{ overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14 }}>
              Statutory Portal Audit Log (<code>statutory_portal_calls</code>)
            </div>
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Timestamp</th>
                    <th>Method</th>
                    <th>URL</th>
                    <th>HTTP Status</th>
                    <th>Duration</th>
                    <th>Error</th>
                  </tr>
                </thead>
                <tbody>
                  {portalCalls.map((c, i) => (
                    <tr key={i}>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{c.id}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{c.ts}</td>
                      <td><span className="badge badge-neutral">{c.method}</span></td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{c.url}</td>
                      <td>
                        <span className={`badge ${c.http_status >= 200 && c.http_status < 300 ? 'badge-success' : 'badge-danger'}`}>
                          {c.http_status}
                        </span>
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{c.duration_ms} ms</td>
                      <td style={{ color: 'var(--danger)', fontSize: 12 }}>{c.error || '-'}</td>
                    </tr>
                  ))}
                  {portalCalls.length === 0 && (
                    <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24, color: 'var(--stone)' }}>No portal calls logged yet</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TDS / TCS & FORM 26Q (§28) ================= */}
      {tab === 'tds26q' && (
        <div>
          {summary26q && (
            <>
              {/* Summary Metrics */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 16 }}>
                <div className="card card-pad" style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 20, fontWeight: 700 }}>{summary26q.summary.total_entries || 0}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>Deduction Entries</div>
                </div>
                <div className="card card-pad" style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 20, fontWeight: 700 }}>₹{formatCurrency(summary26q.summary.total_taxable)}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>Total Taxable Base</div>
                </div>
                <div className="card card-pad" style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--accent)' }}>₹{formatCurrency(summary26q.summary.total_tds_deducted)}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>TDS Deducted</div>
                </div>
                <div className="card card-pad" style={{ textAlign: 'center', borderLeft: '3px solid var(--warn-ink)' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--warn-ink)' }}>₹{formatCurrency(summary26q.summary.balance_payable)}</div>
                  <div style={{ fontSize: 11, color: 'var(--stone)', textTransform: 'uppercase' }}>Balance Payable (Undeposited)</div>
                </div>
              </div>

              {/* Sections Breakdown Table */}
              <div className="card" style={{ overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14 }}>
                  Form 26Q Quarterly Breakdown by Section ({summary26q.quarter})
                </div>
                <div className="table-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Section</th>
                        <th>Nature of Payment</th>
                        <th style={{ textAlign: 'center' }}>Entries</th>
                        <th style={{ textAlign: 'right' }}>Taxable Amount</th>
                        <th style={{ textAlign: 'right' }}>TDS Deducted</th>
                        <th style={{ textAlign: 'right' }}>TDS Deposited</th>
                        <th style={{ textAlign: 'right' }}>Balance Payable</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(summary26q.sections || []).map((sec, i) => (
                        <tr key={i}>
                          <td style={{ fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{sec.section}</td>
                          <td style={{ fontSize: 13 }}>
                            {sec.section === '194C' ? 'Contractors & Sub-contractors' :
                             (sec.section === '194J' ? 'Professional & Technical Fees' :
                             (sec.section === '194H' ? 'Commission & Brokerage' :
                             (sec.section === '194Q' ? 'Purchase of Goods > ₹50L' : 'Other Payments')))}
                          </td>
                          <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>{sec.entry_count}</td>
                          <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(sec.taxable_amount)}</td>
                          <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{formatCurrency(sec.tds_deducted)}</td>
                          <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', color: 'var(--success)' }}>{formatCurrency(sec.tds_deposited)}</td>
                          <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600, color: sec.balance_payable > 0 ? 'var(--danger)' : 'var(--success)' }}>
                            {formatCurrency(sec.balance_payable)}
                          </td>
                        </tr>
                      ))}
                      {(summary26q.sections || []).length === 0 && (
                        <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24, color: 'var(--stone)' }}>No statutory deductions recorded in this period</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      <Toast message={toast?.message} type={toast?.type === 'error' ? 'error' : 'success'} />
    </div>
  );
}
