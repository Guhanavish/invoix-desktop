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

const crypto = require('crypto');
const { app, shell, BrowserWindow } = require('electron');
const core = require('../../../../packages/invoix-core/src');
const logger = core.logger || console;
const {
  CATALOG_FILENAME,
  catalogPublicProperties,
  createCatalog,
  parseCatalog,
  serializeCatalog,
  mergeCatalogRevisions,
  extractCompanyManifest,
} = require('../../../../packages/invoix-core/src/sync/catalog');
const { CURRENT_SCHEMA_VERSION } = require('../../../../packages/invoix-core/src/accounting/migration');
const database = require('../../database');
const { DriveClient } = require('./drive-client');
const { authorize, refreshAccessToken, revokeToken, loadOAuthClientConfig } = require('./oauth');
const {
  sealBackup,
  openBackup,
  sealCatalog,
  openCatalog,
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
  generateRecoveryKey,
  normalizeRecoverySecret,
} = require('./sync-key');
const {
  wrapSyncKeyV2,
  unwrapSyncKeyV2,
  unwrapSyncKeyAny,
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
  sortCatalogsNewestFirst,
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
let acceptPromise = null;
let backupAbort = null;
let backupStage = null;
let connectAbort = null;

function markLocalDirty() {
  try {
    const state = driveState.loadState();
    if (!state.localDirtySinceHead) {
      driveState.updateState((s) => {
        s.localDirtySinceHead = true;
        return s;
      });
    }
  } catch (_) {}
}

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
    isPackaged: Boolean(app?.isPackaged),
  });
  return oauthConfigCache;
}

function isConfigured() {
  const cfg = oauthConfig();
  return Boolean(cfg && cfg.clientId);
}

function isConfiguredForTokenExchange() {
  const cfg = oauthConfig();
  return Boolean(cfg && cfg.clientId);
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

function emitDriveEvent(payload) {
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('drive:event', payload);
    }
  } catch (e) {}
}

function notify() {
  emitDriveEvent({ type: 'drive-status', status: getStatus() });
}

/**
 * Live progress for the running backup. Rendered as stage text + elapsed time;
 * the actual upload is a single Drive request, so this is honest stage-level
 * feedback rather than a fake byte percentage.
 */
