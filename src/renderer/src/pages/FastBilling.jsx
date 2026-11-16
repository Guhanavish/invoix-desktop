import React, { useState, useEffect, useRef } from 'react';
import {
  Search, Plus, Minus, Trash2, Printer, Zap, CheckCircle2,
  AlertCircle, ShoppingCart, User, CreditCard, RotateCcw, HelpCircle, X
} from 'lucide-react';
import ThermalReceipt from '../components/ThermalReceipt';

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function calculateLineTax({ taxableValue = 0, gstRate = 0, cessRate = 0, isInterState = false, isRcm = false } = {}) {
  const taxable = round2(taxableValue);
  const gst = Number(gstRate) || 0;
  const cessP = Number(cessRate) || 0;
  const cgst = isInterState || isRcm ? 0 : round2((taxable * gst) / 200);
  const sgst = isInterState || isRcm ? 0 : round2((taxable * gst) / 200);
  const igst = !isInterState || isRcm ? 0 : round2((taxable * gst) / 100);
  const cess = round2((taxable * cessP) / 100);
  return {
    taxable,
    cgst,
    sgst,
    igst,
    cess,
    total: round2(taxable + cgst + sgst + igst + cess),
  };
}

function computeLine(qty, rate, disc = 0, gstRate = 0, cessRate = 0) {
  const taxableValue = round2(qty * rate - disc);
  const tax = calculateLineTax({
    taxableValue,
    gstRate,
    cessRate,
    isInterState: false,
  });
  return {
    taxable_value: tax.taxable,
    cgst: tax.cgst,
    sgst: tax.sgst,
    igst: tax.igst,
    cess: tax.cess,
    total: tax.total,
  };
}

