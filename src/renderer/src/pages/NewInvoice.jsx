import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Plus,
  Trash2,
  Save,
  Truck,
  ChevronDown,
  ChevronUp,
  X,
  FilePlus,
  ListOrdered,
  Receipt,
  Landmark,
  IndianRupee,
  Loader2,
  Check,
  AlertTriangle,
  AlertCircle,
  Building2,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Toast from '../components/Toast';
import InvoicePreflightModal from '../components/InvoicePreflightModal';
import CustomerQuickAddModal from '../components/CustomerQuickAddModal';
import ProductQuickAddModal from '../components/ProductQuickAddModal';
import TaxUnitQuickAddModal from '../components/TaxUnitQuickAddModal';
import { validateInvoicePreflight } from '../lib/invoicePreflight';

const states = [
  { code: 1, name: 'Jammu & Kashmir' },
  { code: 2, name: 'Himachal Pradesh' },
  { code: 3, name: 'Punjab' },
  { code: 4, name: 'Chandigarh' },
  { code: 5, name: 'Uttarakhand' },
  { code: 6, name: 'Haryana' },
  { code: 7, name: 'Delhi' },
  { code: 8, name: 'Rajasthan' },
  { code: 9, name: 'Uttar Pradesh' },
  { code: 10, name: 'Bihar' },
  { code: 11, name: 'Sikkim' },
  { code: 12, name: 'Arunachal Pradesh' },
  { code: 13, name: 'Nagaland' },
  { code: 14, name: 'Mizoram' },
  { code: 15, name: 'Manipur' },
  { code: 16, name: 'Meghalaya' },
  { code: 17, name: 'Tripura' },
  { code: 18, name: 'Assam' },
  { code: 19, name: 'West Bengal' },
  { code: 20, name: 'Jharkhand' },
  { code: 21, name: 'Odisha' },
  { code: 22, name: 'Chhattisgarh' },
  { code: 23, name: 'Madhya Pradesh' },
  { code: 24, name: 'Gujarat' },
  { code: 25, name: 'Daman & Diu' },
  { code: 26, name: 'Dadra & Nagar Haveli' },
  { code: 27, name: 'Maharashtra' },
  { code: 28, name: 'Andhra Pradesh (Old)' },
  { code: 29, name: 'Karnataka' },
  { code: 30, name: 'Goa' },
  { code: 31, name: 'Lakshadweep' },
  { code: 32, name: 'Kerala' },
  { code: 33, name: 'Tamil Nadu' },
  { code: 34, name: 'Puducherry' },
  { code: 35, name: 'Andaman & Nicobar' },
  { code: 36, name: 'Telangana' },
  { code: 37, name: 'Andhra Pradesh' },
];

let lineCounter = 0;
function createInvoiceLine(initial = {}) {
  return {
    id: initial.id || `item_${Date.now()}_${++lineCounter}_${Math.random().toString(36).slice(2, 7)}`,
    product_id: initial.product_id || null,
    description: initial.description || '',
    hsn_code: initial.hsn_code || '',
    quantity: initial.quantity !== undefined ? initial.quantity : 1,
    unit: initial.unit || 'Nos',
    rate: initial.rate !== undefined ? initial.rate : 0,
    discount_percent: initial.discount_percent !== undefined ? initial.discount_percent : 0,
    gst_rate: initial.gst_rate !== undefined ? initial.gst_rate : 18,
    cess: initial.cess !== undefined ? initial.cess : 0,
    tax_rate_id: initial.tax_rate_id || null,
    rate_source: initial.rate_source || 'product',
    manual_override: Boolean(initial.manual_override),
    resolved_effective_from: initial.resolved_effective_from || '',
    tax_resolving: false,
    lookup_error: null,
    ...initial,
  };
}

function formatNum(val) {
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(val || 0);
}

function CustomerSearchSelect({ customers, value, onSelect, onAddNew, searchInputRef }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value?.name || '');
  const ref = useRef(null);

  useEffect(() => {
    setQuery(value?.name || '');
  }, [value]);

  useEffect(() => {
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const filtered = customers
    .filter((c) => {
      const q = query.toLowerCase();
      return (c.name || '').toLowerCase().includes(q) || (c.gstin || '').toLowerCase().includes(q);
    })
    .slice(0, 10);

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          ref={searchInputRef}
          className="input"
          style={{ width: '100%' }}
          placeholder="Search party by name or GSTIN..."
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            if (!e.target.value) onSelect(null);
          }}
        />
        {value && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ padding: '4px 6px' }}
            title="Clear customer"
            onClick={() => {
              setQuery('');
              onSelect(null);
            }}
          >
            <X size={14} color="var(--stone)" />
          </button>
        )}
      </div>
      {open && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            background: 'var(--paper)',
            border: '1px solid var(--line-strong)',
            borderRadius: 8,
            zIndex: 100,
            maxHeight: 220,
            overflow: 'auto',
            boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
            marginTop: 4,
          }}
        >
          {filtered.length > 0 ? (
            filtered.map((c) => (
              <div
                key={c.id}
                style={{
                  padding: '8px 12px',
                  cursor: 'pointer',
                  fontSize: 13,
                  borderBottom: '1px solid var(--line-faint)',
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(c);
                  setQuery(c.name);
                  setOpen(false);
                }}
              >
                <div style={{ fontWeight: 600 }}>{c.name}</div>
                <div style={{ fontSize: 11, color: 'var(--stone-light)' }}>
                  {c.gstin ? `GSTIN: ${c.gstin} · ` : ''}{c.city ? `${c.city}, ` : ''}{c.state || ''}
                </div>
              </div>
            ))
          ) : (
            <div style={{ padding: '8px 12px', fontSize: 12, color: 'var(--stone)' }}>
              No matching parties found.
            </div>
          )}
          <div
            style={{
              padding: '8px 12px',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--accent)',
              borderTop: '1px solid var(--line)',
              background: 'var(--paper-2, #fafafa)',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              onAddNew(query);
              setOpen(false);
            }}
          >
            <Plus size={13} />
            {query.trim() ? `Add new customer "${query}"...` : 'Add new customer...'}
          </div>
        </div>
      )}
    </div>
  );
}

function ProductSearch({ products, value, onSelect, onClear, onChange, onAddNew }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value || '');
  const ref = useRef(null);
  const filtered = products
    .filter((p) => p.name.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 10);

  useEffect(() => {
    setQuery(value || '');
  }, [value]);

  useEffect(() => {
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  return (
    <div ref={ref} style={{ position: 'relative', minWidth: 200 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <input
          className="input"
          style={{ fontSize: 12, padding: '6px 8px' }}
          placeholder="Type to search..."
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!value) onChange(e.target.value);
          }}
        />
        {value && (
          <button
            type="button"
            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2 }}
            onClick={onClear}
            title="Clear product"
          >
            <X size={14} color="var(--stone)" />
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ padding: '3px 6px', fontSize: 11, display: 'flex', alignItems: 'center', gap: 2 }}
          title="Add product / service"
          onClick={() => onAddNew?.(query)}
        >
          <Plus size={12} /> Add
        </button>
      </div>
      {open && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            background: 'var(--paper)',
            border: '1px solid var(--line-strong)',
            borderRadius: 8,
            zIndex: 100,
            maxHeight: 220,
            overflow: 'auto',
            boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
            marginTop: 4,
          }}
        >
          {filtered.length > 0 ? (
            filtered.map((p) => (
              <div
                key={p.id}
                style={{
                  padding: '8px 10px',
                  cursor: 'pointer',
                  fontSize: 13,
                  borderBottom: '1px solid var(--line-faint)',
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(p);
                  setQuery(p.name);
                  setOpen(false);
                }}
              >
                <div style={{ fontWeight: 600 }}>{p.name}</div>
                <div style={{ fontSize: 11, color: 'var(--stone-light)' }}>
                  ₹{p.price} | {p.gst_rate}% GST {p.hsn_code ? `· HSN: ${p.hsn_code}` : ''}
                </div>
              </div>
            ))
          ) : (
            <div style={{ padding: '8px 10px', fontSize: 12, color: 'var(--stone)' }}>
              No matching products found.
            </div>
          )}
          <div
            style={{
              padding: '8px 10px',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--accent)',
              borderTop: '1px solid var(--line)',
              background: 'var(--paper-2, #fafafa)',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              onAddNew?.(query);
              setOpen(false);
            }}
          >
            <Plus size={13} />
            {query.trim() ? `Add new product "${query}"...` : 'Add new product/service...'}
          </div>
        </div>
      )}
    </div>
  );
}

