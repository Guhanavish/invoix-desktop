// In-place auto-update for the Invoix desktop app (portable + NSIS per-user + MSI handoff).
// Uses strict SemVer 2.0.0 eligibility, Ed25519 signature + SHA-256 + embedded package version verification,
// and safe temp-directory cleanup under an explicit app-owned temp prefix.

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const core = require('../../../packages/invoix-core/src');
const { createLogger } = require('../lib/logger');

const defaultLogger = createLogger('update');

const PRODUCTION_BASE = 'https://invoixweb.vercel.app';
const CHECK_TIMEOUT_MS = 30000;
const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_PRE_UPDATE_BACKUPS = 5;

function getElectronApp(injectedApp) {
  if (injectedApp) return injectedApp;
  try {
    return require('electron').app || null;
  } catch (_) {
    return null;
  }
}

function isLocalhostUrl(base) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i.test(String(base || '').trim());
}

function resolveUrl(base, maybeRelative) {
  if (!maybeRelative) return null;
  if (/^https?:\/\//i.test(maybeRelative)) return maybeRelative;
  return String(base || '').replace(/\/+$/, '') + '/' + String(maybeRelative).replace(/^\/+/, '');
}

function friendlyFetchError(e, url) {
  const msg = (e && e.message) || String(e);
  if (e && (e.name === 'AbortError' || /aborted/i.test(msg))) {
    return new Error('Update check timed out. Check your internet connection and try again.');
  }
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|network/i.test(msg)) {
    let host = '';
    try { host = new URL(url).host; } catch (_) {}
    return new Error(`Could not reach the update server${host ? ` (${host})` : ''}. Check your internet connection.`);
  }
  return e instanceof Error ? e : new Error(msg);
}

function extractZipFile(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    const runAdmZip = () => {
      try {
        const AdmZip = require('adm-zip');
        new AdmZip(zipPath).extractAllTo(destDir, true);
        resolve();
      } catch (e2) {
        reject(new Error('Extraction failed: ' + (e2.message || String(e2))));
      }
    };
    execFile('tar.exe', ['-xf', zipPath, '-C', destDir], (err) => {
      if (!err) return resolve();
      runAdmZip();
    });
  });
}

