'use strict';

/**
 * Regression coverage for the desktop persistence audit:
 * - per-profile single-instance lock
 * - atomic keystore writes (temp + fsync + rename, previous file kept as .bak)
 * - real pre-update backup fallback (live encrypted DB + keystore, not legacy plaintext)
 * - backup restore keeps a safety copy and discards the in-memory DB
 * - invoice delete cascades (eway FK, ledger, stock, statutory queue)
 * - e-invoice identifier preservation when the portal is unavailable
 * - GSTR-1 portal payload uses the real company table and report engine
 * - offline e-way apply never inserts an empty row that shadows the real one
 *
 * Everything runs against temp INVOIX_USER_DATA profiles. The live database is
 * never opened.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');

const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-audit-persistence-'));

function makeProfile(name) {
  const dir = path.join(baseTmp, `${name}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  fs.mkdirSync(dir, { recursive: true });
  profileDir = dir;
  process.env.INVOIX_USER_DATA = dir;
  return dir;
}

let profileDir;
profileDir = makeProfile('initial');
process.env.INVOIX_DB_KEY = 'audit-desktop-persistence-test-key';

const capturedIpcHandlers = new Map();
const appEvents = new Map();
let relaunchCount = 0;
let exitCount = 0;

const fakeApp = {
  getPath: () => profileDir,
  getVersion: () => '3.0.0',
  requestSingleInstanceLock: () => true,
  relaunch: () => { relaunchCount++; },
  exit: () => { exitCount++; },
  on: (name, fn) => { appEvents.set(name, fn); },
  whenReady: () => ({ then: () => {} }),
  isPackaged: false,
  quit: () => {},
};

const fakeSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (str) => Buffer.from(`mockdpapi:${str}`, 'utf8'),
  decryptString: (buf) => {
    const text = buf.toString('utf8');
    if (!text.startsWith('mockdpapi:')) throw new Error('bad dpapi blob');
    return text.slice('mockdpapi:'.length);
  },
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      ipcMain: { handle: (channel, listener) => capturedIpcHandlers.set(channel, listener) },
      app: fakeApp,
      dialog: {},
      shell: { openExternal: async () => {}, showItemInFolder: () => {}, openPath: () => {} },
      BrowserWindow: { getAllWindows: () => [] },
      Menu: { setApplicationMenu: () => {} },
      crashReporter: { start: () => {} },
      safeStorage: fakeSafeStorage,
    };
  }
  return origLoad.apply(this, arguments);
};

const database = require('../src/main/database');
const ipcHandlers = require('../src/main/ipc-handlers');
const core = require('../packages/invoix-core/src');
const main = require('../src/main/main');
const { createUpdateService } = require('../src/main/services/update-service');

ipcHandlers.registerIpcHandlers();

const trustedEvent = () => ({ senderFrame: { url: 'file:///C:/app/index.html' } });
const invoke = (channel, ...args) => {
  const handler = capturedIpcHandlers.get(channel);
  assert.ok(handler, `IPC handler ${channel} is registered`);
  return handler(trustedEvent(), ...args);
};

test('desktop persistence audit fixes', async (t) => {
  t.after(() => {
    try { database.closeDatabase(); } catch (_) {}
    try { fs.rmSync(baseTmp, { recursive: true, force: true }); } catch (_) {}
  });

  await t.test('single-instance lock is per profile and quits the second instance', () => {
    const calls = [];
    const losingApp = {
      requestSingleInstanceLock: () => false,
      quit: () => calls.push('quit'),
      on: (name) => calls.push(`on:${name}`),
    };
    assert.equal(main.acquireSingleInstanceLock(losingApp), false);
    assert.deepEqual(calls, ['quit'], 'second instance quits before registering anything');

    const events = {};
    let focused = 0;
    const winningApp = {
      requestSingleInstanceLock: () => true,
      quit: () => {},
      on: (name, fn) => { events[name] = fn; },
    };
    assert.equal(main.acquireSingleInstanceLock(winningApp, () => { focused++; }), true);
    assert.equal(typeof events['second-instance'], 'function');
    events['second-instance']();
    assert.equal(focused, 1, 'second-instance focuses/restores the existing window');
  });

  await t.test('keystore writes are atomic and keep the previous key as .bak', () => {
    const keyFile = path.join(profileDir, 'keystore.bin');
    fs.writeFileSync(keyFile, Buffer.from('old-wrapped-key'));
    fs.writeFileSync(`${keyFile}.tmp`, Buffer.from('stale-partial-write'));

    database.writeKeystoreFileAtomically(keyFile, Buffer.from('new-wrapped-key'));

    assert.deepEqual(fs.readFileSync(keyFile), Buffer.from('new-wrapped-key'));
    assert.deepEqual(fs.readFileSync(`${keyFile}.bak`), Buffer.from('old-wrapped-key'));
    assert.equal(fs.existsSync(`${keyFile}.tmp`), false, 'no truncated keystore is left behind');
  });

  await t.test('update state JSON is written through temp + rename', () => {
    const dir = makeProfile('update-state');
    const svc = createUpdateService({ currentVersion: '1.0.0', platform: 'win32', arch: 'x64' });
    const statePath = path.join(dir, 'update-state.json');

    const origRename = fs.renameSync;
    let renamed = null;
    fs.renameSync = (from, to) => {
      renamed = { from, to };
      return origRename(from, to);
    };
    try {
      svc.setChannel('beta');
    } finally {
      fs.renameSync = origRename;
    }

    assert.deepEqual(renamed, { from: `${statePath}.tmp`, to: statePath });
    assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8')).channel, 'beta');
    assert.equal(fs.existsSync(`${statePath}.tmp`), false);
  });

  await t.test('pre-update backup fallback copies the live encrypted DB and keystore', () => {
    const dir = makeProfile('pre-update');
    fs.writeFileSync(path.join(dir, 'einvoice.db.enc'), Buffer.from('encrypted-live-db'));
    fs.writeFileSync(path.join(dir, 'einvoice.db'), Buffer.from('legacy-plaintext-db'));
    fs.writeFileSync(path.join(dir, 'keystore.bin'), Buffer.from('wrapped-key'));

    const svc = createUpdateService({ currentVersion: '1.0.0', platform: 'win32', arch: 'x64' });
    const backup = svc.createPreUpdateBackup('9.9.9');

    const names = fs.readdirSync(backup.dir);
    assert.ok(names.includes('einvoice.db.enc'), 'live encrypted DB is copied');
    assert.ok(names.includes('keystore.bin'), 'keystore is copied');
    assert.ok(!names.includes('einvoice.db'), 'legacy plaintext DB is not copied');
    assert.deepEqual(fs.readFileSync(path.join(backup.dir, 'einvoice.db.enc')), Buffer.from('encrypted-live-db'));
  });

  await t.test('pre-update backup fails clearly when the live DB cannot be copied', () => {
    makeProfile('pre-update-empty');
    const svc = createUpdateService({ currentVersion: '1.0.0', platform: 'win32', arch: 'x64' });
    assert.throws(
      () => svc.createPreUpdateBackup('9.9.9'),
      /Automatic backup failed: live database not found .*Update aborted to protect your data/s
    );
  });

  // -------- database-backed handler tests --------
  const dir = makeProfile('db');
  await database.initDatabase();
  const db = database.getDatabase();

  const createInvoiceRow = ({ no, type = 'Sales', grandTotal = 100 } = {}) => {
    const customerId = db.prepare("INSERT INTO customers (name, state_code) VALUES ('Audit Customer', 27)").run().lastInsertRowid;
    const invoiceId = db.prepare(`
      INSERT INTO invoices (invoice_no, invoice_date, customer_id, company_id, type, grand_total)
      VALUES (?, '2026-12-01', ?, 1, ?, ?)
    `).run(no, customerId, type, grandTotal).lastInsertRowid;
    return { invoiceId, customerId };
  };

  await t.test('invoices:delete removes eway/ledger/stock/statutory children in one transaction', async () => {
    const productId = db.prepare("INSERT INTO products (name, stock_quantity, unit) VALUES ('Audit Widget', 5, 'Nos')").run().lastInsertRowid;
    const { invoiceId, customerId } = createInvoiceRow({ no: 'INV-AUD-DEL' });
    db.prepare('INSERT INTO invoice_items (invoice_id, product_id, quantity, total) VALUES (?, ?, 2, 100)').run(invoiceId, productId);
    db.prepare("INSERT INTO eway_bills (invoice_id, eway_bill_no) VALUES (?, 'EWB-OLD')").run(invoiceId);
    db.prepare(`
      INSERT INTO ledger_entries (company_id, customer_id, entry_date, reference_type, reference_id, debit)
      VALUES (1, ?, '2026-12-01', 'invoice', ?, 100)
    `).run(customerId, invoiceId);
    db.prepare(`
      INSERT INTO ledger_entries (company_id, customer_id, entry_date, reference_type, reference_id, credit)
      VALUES (1, ?, '2026-12-01', 'payment', ?, 100)
    `).run(customerId, invoiceId);
    db.prepare(`
      INSERT INTO statutory_jobs (company_id, voucher_id, kind, payload_json, local_ref, status)
      VALUES (1, 0, 'EWAY_BILL', '{}', ?, 'QUEUED')
    `).run(`invoice:${invoiceId}`);
    db.prepare(`
      INSERT INTO statutory_jobs (company_id, voucher_id, kind, payload_json, local_ref, status)
      VALUES (1, 0, 'EINVOICE_REGISTRATION', ?, '', 'QUEUED')
    `).run(JSON.stringify({ irn: 'X', invoiceId }));
    // A longer invoice id sharing this one as a prefix must NOT be deleted.
    db.prepare(`
      INSERT INTO statutory_jobs (company_id, voucher_id, kind, payload_json, local_ref, status)
      VALUES (1, 0, 'EINVOICE_REGISTRATION', ?, '', 'QUEUED')
    `).run(JSON.stringify({ irn: 'Y', invoiceId: Number(`${invoiceId}0`) }));

    const result = await invoke('invoices:delete', invoiceId);
    assert.deepEqual(result, { success: true, id: invoiceId });

    assert.equal(db.prepare('SELECT COUNT(*) c FROM invoices WHERE id = ?').get(invoiceId).c, 0);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM invoice_items WHERE invoice_id = ?').get(invoiceId).c, 0);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM eway_bills WHERE invoice_id = ?').get(invoiceId).c, 0);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM ledger_entries WHERE reference_id = ?').get(invoiceId).c, 0);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM statutory_jobs WHERE local_ref = ?').get(`invoice:${invoiceId}`).c, 0);
    assert.equal(
      db.prepare('SELECT COUNT(*) c FROM statutory_jobs WHERE payload_json LIKE ?').get(`%"invoiceId":${invoiceId}}%`).c,
      0,
      'payload-marked statutory rows are removed'
    );
    assert.equal(
      db.prepare('SELECT COUNT(*) c FROM statutory_jobs WHERE payload_json LIKE ?').get(`%"invoiceId":${invoiceId}0}%`).c,
      1,
      'a longer id with the same prefix is not deleted'
    );
    assert.equal(db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId).stock_quantity, 7);
  });

  await t.test('invoices:delete refuses an invoice that has settlements', async () => {
    const { invoiceId } = createInvoiceRow({ no: 'INV-AUD-SETTLED' });
    db.prepare("INSERT INTO settlements (company_id, voucher_id, invoice_id, amount) VALUES (1, 999, ?, 50)").run(invoiceId);

    await assert.throws(
      () => invoke('invoices:delete', invoiceId),
      /settlement\(s\) allocated .*Unallocate them before deleting/s
    );
    assert.equal(db.prepare('SELECT COUNT(*) c FROM invoices WHERE id = ?').get(invoiceId).c, 1);
  });

  await t.test('offline e-way apply queues the job and never inserts an empty row', async () => {
    delete process.env.INVOIX_PORTAL_USER;
    delete process.env.INVOIX_PORTAL_PASS;
    const { invoiceId } = createInvoiceRow({ no: 'INV-AUD-EWB' });

    const res = await invoke('returns:ewaybillApply', { invoiceId, transporterDetails: { distance: 100, vehicleNo: 'MH12AB1234' } });
    assert.equal(res.status, 'QUEUED');
    assert.equal(db.prepare('SELECT COUNT(*) c FROM eway_bills WHERE invoice_id = ?').get(invoiceId).c, 0, 'no empty placeholder row');
    assert.equal(db.prepare('SELECT COUNT(*) c FROM statutory_jobs WHERE local_ref = ?').get(`invoice:${invoiceId}`).c, 1);

    // A later real number is never shadowed by an empty row for id-desc readers.
    db.prepare("INSERT INTO eway_bills (invoice_id, eway_bill_no) VALUES (?, 'EWB-REAL')").run(invoiceId);
    db.prepare("INSERT INTO eway_bills (invoice_id, eway_bill_no) VALUES (?, '')").run(invoiceId);
    const shown = await invoke('invoices:get', invoiceId);
    assert.equal(shown.eway_bill.eway_bill_no, 'EWB-REAL');
  });

  await t.test('online e-way apply upserts the single invoice row', async () => {
    const { invoiceId } = createInvoiceRow({ no: 'INV-AUD-EWB-ONLINE' });
    db.prepare("INSERT INTO eway_bills (invoice_id, eway_bill_no) VALUES (?, '')").run(invoiceId);

    process.env.INVOIX_PORTAL_USER = 'user';
    process.env.INVOIX_PORTAL_PASS = 'pass';
    const original = core.StatutoryPortalClient;
    core.StatutoryPortalClient = class {
      async generateEwaybill() { return { ewbNo: 'EWB-NEW-1' }; }
    };
    try {
      const res = await invoke('returns:ewaybillApply', {
        invoiceId,
        transporterDetails: { distance: 100, vehicleNo: 'MH12AB1234', transporterName: 'Audit Trans' }
      });
      assert.equal(res.status, 'REGISTERED');
      assert.equal(res.eway_bill_no, 'EWB-NEW-1');
    } finally {
      core.StatutoryPortalClient = original;
      delete process.env.INVOIX_PORTAL_USER;
      delete process.env.INVOIX_PORTAL_PASS;
    }

    const rows = db.prepare('SELECT * FROM eway_bills WHERE invoice_id = ?').all(invoiceId);
    assert.equal(rows.length, 1, 'one row per invoice (upsert, not insert)');
    assert.equal(rows[0].eway_bill_no, 'EWB-NEW-1');
    assert.equal(db.prepare('SELECT eway_bill_no FROM invoices WHERE id = ?').get(invoiceId).eway_bill_no, 'EWB-NEW-1');
  });

  await t.test('e-invoice registration preserves existing IRN/ack/QR when the portal is unavailable', async () => {
    const { invoiceId } = createInvoiceRow({ no: 'INV-AUD-EINV' });
    db.prepare("UPDATE invoices SET irn = 'IRN-OLD', ack_no = 'ACK-OLD', ack_date = '2026-01-01', signed_qr = 'QR-OLD' WHERE id = ?").run(invoiceId);

    delete process.env.INVOIX_PORTAL_USER;
    delete process.env.INVOIX_PORTAL_PASS;
    const offline = await invoke('returns:einvoiceGenerate', invoiceId);
    assert.equal(offline.status, 'QUEUED');
    assert.equal(offline.irn, 'IRN-OLD');
    assert.equal(offline.ackNo, 'ACK-OLD');
    assert.equal(offline.qrString, 'QR-OLD');

    process.env.INVOIX_PORTAL_USER = 'user';
    process.env.INVOIX_PORTAL_PASS = 'pass';
    const original = core.StatutoryPortalClient;
    core.StatutoryPortalClient = class {
      async registerEinvoice() { throw new Error('NIC portal unreachable'); }
    };
    let failed;
    try {
      failed = await invoke('returns:einvoiceGenerate', invoiceId);
    } finally {
      core.StatutoryPortalClient = original;
    }
    assert.equal(failed.status, 'FAILED');
    assert.match(failed.error, /unreachable/);

    core.StatutoryPortalClient = class {
      async registerEinvoice() { return { irn: 'IRN-NEW' }; }
    };
    let partial;
    try {
      partial = await invoke('returns:einvoiceGenerate', invoiceId);
    } finally {
      core.StatutoryPortalClient = original;
      delete process.env.INVOIX_PORTAL_USER;
      delete process.env.INVOIX_PORTAL_PASS;
    }
    assert.equal(partial.status, 'REGISTERED');
    assert.equal(partial.irn, 'IRN-NEW');
    assert.equal(partial.ackNo, 'ACK-OLD', 'ack is preserved when the portal did not return one');
    assert.equal(partial.qrString, 'QR-OLD', 'QR is preserved when the portal did not return one');

    const row = db.prepare('SELECT irn, ack_no, ack_date, signed_qr FROM invoices WHERE id = ?').get(invoiceId);
    assert.deepEqual(row, { irn: 'IRN-NEW', ack_no: 'ACK-OLD', ack_date: '2026-01-01', signed_qr: 'QR-OLD' });
  });

  await t.test('statutory:getGstr1PortalPayload uses the company table and the real generator', async () => {
    db.prepare("UPDATE company SET gstin = '27AAAAA0000A1Z5' WHERE id = 1").run();
    const res = await invoke('statutory:getGstr1PortalPayload', { companyId: 1, period: '062026' });
    assert.equal(res.gstin, '27AAAAA0000A1Z5');
    assert.equal(res.period, '062026');
    assert.equal(res.payload.gstin, '27AAAAA0000A1Z5');
    assert.equal(res.payload.fp, '062026');
    assert.equal(typeof res.validation.valid, 'boolean');
    assert.ok(Array.isArray(res.validation.errors));
  });

  await t.test('backup:restore keeps a safety copy, discards the in-memory DB and restarts from main', async () => {
    const livePath = database.getDbPath();
    const backupPath = path.join(profileDir, 'manual-backup.db.enc');
    fs.copyFileSync(livePath, backupPath);

    const before = fs.readdirSync(profileDir).filter((n) => n.startsWith('pre-restore-')).length;
    const relaunchBefore = relaunchCount;
    const exitBefore = exitCount;

    const res = await invoke('backup:restore', { file: backupPath });
    assert.deepEqual(res, { success: true, restarting: true });

    const after = fs.readdirSync(profileDir).filter((n) => n.startsWith('pre-restore-')).length;
    assert.equal(after, before + 1, 'a pre-restore safety copy is written');
    assert.throws(() => database.getDatabase(), /Database not initialized/, 'old in-memory DB cannot overwrite the restore');

    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(relaunchCount, relaunchBefore + 1, 'the main process relaunches the app');
    assert.equal(exitCount, exitBefore + 1, 'the main process exits after relaunch');
  });
});
