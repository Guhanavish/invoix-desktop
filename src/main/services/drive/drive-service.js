'use strict';

/**
 * Google Drive backup service.
 *
 * Owns the OAuth session, the per-user sync key, the encrypted snapshot format,
 * retention, conflict detection and restore. All accounting data goes to a
 * folder in the user's own Google Drive; Invoix servers are not involved.
 *
 * The sync key is generated once per Google account, sealed with Windows DPAPI
 * on this PC, and wrapped for the account in `invoix-key-<keyId>.json` inside
 * the same Drive folder. The web app unwraps that file with the Google ID-token
 * subject after the user signs in, so no key or plaintext reaches a server.
 */

const { app, shell, BrowserWindow } = require('electron');
const core = require('../../../../packages/invoix-core/src');
const { CURRENT_SCHEMA_VERSION } = require('../../../../packages/invoix-core/src/accounting/migration');
const database = require('../../database');
const { DriveClient } = require('./drive-client');
const { authorize, refreshAccessToken, revokeToken, loadOAuthClientConfig } = require('./oauth');
const {
  sealBackup,
  openBackup,
  parseEnvelope,
  isV2Envelope,
  isSqliteBuffer,
} = require('./backup-envelope');
const {
  generateSyncKey,
  formatSyncKey,
  parseSyncKey,
  syncKeyFingerprint,
  syncKeyId,
  maskSyncKey,
} = require('./sync-key');
const {
  wrapSyncKey,
  unwrapSyncKey,
  serializeKeyFile,
  parseKeyFile,
  keyFileName,
  keyFileMatches,
} = require('./key-file');
const {
  MAX_SNAPSHOTS,
  snapshotName,
  sha256,
  sortSnapshotsNewestFirst,
  sortProposalsNewestFirst,
  sortKeyFilesNewestFirst,
  proposalStatus,
  selectPruneIds,
  detectConflict,
  friendlyDriveError,
} = require('./drive-logic');
const driveState = require('./drive-state');

const DEBOUNCE_MS = 30 * 1000;
const SAFETY_NET_MS = 15 * 60 * 1000;
const STARTUP_DELAY_MS = 6 * 1000;
const QUIT_FLUSH_MS = 5 * 1000;
const RESTART_DELAY_MS = 900;
const KEY_FILE_APP = Object.freeze({ app: 'invoix', kind: 'key' });

let accessToken = null;
let accessTokenExpiresAt = 0;
let tokenRefreshPromise = null;
let oauthConfigCache;
let clientCache = null;

let debounceTimer = null;
let safetyTimer = null;
let startupTimer = null;
let pendingReason = null;
let backupPromise = null;

function oauthConfig() {
  const state = driveState.loadState();
  if (state.customClientId) {
    let secret = '';
    if (state.customClientSecretEnc) {
      try {
        secret = driveState.decryptSecret(state.customClientSecretEnc) || '';
      } catch (e) {}
    }
    return {
      clientId: state.customClientId,
      clientSecret: secret,
      isCustom: true,
    };
  }
  if (oauthConfigCache !== undefined) return oauthConfigCache;
  oauthConfigCache = loadOAuthClientConfig({
    moduleDir: __dirname,
    resourcesPath: app?.isPackaged ? process.resourcesPath : undefined,
  });
  return oauthConfigCache;
}

function isConfigured() {
  const cfg = oauthConfig();
  return Boolean(cfg && cfg.clientId);
}

function isConfiguredForTokenExchange() {
  const cfg = oauthConfig();
  return Boolean(cfg && cfg.clientId && cfg.clientSecret);
}

function getClient() {
  if (!clientCache) {
    clientCache = new DriveClient({ getAccessToken });
  }
  return clientCache;
}

function clearAccessToken() {
  accessToken = null;
  accessTokenExpiresAt = 0;
  tokenRefreshPromise = null;
}

async function getAccessToken(forceRefresh = false) {
  if (accessToken && !forceRefresh && accessTokenExpiresAt - 60_000 > Date.now()) {
    return accessToken;
  }

  if (tokenRefreshPromise) return tokenRefreshPromise;

  tokenRefreshPromise = (async () => {
    const state = driveState.loadState();
    if (!state.connected || !state.refreshTokenEnc) {
      const err = new Error('Connect Google Drive first.');
      err.code = 'E_DRIVE_NOT_CONNECTED';
      throw err;
    }

    const refresh = driveState.decryptSecret(state.refreshTokenEnc);
    if (!refresh) {
      const err = new Error('Google Drive access expired. Reconnect your Google account.');
      err.code = 'E_DRIVE_REAUTH';
      throw err;
    }

    let tokens;
    try {
      tokens = await refreshAccessToken({ config: oauthConfig(), refreshToken: refresh });
    } catch (err) {
      if (err.code === 'E_DRIVE_REAUTH') {
        driveState.updateState((s) => {
          s.connected = false;
          s.refreshTokenEnc = null;
          s.paused = true;
          s.pauseReason = 'reconnect';
          s.lastError = err.message;
          s.lastResult = 'error';
          return s;
        });
        clearAccessToken();
        notify();
      }
      throw err;
    }

    accessToken = tokens.accessToken;
    accessTokenExpiresAt = tokens.expiresAt;
    if (tokens.refreshToken) {
      try {
        const sealed = driveState.encryptSecret(tokens.refreshToken);
        driveState.updateState((s) => {
          s.refreshTokenEnc = sealed;
          return s;
        });
      } catch (e) {}
    }
    return accessToken;
  })();

  try {
    return await tokenRefreshPromise;
  } finally {
    tokenRefreshPromise = null;
  }
}

function notify() {
  const payload = { type: 'drive-status', status: getStatus() };
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('drive:event', payload);
    }
  } catch (e) {}
}

function getStatus() {
  const state = driveState.loadState();
  return {
    configured: isConfigured(),
    tokenExchangeConfigured: isConfiguredForTokenExchange(),
    isCustomClient: Boolean(state.customClientId),
    customClientId: state.customClientId || null,
    connected: Boolean(state.connected && state.refreshTokenEnc),
    email: state.email,
    name: state.name,
    folderId: state.folderId,
    deviceId: state.deviceId,
    deviceName: state.deviceName,
    autoBackup: state.autoBackup,
    paused: state.paused,
    pauseReason: state.pauseReason,
    conflict: state.conflict,
    hasSyncKey: Boolean(state.syncKeyEnc),
    keyId: state.keyId,
    keyFingerprint: state.keyFingerprint,
    keyFileId: state.keyFileId,
    keyFileUpdatedAt: state.keyFileUpdatedAt,
    keyConflict: state.keyConflict,
    requireSyncKeyOnLaunch: Boolean(state.requireSyncKeyOnLaunch),
    keystoreAvailable: driveState.isKeystoreAvailable(),
    lastBackupAt: state.lastBackupAt,
    lastFileId: state.lastFileId,
    lastSnapshotId: state.lastSnapshotId,
    lastSize: state.lastSize,
    lastResult: state.lastResult,
    lastError: state.lastError,
    lastRestoredAt: state.lastRestoredAt,
    lastProposalCheckAt: state.lastProposalCheckAt,
    pendingProposalCount: state.pendingProposalCount,
    connectedAt: state.connectedAt,
    inProgress: Boolean(backupPromise),
  };
}

