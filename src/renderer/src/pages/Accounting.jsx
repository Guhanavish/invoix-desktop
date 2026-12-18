import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BookOpen, PlusCircle, CheckCircle2, AlertTriangle, FileSpreadsheet, RefreshCw,
  Upload, Download, ArrowRightLeft, Printer, Clipboard, Save, Check, Filter, Layers, Clock
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Tabs from '../components/Tabs';
import { todayLocal, localDateString } from '../lib/date';

const formatCurrency = (val) =>
  new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);

export default function Accounting() {
  const [tab, setTab] = useState('vouchers'); // 'vouchers' | 'pdc' | 'bank_recon' | 'audit' | 'chart' | 'trial_balance' | 'day_book' | 'reports' | 'legacy'
  const [searchParams] = useSearchParams();
  const companyId = localStorage.getItem('activeCompanyId') || '1';

  // Common masters
  const [voucherTypes, setVoucherTypes] = useState([]);
  const [chart, setChart] = useState({ groups: [], ledgers: [] });
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState(null);
  const [mastersError, setMastersError] = useState('');
  const [deepLinkVoucher, setDeepLinkVoucher] = useState(null);

  // Voucher entry state
  const [selectedTypeKey, setSelectedTypeKey] = useState('SALES');
  const [voucherDate, setVoucherDate] = useState(() => todayLocal());
  const [partyId, setPartyId] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [narration, setNarration] = useState('');

  // Item lines (Sales / Purchase)
  const [items, setItems] = useState([
    { product_id: '', description: '', quantity: 1, rate: 0, discount_percent: 0, gst_rate: 18 }
  ]);

  // Journal entries (Journal voucher)
  const [journalEntries, setJournalEntries] = useState([
    { ledger_id: '', debit: 0, credit: 0 },
    { ledger_id: '', debit: 0, credit: 0 }
  ]);

  // Payment / Receipt specialized state
  const [payAmount, setPayAmount] = useState(0);
  const [bankLedgerId, setBankLedgerId] = useState('');
  const [contraFromLedgerId, setContraFromLedgerId] = useState('');
  const [contraToLedgerId, setContraToLedgerId] = useState('');
  const [openInvoices, setOpenInvoices] = useState([]);
  const [allocations, setAllocations] = useState({}); // { [invoiceId]: allocatedAmount }
  const [isPdc, setIsPdc] = useState(false);
  const [chequeNo, setChequeNo] = useState('');
  const [bankName, setBankName] = useState('');
  const [pdcDueDate, setPdcDueDate] = useState(() => todayLocal());

  // PDC Register state
  const [pdcList, setPdcList] = useState([]);
  const [pdcFilter, setPdcFilter] = useState('ALL');

  // Bank recon state
  const [bankFileContent, setBankFileContent] = useState('');
  const [bankFormat, setBankFormat] = useState('MT940');
  const [reconResults, setReconResults] = useState(null);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [selectedBankAccountId, setSelectedBankAccountId] = useState('');

  // Audit trail state
  const [auditRows, setAuditRows] = useState([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditEntity, setAuditEntity] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditUser, setAuditUser] = useState('');
  const [auditUserDebounced, setAuditUserDebounced] = useState('');
  const [auditFrom, setAuditFrom] = useState('');
  const [auditTo, setAuditTo] = useState('');
  const [auditOffset, setAuditOffset] = useState(0);
  const AUDIT_PAGE_SIZE = 100;

  // Trial balance & Day book state
  const [asOfDate, setAsOfDate] = useState(() => todayLocal());
  const [trialBalanceData, setTrialBalanceData] = useState(null);
  const [dayBookData, setDayBookData] = useState(null);

  // Legacy XML state
  const [legacyXml, setLegacyXml] = useState('');
  const [importResult, setImportResult] = useState(null);

  // Reports catalogue state
  const [reportsList, setReportsList] = useState([]);
  const [reportsError, setReportsError] = useState('');
  const [selectedReportId, setSelectedReportId] = useState('trial-balance');
  const [reportResult, setReportResult] = useState(null);
  const [reportFromDate, setReportFromDate] = useState(() => {
    const now = new Date();
    return localDateString(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [reportToDate, setReportToDate] = useState(() => todayLocal());
  const [reportLedgerId, setReportLedgerId] = useState('');

  // Load masters on mount
  useEffect(() => {
    loadMasters();
  }, [companyId]);

  async function loadMasters() {
    try {
      setMastersError('');
      const [vts, ch, custs, prods, tmpls, banks] = await Promise.all([
        window.electronAPI?.getVoucherTypes?.(companyId) || [],
        window.electronAPI?.getChartOfAccounts?.(companyId) || { groups: [], ledgers: [] },
        window.electronAPI?.getCustomers?.() || [],
        window.electronAPI?.getProducts?.() || [],
        window.electronAPI?.listVoucherTemplates?.(Number(companyId)) || [],
        window.electronAPI?.listBankAccounts?.(Number(companyId)) || []
      ]);
      setVoucherTypes(vts || []);
      setChart(ch || { groups: [], ledgers: [] });
      setCustomers(custs || []);
      setProducts(prods || []);
      setTemplates(tmpls || []);
      setBankAccounts(banks || []);
      if (banks && banks.length > 0) {
        setSelectedBankAccountId(current => (current && banks.some(b => String(b.id) === String(current)) ? current : String(banks[0].id)));
      }
    } catch (e) {
      console.error('Failed to load accounting masters:', e);
      setMastersError(e?.message || 'Failed to load accounting masters.');
    }
  }

  // Fetch open invoices when party changes in RECEIPT / PAYMENT
  useEffect(() => {
    if ((selectedTypeKey === 'RECEIPT' || selectedTypeKey === 'PAYMENT') && partyId) {
      (async () => {
        try {
          const invs = await window.electronAPI?.getOpenInvoices?.(Number(companyId), Number(partyId));
          setOpenInvoices(invs || []);
          setAllocations({});
        } catch (e) {
          setOpenInvoices([]);
        }
      })();
    } else {
      setOpenInvoices([]);
      setAllocations({});
    }
  }, [partyId, selectedTypeKey, companyId]);

  // Tab change handlers
  useEffect(() => {
    if (tab === 'trial_balance') loadTrialBalance();
    if (tab === 'day_book') loadDayBook();
    if (tab === 'pdc') loadPdcCheques();
    if (tab === 'audit') loadAuditTrail();
  }, [tab, asOfDate, pdcFilter, auditEntity, auditAction, auditUserDebounced, auditFrom, auditTo, auditOffset]);

  // Debounce the free-text audit user filter instead of querying on every keystroke.
  useEffect(() => {
    const timeout = setTimeout(() => setAuditUserDebounced(auditUser), 400);
    return () => clearTimeout(timeout);
  }, [auditUser]);

  // Any filter change restarts pagination at page 1.
  useEffect(() => {
    setAuditOffset(0);
  }, [auditEntity, auditAction, auditUserDebounced, auditFrom, auditTo]);

  // Deep links from the command palette: ?tab=, ?report=, ?voucherId=
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const reportParam = searchParams.get('report');
    const voucherParam = searchParams.get('voucherId');
    if (tabParam) {
      setTab(tabParam);
      if (tabParam === 'reports') loadReportsCatalogue();
    }
    if (reportParam) {
      setTab('reports');
      setSelectedReportId(reportParam);
      loadReportsCatalogue().then(() => handleRunCatalogueReport(reportParam));
    }
    if (voucherParam) {
      (async () => {
        try {
          const voucher = await window.electronAPI?.getVoucher?.(Number(voucherParam));
          if (voucher) {
            setDeepLinkVoucher(voucher);
            setTab('vouchers');
          } else {
            setMessage({ type: 'error', text: `Voucher #${voucherParam} was not found.` });
          }
        } catch (e) {
          setMessage({ type: 'error', text: `Could not open voucher #${voucherParam}: ${e.message}` });
        }
      })();
    }
    // Intentionally runs once: later user navigation should win over the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load PDC Cheques
  async function loadPdcCheques() {
    try {
      const openOnly = pdcFilter === 'PENDING';
      const filter = pdcFilter === 'ALL' || openOnly ? undefined : pdcFilter;
      const res = await window.electronAPI?.listPdcCheques?.({
        companyId: Number(companyId),
        status: filter
      });
      const today = todayLocal();
      let rows = (res || []).map(chq => {
        const due = chq.pdc_due_date || '';
        const days = due
          ? Math.round((new Date(due + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000)
          : 0;
        return {
          ...chq,
          status: chq.effective_status || chq.pdc_status || 'PENDING',
          days_overdue: days < 0 ? Math.abs(days) : 0,
          days_till_due: days > 0 ? days : 0
        };
      });
      if (openOnly) rows = rows.filter(chq => chq.status !== 'CLEARED' && chq.status !== 'BOUNCED');
      setPdcList(rows);
    } catch (e) {
      console.error('Failed to load PDC cheques:', e);
      setMessage({ type: 'error', text: 'Failed to load PDC cheques: ' + e.message });
    }
  }

  // Load Audit Trail
  async function loadAuditTrail() {
    try {
      const res = await window.electronAPI?.queryAuditLog?.({
        companyId: Number(companyId),
        entity: auditEntity || undefined,
        action: auditAction || undefined,
        userId: auditUserDebounced || undefined,
        from: auditFrom || undefined,
        to: auditTo || undefined,
        limit: AUDIT_PAGE_SIZE,
        offset: auditOffset
      });
      setAuditRows(res?.rows || []);
      setAuditTotal(res?.total || 0);
    } catch (e) {
      console.error('Failed to load audit trail:', e);
      setMessage({ type: 'error', text: 'Failed to load audit trail: ' + e.message });
    }
  }

  // Selected voucher type object (no fallback: posting is disabled if it is missing)
  const currentVt = voucherTypes.find(v => v.internal_key === selectedTypeKey) || {};
  const isItemVoucher = ['SALES', 'PURCHASE'].includes(selectedTypeKey) || Boolean(currentVt.requires_items);
  const isReceipt = selectedTypeKey === 'RECEIPT';
  const isPayment = selectedTypeKey === 'PAYMENT';
  const isContra = selectedTypeKey === 'CONTRA';
  const isJournal = selectedTypeKey === 'JOURNAL';

  // Bank & Cash ledgers helper
  const bankAndCashLedgers = (chart.ledgers || []).filter(
    l => l.kind === 'BANK' || l.kind === 'CASH' || l.name.toLowerCase().includes('bank') || l.name.toLowerCase().includes('cash')
  );

  // Item voucher totals
  const subTotal = items.reduce(
    (acc, itm) => acc + (Number(itm.quantity || 0) * Number(itm.rate || 0) * (1 - (Number(itm.discount_percent || 0) / 100))),
    0
  );
  const taxTotal = items.reduce((acc, itm) => {
    const lineTaxable = Number(itm.quantity || 0) * Number(itm.rate || 0) * (1 - (Number(itm.discount_percent || 0) / 100));
    return acc + (lineTaxable * Number(itm.gst_rate || 0) / 100);
  }, 0);
  const grandTotal = subTotal + taxTotal;

  // Journal entry totals
  const journalDebitTotal = journalEntries.reduce((s, e) => s + Number(e.debit || 0), 0);
  const journalCreditTotal = journalEntries.reduce((s, e) => s + Number(e.credit || 0), 0);
  const isJournalBalanced = Math.abs(journalDebitTotal - journalCreditTotal) < 0.01;

  // Total allocated for open invoices
  const totalAllocated = Object.values(allocations).reduce((sum, v) => sum + Number(v || 0), 0);

  // Auto-allocate FIFO across open invoices
  const handleAutoAllocate = () => {
    let remaining = Number(payAmount || 0);
    const newAlloc = {};
    for (const inv of openInvoices) {
      if (remaining <= 0) break;
      const pend = Number(inv.outstanding_amount ?? inv.pending_amount ?? 0);
      const alloc = Math.min(remaining, pend);
      newAlloc[inv.id] = alloc;
      remaining -= alloc;
    }
    setAllocations(newAlloc);
  };

  // Paste Lines from Excel (TSV Clipboard) (§Wave 1 Item 21)
  const handlePasteTsv = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text || !text.trim()) {
        setMessage({ type: 'error', text: 'Clipboard is empty or does not contain text.' });
        return;
      }
      const parsed = await window.electronAPI?.parseTsvLines?.(text);
      if (parsed && parsed.length > 0) {
        if (isItemVoucher) {
          const newItems = parsed.map(p => ({
            product_id: '',
            description: p.description || p.name || 'Imported item',
            quantity: Number(p.quantity || 1),
            rate: Number(p.rate || 0),
            discount_percent: Number(p.discount_percent || 0),
            gst_rate: Number(p.gst_rate || 18),
          }));
          setItems(newItems);
          setMessage({ type: 'success', text: `Pasted ${parsed.length} line items from clipboard!` });
        } else if (isJournal) {
          const newEntries = parsed.map(p => ({
            ledger_id: '',
            debit: Number(p.debit || 0),
            credit: Number(p.credit || 0),
          }));
          setJournalEntries(newEntries);
          setMessage({ type: 'success', text: `Pasted ${parsed.length} journal lines from clipboard!` });
        }
      } else {
        setMessage({ type: 'error', text: 'Could not parse tabular data from clipboard.' });
      }
    } catch (err) {
      setMessage({ type: 'error', text: 'Clipboard paste failed: ' + err.message });
    }
  };

  // Save Voucher as Template
  const handleSaveTemplate = async () => {
    const name = window.prompt('Enter a name for this Voucher Template:');
    if (!name || !name.trim()) return;

    try {
      const tLines = isItemVoucher ? items : journalEntries;
      await window.electronAPI?.saveVoucherTemplate?.({
        companyId: Number(companyId),
        name: name.trim(),
        voucherTypeKey: selectedTypeKey,
        lines: tLines,
        narration
      });
      setMessage({ type: 'success', text: `Template "${name}" saved!` });
      loadMasters();
    } catch (err) {
      setMessage({ type: 'error', text: 'Failed to save template: ' + err.message });
    }
  };

  // Load Template
  const handleSelectTemplate = async (tmplId) => {
    if (!tmplId) return;
    try {
      const tmpl = await window.electronAPI?.getVoucherTemplate?.(Number(companyId), Number(tmplId));
      if (!tmpl) return;
      setSelectedTypeKey(tmpl.voucher_type_key);
      setNarration(tmpl.narration || '');
      if (Array.isArray(tmpl.lines)) {
        if (['SALES', 'PURCHASE'].includes(tmpl.voucher_type_key)) {
          setItems(tmpl.lines);
        } else {
          setJournalEntries(tmpl.lines);
        }
      }
      setMessage({ type: 'success', text: `Template "${tmpl.name}" loaded.` });
    } catch (err) {
      setMessage({ type: 'error', text: 'Failed to load template: ' + err.message });
    }
  };

  // Submit Voucher
  async function handleSubmitVoucher(e) {
    e.preventDefault();
    if (!currentVt?.id) {
      setMessage({ type: 'error', text: 'Voucher types are not loaded. Refresh the page or reload masters before posting.' });
      return;
    }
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

      if (isItemVoucher) {
        payload.items = items.map(itm => ({
          product_id: itm.product_id ? Number(itm.product_id) : 0,
          description: itm.description,
          quantity: Number(itm.quantity),
          rate: Number(itm.rate),
          discount_percent: Number(itm.discount_percent || 0),
          gst_rate: Number(itm.gst_rate || 0),
          godown_id: 1
        }));
      } else if (isReceipt || isPayment) {
        if (!payAmount || Number(payAmount) <= 0) {
          throw new Error('Please enter a valid amount');
        }
        if (!bankLedgerId) {
          throw new Error('Please select a Bank or Cash account');
        }
        payload.grand_total = Number(payAmount);
        // The posting engine reads cash_bank_ledger_id / account_ledger_id.
        payload.cash_bank_ledger_id = Number(bankLedgerId);
        payload.entries = [
          {
            ledger_id: Number(bankLedgerId),
            debit: isReceipt ? Number(payAmount) : 0,
            credit: isPayment ? Number(payAmount) : 0,
          }
        ];
      } else if (isContra) {
        if (!contraFromLedgerId || !contraToLedgerId) {
          throw new Error('Please select both From and To accounts for Contra transfer');
        }
        if (String(contraFromLedgerId) === String(contraToLedgerId)) {
          throw new Error('Contra From and To accounts must be different');
        }
        if (!payAmount || Number(payAmount) <= 0) {
          throw new Error('Please enter transfer amount');
        }
        payload.grand_total = Number(payAmount);
        // The posting engine reads from_ledger_id / to_ledger_id.
        payload.from_ledger_id = Number(contraFromLedgerId);
        payload.to_ledger_id = Number(contraToLedgerId);
        payload.entries = [
          { ledger_id: Number(contraToLedgerId), debit: Number(payAmount), credit: 0 },
          { ledger_id: Number(contraFromLedgerId), debit: 0, credit: Number(payAmount) }
        ];
      } else if (isJournal) {
        if (!isJournalBalanced) {
          throw new Error(`Double-entry unbalanced: Debits ₹${journalDebitTotal.toFixed(2)} ≠ Credits ₹${journalCreditTotal.toFixed(2)}`);
        }
        // The service reads `journal_entries`; `entries` was silently ignored.
        const journalLines = journalEntries
          .filter(entry => entry.ledger_id && (Number(entry.debit) > 0 || Number(entry.credit) > 0))
          .map(entry => ({
            ledger_id: Number(entry.ledger_id),
            debit: Number(entry.debit || 0),
            credit: Number(entry.credit || 0),
          }));
        if (journalLines.length === 0) {
          throw new Error('Journal needs at least one line with a ledger and a debit or credit amount.');
        }
        payload.journal_entries = journalLines;
        payload.grand_total = journalDebitTotal;
      }

      // Invoice allocations ride along with the voucher so the service can
      // settle them in the same call and report per-invoice results.
      const allocationList = Object.entries(allocations)
        .filter(([, amount]) => Number(amount) > 0)
        .map(([invoiceId, amount]) => ({ invoiceId: Number(invoiceId), amount: Number(amount) }));
      if (allocationList.length > 0) {
        if (!partyId) throw new Error('Select a party before allocating a payment to invoices.');
        payload.allocations = allocationList;
        payload.mode = isPdc ? 'PDC' : 'BANK';
        payload.is_pdc = isPdc ? 1 : 0;
        payload.cheque_no = chequeNo || '';
        payload.bank_name = bankName || '';
        payload.pdc_due_date = isPdc ? pdcDueDate : '';
      }

      const res = await window.electronAPI?.createVoucher?.(payload);
      if (!res) throw new Error('No response from the accounting service.');
      if (res.ok === false || res.success === false) {
        throw new Error(res.error || 'Voucher could not be posted.');
      }

      // Record audit log entry (§Wave 1 Item 23)
      try {
        await window.electronAPI?.recordAudit?.({
          companyId: Number(companyId),
          entity: 'voucher',
          entityId: res.id || res.voucher_id || 0,
          action: 'CREATE',
          newValue: `${currentVt.name} #${res.voucher_no} for ₹${payload.grand_total || grandTotal}`,
          reason: narration || 'New voucher posted'
        });
      } catch (ae) {}

      const allocationNote = res.allocations
        ? (res.allocations.ok === false
            ? ` Voucher posted, but invoice allocation failed: ${res.allocations.error}`
            : ` Allocated against ${res.allocations.settlements?.length || 0} invoice(s).`)
        : '';
      setMessage({
        type: res.allocations && res.allocations.ok === false ? 'error' : 'success',
        text: `Voucher ${res.voucher_no} created and balanced successfully! (Entries: ${res.entries_count})${allocationNote}`
      });

      // Reset form
      setReferenceNo('');
      setNarration('');
      setPayAmount(0);
      setAllocations({});
      setItems([{ product_id: '', description: '', quantity: 1, rate: 0, discount_percent: 0, gst_rate: 18 }]);
      loadMasters();
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Failed to post voucher' });
    } finally {
      setLoading(false);
    }
  }

  // Print Cheque (3.6x2.0 in)
  const handlePrintCheque = async (settlementData) => {
    try {
      const target = settlementData || {
        party_name: customers.find(c => String(c.id) === String(partyId))?.name || 'Self',
        amount: Number(payAmount || 0),
        cheque_no: chequeNo || '000001',
        bank_name: bankName || 'State Bank of India',
        pdc_due_date: pdcDueDate || voucherDate,
      };
      await window.electronAPI?.generateChequePdf?.(target);
      setMessage({ type: 'success', text: 'Cheque preview PDF generated successfully!' });
    } catch (e) {
      setMessage({ type: 'error', text: 'Cheque print failed: ' + e.message });
    }
  };

  // Mark PDC cleared / bounced / returned (irreversible register transition)
  const handleChequeStatus = async (cheque, status) => {
    const label = status === 'CLEARED' ? 'clear' : 'mark as bounced/returned';
    const ok = window.confirm(
      `${label.charAt(0).toUpperCase() + label.slice(1)} cheque ${cheque.cheque_no || '#' + cheque.id} for ₹${formatCurrency(cheque.amount)}?\n\nThis updates the cheque register and cannot be undone from this screen.`
    );
    if (!ok) return;
    try {
      const res = await window.electronAPI?.updateChequeStatus?.({
        companyId: Number(companyId),
        settlementId: cheque.id,
        status,
        clearedDate: status === 'CLEARED' ? todayLocal() : ''
      });
      if (!res || res.ok === false || res.success === false) {
        throw new Error(res?.error || 'The cheque register did not accept the update.');
      }
      setMessage({ type: 'success', text: `Cheque ${cheque.cheque_no || '#' + cheque.id} marked ${res.status || status}.` });
      loadPdcCheques();
    } catch (e) {
      setMessage({ type: 'error', text: 'Failed to update cheque: ' + e.message });
    }
  };

  // Run Bank Reconciliation
  async function handleBankReconcile() {
    if (!bankFileContent.trim()) {
      setMessage({ type: 'error', text: 'Please paste bank statement content' });
      return;
    }
    if (!selectedBankAccountId) {
      setMessage({ type: 'error', text: 'Select a bank account first (no bank account is configured).' });
      return;
    }
    setLoading(true);
    try {
      // banking:importStatement parses the MT940/CSV in the main process.
      // bankRecon:importStatement only accepts already-parsed `lines`, which the
      // renderer was never sending, so imports silently did nothing.
      const imported = await window.electronAPI?.importBankStatement?.({
        companyId: Number(companyId),
        bankAccountId: Number(selectedBankAccountId),
        fileContent: bankFileContent,
        format: bankFormat
      });
      if (imported && (imported.ok === false || imported.success === false)) {
        throw new Error(imported.error || 'Bank statement import failed.');
      }
      const importedCount = Number(imported?.importedCount || 0);
      if (importedCount === 0) {
        setReconResults(null);
        setMessage({
          type: 'error',
          text: `No statement lines could be parsed from this ${bankFormat} content. Nothing was imported; check the format and paste the full statement.`
        });
        return;
      }
      const res = await window.electronAPI?.reconcileBankAssistant?.({
        companyId: Number(companyId),
        bankAccountId: Number(selectedBankAccountId)
      });
      if (res && (res.ok === false || res.success === false)) {
        setReconResults(null);
        throw new Error(res.error || 'Reconciliation failed.');
      }
      setReconResults(res);
      setMessage({
        type: 'success',
        text: `Imported ${importedCount} statement line(s). Reconciliation: ${res?.summary?.matched_count ?? res?.matched_count ?? 0} matched, difference ₹${formatCurrency(res?.difference || 0)}`
      });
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

  // Reports catalogue handlers
  async function loadReportsCatalogue() {
    try {
      setReportsError('');
      const list = await window.electronAPI?.listReports?.();
      const rows = list || [];
      setReportsList(rows);
      return rows;
    } catch (e) {
      console.error('Failed to list reports:', e);
      setReportsList([]);
      setReportsError(e?.message || 'Failed to load the reports catalogue.');
      return [];
    }
  }

  async function handleRunCatalogueReport(repId = selectedReportId) {
    if (!repId) {
      setMessage({ type: 'error', text: 'Select a report first.' });
      return;
    }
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
    if (!reportResult) {
      setMessage({ type: 'error', text: 'Run a report before exporting.' });
      return;
    }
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

      if (!exported || (format !== 'xlsx' && !exported.data)) {
        setMessage({ type: 'error', text: 'Export returned no data.' });
        return;
      }
      let blob;
      if (format === 'csv') {
        blob = new Blob([exported.data], { type: 'text/csv;charset=utf-8;' });
      } else if (format === 'json') {
        blob = new Blob([exported.data], { type: 'application/json' });
      } else if (format === 'xlsx') {
        blob = new Blob([exported.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      }
      if (!blob) {
        setMessage({ type: 'error', text: `Unsupported export format: ${format}` });
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${selectedReportId}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setMessage({ type: 'error', text: 'Export error: ' + e.message });
    }
  }

  const MONEY_KEY = /(amount|debit|credit|total|value|tax|balance|price|rate|cost|fee|interest|opening|closing|net|gross)/i;
  function formatNumberCell(key, value) {
    if (MONEY_KEY.test(String(key))) return formatCurrency(value);
    return Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }

  function rowsOf(result) {
    const d = result?.data;
    if (Array.isArray(d)) return d;
    if (!d || typeof d !== 'object') return [];
    const preferred = ['rows', 'accounts', 'items', 'bills', 'invoices', 'vouchers',
      'parties', 'godowns', 'entries', 'cheques', 'sections', 'batches', 'employees',
      'results', 'lines', 'day_wise_movements'];
    for (const k of preferred) if (Array.isArray(d[k])) return d[k];
    for (const k of Object.keys(d)) if (Array.isArray(d[k])) return d[k];
    return [];
  }

  const reportRows = reportResult ? rowsOf(reportResult) : [];
  const reportColumnCount = reportRows[0] ? Object.keys(reportRows[0]).length : 0;
  const tbRoot = trialBalanceData?.data || trialBalanceData;
  const tbSummary = tbRoot?.summary || null;
  const tbAccounts = tbRoot?.accounts || [];
  const tbBalanced = tbSummary
    ? (tbSummary.balanced ?? tbSummary.is_balanced ?? null)
    : null;
  const canPost = Boolean(currentVt?.id) && !loading && !(isJournal && !isJournalBalanced);

  return (
    <div className="page">
      <PageHeader
        icon={BookOpen}
        title="Accounting & Double-Entry Suite"
        subtitle="Voucher entry, post-dated cheques, bank reconciliation, audit trail, chart of accounts, and statutory reports."
      />

      <FolioStrip
        items={[
          {
            label: 'Voucher types',
            value: voucherTypes.length,
            meta: 'Postable document kinds',
            icon: Layers,
            accent: true,
          },
          {
            label: 'Ledger accounts',
            value: chart.ledgers?.length || 0,
            meta: 'In the chart of accounts',
            icon: BookOpen,
          },
          {
            label: 'Account groups',
            value: chart.groups?.length || 0,
            meta: 'Trial-balance headings',
            icon: Filter,
          },
          {
            label: 'Bank accounts',
            value: bankAccounts.length,
            meta: 'Available for reconciliation',
            icon: ArrowRightLeft,
          },
        ]}
      />

      <Tabs
        ariaLabel="Accounting sections"
        value={tab}
        onChange={(id) => {
          setTab(id);
          if (id === 'reports') loadReportsCatalogue();
        }}
        tabs={[
          { id: 'vouchers', label: 'Voucher Entry' },
          { id: 'pdc', label: 'PDC Register' },
          { id: 'bank_recon', label: 'Bank Recon' },
          { id: 'audit', label: 'Audit Trail' },
          { id: 'chart', label: 'Chart of Accounts' },
          { id: 'trial_balance', label: 'Trial Balance' },
          { id: 'day_book', label: 'Day Book' },
          { id: 'reports', label: 'All Reports' },
          { id: 'legacy', label: 'Legacy XML' },
        ]}
      />

      {message && (
        <div className={`alert ${message.type === 'success' ? 'alert-success' : 'alert-danger'}`}>
          {message.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{message.text}</span>
        </div>
      )}

      {mastersError && (
        <div className="alert alert-danger">
          <AlertTriangle size={16} />
          <span>
            Accounting masters failed to load ({mastersError}). Voucher posting is disabled until they load.
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 8 }} onClick={loadMasters}>
              <RefreshCw size={13} /> Retry
            </button>
          </span>
        </div>
      )}

      {deepLinkVoucher && tab === 'vouchers' && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>
              Voucher {deepLinkVoucher.voucher_no}{' '}
              <span className="badge badge-info">{deepLinkVoucher.voucher_type_key || deepLinkVoucher.voucher_type_name}</span>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDeepLinkVoucher(null)}>
              Dismiss
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, fontSize: 13, marginBottom: 8 }}>
            <div><span className="label">Date</span>{deepLinkVoucher.voucher_date}</div>
            <div><span className="label">Party</span>{deepLinkVoucher.party_name || '—'}</div>
            <div><span className="label">Narration</span>{deepLinkVoucher.narration || '—'}</div>
            <div><span className="label">Grand total</span>₹{formatCurrency(deepLinkVoucher.grand_total)}</div>
          </div>
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr><th>Ledger</th><th className="num">Debit</th><th className="num">Credit</th></tr>
              </thead>
              <tbody>
                {(deepLinkVoucher.entries || []).length === 0 ? (
                  <tr><td colSpan={3} className="tbl-empty">No ledger entries on this voucher.</td></tr>
                ) : deepLinkVoucher.entries.map(en => (
                  <tr key={en.id}>
                    <td>{en.ledger_name || `Ledger #${en.ledger_id}`}</td>
                    <td className="num mono">{en.debit ? formatCurrency(en.debit) : '—'}</td>
                    <td className="num mono">{en.credit ? formatCurrency(en.credit) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* --- TAB 1: VOUCHER ENTRY --- */}
      {tab === 'vouchers' && (
        <div className="card card-pad">
          {/* Header Action Bar: Templates & TSV Paste */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, paddingBottom: 12, borderBottom: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--stone)' }}>Template:</span>
              <select
                className="select"
                style={{ width: 180, fontSize: 12 }}
                onChange={e => handleSelectTemplate(e.target.value)}
                defaultValue=""
              >
                <option value="">-- Load Template --</option>
                {templates.map(t => (
                  <option key={t.id} value={t.id}>{t.name} ({t.voucher_type_key})</option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleSaveTemplate}
                title="Save current lines as reusable template"
                style={{ display: 'flex', alignItems: 'center', gap: 4 }}
              >
                <Save size={13} /> Save Template
              </button>
            </div>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handlePasteTsv}
              title="Paste tab-separated values from Excel clipboard"
              style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'var(--paper-2)', border: '1px solid var(--line-strong)' }}
            >
              <Clipboard size={14} color="var(--accent)" />
              <span>Paste Lines from Excel (TSV)</span>
            </button>
          </div>

          <form onSubmit={handleSubmitVoucher}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 16 }}>
              <div>
                <label className="label">Voucher Type *</label>
                <select
                  className="select"
                  value={selectedTypeKey}
                  onChange={e => setSelectedTypeKey(e.target.value)}
                >
                  <option value="SALES">Sales Invoice</option>
                  <option value="PURCHASE">Purchase Bill</option>
                  <option value="RECEIPT">Receipt Voucher</option>
                  <option value="PAYMENT">Payment Voucher</option>
                  <option value="CONTRA">Contra Transfer</option>
                  <option value="JOURNAL">Journal Voucher</option>
                  {voucherTypes.filter(vt => !['SALES', 'PURCHASE', 'RECEIPT', 'PAYMENT', 'CONTRA', 'JOURNAL'].includes(vt.internal_key)).map(vt => (
                    <option key={vt.id} value={vt.internal_key}>{vt.name} ({vt.internal_key})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Date *</label>
                <input className="input" type="date" value={voucherDate} onChange={e => setVoucherDate(e.target.value)} required />
              </div>
              <div>
                <label className="label">Party (Customer / Supplier)</label>
                <select
                  className="select"
                  value={partyId}
                  onChange={e => setPartyId(e.target.value)}
                  disabled={isContra}
                >
                  <option value="">-- Direct / Cash / Walk-in --</option>
                  {customers.map(c => (
                    <option key={c.id} value={c.id}>{c.name} {c.gstin ? `(${c.gstin})` : ''}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Reference / Bill No</label>
                <input className="input" placeholder="e.g. REF-101 / CHQ-9901" value={referenceNo} onChange={e => setReferenceNo(e.target.value)} />
              </div>
            </div>

            {/* Specialized Mode 1: RECEIPT / PAYMENT */}
            {(isReceipt || isPayment) && (
              <div style={{ background: 'var(--paper-2)', padding: 16, borderRadius: 8, marginBottom: 16, border: '1px solid var(--line)' }}>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 12, color: 'var(--ink)' }}>
                  {isReceipt ? 'Receipt Details (Inflow to Bank/Cash)' : 'Payment Details (Outflow from Bank/Cash)'}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16 }}>
                  <div>
                    <label className="label">Amount (₹) *</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      className="input"
                      value={payAmount}
                      onChange={e => setPayAmount(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                  <div>
                    <label className="label">Account (Cash / Bank Ledger) *</label>
                    <select
                      className="select"
                      required
                      value={bankLedgerId}
                      onChange={e => setBankLedgerId(e.target.value)}
                    >
                      <option value="">-- Select Bank/Cash Ledger --</option>
                      {bankAndCashLedgers.map(l => (
                        <option key={l.id} value={l.id}>{l.name} ({l.kind})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label">Payment Instrument</label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, height: 38 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={isPdc}
                          onChange={e => setIsPdc(e.target.checked)}
                        />
                        Post-Dated Cheque (PDC)
                      </label>
                      {isPayment && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => handlePrintCheque()}
                          style={{ display: 'flex', alignItems: 'center', gap: 4 }}
                        >
                          <Printer size={14} /> Preview Cheque
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* PDC Instrument Details */}
                {isPdc && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16, background: 'var(--paper)', padding: 12, borderRadius: 6, border: '1px dashed var(--line-strong)' }}>
                    <div>
                      <label className="label">Cheque Number</label>
                      <input
                        className="input"
                        placeholder="e.g. 000412"
                        value={chequeNo}
                        onChange={e => setChequeNo(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="label">Drawee Bank Name</label>
                      <input
                        className="input"
                        placeholder="e.g. HDFC Bank"
                        value={bankName}
                        onChange={e => setBankName(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="label">Cheque Due Date *</label>
                      <input
                        type="date"
                        className="input"
                        value={pdcDueDate}
                        onChange={e => setPdcDueDate(e.target.value)}
                      />
                    </div>
                  </div>
                )}

                {/* Party Open Invoices Allocation (§Wave 1 Item 17) */}
                {partyId && openInvoices.length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span style={{ fontWeight: 600, fontSize: 13 }}>
                        Allocate against Open Invoices ({openInvoices.length} Pending)
                      </span>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <span style={{ fontSize: 12, color: 'var(--stone)' }}>
                          Allocated: <strong>₹{formatCurrency(totalAllocated)}</strong> of ₹{formatCurrency(payAmount)}
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={handleAutoAllocate}
                          style={{ padding: '2px 8px', fontSize: 11 }}
                        >
                          Auto-Allocate FIFO
                        </button>
                      </div>
                    </div>
                    <div style={{ maxHeight: 180, overflowY: 'auto', background: 'var(--paper)', borderRadius: 6, border: '1px solid var(--line-strong)' }}>
                      <table className="tbl" style={{ width: '100%', fontSize: 12 }}>
                        <thead>
                          <tr>
                            <th>Invoice No</th>
                            <th>Date</th>
                            <th style={{ textAlign: 'right' }}>Grand Total</th>
                            <th style={{ textAlign: 'right' }}>Pending Due</th>
                            <th style={{ textAlign: 'right', width: 140 }}>Allocate (₹)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {openInvoices.map(inv => (
                            <tr key={inv.id}>
                              <td style={{ fontWeight: 600 }}>{inv.invoice_number ?? inv.invoice_no}</td>
                              <td>{inv.invoice_date}</td>
                              <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>₹{formatCurrency(inv.total ?? inv.grand_total)}</td>
                              <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', color: 'var(--danger)', fontWeight: 600 }}>
                                ₹{formatCurrency(inv.outstanding_amount ?? inv.pending_amount)}
                              </td>
                              <td style={{ textAlign: 'right' }}>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  max={inv.outstanding_amount ?? inv.pending_amount}
                                  className="input"
                                  style={{ width: 110, textAlign: 'right', padding: '2px 6px', fontSize: 12 }}
                                  value={allocations[inv.id] || ''}
                                  onChange={e => {
                                    const val = Number(e.target.value || 0);
                                    setAllocations({ ...allocations, [inv.id]: val });
                                  }}
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Specialized Mode 2: CONTRA */}
            {isContra && (
              <div style={{ background: 'var(--paper-2)', padding: 16, borderRadius: 8, marginBottom: 16, border: '1px solid var(--line)' }}>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 12, color: 'var(--ink)' }}>
                  Contra Transfer (Internal Cash / Bank Movement)
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
                  <div>
                    <label className="label">Transfer From (Source Account) *</label>
                    <select
                      className="select"
                      required
                      value={contraFromLedgerId}
                      onChange={e => setContraFromLedgerId(e.target.value)}
                    >
                      <option value="">-- Select Source Ledger --</option>
                      {bankAndCashLedgers.map(l => (
                        <option key={l.id} value={l.id}>{l.name} ({l.kind})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label">Transfer To (Destination Account) *</label>
                    <select
                      className="select"
                      required
                      value={contraToLedgerId}
                      onChange={e => setContraToLedgerId(e.target.value)}
                    >
                      <option value="">-- Select Destination Ledger --</option>
                      {bankAndCashLedgers.map(l => (
                        <option key={l.id} value={l.id}>{l.name} ({l.kind})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label">Transfer Amount (₹) *</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      className="input"
                      value={payAmount}
                      onChange={e => setPayAmount(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Specialized Mode 3: ITEM VOUCHERS (Sales / Purchase) */}
            {isItemVoucher && (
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
                              {[0, 5, 12, 18, 28].map(r => (
                                <option key={r} value={r}>{r}%</option>
                              ))}
                            </select>
                          </td>
                          <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                            ₹{formatCurrency(lineTot)}
                          </td>
                          <td>
                            {items.length > 1 && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ color: 'var(--danger)', padding: 4 }}
                                aria-label="Remove item line"
                                title="Remove item line"
                                onClick={() => setItems(items.filter((_, i) => i !== idx))}
                              >
                                ✕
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
                  className="btn btn-secondary btn-sm"
                  onClick={() => setItems([...items, { product_id: '', description: '', quantity: 1, rate: 0, discount_percent: 0, gst_rate: 18 }])}
                >
                  <PlusCircle size={14} /> Add Line Item
                </button>
              </div>
            )}

            {/* Specialized Mode 4: JOURNAL VOUCHER */}
            {isJournal && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>Journal Double-Entry Lines</div>
                  <div style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 600,
                    backgroundColor: isJournalBalanced ? 'var(--success-soft)' : 'var(--danger-soft)',
                    color: isJournalBalanced ? 'var(--success)' : 'var(--danger)'
                  }}>
                    {isJournalBalanced
                      ? `Balanced: ₹${formatCurrency(journalDebitTotal)}`
                      : `Difference: ₹${formatCurrency(Math.abs(journalDebitTotal - journalCreditTotal))}`}
                  </div>
                </div>

                <table className="tbl" style={{ width: '100%', marginBottom: 12 }}>
                  <thead>
                    <tr>
                      <th>Account / Ledger</th>
                      <th style={{ width: 160, textAlign: 'right' }}>Debit (₹)</th>
                      <th style={{ width: 160, textAlign: 'right' }}>Credit (₹)</th>
                      <th style={{ width: 50 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {journalEntries.map((entry, idx) => (
                      <tr key={idx}>
                        <td>
                          <select
                            className="select"
                            value={entry.ledger_id}
                            onChange={e => {
                              const updated = [...journalEntries];
                              updated[idx].ledger_id = e.target.value;
                              setJournalEntries(updated);
                            }}
                          >
                            <option value="">-- Select Ledger --</option>
                            {(chart.ledgers || []).map(l => (
                              <option key={l.id} value={l.id}>{l.name} ({l.kind})</option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            className="input"
                            style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}
                            value={entry.debit}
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
                            type="number"
                            step="0.01"
                            min="0"
                            className="input"
                            style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}
                            value={entry.credit}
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
                              className="btn btn-ghost btn-sm"
                              style={{ color: 'var(--danger)', padding: 4 }}
                              aria-label="Remove journal line"
                              title="Remove journal line"
                              onClick={() => setJournalEntries(journalEntries.filter((_, i) => i !== idx))}
                            >
                              ✕
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td style={{ fontWeight: 700 }}>Total</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 700 }}>
                        ₹{formatCurrency(journalDebitTotal)}
                      </td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 700 }}>
                        ₹{formatCurrency(journalCreditTotal)}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setJournalEntries([...journalEntries, { ledger_id: '', debit: 0, credit: 0 }])}
                >
                  <PlusCircle size={14} /> Add Journal Row
                </button>
              </div>
            )}

            {/* Narration */}
            <div style={{ marginBottom: 16 }}>
              <label className="label">Narration / Memo</label>
              <textarea
                className="input"
                rows={2}
                placeholder="Enter transaction narrative..."
                value={narration}
                onChange={e => setNarration(e.target.value)}
              />
            </div>

            {/* Submission Footer */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: 15, fontWeight: 700 }}>
                {isItemVoucher && `Grand Total: ₹${formatCurrency(grandTotal)}`}
                {(isReceipt || isPayment || isContra) && `Voucher Amount: ₹${formatCurrency(payAmount)}`}
                {isJournal && `Total Value: ₹${formatCurrency(journalDebitTotal)}`}
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!canPost}
                title={!currentVt?.id ? 'Voucher types are not loaded' : undefined}
              >
                {loading ? 'Posting...' : 'Post & Balances Voucher'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* --- TAB 2: PDC REGISTER (§Wave 1 Item 19) --- */}
      {tab === 'pdc' && (
        <div>
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Clock size={20} color="var(--accent)" />
                <div>
                  <h2 style={{ fontSize: 16, fontWeight: 700 }}>Post-Dated Cheque (PDC) Register</h2>
                  <p style={{ fontSize: 12, color: 'var(--stone)' }}>
                    Track upcoming maturities, overdue cheques, and clearance transitions.
                  </p>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6 }}>
                {['ALL', 'PENDING', 'OVERDUE', 'CLEARED', 'BOUNCED'].map(f => (
                  <button
                    key={f}
                    className={`btn btn-sm ${pdcFilter === f ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setPdcFilter(f)}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="card" style={{ overflow: 'hidden' }}>
            <table className="tbl" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Cheque No</th>
                  <th>Drawee Bank</th>
                  <th>Party</th>
                  <th>Due Date</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th>Days Till Due</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pdcList.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--stone)' }}>
                      No cheques found matching filter "{pdcFilter}".
                    </td>
                  </tr>
                ) : (
                  pdcList.map((chq) => (
                    <tr key={chq.id}>
                      <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{chq.cheque_no || '--'}</td>
                      <td>{chq.bank_name || '--'}</td>
                      <td style={{ fontWeight: 600 }}>{chq.party_name || `Party #${chq.party_id}`}</td>
                      <td>{chq.pdc_due_date}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                        ₹{formatCurrency(chq.amount)}
                      </td>
                      <td>
                        <span style={{
                          padding: '2px 8px',
                          borderRadius: 4,
                          fontSize: 11,
                          fontWeight: 600,
                          background: chq.days_overdue > 0 ? 'var(--danger-soft)' : 'var(--paper-2)',
                          color: chq.days_overdue > 0 ? 'var(--danger)' : 'var(--ink)'
                        }}>
                          {chq.days_overdue > 0 ? `${chq.days_overdue} days overdue` : `${chq.days_till_due} days left`}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${chq.status === 'CLEARED' ? 'badge-success' : (chq.status === 'OVERDUE' || chq.status === 'BOUNCED' ? 'badge-danger' : 'badge-warning')}`}>
                          {chq.status}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          {chq.status !== 'CLEARED' && chq.status !== 'BOUNCED' && (
                            <>
                              <button
                                className="btn btn-ghost btn-sm"
                                onClick={() => handleChequeStatus(chq, 'CLEARED')}
                                title="Mark Cleared"
                                style={{ color: 'var(--success)' }}
                              >
                                <Check size={14} /> Clear
                              </button>
                              <button
                                className="btn btn-ghost btn-sm"
                                onClick={() => handleChequeStatus(chq, 'BOUNCED')}
                                title="Mark Bounced / Returned"
                                style={{ color: 'var(--danger)' }}
                              >
                                <AlertTriangle size={14} /> Bounce
                              </button>
                            </>
                          )}
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => handlePrintCheque(chq)}
                            title="Print Cheque Preview"
                            aria-label="Print cheque preview"
                          >
                            <Printer size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* --- TAB 3: BANK RECONCILIATION 3-PANE (§Wave 1 Item 18) --- */}
      {tab === 'bank_recon' && (
        <div>
          {/* Top 3-Pane Summary Banner */}
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, alignItems: 'center' }}>
              <div>
                <label className="label">Bank Account</label>
                <select
                  className="select"
                  value={selectedBankAccountId}
                  onChange={e => setSelectedBankAccountId(e.target.value)}
                >
                  <option value="">{bankAccounts.length === 0 ? '-- No bank accounts configured --' : '-- Select bank account --'}</option>
                  {bankAccounts.map(b => (
                    <option key={b.id} value={b.id}>{b.account_name} - {b.account_number}</option>
                  ))}
                </select>
              </div>
              <div style={{ textAlign: 'center', padding: '8px 12px', background: 'var(--paper-2)', borderRadius: 6 }}>
                <div style={{ fontSize: 11, color: 'var(--stone)' }}>STATEMENT BALANCE</div>
                <div style={{ fontSize: 16, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>
                  ₹{formatCurrency(reconResults?.statement_balance ?? reconResults?.closing_balance ?? 0)}
                </div>
              </div>
              <div style={{ textAlign: 'center', padding: '8px 12px', background: 'var(--paper-2)', borderRadius: 6 }}>
                <div style={{ fontSize: 11, color: 'var(--stone)' }}>BOOK BALANCE</div>
                <div style={{ fontSize: 16, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>
                  ₹{formatCurrency(reconResults?.book_balance || 0)}
                </div>
              </div>
              <div style={{
                textAlign: 'center',
                padding: '8px 12px',
                borderRadius: 6,
                background: reconResults?.difference === 0 ? 'var(--success-soft)' : 'var(--danger-soft)',
                color: reconResults?.difference === 0 ? 'var(--success)' : 'var(--danger)'
              }}>
                <div style={{ fontSize: 11 }}>UNRECONCILED DIFFERENCE</div>
                <div style={{ fontSize: 16, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>
                  ₹{formatCurrency(Math.abs(reconResults?.difference || 0))}
                </div>
              </div>
            </div>
          </div>

          {/* Import Statement & 3-Pane Matcher View */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div className="card card-pad">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>1. Statement Lines Feed</span>
                <select className="select" style={{ width: 140, fontSize: 12 }} value={bankFormat} onChange={e => setBankFormat(e.target.value)}>
                  <option value="MT940">SWIFT MT940</option>
                  <option value="CSV">Bank CSV</option>
                </select>
              </div>
              <textarea
                className="input"
                style={{ height: 140, fontFamily: 'var(--font-mono)', fontSize: 11, marginBottom: 8 }}
                placeholder={bankFormat === 'MT940' ? 'Paste MT940 (:20:, :25:, :61:, etc.)...' : 'Paste CSV lines (Date, Narration, Ref, Debit, Credit)...'}
                value={bankFileContent}
                onChange={e => setBankFileContent(e.target.value)}
              />
              <button
                className="btn btn-primary btn-sm"
                onClick={handleBankReconcile}
                disabled={loading || !selectedBankAccountId}
                title={!selectedBankAccountId ? 'Select or configure a bank account first' : undefined}
              >
                {loading ? 'Processing...' : 'Run Auto-Matcher Assistant'}
              </button>
            </div>

            <div className="card card-pad">
              <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8 }}>
                2. Reconciliation Statistics
              </div>
              {reconResults ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 10px', background: 'var(--paper-2)', borderRadius: 4 }}>
                    <span>Total Statement Lines:</span>
                    <strong>{reconResults.summary?.total_statement_lines ?? reconResults.total_lines ?? ((reconResults.matched_count || 0) + (reconResults.unmatched_statement_lines?.length || 0))}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 10px', background: 'var(--success-soft)', borderRadius: 4, color: 'var(--success)' }}>
                    <span>Matched Lines:</span>
                    <strong>{reconResults.summary?.matched_count || reconResults.matched_count || 0}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 10px', background: 'var(--danger-soft)', borderRadius: 4, color: 'var(--danger)' }}>
                    <span>Unmatched / Open Items:</span>
                    <strong>{reconResults.summary?.unmatched_count ?? reconResults.unmatched_statement_lines?.length ?? reconResults.unmatched_count ?? 0}</strong>
                  </div>
                </div>
              ) : (
                <div style={{ color: 'var(--stone)', fontSize: 13, padding: '24px 0', textAlign: 'center' }}>
                  Paste a bank statement on the left and click "Run Auto-Matcher Assistant" to reconcile against company books.
                </div>
              )}
            </div>
          </div>

          {reconResults && (
            <div className="card" style={{ marginTop: 16, overflow: 'hidden' }}>
              <table className="tbl" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Date</th>
                    <th>Description</th>
                    <th>Ref</th>
                    <th style={{ textAlign: 'right' }}>Debit</th>
                    <th style={{ textAlign: 'right' }}>Credit</th>
                    <th>Confidence</th>
                  </tr>
                </thead>
                <tbody>
                  {(reconResults?.results || reconResults?.lines || (reconResults?.unmatched_statement_lines || []).map(line => ({ line, status: 'UNMATCHED', match_score: 0 }))).map((r, i) => (
                    <tr key={i}>
                      <td>
                        <span className={`badge ${r.status === 'MATCHED' ? 'badge-success' : 'badge-danger'}`}>
                          {r.status}
                        </span>
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{r.line?.statement_date || r.line?.statementDate || r.line?.date}</td>
                      <td>{r.line?.description}</td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{r.line?.reference || '-'}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{r.line?.debit > 0 ? formatCurrency(r.line.debit) : '-'}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{r.line?.credit > 0 ? formatCurrency(r.line.credit) : '-'}</td>
                      <td style={{ fontWeight: 600 }}>{r.match_score ?? 100}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* --- TAB 4: AUDIT TRAIL (§Wave 1 Item 23) --- */}
      {tab === 'audit' && (
        <div>
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 12, alignItems: 'flex-end' }}>
              <div>
                <label className="label">Filter by Entity</label>
                <select className="select" value={auditEntity} onChange={e => setAuditEntity(e.target.value)}>
                  <option value="">-- All Entities --</option>
                  <option value="customer">Customer</option>
                  <option value="product">Product</option>
                  <option value="ledger">Ledger</option>
                  <option value="voucher">Voucher</option>
                  <option value="company">Company</option>
                  <option value="tax_unit">Tax Unit</option>
                </select>
              </div>
              <div>
                <label className="label">Filter by Action</label>
                <select className="select" value={auditAction} onChange={e => setAuditAction(e.target.value)}>
                  <option value="">-- All Actions --</option>
                  <option value="CREATE">CREATE</option>
                  <option value="UPDATE">UPDATE</option>
                  <option value="DELETE">DELETE</option>
                </select>
              </div>
              <div>
                <label className="label">Filter by User</label>
                <input
                  className="input"
                  placeholder="e.g. local / admin"
                  value={auditUser}
                  onChange={e => setAuditUser(e.target.value)}
                />
              </div>
              <div>
                <label className="label">From Date</label>
                <input className="input" type="date" value={auditFrom} onChange={e => setAuditFrom(e.target.value)} />
              </div>
              <div>
                <label className="label">To Date</label>
                <input className="input" type="date" value={auditTo} onChange={e => setAuditTo(e.target.value)} />
              </div>
              <div>
                <button className="btn btn-secondary" onClick={loadAuditTrail} style={{ width: '100%' }}>
                  <Filter size={14} /> Refresh Log
                </button>
              </div>
            </div>
          </div>

          <div className="card" style={{ overflow: 'hidden' }}>
            <div style={{ padding: '10px 16px', background: 'var(--paper-2)', borderBottom: '1px solid var(--line)', fontSize: 13, color: 'var(--stone-light)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                Showing {auditRows.length === 0 ? 0 : auditOffset + 1}–{auditOffset + auditRows.length} of {auditTotal} recorded audit events
              </span>
              <span style={{ display: 'inline-flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={auditOffset === 0}
                  onClick={() => setAuditOffset(Math.max(0, auditOffset - AUDIT_PAGE_SIZE))}
                >
                  ← Previous
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={auditOffset + AUDIT_PAGE_SIZE >= auditTotal}
                  onClick={() => setAuditOffset(auditOffset + AUDIT_PAGE_SIZE)}
                >
                  Next →
                </button>
              </span>
            </div>
            <table className="tbl" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>User</th>
                  <th>Entity</th>
                  <th>Action</th>
                  <th>Field</th>
                  <th>Before Value</th>
                  <th>After Value</th>
                  <th>Reason / Context</th>
                </tr>
              </thead>
              <tbody>
                {auditRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: 36, color: 'var(--stone-light)' }}>
                      No audit log entries matching filters.
                    </td>
                  </tr>
                ) : (
                  auditRows.map(row => (
                    <tr key={row.id}>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{row.ts}</td>
                      <td><span style={{ fontWeight: 600 }}>{row.user_id || 'system'}</span></td>
                      <td>
                        <span style={{ textTransform: 'uppercase', fontSize: 11, fontWeight: 700, padding: '2px 6px', borderRadius: 4, background: 'var(--paper-2)' }}>
                          {row.entity} #{row.entity_id}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${row.action === 'CREATE' ? 'badge-success' : (row.action === 'UPDATE' ? 'badge-warning' : 'badge-danger')}`}>
                          {row.action}
                        </span>
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{row.field || '--'}</td>
                      <td style={{ fontSize: 12, color: 'var(--stone-light)', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {row.old_value || '--'}
                      </td>
                      <td style={{ fontSize: 12, fontWeight: 600, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {row.new_value || '--'}
                      </td>
                      <td style={{ fontSize: 12, color: 'var(--stone-light)' }}>{row.reason || '--'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* --- TAB 5: CHART OF ACCOUNTS --- */}
      {tab === 'chart' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 16 }}>
          <div className="card card-pad">
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 12 }}>Ledger Groups ({chart.groups?.length || 0})</div>
            <div style={{ maxHeight: 500, overflowY: 'auto' }}>
              {(chart.groups || []).map(g => (
                <div key={g.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--line-faint)', fontSize: 13 }}>
                  <span style={{ fontWeight: 600 }}>{g.name}</span>
                  <span style={{ color: 'var(--stone)', fontSize: 11, marginLeft: 6 }}>({g.code})</span>
                </div>
              ))}
            </div>
          </div>
          <div className="card card-pad">
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 12 }}>Ledger Accounts ({chart.ledgers?.length || 0})</div>
            <div style={{ maxHeight: 500, overflowY: 'auto' }}>
              <table className="tbl" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Ledger Name</th>
                    <th>Kind</th>
                    <th>Tax Rate</th>
                    <th style={{ textAlign: 'right' }}>Opening Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {(chart.ledgers || []).map(l => (
                    <tr key={l.id}>
                      <td style={{ fontWeight: 500 }}>{l.name}</td>
                      <td><span className="badge badge-info">{l.kind}</span></td>
                      <td>{l.tax_rate > 0 ? `${l.tax_rate}%` : '-'}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
                        ₹{formatCurrency(l.opening_balance)} {l.opening_type}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* --- TAB 6: TRIAL BALANCE --- */}
      {tab === 'trial_balance' && (
        <div>
          <div className="card card-pad" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 16 }}>
            <label className="label" style={{ margin: 0 }}>As of Date:</label>
            <input className="input" type="date" style={{ width: 160 }} value={asOfDate} onChange={e => setAsOfDate(e.target.value)} />
            <button className="btn btn-secondary btn-sm" onClick={loadTrialBalance} disabled={loading}>
              <RefreshCw size={14} /> Refresh
            </button>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 16, fontSize: 13 }}>
              <span>Total Debit: <strong>₹{formatCurrency(tbSummary?.total_debit)}</strong></span>
              <span>Total Credit: <strong>₹{formatCurrency(tbSummary?.total_credit)}</strong></span>
              <span style={{
                color: tbBalanced === null ? 'var(--stone)' : (tbBalanced ? 'var(--success)' : 'var(--danger)'),
                fontWeight: 700
              }}>
                {tbBalanced === null
                  ? '– Not loaded'
                  : tbBalanced
                    ? '✓ Perfectly Balanced'
                    : '⚠ Unbalanced'}
              </span>
            </div>
          </div>

          <div className="card" style={{ overflow: 'hidden' }}>
            <table className="tbl" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Account / Ledger</th>
                  <th>Group</th>
                  <th style={{ textAlign: 'right' }}>Debit (₹)</th>
                  <th style={{ textAlign: 'right' }}>Credit (₹)</th>
                </tr>
              </thead>
              <tbody>
                {tbAccounts.length === 0 ? (
                  <tr><td colSpan={4} className="tbl-empty">{loading ? 'Loading trial balance…' : 'No ledger balances for this date.'}</td></tr>
                ) : tbAccounts.map(acc => (
                  <tr key={acc.ledger_id}>
                    <td style={{ fontWeight: 500 }}>{acc.ledger_name}</td>
                    <td style={{ color: 'var(--stone)', fontSize: 12 }}>{acc.group_name}</td>
                    <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{acc.debit > 0 ? formatCurrency(acc.debit) : '-'}</td>
                    <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{acc.credit > 0 ? formatCurrency(acc.credit) : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* --- TAB 7: DAY BOOK --- */}
      {tab === 'day_book' && (
        <div>
          <div className="card card-pad" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 16 }}>
            <label className="label" style={{ margin: 0 }}>Date:</label>
            <input className="input" type="date" style={{ width: 160 }} value={asOfDate} onChange={e => setAsOfDate(e.target.value)} />
            <button className="btn btn-secondary btn-sm" onClick={loadDayBook} disabled={loading}>
              <RefreshCw size={14} /> Refresh
            </button>
            <div style={{ marginLeft: 'auto', fontSize: 13 }}>
              Transactions on {asOfDate}: <strong>{dayBookData?.data ? (Array.isArray(dayBookData.data) ? dayBookData.data.length : dayBookData.data.vouchers?.length || 0) : 0}</strong>
            </div>
          </div>

          <div className="card" style={{ overflow: 'hidden' }}>
            <table className="tbl" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Voucher No</th>
                  <th>Type</th>
                  <th>Party</th>
                  <th>Narration</th>
                  <th style={{ textAlign: 'right' }}>Amount (₹)</th>
                </tr>
              </thead>
              <tbody>
                {(Array.isArray(dayBookData?.data) ? dayBookData.data : (dayBookData?.data?.vouchers || [])).map(v => (
                  <tr key={v.id}>
                    <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{v.voucher_no}</td>
                    <td><span className="badge badge-info">{v.voucher_type || v.voucher_type_name || v.internal_key}</span></td>
                    <td>{v.party_name || '-'}</td>
                    <td style={{ color: 'var(--stone)', fontSize: 12 }}>{v.narration || '-'}</td>
                    <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                      ₹{formatCurrency(v.grand_total || v.total_amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* --- TAB 8: ALL 25 CATALOGUE REPORTS (§6.3, §6.5) --- */}
      {tab === 'reports' && (
        <div>
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, alignItems: 'flex-end' }}>
              <div>
                <label className="label">
                  {reportsList.length > 0 ? `Select Report (${reportsList.length} Available)` : 'Select Report'}
                </label>
                <select
                  className="select"
                  value={selectedReportId}
                  disabled={reportsList.length === 0}
                  onChange={e => {
                    setSelectedReportId(e.target.value);
                    handleRunCatalogueReport(e.target.value);
                  }}
                >
                  {reportsList.map(r => (
                    <option key={r.id} value={r.id}>{r.name} ({r.id})</option>
                  ))}
                </select>
                {reportsError && (
                  <div style={{ color: 'var(--danger)', fontSize: 11, marginTop: 4 }}>
                    {reportsError}{' '}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={loadReportsCatalogue}>
                      <RefreshCw size={12} /> Retry
                    </button>
                  </div>
                )}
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
                <button className="btn btn-primary" onClick={() => handleRunCatalogueReport()} disabled={loading || !selectedReportId} style={{ flex: 1 }}>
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
                <button className="btn btn-ghost btn-sm" onClick={() => handleExportCatalogueReport('csv')} disabled={!reportResult}>
                  <Download size={14} /> Export CSV
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => handleExportCatalogueReport('xlsx')} disabled={!reportResult}>
                  <FileSpreadsheet size={14} /> Export XLSX
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => handleExportCatalogueReport('json')} disabled={!reportResult}>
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

              {(reportRows.length > 200 || reportColumnCount > 8) && (
                <div className="alert alert-warn" style={{ marginBottom: 8 }}>
                  <AlertTriangle size={14} />
                  <span>
                    Showing {Math.min(reportRows.length, 200)} of {reportRows.length} rows and {Math.min(reportColumnCount, 8)} of {reportColumnCount} columns.
                    Use an export above for the full dataset.
                  </span>
                </div>
              )}

              {Array.isArray(reportRows) ? (
                <div className="table-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        {Object.keys(reportRows[0] || {}).slice(0, 8).map(k => (
                          <th key={k}>{k.toUpperCase().replace(/_/g, ' ')}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {reportRows.length === 0 ? (
                        <tr><td colSpan={8} className="tbl-empty">No rows returned for this period.</td></tr>
                      ) : reportRows.slice(0, 200).map((row, idx) => (
                        <tr key={idx}>
                          {Object.keys(row).slice(0, 8).map(k => (
                            <td key={k} style={{ fontFamily: typeof row[k] === 'number' ? 'var(--font-mono)' : 'inherit' }}>
                              {typeof row[k] === 'number' ? formatNumberCell(k, row[k]) : String(row[k] !== undefined && row[k] !== null ? (typeof row[k] === 'object' ? JSON.stringify(row[k]) : row[k]) : '-')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <pre style={{ fontSize: 11, fontFamily: 'var(--font-mono)', background: 'var(--paper-2)', padding: 12, borderRadius: 6, maxHeight: 400, overflowY: 'auto' }}>
                  {JSON.stringify(reportResult.data, null, 2)}
                </pre>
              )}
            </div>
          )}
        </div>
      )}

      {/* --- TAB 9: LEGACY XML MIGRATION --- */}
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
              <div style={{ marginTop: 12, padding: 10, background: 'var(--paper-2)', borderRadius: 6, fontSize: 12 }}>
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
    </div>
  );
}
