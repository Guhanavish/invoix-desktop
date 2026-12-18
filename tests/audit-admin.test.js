'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RENDERER = path.join(__dirname, '..', 'src', 'renderer', 'src');

function read(relPath) {
  return fs.readFileSync(path.join(RENDERER, relPath), 'utf8');
}

function assertIncludes(source, needle, label) {
  assert.ok(source.includes(needle), `${label}: expected to find ${JSON.stringify(needle)}`);
}

function assertNotMatches(source, regex, label) {
  assert.ok(!regex.test(source), `${label}: unexpected match for ${regex}`);
}

test('update UI state', async (t) => {
  const { deriveUpdateUiState } = await import('../src/renderer/src/lib/updateState.js');

  await t.test('Install stays available from the downloaded artifact after a re-check', () => {
    const ui = deriveUpdateUiState({
      current: '2.1.5',
      latest: '2.2.0',
      downloadedVersion: '2.2.0',
      ready: true,
      eligibility: { eligible: true, available: false, readyToApply: false, reason: 'up-to-date' },
    });
    assert.equal(ui.showInstall, true);
    assert.equal(ui.downloadedVersion, '2.2.0');
    assert.match(ui.badge.label, /ready to install/);
  });

  await t.test('No Install button without a downloaded version', () => {
    const ui = deriveUpdateUiState({
      current: '2.1.5',
      latest: '2.2.0',
      eligibility: { eligible: true, available: true, downloadEligible: true, candidate: '2.2.0' },
    });
    assert.equal(ui.showInstall, false);
    assert.equal(ui.showDownload, true);
  });

  await t.test('A failed last check is reported as could-not-check', () => {
    const ui = deriveUpdateUiState({ current: '2.1.5', lastError: 'offline' });
    assert.equal(ui.reason, 'could-not-check');
    assert.equal(ui.badge.cls, 'badge-unpaid');
  });
});

test('Proposal review safety (P1-1, P2-18, P2-19)', async (t) => {
  const source = read(path.join('components', 'ProposalReviewModal.jsx'));

  await t.test('uses a real modal size class', () => {
    assertIncludes(source, 'size="modal-lg"', 'proposal modal size');
    assertNotMatches(source, /size="large"/, 'proposal modal size');
  });

  await t.test('uses only design tokens that exist in app.css', () => {
    assertNotMatches(source, /var\(--(text-primary|text-secondary|text-muted|border|border-soft|bg-main|bg-card)\)/, 'undefined tokens');
    assertIncludes(source, 'var(--paper)', 'paper token');
    assertIncludes(source, 'var(--ink)', 'ink token');
    assertIncludes(source, 'var(--stone)', 'stone token');
    assertIncludes(source, 'var(--line)', 'line token');
  });

  await t.test('stale proposals require an explicit overwrite confirmation', () => {
    assertIncludes(source, 'Overwrite local changes?', 'stale confirm title');
    assertIncludes(source, 'overwrites changes made on this PC since', 'stale confirm wording');
    assertIncludes(source, 'Back up this PC first', 'backup offer');
    assertIncludes(source, 'Overwrite &amp; apply', 'final overwrite action');
    assertIncludes(source, 'btn-danger', 'destructive styling');
    assertIncludes(source, 'Accept & overwrite', 'stale accept label');
  });

  await t.test('diffs are rendered as labelled fields, not JSON blobs', () => {
    assertNotMatches(source, /JSON\.stringify\(row\)/, 'raw row JSON');
    assertIncludes(source, 'FIELD_LABELS', 'field labels');
    assertIncludes(source, 'changedFields', 'changed fields summary');
  });
});