function getBackupHealth() {
  const state = driveState.loadState();
  if (!isConfigured()) {
    return { status: 'red', tooltip: 'Google Drive backup is not configured in this build.' };
  }
  if (!state.connected || !state.refreshTokenEnc) {
    return { status: 'red', tooltip: 'Google Drive backup is not connected. Open Settings → Backup & Sync.' };
  }
  if (state.keyConflict) {
    return { status: 'amber', tooltip: 'Google Drive holds a different sync key. Review it in Settings → Backup & Sync.' };
  }
  if (state.paused && state.pauseReason === 'conflict') {
    return { status: 'amber', tooltip: 'A newer backup from another device is waiting in Google Drive.' };
  }
  if (state.paused && state.pauseReason === 'reconnect') {
    return { status: 'amber', tooltip: 'Reconnect Google Drive to resume backups.' };
  }

  const health = core.syncHealth.computeBackupHealth({
    lastLocalBackupAt: null,
    lastSyncAt: state.lastBackupAt,
    lastSyncOk: state.lastResult !== 'error',
    lastError: state.lastError,
  });
  return { ...health, tooltip: `Google Drive: ${health.tooltip}` };
}

function requireConnected() {
  const state = driveState.loadState();
  if (!state.connected || !state.refreshTokenEnc) {
    const err = new Error('Connect Google Drive first.');
    err.code = 'E_DRIVE_NOT_CONNECTED';
    throw err;
  }
  return state;
}

function requireSub(state = driveState.loadState()) {
  if (!state.sub) {
    const err = new Error('Google did not return a stable account id. Reconnect Google Drive.');
    err.code = 'E_DRIVE_NO_SUB';
    throw err;
  }
  return state.sub;
}

function localSyncKey() {
  const state = driveState.loadState();
  if (!state.syncKeyEnc) return null;
  try {
    return parseSyncKey(driveState.decryptSecret(state.syncKeyEnc));
  } catch (e) {
    return null;
  }
}

function storeSyncKey(key, extra = {}) {
  const sealed = driveState.encryptSecret(formatSyncKey(key));
  driveState.updateState((s) => {
    s.syncKeyEnc = sealed;
    s.keyId = syncKeyId(key);
    s.keyFingerprint = syncKeyFingerprint(key);
    if (extra.keyFileId) s.keyFileId = extra.keyFileId;
    if (extra.keyFileUpdatedAt) s.keyFileUpdatedAt = extra.keyFileUpdatedAt;
    if (extra.createdAt) s.keyCreatedAt = extra.createdAt;
    return s;
  });
}

function keySummary(key) {
  if (!key) return null;
  return {
    keyId: syncKeyId(key),
    keyFingerprint: syncKeyFingerprint(key),
    masked: maskSyncKey(key),
  };
}

async function folderIdFor(state) {
  if (state.folderId) return state.folderId;
  const folder = await getClient().ensureFolder();
  driveState.updateState((s) => {
    s.folderId = folder.id;
    return s;
  });
  return folder.id;
}

function summarizeSnapshot(file) {
  const props = file.appProperties || {};
  return {
    id: file.id,
    name: file.name,
    createdAt: file.createdTime || props.createdAt || null,
    modifiedAt: file.modifiedTime || null,
    size: Number(file.size || 0),
    deviceId: props.deviceId || '',
    deviceName: props.deviceName || 'Another device',
    schemaVersion: props.schemaVersion ? Number(props.schemaVersion) : null,
    keyId: props.keyId || null,
    keyFingerprint: props.keyFingerprint || null,
    format: props.format ? Number(props.format) : null,
    revisionId: file.headRevisionId || null,
  };
}

async function listSnapshots() {
  const state = requireConnected();
  const folderId = await folderIdFor(state);
  const files = await getClient().listSnapshots(folderId);
  const sorted = sortSnapshotsNewestFirst(files);
  return {
    success: true,
    folderId,
    snapshots: sorted.map(summarizeSnapshot),
  };
}

async function downloadKeyFile(file) {
  const buffer = await getClient().downloadFile(file.id, { label: 'sync-key file' });
  return parseKeyFile(buffer);
}

async function uploadKeyFileFor({ folderId, key, sub, account, createdAt }) {
  const file = wrapSyncKey({ key, sub, account, createdAt });
  const buffer = Buffer.from(serializeKeyFile(file), 'utf8');
  const uploaded = await getClient().uploadKeyFile({
    folderId,
    name: keyFileName(file.keyId),
    buffer,
    appProperties: {
      ...KEY_FILE_APP,
      keyId: file.keyId,
      keyFingerprint: file.keyFingerprint,
      createdAt: file.createdAt,
    },
  });
  return { file, uploaded };
}

/**
 * Resolve the sync key after consent.
 *
 * Order of trust:
 *  1. a key file already in Drive (the account's canonical key),
 *  2. the key sealed on this PC,
 *  3. a brand-new key.
 *
 * A local key that differs from the Drive key is never overwritten silently.
 */
