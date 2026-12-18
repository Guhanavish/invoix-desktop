'use strict';

/**
 * Pure helpers for the Google Drive backup engine.
 *
 * Nothing in this file touches Electron, the filesystem or the network, so it
 * can be unit-tested with plain `node --test`.
 */

const crypto = require('crypto');

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const DRIVE_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive.file',
];
const BACKUP_FOLDER_NAME = 'Invoix Backups';
const SNAPSHOT_PREFIX = 'invoix-';
const SNAPSHOT_EXTENSION = '.invb';
const PROPOSAL_PREFIX = 'invoix-proposal-';
const KEY_FILE_PREFIX = 'invoix-key-';
const KEY_FILE_EXTENSION = '.json';
const CATALOG_FILENAME = 'invoix-catalog.invc';
const MAX_SNAPSHOTS = 10;

function base64url(buffer) {
  return Buffer.from(buffer)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function createPkcePair() {
  const verifier = base64url(crypto.randomBytes(48));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function buildAuthUrl({
  clientId,
  redirectUri,
  codeChallenge,
  state,
  nonce,
  loginHint,
  scopes = DRIVE_SCOPES,
  prompt = 'select_account consent',
}) {
  if (!clientId) throw new Error('A Google OAuth client id is required.');
  if (!redirectUri) throw new Error('A loopback redirect URI is required.');
  if (!codeChallenge) throw new Error('A PKCE code challenge is required.');
  if (!state) throw new Error('An OAuth state value is required.');

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    access_type: 'offline',
    prompt,
    include_granted_scopes: 'true',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
  });
  if (nonce) params.set('nonce', nonce);
  if (loginHint) params.set('login_hint', loginHint);
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

function parseIdToken(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) {
    throw oauthError('Google returned an ID token in an unexpected format.');
  }
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch (e) {
    throw oauthError('Google returned an ID token that could not be read.');
  }
}

/**
 * The ID token is received directly from Google's token endpoint over TLS, so
 * signature verification is not required (Google documents this explicitly for
 * the code-exchange flow). Audience, issuer, expiry and nonce must still be checked.
 */
function validateIdTokenClaims(claims, { clientId, nonce, now = Date.now() } = {}) {
  if (!claims || typeof claims !== 'object') throw oauthError('Google returned an empty ID token.');
  if (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') {
    throw oauthError('Google ID token issuer is not recognised.');
  }
  if (!clientId || claims.aud !== clientId) {
    throw oauthError('Google ID token was issued for a different application.');
  }
  if (!claims.exp || Number(claims.exp) * 1000 <= now) {
    throw oauthError('Google ID token has expired. Please try again.');
  }
  if (nonce && claims.nonce !== nonce) {
    throw oauthError('Google ID token nonce mismatch. Please try again.');
  }
  if (!claims.sub) throw oauthError('Google ID token is missing a subject.');
  return claims;
}

function parseTokenResponse(json, { now = Date.now(), requireRefresh = false } = {}) {
  if (!json || typeof json !== 'object') throw oauthError('Google returned an empty token response.');
  if (!json.access_token) throw oauthError(json.error_description || 'Google did not return an access token.');
  if (requireRefresh && !json.refresh_token) {
    throw oauthError(
      'Google did not return a long-lived Drive token. Remove Invoix from your Google account permissions and connect again.'
    );
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token || null,
    expiresAt: now + (Number(json.expires_in) || 3600) * 1000,
    scope: json.scope || '',
    idToken: json.id_token || null,
    tokenType: json.token_type || 'Bearer',
  };
}

function oauthError(message, code = 'E_DRIVE_OAUTH') {
  const err = new Error(message);
  err.code = code;
  return err;
}

function snapshotName(date = new Date()) {
  const iso = new Date(date).toISOString();
  const compact = iso
    .replace(/Z$/, '')
    .replace(/[-:]/g, '')
    .replace('T', '-')
    .replace('.', '-');
  return `${SNAPSHOT_PREFIX}${compact}${SNAPSHOT_EXTENSION}`;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function isSqliteBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return false;
  return buffer.subarray(0, 16).toString('binary') === 'SQLite format 3\u0000';
}

function isProposalFile(file) {
  if (!file || !file.id) return false;
  const props = file.appProperties || {};
  if (props.app && props.app !== 'invoix') return false;
  if (props.kind === 'proposal') return true;
  const name = String(file.name || '');
  return name.startsWith(PROPOSAL_PREFIX) && (name.endsWith(SNAPSHOT_EXTENSION) || name.includes(SNAPSHOT_EXTENSION));
}

function proposalStatus(file) {
  if (!file) return 'pending';
  const props = file.appProperties || {};
  if (props.status) return props.status;
  const name = String(file.name || '');
  if (name.includes('.accepted.')) return 'accepted';
  if (name.includes('.rejected.')) return 'rejected';
  return 'pending';
}

function proposalName(date = new Date(), deviceId = 'web', status = 'pending') {
  const iso = new Date(date).toISOString();
  const compact = iso
    .replace(/Z$/, '')
    .replace(/[-:]/g, '')
    .replace('T', '-')
    .replace('.', '-');
  const statusPart = status === 'pending' ? '' : `.${status}`;
  return `${PROPOSAL_PREFIX}${compact}-${deviceId}${statusPart}${SNAPSHOT_EXTENSION}`;
}