function createUpdateService(deps = {}) {
  const app = getElectronApp(deps.app);
  const logger = deps.logger || defaultLogger;
  const signer = deps.signer || core.updateSigner;
  const fetchFn = deps.fetch || ((...args) => globalThis.fetch(...args));
  const publicKey = deps.publicKey || process.env.INVOIX_UPDATE_PUBLIC_KEY || signer.PINNED_PUBLIC_KEY;
  const tmpRoot = path.resolve(deps.tmpRoot || os.tmpdir());
  const ownedPrefix = tmpRoot + path.sep + 'invoix-update-';
  const platform = String(deps.platform || process.platform).toLowerCase();
  const arch = String(deps.arch || process.arch).toLowerCase();
  const extractZipFn = deps.extractZip || extractZipFile;

  let mainWindowRef = null;
  let autoTimer = null;
  let activeCheckPromise = null;
  let activeDownloadPromise = null;
  let applyInProgress = false;

  function setMainWindow(win) {
    mainWindowRef = win;
  }

  function emit(event, payload) {
    try {
      if (mainWindowRef && !mainWindowRef.isDestroyed()) {
        mainWindowRef.webContents.send('update:event', { event, ...(payload || {}) });
      }
    } catch (_) {}
  }

  function getUserDataDir() {
    if (deps.userDataDir) return deps.userDataDir;
    if (process.env.INVOIX_USER_DATA) return process.env.INVOIX_USER_DATA;
    return app ? app.getPath('userData') : path.join(tmpRoot, 'invoix-fallback-userdata');
  }

  function getStatePath() {
    return path.join(getUserDataDir(), 'update-state.json');
  }

  function currentVersion() {
    let raw = null;
    if (typeof deps.getVersion === 'function') {
      raw = deps.getVersion();
    } else if (deps.currentVersion) {
      raw = deps.currentVersion;
    } else if (app && typeof app.getVersion === 'function') {
      raw = app.getVersion();
    }
    if (!raw && (!app || !app.isPackaged)) {
      raw = require('../../../package.json').version;
    }
    const parsed = signer.tryParseSemver(String(raw || ''));
    return parsed.ok ? parsed.normalized : String(raw || '').replace(/^v/i, '');
  }

  function getAppDir() {
    if (deps.appDir) return deps.appDir;
    if (app && typeof app.getPath === 'function') {
      return path.dirname(app.getPath('exe'));
    }
    return process.cwd();
  }

  function getExeName() {
    if (deps.exeName) return deps.exeName;
    if (app && typeof app.getPath === 'function') {
      return path.basename(app.getPath('exe'));
    }
    return 'Invoix.exe';
  }

  function detectPackageType() {
    if (deps.packageType) return deps.packageType;
    const appDir = getAppDir();
    try {
      const entries = fs.existsSync(appDir) ? fs.readdirSync(appDir) : [];
      if (entries.some((n) => /^uninstall.*\.exe$/i.test(n))) return 'nsis';
    } catch (_) {}
    const asarExists = fs.existsSync(path.join(appDir, 'resources', 'app.asar'));
    if (asarExists) {
      const lower = appDir.toLowerCase();
      if (lower.includes('program files')) return 'msi';
      try {
        fs.accessSync(appDir, fs.constants.W_OK);
      } catch (_) {
        return 'msi';
      }
    }
    return 'portable';
  }

  function getRuntimeInfo(state) {
    const cur = currentVersion();
    const parsed = signer.tryParseSemver(cur);
    const defaultChannel = parsed.ok && parsed.isPrerelease ? parsed.channel : 'stable';
    const configuredChannel = deps.channel || state?.channel || defaultChannel;
    return {
      version: cur,
      channel: String(configuredChannel || 'stable').toLowerCase(),
      platform,
      arch,
      packageType: detectPackageType(),
      isPackaged: Boolean(deps.isPackaged ?? app?.isPackaged),
    };
  }

  function loadState() {
    try {
      const raw = JSON.parse(fs.readFileSync(getStatePath(), 'utf8'));
      return {
        currentVersion: currentVersion(),
        channel: raw.channel || null,
        latestVersion: raw.latestVersion || null,
        notes: raw.notes || '',
        mandatory: Boolean(raw.mandatory),
        downloadedVersion: raw.downloadedVersion || null,
        stagedPath: raw.stagedPath || null,
        stagedKind: raw.stagedKind || 'zip',
        stagedArtifactSha256: raw.stagedArtifactSha256 || null,
        stagedManifest: raw.stagedManifest || null,
        lastManifest: raw.lastManifest || null,
        lastFeedBase: raw.lastFeedBase || null,
        lastCheck: raw.lastCheck || null,
        lastError: raw.lastError || null,
        dismissedVersion: raw.dismissedVersion || null,
        lastBackup: raw.lastBackup || null,
      };
    } catch (_) {
      return {
        currentVersion: currentVersion(),
        channel: null,
        latestVersion: null,
        notes: '',
        mandatory: false,
        downloadedVersion: null,
        stagedPath: null,
        stagedKind: 'zip',
        stagedArtifactSha256: null,
        stagedManifest: null,
        lastManifest: null,
        lastFeedBase: null,
        lastCheck: null,
        lastError: null,
        dismissedVersion: null,
        lastBackup: null,
      };
    }
  }

  function saveState(s) {
    try {
      const statePath = getStatePath();
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      // Write-then-rename: a crash mid-write must never leave a truncated
      // update-state.json that loses the staged update or the last error.
      const tmpPath = `${statePath}.tmp`;
      const fd = fs.openSync(tmpPath, 'w');
      try {
        fs.writeSync(fd, JSON.stringify(s, null, 2));
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmpPath, statePath);
    } catch (_) {}
  }

  function isOwnedUpdatePath(targetPath) {
    if (!targetPath || typeof targetPath !== 'string') return false;
    const resolved = path.resolve(targetPath);
    return resolved.startsWith(ownedPrefix);
  }

  function safeDeleteOwnedTemp(dirPath) {
    if (!dirPath) return false;
    const resolved = path.resolve(dirPath);
    // Walk up if given staged subdir inside invoix-update-<ver>
    const rel = resolved.startsWith(tmpRoot + path.sep) ? resolved.slice(tmpRoot.length + 1) : '';
    const topFolder = rel.split(path.sep)[0];
    if (!topFolder || !topFolder.startsWith('invoix-update-')) {
      return false;
    }
    const ownedRoot = path.join(tmpRoot, topFolder);
    if (!ownedRoot.startsWith(ownedPrefix)) return false;
    try {
      fs.rmSync(ownedRoot, { recursive: true, force: true });
      return true;
    } catch (_) {
      return false;
    }
  }

  function tempPaths(version) {
    const safeVer = String(version || '').replace(/[^0-9A-Za-z._+-]/g, '_');
    const dir = path.join(tmpRoot, `invoix-update-${safeVer}`);
    return {
      dir,
      zip: path.join(dir, `update-v${safeVer}.zip`),
      staged: path.join(dir, 'staged'),
      quarantine: path.join(dir, `quarantine-${Date.now()}-${process.pid}`),
      bat: path.join(dir, 'apply-update.bat'),
    };
  }

  function verifyStaged(staged, expectedVersion) {
    try {
      if (!staged || !isOwnedUpdatePath(staged) || !fs.existsSync(staged)) {
        return { ok: false, error: 'Staged update directory is missing or outside owned temp root.' };
      }
      let root = staged;
      const entries = fs.readdirSync(staged);
      if (entries.length === 1) {
        const only = path.join(staged, entries[0]);
        try {
          if (fs.statSync(only).isDirectory() && fs.existsSync(path.join(only, 'resources'))) {
            root = only;
          }
        } catch (_) {}
      }
      const hasAppDir = fs.existsSync(path.join(root, 'resources', 'app'));
      const hasAsar = fs.existsSync(path.join(root, 'resources', 'app.asar'));
      if (!hasAppDir && !hasAsar) {
        return { ok: false, error: 'Update package invalid: no resources/app or app.asar found.' };
      }

      const embedded = signer.inspectStagedPackageVersion(root);
      if (!embedded.ok) {
        return { ok: false, error: embedded.error };
      }
      if (expectedVersion) {
        const expParsed = signer.tryParseSemver(expectedVersion);
        if (!expParsed.ok || signer.compareSemver(embedded.version, expParsed.normalized) !== 0) {
          return {
            ok: false,
            reason: 'version-mismatch',
            embeddedVersion: embedded.version,
            error: `E_UPDATE_VERSION_MISMATCH: ZIP contains v${embedded.version}, expected v${expectedVersion}`,
          };
        }
      }
      return { ok: true, root, embeddedVersion: embedded.version, packageType: embedded.packageType };
    } catch (e) {
      return { ok: false, error: 'Could not verify update package: ' + (e.message || String(e)) };
    }
  }

  function cleanupObsoleteTempDirs(curVersion, keepStagedDir) {
    try {
      if (!fs.existsSync(tmpRoot)) return;
      const keepParent = keepStagedDir && isOwnedUpdatePath(keepStagedDir)
        ? path.resolve(keepStagedDir)
        : null;
      for (const name of fs.readdirSync(tmpRoot)) {
        if (!name.startsWith('invoix-update-')) continue;
        const full = path.join(tmpRoot, name);
        const verStr = name.slice('invoix-update-'.length);
        const parsed = signer.tryParseSemver(verStr);
        const isKeep = keepParent && (keepParent === full || keepParent.startsWith(full + path.sep));
        if (isKeep) continue;
        if (!parsed.ok || signer.compareSemver(parsed.normalized, curVersion) <= 0) {
          safeDeleteOwnedTemp(full);
        }
      }
    } catch (_) {}
  }

  function reconcileState(rawState) {
    const state = rawState || loadState();
    const runtime = getRuntimeInfo(state);
    const cur = runtime.version;
    let dirty = false;

    if (state.currentVersion !== cur) {
      state.currentVersion = cur;
      dirty = true;
    }

    // Reconcile staged package
    if (state.downloadedVersion || state.stagedPath || state.stagedManifest) {
      let stagedValid = false;
      if (
        state.downloadedVersion &&
        state.stagedPath &&
        isOwnedUpdatePath(state.stagedPath) &&
        state.stagedManifest
      ) {
        const dlParsed = signer.tryParseSemver(state.downloadedVersion);
        const elig = dlParsed.ok
          ? signer.evaluateUpdateEligibility({
              currentVersion: cur,
              manifest: state.stagedManifest,
              channel: runtime.channel,
              platform: runtime.platform,
              arch: runtime.arch,
              packageType: runtime.packageType,
              requireSignature: true,
              requireUrl: false,
              publicKey,
            })
          : { eligible: false };

        if (elig.eligible && signer.compareSemver(dlParsed.normalized, cur) === 1) {
          if (state.stagedKind === 'installer') {
            stagedValid = fs.existsSync(state.stagedPath) && signer.verifyZipSha256(fs.readFileSync(state.stagedPath), state.stagedArtifactSha256 || elig.artifact?.sha256);
          } else {
            const check = verifyStaged(state.stagedPath, dlParsed.normalized);
            stagedValid = check.ok;
          }
        }
      }

      if (!stagedValid) {
        if (state.stagedPath) {
          safeDeleteOwnedTemp(state.stagedPath);
        }
        state.downloadedVersion = null;
        state.stagedPath = null;
        state.stagedManifest = null;
        dirty = true;
      }
    }

    // Reconcile lastManifest / latestVersion / mandatory against current version & channel
    let eligibility = null;
    if (state.lastManifest) {
      eligibility = signer.evaluateUpdateEligibility({
        currentVersion: cur,
        manifest: state.lastManifest,
        channel: runtime.channel,
        platform: runtime.platform,
        arch: runtime.arch,
        packageType: runtime.packageType,
        requireSignature: true,
        requireUrl: true,
        publicKey,
      });
      if (!eligibility.eligible && state.mandatory) {
        state.mandatory = false;
        dirty = true;
      }
      if (state.latestVersion && eligibility.candidate && state.latestVersion !== eligibility.candidate) {
        state.latestVersion = eligibility.candidate;
        dirty = true;
      }
    } else if (state.latestVersion) {
      const lp = signer.tryParseSemver(state.latestVersion);
      if (!lp.ok || signer.compareSemver(lp.normalized, cur) <= 0) {
        if (state.mandatory) {
          state.mandatory = false;
          dirty = true;
        }
        eligibility = {
          eligible: false,
          available: false,
          downloadEligible: false,
          reason: !lp.ok ? 'invalid-manifest' : signer.compareSemver(lp.normalized, cur) === 0 ? 'up-to-date' : 'ahead-of-release',
          message: !lp.ok ? 'Invalid version.' : signer.compareSemver(lp.normalized, cur) === 0 ? `Up to date on v${cur}.` : `Installed v${cur} is ahead of v${lp.normalized}.`,
          current: cur,
          candidate: lp.ok ? lp.normalized : state.latestVersion,
          channel: runtime.channel,
          candidateChannel: lp.ok ? lp.channel : null,
          mandatory: false,
          notes: '',
          artifact: null,
        };
      }
    }

    if (!eligibility) {
      eligibility = {
        eligible: false,
        available: false,
        downloadEligible: false,
        reason: state.lastError ? 'could-not-check' : 'up-to-date',
        message: state.lastError || 'No update check run yet.',
        current: cur,
        candidate: state.latestVersion || null,
        channel: runtime.channel,
        candidateChannel: null,
        mandatory: false,
        notes: state.notes || '',
        artifact: null,
      };
    }

    if (state.dismissedVersion) {
      const dp = signer.tryParseSemver(state.dismissedVersion);
      if (!dp.ok || signer.compareSemver(dp.normalized, cur) <= 0) {
        state.dismissedVersion = null;
        dirty = true;
      }
    }

    cleanupObsoleteTempDirs(cur, state.stagedPath);

    if (dirty) {
      saveState(state);
    }

    return { state, runtime, eligibility };
  }

  function candidateBases() {
    if (Array.isArray(deps.feedUrls) && deps.feedUrls.length > 0) {
      return [...deps.feedUrls];
    }
    if (deps.feedUrl) return [deps.feedUrl];
    const envFeed = process.env.INVOIX_UPDATE_FEED_URL || process.env.INVOIX_UPDATE_URL;
    if (envFeed) return [String(envFeed).trim().replace(/\/+$/, '')];

    const bases = [];
    try {
      const sync = require('./sync-service');
      const c = sync.loadConfig();
      const base = String(c.serverUrl || '').trim().replace(/\/+$/, '');
      if (base && !isLocalhostUrl(base) && !bases.includes(base)) bases.push(base);
    } catch (_) {}
    if (!bases.includes(PRODUCTION_BASE)) bases.push(PRODUCTION_BASE);
    return bases;
  }

  async function fetchJson(url, timeoutMs) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs || CHECK_TIMEOUT_MS);
    try {
      let res;
      try {
        res = await fetchFn(url, { signal: ctrl.signal });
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

  async function fetchCheck(cur, runtime) {
    const bases = candidateBases();
    const tried = [];
    let lastErr = null;
    for (const base of bases) {
      try {
        const cleanBase = String(base).replace(/\/+$/, '');
        const checkUrl = cleanBase.endsWith('/check') || cleanBase.endsWith('.json')
          ? `${cleanBase}${cleanBase.includes('?') ? '&' : '?'}current=${encodeURIComponent(cur)}&channel=${encodeURIComponent(runtime.channel)}&platform=${encodeURIComponent(runtime.platform)}&arch=${encodeURIComponent(runtime.arch)}`
          : `${cleanBase}/api/version/check?current=${encodeURIComponent(cur)}&channel=${encodeURIComponent(runtime.channel)}&platform=${encodeURIComponent(runtime.platform)}&arch=${encodeURIComponent(runtime.arch)}`;
        const data = await fetchJson(checkUrl);
        return { data, base: cleanBase.replace(/\/api\/version(\/check)?$/i, '') };
      } catch (e) {
        tried.push(base);
        lastErr = e;
      }
    }
    const err = lastErr || new Error('Update check failed.');
    err.triedBases = tried;
    throw err;
  }

  function buildStatusResponse({ state, runtime, eligibility }) {
    const stagedReady = Boolean(state.downloadedVersion && state.stagedPath);
    const dismissed = Boolean(
      eligibility.eligible &&
      state.dismissedVersion &&
      eligibility.candidate &&
      state.dismissedVersion === eligibility.candidate
    );
    const readyToApply = Boolean(
      stagedReady &&
      (!eligibility.candidate || signer.compareSemver(state.downloadedVersion, runtime.version) > 0)
    );
    const fullEligibility = {
      ...eligibility,
      available: Boolean(eligibility.eligible && !dismissed),
      readyToApply,
    };
    return {
      current: runtime.version,
      latest: eligibility.candidate || state.latestVersion || null,
      notes: fullEligibility.eligible ? (fullEligibility.notes || state.notes || '') : '',
      mandatory: Boolean(fullEligibility.eligible && fullEligibility.mandatory),
      downloadedVersion: readyToApply ? state.downloadedVersion : null,
      ready: readyToApply,
      channel: runtime.channel,
      platform: runtime.platform,
      arch: runtime.arch,
      packageType: runtime.packageType,
      lastCheck: state.lastCheck,
      lastError: state.lastError,
      dismissedVersion: state.dismissedVersion || null,
      lastBackup: state.lastBackup || null,
      eligibility: fullEligibility,
    };
  }

  async function checkForUpdates() {
    if (activeCheckPromise) return activeCheckPromise;
    activeCheckPromise = (async () => {
      const { state, runtime } = reconcileState();
      const cur = runtime.version;
      try {
        const { data, base } = await fetchCheck(cur, runtime);
        const normManifest = signer.normalizeManifest(data);
        const elig = signer.evaluateUpdateEligibility({
          currentVersion: cur,
          manifest: normManifest,
          channel: runtime.channel,
          platform: runtime.platform,
          arch: runtime.arch,
          packageType: runtime.packageType,
          requireSignature: true,
          requireUrl: true,
          publicKey,
        });

        state.lastCheck = new Date().toISOString();
        state.lastManifest = normManifest;
        state.lastFeedBase = base;
        state.latestVersion = elig.candidate || cur;
        state.notes = elig.eligible ? elig.notes : '';
        state.mandatory = Boolean(elig.eligible && elig.mandatory);
        state.lastError = elig.eligible || elig.reason === 'up-to-date' || elig.reason === 'ahead-of-release' || elig.reason === 'prerelease-excluded'
          ? null
          : elig.message;

        const reconciled = reconcileState(state);
        saveState(reconciled.state);

        const st = buildStatusResponse({
          state: reconciled.state,
          runtime: reconciled.runtime,
          eligibility: { ...elig, readyToApply: Boolean(reconciled.state.downloadedVersion && reconciled.state.stagedPath) },
        });
        const available = Boolean(st.eligibility.eligible && st.eligibility.available);
        emit('update:checked', {
          available,
          eligible: st.eligibility.eligible,
          reason: st.eligibility.reason,
          message: st.eligibility.message,
          eligibility: st.eligibility,
          latest: st.latest,
          current: cur,
          mandatory: st.mandatory,
          notes: st.notes,
        });
        return {
          available,
          eligible: st.eligibility.eligible,
          reason: st.eligibility.reason,
          message: st.eligibility.message,
          eligibility: st.eligibility,
          latest: st.latest,
          current: cur,
          mandatory: st.mandatory,
          notes: st.notes,
          files: st.eligibility.eligible ? (data.files || { zip: normManifest.zip, exe: normManifest.exe, msi: normManifest.msi }) : { msi: null, zip: null, exe: null },
        };
      } catch (e) {
        state.lastCheck = new Date().toISOString();
        state.lastError = e.message || String(e);
        saveState(state);
        const errElig = {
          eligible: false,
          available: false,
          downloadEligible: false,
          readyToApply: Boolean(state.downloadedVersion && state.stagedPath),
          reason: 'could-not-check',
          message: state.lastError,
          current: cur,
          candidate: state.latestVersion || null,
          channel: runtime.channel,
          candidateChannel: null,
          mandatory: false,
          notes: '',
          artifact: null,
        };
        emit('update:error', { error: state.lastError, eligibility: errElig });
        return {
          available: false,
          eligible: false,
          reason: 'could-not-check',
          message: state.lastError,
          eligibility: errElig,
          error: state.lastError,
          current: cur,
          latest: state.latestVersion,
        };
      } finally {
        activeCheckPromise = null;
      }
    })();
    return activeCheckPromise;
  }

  async function downloadUpdate(onProgress) {
    if (activeDownloadPromise) return activeDownloadPromise;
    activeDownloadPromise = (async () => {
      const { state, runtime } = reconcileState();
      const cur = runtime.version;

      const { data, base } = await fetchCheck(cur, runtime);
      const manifest = signer.normalizeManifest(data);
      const elig = signer.evaluateUpdateEligibility({
        currentVersion: cur,
        manifest,
        channel: runtime.channel,
        platform: runtime.platform,
        arch: runtime.arch,
        packageType: runtime.packageType,
        requireSignature: true,
        requireUrl: true,
        publicKey,
      });

      if (!elig.eligible) {
        state.lastManifest = manifest;
        state.latestVersion = elig.candidate || state.latestVersion;
        state.mandatory = false;
        saveState(state);
        return {
          downloaded: false,
          ineligible: true,
          reason: elig.reason,
          message: elig.message,
          eligibility: elig,
        };
      }

      const version = elig.candidate;
      const asset = elig.artifact;
      const isInstallerAsset = asset && (asset.format === 'msi' || asset.format === 'exe');
      const assetUrl = resolveUrl(base, asset && asset.url);
      if (!assetUrl) {
        throw new Error(`No update package URL published for v${version}`);
      }

      const tp = tempPaths(version);
      if (state.downloadedVersion === version && state.stagedPath && fs.existsSync(state.stagedPath)) {
        const cachedOk = isInstallerAsset
          ? (state.stagedKind === 'installer' && signer.verifyZipSha256(fs.readFileSync(state.stagedPath), asset.sha256))
          : verifyStaged(state.stagedPath, version).ok;
        if (cachedOk) {
          emit('update:downloaded', { version, cached: true, eligibility: { ...elig, readyToApply: true } });
          return { downloaded: true, cached: true, version, stagedPath: state.stagedPath, eligibility: { ...elig, readyToApply: true } };
        }
        safeDeleteOwnedTemp(state.stagedPath);
        state.downloadedVersion = null;
        state.stagedPath = null;
        state.stagedKind = 'zip';
        state.stagedArtifactSha256 = null;
        state.stagedManifest = null;
        saveState(state);
      }

      fs.mkdirSync(tp.dir, { recursive: true });
      emit('update:downloading', { version, received: 0, total: asset.size || null });

      const downloadTarget = isInstallerAsset
        ? path.join(tp.dir, path.basename(asset.name || `Invoix-${version}.${asset.format}`).replace(/[^0-9A-Za-z._ -]/g, '_'))
        : tp.zip;

      let fileBytes;
      try {
        const res = await fetchFn(assetUrl);
        if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
        const total = Number(res.headers?.get?.('content-length')) || asset.size || null;
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const out = fs.createWriteStream(downloadTarget);
          let received = 0;
          let lastEmit = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            received += value.length;
            await new Promise((resolve, reject) => out.write(Buffer.from(value), (e) => (e ? reject(e) : resolve())));
            const now = Date.now();
            if (now - lastEmit > 400) {
              lastEmit = now;
              emit('update:downloading', { version, received, total });
              if (typeof onProgress === 'function') {
                try { onProgress({ received, total, version }); } catch (_) {}
              }
            }
          }
          await new Promise((resolve) => out.end(resolve));
          emit('update:downloading', { version, received, total: total || received, done: true });
          fileBytes = fs.readFileSync(downloadTarget);
        } else {
          fileBytes = Buffer.from(await res.arrayBuffer());
          fs.writeFileSync(downloadTarget, fileBytes);
          emit('update:downloading', { version, received: fileBytes.length, total: total || fileBytes.length, done: true });
        }

        if (isInstallerAsset) {
          signer.verifyUpdatePackage({
            manifest,
            currentVersion: cur,
            publicKey,
            channel: runtime.channel,
            platform: runtime.platform,
            arch: runtime.arch,
          });
          if (!signer.verifyZipSha256(fileBytes, asset.sha256)) {
            const err = new Error('E_UPDATE_SIGNATURE: Installer SHA-256 hash does not match manifest');
            err.code = 'E_UPDATE_SIGNATURE';
            throw err;
          }
          if (asset.size && Number(asset.size) > 0 && fileBytes.length !== Number(asset.size)) {
            const err = new Error(`E_UPDATE_SIGNATURE: Installer byte length (${fileBytes.length}) does not match manifest size (${asset.size})`);
            err.code = 'E_UPDATE_SIGNATURE';
            throw err;
          }
          state.downloadedVersion = version;
          state.stagedPath = downloadTarget;
          state.stagedKind = 'installer';
          state.stagedArtifactSha256 = asset.sha256;
          state.stagedManifest = manifest;
          state.lastManifest = manifest;
          state.latestVersion = version;
          state.notes = elig.notes || '';
          state.mandatory = Boolean(elig.mandatory);
          state.lastError = null;
          saveState(state);
          const doneElig = { ...elig, readyToApply: true };
          emit('update:downloaded', { version, cached: false, eligibility: doneElig });
          return { downloaded: true, cached: false, version, stagedPath: downloadTarget, eligibility: doneElig };
        }

        // Verify signature, hash, size, channel, platform BEFORE extraction
        signer.verifyUpdatePackage({
          manifest,
          zipBuffer: fileBytes,
          currentVersion: cur,
          publicKey,
          channel: runtime.channel,
          platform: runtime.platform,
          arch: runtime.arch,
        });

        emit('update:extracting', { version });
        fs.mkdirSync(tp.quarantine, { recursive: true });
        await extractZipFn(downloadTarget, tp.quarantine);

        const stagedCheck = verifyStaged(tp.quarantine, version);
        if (!stagedCheck.ok) {
          const code = stagedCheck.reason === 'version-mismatch' ? 'E_UPDATE_VERSION_MISMATCH' : 'E_UPDATE_INVALID';
          const err = new Error(stagedCheck.error);
          err.code = code;
          throw err;
        }

        // Verify package again with embedded version check
        signer.verifyUpdatePackage({
          manifest,
          zipBuffer: fileBytes,
          currentVersion: cur,
          publicKey,
          channel: runtime.channel,
          platform: runtime.platform,
          arch: runtime.arch,
          embeddedVersion: stagedCheck.embeddedVersion,
        });

        try { fs.rmSync(tp.staged, { recursive: true, force: true }); } catch (_) {}
        fs.renameSync(tp.quarantine, tp.staged);
        try { fs.unlinkSync(downloadTarget); } catch (_) {}

        state.downloadedVersion = version;
        state.stagedPath = tp.staged;
        state.stagedKind = 'zip';
        state.stagedArtifactSha256 = asset.sha256;
        state.stagedManifest = manifest;
        state.lastManifest = manifest;
        state.latestVersion = version;
        state.notes = elig.notes || '';
        state.mandatory = Boolean(elig.mandatory);
        state.lastError = null;
        saveState(state);

        const doneElig = { ...elig, readyToApply: true };
        emit('update:downloaded', { version, cached: false, eligibility: doneElig });
        return { downloaded: true, cached: false, version, stagedPath: tp.staged, eligibility: doneElig };
      } catch (err) {
        try { fs.unlinkSync(downloadTarget); } catch (_) {}
        try { fs.rmSync(tp.quarantine, { recursive: true, force: true }); } catch (_) {}
        const code = err.code || (err.message?.includes('DOWNGRADE') ? 'E_UPDATE_DOWNGRADE' : 'E_UPDATE_SIGNATURE');
        logger.fatal(code, `Update rejected: ${err.message}`, { version, current: cur });
        state.lastError = err.message;
        saveState(state);
        emit('update:error', { error: err.message, code });
        throw err;
      }
    })().finally(() => {
      activeDownloadPromise = null;
    });
    return activeDownloadPromise;
  }

  function createPreUpdateBackup(version) {
    if (typeof deps.createBackup === 'function') {
      return deps.createBackup(version);
    }
    const userData = getUserDataDir();
    // Correct sibling module: this file lives in src/main/services, so
    // './database' would resolve to services/database (which does not exist).
    const database = require('../database');

    // Flush the in-memory books first so the copied file is the live state,
    // not the previous generation on disk.
    try {
      database.saveDatabase();
    } catch (saveErr) {
      throw new Error(`Automatic backup failed: the database could not be saved (${saveErr.message}). Update aborted to protect your data.`);
    }

    const liveDbPath = database.getDbPath();
    if (!fs.existsSync(liveDbPath)) {
      throw new Error(`Automatic backup failed: live database not found at ${liveDbPath}. Update aborted to protect your data.`);
    }

    const backupsDir = path.join(userData, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const dir = path.join(backupsDir, `pre-update-v${version}-${stamp}`);
    fs.mkdirSync(dir, { recursive: true });

    const copied = [];
    const copyInto = (src, name) => {
      const dest = path.join(dir, name);
      fs.copyFileSync(src, dest);
      copied.push(name);
    };

    try {
      const dbName = path.basename(liveDbPath);
      copyInto(liveDbPath, dbName);
      const keystorePath = path.join(userData, 'keystore.bin');
      if (fs.existsSync(keystorePath)) copyInto(keystorePath, 'keystore.bin');
      for (const f of ['sync-config.json', 'drive-config.json']) {
        const src = path.join(userData, f);
        if (fs.existsSync(src)) copyInto(src, f);
      }
    } catch (copyErr) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
      throw new Error(`Automatic backup failed: ${copyErr.message}. Update aborted to protect your data.`);
    }

    const dbCopy = path.join(dir, path.basename(liveDbPath));
    if (!copied.includes(path.basename(liveDbPath)) || !fs.existsSync(dbCopy) || fs.statSync(dbCopy).size <= 0) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
      throw new Error('Automatic backup failed: company database not found or empty. Update aborted to protect your data.');
    }
    try {
      const all = fs.readdirSync(backupsDir).filter((n) => n.startsWith('pre-update-')).sort();
      while (all.length > MAX_PRE_UPDATE_BACKUPS) {
        const old = all.shift();
        fs.rmSync(path.join(backupsDir, old), { recursive: true, force: true });
      }
    } catch (_) {}
    return { dir, copied, at: new Date().toISOString(), version };
  }

  async function applyUpdate() {
    if (applyInProgress) {
      return { applying: true, alreadyInProgress: true, version: loadState().downloadedVersion };
    }
    applyInProgress = true;
    try {
      const { state, runtime } = reconcileState();
      if (!state.downloadedVersion || !state.stagedPath || !fs.existsSync(state.stagedPath)) {
        throw new Error('No verified newer update ready. Check and download first.');
      }

      const isInstaller = state.stagedKind === 'installer';
      if (isInstaller) {
        if (signer.compareSemver(state.downloadedVersion, runtime.version) <= 0 || !signer.verifyZipSha256(fs.readFileSync(state.stagedPath), state.stagedArtifactSha256)) {
          safeDeleteOwnedTemp(state.stagedPath);
          state.downloadedVersion = null;
          state.stagedPath = null;
          state.stagedManifest = null;
          saveState(state);
          throw new Error('Staged installer failed integrity or version verification.');
        }
        emit('update:backing-up', { version: state.downloadedVersion });
        const backup = createPreUpdateBackup(state.downloadedVersion);
        state.lastBackup = backup;
        saveState(state);
        emit('update:backed-up', backup);
        emit('update:applying', { version: state.downloadedVersion });
        if (typeof deps.launchInstaller === 'function') {
          await deps.launchInstaller({ version: state.downloadedVersion, installerPath: state.stagedPath, packageType: runtime.packageType, backup });
        } else if (typeof deps.launchUpdater === 'function') {
          await deps.launchUpdater({ version: state.downloadedVersion, installerPath: state.stagedPath, packageType: runtime.packageType, backup });
        } else {
          const { shell } = require('electron');
          const errStr = await shell.openPath(state.stagedPath);
          if (errStr) throw new Error('Could not open installer: ' + errStr);
          setTimeout(() => { try { if (app && typeof app.quit === 'function') app.quit(); } catch (_) {} }, 800);
        }
        state.lastError = null;
        saveState(state);
        return { applying: true, installer: true, version: state.downloadedVersion };
      }

      const stageCheck = verifyStaged(state.stagedPath, state.downloadedVersion);
      if (!stageCheck.ok) {
        safeDeleteOwnedTemp(state.stagedPath);
        state.downloadedVersion = null;
        state.stagedPath = null;
        state.stagedManifest = null;
        saveState(state);
        throw new Error(stageCheck.error);
      }

      if (signer.compareSemver(stageCheck.embeddedVersion, runtime.version) <= 0) {
        safeDeleteOwnedTemp(state.stagedPath);
        state.downloadedVersion = null;
        state.stagedPath = null;
        state.stagedManifest = null;
        saveState(state);
        throw new Error(`E_UPDATE_DOWNGRADE: Refusing to apply v${stageCheck.embeddedVersion} over current v${runtime.version}`);
      }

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

      const stagedRoot = stageCheck.root;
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
        `rmdir /S /Q "${tp.dir}"`,
        'del "%~f0"',
      ].join('\r\n');

      emit('update:applying', { version: state.downloadedVersion });

      if (typeof deps.launchUpdater === 'function') {
        await deps.launchUpdater({
          version: state.downloadedVersion,
          stagedRoot,
          appDir,
          exeName,
          batPath,
          packageType: runtime.packageType,
          backup,
        });
      } else {
        fs.writeFileSync(batPath, bat, 'utf8');
        try {
          spawn('cmd.exe', ['/c', batPath], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        } catch (e) {
          throw new Error('Could not launch updater: ' + (e.message || String(e)));
        }
        setTimeout(() => {
          try { if (app && typeof app.quit === 'function') app.quit(); } catch (_) {}
        }, 800);
      }

      state.lastError = null;
      saveState(state);
      return { applying: true, version: state.downloadedVersion };
    } finally {
      if (deps.resetApplyLockImmediately) {
        applyInProgress = false;
      }
    }
  }

  function dismissVersion(version) {
    const state = loadState();
    const parsed = signer.tryParseSemver(version);
    state.dismissedVersion = parsed.ok ? parsed.normalized : version;
    saveState(state);
    return status();
  }

  function setChannel(channel) {
    const ch = String(channel || 'stable').toLowerCase().trim() || 'stable';
    const state = loadState();
    state.channel = ch;
    saveState(state);
    return status();
  }

  function status() {
    const rec = reconcileState();
    return buildStatusResponse(rec);
  }

  function startAutoCheck() {
    if (autoTimer) clearInterval(autoTimer);
    const t = setTimeout(() => { checkForUpdates().catch(() => {}); }, 25000);
    if (t?.unref) t.unref();
    autoTimer = setInterval(() => { checkForUpdates().catch(() => {}); }, AUTO_CHECK_INTERVAL_MS);
    if (autoTimer?.unref) autoTimer.unref();
  }

  return {
    setMainWindow,
    checkForUpdates,
    downloadUpdate,
    applyUpdate,
    dismissVersion,
    setChannel,
    status,
    startAutoCheck,
    currentVersion,
    compareSemver: signer.compareSemver,
    verifyStaged,
    createPreUpdateBackup,
    reconcileState,
  };
}

const defaultService = createUpdateService();

module.exports = {
  ...defaultService,
  createUpdateService,
  compareSemver: core.updateSigner.compareSemver,
};
