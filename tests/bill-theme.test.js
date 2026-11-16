'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  defaultTheme,
  parseTheme,
  themeColors,
  sanitizeText,
} = require('../packages/invoix-core/src/accounting/bill-theme');

test('Feature B: Desktop bill customization tokens and parsing', (t) => {
  // 1. Default theme structure
  const def = defaultTheme();
  assert.equal(def.version, 1);
  assert.equal(def.accent, '#b45309');
  assert.equal(def.headerStyle, 'light');
  assert.equal(def.logoPosition, 'left');
  assert.equal(def.fontFamily, 'system');
  assert.equal(def.showHsn, true);
  assert.equal(def.showUnit, true);
  assert.equal(def.showDiscount, true);
  assert.equal(def.signatureLabel, 'Authorised signatory');

  // 2. Theme colors derivation
  const colors = themeColors(def);
  assert.ok(colors.accent);
  assert.ok(colors.band);
  assert.ok(colors.chipBg);
  assert.ok(colors.chipText);

  // 3. Round-trip serialization & migration safety
  const customized = parseTheme({
    accent: '#047857',
    headerStyle: 'dark',
    logoPosition: 'right',
    fontFamily: 'serif',
    showHsn: false,
    showUnit: false,
    showDiscount: false,
    signatureLabel: 'Authorized Officer',
    customTerms: '100% advance required.',
    customNotes: 'Contact dispatch for pickup.',
  });

  assert.equal(customized.accent, '#047857');
  assert.equal(customized.headerStyle, 'dark');
  assert.equal(customized.logoPosition, 'right');
  assert.equal(customized.fontFamily, 'serif');
  assert.equal(customized.showHsn, false);
  assert.equal(customized.showUnit, false);
  assert.equal(customized.showDiscount, false);
  assert.equal(customized.signatureLabel, 'Authorized Officer');
  assert.equal(customized.customTerms, '100% advance required.');
  assert.equal(customized.customNotes, 'Contact dispatch for pickup.');

  // 4. Input sanitization prevents HTML tags
  assert.equal(sanitizeText('Hello <script>bad()</script>World'), 'Hello bad()World');
  assert.equal(sanitizeText('<div class="x">Notice</div>'), 'Notice');
});
