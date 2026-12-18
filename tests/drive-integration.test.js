'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');

const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-drive-int-'));
process.env.INVOIX_USER_DATA = testUserData;
process.env.INVOIX_DB_KEY = 'test-drive-int-key';

// Mock electron module before requiring database/drive-service so tests run under pure Node
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        getPath: (name) => (name === 'userData' ? testUserData : testUserData),
        getVersion: () => '2.1.5',
        relaunch: () => {},
        exit: () => {},
      },
      shell: { openExternal: async () => {} },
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

const database = require('../src/main/database');
const backupService = require('../src/main/services/backup-service');
const driveState = require('../src/main/services/drive/drive-state');
const driveService = require('../src/main/services/drive/drive-service');
const { sealBackup, sealCatalog, openCatalog, openBackup } = require('../src/main/services/drive/backup-envelope');
const { generateSyncKey, formatSyncKey, syncKeyId, syncKeyFingerprint } = require('../src/main/services/drive/sync-key');
const { wrapSyncKey } = require('../src/main/services/drive/key-file');
const { createCatalog, CATALOG_FILENAME, catalogPublicProperties } = require('../packages/invoix-core/src/sync/catalog');

function createMockDriveClient({ files = [], failUpload = false, failRename = false } = {}) {
  const store = [...files];
  let seq = 1;
  return {
    files: store,
    failUpload,
    failRename,
    uploads: [],
    renames: [],
    async ensureFolder() {
      return { id: 'folder-test', name: 'Invoix Backups' };
    },
    async listFolderFiles() {
      return store.map((f) => ({ ...f }));
    },
    async listSnapshots() {
      return store.filter((f) => f.appProperties?.kind === 'snapshot' || (String(f.name || '').endsWith('.invb') && !String(f.name || '').startsWith('invoix-proposal-')));
    },
    async listProposals() {
      return store.filter((f) => f.appProperties?.kind === 'proposal' || String(f.name || '').startsWith('invoix-proposal-'));
    },
    async listCatalogs() {
      return store.filter((f) => f.appProperties?.kind === 'catalog' || f.name === CATALOG_FILENAME);
    },
    async getFileMetadata(fileId) {
      const f = store.find((x) => x.id === fileId);
      if (!f) throw Object.assign(new Error('Not found'), { code: 'E_DRIVE_NOT_FOUND' });
      return { ...f };
    },
    async downloadFile(fileId) {
      const f = store.find((x) => x.id === fileId);
      if (!f) throw Object.assign(new Error('Not found'), { code: 'E_DRIVE_NOT_FOUND' });
      return f.buffer;
    },
    async downloadSnapshot(fileId) {
      return this.downloadFile(fileId);
    },
    async uploadSnapshot({ name, buffer, appProperties }) {
      if (this.failUpload) throw Object.assign(new Error('Offline network'), { code: 'E_DRIVE_NETWORK' });
      const file = {
        id: `snap-${seq++}`,
        name,
        createdTime: new Date().toISOString(),
        modifiedTime: new Date().toISOString(),
        size: buffer.length,
        headRevisionId: `rev-${seq}`,
        appProperties: { ...appProperties },
        buffer,
      };
      store.unshift(file);
      this.uploads.push(file);
      return file;
    },
    async uploadCatalog({ name, buffer, appProperties }) {
      const file = {
        id: `cat-${seq++}`,
        name,
        createdTime: new Date().toISOString(),
        modifiedTime: new Date().toISOString(),
        size: buffer.length,
        headRevisionId: `rev-${seq}`,
        appProperties: { ...appProperties },
        buffer,
      };
      store.push(file);
      return file;
    },
    async updateCatalogFile({ fileId, name, buffer, appProperties }) {
      const idx = store.findIndex((f) => f.id === fileId);
      if (idx === -1) throw Object.assign(new Error('Missing catalog'), { code: 'E_DRIVE_NOT_FOUND' });
      store[idx] = {
        ...store[idx],
        name: name || store[idx].name,
        modifiedTime: new Date().toISOString(),
        size: buffer.length,
        headRevisionId: `rev-${seq++}`,
        appProperties: { ...store[idx].appProperties, ...appProperties },
        buffer,
      };
      return store[idx];
    },
    async renameFile(fileId, newName, appProperties = {}) {
      if (this.failRename) throw Object.assign(new Error('Rename failed offline'), { code: 'E_DRIVE_NETWORK' });
      const idx = store.findIndex((f) => f.id === fileId);
      if (idx >= 0) {
        store[idx] = { ...store[idx], name: newName, appProperties: { ...store[idx].appProperties, ...appProperties } };
        this.renames.push({ fileId, newName });
        return store[idx];
      }
      throw Object.assign(new Error('Not found'), { code: 'E_DRIVE_NOT_FOUND' });
    },
    async deleteSnapshot(fileId) {
      const idx = store.findIndex((f) => f.id === fileId);
      if (idx >= 0) store.splice(idx, 1);
      return true;
    },
  };
}