async function resolveKeyAfterConsent({ sub, email, folderId, files, forceNewKey = false }) {
  const remoteKeyFiles = sortKeyFilesNewestFirst(files);
  const local = forceNewKey ? null : localSyncKey();

  if (remoteKeyFiles.length > 0) {
    let remoteKey = null;
    let remoteFile = remoteKeyFiles[0];
    let lastError = null;

    for (const candidate of remoteKeyFiles) {
      try {
        const parsed = await downloadKeyFile(candidate);
        const key = unwrapSyncKey({ file: parsed, sub });
        if (!keyFileMatches(parsed, key)) {
          lastError = Object.assign(new Error('The sync-key file does not match its key.'), {
            code: 'E_KEY_FILE_MISMATCH',
          });
          continue;
        }
        remoteKey = key;
        remoteFile = candidate;
        break;
      } catch (err) {
        lastError = err;
      }
    }

    if (!remoteKey) {
      throw lastError || Object.assign(new Error('The sync-key file could not be opened.'), {
        code: 'E_KEY_FILE_AUTH',
      });
    }

    if (local && !keyFileMatches({ keyId: syncKeyId(local), keyFingerprint: syncKeyFingerprint(local) }, remoteKey)) {
      const err = new Error('Google Drive holds a different sync key for this account.');
      err.code = 'E_DRIVE_KEY_CONFLICT';
      err.keyConflict = {
        reason: 'key-mismatch',
        localKeyId: syncKeyId(local),
        localFingerprint: syncKeyFingerprint(local),
        remoteKeyId: syncKeyId(remoteKey),
        remoteFingerprint: syncKeyFingerprint(remoteKey),
        fileId: remoteFile.id,
        fileName: remoteFile.name,
        createdAt: remoteFile.modifiedTime || remoteFile.createdTime || null,
      };
      throw err;
    }

    const adopted = !local;
    if (adopted || forceNewKey) {
      storeSyncKey(remoteKey, {
        keyFileId: remoteFile.id,
        keyFileUpdatedAt: remoteFile.modifiedTime || new Date().toISOString(),
      });
    } else {
      driveState.updateState((s) => {
        s.keyFileId = remoteFile.id;
        s.keyFileUpdatedAt = remoteFile.modifiedTime || s.keyFileUpdatedAt;
        s.keyId = syncKeyId(remoteKey);
        s.keyFingerprint = syncKeyFingerprint(remoteKey);
        return s;
      });
    }
    return { key: remoteKey, keyFileId: remoteFile.id, keyFile: remoteFile, adopted, created: false };
  }

  const key = local || generateSyncKey();
  const { uploaded } = await uploadKeyFileFor({
    folderId,
    key,
    sub,
    account: email || '',
    createdAt: driveState.loadState().keyCreatedAt || undefined,
  });
  storeSyncKey(key, {
    keyFileId: uploaded.id,
    keyFileUpdatedAt: uploaded.modifiedTime || new Date().toISOString(),
    createdAt: driveState.loadState().keyCreatedAt || new Date().toISOString(),
  });
  return {
    key,
    keyFileId: uploaded.id,
    keyFile: uploaded,
    adopted: false,
    created: !local,
  };
}

/**
 * If a snapshot was sealed with a key that is not the newest key file (for
 * example after a rotation on another PC), look through the older key files for
 * the matching key and adopt it.
 */
async function adoptKeyForSnapshot({ sub, files, header }) {
  if (!header || !header.keyId) return null;
  const candidates = sortKeyFilesNewestFirst(files);
  for (const candidate of candidates) {
    try {
      const parsed = await downloadKeyFile(candidate);
      if (String(parsed.keyId).toLowerCase() !== String(header.keyId).toLowerCase()) continue;
      const key = unwrapSyncKey({ file: parsed, sub });
      storeSyncKey(key, {
        keyFileId: candidate.id,
        keyFileUpdatedAt: candidate.modifiedTime || new Date().toISOString(),
      });
      return { key, keyFile: candidate };
    } catch (e) {}
  }
  return null;
}

async function connect({ loginHint, skipInitialBackup = false, forceNewKey = false } = {}) {
  if (!isConfigured()) {
    return {
      success: false,
      code: 'E_DRIVE_NOT_CONFIGURED',
      error: 'Google Drive backup is not configured in this build.',
    };
  }
  if (!isConfiguredForTokenExchange()) {
    return {
      success: false,
      code: 'E_DRIVE_OAUTH',
      error:
        'The Google OAuth client secret is missing from this build. Add it to oauth-config.json and rebuild.',
    };
  }

  let tokens;
  try {
    tokens = await authorize({
      config: oauthConfig(),
      loginHint,
      openExternal: (url) => shell.openExternal(url),
    });
  } catch (err) {
    return { success: false, code: err.code, error: err.message };
  }

  const claims = tokens.claims || {};
  if (!claims.sub) {
    clearAccessToken();
    return {
      success: false,
      code: 'E_DRIVE_NO_SUB',
      error: 'Google did not return a stable account id. Disconnect and connect Google Drive again.',
    };
  }

  const previous = driveState.loadState();
  const accountChanged = Boolean(previous.sub && previous.sub !== claims.sub);

  // A different Google account must never inherit another account's sync key.
  if (accountChanged) {
    driveState.updateState((s) => {
      s.syncKeyEnc = null;
      s.keyId = null;
      s.keyFingerprint = null;
      s.keyFileId = null;
      s.keyFileUpdatedAt = null;
      s.keyConflict = null;
      s.folderId = null;
      s.lastFileId = null;
      s.lastSnapshotId = null;
      s.lastRevisionId = null;
      s.conflict = null;
      s.paused = false;
      s.pauseReason = null;
      return s;
    });
  }

  let folder;
  let files = [];
  try {
    accessToken = tokens.accessToken;
    accessTokenExpiresAt = tokens.expiresAt;
    folder = await getClient().ensureFolder();
    files = await getClient().listFolderFiles(folder.id);
  } catch (err) {
    clearAccessToken();
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }

  let keyInfo;
  try {
    keyInfo = await resolveKeyAfterConsent({
      sub: claims.sub,
      email: claims.email,
      folderId: folder.id,
      files,
      forceNewKey,
    });
  } catch (err) {
    if (err.code === 'E_DRIVE_KEY_CONFLICT') {
      let sealedRefresh = null;
      try {
        sealedRefresh = driveState.encryptSecret(tokens.refreshToken);
      } catch (e) {}
      driveState.updateState((s) => {
        s.connected = true;
        s.email = claims.email || s.email;
        s.name = claims.name || s.name;
        s.sub = claims.sub || s.sub;
        s.refreshTokenEnc = sealedRefresh || s.refreshTokenEnc;
        s.folderId = folder.id;
        s.connectedAt = new Date().toISOString();
        s.keyConflict = err.keyConflict;
        s.paused = true;
        s.pauseReason = 'key-conflict';
        s.lastError = err.message;
        return s;
      });
      notify();
      return {
        success: false,
        code: err.code,
        error: err.message,
        keyConflict: err.keyConflict,
        status: getStatus(),
      };
    }
    clearAccessToken();
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }

  const snapshots = sortSnapshotsNewestFirst(files);
  const newest = snapshots[0] || null;
  let legacyMigration = false;
  let verification = { verified: true, reason: null };

  if (newest) {
    try {
      const envelope = await getClient().downloadSnapshot(newest.id);
      const parsed = parseEnvelope(envelope);
      if (parsed.version === 2) {
        let key = keyInfo.key;
        if (String(parsed.header.keyId).toLowerCase() !== syncKeyId(key)) {
          const adopted = await adoptKeyForSnapshot({ sub: claims.sub, files, header: parsed.header });
          if (!adopted) {
            const err = new Error(
              'The newest backup was encrypted with a different sync key. Use the device that created it, or restore an older backup.'
            );
            err.code = 'E_DRIVE_KEY_CONFLICT';
            err.keyConflict = {
              reason: 'snapshot-key-mismatch',
              localKeyId: syncKeyId(key),
              localFingerprint: syncKeyFingerprint(key),
              remoteKeyId: String(parsed.header.keyId),
              remoteFingerprint: String(parsed.header.keyFingerprint || ''),
              fileId: newest.id,
              fileName: newest.name,
              createdAt: newest.createdTime || null,
            };
            throw err;
          }
          key = adopted.key;
          keyInfo = { ...keyInfo, key, keyFile: adopted.keyFile, keyFileId: adopted.keyFile.id };
        }
        await openBackup({ envelope, key });
      } else {
        legacyMigration = true;
        verification = { verified: false, reason: 'legacy' };
      }
    } catch (err) {
      if (err.code === 'E_DRIVE_KEY_CONFLICT') {
        driveState.updateState((s) => {
          s.connected = true;
          s.email = claims.email || s.email;
          s.name = claims.name || s.name;
          s.sub = claims.sub || s.sub;
          s.folderId = folder.id;
          s.keyConflict = err.keyConflict;
          s.paused = true;
          s.pauseReason = 'key-conflict';
          s.lastError = err.message;
          return s;
        });
        notify();
        return { success: false, code: err.code, error: err.message, keyConflict: err.keyConflict, status: getStatus() };
      }
      // A download failure must not throw away a valid consent; backups retry.
      verification = { verified: false, reason: 'unverified' };
    }
  }

  let sealedRefresh;
  try {
    sealedRefresh = driveState.encryptSecret(tokens.refreshToken);
  } catch (err) {
    clearAccessToken();
    return { success: false, code: err.code, error: err.message };
  }

  const conflict =
    newest && newest.id !== previous.lastFileId
      ? {
          reason: previous.lastFileId ? 'remote-change' : 'other-device',
          fileId: newest.id,
          name: newest.name,
          createdAt: newest.createdTime || null,
          deviceName: (newest.appProperties && newest.appProperties.deviceName) || 'Another device',
        }
      : null;

  driveState.updateState((s) => {
    s.connected = true;
    s.email = claims.email || s.email;
    s.name = claims.name || s.name;
    s.sub = claims.sub || s.sub;
    s.refreshTokenEnc = sealedRefresh;
    s.folderId = folder.id;
    s.connectedAt = new Date().toISOString();
    s.lastError = null;
    s.lastResult = null;
    s.keyConflict = null;
    s.conflict = conflict;
    s.paused = Boolean(conflict);
    s.pauseReason = conflict ? 'conflict' : null;
    if (legacyMigration && !conflict) {
      s.paused = false;
      s.pauseReason = null;
    }
    return s;
  });

  notify();

  if (tokens && tokens.idToken) {
    try {
      const syncService = require('../sync-service');
      syncService.handoffGoogleIdToken(tokens.idToken, { remember: true }).catch((err) => {
        console.warn('[drive-service] Background portal auth handoff notice:', err.message || err);
      });
    } catch (e) {}
  }

  const remote = {
    exists: Boolean(newest),
    count: snapshots.length,
    newest: newest ? summarizeSnapshot(newest) : null,
  };
  const base = {
    success: true,
    connected: true,
    keyCreated: Boolean(keyInfo.created),
    keyAdopted: Boolean(keyInfo.adopted),
    key: keySummary(keyInfo.key),
    status: getStatus(),
    remote,
  };

  if (legacyMigration && !conflict) {
    return {
      ...base,
      needsLegacyMigration: true,
      warning:
        'Connected. Your newest Drive backup uses the old passphrase format. Enter its passphrase once to convert it to your sync key.',
    };
  }

  if (verification.verified === false && verification.reason === 'unverified') {
    return {
      ...base,
      warning: 'Connected, but the newest backup could not be checked. You can still back up or restore.',
    };
  }

  if (conflict) {
    return { ...base, conflict };
  }

  if (skipInitialBackup) {
    return base;
  }

  const backup = await backupNow({ reason: 'initial', force: true });
  return { ...base, status: getStatus(), backup };
}

