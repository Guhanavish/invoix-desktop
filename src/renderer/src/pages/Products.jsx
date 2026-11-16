import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Pencil, Trash2, Search, Upload, Download, Package, Boxes, Wrench, IndianRupee } from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import Toast from '../components/Toast';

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
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    window.electronAPI?.getProducts(search || null).then(setProducts);
  }, [search]);

  useEffect(() => { load(); }, [load]);

  const showToast = (message, severity = 'success') => {
    setToast({ message, severity });
    setTimeout(() => setToast(null), 4000);
  };

  const handleSave = async (event) => {
    event?.preventDefault();
    setSaving(true);
    try {
      if (editId) {
        await window.electronAPI?.updateProduct(editId, form);
        showToast('Product updated.');
      } else {
        await window.electronAPI?.createProduct(form);
        showToast('Product created.');
      }
      setDialogOpen(false);
      setForm(emptyProduct);
      setEditId(null);
      load();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (product) => {
    setForm({ ...product, is_service: Boolean(product.is_service) });
    setEditId(product.id);
    setDialogOpen(true);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await window.electronAPI?.deleteProduct(deleteTarget.id);
      showToast(`Product “${deleteTarget.name}” deleted.`);
      setDeleteTarget(null);
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleImport = async () => {
    const result = await window.electronAPI?.importProducts();
    if (result?.success) {
      showToast(`${result.imported} products imported`);
      load();
    }
  };

  const handleExport = async () => {
    const result = await window.electronAPI?.exportProducts();
    if (result?.success) showToast(`${result.count} products exported`);
  };

  const goods = products.filter((product) => !product.is_service).length;
  const services = products.length - goods;
  const catalogueValue = products.reduce(
    (sum, product) => sum + Number(product.price || 0) * Number(product.stock_quantity || 0),
    0
  );

  return (
    <div className="page">
      <PageHeader
        icon={Package}
        title="Products & Services"
        subtitle="Goods and services with HSN/SAC, GST rate, cess, unit, pricing, and stock."
        actions={
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleImport}>
              <Upload size={14} /> Import
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleExport}>
              <Download size={14} /> Export
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => { setForm(emptyProduct); setEditId(null); setDialogOpen(true); }}
            >
              <Plus size={14} /> Add Product
            </button>
          </>
        }
      />

      <FolioStrip
        items={[
          {
            label: 'Catalogue',
            value: products.length,
            meta: search ? 'Filtered view' : 'Items on the master',
            icon: Package,
            accent: true,
          },
          {
            label: 'Goods',
            value: goods,
            meta: 'Stocked lines',
            icon: Boxes,
          },
          {
            label: 'Services',
            value: services,
            meta: 'No stock movement',
            icon: Wrench,
          },
          {
            label: 'Stock value',
            value: `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(catalogueValue)}`,
            meta: 'Price × on-hand quantity',
            icon: IndianRupee,
          },
        ]}
      />

      <div className="toolbar">
        <div className="search-wrap">
          <Search size={15} />
          <input
            className="input"
            placeholder="Search products..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search products"
          />
        </div>
        <span className="toolbar-meta">{products.length} {products.length === 1 ? 'item' : 'items'}</span>
      </div>

      <div className="table-card">
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Name</th>
                <th>HSN/SAC</th>
                <th>Unit</th>
                <th className="num">Price (₹)</th>
                <th className="num">Stock</th>
                <th className="center">GST</th>
                <th className="center">Type</th>
                <th className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {products.length === 0 ? (
                <tr>
                  <td colSpan={8} className="tbl-empty">No products found. Add an item or import a catalogue to get started.</td>
                </tr>
              ) : (
                products.map((product) => (
                  <tr key={product.id}>
                    <td className="strong">{product.name}</td>
                    <td>
                      {product.hsn_code ? <span className="badge badge-neutral mono">{product.hsn_code}</span> : '—'}
                    </td>
                    <td>{product.unit}</td>
                    <td className="num mono">{Number(product.price).toFixed(2)}</td>
                    <td className="num">{product.stock_quantity || 0}</td>
                    <td className="center"><span className="badge badge-neutral">{product.gst_rate}%</span></td>
                    <td className="center">
                      <span className={`badge ${product.is_service ? 'badge-warn' : 'badge-success'}`}>
                        {product.is_service ? 'Service' : 'Goods'}
                      </span>
                    </td>
                    <td className="num">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => handleEdit(product)}
                        aria-label={`Edit ${product.name}`}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm text-danger"
                        onClick={() => setDeleteTarget(product)}
                        aria-label={`Delete ${product.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editId ? 'Edit Product' : 'Add Product'}
        subtitle="HSN/SAC and GST rate drive the tax lines on every invoice."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDialogOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="product-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : editId ? 'Update Product' : 'Save Product'}
            </button>
          </>
        }
      >
        <form id="product-form" onSubmit={handleSave} className="form-grid">
          <div className="field span-2">
            <label htmlFor="product-name">Product / Service Name *</label>
            <input
              id="product-name"
              className="input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div className="field span-2">
            <label htmlFor="product-description">Description</label>
            <textarea
              id="product-description"
              className="textarea"
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="product-hsn">HSN/SAC Code</label>
            <input
              id="product-hsn"
              className="input mono"
              value={form.hsn_code}
              onChange={(e) => setForm({ ...form, hsn_code: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="product-unit">Unit</label>
            <select
              id="product-unit"
              className="select"
              value={form.unit}
              onChange={(e) => setForm({ ...form, unit: e.target.value })}
            >
              {units.map((unit) => (
                <option key={unit} value={unit}>{unit}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="product-price">Price (₹)</label>
            <input
              id="product-price"
              className="input mono"
              type="number"
              step="any"
              value={form.price}
              onChange={(e) => setForm({ ...form, price: parseFloat(e.target.value) || 0 })}
            />
          </div>
          <div className="field">
            <label htmlFor="product-stock">Stock Quantity</label>
            <input
              id="product-stock"
              className="input"
              type="number"
              step="any"
              value={form.stock_quantity}
              onChange={(e) => setForm({ ...form, stock_quantity: parseFloat(e.target.value) || 0 })}
            />
          </div>
          <div className="field">
            <label htmlFor="product-gst">GST Rate (%)</label>
            <select
              id="product-gst"
              className="select"
              value={form.gst_rate}
              onChange={(e) => setForm({ ...form, gst_rate: parseFloat(e.target.value) })}
            >
              {gstRates.map((rate) => (
                <option key={rate} value={rate}>{rate}%</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="product-cess">Cess (%)</label>
            <input
              id="product-cess"
              className="input"
              type="number"
              step="any"
              value={form.cess}
              onChange={(e) => setForm({ ...form, cess: parseFloat(e.target.value) || 0 })}
            />
          </div>
          <div className="field span-2">
            <label className="check-row" htmlFor="product-service">
              <input
                id="product-service"
                type="checkbox"
                checked={form.is_service}
                onChange={(e) => setForm({ ...form, is_service: e.target.checked })}
              />
              <span>This is a service (not goods)</span>
            </label>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete product?"
        message={
          deleteTarget
            ? `This permanently removes “${deleteTarget.name}” from the item master. Existing invoice lines keep their historical description and rate.`
            : ''
        }
        confirmLabel="Delete Product"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <Toast
        message={toast?.message}
        type={toast?.severity === 'error' ? 'error' : 'success'}
      />
    </div>
  );
}
