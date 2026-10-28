'use strict';
// Bill theme: per-company and per-voucher-type styling.
// Single source of truth for the desktop PDF generator and theme designer.
// Canonical implementation now lives in packages/invoix-core/src/accounting/bill-theme.js.

const coreTheme = require('../../../packages/invoix-core/src/accounting/bill-theme');

module.exports = {
  ...coreTheme,
};