test('Settings page (P1-3, P2-8/9/10/11/14/23/29/33/34)', async (t) => {
  const source = read(path.join('pages', 'Settings.jsx'));

  await t.test('Save validates the returned company and never clears it', () => {
    const saveBlock = source.slice(source.indexOf('const handleSave'), source.indexOf('const discardChanges'));
    assertIncludes(saveBlock, 'if (!result || typeof result !== \'object\' || !result.id)', 'save validation');
    const guardAt = saveBlock.indexOf('if (!result || typeof result !== \'object\' || !result.id)');
    const setAt = saveBlock.indexOf('setCompany(result)');
    assert.ok(guardAt >= 0 && setAt > guardAt, 'setCompany must run after validation');
    assertIncludes(saveBlock, 'setSaving(false)', 'busy reset');
    assertIncludes(saveBlock, 'catch (err)', 'error branch');
  });

  await t.test('company switching respects unsaved edits', () => {
    assertIncludes(source, 'Discard unsaved changes?', 'dirty switch confirm');
    assertIncludes(source, 'const isDirty', 'dirty tracking');
    assertIncludes(source, 'Unsaved changes', 'sticky save bar');
    assertIncludes(source, 'notifyCompanyChanged', 'company change event');
  });

  await t.test('active company is persisted on Save, not on every switch', () => {
    const switchBlock = source.slice(source.indexOf('const requestCompanySwitch'), source.indexOf('const handleAddCompany'));
    assert.ok(!switchBlock.includes('localStorage.setItem'), 'switching must not persist activeCompanyId');
    assertIncludes(source, 'localStorage.setItem(\'activeCompanyId\', String(result.id))', 'save persists active company');
  });

  await t.test('rejecting a web draft asks for confirmation', () => {
    assertIncludes(source, 'Delete this web draft?', 'reject confirm');
    assertIncludes(source, 'setPendingRejectId(p.id)', 'reject request');
  });

  await t.test('single-company restore surfaces failures', () => {
    assertIncludes(source, 'result?.error || \'Restore failed\'', 'restore error');
    assertIncludes(source, 'singleRestoreBusy', 'restore busy state');
  });

  await t.test('logo preview builds a valid Windows file URL', () => {
    assertIncludes(source, 'toFileUrl(form.logo_path)', 'logo url helper');
    assertNotMatches(source, /file:\/\/\$\{form\.logo_path\}/, 'old file url');
    assertIncludes(source, 'return encodeURI(`file://${normalized}`);', 'file url implementation');
  });

  await t.test('theme toggle uses aria-pressed', () => {
    assertIncludes(source, 'aria-pressed={!darkMode}', 'light toggle');
    assertIncludes(source, 'aria-pressed={darkMode}', 'dark toggle');
    assertNotMatches(source, /aria-selected=/, 'no aria-selected on buttons');
  });

  await t.test('summary rail marks unsaved values', () => {
    assertIncludes(source, 'unsavedBadge', 'unsaved marker');
    assertIncludes(source, 'badge badge-warn', 'unsaved badge class');
  });
});

