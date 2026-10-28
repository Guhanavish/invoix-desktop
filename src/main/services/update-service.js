// In-place auto-update for the Invoix desktop app (portable + NSIS per-user install).
// Flow: check /api/version/check → download versioned ZIP → stage → apply .bat
// after quit (robocopy staged dir over app dir, restart exe). No manual re-download.

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { app } = require('electron');
const core = require('../../../packages/invoix-core/src');
const { createLogger } = require('../lib/logger');

const logger = createLogger('update');

const PRODUCTION_BASE = 'https://invoixweb.vercel.app';
const CHECK_TIMEOUT_MS = 30000;
const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

let mainWindowRef = null;
let autoTimer = null;
let downloadInProgress = false;

function setMainWindow(win) {
  mainWindowRef = win;
}

function emit(event, payload) {
  try {
    if (mainWindowRef && !mainWindowRef.isDestroyed()) {
      mainWindowRef.webContents.send('update:event', { event, ...(payload || {}) });
    }
  } catch (e) {}
}

function getStatePath() {
  return path.join(app.getPath('userData'), 'update-state.json');
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(getStatePath(), 'utf8'));
  } catch (e) {
    return {
      currentVersion: currentVersion(),
      latestVersion: null,
      notes: '',
      mandatory: false,
      downloadedVersion: null,
      stagedPath: null,
      lastCheck: null,
      lastError: null,
      dismissedVersion: null,
    };
  }
}

function saveState(s) {
  try {
    fs.writeFileSync(getStatePath(), JSON.stringify(s, null, 2));
  } catch (e) {}
}

function currentVersion() {
  try {
    return String(app.getVersion() || require('../../../package.json').version || '1.0.0').replace(/^v/i, '');
  } catch (e) {
    return '1.0.0';
  }
}

function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function isLocalhostUrl(base) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(String(base || '').trim());
}

// Ordered list of bases to try: configured portal first (unless it is the
// untouched localhost default), then the production portal as fallback.
function candidateBases() {
  const bases = [];
  try {
    const sync = require('./sync-service');
    const c = sync.loadConfig();
    const base = String(c.serverUrl || '').trim().replace(/\/+$/, '');
    if (base && !isLocalhostUrl(base) && !bases.includes(base)) bases.push(base);
  } catch (e) {}
  if (!bases.includes(PRODUCTION_BASE)) bases.push(PRODUCTION_BASE);
  return bases;
}

function resolveUrl(base, maybeRelative) {
  if (!maybeRelative) return null;
  if (/^https?:\/\//i.test(maybeRelative)) return maybeRelative;
  return base.replace(/\/+$/, '') + '/' + String(maybeRelative).replace(/^\/+/, '');
}

function friendlyFetchError(e, url) {
  const msg = (e && e.message) || String(e);
  if (e && (e.name === 'AbortError' || /aborted/i.test(msg))) {
    return new Error('Update check timed out. Check your internet connection and try again.');
  }
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|network/i.test(msg)) {
    let host = '';
    try { host = new URL(url).host; } catch (err) {}
    return new Error(`Could not reach the update server${host ? ` (${host})` : ''}. Check your internet connection.`);
  }
  return e instanceof Error ? e : new Error(msg);
}

