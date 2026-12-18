'use strict';

const { round2, paiseAdd, paiseSub } = require('../util/money');

/**
 * Standard Indian GST Statutory Rates (Schedule I - VI of CGST Act)
 */
const GST_RATES = [0, 0.1, 0.25, 1.5, 3, 5, 6, 7.5, 12, 18, 28];

/**
 * Supply Types recognized by GSTN Portal
 */
const SupplyType = {
  B2B: 'B2B',
  B2CL: 'B2CL', // Large customer interstate > 2.5 Lakhs
  B2CS: 'B2CS', // Small consumer
  EXEMPT: 'EXEMPT',
  NIL_RATED: 'NIL_RATED',
  NON_GST: 'NON_GST',
  SEZ_WITH_PAY: 'SEZWP',
  SEZ_WITHOUT_PAY: 'SEWOP',
  DEEMED_EXPORT: 'DEEMED_EXPORT',
};

/**
 * Standard GST State Codes (Schedule to GST Act)
 */
const INDIAN_STATES = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '28', name: 'Andhra Pradesh' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh (New)' },
  { code: '38', name: 'Ladakh' },
  { code: '97', name: 'Other Territory' }
];

/**
 * Checks whether supply is interstate based on Place of Supply state code
 * and Tax Unit (Supplier) state code.
 */
function isInterStateSupply(taxUnitStateCode, placeOfSupplyStateCode) {
  if (!taxUnitStateCode || !placeOfSupplyStateCode) return false;
  const unit = String(taxUnitStateCode).padStart(2, '0');
  const pos = String(placeOfSupplyStateCode).padStart(2, '0');
  return unit !== pos;
}

/**
 * Computes GST line-item tax breakdown.
 *
 * @param {Object} item - line item with quantity, rate, discount_percent, gst_rate, cess_rate, etc.
 * @param {Object} context - { taxUnitStateCode, placeOfSupplyStateCode, isReverseCharge, supplyType }
 */
function computeLineTax(item, context = {}) {
  // An explicit zero quantity is meaningful (free samples, corrections) and
  // must not be silently converted into one chargeable unit. Only a genuinely
  // absent quantity falls back to the historical default of 1.
  const parsedQty = parseFloat(item.quantity);
  const qty = item.quantity === undefined || item.quantity === null || item.quantity === ''
    ? 1
    : (Number.isFinite(parsedQty) ? Math.max(0, parsedQty) : 0);
  const rate = parseFloat(item.rate) || 0;
  const discPct = parseFloat(item.discount_percent) || 0;
  const gstRate = parseFloat(item.gst_rate) || 0;
  const cessRate = parseFloat(item.cess_rate ?? item.cess) || 0;

  const grossLine = round2(qty * rate);
  const discAmount = round2(grossLine * (discPct / 100));
  const taxableValue = round2(grossLine - discAmount);

  const isInterState = isInterStateSupply(
    context.taxUnitStateCode,
    context.placeOfSupplyStateCode
  );
  const isRcm = Boolean(context.isReverseCharge || item.is_reverse_charge);

  let cgst = 0;
  let sgst = 0;
  let igst = 0;

  let rcmCgst = 0;
  let rcmSgst = 0;
  let rcmIgst = 0;

  if (isRcm) {
    if (isInterState) {
      rcmIgst = round2(taxableValue * (gstRate / 100));
    } else {
      rcmCgst = round2(taxableValue * (gstRate / 200));
      rcmSgst = round2(taxableValue * (gstRate / 200));
    }
    // On outward RCM sales, supplier does not charge tax to customer
    cgst = 0;
    sgst = 0;
    igst = 0;
  } else {
    if (isInterState) {
      igst = round2(taxableValue * (gstRate / 100));
    } else {
      cgst = round2(taxableValue * (gstRate / 200));
      sgst = round2(taxableValue * (gstRate / 200));
    }
  }

  const cess = round2(taxableValue * (cessRate / 100));
  const totalTax = isRcm ? 0 : paiseAdd(cgst, sgst, igst, cess);
  // Cess is part of the self-assessed RCM liability too.
  const rcmTax = isRcm ? paiseAdd(rcmCgst, rcmSgst, rcmIgst, cess) : 0;
  const lineTotal = paiseAdd(taxableValue, totalTax);

  return {
    quantity: qty,
    rate,
    discount_percent: discPct,
    discount_amount: discAmount,
    taxable_value: taxableValue,
    gst_rate: gstRate,
    cess_rate: cessRate,
    is_interstate: isInterState,
    is_rcm: isRcm,
    cgst,
    sgst,
    igst,
    cess,
    rcm_cgst: rcmCgst,
    rcm_sgst: rcmSgst,
    rcm_igst: rcmIgst,
    rcm_tax: rcmTax,
    total_tax: totalTax,
    total: lineTotal,
  };
}

/**
 * Computes complete document-level GST summary from line items.
 */
