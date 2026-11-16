'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateLineTax, isValidCalendarDate } = require('../packages/invoix-core/src/accounting/tax-rates');

/**
 * Headless state machine simulating NewInvoice line-item tax resolution.
 * Controls async resolution order, freshness, manual overrides, reorders,
 * removals, date shifts, and pending saves.
 */
class InvoiceResolutionEngine {
  constructor({ resolveApi, products = [], companyId = 1, isInterState = false, isRcm = false }) {
    this.resolveApi = resolveApi;
    this.products = products;
    this.companyId = companyId;
    this.isInterState = isInterState;
    this.isRcm = isRcm;
    this.invoiceDate = '2024-05-01';
    this.items = [];
    this.lineReqMap = new Map();
    this.pendingResolutions = new Map();
    this.listeners = [];
  }

  createLine(initial = {}) {
    return {
      id: 'line_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now() + '_' + Math.random(),
      product_id: null,
      description: '',
      hsn_code: '',
      quantity: 1,
      rate: 100,
      discount_percent: 0,
      gst_rate: 18,
      cess: 0,
      tax_rate_id: null,
      rate_source: 'product',
      manual_override: false,
      resolved_effective_from: '',
      tax_resolving: false,
      lookup_error: null,
      ...initial,
    };
  }

  addLine(initial = {}) {
    const line = this.createLine(initial);
    this.items.push(line);
    if (line.hsn_code && !line.manual_override) {
      this.resolveLine(line.id, line.hsn_code, this.invoiceDate);
    }
    return line;
  }

  removeLine(id) {
    this.items = this.items.filter((i) => i.id !== id);
    this.lineReqMap.delete(id);
    this.pendingResolutions.delete(id);
  }

  reorderLines(newItems) {
    this.items = [...newItems];
  }

  setManualOverride(id, rate) {
    const item = this.items.find((i) => i.id === id);
    if (item) {
      item.gst_rate = Number(rate);
      item.manual_override = true;
      item.rate_source = 'manual';
      item.tax_rate_id = null;
      item.resolved_effective_from = '';
      item.tax_resolving = false;
      item.lookup_error = null;
    }
  }

  setHsn(id, hsn) {
    const item = this.items.find((i) => i.id === id);
    if (!item) return;
    const clean = String(hsn || '').trim().toUpperCase();
    item.hsn_code = clean;
    if (!item.manual_override) {
      this.resolveLine(id, clean, this.invoiceDate);
    }
  }

  setInvoiceDate(date) {
    this.invoiceDate = date;
    for (const item of this.items) {
      if (item.hsn_code && !item.manual_override) {
        this.resolveLine(item.id, item.hsn_code, date);
      }
    }
  }

  setCompanyId(cid) {
    this.companyId = cid;
    for (const item of this.items) {
      if (item.hsn_code && !item.manual_override) {
        this.resolveLine(item.id, item.hsn_code, this.invoiceDate);
      }
    }
  }

  async resolveLine(lineId, rawHsn, date) {
    const cleanHsn = String(rawHsn || '').trim().toUpperCase();
    const companyId = this.companyId;

    if (!cleanHsn || !date) {
      this.lineReqMap.delete(lineId);
      this.pendingResolutions.delete(lineId);
      const item = this.items.find((i) => i.id === lineId);
      if (item && !item.manual_override) {
        const prod = this.products.find((p) => p.id === item.product_id);
        if (prod && prod.gst_rate != null) {
          item.gst_rate = Number(prod.gst_rate);
          item.cess = Number(prod.cess || 0);
          item.tax_rate_id = null;
          item.rate_source = 'product';
          item.resolved_effective_from = '';
        } else {
          item.tax_rate_id = null;
          item.rate_source = item.product_id ? 'product' : 'unresolved';
          item.resolved_effective_from = '';
        }
        item.tax_resolving = false;
        item.lookup_error = null;
      }
      return;
    }

    const currentSeq = (this.lineReqMap.get(lineId)?.seq || 0) + 1;
    this.lineReqMap.set(lineId, { seq: currentSeq, hsn: cleanHsn, date, companyId });

    const item = this.items.find((i) => i.id === lineId);
    if (item && !item.manual_override) {
      item.tax_resolving = true;
      item.lookup_error = null;
    }

    const promise = (async () => {
      try {
        const res = await this.resolveApi({ companyId, hsnSac: cleanHsn, date });
        return { resolved: res, error: null };
      } catch (err) {
        return { resolved: null, error: err.message || 'Lookup failed' };
      }
    })();

    this.pendingResolutions.set(lineId, promise);

    try {
      const { resolved, error } = await promise;

      // Freshness check: has another request fired for this line?
      const active = this.lineReqMap.get(lineId);
      if (!active || active.seq !== currentSeq) {
        return; // Discard stale response
      }

      const curItem = this.items.find((i) => i.id === lineId);
      if (!curItem) return; // Line was removed while in flight

      // Manual override during in-flight lookup wins
      if (curItem.manual_override) return;

      // Check inputs still match
      if (curItem.hsn_code !== cleanHsn) return;

      curItem.tax_resolving = false;

      if (error) {
        curItem.lookup_error = error;
        curItem.tax_rate_id = null;
        curItem.rate_source = 'unresolved';
      } else if (resolved) {
        curItem.gst_rate = Number(resolved.rate);
        curItem.cess = Number(resolved.cess || 0);
        curItem.tax_rate_id = resolved.id;
        curItem.rate_source = 'master';
        curItem.resolved_effective_from = resolved.effective_from;
        curItem.lookup_error = null;
      } else {
        const prod = this.products.find((p) => p.id === curItem.product_id);
        if (prod && prod.gst_rate != null) {
          curItem.gst_rate = Number(prod.gst_rate);
          curItem.cess = Number(prod.cess || 0);
          curItem.tax_rate_id = null;
          curItem.rate_source = 'product';
        } else {
          curItem.tax_rate_id = null;
          curItem.rate_source = curItem.product_id ? 'product' : 'unresolved';
        }
        curItem.resolved_effective_from = '';
        curItem.lookup_error = null;
      }
    } finally {
      if (this.pendingResolutions.get(lineId) === promise) {
        this.pendingResolutions.delete(lineId);
      }
    }
  }

