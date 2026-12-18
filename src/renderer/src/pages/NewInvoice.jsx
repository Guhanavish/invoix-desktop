import { getCurrentDraftUserId } from '../lib/draftUser';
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
import InvoiceLookup from '../components/InvoiceLookup';
import FolioStrip from '../components/FolioStrip';
import Toast from '../components/Toast';
import InvoicePreflightModal from '../components/InvoicePreflightModal';
import CustomerQuickAddModal from '../components/CustomerQuickAddModal';
import ProductQuickAddModal from '../components/ProductQuickAddModal';
import TaxUnitQuickAddModal from '../components/TaxUnitQuickAddModal';
import { validateInvoicePreflight, isInterStateSupply, normalizeLineQuantity } from '../lib/invoicePreflight';
import { todayLocal } from '../lib/date';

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
    item_notes: initial.item_notes || '',
    pack_count: initial.pack_count || '',
    pack_type: initial.pack_type || '',
    net_weight: initial.net_weight !== undefined ? initial.net_weight : '',
    net_weight_unit: initial.net_weight_unit || '',
    hsn_code: initial.hsn_code || '',
    mrp_marginal: initial.mrp_marginal || '',
    quantity: initial.quantity !== undefined ? initial.quantity : 1,
    unit: initial.unit || 'Nos',
    rate: initial.rate !== undefined ? initial.rate : 0,
    rate_per_unit: initial.rate_per_unit || '',
    discount_percent: initial.discount_percent !== undefined ? initial.discount_percent : 0,
    gst_rate: initial.gst_rate !== undefined ? initial.gst_rate : 18,
    cess: initial.cess !== undefined ? initial.cess : 0,
    tax_rate_id: initial.tax_rate_id || null,
    rate_source: initial.rate_source || 'product',
    manual_override: Boolean(initial.manual_override),
    free_sample: Boolean(initial.free_sample),
    resolved_effective_from: initial.resolved_effective_from || '',
    tax_resolving: false,
    lookup_error: null,
    _showExtra: Boolean(initial.item_notes || initial.pack_count || initial.pack_type || initial.net_weight || initial.rate_per_unit || initial.mrp_marginal),
    ...initial,
  };
}

function formatNum(val) {
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(val || 0);
}

// Address snapshots are role-based, not fixed to sales. On a purchase bill the
// supplier (the "customer" master row) is the bill-from party and the company /
// tax unit is the bill-to party. Keeping these pure helpers here means the saved
// snapshot always matches what the PDF builder would have derived as a fallback.
function partyAddressSnapshot(party) {
  if (!party) return '';
  return [
    party.name,
    party.address,
    [party.district, party.city, party.pincode].filter(Boolean).join(', '),
    party.state ? `State: ${party.state}${party.state_code ? ` (${party.state_code})` : ''}` : '',
    `GSTIN: ${party.gstin || 'URP'}`,
  ].filter(Boolean).join('\n');
}

function issuerAddressSnapshot(company, taxUnit) {
  if (!company) return '';
  const stateCode = taxUnit?.state_code || company.state_code;
  return [
    company.name,
    taxUnit?.address || company.address,
    [company.locality, company.district].filter(Boolean).join(', '),
    [company.city, company.pincode].filter(Boolean).join(' - '),
    company.state ? `State: ${company.state}${stateCode ? ` (${stateCode})` : ''}` : '',
    taxUnit?.gstin ? `GSTIN: ${taxUnit.gstin}` : (company.gstin ? `GSTIN: ${company.gstin}` : ''),
    [company.phone, company.alt_phone].filter(Boolean).length
      ? `Tel: ${[company.phone, company.alt_phone].filter(Boolean).join(', ')}`
      : '',
  ].filter(Boolean).join('\n');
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
            background: 'var(--danger-soft)',
            color: 'var(--danger)',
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
  due_date: '',
  delivery_note_ref: '',
  delivery_note_date: '',
  supplier_ref: '',
  supplier_ref_date: '',
  buyers_order_no: '',
  buyers_order_date: '',
  dispatch_doc_no: '',
  dispatched_through: '',
  bill_of_lading_no: '',
  bill_of_lading_date: '',
  terms_of_delivery: '',
  mode_terms_of_payment: '',
  other_references: '',
  destination: '',
  dispatch_from_name: '',
  dispatch_from_gstin: '',
  ship_to_name: '',
  ship_to_gstin: '',
};

const emptyStatutory = {
  irn: '',
  ack_no: '',
  ack_date: '',
  signed_qr: '',
  include_eway_annexure: false,
  eway_bill_no: '',
  eway_bill_date: '',
  valid_from: '',
  valid_to: '',
  generated_by: '',
  transport_mode: '',
  distance: '',
  distance_unit: 'KM',
  eway_supply_type: '',
  sub_supply_type: '',
  transaction_type: '',
  transporter_name: '',
  transporter_id: '',
  transport_doc_no: '',
  transport_doc_date: '',
  from_place: '',
  cewb_no: '',
  eway_qr: '',
  other_charges_label: '',
  other_charges: '',
  round_off: '',
  e_and_oe: null,
  seller_bank_holder: '',
  seller_bank_name: '',
  seller_bank_account: '',
  seller_bank_branch: '',
  seller_bank_ifsc: '',
  declaration_text: '',
  authorised_signatory: '',
  signatory_designation: '',
  jurisdiction_text: '',
  computer_generated_note: '',
};