async function disconnect({ revoke = true } = {}) {
  stopAutoBackup();
  const state = driveState.loadState();
  if (revoke && state.refreshTokenEnc) {
    try {
      const token = driveState.decryptSecret(state.refreshTokenEnc);
      if (token) await revokeToken({ token });
    } catch (e) {}
  }
  clearAccessToken();
  driveState.updateState((s) => {
    s.connected = false;
    s.refreshTokenEnc = null;
    s.email = null;
    s.name = null;
    s.paused = false;
    s.pauseReason = null;
    s.conflict = null;
    s.keyConflict = null;
    s.lastError = null;
    s.lastResult = null;
    return s;
  });
  notify();
  return { success: true, status: getStatus() };
}

function stopAutoBackup() {
  if (debounceTimer) clearTimeout(debounceTimer);
  if (safetyTimer) clearInterval(safetyTimer);
  if (startupTimer) clearTimeout(startupTimer);
  debounceTimer = null;
  safetyTimer = null;
  startupTimer = null;
  pendingReason = null;
}

function isStale(state) {
  if (!state.lastBackupAt) return true;
  const at = Date.parse(state.lastBackupAt);
  if (!Number.isFinite(at)) return true;
  return Date.now() - at >= SAFETY_NET_MS;
}

function queueAutoBackup(reason = 'save') {
  const state = driveState.loadState();
  if (!isConfigured() || !state.connected || !state.autoBackup || state.paused || !state.syncKeyEnc) {
    return { queued: false };
  }
  pendingReason = reason;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    const queued = pendingReason;
    pendingReason = null;
    backupNow({ reason: queued || 'save' }).catch(() => {});
  }, DEBOUNCE_MS);
  if (debounceTimer.unref) debounceTimer.unref();
  return { queued: true };
}

function startAutoBackup() {
  stopAutoBackup();
  const state = driveState.loadState();
  if (!isConfigured() || !state.connected || !state.autoBackup || state.paused || !state.syncKeyEnc) {
    return;
  }

  if (isStale(state)) {
    startupTimer = setTimeout(() => {
      startupTimer = null;
      backupNow({ reason: 'startup' }).catch(() => {});
    }, STARTUP_DELAY_MS);
    if (startupTimer.unref) startupTimer.unref();
  }

  safetyTimer = setInterval(() => {
    const current = driveState.loadState();
    if (!current.connected || !current.autoBackup || current.paused) return;
    if (isStale(current)) backupNow({ reason: 'safety-net' }).catch(() => {});
  }, SAFETY_NET_MS);
  if (safetyTimer.unref) safetyTimer.unref();
}

function setAutoBackup(enabled) {
  driveState.updateState((s) => {
    s.autoBackup = Boolean(enabled);
    return s;
  });
  if (enabled) startAutoBackup();
  else stopAutoBackup();
  notify();
  return { success: true, status: getStatus() };
}

function setRequireSyncKeyOnLaunch(enabled) {
  driveState.updateState((s) => {
    s.requireSyncKeyOnLaunch = Boolean(enabled);
    return s;
  });
  notify();
  return { success: true, status: getStatus() };
}

