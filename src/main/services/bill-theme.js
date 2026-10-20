'use strict';
// Bill theme: per-company invoice styling (colors + section order/visibility).
// Single source of truth for the desktop PDF generator. The web preview and
// the Settings editor mirror this exact shape — see BillThemeEditor.jsx
// (desktop renderer) and InvoicePaper.jsx (web).
//
// Shape:
//   { version: 1, accent: '#b45309', headerStyle: 'light',
//     sections: [{ id, visible }] }   // array order = bill order
//
// Defaults reproduce today's exact look, so companies without a saved theme
// (or with a corrupt one) render byte-identical output to before.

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

const PRESETS = [
  { name: 'Amber', value: '#b45309' },
  { name: 'Emerald', value: '#047857' },
  { name: 'Indigo', value: '#4338ca' },
  { name: 'Crimson', value: '#b42318' },
  { name: 'Teal', value: '#0f766e' },
  { name: 'Slate', value: '#334155' },
];

const DEFAULT_ACCENT = '#b45309';

function defaultTheme() {
  return {
    version: 1,
    accent: DEFAULT_ACCENT,
    headerStyle: 'light',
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

// Text color for content sitting ON the accent (table header row).
// Needs 4.5:1; falls back to dark ink, and the caller falls back to the
// classic light header if even that fails.
function pickTextOn(accent) {
  if (contrast(accent, '#ffffff') >= 4.5) return '#ffffff';
  return '#1f293b';
}

// Merge a stored value over defaults. Never throws; always returns a
// complete, valid theme. Unknown section ids are dropped, missing ones are
// appended in default order, locked sections are forced visible.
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
  return { version: 1, accent, headerStyle, sections };
}

// Mix a hex color toward white. `amount` 0..1 = how much white to add.
function mixWhite(hex, amount) {
  const [r, g, b] = hexToRgb(hex);
  const m = (c) => Math.round(c + (255 - c) * amount);
  return `#${[m(r), m(g), m(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

// Concrete color tokens derived from a (parsed) theme.
//
// headerStyle ONLY decides how strong the table-header band is. The accent
// ALWAYS drives every accentable element. (Previously the accent was
// ignored outright in 'light' mode — the default — so choosing a different
// color changed nothing you could see. That was the entire point of the
// feature, so 'light' now themes too.)
//
// What stays fixed on purpose:
//   - body copy, tax figures, cell text → ink. Legibility is not a setting.
//   - reverse charge / discount / paid / balance → semantic colors. The
//     meaning of a tax document must not depend on a branding choice.
function themeColors(theme) {
  const t = parseTheme(theme);
  const accent = t.accent;
  const onAccent = pickTextOn(accent);
  const solid = contrast(accent, onAccent) >= 4.5;

  // Title / labels / chips sit on white paper. 3:1 is the WCAG floor for
  // large text and the only ratio we can guarantee for an arbitrary hue.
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
    band,          // table header row background
    bandText,      // table header row text
    title: onPaper,                  // TAX INVOICE / PURCHASE BILL heading
    rule: accent,                   // top rule under the masthead
    chipBg: solid ? accent : '#222222',
    chipText: solid ? onAccent : '#ffffff',
    grandRule: accent,              // grand-total divider
    label: onPaper,                 // small uppercase section labels
    tint: mixWhite(accent, 0.9),    // very light accent wash
    warn: '#d32f2f', // semantic — never themed
    ok: '#047857',   // semantic — never themed
  };
}

function serializeTheme(theme) {
  return JSON.stringify(parseTheme(theme));
}

module.exports = {
  SECTION_DEFS,
  LOCKED_VISIBLE,
  HEADER_STYLES,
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
};
