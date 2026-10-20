'use strict';

const crypto = require('crypto');
const { round2 } = require('../util/money');
const { getFinancialYear } = require('../util/period');

/**
 * Local, deterministic reference hash for an invoice.
 * THIS IS NOT AN IRN. A real IRN is issued by the NIC e-invoice portal (or a
 * GSP) over the signed invoice payload and can only be obtained from the
 * portal. This value exists solely to correlate a queued request with its
 * response and to detect duplicate submissions.
 *
 * @param {string} supplierGstin
 * @param {string} finYear - e.g. '2026-27'
 * @param {string} docType - 'INV' | 'CRN' | 'DBN'
 * @param {string} docNo
 * @returns {string} SHA-256 local reference hash
 */
function computeLocalReferenceHash(supplierGstin, finYear, docType, docNo) {
  const raw = `${supplierGstin || ''}${finYear || ''}${docType || ''}${docNo || ''}`.toUpperCase();
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/**
 * Generates clearly-labelled, non-official placeholder QR reference.
 * The UI must NEVER present this as an official QR code that a customer can scan.
 *
 * @param {object} payload
 * @param {string} localRef
 * @returns {string}
 */
function generateLocalQrReference(payload, localRef = '') {
  return `NOT_OFFICIAL_QR|LOCAL_REF:${localRef}|DOC:${payload?.DocDtls?.No || ''}|DATE:${payload?.DocDtls?.Dt || ''}`;
}

/**
 * Generates official E-Invoice JSON request payload according to NIC Schema v1.1.
 * Returns the request payload only. Does NOT populate an Irn, AckNo, or AckDate field.
 *
 * Official reference:
 * NIC E-Invoice System API Specifications v1.03, Section 3 "Generate IRN Payload"
 *
 * @param {object} invoice
 * @param {object} taxUnit
 * @returns {{ payload: object, localRef: string, localQrReference: string }}
 */
function generateEinvoicePayload(invoice, taxUnit = {}) {
  const supplierGstin = (taxUnit.gstin || invoice.company_gstin || '').trim().toUpperCase();
  const docNo = invoice.voucher_no || invoice.invoice_no || '';
  const docDate = invoice.voucher_date || invoice.invoice_date || '';
  const fy = getFinancialYear(new Date(docDate));
  const docType = invoice.type === 'CREDIT_NOTE' ? 'CRN' : (invoice.type === 'DEBIT_NOTE' ? 'DBN' : 'INV');

  const localRef = computeLocalReferenceHash(supplierGstin, fy, docType, docNo);

  const items = (invoice.items || []).map((itm, idx) => ({
    SlNo: String(idx + 1),
    PrdDesc: itm.description || 'Goods',
    IsServc: itm.is_service ? 'Y' : 'N',
    HsnCd: String(itm.hsn_code || '9999'),
    Qty: round2(itm.quantity || 1),
    Unit: (itm.unit || 'NOS').toUpperCase().slice(0, 3),
    UnitPrice: round2(itm.rate || 0),
    TotAmt: round2((itm.quantity || 1) * (itm.rate || 0)),
    Discount: round2(itm.discount_percent ? ((itm.quantity || 1) * (itm.rate || 0) * itm.discount_percent / 100) : 0),
    AssAmt: round2(itm.taxable_value || 0),
    GstRt: round2(itm.gst_rate || 0),
    IgstAmt: round2(itm.igst || 0),
    CgstAmt: round2(itm.cgst || 0),
    SgstAmt: round2(itm.sgst || 0),
    CesRt: round2(itm.cess_rate || 0),
    CesAmt: round2(itm.cess || 0),
    TotItemVal: round2(itm.total || 0)
  }));

  const payload = {
    Version: '1.1',
    TranDtls: {
      TaxSch: 'GST',
      SupTyp: invoice.supply_type || 'B2B',
      RegRev: invoice.is_reverse_charge ? 'Y' : 'N',
      EcmGstin: null,
      IgstOnIntra: 'N'
    },
    DocDtls: {
      Typ: docType,
      No: docNo,
      Dt: docDate.split('-').reverse().join('/') // DD/MM/YYYY
    },
    SellerDtls: {
      Gstin: supplierGstin,
      LglNm: taxUnit.name || invoice.company_name || '',
      TrdNm: invoice.company_name || '',
      Addr1: invoice.company_address || '',
      Loc: invoice.company_city || '',
      Pin: Number(invoice.company_pincode || 400001),
      Stcd: String(taxUnit.state_code || invoice.company_state_code || '27').padStart(2, '0')
    },
    BuyerDtls: {
      Gstin: (invoice.party_gstin || invoice.customer_gstin || 'URP').toUpperCase(),
      LglNm: invoice.party_name || invoice.customer_name || 'Customer',
      TrdNm: invoice.party_name || invoice.customer_name || '',
      Pos: String(invoice.place_of_supply_code || invoice.customer_state_code || '27').padStart(2, '0'),
      Addr1: invoice.customer_address || '',
      Loc: invoice.customer_city || '',
      Pin: Number(invoice.customer_pincode || 400001),
      Stcd: String(invoice.place_of_supply_code || invoice.customer_state_code || '27').padStart(2, '0')
    },
    ItemList: items,
    ValDtls: {
      AssVal: round2(invoice.sub_total || 0),
      CgstVal: round2(invoice.cgst_total || 0),
      SgstVal: round2(invoice.sgst_total || 0),
      IgstVal: round2(invoice.igst_total || 0),
      CesVal: round2(invoice.cess_total || 0),
      Discount: round2(invoice.discount_total || 0),
      TotInvVal: round2(invoice.grand_total || 0)
    }
  };

  const localQrReference = generateLocalQrReference(payload, localRef);

  return {
    payload,
    localRef,
    localQrReference,
  };
}

module.exports = {
  computeLocalReferenceHash,
  generateLocalQrReference,
  generateEinvoicePayload,
};
