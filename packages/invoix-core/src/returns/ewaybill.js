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
 * Computes official E-way bill validity duration according to Rule 138(10) of CGST Rules, 2017:
 * - Regular Cargo (vehicleType !== 'O'): 1 day for every 200 km or part thereof.
 * - Over Dimensional Cargo (ODC) (vehicleType === 'O'): 1 day for every 20 km or part thereof.
 *
 * @param {number} distanceKm - Transit distance in kilometers
 * @param {string} vehicleType - 'R' (Regular) or 'O' (Over Dimensional Cargo)
 * @returns {{ days: number, hours: number, isOdc: boolean, kmPerDay: number }}
 */
function calculateValidityDuration(distanceKm, vehicleType = 'R') {
  const km = Math.max(1, Number(distanceKm) || 1);
  const isOdc = String(vehicleType).toUpperCase() === 'O';

  if (isOdc) {
    const days = Math.max(1, Math.ceil(km / 20));
    return { days, hours: days * 24 };
  }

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
 * Computes the statutory distance band and regulatory requirements.
 *
 * @param {number} distanceKm - Distance in km
 * @param {object} options - { vehicleType: 'R'|'O', aato: number }
 * @returns {object} Band metadata and validity
 */
function computeAatoDistanceBand(distanceKm, options = {}) {
  const km = Math.max(1, Number(distanceKm) || 1);
  const vehicleType = (options.vehicleType || 'R').toUpperCase();
  const validity = calculateValidityDuration(km, vehicleType);

  let band = 'LOCAL';
  if (km <= 50) {
    band = 'LOCAL';
  } else if (km <= 200) {
    band = 'SHORT';
  } else if (km <= 500) {
    band = 'MEDIUM';
  } else {
    band = 'LONG';
  }

  return {
    distanceKm: km,
    band,
    vehicleType,
    isOdc: validity.isOdc,
    kmPerDay: validity.kmPerDay,
    validityDays: validity.days,
    validityHours: validity.hours,
    requiresPartB: km > 50,
  };
}

/**
 * Records a statutory portal request/response cycle into the statutory_portal_calls table.
 *
 * @param {Object} db - Database handle
 * @param {Object} callData - Call metadata
 * @returns {number|null} Inserted row ID
 */
function recordStatutoryPortalCall(db, {
  jobId = 0,
  direction = 'OUT',
  method = 'POST',
  url = '',
  requestBody = '',
  responseBody = '',
  httpStatus = 200,
  durationMs = 0,
  error = ''
} = {}) {
  if (!db || typeof db.prepare !== 'function') return null;
  const stmt = db.prepare(`
    INSERT INTO statutory_portal_calls (
      job_id, direction, method, url, request_body, response_body, http_status, duration_ms, error
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const reqStr = typeof requestBody === 'object' ? JSON.stringify(requestBody) : String(requestBody || '');
  const respStr = typeof responseBody === 'object' ? JSON.stringify(responseBody) : String(responseBody || '');
  const res = stmt.run(jobId, direction, method, url, reqStr, respStr, httpStatus, durationMs, error || '');
  return res.lastInsertRowid;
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
 * @returns {{ partA: object, partB: object, distance: number, estimatedValidity: object, distanceBand: object }}
 */
function generateEwayBillPayload(invoice, transporterDetails = {}) {
  const distance = Number(transporterDetails.distance || invoice.distance || 50);
  const vehicleType = transporterDetails.vehicleType || 'R';
  const estimatedValidity = calculateValidityDuration(distance, vehicleType);
  const distanceBand = computeAatoDistanceBand(distance, { vehicleType });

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
    vehicleNo: transporterDetails.vehicleNo ? (validateVehicleNumber(transporterDetails.vehicleNo).vehicleNo || transporterDetails.vehicleNo) : '',
    vehicleType
  };

  return {
    partA,
    partB,
    distance,
    estimatedValidity,
    distanceBand,
  };
}

module.exports = {
  validateVehicleNumber,
  calculateValidityDuration,
  computeAatoDistanceBand,
  recordStatutoryPortalCall,
  generateEwayBillPayload,
};
