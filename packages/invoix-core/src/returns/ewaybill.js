'use strict';

const { round2 } = require('../util/money');

/**
 * Validates vehicle registration number format (e.g. MH12AB1234, DL01A1234).
 */
function validateVehicleNumber(vehicleNo) {
  if (!vehicleNo) return { valid: false, error: 'Vehicle number is required' };
  const clean = String(vehicleNo).toUpperCase().replace(/[\s-]/g, '');
  // Standard Indian vehicle plate regex: 2 letters state + 2 digits district + 1-3 letters series + 1-4 digits
  const regex = /^[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{1,4}$/;
  if (!regex.test(clean)) {
    return { valid: false, error: 'Invalid vehicle number format (e.g. MH12AB1234)' };
  }
  return { valid: true, vehicleNo: clean };
}

/**
 * Computes estimated E-way bill validity duration for display before issuance.
 * NOTE: The validity window is computed locally for display before issuance.
 * Once submitted and issued by the portal, the portal's returned validFrom and validTo
 * timestamps are authoritative.
 *
 * Official reference:
 * Rule 138(10) of CGST Rules, 2017:
 * - Up to 200 km: 1 day (24 hours) for each 200 km or part thereof (min 1 day / 24 hrs for <= 50 km).
 * - <= 50 km: 24 hours (1 day)
 * - 50 - 100 km: 48 hours (2 days)
 * - 100 - 150 km: 72 hours (3 days)
 * - 150 - 200 km: 96 hours (4 days)
 * - > 200 km: 4 days + 1 day per additional 200 km or part thereof.
 *
 * @param {number} distanceKm
 * @returns {{ days: number, hours: number }}
 */
function calculateValidityDuration(distanceKm) {
  const km = Math.max(1, Number(distanceKm) || 1);
  if (km <= 50) return { days: 1, hours: 24 };
  if (km <= 100) return { days: 2, hours: 48 };
  if (km <= 150) return { days: 3, hours: 72 };
  if (km <= 200) return { days: 4, hours: 96 };

  const extraKm = km - 200;
  const extraDays = Math.ceil(extraKm / 200);
  const totalDays = 4 + extraDays;
  return { days: totalDays, hours: totalDays * 24 };
}

/**
 * Generates official E-way bill EWB-01 JSON request payload from invoice/voucher data.
 * Does NOT populate ewbNo (which is strictly portal-issued upon registration).
 *
 * Official reference:
 * NIC E-Way Bill System API Specifications v1.0, "genewaybill" request schema
 *
 * @param {object} invoice
 * @param {object} transporterDetails
 * @returns {{ partA: object, partB: object, distance: number, estimatedValidity: object }}
 */
function generateEwayBillPayload(invoice, transporterDetails = {}) {
  const distance = Number(transporterDetails.distance || invoice.distance || 50);
  const estimatedValidity = calculateValidityDuration(distance);

  const items = (invoice.items || []).map((itm, idx) => ({
    itemNo: idx + 1,
    productName: itm.description || 'Goods',
    productDesc: itm.description || '',
    hsnCode: Number(itm.hsn_code) || 9999,
    quantity: Number(itm.quantity || 1),
    qtyUnit: (itm.unit || 'NOS').toUpperCase().slice(0, 3),
    taxableAmount: round2(itm.taxable_value || 0),
    cgstRate: Number(itm.gst_rate ? itm.gst_rate / 2 : 0),
    sgstRate: Number(itm.gst_rate ? itm.gst_rate / 2 : 0),
    igstRate: Number(itm.igst ? itm.gst_rate : 0),
    cessRate: Number(itm.cess_rate || 0),
    cessNonAdvol: 0
  }));

  const partA = {
    supplyType: invoice.type === 'PURCHASE' ? 'I' : 'O',
    subSupplyType: '1', // Supply
    subSupplyDesc: '',
    docType: 'INV',
    docNo: invoice.voucher_no || invoice.invoice_no || '',
    docDate: invoice.voucher_date || invoice.invoice_date || '',
    fromGstin: invoice.company_gstin || '',
    fromTrdName: invoice.company_name || '',
    fromAddr1: invoice.company_address || '',
    fromPlace: invoice.company_city || '',
    fromPincode: Number(invoice.company_pincode || 400001),
    actFromStateCode: Number(invoice.company_state_code || 27),
    fromStateCode: Number(invoice.company_state_code || 27),
    toGstin: invoice.party_gstin || invoice.customer_gstin || 'URP',
    toTrdName: invoice.party_name || invoice.customer_name || 'Cash Customer',
    toAddr1: invoice.customer_address || '',
    toPlace: invoice.customer_city || '',
    toPincode: Number(invoice.customer_pincode || 400001),
    actToStateCode: Number(invoice.place_of_supply_code || invoice.customer_state_code || 27),
    toStateCode: Number(invoice.place_of_supply_code || invoice.customer_state_code || 27),
    totalValue: round2(invoice.sub_total || 0),
    cgstValue: round2(invoice.cgst_total || 0),
    sgstValue: round2(invoice.sgst_total || 0),
    igstValue: round2(invoice.igst_total || 0),
    cessValue: round2(invoice.cess_total || 0),
    totInvValue: round2(invoice.grand_total || 0),
    transDistance: distance,
    itemList: items
  };

  const partB = {
    transMode: transporterDetails.transMode || '1', // 1=Road, 2=Rail, 3=Air, 4=Ship
    transporterId: transporterDetails.transporterId || '',
    transporterName: transporterDetails.transporterName || '',
    transDocNo: transporterDetails.transDocNo || '',
    transDocDate: transporterDetails.transDocDate || '',
    vehicleNo: transporterDetails.vehicleNo ? validateVehicleNumber(transporterDetails.vehicleNo).vehicleNo : '',
    vehicleType: transporterDetails.vehicleType || 'R' // R=Regular, O=Over Dimensional Cargo
  };

  return {
    partA,
    partB,
    distance,
    estimatedValidity,
  };
}

module.exports = {
  validateVehicleNumber,
  calculateValidityDuration,
  generateEwayBillPayload,
};