function isSnapshotFile(file) {
  if (!file || !file.id) return false;
  const props = file.appProperties || {};
  if (props.app && props.app !== 'invoix') return false;
  if (props.kind === 'proposal') return false;
  if (props.kind && props.kind !== 'snapshot') return false;
  const name = String(file.name || '');
  if (name.startsWith(PROPOSAL_PREFIX)) return false;
  if (name.endsWith(SNAPSHOT_EXTENSION)) return true;
  return props.kind === 'snapshot';
}

function isKeyFile(file) {
  if (!file || !file.id || file.trashed === true) return false;
  const props = file.appProperties || {};
  if (props.app && props.app !== 'invoix') return false;
  if (props.kind && props.kind !== 'key') return false;
  const name = String(file.name || '');
  return (
    name.startsWith(KEY_FILE_PREFIX) && name.endsWith(KEY_FILE_EXTENSION)
  );
}

function isCatalogFile(file) {
  if (!file || !file.id || file.trashed === true) return false;
  const props = file.appProperties || {};
  if (props.app && props.app !== 'invoix') return false;
  if (props.kind === 'catalog') return true;
  if (props.kind && props.kind !== 'catalog') return false;
  return String(file.name || '') === CATALOG_FILENAME;
}

function catalogFiles(files) {
  return (Array.isArray(files) ? files : []).filter(isCatalogFile);
}

function sortCatalogsNewestFirst(files) {
  return [...catalogFiles(files)].sort((a, b) => {
    const at = Date.parse(a.modifiedTime || a.createdTime || 0) || 0;
    const bt = Date.parse(b.modifiedTime || b.createdTime || 0) || 0;
    if (bt !== at) return bt - at;
    return String(b.id).localeCompare(String(a.id));
  });
}

function snapshotFiles(files) {
  return (Array.isArray(files) ? files : []).filter(isSnapshotFile);
}

function proposalFiles(files) {
  return (Array.isArray(files) ? files : []).filter(isProposalFile);
}

function keyFiles(files) {
  return (Array.isArray(files) ? files : []).filter(isKeyFile);
}

function sortProposalsNewestFirst(files) {
  return [...proposalFiles(files)].sort((a, b) => {
    const at = Date.parse(a.createdTime || a.modifiedTime || 0) || 0;
    const bt = Date.parse(b.createdTime || b.modifiedTime || 0) || 0;
    if (bt !== at) return bt - at;
    return String(b.id).localeCompare(String(a.id));
  });
}

/** Newest first, using Drive's server-side createdTime (immune to clock skew). */
function sortSnapshotsNewestFirst(files) {
  return [...snapshotFiles(files)].sort((a, b) => {
    const at = Date.parse(a.createdTime || a.modifiedTime || 0) || 0;
    const bt = Date.parse(b.createdTime || b.modifiedTime || 0) || 0;
    if (bt !== at) return bt - at;
    return String(b.id).localeCompare(String(a.id));
  });
}

function sortKeyFilesNewestFirst(files) {
  return [...keyFiles(files)].sort((a, b) => {
    const at = Date.parse(a.modifiedTime || a.createdTime || 0) || 0;
    const bt = Date.parse(b.modifiedTime || b.createdTime || 0) || 0;
    if (bt !== at) return bt - at;
    return String(b.id).localeCompare(String(a.id));
  });
}

/** IDs that fall outside the retention window and should be deleted. */
function selectPruneIds(files, keep = MAX_SNAPSHOTS) {
  const limit = Math.max(1, Number(keep) || MAX_SNAPSHOTS);
  return sortSnapshotsNewestFirst(files)
    .slice(limit)
    .map((file) => file.id);
}

/**
 * Decide whether the newest remote snapshot was written by another device (or
 * changed remotely) since this device last backed up.
 *
 * Returns null when there is no conflict.
 */
function detectConflict({ state, newest, deviceId }) {
  if (!newest) return null;

  const remoteDevice = (newest.appProperties && newest.appProperties.deviceId) || '';
  const lastFileId = state && state.lastFileId;

  if (!lastFileId) {
    // First backup on this device. If Drive already holds a snapshot from a
    // different device, never overwrite it silently.
    if (remoteDevice && deviceId && remoteDevice !== deviceId) {
      return { reason: 'other-device', file: newest };
    }
    return null;
  }

  if (newest.id !== lastFileId) {
    return { reason: 'other-device', file: newest };
  }

  const lastRevision = state && state.lastRevisionId;
  const remoteRevision = newest.headRevisionId;
  if (lastRevision && remoteRevision && lastRevision !== remoteRevision) {
    return { reason: 'remote-change', file: newest };
  }

  return null;
}

