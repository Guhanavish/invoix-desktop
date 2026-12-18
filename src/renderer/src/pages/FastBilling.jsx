import React, { useState, useEffect, useRef } from 'react';
import {
  Search, Plus, Minus, Trash2, Printer, Zap, CheckCircle2,
  AlertCircle, ShoppingCart, User, CreditCard, RotateCcw, HelpCircle, X
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import ThermalReceipt from '../components/ThermalReceipt';
import ConfirmDialog from '../components/ConfirmDialog';
import { todayLocal } from '../lib/date';

const DRAFT_KEY = 'fastBillingDraft';

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function fmt(n) {
  return Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function readOperatorName() {
  try {
    const raw = localStorage.getItem('eip_user');
    if (raw) {
      const user = JSON.parse(raw);
      return user?.name || user?.email || '';
    }
  } catch { /* ignore malformed local state */ }
  return '';
}

function readDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Exact barcode/name/HSN hit first, then prefix, then substring matches. */
function findProductMatches(products, rawQuery) {
  const query = String(rawQuery || '').toLowerCase().trim();
  if (!query) return [];
  const fields = (product) => [product.barcode, product.name, product.hsn_code]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());
  const exact = products.filter((product) => fields(product).some((value) => value === query));
  if (exact.length) return exact;
  const prefix = products.filter((product) => fields(product).some((value) => value.startsWith(query)));
  if (prefix.length) return prefix;
  return products.filter((product) => fields(product).some((value) => value.includes(query)));
}

export default function FastBilling() {
  const [restoredDraft] = useState(readDraft);
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [company, setCompany] = useState(null);
  const [mastersLoading, setMastersLoading] = useState(true);
  const companyId = Number(localStorage.getItem('activeCompanyId')) || 1;
  const [quote, setQuote] = useState(null);
  const [quoteVersion, setQuoteVersion] = useState(0);
  const [submissionId, setSubmissionId] = useState(restoredDraft?.submissionId || '');
  const settling = useRef(false);
  const [cart, setCart] = useState(() => (Array.isArray(restoredDraft?.cart) ? restoredDraft.cart : []));
  const [barcodeQuery, setBarcodeQuery] = useState('');
  const [barcodeMatches, setBarcodeMatches] = useState([]);
  const [barcodeQueryEcho, setBarcodeQueryEcho] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState(restoredDraft?.selectedCustomerId || '');
  const [customerName, setCustomerName] = useState(restoredDraft?.customerName || 'Counter Customer');
  const [customerPhone, setCustomerPhone] = useState(restoredDraft?.customerPhone || '');
  const [customerGstin, setCustomerGstin] = useState(restoredDraft?.customerGstin || '');
  const [paymentMode, setPaymentMode] = useState(restoredDraft?.paymentMode || 'Cash');
  const [tenderedAmount, setTenderedAmount] = useState('');
  const [overallDiscount, setOverallDiscount] = useState(() => Number(restoredDraft?.overallDiscount) || 0);
  const [showQuickCreate, setShowQuickCreate] = useState(false);
  const [unknownBarcode, setUnknownBarcode] = useState('');
  const [newProdName, setNewProdName] = useState('');
  const [newProdPrice, setNewProdPrice] = useState('');
  const [newProdGst, setNewProdGst] = useState('18');
  const [newProdHsn, setNewProdHsn] = useState('');
  const [quickCreateError, setQuickCreateError] = useState('');
  const [creatingProduct, setCreatingProduct] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);
  const [receiptInvoice, setReceiptInvoice] = useState(null);
  const [receiptPaymentInfo, setReceiptPaymentInfo] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [showShortcuts, setShowShortcuts] = useState(false);

  const barcodeInputRef = useRef(null);
  const lastKeyTimeRef = useRef(0);
  const scanBufferRef = useRef('');

  // Load masters
  useEffect(() => {
    let active = true;
    const loadMasters = async () => {
      try {
        const [comp, prods, custs] = await Promise.all([
          window.electronAPI?.getCompany?.(companyId),
          window.electronAPI?.getProducts?.(''),
          window.electronAPI?.getCustomers?.(''),
        ]);
        if (!active) return;
        if (comp) setCompany(comp);
        if (prods) setProducts(prods);
        if (custs) setCustomers(custs);
      } catch (err) {
        if (active) setSaveError('Could not load the product catalogue. Reopen Fast Billing to try again.');
      } finally {
        if (active) setMastersLoading(false);
      }
    };
    loadMasters();
    return () => { active = false; };
  }, [companyId]);

  // Persist the in-progress sale so leaving the page does not lose it.
  useEffect(() => {
    try {
      if (!cart.length) {
        localStorage.removeItem(DRAFT_KEY);
        return;
      }
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        cart,
        submissionId,
        selectedCustomerId,
        customerName,
        customerPhone,
        customerGstin,
        paymentMode,
        overallDiscount,
        savedAt: new Date().toISOString(),
      }));
    } catch { /* storage full or unavailable: billing still works */ }
  }, [cart, submissionId, selectedCustomerId, customerName, customerPhone, customerGstin, paymentMode, overallDiscount]);

  const dialogOpen = showQuickCreate || showShortcuts || Boolean(receiptInvoice) || clearConfirm;

  // Autofocus the scanner only while no dialog owns the screen.
  useEffect(() => {
    if (dialogOpen) return;
    barcodeInputRef.current?.focus();
  }, [dialogOpen]);

  // Global scanner detection (scanner emits keys < 50ms apart followed by Enter)
  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      // Don't intercept if typing in a modal or input other than barcodeInput
      const activeEl = document.activeElement;
      const isInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');

      // While any dialog is open only its own dismissal keys apply; POS
      // shortcuts must not steal focus or settle a sale behind it.
      if (dialogOpen || settling.current) {
        if (e.key === 'Escape') {
          if (showQuickCreate) setShowQuickCreate(false);
          else if (showShortcuts) setShowShortcuts(false);
        }
        return;
      }

      // Function keys
      if (e.key === 'F2') {
        e.preventDefault();
        barcodeInputRef.current?.focus();
        return;
      }
      if (e.key === 'F4') {
        e.preventDefault();
        document.getElementById('pos-customer-input')?.focus();
        return;
      }
      if (e.key === 'F8') {
        e.preventDefault();
        document.getElementById('pos-discount-input')?.focus();
        return;
      }
      if (e.key === 'F9') {
        e.preventDefault();
        handleSettleExact();
        return;
      }
      if (e.key === 'F10') {
        e.preventDefault();
        handleSettleAndSave();
        return;
      }
      if (e.key === 'Escape') {
        return;
      }

      if (isInput) return;
      // Barcode scanner listener
      const now = Date.now();
      const elapsed = now - lastKeyTimeRef.current;
      lastKeyTimeRef.current = now;

      if (e.key === 'Enter') {
        if (scanBufferRef.current.length > 2 && elapsed < 80) {
          // Scanner hardware buffered scan
          e.preventDefault();
          handleBarcodeScanned(scanBufferRef.current.trim());
          scanBufferRef.current = '';
        }
      } else if (e.key.length === 1) {
        if (elapsed < 80) {
          scanBufferRef.current += e.key;
        } else {
          scanBufferRef.current = e.key;
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  });

  const handleBarcodeScanned = (code) => {
    if (!code) return;
    if (mastersLoading) {
      setSaveError('The product catalogue is still loading. Try again in a moment.');
      return;
    }
    const matches = findProductMatches(products, code);
    if (matches.length === 1) {
      addProductToCart(matches[0]);
      setBarcodeMatches([]);
      return;
    }
    if (matches.length > 1) {
      // Several plausible items: let the operator pick instead of guessing
      // or offering to create a duplicate.
      setBarcodeMatches(matches);
      setBarcodeQueryEcho(code);
      return;
    }
    setBarcodeMatches([]);
    setUnknownBarcode(code);
    setNewProdName(code);
    setNewProdPrice('');
    setNewProdGst('18');
    setNewProdHsn('');
    setQuickCreateError('');
    setShowQuickCreate(true);
  };

  const handleBarcodeFormSubmit = (e) => {
    e.preventDefault();
    if (!barcodeQuery.trim()) return;
    handleBarcodeScanned(barcodeQuery.trim());
    setBarcodeQuery('');
  };

  const addProductToCart = (prod) => {
    setCart(previous => {
      if (previous.some(item => item.product_id === prod.id)) {
        return previous.map(item => item.product_id === prod.id ? { ...item, quantity: item.quantity + 1 } : item);
      }
      return [...previous, {
        product_id: prod.id, description: prod.name, hsn_code: prod.hsn_code || '',
        quantity: 1, unit: prod.unit || 'Nos', rate: Number(prod.price) || 0,
        gst_rate: Number(prod.gst_rate) || 0, cess_rate: Number(prod.cess) || 0,
      }];
    });
  };

  const updateQuantity = (index, delta) => {
    setCart(previous => previous.map((item, i) => i === index ?
      { ...item, quantity: Math.max(1, item.quantity + delta) } : item));
  };

  const removeItem = (idx) => {
    setCart((prev) => prev.filter((_, i) => i !== idx));
  };

  const clearCart = () => {
    setCart([]);
    setSubmissionId('');
    setOverallDiscount(0);
    setTenderedAmount('');
    setSaveError('');
    setBarcodeMatches([]);
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
  };

  const requestClearCart = () => {
    if (!cart.length) {
      clearCart();
      return;
    }
    setClearConfirm(true);
  };

  const handleCreateUnknownProduct = async (e) => {
    e.preventDefault();
    if (creatingProduct) return;
    if (!newProdName.trim() || !newProdPrice) {
      setQuickCreateError('Enter a product name and a price.');
      return;
    }

    setCreatingProduct(true);
    setQuickCreateError('');
    try {
      const created = await window.electronAPI?.createProduct?.({
        name: newProdName.trim(),
        description: '',
        price: parseFloat(newProdPrice) || 0,
        gst_rate: parseFloat(newProdGst) || 0,
        hsn_code: newProdHsn.trim(),
        unit: 'Nos',
        barcode: unknownBarcode.trim(),
        // Opening stock is a deliberate inventory decision, not a side
        // effect of billing at the counter.
        stock_quantity: 0,
      });

      if (!created?.id) throw new Error('The product could not be created.');
      setProducts((prev) => [...prev, created]);
      addProductToCart(created);
      setShowQuickCreate(false);
      setUnknownBarcode('');
    } catch (err) {
      // Keep the dialog open with the typed values so the operator can fix it.
      setQuickCreateError(err?.message || 'Failed to create the product.');
    } finally {
      setCreatingProduct(false);
    }
  };

  const today = todayLocal();
  const supplyState = company?.state_code || '';
  const quoteRequest = React.useMemo(() => ({
    company_id: companyId, invoice_date: today, place_of_supply: supplyState, items: cart,
  }), [companyId, today, supplyState, cart]);
  useEffect(() => {
    if (!cart.length || !company) return;
    let current = true;
    window.electronAPI.quoteCounterSale(quoteRequest)
      .then(result => { if (current) setQuote({ request: quoteRequest, result }); })
      .catch(error => { if (current) setQuote({ request: quoteRequest, error: error.message }); });
    return () => { current = false; };
  }, [quoteRequest, quoteVersion, company, cart.length]);
  const prices = quote?.request === quoteRequest ? quote.result : null;
  const quoteError = quote?.request === quoteRequest ? quote.error : '';
  const lastGoodPrices = useRef(null);
  useEffect(() => {
    if (prices) lastGoodPrices.current = prices;
  }, [prices]);
  // Keep the previous totals on screen (flagged as updating) instead of
  // flashing ₹0.00 on every cart change while the new quote is in flight.
  const shownPrices = prices || (!quoteError && cart.length ? lastGoodPrices.current : null);
  const isRecalculating = cart.length > 0 && !prices && !quoteError;
  const subTotal = shownPrices?.subTotal || 0;
  const taxTotal = shownPrices ? shownPrices.cgstTotal + shownPrices.sgstTotal + shownPrices.igstTotal + shownPrices.cessTotal : 0;
  const discountVal = round2(overallDiscount);
  const shownGrandTotal = Math.max(0, round2((shownPrices?.grandTotal || 0) - discountVal));
  // Settlement must use the fresh quote only; the stale display never posts.
  const grandTotal = Math.max(0, round2((prices?.grandTotal || 0) - discountVal));
  const changeDue = tenderedAmount ? Math.max(0, round2(Number(tenderedAmount) - shownGrandTotal)) : 0;

  const handleSettleExact = () => {
    if (!prices) return; // never fill an exact amount from a stale quote
    setTenderedAmount(String(grandTotal));
  };

  const handleCustomerSelect = (e) => {
    const cid = e.target.value;
    setSelectedCustomerId(cid);
    if (!cid) {
      setCustomerName('Counter Customer');
      setCustomerPhone('');
      setCustomerGstin('');
      return;
    }
    const c = customers.find((x) => String(x.id) === String(cid));
    if (c) {
      setCustomerName(c.name);
      setCustomerPhone(c.phone || '');
      setCustomerGstin(c.gstin || '');
    }
  };

  const handleSettleAndSave = async () => {
    if (settling.current || receiptInvoice || showQuickCreate || showShortcuts || clearConfirm) return;
    if (!prices || !cart.length) {
      setSaveError(quoteError || (cart.length ? 'Calculating the cart total.' : 'Add an item before settling.'));
      return;
    }
    if (discountVal < 0 || discountVal > prices.grandTotal) {
      setSaveError('Discount must be between zero and the cart total.');
      return;
    }
    if (paymentMode === 'Cash' && tenderedAmount !== '' && Number(tenderedAmount) < grandTotal) {
      setSaveError('Cash tendered is less than the total.');
      return;
    }
    settling.current = true;
    setSaving(true);
    setSaveError('');
    try {
      const sid = submissionId || crypto.randomUUID();
      if (!submissionId) setSubmissionId(sid);
      const created = await window.electronAPI.createInvoice({
        ...quoteRequest, submission_id: sid, type: 'Sales',
        customer_id: Number(selectedCustomerId) || null, customer_name: customerName.trim() || 'Counter Customer',
        customer_phone: customerPhone.trim(), supply_type: customerGstin ? 'B2B' : 'B2C',
        counter_sale: { discount: discountVal, mode: paymentMode, tendered: tenderedAmount || grandTotal, expectedTotal: grandTotal },
        mode_terms_of_payment: paymentMode, notes: 'Counter sale',
      });
      const receipt = await window.electronAPI.getInvoice(created.id);
      if (!receipt) throw new Error('The saved receipt could not be opened. Retry to retrieve it.');
      setReceiptInvoice(receipt);
      setReceiptPaymentInfo({ mode: paymentMode, tendered: tenderedAmount || String(grandTotal), operator: readOperatorName() });
      clearCart();
    } catch (err) {
      setQuote(null);
      setQuoteVersion(version => version + 1);
      console.error('Failed saving POS invoice:', err);
      setSaveError(err.message || 'Error settling invoice');
    } finally {
      settling.current = false;
      setSaving(false);
    }
  };

  return (
    <div inert={saving} className="page pos-workspace">
      <PageHeader icon={Zap} title="Fast Billing" subtitle="Scan items, settle the sale and print a receipt."
        actions={<>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowShortcuts(true)}>
            <HelpCircle size={14} /> Shortcuts
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={requestClearCart} disabled={!cart.length}>
            <RotateCcw size={14} /> Clear cart
          </button>
        </>} />

      {(saveError || quoteError) && (
        <div style={{ padding: '8px 14px', borderRadius: 8, background: 'var(--accent-soft)', color: 'var(--warn-ink)', fontSize: 12, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
          <AlertCircle size={15} color="var(--accent)" />
          <span>{saveError || quoteError}</span>
        </div>
      )}

      {/* Main Grid: Left Scanner & Cart, Right Settlement */}
      <div className="pos-layout">
        {/* Left Column: Barcode Entry & Cart Items */}
        <div className="pos-cart">
          {/* Scanner Input Bar */}
          <form onSubmit={handleBarcodeFormSubmit} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <input
                ref={barcodeInputRef}
                className="input"
                aria-label="Scan barcode or search items" value={barcodeQuery}
                onChange={(e) => { setBarcodeQuery(e.target.value); if (barcodeMatches.length) setBarcodeMatches([]); }}
                placeholder="Scan barcode or type item name / HSN (F2)..."
                style={{ paddingLeft: 34, fontSize: 14, fontFamily: 'var(--font-mono)' }}
                autoComplete="off"
              />
              <Search size={16} color="var(--stone)" style={{ position: 'absolute', left: 10, top: 11 }} />
            </div>
            <button type="submit" className="btn btn-primary" style={{ padding: '0 16px' }}>
              Add Item
            </button>
          </form>

          {/* Ambiguous barcode/search matches: pick one, never auto-create a duplicate */}
          {barcodeMatches.length > 0 && (
            <div className="card" style={{ padding: 10, marginBottom: 12, display: 'grid', gap: 4 }} aria-label={`Matches for ${barcodeQueryEcho}`}>
              <div style={{ fontSize: 11, color: 'var(--stone)' }}>
                {barcodeMatches.length} matches for “{barcodeQueryEcho}” — pick the item:
              </div>
              {barcodeMatches.slice(0, 8).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ justifyContent: 'space-between', width: '100%' }}
                  onClick={() => { addProductToCart(p); setBarcodeMatches([]); }}
                >
                  <span>{p.name}</span>
                  <span className="mono" style={{ fontSize: 11 }}>
                    {p.hsn_code ? `HSN ${p.hsn_code} · ` : ''}₹{fmt(p.price)}
                  </span>
                </button>
              ))}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBarcodeMatches([])}>
                Dismiss
              </button>
            </div>
          )}

          {/* Quick Product Chips */}
          <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 8, marginBottom: 8 }}>
            {products.slice(0, 6).map((p) => (
              <button
                key={p.id}
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => addProductToCart(p)}
                style={{ whiteSpace: 'nowrap', fontSize: 11, background: 'var(--paper-2)', border: '1px solid var(--line)' }}
              >
                + {p.name} (₹{p.price})
              </button>
            ))}
          </div>

          {/* Cart Table */}
          <div className="card pos-cart-lines">
            {cart.length === 0 ? (
              <div style={{ height: '100%', display: 'grid', placeItems: 'center', color: 'var(--stone)', textAlign: 'center', padding: 20 }}>
                <div>
                  <ShoppingCart size={36} color="var(--stone-light)" style={{ margin: '0 auto 8px' }} />
                  <div style={{ fontWeight: 600, fontSize: 14 }}>Cart is empty</div>
                  <div style={{ fontSize: 12, marginTop: 4 }}>Scan a barcode or type above to start billing</div>
                </div>
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead style={{ position: 'sticky', top: 0, background: 'var(--paper-2)', borderBottom: '1px solid var(--line)', zIndex: 1 }}>
                  <tr>
                    <th style={{ textAlign: 'left', padding: '10px 12px' }}>Item</th>
                    <th style={{ textAlign: 'center', width: 90 }}>Qty</th>
                    <th style={{ textAlign: 'right', width: 80 }}>Rate</th>
                    <th style={{ textAlign: 'right', width: 70 }}>Tax%</th>
                    <th style={{ textAlign: 'right', width: 90 }}>Total</th>
                    <th style={{ width: 40 }}></th>
                  </tr>
                </thead>
                <tbody>
                  {cart.map((item, idx) => {
                    const it = prices?.processedItems[idx] || item;
                    return (
                    <tr key={it.product_id || idx} style={{ borderBottom: '1px solid var(--line-faint)' }}>
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ fontWeight: 600 }}>{it.description}</div>
                        {it.hsn_code && <div style={{ fontSize: 10, color: 'var(--stone)', fontFamily: 'var(--font-mono)' }}>HSN: {it.hsn_code}</div>}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }}>
                          <button
                            type="button"
                            onClick={() => updateQuantity(idx, -1)}
                            style={{ padding: '2px 6px', background: 'var(--paper-2)', border: 'none', cursor: 'pointer' }}
                          >
                            <Minus size={12} />
                          </button>
                          <span style={{ padding: '2px 8px', fontFamily: 'var(--font-mono)', fontWeight: 600, fontSize: 12 }}>
                            {it.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQuantity(idx, 1)}
                            style={{ padding: '2px 6px', background: 'var(--paper-2)', border: 'none', cursor: 'pointer' }}
                          >
                            <Plus size={12} />
                          </button>
                        </div>
                      </td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>₹{fmt(it.rate)}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontSize: 11 }}>{it.gst_rate}%</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 700 }}>₹{prices ? fmt(it.total) : '…'}</td>
                      <td style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => removeItem(idx)}
                          style={{ padding: 4, color: 'var(--danger)' }}
                          title="Remove item"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Right Column: Customer, Discount & Settlement */}
        <div className="pos-settlement">
          {/* Customer Card */}
          <div className="card" style={{ padding: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--stone)', marginBottom: 8 }}>
              <User size={14} /> Customer (F4)
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              <select
                aria-label="Choose customer" id="pos-customer-input"
                className="input"
                value={selectedCustomerId}
                onChange={handleCustomerSelect}
                style={{ fontSize: 12 }}
              >
                <option value="">Counter Cash Customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} {c.phone ? `(${c.phone})` : ''}</option>
                ))}
              </select>
              {!selectedCustomerId && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    aria-label="Counter customer name" value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Customer Name"
                    style={{ fontSize: 11 }}
                  />
                  <input
                    className="input"
                    aria-label="Customer mobile number" value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="Mobile No"
                    style={{ fontSize: 11, width: 110 }}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Payment & Settlement Card */}
          <div className="card" style={{ padding: 14, flex: 1, display: 'flex', flexDirection: 'column' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--stone)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
              <CreditCard size={14} /> Settlement
            </div>

            {/* Payment Mode Selector */}
            <div className="seg" role="group" aria-label="Payment mode" style={{ marginBottom: 12 }}>
              {['Cash', 'UPI', 'Card'].map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={paymentMode === mode}
                  onClick={() => setPaymentMode(mode)}
                  style={{
                    fontSize: 11,
                    padding: '4px 8px',
                    ...(paymentMode === mode ? { background: 'var(--ink)', color: 'var(--paper)' } : null),
                  }}
                >
                  {mode}
                </button>
              ))}
            </div>

            {/* Discount field */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontSize: 12, color: 'var(--stone)' }}>Bill Discount (₹) (F8)</span>
              <input
                aria-label="Bill discount in rupees" id="pos-discount-input"
                type="number"
                min="0"
                className="input"
                value={overallDiscount || ''}
                onChange={(e) => setOverallDiscount(parseFloat(e.target.value) || 0)}
                placeholder="0.00"
                style={{ width: 90, textAlign: 'right', fontSize: 12, fontFamily: 'var(--font-mono)' }}
              />
            </div>

            {/* Tendered calculator */}
            {paymentMode === 'Cash' && (
              <div style={{ background: 'var(--paper-2)', padding: 10, borderRadius: 8, border: '1px solid var(--line)', marginBottom: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>Tendered</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <input
                      type="number"
                      className="input"
                      aria-label="Cash tendered in rupees" value={tenderedAmount}
                      onChange={(e) => setTenderedAmount(e.target.value)}
                      placeholder={String(shownGrandTotal)}
                      style={{ width: 100, textAlign: 'right', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                    />
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={handleSettleExact}
                      disabled={!prices}
                      style={{ fontSize: 10, padding: '2px 6px' }}
                      title="Exact amount (F9)"
                    >
                      Exact (F9)
                    </button>
                  </div>
                </div>
                {changeDue > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: 'var(--success)' }}>
                    <span>Change to Return:</span>
                    <span style={{ fontFamily: 'var(--font-mono)' }}>₹{fmt(changeDue)}</span>
                  </div>
                )}
              </div>
            )}

            {/* Totals Summary */}
            <div style={{ marginTop: 'auto', borderTop: '1px solid var(--line)', paddingTop: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--stone)', marginBottom: 4 }}>
                <span>Subtotal ({cart.length} items):</span>
                <span style={{ fontFamily: 'var(--font-mono)' }}>₹{fmt(subTotal)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--stone)', marginBottom: 4 }}>
                <span>Total Tax (GST):</span>
                <span style={{ fontFamily: 'var(--font-mono)' }}>₹{fmt(taxTotal)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 18, fontWeight: 800, marginTop: 8, color: 'var(--ink)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  Total:
                  {isRecalculating && <span className="badge badge-neutral" style={{ fontSize: 9 }}>Updating…</span>}
                </span>
                <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent)' }}>₹{fmt(shownGrandTotal)}</span>
              </div>
            </div>

            {/* Settle Action Buttons */}
            <div style={{ display: 'grid', gap: 6, marginTop: 14 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleSettleAndSave}
                disabled={saving || !prices || cart.length === 0}
                style={{ padding: '12px', fontSize: 14, fontWeight: 700, display: 'flex', justifyContent: 'center', gap: 8 }}
              >
                <CheckCircle2 size={16} /> {saving ? 'Settling…' : 'Settle & Show Receipt (F10)'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Product Creation Dialog */}
      {showQuickCreate && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: 16 }}>
          <div className="card" role="dialog" aria-modal="true" aria-label="Create product for unknown barcode" style={{ maxWidth: 360, width: '100%', padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>Unknown Barcode: {unknownBarcode}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowQuickCreate(false)} style={{ padding: 4 }}>
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleCreateUnknownProduct} style={{ display: 'grid', gap: 10 }}>
              {quickCreateError && (
                <div role="alert" style={{ padding: '8px 10px', borderRadius: 6, background: 'var(--danger-soft)', color: 'var(--danger)', fontSize: 12 }}>
                  {quickCreateError}
                </div>
              )}
              <div className="field">
                <label style={{ fontSize: 11 }}>Product Name</label>
                <input
                  className="input"
                  value={newProdName}
                  onChange={(e) => setNewProdName(e.target.value)}
                  placeholder="e.g. Milk 1L or Item Name"
                  required
                  autoFocus
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="field">
                  <label style={{ fontSize: 11 }}>Price (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="input"
                    value={newProdPrice}
                    onChange={(e) => setNewProdPrice(e.target.value)}
                    placeholder="0.00"
                    required
                  />
                </div>
                <div className="field">
                  <label style={{ fontSize: 11 }}>GST %</label>
                  <select
                    className="input"
                    value={newProdGst}
                    onChange={(e) => setNewProdGst(e.target.value)}
                  >
                    <option value="0">0%</option>
                    <option value="5">5%</option>
                    <option value="12">12%</option>
                    <option value="18">18%</option>
                    <option value="28">28%</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label style={{ fontSize: 11 }}>HSN / SAC (Optional)</label>
                <input
                  className="input"
                  value={newProdHsn}
                  onChange={(e) => setNewProdHsn(e.target.value)}
                  placeholder="e.g. 0401"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowQuickCreate(false)} disabled={creatingProduct}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={creatingProduct}>
                  {creatingProduct ? 'Saving…' : 'Save & Add to Cart'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Keyboard Shortcuts Help Dialog */}
      {showShortcuts && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: 16 }}>
          <div className="card" role="dialog" aria-modal="true" aria-label="POS keyboard shortcuts" style={{ maxWidth: 320, width: '100%', padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>POS Keyboard Shortcuts</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowShortcuts(false)} style={{ padding: 4 }}>
                <X size={15} />
              </button>
            </div>
            <div style={{ display: 'grid', gap: 6, fontSize: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><kbd className="badge">F2</kbd><span>Focus Scanner / Search</span></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><kbd className="badge">F4</kbd><span>Select Customer</span></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><kbd className="badge">F8</kbd><span>Bill Discount</span></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><kbd className="badge">F9</kbd><span>Exact Cash Tendered</span></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><kbd className="badge">F10</kbd><span>Settle &amp; Show Receipt</span></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><kbd className="badge">Esc</kbd><span>Close / Cancel</span></div>
            </div>
          </div>
        </div>
      )}

      {/* Thermal Receipt Output Component */}
      {receiptInvoice && (
        <ThermalReceipt
          invoice={receiptInvoice}
          company={company}
          paymentInfo={receiptPaymentInfo}
          onClose={() => setReceiptInvoice(null)}
        />
      )}

      <ConfirmDialog
        open={clearConfirm}
        title="Clear the cart?"
        message="This discards the in-progress sale. It cannot be undone."
        confirmLabel="Clear cart"
        danger
        onConfirm={() => { setClearConfirm(false); clearCart(); }}
        onCancel={() => setClearConfirm(false)}
      />
    </div>
  );
}