export default function NewInvoice() {
  const navigate = useNavigate();
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [taxUnits, setTaxUnits] = useState([]);
  const [company, setCompany] = useState(null);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(todayLocal());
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
  const [showStatutory, setShowStatutory] = useState(false);
  const [statutory, setStatutory] = useState(emptyStatutory);
  const [sameAsBillFrom, setSameAsBillFrom] = useState(true);
  const [dispatchFromAddress, setDispatchFromAddress] = useState('');
  const [sameAsBillTo, setSameAsBillTo] = useState(true);
  const [shipToOption, setShipToOption] = useState('billTo');
  const [shipToAddress, setShipToAddress] = useState('');
  const [godowns, setGodowns] = useState([]);
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('');
  const [toast, setToast] = useState(null);

  // Persistence, Status & Lifecycle State
  const [saveStatus, setSaveStatus] = useState(null); // 'saving' | 'saved' | 'error' | null
  const [draftRestoredNotice, setDraftRestoredNotice] = useState(null);
  const [draftCorruptError, setDraftCorruptError] = useState(null);
  const [draftCorruptPath, setDraftCorruptPath] = useState('');
  const [draftLoadError, setDraftLoadError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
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

  const currentUserId = getCurrentDraftUserId();

  // Focus and resolution refs
  const lineSeqRef = useRef(new Map());
  const pendingResolutionsRef = useRef(new Map());
  const draftLoadedRef = useRef(false);
  const submittedRef = useRef(false);
  const discardedRef = useRef(false);
  const isPendingSaveRef = useRef(false);
  const isSubmittingRef = useRef(false);
  const wasRestoredOrSavedRef = useRef(false);
  const activeScopeRef = useRef({ userId: currentUserId, companyId: 1 });
  const latestDraftPayloadRef = useRef(null);

  const draftIdRef = useRef('');
  const submissionIdRef = useRef('');
  const revisionRef = useRef(1);
  const latestReservedRevisionRef = useRef(1);
  const writeQueueTimeoutRef = useRef(null);
  const draftWriteQueueRef = useRef({ pending: null, drainPromise: null });
  const customerInputRef = useRef(null);
  const toastTimerRef = useRef(null);
  // Latest line items mirrored synchronously so async flows (tax lookup then
  // save) never read a stale render closure.
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const commitItems = useCallback((updater) => {
    const prev = itemsRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    itemsRef.current = next;
    setItems(next);
    return next;
  }, []);

  const showToast = (message, type = 'error') => {
    setToast({ message, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  };

  latestDraftPayloadRef.current = {
    customer,
    invoice: {
      invoice_no: invoiceNo,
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
    shipping: {
      ...shipping,
      same_as_bill_from: sameAsBillFrom,
      dispatch_from_address: sameAsBillFrom ? '' : dispatchFromAddress,
      same_as_bill_to: sameAsBillTo,
      ship_to_address: sameAsBillTo ? '' : shipToAddress,
    },
    statutory,
    same_as_bill_from: sameAsBillFrom,
    dispatch_from_address: sameAsBillFrom ? '' : dispatchFromAddress,
    same_as_bill_to: sameAsBillTo,
    ship_to_address: sameAsBillTo ? '' : shipToAddress,
    items,
    active_sections: { show_shipping: showShipping, show_statutory: showStatutory },
    active_modal: activeModalState,
    company_id: parseInt(localStorage.getItem('activeCompanyId')) || 1,
    user_id: currentUserId,
  };

  // Pure function checking if an invoice form has not been modified from fresh defaults
  const isInvoicePristineState = useCallback((c, inv, ship, its, modal, stat) => {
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
      const todayStr = todayLocal();
      if (inv.invoice_date && inv.invoice_date !== todayStr) return false;
      if (inv.type && inv.type !== 'Sales') return false;
      if (inv.supply_type && inv.supply_type !== 'B2B') return false;
      const defaultPos = company?.state_code ? String(company.state_code).padStart(2, '0') : '';
      if (inv.place_of_supply && defaultPos && inv.place_of_supply !== defaultPos) return false;
      if (inv.is_reverse_charge) return false;
    }
    if (ship) {
      for (const k of ['due_date', 'delivery_note_ref', 'delivery_note_date', 'supplier_ref', 'supplier_ref_date', 'buyers_order_no', 'buyers_order_date', 'dispatch_doc_no', 'dispatched_through', 'destination', 'bill_of_lading_no', 'bill_of_lading_date', 'terms_of_delivery', 'mode_terms_of_payment', 'other_references', 'motor_vehicle_no', 'vehicle_no', 'address', 'dispatch_from_address', 'dispatch_from_name', 'dispatch_from_gstin', 'ship_to_address', 'ship_to_name', 'ship_to_gstin']) {
        if ((ship[k] || '').trim()) return false;
      }
      if (ship.same_as_bill_from === false) return false;
      if (ship.same_as_bill_to === false) return false;
    }
    if (stat) {
      if (stat.include_eway_annexure) return false;
      if (stat.e_and_oe !== null && stat.e_and_oe !== undefined) return false;
      for (const [k, v] of Object.entries(stat)) {
        if (k === 'include_eway_annexure' || k === 'e_and_oe' || k === 'distance_unit') continue;
        if (String(v ?? '').trim() !== '') return false;
      }
    }
    if (!Array.isArray(its) || its.length !== 1) return false;
    const it = its[0];
    if (it.product_id) return false;
    if ((it.description || '').trim()) return false;
    if ((it.item_notes || '').trim()) return false;
    if ((it.pack_count || '').trim()) return false;
    if ((it.pack_type || '').trim()) return false;
    if (Number(it.net_weight || 0) > 0) return false;
    if ((it.net_weight_unit || '').trim()) return false;
    if ((it.rate_per_unit || '').trim()) return false;
    if ((it.mrp_marginal || '').trim()) return false;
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
      {
        ...shipping,
        same_as_bill_from: sameAsBillFrom,
        dispatch_from_address: sameAsBillFrom ? '' : dispatchFromAddress,
        same_as_bill_to: sameAsBillTo,
        ship_to_address: sameAsBillTo ? '' : shipToAddress,
      },
      items,
      activeModalState,
      statutory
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
    statutory,
    sameAsBillFrom,
    dispatchFromAddress,
    sameAsBillTo,
    shipToAddress,
    items,
    activeModalState,
  ]);

  const initFreshDraftIdentity = useCallback(() => {
    draftIdRef.current = 'draft_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now().toString(36);
    submissionIdRef.current = 'sub_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now().toString(36);
    revisionRef.current = 1;
  }, []);

  // Applies a restored draft envelope onto the form. Shared by the automatic
  // restore and by the manual retry after a failed draft read.
  const restoreDraftIntoForm = useCallback((draft) => {
    const hasSubstantialData = !isInvoicePristineState(
      draft.customer,
      draft.invoice,
      draft.shipping,
      draft.items,
      draft.active_modal,
      draft.statutory
    );

    if (!hasSubstantialData) {
      initFreshDraftIdentity();
      return false;
    }

    draftIdRef.current = draft.draft_id || ('draft_' + Math.random().toString(36).slice(2, 9));
    submissionIdRef.current = draft.submission_id || ('sub_' + Math.random().toString(36).slice(2, 9));
    revisionRef.current = draft.revision || 1;
    wasRestoredOrSavedRef.current = true;

    if (draft.customer) setCustomer(draft.customer);
    if (draft.invoice) {
      if (draft.invoice.invoice_no) setInvoiceNo(draft.invoice.invoice_no);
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
    setShipping({ ...emptyShipping, due_date: draft.invoice?.due_date || '', ...draft.shipping });
    if (draft.statutory) setStatutory({ ...emptyStatutory, ...draft.statutory });
    const shipDraft = draft.shipping || {};
    if (draft.same_as_bill_from !== undefined) {
      setSameAsBillFrom(Boolean(draft.same_as_bill_from));
    } else if (shipDraft.same_as_bill_from !== undefined) {
      setSameAsBillFrom(Boolean(shipDraft.same_as_bill_from));
    }
    if (draft.dispatch_from_address || shipDraft.dispatch_from_address) {
      setDispatchFromAddress(draft.dispatch_from_address || shipDraft.dispatch_from_address || '');
    }
    if (draft.same_as_bill_to !== undefined) {
      setSameAsBillTo(Boolean(draft.same_as_bill_to));
    } else if (shipDraft.same_as_bill_to !== undefined) {
      setSameAsBillTo(Boolean(shipDraft.same_as_bill_to));
    } else if (draft.ship_to_address || shipDraft.ship_to_address) {
      setSameAsBillTo(false);
    }
    if (draft.ship_to_address || shipDraft.ship_to_address) {
      setShipToAddress(draft.ship_to_address || shipDraft.ship_to_address || '');
    }
    if (draft.active_sections?.show_shipping) setShowShipping(true);
    if (draft.active_sections?.show_statutory) setShowStatutory(true);
    if (Array.isArray(draft.items) && draft.items.length > 0) {
      commitItems(draft.items.map((it) => createInvoiceLine(it)));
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
    return true;
  }, [isInvoicePristineState, initFreshDraftIdentity, commitItems]);

  const retryDraftRestore = useCallback(async () => {
    if (!isPristine() && !window.confirm('Restoring the unfinished draft will replace what you have typed. Continue?')) {
      return;
    }
    setDraftLoadError(null);
    try {
      const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
      const draft = await window.electronAPI?.getInvoiceDraft?.(companyId, { userId: currentUserId });
      if (!draft) {
        showToast('No unfinished draft was found.', 'info');
        return;
      }
      if (draft.is_corrupt) {
        setDraftCorruptError(draft.error || 'Corrupted draft file detected');
        setDraftCorruptPath(draft.file_path || '');
        return;
      }
      restoreDraftIntoForm(draft);
    } catch (err) {
      setDraftLoadError(err?.message || 'Could not read the unfinished draft');
    }
  }, [isPristine, currentUserId, restoreDraftIntoForm]);

  // 1. Initial Load: Customers, Products, Tax Units, Company, and Automatic Draft Restore
  useEffect(() => {
    const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
    activeScopeRef.current = { userId: currentUserId, companyId };
    const safeLoad = (promise, fallback) =>
      Promise.resolve(promise).catch((err) => {
        console.warn('Invoice page load: a data source failed.', err);
        return fallback;
      });
    Promise.all([
      safeLoad(window.electronAPI?.getCustomers?.(), []),
      safeLoad(window.electronAPI?.getProducts?.(), []),
      safeLoad(window.electronAPI?.getCompany?.(companyId), null),
      safeLoad(window.electronAPI?.getNextInvoiceNo?.(companyId), null),
      safeLoad(window.electronAPI?.listTaxUnits?.(companyId), []),
      safeLoad(window.electronAPI?.listGodowns?.(companyId), []),
    ]).then(([custs, prods, comp, nextNo, units, gds]) => {
      if (Array.isArray(custs)) setCustomers(custs);
      if (Array.isArray(prods)) setProducts(prods);
      if (comp) setCompany(comp);
      if (nextNo?.invoiceNo) setInvoiceNo(nextNo.invoiceNo);
      let defaultUnit = null;
      if (Array.isArray(units)) {
        setTaxUnits(units);
        defaultUnit = units.find((u) => u.is_default) || units[0] || null;
        if (defaultUnit) setTaxUnitId(defaultUnit.id);
      }
      if (Array.isArray(gds)) setGodowns(gds);

      // Default the place of supply to the company state so a fresh invoice
      // is intra-state (CGST+SGST) instead of silently IGST.
      const defaultStateCode = comp?.state_code;
      if (defaultStateCode) {
        setPlaceOfSupply((prev) => prev || String(defaultStateCode).padStart(2, '0'));
      }

      // Restore unfinished draft automatically
      Promise.resolve(window.electronAPI?.getInvoiceDraft?.(companyId, { userId: currentUserId }))
        .then((draft) => {
          if (!draft) {
            initFreshDraftIdentity();
            draftLoadedRef.current = true;
            return;
          }

          if (draft.is_corrupt) {
            setDraftCorruptError(draft.error || 'Corrupted draft file detected');
            setDraftCorruptPath(draft.file_path || '');
            initFreshDraftIdentity();
            draftLoadedRef.current = true;
            return;
          }

          restoreDraftIntoForm(draft);
          draftLoadedRef.current = true;
        })
        .catch((err) => {
          // A rejected read used to leave draftLoadedRef false forever, which
          // silently disabled autosave for the whole session.
          console.warn('Draft restore failed:', err);
          setDraftLoadError(err?.message || 'Could not read the unfinished draft');
          initFreshDraftIdentity();
          draftLoadedRef.current = true;
        });
    });
  }, [currentUserId, isInvoicePristineState, initFreshDraftIdentity, restoreDraftIntoForm]);

  // --- Draft persistence ---------------------------------------------------
  // Writes are serialized through one queue, and every payload reserves its
  // revision at enqueue time. Overlapping saves can therefore never race and
  // drop the newest edits as STALE_REVISION.
  const buildDraftEnvelope = useCallback(() => {
    const data = latestDraftPayloadRef.current;
    if (!data) return null;
    revisionRef.current += 1;
    latestReservedRevisionRef.current = revisionRef.current;
    return {
      draft_id: draftIdRef.current,
      submission_id: submissionIdRef.current,
      revision: revisionRef.current,
      ...data,
    };
  }, []);

  const drainDraftQueue = useCallback(() => {
    const queue = draftWriteQueueRef.current;
    if (queue.drainPromise) return queue.drainPromise;
    const run = (async () => {
      let ok = true;
      let staleRetries = 0;
      while (queue.pending) {
        const job = queue.pending;
        queue.pending = null;
        const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
        let res = null;
        try {
          res = await window.electronAPI?.saveInvoiceDraft?.(companyId, job, { userId: currentUserId });
        } catch (err) {
          console.warn('Draft save failed:', err);
          res = { success: false, error: err?.message || 'Draft save failed' };
        }
        if (res?.success) {
          revisionRef.current = Math.max(revisionRef.current, Number(res.revision) || 0);
          wasRestoredOrSavedRef.current = true;
        } else if (res?.error === 'STALE_REVISION' && staleRetries < 2) {
          // Another writer (pagehide flush, another window) moved the revision
          // forward: adopt it and retry this payload instead of dropping it -
          // but only when no newer local payload has been reserved meanwhile.
          staleRetries += 1;
          revisionRef.current = Math.max(revisionRef.current, Number(res.current_revision) || 0);
          if (!queue.pending && job.revision >= latestReservedRevisionRef.current) {
            revisionRef.current += 1;
            latestReservedRevisionRef.current = revisionRef.current;
            queue.pending = { ...job, revision: revisionRef.current };
          }
        } else if (res?.error === 'EXISTING_DRAFT_CORRUPTED') {
          setDraftCorruptError(res.message || 'Existing draft file is corrupted');
          ok = false;
        } else {
          ok = false;
        }
      }
      isPendingSaveRef.current = false;
      setSaveStatus(ok ? 'saved' : 'error');
      return ok;
    })();
    queue.drainPromise = run.finally(() => {
      queue.drainPromise = null;
      // A payload enqueued between the loop's last check and this cleanup
      // would otherwise be stranded.
      if (queue.pending) setTimeout(() => drainDraftQueue(), 0);
    });
    return queue.drainPromise;
  }, [currentUserId]);

  const enqueueDraftWrite = useCallback((envelope) => {
    if (!envelope) return Promise.resolve(true);
    draftWriteQueueRef.current.pending = envelope;
    isPendingSaveRef.current = true;
    setSaveStatus('saving');
    return drainDraftQueue();
  }, [drainDraftQueue]);

  // Execute atomic write to draft storage (also used by the Retry action)
  const executeDraftSave = useCallback(() => {
    if (!draftLoadedRef.current || submittedRef.current || discardedRef.current) return Promise.resolve(true);
    if (isPristine()) return Promise.resolve(true);
    return enqueueDraftWrite(buildDraftEnvelope());
  }, [isPristine, enqueueDraftWrite, buildDraftEnvelope]);

  // Continuous ordered write queue (debounced 300ms) with blank-draft clear
  useEffect(() => {
    if (!draftLoadedRef.current || submittedRef.current || discardedRef.current) return;

    const pristine = isPristine();
    if (pristine) {
      if (wasRestoredOrSavedRef.current) {
        if (writeQueueTimeoutRef.current) clearTimeout(writeQueueTimeoutRef.current);
        const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
        writeQueueTimeoutRef.current = setTimeout(async () => {
          try {
            await draftWriteQueueRef.current.drainPromise;
          } catch {}
          // Never clear the draft while a newer write is still queued.
          if (draftWriteQueueRef.current.pending || draftWriteQueueRef.current.drainPromise) return;
          try {
            const res = await window.electronAPI?.clearInvoiceDraft?.(companyId, { userId: currentUserId });
            if (res && res.success === false) throw new Error(res.error || 'Could not clear draft');
            wasRestoredOrSavedRef.current = false;
            isPendingSaveRef.current = false;
            setSaveStatus(null);
          } catch (err) {
            console.warn('Draft clear failed:', err);
            setSaveStatus('error');
          }
        }, 300);
      }
      return;
    }

    isPendingSaveRef.current = true;
    setSaveStatus('saving');
    if (writeQueueTimeoutRef.current) clearTimeout(writeQueueTimeoutRef.current);
    writeQueueTimeoutRef.current = setTimeout(() => {
      writeQueueTimeoutRef.current = null;
      enqueueDraftWrite(buildDraftEnvelope());
    }, 300);

    return () => {
      if (writeQueueTimeoutRef.current) clearTimeout(writeQueueTimeoutRef.current);
    };
  }, [
    enqueueDraftWrite,
    buildDraftEnvelope,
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
    statutory,
    items,
    showShipping,
    showStatutory,
    activeModalState,
  ]);

  // Flush pending changes on unmount (e.g. clicking sidebar section like Customers/Ledger)
  useEffect(() => {
    return () => {
      if (writeQueueTimeoutRef.current) {
        clearTimeout(writeQueueTimeoutRef.current);
        writeQueueTimeoutRef.current = null;
      }
      if (!isPendingSaveRef.current || !draftLoadedRef.current || submittedRef.current || discardedRef.current) return;
      const data = latestDraftPayloadRef.current;
      if (!data) return;
      revisionRef.current += 1;
      latestReservedRevisionRef.current = revisionRef.current;
      const envelope = {
        draft_id: draftIdRef.current,
        submission_id: submissionIdRef.current,
        revision: revisionRef.current,
        ...data,
      };
      // Keep the single-writer ordering instead of sending directly: the queue
      // (which survives unmount) writes this newest payload after any in-flight
      // one, and a stale retry can no longer overwrite it.
      draftWriteQueueRef.current.pending = envelope;
      drainDraftQueue();
    };
  }, []);

  // Flush pending changes before pagehide, visibilitychange, and beforeunload
  useEffect(() => {
    const handleFlush = () => {
      if (!draftLoadedRef.current || submittedRef.current || discardedRef.current) return;
      if (isPristine()) return;
      const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
      revisionRef.current += 1;
      latestReservedRevisionRef.current = revisionRef.current;
      const data = latestDraftPayloadRef.current || {};
      const envelope = {
        draft_id: draftIdRef.current,
        submission_id: submissionIdRef.current,
        revision: revisionRef.current,
        ...data,
      };
      if (draftWriteQueueRef.current.drainPromise) {
        // A write is already in flight: the newest payload must go through the
        // queue or a stale retry could land after it.
        draftWriteQueueRef.current.pending = envelope;
      } else {
        Promise.resolve(window.electronAPI?.saveInvoiceDraft?.(companyId, envelope, { userId: currentUserId }))
          .catch((err) => console.warn('Draft flush failed:', err));
      }
    };

    const handleBeforeUnload = (event) => {
      handleFlush();
      if (saveStatus === 'saving' || saveStatus === 'error') {
        event.preventDefault();
        event.returnValue = '';
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') handleFlush();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handleFlush);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handleFlush);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    isPristine,
    saveStatus,
    currentUserId,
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
    if (isSubmittingRef.current) {
      setShowDiscardConfirm(false);
      showToast('The invoice is being saved — discarding now could lose it.', 'warning');
      return;
    }
    const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
    discardedRef.current = true;
    if (writeQueueTimeoutRef.current) clearTimeout(writeQueueTimeoutRef.current);
    lineSeqRef.current.clear();
    pendingResolutionsRef.current.clear();

    // Let any in-flight write finish, then drop queued payloads so they cannot
    // recreate the draft after it is cleared.
    try {
      await draftWriteQueueRef.current.drainPromise;
    } catch {}
    draftWriteQueueRef.current.pending = null;

    try {
      const cleared = await window.electronAPI?.clearInvoiceDraft?.(companyId, { userId: currentUserId });
      if (cleared && cleared.success === false) {
        showToast('Could not clear the previous draft: ' + (cleared.error || 'unknown error'), 'warning');
      }
    } catch (err) {
      showToast('Could not clear the previous draft: ' + (err?.message || 'unknown error'), 'warning');
    }
    wasRestoredOrSavedRef.current = false;
    isPendingSaveRef.current = false;

    // Initialize new generation
    draftIdRef.current = 'draft_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now().toString(36);
    submissionIdRef.current = 'sub_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now().toString(36);
    revisionRef.current = 1;
    latestReservedRevisionRef.current = 1;

    setCustomer(null);
    setInvoiceDate(todayLocal());
    setType('Sales');
    setPlaceOfSupply(company?.state_code ? String(company.state_code).padStart(2, '0') : '');
    setSupplyType('B2B');
    setIsReverseCharge(false);
    setVehicleNo('');
    setShowShipping(false);
    setShipping(emptyShipping);
    setShowStatutory(false);
    setStatutory(emptyStatutory);
    setSameAsBillFrom(true);
    setDispatchFromAddress('');
    setSameAsBillTo(true);
    setShipToAddress('');
    setNotes('');
    setTerms('');
    const defUnit = taxUnits.find((u) => u.is_default) || taxUnits[0];
    setTaxUnitId(defUnit ? defUnit.id : null);
    commitItems([createInvoiceLine()]);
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
    }).catch((err) => console.warn('Could not fetch next invoice number:', err));

    showToast('Started fresh new invoice.', 'info');
    discardedRef.current = false;
  };

  // Quick-Add Creation Handlers
  const handleSaveCustomer = async (custPayload) => {
    const newCust = await window.electronAPI?.createCustomer(custPayload);
    if (newCust && newCust.id) {
      setCustomers((prev) => [...prev, newCust]);
      setCustomer(newCust);
      if (newCust.state_code && type !== 'Purchase') {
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

        commitItems((prev) => {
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

      commitItems((prev) => {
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

      // The task resolves only after the resolved values were committed to
      // itemsRef, so handleSave can await it and then read fresh line items.
      const resolutionTask = (async () => {
        const { res, error } = await lookupPromise;
        const activeInfo = lineSeqRef.current.get(lineId);
        if (!activeInfo || activeInfo.seq !== currentSeq) {
          return null; // Stale request dropped
        }

        let patch = null;
        commitItems((prev) => {
          const idx = prev.findIndex((i) => i.id === lineId);
          if (idx === -1) return prev;
          const cur = prev[idx];
          if (cur.manual_override) return prev;
          if (String(cur.hsn_code || '').trim().toUpperCase() !== cleanHsn) return prev;

          const next = [...prev];
          if (error) {
            patch = {
              tax_resolving: false,
              lookup_error: error,
              tax_rate_id: null,
              rate_source: 'unresolved',
            };
          } else if (res?.rate) {
            patch = {
              gst_rate: Number(res.rate.rate),
              cess: Number(res.rate.cess || 0),
              tax_rate_id: res.rate.id,
              resolved_rates: { cgst: res.rate.cgst, sgst: res.rate.sgst, igst: res.rate.igst },
              rate_source: 'master',
              resolved_effective_from: res.rate.effective_from || '',
              lookup_error: null,
              tax_resolving: false,
            };
          } else {
            const prod = products.find((p) => p.id === cur.product_id);
            if (prod && prod.gst_rate != null) {
              patch = {
                gst_rate: Number(prod.gst_rate),
                cess: Number(prod.cess || 0),
                tax_rate_id: null,
                rate_source: 'product',
                resolved_effective_from: '',
                lookup_error: null,
                tax_resolving: false,
              };
            } else {
              patch = {
                tax_rate_id: null,
                rate_source: 'unresolved',
                resolved_effective_from: '',
                lookup_error: 'No matching rate for HSN',
                tax_resolving: false,
              };
            }
          }
          next[idx] = { ...cur, ...patch };
          return next;
        });
        return patch ? { lineId, patch } : null;
      })();

      pendingResolutionsRef.current.set(lineId, resolutionTask);

      try {
        return await resolutionTask;
      } finally {
        // A newer lookup for the same line may already own the slot.
        if (pendingResolutionsRef.current.get(lineId) === resolutionTask) {
          pendingResolutionsRef.current.delete(lineId);
        }
      }
    },
    [products, commitItems]
  );

  const handleHsnChange = (lineId, newHsn) => {
    updateItem(lineId, 'hsn_code', newHsn);
    resolveLineRate(lineId, newHsn, invoiceDate);
  };

  const handleGstRateChange = (lineId, newRate) => {
    commitItems((prev) =>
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
    commitItems((prev) => [...prev, createInvoiceLine()]);
  };

  const removeItem = (id) => {
    lineSeqRef.current.delete(id);
    pendingResolutionsRef.current.delete(id);
    commitItems((prev) => (prev.length <= 1 ? [createInvoiceLine()] : prev.filter((i) => i.id !== id)));
  };

  const updateItem = (id, field, val) => {
    commitItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, [field]: val } : i))
    );
  };

  const updateItemFields = (id, patch) => {
    commitItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, ...patch } : i))
    );
  };

  const selectProduct = (lineId, p) => {
    commitItems((prev) =>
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
              mrp_marginal: p.mrp_marginal || i.mrp_marginal || '',
              rate_source: 'product',
              manual_override: false,
              tax_rate_id: null,
              lookup_error: null,
              tax_resolving: false,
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
    commitItems((prev) =>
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
              lookup_error: null,
              tax_resolving: false,
            }
          : i
      )
    );
  };

  // Re-resolve all lines when invoiceDate changes
  useEffect(() => {
    if (!invoiceDate) return;
    itemsRef.current.forEach((item) => {
      if (item.hsn_code && !item.manual_override) {
        resolveLineRate(item.id, item.hsn_code, invoiceDate);
      }
    });
  }, [invoiceDate, resolveLineRate]);

  const calcItem = useCallback(
    (item) => {
      const q = parseFloat(item.quantity) || 0;
      const r = parseFloat(item.rate) || 0;
      const d = parseFloat(item.discount_percent) || 0;
      const g = parseFloat(item.gst_rate) || 0;
      const c = parseFloat(item.cess) || 0;

      const selectedUnit = taxUnits.find((u) => u.id === taxUnitId);
      // On a purchase bill the supplier is the seller; the tax unit/company
      // is the recipient. Using the company state here inverted CGST/SGST vs
      // IGST on purchase previews.
      const sellerStateCode = type === 'Purchase'
        ? (Number(customer?.state_code) || Number(selectedUnit?.state_code || company?.state_code) || 0)
        : (Number(selectedUnit?.state_code || company?.state_code) || 0);
      const taxable = Math.round((q * r - (q * r * d) / 100) * 100) / 100;
      // An empty place of supply means "same state as the seller" (the
      // backend defaults it that way); treating it as inter-state showed IGST
      // on a fresh invoice that would actually be saved as CGST+SGST.
      const isInter = isInterStateSupply(placeOfSupply, sellerStateCode);

      let cgst = 0;
      let sgst = 0;
      let igst = 0;
      let cess = Math.round(((taxable * c) / 100) * 100) / 100;

      const master = item.rate_source === 'master' ? item.resolved_rates : null;
      if (!isReverseCharge && isInter) igst = Math.round(taxable * (master?.igst ?? g)) / 100;
      if (!isReverseCharge && !isInter) {
        cgst = Math.round(taxable * (master?.cgst ?? g / 2)) / 100;
        sgst = Math.round(taxable * (master?.sgst ?? g / 2)) / 100;
      }
      const total = Math.round((taxable + cgst + sgst + igst + cess) * 100) / 100;

      return { taxable, cgst, sgst, igst, cess, total, isInter };
    },
    [placeOfSupply, company, isReverseCharge, taxUnits, taxUnitId, customer?.state_code, type]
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
      otherCharges: Math.round((Number(statutory.other_charges) || 0) * 100) / 100,
      roundOff: Math.round((Number(statutory.round_off) || 0) * 100) / 100,
      grandTotal: Math.round((grandTotal + (Number(statutory.other_charges) || 0) + (Number(statutory.round_off) || 0)) * 100) / 100,
    };
  }, [items, calcItem, statutory.other_charges, statutory.round_off]);

  const taxGroups = useMemo(() => {
    const groups = {};
    items.forEach((item) => {
      const t = calcItem(item);
      const g = parseFloat(item.gst_rate) || 0;
      const isInter = t.isInter;
      const key = `${isInter ? 'IGST' : 'GST'}_${g}`;
      if (!groups[key]) {
        groups[key] = {
          rate: g,
          isInter,
          taxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          cess: 0,
          total: 0,
        };
      }
      groups[key].taxable += t.taxable;
      groups[key].cgst += t.cgst;
      groups[key].sgst += t.sgst;
      groups[key].igst += t.igst;
      groups[key].cess += t.cess;
      groups[key].total += (t.cgst + t.sgst + t.igst + t.cess);
    });
    return Object.values(groups).map((grp) => ({
      ...grp,
      taxable: Math.round(grp.taxable * 100) / 100,
      cgst: Math.round(grp.cgst * 100) / 100,
      sgst: Math.round(grp.sgst * 100) / 100,
      igst: Math.round(grp.igst * 100) / 100,
      cess: Math.round(grp.cess * 100) / 100,
      total: Math.round(grp.total * 100) / 100,
      label: grp.isInter ? `GST ${grp.rate}% (IGST ${grp.rate}%)` : `GST ${grp.rate}% (CGST ${grp.rate / 2}% + SGST ${grp.rate / 2}%)`,
      componentDetails: grp.isInter ? `IGST: ₹${formatNum(grp.igst)}` : `CGST: ₹${formatNum(grp.cgst)} + SGST: ₹${formatNum(grp.sgst)}`,
    }));
  }, [items, calcItem]);

  const runPreflight = useCallback((overrideItems) => {
    const selectedTaxUnit = taxUnits.find((u) => u.id === taxUnitId) || null;
    const preflightItems = Array.isArray(overrideItems) ? overrideItems : items;
    const otherCharges = Number(statutory.other_charges) || 0;
    const roundOff = Number(statutory.round_off) || 0;
    const preflightGrandTotal = Array.isArray(overrideItems)
      ? Math.round((preflightItems.reduce((sum, it) => sum + calcItem(it).total, 0) + otherCharges + roundOff) * 100) / 100
      : totals.grandTotal;
    return validateInvoicePreflight({
      invoice: {
        invoice_no: invoiceNo,
        invoice_date: invoiceDate,
        due_date: shipping.due_date || '',
        place_of_supply: placeOfSupply,
        supply_type: supplyType,
        vehicle_no: vehicleNo,
        eway_bill_no: statutory.eway_bill_no || '',
        grand_total: preflightGrandTotal,
        customer_gstin: customer?.gstin || '',
      },
      customer,
      items: preflightItems.map((it) => {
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
  }, [invoiceNo, invoiceDate, shipping, placeOfSupply, supplyType, vehicleNo, statutory.eway_bill_no, statutory.other_charges, statutory.round_off, totals.grandTotal, customer, items, calcItem, company, taxUnits, taxUnitId]);

  const handleSave = async (skipPreflight = false) => {
    if (isSubmittingRef.current) return;

    if (pendingResolutionsRef.current.size > 0) {
      showToast('Verifying tax rates for invoice items...', 'info');
      await Promise.all(Array.from(pendingResolutionsRef.current.values()));
    }
    // Read the synchronously mirrored lines: awaiting the lookups above
    // refreshed itemsRef, while the `items` closure may still hold the
    // pre-resolution rate (e.g. right after typing an HSN).
    const latestItems = itemsRef.current;

    if (!skipPreflight) {
      const pf = runPreflight(latestItems);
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
    if (latestItems.some((i) => !(i.description || '').trim())) {
      showToast('Please fill item descriptions');
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    const statOverrides = {};
    for (const k of ['seller_bank_holder', 'seller_bank_name', 'seller_bank_account', 'seller_bank_branch', 'seller_bank_ifsc', 'declaration_text', 'authorised_signatory', 'signatory_designation', 'jurisdiction_text', 'computer_generated_note']) {
      if (String(statutory[k] || '').trim()) statOverrides[k] = statutory[k];
    }

    const isPurchase = type === 'Purchase';
    const selectedTaxUnit = taxUnits.find((u) => u.id === taxUnitId) || null;
    // Purchase flips the party roles: supplier = bill-from, company/unit = bill-to.
    const billFromSnapshot = isPurchase
      ? partyAddressSnapshot(customer)
      : issuerAddressSnapshot(company, selectedTaxUnit);
    const billToSnapshot = isPurchase
      ? issuerAddressSnapshot(company, selectedTaxUnit)
      : partyAddressSnapshot(customer);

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
      dispatch_same_as_bill_from: sameAsBillFrom ? 1 : 0,
      ship_same_as_bill_to: sameAsBillTo ? 1 : 0,
      bill_from_address: billFromSnapshot,
      dispatch_from_address: sameAsBillFrom ? '' : dispatchFromAddress.trim(),
      bill_to_address: billToSnapshot,
      ship_to_address: sameAsBillTo ? '' : shipToAddress.trim(),
      ...shipping,
      irn: statutory.irn,
      ack_no: statutory.ack_no,
      ack_date: statutory.ack_date,
      signed_qr: statutory.signed_qr,
      include_eway_annexure: statutory.include_eway_annexure ? 1 : (statutory.eway_bill_no ? 1 : 0),
      eway_bill_no: statutory.eway_bill_no,
      eway_bill_date: statutory.eway_bill_date,
      valid_from: statutory.valid_from,
      valid_to: statutory.valid_to,
      generated_by: statutory.generated_by,
      transport_mode: statutory.transport_mode,
      distance: Number(statutory.distance) || 0,
      distance_unit: statutory.distance_unit || 'KM',
      eway_supply_type: statutory.eway_supply_type,
      sub_supply_type: statutory.sub_supply_type,
      transaction_type: statutory.transaction_type,
      transporter_name: statutory.transporter_name,
      transporter_id: statutory.transporter_id,
      transport_doc_no: statutory.transport_doc_no,
      transport_doc_date: statutory.transport_doc_date,
      from_place: statutory.from_place,
      cewb_no: statutory.cewb_no,
      eway_qr: statutory.eway_qr,
      other_charges_label: statutory.other_charges_label,
      other_charges: Number(statutory.other_charges) || 0,
      round_off: Number(statutory.round_off) || 0,
      e_and_oe: statutory.e_and_oe !== null ? (statutory.e_and_oe ? 1 : 0) : undefined,
      ...statOverrides,
      notes,
      terms,
      items: latestItems.map((item) => {
        const t = calcItem(item);
        // Zero-quantity free-sample lines must stay 0; only a missing/invalid
        // quantity falls back to 1 (the old `qty || 1` turned 0 into 1).
        const qty = normalizeLineQuantity(item);
        const rate = parseFloat(item.rate) || 0;
        const discPct = parseFloat(item.discount_percent) || 0;
        const gstRate = parseFloat(item.gst_rate) || 0;
        return {
          product_id: item.product_id,
          description: item.description,
          item_notes: item.item_notes || '',
          pack_count: item.pack_count || '',
          pack_type: item.pack_type || '',
          net_weight: Number(item.net_weight) || 0,
          net_weight_unit: item.net_weight_unit || '',
          hsn_code: item.hsn_code,
          mrp_marginal: item.mrp_marginal || '',
          quantity: qty,
          unit: item.unit,
          rate,
          rate_per_unit: item.rate_per_unit || '',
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
      if (!result?.id) {
        // Never fail silently: no id means nothing was saved.
        showToast('The invoice was not saved: the app returned no invoice id. Your draft is preserved.', 'error');
        setSaveStatus('error');
        return;
      }
      submittedRef.current = true;
      if (writeQueueTimeoutRef.current) clearTimeout(writeQueueTimeoutRef.current);
      navigate(`/invoices/${result.id}`);
      // Draft cleanup is best effort from here on: it must never turn a
      // successful invoice save into a reported failure (that invited
      // duplicate re-entry).
      try {
        const cid = parseInt(localStorage.getItem('activeCompanyId')) || 1;
        const cleanup = await window.electronAPI?.clearInvoiceDraft?.(cid, { userId: currentUserId });
        if (cleanup && cleanup.success === false) {
          console.warn('Draft cleanup failed after a successful save:', cleanup.error);
        }
      } catch (cleanupErr) {
        console.warn('Draft cleanup failed after a successful save:', cleanupErr);
      }
    } catch (err) {
      showToast('Error saving invoice: ' + (err?.message || 'Unknown error'), 'error');
      setSaveStatus('error');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const runManualPreflight = () => {
    const pf = runPreflight();
    setPreflightResult(pf);
    setShowPreflightModal(true);
  };

  // Leaving with an unsaved/failed draft could lose the invoice, so drain the
  // write queue (and retry a failed write) before navigating away.
  const handleNavigateAway = async (to) => {
    if (isSubmittingRef.current) {
      showToast('Saving the invoice… please wait.', 'info');
      return;
    }
    const queue = draftWriteQueueRef.current;
    while (queue.drainPromise) {
      try {
        await queue.drainPromise;
      } catch {}
    }
    if (saveStatus === 'error') {
      const ok = await executeDraftSave();
      if (!ok && !window.confirm('The draft still could not be saved. Leave this page anyway?')) return;
    }
    navigate(to);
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
                  background: 'var(--accent-soft)',
                  color: 'var(--accent-dark)',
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
              <span style={{ fontSize: 12, color: 'var(--success)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <Check size={12} /> Saved locally
              </span>
            )}
            {saveStatus === 'error' && (
              <span style={{ fontSize: 12, color: 'var(--danger)', display: 'flex', alignItems: 'center', gap: 4 }}>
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
          <div className="invoice-actions">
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
              onClick={() => handleNavigateAway('/invoices')}
            >
              <ArrowLeft size={16} /> Back
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={runManualPreflight}
              title="Verify invoice fields before saving"
              disabled={isSubmitting}
            >
              Preflight Check
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => handleSave(false)} disabled={isSubmitting}>
              {isSubmitting ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
              {isSubmitting ? 'Saving…' : 'Save Invoice'}
            </button>
          </div>
        }
      />

      {draftLoadError && (
        <div
          className="card card-pad"
          style={{
            padding: '12px 18px',
            marginBottom: 16,
            background: 'var(--accent-soft)',
            borderColor: 'var(--accent)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div>
            <span style={{ fontWeight: 600, color: 'var(--ink)' }}>Unfinished draft could not be read:</span>{' '}
            <span style={{ fontSize: 13, color: 'var(--ink)' }}>
              {draftLoadError}. You can keep working — autosave continues with a fresh draft.
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={retryDraftRestore}>
              Retry
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraftLoadError(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {draftCorruptError && (
        <div
          className="card card-pad"
          style={{
            padding: '12px 18px',
            marginBottom: 16,
            background: 'var(--danger-soft)',
            borderColor: 'var(--danger)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div>
            <span style={{ fontWeight: 600, color: 'var(--danger)' }}>Unreadable draft file detected:</span>{' '}
            <span style={{ fontSize: 13, color: 'var(--danger)' }}>
              {draftCorruptError}. The draft file has been preserved on disk and not overwritten.
            </span>
            {draftCorruptPath && (
              <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--stone)', marginTop: 4, wordBreak: 'break-all' }}>
                {draftCorruptPath}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={async () => {
                const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
                try {
                  const res = await window.electronAPI?.clearInvoiceDraft?.(companyId, { userId: currentUserId });
                  if (res && res.success === false) throw new Error(res.error || 'Could not clear draft');
                  setDraftCorruptError(null);
                  setDraftCorruptPath('');
                } catch (err) {
                  // Keep the banner: hiding it would pretend the file was cleared.
                  showToast('Could not clear the corrupt draft: ' + (err?.message || 'unknown error'), 'error');
                }
              }}
            >
              Clear Corrupt Draft
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title="Replace the unreadable draft file with the current form (copy the path above first if you want a backup)"
              onClick={async () => {
                if (!window.confirm('Replace the unreadable draft file with the current form? The unreadable file will be overwritten.')) return;
                const companyId = parseInt(localStorage.getItem('activeCompanyId')) || 1;
                try {
                  const envelope = buildDraftEnvelope();
                  if (!envelope) return;
                  const res = await window.electronAPI?.saveInvoiceDraft?.(companyId, envelope, { userId: currentUserId, forceOverwrite: true });
                  if (!res?.success) throw new Error(res?.message || res?.error || 'Could not overwrite draft');
                  revisionRef.current = Math.max(revisionRef.current, Number(res.revision) || 0);
                  setDraftCorruptError(null);
                  setDraftCorruptPath('');
                  showToast('Unreadable draft replaced with the current form.', 'success');
                } catch (err) {
                  showToast('Could not overwrite the corrupt draft: ' + (err?.message || 'unknown error'), 'error');
                }
              }}
            >
              Overwrite Corrupt Draft
            </button>
          </div>
        </div>
      )}

      <fieldset disabled={isSubmitting} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>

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
            meta: 'Tax on line items',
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
      <div className="card card-pad">
        <div className="invoice-details-grid">
          <div className="field">
            <label htmlFor="invoice-type">Type</label>
            <select id="invoice-type" className="select" value={type} onChange={(e) => {
              const nextType = e.target.value;
              setType(nextType);
              if (nextType === 'Purchase') {
                // Purchase recipient is the company / tax unit, never the supplier.
                const unit = taxUnits.find((u) => u.id === taxUnitId);
                const stateCode = unit?.state_code || company?.state_code;
                if (stateCode) setPlaceOfSupply(String(stateCode).padStart(2, '0'));
              }
            }}>
              <option value="Sales">Sales</option>
              <option value="Purchase">Purchase</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="invoice-number">Invoice Number</label>
            <input data-field="invoice_no" id="invoice-number"
              className="input mono"
              value={invoiceNo}
              onChange={(e) => setInvoiceNo(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="invoice-date">Invoice Date</label>
            <input data-field="invoice_date" id="invoice-date"
              className="input mono"
              type="date"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
            />
          </div>

          {/* Customer Selection & Quick-Add */}
          <div className="field">
            <div className="invoice-field-head">
              <label htmlFor="invoice-party">
                {type === 'Sales' ? 'Bill to (buyer)' : 'Bill from (supplier)'}
              </label>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setCustomerModalInitialName('');
                  setCustomerModalOpen(true);
                  setActiveModalState({ type: 'customer', formData: { name: '' }, isExpanded: false });
                }}
              >
                <Plus size={12} /> Add customer
              </button>
            </div>
            <InvoiceLookup
              kind="customer" field="customer"
              records={customers}
              searchInputRef={customerInputRef}
              value={customer?.name || ''}
              selected={Boolean(customer)}
              onClear={() => setCustomer(null)}
              onSelect={(c) => {
                setCustomer(c);
                if (c?.state_code && type !== 'Purchase') setPlaceOfSupply(c.state_code);
              }}
              onAddNew={(searchQuery) => {
                setCustomerModalInitialName(searchQuery);
                setCustomerModalOpen(true);
                setActiveModalState({ type: 'customer', formData: { name: searchQuery }, isExpanded: false });
              }}
            />
          </div>

          <div className="field">
            <label htmlFor="invoice-supply">Place of Supply</label>
            <select id="invoice-supply"
              data-field="place_of_supply"
              className="select"
              value={placeOfSupply ? String(placeOfSupply).padStart(2, '0') : ''}
              onChange={(e) => setPlaceOfSupply(e.target.value)}
            >
              <option value="">Select state...</option>
              {states.map((s) => (
                <option key={s.code} value={String(s.code).padStart(2, '0')}>
                  {String(s.code).padStart(2, '0')} — {s.name}
                </option>
              ))}
            </select>
          </div>

          {/* Tax Unit Selection & Quick Add */}
          <div className="field">
            <div className="invoice-field-head">
              <label htmlFor="invoice-unit">Branch / tax unit</label>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setTaxUnitModalOpen(true);
                  setActiveModalState({ type: 'tax_unit', formData: {}, isExpanded: false });
                }}
              >
                <Plus size={12} /> Add unit
              </button>
            </div>
            <select data-field="tax_unit" id="invoice-unit"
              className="select"
              value={taxUnitId || ''}
              onChange={(e) => {
                const id = e.target.value ? Number(e.target.value) : null;
                setTaxUnitId(id);
                const unit = taxUnits.find((u) => u.id === id);
                if (!placeOfSupply && unit?.state_code) {
                  setPlaceOfSupply(String(unit.state_code).padStart(2, '0'));
                }
              }}
            >
              <option value="">Primary Unit</option>
              {taxUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} {u.gstin ? `(${u.gstin})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="supply-type">Supply type</label>
            <select id="supply-type" className="select" data-field="supply_type" value={supplyType} onChange={e => setSupplyType(e.target.value)}>
              <option value="B2B">Business (B2B)</option>
              <option value="B2C">Consumer (B2C)</option>
              {supplyType && !['B2B', 'B2C'].includes(supplyType) && <option value={supplyType}>{supplyType}</option>}
            </select>
          </div>
          <div className="field">
            <label htmlFor="invoice-due">Payment due date</label>
            <input className="input" id="invoice-due" data-field="due_date" type="date" value={shipping.due_date || ''}
              onChange={e => setShipping({ ...shipping, due_date: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="invoice-vehicle">Vehicle number</label>
            <input className="input" id="invoice-vehicle" data-field="vehicle_no" placeholder="Optional" value={vehicleNo}
              onChange={e => setVehicleNo(e.target.value)} />
          </div>
        </div>
      </div>

      {/* Invoice Items Table Card */}
      <div className="card card-pad">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 12,
          }}
        >
          <h2 className="card-title">Invoice Items</h2>
          <button type="button" data-field="items" className="btn btn-ghost btn-sm" onClick={addItem}>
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
                  <React.Fragment key={item.id}>
                  <tr>
                    <td>{idx + 1}</td>
                    <td>
                      <InvoiceLookup
                        kind="product" field={`item_${item.id}_description`}
                        records={products}
                        value={item.description || ''}
                        selected={Boolean(item.product_id)}
                        onSelect={(p) => selectProduct(item.id, p)}
                        onClear={() => clearProduct(item.id)}
                        onEdit={description => updateItem(item.id, 'description', description)}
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
                        data-field={`item_${item.id}_hsn`}
                        value={item.hsn_code}
                        onChange={(e) => handleHsnChange(item.id, e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        className="input mono"
                        type="number"
                        style={{ fontSize: 12, padding: '5px 6px', width: 60 }}
                        data-field={`item_${item.id}_quantity`}
                        value={item.quantity}
                        min={0}
                        step={0.01}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateItemFields(item.id, {
                            quantity: val,
                            ...(parseFloat(val) > 0 ? { free_sample: false } : {}),
                          });
                        }}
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
                        data-field={`item_${item.id}_rate`}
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
                        data-field={`item_${item.id}_discount`}
                        value={item.discount_percent}
                        min={0}
                        max={100}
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
                      <div style={{ marginTop: 3, display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--stone)', whiteSpace: 'nowrap' }}>
                          GST {item.gst_rate}% · {t.isInter ? `IGST ${item.gst_rate}%` : `CGST ${Number(item.gst_rate) / 2}% + SGST ${Number(item.gst_rate) / 2}%`}
                        </span>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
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
                            style={{ fontSize: 9, padding: '1px 4px', whiteSpace: 'nowrap', background: 'var(--accent-soft)', color: 'var(--warn-ink)' }}
                            title={item.lookup_error || 'No matching master rate found'}
                          >
                            Needs Rate
                          </span>
                        )}
                      </div>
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
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 5px', fontSize: 10, marginRight: 4 }}
                        title="Packing, notes, net weight & MRP"
                        onClick={() => updateItem(item.id, '_showExtra', !item._showExtra)}
                      >
                        {item._showExtra ? '−' : '+'}
                      </button>
                      <button
                        type="button"
                        style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}
                        onClick={() => removeItem(item.id)}
                      >
                        <Trash2 size={14} color="var(--danger)" />
                      </button>
                    </td>
                  </tr>
                  {item._showExtra && (
                    <tr style={{ background: 'var(--paper-hover, rgba(0,0,0,0.02))' }}>
                      <td></td>
                      <td colSpan={12} style={{ padding: '8px 10px' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1fr 1fr 1fr', gap: 8 }}>
                          <input className="input" style={{ fontSize: 11, padding: '4px 6px' }} placeholder="Packing / item second-line notes" value={item.item_notes || ''} onChange={(e) => updateItem(item.id, 'item_notes', e.target.value)} />
                          <input className="input" style={{ fontSize: 11, padding: '4px 6px' }} placeholder="Pack count" value={item.pack_count || ''} onChange={(e) => updateItem(item.id, 'pack_count', e.target.value)} />
                          <input className="input" style={{ fontSize: 11, padding: '4px 6px' }} placeholder="Pack type (Box/Bag)" value={item.pack_type || ''} onChange={(e) => updateItem(item.id, 'pack_type', e.target.value)} />
                          <input className="input mono" type="number" step="0.001" style={{ fontSize: 11, padding: '4px 6px' }} placeholder="Net wt" value={item.net_weight ?? ''} onChange={(e) => updateItem(item.id, 'net_weight', e.target.value)} />
                          <input className="input" style={{ fontSize: 11, padding: '4px 6px' }} placeholder="Wt unit (Kg)" value={item.net_weight_unit || ''} onChange={(e) => updateItem(item.id, 'net_weight_unit', e.target.value)} />
                          <input className="input" style={{ fontSize: 11, padding: '4px 6px' }} placeholder="Rate per (UQC)" value={item.rate_per_unit || ''} onChange={(e) => updateItem(item.id, 'rate_per_unit', e.target.value)} />
                          <input className="input" style={{ fontSize: 11, padding: '4px 6px' }} placeholder="MRP / Marginal" value={item.mrp_marginal || ''} onChange={(e) => updateItem(item.id, 'mrp_marginal', e.target.value)} />
                          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, whiteSpace: 'nowrap', cursor: 'pointer' }} title="Saves the line with quantity 0">
                            <input
                              type="checkbox"
                              checked={Boolean(item.free_sample)}
                              onChange={(e) => updateItemFields(item.id, e.target.checked ? { free_sample: true, quantity: 0 } : { free_sample: false })}
                            />
                            Free sample
                          </label>
                        </div>
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Shipping Details Collapsible */}
      <div className="card card-pad">
        <button type="button" className="invoice-disclosure" aria-expanded={showShipping}
          onClick={() => setShowShipping(!showShipping)}>
          <Truck size={16} color="var(--stone)" />
          <span className="card-title">Shipping Details</span>
          {showShipping ? (
            <ChevronUp size={16} color="var(--stone)" />
          ) : (
            <ChevronDown size={16} color="var(--stone)" />
          )}
        </button>
        {showShipping && (
          <div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginBottom: 20, paddingBottom: 16, borderBottom: '1px solid var(--line)' }}>
              {/* Origin Role: Dispatch From */}
              <div style={{ background: 'var(--paper-hover, rgba(0,0,0,0.02))', padding: 12, borderRadius: 6, border: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink)' }}>Origin (Dispatch From)</span>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={sameAsBillFrom}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSameAsBillFrom(checked);
                        if (checked) setDispatchFromAddress('');
                      }}
                    />
                    <span>Same as Bill From</span>
                  </label>
                </div>
                {sameAsBillFrom ? (
                  <div style={{ fontSize: 11, color: 'var(--stone)', fontStyle: 'italic' }}>
                    Dispatching from bill-from party: {type === 'Purchase' ? (customer?.name || 'Supplier') : (company?.name || 'Issuer')}
                  </div>
                ) : (
                  <div style={{ marginTop: 8 }}>
                    {godowns && godowns.length > 0 && (
                      <div className="field" style={{ marginBottom: 8 }}>
                        <label htmlFor="origin-godown-select" style={{ fontSize: 11 }}>Saved Location / Godown</label>
                        <select
                          id="origin-godown-select"
                          className="input"
                          style={{ fontSize: 12 }}
                          onChange={(e) => {
                            const g = godowns.find((item) => String(item.id) === e.target.value);
                            if (g) {
                              const addr = [g.name, g.location].filter(Boolean).join(', ');
                              setDispatchFromAddress(addr);
                            }
                          }}
                          defaultValue=""
                        >
                          <option value="">-- Select a saved origin / warehouse --</option>
                          {godowns.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name} {g.location ? `(${g.location})` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
                      <div className="field"><label style={{ fontSize: 11 }}>Branch / Depot Name</label><input className="input" style={{ fontSize: 12 }} placeholder="Branch / Depot name" value={shipping.dispatch_from_name || ''} onChange={(e) => setShipping({ ...shipping, dispatch_from_name: e.target.value })} /></div>
                      <div className="field"><label style={{ fontSize: 11 }}>Dispatch GSTIN</label><input className="input" style={{ fontSize: 12 }} placeholder="If distinct" value={shipping.dispatch_from_gstin || ''} onChange={(e) => setShipping({ ...shipping, dispatch_from_gstin: e.target.value.toUpperCase() })} /></div>
                    </div>
                    <div className="field">
                      <label htmlFor="origin-address-input" style={{ fontSize: 11 }}>Alternate Dispatch Address *</label>
                      <textarea
                        id="origin-address-input"
                        className="input"
                        rows={3}
                        style={{ fontSize: 12, fontFamily: 'var(--font-mono)' }}
                        placeholder="Street address, depot name, city, state, PIN"
                        value={dispatchFromAddress}
                        onChange={(e) => setDispatchFromAddress(e.target.value)}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Delivery Role: Dispatch To / Ship To */}
              <div style={{ background: 'var(--paper-hover, rgba(0,0,0,0.02))', padding: 12, borderRadius: 6, border: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink)' }}>Delivery (Dispatch To / Ship To)</span>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={sameAsBillTo}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSameAsBillTo(checked);
                        if (checked) setShipToAddress('');
                      }}
                    />
                    <span>Same as Bill To</span>
                  </label>
                </div>
                {sameAsBillTo ? (
                  <div style={{ fontSize: 11, color: 'var(--stone)', fontStyle: 'italic' }}>
                    Shipping to bill-to party: {type === 'Purchase' ? (company?.name || 'Company') : (customer?.name || 'Selected Customer')}
                  </div>
                ) : (
                  <div style={{ marginTop: 8 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
                      <div className="field"><label style={{ fontSize: 11 }}>Consignee Name</label><input className="input" style={{ fontSize: 12 }} placeholder="Recipient / Consignee name" value={shipping.ship_to_name || ''} onChange={(e) => setShipping({ ...shipping, ship_to_name: e.target.value })} /></div>
                      <div className="field"><label style={{ fontSize: 11 }}>Consignee GSTIN</label><input className="input" style={{ fontSize: 12 }} placeholder="Optional" value={shipping.ship_to_gstin || ''} onChange={(e) => setShipping({ ...shipping, ship_to_gstin: e.target.value.toUpperCase() })} /></div>
                    </div>
                    {customer?.shipping_address && (
                      <button type="button" className="btn btn-ghost btn-sm" style={{ marginBottom: 6, fontSize: 11 }} onClick={() => {
                        setShipToAddress([customer.shipping_name || customer.name, customer.shipping_address, [customer.shipping_district, customer.shipping_city, customer.shipping_pincode].filter(Boolean).join(', '), customer.shipping_state ? `State: ${customer.shipping_state}${customer.shipping_state_code ? ` (${customer.shipping_state_code})` : ''}` : ''].filter(Boolean).join('\n'));
                        setShipping((s) => ({ ...s, ship_to_name: customer.shipping_name || s.ship_to_name, ship_to_gstin: customer.shipping_gstin || s.ship_to_gstin }));
                      }}>Use customer's default shipping address</button>
                    )}
                    <div className="field">
                      <label htmlFor="delivery-address-input" style={{ fontSize: 11 }}>Alternate Delivery / Consignee Address *</label>
                      <textarea
                        id="delivery-address-input"
                        className="input"
                        rows={3}
                        style={{ fontSize: 12, fontFamily: 'var(--font-mono)' }}
                        placeholder="Consignee name, destination warehouse, site address, PIN"
                        value={shipToAddress}
                        onChange={(e) => setShipToAddress(e.target.value)}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="invoice-shipping-grid">
            <div className="field">
              <label htmlFor="invoice-delivery-note-ref">Delivery Note Ref</label>
              <input id="invoice-delivery-note-ref"
                className="input"
                value={shipping.delivery_note_ref}
                onChange={(e) =>
                  setShipping({ ...shipping, delivery_note_ref: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="invoice-delivery-note-date">Delivery Note Date</label>
              <input id="invoice-delivery-note-date" type="date" className="input mono" value={shipping.delivery_note_date || ''} onChange={(e) => setShipping({ ...shipping, delivery_note_date: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="invoice-supplier-ref">Supplier / Seller Ref</label>
              <input id="invoice-supplier-ref" className="input" value={shipping.supplier_ref || ''} onChange={(e) => setShipping({ ...shipping, supplier_ref: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="invoice-supplier-ref-date">Supplier Ref Date</label>
              <input id="invoice-supplier-ref-date" type="date" className="input mono" value={shipping.supplier_ref_date || ''} onChange={(e) => setShipping({ ...shipping, supplier_ref_date: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="invoice-buyer-s-order-no">Buyer's Order No</label>
              <input id="invoice-buyer-s-order-no"
                className="input"
                value={shipping.buyers_order_no}
                onChange={(e) =>
                  setShipping({ ...shipping, buyers_order_no: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="invoice-buyers-order-date">Buyer's Order Date</label>
              <input id="invoice-buyers-order-date" type="date" className="input mono" value={shipping.buyers_order_date || ''} onChange={(e) => setShipping({ ...shipping, buyers_order_date: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="invoice-dispatch-doc-no">Dispatch Doc No</label>
              <input id="invoice-dispatch-doc-no"
                className="input"
                value={shipping.dispatch_doc_no}
                onChange={(e) =>
                  setShipping({ ...shipping, dispatch_doc_no: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="invoice-dispatched-through">Dispatched Through</label>
              <input id="invoice-dispatched-through"
                className="input"
                value={shipping.dispatched_through}
                onChange={(e) =>
                  setShipping({ ...shipping, dispatched_through: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="invoice-bill-of-lading-lr-rr-no">Bill of Lading / LR-RR No</label>
              <input id="invoice-bill-of-lading-lr-rr-no"
                className="input"
                value={shipping.bill_of_lading_no}
                onChange={(e) =>
                  setShipping({ ...shipping, bill_of_lading_no: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="invoice-bill-of-lading-date">Bill of Lading Date</label>
              <input id="invoice-bill-of-lading-date" type="date" className="input mono" value={shipping.bill_of_lading_date || ''} onChange={(e) => setShipping({ ...shipping, bill_of_lading_date: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="invoice-terms-of-delivery">Terms of Delivery</label>
              <input id="invoice-terms-of-delivery"
                className="input"
                value={shipping.terms_of_delivery}
                onChange={(e) =>
                  setShipping({ ...shipping, terms_of_delivery: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="invoice-mode-terms-of-payment">Mode / Terms of Payment</label>
              <input id="invoice-mode-terms-of-payment"
                className="input"
                value={shipping.mode_terms_of_payment}
                onChange={(e) =>
                  setShipping({ ...shipping, mode_terms_of_payment: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="invoice-other-references">Other References</label>
              <input id="invoice-other-references"
                className="input"
                value={shipping.other_references}
                onChange={(e) =>
                  setShipping({ ...shipping, other_references: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="invoice-destination">Destination</label>
              <input id="invoice-destination"
                className="input"
                value={shipping.destination}
                onChange={(e) => setShipping({ ...shipping, destination: e.target.value })}
              />
            </div>
          </div>
          </div>
        )}
      </div>

      {/* Statutory e-Invoice, e-Way Bill & Closing Collapsible */}
      <div className="card card-pad">
        <button type="button" className="invoice-disclosure" aria-expanded={showStatutory}
          onClick={() => setShowStatutory(!showStatutory)}>
          <Receipt size={16} color="var(--stone)" />
          <span className="card-title">e-Invoice, e-Way Bill &amp; Closing Particulars</span>
          {showStatutory ? <ChevronUp size={16} color="var(--stone)" /> : <ChevronDown size={16} color="var(--stone)" />}
        </button>
        {showStatutory && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>e-Invoice Particulars (Optional — Genuine Issued Values Only)</div>
              <div className="invoice-shipping-grid">
                <div className="field"><label>IRN</label><input className="input mono" value={statutory.irn || ''} onChange={(e) => setStatutory((s) => ({ ...s, irn: e.target.value }))} placeholder="64-char hash if issued" /></div>
                <div className="field"><label>Ack No</label><input className="input mono" value={statutory.ack_no || ''} onChange={(e) => setStatutory((s) => ({ ...s, ack_no: e.target.value }))} /></div>
                <div className="field"><label>Ack Date &amp; Time</label><input className="input mono" value={statutory.ack_date || ''} onChange={(e) => setStatutory((s) => ({ ...s, ack_date: e.target.value }))} placeholder="YYYY-MM-DD HH:mm:ss" /></div>
                <div className="field"><label>Signed e-Invoice QR Payload</label><input className="input mono" value={statutory.signed_qr || ''} onChange={(e) => setStatutory((s) => ({ ...s, signed_qr: e.target.value }))} placeholder="Official JWT/QR payload or data URI" /></div>
              </div>
            </div>

            <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>e-Way Bill &amp; Annexure Page</span>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                  <input type="checkbox" checked={Boolean(statutory.include_eway_annexure)} onChange={(e) => setStatutory((s) => ({ ...s, include_eway_annexure: e.target.checked }))} />
                  <span>Include e-Way Bill Annexure in PDF</span>
                </label>
              </div>
              <div className="invoice-shipping-grid">
                <div className="field"><label>e-Way Bill No</label><input className="input mono" value={statutory.eway_bill_no || ''} onChange={(e) => setStatutory((s) => ({ ...s, eway_bill_no: e.target.value }))} /></div>
                <div className="field"><label>Generated Date/Time</label><input className="input mono" value={statutory.eway_bill_date || ''} onChange={(e) => setStatutory((s) => ({ ...s, eway_bill_date: e.target.value }))} placeholder="YYYY-MM-DD HH:mm" /></div>
                <div className="field"><label>Generated By (GSTIN)</label><input className="input mono" value={statutory.generated_by || ''} onChange={(e) => setStatutory((s) => ({ ...s, generated_by: e.target.value.toUpperCase() }))} /></div>
                <div className="field"><label>Valid From</label><input className="input mono" value={statutory.valid_from || ''} onChange={(e) => setStatutory((s) => ({ ...s, valid_from: e.target.value }))} /></div>
                <div className="field"><label>Valid Until</label><input className="input mono" value={statutory.valid_to || ''} onChange={(e) => setStatutory((s) => ({ ...s, valid_to: e.target.value }))} /></div>
                <div className="field"><label>Transport Mode</label>
                  <select className="select" value={statutory.transport_mode || ''} onChange={(e) => setStatutory((s) => ({ ...s, transport_mode: e.target.value }))}>
                    <option value="">Select mode...</option><option value="1 - Road">1 - Road</option><option value="2 - Rail">2 - Rail</option><option value="3 - Air">3 - Air</option><option value="4 - Ship">4 - Ship</option>
                  </select>
                </div>
                <div className="field"><label>Approx Distance ({statutory.distance_unit || 'KM'})</label><input className="input mono" type="number" min={0} value={statutory.distance ?? ''} onChange={(e) => setStatutory((s) => ({ ...s, distance: e.target.value }))} /></div>
                <div className="field"><label>Supply / Sub-Supply Type</label><input className="input" value={statutory.sub_supply_type || ''} onChange={(e) => setStatutory((s) => ({ ...s, sub_supply_type: e.target.value }))} placeholder="e.g. Outward / Supply" /></div>
                <div className="field"><label>Transaction Type</label><input className="input" value={statutory.transaction_type || ''} onChange={(e) => setStatutory((s) => ({ ...s, transaction_type: e.target.value }))} placeholder="e.g. Regular / Bill To - Ship To" /></div>
                <div className="field"><label>Transporter Name</label><input className="input" value={statutory.transporter_name || ''} onChange={(e) => setStatutory((s) => ({ ...s, transporter_name: e.target.value }))} /></div>
                <div className="field"><label>Transporter ID / GSTIN</label><input className="input mono" value={statutory.transporter_id || ''} onChange={(e) => setStatutory((s) => ({ ...s, transporter_id: e.target.value.toUpperCase() }))} /></div>
                <div className="field"><label>Transport Doc No</label><input className="input" value={statutory.transport_doc_no || ''} onChange={(e) => setStatutory((s) => ({ ...s, transport_doc_no: e.target.value }))} /></div>
                <div className="field"><label>Transport Doc Date</label><input className="input mono" type="date" value={statutory.transport_doc_date || ''} onChange={(e) => setStatutory((s) => ({ ...s, transport_doc_date: e.target.value }))} /></div>
                <div className="field"><label>Departure "From" Place</label><input className="input" value={statutory.from_place || ''} onChange={(e) => setStatutory((s) => ({ ...s, from_place: e.target.value }))} /></div>
                <div className="field"><label>CEWB No (Consolidated)</label><input className="input mono" value={statutory.cewb_no || ''} onChange={(e) => setStatutory((s) => ({ ...s, cewb_no: e.target.value }))} /></div>
                <div className="field"><label>Official e-Way Bill QR</label><input className="input mono" value={statutory.eway_qr || ''} onChange={(e) => setStatutory((s) => ({ ...s, eway_qr: e.target.value }))} /></div>
              </div>
            </div>

            <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>Seller Bank &amp; Closing Overrides (Optional — Blank Uses Company Snapshot)</div>
              <div className="invoice-shipping-grid">
                <div className="field"><label>Bank Account Holder</label><input className="input" value={statutory.seller_bank_holder || ''} onChange={(e) => setStatutory((s) => ({ ...s, seller_bank_holder: e.target.value }))} placeholder={type === 'Purchase' ? 'Counterparty payee if applicable' : (company?.bank_account_holder || company?.name || '')} /></div>
                <div className="field"><label>Seller Bank Name</label><input className="input" value={statutory.seller_bank_name || ''} onChange={(e) => setStatutory((s) => ({ ...s, seller_bank_name: e.target.value }))} placeholder={type === 'Purchase' ? '' : (company?.bank_name || '')} /></div>
                <div className="field"><label>Seller Account No</label><input className="input mono" value={statutory.seller_bank_account || ''} onChange={(e) => setStatutory((s) => ({ ...s, seller_bank_account: e.target.value }))} placeholder={type === 'Purchase' ? '' : (company?.bank_account || '')} /></div>
                <div className="field"><label>Seller Branch</label><input className="input" value={statutory.seller_bank_branch || ''} onChange={(e) => setStatutory((s) => ({ ...s, seller_bank_branch: e.target.value }))} placeholder={type === 'Purchase' ? '' : (company?.bank_branch || '')} /></div>
                <div className="field"><label>Seller IFSC</label><input className="input mono" value={statutory.seller_bank_ifsc || ''} onChange={(e) => setStatutory((s) => ({ ...s, seller_bank_ifsc: e.target.value.toUpperCase() }))} placeholder={type === 'Purchase' ? '' : (company?.bank_ifsc || '')} /></div>
                <div className="field"><label>Jurisdiction Override</label><input className="input" value={statutory.jurisdiction_text || ''} onChange={(e) => setStatutory((s) => ({ ...s, jurisdiction_text: e.target.value }))} placeholder={company?.jurisdiction_text || company?.city || ''} /></div>
                <div className="field"><label>Authorised Signatory</label><input className="input" value={statutory.authorised_signatory || ''} onChange={(e) => setStatutory((s) => ({ ...s, authorised_signatory: e.target.value }))} placeholder={company?.authorised_signatory || ''} /></div>
                <div className="field"><label>Signatory Designation</label><input className="input" value={statutory.signatory_designation || ''} onChange={(e) => setStatutory((s) => ({ ...s, signatory_designation: e.target.value }))} placeholder={company?.signatory_designation || ''} /></div>
                <div className="field"><label>Declaration Override</label><input className="input" value={statutory.declaration_text || ''} onChange={(e) => setStatutory((s) => ({ ...s, declaration_text: e.target.value }))} placeholder={company?.declaration_text || ''} /></div>
                <div className="field"><label>Computer-Generated Note</label><input className="input" value={statutory.computer_generated_note || ''} onChange={(e) => setStatutory((s) => ({ ...s, computer_generated_note: e.target.value }))} placeholder={company?.computer_generated_note || ''} /></div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginTop: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={statutory.e_and_oe !== null && statutory.e_and_oe !== undefined ? Boolean(statutory.e_and_oe) : (company?.default_e_and_oe !== 0)} onChange={(e) => setStatutory((s) => ({ ...s, e_and_oe: e.target.checked }))} />
                <span>Include E. &amp; O.E.</span>
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Additional Notes & Summary */}
      <div className="invoice-notes-grid">
        <div className="card card-pad">
          <h2 className="card-title" style={{ marginBottom: 12 }}>
            Additional
          </h2>
          <div className="field">
            <label htmlFor="invoice-notes">Notes</label>
            <textarea id="invoice-notes"
              className="textarea"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="invoice-terms-conditions">Terms & Conditions</label>
            <textarea id="invoice-terms-conditions"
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
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 6, padding: '6px 0', alignItems: 'center' }}>
            <input className="input" style={{ fontSize: 12, padding: '4px 6px' }} placeholder="Other charges label" value={statutory.other_charges_label || ''} onChange={(e) => setStatutory((s) => ({ ...s, other_charges_label: e.target.value }))} />
            <input className="input mono" type="number" step="0.01" style={{ fontSize: 12, padding: '4px 6px', textAlign: 'right' }} placeholder="0.00" value={statutory.other_charges ?? ''} onChange={(e) => setStatutory((s) => ({ ...s, other_charges: e.target.value }))} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontSize: 13, alignItems: 'center', gap: 8 }}>
            <span style={{ color: 'var(--stone)' }}>Round-off (±)</span>
            <input className="input mono" type="number" step="0.01" style={{ fontSize: 12, padding: '4px 6px', textAlign: 'right', width: 110 }} placeholder="0.00" value={statutory.round_off ?? ''} onChange={(e) => setStatutory((s) => ({ ...s, round_off: e.target.value }))} />
          </div>
          {taxGroups.length > 0 && (
            <div style={{ borderTop: '1px solid var(--line)', paddingTop: 8, marginTop: 8, marginBottom: 8 }}>
              <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--stone)', marginBottom: 6 }}>
                Tax Rate Breakdown
              </div>
              {taxGroups.map((g) => (
                <div key={g.label} style={{ fontSize: 11, fontFamily: 'var(--font-mono)', marginBottom: 4, padding: '4px 6px', background: 'var(--paper-hover, rgba(0,0,0,0.02))', borderRadius: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                    <span>{g.label}</span>
                    <span>₹{formatNum(g.total)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--stone)', fontSize: 10 }}>
                    <span>Taxable: ₹{formatNum(g.taxable)}</span>
                    <span>{g.componentDetails}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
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

      </fieldset>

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
          if (c?.state_code && type !== 'Purchase') setPlaceOfSupply(c.state_code);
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
        type={toast?.type || 'success'}
      />
    </div>
  );
}
