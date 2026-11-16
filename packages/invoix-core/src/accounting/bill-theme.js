'use strict';

/**
 * Bill theme & Per-voucher-type Print Designer (§Wave 3, Item 33)
 * Supports per-company and per-voucher-type layout styling.
 */

const SECTION_DEFS = [
  { id: 'header', label: 'Shop header', locked: true },
  { id: 'billTo', label: 'Bill-to & details', locked: true },
  { id: 'shipping', label: 'Shipping details', locked: false },
  { id: 'items', label: 'Items table', locked: true },
  { id: 'totals', label: 'Totals', locked: true },
  { id: 'words', label: 'Amount in words', locked: false },
  { id: 'tax', label: 'Tax breakup', locked: false },
  { id: 'bank', label: 'Bank details', locked: false },
  { id: 'declaration', label: 'Declaration', locked: false },
  { id: 'notes', label: 'Notes', locked: false },
  { id: 'footer', label: 'Footer & jurisdiction', locked: false },
];

const LOCKED_VISIBLE = ['header', 'billTo', 'items', 'totals'];
const HEADER_STYLES = ['light', 'dark', 'accent'];
const LOGO_POSITIONS = ['left', 'right', 'center', 'none'];
const FONT_FAMILIES = ['system', 'serif', 'mono'];

const PRESETS = [
  { name: 'Amber', value: '#b45309' },
  { name: 'Emerald', value: '#047857' },
  { name: 'Indigo', value: '#4338ca' },
  { name: 'Crimson', value: '#b42318' },
  { name: 'Teal', value: '#0f766e' },
  { name: 'Slate', value: '#334155' },
];

const DEFAULT_ACCENT = '#b45309';

function sanitizeText(str, maxLen = 500) {
  if (typeof str !== 'string') return '';
  return str.replace(/<[^>]*>/g, '').slice(0, maxLen);
}

function defaultTheme() {
  return {
    version: 1,
    accent: DEFAULT_ACCENT,
    headerStyle: 'light',
    logoPosition: 'left',
    fontFamily: 'system',
    showHsn: true,
    showUnit: true,
    showDiscount: true,
    customTerms: '',
    customNotes: '',
    signatureLabel: 'Authorised signatory',
    sections: SECTION_DEFS.map((s) => ({ id: s.id, visible: true })),
  };
}

function isValidHex(v) {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
}

function hexToRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function pickTextOn(accent) {
  if (contrast(accent, '#ffffff') >= 4.5) return '#ffffff';
  return '#1f293b';
}

function parseTheme(raw) {
  const def = defaultTheme();
  let obj = null;
  try {
    obj = typeof raw === 'string' ? JSON.parse(raw || '') : raw;
  } catch (e) {
    obj = null;
  }
  if (!obj || typeof obj !== 'object') return def;
  const accent = isValidHex(obj.accent) ? obj.accent : def.accent;
  const headerStyle = HEADER_STYLES.includes(obj.headerStyle) ? obj.headerStyle : def.headerStyle;
  const logoPosition = LOGO_POSITIONS.includes(obj.logoPosition) ? obj.logoPosition : def.logoPosition;
  const fontFamily = FONT_FAMILIES.includes(obj.fontFamily) ? obj.fontFamily : def.fontFamily;
  const showHsn = obj.showHsn !== false;
  const showUnit = obj.showUnit !== false;
  const showDiscount = obj.showDiscount !== false;
  const customTerms = sanitizeText(obj.customTerms || '', 500);
  const customNotes = sanitizeText(obj.customNotes || '', 500);
  const signatureLabel = sanitizeText(obj.signatureLabel || def.signatureLabel, 100) || def.signatureLabel;
  const seen = new Set();
  const sections = [];
  if (Array.isArray(obj.sections)) {
    for (const s of obj.sections) {
      const id = s && s.id;
      if (!id || seen.has(id)) continue;
      if (!SECTION_DEFS.some((d) => d.id === id)) continue;
      seen.add(id);
      sections.push({ id, visible: s.visible !== false });
    }
  }
  for (const d of SECTION_DEFS) {
    if (!seen.has(d.id)) sections.push({ id: d.id, visible: true });
  }
  for (const s of sections) {
    if (LOCKED_VISIBLE.includes(s.id)) s.visible = true;
  }
  return {
    version: 1,
    accent,
    headerStyle,
    logoPosition,
    fontFamily,
    showHsn,
    showUnit,
    showDiscount,
    customTerms,
    customNotes,
    signatureLabel,
    sections,
  };
}