function DiscardDraftConfirmModal({ isOpen, onClose, onConfirm }) {
  if (!isOpen) return null;
  return (
    <div
      className="modal-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: 16,
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: 440,
          background: 'var(--paper)',
          borderRadius: 'var(--radius-md, 8px)',
          border: '1px solid var(--line-strong)',
          boxShadow: '0 8px 30px rgba(0, 0, 0, 0.15)',
          padding: 22,
          textAlign: 'center',
        }}
      >
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            background: '#fee2e2',
            color: '#dc2626',
            display: 'grid',
            placeItems: 'center',
            margin: '0 auto 14px',
          }}
        >
          <AlertCircle size={24} />
        </div>
        <h3 style={{ margin: '0 0 8px 0', fontSize: 17, fontWeight: 600, color: 'var(--ink)' }}>
          Discard this unfinished invoice and start a new one?
        </h3>
        <p style={{ margin: '0 0 20px 0', fontSize: 13, color: 'var(--stone)', lineHeight: 1.5 }}>
          Any unsaved changes on this bill will be discarded. Any customers or products you added remain saved in your records.
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Keep editing
          </button>
          <button type="button" className="btn btn-danger btn-sm" onClick={onConfirm}>
            Start new invoice
          </button>
        </div>
      </div>
    </div>
  );
}

const emptyShipping = {
  delivery_note_ref: '',
  buyers_order_no: '',
  dispatch_doc_no: '',
  dispatched_through: '',
  bill_of_lading_no: '',
  terms_of_delivery: '',
  mode_terms_of_payment: '',
  other_references: '',
  destination: '',
};

