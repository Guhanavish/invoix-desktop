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
  const qty = parseFloat(item.quantity) || 1;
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
  const rcmTax = isRcm ? paiseAdd(rcmCgst, rcmSgst, rcmIgst) : 0;
  const lineTotal = paiseAdd(taxableValue, totalTax);

  return {
    quantity: qty,
    rate,
    discount_percent: discPct,
    discount_amount: discAmount,
    taxable_value: taxableValue,
    gst_rate: gstRate,
    cess_rate: cessRate,
    is_inter_state: isInterState,
    is_reverse_charge: isRcm,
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
    cgst_total: cgstTotal,
    sgst_total: sgstTotal,
    igst_total: igstTotal,
    cess_total: cessTotal,
    rcm_cgst_total: rcmCgstTotal,
    rcm_sgst_total: rcmSgstTotal,
    rcm_igst_total: rcmIgstTotal,
    rcm_tax_total: rcmTaxTotal,
    grand_total: grandTotal,
    items: processedItems,
  };
}

module.exports = {
  GST_RATES,
  SupplyType,
  isInterStateSupply,
  computeLineTax,
  computeDocumentTax,
};
