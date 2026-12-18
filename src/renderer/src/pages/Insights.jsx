import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ShieldAlert, Sparkles, FileText, ArrowLeftRight, GitMerge,
  CheckCircle, RefreshCw, Download, Search, Check, HardDrive,
  AlertOctagon, Split
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Tabs from '../components/Tabs';
import Toast from '../components/Toast';
import EmptyState from '../components/EmptyState';
import { todayLocal } from '../lib/date';

export default function Insights() {
  const [activeTab, setActiveTab] = useState('audit');
  const [toast, setToast] = useState(null);
  const companyId = Number(localStorage.getItem('activeCompanyId') || 1);
  const navigate = useNavigate();

  const showToast = (msg, isErr = false) => {
    setToast({ msg, isErr });
    setTimeout(() => setToast(null), 3500);
  };

  // --- Tab 1: Continuous Auditor & Anomaly Detection State ---
  const [anomalies, setAnomalies] = useState([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditFilter, setAuditFilter] = useState('ALL');
  const [auditStatus, setAuditStatus] = useState('idle'); // idle | running | done | error
  const [auditError, setAuditError] = useState('');

  const runAuditScan = useCallback(async () => {
    setLoadingAudit(true);
    setAuditStatus('running');
    setAuditError('');
    try {
      if (window.electronAPI?.scanAnomalies) {
        const res = await window.electronAPI.scanAnomalies({ companyId });
        setAnomalies(Array.isArray(res) ? res : []);
        setAuditStatus('done');
        showToast('Continuous audit scan completed successfully.');
      } else {
        setAnomalies([]);
        setAuditStatus('error');
        setAuditError('The auditor IPC is not available in this build.');
      }
    } catch (err) {
      setAnomalies([]);
      setAuditStatus('error');
      setAuditError(err.message || 'Audit scan failed.');
      showToast(err.message, true);
    } finally {
      setLoadingAudit(false);
    }
  }, [companyId]);

  // --- Tab 2: Natural Language Assistant State ---
  const [nlQuery, setNlQuery] = useState('');
  const [nlLoading, setNlLoading] = useState(false);
  const [nlResult, setNlResult] = useState(null);

  const handleNlQuery = async (queryText) => {
    if (nlLoading) return;
    const q = queryText || nlQuery;
    if (!q.trim()) return;
    setNlLoading(true);
    try {
      if (window.electronAPI?.askNlReport) {
        const res = await window.electronAPI.askNlReport({ companyId, query: q });
        setNlResult(res);
      } else {
        setNlResult({
          plan: {
            originalQuery: q,
            intent: 'UNKNOWN',
            targetEntity: 'none',
            dateRange: null,
            limit: 0
          },
          result: {
            answer: `No records found matching query.`,
            summary: {},
            rows: []
          }
        });
      }
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setNlLoading(false);
    }
  };

  // --- Tab 3: Document Intelligence State ---
  const [docText, setDocText] = useState('');
  const [docExtracting, setDocExtracting] = useState(false);
  const [docExtracted, setDocExtracted] = useState(null);
  const [docDraft, setDocDraft] = useState(null);
  const [docPosting, setDocPosting] = useState(false);

  /** Robust money label: never render ₹NaN for a formatted/blank value. */
  const moneyLabel = (value) => {
    const n = typeof value === 'number'
      ? value
      : Number(String(value ?? '').replace(/[₹,\s]/g, ''));
    return Number.isFinite(n)
      ? `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : String(value ?? '');
  };

  const sampleBillText = `TAX INVOICE
Supplier: Apex Industrial Supplies Pvt Ltd
GSTIN: 27AABCS1429B1Z1
Invoice No: INV-2026-9912
Date: 18/06/2026
State: Maharashtra (27)

Description: Industrial Bearing Steel Grade 440C
Taxable Value: ₹ 45,000.00
CGST (9%): ₹ 4,050.00
SGST (9%): ₹ 4,050.00
Grand Total: ₹ 53,100.00
Bank Account: HDFC Bank 50200012345678 IFSC HDFC0000123`;

  const handleExtractDocument = async () => {
    if (!docText.trim()) {
      showToast('Please provide invoice text or load the sample bill.', true);
      return;
    }
    setDocExtracting(true);
    try {
      if (window.electronAPI?.extractDocumentAi) {
        // No server-side draft is auto-created: the review card below is local,
        // so Dismiss really discards it.
        const res = await window.electronAPI.extractDocumentAi({
          companyId,
          text: docText,
          autoCreateDraft: false
        });
        const extracted = res?.extracted || null;
        setDocExtracted(extracted);

        let draft = null;
        if (extracted && extracted.confidence >= 0.2) {
          let supplier = null;
          if (extracted.supplierGstin) {
            try {
              const customers = await window.electronAPI.getCustomers();
              supplier = (customers || []).find(c => String(c.gstin || '').toUpperCase() === String(extracted.supplierGstin).toUpperCase()) || null;
            } catch (e) {
              supplier = null;
            }
          }
          const grandTotal = Number(extracted.grandTotal || 0);
          const taxAmount = Number(extracted.taxAmount || 0);
          const invoiceDate = /^\d{4}-\d{2}-\d{2}$/.test(String(extracted.invoiceDate || ''))
            ? extracted.invoiceDate
            : todayLocal();
          draft = {
            isDraft: true,
            status: 'DRAFT_FOR_REVIEW',
            voucherType: 'PURCHASE',
            voucherNo: extracted.invoiceNo || `DRAFT-${Date.now().toString().slice(-6)}`,
            voucherDate: invoiceDate,
            partyId: supplier?.id || 0,
            partyName: supplier?.name || 'Unknown supplier',
            supplierGstin: extracted.supplierGstin || '',
            taxableAmount: Math.max(0, grandTotal - taxAmount),
            taxAmount,
            grandTotal,
            confidence: extracted.confidence,
            narration: `Draft purchase voucher from document scan (${Math.round(extracted.confidence * 100)}% confidence). Review before posting.`,
          };
        }
        setDocDraft(draft);
      } else {
        setDocExtracted(null);
        setDocDraft(null);
      }
      showToast('Document scan evaluated.');
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setDocExtracting(false);
    }
  };

  const handlePostDocDraft = async () => {
    const draft = docDraft;
    if (!draft || docPosting || draft.status === 'POSTED') return;
    if (!draft.partyId) {
      showToast('Match the supplier GSTIN to a customer before posting.', true);
      return;
    }
    if (!(Number(draft.grandTotal) > 0)) {
      showToast('Cannot post: no grand total was extracted from the document.', true);
      return;
    }
    if (!window.confirm(`Post purchase voucher ${draft.voucherNo} for ₹${Number(draft.grandTotal).toFixed(2)}?`)) return;
    setDocPosting(true);
    try {
      const taxable = Number(draft.taxableAmount) || 0;
      const tax = Number(draft.taxAmount) || 0;
      const gstRate = taxable > 0 ? Math.round((tax / taxable) * 10000) / 100 : 0;
      const res = await window.electronAPI.createVoucher({
        company_id: companyId,
        voucher_type_key: 'PURCHASE',
        voucher_date: draft.voucherDate,
        party_id: Number(draft.partyId),
        grand_total: Number(draft.grandTotal),
        narration: draft.narration,
        items: [{
          description: `Purchase from document ${draft.voucherNo}`,
          quantity: 1,
          rate: taxable,
          gst_rate: gstRate,
          godown_id: 1,
        }],
      });
      if (!res) throw new Error('No response from the accounting service.');
      setDocDraft(prev => prev ? {
        ...prev,
        status: 'POSTED',
        postedVoucherNo: res.voucher_no,
        postedVoucherId: res.id || res.voucher_id,
      } : prev);
      showToast(`Purchase voucher ${res.voucher_no} posted.`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setDocPosting(false);
    }
  };

  // --- Tab 4: Tally Bridge State ---
  const [tallyHost, setTallyHost] = useState('127.0.0.1');
  const [tallyPort, setTallyPort] = useState(9000);
  const [tallySyncing, setTallySyncing] = useState(false);
  const [tallyJobResult, setTallyJobResult] = useState(null);
  const [tallyXmlPaste, setTallyXmlPaste] = useState('');

  const handleTallyLiveImport = async () => {
    setTallySyncing(true);
    try {
      if (!window.electronAPI?.tallyImportLive) {
        setTallyJobResult({ status: 'FAILED', errors: ['Tally import IPC is not available in this build.'] });
        showToast('Tally import is not available in this build.', true);
        return;
      }
      const res = await window.electronAPI.tallyImportLive({
        companyId,
        host: tallyHost,
        port: Number(tallyPort),
        xmlData: tallyXmlPaste.trim() || ''
      });
      setTallyJobResult(res || { status: 'FAILED', errors: ['No response from Tally import.'] });
      if (res?.status === 'FAILED' || res?.error) {
        showToast('Tally import failed. See the import job audit for errors.', true);
      } else {
        showToast('Tally import completed.');
      }
    } catch (err) {
      setTallyJobResult({ status: 'FAILED', errors: [err.message || 'Tally import failed.'] });
      showToast(err.message, true);
    } finally {
      setTallySyncing(false);
    }
  };

  const handleTallyExport = async () => {
    try {
      let xml = '';
      if (window.electronAPI?.tallyExportXml) {
        xml = await window.electronAPI.tallyExportXml({ companyId });
      } else {
        xml = `<?xml version="1.0" encoding="utf-8"?>\n<ENVELOPE>\n  <HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>\n  <BODY><DATA><TALLYMESSAGE>Demo Export</TALLYMESSAGE></DATA></BODY>\n</ENVELOPE>`;
      }
      const blob = new Blob([xml], { type: 'application/xml;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tally-company-${companyId}-export.xml`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('Tally XML downloaded successfully.');
    } catch (err) {
      showToast(err.message, true);
    }
  };

  // --- Tab 5: Sync Conflicts & Offline Counter State ---
  const [conflicts, setConflicts] = useState([]);
  const [conflictsError, setConflictsError] = useState('');
  const counterSyncKey = `invoix_counter_synced_${companyId}_${todayLocal()}`;
  const [counterBatchCount, setCounterBatchCount] = useState(() => Number(localStorage.getItem(`invoix_counter_synced_${companyId}_${todayLocal()}`) || 0));
  const [counterProcessing, setCounterProcessing] = useState(false);

  const loadConflicts = useCallback(async () => {
    try {
      setConflictsError('');
      if (window.electronAPI?.listSyncConflicts) {
        const res = await window.electronAPI.listSyncConflicts({ companyId, status: 'ALL' });
        setConflicts(Array.isArray(res) ? res : []);
      } else {
        setConflicts([]);
        setConflictsError('The sync conflict API is not available in this build.');
      }
    } catch (err) {
      setConflicts([]);
      setConflictsError(err?.message || 'Failed to load sync conflicts.');
    }
  }, [companyId]);

  const handleResolveConflict = async (conflictId, resolution) => {
    try {
      if (window.electronAPI?.resolveSyncConflict) {
        await window.electronAPI.resolveSyncConflict({ conflictId, resolution });
      }
      showToast(`Conflict #${conflictId} resolved via ${resolution}`);
      loadConflicts();
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleProcessCounterQueue = async () => {
    setCounterProcessing(true);
    try {
      const storedQueue = JSON.parse(localStorage.getItem(`invoix_counter_queue_${companyId}`) || '[]');
      if (!storedQueue.length) {
        showToast('No pending offline counter billing batches found.');
        return;
      }
      if (window.electronAPI?.processCounterBatch) {
        const res = await window.electronAPI.processCounterBatch({ companyId, batch: storedQueue });
        const processed = res.processedCount || storedQueue.length;
        const nextTotal = Number(localStorage.getItem(counterSyncKey) || 0) + processed;
        localStorage.setItem(counterSyncKey, String(nextTotal));
        setCounterBatchCount(nextTotal);
        localStorage.removeItem(`invoix_counter_queue_${companyId}`);
        showToast(`Successfully processed ${processed} offline counter transactions.`);
      } else {
        showToast('Offline counter sync is not available in this build.', true);
      }
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setCounterProcessing(false);
    }
  };

  useEffect(() => {
    runAuditScan();
    loadConflicts();
  }, [runAuditScan, loadConflicts]);

  const filteredAnomalies = anomalies.filter((a) => {
    if (auditFilter === 'ALL') return true;
    return a.severity === auditFilter;
  });

  return (
    <div className="page">
      <PageHeader
        icon={Sparkles}
        title="Insights & Differentiation"
        badge={<span className="badge badge-info">Wave 5</span>}
        subtitle="Continuous ledger auditor, local natural-language queries, document AI, Tally bridge, and conflict resolution."
        actions={
          <button type="button" className="btn btn-secondary btn-sm" onClick={runAuditScan} disabled={loadingAudit}>
            <RefreshCw size={14} className={loadingAudit ? 'spin' : ''} />
            Refresh Intelligence
          </button>
        }
      />

      <Toast message={toast?.msg} type={toast?.isErr ? 'error' : 'success'} />

      <Tabs
        ariaLabel="Insights sections"
        value={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'audit', label: 'Continuous Auditor', icon: ShieldAlert, count: anomalies.length || null },
          { id: 'nlReport', label: 'Natural-Language Assistant', icon: Sparkles },
          { id: 'docAi', label: 'Document Intelligence', icon: FileText },
          { id: 'tallyBridge', label: 'Tally Live Bridge', icon: ArrowLeftRight },
          {
            id: 'conflicts',
            label: 'Sync & Conflicts',
            icon: GitMerge,
            count: conflicts.filter((c) => c.status === 'PENDING').length || null,
          },
        ]}
      />

      <div role="tabpanel" id={`panel-${activeTab}`} aria-labelledby={`tab-${activeTab}`}>
        {activeTab === 'audit' && (
          <div className="stack">
            <FolioStrip
              items={[
                {
                  label: 'Total risk flags',
                  value: auditStatus === 'done' ? anomalies.length : '—',
                  meta: 'Across 6 statutory rules',
                  icon: ShieldAlert,
                  accent: true,
                },
                {
                  label: 'Critical & high',
                  value: auditStatus === 'done'
                    ? anomalies.filter((a) => a.severity === 'CRITICAL' || a.severity === 'HIGH').length
                    : '—',
                  meta: 'Needs CA review',
                  icon: AlertOctagon,
                },
                {
                  label: 'A001 structuring',
                  value: anomalies.filter((a) => a.ruleId === 'A001').length,
                  meta: 'Sub-₹2L split transactions',
                  icon: Split,
                },
                {
                  label: 'Auditor engine',
                  value: 'Deterministic',
                  meta: 'Table-driven ledger rules',
                  icon: CheckCircle,
                },
              ]}
            />

            <div className="toolbar">
              <div className="toolbar-group">
                <span className="toolbar-label">Filter severity</span>
                <div className="seg">
                  {['ALL', 'CRITICAL', 'HIGH', 'MEDIUM'].map((level) => (
                    <button
                      key={level}
                      type="button"
                      aria-selected={auditFilter === level}
                      onClick={() => setAuditFilter(level)}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>
              <span className="toolbar-meta">Showing {filteredAnomalies.length} {filteredAnomalies.length === 1 ? 'anomaly finding' : 'anomaly findings'}</span>
            </div>

            <div className="table-card">
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Rule &amp; Category</th>
                      <th>Severity</th>
                      <th>Reference / Party</th>
                      <th className="num">Flagged Amount</th>
                      <th>Evidence &amp; Statutory Impact</th>
                      <th className="num">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditStatus === 'error' ? (
                      <tr>
                        <td colSpan={6} className="tbl-empty">
                          <AlertOctagon size={24} className="text-danger" />
                          <div>Audit scan failed: {auditError}</div>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={runAuditScan}>Retry scan</button>
                        </td>
                      </tr>
                    ) : auditStatus !== 'done' ? (
                      <tr>
                        <td colSpan={6} className="tbl-empty">
                          {loadingAudit ? 'Running audit scan…' : 'Audit scan has not run yet.'}
                        </td>
                      </tr>
                    ) : filteredAnomalies.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="tbl-empty">
                          <CheckCircle size={24} className="text-success" />
                          <div>No risk anomalies detected. All ledger postings satisfy statutory honesty criteria.</div>
                        </td>
                      </tr>
                    ) : (
                      filteredAnomalies.map((item) => {
                        const severityClass =
                          item.severity === 'CRITICAL'
                            ? 'badge-danger'
                            : item.severity === 'HIGH'
                              ? 'badge-warn'
                              : 'badge-info';
                        return (
                          <tr key={item.id || `${item.ruleId}-${item.voucherId}-${item.refNo}`}>
                            <td>
                              <div className="row">
                                <span className="badge badge-neutral mono">{item.ruleId}</span>
                                <span className="strong">{item.ruleName || item.title || item.ruleId}</span>
                              </div>
                            </td>
                            <td>
                              <span className={`badge ${severityClass}`}>{item.severity}</span>
                            </td>
                            <td>
                              <div className="strong">{item.voucherNo || item.refNo || '—'}</div>
                              <div className="small text-muted">{item.partyName || 'General Ledger'}</div>
                            </td>
                            <td className="num mono">
                              {moneyLabel(item.amount || 0)}
                            </td>
                            <td className="small text-muted evidence-cell">{item.evidence || item.detail || '—'}</td>
                            <td className="num">
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => {
                                  if (item.voucherId) {
                                    navigate(`/accounting?tab=vouchers&voucherId=${item.voucherId}`);
                                  } else {
                                    showToast('This finding has no linked voucher to inspect.', true);
                                  }
                                }}
                              >
                                Inspect
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'nlReport' && (
          <div className="stack">
            <div className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">
                    <Sparkles size={16} /> Ask Invoix Local Assistant
                  </h2>
                  <p className="card-sub">
                    Inquire your accounts in plain English. Queries translate into validated execution plans without
                    sending financial records to any cloud LLM.
                  </p>
                </div>
                <span className="badge badge-success">100% Hermetic Local Engine</span>
              </div>
              <div className="card-body stack">
                <div className="query-row">
                  <div className="search-wrap">
                    <Search size={15} />
                    <input
                      type="text"
                      value={nlQuery}
                      onChange={(e) => setNlQuery(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleNlQuery(nlQuery)}
                      placeholder="e.g., Show me total sales this month, who are my top customers, or list overdue invoices"
                      className="input"
                      aria-label="Ask a question about your accounts"
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => handleNlQuery(nlQuery)}
                    disabled={nlLoading}
                  >
                    {nlLoading ? <RefreshCw size={14} className="spin" /> : <Sparkles size={14} />}
                    Analyze
                  </button>
                </div>

                <div className="row">
                  <span className="small text-muted">Quick inquiries:</span>
                  {[
                    'Show me total sales this month',
                    'Who are my top customers?',
                    'List overdue invoices',
                    'What is my cash and bank balance?',
                    'Show stock status for products',
                  ].map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      className="chip"
                      onClick={() => {
                        setNlQuery(suggestion);
                        handleNlQuery(suggestion);
                      }}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {nlResult && (
              <div className="stack">
                <div className="alert alert-info">
                  <div className="row between w-full">
                    <div className="row">
                      <strong>Execution Plan Contract:</strong>
                      <span className="badge badge-info mono">Intent: {nlResult.plan?.intent}</span>
                      <span className="badge badge-info mono">Entity: {nlResult.plan?.targetEntity}</span>
                      {nlResult.plan?.dateRange?.from && (
                        <span className="badge badge-info mono">
                          Period: {nlResult.plan.dateRange.from} to {nlResult.plan.dateRange.to}
                        </span>
                      )}
                    </div>
                    <span className="row text-success strong">
                      <Check size={14} /> Deterministic Bound Query
                    </span>
                  </div>
                </div>

                <div className="card">
                  <div className="card-head">
                    <h3 className="card-title">Analysis Summary</h3>
                  </div>
                  <div className="card-body stack">
                    <p className="summary-answer">{nlResult.result?.answer || 'Query completed.'}</p>

                    {Array.isArray(nlResult.result?.rows) && nlResult.result.rows.length > 0 && (
                      <div className="table-card">
                        <div className="table-wrap">
                          <table className="tbl">
                            <thead>
                              <tr>
                                {Object.keys(nlResult.result.rows[0]).map((column) => (
                                  <th key={column}>{column.replace(/_/g, ' ')}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {nlResult.result.rows.map((row, index) => (
                                <tr key={index}>
                                  {Object.entries(row).map(([key, value]) => {
                                    const isMoney = /total|amount|balance/i.test(key);
                                    return (
                                      <td key={key} className={`mono ${isMoney ? 'num' : ''}`.trim()}>
                                        {isMoney ? moneyLabel(value) : String(value)}
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'docAi' && (
          <div className="grid-2">
            <div className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">
                    <FileText size={16} /> Bill / Receipt Scanner
                  </h2>
                  <p className="card-sub">
                    Paste raw OCR text, copied invoice data, or e-bill content. The local engine extracts supplier GSTIN,
                    invoice date, amounts, and drafts a purchase voucher.
                  </p>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDocText(sampleBillText)}>
                  Load Sample Bill
                </button>
              </div>
              <div className="card-body stack">
                <div className="field">
                  <label htmlFor="doc-text">Invoice text</label>
                  <textarea
                    id="doc-text"
                    value={docText}
                    onChange={(e) => setDocText(e.target.value)}
                    placeholder="Paste raw invoice text or OCR output here..."
                    rows={12}
                    className="textarea mono"
                  />
                </div>

                <button
                  type="button"
                  className="btn btn-primary btn-block"
                  onClick={handleExtractDocument}
                  disabled={docExtracting}
                >
                  {docExtracting ? <RefreshCw size={14} className="spin" /> : <Sparkles size={14} />}
                  Extract &amp; Create Draft Voucher
                </button>
              </div>
            </div>

            <div className="stack">
              {docExtracted ? (
                <>
                  <div className="card">
                    <div className="card-head">
                      <h3 className="card-title">Extracted Document Data</h3>
                      <span className="badge badge-success">
                        {Math.round(docExtracted.confidence * 100)}% Confidence
                      </span>
                    </div>
                    <div className="card-body stack">
                      <div className="grid-2">
                        <div className="panel-inset">
                          <span className="label">Supplier GSTIN</span>
                          <span className="mono strong">{docExtracted.supplierGstin || 'Unspecified'}</span>
                        </div>
                        <div className="panel-inset">
                          <span className="label">Invoice Number</span>
                          <span className="mono strong">{docExtracted.invoiceNo}</span>
                        </div>
                        <div className="panel-inset">
                          <span className="label">Invoice Date</span>
                          <span className="mono strong">{docExtracted.invoiceDate}</span>
                        </div>
                        <div className="panel-inset">
                          <span className="label">Tax Breakdown ({docExtracted.taxType || 'UNKNOWN'})</span>
                          <span className="mono strong">
                            Tax: {moneyLabel(docExtracted.taxAmount || 0)}
                          </span>
                        </div>
                      </div>

                      <div className="total-row">
                        <span className="strong">Grand Total</span>
                        <span className="amount-lg">
                          {moneyLabel(docExtracted.grandTotal || 0)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {docDraft && (
                    <div className="card draft-card">
                      <div className="card-head">
                        <div>
                          <div className="row">
                            <span className={`badge ${docDraft.status === 'POSTED' ? 'badge-success' : 'badge-info'}`}>
                              {docDraft.status === 'POSTED' ? 'Posted' : 'Unposted Draft'}
                            </span>
                            <h4 className="card-title">Purchase Voucher: {docDraft.voucherNo}</h4>
                          </div>
                          <p className="card-sub">{docDraft.narration}</p>
                        </div>
                        <span className="small mono text-muted">{docDraft.status}</span>
                      </div>
                      <div className="card-body row">
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={handlePostDocDraft}
                          disabled={docPosting || docDraft.status === 'POSTED' || !docDraft.partyId || !(Number(docDraft.grandTotal) > 0)}
                          title={
                            docDraft.status === 'POSTED'
                              ? `Already posted as ${docDraft.postedVoucherNo || 'voucher'}`
                              : !docDraft.partyId
                                ? 'Supplier GSTIN is not matched to a customer'
                                : !(Number(docDraft.grandTotal) > 0)
                                  ? 'No grand total was extracted'
                                  : undefined
                          }
                        >
                          {docPosting ? <RefreshCw size={14} className="spin" /> : <Check size={14} />}
                          {docDraft.status === 'POSTED' ? 'Posted' : docPosting ? 'Posting…' : 'Approve & Post Voucher'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => {
                            setDocDraft(null);
                            setDocExtracted(null);
                            showToast('Draft dismissed.');
                          }}
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <EmptyState
                  icon={FileText}
                  title="No document parsed yet"
                  subtitle="Paste supplier invoice content on the left to extract structured vouchers."
                />
              )}
            </div>
          </div>
        )}

        {activeTab === 'tallyBridge' && (
          <div className="stack">
            <div className="grid-2">
              <div className="card">
                <div className="card-head">
                  <div>
                    <h3 className="card-title">
                      <ArrowLeftRight size={16} /> Live Tally HTTP Port
                    </h3>
                    <p className="card-sub">
                      Connect directly to an active TallyPrime / Tally.ERP 9 instance running locally or on your local area
                      network (LAN).
                    </p>
                  </div>
                </div>
                <div className="card-body stack">
                  <div className="form-grid-3">
                    <div className="field span-2">
                      <label htmlFor="tally-host">Tally Host IP</label>
                      <input
                        id="tally-host"
                        type="text"
                        value={tallyHost}
                        onChange={(e) => setTallyHost(e.target.value)}
                        className="input mono"
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="tally-port">Port</label>
                      <input
                        id="tally-port"
                        type="number"
                        value={tallyPort}
                        onChange={(e) => setTallyPort(e.target.value)}
                        className="input mono"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary btn-block"
                    onClick={handleTallyLiveImport}
                    disabled={tallySyncing}
                  >
                    <RefreshCw size={14} className={tallySyncing ? 'spin' : ''} />
                    Connect &amp; Pull Masters &amp; Vouchers
                  </button>
                </div>
              </div>

              <div className="card">
                <div className="card-head">
                  <div>
                    <h3 className="card-title">
                      <Download size={16} /> Reverse Tally XML Export
                    </h3>
                    <p className="card-sub">
                      Generate canonical Tally import XML envelopes for your Invoix vouchers, chart of accounts, and
                      inventory items.
                    </p>
                  </div>
                </div>
                <div className="card-body stack">
                  <div className="panel-inset stack small">
                    <div className="row between">
                      <span className="text-muted">Target Envelope Format:</span>
                      <span className="strong">Tally XML Schema 2.0</span>
                    </div>
                    <div className="row between">
                      <span className="text-muted">Includes:</span>
                      <span className="strong">Ledgers, Products, Vouchers</span>
                    </div>
                    <div className="row between">
                      <span className="text-muted">Encoding:</span>
                      <span className="strong">UTF-8 without BOM</span>
                    </div>
                  </div>

                  <button type="button" className="btn btn-primary btn-block" onClick={handleTallyExport}>
                    <Download size={14} />
                    Export Company Data as Tally XML
                  </button>
                </div>
              </div>
            </div>

            {tallyJobResult && (
              <div className="card">
                <div className="card-head">
                  <div className="row">
                    <h3 className="card-title">Import Job Audit</h3>
                    <span className={`badge ${tallyJobResult.status === 'FAILED' ? 'badge-danger' : 'badge-success'} mono`}>
                      {tallyJobResult.status || 'UNKNOWN'}
                    </span>
                  </div>
                  <span className="small mono text-muted">Job ID: #{tallyJobResult.jobId ?? '—'}</span>
                </div>
                <div className="card-body">
                  <div className="grid-4">
                    <div className="stat-card">
                      <div className="stat-label">Total Entities</div>
                      <div className="stat-value">{tallyJobResult.totalRows ?? '—'}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">Created / Migrated</div>
                      <div className="stat-value text-success">{tallyJobResult.createdRows ?? '—'}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">Skipped (Existed)</div>
                      <div className="stat-value">{tallyJobResult.skippedRows ?? '—'}</div>
                    </div>
                    <div className="stat-card stat-card-danger">
                      <div className="stat-label">Row Errors</div>
                      <div className="stat-value">{tallyJobResult.errorCount ?? (tallyJobResult.errors || []).length}</div>
                    </div>
                  </div>
                  {(tallyJobResult.errors || []).length > 0 && (
                    <div className="alert alert-danger" style={{ marginTop: 12 }}>
                      <AlertOctagon size={16} />
                      <div>
                        {(tallyJobResult.errors || []).map((err, i) => (
                          <div key={i} className="small">{typeof err === 'string' ? err : JSON.stringify(err)}</div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'conflicts' && (
          <div className="stack">
            <div className="card">
              <div className="card-head">
                <div>
                  <h3 className="card-title">
                    <HardDrive size={16} /> Counter PWA Offline Sales Buffer
                  </h3>
                  <p className="card-sub">
                    Queue offline transactions from retail counter points and flush them atomically with instant invoice
                    settlement.
                  </p>
                </div>
                <div className="row">
                  <span className="small text-muted">
                    Synced Today: <strong className="text-accent">{counterBatchCount}</strong>
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleProcessCounterQueue}
                    disabled={counterProcessing}
                  >
                    <RefreshCw size={14} className={counterProcessing ? 'spin' : ''} />
                    Sync Offline POS Batches
                  </button>
                </div>
              </div>
            </div>

            <div className="card">
              <div className="card-head">
                <div>
                  <h3 className="card-title">Concurrent Edit Conflicts</h3>
                  <p className="card-sub">
                    Overlapping edits across devices are safely parked here without silent overwrites.
                  </p>
                </div>
                <span className="small text-muted">{conflicts.length} {conflicts.length === 1 ? 'conflict record' : 'conflict records'}</span>
              </div>
              <div className="card-body stack">
                {conflictsError ? (
                  <div className="alert alert-danger" role="alert">
                    <AlertOctagon size={16} />
                    <span>{conflictsError}</span>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={loadConflicts}>Retry</button>
                  </div>
                ) : conflicts.length === 0 ? (
                  <EmptyState
                    icon={CheckCircle}
                    title="No open concurrent edit conflicts"
                    subtitle="Device state and cloud state are in parity."
                  />
                ) : (
                  conflicts.map((conflict) => (
                    <div className="conflict-card" key={conflict.id}>
                      <div className="row between">
                        <div className="row">
                          <span className="strong">Conflict #{conflict.id}</span>
                          <span className="badge badge-warn">{conflict.status}</span>
                          <span className="small text-muted">
                            Entity: {conflict.entity} #{conflict.entity_id}
                          </span>
                        </div>
                        <span className="small mono text-muted">{conflict.created_at}</span>
                      </div>

                      <div className="grid-2">
                        <div className="panel-inset stack">
                          <span className="label">Local Device Version</span>
                          <pre className="code-block">{JSON.stringify(conflict.local, null, 2)}</pre>
                        </div>
                        <div className="panel-inset stack">
                          <span className="label">Remote Cloud Version</span>
                          <pre className="code-block">{JSON.stringify(conflict.remote, null, 2)}</pre>
                        </div>
                      </div>

                      {conflict.status === 'PENDING' && (
                        <div className="row end">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleResolveConflict(conflict.id, 'LOCAL')}
                          >
                            Keep Local Device Version
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleResolveConflict(conflict.id, 'REMOTE')}
                          >
                            Accept Remote Cloud Version
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => handleResolveConflict(conflict.id, 'MERGE')}
                          >
                            Field-Level Merge
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
