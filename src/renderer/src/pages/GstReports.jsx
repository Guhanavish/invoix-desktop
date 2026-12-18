import React, { useState, useEffect, useRef } from 'react';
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
  ArrowRight,
  Copy,
  FileJson
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Tabs from '../components/Tabs';
import Toast from '../components/Toast';
import { localDateString, firstOfPreviousMonth } from '../lib/date';

const formatCurrency = (val) =>
  new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);

const PERIOD_RE = /^(0[1-9]|1[0-2])\d{4}$/;

// Mirrors invoix-core validateVehicleNumber so the form rejects exactly what the
// generator would reject (the core module is not exposed to the renderer).
const VEHICLE_NO_RE = /^[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{1,4}$/;

const SUB_SUPPLY_TYPES = [
  { code: '1', label: 'Supply' },
  { code: '2', label: 'Import' },
  { code: '3', label: 'Export' },
  { code: '4', label: 'Job Work' },
  { code: '5', label: 'For Own Use' },
  { code: '12', label: 'Others' },
];
const SUB_SUPPLY_LABEL = Object.fromEntries(SUB_SUPPLY_TYPES.map(t => [t.code, t.label]));

function validateVehicleNo(value) {
  if (!value) return { valid: false, error: 'Vehicle number is required' };
  const clean = String(value).toUpperCase().replace(/[\s-]/g, '');
  if (!VEHICLE_NO_RE.test(clean)) {
    return { valid: false, error: 'Invalid vehicle number format (e.g. MH12AB1234)' };
  }
  return { valid: true, vehicleNo: clean };
}

const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const fieldLabelStyle = { fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 };
const metricLabelStyle = { fontSize: 11, textTransform: 'uppercase', color: 'var(--stone)' };
const metricValueStyle = { fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 800, color: 'var(--accent)' };
const metricMetaStyle = { fontSize: 11, color: 'var(--stone)' };

/** MMYYYY return period for an ISO date (local calendar). */
function periodFromDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`;
}

/** First/last calendar day covered by an MMYYYY period. */
function periodRange(period) {
  if (!PERIOD_RE.test(period || '')) return null;
  const month = Number(period.slice(0, 2));
  const year = Number(period.slice(2));
  const mm = String(month).padStart(2, '0');
  const lastDay = new Date(year, month, 0).getDate();
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(lastDay).padStart(2, '0')}` };
}

/** Indian financial-year quarter (Q1 Apr–Jun … Q4 Jan–Mar) for an MMYYYY period. */
function quarterFromPeriod(period) {
  if (!PERIOD_RE.test(period || '')) return '';
  const month = Number(period.slice(0, 2));
  if (month >= 4 && month <= 6) return 'Q1';
  if (month >= 7 && month <= 9) return 'Q2';
  if (month >= 10 && month <= 12) return 'Q3';
  return 'Q4';
}

