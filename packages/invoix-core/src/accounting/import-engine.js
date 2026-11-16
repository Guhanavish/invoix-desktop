'use strict';

/**
 * Import Wizard Engine (§Feature G)
 * Processes customer and product imports from CSV and Excel with schema validation,
 * explicit duplicate policies, row-level error reporting, and formula-injection defenses.
 */

const { GSTIN_REGEX } = require('./invoice-preflight');

const CUSTOMER_FIELDS = [
  { key: 'name', label: 'Customer / Business Name', required: true, aliases: ['name', 'customer', 'customer name', 'party', 'party name', 'buyer', 'client'] },
  { key: 'gstin', label: 'GSTIN', required: false, aliases: ['gstin', 'gst', 'gst no', 'gst number', 'tax id'] },
  { key: 'phone', label: 'Phone', required: false, aliases: ['phone', 'mobile', 'contact', 'telephone', 'phone number'] },
  { key: 'email', label: 'Email', required: false, aliases: ['email', 'email address', 'mail'] },
  { key: 'address', label: 'Address', required: false, aliases: ['address', 'street', 'line 1', 'billing address'] },
  { key: 'city', label: 'City', required: false, aliases: ['city', 'town', 'district'] },
  { key: 'state', label: 'State', required: false, aliases: ['state', 'province'] },
  { key: 'state_code', label: 'State Code', required: false, aliases: ['state code', 'pos', 'state_code'] },
  { key: 'pincode', label: 'Pincode', required: false, aliases: ['pincode', 'pin', 'postal code', 'zip'] },
  { key: 'bank_name', label: 'Bank Name', required: false, aliases: ['bank name', 'bank'] },
  { key: 'bank_account', label: 'Bank Account No', required: false, aliases: ['account no', 'account number', 'bank account'] },
  { key: 'bank_ifsc', label: 'IFSC Code', required: false, aliases: ['ifsc', 'ifsc code', 'branch ifsc'] },
];

const PRODUCT_FIELDS = [
  { key: 'name', label: 'Product / Item Name', required: true, aliases: ['name', 'item', 'item name', 'product', 'product name', 'description'] },
  { key: 'description', label: 'Description', required: false, aliases: ['description', 'details', 'item details'] },
  { key: 'hsn_code', label: 'HSN / SAC Code', required: false, aliases: ['hsn', 'hsn code', 'sac', 'sac code'] },
  { key: 'barcode', label: 'Barcode / SKU', required: false, aliases: ['barcode', 'upc', 'ean', 'sku', 'sku code', 'gtin'] },
  { key: 'unit', label: 'Unit of Measure', required: false, aliases: ['unit', 'uom', 'measure'] },
  { key: 'price', label: 'Unit Price / Rate', required: true, aliases: ['price', 'rate', 'unit price', 'selling price', 'mrp'] },
  { key: 'gst_rate', label: 'GST Rate (%)', required: false, aliases: ['gst', 'gst rate', 'tax rate', 'gst %'] },
  { key: 'cess', label: 'Cess (%)', required: false, aliases: ['cess', 'cess rate', 'cess %'] },
  { key: 'stock_quantity', label: 'Opening Stock Qty', required: false, aliases: ['stock', 'qty', 'quantity', 'opening stock'] },
];

function getFieldDefinitions(entityType) {
  return entityType === 'products' ? PRODUCT_FIELDS : CUSTOMER_FIELDS;
}

/**
 * Automatically suggests a mapping from file headers to canonical entity fields.
 */
function suggestColumnMapping(headers = [], entityType = 'customers') {
  const fields = getFieldDefinitions(entityType);
  const mapping = {};

  for (const f of fields) {
    const matched = headers.find((h) => {
      const cleanHeader = String(h || '').trim().toLowerCase().replace(/[_\W]+/g, ' ');
      return f.aliases.some((alias) => cleanHeader === alias || cleanHeader.includes(alias));
    });
    if (matched) {
      mapping[f.key] = matched;
    }
  }

  return mapping;
}

/**
 * Escapes a cell value to prevent CSV/Excel Formula Injection (DDE attacks).
 */
