'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const core = require('../../../packages/invoix-core/src');
const database = require('../database');

let config = null;
let memorySession = null;
let mainWindowRef = null;
let sessionEpoch = 0;

function getSessionEpoch() {
  return sessionEpoch;
}

function bumpSessionEpoch() {
  sessionEpoch += 1;
  return sessionEpoch;
}

function getUserDataDir() {
  if (app && typeof app.getPath === 'function') {
    try { return app.getPath('userData'); } catch (e) {}
  }
  return process.env.INVOIX_USER_DATA || path.join(process.cwd(), '.invoix-test-profile');
}

function getConfigPath() {
  return path.join(getUserDataDir(), 'sync-config.json');
}

const PRODUCTION_PORTAL = 'https://invoixweb.vercel.app';

function defaultConfig() {
  return {
    serverUrl: PRODUCTION_PORTAL,
    mode: 'unset', // 'unset' | 'guest' | 'google'
    authMethod: 'unset', // 'unset' | 'guest' | 'google'
    boundSub: null,
    googleSub: null,
    googleEmail: null,
    googleName: null,
    googlePicture: null,
    username: '',
    email: null,
    rememberMe: true,
    autoSync: true,
    pendingLinkChoice: null,
    lastSync: null,
    lastResult: null,
    lastError: null,
    lastCounts: null,
  };
}

function loadConfig() {
  if (config) return config;
  try {
    const raw = JSON.parse(fs.readFileSync(getConfigPath(), 'utf8'));
    config = { ...defaultConfig(), ...raw };
  } catch (e) {
    config = defaultConfig();
  }
  if (config.rememberMe === undefined) config.rememberMe = true;
  if (!config.serverUrl || config.serverUrl === 'http://localhost:3000') {
    config.serverUrl = PRODUCTION_PORTAL;
  }
  // Scrub any legacy password / server-JWT artifacts from old versions
  if ('password' in config) delete config.password;
  if ('token' in config) delete config.token;

  // Migrate old mode cleanly: if authMethod === 'google' and remembered sub exists -> google; else unset
  if (!config.mode || config.mode === 'password') {
    if (config.authMethod === 'google' && config.googleSub && config.rememberMe !== false) {
      config.mode = 'google';
    } else {
      config.mode = 'unset';
    }
  }

  // If rememberMe is disabled, never leave an active signed-in Google session across restarts
  if (config.rememberMe === false && config.mode === 'google') {
    config.mode = 'unset';
    config.googleSub = null;
    config.googleEmail = null;
    config.googleName = null;
    config.googlePicture = null;
    config.email = null;
    try { saveConfig(); } catch (e) {}
  }
  return config;
}

function saveConfig() {
  const c = loadConfig();
  fs.mkdirSync(path.dirname(getConfigPath()), { recursive: true });
  const toPersist = { ...c };
  if (c.rememberMe === false && c.mode === 'google') {
    toPersist.mode = 'unset';
    toPersist.googleSub = null;
    toPersist.googleEmail = null;
    toPersist.googleName = null;
    toPersist.googlePicture = null;
    toPersist.email = null;
  }
  fs.writeFileSync(getConfigPath(), JSON.stringify(toPersist, null, 2));
}

function resetConfigForTests() {
  config = null;
  memorySession = null;
  sessionEpoch = 0;
}

function activeSession() {
  if (memorySession && memorySession.mode === 'google') return memorySession;
  const c = loadConfig();
  if (c.mode === 'google' && c.googleSub) {
    return {
      mode: 'google',
      sub: c.googleSub,
      email: c.googleEmail || c.email || null,
      name: c.googleName || null,
      picture: c.googlePicture || null,
    };
  }
  return null;
}

function resolveInitialDbBasename() {
  const c = loadConfig();
  if (c.mode === 'guest') {
    return database.dbFilenameForNamespace('guest', c.boundSub);
  }
  const sess = activeSession();
  if (sess && sess.sub) {
    return database.dbFilenameForNamespace(`sub:${sess.sub}`, c.boundSub);
  }
  return 'einvoice.db.enc';
}

function safeDriveStatus() {
  try {
    const driveService = require('./drive/drive-service');
    return driveService.getStatus();
  } catch (e) {
    return null;
  }
}

