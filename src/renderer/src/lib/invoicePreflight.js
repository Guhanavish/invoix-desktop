/**
 * Invoice Preflight Checks Helper (§Feature E)
 * Validates invoices before saving/proposing with blocking errors separated from advisory warnings.
 */

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

function isLeapYear(year) {
  const y = Number(year);
  return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
}

export function isValidCalendarDate(str) {
  if (typeof str !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (!match) return false;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1) return false;

  const daysInMonth = [0, 31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month];
}

export function validateInvoicePreflight({
  invoice = {},
  invoiceDate: invoiceDateParam = '',
  customer = null,
  items = [],
  company = null,
  taxUnit = null,
} = {}) {
  const errors = [];
  const warnings = [];

  // --- 1. Customer Checks ---
  if (!customer || (!customer.id && !customer.name)) {
    errors.push({
      field: 'customer',
      message: 'Customer is required.',
      fixHint: 'Select an existing customer or enter customer details.',
    });
  }

  // --- 2. Invoice Reference & Number ---
  const invoiceNo = String(invoice.invoice_no || '').trim();
  if (!invoiceNo) {
    errors.push({
      field: 'invoice_no',
      message: 'Invoice number is required.',
      fixHint: 'Enter or auto-generate a valid invoice sequence number.',
    });
  }

  // --- 3. Calendar Date Validation ---
  const invoiceDate = String(invoice.invoice_date || invoiceDateParam || '').trim();
  if (!invoiceDate) {
    errors.push({
      field: 'invoice_date',
      message: 'Invoice date is required.',
      fixHint: 'Select a date for the invoice.',
    });
  } else if (!isValidCalendarDate(invoiceDate)) {
    errors.push({
      field: 'invoice_date',
      message: `Invalid calendar date: "${invoiceDate}".`,
      fixHint: 'Enter a valid calendar date in YYYY-MM-DD format (check month boundaries & leap years).',
    });
  }

  // --- 4. Items Validation ---
  if (!Array.isArray(items) || items.length === 0) {
    errors.push({
      field: 'items',
      message: 'At least one invoice line item is required.',
      fixHint: 'Add products or services to the invoice table.',
    });
  } else {
    items.forEach((it, idx) => {
      const fieldPrefix = `item_${it.id || idx}`;
      const desc = String(it.description || '').trim();
      if (!desc) {
        errors.push({
          field: `${fieldPrefix}_description`,
          message: `Line ${idx + 1}: Description is required.`,
          fixHint: 'Provide a clear item description or product name.',
        });
      }

      const qty = Number(it.quantity);
      if (isNaN(qty) || qty <= 0) {
        errors.push({
          field: `${fieldPrefix}_quantity`,
          message: `Line ${idx + 1}: Quantity must be greater than zero.`,
          fixHint: 'Enter a positive quantity (e.g. 1, 2.5).',
        });
      }

      const rate = Number(it.rate);
      if (isNaN(rate) || rate < 0) {
        errors.push({
          field: `${fieldPrefix}_rate`,
          message: `Line ${idx + 1}: Unit rate cannot be negative.`,
          fixHint: 'Enter a valid non-negative rate.',
        });
      }

      if (it.status === 'unresolved' || it.needsRate) {
        errors.push({
          field: `${fieldPrefix}_hsn`,
          message: `Line ${idx + 1}: Tax rate is unresolved for classification "${it.hsn_code || 'N/A'}".`,
          fixHint: 'Assign a valid GST rate or override with manual rate.',
        });
      }

      // Advisory: missing HSN
      if (!it.hsn_code || !String(it.hsn_code).trim()) {
        warnings.push({
          field: `${fieldPrefix}_hsn`,
          message: `Line ${idx + 1}: Missing HSN/SAC code.`,
          fixHint: 'Adding HSN/SAC codes is recommended for tax compliance.',
        });
      }

      // Advisory: large discount
      const disc = Number(it.discount_percent || it.discount || 0);
      if (disc > 50) {
        warnings.push({
          field: `${fieldPrefix}_discount`,
          message: `Line ${idx + 1}: Discount exceeds 50%.`,
          fixHint: 'Confirm that this promotional discount is intentional.',
        });
      }
    });
  }

  // --- 5. Due Date Advisory ---
  if (invoice.due_date && isValidCalendarDate(invoice.due_date) && invoiceDate && isValidCalendarDate(invoiceDate)) {
    if (invoice.due_date < invoiceDate) {
      warnings.push({
        field: 'due_date',
        message: 'Payment due date precedes the invoice date.',
        fixHint: 'Confirm if this backdated due date is intended.',
      });
    }
  }

  // --- 6. GSTIN & Supply Type Advisory ---
  const isB2B = invoice.supply_type === 'B2B';
  const custGstin = String(customer?.gstin || invoice.customer_gstin || '').trim();
  if (isB2B) {
    if (!custGstin) {
      warnings.push({
        field: 'customer_gstin',
        message: 'B2B invoice without Customer GSTIN.',
        fixHint: 'Provide customer GSTIN or change supply type to B2C.',
      });
    } else if (!GSTIN_REGEX.test(custGstin)) {
      warnings.push({
        field: 'customer_gstin',
        message: `Customer GSTIN "${custGstin}" does not match standard 15-character format.`,
        fixHint: 'Verify GSTIN format (e.g. 27AAAAA0000A1Z5).',
      });
    }
  }

  // --- 7. High Value Advisory ---
  const grandTotal = Number(invoice.grand_total || 0);
  if (grandTotal >= 50000 && !invoice.vehicle_no && !invoice.eway_bill_no && !invoice.e_way_bill_no) {
    warnings.push({
      field: 'vehicle_no',
      message: 'Invoice total is ₹50,000 or greater with no vehicle or e-way bill reference.',
      fixHint: 'Transporting goods of value ≥ ₹50,000 usually requires an E-way Bill.',
    });
  }

  // --- 8. Tax Unit Validity Windows (§Feature I) ---
  if (taxUnit && invoiceDate && isValidCalendarDate(invoiceDate)) {
    if (taxUnit.valid_from && invoiceDate < taxUnit.valid_from) {
      errors.push({
        field: 'tax_unit',
        message: `Invoice date (${invoiceDate}) is before Tax Unit validity start (${taxUnit.valid_from}).`,
        fixHint: 'Select a tax unit valid for this invoice date.',
      });
    }
    if (taxUnit.valid_to && invoiceDate > taxUnit.valid_to) {
      errors.push({
        field: 'tax_unit',
        message: `Invoice date (${invoiceDate}) is after Tax Unit validity end (${taxUnit.valid_to}).`,
        fixHint: 'Select a currently active tax unit.',
      });
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    summary: {
      totalErrors: errors.length,
      totalWarnings: warnings.length,
    },
  };
}
