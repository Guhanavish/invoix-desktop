'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CATALOG_FILENAME,
  CATALOG_VERSION,
  catalogPublicProperties,
  isCatalogFile,
  createCatalog,
  serializeCatalog,
  parseCatalog,
  mergeCatalogRevisions,
} = require('../src/sync/catalog');

test('catalogPublicProperties omits Google email and accounting PII', () => {
  const props = catalogPublicProperties({ vaultId: 'vault-abc', revision: 3, schemaVersion: 4 });
  assert.equal(props.app, 'invoix');
  assert.equal(props.kind, 'catalog');
  assert.equal(props.vaultId, 'vault-abc');
  assert.equal(props.rev, '3');
  assert.equal('email' in props, false);
  assert.equal('account' in props, false);
  assert.equal('gstin' in props, false);
});

test('createCatalog, serializeCatalog, and parseCatalog round-trip cleanly', () => {
  const doc = createCatalog({
    vaultId: 'vault-123',
    revision: 2,
    deviceId: 'pc-1',
    appProfile: {
      displayName: 'Guhan Books',
      businessRole: 'Founder',
      defaultCurrency: 'INR',
      theme: 'light',
      updateChannel: 'preview',
    },
    companies: [
      { id: 1, stable_uid: 'cmp-1-aaa', name: 'Alpha Pvt Ltd', gstin: '33AAACA1234A1Z5', state: 'Tamil Nadu' },
    ],
    head: {
      snapshotId: 'snap-2',
      snapshotName: 'invoix-20261125-000000-000.invb',
      companyCount: 1,
      scopeLabel: 'Whole workspace — all 1 company',
    },
    keyRef: {
      keyId: '0123456789abcdef',
      keyFingerprint: '01234567',
      version: 2,
    },
  });

  const roundtrip = parseCatalog(serializeCatalog(doc));
  assert.equal(roundtrip.v, CATALOG_VERSION);
  assert.equal(roundtrip.vaultId, 'vault-123');
  assert.equal(roundtrip.appProfile.displayName, 'Guhan Books');
  assert.equal(roundtrip.appProfile.updateChannel, 'preview');
  assert.equal(roundtrip.companies.length, 1);
  assert.equal(roundtrip.companies[0].stableUid, 'cmp-1-aaa');
  assert.equal(roundtrip.head.snapshotId, 'snap-2');
  assert.equal(isCatalogFile({ id: 'cat-1', name: CATALOG_FILENAME }), true);
  assert.equal(isCatalogFile({ id: 'cat-1', name: CATALOG_FILENAME, trashed: true }), false);
});

test('mergeCatalogRevisions merges disjoint appProfile edit on Web with head publish on Desktop', () => {
  const base = createCatalog({
    vaultId: 'v-1',
    revision: 2,
    appProfile: { displayName: 'Old Name', theme: 'light', updatedAt: '2026-11-25T10:00:00Z' },
    head: { snapshotId: 'snap-2', snapshotName: 'invoix-2.invb' },
  });

  // Web edited appProfile.displayName cleanly without touching head
  const remote = createCatalog({
    vaultId: 'v-1',
    revision: 3,
    appProfile: { displayName: 'Web Updated Name', theme: 'light', updatedAt: '2026-11-25T10:05:00Z' },
    head: { snapshotId: 'snap-2', snapshotName: 'invoix-2.invb' },
  });

  // Desktop kept old displayName (only changed theme locally & published snap-3)
  const local = createCatalog({
    vaultId: 'v-1',
    revision: 3,
    appProfile: { displayName: 'Old Name', theme: 'dark', updatedAt: '2026-11-25T10:06:00Z' },
    head: { snapshotId: 'snap-3', snapshotName: 'invoix-3.invb' },
  });

  const res = mergeCatalogRevisions({ base, local, remote });
  assert.equal(res.conflict, false);
  assert.equal(res.merged.revision, 4);
  assert.equal(res.merged.appProfile.displayName, 'Web Updated Name');
  assert.equal(res.merged.appProfile.theme, 'dark');
  assert.equal(res.merged.head.snapshotId, 'snap-3');
});

test('mergeCatalogRevisions blocks when both devices published different head snapshots', () => {
  const base = createCatalog({
    vaultId: 'v-1',
    revision: 2,
    head: { snapshotId: 'snap-2', snapshotName: 'invoix-2.invb' },
  });
  const remote = createCatalog({
    vaultId: 'v-1',
    revision: 3,
    head: { snapshotId: 'snap-3a', snapshotName: 'invoix-3a.invb' },
  });
  const local = createCatalog({
    vaultId: 'v-1',
    revision: 3,
    head: { snapshotId: 'snap-3b', snapshotName: 'invoix-3b.invb' },
  });

  const res = mergeCatalogRevisions({ base, local, remote });
  assert.equal(res.conflict, true);
  assert.equal(res.reason, 'head_diverged');
  assert.deepEqual(res.conflictFields, ['head']);
});