  async saveInvoice() {
    // Deterministic save: await all pending resolutions before saving
    if (this.pendingResolutions.size > 0) {
      await Promise.all(Array.from(this.pendingResolutions.values()));
    }

    let subTotal = 0, discountTotal = 0, cgstTotal = 0, sgstTotal = 0, igstTotal = 0, cessTotal = 0, grandTotal = 0;
    const processedItems = this.items.map((item) => {
      const qty = item.quantity;
      const rate = item.rate;
      const discAmt = (qty * rate * item.discount_percent) / 100;
      const taxable = qty * rate - discAmt;
      const calc = calculateLineTax({
        taxableValue: taxable,
        isInterState: this.isInterState,
        isRcm: this.isRcm,
        gstRate: item.gst_rate,
        cessRate: item.cess,
      });
      subTotal += qty * rate;
      discountTotal += discAmt;
      cgstTotal += calc.cgst;
      sgstTotal += calc.sgst;
      igstTotal += calc.igst;
      cessTotal += calc.cess;
      grandTotal += calc.total;

      return {
        ...item,
        taxable_value: calc.taxable,
        cgst: calc.cgst,
        sgst: calc.sgst,
        igst: calc.igst,
        cess: calc.cess,
        total: calc.total,
      };
    });

    return {
      subTotal,
      discountTotal,
      cgstTotal,
      sgstTotal,
      igstTotal,
      cessTotal,
      grandTotal,
      items: processedItems,
    };
  }
}

test('P0: Three lines resolving out of order all complete independently', async () => {
  const delays = { '1001': 50, '1002': 10, '1003': 30 }; // Line 2 finishes first, then 3, then 1
  const master = {
    '1001': { id: 101, rate: 5, cess: 0, effective_from: '2024-01-01' },
    '1002': { id: 102, rate: 12, cess: 0, effective_from: '2024-01-01' },
    '1003': { id: 103, rate: 18, cess: 0, effective_from: '2024-01-01' },
  };

  const resolveApi = async ({ hsnSac }) => {
    await new Promise((r) => setTimeout(r, delays[hsnSac] || 5));
    return master[hsnSac] || null;
  };

  const engine = new InvoiceResolutionEngine({ resolveApi });
  const l1 = engine.addLine({ hsn_code: '1001' });
  const l2 = engine.addLine({ hsn_code: '1002' });
  const l3 = engine.addLine({ hsn_code: '1003' });

  // Await save which awaits all pending lookups
  const invoice = await engine.saveInvoice();

  const item1 = invoice.items.find((i) => i.id === l1.id);
  const item2 = invoice.items.find((i) => i.id === l2.id);
  const item3 = invoice.items.find((i) => i.id === l3.id);

  assert.equal(item1.gst_rate, 5);
  assert.equal(item1.tax_rate_id, 101);
  assert.equal(item1.rate_source, 'master');

  assert.equal(item2.gst_rate, 12);
  assert.equal(item2.tax_rate_id, 102);
  assert.equal(item2.rate_source, 'master');

  assert.equal(item3.gst_rate, 18);
  assert.equal(item3.tax_rate_id, 103);
  assert.equal(item3.rate_source, 'master');
});

