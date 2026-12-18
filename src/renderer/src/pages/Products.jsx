import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Pencil, Trash2, Search, Upload, Download, Package, Boxes, Wrench, IndianRupee, RotateCw } from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import Toast from '../components/Toast';

const gstRates = [0, 5, 12, 18, 28];
const units = ['Nos', 'Pcs', 'Kg', 'Gram', 'Meter', 'Liter', 'Box', 'Pack', 'Pair', 'Set', 'Hour', 'Day', 'Month', 'Service'];
const emptyProduct = { name: '', description: '', hsn_code: '', unit: 'Nos', price: 0, stock_quantity: 0, gst_rate: 18, cess: 0, is_service: false };
const TOAST_MS = 4000;

const inr = (value) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) || 0);

/** Debounce a fast-changing value (search input) so the register loads once per pause. */
function useDebouncedValue(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export default function Products() {
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState(emptyProduct);
  const [editId, setEditId] = useState(null);
  const [toast, setToast] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [showDiscard, setShowDiscard] = useState(false);
  const [highlightId, setHighlightId] = useState(null);
  const requestSeq = useRef(0);
  const toastTimer = useRef(null);
  const baselineRef = useRef(JSON.stringify(emptyProduct));
  const deepLinkHandled = useRef(null);
  const [searchParams] = useSearchParams();
  const deepLinkId = searchParams.get('id');

  const isDirty = dialogOpen && JSON.stringify(form) !== baselineRef.current;

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setLoadError('');
    try {
      const list = await window.electronAPI?.getProducts(debouncedSearch || null);
      if (seq !== requestSeq.current) return;
      setProducts(Array.isArray(list) ? list : []);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setProducts([]);
      setLoadError(err?.message || 'Could not load products.');
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [debouncedSearch]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const showToast = (message, severity = 'success') => {
    setToast({ message, severity });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  };

  const openCreate = () => {
    setForm(emptyProduct);
    baselineRef.current = JSON.stringify(emptyProduct);
    setEditId(null);
    setShowDiscard(false);
    setDialogOpen(true);
  };

  const handleEdit = useCallback((product) => {
    const next = { ...product, is_service: Boolean(product.is_service) };
    setForm(next);
    baselineRef.current = JSON.stringify(next);
    setEditId(product.id);
    setShowDiscard(false);
    setDialogOpen(true);
  }, []);

  // Deep link from the command palette: /products?id=42 opens that record.
  useEffect(() => {
    if (!deepLinkId || deepLinkHandled.current === deepLinkId || loading || loadError || debouncedSearch) return;
    const target = products.find((product) => String(product.id) === String(deepLinkId));
    deepLinkHandled.current = deepLinkId;
    if (target) {
      setHighlightId(target.id);
      handleEdit(target);
    } else {
      showToast(`Product #${deepLinkId} was not found.`, 'error');
    }
  }, [deepLinkId, products, loading, loadError, debouncedSearch, handleEdit]);

  const requestClose = () => {
    if (isDirty) {
      setShowDiscard(true);
      return;
    }
    setDialogOpen(false);
  };

  const discardAndClose = () => {
    setShowDiscard(false);
    setForm(emptyProduct);
    setEditId(null);
    setDialogOpen(false);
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
      baselineRef.current = JSON.stringify(form);
      setShowDiscard(false);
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
    if (importing) return;
    setImporting(true);
    try {
      const result = await window.electronAPI?.importProducts();
      if (result?.canceled) { showToast('Import cancelled.', 'info'); return; }
      if (!result) return;
      if (result.success) {
        showToast(`${result.imported} products imported`);
        load();
      } else {
        showToast(result.error || 'Import failed.', 'error');
      }
    } catch (err) {
      showToast(err?.message || 'Import failed.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const result = await window.electronAPI?.exportProducts();
      if (result?.canceled) { showToast('Export cancelled.', 'info'); return; }
      if (!result) return;
      if (result.success) showToast(`${result.count} products exported`);
      else showToast(result.error || 'Export failed.', 'error');
    } catch (err) {
      showToast(err?.message || 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const goods = products.filter((product) => !product.is_service).length;
  const services = products.length - goods;
  const catalogueValue = products.reduce(
    (sum, product) => sum + Number(product.price || 0) * Number(product.stock_quantity || 0),
    0
  );
  const scopedMeta = (text) => (search ? `Filtered · ${text}` : text);

  return (
    <div className="page register-page">
      <PageHeader
        icon={Package}
        title={<>Product <em>catalogue</em></>}
        actions={
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleImport} disabled={importing}>
              <Upload size={14} /> {importing ? 'Importing…' : 'Import'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleExport} disabled={exporting}>
              <Download size={14} /> {exporting ? 'Exporting…' : 'Export'}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
              <Plus size={14} /> Add Product
            </button>
          </>
        }
      />

      <section className="card register-panel" aria-labelledby="products-register-title">
        <h2 className="register-title" id="products-register-title">Products &amp; services</h2>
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

        {loading ? (
          <p className="register-empty" role="status">Loading products…</p>
        ) : loadError ? (
          <div className="register-empty" role="alert">
            <p style={{ margin: 0 }}>{loadError}</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={load} style={{ marginTop: 8 }}>
              <RotateCw size={13} /> Retry
            </button>
          </div>
        ) : products.length === 0 ? (
          <p className="register-empty">No products found{search ? ' for this search' : ''}.</p>
        ) : (
          <ul className="directory-rows">
            {products.map(product => (
              <li
                className="directory-row"
                key={product.id}
                style={highlightId === product.id ? { boxShadow: 'inset 0 0 0 2px var(--accent)' } : undefined}
              >
                <div className="directory-identity">
                  <strong>{product.name}</strong>
                  <div className="directory-details"><span>{product.is_service ? 'Service' : 'Goods'}</span>
                  {product.hsn_code && <span>HSN/SAC {product.hsn_code}</span>}
                  <span>GST {product.gst_rate}%</span></div>
                </div>
                <div className="directory-price">
                  <strong>₹{inr(product.price)}</strong>
                  <small>{product.is_service ? product.unit : `${product.stock_quantity || 0} ${product.unit || 'units'} in stock`}</small>
                </div>
                <div className="directory-actions">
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
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <FolioStrip
        items={[
          {
            label: search ? 'Catalogue (filtered)' : 'Catalogue',
            value: products.length,
            meta: scopedMeta('Items on the master'),
            icon: Package,
            accent: true,
          },
          {
            label: search ? 'Goods (filtered)' : 'Goods',
            value: goods,
            meta: scopedMeta('Stocked lines'),
            icon: Boxes,
          },
          {
            label: search ? 'Services (filtered)' : 'Services',
            value: services,
            meta: scopedMeta('No stock movement'),
            icon: Wrench,
          },
          {
            label: search ? 'Stock value (filtered)' : 'Stock value',
            value: `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(catalogueValue)}`,
            meta: scopedMeta('Price × on-hand quantity'),
            icon: IndianRupee,
          },
        ]}
      />

      <Modal
        open={dialogOpen}
        onClose={requestClose}
        beforeClose={() => {
          if (isDirty) {
            setShowDiscard(true);
            return false;
          }
          return true;
        }}
        title={editId ? 'Edit Product' : 'Add Product'}
        subtitle="HSN/SAC and GST rate drive the tax lines on every invoice."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={requestClose}>
              Cancel
            </button>
            <button type="submit" form="product-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : editId ? 'Update Product' : 'Save Product'}
            </button>
          </>
        }
      >
        {showDiscard && (
          <div
            role="alertdialog"
            aria-label="Discard unsaved product details?"
            style={{ border: '1px solid var(--accent)', background: 'var(--accent-soft)', color: 'var(--warn-ink)', borderRadius: 8, padding: 12, marginBottom: 12 }}
          >
            <p className="small" style={{ margin: 0 }}>Discard the details you typed?</p>
            <div className="row" style={{ gap: 8, marginTop: 8 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowDiscard(false)}>Keep editing</button>
              <button type="button" className="btn btn-danger btn-sm" onClick={discardAndClose}>Discard details</button>
            </div>
          </div>
        )}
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
        type={toast?.severity || 'success'}
      />
    </div>
  );
}
