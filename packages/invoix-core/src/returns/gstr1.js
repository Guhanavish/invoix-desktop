'use strict';

const crypto = require('crypto');
const { round2 } = require('../util/money');
const { toGstDate } = require('../util/date');
const { getQuarterPeriod } = require('../util/period');

/**
 * Normalizes state code to 2-character string.
 */
function normalizeStateCode(code) {
  if (!code) return '00';
  const str = String(code).trim();
  return str.length === 1 ? '0' + str : str.slice(0, 2);
}

/**
 * Formats date as DDMMYYYY for GST portal.
 */
function formatPortalDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}${month}${year}`;
}

/**
 * Generates GSTR-1 JSON and CSV export payloads.
 * @param {Object} options
 * @param {string} options.gstin - Supplier GSTIN
 * @param {string} options.period - FP string e.g. "062026" or date range
 * @param {Array} options.vouchers - Sales and credit/debit note vouchers with items and party
 * @returns {Object} GSTR-1 payload
 */
function generateGstr1(options = {}) {
  const {
    gstin = '',
    fp = '062026',
    vouchers = []
  } = options;

  const b2bMap = new Map();   // ctin -> { ctin, inv: [] }
  const b2clMap = new Map();  // pos -> { pos, inv: [] }
  const b2csMap = new Map();  // `${pos}_${rate}` -> { sply_ty, pos, rt, txval, iamt, camt, samt, csamt }
  const cdnrMap = new Map();  // ctin -> { ctin, nt: [] }
  const cdnur = [];           // array of unregistered CDNs
  const exp = [];             // export invoices
  const hsnMap = new Map();   // `${hsn}_${rate}` -> summary

  // Document numbering tracking
  let minInvoiceNo = '';
  let maxInvoiceNo = '';
  let invoiceCount = 0;
  let cancelledCount = 0;

  for (const v of vouchers) {
    const isCancelled = Boolean(v.is_cancelled);
    const voucherType = (v.voucher_type_key || v.type || '').toUpperCase();
    const isCreditNote = voucherType === 'CREDIT_NOTE';
    const isDebitNote = voucherType === 'DEBIT_NOTE';
    const isSales = voucherType === 'SALES' || voucherType === 'POS' || (!isCreditNote && !isDebitNote);

    if (isCancelled) {
      cancelledCount++;
      continue;
    }

    invoiceCount++;
    // Compare document numbers by their trailing numeric component; plain
    // string comparison puts "INV-9" after "INV-10".
    const numericOf = (value) => {
      const match = String(value || '').match(/(\d+)(?!.*\d)/);
      return match ? Number(match[1]) : Number.NaN;
    };
    const vNum = numericOf(v.voucher_no);
    const minNum = numericOf(minInvoiceNo);
    const maxNum = numericOf(maxInvoiceNo);
    if (!minInvoiceNo || (Number.isFinite(vNum) && Number.isFinite(minNum) ? vNum < minNum : String(v.voucher_no) < String(minInvoiceNo))) minInvoiceNo = v.voucher_no;
    if (!maxInvoiceNo || (Number.isFinite(vNum) && Number.isFinite(maxNum) ? vNum > maxNum : String(v.voucher_no) > String(maxInvoiceNo))) maxInvoiceNo = v.voucher_no;

    const partyGstin = (v.party_gstin || v.customer_gstin || '').trim();
    const pos = normalizeStateCode(v.place_of_supply_code || v.place_of_supply || '00');
    const isInterState = v.tax_unit_state_code ? (normalizeStateCode(v.tax_unit_state_code) !== pos) : false;
    const isRcm = Boolean(v.rcm_tax_total > 0 || v.is_reverse_charge);
    const invoiceDate = formatPortalDate(v.voucher_date || v.invoice_date);
    const invoiceVal = round2(v.grand_total || 0);

    // Prepare line items
    const itms = [];
    let itemIndex = 1;
    const items = v.items || [];

    for (const item of items) {
      const rt = Number(item.gst_rate || 0);
      const txval = round2(item.taxable_value || 0);
      const iamt = round2(item.igst || 0);
      const camt = round2(item.cgst || 0);
      const samt = round2(item.sgst || 0);
      const csamt = round2(item.cess || 0);
      const hsn = (item.hsn_code || '9999').trim();
      const uqc = (item.unit || 'OTH').toUpperCase().slice(0, 3);
      const qty = Number(item.quantity || 0);
      const totalLineVal = round2(item.total || (txval + iamt + camt + samt + csamt));

      itms.push({
        num: itemIndex++,
        itm_det: {
          rt,
          txval,
          iamt,
          camt,
          samt,
          csamt
        }
      });

      // Accumulate HSN Table 12
      const hsnKey = `${hsn}_${rt}_${uqc}`;
      if (!hsnMap.has(hsnKey)) {
        hsnMap.set(hsnKey, {
          hsn_sc: hsn,
          desc: item.description || '',
          uqc,
          qty: 0,
          val: 0,
          txval: 0,
          iamt: 0,
          camt: 0,
          samt: 0,
          csamt: 0,
          rt
        });
      }
      const hsnRow = hsnMap.get(hsnKey);
      hsnRow.qty = round2(hsnRow.qty + qty);
      hsnRow.val = round2(hsnRow.val + totalLineVal);
      hsnRow.txval = round2(hsnRow.txval + txval);
      hsnRow.iamt = round2(hsnRow.iamt + iamt);
      hsnRow.camt = round2(hsnRow.camt + camt);
      hsnRow.samt = round2(hsnRow.samt + samt);
      hsnRow.csamt = round2(hsnRow.csamt + csamt);
    }

    // Classification
    if (partyGstin) {
      // Registered buyer
      if (isCreditNote || isDebitNote) {
        if (!cdnrMap.has(partyGstin)) {
          cdnrMap.set(partyGstin, { ctin: partyGstin, nt: [] });
        }
        cdnrMap.get(partyGstin).nt.push({
          ntty: isCreditNote ? 'C' : 'D',
          nt_num: v.voucher_no,
          nt_dt: invoiceDate,
          p_gst: 'N',
          inum: v.reference_no || v.voucher_no,
          idt: formatPortalDate(v.reference_date) || invoiceDate,
          val: invoiceVal,
          rchrg: isRcm ? 'Y' : 'N',
          inv_typ: 'R',
          itms
        });
      } else {
        // B2B Invoice
        if (!b2bMap.has(partyGstin)) {
          b2bMap.set(partyGstin, { ctin: partyGstin, inv: [] });
        }
        b2bMap.get(partyGstin).inv.push({
          inum: v.voucher_no,
          idt: invoiceDate,
          val: invoiceVal,
          pos,
          rchrg: isRcm ? 'Y' : 'N',
          inv_typ: v.supply_type === 'SEZWP' ? 'SEZWP' : (v.supply_type === 'SEWOP' ? 'SEWOP' : (v.supply_type === 'DE' ? 'DE' : 'R')),
          itms
        });
      }
    } else {
      // Unregistered buyer
      if (isCreditNote || isDebitNote) {
        cdnur.push({
          typ: isInterState && invoiceVal > 250000 ? 'B2CL' : 'B2CS',
          ntty: isCreditNote ? 'C' : 'D',
          nt_num: v.voucher_no,
          nt_dt: invoiceDate,
          p_gst: 'N',
          inum: v.reference_no || v.voucher_no,
          idt: formatPortalDate(v.reference_date) || invoiceDate,
          val: invoiceVal,
          itms
        });
      } else if (isInterState && invoiceVal > 250000) {
        // B2C Large
        if (!b2clMap.has(pos)) {
          b2clMap.set(pos, { pos, inv: [] });
        }
        b2clMap.get(pos).inv.push({
          inum: v.voucher_no,
          idt: invoiceDate,
          val: invoiceVal,
          inv_typ: 'R',
          itms
        });
      } else {
        // B2C Small (Aggregated by POS and rate)
        for (const item of items) {
          const rt = Number(item.gst_rate || 0);
          const txval = round2(item.taxable_value || 0);
          const iamt = round2(item.igst || 0);
          const camt = round2(item.cgst || 0);
          const samt = round2(item.sgst || 0);
          const csamt = round2(item.cess || 0);
          const b2csKey = `${pos}_${rt}`;

          if (!b2csMap.has(b2csKey)) {
            b2csMap.set(b2csKey, {
              sply_ty: isInterState ? 'INTER' : 'INTRA',
              pos,
              rt,
              txval: 0,
              iamt: 0,
              camt: 0,
              samt: 0,
              csamt: 0,
              typ: 'OE'
            });
          }
          const row = b2csMap.get(b2csKey);
          row.txval = round2(row.txval + txval);
          row.iamt = round2(row.iamt + iamt);
          row.camt = round2(row.camt + camt);
          row.samt = round2(row.samt + samt);
          row.csamt = round2(row.csamt + csamt);
        }
      }
    }
  }

  // Format HSN list
  const hsnList = Array.from(hsnMap.values()).map((h, idx) => ({
    num: idx + 1,
    hsn_sc: h.hsn_sc,
    desc: h.desc,
    uqc: h.uqc,
    qty: h.qty,
    val: h.val,
    txval: h.txval,
    iamt: h.iamt,
    camt: h.camt,
    samt: h.samt,
    csamt: h.csamt
  }));

  // Table 13 Document issue summary
  const docIssue = [{
    doc_num: 1,
    doc_typ: 'Invoices for outward supply',
    docs: [{
      num: 1,
      from: minInvoiceNo || 'N/A',
      to: maxInvoiceNo || 'N/A',
      totcnt: invoiceCount + cancelledCount,
      canc: cancelledCount,
      net_issue: invoiceCount
    }]
  }];

  const payload = {
    gstin,
    fp,
    version: 'GST3.0.4',
    hash: '',
    b2b: Array.from(b2bMap.values()),
    b2cl: Array.from(b2clMap.values()),
    b2cs: Array.from(b2csMap.values()),
    cdnr: Array.from(cdnrMap.values()),
    cdnur,
    exp,
    hsn: { data: hsnList },
    doc_issue: { doc_det: docIssue }
  };

  // Compute deterministic SHA-256 hash of payload
  const jsonString = JSON.stringify(payload);
  payload.hash = crypto.createHash('sha256').update(jsonString).digest('hex');

  return payload;
}

/**
 * Generates official portal flat CSV for B2B invoices.
 */
function generateGstr1B2BCsv(gstr1Payload) {
  const headers = [
    'GSTIN/UIN of Recipient',
    'Receiver Name',
    'Invoice Number',
    'Invoice date',
    'Invoice Value',
    'Place Of Supply',
    'Reverse Charge',
    'Applicable % of Tax Rate',
    'Invoice Type',
    'E-Commerce GSTIN',
    'Rate',
    'Taxable Value',
    'Cess Amount'
  ];

  const rows = [headers.join(',')];

  for (const group of (gstr1Payload.b2b || [])) {
    const ctin = group.ctin;
    for (const inv of (group.inv || [])) {
      for (const itm of (inv.itms || [])) {
        const d = itm.itm_det || {};
        const row = [
          ctin,
          '',
          `"${inv.inum}"`,
          inv.idt,
          inv.val,
          inv.pos,
          inv.rchrg,
          '',
          inv.inv_typ,
          '',
          d.rt || 0,
          d.txval || 0,
          d.csamt || 0
        ];
        rows.push(row.join(','));
      }
    }
  }

  return rows.join('\r\n');
}

/**
 * Generates official portal flat CSV for HSN Summary (Table 12).
 */
function generateGstr1HsnCsv(gstr1Payload) {
  const headers = [
    'HSN',
    'Description',
    'UQC',
    'Total Quantity',
    'Total Value',
    'Taxable Value',
    'Integrated Tax Amount',
    'Central Tax Amount',
    'State/UT Tax Amount',
    'Cess Amount',
    'Rate'
  ];

  const rows = [headers.join(',')];
  const list = (gstr1Payload.hsn && gstr1Payload.hsn.data) ? gstr1Payload.hsn.data : [];

  for (const h of list) {
    const row = [
      `"${h.hsn_sc}"`,
      `"${(h.desc || '').replace(/"/g, '""')}"`,
      h.uqc || 'OTH',
      h.qty || 0,
      h.val || 0,
      h.txval || 0,
      h.iamt || 0,
      h.camt || 0,
      h.samt || 0,
      h.csamt || 0,
      ''
    ];
    rows.push(row.join(','));
  }

  return rows.join('\r\n');
}

function exportGstr1Csv(gstr1Payload) {
  return '\uFEFF' + generateGstr1B2BCsv(gstr1Payload);
}

module.exports = {
  generateGstr1,
  generateGstr1B2BCsv,
  generateGstr1HsnCsv,
  exportGstr1Csv,
};
