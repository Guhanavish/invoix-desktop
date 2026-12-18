'use strict';

/**
 * Google OAuth 2.0 for a Desktop client, using PKCE and a loopback redirect.
 *
 * The consent screen opens in the user's normal browser, so Google cookies and
 * 2FA work exactly as they do on the web. The authorization code is delivered
 * to an ephemeral server bound to 127.0.0.1, then exchanged for tokens. No
 * browser window is embedded in the app and no token ever reaches Invoix
 * servers.
 */

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const {
  GOOGLE_TOKEN_URL,
  GOOGLE_REVOKE_URL,
  DRIVE_SCOPES,
  createPkcePair,
  buildAuthUrl,
  parseTokenResponse,
  parseIdToken,
  validateIdTokenClaims,
  oauthError,
} = require('./drive-logic');

const AUTH_TIMEOUT_MS = 5 * 60 * 1000;
const CALLBACK_PATH = '/oauth2callback';
const CONFIG_FILENAME = 'oauth-config.json';

// Google requires an exact redirect URI for a Web application OAuth client.
// These three loopback ports are registered once and reused by every install.
const AUTH_PORTS = Object.freeze([42813, 42814, 42815]);

function readConfigFile(file, { allowSecret = false, allowInstalledSecret = false } = {}) {
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const installed = Boolean(parsed.clientType === 'installed' || parsed.installed);
    const clientId = parsed.clientId || parsed.installed?.client_id || parsed.web?.client_id;
    if (!clientId) return null;
    // Google's downloaded installed-app JSON uses client_secret; our public
    // config uses the same snake_case key. Installed-app secrets are explicitly
    // non-confidential, so they may ship with a public/PKC client. Web client
    // secrets remain dev-only and are never read in packaged builds.
    const secret = parsed.clientSecret || parsed.client_secret || parsed.installed?.client_secret;
    return {
      clientId: String(clientId).trim(),
      clientType: installed ? 'installed' : 'web',
      clientSecret: (allowSecret || (allowInstalledSecret && installed)) && secret
        ? String(secret).trim()
        : '',
    };
  } catch (e) {
    return null;
  }
}

/**
 * Credentials are resolved without shipping confidential secrets in packaged builds:
 *   1. INVOIX_GOOGLE_CLIENT_ID (plus optional INVOIX_GOOGLE_CLIENT_SECRET in local dev)
 *   2. oauth-config.public.json (clientId only — safe for public PKCE)
 *   3. google-drive-oauth.json in app resources (clientId only)
 *   4. oauth-config.json beside this module in unpackaged local dev ONLY (never in packaged builds)
 */
function loadOAuthClientConfig({ moduleDir = __dirname, resourcesPath, isPackaged = false } = {}) {
  const envId = process.env.INVOIX_GOOGLE_CLIENT_ID;
  if (envId) {
    return {
      clientId: String(envId).trim(),
      clientSecret: !isPackaged && process.env.INVOIX_GOOGLE_CLIENT_SECRET
        ? String(process.env.INVOIX_GOOGLE_CLIENT_SECRET).trim()
        : '',
    };
  }

  const publicLocal = readConfigFile(path.join(moduleDir, 'oauth-config.public.json'), {
    allowSecret: false,
    allowInstalledSecret: true,
  });
  if (publicLocal) return publicLocal;

  if (resourcesPath) {
    const packaged = readConfigFile(path.join(resourcesPath, 'google-drive-oauth.json'), {
      allowSecret: false,
      allowInstalledSecret: true,
    });
    if (packaged) return packaged;
  }

  // Packaged desktop builds NEVER read confidential web clientSecret from disk
  const local = readConfigFile(path.join(moduleDir, CONFIG_FILENAME), { allowSecret: !isPackaged });
  if (local) return local;

  return null;
}