function getSyncKey() {
  const key = localSyncKey();
  if (!key) {
    return {
      success: false,
      code: 'E_SYNC_KEY_REQUIRED',
      error: 'This PC does not have a sync key yet. Connect Google Drive first.',
    };
  }
  return {
    success: true,
    key: formatSyncKey(key),
    keyId: syncKeyId(key),
    keyFingerprint: syncKeyFingerprint(key),
    masked: maskSyncKey(key),
  };
}

function getSyncKeyInfo() {
  const key = localSyncKey();
  if (!key) return { success: true, hasSyncKey: false };
  return { success: true, hasSyncKey: true, ...keySummary(key) };
}

function resolveConflict(action) {
  const state = driveState.loadState();
  if (!state.conflict) return { success: true, status: getStatus() };

  if (action === 'overwrite') {
    driveState.updateState((s) => {
      s.conflict = null;
      s.paused = false;
      s.pauseReason = null;
      return s;
    });
    notify();
    return backupNow({ reason: 'conflict-overwrite', force: true });
  }

  // 'restore' and 'cancel' keep auto-backup paused until the UI has acted.
  return { success: true, status: getStatus() };
}

async function resolveKeyConflict({ action } = {}) {
  const state = requireConnected();
  const conflict = state.keyConflict;
  if (!conflict) return { success: true, status: getStatus() };

  if (action === 'cancel') {
    return { success: true, status: getStatus() };
  }

  if (action === 'use-drive') {
    const sub = requireSub(state);
    const folderId = await folderIdFor(state);
    const files = await getClient().listFolderFiles(folderId);
    const remoteFile = conflict.fileId
      ? files.find((f) => f.id === conflict.fileId)
      : sortKeyFilesNewestFirst(files)[0];
    if (!remoteFile) {
      return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'That sync-key file is no longer in Google Drive.' };
    }
    try {
      const parsed = await downloadKeyFile(remoteFile);
      const key = unwrapSyncKey({ file: parsed, sub });
      storeSyncKey(key, {
        keyFileId: remoteFile.id,
        keyFileUpdatedAt: remoteFile.modifiedTime || new Date().toISOString(),
      });
      driveState.updateState((s) => {
        s.keyConflict = null;
        s.paused = false;
        s.pauseReason = null;
        s.lastError = null;
        return s;
      });
      notify();
      return { success: true, status: getStatus(), key: keySummary(key) };
    } catch (err) {
      return { success: false, code: err.code, error: friendlyDriveError(err) };
    }
  }

  if (action === 'keep-local') {
    const sub = requireSub(state);
    const key = localSyncKey();
    if (!key) {
      return { success: false, code: 'E_SYNC_KEY_REQUIRED', error: 'This PC does not have a sync key.' };
    }
    const folderId = await folderIdFor(state);
    try {
      const { uploaded } = await uploadKeyFileFor({
        folderId,
        key,
        sub,
        account: state.email || '',
        createdAt: state.keyCreatedAt || undefined,
      });
      storeSyncKey(key, {
        keyFileId: uploaded.id,
        keyFileUpdatedAt: uploaded.modifiedTime || new Date().toISOString(),
      });
      driveState.updateState((s) => {
        s.keyConflict = null;
        s.paused = false;
        s.pauseReason = null;
        s.lastError = null;
        return s;
      });
      notify();
      const backup = await backupNow({ reason: 'key-conflict-keep-local', force: true });
      return { success: true, status: getStatus(), key: keySummary(key), backup };
    } catch (err) {
      return { success: false, code: err.code, error: friendlyDriveError(err) };
    }
  }

  return { success: false, code: 'E_INVALID_ACTION', error: 'Unknown key-conflict action.' };
}

