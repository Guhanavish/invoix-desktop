import React, { useState, useEffect } from 'react';
import {
  Boxes,
  Warehouse,
  FileSpreadsheet,
  Layers,
  Plus,
  RefreshCw,
  Building,
  Coins,
  TrendingUp,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Tabs from '../components/Tabs';
import Modal from '../components/Modal';
import Toast from '../components/Toast';
import { todayLocal } from '../lib/date';

export default function Inventory() {
  const companyId = Number(localStorage.getItem('activeCompanyId')) || 1;
  const [activeTab, setActiveTab] = useState('batches');
  const [loading, setLoading] = useState(false);
  const [notification, setNotification] = useState(null);

  // Data states
  const [products, setProducts] = useState([]);
  const [godowns, setGodowns] = useState([]);
  const [batches, setBatches] = useState([]);
  const [stockLedger, setStockLedger] = useState([]);
  const [costCentres, setCostCentres] = useState([]);
  const [capitalLedgers, setCapitalLedgers] = useState([]);
  const [companySettings, setCompanySettings] = useState({
    valuation_method: 'FIFO',
    allow_negative_stock: 0,
  });

  // Filter states
  const [selectedProduct, setSelectedProduct] = useState('');
  const [selectedGodown, setSelectedGodown] = useState('');
  const [stockLimit, setStockLimit] = useState(100);

  // Stock Journal Form
  const [sjItem, setSjItem] = useState('');
  const [sjGodown, setSjGodown] = useState('');
  const [sjBatch, setSjBatch] = useState('0');
  const [sjBookQty, setSjBookQty] = useState(0);
  const [sjPhysicalQty, setSjPhysicalQty] = useState('');
  const [sjRate, setSjRate] = useState('');
  const [sjNarration, setSjNarration] = useState('Physical stock count adjustment');

  // New Batch Form
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [newBatchItem, setNewBatchItem] = useState('');
  const [newBatchNo, setNewBatchNo] = useState('');
  const [newBatchMfg, setNewBatchMfg] = useState('');
  const [newBatchExp, setNewBatchExp] = useState('');
  const [newBatchQty, setNewBatchQty] = useState('0');
  const [newBatchRate, setNewBatchRate] = useState('0');

  // New Cost Centre Form
  const [showCcModal, setShowCcModal] = useState(false);
  const [newCcName, setNewCcName] = useState('');
  const [newCcCode, setNewCcCode] = useState('');

  // New Capital Ledger Form
  const [showCapModal, setShowCapModal] = useState(false);
  const [newCapPartner, setNewCapPartner] = useState('');
  const [newCapRatio, setNewCapRatio] = useState('50');
  const [newCapOpening, setNewCapOpening] = useState('100000');

  const showToast = (msg, type = 'success') => {
    setNotification({ msg, type });
    setTimeout(() => setNotification(null), 4000);
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const prods = (await window.electronAPI?.getProducts?.()) || [];
      setProducts(prods);

      const gds = (await window.electronAPI?.listGodowns?.(companyId)) || [];
      setGodowns(gds);
      setSjGodown(current => gds.some(g => String(g.id) === current) ? current : String(gds[0]?.id ?? ''));

      const bts = (await window.electronAPI?.listBatches?.(companyId, selectedProduct || null)) || [];
      setBatches(bts);

      const sl = (await window.electronAPI?.getStockLedger?.({
        companyId,
        itemId: selectedProduct ? Number(selectedProduct) : null,
        godownId: selectedGodown ? Number(selectedGodown) : null,
        limit: stockLimit,
      })) || [];
      setStockLedger(sl);

      const ccs = (await window.electronAPI?.listCostCentres?.(companyId)) || [];
      setCostCentres(ccs);

      const caps = (await window.electronAPI?.listCapitalLedgers?.(companyId)) || [];
      setCapitalLedgers(caps);

      const comp = (await window.electronAPI?.getCompany?.(companyId)) || {};
      setCompanySettings({
        valuation_method: comp.valuation_method || 'FIFO',
        allow_negative_stock: comp.allow_negative_stock ? 1 : 0,
      });
    } catch (e) {
      console.error(e);
      showToast('Error loading inventory data: ' + e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [selectedProduct, selectedGodown, stockLimit]);

  const handleCreateBatch = async (e) => {
    e.preventDefault();
    if (!newBatchItem || !newBatchNo) {
      showToast('Item and Batch Number are required', 'error');
      return;
    }
    try {
      await window.electronAPI.createBatch({
        companyId,
        itemId: Number(newBatchItem),
        batchNo: newBatchNo,
        manufacturingDate: newBatchMfg,
        expiryDate: newBatchExp,
        openingQty: Number(newBatchQty || 0),
        valuationRate: Number(newBatchRate || 0),
      });
      showToast(`Batch ${newBatchNo} created successfully!`);
      setShowBatchModal(false);
      setNewBatchNo('');
      setNewBatchMfg('');
      setNewBatchExp('');
      setNewBatchQty('0');
      setNewBatchRate('0');
      loadData();
    } catch (err) {
      showToast('Failed to create batch: ' + err.message, 'error');
    }
  };

  const handlePostStockJournal = async (e) => {
    e.preventDefault();
    if (!sjItem || !sjGodown || sjPhysicalQty === '') {
      showToast('Product, location and physical quantity are required', 'error');
      return;
    }
    const physical = Number(sjPhysicalQty);
    if (!Number.isFinite(physical) || physical < 0) {
      showToast('Physical count must be zero or a positive number', 'error');
      return;
    }
    const book = Number(sjBookQty);
    const variance = physical - book;
    const impact = Math.abs(variance) * Number(sjRate || 0);
    const productName = products.find(p => String(p.id) === String(sjItem))?.name || `Item #${sjItem}`;
    if (variance === 0) {
      showToast('Physical count matches the book quantity; nothing to adjust.', 'info');
      return;
    }
    const confirmed = window.confirm(
      `Post physical stock adjustment?\n\n` +
      `Product: ${productName}\n` +
      `Book qty: ${book}\n` +
      `Physical qty: ${physical}\n` +
      `Variance: ${variance > 0 ? '+' : ''}${variance} (${variance > 0 ? 'surplus' : 'shortage'})\n` +
      `Estimated value impact: ₹${impact.toFixed(2)}\n\n` +
      `This posts a stock journal voucher immediately and cannot be undone from this screen.`
    );
    if (!confirmed) return;
    try {
      const res = await window.electronAPI.postStockJournal({
        companyId,
        voucherDate: todayLocal(),
        narration: sjNarration,
        adjustments: [
          {
            itemId: Number(sjItem),
            godownId: Number(sjGodown),
            batchId: Number(sjBatch || 0),
            physicalQty: physical,
            bookQty: book,
            unitRate: Number(sjRate || 0),
          },
        ],
      });
      showToast(`Stock Journal ${res.voucher_no} posted! Adjustment completed.`);
      setSjPhysicalQty('');
      loadData();
    } catch (err) {
      showToast('Failed to post stock journal: ' + err.message, 'error');
    }
  };

  const handleCreateCostCentre = async (e) => {
    e.preventDefault();
    if (!newCcName) {
      showToast('Cost Centre name required', 'error');
      return;
    }
    try {
      await window.electronAPI.createCostCentre({
        companyId,
        name: newCcName,
        code: newCcCode,
      });
      showToast(`Cost Centre ${newCcName} created!`);
      setShowCcModal(false);
      setNewCcName('');
      setNewCcCode('');
      loadData();
    } catch (err) {
      showToast('Failed to create cost centre: ' + err.message, 'error');
    }
  };

  const handleCreateCapitalLedger = async (e) => {
    e.preventDefault();
    if (!newCapPartner) {
      showToast('Partner name required', 'error');
      return;
    }
    const ratio = Number(newCapRatio);
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 100) {
      showToast('Profit sharing ratio must be between 0 and 100.', 'error');
      return;
    }
    const existingRatio = capitalLedgers.reduce((sum, cl) => sum + Number(cl.profit_sharing_ratio || 0), 0);
    if (existingRatio + ratio > 100) {
      const proceed = window.confirm(
        `Profit-sharing ratios would total ${(existingRatio + ratio).toFixed(2)}% (existing ${existingRatio.toFixed(2)}% + ${ratio}%), which exceeds 100%.\n\nCreate this partner anyway?`
      );
      if (!proceed) return;
    }
    try {
      await window.electronAPI.createCapitalLedger({
        companyId,
        partnerName: newCapPartner,
        profitSharingRatio: ratio,
        openingCapital: Number(newCapOpening || 0),
      });
      showToast(`Capital ledger for ${newCapPartner} created!`);
      setShowCapModal(false);
      setNewCapPartner('');
      loadData();
    } catch (err) {
      showToast('Failed to create capital ledger: ' + err.message, 'error');
    }
  };

  const handleUpdateValuationPolicy = async (newMethod, newAllowNegative) => {
    const changes = [];
    if (newMethod !== companySettings.valuation_method) {
      changes.push(`Valuation method: ${companySettings.valuation_method} → ${newMethod}`);
    }
    if (Boolean(newAllowNegative) !== Boolean(companySettings.allow_negative_stock)) {
      changes.push(`Allow negative stock: ${companySettings.allow_negative_stock ? 'Yes' : 'No'} → ${newAllowNegative ? 'Yes' : 'No'}`);
    }
    if (changes.length === 0) return;
    const confirmed = window.confirm(
      `Apply this company-wide inventory policy change?\n\n${changes.join('\n')}\n\n` +
      `It affects valuation and stock checks for every item and cannot be undone from this screen.`
    );
    if (!confirmed) return;
    try {
      await window.electronAPI.updateCompanyValuationPolicy({
        companyId,
        valuationMethod: newMethod,
        allowNegativeStock: newAllowNegative,
      });
      setCompanySettings({
        valuation_method: newMethod,
        allow_negative_stock: newAllowNegative,
      });
      showToast(`Valuation policy updated to ${newMethod} (Allow negative: ${newAllowNegative ? 'Yes' : 'No'})`);
    } catch (err) {
      showToast('Failed to update policy: ' + err.message, 'error');
    }
  };

  const tabs = [
    { id: 'batches', label: 'Batches', icon: Warehouse, count: batches.length },
    { id: 'stock_journal', label: 'Stock Journal', icon: FileSpreadsheet },
    { id: 'stock_ledger', label: 'Stock Ledger', icon: Layers, count: stockLedger.length },
    { id: 'cost_centres', label: 'Cost Centres', icon: Building, count: costCentres.length },
    { id: 'valuation_settings', label: 'Valuation & Policy', icon: TrendingUp },
  ];

  return (
    <div className="page">
      <PageHeader
        icon={Boxes}
        title="Inventory & Stock Engine"
        subtitle="Items × Godowns × Batches · Stock Ledger Movements · Stock Journal · Valuation Policies"
        actions={
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadData} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
            Refresh
          </button>
        }
      />

      <Toast message={notification?.msg} type={notification?.type} />

      <FolioStrip
        items={[
          {
            label: 'Batches',
            value: batches.length,
            meta: 'Tracked lots on file',
            icon: Warehouse,
            accent: true,
          },
          {
            label: 'Products',
            value: products.length,
            meta: 'Stocked item master',
            icon: Boxes,
          },
          {
            label: 'Movements',
            value: stockLedger.length,
            meta: 'Stock ledger lines',
            icon: Layers,
          },
          {
            label: 'Cost centres',
            value: costCentres.length,
            meta: 'Allocation dimensions',
            icon: Coins,
          },
        ]}
      />

      <Tabs ariaLabel="Inventory sections" tabs={tabs} value={activeTab} onChange={setActiveTab} />

      <div role="tabpanel" id={`panel-${activeTab}`} aria-labelledby={`tab-${activeTab}`}>
        {activeTab === 'batches' && (
          <div className="stack">
            <div className="toolbar">
              <div className="toolbar-group">
                <label className="toolbar-label" htmlFor="inventory-product-filter">Filter</label>
                <select
                  id="inventory-product-filter"
                  value={selectedProduct}
                  onChange={(e) => setSelectedProduct(e.target.value)}
                  className="select"
                >
                  <option value="">All Products</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                {selectedProduct && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedProduct('')}>
                    Clear
                  </button>
                )}
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowBatchModal(true)}>
                <Plus size={14} /> New Batch
              </button>
            </div>

            <div className="table-card">
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Batch No</th>
                      <th>Product</th>
                      <th>Mfg Date</th>
                      <th>Expiry Date</th>
                      <th className="num">Opening Qty</th>
                      <th className="num">In Hand Qty</th>
                      <th className="num">Valuation Rate</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="tbl-empty">
                          No active batches recorded. Use “New Batch” to register inward inventory lots.
                        </td>
                      </tr>
                    ) : (
                      batches.map((b) => {
                        const prod = products.find((p) => p.id === b.item_id);
                        const isExpired = b.expiry_date && new Date(b.expiry_date) < new Date();
                        return (
                          <tr key={b.id}>
                            <td className="mono text-muted">{b.id}</td>
                            <td><span className="mono text-accent strong">{b.batch_no}</span></td>
                            <td>{prod ? prod.name : `Item #${b.item_id}`}</td>
                            <td className="text-muted">{b.manufacturing_date || '—'}</td>
                            <td>
                              {b.expiry_date ? (
                                <span className={isExpired ? 'text-danger strong' : ''}>
                                  {b.expiry_date}{isExpired ? ' · Expired' : ''}
                                </span>
                              ) : '—'}
                            </td>
                            <td className="num">{b.opening_qty}</td>
                            <td className="num strong">{b.qty_in_hand} {prod ? prod.unit : ''}</td>
                            <td className="num mono">₹{Number(b.valuation_rate || 0).toFixed(2)}</td>
                            <td>
                              <span className={`badge ${b.is_active ? 'badge-success' : 'badge-neutral'}`}>
                                {b.is_active ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'stock_journal' && (
          <div className="grid-2 grid-journal">
            <div className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title"><FileSpreadsheet size={16} /> Stock Journal Voucher Entry</h2>
                  <p className="card-sub">
                    Record verified physical counts against current book quantities. Posting writes balancing entries to the stock ledger.
                  </p>
                </div>
              </div>
              <form onSubmit={handlePostStockJournal} className="card-body stack">
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="sj-product">Select Product *</label>
                    <select
                      id="sj-product"
                      value={sjItem}
                      onChange={(e) => {
                        const id = e.target.value;
                        setSjItem(id);
                        const prod = products.find((p) => p.id === Number(id));
                        if (prod) {
                          setSjBookQty(prod.stock_quantity || 0);
                          setSjRate(prod.price || 0);
                        }
                      }}
                      required
                      className="select"
                    >
                      <option value="">Choose a product</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (Current stock: {p.stock_quantity} {p.unit})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="sj-godown">Godown / Location</label>
                    <select
                      id="sj-godown"
                      value={sjGodown}
                      onChange={(e) => setSjGodown(e.target.value)}
                      className="select"
                    >
                      {godowns.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}{g.location ? ` (${g.location})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="panel-inset">
                  <div className="form-grid-3">
                    <div className="field">
                      <label htmlFor="sj-book">Book Quantity</label>
                      <input id="sj-book" type="number" value={sjBookQty} disabled className="input strong" />
                    </div>
                    <div className="field">
                      <label htmlFor="sj-physical">Physical Verified Count *</label>
                      <input
                        id="sj-physical"
                        type="number"
                        step="any"
                        value={sjPhysicalQty}
                        onChange={(e) => setSjPhysicalQty(e.target.value)}
                        required
                        placeholder="Enter physical count"
                        className="input strong"
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="sj-rate">Unit Valuation Rate (₹)</label>
                      <input
                        id="sj-rate"
                        type="number"
                        step="any"
                        value={sjRate}
                        onChange={(e) => setSjRate(e.target.value)}
                        placeholder="Rate"
                        className="input mono"
                      />
                    </div>
                  </div>
                </div>

                {sjPhysicalQty !== '' && (
                  <div className="alert alert-info">
                    <div className="row between w-full">
                      <span>
                        <strong>Variance:</strong> {Number(sjPhysicalQty) - Number(sjBookQty)} units{' '}
                        {Number(sjPhysicalQty) >= Number(sjBookQty) ? '(surplus / receipt)' : '(shortage / issue)'}
                      </span>
                      <span>
                        <strong>Estimated impact:</strong> ₹
                        {(Math.abs(Number(sjPhysicalQty) - Number(sjBookQty)) * Number(sjRate || 0)).toFixed(2)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="field">
                  <label htmlFor="sj-narration">Narration</label>
                  <input
                    id="sj-narration"
                    type="text"
                    value={sjNarration}
                    onChange={(e) => setSjNarration(e.target.value)}
                    className="input"
                  />
                </div>

                <button type="submit" className="btn btn-primary btn-block">
                  Post Stock Journal Voucher
                </button>
              </form>
            </div>

            <div className="card">
              <div className="card-head">
                <h3 className="card-title">Stock Journal Policy</h3>
              </div>
              <div className="card-body stack small text-muted">
                <p>
                  Stock journals record internal transfers and physical count adjustments without requiring a financial invoice.
                </p>
                <div className="alert alert-warn">
                  <div>
                    <div className="alert-title">Negative stock handling</div>
                    <div>
                      When permitted by company policy, shortages below zero are flagged with a warning rather than blocking the posting.
                    </div>
                  </div>
                </div>
                <ul className="list">
                  <li>Surplus increments <span className="mono">stock_ledger.in_qty</span></li>
                  <li>Shortage increments <span className="mono">stock_ledger.out_qty</span></li>
                  <li>Batch balances are synchronized automatically</li>
                </ul>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'stock_ledger' && (
          <div className="stack">
            <div className="toolbar">
              <div className="toolbar-group">
                <span className="toolbar-label">Chronological movements</span>
                <span className="toolbar-meta">Every posted stock movement, newest first</span>
                {selectedProduct && (
                  <span className="toolbar-meta">
                    Product filter: <strong>{products.find(p => String(p.id) === String(selectedProduct))?.name || `#${selectedProduct}`}</strong>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedProduct('')}>Clear</button>
                  </span>
                )}
                {selectedGodown && (
                  <span className="toolbar-meta">
                    Godown filter: <strong>{godowns.find(g => String(g.id) === String(selectedGodown))?.name || `#${selectedGodown}`}</strong>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedGodown('')}>Clear</button>
                  </span>
                )}
              </div>
              <span className="toolbar-meta">Showing last {stockLedger.length} rows</span>
            </div>

            <div className="table-card">
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Date</th>
                      <th>Product</th>
                      <th>Godown</th>
                      <th>Batch</th>
                      <th className="num">In Qty</th>
                      <th className="num">Out Qty</th>
                      <th className="num">Balance Qty</th>
                      <th className="num">Unit Rate</th>
                      <th>Method</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stockLedger.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="tbl-empty">No stock movement entries recorded yet.</td>
                      </tr>
                    ) : (
                      stockLedger.map((sl) => (
                        <tr key={sl.id}>
                          <td className="mono text-muted">{sl.id}</td>
                          <td className="text-muted">{sl.entry_date}</td>
                          <td className="strong">{sl.product_name}</td>
                          <td className="text-muted">{sl.godown_name || 'Main Location'}</td>
                          <td><span className="mono text-accent">{sl.batch_no || '—'}</span></td>
                          <td className="num">
                            {sl.in_qty > 0 ? <span className="text-success strong">+{sl.in_qty}</span> : '—'}
                          </td>
                          <td className="num">
                            {sl.out_qty > 0 ? <span className="text-danger strong">-{sl.out_qty}</span> : '—'}
                          </td>
                          <td className="num strong">{sl.balance_qty}</td>
                          <td className="num mono">₹{Number(sl.unit_rate || 0).toFixed(2)}</td>
                          <td><span className="badge badge-info">{sl.valuation_method || 'FIFO'}</span></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            {stockLedger.length >= stockLimit && (
              <div style={{ textAlign: 'center', marginTop: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setStockLimit(limit => limit + 100)}
                  disabled={loading}
                >
                  Load 100 more movements
                </button>
              </div>
            )}
          </div>
        )}

        {activeTab === 'cost_centres' && (
          <div className="grid-2">
            <div className="card">
              <div className="card-head">
                <div>
                  <h3 className="card-title"><Building size={16} /> Cost Centres Master</h3>
                  <p className="card-sub">Track expenditure and income by branch, department, or project.</p>
                </div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowCcModal(true)}>
                  <Plus size={14} /> Add Cost Centre
                </button>
              </div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Name</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {costCentres.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="tbl-empty">No cost centres configured.</td>
                      </tr>
                    ) : (
                      costCentres.map((cc) => (
                        <tr key={cc.id}>
                          <td><span className="mono text-accent strong">{cc.code || '—'}</span></td>
                          <td>{cc.name}</td>
                          <td>
                            <span className={`badge ${cc.is_active ? 'badge-success' : 'badge-neutral'}`}>
                              {cc.is_active ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <div className="card-head">
                <div>
                  <h3 className="card-title"><Coins size={16} /> Capital Ledgers</h3>
                  <p className="card-sub">Track partner equity, opening capital, and profit-sharing ratios.</p>
                </div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowCapModal(true)}>
                  <Plus size={14} /> Add Partner
                </button>
              </div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Partner Name</th>
                      <th className="num">Ratio (%)</th>
                      <th className="num">Opening Capital</th>
                      <th className="num">Current Capital</th>
                    </tr>
                  </thead>
                  <tbody>
                    {capitalLedgers.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="tbl-empty">No partner capital ledgers set up.</td>
                      </tr>
                    ) : (
                      capitalLedgers.map((cl) => (
                        <tr key={cl.id}>
                          <td className="strong">{cl.partner_name}</td>
                          <td className="num mono">{cl.profit_sharing_ratio}%</td>
                          <td className="num mono">₹{Number(cl.opening_capital || 0).toLocaleString()}</td>
                          <td className="num mono strong">₹{Number(cl.current_capital || 0).toLocaleString()}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'valuation_settings' && (
          <div className="card narrow">
            <div className="card-head">
              <div>
                <h2 className="card-title"><TrendingUp size={16} /> Company Inventory Valuation & Policy</h2>
                <p className="card-sub">Configure the cost consumption method and how negative stock is handled.</p>
              </div>
            </div>
            <div className="card-body stack">
              <div>
                <span className="label">Valuation Layer Method</span>
                <div className="choice-grid">
                  <button
                    type="button"
                    className="choice-card"
                    aria-pressed={companySettings.valuation_method === 'FIFO'}
                    onClick={() => handleUpdateValuationPolicy('FIFO', companySettings.allow_negative_stock)}
                  >
                    <span className="choice-title">FIFO (First-In, First-Out)</span>
                    <span className="choice-sub">Issues consume the oldest received batches first.</span>
                  </button>
                  <button
                    type="button"
                    className="choice-card"
                    aria-pressed={
                      companySettings.valuation_method === 'MWA' ||
                      companySettings.valuation_method === 'WEIGHTED_AVERAGE'
                    }
                    onClick={() => handleUpdateValuationPolicy('MWA', companySettings.allow_negative_stock)}
                  >
                    <span className="choice-title">Moving Weighted Average</span>
                    <span className="choice-sub">Average cost is recalculated continuously with each receipt.</span>
                  </button>
                </div>
              </div>

              <div className="setting-row">
                <div>
                  <div className="strong small">Allow Negative Stock Policy</div>
                  <div className="small text-muted">
                    When enabled, vouchers with insufficient stock raise a warning instead of a hard error.
                  </div>
                </div>
                <div className="row">
                  <span className="small text-muted">
                    {companySettings.allow_negative_stock ? 'Permitted' : 'Blocked'}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(companySettings.allow_negative_stock)}
                    aria-label="Allow negative stock"
                    className="switch"
                    onClick={() =>
                      handleUpdateValuationPolicy(
                        companySettings.valuation_method,
                        companySettings.allow_negative_stock ? 0 : 1
                      )
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <Modal
        open={showBatchModal}
        onClose={() => setShowBatchModal(false)}
        title="Register New Inward Batch"
        subtitle="Create an inventory lot with manufacturing, expiry, and valuation details."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setShowBatchModal(false)}>
              Cancel
            </button>
            <button type="submit" form="batch-form" className="btn btn-primary">Save Batch</button>
          </>
        }
      >
        <form id="batch-form" onSubmit={handleCreateBatch} className="stack">
          <div className="field">
            <label htmlFor="batch-product">Product *</label>
            <select
              id="batch-product"
              value={newBatchItem}
              onChange={(e) => setNewBatchItem(e.target.value)}
              required
              className="select"
            >
              <option value="">Choose a product</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="batch-no">Batch Number *</label>
            <input
              id="batch-no"
              type="text"
              value={newBatchNo}
              onChange={(e) => setNewBatchNo(e.target.value)}
              placeholder="e.g. BATCH-2026-X1"
              required
              className="input mono"
            />
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="batch-mfg">Mfg Date</label>
              <input
                id="batch-mfg"
                type="date"
                value={newBatchMfg}
                onChange={(e) => setNewBatchMfg(e.target.value)}
                className="input"
              />
            </div>
            <div className="field">
              <label htmlFor="batch-exp">Expiry Date</label>
              <input
                id="batch-exp"
                type="date"
                value={newBatchExp}
                onChange={(e) => setNewBatchExp(e.target.value)}
                className="input"
              />
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="batch-qty">Opening Qty</label>
              <input
                id="batch-qty"
                type="number"
                step="any"
                value={newBatchQty}
                onChange={(e) => setNewBatchQty(e.target.value)}
                className="input"
              />
            </div>
            <div className="field">
              <label htmlFor="batch-rate">Valuation Rate (₹)</label>
              <input
                id="batch-rate"
                type="number"
                step="any"
                value={newBatchRate}
                onChange={(e) => setNewBatchRate(e.target.value)}
                className="input mono"
              />
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={showCcModal}
        onClose={() => setShowCcModal(false)}
        title="Add Cost Centre"
        subtitle="Create a branch, department, or project dimension for postings."
        size="modal-sm"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setShowCcModal(false)}>
              Cancel
            </button>
            <button type="submit" form="cc-form" className="btn btn-primary">Save</button>
          </>
        }
      >
        <form id="cc-form" onSubmit={handleCreateCostCentre} className="stack">
          <div className="field">
            <label htmlFor="cc-name">Name *</label>
            <input
              id="cc-name"
              type="text"
              value={newCcName}
              onChange={(e) => setNewCcName(e.target.value)}
              placeholder="e.g. Pune Factory Branch"
              required
              className="input"
            />
          </div>
          <div className="field">
            <label htmlFor="cc-code">Code</label>
            <input
              id="cc-code"
              type="text"
              value={newCcCode}
              onChange={(e) => setNewCcCode(e.target.value)}
              placeholder="e.g. CC-PUN"
              className="input mono"
            />
          </div>
        </form>
      </Modal>

      <Modal
        open={showCapModal}
        onClose={() => setShowCapModal(false)}
        title="Add Partner Capital Ledger"
        subtitle="Record equity, profit-sharing ratio, and opening capital."
        size="modal-sm"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setShowCapModal(false)}>
              Cancel
            </button>
            <button type="submit" form="cap-form" className="btn btn-primary">Create Ledger</button>
          </>
        }
      >
        <form id="cap-form" onSubmit={handleCreateCapitalLedger} className="stack">
          <div className="field">
            <label htmlFor="cap-partner">Partner Name *</label>
            <input
              id="cap-partner"
              type="text"
              value={newCapPartner}
              onChange={(e) => setNewCapPartner(e.target.value)}
              placeholder="e.g. Sunita Nair"
              required
              className="input"
            />
          </div>
          <div className="field">
            <label htmlFor="cap-ratio">Profit Sharing Ratio (%)</label>
            <input
              id="cap-ratio"
              type="number"
              step="any"
              value={newCapRatio}
              onChange={(e) => setNewCapRatio(e.target.value)}
              placeholder="50"
              className="input"
            />
          </div>
          <div className="field">
            <label htmlFor="cap-opening">Opening Capital (₹)</label>
            <input
              id="cap-opening"
              type="number"
              step="any"
              value={newCapOpening}
              onChange={(e) => setNewCapOpening(e.target.value)}
              className="input mono"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}