test('Desktop Slice 3B: multi-company backup isolation, previewRestore, catalog & acceptProposal hardening', async (t) => {
  await database.initDatabase();

  t.after(() => {
    driveService.__setClientForTest(null);
    database.closeDatabase();
    try { fs.rmSync(testUserData, { recursive: true, force: true }); } catch (_) {}
  });

  await t.test('1. Single-company export & restore isolates Company B cleanly and preserves logo_data', () => {
    const db = database.getDatabase();
    const logoPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const compBLogo = 'data:image/png;base64,BBBBBBBB';

    // Update default Company 1 (Company A)
    db.prepare('UPDATE company SET name = ?, gstin = ?, logo_data = ?, pdf_path = ? WHERE id = 1')
      .run('Alpha Traders', '33ALPHA1111A1Z5', logoPng, 'C:\\Device\\PathA');

    // Create Company B cleanly
    const compBRes = db.prepare(`
      INSERT INTO company (name, gstin, invoice_prefix, invoice_last_number, logo_data, pdf_path, stable_uid)
      VALUES ('Beta Enterprises', '27BETA2222B1Z9', 'BETA-', 42, ?, 'C:\\Device\\PathB', 'cmp-beta-uid')
    `).run(compBLogo);
    const compBId = compBRes.lastInsertRowid;

    // Customer & Invoices for Company A vs B
    const custId = db.prepare("INSERT INTO customers (name, gstin) VALUES ('Buyer One', '29BUYER1111C1Z2')").run().lastInsertRowid;
    db.prepare(`
      INSERT INTO invoices (invoice_no, invoice_date, customer_id, company_id, type, grand_total)
      VALUES ('INV-100', '2026-11-20', ?, 1, 'Sales', 1180)
    `).run(custId);
    db.prepare(`
      INSERT INTO invoices (invoice_no, invoice_date, customer_id, company_id, type, grand_total)
      VALUES ('BETA-42', '2026-11-20', ?, ?, 'Sales', 5900)
    `).run(custId, compBId);
    database.saveDatabase();

    // Export ONLY Company A
    const zipPath = path.join(testUserData, 'alpha-only.zip');
    const exp = backupService.exportCompany(1, zipPath);
    assert.equal(exp.success, true);
    assert.equal(exp.scope, 'single-company');
    assert.ok(fs.existsSync(exp.filePath));

    // Modify Company A & mutate Company B locally (Company B gets a new invoice too!)
    db.prepare("UPDATE company SET name = 'Alpha Corrupted', logo_data = '', pdf_path = 'C:\\LocalKeep' WHERE id = 1").run();
    db.prepare('DELETE FROM invoices WHERE company_id = 1').run();
    db.prepare(`
      INSERT INTO invoices (invoice_no, invoice_date, customer_id, company_id, type, grand_total)
      VALUES ('BETA-43', '2026-11-21', ?, ?, 'Sales', 9900)
    `).run(custId, compBId);
    database.saveDatabase();

    // Restore Company A zip in replace mode
    const res = backupService.restoreCompany(exp.filePath, { targetCompanyId: 1, mode: 'replace' });
    assert.equal(res.success, true);
    assert.equal(res.replacedExisting, true);

    const compA = db.prepare('SELECT * FROM company WHERE id = 1').get();
    assert.equal(compA.name, 'Alpha Traders');
    assert.equal(compA.logo_data, logoPng, 'embedded logo_data must restore without original file');
    assert.equal(compA.pdf_path, 'C:\\LocalKeep', 'device-only pdf_path must stay intact');

    const compAInvoices = db.prepare('SELECT * FROM invoices WHERE company_id = 1').all();
    assert.equal(compAInvoices.length, 1);
    assert.equal(compAInvoices[0].invoice_no, 'INV-100');

    // Company B MUST be completely untouched
    const compB = db.prepare('SELECT * FROM company WHERE id = ?').get(compBId);
    assert.equal(compB.name, 'Beta Enterprises');
    assert.equal(compB.logo_data, compBLogo);
    assert.equal(compB.invoice_last_number, 42);
    const compBInvoices = db.prepare('SELECT invoice_no FROM invoices WHERE company_id = ? ORDER BY id').all(compBId);
    assert.deepEqual(compBInvoices.map((r) => r.invoice_no), ['BETA-42', 'BETA-43']);
  });

  await t.test('2. previewRestore reads real `company` and `invoices` tables, scopeLabel, and `unavailable` fallback', async () => {
    const syncKey = generateSyncKey();
    const plaintext = database.exportPlaintext();
    const sealed = await sealBackup({
      plaintext,
      key: syncKey,
      meta: { schemaVersion: 3, deviceId: 'pc-1', deviceName: 'PC-1' },
    });

    const client = createMockDriveClient({
      files: [
        {
          id: 'snap-head-1',
          name: 'invoix-20261125-000000-000.invb',
          createdTime: '2026-11-25T10:00:00Z',
          size: sealed.length,
          headRevisionId: 'rev-1',
          appProperties: { app: 'invoix', kind: 'snapshot' },
          buffer: sealed,
        },
      ],
    });
    driveService.__setClientForTest(client);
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
    });

    const prev = await driveService.previewRestore({ fileId: 'snap-head-1' });
    assert.equal(prev.success, true);
    assert.equal(prev.preview.counts.companyCount, 2);
    assert.equal(prev.preview.counts.invoiceCount, 3);
    assert.equal(prev.preview.scopeLabel, 'Whole workspace — all 2 companies');
    assert.equal(prev.preview.companies.length, 2);

    // SQLite DB missing `vouchers` table -> reports 'unavailable' instead of silent 0
    const SQL = await require('sql.js')();
    const partialDb = new SQL.Database();
    partialDb.run('CREATE TABLE company (id INTEGER PRIMARY KEY, name TEXT, gstin TEXT); INSERT INTO company VALUES (1, "Solo", "");');
    const partialPlain = Buffer.from(partialDb.export());
    partialDb.close();
    const partialSealed = await sealBackup({ plaintext: partialPlain, key: syncKey });
    client.files.push({
      id: 'snap-partial',
      name: 'invoix-partial.invb',
      createdTime: '2026-11-25T09:00:00Z',
      size: partialSealed.length,
      appProperties: { app: 'invoix', kind: 'snapshot' },
      buffer: partialSealed,
    });

    const partialPrev = await driveService.previewRestore({ fileId: 'snap-partial' });
    assert.equal(partialPrev.success, true);
    assert.equal(partialPrev.preview.counts.companyCount, 1);
    assert.equal(partialPrev.preview.counts.invoiceCount, 'unavailable');
    assert.equal(partialPrev.preview.counts.voucherCount, 'unavailable');
  });

  await t.test('3. runBackup verifies readback & publishes encrypted catalog with zero PII in metadata', async () => {
    const syncKey = generateSyncKey();
    const client = createMockDriveClient();
    driveService.__setClientForTest(client);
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
    });

    const res = await driveService.backupNow({ reason: 'test-verify' });
    assert.equal(res.success, true);
    const catFile = client.files.find((f) => f.name === CATALOG_FILENAME);
    assert.ok(catFile, 'Encrypted catalog must be uploaded to Drive');
    assert.equal(catFile.appProperties.kind, 'catalog');
    assert.equal(JSON.stringify(catFile.appProperties).includes('owner@example.com'), false, 'zero PII in appProperties');

    const openedCat = await openCatalog({ envelope: catFile.buffer, key: syncKey });
    assert.equal(openedCat.catalog.head.snapshotId, res.fileId);
    assert.equal(openedCat.catalog.companies.length, 2);
  });

  await t.test('4. acceptProposal blocks diverged state & handles offline retry without double-applying ledger', async () => {
    const syncKey = generateSyncKey();
    const baseDb = database.getDatabase();
    const baseInvCount = baseDb.prepare('SELECT COUNT(*) AS cnt FROM invoices').get().cnt;

    // Build proposal snapshot adding 1 new invoice over current head
    const SQL = await require('sql.js')();
    const propDb = new SQL.Database(database.exportPlaintext());
    propDb.run(`
      INSERT INTO invoices (invoice_no, invoice_date, customer_id, company_id, type, grand_total)
      VALUES ('WEB-PROP-1', '2026-11-25', 1, 1, 'Sales', 777);
    `);
    const propPlain = Buffer.from(propDb.export());
    propDb.close();

    const propEnv = await sealBackup({
      plaintext: propPlain,
      key: syncKey,
      meta: { kind: 'proposal', parentSnapshotId: 'head-100', deviceId: 'web', deviceName: 'Web' },
    });
    const headEnv = await sealBackup({
      plaintext: database.exportPlaintext(),
      key: syncKey,
      meta: { deviceId: 'desktop' },
    });

    const client = createMockDriveClient({
      files: [
        {
          id: 'head-100',
          name: 'invoix-20261125-100000-000.invb',
          createdTime: '2026-11-25T10:00:00Z',
          size: headEnv.length,
          appProperties: { app: 'invoix', kind: 'snapshot' },
          buffer: headEnv,
        },
        {
          id: 'prop-1',
          name: 'invoix-proposal-20261125-100500-000-web.invb',
          createdTime: '2026-11-25T10:05:00Z',
          size: propEnv.length,
          appProperties: { app: 'invoix', kind: 'proposal', status: 'pending', parentSnapshotId: 'head-100' },
          buffer: propEnv,
        },
      ],
    });
    driveService.__setClientForTest(client);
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
      lastFileId: 'head-100',
      lastSnapshotId: 'head-100',
      localDirtySinceHead: true,
    });

    // A) Blocked when localDirtySinceHead is true (e.g. edits in Company B)
    const diverged = await driveService.acceptProposal({ fileId: 'prop-1' });
    assert.equal(diverged.success, false);
    assert.equal(diverged.code, 'E_PROPOSAL_DIVERGED');

    // Clear dirty flag and simulate offline upload drop after local apply
    driveState.updateState((s) => {
      s.localDirtySinceHead = false;
      return s;
    });
    client.failUpload = true;

    const offlineRes = await driveService.acceptProposal({ fileId: 'prop-1' });
    assert.equal(offlineRes.success, false);
    assert.equal(offlineRes.appliedLocally, true);
    assert.equal(offlineRes.pendingPublish, true);
    assert.equal(offlineRes.statusLabel, 'Applied locally — waiting to publish');
    assert.ok(offlineRes.safetyCopy && fs.existsSync(offlineRes.safetyCopy));

    // Local DB must now be initialized async & reflect the 1 new proposal invoice
    const afterApplyCount = database.getDatabase().prepare('SELECT COUNT(*) AS cnt FROM invoices').get().cnt;
    assert.equal(afterApplyCount, baseInvCount + 1);

    // Retry while online -> publishes head & marks proposal accepted WITHOUT doubling invoice/ledger rows
    client.failUpload = false;
    const retryRes = await driveService.retryPendingPublish();
    assert.equal(retryRes.success, true);
    assert.ok(retryRes.headSnapshotId, 'headSnapshotId must be populated (fileId)');
    assert.equal(driveState.loadState().pendingPublish, null);
    assert.equal(client.renames.length, 1);
    assert.ok(client.renames[0].newName.includes('.accepted.invb'));

    const finalCount = database.getDatabase().prepare('SELECT COUNT(*) AS cnt FROM invoices').get().cnt;
    assert.equal(finalCount, baseInvCount + 1, 'Retry publish must never double-apply proposal DB/ledger');
  });
});