function getStatus() {
  const c = loadConfig();
  const sess = activeSession();
  const ds = safeDriveStatus();
  const mode = sess ? 'google' : c.mode === 'guest' ? 'guest' : 'unset';
  const googleSignedIn = Boolean(sess && sess.sub);
  const driveMatchesAccount = Boolean(
    ds &&
    ds.connected &&
    (!ds.sub || !sess?.sub || ds.sub === sess.sub)
  );
  const driveAuthorized = Boolean(
    googleSignedIn &&
    driveMatchesAccount &&
    ds.pauseReason !== 'reconnect'
  );
  const vaultUnlocked = Boolean(googleSignedIn && ds && ds.hasSyncKey);
  const headLoaded = Boolean(googleSignedIn && ds && (ds.lastSnapshotId || ds.lastFileId));
  const localWorkspaceAvailable = Boolean(
    (() => {
      try {
        return Boolean(database.getDatabase());
      } catch (e) {
        return false;
      }
    })()
  );

  return {
    mode,
    isGuest: mode === 'guest',
    enteredWorkspace: mode === 'guest' || googleSignedIn,
    localWorkspaceAvailable,
    googleSignedIn,
    googleIdentity: sess ? { sub: sess.sub, email: sess.email, name: sess.name, picture: sess.picture } : null,
    driveAuthorized,
    vaultUnlocked,
    headLoaded,
    boundSub: c.boundSub || null,
    activeDbFile: database.getDbBasename ? database.getDbBasename() : 'einvoice.db.enc',
    needsWorkspaceLinkChoice: Boolean(c.pendingLinkChoice),
    pendingLinkChoice: c.pendingLinkChoice || null,

    // Legacy compatibility fields derived strictly from separated states
    enabled: googleSignedIn && driveAuthorized,
    loggedIn: googleSignedIn,
    serverUrl: c.serverUrl,
    username: (sess && (sess.email || sess.name)) || c.username || '',
    email: (sess && sess.email) || c.email || null,
    authMethod: mode,
    googleEmail: (sess && sess.email) || null,
    googleName: (sess && sess.name) || null,
    hasToken: googleSignedIn,
    rememberMe: c.rememberMe !== false,
    autoSync: c.autoSync,
    lastSync: c.lastSync,
    lastResult: c.lastResult,
    lastError: c.lastError,
    lastCounts: c.lastCounts,
    inProgress: false,
  };
}

async function continueOffline({ databaseImpl = database } = {}) {
  bumpSessionEpoch();
  const c = loadConfig();
  memorySession = null;

  // Never allow Guest to implicitly unlock another signed-in user's workspace on a shared PC
  const targetDb = databaseImpl.dbFilenameForNamespace('guest', c.boundSub);
  if (databaseImpl.getDbBasename() !== targetDb || !isDbOpenSafe(databaseImpl)) {
    databaseImpl.setDbBasename(targetDb);
    await databaseImpl.initDatabase();
  }

  try {
    const driveService = require('./drive/drive-service');
    if (typeof driveService.stopAutoBackup === 'function') driveService.stopAutoBackup();
    if (typeof driveService.clearAccessToken === 'function') driveService.clearAccessToken();
  } catch (e) {}

  c.mode = 'guest';
  c.authMethod = 'guest';
  c.googleSub = null;
  c.googleEmail = null;
  c.googleName = null;
  c.googlePicture = null;
  c.email = null;
  c.pendingLinkChoice = null;
  c.lastError = null;
  saveConfig();
  return { success: true, mode: 'guest', status: getStatus() };
}

function isDbOpenSafe(dbMod) {
  try {
    return Boolean(dbMod.getDatabase());
  } catch (e) {
    return false;
  }
}

async function applySignedInGoogleAccount({ claims, remember = true, databaseImpl = database, hasRemoteDriveBooks = false }) {
  if (!claims || !claims.sub) {
    return { success: false, error: 'Google did not return a verified account subject (sub).' };
  }
  const c = loadConfig();
  const sub = String(claims.sub);

  // Switch/isolate DB when another signed-in account owns the primary DB
  const targetDb = databaseImpl.dbFilenameForNamespace(`sub:${sub}`, c.boundSub);
  const dbSwitched = databaseImpl.getDbBasename() !== targetDb;
  if (dbSwitched || !isDbOpenSafe(databaseImpl)) {
    databaseImpl.setDbBasename(targetDb);
    await databaseImpl.initDatabase();
  }

  // If the primary DB was previously unlinked local/guest data (no boundSub) AND has real books AND Drive has books,
  // ask the user explicitly whether to link local workspace, restore from Drive, or start separate for this sub.
  let pendingChoice = null;
  if (!c.boundSub && databaseImpl.hasUserWorkspaceData() && hasRemoteDriveBooks) {
    pendingChoice = {
      candidateSub: sub,
      candidateEmail: claims.email || null,
      candidateName: claims.name || null,
      localHasData: true,
      remoteHasBooks: true,
    };
  } else if (!c.boundSub && targetDb === 'einvoice.db.enc') {
    c.boundSub = sub;
  }

  c.rememberMe = remember !== false;
  c.mode = 'google';
  c.authMethod = 'google';
  c.googleSub = sub;
  c.googleEmail = claims.email || null;
  c.googleName = claims.name || null;
  c.googlePicture = claims.picture || null;
  c.email = claims.email || null;
  c.username = claims.email || claims.name || '';
  c.pendingLinkChoice = pendingChoice;
  c.lastError = null;

  memorySession = {
    mode: 'google',
    sub,
    email: c.googleEmail,
    name: c.googleName,
    picture: c.googlePicture,
  };

  saveConfig();
  return {
    success: true,
    needsWorkspaceLinkChoice: Boolean(pendingChoice),
    pendingLinkChoice: pendingChoice,
    status: getStatus(),
  };
}

