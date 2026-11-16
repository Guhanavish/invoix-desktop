const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');
const core = require('../../../packages/invoix-core/src');
const { getDatabase, saveDatabase } = require('../database');

let config = null;
let syncTimer = null;
let periodicTimer = null;
let inProgress = false;
let mainWindowRef = null;

const AUTO_SYNC_DEBOUNCE_MS = 4000;
const PERIODIC_SYNC_MS = 15 * 60 * 1000;

function getUserDataDir() {
  if (app && typeof app.getPath === 'function') {
    try { return app.getPath('userData'); } catch (e) {}
  }
  return process.env.INVOIX_USER_DATA || path.join(process.cwd(), '.invoix-test-profile');
}

function getConfigPath() {
  return path.join(getUserDataDir(), 'sync-config.json');
}

function getDbPath() {
  return path.join(getUserDataDir(), 'einvoice.db');
}

const PRODUCTION_PORTAL = 'https://invoixweb.vercel.app';

function loadConfig() {
  if (config) return config;
  try {
    config = JSON.parse(fs.readFileSync(getConfigPath(), 'utf8'));
  } catch (e) {
    config = {
      serverUrl: PRODUCTION_PORTAL,
      username: '',
      password: '',
      token: '',
      authMethod: 'password', // 'password' | 'google'
      googleEmail: null,
      googleName: null,
      email: null,
      rememberMe: true,
      autoSync: true,
      lastSync: null,
      lastResult: null,
      lastError: null,
      lastCounts: null,
    };
  }
  // Migrate very old configs that predate these fields
  if (config.rememberMe === undefined) config.rememberMe = true;
  if (!config.serverUrl || config.serverUrl === 'http://localhost:3000') {
    config.serverUrl = PRODUCTION_PORTAL;
  }
  // "Remember me" unchecked = ask for login on every launch:
  // never persist a token or password across restarts.
  if (config.rememberMe === false && (config.token || config.password)) {
    config.token = '';
    config.password = '';
    try { saveConfig(); } catch (e) {}
  }
  return config;
}

function saveConfig() {
  fs.writeFileSync(getConfigPath(), JSON.stringify(config, null, 2));
}

function getStatus() {
  const c = loadConfig();
  return {
    enabled: Boolean(c.serverUrl && (c.token || (c.username && c.password))),
    loggedIn: Boolean(c.token),
    serverUrl: c.serverUrl,
    username: c.username,
    email: c.email || c.googleEmail || null,
    authMethod: c.authMethod,
    googleEmail: c.googleEmail,
    googleName: c.googleName,
    hasToken: Boolean(c.token),
    rememberMe: c.rememberMe !== false,
    autoSync: c.autoSync,
    lastSync: c.lastSync,
    lastResult: c.lastResult,
    lastError: c.lastError,
    lastCounts: c.lastCounts,
    inProgress,
  };
}

// Called by the startup login gate (and re-login flows).
// With remember=true the session survives restarts; with remember=false the
// token/password are kept in memory only and wiped the moment the app quits
// (loadConfig also scrubs them defensively on next boot).
async function loginWithPassword({ username, password, remember }) {
  // Single fixed portal for every install: one identity everywhere.
  const base = PRODUCTION_PORTAL;
  const uid = String(username || '').trim();
  if (!uid || !password) {
    return { success: false, error: 'Enter your user id and password.' };
  }
  let loginData;
  try {
    const loginRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: uid, password }),
    });
    loginData = await loginRes.json().catch(() => ({}));
    if (!loginRes.ok || !loginData.token) {
      if (loginRes.status === 403 && loginData.code === 'EMAIL_NOT_VERIFIED') {
        return { success: false, error: 'Email not verified', code: 'EMAIL_NOT_VERIFIED', email: loginData.email || null };
      }
      throw new Error(loginData.error || 'Login failed. Check your user id and password.');
    }
  } catch (e) {
    if (e && e.code === 'EMAIL_NOT_VERIFIED') throw e;
    const msg = /fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(e.message || '')
      ? 'Could not reach the web portal. Check your internet connection and the portal address.'
      : (e.message || 'Login failed.');
    return { success: false, error: msg };
  }
  const c = loadConfig();
  c.serverUrl = base;
  c.username = uid;
  c.token = loginData.token;
  c.authMethod = 'password';
  c.email = (loginData.user && loginData.user.email) || c.email || null;
  c.googleEmail = null;
  c.googleName = null;
  c.rememberMe = remember !== false;
  if (c.rememberMe) {
    c.password = password;
  } else {
    c.password = '';
  }
  c.lastResult = null;
  c.lastError = null;
  saveConfig();
  if (!c.rememberMe) {
    // Memory-only session: persist everything EXCEPT the secrets, so a
    // restart always lands back on the login gate.
    try {
      const disk = JSON.parse(fs.readFileSync(getConfigPath(), 'utf8'));
      disk.token = '';
      disk.password = '';
      disk.rememberMe = false;
      fs.writeFileSync(getConfigPath(), JSON.stringify(disk, null, 2));
    } catch (e) {}
  }
  startAutoSync();
  return { success: true, status: getStatus() };
}

