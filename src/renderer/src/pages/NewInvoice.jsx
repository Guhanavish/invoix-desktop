import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Plus, Trash2, Save, Truck, ChevronDown, ChevronUp, X, FilePlus } from 'lucide-react';
import PageHeader from '../components/PageHeader';
import Toast from '../components/Toast';

const states = [
  { code: 1, name: 'Jammu & Kashmir' }, { code: 2, name: 'Himachal Pradesh' }, { code: 3, name: 'Punjab' },
  { code: 4, name: 'Chandigarh' }, { code: 5, name: 'Uttarakhand' }, { code: 6, name: 'Haryana' },
  { code: 7, name: 'Delhi' }, { code: 8, name: 'Rajasthan' }, { code: 9, name: 'Uttar Pradesh' },
  { code: 10, name: 'Bihar' }, { code: 11, name: 'Sikkim' }, { code: 12, name: 'Arunachal Pradesh' },
  { code: 13, name: 'Nagaland' }, { code: 14, name: 'Mizoram' }, { code: 15, name: 'Manipur' },
  { code: 16, name: 'Meghalaya' }, { code: 17, name: 'Tripura' }, { code: 18, name: 'Assam' },
  { code: 19, name: 'West Bengal' }, { code: 20, name: 'Jharkhand' }, { code: 21, name: 'Odisha' },
  { code: 22, name: 'Chhattisgarh' }, { code: 23, name: 'Madhya Pradesh' }, { code: 24, name: 'Gujarat' },
  { code: 25, name: 'Daman & Diu' }, { code: 26, name: 'Dadra & Nagar Haveli' }, { code: 27, name: 'Maharashtra' },
  { code: 28, name: 'Andhra Pradesh (Old)' }, { code: 29, name: 'Karnataka' }, { code: 30, name: 'Goa' },
  { code: 31, name: 'Lakshadweep' }, { code: 32, name: 'Kerala' }, { code: 33, name: 'Tamil Nadu' },
  { code: 34, name: 'Puducherry' }, { code: 35, name: 'Andaman & Nicobar' }, { code: 36, name: 'Telangana' },
  { code: 37, name: 'Andhra Pradesh' },
];

const emptyItem = { product_id: null, description: '', hsn_code: '', quantity: 1, unit: 'Nos', rate: 0, discount_percent: 0, gst_rate: 18, cess: 0 };

function formatNum(val) {
  return new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);
}

