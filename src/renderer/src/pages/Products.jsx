import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Pencil, Trash2, Search, Upload, Download } from 'lucide-react';

const gstRates = [0, 5, 12, 18, 28];
const units = ['Nos', 'Pcs', 'Kg', 'Gram', 'Meter', 'Liter', 'Box', 'Pack', 'Pair', 'Set', 'Hour', 'Day', 'Month', 'Service'];
const emptyProduct = { name: '', description: '', hsn_code: '', unit: 'Nos', price: 0, stock_quantity: 0, gst_rate: 18, cess: 0, is_service: false };

export default function Products() {
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState(emptyProduct);
  const [editId, setEditId] = useState(null);
  const [toast, setToast] = useState(null);

  const load = useCallback(() => {
    window.electronAPI?.getProducts(search || null).then(setProducts);
  }, [search]);

  useEffect(() => { load(); }, [load]);

  const showToast = (message, severity = 'success') => {
    setToast({ message, severity });
    setTimeout(() => setToast(null), 4000);
  };

  const handleSave = async () => {
    if (editId) { await window.electronAPI?.updateProduct(editId, form); }
    else { await window.electronAPI?.createProduct(form); }
    setDialogOpen(false); setForm(emptyProduct); setEditId(null); load();
  };

  const handleEdit = (p) => { setForm({ ...p, is_service: Boolean(p.is_service) }); setEditId(p.id); setDialogOpen(true); };

  const handleDelete = async (id) => {
    if (window.confirm('Delete this product?')) { await window.electronAPI?.deleteProduct(id); load(); }
  };

  const handleImport = async () => {
    const result = await window.electronAPI?.importProducts();
    if (result?.success) { showToast(`${result.imported} products imported`); load(); }
  };

  const handleExport = async () => {
    const result = await window.electronAPI?.exportProducts();
    if (result?.success) showToast(`${result.count} products exported`);
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700 }}>Products & Services</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-ghost btn-sm" onClick={handleImport}><Upload size={14} /> Import</button>
          <button className="btn btn-ghost btn-sm" onClick={handleExport}><Download size={14} /> Export</button>
          <button className="btn btn-primary btn-sm" onClick={() => { setForm(emptyProduct); setEditId(null); setDialogOpen(true); }}>
            <Plus size={14} /> Add Product
          </button>
        </div>
      </div>

      <div className="card" style={{ padding: 12, marginBottom: 16 }}>
        <div style={{ position: 'relative', width: 300 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--stone-light)' }} />
          <input className="input" placeholder="Search products..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ paddingLeft: 32 }} />
        </div>
      </div>

      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Name</th><th>HSN/SAC</th><th>Unit</th><th style={{ textAlign: 'right' }}>Price (₹)</th><th style={{ textAlign: 'right' }}>Stock</th><th style={{ textAlign: 'center' }}>GST</th><th style={{ textAlign: 'center' }}>Type</th><th style={{ textAlign: 'center' }}>Actions</th></tr>
            </thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.id}>
                  <td style={{ fontWeight: 600 }}>{p.name}</td>
                  <td><span className="badge badge-neutral">{p.hsn_code || '-'}</span></td>
                  <td>{p.unit}</td>
                  <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{Number(p.price).toFixed(2)}</td>
                  <td style={{ textAlign: 'right' }}>{p.stock_quantity || 0}</td>
                  <td style={{ textAlign: 'center' }}><span className="badge badge-neutral">{p.gst_rate}%</span></td>
                  <td style={{ textAlign: 'center' }}>
                    <span className={`badge ${p.is_service ? 'badge-unpaid' : 'badge-paid'}`}>{p.is_service ? 'Service' : 'Goods'}</span>
                  </td>
                  <td style={{ textAlign: 'center' }}>
                    <button className="btn btn-ghost btn-sm" style={{ padding: 6 }} onClick={() => handleEdit(p)}><Pencil size={14} /></button>
                    <button className="btn btn-ghost btn-sm" style={{ padding: 6, color: 'var(--danger)' }} onClick={() => handleDelete(p.id)}><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
              {products.length === 0 && <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--stone)' }}>No products found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {dialogOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}
          onClick={() => setDialogOpen(false)}>
          <div className="card" style={{ padding: 24, width: '100%', maxWidth: 520, maxHeight: '90vh', overflow: 'auto' }}
            onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700, marginBottom: 16 }}>{editId ? 'Edit Product' : 'Add Product'}</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="field" style={{ gridColumn: '1 / -1' }}><label>Product/Service Name *</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div className="field" style={{ gridColumn: '1 / -1' }}><label>Description</label><textarea className="textarea" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
              <div className="field"><label>HSN/SAC Code</label><input className="input" value={form.hsn_code} onChange={(e) => setForm({ ...form, hsn_code: e.target.value })} /></div>
              <div className="field"><label>Unit</label><select className="select" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
                {units.map((u) => <option key={u} value={u}>{u}</option>)}
              </select></div>
              <div className="field"><label>Price (₹)</label><input className="input" type="number" value={form.price} onChange={(e) => setForm({ ...form, price: parseFloat(e.target.value) || 0 })} /></div>
              <div className="field"><label>Stock Quantity</label><input className="input" type="number" value={form.stock_quantity} onChange={(e) => setForm({ ...form, stock_quantity: parseFloat(e.target.value) || 0 })} /></div>
              <div className="field"><label>GST Rate (%)</label><select className="select" value={form.gst_rate} onChange={(e) => setForm({ ...form, gst_rate: parseFloat(e.target.value) })}>
                {gstRates.map((r) => <option key={r} value={r}>{r}%</option>)}
              </select></div>
              <div className="field"><label>Cess (%)</label><input className="input" type="number" value={form.cess} onChange={(e) => setForm({ ...form, cess: parseFloat(e.target.value) || 0 })} /></div>
              <div className="field" style={{ gridColumn: '1 / -1', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={form.is_service} onChange={(e) => setForm({ ...form, is_service: e.target.checked })} style={{ width: 16, height: 16 }} />
                <label style={{ fontSize: 13 }}>This is a service (not goods)</label>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn btn-ghost" onClick={() => setDialogOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleSave}>{editId ? 'Update' : 'Save'}</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={toast.severity === 'error' ? 'toast toast-error' : 'toast'}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
