'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');

const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-vault-v2-'));
process.env.INVOIX_USER_DATA = testUserData;
process.env.INVOIX_DB_KEY = 'test-vault-v2-key';

const capturedIpcHandlers = new Map();

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      ipcMain: { handle: (channel, listener) => capturedIpcHandlers.set(channel, listener) },
      app: {
        getPath: () => testUserData,
        getVersion: () => '2.1.5',
        relaunch: () => {},
        exit: () => {},
        on: () => {},
        whenReady: () => ({ then: () => {} }),
      },
      shell: {
        openExternal: async () => {},
        showItemInFolder: () => {},
        openPath: () => {},
      },
      BrowserWindow: { getAllWindows: () => [] },
      crashReporter: { start: () => {} },
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (str) => Buffer.from(`mockdpapi:${str}`, 'utf8'),
        decryptString: (buf) => {
          const text = buf.toString('utf8');
          if (!text.startsWith('mockdpapi:')) throw new Error('bad dpapi');
          return text.slice('mockdpapi:'.length);
        },
      },
    };
  }
  return origLoad.apply(this, arguments);
};

const database = require('../src/main/database');
const driveState = require('../src/main/services/drive/drive-state');
const driveService = require('../src/main/services/drive/drive-service');
const { DriveClient } = require('../src/main/services/drive/drive-client');
const {
  generateSyncKey,
  generateRecoveryKey,
  syncKeyId,
  syncKeyFingerprint,
  formatSyncKey,
} = require('../src/main/services/drive/sync-key');
const {
  wrapSyncKey,
  wrapSyncKeyV2,
  unwrapSyncKeyAny,
  serializeKeyFile,
  keyFileName,
} = require('../src/main/services/drive/key-file');
const { sealBackup } = require('../src/main/services/drive/backup-envelope');
const ipcHandlers = require('../src/main/ipc-handlers');
const { CURRENT_SCHEMA_VERSION } = require('../packages/invoix-core/src/accounting/migration');

function makeFakeDriveClient() {
  const files = new Map();
  let seq = 1;
  const makeEntry = (kind, { name, buffer, appProperties = {} }) => {
    const id = `file-${seq++}`;
    const ts = new Date(Date.now() + seq * 1000).toISOString();
    const entry = {
      id,
      name,
      mimeType: 'application/octet-stream',
      createdTime: ts,
      modifiedTime: ts,
      size: String(buffer.length),
      appProperties: { ...appProperties, kind },
      _buffer: Buffer.from(buffer),
    };
    files.set(id, entry);
    return { ...entry, _buffer: undefined };
  };

  return {
    files,
    async ensureFolder() {
      return { id: 'folder-1', name: 'Invoix Backups' };
    },
    async listFolderFiles() {
      return [...files.values()].map(({ _buffer, ...meta }) => meta);
    },
    async listSnapshots() {
      return [...files.values()]
        .filter((f) => f.appProperties?.kind === 'snapshot')
        .map(({ _buffer, ...meta }) => meta);
    },
    async listProposals() {
      return [...files.values()]
        .filter((f) => f.appProperties?.kind === 'proposal')
        .map(({ _buffer, ...meta }) => meta);
    },
    async getFileMetadata(id) {
      const f = files.get(id);
      if (!f) throw Object.assign(new Error('Not found'), { code: 'E_DRIVE_NOT_FOUND' });
      const { _buffer, ...meta } = f;
      return meta;
    },
    async updateCatalogFile({ fileId, buffer, appProperties = {} }) {
      const f = files.get(fileId);
      if (!f) throw Object.assign(new Error('Not found'), { code: 'E_DRIVE_NOT_FOUND' });
      f._buffer = Buffer.from(buffer);
      f.appProperties = { ...f.appProperties, ...appProperties, kind: 'catalog' };
      f.modifiedTime = new Date(Date.now() + seq++ * 1000).toISOString();
      const { _buffer, ...meta } = f;
      return meta;
    },
    async renameFile(id, name) {
      const f = files.get(id);
      if (f) f.name = name;
      return f ? { id: f.id, name: f.name } : null;
    },
    async uploadKeyFile(args) {
      return makeEntry('key', args);
    },
    async uploadCatalog(args) {
      // Replace previous catalog in fake Drive just like Drive overwrite/update
      for (const [k, v] of files.entries()) {
        if (v.appProperties?.kind === 'catalog') files.delete(k);
      }
      return makeEntry('catalog', args);
    },
    async uploadSnapshot(args) {
      return makeEntry('snapshot', args);
    },
    async downloadFile(id) {
      const f = files.get(id);
      if (!f) throw Object.assign(new Error('Not found'), { code: 'E_DRIVE_NOT_FOUND' });
      return Buffer.from(f._buffer);
    },
    async downloadSnapshot(id) {
      return this.downloadFile(id);
    },
    async deleteSnapshot(id) {
      files.delete(id);
    },
  };
}

