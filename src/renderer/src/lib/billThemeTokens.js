// Bill theme — desktop renderer tokens
// Mirrors packages/invoix-core/src/accounting/bill-theme.js for browser/renderer DOM use.

export const SECTION_DEFS = [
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

export const LOCKED_VISIBLE = ['header', 'billTo', 'items', 'totals'];
export const HEADER_STYLES = ['light', 'dark', 'accent'];
export const LOGO_POSITIONS = ['left', 'right', 'center', 'none'];
export const FONT_FAMILIES = ['system', 'serif', 'mono'];
export const DEFAULT_ACCENT = '#b45309';

export function sanitizeText(str, maxLen = 500) {
  if (typeof str !== 'string') return '';
  return str.replace(/<[^>]*>/g, '').slice(0, maxLen);
}

export function defaultTheme() {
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

export function isValidHex(v) {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
}

function hexToRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function rgbToHex([r, g, b]) {
  const h = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function mix(hexA, hexB, weight = 0.5) {
  if (!isValidHex(hexA) || !isValidHex(hexB)) return hexA;
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, Number(weight) || 0));
  return rgbToHex([
    a[0] * (1 - w) + b[0] * w,
    a[1] * (1 - w) + b[1] * w,
    a[2] * (1 - w) + b[2] * w,
  ]);
}

export function parseTheme(raw) {
  const def = defaultTheme();
  if (!raw) return def;
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!obj || typeof obj !== 'object') return def;
    const accent = isValidHex(obj.accent) ? obj.accent : DEFAULT_ACCENT;
    const headerStyle = HEADER_STYLES.includes(obj.headerStyle) ? obj.headerStyle : 'light';
    const logoPosition = LOGO_POSITIONS.includes(obj.logoPosition) ? obj.logoPosition : 'left';
    const fontFamily = FONT_FAMILIES.includes(obj.fontFamily) ? obj.fontFamily : 'system';
    const showHsn = obj.showHsn !== false;
    const showUnit = obj.showUnit !== false;
    const showDiscount = obj.showDiscount !== false;
    const customTerms = sanitizeText(obj.customTerms || '', 500);
    const customNotes = sanitizeText(obj.customNotes || '', 500);
    const signatureLabel = sanitizeText(obj.signatureLabel || def.signatureLabel, 100) || def.signatureLabel;

    const rawSections = Array.isArray(obj.sections) ? obj.sections : [];
    const secMap = new Map(rawSections.map((s) => [s.id, Boolean(s.visible)]));
    const sections = SECTION_DEFS.map((d) => {
      if (LOCKED_VISIBLE.includes(d.id)) return { id: d.id, visible: true };
      return { id: d.id, visible: secMap.has(d.id) ? secMap.get(d.id) : true };
    });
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
  } catch {
    return def;
  }
}

export function themeColors(theme) {
  const accent = (theme && theme.accent) || DEFAULT_ACCENT;
  const style = (theme && theme.headerStyle) || 'light';

  let band = '#f4ede1';
  let bandText = '#1a1712';
  if (style === 'dark') {
    band = '#17140f';
    bandText = '#fffdf9';
  } else if (style === 'accent') {
    band = accent;
    bandText = '#ffffff';
  }

  return {
    accent,
    tint: mix(accent, '#ffffff', 0.94),
    chipBg: mix(accent, '#ffffff', 0.88),
    chipText: mix(accent, '#1a1712', 0.4),
    band,
    bandText,
    rule: mix(accent, '#e4dbcb', 0.7),
    grandRule: accent,
    title: mix(accent, '#1a1712', 0.45),
    label: '#5e5748',
    ok: '#1e6b4a',
    warn: '#b3261e',
  };
}
