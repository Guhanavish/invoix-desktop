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

function getConfigPath() {
  return path.join(app.getPath('userData'), 'sync-config.json');
}

function getDbPath() {
  return path.join(app.getPath('userData'), 'einvoice.db');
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
  const c = loadConfig();
  if (!c.serverUrl) {
    return { success: false, error: 'Web Sync is not configured. Enter server URL and sign in.' };
  }
  if (c.authMethod !== 'google' && (!c.username || !c.password)) {
    return { success: false, error: 'Web Sync is not configured. Enter server URL, user id and password (or sign in with Google).' };
  }
  if (inProgress) return { success: false, error: 'A sync is already in progress.' };
  inProgress = true;
  const base = String(c.serverUrl).replace(/\/+$/, '');
  try {
    let token = c.token;
    if (c.authMethod !== 'google' && !token) {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: c.username, password: c.password }),
      });
      const loginData = await loginRes.json();
      if (!loginRes.ok || !loginData.token) {
        throw new Error(loginData.error || 'Login failed. Check your user id and password.');
      }
      token = loginData.token;
      c.token = token;
      saveConfig();
    }
    if (!token) {
      throw new Error('Not signed in. Sign in with Google or your user id and password.');
    }

    async function doFullUpload(tok, svr) {
      const buffer = fs.readFileSync(getDbPath());
      const form = new FormData();
      form.append('db', new Blob([buffer], { type: 'application/octet-stream' }), 'einvoice.db');

      const uploadRes = await fetch(`${svr}/api/sync/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}` },
        body: form,
      });
      const uploadData = await uploadRes.json();
      if (!uploadRes.ok) {
        if (uploadRes.status === 401) {
          c.token = '';
          saveConfig();
          throw new Error(uploadData.error || 'Session expired. Please sign in again.');
        }
        throw new Error(uploadData.error || `Sync failed (HTTP ${uploadRes.status})`);
      }
      return uploadData;
    }

    // Attempt incremental delta sync first (§10.1), fall back to full upload
    let performedIncremental = false;
    let syncResultData = null;

    try {
      const statusRes = await fetch(`${base}/api/sync/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (statusRes.ok) {
        const statusData = await statusRes.json();
        if (statusData.synced && statusData.rule_digest === core.ruleDigest) {
          const db = getDatabase();
          if (db) {
            let syncState = null;
            try {
              syncState = db.prepare('SELECT last_pushed_seq, last_pulled_seq FROM sync_state WHERE company_id = 1').get();
            } catch (e) {}

            const lastPushedSeq = (syncState && syncState.last_pushed_seq) || 0;
            const serverLastSeq = statusData.last_seq || 0;

            // Only attempt incremental if local and server sequences are aligned
            if (lastPushedSeq === serverLastSeq) {
              const delta = core.getDelta(db, 1, lastPushedSeq);
              let pushSuccess = true;
              let ackSeq = lastPushedSeq;

              if (delta.ops && delta.ops.length > 0) {
                const deltaRes = await fetch(`${base}/api/sync/delta`, {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json'
                  },
                  body: JSON.stringify({
                    direction: 'push',
                    ops: delta.ops,
                    company_id: 1,
                    rule_digest: core.ruleDigest
                  })
                });
                if (deltaRes.ok) {
                  const deltaData = await deltaRes.json();
                  ackSeq = deltaData.last_applied_seq || ackSeq;
                } else {
                  pushSuccess = false;
                }
              }

              if (pushSuccess) {
                // Pull web-originated changes
                const lastPulledSeq = (syncState && syncState.last_pulled_seq) || 0;
                try {
                  const pullRes = await fetch(`${base}/api/sync/delta`, {
                    method: 'POST',
                    headers: {
                      Authorization: `Bearer ${token}`,
                      'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                      direction: 'pull',
                      since_seq: lastPulledSeq,
                      company_id: 1
                    })
                  });

                  if (pullRes.ok) {
                    const pullData = await pullRes.json();
                    if (pullData.ops && pullData.ops.length > 0) {
                      core.applyDelta(db, 1, pullData.ops, core.ruleDigest);
                      saveDatabase();
                    }
                  }
                } catch (pullErr) {
                  console.warn('[sync] Pull delta warning:', pullErr.message);
                }

                try {
                  db.prepare(`
                    INSERT INTO sync_state (company_id, last_pushed_seq, last_pushed_at, rule_digest)
                    VALUES (1, ?, datetime('now','localtime'), ?)
                    ON CONFLICT(company_id) DO UPDATE SET
                      last_pushed_seq = excluded.last_pushed_seq,
                      last_pushed_at = excluded.last_pushed_at,
                      rule_digest = excluded.rule_digest
                  `).run(ackSeq, core.ruleDigest);
                  saveDatabase();
                } catch (e) {}

                performedIncremental = true;
                syncResultData = {
                  syncedAt: new Date().toISOString(),
                  counts: statusData.counts,
                  mode: 'incremental'
                };
              }
            }
          }
        }
      }
    } catch (incErr) {
      console.warn('[sync] Incremental sync check warning, falling back to full upload:', incErr.message);
    }

    if (!performedIncremental) {
      syncResultData = await doFullUpload(token, base);
    }

    c.lastSync = syncResultData.syncedAt || syncResultData.lastSync || new Date().toISOString();
    c.lastResult = 'ok';
    c.lastError = null;
    c.lastCounts = syncResultData.counts || null;
    saveConfig();
    return { success: true, syncedAt: c.lastSync, counts: c.lastCounts, mode: performedIncremental ? 'incremental' : 'full' };
  } catch (e) {
    c.lastResult = 'error';
    c.lastError = e.message || String(e);
    saveConfig();
    return { success: false, error: c.lastError };
  } finally {
    inProgress = false;
  }
}

function queueAutoSync(reason) {
  const c = loadConfig();
  if (!c.autoSync || !c.enabled) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    performSync().catch(() => {});
  }, AUTO_SYNC_DEBOUNCE_MS);
}

function startAutoSync() {
  const c = loadConfig();
  if (periodicTimer) clearInterval(periodicTimer);
  if (c.autoSync && c.enabled) {
    setTimeout(() => performSync().catch(() => {}), 6000);
    periodicTimer = setInterval(() => {
      performSync().catch(() => {});
    }, PERIODIC_SYNC_MS);
  }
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

async function googleLogin(remember = true) {
  const http = require('http');
  const crypto = require('crypto');
  const c = loadConfig();
  const base = PRODUCTION_PORTAL;
  c.serverUrl = base;

  return new Promise((resolve) => {
    let settled = false;
    let localServer = null;
    let win = null;
    let timeoutTimer = null;
    const nonce = crypto.randomBytes(16).toString('hex');

    const done = (result) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (localServer) {
        try { localServer.close(); } catch (e) {}
        localServer = null;
      }
      if (win && !win.isDestroyed()) {
        try { win.destroy(); } catch (e) {}
        win = null;
      }
      resolve(result);
    };

    timeoutTimer = setTimeout(() => {
      done({ success: false, error: 'Google sign-in timed out. Please try again.' });
    }, 4 * 60 * 1000);

    const handleCallback = async (token, userRaw, receivedNonce) => {
      if (receivedNonce && receivedNonce !== nonce) {
        return { success: false, error: 'Security validation failed' };
      }
      if (!token) {
        return { success: false, error: 'No token received' };
      }
      try {
        const res = await finishGoogleLogin(c, base, token, userRaw, remember);
        done(res);
        return { success: true };
      } catch (err) {
        const msg = (err && err.message) || 'Failed to finish Google sign-in';
        done({ success: false, error: msg });
        return { success: false, error: msg };
      }
    };

    // 1. Ephemeral loopback HTTP server
    localServer = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const reqUrl = new URL(req.url, 'http://127.0.0.1');
      if (reqUrl.pathname === '/callback') {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', async () => {
            try {
              const data = JSON.parse(body || '{}');
              const result = await handleCallback(data.token, data.user, data.nonce);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify(result));
            } catch (e) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Invalid JSON payload' }));
            }
          });
          return;
        } else if (req.method === 'GET') {
          const token = reqUrl.searchParams.get('token');
          const userRaw = reqUrl.searchParams.get('user');
          const qNonce = reqUrl.searchParams.get('nonce');
          handleCallback(token, userRaw, qNonce);
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end('<!DOCTYPE html><html><body style="font-family:system-ui;text-align:center;padding:48px 16px;background:#0b0f19;color:#fff;"><h2>Authentication Successful!</h2><p style="color:#aaa;">You can close this tab and return to Invoix.</p></body></html>');
          return;
        }
      }
      res.writeHead(404);
      res.end();
    });

    localServer.on('error', () => {
      // Loopback port bind error fallback - navigation interceptor handles this
    });

    localServer.listen(0, '127.0.0.1', () => {
      const port = localServer.address().port;
      const targetUrl = `${base}/auth/desktop?port=${port}&nonce=${nonce}`;

      win = new BrowserWindow({
        width: 480,
        height: 620,
        title: 'Invoix — Sign in with Google',
        parent: mainWindowRef || undefined,
        modal: Boolean(mainWindowRef),
        autoHideMenuBar: true,
        resizable: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
        },
      });

      try {
        win.webContents.setUserAgent(
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
        );
      } catch (e) {}

      // Google Identity Services opens its consent flow in a popup. Show as child popup.
      try {
        win.webContents.setWindowOpenHandler(() => ({
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 480,
            height: 620,
            autoHideMenuBar: true,
            parent: win,
            modal: false,
            show: true,
            webPreferences: { nodeIntegration: false, contextIsolation: true },
          },
        }));
      } catch (e) {}

      // Navigation interceptor: catches callback redirect before rendering
      const intercept = (navUrl) => {
        try {
          if (!navUrl) return false;
          if (navUrl.includes('/auth/callback') || navUrl.startsWith('invoix-auth://')) {
            const parsed = new URL(navUrl.replace('invoix-auth://', 'http://localhost/'));
            const token = parsed.searchParams.get('token');
            const userRaw = parsed.searchParams.get('user');
            const qNonce = parsed.searchParams.get('nonce');
            if (token) {
              handleCallback(token, userRaw, qNonce);
            }
            return true;
          }
        } catch (e) {}
        return false;
      };

      win.webContents.on('will-navigate', (e, navUrl) => {
        if (intercept(navUrl)) e.preventDefault();
      });
      win.webContents.on('will-redirect', (e, navUrl) => {
        if (intercept(navUrl)) e.preventDefault();
      });

      win.on('closed', () => {
        if (!settled) {
          done({ success: false, error: 'Google sign-in was cancelled.' });
        }
      });

      win.loadURL(targetUrl).catch(() => {
        done({ success: false, error: 'Could not open sign-in page. Check your internet connection.' });
      });
    });
  });
}

async function finishGoogleLogin(c, base, token, userJson, remember = true) {
  let user = null;
  if (typeof userJson === 'object' && userJson !== null) {
    user = userJson;
  } else {
    try { user = JSON.parse(userJson); } catch (e) {}
  }
  const uid = user && user.userId ? user.userId : '';

  // Validate the token against the portal so we store a live session.
  try {
    const statusRes = await fetch(`${base}/api/sync/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!statusRes.ok) {
      return { success: false, error: 'Google sign-in did not produce a working session. Please try again.' };
    }
  } catch (e) {
    return { success: false, error: 'Could not verify the session with the web portal: ' + (e.message || String(e)) };
  }

  c.token = token;
  c.authMethod = 'google';
  c.username = uid;
  c.googleEmail = (user && user.email) || null;
  c.googleName = (user && user.name) || null;
  c.password = '';
  c.lastResult = null;
  c.lastError = null;
  c.rememberMe = remember !== false;
  saveConfig();
  if (!c.rememberMe) {
    // Memory-only session (remember unchecked): scrub secrets from disk so
    // the next launch asks for login again. In-memory token keeps this run.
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

module.exports = {
  loadConfig,
  saveSyncConfig,
  getStatus,
  performSync,
  queueAutoSync,
  startAutoSync,
  googleLogin,
  signOut,
  loginWithPassword,
  setRemember,
  logout,
  setMainWindow,
  PRODUCTION_PORTAL,
};