async function rotateSyncKey({ deleteOldSnapshots = true } = {}) {
  const state = requireConnected();
  const sub = requireSub(state);
  const folderId = await folderIdFor(state);

  const newKey = generateSyncKey();
  try {
    const { uploaded } = await uploadKeyFileFor({
      folderId,
      key: newKey,
      sub,
      account: state.email || '',
    });
    storeSyncKey(newKey, {
      keyFileId: uploaded.id,
      keyFileUpdatedAt: uploaded.modifiedTime || new Date().toISOString(),
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }

  driveState.updateState((s) => {
    s.keyConflict = null;
    s.paused = false;
    s.pauseReason = null;
    s.lastError = null;
    return s;
  });

  const backup = await backupNow({ reason: 'key-rotation', force: true });
  if (!backup || backup.success === false) {
    return { success: false, code: backup?.code || 'E_BACKUP_FAILED', error: backup?.error || 'The new key was saved, but the first backup failed.' };
  }

  let deleted = 0;
  if (deleteOldSnapshots) {
    try {
      const files = await getClient().listFolderFiles(folderId);
      const newKeyFileId = driveState.loadState().keyFileId;
      for (const file of files) {
        const props = file.appProperties || {};
        const isSnapshot =
          props.kind === 'snapshot' || String(file.name || '').endsWith('.invb');
        const isKeyFile =
          props.kind === 'key' || String(file.name || '').startsWith('invoix-key-');
        const keep = file.id === backup.fileId || file.id === newKeyFileId;
        if (!keep && (isSnapshot || isKeyFile)) {
          try {
            await getClient().deleteSnapshot(file.id);
            deleted += 1;
          } catch (e) {}
        }
      }
    } catch (e) {}
  }

  notify();
  return {
    success: true,
    key: formatSyncKey(newKey),
    keyId: syncKeyId(newKey),
    keyFingerprint: syncKeyFingerprint(newKey),
    backup,
    deleted,
    status: getStatus(),
  };
}

async function migrateLegacyBackup({ passphrase, fileId } = {}) {
  const state = requireConnected();
  if (!passphrase) {
    return { success: false, code: 'E_BACKUP_PASSPHRASE', error: 'Enter the passphrase for the old backup.' };
  }
  const key = localSyncKey();
  if (!key) {
    return { success: false, code: 'E_SYNC_KEY_REQUIRED', error: 'Connect Google Drive again to create a sync key.' };
  }
  const folderId = await folderIdFor(state);
  const files = await getClient().listSnapshots(folderId);
  const sorted = sortSnapshotsNewestFirst(files);
  const snapshot = fileId ? sorted.find((f) => f.id === fileId) : sorted[0];
  if (!snapshot) {
    return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'There is no backup to convert.' };
  }

  try {
    const envelope = await getClient().downloadSnapshot(snapshot.id);
    const opened = await openBackup({ envelope, passphrase });
    if (opened.version !== 1) {
      return { success: false, code: 'E_BACKUP_FORMAT', error: 'That backup is already protected by a sync key.' };
    }
    const createdAt = new Date().toISOString();
    let schemaVersion = opened.header.schemaVersion || null;
    const v2 = await sealBackup({
      plaintext: opened.plaintext,
      key,
      meta: {
        createdAt,
        appVersion: app.getVersion(),
        schemaVersion,
        deviceId: state.deviceId,
        deviceName: state.deviceName,
      },
    });
    const uploaded = await getClient().uploadSnapshot({
      folderId,
      name: snapshotName(createdAt),
      buffer: v2,
      appProperties: {
        app: 'invoix',
        kind: 'snapshot',
        format: '2',
        deviceId: state.deviceId,
        deviceName: state.deviceName,
        schemaVersion: schemaVersion === null ? '' : String(schemaVersion),
        createdAt,
        keyId: syncKeyId(key),
        keyFingerprint: syncKeyFingerprint(key),
        sha256: sha256(v2),
      },
    });
    driveState.updateState((s) => {
      s.lastBackupAt = createdAt;
      s.lastFileId = uploaded.id;
      s.lastSnapshotId = uploaded.id;
      s.lastRevisionId = uploaded.headRevisionId || null;
      s.lastSize = v2.length;
      s.lastResult = 'ok';
      s.lastError = null;
      s.paused = false;
      s.pauseReason = null;
      return s;
    });
    notify();
    return { success: true, fileId: uploaded.id, createdAt, status: getStatus() };
  } catch (err) {
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }
}

function markFailure(err) {
  const message = friendlyDriveError(err);
  driveState.updateState((s) => {
    s.lastResult = 'error';
    s.lastError = message;
    if (err && err.code === 'E_DRIVE_REAUTH') {
      s.paused = true;
      s.pauseReason = 'reconnect';
    }
    return s;
  });
  notify();
  return message;
}

async function runBackup({ reason, force }) {
  const state = requireConnected();
  if (!isConfigured()) {
    const err = new Error('Google Drive backup is not configured in this build.');
    err.code = 'E_DRIVE_NOT_CONFIGURED';
    throw err;
  }
  const key = localSyncKey();
  if (!key) {
    const err = new Error('This PC does not have a sync key yet. Connect Google Drive first.');
    err.code = 'E_SYNC_KEY_REQUIRED';
    throw err;
  }

  const folderId = await folderIdFor(state);
  const files = await getClient().listSnapshots(folderId);
  const newest = sortSnapshotsNewestFirst(files)[0] || null;
  const conflict =
    state.conflict ||
    detectConflict({ state, newest, deviceId: state.deviceId });

  if (conflict && !force) {
    driveState.updateState((s) => {
      s.conflict = conflict.file
        ? {
            reason: conflict.reason,
            fileId: conflict.file.id,
            name: conflict.file.name,
            createdAt: conflict.file.createdTime || null,
            deviceName:
              (conflict.file.appProperties && conflict.file.appProperties.deviceName) || 'Another device',
          }
        : s.conflict;
      s.paused = true;
      s.pauseReason = 'conflict';
      return s;
    });
    notify();
    const err = new Error('A newer backup from another device is waiting in Google Drive.');
    err.code = 'E_DRIVE_CONFLICT';
    err.conflict = getStatus().conflict;
    throw err;
  }

  const plaintext = database.exportPlaintext();
  let schemaVersion = null;
  try {
    const row = database.getDatabase().prepare('SELECT version FROM db_schema_version WHERE id = 1').get();
    if (row && Number.isInteger(row.version)) schemaVersion = row.version;
  } catch (e) {}

  const createdAt = new Date().toISOString();
  const envelope = await sealBackup({
    plaintext,
    key,
    meta: {
      createdAt,
      appVersion: app.getVersion(),
      schemaVersion,
      deviceId: state.deviceId,
      deviceName: state.deviceName,
    },
  });

  const name = snapshotName(createdAt);
  const uploaded = await getClient().uploadSnapshot({
    folderId,
    name,
    buffer: envelope,
    appProperties: {
      app: 'invoix',
      kind: 'snapshot',
      format: '2',
      deviceId: state.deviceId,
      deviceName: state.deviceName,
      schemaVersion: schemaVersion === null ? '' : String(schemaVersion),
      createdAt,
      keyId: syncKeyId(key),
      keyFingerprint: syncKeyFingerprint(key),
      sha256: sha256(envelope),
    },
  });

  let pruned = [];
  try {
    const all = [uploaded, ...files].filter((file) => file && file.id);
    const ids = selectPruneIds(all, MAX_SNAPSHOTS);
    for (const id of ids) {
      if (id === uploaded.id) continue;
      try {
        await getClient().deleteSnapshot(id);
        pruned.push(id);
      } catch (e) {}
    }
  } catch (e) {}

  driveState.updateState((s) => {
    s.lastBackupAt = createdAt;
    s.lastFileId = uploaded.id;
    s.lastSnapshotId = uploaded.id;
    s.lastRevisionId = uploaded.headRevisionId || null;
    s.lastSize = envelope.length;
    s.lastResult = 'ok';
    s.lastError = null;
    s.conflict = null;
    s.paused = false;
    s.pauseReason = null;
    return s;
  });
  notify();

  return {
    success: true,
    reason,
    fileId: uploaded.id,
    name: uploaded.name || name,
    createdAt,
    size: envelope.length,
    keyId: syncKeyId(key),
    keyFingerprint: syncKeyFingerprint(key),
    pruned,
    status: getStatus(),
  };
}

async function backupNow({ reason = 'manual', force = false } = {}) {
  if (backupPromise) {
    return { success: false, code: 'E_BACKUP_BUSY', error: 'A backup is already running.' };
  }
  backupPromise = runBackup({ reason, force })
    .catch((err) => ({ success: false, code: err.code, error: friendlyDriveError(err), conflict: err.conflict }))
    .finally(() => {
      backupPromise = null;
      notify();
    });

  const result = await backupPromise;
  if (result && result.success === false && result.code !== 'E_DRIVE_CONFLICT' && result.code !== 'E_BACKUP_BUSY') {
    if (result.code !== 'E_SYNC_KEY_REQUIRED') {
      result.error = markFailure({ code: result.code, message: result.error });
    }
  }
  return result;
}

async function restore({ fileId, passphrase } = {}) {
  if (!fileId) {
    return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'Choose a backup to restore.' };
  }

  try {
    const state = requireConnected();
    const folderId = await folderIdFor(state);
    const files = await getClient().listSnapshots(folderId);
    const snapshot = files.find((file) => file.id === fileId);
    if (!snapshot) {
      return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'That backup is no longer in Google Drive.' };
    }

    const envelope = await getClient().downloadSnapshot(fileId);
    const parsed = parseEnvelope(envelope);
    let opened;
    if (parsed.version === 2) {
      const key = localSyncKey();
      if (!key) {
        return {
          success: false,
          code: 'E_SYNC_KEY_REQUIRED',
          error: 'This PC does not have the sync key for that backup.',
        };
      }
      opened = await openBackup({ envelope, key });
    } else {
      if (!passphrase) {
        return {
          success: false,
          code: 'E_BACKUP_PASSPHRASE',
          error: 'This is an older backup. Enter the passphrase it was created with.',
        };
      }
      opened = await openBackup({ envelope, passphrase });
    }

    const { plaintext, header } = opened;
    const currentSchema = CURRENT_SCHEMA_VERSION;
    if (header.schemaVersion && Number(header.schemaVersion) > currentSchema) {
      const err = new Error(
        'This backup was created by a newer version of Invoix. Update the app first.'
      );
      err.code = 'E_BACKUP_NEWER';
      throw err;
    }

    const inspected = database.inspectPlaintextDatabase(plaintext);
    if (!inspected.integrityOk) {
      const err = new Error('The backup failed its integrity check and was not restored.');
      err.code = 'E_BACKUP_CORRUPT';
      throw err;
    }
    if (inspected.schemaVersion && inspected.schemaVersion > currentSchema) {
      const err = new Error(
        'This backup was created by a newer version of Invoix. Update the app first.'
      );
      err.code = 'E_BACKUP_NEWER';
      throw err;
    }
    if (!isSqliteBuffer(plaintext)) {
      const err = new Error('The backup does not contain an Invoix database.');
      err.code = 'E_BACKUP_NOT_DB';
      throw err;
    }

    const safetyCopy = database.createSafetyCopy();
    database.replaceFromPlaintext(plaintext);

    driveState.updateState((s) => {
      s.lastRestoredAt = new Date().toISOString();
      s.lastBackupAt = header.createdAt || s.lastBackupAt;
      s.lastFileId = snapshot.id;
      s.lastSnapshotId = snapshot.id;
      s.lastRevisionId = snapshot.headRevisionId || null;
      s.lastResult = 'ok';
      s.lastError = null;
      s.conflict = null;
      s.paused = false;
      s.pauseReason = null;
      return s;
    });
    notify();

    setTimeout(() => {
      try {
        app.relaunch();
      } catch (e) {}
      app.exit(0);
    }, RESTART_DELAY_MS);

    return {
      success: true,
      restarting: true,
      safetyCopy,
      createdAt: header.createdAt || snapshot.createdTime || null,
      deviceName: header.deviceName || null,
      schemaVersion: inspected.schemaVersion,
      format: parsed.version,
    };
  } catch (err) {
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }
}