let seededFileSeq = 0;

function addFakeFile(fake, kind, name, buffer, appProperties = {}) {
  const id = `seed-file-${++seededFileSeq}`;
  const ts = new Date(Date.now() + seededFileSeq * 1000).toISOString();
  const entry = {
    id,
    name,
    mimeType: 'application/octet-stream',
    createdTime: ts,
    modifiedTime: ts,
    size: String(buffer.length),
    appProperties: { ...appProperties, kind },
    _buffer: Buffer.from(buffer),
  };
  fake.files.set(id, entry);
  const { _buffer, ...meta } = entry;
  return meta;
}

function seedLocalSyncKey(key, sub, extras = {}) {
  driveState.updateState((s) => ({
    ...s,
    connected: true,
    sub,
    refreshTokenEnc: driveState.encryptSecret('refresh-seed'),
    folderId: 'folder-1',
    syncKeyEnc: driveState.encryptSecret(formatSyncKey(key)),
    keyId: syncKeyId(key),
    keyFingerprint: syncKeyFingerprint(key),
    vaultLocked: false,
    paused: false,
    pauseReason: null,
    pendingPublish: null,
    localDirtySinceHead: false,
    acceptedProposalIds: [],
    ...extras,
  }));
}

function seedConnectedAuth(sub = 'sub-owner-1', email = 'owner@example.test') {
  driveState.saveState({
    ...driveState.loadState(),
    connected: true,
    sub,
    email,
    name: 'Test Owner',
    refreshTokenEnc: driveState.encryptSecret('refresh-tok-1'),
    folderId: 'folder-1',
    vaultSetupRequired: true,
    vaultLocked: false,
    syncKeyEnc: null,
    keyId: null,
    keyFingerprint: null,
    keyFileId: null,
    vaultId: null,
    catalogFileId: null,
    catalogRevision: 0,
    lastFileId: null,
    lastSnapshotId: null,
  });
}

