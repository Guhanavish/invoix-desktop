// Parity check: the desktop canonical module and the web ESM mirror must
// produce identical tokens for identical themes. Run: node parity-check.cjs
const fs = require('fs');
const path = require('path');
const d = require('../src/main/services/bill-theme');

const webPath = 'G:/Business - Integrated/src/lib/billThemeTokens.js';
let src = fs.readFileSync(webPath, 'utf8');
src = src.replace(/export\s+(const|function)/g, '$1');
const mod = {};
new Function('module', 'exports', src + '\nmodule.exports = { themeColors, parseTheme };')(mod, mod);
const web = mod.exports;

const cases = [];
for (const s of ['light', 'dark', 'accent']) {
  for (const a of ['#b45309', '#047857', '#fbbf24', '#334155', '#ffffff', '#000000', '#b42318', '#0f766e']) {
    cases.push({ version: 1, accent: a, headerStyle: s, sections: [] });
  }
}
let bad = 0;
for (const t of cases) {
  const x = JSON.stringify(d.themeColors(t));
  const y = JSON.stringify(web.themeColors(t));
  if (x !== y) { bad++; console.log('MISMATCH', JSON.stringify(t), '\n  desktop:', x, '\n  web    :', y); }
}
console.log(`cases: ${cases.length}  mismatches: ${bad}`);
console.log(bad === 0 ? 'PARITY OK — desktop and web derive identical tokens' : 'PARITY BROKEN');

// Section handling must match too (web previously honoured only 5 of 11).
const raw = JSON.stringify({
  version: 1, accent: '#047857', headerStyle: 'accent',
  sections: [{ id: 'notes', visible: false }, { id: 'shipping', visible: false }, { id: 'bogus', visible: false }],
});
const dt = d.parseTheme(raw), wt = web.parseTheme(raw);
console.log('desktop sections:', dt.sections.map((s) => s.id + ':' + s.visible).join(','));
console.log('web     sections:', wt.sections.map((s) => s.id + ':' + s.visible).join(','));
console.log(JSON.stringify(dt.sections) === JSON.stringify(wt.sections) ? 'SECTION PARITY OK' : 'SECTION PARITY BROKEN');