async function fetchJson(url, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs || CHECK_TIMEOUT_MS);
  try {
    let res;
    try {
      res = await fetch(url, { signal: ctrl.signal });
    } catch (e) {
      throw friendlyFetchError(e, url);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Update check failed (HTTP ${res.status})`);
    return data;
  } finally {
    clearTimeout(t);
  }
}

// Tries each candidate base in order; returns { data, base } from the first
// that answers, or throws a friendly error mentioning what was tried.
async function fetchCheck(cur) {
  const bases = candidateBases();
  const tried = [];
  let lastErr = null;
  for (const base of bases) {
    try {
      const data = await fetchJson(`${base}/api/version/check?current=${encodeURIComponent(cur)}`);
      return { data, base };
    } catch (e) {
      tried.push(base);
      lastErr = e;
    }
  }
  const err = lastErr || new Error('Update check failed.');
  err.triedBases = tried;
  throw err;
}

async function checkForUpdates() {
  const state = loadState();
  const cur = currentVersion();
  state.currentVersion = cur;
  try {
    const { data } = await fetchCheck(cur);
    state.latestVersion = data.latest || cur;
    state.notes = data.notes || '';
    state.mandatory = !!data.mandatory;
    state.lastCheck = new Date().toISOString();
    state.lastError = null;
    state.checkFiles = data.files || null;
    saveState(state);
    const available = !!data.updateAvailable && state.dismissedVersion !== data.latest;
    emit('update:checked', { available, latest: data.latest, current: cur, mandatory: state.mandatory, notes: state.notes });
    return { available, latest: data.latest, current: cur, mandatory: state.mandatory, notes: state.notes, files: data.files || null };
  } catch (e) {
    state.lastCheck = new Date().toISOString();
    state.lastError = e.message || String(e);
    saveState(state);
    emit('update:error', { error: state.lastError });
    return { available: false, error: state.lastError, current: cur, latest: state.latestVersion };
  }
}

function getAppDir() {
  // Portable (electron-packager): <appDir>/Invoix.exe + resources/app/
  // NSIS per-user: %LocalAppData%/Programs/Invoix/Invoix.exe + resources/app.asar
  return path.dirname(app.getPath('exe'));
}

function getExeName() {
  return path.basename(app.getPath('exe'));
}

function tempPaths(version) {
  const tmp = path.join(os.tmpdir(), `invoix-update-${version}`);
  return {
    dir: tmp,
    zip: path.join(tmp, `update-v${version}.zip`),
    staged: path.join(tmp, 'staged'),
    bat: path.join(tmp, 'apply-update.bat'),
  };
}

async function downloadUpdate(onProgress) {
  if (downloadInProgress) throw new Error('A download is already in progress.');
  const state = loadState();
  const cur = currentVersion();

  // Re-resolve latest to get file URLs (tries configured portal, then production)
  let data;
  let answerBase;
  try {
    const r = await fetchCheck(cur);
    data = r.data;
    answerBase = r.base;
  } catch (e) {
    throw new Error(e.message || 'Could not reach the update server.');
  }
  if (!data.updateAvailable) {
    return { downloaded: false, message: 'Already on the latest version.' };
  }
  const version = data.latest;
  const zipUrl = resolveUrl(answerBase, data.files && data.files.zip && data.files.zip.url);
  if (!zipUrl) throw new Error('No update package (ZIP) published for v' + version);

  // Skip re-download if this exact version is already staged and intact
  const tp = tempPaths(version);
  if (state.downloadedVersion === version && state.stagedPath && fs.existsSync(state.stagedPath)) {
    const ok = verifyStaged(state.stagedPath);
    if (ok) {
      emit('update:downloaded', { version, cached: true });
      return { downloaded: true, cached: true, version, stagedPath: state.stagedPath };
    }
  }

  downloadInProgress = true;
  try {
    fs.mkdirSync(tp.staged, { recursive: true });
    emit('update:downloading', { version, received: 0, total: null });

    const res = await fetch(zipUrl);
    if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
    const expectedSha256 = (data.files && data.files.zip && data.files.zip.sha256 ? String(data.files.zip.sha256).trim().toLowerCase() : '');
    const hasher = crypto.createHash('sha256');
    const total = Number(res.headers.get('content-length')) || null;
    const reader = res.body.getReader();
    const out = fs.createWriteStream(tp.zip);
    let received = 0;
    let lastEmit = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      hasher.update(Buffer.from(value));
      await new Promise((resolve, reject) => out.write(Buffer.from(value), (e) => (e ? reject(e) : resolve())));
      const now = Date.now();
      if (now - lastEmit > 400) {
        lastEmit = now;
        emit('update:downloading', { version, received, total });
        if (typeof onProgress === 'function') {
          try { onProgress({ received, total, version }); } catch (e) {}
        }
      }
    }
    await new Promise((resolve) => out.end(resolve));
    emit('update:downloading', { version, received, total: total || received, done: true });

    // Verify signature & integrity before extraction (§Wave 0, Item 12)
    const zipBytes = fs.readFileSync(tp.zip);
    try {
      // If manifest is signed, verify signature and hash
      if (data.signature) {
        core.updateSigner.verifyUpdatePackage({
          manifest: data,
          zipBuffer: zipBytes,
          currentVersion: cur
        });
        logger.info('E_IPC', `Signed update verification PASSED for v${version}`);
      } else if (expectedSha256) {
        // Fallback: verify sha256 and semver monotonicity
        if (core.updateSigner.compareSemver(version, cur) <= 0) {
          throw new Error(`E_UPDATE_DOWNGRADE: Refusing downgrade from v${cur} to v${version}`);
        }
        if (!core.updateSigner.verifyZipSha256(zipBytes, expectedSha256)) {
          throw new Error(`E_UPDATE_SIGNATURE: SHA-256 hash mismatch for v${version}`);
        }
      }
    } catch (verErr) {
      try { fs.unlinkSync(tp.zip); } catch (e) {}
      const code = verErr.code || (verErr.message?.includes('DOWNGRADE') ? 'E_UPDATE_DOWNGRADE' : 'E_UPDATE_SIGNATURE');
      logger.fatal(code, `Update rejected: ${verErr.message}`, { version, current: cur });
      throw new Error(`${code}: ${verErr.message}`);
    }

    // Extract (prefer system tar.exe — streams, low memory; fallback adm-zip)
    emit('update:extracting', { version });
    fs.mkdirSync(tp.staged, { recursive: true });
    await extractZip(tp.zip, tp.staged);
    try { fs.unlinkSync(tp.zip); } catch (e) {}

    const check = verifyStaged(tp.staged);
    if (!check.ok) throw new Error(check.error);

    state.downloadedVersion = version;
    state.stagedPath = tp.staged;
    state.latestVersion = version;
    state.notes = data.notes || state.notes;
    saveState(state);
    emit('update:downloaded', { version, cached: false });
    return { downloaded: true, cached: false, version, stagedPath: tp.staged };
  } finally {
    downloadInProgress = false;
  }
}

function extractZip(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    execFile('tar.exe', ['-xf', zipPath, '-C', destDir], (err) => {
      if (!err) return resolve();
      // Fallback: adm-zip (bundled dep)
      try {
        const AdmZip = require('adm-zip');
        new AdmZip(zipPath).extractAllTo(destDir, true);
        resolve();
      } catch (e2) {
        reject(new Error('Extraction failed: ' + (e2.message || String(e2))));
      }
    });
  });
}

function verifyStaged(staged) {
  try {
    // Packager portable layout unzips to files directly OR nested single folder
    let root = staged;
    const entries = fs.readdirSync(staged);
    if (entries.length === 1) {
      const only = path.join(staged, entries[0]);
      try {
        if (fs.statSync(only).isDirectory() && fs.existsSync(path.join(only, 'resources'))) root = only;
      } catch (e) {}
    }
    const hasAppDir = fs.existsSync(path.join(root, 'resources', 'app'));
    const hasAsar = fs.existsSync(path.join(root, 'resources', 'app.asar'));
    if (!hasAppDir && !hasAsar) {
      return { ok: false, error: 'Update package invalid: no resources/app or app.asar found.' };
    }
    return { ok: true, root };
  } catch (e) {
    return { ok: false, error: 'Could not verify update package: ' + (e.message || String(e)) };
  }
}

function resolveStagedRoot(staged) {
  const v = verifyStaged(staged);
  return v.ok ? v.root : staged;
}

const MAX_PRE_UPDATE_BACKUPS = 5;

// Automatic safety backup before any update is applied. Company data lives in
// userData (einvoice.db + sync-config.json), which the updater never touches —
// this backup is the rollback point if anything goes wrong mid-update.
function createPreUpdateBackup(version) {
  const userData = app.getPath('userData');
  const backupsDir = path.join(userData, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  // Flush the in-memory sql.js DB to einvoice.db first so the copy is current
  try { require('./database').saveDatabase(); } catch (e) {}
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = path.join(backupsDir, `pre-update-v${version}-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  const copied = [];
  for (const f of ['einvoice.db', 'sync-config.json']) {
    try {
      const src = path.join(userData, f);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(dir, f));
        copied.push(f);
      }
    } catch (e) {}
  }
  if (!copied.includes('einvoice.db')) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    throw new Error('Automatic backup failed: company database not found. Update aborted to protect your data.');
  }
  // Prune oldest pre-update backups, keep the newest few
  try {
    const all = fs.readdirSync(backupsDir).filter((n) => n.startsWith('pre-update-')).sort();
    while (all.length > MAX_PRE_UPDATE_BACKUPS) {
      const old = all.shift();
      fs.rmSync(path.join(backupsDir, old), { recursive: true, force: true });
    }
  } catch (e) {}
  return { dir, copied, at: new Date().toISOString(), version };
}

