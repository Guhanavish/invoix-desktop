import React, { useState, useEffect, useRef } from 'react';
import {
  Search, Plus, Minus, Trash2, Printer, Zap, CheckCircle2,
  AlertCircle, ShoppingCart, User, CreditCard, RotateCcw, HelpCircle, X
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import ThermalReceipt from '../components/ThermalReceipt';

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function fmt(n) {
  return Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function FastBilling() {
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [company, setCompany] = useState(null);
  const companyId = Number(localStorage.getItem('activeCompanyId')) || 1;
  const [quote, setQuote] = useState(null);
  const [quoteVersion, setQuoteVersion] = useState(0);
  const submissionId = useRef('');
  const settling = useRef(false);
  const [cart, setCart] = useState([]);
  const [barcodeQuery, setBarcodeQuery] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('Counter Customer');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [paymentMode, setPaymentMode] = useState('Cash');
  const [tenderedAmount, setTenderedAmount] = useState('');
  const [overallDiscount, setOverallDiscount] = useState(0);
  const [showQuickCreate, setShowQuickCreate] = useState(false);
  const [unknownBarcode, setUnknownBarcode] = useState('');
  const [newProdName, setNewProdName] = useState('');
  const [newProdPrice, setNewProdPrice] = useState('');
  const [newProdGst, setNewProdGst] = useState('18');
  const [newProdHsn, setNewProdHsn] = useState('');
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
      }
    };
    loadMasters();
    return () => { active = false; };
  }, [companyId]);

  // Autofocus scanner input
  useEffect(() => {
    if (barcodeInputRef.current) {
      barcodeInputRef.current.focus();
    }
  }, [showQuickCreate, receiptInvoice]);

  // Global scanner detection (scanner emits keys < 50ms apart followed by Enter)
  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      // Don't intercept if typing in a modal or input other than barcodeInput
      const activeEl = document.activeElement;
      const isInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');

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
        if (showQuickCreate) {
          setShowQuickCreate(false);
        } else if (showShortcuts) {
          setShowShortcuts(false);
        } else if (receiptInvoice) {
          setReceiptInvoice(null);
        }
        return;
      }

      if (isInput || showQuickCreate || showShortcuts || receiptInvoice || settling.current) return;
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
    const query = code.toLowerCase().trim();
    // Look up by barcode, then SKU/name
    const found = products.find(
      (p) => (p.barcode && p.barcode.toLowerCase() === query) ||
             (p.name && p.name.toLowerCase() === query) ||
             (p.hsn_code && p.hsn_code.toLowerCase() === query)
    );

    if (found) {
      addProductToCart(found);
    } else {
      setUnknownBarcode(code);
      setNewProdName(code);
      setNewProdPrice('');
      setNewProdGst('18');
      setNewProdHsn('');
      setShowQuickCreate(true);
    }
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
    submissionId.current = '';
    setOverallDiscount(0);
    setTenderedAmount('');
    setSaveError('');
  };

  const handleCreateUnknownProduct = async (e) => {
    e.preventDefault();
    if (!newProdName.trim() || !newProdPrice) return;

    try {
      const created = await window.electronAPI?.createProduct?.({
        name: newProdName.trim(),
        description: '',
        price: parseFloat(newProdPrice) || 0,
        gst_rate: parseFloat(newProdGst) || 0,
        hsn_code: newProdHsn.trim(),
        unit: 'Nos',
        barcode: unknownBarcode.trim(),
        stock_quantity: 100,
      });

      if (created) {
        setProducts((prev) => [...prev, created]);
        addProductToCart(created);
      }
      setShowQuickCreate(false);
      setUnknownBarcode('');
    } catch (err) {
      console.error('Failed creating quick product:', err);
    }
  };

  const today = new Date().toLocaleDateString('en-CA');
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
  const subTotal = prices?.subTotal || 0;
  const taxTotal = prices ? prices.cgstTotal + prices.sgstTotal + prices.igstTotal + prices.cessTotal : 0;
  const discountVal = round2(overallDiscount);
  const grandTotal = Math.max(0, round2((prices?.grandTotal || 0) - discountVal));
  const changeDue = tenderedAmount ? Math.max(0, round2(Number(tenderedAmount) - grandTotal)) : 0;

  const handleSettleExact = () => {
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
    if (settling.current || receiptInvoice || showQuickCreate || showShortcuts) return;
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
      submissionId.current ||= crypto.randomUUID();
      const created = await window.electronAPI.createInvoice({
        ...quoteRequest, submission_id: submissionId.current, type: 'Sales',
        customer_id: Number(selectedCustomerId) || null, customer_name: customerName.trim() || 'Counter Customer',
        customer_phone: customerPhone.trim(), supply_type: customerGstin ? 'B2B' : 'B2C',
        counter_sale: { discount: discountVal, mode: paymentMode, tendered: tenderedAmount || grandTotal, expectedTotal: grandTotal },
        mode_terms_of_payment: paymentMode, notes: 'Counter sale',
      });
      const receipt = await window.electronAPI.getInvoice(created.id);
      if (!receipt) throw new Error('The saved receipt could not be opened. Retry to retrieve it.');
      setReceiptInvoice(receipt);
      setReceiptPaymentInfo({ mode: paymentMode, tendered: tenderedAmount || String(grandTotal) });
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
          <button type="button" className="btn btn-ghost btn-sm" onClick={clearCart} disabled={!cart.length}>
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
                onChange={(e) => setBarcodeQuery(e.target.value)}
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
                  aria-selected={paymentMode === mode}
                  onClick={() => setPaymentMode(mode)}
                  style={{ fontSize: 11, padding: '4px 8px' }}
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
                      placeholder={String(grandTotal)}
                      style={{ width: 100, textAlign: 'right', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                    />
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={handleSettleExact}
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
                <span>Total:</span>
                <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent)' }}>₹{fmt(grandTotal)}</span>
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
                <CheckCircle2 size={16} /> Settle & Print Receipt (F10)
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Product Creation Dialog */}
      {showQuickCreate && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: 16 }}>
          <div className="card" style={{ maxWidth: 360, width: '100%', padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>Unknown Barcode: {unknownBarcode}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowQuickCreate(false)} style={{ padding: 4 }}>
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleCreateUnknownProduct} style={{ display: 'grid', gap: 10 }}>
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
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowQuickCreate(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  Save & Add to Cart
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Keyboard Shortcuts Help Dialog */}
      {showShortcuts && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: 16 }}>
          <div className="card" style={{ maxWidth: 320, width: '100%', padding: 20 }}>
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
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><kbd className="badge">F10</kbd><span>Settle & Print Receipt</span></div>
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
    </div>
  );
}