function requireConfig(config) {
  if (!config || !config.clientId) {
    throw oauthError(
      'Google Drive backup is not configured in this build. Add the Desktop OAuth client credentials and rebuild.',
      'E_DRIVE_NOT_CONFIGURED'
    );
  }
  return config;
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function successPage(message) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Invoix — Google Authorization</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    background: #0e0f12; color: #f8fafc; }
  main { max-width: 440px; padding: 48px 32px; text-align: center; background: #16181d;
    border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; box-shadow: 0 20px 40px rgba(0,0,0,0.4); }
  .logo { width: 44px; height: 44px; border-radius: 11px; background: linear-gradient(135deg, #f59e0b, #d97706);
    display: inline-grid; place-items: center; margin-bottom: 20px; box-shadow: 0 8px 24px rgba(245, 158, 11, 0.35); }
  .badge { width: 56px; height: 56px; border-radius: 50%; background: #10291f;
    color: #34d399; display: grid; place-items: center; margin: 0 auto 18px;
    font-size: 26px; font-weight: 700; border: 1.5px solid rgba(52, 211, 153, 0.3); }
  h1 { font-size: 21px; font-weight: 700; margin: 0 0 10px; color: #fff; letter-spacing: -0.02em; }
  p { margin: 0 0 16px; color: #94a3b8; line-height: 1.6; font-size: 14px; }
  .sub { font-size: 12px; color: #64748b; font-family: monospace; }
</style>
<script>
  setTimeout(() => {
    try { window.close(); } catch(e) {}
  }, 2200);
</script>
</head>
<body>
  <main>
    <div class="logo">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
        <polyline points="14 2 14 8 20 8"></polyline>
      </svg>
    </div>
    <div class="badge">✓</div>
    <h1>${escapeHtml(message.title)}</h1>
    <p>${escapeHtml(message.body)}</p>
    <div class="sub">You may now close this browser tab and return to Invoix.</div>
  </main>
</body></html>`;
}

function errorPage(message) {
  return successPage({ title: 'Connection cancelled', body: message })
    .replace('<div class="badge">✓</div>', '<div class="badge" style="background:#3a1414;color:#f87171;border-color:rgba(248,113,113,0.3)">!</div>')
    .replace('<h1>Connection cancelled</h1>', '<h1 style="color:#fca5a5">Connection cancelled</h1>');
}

function listenOnPort(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      // Port 0 asks the OS for a free port; report the real one.
      const bound = server.address();
      resolve(bound && bound.port ? bound.port : port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

async function listenOnPorts(server, ports = AUTH_PORTS) {
  let lastError = null;
  for (const port of ports) {
    try {
      return await listenOnPort(server, port);
    } catch (err) {
      lastError = err;
      if (err && err.code !== 'EADDRINUSE') break;
    }
  }
  const detail = lastError && lastError.code === 'EADDRINUSE'
    ? `Ports ${ports.join(', ')} are all in use. Close the other Invoix sign-in window and try again.`
    : 'Could not start the local Google sign-in listener.';
  throw oauthError(detail, 'E_DRIVE_OAUTH');
}

async function exchangeCode({ config, code, redirectUri, codeVerifier, fetchImpl = fetch }) {
  const body = new URLSearchParams({
    client_id: config.clientId,
    code,
    code_verifier: codeVerifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });
  if (config.clientSecret) body.set('client_secret', config.clientSecret);

  let response;
  try {
    response = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(30 * 1000),
    });
  } catch (e) {
    throw oauthError('Could not reach Google to finish sign-in. Check your internet connection.', 'E_DRIVE_NETWORK');
  }

  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = json.error_description || json.error || `HTTP ${response.status}`;
    if (/client_secret\s+is\s+missing/i.test(detail)) {
      throw oauthError(
        'This Google Client ID is a Web application client requiring a client secret. Switch desktop OAuth to an Installed / Desktop app Client ID in the same Google Cloud Console project for secretless PKCE.',
        'E_DRIVE_OAUTH_CLIENT_TYPE'
      );
    }
    throw oauthError(`Google rejected the Drive sign-in: ${detail}`, 'E_DRIVE_OAUTH');
  }
  return parseTokenResponse(json, { requireRefresh: true });
}

/**
 * Run the full authorization-code + PKCE flow.
 *
 * @param {object} options
 * @param {{clientId: string, clientSecret?: string}} options.config
 * @param {(url: string) => Promise<void>} options.openExternal
 * @param {string} [options.loginHint]
 * @param {number} [options.timeoutMs]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {AbortSignal} [options.signal] Cancels the flow and closes the loopback server.
 * @returns {Promise<{accessToken, refreshToken, expiresAt, scope, idToken, claims}>}
 */
async function authorize({
  config,
  openExternal,
  loginHint,
  timeoutMs = AUTH_TIMEOUT_MS,
  fetchImpl = fetch,
  ports = AUTH_PORTS,
  signal = null,
} = {}) {
  const client = requireConfig(config);
  if (typeof openExternal !== 'function') {
    throw oauthError('Cannot open the system browser.', 'E_DRIVE_OAUTH');
  }

  const cancelledError = () => oauthError('Google Drive sign-in was cancelled.', 'E_DRIVE_CANCELLED');

  const { verifier, challenge } = createPkcePair();
  const state = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  let settled = false;
  let server = null;
  let timer = null;
  let removeAbortListener = null;
  let rejectCancelled = null;

  const settle = () => {
    if (settled) return false;
    settled = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (removeAbortListener) {
      try { removeAbortListener(); } catch (e) {}
      removeAbortListener = null;
    }
    if (server) {
      try { server.close(); } catch (e) {}
    }
    return true;
  };

  const callback = new Promise((resolve, reject) => {
    server = http.createServer(async (req, res) => {
      let url;
      try {
        url = new URL(req.url, 'http://127.0.0.1');
      } catch (e) {
        res.writeHead(400).end('Bad request');
        return;
      }
      if (url.pathname !== CALLBACK_PATH) {
        res.writeHead(404).end('Not found');
        return;
      }

      const reply = (status, html) => {
        // After cancel/timeout the socket may already be gone; never write to it.
        if (settled) {
          try { res.end(); } catch (e) {}
          return;
        }
        res.writeHead(status, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Connection': 'close',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        });
        res.end(html);
      };

      const returnedState = url.searchParams.get('state') || '';
      if (!returnedState || returnedState !== state) {
        reply(400, errorPage('The security check failed. Please start again from Invoix.'));
        settle();
        reject(oauthError('Google sign-in security check failed. Please try again.', 'E_DRIVE_OAUTH'));
        return;
      }

      const error = url.searchParams.get('error');
      if (error) {
        const message =
          error === 'access_denied'
            ? 'You cancelled the Google Drive permission request.'
            : `Google returned an error: ${error}`;
        reply(200, errorPage(message));
        settle();
        reject(oauthError(message, 'E_DRIVE_OAUTH'));
        return;
      }

      const code = url.searchParams.get('code');
      if (!code) {
        reply(400, errorPage('Google did not return an authorization code.'));
        settle();
        reject(oauthError('Google did not return an authorization code.', 'E_DRIVE_OAUTH'));
        return;
      }

      const redirectUri = `http://127.0.0.1:${server.address().port}${CALLBACK_PATH}`;
      try {
        const tokens = await exchangeCode({
          config: client,
          code,
          redirectUri,
          codeVerifier: verifier,
          fetchImpl,
        });
        const claims = tokens.idToken ? parseIdToken(tokens.idToken) : null;
        if (claims) validateIdTokenClaims(claims, { clientId: client.clientId, nonce });
        reply(200, successPage({
          title: 'Google Drive connected',
          body: 'You can close this tab and return to Invoix.',
        }));
        settle();
        resolve({ ...tokens, claims });
      } catch (err) {
        reply(400, errorPage(err.message || 'Could not finish sign-in.'));
        settle();
        reject(err);
      }
    });
  });

  // Cancellation: settle() tears down the loopback server, the timeout and the
  // abort listener exactly once, whichever side (callback, timeout, cancel) wins.
  const cancelled = new Promise((_, reject) => {
    rejectCancelled = reject;
  });
  // The race below may never run if we throw earlier; keep it handled either way.
  cancelled.catch(() => {});
  if (signal) {
    if (signal.aborted) {
      settle();
      throw cancelledError();
    }
    const onAbort = () => {
      if (settle() && rejectCancelled) rejectCancelled(cancelledError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    removeAbortListener = () => signal.removeEventListener('abort', onAbort);
  }

  let port;
  try {
    port = await listenOnPorts(server, ports);
  } catch (err) {
    settle();
    throw err;
  }
  if (settled) {
    // Cancelled while the listener was still binding: make sure the now-open
    // socket is closed too, then report the cancellation.
    try { server.close(); } catch (e) {}
    throw cancelledError();
  }
  const redirectUri = `http://127.0.0.1:${port}${CALLBACK_PATH}`;
  const authUrl = buildAuthUrl({
    clientId: client.clientId,
    redirectUri,
    codeChallenge: challenge,
    state,
    nonce,
    loginHint,
    scopes: DRIVE_SCOPES,
  });

  let timeoutReject = null;
  const timeout = new Promise((_, reject) => {
    timeoutReject = reject;
  });

  timer = setTimeout(() => {
    if (settle() && timeoutReject) {
      timeoutReject(oauthError('Google Drive sign-in timed out. Please try again.', 'E_DRIVE_OAUTH'));
    }
  }, timeoutMs);

  try {
    await openExternal(authUrl);
  } catch (e) {
    settle();
    throw oauthError('Could not open your browser for Google sign-in.', 'E_DRIVE_OAUTH');
  }
  if (settled) throw cancelledError();

  return Promise.race([callback, timeout, cancelled]).finally(() => {
    if (!settled) settle();
  });
}

async function refreshAccessToken({ config, refreshToken, fetchImpl = fetch } = {}) {
  const client = requireConfig(config);
  if (!refreshToken) {
    throw oauthError('Connect Google Drive first.', 'E_DRIVE_NOT_CONNECTED');
  }

  const body = new URLSearchParams({
    client_id: client.clientId,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  if (client.clientSecret) body.set('client_secret', client.clientSecret);

  let response;
  try {
    response = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(30 * 1000),
    });
  } catch (e) {
    throw oauthError('Could not reach Google Drive. Check your internet connection.', 'E_DRIVE_NETWORK');
  }

  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (json.error === 'invalid_grant') {
      throw oauthError(
        'Google Drive access was revoked or expired. Reconnect your Google account.',
        'E_DRIVE_REAUTH'
      );
    }
    throw oauthError(
      json.error_description || json.error || `Google rejected the token refresh (HTTP ${response.status}).`,
      'E_DRIVE_OAUTH'
    );
  }

  return parseTokenResponse(json, { requireRefresh: false });
}

async function revokeToken({ token, fetchImpl = fetch } = {}) {
  if (!token) return false;
  try {
    const response = await fetchImpl(GOOGLE_REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(15 * 1000),
    });
    return response.ok;
  } catch (e) {
    return false;
  }
}

module.exports = {
  AUTH_TIMEOUT_MS,
  CALLBACK_PATH,
  CONFIG_FILENAME,
  AUTH_PORTS,
  loadOAuthClientConfig,
  listenOnPorts,
  authorize,
  exchangeCode,
  refreshAccessToken,
  revokeToken,
  successPage,
  errorPage,
};