async function resolveWorkspaceLinkChoice(choice, { databaseImpl = database } = {}) {
  const c = loadConfig();
  const pending = c.pendingLinkChoice;
  const sub = pending?.candidateSub || activeSession()?.sub;
  if (!sub) {
    return { success: false, error: 'No pending Google account link found.' };
  }

  if (choice === 'link-local') {
    c.boundSub = sub;
    c.pendingLinkChoice = null;
    saveConfig();
    return { success: true, choice, status: getStatus() };
  }

  if (choice === 'separate-local') {
    const hash = require('crypto').createHash('sha256').update(sub).digest('hex').slice(0, 12);
    const sepFile = `workspace-${hash}.db.enc`;
    databaseImpl.setDbBasename(sepFile);
    await databaseImpl.initDatabase();
    c.pendingLinkChoice = null;
    saveConfig();
    return { success: true, choice, activeDbFile: sepFile, status: getStatus() };
  }

  if (choice === 'use-drive') {
    // Caller triggers drive:restore; mark bound after restore finishes
    c.boundSub = sub;
    c.pendingLinkChoice = null;
    saveConfig();
    return { success: true, choice, status: getStatus() };
  }

  return { success: false, error: `Unknown workspace link choice: ${choice}` };
}

async function googleLogin(remember = true, opts = {}) {
  const startEpoch = bumpSessionEpoch();
  try {
    const driveService = opts.driveService || require('./drive/drive-service');
    const oauthMod = require('./drive/oauth');
    const cfg = typeof driveService.oauthConfig === 'function'
      ? driveService.oauthConfig()
      : oauthMod.loadOAuthClientConfig({
          moduleDir: path.join(__dirname, 'drive'),
          resourcesPath: app?.isPackaged ? process.resourcesPath : undefined,
          isPackaged: Boolean(app?.isPackaged),
        });

    if (!cfg || !cfg.clientId) {
      return {
        success: false,
        code: 'E_DRIVE_NOT_CONFIGURED',
        error: 'Google sign-in credentials are not configured in this build. Add a Desktop OAuth Client ID.',
      };
    }

    // Unified Google OIDC + Drive consent (1 browser flow, secretless PKCE)
    if (opts.authorizeOnly || !driveService || typeof driveService.connect !== 'function') {
      const { shell } = require('electron');
      const authFn = opts.authorizeFn || oauthMod.authorize;
      const tokens = await authFn({
        config: cfg,
        openExternal: opts.openExternal || ((url) => shell.openExternal(url)),
      });
      if (getSessionEpoch() !== startEpoch) {
        return { success: false, cancelledBySwitch: true, error: 'Sign-in discarded after account change.' };
      }
      if (!tokens?.claims?.sub) {
        return { success: false, error: 'Google did not return a verified account subject.' };
      }
      return await applySignedInGoogleAccount({
        claims: tokens.claims,
        remember,
        databaseImpl: opts.databaseImpl || database,
        hasRemoteDriveBooks: Boolean(opts.hasRemoteDriveBooks),
      });
    }

    const connRes = await driveService.connect({ skipInitialBackup: true, remember });
    if (getSessionEpoch() !== startEpoch) {
      return { success: false, cancelledBySwitch: true, error: 'Sign-in discarded after account change.' };
    }
    if (!connRes || !connRes.success) {
      return {
        success: false,
        code: connRes?.code,
        error: connRes?.error || 'Google sign-in failed.',
      };
    }

    const claims = {
      sub: connRes.status?.sub || connRes.claims?.sub,
      email: connRes.status?.email || connRes.claims?.email,
      name: connRes.status?.name || connRes.claims?.name,
    };
    return await applySignedInGoogleAccount({
      claims,
      remember,
      databaseImpl: opts.databaseImpl || database,
      hasRemoteDriveBooks: Boolean(connRes.remote?.exists || connRes.conflict),
    });
  } catch (err) {
    if (err.message && err.message.includes('cancelled')) {
      return { success: false, error: 'Google sign-in was cancelled.' };
    }
    return { success: false, error: err.message || 'Google sign-in failed. Please try again.' };
  }
}