// Flip the "remember me" switch from the Switch Company screen.
// Turning it ON forces a fresh login first, then the session is permanent.
// Turning it OFF wipes persisted secrets immediately (this run keeps working
// until quit, next launch asks for login again).
async function setRemember(remember, credentials) {
  const c = loadConfig();
  if (remember) {
    if (!c.token) {
      if (!credentials || !credentials.password) {
        return { success: false, error: 'NEEDS_LOGIN' };
      }
      return loginWithPassword({
        serverUrl: credentials.serverUrl || c.serverUrl,
        username: credentials.username || c.username,
        password: credentials.password,
        remember: true,
      });
    }
    c.rememberMe = true;
    if (credentials && credentials.password) c.password = credentials.password;
    saveConfig();
    return { success: true, status: getStatus() };
  }
  c.rememberMe = false;
  c.token = '';
  c.password = '';
  try { saveConfig(); } catch (e) {}
  try {
    const disk = JSON.parse(fs.readFileSync(getConfigPath(), 'utf8'));
    disk.token = '';
    disk.password = '';
    disk.rememberMe = false;
    fs.writeFileSync(getConfigPath(), JSON.stringify(disk, null, 2));
  } catch (e) {}
  return { success: true, status: getStatus() };
}

function logout() {
  const c = loadConfig();
  const username = c.username;
  const serverUrl = c.serverUrl;
  const rememberMe = c.rememberMe !== false;
  c.authMethod = 'password';
  c.token = '';
  c.password = '';
  c.googleEmail = null;
  c.googleName = null;
  c.email = null;
  c.lastResult = null;
  c.lastError = null;
  if (rememberMe) {
    // Remembered logout keeps the identity so the gate can offer one-click
    // sign-in context, but never the secrets.
    c.username = username;
    c.serverUrl = serverUrl;
  } else {
    c.username = '';
  }
  saveConfig();
  return getStatus();
}

async function performSync() {
  // Cloud upload is retired. Accounting data now goes only to the user's own
  // Google Drive, encrypted with their passphrase. Portal auth stays for
  // login, approvals and updates.
  return {
    success: false,
    error: 'Web Sync has been retired. Invoix now backs up to your own Google Drive.',
  };
}

function queueAutoSync(reason) {
  return { queued: false, retired: true };
}

function startAutoSync() {
  // Retired with cloud upload. Google Drive backup has its own scheduler.
  return { started: false, retired: true };
}

function saveSyncConfig(data) {
  const c = loadConfig();
  if (data.serverUrl !== undefined) c.serverUrl = String(data.serverUrl).trim();
  if (data.username !== undefined) c.username = String(data.username).trim();
  if (data.password !== undefined && data.password !== '') c.password = String(data.password);
  if (data.autoSync !== undefined) c.autoSync = Boolean(data.autoSync);
  if (data.authMethod === 'password' || (data.authMethod === undefined && c.authMethod !== 'google')) {
    c.authMethod = data.authMethod || 'password';
    c.token = '';
    c.googleEmail = null;
    c.googleName = null;
  }
  saveConfig();
  startAutoSync();
  return getStatus();
}

