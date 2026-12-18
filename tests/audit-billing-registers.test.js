'use strict';

/**
 * Regression guard for the billing registers audit (Invoices, Products,
 * Customers, TaxUnits, FastBilling, InvoiceView, InvoicePaper,
 * ThermalReceipt and the quick-add modals).
 *
 * The renderer pages are JSX, so these checks assert the source-level
 * contracts that the audit fixed instead of mounting components.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RENDERER = path.join(__dirname, '..', 'src', 'renderer', 'src');
const read = (rel) => fs.readFileSync(path.join(RENDERER, rel), 'utf8');

const invoices = read('pages/Invoices.jsx');
const products = read('pages/Products.jsx');
const customers = read('pages/Customers.jsx');
const taxUnits = read('pages/TaxUnits.jsx');
const fastBilling = read('pages/FastBilling.jsx');
const invoiceView = read('pages/InvoiceView.jsx');
const invoicePaper = read('components/InvoicePaper.jsx');
const thermalReceipt = read('components/ThermalReceipt.jsx');
const customerQuickAdd = read('components/CustomerQuickAddModal.jsx');
const productQuickAdd = read('components/ProductQuickAddModal.jsx');
const taxUnitQuickAdd = read('components/TaxUnitQuickAddModal.jsx');

const UTC_TODAY = /new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/;
const SEARCH_TODAY = /toLocaleDateString\('en-CA'\)/;

test('Register pages: local dates, loading/error states, sequenced search', async (t) => {
  await t.test('Invoices uses todayLocal() instead of a UTC slice', () => {
    assert.ok(!UTC_TODAY.test(invoices), 'Invoices must not derive "today" from toISOString()');
    assert.match(invoices, /todayLocal\(\)/);
  });

  await t.test('TaxUnits uses todayLocal() for validity windows', () => {
    assert.ok(!UTC_TODAY.test(taxUnits), 'TaxUnits must not derive "today" from toISOString()');
    assert.match(taxUnits, /todayLocal\(\)/);
  });

  await t.test('FastBilling uses the local calendar for the quote date', () => {
    assert.ok(!SEARCH_TODAY.test(fastBilling));
    assert.match(fastBilling, /todayLocal\(\)/);
  });

  await t.test('every register shows loading and error-with-retry instead of a misleading empty state', () => {
    for (const [name, source] of Object.entries({ Invoices: invoices, Products: products, Customers: customers, TaxUnits: taxUnits })) {
      assert.match(source, /loading/i, `${name} tracks a loading state`);
      assert.match(source, /Retry/, `${name} offers a retry action`);
      assert.match(source, /catch/, `${name} catches rejected loads`);
    }
  });

  await t.test('search-driven registers debounce and sequence their loads', () => {
    for (const [name, source] of Object.entries({ Invoices: invoices, Products: products, Customers: customers })) {
      assert.match(source, /useDebouncedValue/, `${name} debounces search`);
      assert.match(source, /requestSeq/, `${name} ignores stale responses`);
    }
  });
});

test('Import / export feedback and double-open guards', async (t) => {
  for (const [name, source] of Object.entries({ Products: products, Customers: customers })) {
    await t.test(`${name} handles cancel, failure and disables while running`, () => {
      assert.match(source, /result\?\.canceled|result\.canceled/, `${name} recognises a cancelled picker`);
      assert.match(source, /Importing…/, `${name} shows import progress`);
      assert.match(source, /Exporting…/, `${name} shows export progress`);
      assert.match(source, /disabled=\{importing\}/);
      assert.match(source, /disabled=\{exporting\}/);
      assert.match(source, /Import failed\./, `${name} reports import failure`);
      assert.match(source, /Export failed\./, `${name} reports export failure`);
    });
  }
});

test('Create/edit dialogs guard unsaved input', async (t) => {
  for (const [name, source] of Object.entries({ Products: products, Customers: customers, TaxUnits: taxUnits })) {
    await t.test(`${name} asks before discarding typed data`, () => {
      assert.match(source, /beforeClose=\{/, `${name} vetoes closing via Modal.beforeClose`);
      assert.match(source, /Discard/, `${name} offers an explicit discard action`);
      assert.match(source, /Keep editing/, `${name} lets the user resume editing`);
    });
  }
});

test('TaxUnits: default, delete dialogs, GSTIN state and rate validation', async (t) => {
  await t.test('Set Default sends a supported snake_case key and only reports confirmed success', () => {
    assert.match(taxUnits, /is_default: 1/);
    assert.ok(!/isDefault: 1\s*,?\s*\}\);/.test(taxUnits), 'must not send only the unsupported isDefault key');
    assert.match(taxUnits, /ok === false/);
    assert.match(taxUnits, /await loadUnits\(\)/);
    assert.match(taxUnits, /Setting…/);
  });

  await t.test('delete dialogs pass ConfirmDialog its real prop names', () => {
    assert.ok(!/description=\{/.test(taxUnits), 'ConfirmDialog expects message, not description');
    assert.ok(!/confirmText=/.test(taxUnits), 'ConfirmDialog expects confirmLabel, not confirmText');
    assert.match(taxUnits, /message=\{/);
    assert.match(taxUnits, /confirmLabel="/);
  });

  await t.test('editing never coerces an unset state to Maharashtra and new units do not default to 27', () => {
    assert.ok(!/state_code: unit\.state_code \|\| 27/.test(taxUnits));
    assert.match(taxUnits, /state_code: unit\.state_code == null \|\| Number\(unit\.state_code\) === 0 \? '' : unit\.state_code/);
    assert.match(taxUnits, /state_code: ''/);
  });

  await t.test('rate form cross-validates CGST+SGST and date order', () => {
    assert.match(taxUnits, /function validateRateForm/);
    assert.match(taxUnits, /must equal the total GST rate/);
    assert.match(taxUnits, /Effective To must be on or after Effective From/);
    assert.match(taxUnits, /rateValidation\.split/);
    assert.match(taxUnits, /rateValidation\.effective_to/);
  });

  await t.test('validity and rate dates render through the shared formatter', () => {
    assert.match(taxUnits, /formatDisplayDate\(unit\.valid_from\)/);
    assert.match(taxUnits, /formatDisplayDate\(r\.effective_from\)/);
  });
});

test('GSTIN entry is validated and normalised', async (t) => {
  const { GSTIN_REGEX } = require('../packages/invoix-core/src/accounting/invoice-preflight');

  await t.test('the shared regex accepts a well-formed GSTIN and rejects junk', () => {
    assert.equal(GSTIN_REGEX.test('27AAAAA0000A1Z5'), true);
    assert.equal(GSTIN_REGEX.test('27AAAAA0000A1Z'), false);
    assert.equal(GSTIN_REGEX.test('not-a-gstin'), false);
  });

  for (const [name, source] of Object.entries({ Customers: customers, CustomerQuickAdd: customerQuickAdd, TaxUnitQuickAdd: taxUnitQuickAdd })) {
    await t.test(`${name} imports the shared regex, uppercases and warns on state mismatch`, () => {
      assert.match(source, /GSTIN_REGEX/, `${name} uses the shared validator`);
      assert.match(source, /toUpperCase\(\)/, `${name} normalises GSTIN input`);
      assert.match(source, /onBlur=/, `${name} validates on blur`);
      assert.match(source, /does not match|but the selected state|GSTIN belongs to/, `${name} warns on a state mismatch`);
    });
  }
});

test('Quick-add modals expose real dialog semantics and a focus trap', async (t) => {
  for (const [name, source] of Object.entries({ CustomerQuickAdd: customerQuickAdd, ProductQuickAdd: productQuickAdd, TaxUnitQuickAdd: taxUnitQuickAdd })) {
    await t.test(`${name} has role/aria-modal, Escape handling and Tab trapping`, () => {
      assert.match(source, /role="dialog"/);
      assert.match(source, /aria-modal="true"/);
      assert.match(source, /aria-labelledby=/);
      assert.match(source, /event\.key === 'Escape'/);
      assert.match(source, /event\.key !== 'Tab'/);
      assert.match(source, /role="alertdialog"/, `${name} marks the discard confirmation`);
    });
  }
});

test('FastBilling: dialogs own focus, lookup offers choices, drafts survive', async (t) => {
  await t.test('scanner focus and shortcuts are suppressed while a dialog is open', () => {
    assert.match(fastBilling, /if \(dialogOpen\) return;/);
    assert.match(fastBilling, /if \(dialogOpen \|\| settling\.current\)/);
  });

  await t.test('barcode lookup does prefix/substring matching with a pick list', () => {
    assert.match(fastBilling, /function findProductMatches/);
    assert.match(fastBilling, /startsWith\(query\)/);
    assert.match(fastBilling, /includes\(query\)/);
    assert.match(fastBilling, /barcodeMatches\.length > 0/);
    assert.match(fastBilling, /pick the item/);
  });

  await t.test('quick product creation keeps the dialog open on failure and grants no stock', () => {
    assert.ok(!/stock_quantity: 100/.test(fastBilling), 'must not silently grant 100 units');
    assert.match(fastBilling, /quickCreateError/);
    assert.match(fastBilling, /setShowQuickCreate\(false\)/);
    assert.match(fastBilling, /creatingProduct/);
  });

  await t.test('clearing or leaving keeps an in-progress sale', () => {
    assert.match(fastBilling, /const DRAFT_KEY = 'fastBillingDraft'/);
    assert.match(fastBilling, /localStorage\.setItem\(DRAFT_KEY/);
    assert.match(fastBilling, /setClearConfirm\(true\)/);
    assert.match(fastBilling, /Clear the cart\?/);
  });
});

test('FastBilling: totals do not flash zero and the settle action is honest', async () => {
  assert.match(fastBilling, /const shownPrices = prices \|\||lastGoodPrices\.current/);
  assert.match(fastBilling, /isRecalculating/);
  assert.match(fastBilling, /Updating…/);
  assert.match(fastBilling, /Settle & Show Receipt/);
  assert.ok(!/Settle & Print Receipt/.test(fastBilling));
  assert.match(fastBilling, /aria-pressed=\{paymentMode === mode\}/);
  assert.ok(!/aria-selected=/.test(fastBilling));
});

test('InvoiceView: registration is busy-guarded and status-branched', async (t) => {
  await t.test('Register now disables in flight and never treats undefined as success', () => {
    assert.match(invoiceView, /const \[registering, setRegistering\]/);
    assert.match(invoiceView, /disabled=\{registering\}/);
    assert.match(invoiceView, /status === 'REGISTERED'/);
    assert.match(invoiceView, /status === 'QUEUED'/);
    assert.match(invoiceView, /status === 'FAILED'/);
    assert.match(invoiceView, /No registration status was returned/);
    assert.ok(!/else setToast\(\{ message: 'E-Invoice queued[^']*', severity: 'success' \}\)/.test(invoiceView));
  });

  await t.test('toast severity is centralised and dates use the shared formatter', () => {
    assert.match(invoiceView, /const showToast = \(message, severity = 'success'\)/);
    assert.match(invoiceView, /toastTimer/);
    assert.match(invoiceView, /formatDisplayDate/);
    assert.match(invoiceView, /type=\{toast\?\.severity \|\| 'success'\}/);
  });

  await t.test('tax breakup trusts stored zero amounts and includes cess', () => {
    assert.match(invoiceView, /it\.cgst != null \? Number\(it\.cgst\)/);
    assert.match(invoiceView, /it\.sgst != null \? Number\(it\.sgst\)/);
    assert.match(invoiceView, /it\.cess != null \? Number\(it\.cess\)/);
    assert.ok(!/Number\(it\.cgst\) \|\|/.test(invoiceView));
    assert.match(invoiceView, /RCM/);
    assert.match(invoiceView, /Exempt/);
  });
});

test('InvoicePaper: tax truth, total ordering and advance balance', async (t) => {
  await t.test('tax breakup trusts stored zero amounts, includes cess and labels RCM/exempt', () => {
    assert.match(invoicePaper, /it\.cgst != null \? Number\(it\.cgst\)/);
    assert.ok(!/Number\(it\.cgst\) \|\|/.test(invoicePaper));
    assert.match(invoicePaper, /showCessColumn/);
    assert.match(invoicePaper, /RCM/);
    assert.match(invoicePaper, /Exempt/);
  });

  await t.test('other charges and round-off appear before the grand total', () => {
    const otherCharges = invoicePaper.indexOf('other_charges_label');
    const roundOff = invoicePaper.indexOf('>Round-off<');
    const grandTotal = invoicePaper.indexOf('>Grand total<');
    assert.ok(otherCharges > -1 && roundOff > -1 && grandTotal > -1);
    assert.ok(otherCharges < grandTotal, 'other charges must precede the grand total');
    assert.ok(roundOff < grandTotal, 'round-off must precede the grand total');
  });

  await t.test('an overpayment is shown as an advance, not clamped to zero', () => {
    assert.ok(!/Math\.max\(0, Number\(invoice\.grand_total\) - Number\(invoice\.paid_amount\)\)/.test(invoicePaper));
    assert.match(invoicePaper, /Advance/);
    assert.match(invoicePaper, /balance < -0\.005/);
  });
});

test('ThermalReceipt: accessible dialog, honest payment line, real metadata', async (t) => {
  await t.test('dialog semantics, labelled close and pressed state', () => {
    assert.match(thermalReceipt, /role="dialog"/);
    assert.match(thermalReceipt, /aria-modal="true"/);
    assert.match(thermalReceipt, /aria-labelledby="thermal-receipt-title"/);
    assert.match(thermalReceipt, /aria-label="Close receipt"/);
    assert.match(thermalReceipt, /aria-pressed=\{format === size\}/);
    assert.ok(!/aria-selected=/.test(thermalReceipt));
    assert.match(thermalReceipt, /event\.key === 'Escape'/);
    assert.match(thermalReceipt, /event\.key !== 'Tab'/);
  });

  await t.test('unpaid invoices are not printed as paid, and no fake terminal/ISO date', () => {
    assert.match(thermalReceipt, /invoice\.paid_amount \?\? 0/);
    assert.ok(!/paid_amount \|\| invoice\.grand_total/.test(thermalReceipt));
    assert.ok(!/POS-1/.test(thermalReceipt));
    assert.match(thermalReceipt, /formatDisplayDate\(invoice\.invoice_date\)/);
    assert.match(thermalReceipt, /paymentInfo\?\.operator/);
  });
});

test('Deep links and filtered KPI strips', async (t) => {
  for (const [name, source] of Object.entries({ Products: products, Customers: customers })) {
    await t.test(`${name} opens ?id= deep links`, () => {
      assert.match(source, /useSearchParams/);
      assert.match(source, /searchParams\.get\('id'\)/);
      assert.match(source, /deepLinkHandled/);
    });
  }

  for (const [name, source] of Object.entries({ Invoices: invoices, Products: products, Customers: customers })) {
    await t.test(`${name} labels KPI strips as filtered`, () => {
      assert.match(source, /\(filtered\)/, `${name} marks filtered KPI labels`);
    });
  }
});

test('Formatting stays consistent across registers', async (t) => {
  await t.test('product prices use Indian digit grouping', () => {
    assert.match(products, /Intl\.NumberFormat\('en-IN'/);
    assert.ok(!/Number\(product\.price\)\.toFixed\(2\)/.test(products));
  });

  await t.test('invoice list and paper dates use the shared formatter', () => {
    assert.match(invoices, /formatDisplayDate/);
  });
});
