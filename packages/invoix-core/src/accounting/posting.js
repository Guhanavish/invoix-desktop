'use strict';

const clock = require('../util/clock');

const { round2, paiseAdd, assertBalanced, UnbalancedVoucherError } = require('../util/money');
const { computeDocumentTax } = require('../vat/gst');

/**
 * System Voucher Types enum
 */
const VoucherTypeKey = {
  SALES: 'SALES',
  PURCHASE: 'PURCHASE',
  RECEIPT: 'RECEIPT',
  PAYMENT: 'PAYMENT',
  CONTRA: 'CONTRA',
  JOURNAL: 'JOURNAL',
  DEBIT_NOTE: 'DEBIT_NOTE',
  CREDIT_NOTE: 'CREDIT_NOTE',
  SALES_ORDER: 'SALES_ORDER',
  PURCHASE_ORDER: 'PURCHASE_ORDER',
  DELIVERY_NOTE: 'DELIVERY_NOTE',
  RECEIPT_NOTE: 'RECEIPT_NOTE',
  JOB_MATERIAL_IN: 'JOB_MATERIAL_IN',
  JOB_MATERIAL_OUT: 'JOB_MATERIAL_OUT',
  PHYSICAL_STOCK: 'PHYSICAL_STOCK',
  STOCK_JOURNAL: 'STOCK_JOURNAL',
  PAYROLL: 'PAYROLL',
  POS: 'POS',
  REVERSING_JOURNAL: 'REVERSING_JOURNAL',
  MEMORANDUM: 'MEMORANDUM',
};

/**
 * Helper to construct a ledger posting entry
 */
function createEntry({
  companyId,
  voucherId,
  ledgerId,
  partyId = 0,
  costCentreId = 0,
  entryDate,
  narration = '',
  debit = 0,
  credit = 0,
}) {
  return {
    company_id: companyId,
    voucher_id: voucherId,
    ledger_id: ledgerId,
    party_id: partyId,
    cost_centre_id: costCentreId,
    entry_date: entryDate,
    narration,
    debit: round2(debit),
    credit: round2(credit),
  };
}

/**
 * Double-Entry Posting Engine.
 * Converts a voucher and its line items into a balanced set of ledger entries.
 *
 * @param {Object} voucher - header details (voucher_type, party_id, voucher_date, etc.)
 * @param {Array} items - line items
 * @param {Object} context - ledgers mapping, tax unit, godown, rules digest
 * @returns {{ entries: Array, stockEntries: Array, taxSummary: Object }}
 */