export default function GstReports() {
  const [tab, setTab] = useState('gstr1'); // 'gstr1' | 'gstr3b' | 'gstr2a' | 'ewaybill' | 'tds26q'
  const [from, setFrom] = useState(() => firstOfPreviousMonth());
  const [to, setTo] = useState(() => localDateString());
  const [periodFp, setPeriodFp] = useState(() => periodFromDate(localDateString()));
  const [debouncedPeriod, setDebouncedPeriod] = useState(() => periodFromDate(localDateString()));
  const [periodError, setPeriodError] = useState('');
  const [toast, setToast] = useState(null);
  const requestSeq = useRef(0);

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
  const [loadError, setLoadError] = useState('');
  const [isSample2a, setIsSample2a] = useState(false);

  // E-way bill calculator state
  const [ewbDistance, setEwbDistance] = useState(150);
  const [ewbVehicleType, setEwbVehicleType] = useState('R'); // 'R' | 'O'

  // E-way bill payload generator state (local JSON only, never filed here)
  const [ewbInvoices, setEwbInvoices] = useState([]);
  const [ewbInvoicesLoading, setEwbInvoicesLoading] = useState(false);
  const [ewbInvoicesError, setEwbInvoicesError] = useState('');
  const [ewbCompany, setEwbCompany] = useState(null);
  const [ewbTaxUnit, setEwbTaxUnit] = useState(null);
  const [ewbInvoiceId, setEwbInvoiceId] = useState('');
  const [ewbInvoice, setEwbInvoice] = useState(null);
  const [ewbInvoiceLoading, setEwbInvoiceLoading] = useState(false);
  const [ewbTransporter, setEwbTransporter] = useState({
    vehicleNo: '',
    vehicleType: 'R',
    distance: '',
    transporterId: '',
    transporterName: '',
    transDocNo: '',
    transDocDate: '',
    supplyType: 'Regular',
    subSupplyType: '1',
  });
  const [ewbVehicleError, setEwbVehicleError] = useState('');
  const [ewbGenerating, setEwbGenerating] = useState(false);
  const [ewbGenError, setEwbGenError] = useState('');
  const [ewbResult, setEwbResult] = useState(null);

  const companyId = localStorage.getItem('activeCompanyId') || '1';

  // The return period follows the "to" date; it stays editable for manual
  // override but is never a hardcoded month again.
  useEffect(() => {
    const derived = periodFromDate(to);
    if (derived) setPeriodFp(derived);
  }, [to]);

  // Typing in the period field must not refire GSTR-1 on every keystroke.
  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedPeriod(periodFp), 400);
    return () => clearTimeout(timeout);
  }, [periodFp]);

  // A report for the previous period must not linger after the period changes.
  useEffect(() => {
    setReconReport(null);
  }, [debouncedPeriod]);

  // E-way Bill generator: invoices for the active company plus the company /
  // default tax unit used as the consignor on Part A.
  useEffect(() => {
    if (tab !== 'ewaybill') return undefined;
    let cancelled = false;
    const cid = Number(companyId) || 1;
    (async () => {
      setEwbInvoicesLoading(true);
      setEwbInvoicesError('');
      try {
        const list = await window.electronAPI?.getInvoices?.({ company_id: cid });
        if (cancelled) return;
        const rows = Array.isArray(list) ? list : (Array.isArray(list?.data) ? list.data : []);
        setEwbInvoices(rows);
      } catch (err) {
        if (cancelled) return;
        setEwbInvoices([]);
        setEwbInvoicesError(err?.message || 'Could not load invoices.');
      } finally {
        if (!cancelled) setEwbInvoicesLoading(false);
      }
    })();
    (async () => {
      try {
        const companyRow = await window.electronAPI?.getCompany?.(cid);
        if (cancelled) return;
        setEwbCompany(companyRow || null);
        const units = await window.electronAPI?.listTaxUnits?.(cid);
        if (cancelled) return;
        const unitRows = Array.isArray(units) ? units : (Array.isArray(units?.data) ? units.data : []);
        setEwbTaxUnit(unitRows.find(u => u.is_default) || unitRows[0] || null);
      } catch {
        // Best effort: the generator reports whichever required fields are missing.
      }
    })();
    return () => { cancelled = true; };
  }, [tab, companyId]);

  useEffect(() => {
    loadReports();
  }, [tab, from, to, companyId, debouncedPeriod]);

  async function loadReports() {
    if (!PERIOD_RE.test(periodFp)) {
      setPeriodError('Return period must be MMYYYY, e.g. 062026.');
      return;
    }
    setPeriodError('');
    const seq = ++requestSeq.current;
    const isStale = () => seq !== requestSeq.current;
    setLoading(true);
    setLoadError('');
    try {
      if (tab === 'gstr1') {
        const data = await window.electronAPI?.getGSTR1?.(from, to, companyId || null);
        if (isStale()) return;
        setGstr1(data || null);

        // Fetch filing pack
        if (window.electronAPI?.getGstr1PortalPayload) {
          const pack = await window.electronAPI.getGstr1PortalPayload({ companyId: Number(companyId), period: periodFp, from, to });
          if (isStale()) return;
          setFilingPack(pack || null);
        }
      } else if (tab === 'gstr3b') {
        const data = await window.electronAPI?.getGSTR3B?.(from, to, companyId || null);
        if (isStale()) return;
        setGstr3b(data || null);
      } else if (tab === 'gstr2a') {
        // Load persisted lines for this period
        if (window.electronAPI?.getGstr2aLines) {
          const lines = await window.electronAPI.getGstr2aLines({ companyId: Number(companyId), period: periodFp });
          if (isStale()) return;
          if (lines && lines.length > 0) {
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
          } else {
            setReconReport(null);
          }
        }
      } else if (tab === 'ewaybill') {
        if (window.electronAPI?.getStatutoryPortalCalls) {
          const calls = await window.electronAPI.getStatutoryPortalCalls({ limit: 50 });
          if (isStale()) return;
          setPortalCalls(calls || []);
        }
      } else if (tab === 'tds26q') {
        if (window.electronAPI?.get26qSummary) {
          const res = await window.electronAPI.get26qSummary({
            companyId: Number(companyId),
            period: periodFp,
            quarter: quarterFromPeriod(periodFp),
            from,
            to
          });
          if (isStale()) return;
          setSummary26q(res || null);
        }
      }
    } catch (err) {
      if (isStale()) return;
      console.error('Failed to load statutory reports:', err);
      setLoadError(err?.message || 'Failed to load statutory reports.');
    } finally {
      if (!isStale()) setLoading(false);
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
      if (!csvStr) {
        showToast('No GSTR-1 CSV data returned for this period.');
        return;
      }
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
    if (!filingPack) {
      showToast('No filing pack is available yet. Refresh the GSTR-1 period first.');
      return;
    }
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
    if (isSample2a) {
      showToast('The loaded data is a sample for preview only. Clear it and paste the real portal JSON before reconciling.', 'error');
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
    setIsSample2a(true);
  }

  // E-way bill distance calculator (Rule 138(10): 200 km/day regular, 20 km/day ODC)
  const calcKm = Math.max(1, Number(ewbDistance) || 1);
  const calcDays = ewbVehicleType === 'O'
    ? Math.max(1, Math.ceil(calcKm / 20))
    : Math.max(1, Math.ceil(calcKm / 200));

  // ---------- E-Way Bill payload generator (local only) ----------
  function updateEwbTransporter(patch) {
    setEwbTransporter(prev => ({ ...prev, ...patch }));
    if (patch.vehicleNo !== undefined) setEwbVehicleError('');
    setEwbResult(null);
  }

  function handleEwbSupplyTypeChange(value) {
    setEwbTransporter(prev => ({
      ...prev,
      supplyType: value,
      // Export is sub-supply 3 on the portal; regular supply is 1.
      subSupplyType: value === 'Export' ? '3' : '1',
    }));
    setEwbResult(null);
  }

  async function handleSelectEwbInvoice(id) {
    setEwbInvoiceId(id);
    setEwbInvoice(null);
    setEwbResult(null);
    setEwbGenError('');
    if (!id) return;
    setEwbInvoiceLoading(true);
    try {
      const listRow = ewbInvoices.find(inv => String(inv.id) === String(id)) || null;
      let merged = listRow;
      // The list endpoint returns headers only; hydrate items from the detail call.
      if (!Array.isArray(merged?.items) || merged.items.length === 0) {
        const full = await window.electronAPI?.getInvoice?.(Number(id));
        merged = { ...(listRow || {}), ...(full || {}) };
      }
      setEwbInvoice(merged);
    } catch (err) {
      setEwbGenError(err?.message || 'Could not load the selected invoice.');
    } finally {
      setEwbInvoiceLoading(false);
    }
  }

  async function handleGenerateEwayPayload() {
    setEwbGenError('');
    setEwbResult(null);

    if (!ewbInvoice) {
      setEwbGenError('Select an invoice before generating the E-Way Bill payload.');
      return;
    }

    const vehicle = validateVehicleNo(ewbTransporter.vehicleNo);
    setEwbVehicleError(vehicle.valid ? '' : vehicle.error);
    if (!vehicle.valid) return;

    const distance = Number(ewbTransporter.distance);
    if (!Number.isFinite(distance) || distance <= 0) {
      setEwbGenError('Enter a transit distance greater than 0 km.');
      return;
    }

    if (!window.electronAPI?.generateEwayBill) {
      setEwbGenError('The E-Way Bill generator is not available in this build.');
      return;
    }

    const companyRow = ewbCompany || {};
    const consignor = ewbTaxUnit || companyRow;
    const src = ewbInvoice;
    const items = (src.items || []).map(it => ({
      hsn_code: it.hsn_code || '',
      description: it.description || it.product_name || 'Goods',
      quantity: toNumber(it.quantity) || 1,
      unit: it.unit || 'NOS',
      taxable_value: toNumber(it.taxable_value),
      gst_rate: toNumber(it.gst_rate),
      igst: toNumber(it.igst),
      cess_rate: toNumber(it.cess_rate),
    }));
    const invoice = {
      type: src.type || 'Sales',
      company_gstin: consignor.gstin || companyRow.gstin || '',
      company_name: consignor.name || companyRow.name || '',
      company_address: consignor.address || companyRow.address || '',
      company_city: consignor.city || companyRow.city || '',
      company_pincode: consignor.pincode || companyRow.pincode || '',
      company_state_code: toNumber(consignor.state_code || companyRow.state_code),
      voucher_no: src.invoice_no || '',
      voucher_date: src.invoice_date || '',
      party_gstin: src.customer_gstin || src.bill_to_gstin || '',
      party_name: src.customer_name || src.bill_to_name || '',
      customer_address: src.bill_to_address || src.customer_address || '',
      customer_city: src.bill_to_city || src.customer_city || '',
      customer_pincode: src.bill_to_pincode || src.customer_pincode || '',
      customer_state_code: toNumber(src.bill_to_state_code || src.customer_state_code),
      place_of_supply: src.place_of_supply || '',
      place_of_supply_code: toNumber(src.place_of_supply) || toNumber(src.bill_to_state_code || src.customer_state_code),
      sub_total: toNumber(src.sub_total),
      cgst_total: toNumber(src.cgst_total),
      sgst_total: toNumber(src.sgst_total),
      igst_total: toNumber(src.igst_total),
      cess_total: toNumber(src.cess_total),
      grand_total: toNumber(src.grand_total),
      items,
    };

    const missing = [];
    if (!invoice.company_gstin) missing.push('company GSTIN');
    if (!invoice.voucher_no) missing.push('invoice number');
    if (!invoice.voucher_date) missing.push('invoice date');
    if (!items.length) missing.push('invoice line items');
    if (missing.length) {
      setEwbGenError(`Missing required invoice data: ${missing.join(', ')}. Complete the invoice or company profile first.`);
      return;
    }

    setEwbGenerating(true);
    try {
      const result = await window.electronAPI.generateEwayBill({
        invoice,
        transporter: {
          distance,
          vehicleNo: vehicle.vehicleNo,
          vehicleType: ewbTransporter.vehicleType,
          transMode: '1',
          transporterId: ewbTransporter.transporterId.trim(),
          transporterName: ewbTransporter.transporterName.trim(),
          transDocNo: ewbTransporter.transDocNo.trim(),
          transDocDate: ewbTransporter.transDocDate,
        },
      });
      // The operator's explicit sub-supply choice refines Part A for the portal
      // form. The core still owns validity, distance band and every other field;
      // no EWB number is ever invented here.
      const sub = String(ewbTransporter.subSupplyType || '1');
      const payload = result?.partA
        ? {
            ...result,
            partA: {
              ...result.partA,
              subSupplyType: sub,
              subSupplyDesc: SUB_SUPPLY_LABEL[sub] || '',
            },
          }
        : result;
      setEwbResult(payload || null);
    } catch (err) {
      setEwbGenError(err?.message || 'Failed to generate the E-Way Bill payload.');
    } finally {
      setEwbGenerating(false);
    }
  }

  function ewbPayloadJson() {
    return ewbResult ? JSON.stringify(ewbResult, null, 2) : '';
  }

  async function handleCopyEwbPayload() {
    const json = ewbPayloadJson();
    if (!json) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is not available');
      await navigator.clipboard.writeText(json);
      showToast('E-Way Bill payload copied.', 'success');
    } catch (err) {
      showToast(`Could not copy the payload: ${err.message}`);
    }
  }

  function handleDownloadEwbPayload() {
    const json = ewbPayloadJson();
    if (!json) return;
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `EWB_PAYLOAD_${(ewbInvoice?.invoice_no || 'INVOICE').replace(/[^\w.-]+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // GSTR-1 is a portal-shaped payload: b2b is grouped by GSTIN with inv[].
  const gstr1B2bRows = (gstr1?.b2b || []).flatMap(group =>
    (group.inv || []).map(inv => {
      const sum = key => (inv.itms || []).reduce((s, it) => s + Number(it.itm_det?.[key] || 0), 0);
      return {
        invoice_no: inv.inum,
        invoice_date: inv.idt,
        customer_name: group.ctin || 'Registered',
        customer_gstin: group.ctin || '',
        sub_total: sum('txval'),
        cgst_total: sum('camt'),
        sgst_total: sum('samt'),
        igst_total: sum('iamt'),
        grand_total: Number(inv.val || 0),
      };
    })
  );
  const gstr1TotalTaxable = gstr1B2bRows.reduce((s, r) => s + Number(r.sub_total || 0), 0);

  // GSTR-3B core returns tables 3.1 / 4 / 6.1 (not sales/purchases).
  const sumTax = (o) => o
    ? Number(o.iamt || 0) + Number(o.camt || 0) + Number(o.samt || 0) + Number(o.csamt || 0)
    : 0;
  const gstr3bPayable = gstr3b?.table_6_1?.tax_payable || {};
  const gstr3bItc = gstr3b?.table_4?.c || {};
  const gstr3bNet = sumTax(gstr3bPayable) - sumTax(gstr3bItc);

  // Numbering status must come from validation, not a hardcoded green badge.
  const numberingMessages = filingPack
    ? [...(filingPack.validation?.errors || []), ...(filingPack.validation?.warnings || [])]
        .filter(m => /number|document|doc_issue|doc issue/i.test(m))
    : [];
  const numberingStatus = !filingPack
    ? { label: 'Not validated', color: 'var(--stone)' }
    : numberingMessages.length
      ? { label: 'Check numbering', color: 'var(--warn-ink)' }
      : { label: 'No numbering issues', color: 'var(--success)' };

  const periodWindow = periodRange(periodFp);
  const rangeOutsidePeriod = Boolean(periodWindow && (from < periodWindow.from || to > periodWindow.to));

  function downloadCsv(filename, headers, rows) {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="page">
      <PageHeader
        icon={BarChart3}
        title="GST Statutory & Portal Compliance"
        subtitle="GSTR-1 filing pack, GSTR-2A/2B ITC reconciliation, GSTR-3B, e-way bills, and TDS/TCS summaries."
        actions={
          tab === 'gstr1' ? (
            <>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadPortalJson} disabled={!filingPack?.payload} title={!filingPack?.payload ? 'No filing payload available yet' : undefined}>
                <Download size={14} /> Portal JSON
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleExportGstr1Csv}>
                <Download size={14} /> Flat CSV
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleDownloadCaSummary} disabled={!filingPack} title={!filingPack ? 'No filing pack available yet' : undefined}>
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
            value: gstr1B2bRows.length,
            meta: 'In the GSTR-1 pack',
            icon: FileCheck,
            accent: true,
          },
          {
            label: 'Taxable value',
            value: `₹${formatCurrency(gstr1TotalTaxable)}`,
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

      <div className="toolbar" style={{ flexWrap: 'wrap' }}>
        <div className="row">
          <label htmlFor="gst-period" className="small text-muted">Return Period</label>
          <input
            id="gst-period"
            className="input mono"
            type="text"
            style={{ width: 110, borderColor: periodError ? 'var(--danger)' : undefined }}
            placeholder="MMYYYY"
            value={periodFp}
            onChange={(e) => setPeriodFp(e.target.value)}
            aria-invalid={Boolean(periodError)}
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

        {periodError && (
          <span className="small" style={{ color: 'var(--danger)', fontWeight: 600 }}>{periodError}</span>
        )}
        {!periodError && rangeOutsidePeriod && (
          <span className="small" style={{ color: 'var(--warn-ink)', fontWeight: 600 }}>
            Warning: the selected date range is outside return period {periodFp}.
          </span>
        )}
      </div>

      {loadError && (
        <div className="alert alert-danger" role="alert" style={{ marginBottom: 16 }}>
          <AlertTriangle size={16} />
          <span>
            Failed to load this report: {loadError}
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 8 }} onClick={loadReports}>
              <RefreshCw size={13} /> Retry
            </button>
          </span>
        </div>
      )}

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
                  <div style={{ fontSize: 11, color: numberingStatus.color, fontWeight: 600 }}>{numberingStatus.label}</div>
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

          {!gstr1 && !filingPack && (
            <div className="card card-pad" style={{ textAlign: 'center', color: 'var(--stone)', padding: 32 }}>
              {loading ? 'Loading GSTR-1…' : 'No GSTR-1 data for this period.'}
            </div>
          )}

          {/* Table 4: B2B Invoices */}
          {gstr1 && (
            <div className="card" style={{ overflow: 'hidden', marginBottom: 16 }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Table 4: Taxable Outward B2B Invoices ({gstr1B2bRows.length})</span>
                <span style={{ fontSize: 12, color: 'var(--stone)', fontFamily: 'var(--font-mono)' }}>
                  Total Taxable: ₹{formatCurrency(gstr1TotalTaxable)}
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
                    {gstr1B2bRows.map((inv, i) => (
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
                    {gstr1B2bRows.length === 0 && (
                      <tr><td colSpan={9} style={{ textAlign: 'center', padding: 24, color: 'var(--stone)' }}>
                        {loading ? 'Loading GSTR-1…' : 'No B2B invoices in this period'}
                      </td></tr>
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
            {isSample2a && (
              <div className="alert alert-warn" style={{ marginBottom: 8 }}>
                <AlertTriangle size={14} />
                <span>
                  <strong>Sample data loaded</strong> — this is demo content, not a real GSTR-2A/2B return.
                  It must be cleared and replaced with portal JSON before reconciliation.
                </span>
              </div>
            )}
            <textarea
              className="input"
              style={{ height: 110, fontFamily: 'var(--font-mono)', fontSize: 12, marginBottom: 12, borderColor: isSample2a ? 'var(--warn-ink)' : undefined }}
              placeholder='Paste portal JSON payload {"b2b": [...]} here or click "Load Sample 2A Return Data"...'
              value={portal2aText}
              onChange={e => {
                setPortal2aText(e.target.value);
                setIsSample2a(false);
              }}
            />
            <button className="btn btn-primary" onClick={handleRun2aRecon} disabled={loading}>
              {loading ? 'Reconciling...' : 'Run Auto-Match & Compute ITC Delta'}
            </button>
          </div>

          {!reconReport && (
            <div className="card card-pad" style={{ textAlign: 'center', color: 'var(--stone)', padding: 32 }}>
              {loading
                ? 'Loading GSTR-2A lines…'
                : 'No GSTR-2A reconciliation for this period yet. Paste portal JSON above and run the matcher.'}
            </div>
          )}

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
                <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Reconciliation Line Audit ({(reconReport.rows || []).length} Invoices)</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={(reconReport.rows || []).length === 0}
                    onClick={() => downloadCsv(
                      `GSTR2A_RECON_${periodFp}.csv`,
                      ['Status', 'Supplier GSTIN', 'Invoice No', 'Invoice Date', 'Taxable', 'Tax Amount', 'Variance'],
                      (reconReport.rows || []).map(r => [r.match_status, r.supplier_gstin || '', r.invoice_no || '', r.invoice_date || '', r.taxable_amount || 0, r.tax_amount || 0, r.variance || 0])
                    )}
                  >
                    <Download size={13} /> Export CSV
                  </button>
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
                      {(reconReport.rows || []).map((row, i) => (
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
      {tab === 'gstr3b' && (
        !gstr3b ? (
          <div className="card card-pad" style={{ textAlign: 'center', color: 'var(--stone)', padding: 32 }}>
            {loading ? 'Loading GSTR-3B…' : 'No GSTR-3B data for this period.'}
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => downloadCsv(
                  `GSTR3B_${periodFp}.csv`,
                  ['Section', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'],
                  [
                    ['3.1(a) outward taxable', gstr3b.table_3_1?.a?.txval || 0, gstr3b.table_3_1?.a?.iamt || 0, gstr3b.table_3_1?.a?.camt || 0, gstr3b.table_3_1?.a?.samt || 0, gstr3b.table_3_1?.a?.csamt || 0],
                    ['3.1(b) zero rated', gstr3b.table_3_1?.b?.txval || 0, gstr3b.table_3_1?.b?.iamt || 0, 0, 0, gstr3b.table_3_1?.b?.csamt || 0],
                    ['3.1(c) nil/exempt', gstr3b.table_3_1?.c?.txval || 0, 0, 0, 0, 0],
                    ['3.1(d) RCM inward', gstr3b.table_3_1?.d?.txval || 0, gstr3b.table_3_1?.d?.iamt || 0, gstr3b.table_3_1?.d?.camt || 0, gstr3b.table_3_1?.d?.samt || 0, gstr3b.table_3_1?.d?.csamt || 0],
                    ['4(C) net ITC', 0, gstr3bItc.iamt || 0, gstr3bItc.camt || 0, gstr3bItc.samt || 0, gstr3bItc.csamt || 0],
                    ['6.1 tax payable', 0, gstr3bPayable.iamt || 0, gstr3bPayable.camt || 0, gstr3bPayable.samt || 0, gstr3bPayable.csamt || 0],
                  ]
                )}
              >
                <Download size={13} /> Export CSV
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16 }}>
              <div className="card card-pad">
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)', marginBottom: 4 }}>
                  Table 3.1(a): Outward Taxable Supplies
                </div>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, color: 'var(--ink)', margin: '8px 0' }}>
                  {formatCurrency(gstr3b.table_3_1?.a?.txval)}
                </div>
                <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                  <div>IGST: {formatCurrency(gstr3b.table_3_1?.a?.iamt)}</div>
                  <div>CGST: {formatCurrency(gstr3b.table_3_1?.a?.camt)}</div>
                  <div>SGST: {formatCurrency(gstr3b.table_3_1?.a?.samt)}</div>
                  <div>Cess: {formatCurrency(gstr3b.table_3_1?.a?.csamt)}</div>
                  <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: '4px 0' }} />
                  <div style={{ fontWeight: 600 }}>Total tax: {formatCurrency(sumTax(gstr3b.table_3_1?.a))}</div>
                </div>
              </div>

              <div className="card card-pad">
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)', marginBottom: 4 }}>
                  Table 4(C): Net ITC Available
                </div>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, color: 'var(--ink)', margin: '8px 0' }}>
                  {formatCurrency(sumTax(gstr3bItc))}
                </div>
                <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                  <div>IGST: {formatCurrency(gstr3bItc.iamt)}</div>
                  <div>CGST: {formatCurrency(gstr3bItc.camt)}</div>
                  <div>SGST: {formatCurrency(gstr3bItc.samt)}</div>
                  <div>Cess: {formatCurrency(gstr3bItc.csamt)}</div>
                </div>
              </div>

              <div className="card card-pad" style={{ border: `2px solid ${gstr3bNet >= 0 ? 'var(--success)' : 'var(--danger)'}` }}>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)', marginBottom: 4 }}>
                  Table 6.1: Net Tax Payable in Cash
                </div>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700, color: gstr3bNet >= 0 ? 'var(--success)' : 'var(--danger)', margin: '8px 0' }}>
                  {formatCurrency(Math.abs(gstr3bNet))}
                </div>
                <div style={{ fontSize: 13 }}>
                  {gstr3bNet >= 0 ? 'Payable in Cash (Output − ITC)' : 'Refundable / Excess ITC Available'}
                </div>
                <div style={{ fontSize: 11, color: 'var(--stone)', marginTop: 6 }}>
                  Liability {formatCurrency(sumTax(gstr3bPayable))} − ITC {formatCurrency(sumTax(gstr3bItc))}
                </div>
              </div>
            </div>
          </div>
        )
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
                one day for every 200 km (or part thereof) for regular cargo, and one day for every 20 km (or part thereof) for Over Dimensional Cargo (ODC).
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

          {/* E-Way Bill Payload Generator (§27) — local JSON only, no portal submission */}
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <FileJson size={20} color="var(--accent)" />
                <h3 style={{ fontSize: 16, fontWeight: 700 }}>Generate E-Way Bill Payload</h3>
              </div>
              <span className="badge badge-neutral">Local payload · not filed</span>
            </div>
            <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>
              Builds the EWB-01 Part A / Part B JSON from a saved invoice. Nothing is submitted to the
              portal and no EWB number is issued here.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12, marginBottom: 12 }}>
              <div style={{ gridColumn: 'span 2' }}>
                <label htmlFor="ewb-invoice" style={fieldLabelStyle}>Invoice</label>
                <select
                  id="ewb-invoice"
                  className="select"
                  style={{ width: '100%' }}
                  value={ewbInvoiceId}
                  onChange={e => handleSelectEwbInvoice(e.target.value)}
                  disabled={ewbInvoicesLoading}
                >
                  <option value="">{ewbInvoicesLoading ? 'Loading invoices…' : 'Select an invoice…'}</option>
                  {ewbInvoices.map(inv => (
                    <option key={inv.id} value={inv.id}>
                      {inv.invoice_no} · {inv.invoice_date} · {inv.customer_name || 'Cash Customer'} · ₹{formatCurrency(inv.grand_total)}
                    </option>
                  ))}
                </select>
                {ewbInvoicesError && (
                  <div className="small" style={{ color: 'var(--danger)', marginTop: 4 }}>{ewbInvoicesError}</div>
                )}
              </div>

              <div>
                <label htmlFor="ewb-vehicle-no" style={fieldLabelStyle}>Vehicle Number</label>
                <input
                  id="ewb-vehicle-no"
                  className="input"
                  style={{ width: '100%', fontFamily: 'var(--font-mono)', borderColor: ewbVehicleError ? 'var(--danger)' : undefined }}
                  placeholder="MH12AB1234"
                  value={ewbTransporter.vehicleNo}
                  onChange={e => updateEwbTransporter({ vehicleNo: e.target.value })}
                  aria-invalid={Boolean(ewbVehicleError)}
                />
                {ewbVehicleError && (
                  <div className="small" style={{ color: 'var(--danger)', marginTop: 4 }}>{ewbVehicleError}</div>
                )}
              </div>

              <div>
                <label htmlFor="ewb-vehicle-type" style={fieldLabelStyle}>Vehicle Type</label>
                <select
                  id="ewb-vehicle-type"
                  className="select"
                  style={{ width: '100%' }}
                  value={ewbTransporter.vehicleType}
                  onChange={e => updateEwbTransporter({ vehicleType: e.target.value })}
                >
                  <option value="R">Regular</option>
                  <option value="O">ODC (Over Dimensional)</option>
                </select>
              </div>

              <div>
                <label htmlFor="ewb-distance" style={fieldLabelStyle}>Distance (km)</label>
                <input
                  id="ewb-distance"
                  className="input"
                  type="number"
                  min="1"
                  style={{ width: '100%', fontFamily: 'var(--font-mono)' }}
                  value={ewbTransporter.distance}
                  onChange={e => updateEwbTransporter({ distance: e.target.value })}
                />
              </div>

              <div>
                <label htmlFor="ewb-transporter-id" style={fieldLabelStyle}>Transporter GSTIN / ID</label>
                <input
                  id="ewb-transporter-id"
                  className="input"
                  style={{ width: '100%', fontFamily: 'var(--font-mono)' }}
                  value={ewbTransporter.transporterId}
                  onChange={e => updateEwbTransporter({ transporterId: e.target.value })}
                />
              </div>

              <div>
                <label htmlFor="ewb-transporter-name" style={fieldLabelStyle}>Transporter Name</label>
                <input
                  id="ewb-transporter-name"
                  className="input"
                  style={{ width: '100%' }}
                  value={ewbTransporter.transporterName}
                  onChange={e => updateEwbTransporter({ transporterName: e.target.value })}
                />
              </div>

              <div>
                <label htmlFor="ewb-trans-doc-no" style={fieldLabelStyle}>Transport Doc No</label>
                <input
                  id="ewb-trans-doc-no"
                  className="input"
                  style={{ width: '100%', fontFamily: 'var(--font-mono)' }}
                  value={ewbTransporter.transDocNo}
                  onChange={e => updateEwbTransporter({ transDocNo: e.target.value })}
                />
              </div>

              <div>
                <label htmlFor="ewb-trans-doc-date" style={fieldLabelStyle}>Transport Doc Date</label>
                <input
                  id="ewb-trans-doc-date"
                  className="input"
                  type="date"
                  style={{ width: '100%' }}
                  value={ewbTransporter.transDocDate}
                  onChange={e => updateEwbTransporter({ transDocDate: e.target.value })}
                />
              </div>

              <div>
                <label htmlFor="ewb-supply-type" style={fieldLabelStyle}>Supply Type</label>
                <select
                  id="ewb-supply-type"
                  className="select"
                  style={{ width: '100%' }}
                  value={ewbTransporter.supplyType}
                  onChange={e => handleEwbSupplyTypeChange(e.target.value)}
                >
                  <option value="Regular">Regular</option>
                  <option value="Export">Export</option>
                </select>
              </div>

              <div>
                <label htmlFor="ewb-sub-supply-type" style={fieldLabelStyle}>Sub-Supply Type</label>
                <select
                  id="ewb-sub-supply-type"
                  className="select"
                  style={{ width: '100%' }}
                  value={ewbTransporter.subSupplyType}
                  onChange={e => updateEwbTransporter({ subSupplyType: e.target.value })}
                >
                  {SUB_SUPPLY_TYPES.map(t => <option key={t.code} value={t.code}>{t.code} · {t.label}</option>)}
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: '100%' }}
                  onClick={handleGenerateEwayPayload}
                  disabled={ewbGenerating || ewbInvoiceLoading || !ewbInvoice}
                >
                  {ewbGenerating ? 'Generating…' : 'Generate Payload'}
                </button>
              </div>
            </div>

            {ewbInvoice && (
              <div style={{ fontSize: 12, color: 'var(--stone)', marginBottom: 12 }}>
                Selected: <strong>{ewbInvoice.invoice_no}</strong> · {ewbInvoice.invoice_date} · {ewbInvoice.customer_name || 'Cash Customer'}
                {' '}· ₹{formatCurrency(ewbInvoice.grand_total)} · {(ewbInvoice.items || []).length} item(s)
              </div>
            )}

            {ewbGenError && (
              <div className="alert alert-danger" role="alert" style={{ marginBottom: 12 }}>
                <AlertTriangle size={16} />
                <span>{ewbGenError}</span>
              </div>
            )}

            {ewbResult && (
              <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle2 size={16} color="var(--success)" />
                    <strong style={{ fontSize: 14 }}>Payload ready to file on the portal</strong>
                  </div>
                  <div className="row">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyEwbPayload}>
                      <Copy size={13} /> Copy
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadEwbPayload}>
                      <Download size={13} /> Download .json
                    </button>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12, marginBottom: 12 }}>
                  <div className="card card-pad" style={{ background: 'var(--paper-2)' }}>
                    <div style={metricLabelStyle}>Validity · Rule 138(10)</div>
                    <div style={metricValueStyle}>
                      {ewbResult.estimatedValidity?.days || 0} day{(ewbResult.estimatedValidity?.days || 0) === 1 ? '' : 's'}
                    </div>
                    <div style={metricMetaStyle}>
                      {ewbResult.estimatedValidity?.hours || 0} hours · {ewbResult.estimatedValidity?.kmPerDay || 200} km/day
                      {ewbResult.estimatedValidity?.isOdc ? ' · ODC' : ''}
                    </div>
                  </div>
                  <div className="card card-pad" style={{ background: 'var(--paper-2)' }}>
                    <div style={metricLabelStyle}>Distance Band</div>
                    <div style={metricValueStyle}>{ewbResult.distanceBand?.band || 'LOCAL'}</div>
                    <div style={metricMetaStyle}>
                      {ewbResult.distance || 0} km · Part B {ewbResult.distanceBand?.requiresPartB ? 'mandatory' : 'optional'}
                    </div>
                  </div>
                  <div className="card card-pad" style={{ background: 'var(--paper-2)' }}>
                    <div style={metricLabelStyle}>Part A · Document</div>
                    <div style={{ ...metricValueStyle, fontSize: 16 }}>{ewbResult.partA?.docNo || '—'}</div>
                    <div style={metricMetaStyle}>{ewbResult.partA?.docDate || '—'} · {(ewbResult.partA?.itemList || []).length} item(s)</div>
                  </div>
                  <div className="card card-pad" style={{ background: 'var(--paper-2)' }}>
                    <div style={metricLabelStyle}>Part A · Invoice Value</div>
                    <div style={{ ...metricValueStyle, fontSize: 16 }}>₹{formatCurrency(ewbResult.partA?.totInvValue)}</div>
                    <div style={metricMetaStyle}>Taxable ₹{formatCurrency(ewbResult.partA?.totalValue)}</div>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
                  <div className="card card-pad" style={{ fontSize: 12 }}>
                    <div style={{ fontWeight: 700, marginBottom: 6 }}>Part A</div>
                    <div>From: <code>{ewbResult.partA?.fromGstin || 'URP'}</code> {ewbResult.partA?.fromTrdName || ''}</div>
                    <div>To: <code>{ewbResult.partA?.toGstin || 'URP'}</code> {ewbResult.partA?.toTrdName || ''}</div>
                    <div>
                      Supply: {ewbResult.partA?.supplyType === 'I' ? 'Inward' : 'Outward'} · Sub-supply{' '}
                      {ewbResult.partA?.subSupplyType || '1'} {ewbResult.partA?.subSupplyDesc || ''}
                    </div>
                    <div>
                      CGST ₹{formatCurrency(ewbResult.partA?.cgstValue)} · SGST ₹{formatCurrency(ewbResult.partA?.sgstValue)} ·
                      IGST ₹{formatCurrency(ewbResult.partA?.igstValue)} · Cess ₹{formatCurrency(ewbResult.partA?.cessValue)}
                    </div>
                  </div>
                  <div className="card card-pad" style={{ fontSize: 12 }}>
                    <div style={{ fontWeight: 700, marginBottom: 6 }}>Part B</div>
                    <div>Vehicle: <code>{ewbResult.partB?.vehicleNo || 'Not entered'}</code> ({ewbResult.partB?.vehicleType === 'O' ? 'ODC' : 'Regular'})</div>
                    <div>Transporter: {ewbResult.partB?.transporterName || '—'} {ewbResult.partB?.transporterId ? `· ${ewbResult.partB.transporterId}` : ''}</div>
                    <div>Transport doc: {ewbResult.partB?.transDocNo || '—'} {ewbResult.partB?.transDocDate ? `· ${ewbResult.partB.transDocDate}` : ''}</div>
                    <div>Mode: Road</div>
                  </div>
                </div>

                <pre
                  style={{
                    margin: 0,
                    padding: 12,
                    background: 'var(--paper-2)',
                    border: '1px solid var(--line)',
                    borderRadius: 8,
                    maxHeight: 320,
                    overflow: 'auto',
                    fontSize: 11,
                    lineHeight: 1.5,
                    fontFamily: 'var(--font-mono)',
                  }}
                >{JSON.stringify(ewbResult, null, 2)}</pre>
              </div>
            )}
          </div>

          {/* Statutory Portal Calls Audit Table */}
          <div className="card" style={{ overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Statutory Portal Audit Log (<code>statutory_portal_calls</code>)</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={portalCalls.length === 0}
                onClick={() => downloadCsv(
                  `STATUTORY_PORTAL_CALLS.csv`,
                  ['ID', 'Timestamp', 'Method', 'URL', 'HTTP Status', 'Duration (ms)', 'Error'],
                  portalCalls.map(c => [c.id, c.ts, c.method, c.url, c.http_status, c.duration_ms, c.error || ''])
                )}
              >
                <Download size={13} /> Export CSV
              </button>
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
                <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Form 26Q Quarterly Breakdown by Section ({summary26q.quarter || quarterFromPeriod(periodFp)} · {periodFp})</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={(summary26q.sections || []).length === 0}
                    onClick={() => downloadCsv(
                      `FORM26Q_${periodFp}.csv`,
                      ['Section', 'Entries', 'Taxable Amount', 'TDS Deducted', 'TDS Deposited', 'Balance Payable'],
                      (summary26q.sections || []).map(s => [s.section, s.entry_count, s.taxable_amount, s.tds_deducted, s.tds_deposited, s.balance_payable])
                    )}
                  >
                    <Download size={13} /> Export CSV
                  </button>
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
          {!summary26q && (
            <div className="card card-pad" style={{ textAlign: 'center', color: 'var(--stone)', padding: 32 }}>
              {loading ? 'Loading Form 26Q summary…' : 'No Form 26Q summary available for this period.'}
            </div>
          )}
        </div>
      )}

      <Toast message={toast?.message} type={toast?.type} />
    </div>
  );
}