function computeDocumentTax(items, context = {}) {
  let subTotal = 0;
  let discountTotal = 0;
  let taxableTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;
  let cessTotal = 0;
  let rcmCgstTotal = 0;
  let rcmSgstTotal = 0;
  let rcmIgstTotal = 0;
  let rcmTaxTotal = 0;
  let grandTotal = 0;

  const processedItems = items.map((item) => {
    const res = computeLineTax(item, context);
    subTotal = paiseAdd(subTotal, round2(res.quantity * res.rate));
    discountTotal = paiseAdd(discountTotal, res.discount_amount);
    taxableTotal = paiseAdd(taxableTotal, res.taxable_value);
    cgstTotal = paiseAdd(cgstTotal, res.cgst);
    sgstTotal = paiseAdd(sgstTotal, res.sgst);
    igstTotal = paiseAdd(igstTotal, res.igst);
    cessTotal = paiseAdd(cessTotal, res.cess);
    rcmCgstTotal = paiseAdd(rcmCgstTotal, res.rcm_cgst);
    rcmSgstTotal = paiseAdd(rcmSgstTotal, res.rcm_sgst);
    rcmIgstTotal = paiseAdd(rcmIgstTotal, res.rcm_igst);
    rcmTaxTotal = paiseAdd(rcmTaxTotal, res.rcm_tax);
    grandTotal = paiseAdd(grandTotal, res.total);
    return { ...item, ...res };
  });

  return {
    sub_total: subTotal,
    discount_total: discountTotal,
    taxable_total: taxableTotal,
    // Backward-compatible aliases consumed by desktop/web host services.
    taxable_value: taxableTotal,
    rcm_total: rcmTaxTotal,
    tds_total: 0,
    tcs_total: 0,
    is_reverse_charge: Boolean(
      context.isReverseCharge || items.some((i) => i && i.is_reverse_charge)
    ),
    cgst_total: cgstTotal,
    sgst_total: sgstTotal,
    igst_total: igstTotal,
    cess_total: cessTotal,
    rcm_cgst_total: rcmCgstTotal,
    rcm_sgst_total: rcmSgstTotal,
    rcm_igst_total: rcmIgstTotal,
    rcm_tax_total: rcmTaxTotal,
    rcm_cgst: rcmCgstTotal,
    rcm_sgst: rcmSgstTotal,
    rcm_igst: rcmIgstTotal,
    grand_total: grandTotal,
    items: processedItems,
  };
}

/**
 * Lists all tax units for a company.
 */
function listTaxUnits(db, companyId = 1) {
  try {
    return db.prepare(`
      SELECT * FROM tax_units
      WHERE company_id = ?
      ORDER BY is_default DESC, name ASC
    `).all(companyId);
  } catch {
    return [];
  }
}

/**
 * Retrieves a single tax unit by ID.
 */
function getTaxUnit(db, taxUnitId) {
  try {
    return db.prepare('SELECT * FROM tax_units WHERE id = ?').get(taxUnitId) || null;
  } catch {
    return null;
  }
}

/**
 * Creates a new tax unit.
 */
function createTaxUnit(db, {
  companyId = 1,
  name,
  gstin = '',
  pan = '',
  stateCode = 0,
  address = '',
  isDefault = 0,
  portalBaseUrl = '',
  portalAuthMode = '',
  portalAppKey = '',
  portalSandbox = 1
} = {}) {
  if (!name) throw new Error('Tax unit name is required');
  if (isDefault) {
    db.prepare('UPDATE tax_units SET is_default = 0 WHERE company_id = ?').run(companyId);
  }
  const stmt = db.prepare(`
    INSERT INTO tax_units (
      company_id, name, gstin, pan, state_code, address, is_default, is_active,
      portal_base_url, portal_auth_mode, portal_app_key, portal_sandbox
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
  `);
  stmt.run(
    companyId,
    name,
    gstin,
    pan,
    Number(stateCode || 0),
    address,
    isDefault ? 1 : 0,
    portalBaseUrl,
    portalAuthMode,
    portalAppKey,
    portalSandbox ? 1 : 0
  );
  const id = db.prepare('SELECT last_insert_rowid() AS id').get()?.id || 0;
  return { id, ok: true };
}

/**
 * Updates an existing tax unit.
 */
function updateTaxUnit(db, taxUnitId, updates = {}) {
  const existing = getTaxUnit(db, taxUnitId);
  if (!existing) throw new Error(`Tax unit with ID ${taxUnitId} not found`);

  if (updates.isDefault) {
    db.prepare('UPDATE tax_units SET is_default = 0 WHERE company_id = ?').run(existing.company_id);
  }

  const name = updates.name !== undefined ? updates.name : existing.name;
  const gstin = updates.gstin !== undefined ? updates.gstin : existing.gstin;
  const pan = updates.pan !== undefined ? updates.pan : existing.pan;
  const stateCode = updates.stateCode !== undefined ? updates.stateCode : existing.state_code;
  const address = updates.address !== undefined ? updates.address : existing.address;
  const isDefault = updates.isDefault !== undefined ? (updates.isDefault ? 1 : 0) : existing.is_default;
  const isActive = updates.isActive !== undefined ? (updates.isActive ? 1 : 0) : existing.is_active;

  db.prepare(`
    UPDATE tax_units
    SET name = ?, gstin = ?, pan = ?, state_code = ?, address = ?, is_default = ?, is_active = ?
    WHERE id = ?
  `).run(name, gstin, pan, Number(stateCode || 0), address, isDefault, isActive, taxUnitId);

  return { ok: true, id: taxUnitId };
}

/**
 * Deletes a tax unit.
 */
function deleteTaxUnit(db, taxUnitId) {
  db.prepare('DELETE FROM tax_units WHERE id = ?').run(taxUnitId);
  return { ok: true };
}

module.exports = {
  GST_RATES,
  SupplyType,
  INDIAN_STATES,
  isInterStateSupply,
  computeLineTax,
  computeDocumentTax,
  computeDocumentGst: computeDocumentTax,
  listTaxUnits,
  getTaxUnit,
  createTaxUnit,
  updateTaxUnit,
  deleteTaxUnit,
};