function postVoucher(voucher, items = [], context = {}) {
  const companyId = voucher.company_id || 1;
  const voucherId = voucher.id || 0;
  const voucherDate = voucher.voucher_date || clock.today();
  const typeKey = (voucher.internal_key || voucher.type || 'SALES').toUpperCase();
  const ledgers = context.ledgers || {};

  const entries = [];
  const stockEntries = [];

  // Compute GST taxes
  const taxSummary = computeDocumentTax(items, {
    taxUnitStateCode: context.taxUnitStateCode || context.taxUnit?.state_code,
    placeOfSupplyStateCode: voucher.place_of_supply || voucher.place_of_supply_code,
    isReverseCharge: voucher.is_reverse_charge,
  });

  const narration = voucher.narration || `${typeKey} ${voucher.voucher_no || ''}`.trim();

  switch (typeKey) {
    case VoucherTypeKey.SALES:
    case VoucherTypeKey.POS: {
      // Sales:
      // Dr Party (Receivable) / Cash / Bank  [Grand Total]
      //   Cr Sales Account                   [Taxable Value / Sub Total - Discount]
      //   Cr Output CGST                     [CGST Total]
      //   Cr Output SGST                     [SGST Total]
      //   Cr Output IGST                     [IGST Total]
      //   Cr Output Cess                     [Cess Total]
      const debitLedger = typeKey === VoucherTypeKey.POS
        ? (voucher.payment_ledger_id || ledgers.cash || ledgers.bank || 1)
        : (voucher.party_ledger_id || ledgers.receivable || voucher.party_id || 2);

      if (taxSummary.grand_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: debitLedger,
            partyId: voucher.party_id || 0,
            entryDate: voucherDate,
            narration,
            debit: taxSummary.grand_total,
            credit: 0,
          })
        );
      }

      const salesLedger = voucher.sales_ledger_id || ledgers.sales || 3;
      if (taxSummary.taxable_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: salesLedger,
            entryDate: voucherDate,
            narration: `${narration} - Sales Revenue`,
            debit: 0,
            credit: taxSummary.taxable_total,
          })
        );
      }

      // Output Tax entries (only if not reverse charge)
      if (!taxSummary.is_reverse_charge) {
        if (taxSummary.cgst_total > 0) {
          entries.push(
            createEntry({
              companyId,
              voucherId,
              ledgerId: ledgers.output_cgst || 4,
              entryDate: voucherDate,
              narration: 'Output CGST',
              debit: 0,
              credit: taxSummary.cgst_total,
            })
          );
        }
        if (taxSummary.sgst_total > 0) {
          entries.push(
            createEntry({
              companyId,
              voucherId,
              ledgerId: ledgers.output_sgst || 5,
              entryDate: voucherDate,
              narration: 'Output SGST',
              debit: 0,
              credit: taxSummary.sgst_total,
            })
          );
        }
        if (taxSummary.igst_total > 0) {
          entries.push(
            createEntry({
              companyId,
              voucherId,
              ledgerId: ledgers.output_igst || 6,
              entryDate: voucherDate,
              narration: 'Output IGST',
              debit: 0,
              credit: taxSummary.igst_total,
            })
          );
        }
        if (taxSummary.cess_total > 0) {
          entries.push(
            createEntry({
              companyId,
              voucherId,
              ledgerId: ledgers.output_cess || 7,
              entryDate: voucherDate,
              narration: 'Output Cess',
              debit: 0,
              credit: taxSummary.cess_total,
            })
          );
        }
      }

      // Stock movements for Sales
      for (const item of taxSummary.items) {
        if (item.product_id || item.item_id) {
          stockEntries.push({
            company_id: companyId,
            voucher_id: voucherId,
            item_id: item.product_id || item.item_id,
            godown_id: item.godown_id || voucher.godown_id || 1,
            batch_id: item.batch_id || 0,
            entry_date: voucherDate,
            in_qty: 0,
            out_qty: item.quantity,
            in_value: 0,
            out_value: item.taxable_value,
          });
        }
      }
      break;
    }

    case VoucherTypeKey.PURCHASE: {
      // Purchase:
      // Dr Purchase Account                  [Taxable Value]
      // Dr Input CGST                        [CGST Total]
      // Dr Input SGST                        [SGST Total]
      // Dr Input IGST                        [IGST Total]
      // Dr Input Cess                        [Cess Total]
      //   Cr Party (Payable)                 [Grand Total]
      const purchaseLedger = voucher.purchase_ledger_id || ledgers.purchase || 8;
      if (taxSummary.taxable_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: purchaseLedger,
            entryDate: voucherDate,
            narration: `${narration} - Purchase Cost`,
            debit: taxSummary.taxable_total,
            credit: 0,
          })
        );
      }

      if (taxSummary.cgst_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.input_cgst || 9,
            entryDate: voucherDate,
            narration: 'Input CGST',
            debit: taxSummary.cgst_total,
            credit: 0,
          })
        );
      }
      if (taxSummary.sgst_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.input_sgst || 10,
            entryDate: voucherDate,
            narration: 'Input SGST',
            debit: taxSummary.sgst_total,
            credit: 0,
          })
        );
      }
      if (taxSummary.igst_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.input_igst || 11,
            entryDate: voucherDate,
            narration: 'Input IGST',
            debit: taxSummary.igst_total,
            credit: 0,
          })
        );
      }
      if (taxSummary.cess_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.input_cess || 12,
            entryDate: voucherDate,
            narration: 'Input Cess',
            debit: taxSummary.cess_total,
            credit: 0,
          })
        );
      }

      // Under reverse charge the supplier does not collect tax, so the
      // recipient's self-assessed tax never appears in cgst_total etc.
      // Record the input credit and the matching output liability explicitly.
      if (taxSummary.is_reverse_charge && taxSummary.rcm_tax_total > 0) {
        const rcmInput = ledgers.rcm_input || ledgers.input_cgst || 9;
        const rcmPayable = ledgers.rcm_payable || ledgers.output_cgst || 4;
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: rcmInput,
            entryDate: voucherDate,
            narration: 'RCM Input Tax',
            debit: taxSummary.rcm_tax_total,
            credit: 0,
          })
        );
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: rcmPayable,
            entryDate: voucherDate,
            narration: 'RCM Self-Assessed Liability',
            debit: 0,
            credit: taxSummary.rcm_tax_total,
          })
        );
      }

      const creditLedger = voucher.party_ledger_id || ledgers.payable || voucher.party_id || 13;
      if (taxSummary.grand_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: creditLedger,
            partyId: voucher.party_id || 0,
            entryDate: voucherDate,
            narration,
            debit: 0,
            credit: taxSummary.grand_total,
          })
        );
      }

      // Stock movements for Purchase
      for (const item of taxSummary.items) {
        if (item.product_id || item.item_id) {
          stockEntries.push({
            company_id: companyId,
            voucher_id: voucherId,
            item_id: item.product_id || item.item_id,
            godown_id: item.godown_id || voucher.godown_id || 1,
            batch_id: item.batch_id || 0,
            entry_date: voucherDate,
            in_qty: item.quantity,
            out_qty: 0,
            in_value: item.taxable_value,
            out_value: 0,
          });
        }
      }
      break;
    }

    case VoucherTypeKey.RECEIPT: {
      // Dr Cash / Bank
      //   Cr Party (Receivable)
      const amount = round2(voucher.grand_total || voucher.amount || 0);
      const bankLedger = voucher.account_ledger_id || ledgers.bank || ledgers.cash || 1;
      const partyLedger = voucher.party_ledger_id || ledgers.receivable || voucher.party_id || 2;

      entries.push(
        createEntry({
          companyId,
          voucherId,
          ledgerId: bankLedger,
          entryDate: voucherDate,
          narration,
          debit: amount,
          credit: 0,
        }),
        createEntry({
          companyId,
          voucherId,
          ledgerId: partyLedger,
          partyId: voucher.party_id || 0,
          entryDate: voucherDate,
          narration,
          debit: 0,
          credit: amount,
        })
      );
      break;
    }

    case VoucherTypeKey.PAYMENT: {
      // Dr Party (Payable)
      //   Cr Cash / Bank
      const amount = round2(voucher.grand_total || voucher.amount || 0);
      const partyLedger = voucher.party_ledger_id || ledgers.payable || voucher.party_id || 13;
      const bankLedger = voucher.account_ledger_id || ledgers.bank || ledgers.cash || 1;

      entries.push(
        createEntry({
          companyId,
          voucherId,
          ledgerId: partyLedger,
          partyId: voucher.party_id || 0,
          entryDate: voucherDate,
          narration,
          debit: amount,
          credit: 0,
        }),
        createEntry({
          companyId,
          voucherId,
          ledgerId: bankLedger,
          entryDate: voucherDate,
          narration,
          debit: 0,
          credit: amount,
        })
      );
      break;
    }

    case VoucherTypeKey.CONTRA: {
      // Transfer between Cash & Bank accounts
      const amount = round2(voucher.grand_total || voucher.amount || 0);
      const toLedger = voucher.to_ledger_id || ledgers.bank || 1;
      const fromLedger = voucher.from_ledger_id || ledgers.cash || 14;

      entries.push(
        createEntry({
          companyId,
          voucherId,
          ledgerId: toLedger,
          entryDate: voucherDate,
          narration,
          debit: amount,
          credit: 0,
        }),
        createEntry({
          companyId,
          voucherId,
          ledgerId: fromLedger,
          entryDate: voucherDate,
          narration,
          debit: 0,
          credit: amount,
        })
      );
      break;
    }

    case VoucherTypeKey.JOURNAL: {
      // Custom user-selected debit/credit lines
      for (const line of items) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: line.ledger_id,
            costCentreId: line.cost_centre_id || 0,
            partyId: line.party_id || voucher.party_id || 0,
            entryDate: voucherDate,
            narration: line.narration || narration,
            debit: line.debit || 0,
            credit: line.credit || 0,
          })
        );
      }
      break;
    }

    case VoucherTypeKey.CREDIT_NOTE: {
      // Sales Return or Price Adjustment:
      // Dr Sales Return / Sales              [Taxable Value]
      // Dr Output CGST                       [CGST Total]
      // Dr Output SGST                       [SGST Total]
      // Dr Output IGST                       [IGST Total]
      //   Cr Party (Receivable)              [Grand Total]
      const returnLedger = voucher.sales_ledger_id || ledgers.sales_return || ledgers.sales || 3;
      if (taxSummary.taxable_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: returnLedger,
            entryDate: voucherDate,
            narration: `${narration} - Credit Note Adjustment`,
            debit: taxSummary.taxable_total,
            credit: 0,
          })
        );
      }
      if (taxSummary.cgst_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.output_cgst || 4,
            entryDate: voucherDate,
            narration: 'CGST Reversal',
            debit: taxSummary.cgst_total,
            credit: 0,
          })
        );
      }
      if (taxSummary.sgst_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.output_sgst || 5,
            entryDate: voucherDate,
            narration: 'SGST Reversal',
            debit: taxSummary.sgst_total,
            credit: 0,
          })
        );
      }
      if (taxSummary.igst_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.output_igst || 6,
            entryDate: voucherDate,
            narration: 'IGST Reversal',
            debit: taxSummary.igst_total,
            credit: 0,
          })
        );
      }
      // Cess is included in grand_total, so it must be reversed as well.
      if (taxSummary.cess_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.output_cess || 7,
            entryDate: voucherDate,
            narration: 'Cess Reversal',
            debit: taxSummary.cess_total,
            credit: 0,
          })
        );
      }
      if (taxSummary.is_reverse_charge && taxSummary.rcm_tax_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.rcm_input || ledgers.input_cgst || 9,
            entryDate: voucherDate,
            narration: 'RCM Input Tax Reversal',
            debit: 0,
            credit: taxSummary.rcm_tax_total,
          })
        );
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.rcm_payable || ledgers.output_cgst || 4,
            entryDate: voucherDate,
            narration: 'RCM Liability Reversal',
            debit: taxSummary.rcm_tax_total,
            credit: 0,
          })
        );
      }
      const partyLedger = voucher.party_ledger_id || ledgers.receivable || voucher.party_id || 2;
      if (taxSummary.grand_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: partyLedger,
            partyId: voucher.party_id || 0,
            entryDate: voucherDate,
            narration,
            debit: 0,
            credit: taxSummary.grand_total,
          })
        );
      }

      // Credit note returns stock back into inventory (inward)
      if (Array.isArray(items)) {
        for (const item of items) {
          if (!item.item_id || !item.quantity) continue;
          stockEntries.push({
            company_id: companyId,
            voucher_id: voucherId,
            item_id: item.item_id,
            godown_id: item.godown_id || voucher.godown_id || 1,
            batch_id: item.batch_id || 0,
            entry_date: voucherDate,
            movement_type: 'IN',
            quantity: item.quantity,
            rate: item.rate,
            in_qty: item.quantity,
            out_qty: 0,
            in_value: item.taxable_value,
            out_value: 0,
          });
        }
      }
      break;
    }

    case VoucherTypeKey.DEBIT_NOTE: {
      // Purchase Return or Supplier Debit:
      // Dr Party (Payable)                   [Grand Total]
      //   Cr Purchase Return / Purchase      [Taxable Value]
      //   Cr Input CGST                      [CGST Total]
      //   Cr Input SGST                      [SGST Total]
      //   Cr Input IGST                      [IGST Total]
      const partyLedger = voucher.party_ledger_id || ledgers.payable || voucher.party_id || 13;
      if (taxSummary.grand_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: partyLedger,
            partyId: voucher.party_id || 0,
            entryDate: voucherDate,
            narration,
            debit: taxSummary.grand_total,
            credit: 0,
          })
        );
      }
      const returnLedger = voucher.purchase_ledger_id || ledgers.purchase_return || ledgers.purchase || 8;
      if (taxSummary.taxable_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: returnLedger,
            entryDate: voucherDate,
            narration: `${narration} - Debit Note Adjustment`,
            debit: 0,
            credit: taxSummary.taxable_total,
          })
        );
      }
      if (taxSummary.cgst_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.input_cgst || 9,
            entryDate: voucherDate,
            narration: 'Input CGST Reversal',
            debit: 0,
            credit: taxSummary.cgst_total,
          })
        );
      }
      if (taxSummary.sgst_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.input_sgst || 10,
            entryDate: voucherDate,
            narration: 'Input SGST Reversal',
            debit: 0,
            credit: taxSummary.sgst_total,
          })
        );
      }
      if (taxSummary.igst_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.input_igst || 11,
            entryDate: voucherDate,
            narration: 'Input IGST Reversal',
            debit: 0,
            credit: taxSummary.igst_total,
          })
        );
      }
      // Cess is included in grand_total and must be reversed too.
      if (taxSummary.cess_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.input_cess || 12,
            entryDate: voucherDate,
            narration: 'Input Cess Reversal',
            debit: 0,
            credit: taxSummary.cess_total,
          })
        );
      }
      if (taxSummary.is_reverse_charge && taxSummary.rcm_tax_total > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.rcm_input || ledgers.input_cgst || 9,
            entryDate: voucherDate,
            narration: 'RCM Input Tax Restoration',
            debit: taxSummary.rcm_tax_total,
            credit: 0,
          })
        );
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: ledgers.rcm_payable || ledgers.output_cgst || 4,
            entryDate: voucherDate,
            narration: 'RCM Liability Restoration',
            debit: 0,
            credit: taxSummary.rcm_tax_total,
          })
        );
      }

      // Debit note returns stock back to vendor (outward)
      if (Array.isArray(items)) {
        for (const item of items) {
          if (!item.item_id || !item.quantity) continue;
          stockEntries.push({
            company_id: companyId,
            voucher_id: voucherId,
            item_id: item.item_id,
            godown_id: item.godown_id || voucher.godown_id || 1,
            batch_id: item.batch_id || 0,
            entry_date: voucherDate,
            movement_type: 'OUT',
            quantity: item.quantity,
            rate: item.rate,
            in_qty: 0,
            out_qty: item.quantity,
            in_value: 0,
            out_value: item.taxable_value,
          });
        }
      }
      break;
    }

    case VoucherTypeKey.PAYROLL: {
      const amount = round2(voucher.grand_total || voucher.amount || (items.reduce((acc, it) => acc + (it.total || it.amount || 0), 0)));
      const expenseLedger = voucher.expense_ledger_id || ledgers.salary_expense || ledgers.expense || 15;
      const bankLedger = voucher.account_ledger_id || ledgers.bank || ledgers.cash || 1;

      if (amount > 0) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: expenseLedger,
            entryDate: voucherDate,
            narration: `${narration} - Salary Expense`,
            debit: amount,
            credit: 0,
          }),
          createEntry({
            companyId,
            voucherId,
            ledgerId: bankLedger,
            entryDate: voucherDate,
            narration: `${narration} - Salary Payment`,
            debit: 0,
            credit: amount,
          })
        );
      }
      break;
    }

    case VoucherTypeKey.DELIVERY_NOTE:
    case VoucherTypeKey.JOB_MATERIAL_OUT: {
      for (const item of items) {
        if (item.product_id || item.item_id) {
          stockEntries.push({
            company_id: companyId,
            voucher_id: voucherId,
            item_id: item.product_id || item.item_id,
            godown_id: item.godown_id || voucher.godown_id || 1,
            batch_id: item.batch_id || 0,
            entry_date: voucherDate,
            in_qty: 0,
            out_qty: item.quantity,
            in_value: 0,
            out_value: item.taxable_value || (item.quantity * (item.rate || 0)),
          });
        }
      }
      break;
    }

    case VoucherTypeKey.RECEIPT_NOTE:
    case VoucherTypeKey.JOB_MATERIAL_IN: {
      for (const item of items) {
        if (item.product_id || item.item_id) {
          stockEntries.push({
            company_id: companyId,
            voucher_id: voucherId,
            item_id: item.product_id || item.item_id,
            godown_id: item.godown_id || voucher.godown_id || 1,
            batch_id: item.batch_id || 0,
            entry_date: voucherDate,
            in_qty: item.quantity,
            out_qty: 0,
            in_value: item.taxable_value || (item.quantity * (item.rate || 0)),
            out_value: 0,
          });
        }
      }
      break;
    }

    case VoucherTypeKey.PHYSICAL_STOCK: {
      for (const item of items) {
        if (item.product_id || item.item_id) {
          const qtyDiff = (item.physical_quantity || item.quantity || 0) - (item.book_quantity || 0);
          stockEntries.push({
            company_id: companyId,
            voucher_id: voucherId,
            item_id: item.product_id || item.item_id,
            godown_id: item.godown_id || voucher.godown_id || 1,
            batch_id: item.batch_id || 0,
            entry_date: voucherDate,
            in_qty: qtyDiff > 0 ? qtyDiff : 0,
            out_qty: qtyDiff < 0 ? Math.abs(qtyDiff) : 0,
            in_value: qtyDiff > 0 ? (qtyDiff * (item.rate || 0)) : 0,
            out_value: qtyDiff < 0 ? (Math.abs(qtyDiff) * (item.rate || 0)) : 0,
          });
        }
      }
      break;
    }

    case VoucherTypeKey.STOCK_JOURNAL: {
      for (const item of items) {
        if (item.product_id || item.item_id) {
          const isOutward = item.is_destination === 0 || item.movement === 'OUT';
          stockEntries.push({
            company_id: companyId,
            voucher_id: voucherId,
            item_id: item.product_id || item.item_id,
            godown_id: item.godown_id || voucher.godown_id || 1,
            batch_id: item.batch_id || 0,
            entry_date: voucherDate,
            in_qty: isOutward ? 0 : item.quantity,
            out_qty: isOutward ? item.quantity : 0,
            in_value: isOutward ? 0 : (item.taxable_value || (item.quantity * (item.rate || 0))),
            out_value: isOutward ? (item.taxable_value || (item.quantity * (item.rate || 0))) : 0,
          });
        }
      }
      break;
    }

    case VoucherTypeKey.REVERSING_JOURNAL: {
      for (const line of items) {
        entries.push(
          createEntry({
            companyId,
            voucherId,
            ledgerId: line.ledger_id,
            costCentreId: line.cost_centre_id || 0,
            partyId: line.party_id || voucher.party_id || 0,
            entryDate: voucherDate,
            narration: line.narration || narration,
            debit: line.debit || 0,
            credit: line.credit || 0,
          })
        );
      }
      break;
    }

    case VoucherTypeKey.MEMORANDUM: {
      for (const line of items) {
        if (line.ledger_id && (line.debit || line.credit)) {
          entries.push(
            createEntry({
              companyId,
              voucherId,
              ledgerId: line.ledger_id,
              costCentreId: line.cost_centre_id || 0,
              partyId: line.party_id || voucher.party_id || 0,
              entryDate: voucherDate,
              narration: line.narration || narration,
              debit: line.debit || 0,
              credit: line.credit || 0,
            })
          );
        }
      }
      break;
    }

    default: {
      // For orders / non-financial notes, no financial entries are emitted
      break;
    }
  }

  // Assert double-entry balance: Σ debit === Σ credit to the paisa!
  if (entries.length > 0) {
    assertBalanced(entries, { voucherId, typeKey, voucherNo: voucher.voucher_no });
  }

  return {
    entries,
    stockEntries,
    taxSummary,
  };
}

function postSalesVoucher(voucher, items, options = {}) {
  const result = postVoucher({ ...voucher, type: VoucherTypeKey.SALES }, items, options);
  return result.entries;
}

function postReceiptVoucher(voucher, amount, options = {}) {
  const result = postVoucher({ ...voucher, type: VoucherTypeKey.RECEIPT, grand_total: amount }, [], options);
  return result.entries;
}

function postPaymentVoucher(voucher, amount, options = {}) {
  const result = postVoucher({ ...voucher, type: VoucherTypeKey.PAYMENT, grand_total: amount }, [], options);
  return result.entries;
}

module.exports = {
  VoucherTypeKey,
  postVoucher,
  postSalesVoucher,
  postReceiptVoucher,
  postPaymentVoucher,
};
