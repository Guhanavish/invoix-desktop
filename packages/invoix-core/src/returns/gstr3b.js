'use strict';

const { round2 } = require('../util/money');

/**
 * Computes GSTR-3B table values from vouchers for a given tax period.
 * @param {Object} options
 * @param {Array} options.vouchers - sales, purchase, debit/credit note vouchers with items
 * @param {string} options.taxUnitStateCode - company/tax unit state code (e.g. "27")
 * @returns {Object} GSTR-3B report tables 3.1, 4, 5, 6
 */
function generateGstr3B(options = {}) {
  const {
    vouchers = [],
    taxUnitStateCode = '27'
  } = options;

  // Initialize Table 3.1
  const t31 = {
    a: { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 }, // Outward taxable
    b: { txval: 0, iamt: 0, csamt: 0 },                  // Zero rated
    c: { txval: 0 },                                      // Nil rated / exempt outward
    d: { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 }, // Inward supplies liable to RCM
    e: { txval: 0 }                                       // Non-GST outward
  };

  // Initialize Table 4 (ITC)
  const t4 = {
    a: {
      import_goods: { iamt: 0, csamt: 0 },
      import_services: { iamt: 0, csamt: 0 },
      rcm_inward: { iamt: 0, camt: 0, samt: 0, csamt: 0 },
      isd: { iamt: 0, camt: 0, samt: 0, csamt: 0 },
      all_other: { iamt: 0, camt: 0, samt: 0, csamt: 0 }
    },
    b: {
      rule_reversal: { iamt: 0, camt: 0, samt: 0, csamt: 0 },
      other_reversal: { iamt: 0, camt: 0, samt: 0, csamt: 0 }
    },
    c: { iamt: 0, camt: 0, samt: 0, csamt: 0 }, // Net ITC Available (A - B)
    d: {
      ineligible_17_5: { iamt: 0, camt: 0, samt: 0, csamt: 0 },
      other: { iamt: 0, camt: 0, samt: 0, csamt: 0 }
    }
  };

  // Initialize Table 5 (Inward exempt/nil)
  const t5 = {
    composition_exempt_nil: { inter: 0, intra: 0 },
    non_gst: { inter: 0, intra: 0 }
  };

  for (const v of vouchers) {
    if (v.is_cancelled) continue;

    const voucherType = (v.voucher_type_key || v.type || '').toUpperCase();
    const isOutward = voucherType === 'SALES' || voucherType === 'POS';
    const isInward = voucherType === 'PURCHASE';
    const isCreditNote = voucherType === 'CREDIT_NOTE';
    const isDebitNote = voucherType === 'DEBIT_NOTE';
    const isRcm = Boolean(v.is_reverse_charge || v.rcm_tax_total > 0);

    // Multiplier for notes (+1 for normal/debit note, -1 for credit note)
    const multiplier = isCreditNote ? -1 : 1;
    // The vouchers table has no party_kind column. Default credit notes to
    // outward (sales returns) and debit notes to inward (purchase returns)
    // unless a caller supplies an explicit side.
    const noteSide = String(
      v.party_kind || v.note_side || (isCreditNote ? 'RECEIVABLE' : 'PAYABLE')
    ).toUpperCase();

    const supplyType = (v.supply_type || 'TAXABLE').toUpperCase();
    const pos = String(v.place_of_supply_code || v.place_of_supply || taxUnitStateCode).padStart(2, '0');
    const isInterState = pos !== String(taxUnitStateCode).padStart(2, '0');

    // --- Outward Supplies (Table 3.1) ---
    if (isOutward || ((isCreditNote || isDebitNote) && noteSide === 'RECEIVABLE')) {
      if (supplyType === 'NON_GST') {
        t31.e.txval = round2(t31.e.txval + multiplier * (v.sub_total || 0));
      } else if (supplyType === 'NIL_RATED' || supplyType === 'EXEMPTED') {
        t31.c.txval = round2(t31.c.txval + multiplier * (v.sub_total || 0));
      } else if (supplyType === 'EXPORT_WP' || supplyType === 'EXPORT_WOP' || supplyType === 'SEZWP' || supplyType === 'SEWOP') {
        t31.b.txval = round2(t31.b.txval + multiplier * (v.sub_total || 0));
        t31.b.iamt = round2(t31.b.iamt + multiplier * (v.igst_total || 0));
        t31.b.csamt = round2(t31.b.csamt + multiplier * (v.cess_total || 0));
      } else {
        // 3.1(a) Standard outward taxable supplies
        t31.a.txval = round2(t31.a.txval + multiplier * (v.sub_total || 0));
        t31.a.iamt = round2(t31.a.iamt + multiplier * (v.igst_total || 0));
        t31.a.camt = round2(t31.a.camt + multiplier * (v.cgst_total || 0));
        t31.a.samt = round2(t31.a.samt + multiplier * (v.sgst_total || 0));
        t31.a.csamt = round2(t31.a.csamt + multiplier * (v.cess_total || 0));
      }
    }

    // --- Inward Supplies (Table 3.1(d) & Table 4 & Table 5) ---
    if (isInward || ((isCreditNote || isDebitNote) && noteSide === 'PAYABLE')) {
      if (isRcm) {
        // Table 3.1(d) Inward supplies liable to reverse charge (liability)
        const rcmTax = v.rcm_tax_total || (v.cgst_total + v.sgst_total + v.igst_total);
        t31.d.txval = round2(t31.d.txval + multiplier * (v.sub_total || 0));
        if (isInterState) {
          t31.d.iamt = round2(t31.d.iamt + multiplier * (v.rcm_igst_total || v.igst_total || rcmTax));
        } else {
          t31.d.camt = round2(t31.d.camt + multiplier * (v.rcm_cgst_total || v.cgst_total || (rcmTax / 2)));
          t31.d.samt = round2(t31.d.samt + multiplier * (v.rcm_sgst_total || v.sgst_total || (rcmTax / 2)));
        }
        t31.d.csamt = round2(t31.d.csamt + multiplier * (v.cess_total || 0));

        // Table 4(A)(3) ITC available on RCM
        t4.a.rcm_inward.iamt = round2(t4.a.rcm_inward.iamt + multiplier * (v.rcm_igst_total || v.igst_total || 0));
        t4.a.rcm_inward.camt = round2(t4.a.rcm_inward.camt + multiplier * (v.rcm_cgst_total || v.cgst_total || 0));
        t4.a.rcm_inward.samt = round2(t4.a.rcm_inward.samt + multiplier * (v.rcm_sgst_total || v.sgst_total || 0));
        t4.a.rcm_inward.csamt = round2(t4.a.rcm_inward.csamt + multiplier * (v.cess_total || 0));
      } else if (supplyType === 'IMPORT_GOODS') {
        t4.a.import_goods.iamt = round2(t4.a.import_goods.iamt + multiplier * (v.igst_total || 0));
        t4.a.import_goods.csamt = round2(t4.a.import_goods.csamt + multiplier * (v.cess_total || 0));
      } else if (supplyType === 'IMPORT_SERVICES') {
        t4.a.import_services.iamt = round2(t4.a.import_services.iamt + multiplier * (v.igst_total || 0));
        t4.a.import_services.csamt = round2(t4.a.import_services.csamt + multiplier * (v.cess_total || 0));
      } else if (supplyType === 'NIL_RATED' || supplyType === 'EXEMPTED') {
        // Table 5 Inward supplies
        if (isInterState) {
          t5.composition_exempt_nil.inter = round2(t5.composition_exempt_nil.inter + multiplier * (v.sub_total || 0));
        } else {
          t5.composition_exempt_nil.intra = round2(t5.composition_exempt_nil.intra + multiplier * (v.sub_total || 0));
        }
      } else if (supplyType === 'NON_GST') {
        if (isInterState) {
          t5.non_gst.inter = round2(t5.non_gst.inter + multiplier * (v.sub_total || 0));
        } else {
          t5.non_gst.intra = round2(t5.non_gst.intra + multiplier * (v.sub_total || 0));
        }
      } else {
        // 4(A)(5) All other ITC
        t4.a.all_other.iamt = round2(t4.a.all_other.iamt + multiplier * (v.igst_total || 0));
        t4.a.all_other.camt = round2(t4.a.all_other.camt + multiplier * (v.cgst_total || 0));
        t4.a.all_other.samt = round2(t4.a.all_other.samt + multiplier * (v.sgst_total || 0));
        t4.a.all_other.csamt = round2(t4.a.all_other.csamt + multiplier * (v.cess_total || 0));
      }
    }
  }

  // Calculate Net ITC Table 4(C) = 4(A) - 4(B)
  const totalItcAvailable = {
    iamt: round2(t4.a.import_goods.iamt + t4.a.import_services.iamt + t4.a.rcm_inward.iamt + t4.a.isd.iamt + t4.a.all_other.iamt),
    camt: round2(t4.a.rcm_inward.camt + t4.a.isd.camt + t4.a.all_other.camt),
    samt: round2(t4.a.rcm_inward.samt + t4.a.isd.samt + t4.a.all_other.samt),
    csamt: round2(t4.a.import_goods.csamt + t4.a.import_services.csamt + t4.a.rcm_inward.csamt + t4.a.isd.csamt + t4.a.all_other.csamt)
  };

  const totalItcReversed = {
    iamt: round2(t4.b.rule_reversal.iamt + t4.b.other_reversal.iamt),
    camt: round2(t4.b.rule_reversal.camt + t4.b.other_reversal.camt),
    samt: round2(t4.b.rule_reversal.samt + t4.b.other_reversal.samt),
    csamt: round2(t4.b.rule_reversal.csamt + t4.b.other_reversal.csamt)
  };

  t4.c = {
    iamt: round2(totalItcAvailable.iamt - totalItcReversed.iamt),
    camt: round2(totalItcAvailable.camt - totalItcReversed.camt),
    samt: round2(totalItcAvailable.samt - totalItcReversed.samt),
    csamt: round2(totalItcAvailable.csamt - totalItcReversed.csamt)
  };

  // Table 6.1 Total Tax Payable = 3.1(a) + 3.1(b) + 3.1(d)
  const taxPayable = {
    iamt: round2(t31.a.iamt + t31.b.iamt + t31.d.iamt),
    camt: round2(t31.a.camt + t31.d.camt),
    samt: round2(t31.a.samt + t31.d.samt),
    csamt: round2(t31.a.csamt + t31.b.csamt + t31.d.csamt)
  };

  return {
    table_3_1: t31,
    table_4: t4,
    table_5: t5,
    table_6_1: {
      tax_payable: taxPayable,
      net_itc_claimed: t4.c
    }
  };
}

module.exports = {
  generateGstr3B
};