function mixWhite(hex, amount) {
  const [r, g, b] = hexToRgb(hex);
  const m = (c) => Math.round(c + (255 - c) * amount);
  return `#${[m(r), m(g), m(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

function themeColors(theme) {
  const t = parseTheme(theme);
  const accent = t.accent;
  const onAccent = pickTextOn(accent);
  const solid = contrast(accent, onAccent) >= 4.5;

  const onPaper = contrast(accent, '#ffffff') >= 3 ? accent : '#222222';

  let band = '#eeeeee';
  let bandText = '#222222';
  if (t.headerStyle === 'dark') {
    band = '#1f293b';
    bandText = '#ffffff';
  } else if (t.headerStyle === 'accent' && solid) {
    band = accent;
    bandText = onAccent;
  }

  return {
    accent,
    onAccent,
    band,
    bandText,
    title: onPaper,
    rule: accent,
    chipBg: solid ? accent : '#222222',
    chipText: solid ? onAccent : '#ffffff',
    grandRule: accent,
    label: onPaper,
    tint: mixWhite(accent, 0.9),
    warn: '#d32f2f',
    ok: '#047857',
  };
}

function serializeTheme(theme) {
  return JSON.stringify(parseTheme(theme));
}

/**
 * Looks up print theme for a specific voucher type, falling back to company default.
 * (company_id, voucher_type_id) -> template
 */
function getThemeForVoucherType(db, companyId = 1, voucherTypeId = null) {
  if (voucherTypeId) {
    const row = db.prepare(`
      SELECT id, name, voucher_type_id, theme_json, is_default
      FROM print_templates
      WHERE company_id = ? AND voucher_type_id = ?
      ORDER BY is_default DESC, id DESC LIMIT 1
    `).get(companyId, voucherTypeId);

    if (row && row.theme_json) {
      return {
        id: row.id,
        name: row.name,
        voucher_type_id: row.voucher_type_id,
        theme: parseTheme(row.theme_json),
        is_default: row.is_default === 1,
        source: 'VOUCHER_TYPE',
      };
    }
  }

  // Fallback to company default bill_theme
  const comp = db.prepare('SELECT bill_theme FROM company WHERE id = ?').get(companyId);
  if (comp && comp.bill_theme) {
    return {
      id: 0,
      name: 'Company Default',
      voucher_type_id: voucherTypeId || 0,
      theme: parseTheme(comp.bill_theme),
      is_default: true,
      source: 'COMPANY_DEFAULT',
    };
  }

  return {
    id: 0,
    name: 'System Default',
    voucher_type_id: voucherTypeId || 0,
    theme: defaultTheme(),
    is_default: true,
    source: 'SYSTEM_DEFAULT',
  };
}

/**
 * Saves a print template for a specific voucher type.
 */
function saveThemeForVoucherType(db, {
  companyId = 1,
  voucherTypeId,
  name = '',
  theme = null,
  isDefault = 0,
} = {}) {
  if (!voucherTypeId) throw new Error('voucherTypeId is required to save template');

  const themeJson = serializeTheme(theme || defaultTheme());
  const templateName = name || `Template for Type ${voucherTypeId}`;

  const existing = db.prepare(`
    SELECT id FROM print_templates WHERE company_id = ? AND voucher_type_id = ?
  `).get(companyId, voucherTypeId);

  let templateId;
  if (existing) {
    db.prepare(`
      UPDATE print_templates
      SET name = ?, theme_json = ?, is_default = ?
      WHERE id = ?
    `).run(templateName, themeJson, isDefault ? 1 : 0, existing.id);
    templateId = existing.id;
  } else {
    const res = db.prepare(`
      INSERT INTO print_templates (
        company_id, voucher_type_id, name, is_default, theme_json
      ) VALUES (?, ?, ?, ?, ?)
    `).run(companyId, voucherTypeId, templateName, isDefault ? 1 : 0, themeJson);
    templateId = res.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get()?.id;
  }

  return {
    id: templateId,
    company_id: companyId,
    voucher_type_id: voucherTypeId,
    name: templateName,
    theme: parseTheme(themeJson),
  };
}

/**
 * Lists all configured print templates for a company.
 */
function listPrintTemplates(db, companyId = 1) {
  return db.prepare(`
    SELECT pt.id, pt.company_id, pt.voucher_type_id, pt.name, pt.is_default, pt.theme_json,
           vt.name as voucher_type_name, vt.internal_key as voucher_type_key
    FROM print_templates pt
    LEFT JOIN voucher_types vt ON pt.voucher_type_id = vt.id
    WHERE pt.company_id = ?
    ORDER BY pt.voucher_type_id, pt.name
  `).all(companyId);
}

/**
 * Builds voucher print layout data with correct bank & party assignment:
 * - A purchase bill shows supplier bank details;
 * - A sales bill shows customer details & company bank details.
 */
function buildVoucherPrintLayout(db, voucherOrInvoice, { company = null, party = null, template = null } = {}) {
  const companyId = voucherOrInvoice?.company_id || 1;
  const comp = company || db.prepare('SELECT * FROM company WHERE id = ?').get(companyId) || {};

  const isPurchase = (voucherOrInvoice?.type === 'Purchase' || voucherOrInvoice?.voucher_type_key === 'PURCHASE');

  // Determine party
  let partyData = party;
  if (!partyData) {
    const partyId = voucherOrInvoice?.party_id || voucherOrInvoice?.customer_id;
    if (partyId) {
      partyData = db.prepare('SELECT * FROM customers WHERE id = ?').get(partyId);
    }
  }
  if (!partyData) {
    partyData = {
      name: voucherOrInvoice?.customer_name || 'Counter Customer',
      address: voucherOrInvoice?.customer_address || '',
      gstin: voucherOrInvoice?.customer_gstin || '',
      phone: voucherOrInvoice?.customer_phone || '',
      email: voucherOrInvoice?.customer_email || '',
      bank_name: voucherOrInvoice?.party_bank_name || '',
      bank_account: voucherOrInvoice?.party_bank_account || '',
      bank_branch: voucherOrInvoice?.party_bank_branch || '',
      bank_ifsc: voucherOrInvoice?.party_bank_ifsc || '',
    };
  }

  // Voucher type template lookup
  const voucherTypeId = voucherOrInvoice?.voucher_type_id || (isPurchase ? 6 : 1);
  const themeObj = template || getThemeForVoucherType(db, companyId, voucherTypeId);
  const theme = themeObj.theme || parseTheme(themeObj);
  const colors = themeColors(theme);

  if (isPurchase) {
    // Purchase bill:
    // Supplier is the Vendor (party). Bank details shown are Supplier's bank details.
    // Buyer is Company.
    return {
      isPurchase: true,
      voucher_type_id: voucherTypeId,
      theme,
      colors,
      supplier: {
        name: partyData.name || '',
        address: partyData.address || '',
        gstin: partyData.gstin || '',
        phone: partyData.phone || '',
      },
      buyer: {
        name: comp.name || '',
        address: comp.address || '',
        gstin: comp.gstin || '',
      },
      bankDetails: {
        bank_name: partyData.bank_name || '-',
        bank_account: partyData.bank_account || '-',
        bank_branch: partyData.bank_branch || '-',
        bank_ifsc: partyData.bank_ifsc || '-',
        is_supplier_bank: true,
      },
      customerDetails: {
        name: comp.name || '',
        address: comp.address || '',
      },
    };
  } else {
    // Sales bill:
    // Supplier is Company. Bank details shown are Company's bank details (where customer pays).
    // Buyer is Customer.
    return {
      isPurchase: false,
      voucher_type_id: voucherTypeId,
      theme,
      colors,
      supplier: {
        name: comp.name || '',
        address: comp.address || '',
        gstin: comp.gstin || '',
      },
      buyer: {
        name: partyData.name || '',
        address: partyData.address || '',
        gstin: partyData.gstin || '',
        phone: partyData.phone || '',
      },
      bankDetails: {
        bank_name: comp.bank_name || '-',
        bank_account: comp.bank_account || '-',
        bank_branch: comp.bank_branch || '-',
        bank_ifsc: comp.bank_ifsc || '-',
        is_supplier_bank: false,
      },
      customerDetails: {
        name: partyData.name || '',
        address: partyData.address || '',
        gstin: partyData.gstin || '',
        phone: partyData.phone || '',
      },
    };
  }
}

module.exports = {
  SECTION_DEFS,
  LOCKED_VISIBLE,
  HEADER_STYLES,
  LOGO_POSITIONS,
  FONT_FAMILIES,
  PRESETS,
  DEFAULT_ACCENT,
  defaultTheme,
  parseTheme,
  serializeTheme,
  isValidHex,
  contrast,
  pickTextOn,
  mixWhite,
  themeColors,
  getThemeForVoucherType,
  saveThemeForVoucherType,
  listPrintTemplates,
  buildVoucherPrintLayout,
  sanitizeText,
};
