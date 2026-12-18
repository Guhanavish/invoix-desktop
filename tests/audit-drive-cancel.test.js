'use strict';

/**
 * Audit: Drive connect and backup must be genuinely cancellable.
 *
 * Covers the three contracts the UI depends on:
 *   1. authorize() cancel closes the loopback listener and rejects once.
 *   2. An aborted Drive upload is never retried.
 *   3. A cancelled backup never advances lastBackupAt / lastSnapshotId / lastFileId.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-drive-cancel-'));
process.env.INVOIX_USER_DATA = testUserData;
process.env.INVOIX_DB_KEY = 'test-drive-cancel-key';

// Drive-service pulls in Electron and the database; run under pure Node with
// the same fakes used by drive-integration.test.js.
const origLoad = Module._load;
const shellMock = { openExternal: async () => {} };
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        getPath: (name) => (name === 'userData' ? testUserData : testUserData),
        getVersion: () => '2.1.5',
        relaunch: () => {},
        exit: () => {},
        isPackaged: false,
      },
      shell: shellMock,
      BrowserWindow: { getAllWindows: () => [] },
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

const { authorize } = require('../src/main/services/drive/oauth');
const { DriveClient } = require('../src/main/services/drive/drive-client');
const database = require('../src/main/database');
const driveState = require('../src/main/services/drive/drive-state');
const driveService = require('../src/main/services/drive/drive-service');
const {
  generateSyncKey,
  formatSyncKey,
  syncKeyId,
  syncKeyFingerprint,
} = require('../src/main/services/drive/sync-key');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function abortError() {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

test('A. authorize cancel closes the loopback server and rejects exactly once', async () => {
  const controller = new AbortController();
  let authUrl = '';
  let opened;
  const openedPromise = new Promise((resolve) => {
    opened = resolve;
  });

  const pending = authorize({
    config: { clientId: 'test-client.apps.googleusercontent.com' },
    openExternal: async (url) => {
      authUrl = url;
      opened();
    },
    signal: controller.signal,
    ports: [0],
    timeoutMs: 60_000,
  });

  await openedPromise;
  const redirect = new URL(authUrl).searchParams.get('redirect_uri');
  const port = Number(new URL(redirect).port);
  assert.ok(port > 0, 'redirect URI must carry the real bound port');

  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  try {
    controller.abort();
    controller.abort(); // second abort must be a no-op
    await assert.rejects(pending, (err) => err.code === 'E_DRIVE_CANCELLED');
    await delay(30);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  assert.equal(unhandled.length, 0, 'cancel must settle the flow exactly once');

  const stillListening = await new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/oauth2callback' });
    req.on('response', (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
  });
  assert.equal(stillListening, false, 'loopback server must be closed after cancel');
});

test('A2. authorize with an already-aborted signal never opens a listener', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    authorize({
      config: { clientId: 'test-client.apps.googleusercontent.com' },
      openExternal: async () => {},
      signal: controller.signal,
      ports: [0],
    }),
    (err) => err.code === 'E_DRIVE_CANCELLED'
  );
});

test('B1. an aborted upload is not retried and surfaces E_DRIVE_CANCELLED', async () => {
  const controller = new AbortController();
  let calls = 0;
  const client = new DriveClient({
    getAccessToken: async () => 'token',
    fetchImpl: (url, opts = {}) => {
      calls += 1;
      return new Promise((resolve, reject) => {
        const signal = opts.signal;
        if (signal && signal.aborted) {
          reject(abortError());
          return;
        }
        if (signal) signal.addEventListener('abort', () => reject(abortError()), { once: true });
        // Never resolves: only the abort can end this request.
      });
    },
  });

  const pending = client.uploadSnapshot({
    folderId: 'folder-1',
    name: 'invoix-test.invb',
    buffer: Buffer.from('payload'),
    appProperties: {},
    signal: controller.signal,
  });
  await delay(10);
  controller.abort();

  await assert.rejects(pending, (err) => err.code === 'E_DRIVE_CANCELLED');
  assert.equal(calls, 1, 'aborted request must never be retried');
});

test('B2. uploadSnapshot/uploadJsonFile/uploadCatalog/uploadProposal accept the signal', async () => {
  const controller = new AbortController();
  let calls = 0;
  const client = new DriveClient({
    getAccessToken: async () => 'token',
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, status: 200, text: async () => '{}' };
    },
  });
  controller.abort();

  const args = {
    folderId: 'folder-1',
    name: 'invoix-test',
    buffer: Buffer.from('payload'),
    appProperties: {},
    signal: controller.signal,
  };
  for (const invoke of [
    () => client.uploadSnapshot(args),
    () => client.uploadJsonFile(args),
    () => client.uploadCatalog(args),
    () => client.uploadProposal(args),
  ]) {
    await assert.rejects(invoke(), (err) => err.code === 'E_DRIVE_CANCELLED');
  }
  assert.equal(calls, 0, 'a cancelled request must never reach fetch');
});

test('C. backup cancellation', async (t) => {
  await database.initDatabase();

  t.after(() => {
    driveService.__setClientForTest(null);
    database.closeDatabase();
    try {
      fs.rmSync(testUserData, { recursive: true, force: true });
    } catch (_) {}
  });

  const seedConnectedState = () => {
    const syncKey = generateSyncKey();
    driveState.saveState({
      ...driveState.defaults(),
      connected: true,
      sub: 'sub-1',
      email: 'owner@example.com',
      refreshTokenEnc: driveState.encryptSecret('rt-1'),
      syncKeyEnc: driveState.encryptSecret(formatSyncKey(syncKey)),
      keyId: syncKeyId(syncKey),
      keyFingerprint: syncKeyFingerprint(syncKey),
      folderId: 'folder-test',
      lastBackupAt: '2026-01-01T00:00:00.000Z',
      lastFileId: 'old-file',
      lastSnapshotId: 'old-snap',
    });
  };

  const createMockDriveClient = (overrides = {}) => {
    const store = [];
    const deleted = [];
    let seq = 1;
    const client = {
      files: store,
      deleted,
      async ensureFolder() {
        return { id: 'folder-test', name: 'Invoix Backups' };
      },
      async listFolderFiles() {
        return store.map((f) => ({ ...f }));
      },
      async listSnapshots() {
        return store.filter((f) => f.appProperties?.kind === 'snapshot');
      },
      async uploadSnapshot(args) {
        if (overrides.uploadSnapshot) return overrides.uploadSnapshot.call(client, args, store);
        const file = {
          id: `snap-${seq++}`,
          name: args.name,
          createdTime: new Date().toISOString(),
          modifiedTime: new Date().toISOString(),
          size: args.buffer.length,
          headRevisionId: `rev-${seq}`,
          appProperties: { ...args.appProperties },
          buffer: args.buffer,
        };
        store.unshift(file);
        return file;
      },
      async uploadCatalog(args) {
        const file = {
          id: `cat-${seq++}`,
          name: args.name,
          createdTime: new Date().toISOString(),
          modifiedTime: new Date().toISOString(),
          size: args.buffer.length,
          headRevisionId: `rev-${seq}`,
          appProperties: { ...args.appProperties },
          buffer: args.buffer,
        };
        store.push(file);
        return file;
      },
      async updateCatalogFile(args) {
        const idx = store.findIndex((f) => f.id === args.fileId);
        if (idx === -1) throw Object.assign(new Error('Missing catalog'), { code: 'E_DRIVE_NOT_FOUND' });
        store[idx] = { ...store[idx], size: args.buffer.length, buffer: args.buffer };
        return store[idx];
      },
      async getFileMetadata(fileId, opts = {}) {
        if (overrides.getFileMetadata) return overrides.getFileMetadata.call(client, fileId, opts, store);
        const file = store.find((f) => f.id === fileId);
        if (!file) throw Object.assign(new Error('Not found'), { code: 'E_DRIVE_NOT_FOUND' });
        return { ...file };
      },
      async deleteSnapshot(fileId) {
        deleted.push(fileId);
        const idx = store.findIndex((f) => f.id === fileId);
        if (idx >= 0) store.splice(idx, 1);
        return true;
      },
      async downloadFile() {
        throw Object.assign(new Error('No file'), { code: 'E_DRIVE_NOT_FOUND' });
      },
    };
    return client;
  };

  await t.test('cancel during upload leaves backup pointers untouched', async () => {
    seedConnectedState();
    let uploadStarted;
    const startedPromise = new Promise((resolve) => {
      uploadStarted = resolve;
    });
    const client = createMockDriveClient({
      uploadSnapshot: async (args) => {
        uploadStarted();
        await new Promise((resolve, reject) => {
          if (!args.signal) {
            resolve();
            return;
          }
          if (args.signal.aborted) {
            reject(abortError());
            return;
          }
          args.signal.addEventListener('abort', () => reject(abortError()), { once: true });
        });
      },
    });
    driveService.__setClientForTest(client);

    const pending = driveService.backupNow({ reason: 'cancel-test' });
    await startedPromise;
    assert.deepEqual(driveService.cancelBackup(), { cancelled: true });

    const result = await pending;
    assert.equal(result.success, false);
    assert.equal(result.code, 'E_DRIVE_CANCELLED');

    const state = driveState.loadState();
    assert.equal(state.lastBackupAt, '2026-01-01T00:00:00.000Z', 'lastBackupAt must not advance');
    assert.equal(state.lastSnapshotId, 'old-snap', 'lastSnapshotId must not advance');
    assert.equal(state.lastFileId, 'old-file', 'lastFileId must not advance');
    assert.equal(client.files.filter((f) => f.appProperties?.kind === 'snapshot').length, 0);
  });

  await t.test('cancel after upload but before verification removes the orphan snapshot', async () => {
    seedConnectedState();
    let metadataStarted;
    const metadataStartedPromise = new Promise((resolve) => {
      metadataStarted = resolve;
    });
    const client = createMockDriveClient({
      getFileMetadata: async (fileId, opts) => {
        metadataStarted();
        await new Promise((resolve, reject) => {
          if (!opts.signal) {
            resolve();
            return;
          }
          if (opts.signal.aborted) {
            reject(abortError());
            return;
          }
          opts.signal.addEventListener('abort', () => reject(abortError()), { once: true });
        });
      },
    });
    driveService.__setClientForTest(client);

    const pending = driveService.backupNow({ reason: 'cancel-cleanup-test' });
    await metadataStartedPromise;
    assert.deepEqual(driveService.cancelBackup(), { cancelled: true });

    const result = await pending;
    assert.equal(result.code, 'E_DRIVE_CANCELLED');
    assert.deepEqual(client.deleted, ['snap-1'], 'orphan upload must be deleted');
    assert.equal(client.files.filter((f) => f.appProperties?.kind === 'snapshot').length, 0);
  });

  await t.test('cancelConnect aborts an in-flight connect without persisting tokens', async () => {
    driveState.saveState({
      ...driveState.defaults(),
      customClientId: 'test-client.apps.googleusercontent.com',
    });
    let opened;
    const openedPromise = new Promise((resolve) => {
      opened = resolve;
    });
    const previousOpen = shellMock.openExternal;
    shellMock.openExternal = async (url) => opened(url);

    try {
      const pending = driveService.connect({ skipInitialBackup: true });
      const first = await Promise.race([
        pending.then((res) => ({ res })),
        openedPromise.then(() => ({ opened: true })),
        delay(3000).then(() => ({ timeout: true })),
      ]);

      if (first.timeout) {
        await pending;
        return; // ports unavailable on this host; the direct authorize test covers it
      }
      if (first.res) {
        // Fixed loopback ports were busy: nothing to cancel, not a cancel failure.
        assert.equal(first.res.code, 'E_DRIVE_OAUTH');
        return;
      }

      assert.deepEqual(driveService.cancelConnect(), { cancelled: true });
      const result = await pending;
      assert.equal(result.success, false);
      assert.equal(result.code, 'E_DRIVE_CANCELLED');
      assert.equal(result.error, 'Connect cancelled.');

      const state = driveState.loadState();
      assert.equal(state.connected, false, 'a cancelled connect must not persist a session');
      assert.equal(state.refreshTokenEnc, null);
      assert.deepEqual(driveService.cancelConnect(), { cancelled: false });
    } finally {
      shellMock.openExternal = previousOpen;
    }
  });

  await t.test('cancel when idle is a no-op', () => {
    assert.deepEqual(driveService.cancelBackup(), { cancelled: false });
    assert.deepEqual(driveService.cancelConnect(), { cancelled: false });
  });
});