async function applyUpdate() {
  const state = loadState();
  if (!state.downloadedVersion || !state.stagedPath || !fs.existsSync(state.stagedPath)) {
    throw new Error('No downloaded update ready. Download first.');
  }
  // 1) Safety first: automatic backup of company data. Abort if it fails.
  emit('update:backing-up', { version: state.downloadedVersion });
  let backup;
  try {
    backup = createPreUpdateBackup(state.downloadedVersion);
  } catch (e) {
    state.lastError = e.message || String(e);
    saveState(state);
    emit('update:error', { error: state.lastError });
    throw e;
  }
  state.lastBackup = backup;
  saveState(state);
  emit('update:backed-up', backup);
  // 2) Then switch to the staged app files
  const stagedRoot = resolveStagedRoot(state.stagedPath);
  const appDir = getAppDir();
  const exeName = getExeName();
  const tp = tempPaths(state.downloadedVersion);
  const batPath = tp.bat;

  const bat = [
    '@echo off',
    'setlocal',
    `set "APPDIR=${appDir}"`,
    `set "STAGED=${stagedRoot}"`,
    `set "EXE=${exeName}"`,
    `set "MYPID=${process.pid}"`,
    ':waitloop',
    'tasklist /FI "PID eq %MYPID%" 2>nul | find "%MYPID%" >nul',
    'if not errorlevel 1 (timeout /t 1 /nobreak >nul & goto waitloop)',
    'timeout /t 1 /nobreak >nul',
    `robocopy "%STAGED%" "%APPDIR%" /E /NFL /NDL /NJH /NJS /R:5 /W:2`,
    'if exist "%APPDIR%\\%EXE%" start "" "%APPDIR%\\%EXE%"',
    `rmdir /S /Q "${path.dirname(state.stagedPath)}"`,
    'del "%~f0"',
  ].join('\r\n');
  fs.writeFileSync(batPath, bat, 'utf8');

  emit('update:applying', { version: state.downloadedVersion });
  // Launch detached so it survives app quit, then quit
  try {
    spawn('cmd.exe', ['/c', batPath], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch (e) {
    throw new Error('Could not launch updater: ' + (e.message || String(e)));
  }
  state.lastError = null;
  saveState(state);
  setTimeout(() => {
    try { app.quit(); } catch (e) {}
  }, 800);
  return { applying: true, version: state.downloadedVersion };
}

function dismissVersion(version) {
  const state = loadState();
  state.dismissedVersion = version;
  saveState(state);
  return status();
}

function status() {
  const state = loadState();
  state.currentVersion = currentVersion();
  const stagedOk = !!(state.stagedPath && fs.existsSync(state.stagedPath));
  return {
    current: state.currentVersion,
    latest: state.latestVersion,
    notes: state.notes || '',
    mandatory: !!state.mandatory,
    downloadedVersion: stagedOk ? state.downloadedVersion : null,
    ready: stagedOk,
    lastCheck: state.lastCheck,
    lastError: state.lastError,
    dismissedVersion: state.dismissedVersion || null,
    lastBackup: state.lastBackup || null,
  };
}

function startAutoCheck() {
  if (autoTimer) clearInterval(autoTimer);
  // First check shortly after startup (non-blocking, silent on failure)
  const t = setTimeout(() => { checkForUpdates().catch(() => {}); }, 25000);
  if (t?.unref) t.unref();
  autoTimer = setInterval(() => { checkForUpdates().catch(() => {}); }, AUTO_CHECK_INTERVAL_MS);
  if (autoTimer?.unref) autoTimer.unref();
}

module.exports = {
  setMainWindow,
  checkForUpdates,
  downloadUpdate,
  applyUpdate,
  dismissVersion,
  status,
  startAutoCheck,
  currentVersion,
  compareSemver,
  createPreUpdateBackup,
};