test('Bill theme editor (P2-23, P2-24, P3-29, P3-30)', async (t) => {
  const source = read(path.join('components', 'BillThemeEditor.jsx'));

  await t.test('per-voucher-type drafts are separate from the company default', () => {
    assertIncludes(source, 'perTypeTheme', 'per type state');
    assertIncludes(source, 'activeTheme', 'active draft');
    assertNotMatches(source, /if \(typeId === '0'\) \{\s*onChange\(meta\.defaults\)/, 'switching to default discards edits');
    assertIncludes(source, 'setPerTypeTheme(normalizeTheme(res?.theme || theme, meta))', 'normalizes loaded template');
  });

  await t.test('malformed templates are normalized before use', () => {
    assertIncludes(source, 'export function normalizeTheme', 'normalizer export');
    assertIncludes(source, 'if (!obj || typeof obj !== \'object\') return fallback;', 'invalid JSON fallback');
    assertIncludes(source, 'Array.isArray(theme.sections) ? theme.sections : []', 'missing sections default');
    assertIncludes(source, '(current.accent || \'\').toLowerCase()', 'missing accent guard');
  });

  await t.test('segmented controls use aria-pressed', () => {
    assertIncludes(source, 'aria-pressed={current.headerStyle === h}', 'header band');
    assertNotMatches(source, /aria-selected=/, 'no aria-selected');
  });

  await t.test('secondary text uses a readable token', () => {
    assertNotMatches(source, /var\(--stone-faint\)/, 'stone-faint removed');
  });
});

test('Approvals (P2-6, P2-7)', async (t) => {
  const source = read(path.join('pages', 'Approvals.jsx'));

  await t.test('only explicit approval counts as approved', () => {
    assertIncludes(source, "res.status === 'approved' || res.success === true", 'explicit approval check');
    assertNotMatches(source, /showToast\('Approved'\)/, 'blind approved toast');
    assertIncludes(source, "res.error || res.message", 'real error shown');
  });

  await t.test('load failures are not hidden as an empty list', () => {
    assertNotMatches(source, /setApprovals\(\[\]\);/, 'no fake empty list on failure');
    assertIncludes(source, 'setLoadError', 'error state');
    assertIncludes(source, 'Retry', 'retry action');
    assertIncludes(source, 'Hosted profile approvals are retired', 'retired notice');
  });
});

test('Platform & integrations (P2-4, P2-5, P3-25/26/27/28)', async (t) => {
  const source = read(path.join('pages', 'Platform.jsx'));

  await t.test('messaging uses real invoice data and never fabricates values', () => {
    assertNotMatches(source, /sim_\$\{Date\.now\(\)\}/, 'fake payment URL');
    assertNotMatches(source, /due_date: '2026-11-01'/, 'fake due date');
    assertIncludes(source, 'Simulate dispatch', 'honest action label');
    assertIncludes(source, 'MESSAGE_TEMPLATE_TEXT', 'template preview');
    assertIncludes(source, 'platform-invoice', 'invoice picker');
  });

  await t.test('payment preview does not fake a settlement', () => {
    assertNotMatches(source, /Payment simulation successful/, 'fake settlement toast');
    assertNotMatches(source, /Pay ₹\{Number\(previewLink\.amount\)\.toFixed\(2\)\} Now/, 'fake pay button');
    assertIncludes(source, 'No payment is processed here', 'preview notice');
  });

  await t.test('roles matrix is rendered from the live permission data', () => {
    assertIncludes(source, 'roleMatrix?.matrix', 'matrix source');
    assertIncludes(source, 'Permission matrix unavailable', 'missing matrix state');
    assertNotMatches(source, /checkRole = \(role\) =>/, 'hardcoded matrix');
  });

  await t.test('clipboard result is verified', () => {
    assertIncludes(source, 'await navigator.clipboard.writeText(txt)', 'awaited clipboard');
    assertIncludes(source, 'Could not copy', 'copy failure');
  });

  await t.test('quiet hours disable the action', () => {
    assertIncludes(source, 'Disabled during quiet hours', 'quiet hours explanation');
    assertIncludes(source, 'disabled={isQuiet}', 'dispatch disabled');
  });

  await t.test('webhook rows report real state and unknown HTTP status', () => {
    assertIncludes(source, 'hook.events_json', 'real events field');
    assertIncludes(source, 'hook.is_active !== 0', 'real enabled state');
    assertIncludes(source, 'delivery.status_code ?? \'—\'', 'unknown status');
    assertNotMatches(source, /delivery\.status_code \|\| 200/, 'fabricated 200');
    assertNotMatches(source, /badge-success">Active/, 'fake Active badge');
  });
});

test('Backup centre (P2-14, P2-15, P2-16, P2-17, P3-35)', async (t) => {
  const source = read(path.join('pages', 'BackupCentre.jsx'));

  await t.test('single-company restore failure is reported', () => {
    assertIncludes(source, 'res?.error || \'Single-company restore failed\'', 'restore error');
    assertIncludes(source, 'singleRestoreBusy', 'busy state');
    assertIncludes(source, 'singleExportBusy', 'export busy state');
  });

  await t.test('paused/locked/conflict states are surfaced', () => {
    assertIncludes(source, 'driveStatus?.vaultLocked', 'vault locked');
    assertIncludes(source, 'driveStatus?.keyConflict', 'key conflict');
    assertIncludes(source, 'driveStatus?.paused', 'paused');
    assertIncludes(source, 'needsAttention', 'attention flag');
    assertIncludes(source, 'Fix in Settings', 'remediation link');
    assertIncludes(source, 'disabled={backupBusy || needsAttention}', 'backup blocked');
  });

  await t.test('local safety copies can be restored', () => {
    assertIncludes(source, 'Restore this safety copy?', 'restore confirm');
    assertIncludes(source, 'setSafetyTarget(copy)', 'restore target');
    assertIncludes(source, 'restoreBackup?.(safetyTarget.file)', 'restore call');
  });

  await t.test('backup shows elapsed time and can be cancelled', () => {
    assertIncludes(source, 'backupElapsed', 'elapsed time');
    // Backups are now genuinely cancellable, so the old "continues in the
    // background" note was removed; assert the real cancel wiring instead.
    assertIncludes(source, 'driveCancelBackup', 'cancel action');
  });

  await t.test('uses defined tokens and classes', () => {
    assertNotMatches(source, /var\(--warning\)/, 'undefined warning token');
    assertIncludes(source, 'var(--warn-ink)', 'warn token');
    assertNotMatches(source, /className="table"/, 'undefined table class');
    assertIncludes(source, 'className="tbl"', 'real table class');
  });
});

test('Drive restore & backup cards (P1-2, P2-12, P2-13, P2-20)', async (t) => {
  const restore = read(path.join('components', 'DriveRestoreDialog.jsx'));
  const card = read(path.join('components', 'DriveBackupCard.jsx'));

  await t.test('locked vault asks for the Recovery Key instead of showing an empty state', () => {
    assertIncludes(restore, 'vaultLocked', 'locked state');
    assertIncludes(restore, 'driveUnlockVault', 'unlock call');
    assertIncludes(restore, 'INVR-... or INVX-...', 'key placeholder');
    assertIncludes(restore, '!vaultLocked && snapshots && snapshots.length === 0', 'empty state gated by unlock');
  });

  await t.test('restore shows steps and an explicit restart/close ending', () => {
    assertIncludes(restore, 'RESTORE_STEPS', 'step list');
    assertIncludes(restore, 'Restart now', 'restart action');
    assertIncludes(restore, 'elapsed', 'elapsed time');
    assertNotMatches(restore, /Restarting…/, 'no indefinite restarting spinner');
  });

  await t.test('Drive connect can be cancelled and times out', () => {
    assertIncludes(card, 'cancelConnect', 'cancel handler');
    assertIncludes(card, 'timed out', 'timeout message');
    assertIncludes(card, 'Cancel sign-in', 'cancel label');
    assertIncludes(card, 'connectSeq', 'stale result guard');
  });

  await t.test('Recovery Key modal requires confirmation and QR auto-hides', () => {
    assertIncludes(card, 'recoveryConfirmed', 'saved confirmation');
    assertIncludes(card, 'I have saved this Recovery Key', 'confirm action');
    assertIncludes(card, 'closeQr', 'qr close handler');
    assertIncludes(card, 'setQrKey(\'\')', 'qr key cleared');
    assertIncludes(card, 'hides automatically', 'auto hide note');
  });

  await t.test('backup shows elapsed time and a background explanation', () => {
    assertIncludes(card, 'backupElapsed', 'elapsed time');
    assertIncludes(card, 'continues in the background', 'background note');
  });
});

test('Error boundary (P2-22)', () => {
  const source = read(path.join('components', 'ErrorBoundary.jsx'));
  assertIncludes(source, 'Reload app', 'reload action');
  assertIncludes(source, 'Copy details', 'copy action');
  assertIncludes(source, 'Show details', 'details toggle');
  assertIncludes(source, 'resetKey', 'remount reset');
  assertIncludes(source, 'handleReset', 'reset handler');
});

test('Dashboard setup & refresh (P3-31)', () => {
  const source = read(path.join('pages', 'Dashboard.jsx'));
  assertIncludes(source, 'Finish setting up', 'setup checklist');
  assertIncludes(source, 'dashboardSetupDismissed', 'dismissal stored');
  assertIncludes(source, 'invoix:company-changed', 'explicit company event');
  assertNotMatches(source, /setInterval\(\(\) => \{\s*const storedId = localStorage\.getItem/, 'localStorage polling');
});

test('Company switcher (P3-21, P3-32)', () => {
  const source = read(path.join('pages', 'CompanySwitcher.jsx'));
  assertIncludes(source, 'Reconnect Drive', 'reconnect action');
  assertIncludes(source, 'driveConnect', 'drive connect call');
  assertIncludes(source, 'Rename', 'rename action');
  assertIncludes(source, 'Delete', 'delete action');
  assertIncludes(source, 'Delete this company?', 'delete confirm');
  assertIncludes(source, 'New company name', 'named creation input');
  assertNotMatches(source, /name: 'New Company'/, 'unnamed company creation');
});
