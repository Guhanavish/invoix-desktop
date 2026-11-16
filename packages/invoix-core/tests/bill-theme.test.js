'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb } = require('./helpers/test-db');
const { runMigrations } = require('../src/accounting/migration');
const {
  getThemeForVoucherType,
  saveThemeForVoucherType,
  listPrintTemplates,
  buildVoucherPrintLayout,
  defaultTheme,
} = require('../src/accounting/bill-theme');

test('Per-Voucher-Type Print Designer Suite (§Wave 3, Item 33)', async (t) => {
  const db = await createTestDb();
  runMigrations(db);

  // Setup company
  db.prepare(`
    UPDATE company
    SET name = 'Acme Trading Corp',
        bank_name = 'HDFC Bank',
        bank_account = '50200012345678',
        bank_branch = 'Fort Mumbai',
        bank_ifsc = 'HDFC0000001'
    WHERE id = 1
  `).run();

  // Setup vendor / customer with supplier bank details
  const custRes = db.prepare(`
    INSERT INTO customers (
      name, gstin, address, city, state, pincode, phone,
      bank_name, bank_account, bank_branch, bank_ifsc
    ) VALUES (
      'Supreme Chemical Suppliers', '27AABCU9603R1ZM', 'Plot 42 MIDC', 'Tarapur', 'Maharashtra', '401506', '9820098200',
      'State Bank of India', '30012345678', 'Tarapur Industrial Branch', 'SBIN0001234'
    )
  `).run();
  const vendorId = custRes.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get().id;

  // Voucher Type IDs: Sales (1), Purchase (6)
  const salesTheme = {
    ...defaultTheme(),
    accent: '#047857', // Emerald
    headerStyle: 'accent',
  };

  const purchaseTheme = {
    ...defaultTheme(),
    accent: '#b42318', // Crimson
    headerStyle: 'dark',
  };

  // Save distinct print templates for Sales and Purchase
  saveThemeForVoucherType(db, {
    companyId: 1,
    voucherTypeId: 1,
    name: 'Standard Sales Tax Invoice Theme',
    theme: salesTheme,
    isDefault: 1,
  });

  saveThemeForVoucherType(db, {
    companyId: 1,
    voucherTypeId: 6,
    name: 'Standard Purchase Bill Theme',
    theme: purchaseTheme,
    isDefault: 1,
  });

  await t.test('a purchase invoice uses the purchase template, not the sales template', () => {
    // 1. Retrieve theme for Sales voucher type (id = 1)
    const salesT = getThemeForVoucherType(db, 1, 1);
    assert.equal(salesT.source, 'VOUCHER_TYPE');
    assert.equal(salesT.theme.accent, '#047857', 'Sales template accent must be Emerald (#047857)');
    assert.equal(salesT.theme.headerStyle, 'accent');

    // 2. Retrieve theme for Purchase voucher type (id = 6)
    const purchaseT = getThemeForVoucherType(db, 1, 6);
    assert.equal(purchaseT.source, 'VOUCHER_TYPE');
    assert.equal(purchaseT.theme.accent, '#b42318', 'Purchase template accent must be Crimson (#b42318)');
    assert.equal(purchaseT.theme.headerStyle, 'dark');

    // Assert they are distinct
    assert.notEqual(salesT.theme.accent, purchaseT.theme.accent, 'Purchase and Sales must use distinct templates');

    // 3. Fallback for undefined voucher type uses company default or system default
    const fallbackT = getThemeForVoucherType(db, 1, 9999);
    assert.ok(fallbackT.source === 'COMPANY_DEFAULT' || fallbackT.source === 'SYSTEM_DEFAULT');
  });

  await t.test('a purchase bill shows supplier bank details; a sales bill shows customer details', () => {
    // 1. Build layout for a Purchase invoice
    const purchaseDoc = {
      id: 101,
      type: 'Purchase',
      voucher_type_id: 6,
      voucher_type_key: 'PURCHASE',
      company_id: 1,
      party_id: vendorId,
    };

    const purchaseLayout = buildVoucherPrintLayout(db, purchaseDoc);

    assert.equal(purchaseLayout.isPurchase, true);
    // Bank details must be supplier's (Supreme Chemical Suppliers / SBI)
    assert.equal(purchaseLayout.bankDetails.is_supplier_bank, true);
    assert.equal(purchaseLayout.bankDetails.bank_name, 'State Bank of India');
    assert.equal(purchaseLayout.bankDetails.bank_account, '30012345678');
    assert.equal(purchaseLayout.bankDetails.bank_ifsc, 'SBIN0001234');
    assert.equal(purchaseLayout.supplier.name, 'Supreme Chemical Suppliers');
    assert.equal(purchaseLayout.buyer.name, 'Acme Trading Corp');

    // 2. Build layout for a Sales invoice
    const salesDoc = {
      id: 102,
      type: 'Sales',
      voucher_type_id: 1,
      voucher_type_key: 'SALES',
      company_id: 1,
      party_id: vendorId,
    };

    const salesLayout = buildVoucherPrintLayout(db, salesDoc);

    assert.equal(salesLayout.isPurchase, false);
    // Customer details must show customer/buyer (Supreme Chemical Suppliers)
    assert.equal(salesLayout.customerDetails.name, 'Supreme Chemical Suppliers');
    assert.equal(salesLayout.customerDetails.gstin, '27AABCU9603R1ZM');
    assert.equal(salesLayout.buyer.name, 'Supreme Chemical Suppliers');

    // Bank details must be company's bank details for customer to pay into
    assert.equal(salesLayout.bankDetails.is_supplier_bank, false);
    assert.equal(salesLayout.bankDetails.bank_name, 'HDFC Bank');
    assert.equal(salesLayout.bankDetails.bank_account, '50200012345678');
    assert.equal(salesLayout.bankDetails.bank_ifsc, 'HDFC0000001');
  });

  await t.test('Feature B: Reliable bill theme customization with defaults and sanitization', () => {
    const { parseTheme, sanitizeText } = require('../src/accounting/bill-theme');

    // 1. Defaults are complete and clean
    const def = defaultTheme();
    assert.equal(def.logoPosition, 'left');
    assert.equal(def.fontFamily, 'system');
    assert.equal(def.showHsn, true);
    assert.equal(def.showUnit, true);
    assert.equal(def.showDiscount, true);
    assert.equal(def.signatureLabel, 'Authorised signatory');

    // 2. Legacy theme payload without new fields parses cleanly with fallback
    const legacyParsed = parseTheme(JSON.stringify({
      version: 1,
      accent: '#0f766e',
      headerStyle: 'dark',
      sections: [{ id: 'header', visible: true }]
    }));
    assert.equal(legacyParsed.accent, '#0f766e');
    assert.equal(legacyParsed.headerStyle, 'dark');
    assert.equal(legacyParsed.logoPosition, 'left');
    assert.equal(legacyParsed.showHsn, true);
    assert.equal(legacyParsed.showDiscount, true);
    assert.equal(legacyParsed.signatureLabel, 'Authorised signatory');

    // 3. Custom settings with XSS attempt are sanitized
    const customized = parseTheme({
      accent: '#4338ca',
      logoPosition: 'right',
      fontFamily: 'serif',
      showHsn: false,
      showUnit: false,
      showDiscount: false,
      customTerms: '<script>alert(1)</script>Strict Payment terms',
      customNotes: '<b>Thank you</b> for choosing us!',
      signatureLabel: '<img src=x onerror=alert(1)>Manager Sign',
    });
    assert.equal(customized.logoPosition, 'right');
    assert.equal(customized.fontFamily, 'serif');
    assert.equal(customized.showHsn, false);
    assert.equal(customized.showUnit, false);
    assert.equal(customized.showDiscount, false);
    assert.equal(customized.customTerms, 'alert(1)Strict Payment terms');
    assert.equal(customized.customNotes, 'Thank you for choosing us!');
    assert.equal(customized.signatureLabel, 'Manager Sign');
  });
});