async function previewRestore({ fileId, passphrase } = {}) {
  if (!fileId) {
    return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'Choose a backup to preview.' };
  }

  try {
    const state = requireConnected();
    const folderId = await folderIdFor(state);
    const files = await getClient().listSnapshots(folderId);
    const snapshot = files.find((file) => file.id === fileId);
    if (!snapshot) {
      return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'That backup is no longer in Google Drive.' };
    }

    const envelope = await getClient().downloadSnapshot(fileId);
    const parsed = parseEnvelope(envelope);
    let opened;
    if (parsed.version === 2) {
      const key = localSyncKey();
      if (!key) {
        return {
          success: false,
          code: 'E_SYNC_KEY_REQUIRED',
          error: 'This PC does not have the sync key for that backup.',
        };
      }
      opened = await openBackup({ envelope, key });
    } else {
      if (!passphrase) {
        return {
          success: false,
          code: 'E_BACKUP_PASSPHRASE',
          error: 'This is an older backup. Enter the passphrase it was created with.',
        };
      }
      opened = await openBackup({ envelope, passphrase });
    }

    const { plaintext, header } = opened;
    const currentSchema = CURRENT_SCHEMA_VERSION;
    if (header.schemaVersion && Number(header.schemaVersion) > currentSchema) {
      return {
        success: false,
        code: 'E_BACKUP_NEWER',
        error: 'This backup was created by a newer version of Invoix. Update the app first.',
      };
    }

    const inspected = database.inspectPlaintextDatabase(plaintext);
    if (!inspected.integrityOk) {
      return {
        success: false,
        code: 'E_BACKUP_CORRUPT',
        error: 'The backup failed its integrity check.',
      };
    }

    const counts = { companyCount: 0, voucherCount: 0, customerCount: 0, productCount: 0 };
    try {
      const SQL = await getSqlModule();
      const testDb = new SQL.Database(plaintext);
      try {
        const getCount = (tbl) => {
          try {
            const r = testDb.exec('SELECT count(*) FROM ' + tbl);
            return r[0]?.values[0][0] || 0;
          } catch (_) {
            return 0;
          }
        };
        counts.companyCount = getCount('companies');
        counts.voucherCount = getCount('vouchers');
        counts.customerCount = getCount('customers');
        counts.productCount = getCount('products');
      } finally {
        testDb.close();
      }
    } catch (_) {}

    return {
      success: true,
      preview: {
        fileId,
        fileName: snapshot.name,
        size: snapshot.size,
        createdAt: snapshot.createdTime,
        version: parsed.version,
        schemaVersion: inspected.schemaVersion || header.schemaVersion || CURRENT_SCHEMA_VERSION,
        integrityOk: inspected.integrityOk,
        counts,
      },
    };
  } catch (err) {
    logger.warn('previewRestore error', { error: err.message, fileId });
    return {
      success: false,
      code: err.code || 'E_RESTORE_PREVIEW_FAILED',
      error: friendlyDriveError(err) || err.message,
    };
  }
}

let sqlModuleCache = null;
async function getSqlModule() {
  if (!sqlModuleCache) {
    const initSqlJs = require('sql.js');
    sqlModuleCache = await initSqlJs();
  }
  return sqlModuleCache;
}

/** List all proposals in Drive (§Phase 5c). */
async function listProposals() {
  try {
    const state = requireConnected();
    const folderId = await folderIdFor(state);
    const files = await getClient().listProposals(folderId);
    const sorted = sortProposalsNewestFirst(files);
    return {
      success: true,
      folderId,
      proposals: sorted.map((f) => ({
        id: f.id,
        name: f.name,
        createdTime: f.createdTime,
        modifiedTime: f.modifiedTime,
        size: Number(f.size || 0),
        status: proposalStatus(f),
        deviceId: f.appProperties?.deviceId || 'web',
        parentSnapshotId: f.appProperties?.parentSnapshotId || null,
        isStale: Boolean(
          f.appProperties?.parentSnapshotId &&
          state.lastSnapshotId &&
          f.appProperties?.parentSnapshotId !== state.lastSnapshotId
        ),
      })),
    };
  } catch (err) {
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }
}