function fmt(n) {
  return Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function FastBilling() {
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [company, setCompany] = useState(null);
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
          window.electronAPI?.getCompany?.(1),
          window.electronAPI?.getProducts?.(''),
          window.electronAPI?.getCustomers?.(''),
        ]);
        if (!active) return;
        if (comp) setCompany(comp);
        if (prods) setProducts(prods);
        if (custs) setCustomers(custs);
      } catch (err) {
        console.error('Failed loading POS masters:', err);
      }
    };
    loadMasters();
    return () => { active = false; };
  }, []);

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
  }, [products, cart, showQuickCreate, showShortcuts, receiptInvoice]);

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
    setCart((prev) => {
      const existingIdx = prev.findIndex((item) => item.product_id === prod.id);
      if (existingIdx >= 0) {
        // Increment quantity of existing item
        const updated = [...prev];
        const item = updated[existingIdx];
        const newQty = item.quantity + 1;
        const lineTax = computeLine(newQty, item.rate, item.discount, item.gst_rate, item.cess_rate || 0);
        updated[existingIdx] = {
          ...item,
          quantity: newQty,
          taxable_value: lineTax.taxable_value,
          cgst: lineTax.cgst,
          sgst: lineTax.sgst,
          igst: lineTax.igst,
          cess: lineTax.cess,
          total: lineTax.total,
        };
        return updated;
      }

      // Add new item to cart
      const lineTax = computeLine(1, prod.price || 0, 0, prod.gst_rate || 0, prod.cess || 0);

      return [
        ...prev,
        {
          product_id: prod.id,
          description: prod.name,
          hsn_code: prod.hsn_code || '',
          quantity: 1,
          unit: prod.unit || 'Nos',
          rate: prod.price || 0,
          discount: 0,
          gst_rate: prod.gst_rate || 0,
          cess_rate: prod.cess || 0,
          taxable_value: lineTax.taxable_value,
          cgst: lineTax.cgst,
          sgst: lineTax.sgst,
          igst: lineTax.igst,
          cess: lineTax.cess,
          total: lineTax.total,
        },
      ];
    });
  };

  const updateQuantity = (idx, delta) => {
    setCart((prev) => {
      const item = prev[idx];
      if (!item) return prev;
      const newQty = Math.max(1, item.quantity + delta);
      const lineTax = computeLine(newQty, item.rate, item.discount, item.gst_rate, item.cess_rate || 0);
      const next = [...prev];
      next[idx] = {
        ...item,
        quantity: newQty,
        taxable_value: lineTax.taxable_value,
        cgst: lineTax.cgst,
        sgst: lineTax.sgst,
        igst: lineTax.igst,
        cess: lineTax.cess,
        total: lineTax.total,
      };
      return next;
    });
  };

  const removeItem = (idx) => {
    setCart((prev) => prev.filter((_, i) => i !== idx));
  };

  const clearCart = () => {
    setCart([]);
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

  // Cart calculations
  const subTotal = cart.reduce((s, it) => s + (it.taxable_value || 0), 0);
  const cgstTotal = cart.reduce((s, it) => s + (it.cgst || 0), 0);
  const sgstTotal = cart.reduce((s, it) => s + (it.sgst || 0), 0);
  const igstTotal = cart.reduce((s, it) => s + (it.igst || 0), 0);
  const cessTotal = cart.reduce((s, it) => s + (it.cess || 0), 0);
  const discountVal = round2(overallDiscount);
  const grandTotal = Math.max(0, round2(subTotal + cgstTotal + sgstTotal + igstTotal + cessTotal - discountVal));
  const changeDue = tenderedAmount ? Math.max(0, round2(parseFloat(tenderedAmount) - grandTotal)) : 0;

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
    if (cart.length === 0) {
      setSaveError('Cart is empty. Scan or add items to settle.');
      return;
    }
    setSaving(true);
    setSaveError('');

    try {
      const today = new Date().toISOString().split('T')[0];
      const nextNo = await window.electronAPI?.getNextInvoiceNo?.(1) || `POS-${Date.now()}`;

      const invoicePayload = {
        company_id: 1,
        invoice_no: nextNo,
        invoice_date: today,
        customer_id: selectedCustomerId ? Number(selectedCustomerId) : 1,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_gstin: customerGstin,
        type: 'Sales',
        supply_type: customerGstin ? 'B2B' : 'B2C',
        sub_total: round2(subTotal),
        discount_total: discountVal,
        cgst_total: round2(cgstTotal),
        sgst_total: round2(sgstTotal),
        igst_total: round2(igstTotal),
        cess_total: round2(cessTotal),
        grand_total: grandTotal,
        paid_amount: grandTotal,
        items: cart.map((it) => ({
          description: it.description,
          hsn_code: it.hsn_code,
          quantity: it.quantity,
          unit: it.unit,
          rate: it.rate,
          gst_rate: it.gst_rate,
          taxable_value: it.taxable_value,
          cgst: it.cgst,
          sgst: it.sgst,
          igst: it.igst,
          cess: it.cess,
          total: it.total,
        })),
        notes: `POS Fast Settlement via ${paymentMode}`,
      };

      const created = await window.electronAPI?.createInvoice?.(invoicePayload);
      if (created) {
        setReceiptInvoice({ ...invoicePayload, id: created.id || 1 });
        setReceiptPaymentInfo({
          mode: paymentMode,
          tendered: tenderedAmount || String(grandTotal),
        });
        clearCart();
      }
    } catch (err) {
      console.error('Failed saving POS invoice:', err);
      setSaveError(err.message || 'Error settling invoice');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 70px)', padding: 16 }}>
      {/* Top Banner */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 34, height: 34, borderRadius: 8, background: 'var(--accent)', color: '#fff', display: 'grid', placeItems: 'center' }}>
            <Zap size={18} />
          </div>
          <div>
            <h1 style={{ fontSize: 18, fontWeight: 700, margin: 0, fontFamily: 'var(--font-display)' }}>Fast Billing POS</h1>
            <div style={{ fontSize: 12, color: 'var(--stone)' }}>High-speed scanner billing, quick settlement & thermal receipt</div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowShortcuts(!showShortcuts)}
            style={{ fontSize: 11 }}
          >
            <HelpCircle size={14} /> Shortcuts (F2, F4, F9, F10)
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={clearCart}
            disabled={cart.length === 0}
            style={{ fontSize: 11 }}
          >
            <RotateCcw size={14} /> Clear Cart
          </button>
        </div>
      </div>

      {saveError && (
        <div style={{ padding: '8px 14px', borderRadius: 8, background: 'var(--accent-soft)', color: 'var(--warn-ink)', fontSize: 12, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
          <AlertCircle size={15} color="var(--accent)" />
          <span>{saveError}</span>
        </div>
      )}

      {/* Main Grid: Left Scanner & Cart, Right Settlement */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: 16, flex: 1, minHeight: 0 }}>
        {/* Left Column: Barcode Entry & Cart Items */}
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {/* Scanner Input Bar */}
          <form onSubmit={handleBarcodeFormSubmit} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <input
                ref={barcodeInputRef}
                className="input"
                value={barcodeQuery}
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
          <div style={{ flex: 1, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 10, background: 'var(--paper)' }}>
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
                  {cart.map((it, idx) => (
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
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 700 }}>₹{fmt(it.total)}</td>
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
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Right Column: Customer, Discount & Settlement */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Customer Card */}
          <div className="card" style={{ padding: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--stone)', marginBottom: 8 }}>
              <User size={14} /> Customer (F4)
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              <select
                id="pos-customer-input"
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
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Customer Name"
                    style={{ fontSize: 11 }}
                  />
                  <input
                    className="input"
                    value={customerPhone}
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
                id="pos-discount-input"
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
                      value={tenderedAmount}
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
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: 'var(--ok, #047857)' }}>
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
                <span style={{ fontFamily: 'var(--font-mono)' }}>₹{fmt(cgstTotal + sgstTotal + igstTotal + cessTotal)}</span>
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
                disabled={saving || cart.length === 0}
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