function buildMultipartBody(metadata, content, boundary) {
  const b = boundary || `invoix-${crypto.randomBytes(16).toString('hex')}`;
  const head = Buffer.from(
    `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${b}\r\nContent-Type: application/octet-stream\r\n\r\n`,
    'utf8'
  );
  const tail = Buffer.from(`\r\n--${b}--\r\n`, 'utf8');
  return { body: Buffer.concat([head, content, tail]), contentType: `multipart/related; boundary=${b}` };
}

function mapDriveError(status, body, fallback) {
  const reason =
    (body && body.error && body.error.errors && body.error.errors[0] && body.error.errors[0].reason) ||
    (body && body.error && body.error.status) ||
    '';
  const text = `${reason} ${(body && body.error && body.error.message) || ''}`;

  let code = 'E_DRIVE_API';
  if (status === 401) code = 'E_DRIVE_REAUTH';
  else if (status === 403 && /quota|storageQuota|insufficient/i.test(text)) code = 'E_DRIVE_QUOTA';
  else if (status === 404) code = 'E_DRIVE_NOT_FOUND';
  else if (status === 429) code = 'E_DRIVE_RATE_LIMIT';
  else if (status >= 500) code = 'E_DRIVE_NETWORK';

  const err = new Error(
    (body && body.error && body.error.message) || fallback || `Google Drive request failed (HTTP ${status}).`
  );
  err.code = code;
  err.status = status;
  return err;
}

function friendlyDriveError(err) {
  if (!err) return 'Google Drive backup failed.';
  switch (err.code) {
    case 'E_DRIVE_NOT_CONFIGURED':
      return 'Google Drive is not configured in this build.';
    case 'E_DRIVE_NOT_CONNECTED':
      return 'Connect Google Drive first.';
    case 'E_DRIVE_REAUTH':
      return 'Google Drive access expired. Reconnect your Google account.';
    case 'E_DRIVE_QUOTA':
      return 'Your Google Drive is out of space. Free some space and try again.';
    case 'E_DRIVE_NOT_FOUND':
      return 'The backup was not found in Google Drive.';
    case 'E_DRIVE_RATE_LIMIT':
      return 'Google Drive is rate-limiting requests. Try again in a minute.';
    case 'E_DRIVE_NETWORK':
      return 'Could not reach Google Drive. Check your internet connection.';
    case 'E_BACKUP_AUTH':
      return 'Wrong backup passphrase, or the backup file is corrupted.';
    case 'E_BACKUP_FORMAT':
      return 'The file in Google Drive is not a valid Invoix backup.';
    case 'E_BACKUP_NOT_DB':
      return 'The backup does not contain an Invoix database.';
    case 'E_BACKUP_NEWER':
      return 'This backup was created by a newer version of Invoix. Update the app first.';
    case 'E_BACKUP_CORRUPT':
      return 'The backup failed its integrity check and was not restored.';
    case 'E_DRIVE_NO_SUB':
      return 'Google did not return a stable account id. Disconnect and connect Google Drive again.';
    case 'E_KEY_FILE_AUTH':
      return 'This sync-key file belongs to a different Google account, or it was tampered with.';
    case 'E_KEY_FILE_FORMAT':
      return 'The sync-key file in Google Drive is not valid.';
    case 'E_KEY_FILE_MISMATCH':
      return 'The sync-key file does not match its key. Use the key shown in Settings.';
    case 'E_SYNC_KEY_FORMAT':
      return 'That is not a valid Invoix sync key.';
    case 'E_SYNC_KEY_REQUIRED':
      return 'Enter your Invoix sync key.';
    case 'E_DRIVE_KEY_CONFLICT':
      return 'Google Drive holds a different sync key. Choose which key to keep.';
    case 'E_VAULT_RECOVERY_REQUIRED':
      return 'Enter your Invoix Recovery Key (or Sync Key) to unlock this encrypted Google Drive vault.';
    case 'E_CATALOG_CONFLICT':
      return 'Your Drive catalog was updated from another device. Refresh and review before publishing.';
    default:
      return err.message || 'Google Drive backup failed.';
  }
}

module.exports = {
  GOOGLE_AUTH_URL,
  GOOGLE_TOKEN_URL,
  GOOGLE_REVOKE_URL,
  DRIVE_SCOPES,
  BACKUP_FOLDER_NAME,
  SNAPSHOT_PREFIX,
  SNAPSHOT_EXTENSION,
  KEY_FILE_PREFIX,
  KEY_FILE_EXTENSION,
  CATALOG_FILENAME,
  MAX_SNAPSHOTS,
  base64url,
  createPkcePair,
  buildAuthUrl,
  parseIdToken,
  validateIdTokenClaims,
  parseTokenResponse,
  oauthError,
  snapshotName,
  sha256,
  isSqliteBuffer,
  PROPOSAL_PREFIX,
  isSnapshotFile,
  isProposalFile,
  proposalStatus,
  proposalName,
  isKeyFile,
  isCatalogFile,
  snapshotFiles,
  proposalFiles,
  keyFiles,
  catalogFiles,
  sortSnapshotsNewestFirst,
  sortProposalsNewestFirst,
  sortKeyFilesNewestFirst,
  sortCatalogsNewestFirst,
  selectPruneIds,
  detectConflict,
  buildMultipartBody,
  mapDriveError,
  friendlyDriveError,
};