/** Download and compute database diff for a proposal (§Phase 5c). */
async function fetchProposal({ fileId, passphrase } = {}) {
  if (!fileId) {
    return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'Choose a proposal to review.' };
  }
  try {
    const state = requireConnected();
    const folderId = await folderIdFor(state);
    const files = await getClient().listProposals(folderId);
    const proposalFile = files.find((f) => f.id === fileId);
    if (!proposalFile) {
      return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'Proposal file not found in Google Drive.' };
    }

    const envelope = await getClient().downloadFile(fileId, { label: 'proposal' });
    const parsed = parseEnvelope(envelope);
    let opened;
    if (parsed.version === 2) {
      const key = localSyncKey();
      if (!key) {
        return {
          success: false,
          code: 'E_SYNC_KEY_REQUIRED',
          error: 'This PC does not have the sync key for that proposal.',
        };
      }
      opened = await openBackup({ envelope, key });
    } else {
      opened = await openBackup({ envelope, passphrase });
    }

    const { plaintext, header } = opened;
    if (!isSqliteBuffer(plaintext)) {
      return {
        success: false,
        code: 'E_BACKUP_NOT_DB',
        error: 'The proposal does not contain a valid Invoix database.',
      };
    }

    const SQL = await getSqlModule();
    const proposalDb = new SQL.Database(plaintext);
    try {
      const localDb = database.getDatabase();
      const diff = core.diffDatabases(localDb, proposalDb);
      const isStale = Boolean(
        header.parentSnapshotId &&
        state.lastSnapshotId &&
        header.parentSnapshotId !== state.lastSnapshotId
      );

      return {
        success: true,
        proposal: {
          id: fileId,
          name: proposalFile.name,
          createdTime: proposalFile.createdTime,
          status: proposalStatus(proposalFile),
          parentSnapshotId: header.parentSnapshotId || proposalFile.appProperties?.parentSnapshotId || null,
          localSnapshotId: state.lastSnapshotId || null,
          isStale,
          deviceId: header.deviceId || proposalFile.appProperties?.deviceId || 'web',
          summary: diff.summary,
          diff,
        },
      };
    } finally {
      try { proposalDb.close(); } catch (e) {}
    }
  } catch (err) {
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }
}

/** Accept and apply a proposal to local database (§Phase 5c). */
async function acceptProposal({ fileId, passphrase } = {}) {
  if (!fileId) {
    return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'Choose a proposal to accept.' };
  }
  try {
    const state = requireConnected();
    const folderId = await folderIdFor(state);
    const files = await getClient().listProposals(folderId);
    const proposalFile = files.find((f) => f.id === fileId);
    if (!proposalFile) {
      return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'Proposal file not found in Google Drive.' };
    }

    const envelope = await getClient().downloadFile(fileId, { label: 'proposal' });
    const parsed = parseEnvelope(envelope);
    let opened;
    if (parsed.version === 2) {
      const key = localSyncKey();
      if (!key) {
        return {
          success: false,
          code: 'E_SYNC_KEY_REQUIRED',
          error: 'This PC does not have the sync key for that proposal.',
        };
      }
      opened = await openBackup({ envelope, key });
    } else {
      opened = await openBackup({ envelope, passphrase });
    }

    const { plaintext } = opened;
    const inspected = database.inspectPlaintextDatabase(plaintext);
    if (!inspected.integrityOk) {
      return {
        success: false,
        code: 'E_BACKUP_CORRUPT',
        error: 'Proposal database failed integrity check.',
      };
    }

    // 1. Safety copy of current database
    const safetyCopy = database.createSafetyCopy();

    // 2. Atomic replace with proposal plaintext
    database.replaceFromPlaintext(plaintext);

    // 3. Reinitialize database in memory
    database.initDatabase();

    // 4. Force new head snapshot
    const backupResult = await backupNow({ reason: 'proposal-accepted', force: true });

    // 5. Rename proposal in Drive: .accepted.invb
    let newProposalName = proposalFile.name;
    if (!newProposalName.includes('.accepted.')) {
      newProposalName = newProposalName.replace(/\.invb$/, '.accepted.invb');
    }
    await getClient().renameFile(fileId, newProposalName, {
      ...(proposalFile.appProperties || {}),
      app: 'invoix',
      kind: 'proposal',
      status: 'accepted',
      acceptedAt: new Date().toISOString(),
    });

    return {
      success: true,
      safetyCopy,
      headSnapshotId: backupResult?.snapshotId || null,
    };
  } catch (err) {
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }
}

/** Reject a proposal without altering local books (§Phase 5c). */
async function rejectProposal({ fileId, reason = '' } = {}) {
  if (!fileId) {
    return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'Choose a proposal to reject.' };
  }
  try {
    const state = requireConnected();
    const folderId = await folderIdFor(state);
    const files = await getClient().listProposals(folderId);
    const proposalFile = files.find((f) => f.id === fileId);
    if (!proposalFile) {
      return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'Proposal file not found in Google Drive.' };
    }

    let newProposalName = proposalFile.name;
    if (!newProposalName.includes('.rejected.')) {
      newProposalName = newProposalName.replace(/\.invb$/, '.rejected.invb');
    }
    await getClient().renameFile(fileId, newProposalName, {
      ...(proposalFile.appProperties || {}),
      app: 'invoix',
      kind: 'proposal',
      status: 'rejected',
      rejectReason: String(reason || ''),
      rejectedAt: new Date().toISOString(),
    });

    return {
      success: true,
      rejected: true,
    };
  } catch (err) {
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }
}

function hasPendingBackup() {
  if (backupPromise || pendingReason) return true;
  const state = driveState.loadState();
  if (!state.connected || !state.autoBackup || state.paused || !state.syncKeyEnc) return false;
  return isStale(state);
}

async function flushBeforeQuit() {
  if (backupPromise) {
    await Promise.race([backupPromise, new Promise((resolve) => setTimeout(resolve, QUIT_FLUSH_MS))]);
    return;
  }
  if (!hasPendingBackup()) return;
  await Promise.race([
    backupNow({ reason: 'quit' }).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, QUIT_FLUSH_MS)),
  ]);
}

function restartApp() {
  setTimeout(() => {
    try {
      app.relaunch();
    } catch (e) {}
    app.exit(0);
  }, 300);
  return { success: true };
}

module.exports = {
  DEBOUNCE_MS,
  SAFETY_NET_MS,
  QUIT_FLUSH_MS,
  isConfigured,
  isConfiguredForTokenExchange,
  oauthConfig,
  getStatus,
  getBackupHealth,
  connect,
  disconnect,
  listSnapshots,
  listProposals,
  fetchProposal,
  acceptProposal,
  rejectProposal,
  backupNow,
  restore,
  previewRestore,
  setAutoBackup,
  setRequireSyncKeyOnLaunch,
  getSyncKey,
  getSyncKeyInfo,
  resolveConflict,
  resolveKeyConflict,
  rotateSyncKey,
  migrateLegacyBackup,
  queueAutoBackup,
  startAutoBackup,
  stopAutoBackup,
  flushBeforeQuit,
  hasPendingBackup,
  restartApp,
};
