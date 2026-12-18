'use strict';

/**
 * Shell/primitive wiring regressions.
 *
 * These are source-contract assertions, deliberately: the desktop test
 * harness is plain node:test without a DOM, so renderer behaviour is checked
 * by asserting the exact wiring that fixed each user-facing bug. Anything
 * that can be unit-tested as pure logic lives in the invoix-core suites.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RENDERER = path.join(__dirname, '..', 'src', 'renderer');
const read = (rel) => fs.readFileSync(path.join(RENDERER, rel), 'utf8');

test('Shell and shared primitives keep the audited guarantees', async (t) => {
  await t.test('Modal supports a close veto and opt-out of backdrop/Escape', () => {
    const src = read('src/components/Modal.jsx');
    assert.match(src, /beforeClose/);
    assert.match(src, /closeOnBackdrop/);
    assert.match(src, /closeOnEscape/);
    assert.match(src, /requestClose\('backdrop'\)/);
    assert.match(src, /requestClose\('escape'\)/);
  });

  await t.test('ConfirmDialog accepts the legacy prop aliases pages used', () => {
    const src = read('src/components/ConfirmDialog.jsx');
    assert.match(src, /description/);
    assert.match(src, /confirmText/);
  });

  await t.test('Toast distinguishes error, warning and info', () => {
    const src = read('src/components/Toast.jsx');
    assert.match(src, /warning/);
    assert.match(src, /info/);
    assert.match(src, /toast-\$\{kind\}/);
  });

  await t.test('Field associates its label with the control', () => {
    const src = read('src/components/ui.jsx');
    assert.match(src, /useId/);
    assert.match(src, /htmlFor=\{id\}/);
  });

  await t.test('Theme is applied before paint and follows the OS by default', () => {
    assert.match(read('src/contexts/ThemeContext.jsx'), /useLayoutEffect/);
    assert.match(read('src/contexts/ThemeContext.jsx'), /prefers-color-scheme/);
    const html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
    assert.match(html, /data-theme/);
    assert.match(html, /prefers-color-scheme/);
  });

  await t.test('No fake read-only bypass: a failed startup only offers real recovery', () => {
    const app = read('src/App.jsx');
    const startup = read('src/components/StartupErrorScreen.jsx');
    assert.doesNotMatch(app, /bypassError/);
    assert.doesNotMatch(startup, /onDismissReadOnly/);
    assert.match(startup, /Restore Selected Backup/);
    assert.match(startup, /Retry Startup/);
    assert.match(startup, /ConfirmDialog/);
  });

  await t.test('Recovered writes are per-company and discarded only after confirmation', () => {
    const app = read('src/App.jsx');
    assert.match(app, /listPendingWrites\(companyId\)/);
    assert.match(app, /activeCompanyId/);
    assert.match(app, /confirmDiscardWrites/);
    assert.match(app, /Discard recovered entries\?/);
  });

  await t.test('Command palette covers every routed destination and all result groups', () => {
    const palette = read('src/components/CommandPalette.jsx');
    assert.match(palette, /import \{ NAV_SECTIONS \} from '\.\/Sidebar'/);
    assert.match(palette, /NAV_SECTIONS\.flatMap/);
    assert.match(palette, /globalResults\.reports/);
    assert.match(palette, /requestId/); // stale-response guard
    assert.match(palette, /aria-activedescendant/);
    assert.match(palette, /Searching…/);
    assert.match(palette, /Search failed/);
    const sidebar = read('src/components/Sidebar.jsx');
    assert.match(sidebar, /export const NAV_SECTIONS/);
  });

  await t.test('Unknown routes explain themselves instead of silently redirecting', () => {
    const app = read('src/App.jsx');
    assert.match(app, /function NotFound/);
    assert.match(app, /<NotFound \/>/);
  });

  await t.test('Proposal badge is refreshed on close, not only on accept', () => {
    const header = read('src/components/Header.jsx');
    assert.match(header, /loadProposals/);
    const closeBlock = header.slice(header.indexOf('onClose={() => {'), header.indexOf('onApplied='));
    assert.match(closeBlock, /loadProposals\(\)/);
  });
});