function reportBackupStage(stage) {
  backupStage = stage;
  emitDriveEvent({ type: 'drive-backup-progress', stage, status: getStatus() });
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
    // The stable Google account id must travel with drive status: sync-service
    // uses it to prove the Drive vault belongs to the signed-in session.
    sub: state.sub || state.googleSub || null,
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
    vaultId: state.vaultId,
    vaultLocked: Boolean(state.vaultLocked),
    vaultSetupRequired: Boolean(state.vaultSetupRequired),
    catalogFileId: state.catalogFileId,
    catalogRevision: state.catalogRevision || 0,
    appProfile: state.appProfile || null,
    localDirtySinceHead: Boolean(state.localDirtySinceHead),
    pendingPublish: state.pendingPublish || null,
    inProgress: Boolean(backupPromise),
    backupStage: backupPromise ? backupStage : null,
    connectInProgress: Boolean(connectAbort),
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
  if (state.vaultLocked) {
    return { status: 'amber', tooltip: 'Vault locked. Enter your Recovery Key or Sync Key to unlock Drive sync.' };
  }
  if (state.vaultSetupRequired) {
    return { status: 'amber', tooltip: 'Complete Recovery Key setup to activate Google Drive backup.' };
  }
  if (state.pendingPublish) {
    return { status: 'amber', tooltip: 'Applied locally — waiting to publish proposal head to Drive.' };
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

/**
 * Download and classify the account's key files. A v2 (Recovery Key) file outranks
 * every v1 file regardless of upload time: a sub-only v1 file must never be used
 * to downgrade a vault that has been migrated to v2.
 */
function keyFileDeclaresV2(file) {
  return String((file && file.appProperties && file.appProperties.v) || '') === '2';
}

async function loadKeyFileCandidates(files = []) {
  const candidates = [];
  for (const file of sortKeyFilesNewestFirst(files)) {
    try {
      const parsed = await downloadKeyFile(file);
      candidates.push({ file, parsed });
    } catch (err) {
      // A corrupt/unreadable v2 file still blocks v1 fallback: otherwise a
      // damaged or tampered header could silently downgrade the vault.
      if (keyFileDeclaresV2(file)) candidates.push({ file, parsed: null, error: err });
    }
  }
  return candidates;
}

function preferV2KeyFiles(candidates) {
  const isV2 = (candidate) =>
    Boolean((candidate.parsed && candidate.parsed.v === 2) || keyFileDeclaresV2(candidate.file));
  const hasV2 = candidates.some(isV2);
  return {
    hasV2,
    candidates: hasV2 ? candidates.filter(isV2) : candidates,
  };
}

function recoveryRequiredError() {
  return Object.assign(
    new Error('This Drive vault is protected by a Recovery Key. Enter it to unlock this device.'),
    { code: 'E_VAULT_RECOVERY_REQUIRED' }
  );
}

let pendingSetupKey = null;
let initializePromise = null;

async function uploadKeyFileFor({ folderId, key, sub, account, recoveryKey = null, vaultId = '', createdAt }) {
  const secret = recoveryKey && String(recoveryKey).trim();
  if (!secret) {
    throw Object.assign(
      new Error('A Recovery Key is required to create or rewrap a Drive vault key file.'),
      { code: 'E_VAULT_RECOVERY_REQUIRED' }
    );
  }
  normalizeRecoverySecret(secret);
  const file = wrapSyncKeyV2({ key, sub, recoveryKey: secret, vaultId, createdAt });
  const verified = unwrapSyncKeyV2({ file, sub, recoveryKey: secret });
  if (!keyFileMatches(file, verified)) {
    throw Object.assign(new Error('Generated key wrapper failed verification.'), { code: 'E_KEY_FILE_MISMATCH' });
  }
  const buffer = Buffer.from(serializeKeyFile(file), 'utf8');
  const uploaded = await getClient().uploadKeyFile({
    folderId,
    name: keyFileName(file.keyId),
    buffer,
    appProperties: {
      ...KEY_FILE_APP,
      v: String(file.v || 2),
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
 *  1. a key file already in Drive (the account's canonical key):
 *     - v1 unlocks with `sub` directly,
 *     - v2 unlocks from this trusted PC's DPAPI keystore if already unlocked before,
 *       or with supplied `recoveryKey`; otherwise returns `{ locked: true }` so the user
 *       is prompted for Recovery Key / Sync Key (never overwritten silently!).
 *  2. the key sealed on this PC,
 *  3. a brand-new key (wrapped v2 if `recoveryKey` provided, else v1).
 */
async function resolveKeyAfterConsent({ sub, email, folderId, files, forceNewKey = false, recoveryKey = null, vaultId = '' }) {
  const remoteKeyFiles = sortKeyFilesNewestFirst(files);
  const local = forceNewKey ? null : localSyncKey();

  if (remoteKeyFiles.length > 0) {
    const loaded = await loadKeyFileCandidates(files);
    const { hasV2, candidates } = preferV2KeyFiles(loaded);
    if (candidates.length === 0) {
      const fallback = remoteKeyFiles[0];
      return {
        locked: true,
        code: 'E_VAULT_RECOVERY_REQUIRED',
        key: null,
        keyFile: fallback,
        keyFileId: fallback.id,
        adopted: false,
        created: false,
      };
    }

    let remoteKey = null;
    let remoteFile = candidates[0].file;
    let lockedCandidate = null;
    let lastError = null;

    for (const { file: candidate, parsed } of candidates) {
      if (!parsed) {
        if (!lockedCandidate) lockedCandidate = candidate;
        lastError = recoveryRequiredError();
        continue;
      }
      try {
        if (
          parsed.v === 2 &&
          local &&
          keyFileMatches(parsed, local) &&
          !(recoveryKey && String(recoveryKey).trim())
        ) {
          // Trusted PC already holds matching DPAPI-sealed key
          remoteKey = local;
          remoteFile = candidate;
          break;
        }
        const key = unwrapSyncKeyAny({ file: parsed, sub, recoveryKey, allowLegacy: !hasV2 });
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
        if (hasV2) {
          // A v2 vault may only be opened with its Recovery Key (or a trusted
          // local key above). Never treat a v1 file as a fallback here.
          if (!lockedCandidate) lockedCandidate = candidate;
          lastError = recoveryRequiredError();
        } else {
          if (err.code === 'E_VAULT_RECOVERY_REQUIRED' && !lockedCandidate) {
            lockedCandidate = candidate;
          }
          lastError = err;
        }
      }
    }

    if (!remoteKey) {
      if (hasV2 || (lockedCandidate && (!lastError || lastError.code === 'E_VAULT_RECOVERY_REQUIRED'))) {
        return {
          locked: true,
          code: 'E_VAULT_RECOVERY_REQUIRED',
          key: null,
          keyFile: lockedCandidate || candidates[0].file,
          keyFileId: (lockedCandidate || candidates[0].file).id,
          adopted: false,
          created: false,
        };
      }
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
        s.vaultLocked = false;
        return s;
      });
    }
    return { key: remoteKey, keyFileId: remoteFile.id, keyFile: remoteFile, adopted, created: false, locked: false };
  }

  const remoteSnapshots = sortSnapshotsNewestFirst(files);
  const remoteCatalogs = sortCatalogsNewestFirst(files);
  if (remoteSnapshots.length > 0 || remoteCatalogs.length > 0) {
    return {
      locked: true,
      missingKey: true,
      key: null,
      keyFileId: null,
      adopted: false,
      created: false,
    };
  }

  if (!recoveryKey || !String(recoveryKey).trim()) {
    return {
      needsSetup: true,
      locked: false,
      key: null,
      keyFileId: null,
      adopted: false,
      created: false,
    };
  }

  const key = local || generateSyncKey();
  const { uploaded } = await uploadKeyFileFor({
    folderId,
    key,
    sub,
    account: email || '',
    recoveryKey,
    vaultId,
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
    locked: false,
  };
}

/**
 * If a snapshot was sealed with a key that is not the newest key file (for
 * example after a rotation on another PC), look through the older key files for
 * the matching key and adopt it.
 */
async function adoptKeyForSnapshot({ sub, files, header, recoveryKey = null }) {
  if (!header || !header.keyId) return null;
  const candidates = sortKeyFilesNewestFirst(files);
  for (const candidate of candidates) {
    try {
      const parsed = await downloadKeyFile(candidate);
      if (String(parsed.keyId).toLowerCase() !== String(header.keyId).toLowerCase()) continue;
      const key = unwrapSyncKeyAny({ file: parsed, sub, recoveryKey });
      storeSyncKey(key, {
        keyFileId: candidate.id,
        keyFileUpdatedAt: candidate.modifiedTime || new Date().toISOString(),
      });
      return { key, keyFile: candidate };
    } catch (e) {}
  }
  return null;
}

async function fetchRemoteCatalog({ folderId, key, files = null }) {
  if (!key) return { file: null, catalog: null };
  const list = files || (await getClient().listFolderFiles(folderId));
  const catalogs = sortCatalogsNewestFirst(list);
  const file = catalogs[0] || null;
  if (!file) return { file: null, catalog: null };
  const buffer = await getClient().downloadFile(file.id, { label: 'Drive catalog' });
  const opened = await openCatalog({ envelope: buffer, key });
  const parsed = parseCatalog(opened.catalog);
  return { file, catalog: parsed };
}

async function syncCatalogOnPublish({ folderId, key, state, headInfo = null, profileOverride = null, signal = null }) {
  const vaultId =
    state.vaultId ||
    `vlt-${syncKeyId(key)}-${crypto.randomBytes(6).toString('hex')}`;
  const files = await getClient().listFolderFiles(folderId);
  let remoteFile = null;
  let remoteCatalog = null;
  try {
    const fetched = await fetchRemoteCatalog({ folderId, key, files });
    remoteFile = fetched.file;
    remoteCatalog = fetched.catalog;
  } catch (err) {
    if (err.code === 'E_BACKUP_WRONG_KEY' || err.code === 'E_BACKUP_AUTH') throw err;
  }

  let dbCompanies = [];
  try {
    dbCompanies = extractCompanyManifest(database.getDatabase());
  } catch (_) {}

  const effectiveRev = Math.max(1, Number(remoteCatalog?.revision || state.catalogRevision || 1));
  const localCatalog = createCatalog({
    vaultId: remoteCatalog?.vaultId || vaultId,
    revision: effectiveRev,
    deviceId: state.deviceId,
    appProfile: profileOverride || state.appProfile || remoteCatalog?.appProfile || {},
    companies: dbCompanies.length > 0 ? dbCompanies : (remoteCatalog?.companies || []),
    head: headInfo || state.lastSyncedCatalog?.head || remoteCatalog?.head || null,
    keyRef: {
      keyId: syncKeyId(key),
      keyFingerprint: syncKeyFingerprint(key),
      version: 2,
    },
  });

  const mergedResult = mergeCatalogRevisions({
    base: state.lastSyncedCatalog || null,
    local: localCatalog,
    remote: remoteCatalog,
  });
  if (mergedResult.conflict) {
    const err = new Error(
      'Another device published a different workspace head to Drive. Refresh and resolve before publishing.'
    );
    err.code = 'E_CATALOG_CONFLICT';
    err.conflict = mergedResult;
    throw err;
  }

  const nextCatalog = mergedResult.merged;
  let schemaVersion = CURRENT_SCHEMA_VERSION;
  try {
    const row = database.getDatabase().prepare('SELECT version FROM db_schema_version WHERE id = 1').get();
    if (row && Number.isInteger(row.version)) schemaVersion = row.version;
  } catch (_) {}

  const sealed = await sealCatalog({ catalog: nextCatalog, key });
  const appProps = catalogPublicProperties({
    vaultId: nextCatalog.vaultId,
    revision: nextCatalog.revision,
    schemaVersion,
  });

  let savedFile;
  if (remoteFile && remoteFile.id) {
    savedFile = await getClient().updateCatalogFile({
      fileId: remoteFile.id,
      name: CATALOG_FILENAME,
      buffer: sealed,
      appProperties: appProps,
      expectedRevisionId: remoteFile.headRevisionId || null,
      signal,
    });
  } else {
    savedFile = await getClient().uploadCatalog({
      folderId,
      name: CATALOG_FILENAME,
      buffer: sealed,
      appProperties: appProps,
      signal,
    });
  }

  driveState.updateState((s) => {
    s.vaultId = nextCatalog.vaultId;
    s.catalogFileId = savedFile.id || remoteFile?.id || s.catalogFileId;
    s.catalogRevision = nextCatalog.revision;
    s.appProfile = nextCatalog.appProfile;
    s.lastSyncedCatalog = nextCatalog;
    return s;
  });

  return { file: savedFile, catalog: nextCatalog };
}

async function connect({ loginHint, skipInitialBackup = false, forceNewKey = false, recoveryKey = null } = {}) {
  if (!isConfigured()) {
    return {
      success: false,
      code: 'E_DRIVE_NOT_CONFIGURED',
      error: 'Google Drive backup is not configured in this build.',
    };
  }
  if (connectAbort) {
    return {
      success: false,
      code: 'E_DRIVE_BUSY',
      error: 'A Google sign-in is already in progress. Finish or cancel it first.',
    };
  }

  const controller = new AbortController();
  connectAbort = controller;

  let tokens;
  try {
    tokens = await authorize({
      config: oauthConfig(),
      loginHint,
      openExternal: (url) => shell.openExternal(url),
      signal: controller.signal,
    });
  } catch (err) {
    if (err.code === 'E_DRIVE_CANCELLED') {
      return { success: false, code: 'E_DRIVE_CANCELLED', error: 'Connect cancelled.' };
    }
    return { success: false, code: err.code, error: err.message };
  } finally {
    if (connectAbort === controller) connectAbort = null;
  }

  if (controller.signal.aborted) {
    return { success: false, code: 'E_DRIVE_CANCELLED', error: 'Connect cancelled.' };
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
      s.vaultId = null;
      s.vaultLocked = false;
      s.catalogFileId = null;
      s.catalogRevision = 0;
      s.lastSyncedCatalog = null;
      s.folderId = null;
      s.lastFileId = null;
      s.lastSnapshotId = null;
      s.lastRevisionId = null;
      s.pendingPublish = null;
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
      recoveryKey,
      vaultId: driveState.loadState().vaultId || '',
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

  let sealedRefresh;
  try {
    sealedRefresh = driveState.encryptSecret(tokens.refreshToken);
  } catch (err) {
    clearAccessToken();
    return { success: false, code: err.code, error: err.message };
  }

  if (keyInfo.needsSetup) {
    pendingSetupKey = null;
    driveState.updateState((s) => {
      s.connected = true;
      s.email = claims.email || s.email;
      s.name = claims.name || s.name;
      s.sub = claims.sub || s.sub;
      s.refreshTokenEnc = sealedRefresh;
      s.folderId = folder.id;
      s.vaultLocked = false;
      s.vaultSetupRequired = true;
      s.paused = true;
      s.pauseReason = 'vault-setup';
      s.connectedAt = new Date().toISOString();
      return s;
    });
    notify();
    if (tokens && claims && claims.sub) {
      try {
        const syncService = require('../sync-service');
        if (typeof syncService.syncGoogleIdentityFromDrive === 'function') {
          syncService.syncGoogleIdentityFromDrive(claims, { remember: true });
        }
      } catch (e) {}
    }
    return {
      success: true,
      connected: true,
      emptyDrive: true,
      vaultSetupRequired: true,
      ...(skipInitialBackup
        ? { warning: 'No existing backups were found in Google Drive for this account.' }
        : { suggestedRecoveryKey: generateRecoveryKey() }),
      status: getStatus(),
    };
  }

  if (keyInfo.locked) {
    driveState.updateState((s) => {
      s.connected = true;
      s.email = claims.email || s.email;
      s.name = claims.name || s.name;
      s.sub = claims.sub || s.sub;
      s.refreshTokenEnc = sealedRefresh;
      s.folderId = folder.id;
      s.keyFileId = keyInfo.keyFileId || s.keyFileId;
      s.vaultLocked = true;
      s.vaultSetupRequired = false;
      s.paused = true;
      s.pauseReason = 'vault-locked';
      s.connectedAt = new Date().toISOString();
      return s;
    });
    notify();
    if (tokens && claims && claims.sub) {
      try {
        const syncService = require('../sync-service');
        if (typeof syncService.syncGoogleIdentityFromDrive === 'function') {
          syncService.syncGoogleIdentityFromDrive(claims, { remember: true });
        }
      } catch (e) {}
    }
    return {
      success: true,
      connected: true,
      vaultLocked: true,
      missingKeyForSnapshots: Boolean(keyInfo.missingKey),
      code: 'E_VAULT_RECOVERY_REQUIRED',
      warning: keyInfo.missingKey
        ? 'Existing encrypted backups were found without a key file. Enter your Sync Key (INVX-...) to unlock them.'
        : 'Signed in with Google. Enter your Recovery Key (or Sync Key) to unlock this device.',
      status: getStatus(),
    };
  }

  const snapshots = sortSnapshotsNewestFirst(files);
  const newest = snapshots[0] || null;
  let remoteCatalog = null;
  let remoteCatalogFile = null;
  try {
    const cat = await fetchRemoteCatalog({ folderId: folder.id, key: keyInfo.key, files });
    remoteCatalog = cat.catalog;
    remoteCatalogFile = cat.file;
  } catch (_) {}

  let legacyMigration = false;
  let verification = { verified: true, reason: null };

  if (newest) {
    try {
      const envelope = await getClient().downloadSnapshot(newest.id);
      const parsed = parseEnvelope(envelope);
      if (parsed.version === 2) {
        let key = keyInfo.key;
        if (String(parsed.header.keyId).toLowerCase() !== syncKeyId(key)) {
          const adopted = await adoptKeyForSnapshot({ sub: claims.sub, files, header: parsed.header, recoveryKey });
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
      verification = { verified: false, reason: 'unverified' };
    }
  }

  let hasLocalUserData = true;
  try {
    hasLocalUserData = database.hasUserWorkspaceData();
  } catch (_) {}

  const remoteHasBooks = Boolean(newest || (remoteCatalog && remoteCatalog.head && remoteCatalog.head.snapshotId));
  let conflict = null;
  let needsRestorePrompt = false;
  if (!hasLocalUserData && remoteHasBooks) {
    needsRestorePrompt = true;
    const targetSnapId = remoteCatalog?.head?.snapshotId || newest?.id || '';
    const targetSnapName = remoteCatalog?.head?.snapshotName || newest?.name || 'Existing cloud backup';
    conflict = {
      reason: 'existing-remote-books',
      fileId: targetSnapId,
      name: targetSnapName,
      createdAt: newest?.createdTime || remoteCatalog?.head?.updatedAt || null,
      deviceName: (newest?.appProperties?.deviceName) || 'Another device',
    };
  } else if (newest && newest.id !== previous.lastFileId) {
    conflict = {
      reason: previous.lastFileId ? 'remote-change' : 'other-device',
      fileId: newest.id,
      name: newest.name,
      createdAt: newest.createdTime || null,
      deviceName: (newest.appProperties && newest.appProperties.deviceName) || 'Another device',
    };
  }

  driveState.updateState((s) => {
    s.connected = true;
    s.email = claims.email || s.email;
    s.name = claims.name || s.name;
    s.sub = claims.sub || s.sub;
    s.refreshTokenEnc = sealedRefresh;
    s.folderId = folder.id;
    s.connectedAt = new Date().toISOString();
    s.vaultLocked = false;
    s.vaultSetupRequired = false;
    if (remoteCatalog) {
      s.vaultId = remoteCatalog.vaultId;
      s.catalogFileId = remoteCatalogFile?.id || s.catalogFileId;
      s.catalogRevision = remoteCatalog.revision;
      s.appProfile = remoteCatalog.appProfile;
      s.lastSyncedCatalog = remoteCatalog;
    }
    s.lastError = null;
    s.lastResult = null;
    s.keyConflict = null;
    s.conflict = conflict;
    s.paused = Boolean(conflict);
    s.pauseReason = needsRestorePrompt ? 'restore-prompt' : conflict ? 'conflict' : null;
    if (legacyMigration && !conflict) {
      s.paused = false;
      s.pauseReason = null;
    }
    return s;
  });

  notify();

  if (tokens && claims && claims.sub) {
    try {
      const syncService = require('../sync-service');
      if (typeof syncService.syncGoogleIdentityFromDrive === 'function') {
        syncService.syncGoogleIdentityFromDrive(claims, { remember: true });
      }
    } catch (e) {}
  }

  const remote = {
    exists: remoteHasBooks,
    count: snapshots.length,
    newest: newest ? summarizeSnapshot(newest) : null,
    catalog: remoteCatalog,
  };
  const base = {
    success: true,
    connected: true,
    vaultLocked: false,
    needsRestorePrompt,
    keyCreated: Boolean(keyInfo.created),
    keyAdopted: Boolean(keyInfo.adopted),
    key: keySummary(keyInfo.key),
    catalog: remoteCatalog,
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
  pendingSetupKey = null;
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
    s.vaultSetupRequired = false;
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

async function unlockVault({ recoveryKey = '', syncKeyText = '' } = {}) {
  try {
    const state = requireConnected();
    const sub = requireSub(state);
    const folderId = await folderIdFor(state);
    const files = await getClient().listFolderFiles(folderId);
    const remoteKeys = sortKeyFilesNewestFirst(files);

    let key = null;
    let matchedFile = remoteKeys[0] || null;
    if (syncKeyText && String(syncKeyText).trim()) {
      const candidateKey = parseSyncKey(syncKeyText);
      const match = remoteKeys.find(
        (f) =>
          String(f.appProperties?.keyId || '').toLowerCase() === syncKeyId(candidateKey) ||
          f.name === keyFileName(syncKeyId(candidateKey))
      );
      if (remoteKeys.length > 0 && !match) {
        return {
          success: false,
          code: 'E_BACKUP_WRONG_KEY',
          error: 'That Sync Key does not match the key file stored in this Google Drive vault.',
        };
      }
      key = candidateKey;
      matchedFile = match || matchedFile;
    } else {
      if (!remoteKeys.length) {
        return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'No key file found in Google Drive.' };
      }
      let lastErr = null;
      const { hasV2, candidates } = preferV2KeyFiles(await loadKeyFileCandidates(files));
      for (const { file: candidate, parsed } of candidates) {
        if (!parsed) {
          lastErr = recoveryRequiredError();
          continue;
        }
        try {
          key = unwrapSyncKeyAny({ file: parsed, sub, recoveryKey, allowLegacy: !hasV2 });
          matchedFile = candidate;
          break;
        } catch (err) {
          lastErr = hasV2 ? recoveryRequiredError() : err;
        }
      }
      if (!key) {
        return {
          success: false,
          code: hasV2 ? 'E_VAULT_RECOVERY_REQUIRED' : (lastErr?.code || 'E_KEY_FILE_AUTH'),
          error: friendlyDriveError(lastErr) || 'Could not unlock the Drive vault.',
        };
      }
    }

    storeSyncKey(key, {
      keyFileId: matchedFile?.id || state.keyFileId,
      keyFileUpdatedAt: matchedFile?.modifiedTime || new Date().toISOString(),
    });

    let remoteCatalog = null;
    let remoteCatalogFile = null;
    try {
      const cat = await fetchRemoteCatalog({ folderId, key, files });
      remoteCatalog = cat.catalog;
      remoteCatalogFile = cat.file;
    } catch (_) {}

    driveState.updateState((s) => {
      s.vaultLocked = false;
      s.paused = false;
      s.pauseReason = null;
      s.lastError = null;
      if (remoteCatalog) {
        s.vaultId = remoteCatalog.vaultId;
        s.catalogFileId = remoteCatalogFile?.id || s.catalogFileId;
        s.catalogRevision = remoteCatalog.revision;
        s.appProfile = remoteCatalog.appProfile;
        s.lastSyncedCatalog = remoteCatalog;
      }
      return s;
    });
    notify();
    return { success: true, catalog: remoteCatalog, key: keySummary(key), status: getStatus() };
  } catch (err) {
    return { success: false, code: err.code || 'E_KEY_FILE_AUTH', error: friendlyDriveError(err) };
  }
}

async function initializeVault({ recoveryKey = '', skipInitialBackup = false, appProfile = null } = {}) {
  if (initializePromise) return initializePromise;
  initializePromise = (async () => {
    try {
      const state = requireConnected();
      const sub = requireSub(state);
      const startSub = sub;
      const secret = recoveryKey && String(recoveryKey).trim();
      if (!secret) {
        return {
          success: false,
          code: 'E_VAULT_RECOVERY_REQUIRED',
          error: 'Enter or confirm a Recovery Key to initialize your Drive vault.',
        };
      }
      normalizeRecoverySecret(secret);
      const folderId = await folderIdFor(state);
      const files = await getClient().listFolderFiles(folderId);

      // Cancel cleanly if account switched or signed out mid-setup
      const current = driveState.loadState();
      if (!current.connected || current.sub !== startSub) {
        pendingSetupKey = null;
        return { success: false, code: 'E_ACCOUNT_CHANGED', error: 'Account changed during vault setup.' };
      }

      const remoteKeys = sortKeyFilesNewestFirst(files);
      const remoteSnaps = sortSnapshotsNewestFirst(files);
      const remoteCats = sortCatalogsNewestFirst(files);

      let key = null;
      let keyFileId = null;
      let keyFileUpdatedAt = new Date().toISOString();
      let vaultId = current.vaultId || '';

      if (remoteKeys.length > 0) {
        // Interrupted setup recovery: rediscover existing vault and adopt if recoveryKey matches
        let matched = null;
        const { hasV2, candidates } = preferV2KeyFiles(await loadKeyFileCandidates(files));
        for (const { file: cand, parsed } of candidates) {
          if (!parsed) continue;
          try {
            const unwrapped = unwrapSyncKeyAny({ file: parsed, sub, recoveryKey: secret, allowLegacy: !hasV2 });
            if (keyFileMatches(parsed, unwrapped)) {
              key = unwrapped;
              matched = cand;
              if (parsed.vaultId) vaultId = parsed.vaultId;
              break;
            }
          } catch (_) {}
        }
        if (!key) {
          return {
            success: false,
            code: 'E_VAULT_EXISTS',
            error: 'A Drive vault already exists for this account. Unlock it with its Recovery Key instead.',
          };
        }
        keyFileId = matched.id;
        keyFileUpdatedAt = matched.modifiedTime || keyFileUpdatedAt;
      } else if (remoteSnaps.length > 0 || remoteCats.length > 0) {
        return {
          success: false,
          code: 'E_VAULT_RECOVERY_REQUIRED',
          error: 'Existing encrypted backups were found without a key file. Unlock with your Sync Key (INVX-...) instead.',
        };
      } else {
        key = localSyncKey() || pendingSetupKey || (pendingSetupKey = generateSyncKey());
        vaultId = vaultId || `vlt-${syncKeyId(key)}-${crypto.randomBytes(6).toString('hex')}`;
        const { uploaded } = await uploadKeyFileFor({
          folderId,
          key,
          sub,
          recoveryKey: secret,
          vaultId,
          createdAt: current.keyCreatedAt || undefined,
        });
        keyFileId = uploaded.id;
        keyFileUpdatedAt = uploaded.modifiedTime || keyFileUpdatedAt;
      }

      const postUpload = driveState.loadState();
      if (!postUpload.connected || postUpload.sub !== startSub) {
        pendingSetupKey = null;
        return { success: false, code: 'E_ACCOUNT_CHANGED', error: 'Account changed during vault setup.' };
      }

      storeSyncKey(key, {
        keyFileId,
        keyFileUpdatedAt,
        createdAt: postUpload.keyCreatedAt || new Date().toISOString(),
      });
      driveState.updateState((s) => {
        s.vaultId = vaultId || s.vaultId;
        s.vaultLocked = false;
        s.vaultSetupRequired = false;
        s.paused = false;
        s.pauseReason = null;
        s.lastError = null;
        return s;
      });
      pendingSetupKey = null;

      let backup = null;
      if (!skipInitialBackup) {
        backup = await backupNow({ reason: 'initial', force: true });
        if (!backup || backup.success === false) {
          return {
            success: false,
            code: backup?.code || 'E_BACKUP_FAILED',
            error: backup?.error || 'Vault key was saved, but initial backup failed. Retry backup.',
            status: getStatus(),
          };
        }
      } else {
        await syncCatalogOnPublish({
          folderId,
          key,
          state: driveState.loadState(),
          profileOverride: appProfile,
        });
      }

      const verifiedCatalog = await fetchRemoteCatalog({ folderId, key }).catch(() => ({ catalog: null }));
      if (!verifiedCatalog?.catalog) {
        return {
          success: false,
          code: 'E_CATALOG_VERIFY',
          error: 'Vault key was created, but catalog verification did not complete. Retry to verify.',
          status: getStatus(),
        };
      }

      notify();
      return {
        success: true,
        vaultId: verifiedCatalog.catalog.vaultId || vaultId,
        keyFileId,
        version: 2,
        backup,
        catalog: verifiedCatalog.catalog,
        status: getStatus(),
      };
    } catch (err) {
      return { success: false, code: err.code || 'E_VAULT_SETUP_FAILED', error: friendlyDriveError(err) };
    } finally {
      initializePromise = null;
    }
  })();
  return initializePromise;
}

async function cancelVaultSetup() {
  pendingSetupKey = null;
  await disconnect({ revoke: false });
  return { success: true, status: getStatus() };
}

async function setupRecoveryKey({ recoveryKey = '' } = {}) {
  try {
    const state = requireConnected();
    const sub = requireSub(state);
    const key = localSyncKey();
    if (!key) {
      return { success: false, code: 'E_SYNC_KEY_REQUIRED', error: 'Connect and unlock Google Drive first.' };
    }
    const secret = recoveryKey && String(recoveryKey).trim() ? String(recoveryKey).trim() : generateRecoveryKey();
    const folderId = await folderIdFor(state);
    const vaultId = state.vaultId || `vlt-${syncKeyId(key)}-${crypto.randomBytes(6).toString('hex')}`;
    const { uploaded } = await uploadKeyFileFor({
      folderId,
      key,
      sub,
      recoveryKey: secret,
      vaultId,
      createdAt: state.keyCreatedAt || undefined,
    });
    storeSyncKey(key, {
      keyFileId: uploaded.id,
      keyFileUpdatedAt: uploaded.modifiedTime || new Date().toISOString(),
    });
    driveState.updateState((s) => {
      s.vaultId = s.vaultId || vaultId;
      return s;
    });
    notify();
    return {
      success: true,
      recoveryKey: secret,
      keyFileId: uploaded.id,
      version: 2,
      status: getStatus(),
    };
  } catch (err) {
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }
}

async function getCatalog() {
  try {
    const state = requireConnected();
    const key = localSyncKey();
    if (!key) return { success: false, code: 'E_VAULT_RECOVERY_REQUIRED', error: 'Unlock vault first.' };
    const folderId = await folderIdFor(state);
    const { file, catalog } = await fetchRemoteCatalog({ folderId, key });
    if (catalog) {
      driveState.updateState((s) => {
        s.vaultId = catalog.vaultId;
        s.catalogFileId = file?.id || s.catalogFileId;
        s.catalogRevision = catalog.revision;
        s.appProfile = catalog.appProfile;
        s.lastSyncedCatalog = catalog;
        return s;
      });
      notify();
    }
    return { success: true, file, catalog, status: getStatus() };
  } catch (err) {
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }
}

async function updateCatalogProfile(profilePatch = {}) {
  try {
    const state = requireConnected();
    const key = localSyncKey();
    if (!key) return { success: false, code: 'E_VAULT_RECOVERY_REQUIRED', error: 'Unlock vault first.' };
    const folderId = await folderIdFor(state);
    const nextProfile = {
      ...(state.appProfile || {}),
      ...profilePatch,
      updatedAt: new Date().toISOString(),
    };
    const res = await syncCatalogOnPublish({
      folderId,
      key,
      state,
      profileOverride: nextProfile,
    });
    notify();
    return { success: true, catalog: res.catalog, status: getStatus() };
  } catch (err) {
    return { success: false, code: err.code, error: friendlyDriveError(err) };
  }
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

async function resolveKeyConflict({ action, recoveryKey = '' } = {}) {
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
      const key = unwrapSyncKeyAny({ file: parsed, sub, recoveryKey: recoveryKey || conflict.recoveryKey || '' });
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
    const secret = (recoveryKey && String(recoveryKey).trim()) || conflict.recoveryKey || '';
    if (!secret || !String(secret).trim()) {
      return {
        success: false,
        code: 'E_VAULT_RECOVERY_REQUIRED',
        error: 'A Recovery Key is required to publish your local key to Google Drive.',
      };
    }
    const folderId = await folderIdFor(state);
    try {
      const { uploaded } = await uploadKeyFileFor({
        folderId,
        key,
        sub,
        account: state.email || '',
        recoveryKey: secret,
        vaultId: state.vaultId || `vlt-${syncKeyId(key)}-${crypto.randomBytes(6).toString('hex')}`,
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

async function rotateSyncKey({ deleteOldSnapshots = false, recoveryKey = '' } = {}) {
  const state = requireConnected();
  const sub = requireSub(state);
  const folderId = await folderIdFor(state);

  const secret = recoveryKey && String(recoveryKey).trim() ? String(recoveryKey).trim() : generateRecoveryKey();
  const prevKey = localSyncKey();
  const newKey = generateSyncKey();
  const vaultId = state.vaultId || `vlt-${syncKeyId(newKey)}-${crypto.randomBytes(6).toString('hex')}`;
  try {
    const { uploaded } = await uploadKeyFileFor({
      folderId,
      key: newKey,
      sub,
      account: state.email || '',
      recoveryKey: secret,
      vaultId,
    });
    if (prevKey) {
      try {
        const oldCat = await fetchRemoteCatalog({ folderId, key: prevKey });
        if (oldCat?.file && oldCat?.catalog) {
          const rewrappedCat = {
            ...oldCat.catalog,
            keyRef: {
              keyId: syncKeyId(newKey),
              keyFingerprint: syncKeyFingerprint(newKey),
              version: 2,
            },
          };
          const envelope = await sealCatalog({ catalog: rewrappedCat, key: newKey });
          const props = catalogPublicProperties({
            vaultId: rewrappedCat.vaultId,
            revision: rewrappedCat.revision,
            schemaVersion: CURRENT_SCHEMA_VERSION,
          });
          await getClient().updateCatalogFile({ fileId: oldCat.file.id, buffer: envelope, appProperties: props });
        }
      } catch (_) {}
    }
    storeSyncKey(newKey, {
      keyFileId: uploaded.id,
      keyFileUpdatedAt: uploaded.modifiedTime || new Date().toISOString(),
      createdAt: new Date().toISOString(),
    });
    driveState.updateState((s) => {
      s.vaultId = s.vaultId || vaultId;
      return s;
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
    recoveryKey: secret,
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

async function runBackup({ reason, force, signal = null }) {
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

  const throwIfCancelled = () => {
    if (signal && signal.aborted) {
      const err = new Error('Backup cancelled.');
      err.code = 'E_DRIVE_CANCELLED';
      throw err;
    }
  };

  throwIfCancelled();
  reportBackupStage('preparing');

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

  let uploaded = null;
  let catalogStarted = false;

  try {
    throwIfCancelled();
    const plaintext = database.exportPlaintext();
    let schemaVersion = null;
    try {
      const row = database.getDatabase().prepare('SELECT version FROM db_schema_version WHERE id = 1').get();
      if (row && Number.isInteger(row.version)) schemaVersion = row.version;
    } catch (e) {}

    // Export/save finished; encryption is the next cancellable stage.
    throwIfCancelled();
    reportBackupStage('encrypting');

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

    throwIfCancelled();
    reportBackupStage('uploading');

    const name = snapshotName(createdAt);
    const expectedHash = sha256(envelope);
    uploaded = await getClient().uploadSnapshot({
      folderId,
      name,
      buffer: envelope,
      signal,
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
        sha256: expectedHash,
      },
    });

    // A cancel that landed right after the upload must not mark the snapshot
    // as the head; the orphaned file is removed by the catch below.
    throwIfCancelled();
    reportBackupStage('verifying');

    // Readback verification before marking backup healthy
    if (!uploaded || !uploaded.id) {
      const err = new Error('Google Drive did not return a snapshot file id.');
      err.code = 'E_DRIVE_VERIFY_FAILED';
      throw err;
    }
    const verifiedMeta = await getClient().getFileMetadata(uploaded.id, { signal });
    if (verifiedMeta && Number(verifiedMeta.size || 0) > 0 && Number(verifiedMeta.size) !== envelope.length) {
      const err = new Error('Uploaded backup size verification failed in Google Drive.');
      err.code = 'E_DRIVE_VERIFY_FAILED';
      throw err;
    }

    throwIfCancelled();
    reportBackupStage('catalog');

    let companyCount = null;
    try {
      const cnt = database.getDatabase().prepare('SELECT COUNT(*) AS cnt FROM company').get();
      companyCount = Number(cnt?.cnt || 0);
    } catch (_) {}
    const scopeLabel =
      companyCount === null
        ? 'Whole workspace'
        : `Whole workspace — all ${companyCount} ${companyCount === 1 ? 'company' : 'companies'}`;

    // Past this point the catalog may already reference the new snapshot, so a
    // cancel no longer deletes the upload; the backup is allowed to finish.
    catalogStarted = true;
    await syncCatalogOnPublish({
      folderId,
      key,
      state: driveState.loadState(),
      signal,
      headInfo: {
        snapshotId: uploaded.id,
        snapshotName: uploaded.name || name,
        updatedAt: createdAt,
        deviceId: state.deviceId,
        companyCount,
        scopeLabel,
      },
    });

    reportBackupStage('pruning');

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
      s.lastRevisionId = verifiedMeta?.headRevisionId || uploaded.headRevisionId || null;
      s.lastSize = envelope.length;
      s.lastResult = 'ok';
      s.lastError = null;
      s.localDirtySinceHead = false;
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
  } catch (err) {
    const cancelled = (signal && signal.aborted) || (err && err.code === 'E_DRIVE_CANCELLED');
    if (!cancelled) throw err;

    // Remove the just-uploaded snapshot only while nothing references it yet.
    if (uploaded && uploaded.id && !catalogStarted) {
      try {
        await getClient().deleteSnapshot(uploaded.id);
      } catch (_) {}
    }
    const cancelErr = new Error('Backup cancelled.');
    cancelErr.code = 'E_DRIVE_CANCELLED';
    throw cancelErr;
  }
}

async function backupNow({ reason = 'manual', force = false, signal = null } = {}) {
  if (backupPromise) {
    return { success: false, code: 'E_BACKUP_BUSY', error: 'A backup is already running.' };
  }

  const controller = new AbortController();
  backupAbort = controller;
  let removeExternalAbort = null;
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      const onAbort = () => controller.abort();
      signal.addEventListener('abort', onAbort, { once: true });
      removeExternalAbort = () => signal.removeEventListener('abort', onAbort);
    }
  }

  backupPromise = runBackup({ reason, force, signal: controller.signal })
    .catch((err) => ({
      success: false,
      code: err.code,
      error: err.code === 'E_DRIVE_CANCELLED' ? 'Backup cancelled.' : friendlyDriveError(err),
      conflict: err.conflict,
    }))
    .finally(() => {
      backupPromise = null;
      backupAbort = null;
      backupStage = null;
      if (removeExternalAbort) removeExternalAbort();
      notify();
    });

  const result = await backupPromise;
  if (
    result &&
    result.success === false &&
    result.code !== 'E_DRIVE_CONFLICT' &&
    result.code !== 'E_BACKUP_BUSY' &&
    result.code !== 'E_SYNC_KEY_REQUIRED' &&
    result.code !== 'E_DRIVE_CANCELLED'
  ) {
    result.error = markFailure({ code: result.code, message: result.error });
  }
  return result;
}

/** Abort the in-flight Google sign-in (loopback wait). */
function cancelConnect() {
  if (!connectAbort) return { cancelled: false };
  try {
    connectAbort.abort();
  } catch (e) {}
  return { cancelled: true };
}

/** Abort the in-flight backup; state is only advanced after every stage succeeds. */
function cancelBackup() {
  if (!backupAbort) return { cancelled: false };
  try {
    backupAbort.abort();
  } catch (e) {}
  return { cancelled: true };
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
    await database.initDatabase();

    driveState.updateState((s) => {
      s.lastRestoredAt = new Date().toISOString();
      s.lastBackupAt = header.createdAt || s.lastBackupAt;
      s.lastFileId = snapshot.id;
      s.lastSnapshotId = snapshot.id;
      s.lastRevisionId = snapshot.headRevisionId || null;
      s.lastResult = 'ok';
      s.lastError = null;
      s.localDirtySinceHead = false;
      s.pendingPublish = null;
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

    const counts = {
      companyCount: 'unavailable',
      invoiceCount: 'unavailable',
      voucherCount: 'unavailable',
      customerCount: 'unavailable',
      productCount: 'unavailable',
    };
    let companies = [];
    let countsAvailable = false;
    try {
      const SQL = await getSqlModule();
      const testDb = new SQL.Database(plaintext);
      try {
        const getCount = (tbl) => {
          try {
            const r = testDb.exec('SELECT count(*) FROM ' + tbl);
            return Number(r[0]?.values[0]?.[0] ?? 0);
          } catch (_) {
            return 'unavailable';
          }
        };
        counts.companyCount = getCount('company');
        counts.invoiceCount = getCount('invoices');
        counts.voucherCount = getCount('vouchers');
        counts.customerCount = getCount('customers');
        counts.productCount = getCount('products');
        countsAvailable = counts.companyCount !== 'unavailable';
        try {
          const r = testDb.exec('SELECT id, name, gstin FROM company ORDER BY id ASC');
          if (r && r[0]) {
            companies = (r[0].values || []).map((row) => ({
              id: row[0],
              name: row[1] || `Company #${row[0]}`,
              gstin: row[2] || '',
            }));
          }
        } catch (_) {}
      } finally {
        testDb.close();
      }
    } catch (_) {}

    const scopeLabel =
      counts.companyCount === 'unavailable'
        ? 'Whole workspace'
        : `Whole workspace — all ${counts.companyCount} ${counts.companyCount === 1 ? 'company' : 'companies'}`;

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
        scope: 'whole-workspace',
        scopeLabel,
        countsAvailable,
        counts,
        companies,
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

async function publishPendingProposalStep(pending, proposalFileRef = null) {
  let snapshotId = pending.snapshotFileId || null;
  let backupResult = null;
  if (pending.stage === 'needs-head-publish' || !snapshotId) {
    backupResult = await backupNow({ reason: 'proposal-accepted', force: true });
    if (!backupResult || backupResult.success === false) {
      return {
        success: false,
        appliedLocally: true,
        pendingPublish: true,
        statusLabel: 'Applied locally — waiting to publish',
        code: backupResult?.code || 'E_PUBLISH_PENDING',
        error:
          'Changes were applied locally, but Drive could not be updated yet. Click "Retry Publish" when back online — ledger and stock will not be double-posted.',
        safetyCopy: pending.safetyCopy || null,
        status: getStatus(),
      };
    }
    snapshotId = backupResult.fileId;
    driveState.updateState((s) => {
      if (s.pendingPublish) {
        s.pendingPublish = {
          ...s.pendingPublish,
          stage: 'needs-proposal-mark',
          snapshotFileId: snapshotId,
        };
      }
      return s;
    });
  }

  let targetProposalFile = proposalFileRef;
  if (!targetProposalFile) {
    try {
      const folderId = await folderIdFor(driveState.loadState());
      const proposals = await getClient().listProposals(folderId);
      targetProposalFile = proposals.find((p) => p.id === pending.proposalFileId) || null;
    } catch (err) {
      return {
        success: false,
        appliedLocally: true,
        pendingPublish: true,
        statusLabel: 'Applied locally — waiting to publish',
        code: err.code || 'E_PUBLISH_PENDING',
        error: 'Head backup uploaded, waiting to mark proposal accepted on Drive. Click Retry Publish to finish.',
        headSnapshotId: snapshotId,
        safetyCopy: pending.safetyCopy || null,
        status: getStatus(),
      };
    }
  }

  if (targetProposalFile) {
    let newProposalName = targetProposalFile.name || pending.proposalName || 'proposal.invb';
    if (!newProposalName.includes('.accepted.')) {
      newProposalName = newProposalName.replace(/\.invb$/, '.accepted.invb');
    }
    try {
      await getClient().renameFile(pending.proposalFileId, newProposalName, {
        ...(targetProposalFile.appProperties || {}),
        app: 'invoix',
        kind: 'proposal',
        status: 'accepted',
        headSnapshotId: snapshotId || '',
        acceptedAt: pending.appliedAt || new Date().toISOString(),
      });
    } catch (err) {
      return {
        success: false,
        appliedLocally: true,
        pendingPublish: true,
        statusLabel: 'Applied locally — waiting to publish',
        code: err.code || 'E_PUBLISH_PENDING',
        error: 'New head snapshot published, waiting to mark proposal accepted on Drive. Click Retry Publish to finish.',
        headSnapshotId: snapshotId,
        safetyCopy: pending.safetyCopy || null,
        status: getStatus(),
      };
    }
  }

  driveState.updateState((s) => {
    s.pendingPublish = null;
    s.localDirtySinceHead = false;
    return s;
  });
  notify();

  return {
    success: true,
    safetyCopy: pending.safetyCopy || null,
    headSnapshotId: snapshotId,
    backup: backupResult,
    status: getStatus(),
  };
}

async function retryPendingPublish() {
  if (acceptPromise) {
    return { success: false, code: 'E_PROPOSAL_BUSY', error: 'A proposal publish operation is already running.' };
  }
  const state = driveState.loadState();
  if (!state.pendingPublish) {
    return { success: true, nothingPending: true, status: getStatus() };
  }
  acceptPromise = publishPendingProposalStep(state.pendingPublish).finally(() => {
    acceptPromise = null;
  });
  return acceptPromise;
}

/** Accept and apply a proposal to local database (§Phase 5c). */
async function acceptProposal({ fileId, passphrase, expectedParentSnapshotId = null } = {}) {
  if (!fileId) {
    return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'Choose a proposal to accept.' };
  }
  if (acceptPromise) {
    return { success: false, code: 'E_PROPOSAL_BUSY', error: 'Already applying a proposal. Wait for it to finish.' };
  }

  acceptPromise = (async () => {
    try {
      const state = requireConnected();

      if (state.pendingPublish) {
        if (state.pendingPublish.proposalFileId === fileId) {
          return await publishPendingProposalStep(state.pendingPublish);
        }
        return {
          success: false,
          code: 'E_PROPOSAL_PENDING_PUBLISH',
          error: 'Another proposal is applied locally and waiting to publish. Retry publishing it before accepting a new one.',
          status: getStatus(),
        };
      }

      if (Array.isArray(state.acceptedProposalIds) && state.acceptedProposalIds.includes(fileId)) {
        return {
          success: false,
          code: 'E_PROPOSAL_ALREADY_APPLIED',
          error: 'This proposal has already been applied to your books.',
        };
      }

      const folderId = await folderIdFor(state);
      const allFiles = await getClient().listFolderFiles(folderId);
      const proposalFile = allFiles.find((f) => f.id === fileId && (f.appProperties?.kind === 'proposal' || String(f.name || '').startsWith('invoix-proposal-')));
      if (!proposalFile) {
        return { success: false, code: 'E_DRIVE_NOT_FOUND', error: 'Proposal file not found in Google Drive.' };
      }

      if (proposalStatus(proposalFile) === 'accepted') {
        return { success: false, code: 'E_PROPOSAL_ALREADY_APPLIED', error: 'This proposal is already marked accepted in Drive.' };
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
      // Same guard as drive:restore: never overwrite local books with a
      // database created by a newer Invoix build.
      const headerSchema = Number(header.db_schema_version ?? header.schemaVersion);
      const currentSchema = CURRENT_SCHEMA_VERSION;
      if (Number.isFinite(headerSchema) && headerSchema > currentSchema) {
        return {
          success: false,
          code: 'E_BACKUP_NEWER',
          error: 'This proposal was created by a newer version of Invoix. Update the app first.',
        };
      }

      const inspected = database.inspectPlaintextDatabase(plaintext);
      if (!inspected.integrityOk) {
        return {
          success: false,
          code: 'E_BACKUP_CORRUPT',
          error: 'Proposal database failed integrity check.',
        };
      }
      if (inspected.schemaVersion && Number(inspected.schemaVersion) > currentSchema) {
        return {
          success: false,
          code: 'E_BACKUP_NEWER',
          error: 'This proposal was created by a newer version of Invoix. Update the app first.',
        };
      }

      const proposalParentId = header.parentSnapshotId || proposalFile.appProperties?.parentSnapshotId || null;
      const newestSnapshot = sortSnapshotsNewestFirst(allFiles)[0] || null;
      // Divergence checks are mandatory. A renderer-supplied `forceRebase`
      // flag is deliberately not accepted: it used to skip every check.
      const expectedChanged = Boolean(
        expectedParentSnapshotId && proposalParentId && expectedParentIdMismatch(expectedParentSnapshotId, proposalParentId)
      );
      const localHeadChanged = Boolean(
        proposalParentId && state.lastSnapshotId && proposalParentId !== state.lastSnapshotId
      );
      const remoteHeadChanged = Boolean(
        proposalParentId && newestSnapshot && proposalParentId !== newestSnapshot.id
      );
      const localEditsMade = Boolean(state.localDirtySinceHead);

      if (expectedChanged || localHeadChanged || remoteHeadChanged || localEditsMade) {
        return {
          success: false,
          code: 'E_PROPOSAL_DIVERGED',
          error:
            'Your desktop books or remote Drive head changed after this proposal was created (including edits in any company). Re-open proposal diff or resolve conflict before accepting so nothing is overwritten.',
          details: {
            proposalParentId,
            localSnapshotId: state.lastSnapshotId || null,
            remoteSnapshotId: newestSnapshot?.id || null,
            localDirtySinceHead: localEditsMade,
          },
        };
      }

      // 1. Safety copy of current database
      const safetyCopy = database.createSafetyCopy();

      // 2. Atomic replace with proposal plaintext & async re-open before network I/O
      database.replaceFromPlaintext(plaintext);
      await database.initDatabase();

      // 3. Persist durable local-applied state BEFORE attempting Drive upload/rename
      const appliedAt = new Date().toISOString();
      const pending = {
        proposalFileId: fileId,
        proposalName: proposalFile.name,
        baseSnapshotId: proposalParentId || state.lastSnapshotId || null,
        appliedAt,
        safetyCopy,
        stage: 'needs-head-publish',
        snapshotFileId: null,
      };
      driveState.updateState((s) => {
        s.pendingPublish = pending;
        s.acceptedProposalIds = [...(s.acceptedProposalIds || []), fileId].slice(-50);
        s.localDirtySinceHead = false;
        return s;
      });
      notify();

      return await publishPendingProposalStep(pending, proposalFile);
    } catch (err) {
      return { success: false, code: err.code, error: friendlyDriveError(err) };
    } finally {
      acceptPromise = null;
    }
  })();

  return acceptPromise;
}

function expectedParentIdMismatch(a, b) {
  return Boolean(a && b && String(a) !== String(b));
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

function __setClientForTest(customClient) {
  clientCache = customClient || null;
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
  markLocalDirty,
  connect,
  cancelConnect,
  disconnect,
  unlockVault,
  initializeVault,
  cancelVaultSetup,
  uploadKeyFileFor,
  resolveKeyAfterConsent,
  setupRecoveryKey,
  getCatalog,
  updateCatalogProfile,
  listSnapshots,
  listProposals,
  fetchProposal,
  acceptProposal,
  retryPendingPublish,
  rejectProposal,
  backupNow,
  cancelBackup,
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
  __setClientForTest,
};