function setMainWindow(win) {
  mainWindowRef = win;
}

async function handoffGoogleIdToken(idToken, { remember = true, fetchImpl = fetch } = {}) {
  if (!idToken) return { success: false, error: 'No ID token provided.' };
  const c = loadConfig();
  const base = (c.serverUrl || PRODUCTION_PORTAL).replace(/\/+$/, '');

  try {
    const res = await fetchImpl(`${base}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id_token: idToken }),
    });

    const data = await res.json().catch(() => ({}));
    if (res.status === 409 && data.code === 'NEEDS_USER_ID') {
      return {
        success: false,
        code: 'NEEDS_USER_ID',
        suggestedUserId: data.suggestedUserId,
        email: data.email,
        name: data.name,
        error: data.error || 'Pick a user id to finish creating your Google account.',
      };
    }

    if (!res.ok || !data.token) {
      return {
        success: false,
        error: data.error || `Portal authentication failed (HTTP ${res.status}).`,
      };
    }

    return await finishGoogleLogin(c, base, data.token, data.user, remember, fetchImpl);
  } catch (err) {
    const isConnErr = /fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(err.message || '');
    return {
      success: false,
      error: isConnErr ? 'Could not reach the web portal.' : (err.message || 'Google sign-in handoff failed.'),
    };
  }
}

async function googleLogin(remember = true) {
  // Always use the system default browser with PKCE loopback.
  // This allows Google to present the user's existing logged-in accounts
  // with profile pictures for instant 1-click account selection.
  try {
    let cfg = null;
    try {
      const driveService = require('./drive/drive-service');
      if (typeof driveService.oauthConfig === 'function') {
        cfg = driveService.oauthConfig();
      }
    } catch (e) {}

    if (!cfg || !cfg.clientId || !cfg.clientSecret) {
      const { loadOAuthClientConfig } = require('./drive/oauth');
      const { app } = require('electron');
      cfg = loadOAuthClientConfig({
        moduleDir: path.join(__dirname, 'drive'),
        resourcesPath: app?.isPackaged ? process.resourcesPath : undefined,
      });
    }

    if (!cfg || !cfg.clientId || !cfg.clientSecret) {
      return {
        success: false,
        error: 'Google sign-in credentials are not configured in this build. Please configure oauth-config.json.',
      };
    }

    const { authorize } = require('./drive/oauth');
    const { shell } = require('electron');
    const tokens = await authorize({
      config: cfg,
      openExternal: (url) => shell.openExternal(url),
    });

    if (tokens && tokens.idToken) {
      const handoff = await handoffGoogleIdToken(tokens.idToken, { remember });
      if (mainWindowRef && !mainWindowRef.isDestroyed()) {
        try {
          if (typeof mainWindowRef.isMinimized === 'function' && mainWindowRef.isMinimized()) {
            mainWindowRef.restore();
          }
          if (typeof mainWindowRef.show === 'function') mainWindowRef.show();
          if (typeof mainWindowRef.focus === 'function') mainWindowRef.focus();
        } catch (e) {}
      }

      if (handoff.success) return handoff;
      if (handoff.code === 'NEEDS_USER_ID') {
        const base = (loadConfig().serverUrl || PRODUCTION_PORTAL).replace(/\/+$/, '');
        if (shell && typeof shell.openExternal === 'function') {
          shell.openExternal(`${base}/auth/google-setup`).catch(() => {});
        }
        return {
          success: false,
          code: 'NEEDS_USER_ID',
          suggestedUserId: handoff.suggestedUserId,
          error: 'First time signing in with Google? Complete setup in your browser to choose your User ID.',
        };
      }
      return handoff;
    }
    return { success: false, error: 'Google did not return an authorization token.' };
  } catch (err) {
    if (mainWindowRef && !mainWindowRef.isDestroyed()) {
      try {
        if (typeof mainWindowRef.isMinimized === 'function' && mainWindowRef.isMinimized()) {
          mainWindowRef.restore();
        }
        if (typeof mainWindowRef.show === 'function') mainWindowRef.show();
        if (typeof mainWindowRef.focus === 'function') mainWindowRef.focus();
      } catch (e) {}
    }
    if (err.message && err.message.includes('cancelled')) {
      return { success: false, error: 'Google sign-in was cancelled.' };
    }
    console.warn('[sync-service] Google OAuth error:', err.message);
    return { success: false, error: err.message || 'Google sign-in failed. Please try again.' };
  }
}

function legacyGooglePopupLogin(remember = true) {
  // Retired: Embedded BrowserWindow popup login is permanently deprecated in favor of PKCE system browser.
  return googleLogin(remember);
}

async function finishGoogleLogin(c, base, token, userJson, remember = true, fetchImpl = fetch) {
  let user = null;
  if (typeof userJson === 'object' && userJson !== null) {
    user = userJson;
  } else {
    try { user = JSON.parse(userJson); } catch (e) {}
  }
  let uid = user && user.userId ? user.userId : '';

  // Validate the token against the portal so we store a live session.
  // We probe /api/auth/me (falling back to /api/sync/status).
  let syncWarning = null;
  try {
    let statusRes = await fetchImpl(`${base}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (statusRes.status === 404) {
      statusRes = await fetchImpl(`${base}/api/sync/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
    }
    if (statusRes.status === 401 || statusRes.status === 403) {
      let detail = '';
      try { detail = (await statusRes.text()).slice(0, 200); } catch (e) {}
      console.error(`[google-auth] session rejected: HTTP ${statusRes.status} ${detail}`);
      return {
        success: false,
        error: 'Google sign-in did not produce a working session. Please try again.',
      };
    }
    if (statusRes.ok) {
      try {
        const body = await statusRes.json();
        if (body && body.user) {
          user = { ...(user || {}), ...body.user };
          if (body.user.userId) uid = body.user.userId;
        }
      } catch (e) {}
    } else {
      syncWarning = `Signed in. Portal session could not be verified (HTTP ${statusRes.status}).`;
    }
  } catch (e) {
    console.error('[google-auth] session check failed:', e.message || String(e));
    syncWarning = 'Signed in. Portal could not be reached for a session check.';
  }

  c.token = token;
  c.authMethod = 'google';
  c.username = uid;
  c.googleEmail = (user && user.email) || null;
  c.googleName = (user && user.name) || null;
  c.password = '';
  c.lastResult = null;
  c.lastError = syncWarning;
  c.rememberMe = remember !== false;
  saveConfig();
  if (!c.rememberMe) {
    try {
      const disk = JSON.parse(fs.readFileSync(getConfigPath(), 'utf8'));
      disk.token = '';
      disk.password = '';
      disk.rememberMe = false;
      fs.writeFileSync(getConfigPath(), JSON.stringify(disk, null, 2));
    } catch (e) {}
  }
  startAutoSync();
  return { success: true, status: getStatus() };
}

function signOut() {
  const c = loadConfig();
  c.authMethod = 'password';
  c.token = '';
  c.username = '';
  c.password = '';
  c.googleEmail = null;
  c.googleName = null;
  c.lastResult = null;
  c.lastError = null;
  saveConfig();
  return getStatus();
}

function getBackupHealth() {
  const c = loadConfig();
  let lastLocalBackupAt = null;
  try {
    const database = require('../database');
    const backups = database.listBackups();
    if (backups && backups[0] && backups[0].mtime) {
      lastLocalBackupAt = new Date(backups[0].mtime).toISOString();
    }
  } catch (e) {}

  return core.syncHealth.computeBackupHealth({
    lastLocalBackupAt,
    lastSyncAt: c.lastSync,
    lastSyncOk: c.lastResult === 'ok',
    lastError: c.lastError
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
  handoffGoogleIdToken,
  signOut,
  loginWithPassword,
  setRemember,
  logout,
  setMainWindow,
  PRODUCTION_PORTAL,
};