export default function NewInvoice() {
  const navigate = useNavigate();
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [taxUnits, setTaxUnits] = useState([]);
  const [company, setCompany] = useState(null);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [customer, setCustomer] = useState(null);
  const [type, setType] = useState('Sales');
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [supplyType, setSupplyType] = useState('B2B');
  const [isReverseCharge, setIsReverseCharge] = useState(false);
  const [taxUnitId, setTaxUnitId] = useState(null);
  const [items, setItems] = useState([createInvoiceLine()]);
  const [vehicleNo, setVehicleNo] = useState('');
  const [showShipping, setShowShipping] = useState(false);
  const [shipping, setShipping] = useState(emptyShipping);
  const [shipToOption, setShipToOption] = useState('billTo');
  const [shipToAddress, setShipToAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('');
  const [toast, setToast] = useState(null);

  // Persistence, Status & Lifecycle State
  const [saveStatus, setSaveStatus] = useState(null); // 'saving' | 'saved' | 'error' | null
  const [draftRestoredNotice, setDraftRestoredNotice] = useState(null);
  const [draftCorruptError, setDraftCorruptError] = useState(null);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [preflightResult, setPreflightResult] = useState(null);
  const [showPreflightModal, setShowPreflightModal] = useState(false);

  // Quick-Add Modal State
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [customerModalInitialName, setCustomerModalInitialName] = useState('');
  const [customerModalRestoredData, setCustomerModalRestoredData] = useState(null);
  const [customerModalRestoredExpanded, setCustomerModalRestoredExpanded] = useState(false);

  const [productModalOpen, setProductModalOpen] = useState(false);
  const [productModalLineId, setProductModalLineId] = useState(null);
  const [productModalInitial, setProductModalInitial] = useState({ name: '', quantity: 1, rate: 0 });
  const [productModalRestoredData, setProductModalRestoredData] = useState(null);
  const [productModalRestoredExpanded, setProductModalRestoredExpanded] = useState(false);

  const [taxUnitModalOpen, setTaxUnitModalOpen] = useState(false);
  const [taxUnitModalRestoredData, setTaxUnitModalRestoredData] = useState(null);
  const [taxUnitModalRestoredExpanded, setTaxUnitModalRestoredExpanded] = useState(false);

  const [activeModalState, setActiveModalState] = useState(null);

  const currentUserId = (() => {
    try {
      const raw = localStorage.getItem('eip_user');
      if (raw) {
        const u = JSON.parse(raw);
        if (u?.userId || u?.id || u?.email) return String(u.userId || u.id || u.email);
      }
      const uid = localStorage.getItem('activeUserId') || localStorage.getItem('userId');
      if (uid) return String(uid);
    } catch {}
    return '1';
  })();

  // Focus and resolution refs
  const lineSeqRef = useRef(new Map());
  const pendingResolutionsRef = useRef(new Map());
  const draftLoadedRef = useRef(false);
  const submittedRef = useRef(false);
  const discardedRef = useRef(false);
  const isPendingSaveRef = useRef(false);
  const wasRestoredOrSavedRef = useRef(false);
  const activeScopeRef = useRef({ userId: currentUserId, companyId: 1 });
  const latestDraftPayloadRef = useRef(null);

  const draftIdRef = useRef('');
  const submissionIdRef = useRef('');
  const revisionRef = useRef(1);
  const writeQueueTimeoutRef = useRef(null);
  const isWritingRef = useRef(false);
  const customerInputRef = useRef(null);

  const showToast = (message, type = 'error') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  latestDraftPayloadRef.current = {
    customer,
    invoice: {
      invoice_date: invoiceDate,
      type,
      place_of_supply: placeOfSupply,
      supply_type: supplyType,
      is_reverse_charge: isReverseCharge,
      vehicle_no: vehicleNo,
      notes,
      terms,
      tax_unit_id: taxUnitId,
    },
    shipping,
    items,
    active_sections: { show_shipping: showShipping },
    active_modal: activeModalState,
    company_id: parseInt(localStorage.getItem('activeCompanyId')) || 1,
    user_id: currentUserId,
  };

  // Pure function checking if an invoice form has not been modified from fresh defaults
  const isInvoicePristineState = useCallback((c, inv, ship, its, modal) => {
    if (modal) return false;
    if (c) {
      if (c.id) return false;
      if ((c.name || '').trim()) return false;
      if ((c.phone || '').trim()) return false;
      if ((c.email || '').trim()) return false;
      if ((c.gstin || '').trim()) return false;
      if ((c.address || '').trim()) return false;
      if ((c.city || '').trim()) return false;
      if ((c.pincode || '').trim()) return false;
    }
    if (inv) {
      if ((inv.notes || '').trim()) return false;
      if ((inv.terms || '').trim()) return false;
      if ((inv.due_date || '').trim()) return false;
      if ((inv.vehicle_no || '').trim()) return false;
      const todayStr = new Date().toISOString().slice(0, 10);
      if (inv.invoice_date && inv.invoice_date !== todayStr) return false;
      if (inv.type && inv.type !== 'Sales') return false;
      if (inv.supply_type && inv.supply_type !== 'B2B') return false;
      const defaultPos = company?.state_code ? String(company.state_code).padStart(2, '0') : '';
      if (inv.place_of_supply && defaultPos && inv.place_of_supply !== defaultPos) return false;
      if (inv.is_reverse_charge) return false;
    }
    if (ship) {
      if ((ship.delivery_note_ref || '').trim()) return false;
      if ((ship.buyers_order_no || '').trim()) return false;
      if ((ship.dispatch_doc_no || '').trim()) return false;
      if ((ship.dispatched_through || '').trim()) return false;
      if ((ship.destination || '').trim()) return false;
      if ((ship.bill_of_lading_no || '').trim()) return false;
      if ((ship.motor_vehicle_no || ship.vehicle_no || '').trim()) return false;
      if ((ship.address || '').trim()) return false;
    }
    if (!Array.isArray(its) || its.length !== 1) return false;
    const it = its[0];
    if (it.product_id) return false;
    if ((it.description || '').trim()) return false;
    if (Number(it.rate || 0) > 0) return false;
    if ((it.hsn_code || '').trim()) return false;
    if (Number(it.discount_percent || 0) > 0) return false;
    if (Number(it.discount_amount || 0) > 0) return false;
    if (Number(it.cess || 0) > 0) return false;
    if (it.unit && it.unit !== 'Nos') return false;
    if (it.quantity !== undefined && it.quantity !== null && Number(it.quantity) !== 1) return false;

    return true;
  }, [company?.state_code]);

  // Pristine checker: tells whether current bill is completely untouched
  const isPristine = useCallback(() => {
    return isInvoicePristineState(
      customer,
      {
        invoice_date: invoiceDate,
        type,
        place_of_supply: placeOfSupply,
        supply_type: supplyType,
        is_reverse_charge: isReverseCharge,
        vehicle_no: vehicleNo,
        notes,
        terms,
        tax_unit_id: taxUnitId,
      },
      shipping,
      items,
      activeModalState
    );
  }, [
    isInvoicePristineState,
    customer,
    invoiceDate,
    type,
    placeOfSupply,
    supplyType,
    isReverseCharge,
    vehicleNo,
    notes,
    terms,
    taxUnitId,
    shipping,
    items,
    activeModalState,
  ]);

  // 1. Initial Load: Customers, Products, Tax Units, Company, and Automatic Draft Restore
  useEffect(() => {
    const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
    activeScopeRef.current = { userId: currentUserId, companyId };
    Promise.all([
      window.electronAPI?.getCustomers?.(),
      window.electronAPI?.getProducts?.(),
      window.electronAPI?.getCompany?.(companyId),
      window.electronAPI?.getNextInvoiceNo?.(companyId),
      window.electronAPI?.listTaxUnits?.(companyId),
    ]).then(([custs, prods, comp, nextNo, units]) => {
      if (Array.isArray(custs)) setCustomers(custs);
      if (Array.isArray(prods)) setProducts(prods);
      if (comp) setCompany(comp);
      if (nextNo?.invoiceNo) setInvoiceNo(nextNo.invoiceNo);
      if (Array.isArray(units)) {
        setTaxUnits(units);
        const defUnit = units.find((u) => u.is_default) || units[0];
        if (defUnit) setTaxUnitId(defUnit.id);
      }

      // Restore unfinished draft automatically
      window.electronAPI?.getInvoiceDraft?.(companyId, { userId: currentUserId }).then((draft) => {
        if (!draft) {
          draftIdRef.current = 'draft_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now().toString(36);
          submissionIdRef.current = 'sub_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now().toString(36);
          revisionRef.current = 1;
          draftLoadedRef.current = true;
          return;
        }

        if (draft.is_corrupt) {
          setDraftCorruptError(draft.error || 'Corrupted draft file detected');
          draftLoadedRef.current = true;
          return;
        }

        const hasSubstantialData = !isInvoicePristineState(
          draft.customer,
          draft.invoice,
          draft.shipping,
          draft.items,
          draft.active_modal
        );

        if (hasSubstantialData) {
          draftIdRef.current = draft.draft_id || ('draft_' + Math.random().toString(36).slice(2, 9));
          submissionIdRef.current = draft.submission_id || ('sub_' + Math.random().toString(36).slice(2, 9));
          revisionRef.current = draft.revision || 1;
          wasRestoredOrSavedRef.current = true;

          if (draft.customer) setCustomer(draft.customer);
          if (draft.invoice) {
            if (draft.invoice.invoice_date) setInvoiceDate(draft.invoice.invoice_date);
            if (draft.invoice.type) setType(draft.invoice.type);
            if (draft.invoice.place_of_supply) setPlaceOfSupply(draft.invoice.place_of_supply);
            if (draft.invoice.supply_type) setSupplyType(draft.invoice.supply_type);
            if (draft.invoice.is_reverse_charge !== undefined) setIsReverseCharge(Boolean(draft.invoice.is_reverse_charge));
            if (draft.invoice.vehicle_no) setVehicleNo(draft.invoice.vehicle_no);
            if (draft.invoice.notes) setNotes(draft.invoice.notes);
            if (draft.invoice.terms) setTerms(draft.invoice.terms);
            if (draft.invoice.tax_unit_id) setTaxUnitId(draft.invoice.tax_unit_id);
          }
          if (draft.shipping) setShipping((prev) => ({ ...prev, ...draft.shipping }));
          if (draft.active_sections?.show_shipping) setShowShipping(true);
          if (Array.isArray(draft.items) && draft.items.length > 0) {
            setItems(draft.items.map((it) => createInvoiceLine(it)));
          }

          // Restore open quick-add modal state if one was left uncommitted
          if (draft.active_modal) {
            setActiveModalState(draft.active_modal);
            if (draft.active_modal.type === 'customer') {
              setCustomerModalInitialName(draft.active_modal.formData?.name || '');
              setCustomerModalRestoredData(draft.active_modal.formData || null);
              setCustomerModalRestoredExpanded(Boolean(draft.active_modal.isExpanded));
              setCustomerModalOpen(true);
            } else if (draft.active_modal.type === 'product') {
              setProductModalLineId(draft.active_modal.lineId || null);
              setProductModalInitial({
                name: draft.active_modal.formData?.name || '',
                quantity: draft.active_modal.formData?.quantity || 1,
                rate: draft.active_modal.formData?.price || 0,
              });
              setProductModalRestoredData(draft.active_modal.formData || null);
              setProductModalRestoredExpanded(Boolean(draft.active_modal.isExpanded));
              setProductModalOpen(true);
            } else if (draft.active_modal.type === 'tax_unit') {
              setTaxUnitModalRestoredData(draft.active_modal.formData || null);
              setTaxUnitModalRestoredExpanded(Boolean(draft.active_modal.isExpanded));
              setTaxUnitModalOpen(true);
            }
          }

          setDraftRestoredNotice('Unfinished draft restored automatically');
          setSaveStatus('saved');
          setTimeout(() => setDraftRestoredNotice(null), 3500);
        } else {
          draftIdRef.current = 'draft_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now().toString(36);
          submissionIdRef.current = 'sub_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now().toString(36);
          revisionRef.current = 1;
        }

        draftLoadedRef.current = true;
      });
    });
  }, [currentUserId, isInvoicePristineState]);

  // Execute atomic write to draft storage
  const executeDraftSave = useCallback(async () => {
    if (!draftLoadedRef.current || submittedRef.current || discardedRef.current) return;
    const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;

    // If completely pristine, do not write
    if (isPristine()) {
      return;
    }

    setSaveStatus('saving');
    isWritingRef.current = true;
    try {
      const nextRev = revisionRef.current + 1;
      const res = await window.electronAPI?.saveInvoiceDraft?.(companyId, {
        draft_id: draftIdRef.current,
        submission_id: submissionIdRef.current,
        revision: nextRev,
        customer,
        invoice: {
          invoice_date: invoiceDate,
          type,
          place_of_supply: placeOfSupply,
          supply_type: supplyType,
          is_reverse_charge: isReverseCharge,
          vehicle_no: vehicleNo,
          notes,
          terms,
          tax_unit_id: taxUnitId,
        },
        shipping,
        items,
        active_sections: { show_shipping: showShipping },
        active_modal: activeModalState,
      }, { userId: currentUserId });

      if (res?.success) {
        revisionRef.current = res.revision || nextRev;
        setSaveStatus('saved');
        isPendingSaveRef.current = false;
        wasRestoredOrSavedRef.current = true;
      } else {
        setSaveStatus('error');
      }
    } catch (err) {
      console.warn('Draft save failed:', err);
      setSaveStatus('error');
    } finally {
      isWritingRef.current = false;
    }
  }, [
    isPristine,
    currentUserId,
    customer,
    invoiceDate,
    type,
    placeOfSupply,
    supplyType,
    isReverseCharge,
    vehicleNo,
    notes,
    terms,
    taxUnitId,
    shipping,
    items,
    showShipping,
    activeModalState,
  ]);

  // Continuous ordered write queue (debounced 300ms) with blank-draft clear
  useEffect(() => {
    if (!draftLoadedRef.current || submittedRef.current || discardedRef.current) return;

    const pristine = isPristine();
    if (pristine) {
      if (wasRestoredOrSavedRef.current) {
        if (writeQueueTimeoutRef.current) clearTimeout(writeQueueTimeoutRef.current);
        const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
        writeQueueTimeoutRef.current = setTimeout(async () => {
          await window.electronAPI?.clearInvoiceDraft?.(companyId, { userId: currentUserId });
          wasRestoredOrSavedRef.current = false;
          isPendingSaveRef.current = false;
          setSaveStatus(null);
        }, 300);
      }
      return;
    }

    isPendingSaveRef.current = true;
    setSaveStatus('saving');
    if (writeQueueTimeoutRef.current) clearTimeout(writeQueueTimeoutRef.current);
    writeQueueTimeoutRef.current = setTimeout(() => {
      executeDraftSave();
    }, 300);

    return () => {
      if (writeQueueTimeoutRef.current) clearTimeout(writeQueueTimeoutRef.current);
    };
  }, [
    executeDraftSave,
    currentUserId,
    isPristine,
    customer,
    invoiceDate,
    type,
    placeOfSupply,
    supplyType,
    isReverseCharge,
    vehicleNo,
    notes,
    terms,
    taxUnitId,
    shipping,
    items,
    showShipping,
    activeModalState,
  ]);

  // Flush pending changes on unmount (e.g. clicking sidebar section like Customers/Ledger)
  useEffect(() => {
    return () => {
      if (isPendingSaveRef.current && draftLoadedRef.current && !submittedRef.current && !discardedRef.current) {
        if (writeQueueTimeoutRef.current) {
          clearTimeout(writeQueueTimeoutRef.current);
          writeQueueTimeoutRef.current = null;
        }
        const data = latestDraftPayloadRef.current;
        const scope = activeScopeRef.current;
        if (data && scope?.companyId && scope?.userId) {
          const nextRev = revisionRef.current + 1;
          window.electronAPI?.saveInvoiceDraft?.(scope.companyId, {
            draft_id: draftIdRef.current,
            submission_id: submissionIdRef.current,
            revision: nextRev,
            customer: data.customer,
            invoice: data.invoice,
            shipping: data.shipping,
            items: data.items,
            active_sections: data.active_sections,
            active_modal: data.active_modal,
          }, { userId: scope.userId });
        }
      }
    };
  }, []);

  // Flush pending changes before pagehide, visibilitychange, and beforeunload
  useEffect(() => {
    const handleFlush = () => {
      if (!draftLoadedRef.current || submittedRef.current || discardedRef.current) return;
      const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
      if (isPristine()) return;

      const nextRev = revisionRef.current + 1;
      window.electronAPI?.saveInvoiceDraft?.(companyId, {
        draft_id: draftIdRef.current,
        submission_id: submissionIdRef.current,
        revision: nextRev,
        customer,
        invoice: {
          invoice_date: invoiceDate,
          type,
          place_of_supply: placeOfSupply,
          supply_type: supplyType,
          is_reverse_charge: isReverseCharge,
          vehicle_no: vehicleNo,
          notes,
          terms,
          tax_unit_id: taxUnitId,
        },
        shipping,
        items,
        active_sections: { show_shipping: showShipping },
        active_modal: activeModalState,
      }, { userId: currentUserId });
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') handleFlush();
    };

    window.addEventListener('beforeunload', handleFlush);
    window.addEventListener('pagehide', handleFlush);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', handleFlush);
      window.removeEventListener('pagehide', handleFlush);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    isPristine,
    currentUserId,
    customer,
    invoiceDate,
    type,
    placeOfSupply,
    supplyType,
    isReverseCharge,
    vehicleNo,
    notes,
    terms,
    taxUnitId,
    shipping,
    items,
    showShipping,
    activeModalState,
  ]);

  // "New Invoice" Button click handler: pristine check & discard modal
  const handleNewInvoiceClick = () => {
    if (isPristine()) {
      resetInvoiceForm();
    } else {
      setShowDiscardConfirm(true);
    }
  };

  const resetInvoiceForm = async () => {
    const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
    discardedRef.current = true;
    if (writeQueueTimeoutRef.current) clearTimeout(writeQueueTimeoutRef.current);
    lineSeqRef.current.clear();
    pendingResolutionsRef.current.clear();

    await window.electronAPI?.clearInvoiceDraft?.(companyId, { userId: currentUserId });
    wasRestoredOrSavedRef.current = false;
    isPendingSaveRef.current = false;

    // Initialize new generation
    draftIdRef.current = 'draft_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now().toString(36);
    submissionIdRef.current = 'sub_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now().toString(36);
    revisionRef.current = 1;

    setCustomer(null);
    setInvoiceDate(new Date().toISOString().slice(0, 10));
    setType('Sales');
    setPlaceOfSupply(company?.state_code ? String(company.state_code).padStart(2, '0') : '');
    setSupplyType('B2B');
    setIsReverseCharge(false);
    setVehicleNo('');
    setShowShipping(false);
    setShipping(emptyShipping);
    setNotes('');
    setTerms('');
    const defUnit = taxUnits.find((u) => u.is_default) || taxUnits[0];
    setTaxUnitId(defUnit ? defUnit.id : null);
    setItems([createInvoiceLine()]);
    setActiveModalState(null);
    setCustomerModalRestoredData(null);
    setCustomerModalRestoredExpanded(false);
    setProductModalRestoredData(null);
    setProductModalRestoredExpanded(false);
    setTaxUnitModalRestoredData(null);
    setTaxUnitModalRestoredExpanded(false);
    setSaveStatus(null);
    setShowDiscardConfirm(false);

    window.electronAPI?.getNextInvoiceNo?.(companyId).then((r) => {
      if (r?.invoiceNo) setInvoiceNo(r.invoiceNo);
    });

    showToast('Started fresh new invoice.', 'info');
    discardedRef.current = false;
  };

  // Quick-Add Creation Handlers
  const handleSaveCustomer = async (custPayload) => {
    const newCust = await window.electronAPI?.createCustomer(custPayload);
    if (newCust && newCust.id) {
      setCustomers((prev) => [...prev, newCust]);
      setCustomer(newCust);
      if (newCust.state_code) {
        setPlaceOfSupply(newCust.state_code);
      }
      showToast(`Party "${newCust.name}" created and selected.`);
      setTimeout(() => {
        customerInputRef.current?.focus();
      }, 50);
      return newCust;
    }
    throw new Error('Failed to create customer');
  };

  const handleSaveProduct = async (prodPayload, targetLineId) => {
    const newProd = await window.electronAPI?.createProduct(prodPayload);
    if (newProd && newProd.id) {
      setProducts((prev) => [...prev, newProd]);
      // Update originating line only
      if (targetLineId) {
        selectProduct(targetLineId, newProd);
      }
      showToast(`Item "${newProd.name}" created.`);
      return newProd;
    }
    throw new Error('Failed to create product');
  };

  const handleSaveTaxUnit = async (unitPayload) => {
    const newUnit = await window.electronAPI?.createTaxUnit(unitPayload);
    if (newUnit && newUnit.id) {
      setTaxUnits((prev) => [...prev, newUnit]);
      setTaxUnitId(newUnit.id);
      showToast(`Tax unit "${newUnit.name}" created and selected.`);
      return newUnit;
    }
    throw new Error('Failed to create tax unit');
  };

  // Tax Resolution
  const resolveLineRate = useCallback(
    async (lineId, hsn, date) => {
      const cleanHsn = String(hsn || '').trim().toUpperCase();
      const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;

      if (!cleanHsn || !date || !window.electronAPI?.resolveTaxRate) {
        lineSeqRef.current.delete(lineId);
        pendingResolutionsRef.current.delete(lineId);

        setItems((prev) => {
          const idx = prev.findIndex((i) => i.id === lineId);
          if (idx === -1) return prev;
          const cur = prev[idx];
          if (cur.manual_override) return prev;

          const prod = products.find((p) => p.id === cur.product_id);
          const next = [...prev];
          if (prod && prod.gst_rate != null) {
            next[idx] = {
              ...cur,
              gst_rate: Number(prod.gst_rate),
              cess: Number(prod.cess || 0),
              tax_rate_id: null,
              rate_source: 'product',
              resolved_effective_from: '',
              lookup_error: null,
              tax_resolving: false,
            };
          } else {
            next[idx] = {
              ...cur,
              tax_rate_id: null,
              rate_source: cur.product_id ? 'product' : 'unresolved',
              resolved_effective_from: '',
              lookup_error: null,
              tax_resolving: false,
            };
          }
          return next;
        });
        return null;
      }

      const currentSeq = (lineSeqRef.current.get(lineId)?.seq || 0) + 1;
      lineSeqRef.current.set(lineId, { seq: currentSeq, hsn: cleanHsn, date, companyId });

      setItems((prev) => {
        const idx = prev.findIndex((i) => i.id === lineId);
        if (idx === -1 || prev[idx].manual_override || prev[idx].tax_resolving) return prev;
        const next = [...prev];
        next[idx] = { ...next[idx], tax_resolving: true, lookup_error: null };
        return next;
      });

      const lookupPromise = (async () => {
        try {
          const res = await window.electronAPI.resolveTaxRate({
            companyId,
            hsnSac: cleanHsn,
            date,
          });
          return { res, error: null };
        } catch (err) {
          return { res: null, error: err.message || 'Lookup failed' };
        }
      })();

      pendingResolutionsRef.current.set(lineId, lookupPromise);

      try {
        const { res, error } = await lookupPromise;
        const activeInfo = lineSeqRef.current.get(lineId);
        if (!activeInfo || activeInfo.seq !== currentSeq) {
          return null; // Stale request dropped
        }

        setItems((prev) => {
          const idx = prev.findIndex((i) => i.id === lineId);
          if (idx === -1) return prev;
          const cur = prev[idx];
          if (cur.manual_override) return prev;
          if (String(cur.hsn_code || '').trim().toUpperCase() !== cleanHsn) return prev;

          const next = [...prev];
          if (error) {
            next[idx] = {
              ...cur,
              tax_resolving: false,
              lookup_error: error,
              tax_rate_id: null,
              rate_source: 'unresolved',
            };
          } else if (res?.rate) {
            next[idx] = {
              ...cur,
              gst_rate: Number(res.rate.rate),
              cess: Number(res.rate.cess || 0),
              tax_rate_id: res.rate.id,
              rate_source: 'master',
              resolved_effective_from: res.rate.effective_from || '',
              lookup_error: null,
              tax_resolving: false,
            };
          } else {
            const prod = products.find((p) => p.id === cur.product_id);
            if (prod && prod.gst_rate != null) {
              next[idx] = {
                ...cur,
                gst_rate: Number(prod.gst_rate),
                cess: Number(prod.cess || 0),
                tax_rate_id: null,
                rate_source: 'product',
                resolved_effective_from: '',
                lookup_error: null,
                tax_resolving: false,
              };
            } else {
              next[idx] = {
                ...cur,
                tax_rate_id: null,
                rate_source: 'unresolved',
                resolved_effective_from: '',
                lookup_error: 'No matching rate for HSN',
                tax_resolving: false,
              };
            }
          }
          return next;
        });
      } finally {
        pendingResolutionsRef.current.delete(lineId);
      }
    },
    [products]
  );

  const handleHsnChange = (lineId, newHsn) => {
    updateItem(lineId, 'hsn_code', newHsn);
    resolveLineRate(lineId, newHsn, invoiceDate);
  };

  const handleGstRateChange = (lineId, newRate) => {
    setItems((prev) =>
      prev.map((i) =>
        i.id === lineId
          ? {
              ...i,
              gst_rate: newRate,
              tax_rate_id: null,
              rate_source: 'manual',
              manual_override: true,
              resolved_effective_from: '',
              lookup_error: null,
              tax_resolving: false,
            }
          : i
      )
    );
  };

  const addItem = () => {
    setItems([...items, createInvoiceLine()]);
  };

  const removeItem = (id) => {
    lineSeqRef.current.delete(id);
    pendingResolutionsRef.current.delete(id);
    if (items.length <= 1) {
      setItems([createInvoiceLine()]);
    } else {
      setItems(items.filter((i) => i.id !== id));
    }
  };

  const updateItem = (id, field, val) => {
    setItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, [field]: val } : i))
    );
  };

  const selectProduct = (lineId, p) => {
    setItems((prev) =>
      prev.map((i) =>
        i.id === lineId
          ? {
              ...i,
              product_id: p.id,
              description: p.name,
              hsn_code: p.hsn_code || '',
              rate: p.price,
              unit: p.unit || i.unit,
              gst_rate: p.gst_rate,
              cess: p.cess || 0,
              rate_source: 'product',
              manual_override: false,
              tax_rate_id: null,
            }
          : i
      )
    );
    if (p.hsn_code) {
      resolveLineRate(lineId, p.hsn_code, invoiceDate);
    }
  };

  const clearProduct = (lineId) => {
    lineSeqRef.current.delete(lineId);
    pendingResolutionsRef.current.delete(lineId);
    setItems((prev) =>
      prev.map((i) =>
        i.id === lineId
          ? {
              ...i,
              product_id: null,
              description: '',
              hsn_code: '',
              rate: 0,
              tax_rate_id: null,
              rate_source: 'product',
              manual_override: false,
              resolved_effective_from: '',
              tax_resolving: false,
            }
          : i
      )
    );
  };

  // Re-resolve all lines when invoiceDate changes
  useEffect(() => {
    if (!invoiceDate) return;
    items.forEach((item) => {
      if (item.hsn_code && !item.manual_override) {
        resolveLineRate(item.id, item.hsn_code, invoiceDate);
      }
    });
  }, [invoiceDate]);

  const calcItem = useCallback(
    (item) => {
      const q = parseFloat(item.quantity) || 0;
      const r = parseFloat(item.rate) || 0;
      const d = parseFloat(item.discount_percent) || 0;
      const g = parseFloat(item.gst_rate) || 0;
      const c = parseFloat(item.cess) || 0;

      const taxable = Math.round((q * r - (q * r * d) / 100) * 100) / 100;
      const isInter =
        placeOfSupply && company?.state_code
          ? String(placeOfSupply).padStart(2, '0') !== String(company.state_code).padStart(2, '0')
          : false;

      let cgst = 0;
      let sgst = 0;
      let igst = 0;
      let cess = Math.round(((taxable * c) / 100) * 100) / 100;

      if (isInter) {
        igst = Math.round(((taxable * g) / 100) * 100) / 100;
      } else {
        cgst = Math.round(((taxable * (g / 2)) / 100) * 100) / 100;
        sgst = Math.round(((taxable * (g / 2)) / 100) * 100) / 100;
      }

      const total = isReverseCharge
        ? taxable
        : Math.round((taxable + cgst + sgst + igst + cess) * 100) / 100;

      return { taxable, cgst, sgst, igst, cess, total, isInter };
    },
    [placeOfSupply, company, isReverseCharge]
  );

  const totals = useMemo(() => {
    let subTotal = 0;
    let discountTotal = 0;
    let cgstTotal = 0;
    let sgstTotal = 0;
    let igstTotal = 0;
    let cessTotal = 0;
    let grandTotal = 0;

    items.forEach((i) => {
      const q = parseFloat(i.quantity) || 0;
      const r = parseFloat(i.rate) || 0;
      const d = parseFloat(i.discount_percent) || 0;
      const t = calcItem(i);

      subTotal += q * r;
      discountTotal += (q * r * d) / 100;
      cgstTotal += t.cgst;
      sgstTotal += t.sgst;
      igstTotal += t.igst;
      cessTotal += t.cess;
      grandTotal += t.total;
    });

    return {
      subTotal: Math.round(subTotal * 100) / 100,
      discountTotal: Math.round(discountTotal * 100) / 100,
      cgstTotal: Math.round(cgstTotal * 100) / 100,
      sgstTotal: Math.round(sgstTotal * 100) / 100,
      igstTotal: Math.round(igstTotal * 100) / 100,
      cessTotal: Math.round(cessTotal * 100) / 100,
      grandTotal: Math.round(grandTotal * 100) / 100,
    };
  }, [items, calcItem]);

  const runPreflight = useCallback(() => {
    const selectedTaxUnit = taxUnits.find((u) => u.id === taxUnitId) || null;
    return validateInvoicePreflight({
      invoice: {
        invoice_no: invoiceNo,
        invoice_date: invoiceDate,
        due_date: shipping.due_date || '',
        supply_type: supplyType,
        vehicle_no: vehicleNo,
        grand_total: totals.grandTotal,
        customer_gstin: customer?.gstin || '',
      },
      customer,
      items: items.map((it) => {
        const t = calcItem(it);
        return {
          ...it,
          taxable_value: t.taxable,
          total: t.total,
        };
      }),
      company,
      taxUnit: selectedTaxUnit,
    });
  }, [invoiceNo, invoiceDate, shipping, supplyType, vehicleNo, totals.grandTotal, customer, items, calcItem, company, taxUnits, taxUnitId]);

  const handleSave = async (skipPreflight = false) => {
    if (pendingResolutionsRef.current.size > 0) {
      showToast('Verifying tax rates for invoice items...', 'info');
      await Promise.all(Array.from(pendingResolutionsRef.current.values()));
    }

    if (!skipPreflight) {
      const pf = runPreflight();
      if (!pf.isValid || pf.warnings.length > 0) {
        setPreflightResult(pf);
        setShowPreflightModal(true);
        return;
      }
    }

    if (!customer) {
      showToast('Please select a customer');
      return;
    }
    if (items.some((i) => !(i.description || '').trim())) {
      showToast('Please fill item descriptions');
      return;
    }

    const data = {
      submission_id: submissionIdRef.current,
      invoice_no: invoiceNo,
      invoice_date: invoiceDate,
      customer_id: customer.id,
      company_id: parseInt(localStorage.getItem('activeCompanyId')) || 1,
      type,
      place_of_supply: placeOfSupply,
      supply_type: supplyType,
      is_reverse_charge: isReverseCharge,
      vehicle_no: vehicleNo,
      tax_unit_id: taxUnitId || 0,
      bill_to_address: customer
        ? `${customer.name}, ${customer.address || ''}, ${customer.city || ''} - ${customer.pincode || ''}`
        : '',
      ship_to_address:
        shipToOption === 'billTo'
          ? customer
            ? `${customer.name}, ${customer.address || ''}, ${customer.city || ''} - ${customer.pincode || ''}`
            : ''
          : shipToOption === 'seller'
            ? company
              ? `${company.name}, ${company.address || ''}, ${company.city || ''} - ${company.pincode || ''}`
              : ''
            : shipToAddress,
      ...shipping,
      notes,
      terms,
      items: items.map((item) => {
        const t = calcItem(item);
        const qty = parseFloat(item.quantity) || 1;
        const rate = parseFloat(item.rate) || 0;
        const discPct = parseFloat(item.discount_percent) || 0;
        const gstRate = parseFloat(item.gst_rate) || 0;
        return {
          product_id: item.product_id,
          description: item.description,
          hsn_code: item.hsn_code,
          quantity: qty || 1,
          unit: item.unit,
          rate,
          discount_percent: discPct,
          taxable_value: t.taxable,
          gst_rate: gstRate,
          tax_rate_id: item.tax_rate_id || null,
          rate_source: item.rate_source,
          manual_override: item.manual_override,
          cgst: t.cgst,
          sgst: t.sgst,
          igst: t.igst,
          cess: t.cess,
          total: t.total,
        };
      }),
    };

    try {
      const result = await window.electronAPI?.createInvoice(data);
      if (result?.id) {
        submittedRef.current = true;
        if (writeQueueTimeoutRef.current) clearTimeout(writeQueueTimeoutRef.current);
        const cid = parseInt(localStorage.getItem('activeCompanyId')) || 1;
        await window.electronAPI?.clearInvoiceDraft(cid, { userId: currentUserId });
        navigate(`/invoices/${result.id}`);
      }
    } catch (err) {
      showToast('Error saving invoice: ' + err.message);
    }
  };

  const runManualPreflight = () => {
    const pf = runPreflight();
    setPreflightResult(pf);
    setShowPreflightModal(true);
  };

  return (
    <div className="page">
      <PageHeader
        icon={FilePlus}
        title={type === 'Sales' ? 'New Sales Invoice' : 'New Purchase Bill'}
        subtitle="Enter the buyer, line items and tax details. Rates resolve automatically from dated classifications."
        meta={
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {draftRestoredNotice && (
              <span
                style={{
                  fontSize: 12,
                  padding: '2px 8px',
                  borderRadius: 12,
                  background: 'var(--accent-faint, #fef3c7)',
                  color: 'var(--accent-dark, #92400e)',
                  fontWeight: 500,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <Check size={12} /> {draftRestoredNotice}
              </span>
            )}
            {saveStatus === 'saving' && (
              <span style={{ fontSize: 12, color: 'var(--stone)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <Loader2 size={12} className="spin" /> Saving…
              </span>
            )}
            {saveStatus === 'saved' && (
              <span style={{ fontSize: 12, color: '#059669', display: 'flex', alignItems: 'center', gap: 4 }}>
                <Check size={12} /> Saved locally
              </span>
            )}
            {saveStatus === 'error' && (
              <span style={{ fontSize: 12, color: '#dc2626', display: 'flex', alignItems: 'center', gap: 4 }}>
                <AlertCircle size={12} /> Couldn’t save —{' '}
                <button
                  type="button"
                  style={{ background: 'none', border: 'none', color: 'var(--accent)', textDecoration: 'underline', cursor: 'pointer', padding: 0 }}
                  onClick={executeDraftSave}
                >
                  Retry
                </button>
              </span>
            )}
          </div>
        }
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleNewInvoiceClick}
              title="Start a fresh invoice"
            >
              <FilePlus size={14} /> New Invoice
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => navigate('/invoices')}
            >
              <ArrowLeft size={16} /> Back
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={runManualPreflight}
              title="Verify invoice fields before saving"
            >
              Preflight Check
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => handleSave(false)}>
              <Save size={14} /> Save Invoice
            </button>
          </div>
        }
      />

      {draftCorruptError && (
        <div
          className="card card-pad"
          style={{
            padding: '12px 18px',
            marginBottom: 16,
            background: '#fee2e2',
            borderColor: '#f87171',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div>
            <span style={{ fontWeight: 600, color: '#991b1b' }}>Unreadable draft file detected:</span>{' '}
            <span style={{ fontSize: 13, color: '#b91c1c' }}>
              {draftCorruptError}. The draft file has been preserved on disk and not overwritten.
            </span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={async () => {
              const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
              await window.electronAPI?.clearInvoiceDraft(companyId);
              setDraftCorruptError(null);
            }}
          >
            Clear Corrupt Draft
          </button>
        </div>
      )}

      <FolioStrip
        items={[
          {
            label: 'Line items',
            value: items.length,
            meta: type === 'Purchase' ? 'Purchase bill' : 'Sales invoice',
            icon: ListOrdered,
          },
          {
            label: 'Taxable value',
            value: `₹${formatNum(totals.subTotal - totals.discountTotal)}`,
            meta:
              totals.discountTotal > 0
                ? `After ₹${formatNum(totals.discountTotal)} discount`
                : 'Before tax',
            icon: Receipt,
          },
          {
            label: 'Tax',
            value: `₹${formatNum(totals.cgstTotal + totals.sgstTotal + totals.igstTotal + totals.cessTotal)}`,
            meta: totals.igstTotal > 0 ? 'IGST · inter-state' : 'CGST + SGST · intra-state',
            icon: Landmark,
          },
          {
            label: 'Grand total',
            value: `₹${formatNum(totals.grandTotal)}`,
            meta: 'Derived live as you type',
            icon: IndianRupee,
            accent: true,
          },
        ]}
      />

      {/* Invoice Details Card */}
      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
            gap: 12,
          }}
        >
          <div className="field">
            <label>Type</label>
            <select className="select" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="Sales">Sales</option>
              <option value="Purchase">Purchase</option>
            </select>
          </div>
          <div className="field">
            <label>Invoice Number</label>
            <input
              className="input mono"
              value={invoiceNo}
              onChange={(e) => setInvoiceNo(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Invoice Date</label>
            <input
              className="input mono"
              type="date"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
            />
          </div>

          {/* Customer Selection & Quick-Add */}
          <div className="field" style={{ gridColumn: 'span 2' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <label style={{ margin: 0 }}>
                {type === 'Sales' ? 'Bill To (Buyer)' : 'Bill To (Supplier/Vendor)'}
              </label>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ fontSize: 11, padding: '2px 8px', display: 'flex', alignItems: 'center', gap: 4 }}
                onClick={() => {
                  setCustomerModalInitialName('');
                  setCustomerModalOpen(true);
                  setActiveModalState({ type: 'customer', formData: { name: '' }, isExpanded: false });
                }}
              >
                <Plus size={12} /> Add customer
              </button>
            </div>
            <CustomerSearchSelect
              searchInputRef={customerInputRef}
              customers={customers}
              value={customer}
              onSelect={(c) => {
                setCustomer(c);
                if (c?.state_code) setPlaceOfSupply(c.state_code);
              }}
              onAddNew={(searchQuery) => {
                setCustomerModalInitialName(searchQuery);
                setCustomerModalOpen(true);
                setActiveModalState({ type: 'customer', formData: { name: searchQuery }, isExpanded: false });
              }}
            />
          </div>

          <div className="field">
            <label>Place of Supply</label>
            <select
              className="select"
              value={placeOfSupply}
              onChange={(e) => setPlaceOfSupply(e.target.value)}
            >
              <option value="">Select state...</option>
              {states.map((s) => (
                <option key={s.code} value={s.code}>
                  {String(s.code).padStart(2, '0')} — {s.name}
                </option>
              ))}
            </select>
          </div>

          {/* Tax Unit Selection & Quick Add */}
          <div className="field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <label style={{ margin: 0 }}>Branch / Tax Unit</label>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ fontSize: 11, padding: '1px 6px', color: 'var(--accent)' }}
                onClick={() => {
                  setTaxUnitModalOpen(true);
                  setActiveModalState({ type: 'tax_unit', formData: {}, isExpanded: false });
                }}
              >
                + Add unit
              </button>
            </div>
            <select
              className="select"
              value={taxUnitId || ''}
              onChange={(e) => setTaxUnitId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">Primary Unit</option>
              {taxUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} {u.gstin ? `(${u.gstin})` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Invoice Items Table Card */}
      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 12,
          }}
        >
          <h2 className="card-title">Invoice Items</h2>
          <button className="btn btn-ghost btn-sm" onClick={addItem}>
            <Plus size={14} /> Add Item
          </button>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ minWidth: 950 }}>
            <thead>
              <tr>
                <th style={{ minWidth: 30 }}>#</th>
                <th style={{ minWidth: 200 }}>Description</th>
                <th style={{ minWidth: 80 }}>HSN/SAC</th>
                <th style={{ minWidth: 60 }}>Qty</th>
                <th style={{ minWidth: 55 }}>Unit</th>
                <th style={{ minWidth: 70 }}>Rate</th>
                <th style={{ minWidth: 55 }}>Disc%</th>
                <th style={{ minWidth: 75, textAlign: 'right' }}>Taxable</th>
                <th style={{ minWidth: 70 }}>GST Rate</th>
                <th style={{ minWidth: 70, textAlign: 'right' }}>CGST</th>
                <th style={{ minWidth: 80, textAlign: 'right' }}>SGST/IGST</th>
                <th style={{ minWidth: 75, textAlign: 'right' }}>Total</th>
                <th style={{ minWidth: 30 }}></th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, idx) => {
                const t = calcItem(item);
                return (
                  <tr key={item.id}>
                    <td>{idx + 1}</td>
                    <td>
                      <ProductSearch
                        products={products}
                        value={item.product_id ? item.description : ''}
                        onSelect={(p) => selectProduct(item.id, p)}
                        onClear={() => clearProduct(item.id)}
                        onChange={(v) => {
                          if (!item.product_id) updateItem(item.id, 'description', v);
                        }}
                        onAddNew={(searchQuery) => {
                          setProductModalLineId(item.id);
                          setProductModalInitial({
                            name: searchQuery || item.description || '',
                            quantity: item.quantity || 1,
                            rate: item.rate || 0,
                          });
                          setProductModalOpen(true);
                          setActiveModalState({
                            type: 'product',
                            lineId: item.id,
                            formData: { name: searchQuery || item.description || '', price: item.rate || 0 },
                            isExpanded: false,
                          });
                        }}
                      />
                    </td>
                    <td>
                      <input
                        className="input mono"
                        style={{ fontSize: 12, padding: '5px 6px', width: 75 }}
                        placeholder="HSN/SAC"
                        value={item.hsn_code}
                        onChange={(e) => handleHsnChange(item.id, e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        className="input mono"
                        type="number"
                        style={{ fontSize: 12, padding: '5px 6px', width: 60 }}
                        value={item.quantity}
                        min={0}
                        step={0.01}
                        onChange={(e) => updateItem(item.id, 'quantity', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        style={{ fontSize: 12, padding: '5px 6px', width: 50 }}
                        value={item.unit}
                        onChange={(e) => updateItem(item.id, 'unit', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        className="input mono"
                        type="number"
                        style={{ fontSize: 12, padding: '5px 6px', width: 70 }}
                        value={item.rate}
                        min={0}
                        step={0.01}
                        onChange={(e) => updateItem(item.id, 'rate', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        className="input mono"
                        type="number"
                        style={{ fontSize: 12, padding: '5px 6px', width: 55 }}
                        value={item.discount_percent}
                        min={0}
                        step={0.01}
                        onChange={(e) => updateItem(item.id, 'discount_percent', e.target.value)}
                      />
                    </td>
                    <td
                      style={{
                        textAlign: 'right',
                        fontSize: 12,
                        fontWeight: 500,
                        whiteSpace: 'nowrap',
                      }}
                      className="mono"
                    >
                      {formatNum(t.taxable)}
                    </td>
                    <td>
                      <input
                        className="input mono"
                        type="number"
                        style={{ fontSize: 12, padding: '5px 6px', width: 65 }}
                        value={item.gst_rate}
                        min={0}
                        step={0.1}
                        onChange={(e) => handleGstRateChange(item.id, e.target.value)}
                      />
                      <div style={{ marginTop: 3, display: 'flex', gap: 4, alignItems: 'center' }}>
                        {item.tax_resolving && (
                          <span
                            className="badge badge-neutral"
                            style={{ fontSize: 9, padding: '1px 4px', whiteSpace: 'nowrap' }}
                            title="Resolving applicable tax rate..."
                          >
                            ...
                          </span>
                        )}
                        {item.rate_source === 'master' && (
                          <span
                            className="badge badge-success"
                            style={{ fontSize: 9, padding: '1px 4px', whiteSpace: 'nowrap' }}
                            title={`Resolved from GST Rate Master (Effective ${item.resolved_effective_from})`}
                          >
                            Master
                          </span>
                        )}
                        {item.rate_source === 'product' && (
                          <span
                            className="badge badge-neutral"
                            style={{ fontSize: 9, padding: '1px 4px', whiteSpace: 'nowrap' }}
                            title="Using product catalog default rate"
                          >
                            Product
                          </span>
                        )}
                        {item.rate_source === 'manual' && (
                          <span
                            className="badge badge-warning"
                            style={{ fontSize: 9, padding: '1px 4px', whiteSpace: 'nowrap' }}
                            title="Manually entered rate (overridden)"
                          >
                            Manual
                          </span>
                        )}
                        {item.rate_source === 'unresolved' && (
                          <span
                            className="badge badge-warning"
                            style={{ fontSize: 9, padding: '1px 4px', whiteSpace: 'nowrap', background: '#fef3c7', color: '#92400e' }}
                            title={item.lookup_error || 'No matching master rate found'}
                          >
                            Needs Rate
                          </span>
                        )}
                      </div>
                    </td>
                    <td
                      style={{ textAlign: 'right', fontSize: 12, whiteSpace: 'nowrap' }}
                      className="mono"
                    >
                      {formatNum(t.cgst)}
                    </td>
                    <td
                      style={{ textAlign: 'right', fontSize: 12, whiteSpace: 'nowrap' }}
                      className="mono"
                    >
                      {t.igst > 0 ? `IGST: ${formatNum(t.igst)}` : `SGST: ${formatNum(t.sgst)}`}
                    </td>
                    <td
                      style={{
                        textAlign: 'right',
                        fontSize: 12,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                      }}
                      className="mono"
                    >
                      {formatNum(t.total)}
                    </td>
                    <td>
                      <button
                        style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}
                        onClick={() => removeItem(item.id)}
                      >
                        <Trash2 size={14} color="var(--danger)" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Shipping Details Collapsible */}
      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            cursor: 'pointer',
            marginBottom: showShipping ? 12 : 0,
          }}
          onClick={() => setShowShipping(!showShipping)}
        >
          <Truck size={16} color="var(--stone)" />
          <span className="card-title">Shipping Details</span>
          {showShipping ? (
            <ChevronUp size={16} color="var(--stone)" />
          ) : (
            <ChevronDown size={16} color="var(--stone)" />
          )}
        </div>
        {showShipping && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: 12,
              marginTop: 12,
            }}
          >
            <div className="field">
              <label>Delivery Note Ref</label>
              <input
                className="input"
                value={shipping.delivery_note_ref}
                onChange={(e) =>
                  setShipping({ ...shipping, delivery_note_ref: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label>Buyer's Order No</label>
              <input
                className="input"
                value={shipping.buyers_order_no}
                onChange={(e) =>
                  setShipping({ ...shipping, buyers_order_no: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label>Dispatch Doc No</label>
              <input
                className="input"
                value={shipping.dispatch_doc_no}
                onChange={(e) =>
                  setShipping({ ...shipping, dispatch_doc_no: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label>Dispatched Through</label>
              <input
                className="input"
                value={shipping.dispatched_through}
                onChange={(e) =>
                  setShipping({ ...shipping, dispatched_through: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label>Bill of Lading / LR-RR No</label>
              <input
                className="input"
                value={shipping.bill_of_lading_no}
                onChange={(e) =>
                  setShipping({ ...shipping, bill_of_lading_no: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label>Terms of Delivery</label>
              <input
                className="input"
                value={shipping.terms_of_delivery}
                onChange={(e) =>
                  setShipping({ ...shipping, terms_of_delivery: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label>Mode / Terms of Payment</label>
              <input
                className="input"
                value={shipping.mode_terms_of_payment}
                onChange={(e) =>
                  setShipping({ ...shipping, mode_terms_of_payment: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label>Other References</label>
              <input
                className="input"
                value={shipping.other_references}
                onChange={(e) =>
                  setShipping({ ...shipping, other_references: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label>Destination</label>
              <input
                className="input"
                value={shipping.destination}
                onChange={(e) => setShipping({ ...shipping, destination: e.target.value })}
              />
            </div>
          </div>
        )}
      </div>

      {/* Additional Notes & Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: '7fr 5fr', gap: 16 }}>
        <div className="card card-pad">
          <h2 className="card-title" style={{ marginBottom: 12 }}>
            Additional
          </h2>
          <div className="field">
            <label>Notes</label>
            <textarea
              className="textarea"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Terms & Conditions</label>
            <textarea
              className="textarea"
              rows={3}
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
            />
          </div>
        </div>
        <div className="card card-pad">
          <h2 className="card-title" style={{ marginBottom: 12 }}>
            Invoice Summary
          </h2>
          {[
            ['Sub Total', formatNum(totals.subTotal)],
            ...(totals.discountTotal > 0
              ? [['Discount', `(${formatNum(totals.discountTotal)})`]]
              : []),
            ['Taxable Value', formatNum(totals.subTotal - totals.discountTotal)],
            ...(totals.cgstTotal > 0 ? [['CGST', formatNum(totals.cgstTotal)]] : []),
            ...(totals.sgstTotal > 0 ? [['SGST', formatNum(totals.sgstTotal)]] : []),
            ...(totals.igstTotal > 0 ? [['IGST', formatNum(totals.igstTotal)]] : []),
            ...(totals.cessTotal > 0 ? [['Cess', formatNum(totals.cessTotal)]] : []),
          ].map(([label, value]) => (
            <div
              key={label}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                padding: '6px 0',
                fontSize: 13,
              }}
            >
              <span style={{ color: 'var(--stone)' }}>{label}</span>
              <span className="mono">{value}</span>
            </div>
          ))}
          <hr
            style={{
              border: 'none',
              borderTop: '1px solid var(--line)',
              margin: '8px 0',
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0' }}>
            <span className="card-title">Grand Total:</span>
            <span
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: 15,
                fontWeight: 700,
                color: 'var(--accent-dark)',
              }}
            >
              ₹ {formatNum(totals.grandTotal)}
            </span>
          </div>
        </div>
      </div>

      {/* Preflight Modal */}
      <InvoicePreflightModal
        isOpen={showPreflightModal}
        preflightResult={preflightResult}
        onClose={() => setShowPreflightModal(false)}
        onProceed={() => {
          setShowPreflightModal(false);
          handleSave(true);
        }}
      />

      {/* Quick-Add Modals */}
      <CustomerQuickAddModal
        isOpen={customerModalOpen}
        initialName={customerModalInitialName}
        restoredFormData={customerModalRestoredData}
        restoredExpanded={customerModalRestoredExpanded}
        existingCustomers={customers}
        onSave={handleSaveCustomer}
        onSelectExisting={(c) => {
          setCustomer(c);
          if (c?.state_code) setPlaceOfSupply(c.state_code);
          setActiveModalState(null);
          setCustomerModalRestoredData(null);
          setCustomerModalRestoredExpanded(false);
        }}
        onClose={() => {
          setCustomerModalOpen(false);
          setActiveModalState(null);
          setCustomerModalRestoredData(null);
          setCustomerModalRestoredExpanded(false);
        }}
        onFormStateChange={(st) => {
          setActiveModalState(st ? { type: 'customer', ...st } : null);
        }}
      />

      <ProductQuickAddModal
        isOpen={productModalOpen}
        lineId={productModalLineId}
        initialName={productModalInitial.name}
        initialQuantity={productModalInitial.quantity}
        initialRate={productModalInitial.rate}
        restoredFormData={productModalRestoredData}
        restoredExpanded={productModalRestoredExpanded}
        existingProducts={products}
        onSave={handleSaveProduct}
        onSelectExisting={(p, lineId) => {
          if (lineId) selectProduct(lineId, p);
          setActiveModalState(null);
          setProductModalRestoredData(null);
          setProductModalRestoredExpanded(false);
        }}
        onClose={() => {
          setProductModalOpen(false);
          setActiveModalState(null);
          setProductModalRestoredData(null);
          setProductModalRestoredExpanded(false);
        }}
        onFormStateChange={(st) => {
          setActiveModalState(st ? { type: 'product', ...st } : null);
        }}
      />

      <TaxUnitQuickAddModal
        isOpen={taxUnitModalOpen}
        companyId={parseInt(localStorage.getItem('activeCompanyId')) || 1}
        restoredFormData={taxUnitModalRestoredData}
        restoredExpanded={taxUnitModalRestoredExpanded}
        existingUnits={taxUnits}
        onSave={handleSaveTaxUnit}
        onSelectExisting={(u) => {
          setTaxUnitId(u.id);
          setActiveModalState(null);
          setTaxUnitModalRestoredData(null);
          setTaxUnitModalRestoredExpanded(false);
        }}
        onClose={() => {
          setTaxUnitModalOpen(false);
          setActiveModalState(null);
          setTaxUnitModalRestoredData(null);
          setTaxUnitModalRestoredExpanded(false);
        }}
        onFormStateChange={(st) => {
          setActiveModalState(st ? { type: 'tax_unit', ...st } : null);
        }}
      />

      {/* Discard / Start New Invoice Confirmation Modal */}
      <DiscardDraftConfirmModal
        isOpen={showDiscardConfirm}
        onClose={() => setShowDiscardConfirm(false)}
        onConfirm={resetInvoiceForm}
      />

      <Toast
        message={toast?.message}
        type={toast?.type === 'error' ? 'error' : 'success'}
      />
    </div>
  );
}
