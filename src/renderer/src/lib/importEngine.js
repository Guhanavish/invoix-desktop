/**
 * Import Wizard Engine Client Helper (§Feature G)
 * Processes customer and product imports with schema validation,
 * explicit duplicate policies, row-level error reporting, and formula-injection defenses.
 */

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

/**
 * Documented GST fallback. A missing GST column and a blank GST cell both mean
 * "no GST information was supplied" and resolve to this single default instead
 * of silently becoming 0% in one path and 18% in the other.
 */
export const DEFAULT_GST_RATE = 18;

export const CUSTOMER_FIELDS = [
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

export const PRODUCT_FIELDS = [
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

export function getFieldDefinitions(entityType) {
  return entityType === 'products' ? PRODUCT_FIELDS : CUSTOMER_FIELDS;
}

function normalizeHeader(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/[_\W]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Score one alias against one header.
 * - exact header match wins outright
 * - a contiguous alias phrase ending the header beats one buried mid-header
 * - loose "all words appear somewhere" matches are weak and flagged for review
 */
function scoreAlias(headerTokens, alias) {
  const aliasTokens = normalizeHeader(alias).split(' ').filter(Boolean);
  if (!aliasTokens.length || !headerTokens.length) return 0;
  const aliasText = aliasTokens.join(' ');
  const headerText = headerTokens.join(' ');
  if (headerText === aliasText) return 1000 + aliasText.length;

  for (let start = 0; start + aliasTokens.length <= headerTokens.length; start++) {
    let contiguous = true;
    for (let i = 0; i < aliasTokens.length; i++) {
      if (headerTokens[start + i] !== aliasTokens[i]) {
        contiguous = false;
        break;
      }
    }
    if (contiguous) {
      const endsHeader = start + aliasTokens.length === headerTokens.length;
      return (endsHeader ? 400 : 300) + aliasText.length;
    }
  }

  if (aliasTokens.every((t) => headerTokens.includes(t))) return 100 + aliasText.length;
  return 0;
}

/**
 * Suggests a header->field mapping and reports low-confidence matches so the
 * wizard can ask the user to verify them instead of silently importing into
 * the wrong field (e.g. mapping "Customer Phone" onto the name field).
 */
export function suggestColumnMappingDetailed(headers = [], entityType = 'customers') {
  const fields = getFieldDefinitions(entityType);
  const cleanHeaders = headers.map((h) => ({
    raw: h,
    tokens: normalizeHeader(h).split(' ').filter(Boolean),
  }));

  const candidates = [];
  for (const field of fields) {
    for (const header of cleanHeaders) {
      let best = 0;
      for (const alias of field.aliases) {
        best = Math.max(best, scoreAlias(header.tokens, alias));
      }
      if (best > 0) {
        candidates.push({ fieldKey: field.key, header: header.raw, score: best });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score || String(a.header).localeCompare(String(b.header)));

  const mapping = {};
  const usedHeaders = new Set();
  const usedFields = new Set();
  const warnings = [];

  for (const candidate of candidates) {
    if (usedFields.has(candidate.fieldKey) || usedHeaders.has(candidate.header)) continue;
    usedFields.add(candidate.fieldKey);
    usedHeaders.add(candidate.header);
    mapping[candidate.fieldKey] = candidate.header;
    if (candidate.score < 400) {
      const field = fields.find((f) => f.key === candidate.fieldKey);
      warnings.push({
        field: candidate.fieldKey,
        label: field ? field.label : candidate.fieldKey,
        header: candidate.header,
        confidence: 'low',
        message: `"${candidate.header}" was matched to ${field ? field.label : candidate.fieldKey} only loosely. Verify this mapping.`,
      });
    }
  }

  return { mapping, warnings };
}

export function suggestColumnMapping(headers = [], entityType = 'customers') {
  return suggestColumnMappingDetailed(headers, entityType).mapping;
}

export function escapeCsvValue(val) {
  let s = String(val == null ? '' : val).trim();
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function exportErrorSummaryCsv(errors = []) {
  const header = ['Row Number', 'Identifier', 'Error Reason', 'Suggested Fix'];
  const rows = errors.map((err) => [
    escapeCsvValue(err.rowNumber || ''),
    escapeCsvValue(err.identifier || err.name || ''),
    escapeCsvValue(err.message || ''),
    escapeCsvValue(err.fixHint || ''),
  ]);

  return [header.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
}

function isBlank(value) {
  return String(value == null ? '' : value).trim() === '';
}

export function validateImportRow(rawRow, entityType, rowIndex = 1) {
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
    const name = String(rawRow.name || '').trim();
    if (!name) {
      errors.push({ field: 'name', message: 'Product name is required.', fixHint: 'Provide an item or product name.' });
    }
    normalized.name = name;
    normalized.description = String(rawRow.description || '').trim();
    normalized.hsn_code = String(rawRow.hsn_code || '').trim();
    normalized.barcode = String(rawRow.barcode || '').trim();
    normalized.unit = String(rawRow.unit || '').trim() || 'Nos';

    // A blank required price is missing - not a legitimate ₹0 line.
    const priceText = String(rawRow.price == null ? '' : rawRow.price).trim();
    const price = Number(priceText);
    if (!priceText) {
      errors.push({ field: 'price', message: 'Unit rate is required.', fixHint: 'Enter a non-negative number, e.g. 249.50.' });
    } else if (isNaN(price) || price < 0) {
      errors.push({ field: 'price', message: `Invalid unit rate: "${rawRow.price}".`, fixHint: 'Enter a valid non-negative number.' });
    }
    normalized.price = Math.max(0, isNaN(price) ? 0 : price);

    // Blank cell and missing column both mean "no GST supplied" -> one documented default.
    const gstText = String(rawRow.gst_rate == null ? '' : rawRow.gst_rate).trim();
    let gstRate = DEFAULT_GST_RATE;
    if (gstText !== '') {
      gstRate = Number(gstText);
      if (isNaN(gstRate) || gstRate < 0 || gstRate > 100) {
        errors.push({ field: 'gst_rate', message: `Invalid GST rate: "${rawRow.gst_rate}".`, fixHint: 'GST rate must be between 0 and 100.' });
        gstRate = DEFAULT_GST_RATE;
      }
    }
    normalized.gst_rate = gstRate;

    const cessText = String(rawRow.cess == null ? '' : rawRow.cess).trim();
    const cess = cessText === '' ? 0 : Number(cessText);
    normalized.cess = isNaN(cess) || cess < 0 ? 0 : cess;

    const stockText = String(rawRow.stock_quantity == null ? '' : rawRow.stock_quantity).trim();
    const stock = stockText === '' ? 0 : Number(stockText);
    normalized.stock_quantity = isNaN(stock) ? 0 : stock;
  }

  return {
    rowIndex,
    isValid: errors.length === 0,
    errors,
    data: normalized,
  };
}

/** Digits-only phone so "+91 98765-43210" and "9876543210" compare equal. */
export function normalizePhoneForMatch(value) {
  const digits = String(value == null ? '' : value).replace(/\D+/g, '');
  // Indian 10-digit numbers are often prefixed with 91 / 0 by spreadsheets.
  return digits.length > 10 ? digits.slice(-10) : digits;
}

/** Case/whitespace-insensitive name for duplicate matching. */
export function normalizeNameForMatch(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function isBlankRow(row) {
  return !Object.values(row || {}).some((v) => String(v == null ? '' : v).trim() !== '');
}

export function planImportBatch({
  rows = [],
  mapping = {},
  entityType = 'customers',
  policy = 'skip_existing',
  existingItems = [],
} = {}) {
  const planned = [];
  const rowErrors = [];
  let blankRows = 0;

  rows.forEach((row, idx) => {
    if (isBlankRow(row)) {
      blankRows++;
      return;
    }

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

    let match = null;
    if (entityType === 'customers') {
      // GSTIN is authoritative; fall back to name+phone (never name alone).
      if (item.gstin) {
        match = existingItems.find((ex) => String(ex.gstin || '').toUpperCase() === item.gstin);
      }
      if (!match && item.name && item.phone) {
        const name = normalizeNameForMatch(item.name);
        const phone = normalizePhoneForMatch(item.phone);
        match = existingItems.find((ex) =>
          normalizeNameForMatch(ex.name) === name && normalizePhoneForMatch(ex.phone) === phone
        );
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

  const createCount = planned.filter((p) => p.action === 'create').length;
  const updateCount = planned.filter((p) => p.action === 'update').length;
  const skipCount = planned.filter((p) => p.action === 'skip').length;

  return {
    totalRows: rows.length - blankRows,
    rawRows: rows.length,
    blankRows,
    // Kept for callers that only need "rows that made it into the plan",
    // but skips are counted separately below and are NOT importable.
    validCount: planned.length,
    createCount,
    updateCount,
    skipCount,
    importableCount: createCount + updateCount,
    errorCount: rowErrors.length,
    planned,
    rowErrors,
  };
}
