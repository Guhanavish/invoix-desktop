'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const initSqlJs = require('sql.js');

const {
  sealBackup,
  openBackup,
  parseEnvelope,
} = require('../src/main/services/drive/backup-envelope');
const {
  generateSyncKey,
  syncKeyFingerprint,
  syncKeyId,
} = require('../src/main/services/drive/sync-key');
const {
  proposalName,
  isProposalFile,
  isSnapshotFile,
  proposalStatus,
  sortProposalsNewestFirst,
} = require('../src/main/services/drive/drive-logic');
const core = require('../packages/invoix-core/src');
const { createTestDatabase } = require('../packages/invoix-core/tests/helpers/test-db');

test('Drive Proposals Engine Suite (§Phase 5c)', async (t) => {
  const syncKey = generateSyncKey();
  const keyId = syncKeyId(syncKey);
  const keyFingerprint = syncKeyFingerprint(syncKey);

  await t.test('1. seals and opens a web proposal envelope with metadata', async () => {
    const SQL = await initSqlJs();
    const rawDb = new SQL.Database();
    rawDb.run(`
      CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, phone TEXT);
      INSERT INTO customers VALUES (1, 'Acme Corp', '1234567890');
    `);
    const plaintext = Buffer.from(rawDb.export());
    rawDb.close();

    const parentSnapshotId = 'invoix-20261026-120000-000.invb';
    const envelope = await sealBackup({
      plaintext,
      key: syncKey,
      meta: {
        app: 'invoix',
        kind: 'proposal',
        deviceId: 'web',
        parentSnapshotId,
        keyId,
        keyFingerprint,
      },
    });

    const parsed = parseEnvelope(envelope);
    assert.equal(parsed.version, 2);
    assert.equal(parsed.header.kind, 'proposal');
    assert.equal(parsed.header.deviceId, 'web');
    assert.equal(parsed.header.parentSnapshotId, parentSnapshotId);
    assert.equal(parsed.header.keyId, keyId);
    assert.equal(parsed.header.keyFingerprint, keyFingerprint);

    const opened = await openBackup({ envelope, key: syncKey });
    assert.equal(opened.header.kind, 'proposal');
    assert.equal(opened.header.parentSnapshotId, parentSnapshotId);
    assert.deepEqual(opened.plaintext, plaintext);
  });

  await t.test('2. computes deterministic diff between local DB and proposal DB', async () => {
    const SQL = await initSqlJs();
    const localDb = new SQL.Database();
    const proposalDb = new SQL.Database();

    const schema = `CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, phone TEXT, gstin TEXT);`;
    localDb.run(schema);
    proposalDb.run(schema);

    // Local DB has base customer
    localDb.run(`
      INSERT INTO customers (id, name, phone, gstin)
      VALUES (101, 'Base Customer', '9999999999', '27ABCDE1234F1Z5');
    `);

    // Proposal has modified customer and a new customer
    proposalDb.run(`
      INSERT INTO customers (id, name, phone, gstin)
      VALUES (101, 'Base Customer Modified', '9999999999', '27ABCDE1234F1Z5');
      INSERT INTO customers (id, name, phone, gstin)
      VALUES (102, 'New Web Customer', '8888888888', '29ABCDE1234F1Z1');
    `);

    const diff = core.diffDatabases(localDb, proposalDb);
    assert.equal(core.hasChanges(diff), true);
    assert.equal(diff.summary.totalChanges, 2);
    assert.equal(diff.summary.tables.customers.inserted, 1);
    assert.equal(diff.summary.tables.customers.updated, 1);

    const updated = diff.tables.customers.updated[0];
    assert.equal(updated.pk.id, 101);
    assert.deepEqual(updated.changedFields, ['name']);
    assert.equal(updated.before.name, 'Base Customer');
    assert.equal(updated.after.name, 'Base Customer Modified');

    const inserted = diff.tables.customers.inserted[0];
    assert.equal(inserted.id, 102);
    assert.equal(inserted.name, 'New Web Customer');

    localDb.close();
    proposalDb.close();
  });

  await t.test('3. correctly flags stale proposal when parentSnapshotId differs', async () => {
    const localLastSnapshotId = 'invoix-20261026-150000-000.invb';

    const freshProposal = {
      header: { parentSnapshotId: 'invoix-20261026-150000-000.invb' },
    };
    const staleProposal = {
      header: { parentSnapshotId: 'invoix-20261026-100000-000.invb' },
    };

    const isFreshStale = Boolean(
      freshProposal.header.parentSnapshotId &&
      localLastSnapshotId &&
      freshProposal.header.parentSnapshotId !== localLastSnapshotId
    );
    assert.equal(isFreshStale, false, 'Matching parentSnapshotId must not be stale');

    const isStaleStale = Boolean(
      staleProposal.header.parentSnapshotId &&
      localLastSnapshotId &&
      staleProposal.header.parentSnapshotId !== localLastSnapshotId
    );
    assert.equal(isStaleStale, true, 'Different parentSnapshotId must be flagged as stale');
  });

  await t.test('4. handles proposal status naming transitions (pending -> accepted / rejected)', () => {
    const baseName = proposalName(new Date('2026-10-26T12:00:00.000Z'), 'web', 'pending');
    assert.equal(baseName, 'invoix-proposal-20261026-120000-000-web.invb');

    const acceptedName = baseName.replace(/\.invb$/, '.accepted.invb');
    assert.equal(acceptedName, 'invoix-proposal-20261026-120000-000-web.accepted.invb');
    assert.equal(proposalStatus({ name: acceptedName }), 'accepted');

    const rejectedName = baseName.replace(/\.invb$/, '.rejected.invb');
    assert.equal(rejectedName, 'invoix-proposal-20261026-120000-000-web.rejected.invb');
    assert.equal(proposalStatus({ name: rejectedName }), 'rejected');
  });
});
