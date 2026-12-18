'use strict';

/**
 * Persistent state for Google Drive backup.
 *
 * Stored in the app's userData folder. The refresh token and the cached backup
 * passphrase are sealed with Electron safeStorage (DPAPI on Windows), so a copy
 * of the JSON file on another machine cannot be used to reach the user's Drive.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { app, safeStorage } = require('electron');

const STATE_FILENAME = 'drive-config.json';
const SECRET_PREFIX = 'dpapi:v1:';

function defaults() {
  return {
    version: 1,
    deviceId: crypto.randomBytes(16).toString('hex'),
    deviceName: defaultDeviceName(),
    connected: false,
    email: null,
    name: null,
    sub: null,
    refreshTokenEnc: null,
    passphraseEnc: null,
    syncKeyEnc: null,
    keyId: null,
    keyFingerprint: null,
    keyFileId: null,
    keyFileUpdatedAt: null,
    keyCreatedAt: null,
    keyConflict: null,
    requireSyncKeyOnLaunch: false,
    folderId: null,
    autoBackup: true,
    paused: false,
    pauseReason: null,
    conflict: null,
    customClientId: null,
    customClientSecretEnc: null,
    lastBackupAt: null,
    lastFileId: null,
    lastSnapshotId: null,
    lastRevisionId: null,
    lastSize: null,
    lastResult: null,
    lastError: null,
    lastRestoredAt: null,
    lastProposalCheckAt: null,
    pendingProposalCount: 0,
    connectedAt: null,
    vaultId: null,
    vaultLocked: false,
    vaultSetupRequired: false,
    catalogFileId: null,
    catalogRevision: 0,
    appProfile: null,
    lastSyncedCatalog: null,
    localDirtySinceHead: false,
    pendingPublish: null,
    acceptedProposalIds: [],
  };
}

function defaultDeviceName() {
  let host = '';
  try {
    host = os.hostname() || '';
  } catch (e) {}
  host = host.trim().slice(0, 60);
  return host || 'This PC';
}

function getUserDataDir() {
  try {
    return app?.getPath ? app.getPath('userData') : (process.env.INVOIX_USER_DATA || process.cwd());
  } catch (e) {
    return process.env.INVOIX_USER_DATA || process.cwd();
  }
}

function getStatePath() {
  return path.join(getUserDataDir(), STATE_FILENAME);
}

function isKeystoreAvailable() {
  try {
    return Boolean(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable());
  } catch (e) {
    return false;
  }
}

function keystoreError() {
  const err = new Error(
    'Windows could not protect the Google Drive token on this PC. Sign in to Windows with your normal account and try again.'
  );
  err.code = 'E_DRIVE_KEYSTORE';
  return err;
}

function encryptSecret(value) {
  if (value === null || value === undefined || value === '') return null;
  if (!isKeystoreAvailable()) throw keystoreError();
  const sealed = safeStorage.encryptString(String(value));
  return SECRET_PREFIX + sealed.toString('base64');
}

function decryptSecret(value) {
  if (!value) return null;
  if (!String(value).startsWith(SECRET_PREFIX)) return null;
  if (!isKeystoreAvailable()) throw keystoreError();
  const raw = Buffer.from(String(value).slice(SECRET_PREFIX.length), 'base64');
  return safeStorage.decryptString(raw);
}

function sanitize(state) {
  const base = defaults();
  if (!state || typeof state !== 'object') return base;
  const merged = { ...base, ...state };
  merged.version = 1;
  if (!merged.deviceId || typeof merged.deviceId !== 'string') merged.deviceId = base.deviceId;
  if (!merged.deviceName || typeof merged.deviceName !== 'string') merged.deviceName = base.deviceName;
  merged.connected = Boolean(merged.connected && merged.refreshTokenEnc);
  merged.autoBackup = merged.autoBackup !== false;
  merged.paused = Boolean(merged.paused);
  merged.pauseReason = merged.paused ? merged.pauseReason || 'paused' : null;
  if (merged.conflict && typeof merged.conflict !== 'object') merged.conflict = null;
  if (merged.keyConflict && typeof merged.keyConflict !== 'object') merged.keyConflict = null;
  if (merged.customClientId && typeof merged.customClientId !== 'string') merged.customClientId = null;
  if (merged.customClientSecretEnc && typeof merged.customClientSecretEnc !== 'string') merged.customClientSecretEnc = null;
  if (merged.syncKeyEnc && typeof merged.syncKeyEnc !== 'string') merged.syncKeyEnc = null;
  if (merged.keyId && typeof merged.keyId !== 'string') merged.keyId = null;
  if (merged.keyFingerprint && typeof merged.keyFingerprint !== 'string') merged.keyFingerprint = null;
  if (merged.keyFileId && typeof merged.keyFileId !== 'string') merged.keyFileId = null;
  if (merged.keyFileUpdatedAt && typeof merged.keyFileUpdatedAt !== 'string') merged.keyFileUpdatedAt = null;
  if (merged.keyCreatedAt && typeof merged.keyCreatedAt !== 'string') merged.keyCreatedAt = null;
  if (merged.lastSnapshotId && typeof merged.lastSnapshotId !== 'string') merged.lastSnapshotId = null;
  merged.requireSyncKeyOnLaunch = merged.requireSyncKeyOnLaunch === true;
  merged.pendingProposalCount = Math.max(0, Number(merged.pendingProposalCount) || 0);
  merged.vaultId = typeof merged.vaultId === 'string' && merged.vaultId ? merged.vaultId : null;
  merged.vaultLocked = merged.vaultLocked === true;
  merged.catalogFileId = typeof merged.catalogFileId === 'string' && merged.catalogFileId ? merged.catalogFileId : null;
  merged.catalogRevision = Math.max(0, Number(merged.catalogRevision) || 0);
  if (merged.appProfile && typeof merged.appProfile !== 'object') merged.appProfile = null;
  if (merged.lastSyncedCatalog && typeof merged.lastSyncedCatalog !== 'object') merged.lastSyncedCatalog = null;
  merged.localDirtySinceHead = merged.localDirtySinceHead === true;
  if (merged.pendingPublish && typeof merged.pendingPublish !== 'object') merged.pendingPublish = null;
  if (!Array.isArray(merged.acceptedProposalIds)) merged.acceptedProposalIds = [];
  merged.acceptedProposalIds = merged.acceptedProposalIds.filter((id) => typeof id === 'string' && id).slice(-50);
  return merged;
}

function loadState() {
  const file = getStatePath();
  try {
    const raw = fs.readFileSync(file, 'utf8');
    return sanitize(JSON.parse(raw));
  } catch (e) {
    if (e && e.code !== 'ENOENT') {
      try {
        fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
      } catch (renameErr) {}
    }
    return defaults();
  }
}

function saveState(state) {
  const file = getStatePath();
  const dir = path.dirname(file);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {}
  const tmp = `${file}.tmp`;
  const payload = JSON.stringify(state, null, 2);
  fs.writeFileSync(tmp, payload, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return state;
}

function updateState(mutator) {
  const state = loadState();
  const next = mutator(state) || state;
  return saveState(sanitize(next));
}

module.exports = {
  STATE_FILENAME,
  SECRET_PREFIX,
  defaults,
  defaultDeviceName,
  getStatePath,
  isKeystoreAvailable,
  encryptSecret,
  decryptSecret,
  loadState,
  saveState,
  updateState,
};