function syncGoogleIdentityFromDrive(claims, { remember = true } = {}) {
  if (!claims || !claims.sub) return getStatus();
  const c = loadConfig();
  c.rememberMe = remember !== false;
  c.mode = 'google';
  c.authMethod = 'google';
  c.googleSub = String(claims.sub);
  c.googleEmail = claims.email || c.googleEmail;
  c.googleName = claims.name || c.googleName;
  c.googlePicture = claims.picture || c.googlePicture;
  c.email = claims.email || c.email;
  c.username = claims.email || claims.name || '';
  if (!c.boundSub && database.getDbBasename() === 'einvoice.db.enc') {
    c.boundSub = String(claims.sub);
  }
  memorySession = {
    mode: 'google',
    sub: String(claims.sub),
    email: c.googleEmail,
    name: c.googleName,
    picture: c.googlePicture,
  };
  saveConfig();
  return getStatus();
}

async function loginWithPassword() {
  return {
    success: false,
    retired: true,
    code: 'RETIRED_AUTH',
    error: 'Manual User ID and password sign-in has been retired. Choose Continue with Google or Continue offline.',
  };
}

async function handoffGoogleIdToken() {
  return {
    success: false,
    retired: true,
    code: 'RETIRED_PORTAL_AUTH',
    error: 'Server ID-token relay has been retired. Desktop uses direct Google OAuth + PKCE.',
  };
}

async function setRemember(remember, { disconnectOnDisable = false } = {}) {
  const c = loadConfig();
  c.rememberMe = Boolean(remember);
  if (!remember) {
    // Scrub persisted session on disk immediately; keep active memorySession until quit
    saveConfig();
    if (disconnectOnDisable) {
      try {
        const driveService = require('./drive/drive-service');
        await driveService.disconnect({ revoke: false });
      } catch (e) {}
    }
    return { success: true, status: getStatus() };
  }
  saveConfig();
  return { success: true, status: getStatus() };
}

async function logout({ revokeDrive = true } = {}) {
  bumpSessionEpoch();
  const c = loadConfig();
  memorySession = null;
  c.mode = 'unset';
  c.authMethod = 'unset';
  c.googleSub = null;
  c.googleEmail = null;
  c.googleName = null;
  c.googlePicture = null;
  c.email = null;
  c.username = '';
  c.pendingLinkChoice = null;
  c.lastResult = null;
  c.lastError = null;
  saveConfig();

  try {
    const driveService = require('./drive/drive-service');
    await driveService.disconnect({ revoke: revokeDrive });
  } catch (e) {}

  return getStatus();
}

function signOut() {
  return logout({ revokeDrive: true });
}

function setMainWindow(win) {
  mainWindowRef = win;
}

function saveSyncConfig(data) {
  const c = loadConfig();
  if (data.autoSync !== undefined) c.autoSync = Boolean(data.autoSync);
  saveConfig();
  return getStatus();
}

async function performSync() {
  return {
    success: false,
    retired: true,
    error: 'Portal cloud sync has been retired. Backups are encrypted and stored in your own Google Drive.',
  };
}

function queueAutoSync() {
  return { queued: false, retired: true };
}

function startAutoSync() {
  return { started: false, retired: true };
}

function getBackupHealth() {
  const ds = safeDriveStatus();
  let lastLocalBackupAt = null;
  try {
    const backups = database.listBackups();
    if (backups && backups[0] && backups[0].mtime) {
      lastLocalBackupAt = new Date(backups[0].mtime).toISOString();
    }
  } catch (e) {}

  const c = loadConfig();
  return core.syncHealth.computeBackupHealth({
    lastLocalBackupAt,
    lastSyncAt: ds?.lastBackupAt || c.lastSync,
    lastSyncOk: ds ? ds.lastResult === 'ok' : false,
    lastError: ds?.lastError || c.lastError,
  });
}

module.exports = {
  loadConfig,
  saveSyncConfig,
  getStatus,
  getBackupHealth,
  performSync,
  queueAutoSync,
  startAutoSync,
  googleLogin,
  continueOffline,
  applySignedInGoogleAccount,
  resolveWorkspaceLinkChoice,
  syncGoogleIdentityFromDrive,
  handoffGoogleIdToken,
  signOut,
  loginWithPassword,
  setRemember,
  logout,
  resolveInitialDbBasename,
  getSessionEpoch,
  bumpSessionEpoch,
  setMainWindow,
  resetConfigForTests,
  PRODUCTION_PORTAL,
};