test('P0: Second date change before first completes invalidates older requests', async () => {
  let callCount = 0;
  const resolveApi = async ({ date }) => {
    callCount++;
    if (date === '2024-01-01') {
      // Slow initial response
      await new Promise((r) => setTimeout(r, 60));
      return { id: 201, rate: 5, effective_from: '2020-01-01' };
    }
    // Fast second response (newer rate window)
    await new Promise((r) => setTimeout(r, 10));
    return { id: 202, rate: 18, effective_from: '2025-01-01' };
  };

  const engine = new InvoiceResolutionEngine({ resolveApi });
  const l1 = engine.addLine({ hsn_code: '1001' });

  // First date change (slow: 60ms)
  engine.setInvoiceDate('2024-01-01');
  // Immediately second date change (fast: 10ms)
  await new Promise((r) => setTimeout(r, 5));
  engine.setInvoiceDate('2025-06-01');

  const invoice = await engine.saveInvoice();
  const item = invoice.items.find((i) => i.id === l1.id);

  // Must reflect the newer 2025 rate, not the late-arriving 2024 rate!
  assert.equal(item.gst_rate, 18);
  assert.equal(item.tax_rate_id, 202);
});

test('P0: Line removal while resolution is pending drops response safely', async () => {
  const resolveApi = async () => {
    await new Promise((r) => setTimeout(r, 40));
    return { id: 301, rate: 12, effective_from: '2024-01-01' };
  };

  const engine = new InvoiceResolutionEngine({ resolveApi });
  const l1 = engine.addLine({ hsn_code: '1001' });
  const l2 = engine.addLine({ hsn_code: '1002' });

  // Remove line 1 while its lookup is pending
  engine.removeLine(l1.id);

  const invoice = await engine.saveInvoice();
  assert.equal(invoice.items.length, 1);
  assert.equal(invoice.items[0].id, l2.id);
  assert.equal(invoice.items[0].gst_rate, 12);
});

test('P0: Line reordering does not cross-contaminate rates', async () => {
  const delays = { '1001': 40, '1002': 10 };
  const master = {
    '1001': { id: 401, rate: 5, effective_from: '2024-01-01' },
    '1002': { id: 402, rate: 28, effective_from: '2024-01-01' },
  };
  const resolveApi = async ({ hsnSac }) => {
    await new Promise((r) => setTimeout(r, delays[hsnSac]));
    return master[hsnSac];
  };

  const engine = new InvoiceResolutionEngine({ resolveApi });
  const l1 = engine.addLine({ hsn_code: '1001' });
  const l2 = engine.addLine({ hsn_code: '1002' });

  // Reverse line order in array while lookups in flight
  engine.reorderLines([l2, l1]);

  const invoice = await engine.saveInvoice();
  const resL1 = invoice.items.find((i) => i.id === l1.id);
  const resL2 = invoice.items.find((i) => i.id === l2.id);

  assert.equal(resL1.gst_rate, 5);
  assert.equal(resL1.hsn_code, '1001');

  assert.equal(resL2.gst_rate, 28);
  assert.equal(resL2.hsn_code, '1002');
});

test('P0: Manual override during in-flight lookup wins over pending response', async () => {
  const resolveApi = async () => {
    await new Promise((r) => setTimeout(r, 40));
    return { id: 501, rate: 18, effective_from: '2024-01-01' };
  };

  const engine = new InvoiceResolutionEngine({ resolveApi });
  const l1 = engine.addLine({ hsn_code: '1001' });

  // User manually overrides rate to 12% while master lookup is pending
  engine.setManualOverride(l1.id, 12);

  const invoice = await engine.saveInvoice();
  const item = invoice.items.find((i) => i.id === l1.id);

  assert.equal(item.gst_rate, 12);
  assert.equal(item.manual_override, true);
  assert.equal(item.rate_source, 'manual');
  assert.equal(item.tax_rate_id, null);
});

test('P1: Clearing classification restores product fallback or marks unresolved', async () => {
  const products = [{ id: 99, name: 'Widget', price: 100, gst_rate: 18, cess: 0 }];
  const resolveApi = async ({ hsnSac }) => {
    if (hsnSac === '9999') return { id: 601, rate: 28, effective_from: '2024-01-01' };
    return null;
  };

  const engine = new InvoiceResolutionEngine({ resolveApi, products });
  const l1 = engine.addLine({ product_id: 99, hsn_code: '9999' });

  await engine.saveInvoice();
  assert.equal(engine.items[0].gst_rate, 28);
  assert.equal(engine.items[0].rate_source, 'master');

  // Clear HSN classification
  engine.setHsn(l1.id, '');
  await engine.saveInvoice();

  // Master rate must NOT remain! Restores product fallback rate 18%!
  assert.equal(engine.items[0].gst_rate, 18);
  assert.equal(engine.items[0].rate_source, 'product');
  assert.equal(engine.items[0].tax_rate_id, null);
});