test('Section 2: v2-only Drive vault security, recovery, and edge-case protection', async (t) => {
  await database.initDatabase();
  const db = database.getDatabase();
  // Seed two fictional companies and a bill
  db.prepare(
    `INSERT OR REPLACE INTO company (id, name, gstin, state, state_code, email) VALUES (1, 'Alpha Traders Pvt Ltd', '27AAACR5055K1Z1', 'Maharashtra', '27', 'alpha@example.test')`
  ).run();
  db.prepare(
    `INSERT OR REPLACE INTO company (id, name, gstin, state, state_code, email) VALUES (2, 'Beta Logistics LLP', '29AABCU9603R1ZM', 'Karnataka', '29', 'beta@example.test')`
  ).run();

  await t.test('1. uploadKeyFileFor & resolveKeyAfterConsent refuse v1 fallback when recoveryKey is missing', async () => {
    const fake = makeFakeDriveClient();
    driveService.__setClientForTest(fake);
    const key = generateSyncKey();

    await assert.rejects(
      () => driveService.uploadKeyFileFor({ folderId: 'folder-1', key, sub: 'sub-1', account: 'a@example.test', recoveryKey: '' }),
      (err) => err.code === 'E_VAULT_RECOVERY_REQUIRED'
    );

    const res = await driveService.resolveKeyAfterConsent({
      sub: 'sub-1',
      email: 'a@example.test',
      folderId: 'folder-1',
      files: [],
      recoveryKey: null,
    });
    assert.equal(res.needsSetup, true);
    assert.equal(res.created, false);
    assert.equal(fake.files.size, 0, 'Must not write any key file on empty recoveryKey');
  });

  await t.test('2. Missing key file beside existing snapshots never creates a fresh vault', async () => {
    const fake = makeFakeDriveClient();
    driveService.__setClientForTest(fake);
    const res = await driveService.resolveKeyAfterConsent({
      sub: 'sub-1',
      email: 'a@example.test',
      folderId: 'folder-1',
      files: [{ id: 'snap-1', name: 'invoix-backup-2026.invb', appProperties: { kind: 'snapshot' } }],
      recoveryKey: null,
    });
    assert.equal(res.locked, true);
    assert.equal(res.missingKey, true);
    assert.equal(fake.files.size, 0);
  });

  await t.test('3. Fresh desktop initializeVault creates v2-only key without plaintext secret & supports trusted-device + web unlock', async () => {
    const fake = makeFakeDriveClient();
    driveService.__setClientForTest(fake);
    seedConnectedAuth('sub-alpha', 'alpha@example.test');
    const recovery = generateRecoveryKey();

    // Test duplicate concurrent clicks -> serialized cleanly, only 1 key file created
    const [r1, r2] = await Promise.all([
      driveService.initializeVault({ recoveryKey: recovery }),
      driveService.initializeVault({ recoveryKey: recovery }),
    ]);
    assert.equal(r1.success, true);
    assert.equal(r2.success, true);
    assert.equal(r1.version, 2);

    const keyEntries = [...fake.files.values()].filter((f) => f.appProperties.kind === 'key');
    assert.equal(keyEntries.length, 1);
    const keyJsonText = keyEntries[0]._buffer.toString('utf8');
    const parsedKey = JSON.parse(keyJsonText);
    assert.equal(parsedKey.v, 2);
    assert.equal(keyJsonText.includes(recovery), false, 'Plaintext recovery key must not appear in key file');
    assert.equal(Boolean(parsedKey.account), false, 'v2 key file omits email PII');

    // Wrong recovery key & wrong account must fail cleanly
    assert.throws(
      () => unwrapSyncKeyAny({ file: parsedKey, sub: 'sub-alpha', recoveryKey: generateRecoveryKey() }),
      (err) => err.code === 'E_KEY_FILE_AUTH'
    );
    assert.throws(
      () => unwrapSyncKeyAny({ file: parsedKey, sub: 'sub-wrong-user', recoveryKey: recovery }),
      (err) => err.code === 'E_KEY_FILE_AUTH'
    );
    // Only Google sub without recovery key keeps v2 vault locked
    assert.throws(
      () => unwrapSyncKeyAny({ file: parsedKey, sub: 'sub-alpha', recoveryKey: '' }),
      (err) => err.code === 'E_VAULT_RECOVERY_REQUIRED'
    );

    // Trusted-device reopen (DPAPI-sealed local key matches remote v2 key without re-entering recoveryKey)
    const filesMeta = await fake.listFolderFiles('folder-1');
    const trusted = await driveService.resolveKeyAfterConsent({
      sub: 'sub-alpha',
      email: 'alpha@example.test',
      folderId: 'folder-1',
      files: filesMeta,
      recoveryKey: null,
    });
    assert.equal(trusted.locked, false);
    assert.ok(Buffer.isBuffer(trusted.key));

    // Web browser crypto unlock with the same recovery key + sub.
    // The web portal lives in a sibling repo; when it is not checked out we
    // skip this cross-platform assertion loudly instead of failing the suite.
    const webSyncCryptoPath = path.resolve(__dirname, '../../web/src/lib/syncCrypto.js');
    if (fs.existsSync(webSyncCryptoPath)) {
      const { webcrypto } = require('node:crypto');
      if (!globalThis.crypto) globalThis.crypto = webcrypto;
      const { pathToFileURL } = require('node:url');
      const webSyncCrypto = await import(pathToFileURL(webSyncCryptoPath).href);
      const webUnwrapped = await webSyncCrypto.unwrapSyncKeyAny({
        file: parsedKey,
        sub: 'sub-alpha',
        recoveryKey: recovery,
      });
      assert.equal(await webSyncCrypto.syncKeyId(webUnwrapped), parsedKey.keyId);
    } else {
      t.diagnostic('Web repo not checked out; skipped cross-platform unlock assertion.');
    }
  });

  await t.test('4. Interrupted ack recovery & cancelVaultSetup leave no duplicate or unrecoverable vault', async () => {
    const fake = makeFakeDriveClient();
    driveService.__setClientForTest(fake);
    seedConnectedAuth('sub-beta', 'beta@example.test');
    const recovery = generateRecoveryKey();

    // Cancel setup before confirm -> leaves Drive empty
    const cancelled = await driveService.cancelVaultSetup();
    assert.equal(cancelled.success, true);
    assert.equal(fake.files.size, 0);

    // Partial initialization: simulate key uploaded before ack lost
    seedConnectedAuth('sub-beta', 'beta@example.test');
    const preKey = generateSyncKey();
    await driveService.uploadKeyFileFor({
      folderId: 'folder-1',
      key: preKey,
      sub: 'sub-beta',
      recoveryKey: recovery,
      vaultId: 'vlt-resume-1',
    });
    // Now retry initializeVault with same recovery key -> rediscovers & adopts without creating replacement key
    const resumed = await driveService.initializeVault({ recoveryKey: recovery });
    assert.equal(resumed.success, true);
    const keyEntries = [...fake.files.values()].filter((f) => f.appProperties.kind === 'key');
    assert.equal(keyEntries.length, 1);
    assert.equal(syncKeyId(driveState.loadState().syncKeyEnc ? preKey : preKey), JSON.parse(keyEntries[0]._buffer.toString('utf8')).keyId);
  });

  await t.test('5. rotateSyncKey preserves old snapshots by default & writes v2; resolveKeyConflict requires recoveryKey for keep-local; v1 fixture still opens', async () => {
    const fake = makeFakeDriveClient();
    driveService.__setClientForTest(fake);
    seedConnectedAuth('sub-gamma', 'gamma@example.test');
    const rec1 = generateRecoveryKey();
    const init = await driveService.initializeVault({ recoveryKey: rec1 });
    assert.equal(init.success, true);

    const beforeCount = [...fake.files.values()].filter((f) => f.appProperties.kind === 'snapshot').length;
    const rotated = await driveService.rotateSyncKey({});
    assert.equal(rotated.success, true, rotated.error || rotated.code);
    assert.ok(rotated.recoveryKey);
    assert.equal(rotated.deleted, 0, 'rotateSyncKey must not prune old snapshots by default');
    const afterCount = [...fake.files.values()].filter((f) => f.appProperties.kind === 'snapshot').length;
    assert.ok(afterCount >= beforeCount + 1);

    // resolveKeyConflict keep-local rejects missing recoveryKey
    driveState.updateState((s) => ({ ...s, keyConflict: { reason: 'key-mismatch', fileId: 'x' } }));
    const noRecConflict = await driveService.resolveKeyConflict({ action: 'keep-local' });
    assert.equal(noRecConflict.success, false);
    assert.equal(noRecConflict.code, 'E_VAULT_RECOVERY_REQUIRED');

    // Legacy v1 fixture still opens for migration via unwrapSyncKeyAny
    const v1Key = generateSyncKey();
    const v1File = wrapSyncKey({ key: v1Key, sub: 'sub-legacy', account: 'old@example.test' });
    assert.equal(v1File.v, 1);
    const openedV1 = unwrapSyncKeyAny({ file: JSON.parse(serializeKeyFile(v1File)), sub: 'sub-legacy' });
    assert.equal(syncKeyId(openedV1), syncKeyId(v1Key));
  });

  await t.test('6. DriveClient rejects ambiguous folders and incomplete pagination', async () => {
    const multiFolderClient = new DriveClient({ getAccessToken: async () => 'tok' });
    multiFolderClient.request = async () => ({
      files: [
        { id: 'f1', name: 'Invoix Backups' },
        { id: 'f2', name: 'Invoix Backups' },
      ],
    });
    await assert.rejects(() => multiFolderClient.ensureFolder(), (err) => err.code === 'E_DRIVE_AMBIGUOUS_FOLDER');

    const pagedClient = new DriveClient({ getAccessToken: async () => 'tok' });
    pagedClient.request = async () => ({
      files: [{ id: 'x', name: 'a' }],
      nextPageToken: 'always-more',
    });
    await assert.rejects(() => pagedClient.listFolderFiles('f1'), (err) => err.code === 'E_DRIVE_INCOMPLETE_LISTING');
  });

  await t.test('drive status exposes sub for account-isolation checks', () => {
    driveState.updateState((s) => ({ ...s, sub: 'sub-status-check', googleSub: null }));
    assert.equal(driveService.getStatus().sub, 'sub-status-check');
    driveState.updateState((s) => ({ ...s, sub: null, googleSub: 'sub-legacy-status' }));
    assert.equal(driveService.getStatus().sub, 'sub-legacy-status');
  });

  await t.test('v2 key files outrank newer v1 files; v2 without recovery key stays locked', async () => {
    const fake = makeFakeDriveClient();
    driveService.__setClientForTest(fake);
    driveState.updateState((s) => ({ ...s, syncKeyEnc: null, keyId: null, keyFingerprint: null }));
    const sub = 'sub-prefer-v2';
    const recovery = generateRecoveryKey();
    const v2Key = generateSyncKey();
    const v1Key = generateSyncKey();
    const v2File = wrapSyncKeyV2({ key: v2Key, sub, recoveryKey: recovery, vaultId: 'vlt-prefer' });
    const v1File = wrapSyncKey({ key: v1Key, sub, account: 'old@example.test' });
    const v2Meta = addFakeFile(fake, 'key', keyFileName(syncKeyId(v2Key)), Buffer.from(serializeKeyFile(v2File)), { v: '2' });
    // Added after the v2 file, so it is newer in Drive.
    const v1Meta = addFakeFile(fake, 'key', keyFileName(syncKeyId(v1Key)), Buffer.from(serializeKeyFile(v1File)), { v: '1' });

    const unlocked = await driveService.resolveKeyAfterConsent({
      sub,
      email: 'prefer@example.test',
      folderId: 'folder-1',
      files: [v1Meta, v2Meta],
      recoveryKey: recovery,
    });
    assert.equal(unlocked.locked, false);
    assert.equal(syncKeyId(unlocked.key), syncKeyId(v2Key), 'v2 must win over a newer v1 key file');

    driveState.updateState((s) => ({ ...s, syncKeyEnc: null }));
    const locked = await driveService.resolveKeyAfterConsent({
      sub,
      email: 'prefer@example.test',
      folderId: 'folder-1',
      files: [v1Meta, v2Meta],
      recoveryKey: generateRecoveryKey(),
    });
    assert.equal(locked.locked, true);
    assert.equal(locked.code, 'E_VAULT_RECOVERY_REQUIRED');

    seedConnectedAuth(sub, 'prefer@example.test');
    driveState.updateState((s) => ({ ...s, syncKeyEnc: null }));
    const unlockRes = await driveService.unlockVault({ recoveryKey: generateRecoveryKey() });
    assert.equal(unlockRes.success, false);
    assert.equal(unlockRes.code, 'E_VAULT_RECOVERY_REQUIRED');

    // A genuine v1-only legacy vault still opens with sub alone.
    const legacyFake = makeFakeDriveClient();
    driveService.__setClientForTest(legacyFake);
    driveState.updateState((s) => ({ ...s, syncKeyEnc: null }));
    const legacyKey = generateSyncKey();
    const legacyFile = wrapSyncKey({ key: legacyKey, sub: 'sub-legacy-only', account: 'legacy@example.test' });
    const legacyMeta = addFakeFile(
      legacyFake,
      'key',
      keyFileName(syncKeyId(legacyKey)),
      Buffer.from(serializeKeyFile(legacyFile)),
      { v: '1' }
    );
    const legacy = await driveService.resolveKeyAfterConsent({
      sub: 'sub-legacy-only',
      email: 'legacy@example.test',
      folderId: 'folder-1',
      files: [legacyMeta],
      recoveryKey: null,
    });
    assert.equal(legacy.locked, false);
    assert.equal(syncKeyId(legacy.key), syncKeyId(legacyKey));
  });

  await t.test('acceptProposal ignores forceRebase and rejects a newer database schema', async () => {
    const fake = makeFakeDriveClient();
    driveService.__setClientForTest(fake);
    const key = generateSyncKey();
    seedLocalSyncKey(key, 'sub-proposal', { lastSnapshotId: 'snap-local' });
    const plaintext = database.exportPlaintext();

    const divergentEnvelope = await sealBackup({
      plaintext,
      key,
      meta: {
        kind: 'proposal',
        parentSnapshotId: 'snap-old',
        keyId: syncKeyId(key),
        keyFingerprint: syncKeyFingerprint(key),
        schemaVersion: CURRENT_SCHEMA_VERSION,
      },
    });
    const divergent = addFakeFile(
      fake,
      'proposal',
      'invoix-proposal-20261026-120000-000-web.invb',
      divergentEnvelope,
      { parentSnapshotId: 'snap-old' }
    );
    const forced = await driveService.acceptProposal({
      fileId: divergent.id,
      expectedParentSnapshotId: 'snap-old',
      forceRebase: true,
    });
    assert.equal(forced.success, false);
    assert.equal(forced.code, 'E_PROPOSAL_DIVERGED', 'forceRebase must not bypass divergence checks');

    const newerEnvelope = await sealBackup({
      plaintext,
      key,
      meta: {
        kind: 'proposal',
        parentSnapshotId: 'snap-local',
        db_schema_version: CURRENT_SCHEMA_VERSION + 1,
        keyId: syncKeyId(key),
        keyFingerprint: syncKeyFingerprint(key),
      },
    });
    const newer = addFakeFile(
      fake,
      'proposal',
      'invoix-proposal-20261026-130000-000-web.invb',
      newerEnvelope,
      { parentSnapshotId: 'snap-local' }
    );
    const newerRes = await driveService.acceptProposal({ fileId: newer.id });
    assert.equal(newerRes.success, false);
    assert.equal(newerRes.code, 'E_BACKUP_NEWER');
  });

  await t.test('manual .invb restore from a native dialog stays supported', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-manual-restore-'));
    try {
      const envelope = await sealBackup({
        plaintext: database.exportPlaintext(),
        key: generateSyncKey(),
        meta: { kind: 'snapshot' },
      });
      const file = path.join(dir, 'manual.invb');
      fs.writeFileSync(file, envelope);
      assert.equal(ipcHandlers.resolveRestoreSource(file), file);
      fs.writeFileSync(path.join(dir, 'fake.invb'), Buffer.from('NOT AN INVOIX BACKUP'));
      assert.throws(
        () => ipcHandlers.resolveRestoreSource(path.join(dir, 'fake.invb')),
        (err) => err.code === 'E_IPC_PATH_FORBIDDEN'
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await t.test('main-window navigation and popup targets are origin-restricted', () => {
    const main = require('../src/main/main');
    assert.equal(main.isLocalAppUrl('file:///C:/app/index.html'), true);
    assert.equal(main.isLocalAppUrl('http://localhost:5173/'), true);
    assert.equal(main.isLocalAppUrl('https://evil.example/'), false);
    assert.equal(main.isAllowedExternalUrl('https://console.cloud.google.com/apis/credentials'), true);
    assert.equal(main.isAllowedExternalUrl('https://accounts.google.com/o/oauth2/auth'), true);
    assert.equal(main.isAllowedExternalUrl('https://evil.example/'), false);
    assert.deepEqual(main.handleWindowOpen({ url: 'https://console.cloud.google.com/apis/credentials' }), { action: 'deny' });
    assert.deepEqual(main.handleWindowOpen({ url: 'https://evil.example/' }), { action: 'deny' });
    assert.deepEqual(main.handleWindowOpen({ url: 'about:blank' }), { action: 'allow' });

    const listeners = new Map();
    main.applyNavigationGuards({ on: (name, fn) => listeners.set(name, fn) });
    let prevented = 0;
    const event = { preventDefault: () => { prevented++; } };
    listeners.get('will-navigate')(event, 'https://evil.example/');
    assert.equal(prevented, 1);
    listeners.get('will-navigate')(event, 'file:///C:/app/index.html');
    assert.equal(prevented, 1);
    listeners.get('will-frame-navigate')(event, { url: 'https://evil.example/' });
    assert.equal(prevented, 2);
  });

  await t.test('every registered IPC handler rejects a remote sender origin', () => {
    ipcHandlers.registerIpcHandlers();
    assert.ok(capturedIpcHandlers.size > 100, 'all handlers were registered');
    const remote = { senderFrame: { url: 'https://evil.example/' } };
    let rejected = 0;
    for (const handler of capturedIpcHandlers.values()) {
      try {
        handler(remote, {});
      } catch (err) {
        if (err.code === 'E_IPC_FORBIDDEN_ORIGIN') rejected++;
      }
    }
    assert.equal(rejected, capturedIpcHandlers.size, 'no handler may accept a remote frame');
    const local = { senderFrame: { url: 'file:///C:/app/index.html' } };
    assert.equal(capturedIpcHandlers.get('app:getVersion')(local), '2.1.5');
  });

  await t.test('IPC sender origin and filesystem path containment', () => {
    assert.equal(ipcHandlers.isTrustedIpcUrl('file:///C:/app/index.html'), true);
    assert.equal(ipcHandlers.isTrustedIpcUrl('http://127.0.0.1:5173/'), true);
    assert.equal(ipcHandlers.isTrustedIpcUrl('http://localhost:5173/'), true);
    assert.equal(ipcHandlers.isTrustedIpcUrl('about:blank'), true);
    assert.equal(ipcHandlers.isTrustedIpcUrl('https://evil.example/'), false);
    assert.equal(ipcHandlers.isTrustedIpcUrl('file:///C:/app/index.html?x=https://evil.example'), true);
    assert.equal(ipcHandlers.isTrustedIpcSender({ senderFrame: { url: 'https://evil.example/' } }), false);
    assert.equal(ipcHandlers.isTrustedIpcSender({ senderFrame: { url: 'file:///C:/Invoix/index.html' } }), true);

    const forbidden = (err) => err.code === 'E_IPC_PATH_FORBIDDEN';
    assert.throws(() => ipcHandlers.resolveRestoreSource(path.join(testUserData, '..', 'outside.db')), forbidden);
    assert.throws(() => ipcHandlers.resolveRestoreSource(database.getDbPath()), forbidden);
    const generation = path.join(testUserData, 'einvoice.db.enc.1');
    fs.writeFileSync(generation, Buffer.alloc(64, 1));
    assert.equal(ipcHandlers.resolveRestoreSource(generation), generation);

    assert.throws(() => ipcHandlers.resolveDiagnosticsDestination(path.join(os.tmpdir(), 'evil.zip')), forbidden);
    assert.equal(ipcHandlers.resolveDiagnosticsDestination(''), '');
    assert.throws(() => ipcHandlers.resolveCrashPath(path.join(os.tmpdir(), 'evil.dmp')), forbidden);
    const crashPath = path.join(testUserData, 'Crashpad', 'pending', 'crash.dmp');
    assert.equal(ipcHandlers.resolveCrashPath(crashPath), crashPath);
  });

  driveService.__setClientForTest(null);
  database.closeDatabase();
  fs.rmSync(testUserData, { recursive: true, force: true });
});