function escapeCsvValue(val) {
  let s = String(val == null ? '' : val).trim();
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

/**
 * Exports row errors into a safe CSV string for user download.
 */
function exportErrorSummaryCsv(errors = []) {
  const header = ['Row Number', 'Identifier', 'Error Reason', 'Suggested Fix'];
  const rows = errors.map((err) => [
    escapeCsvValue(err.rowNumber || ''),
    escapeCsvValue(err.identifier || err.name || ''),
    escapeCsvValue(err.message || ''),
    escapeCsvValue(err.fixHint || ''),
  ]);

  return [header.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
}

/**
 * Validates a single mapped row for customers or products.
 */
function validateImportRow(rawRow, entityType, rowIndex = 1) {
  const errors = [];
  const normalized = {};

  if (entityType === 'customers') {
    const name = String(rawRow.name || '').trim();
    if (!name) {
      errors.push({ field: 'name', message: 'Customer name is required.', fixHint: 'Provide a valid customer or business name.' });
    }
    normalized.name = name;

    const gstin = String(rawRow.gstin || '').trim().toUpperCase();
    if (gstin && !GSTIN_REGEX.test(gstin)) {
      errors.push({ field: 'gstin', message: `Invalid GSTIN format: "${gstin}".`, fixHint: 'Must match standard 15-character GSTIN format.' });
    }
    normalized.gstin = gstin;

    normalized.phone = String(rawRow.phone || '').trim();
    normalized.email = String(rawRow.email || '').trim();
    normalized.address = String(rawRow.address || '').trim();
    normalized.city = String(rawRow.city || '').trim();
    normalized.state = String(rawRow.state || '').trim();
    normalized.state_code = parseInt(rawRow.state_code, 10) || 0;

    const pincode = String(rawRow.pincode || '').trim();
    if (pincode && !/^\d{6}$/.test(pincode)) {
      errors.push({ field: 'pincode', message: `Invalid pincode: "${pincode}".`, fixHint: 'Pincode should be 6 digits.' });
    }
    normalized.pincode = pincode;

    normalized.bank_name = String(rawRow.bank_name || '').trim();
    normalized.bank_account = String(rawRow.bank_account || '').trim();
    normalized.bank_ifsc = String(rawRow.bank_ifsc || '').trim().toUpperCase();
  } else {
    // Products
    const name = String(rawRow.name || '').trim();
    if (!name) {
      errors.push({ field: 'name', message: 'Product name is required.', fixHint: 'Provide an item or product name.' });
    }
    normalized.name = name;
    normalized.description = String(rawRow.description || '').trim();
    normalized.hsn_code = String(rawRow.hsn_code || '').trim();
    normalized.barcode = String(rawRow.barcode || '').trim();
    normalized.unit = String(rawRow.unit || '').trim() || 'Nos';

    const price = Number(rawRow.price);
    if (isNaN(price) || price < 0) {
      errors.push({ field: 'price', message: `Invalid unit rate: "${rawRow.price}".`, fixHint: 'Enter a valid non-negative number.' });
    }
    normalized.price = Math.max(0, isNaN(price) ? 0 : price);

    const gstRate = Number(rawRow.gst_rate);
    if (rawRow.gst_rate !== undefined && (isNaN(gstRate) || gstRate < 0 || gstRate > 100)) {
      errors.push({ field: 'gst_rate', message: `Invalid GST rate: "${rawRow.gst_rate}".`, fixHint: 'GST rate must be between 0 and 100.' });
    }
    normalized.gst_rate = isNaN(gstRate) ? 18 : gstRate;

    const cess = Number(rawRow.cess);
    normalized.cess = isNaN(cess) || cess < 0 ? 0 : cess;

    const stock = Number(rawRow.stock_quantity);
    normalized.stock_quantity = isNaN(stock) ? 0 : stock;
  }

  return {
    rowIndex,
    isValid: errors.length === 0,
    errors,
    data: normalized,
  };
}

/**
 * Plans and resolves import batch actions according to the selected policy.
 * Policies:
 * - 'skip_existing': if match found, skip.
 * - 'update_existing': if match found, update existing record.
 * - 'create_new': always create a new record.
 */
function planImportBatch({
  rows = [],
  mapping = {},
  entityType = 'customers',
  policy = 'skip_existing',
  existingItems = [],
} = {}) {
  const planned = [];
  const rowErrors = [];

  rows.forEach((row, idx) => {
    // Check if entire row is blank
    const hasAnyValue = Object.values(row).some((v) => String(v || '').trim() !== '');
    if (!hasAnyValue) return;

    // Apply mapping
    const mapped = {};
    for (const [canonicalKey, fileHeader] of Object.entries(mapping)) {
      if (fileHeader && row[fileHeader] !== undefined) {
        mapped[canonicalKey] = row[fileHeader];
      }
    }

    const valResult = validateImportRow(mapped, entityType, idx + 1);
    if (!valResult.isValid) {
      valResult.errors.forEach((e) => {
        rowErrors.push({
          rowNumber: idx + 1,
          identifier: mapped.name || `Row ${idx + 1}`,
          message: e.message,
          fixHint: e.fixHint,
        });
      });
      return;
    }

    const item = valResult.data;

    // Match resolution: NEVER merge on name alone for customers!
    let match = null;
    if (entityType === 'customers') {
      if (item.gstin) {
        match = existingItems.find((ex) => ex.gstin && ex.gstin.toUpperCase() === item.gstin);
      }
    } else {
      if (item.barcode) {
        match = existingItems.find((ex) => ex.barcode && ex.barcode === item.barcode);
      } else if (item.hsn_code && item.name) {
        match = existingItems.find((ex) => ex.hsn_code === item.hsn_code && ex.name.toLowerCase() === item.name.toLowerCase());
      }
    }

    if (match) {
      if (policy === 'skip_existing') {
        planned.push({ action: 'skip', rowNumber: idx + 1, data: item, existing: match });
      } else if (policy === 'update_existing') {
        planned.push({ action: 'update', rowNumber: idx + 1, data: { ...item, id: match.id }, existing: match });
      } else {
        planned.push({ action: 'create', rowNumber: idx + 1, data: item });
      }
    } else {
      planned.push({ action: 'create', rowNumber: idx + 1, data: item });
    }
  });

  return {
    totalRows: rows.length,
    validCount: planned.length,
    errorCount: rowErrors.length,
    planned,
    rowErrors,
  };
}

module.exports = {
  CUSTOMER_FIELDS,
  PRODUCT_FIELDS,
  getFieldDefinitions,
  suggestColumnMapping,
  escapeCsvValue,
  exportErrorSummaryCsv,
  validateImportRow,
  planImportBatch,
};