function ProductSearch({ products, value, onSelect, onClear, onChange }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value || '');
  const ref = useRef(null);
  const filtered = products.filter(p => p.name.toLowerCase().includes(query.toLowerCase())).slice(0, 10);

  useEffect(() => { setQuery(value || ''); }, [value]);
  useEffect(() => { const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); }; document.addEventListener('mousedown', handler); return () => document.removeEventListener('mousedown', handler); }, []);

  return (
    <div ref={ref} style={{ position: 'relative', minWidth: 200 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <input className="input" style={{ fontSize: 12, padding: '6px 8px' }} placeholder="Type to search..." value={query}
          onFocus={() => setOpen(true)} onChange={(e) => { setQuery(e.target.value); if (!value) onChange(e.target.value); }} />
        {value && <button style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2 }} onClick={onClear}><X size={14} color="var(--stone)" /></button>}
      </div>
      {open && filtered.length > 0 && (
        <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'var(--paper)', border: '1px solid var(--line-strong)', borderRadius: 8, zIndex: 100, maxHeight: 200, overflow: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', marginTop: 4 }}>
          {filtered.map(p => (
            <div key={p.id} style={{ padding: '8px 10px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid var(--line-faint)' }}
              onMouseDown={(e) => { e.preventDefault(); onSelect(p); setQuery(p.name); setOpen(false); }}>
              <div style={{ fontWeight: 600 }}>{p.name}</div>
              <div style={{ fontSize: 11, color: 'var(--stone-light)' }}>₹{p.price} | {p.gst_rate}% GST</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function NewInvoice() {
  const navigate = useNavigate();
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [company, setCompany] = useState(null);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [customer, setCustomer] = useState(null);
  const [type, setType] = useState('Sales');
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [supplyType, setSupplyType] = useState('B2B');
  const [isReverseCharge, setIsReverseCharge] = useState(false);
  const [items, setItems] = useState([{ ...emptyItem }]);
  const [vehicleNo, setVehicleNo] = useState('');
  const [showShipping, setShowShipping] = useState(false);
  const [shipping, setShipping] = useState({
    delivery_note_ref: '', buyers_order_no: '', dispatch_doc_no: '',
    dispatched_through: '', bill_of_lading_no: '', terms_of_delivery: '',
    mode_terms_of_payment: '', other_references: '', destination: '',
  });
  const [shipToOption, setShipToOption] = useState('billTo');
  const [shipToAddress, setShipToAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('');
  const [toast, setToast] = useState(null);

  const showToast = (message, type = 'error') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    const companyId = localStorage.getItem('activeCompanyId');
    window.electronAPI?.getCustomers().then(setCustomers);
    window.electronAPI?.getProducts().then(setProducts);
    window.electronAPI?.getCompany(companyId || null).then(setCompany);
    window.electronAPI?.getNextInvoiceNo(companyId || null).then((r) => { setInvoiceNo(r.invoiceNo); });
  }, []);

  const totals = useMemo(() => {
    let subTotal = 0, discountTotal = 0, cgstTotal = 0, sgstTotal = 0, igstTotal = 0, cessTotal = 0, grandTotal = 0;
    items.forEach(item => {
      const qty = parseFloat(item.quantity) || 0;
      const rate = parseFloat(item.rate) || 0;
      const discPct = parseFloat(item.discount_percent) || 0;
      const gstRate = parseFloat(item.gst_rate) || 0;
      const lineTotal = qty * rate;
      const discAmt = lineTotal * discPct / 100;
      const taxable = lineTotal - discAmt;
      const cs = company?.state_code || 0;
      const ps = parseInt(placeOfSupply) || 0;
      const isInter = ps !== cs;
      const cgst = isInter ? 0 : taxable * gstRate / 200;
      const sgst = isInter ? 0 : taxable * gstRate / 200;
      const igst = isInter ? taxable * gstRate / 100 : 0;
      const cess = taxable * (parseFloat(item.cess) || 0) / 100;
      subTotal += lineTotal; discountTotal += discAmt; cgstTotal += cgst; sgstTotal += sgst; igstTotal += igst; cessTotal += cess; grandTotal += taxable + cgst + sgst + igst + cess;
    });
    return { subTotal, discountTotal, cgstTotal, sgstTotal, igstTotal, cessTotal, grandTotal };
  }, [items, company, placeOfSupply]);

  const addItem = () => setItems(prev => [...prev, { ...emptyItem }]);
  const removeItem = (idx) => { if (items.length > 1) setItems(prev => prev.filter((_, i) => i !== idx)); };
  const updateItem = (idx, field, value) => { setItems(prev => { const next = [...prev]; next[idx] = { ...next[idx], [field]: value }; return next; }); };
  const selectProduct = (idx, product) => {
    setItems(prev => { const next = [...prev]; next[idx] = { ...next[idx], product_id: product.id, description: product.name, hsn_code: product.hsn_code || '', rate: product.price, unit: product.unit, gst_rate: product.gst_rate, cess: product.cess }; return next; });
  };
  const clearProduct = (idx) => { setItems(prev => { const next = [...prev]; next[idx] = { ...emptyItem }; return next; }); };

  const handleSave = async () => {
    if (!customer) { showToast('Please select a customer'); return; }
    if (items.some(i => !i.description.trim())) { showToast('Please fill item descriptions'); return; }
    const data = {
      invoice_no: invoiceNo, invoice_date: invoiceDate, customer_id: customer.id,
      company_id: parseInt(localStorage.getItem('activeCompanyId')) || 1,
      type, place_of_supply: placeOfSupply, supply_type: supplyType, is_reverse_charge: isReverseCharge,
      vehicle_no: vehicleNo,
      bill_to_address: customer ? `${customer.name}, ${customer.address}, ${customer.city} - ${customer.pincode}` : '',
      ship_to_address: shipToOption === 'billTo' ? (customer ? `${customer.name}, ${customer.address}, ${customer.city} - ${customer.pincode}` : '') : (shipToOption === 'seller' ? (company ? `${company.name}, ${company.address}, ${company.city} - ${company.pincode}` : '') : shipToAddress),
      ...shipping, notes, terms,
      items: items.map(item => {
        const qty = parseFloat(item.quantity) || 0, rate = parseFloat(item.rate) || 0, discPct = parseFloat(item.discount_percent) || 0, gstRate = parseFloat(item.gst_rate) || 0;
        const lineTotal = qty * rate, discAmt = lineTotal * discPct / 100, taxable = lineTotal - discAmt;
        const cs = company?.state_code || 0, ps = parseInt(placeOfSupply) || 0, isInter = ps !== cs;
        const cgst = isInter ? 0 : taxable * gstRate / 200, sgst = isInter ? 0 : taxable * gstRate / 200, igst = isInter ? taxable * gstRate / 100 : 0;
        const cess = taxable * (parseFloat(item.cess) || 0) / 100, total = taxable + cgst + sgst + igst + cess;
        return { product_id: item.product_id, description: item.description, hsn_code: item.hsn_code, quantity: qty || 1, unit: item.unit, rate, discount_percent: discPct, taxable_value: Math.round(taxable * 100) / 100, gst_rate: gstRate, cgst: Math.round(cgst * 100) / 100, sgst: Math.round(sgst * 100) / 100, igst: Math.round(igst * 100) / 100, cess: Math.round(cess * 100) / 100, total: Math.round(total * 100) / 100 };
      }),
    };
    try { const result = await window.electronAPI?.createInvoice(data); if (result?.id) navigate(`/invoices/${result.id}`); }
    catch (err) { showToast('Error saving invoice: ' + err.message); }
  };

  const calcItem = (itm) => {
    const qty = parseFloat(itm.quantity) || 0, rate = parseFloat(itm.rate) || 0, discPct = parseFloat(itm.discount_percent) || 0, gstRate = parseFloat(itm.gst_rate) || 0;
    const lineTotal = qty * rate, discAmt = lineTotal * discPct / 100, taxable = lineTotal - discAmt;
    const cs = company?.state_code || 0, ps = parseInt(placeOfSupply) || 0, isInter = ps !== cs;
    const cgst = isInter ? 0 : taxable * gstRate / 200, sgst = isInter ? 0 : taxable * gstRate / 200, igst = isInter ? taxable * gstRate / 100 : 0;
    const cess = taxable * (parseFloat(itm.cess) || 0) / 100;
    return { lineTotal, discAmt, taxable, cgst, sgst, igst, cess, total: taxable + cgst + sgst + igst + cess };
  };

  return (
    <div className="page">
      <PageHeader
        icon={FilePlus}
        title={type === 'Sales' ? 'New Sales Invoice' : 'New Purchase Bill'}
        subtitle="Enter the buyer, line items and tax details. Ledger postings and totals are derived automatically."
        actions={
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/invoices')}>
              <ArrowLeft size={16} /> Back
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleSave}>
              <Save size={14} /> Save Invoice
            </button>
          </>
        }
      />

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 12 }}>
          <div className="field"><label>Type</label><select className="select" value={type} onChange={(e) => setType(e.target.value)}><option value="Sales">Sales</option><option value="Purchase">Purchase</option></select></div>
          <div className="field"><label>Invoice Number</label><input className="input" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} /></div>
          <div className="field"><label>Invoice Date</label><input className="input" type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} /></div>
          <div className="field" style={{ gridColumn: 'span 2' }}><label>{type === 'Sales' ? 'Bill To (Buyer)' : 'Bill To (Supplier/Vendor)'}</label>
            <select className="select" value={customer?.id || ''} onChange={(e) => {
              const c = customers.find(c => c.id === parseInt(e.target.value));
              setCustomer(c || null);
              if (c?.state_code) setPlaceOfSupply(c.state_code);
            }}>
              <option value="">Select customer...</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}{c.gstin ? ` (${c.gstin})` : ''}</option>)}
            </select></div>
          <div className="field"><label>Vehicle No</label><input className="input" value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} placeholder="e.g. TN 54 W 7797" /></div>
          <div className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={isReverseCharge} onChange={(e) => setIsReverseCharge(e.target.checked)} style={{ width: 16, height: 16 }} />
            <label style={{ fontSize: 13 }}>Reverse Charge</label>
          </div>
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 className="card-title" style={{ marginBottom: 12 }}>Ship To Address</h2>
        <div className="seg" role="tablist" aria-label="Ship to address source" style={{ marginBottom: 12 }}>
          {[['billTo', 'Same as Bill To'], ['seller', 'Seller Address'], ['custom', 'Custom Address']].map(([val, label]) => (
            <button
              key={val}
              type="button"
              role="tab"
              aria-selected={shipToOption === val}
              onClick={() => { setShipToOption(val); if (val === 'seller' && company) setShipToAddress(`${company.name}, ${company.address}, ${company.city} - ${company.pincode}`); }}
            >
              {label}
            </button>
          ))}
        </div>
        {(shipToOption === 'seller' || shipToOption === 'custom') && <textarea className="textarea" rows={2} value={shipToAddress} onChange={(e) => setShipToAddress(e.target.value)} disabled={shipToOption === 'seller'} />}
        {shipToOption === 'billTo' && <div style={{ fontSize: 13, color: 'var(--stone)' }}>{customer ? `${customer.name}, ${customer.address}, ${customer.city} - ${customer.pincode}` : 'Select a customer first.'}</div>}
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 className="card-title">Invoice Items</h2>
          <button className="btn btn-ghost btn-sm" onClick={addItem}><Plus size={14} /> Add Item</button>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ minWidth: 900 }}>
            <thead>
              <tr><th style={{ minWidth: 30 }}>#</th><th style={{ minWidth: 200 }}>Description</th><th style={{ minWidth: 70 }}>HSN/SAC</th><th style={{ minWidth: 60 }}>Qty</th><th style={{ minWidth: 55 }}>Unit</th><th style={{ minWidth: 70 }}>Rate</th><th style={{ minWidth: 55 }}>Disc%</th><th style={{ minWidth: 75, textAlign: 'right' }}>Taxable</th><th style={{ minWidth: 55 }}>GST%</th><th style={{ minWidth: 70, textAlign: 'right' }}>CGST</th><th style={{ minWidth: 80, textAlign: 'right' }}>SGST/IGST</th><th style={{ minWidth: 75, textAlign: 'right' }}>Total</th><th style={{ minWidth: 30 }}></th></tr>
            </thead>
            <tbody>
              {items.map((item, idx) => {
                const t = calcItem(item);
                return (
                  <tr key={idx}>
                    <td>{idx + 1}</td>
                    <td><ProductSearch products={products} value={item.product_id ? item.description : ''} onSelect={(p) => selectProduct(idx, p)} onClear={() => clearProduct(idx)} onChange={(v) => { if (!item.product_id) updateItem(idx, 'description', v); }} /></td>
                    <td><input className="input" style={{ fontSize: 12, padding: '5px 6px', width: 70 }} value={item.hsn_code} onChange={(e) => updateItem(idx, 'hsn_code', e.target.value)} /></td>
                    <td><input className="input" type="number" style={{ fontSize: 12, padding: '5px 6px', width: 60 }} value={item.quantity} min={0} step={0.01} onChange={(e) => updateItem(idx, 'quantity', e.target.value)} /></td>
                    <td><input className="input" style={{ fontSize: 12, padding: '5px 6px', width: 50 }} value={item.unit} onChange={(e) => updateItem(idx, 'unit', e.target.value)} /></td>
                    <td><input className="input" type="number" style={{ fontSize: 12, padding: '5px 6px', width: 70 }} value={item.rate} min={0} step={0.01} onChange={(e) => updateItem(idx, 'rate', e.target.value)} /></td>
                    <td><input className="input" type="number" style={{ fontSize: 12, padding: '5px 6px', width: 55 }} value={item.discount_percent} min={0} step={0.01} onChange={(e) => updateItem(idx, 'discount_percent', e.target.value)} /></td>
                    <td style={{ textAlign: 'right', fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap' }}>{formatNum(t.taxable)}</td>
                    <td><input className="input" type="number" style={{ fontSize: 12, padding: '5px 6px', width: 55 }} value={item.gst_rate} min={0} step={0.1} onChange={(e) => updateItem(idx, 'gst_rate', e.target.value)} /></td>
                    <td style={{ textAlign: 'right', fontSize: 12, whiteSpace: 'nowrap' }}>{formatNum(t.cgst)}</td>
                    <td style={{ textAlign: 'right', fontSize: 12, whiteSpace: 'nowrap' }}>{t.igst > 0 ? `IGST: ${formatNum(t.igst)}` : `SGST: ${formatNum(t.sgst)}`}</td>
                    <td style={{ textAlign: 'right', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>{formatNum(t.total)}</td>
                    <td><button style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }} onClick={() => removeItem(idx)}><Trash2 size={14} color="var(--danger)" /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: showShipping ? 12 : 0 }} onClick={() => setShowShipping(!showShipping)}>
          <Truck size={16} color="var(--stone)" />
          <span className="card-title">Shipping Details</span>
          {showShipping ? <ChevronUp size={16} color="var(--stone)" /> : <ChevronDown size={16} color="var(--stone)" />}
        </div>
        {showShipping && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginTop: 12 }}>
            <div className="field"><label>Delivery Note Ref</label><input className="input" value={shipping.delivery_note_ref} onChange={(e) => setShipping({ ...shipping, delivery_note_ref: e.target.value })} /></div>
            <div className="field"><label>Buyer's Order No</label><input className="input" value={shipping.buyers_order_no} onChange={(e) => setShipping({ ...shipping, buyers_order_no: e.target.value })} /></div>
            <div className="field"><label>Dispatch Doc No</label><input className="input" value={shipping.dispatch_doc_no} onChange={(e) => setShipping({ ...shipping, dispatch_doc_no: e.target.value })} /></div>
            <div className="field"><label>Dispatched Through</label><input className="input" value={shipping.dispatched_through} onChange={(e) => setShipping({ ...shipping, dispatched_through: e.target.value })} /></div>
            <div className="field"><label>Bill of Lading / LR-RR No</label><input className="input" value={shipping.bill_of_lading_no} onChange={(e) => setShipping({ ...shipping, bill_of_lading_no: e.target.value })} /></div>
            <div className="field"><label>Terms of Delivery</label><input className="input" value={shipping.terms_of_delivery} onChange={(e) => setShipping({ ...shipping, terms_of_delivery: e.target.value })} /></div>
            <div className="field"><label>Mode / Terms of Payment</label><input className="input" value={shipping.mode_terms_of_payment} onChange={(e) => setShipping({ ...shipping, mode_terms_of_payment: e.target.value })} /></div>
            <div className="field"><label>Other References</label><input className="input" value={shipping.other_references} onChange={(e) => setShipping({ ...shipping, other_references: e.target.value })} /></div>
            <div className="field"><label>Destination</label><input className="input" value={shipping.destination} onChange={(e) => setShipping({ ...shipping, destination: e.target.value })} /></div>
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '7fr 5fr', gap: 16 }}>
        <div className="card card-pad">
          <h2 className="card-title" style={{ marginBottom: 12 }}>Additional</h2>
          <div className="field"><label>Notes</label><textarea className="textarea" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          <div className="field"><label>Terms & Conditions</label><textarea className="textarea" rows={3} value={terms} onChange={(e) => setTerms(e.target.value)} /></div>
        </div>
        <div className="card card-pad">
          <h2 className="card-title" style={{ marginBottom: 12 }}>Invoice Summary</h2>
          {[
            ['Sub Total', formatNum(totals.subTotal)],
            ...(totals.discountTotal > 0 ? [['Discount', `(${formatNum(totals.discountTotal)})`]] : []),
            ['Taxable Value', formatNum(totals.subTotal - totals.discountTotal)],
            ...(totals.cgstTotal > 0 ? [['CGST', formatNum(totals.cgstTotal)]] : []),
            ...(totals.sgstTotal > 0 ? [['SGST', formatNum(totals.sgstTotal)]] : []),
            ...(totals.igstTotal > 0 ? [['IGST', formatNum(totals.igstTotal)]] : []),
            ...(totals.cessTotal > 0 ? [['Cess', formatNum(totals.cessTotal)]] : []),
          ].map(([label, value]) => (
            <div key={label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontSize: 13 }}>
              <span style={{ color: 'var(--stone)' }}>{label}</span><span>{value}</span>
            </div>
          ))}
          <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: '8px 0' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0' }}>
            <span className="card-title">Grand Total:</span>
            <span style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700, color: 'var(--accent-dark)' }}>₹ {formatNum(totals.grandTotal)}</span>
          </div>
        </div>
      </div>

      <Toast message={toast?.message} type={toast?.type === 'error' ? 'error' : 'success'} />
    </div>
  );
}
