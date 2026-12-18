// Parity check: the desktop canonical module and the web ESM mirror must
// produce identical tokens for identical themes. Run: npm run check:theme
// Path resolution (first match wins):
//   INVOIX_BILL_THEME_TOKENS env override (file or directory containing src/lib/billThemeTokens.js)
//   monorepo sibling web/  (../../web/src/lib/billThemeTokens.js)
//   legacy sibling junction G:/Business - Integrated/ (../../../Business - Integrated/...)
const fs = require('fs');
const path = require('path');
const d = require('../src/main/services/bill-theme');

const override = process.env.INVOIX_BILL_THEME_TOKENS;
const rel = path.join('src', 'lib', 'billThemeTokens.js');
const candidates = override
  ? [path.resolve(override).endsWith(rel) ? path.resolve(override) : path.resolve(override, rel)]
  : [
      path.resolve(__dirname, '..', '..', 'web', rel),
      path.resolve(__dirname, '..', '..', '..', 'Business - Integrated', rel),
      path.resolve('G:/Business - Integrated', rel),
    ];
const webPath = candidates.find((p) => fs.existsSync(p));
if (!webPath) {
  console.error('PARITY BROKEN — web bill theme token module not found. Checked:');
  for (const p of candidates) console.error('  ' + p);
  console.error('Set INVOIX_BILL_THEME_TOKENS to the path of billThemeTokens.js.');
  process.exit(1);
}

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
if (bad !== 0) process.exitCode = 1;

// Section handling must match too (web previously honoured only 5 of 11).
const raw = JSON.stringify({
  version: 1, accent: '#047857', headerStyle: 'accent',
  sections: [{ id: 'notes', visible: false }, { id: 'shipping', visible: false }, { id: 'bogus', visible: false }],
});
const dt = d.parseTheme(raw), wt = web.parseTheme(raw);
console.log('desktop sections:', dt.sections.map((s) => s.id + ':' + s.visible).join(','));
console.log('web     sections:', wt.sections.map((s) => s.id + ':' + s.visible).join(','));
const sectionsOk = JSON.stringify(dt.sections) === JSON.stringify(wt.sections);
console.log(sectionsOk ? 'SECTION PARITY OK' : 'SECTION PARITY BROKEN');
if (!sectionsOk) process.exitCode = 1;
