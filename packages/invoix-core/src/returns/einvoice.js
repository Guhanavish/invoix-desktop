'use strict';

const crypto = require('crypto');
const { round2 } = require('../util/money');
const { getFinancialYear } = require('../util/period');

/**
 * Computes deterministic IRN (Invoice Reference Number) per official GST algorithm.
 * SHA-256 hash of: SupplierGSTIN + FinYear + DocType + DocNo
 */
function computeIRN(supplierGstin, finYear, docType, docNo) {
  const raw = `${supplierGstin}${finYear}${docType}${docNo}`.toUpperCase();
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/**
 * Generates official E-Invoice JSON payload according to NIC Schema v1.1.
 */
function generateEinvoicePayload(invoice, taxUnit = {}) {
  const supplierGstin = (taxUnit.gstin || invoice.company_gstin || '').trim().toUpperCase();
  const docNo = invoice.voucher_no || invoice.invoice_no || '';
  const docDate = invoice.voucher_date || invoice.invoice_date || '';
  const fy = getFinancialYear(new Date(docDate));
  const docType = invoice.type === 'CREDIT_NOTE' ? 'CRN' : (invoice.type === 'DEBIT_NOTE' ? 'DBN' : 'INV');

  const irn = computeIRN(supplierGstin, fy, docType, docNo);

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

  // Generate offline QR code string (NIC format)
  const firstHsn = items.length > 0 ? items[0].HsnCd : '9999';
  const qrString = [
    `SellerGSTIN:${supplierGstin}`,
    `BuyerGSTIN:${payload.BuyerDtls.Gstin}`,
    `DocNo:${docNo}`,
    `DocTyp:${docType}`,
    `DocDt:${payload.DocDtls.Dt}`,
    `TotInvVal:${payload.ValDtls.TotInvVal}`,
    `ItemCnt:${items.length}`,
    `MainHsn:${firstHsn}`,
    `IRN:${irn}`
  ].join('|');

  return {
    irn,
    payload,
    qrString,
    ackNo: String(Math.floor(100000000000000 + Math.random() * 900000000000000)),
    ackDate: new Date().toISOString()
  };
}

module.exports = {
  computeIRN,
  generateEinvoicePayload
};
