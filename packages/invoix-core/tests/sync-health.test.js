'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeBackupHealth } = require('../src/util/sync-health');

test('Sync Health Indicator suite (§Wave 0, Item 13)', async (t) => {
  const baseTime = new Date('2026-10-22T10:00:00.000Z');

  await t.test('health is green after a fresh sync', () => {
    const twoHoursAgo = new Date(baseTime.getTime() - 2 * 60 * 60 * 1000).toISOString();
    const health = computeBackupHealth({
      lastLocalBackupAt: twoHoursAgo,
      lastSyncAt: twoHoursAgo,
      lastSyncOk: true,
      lastError: null
    }, baseTime);

    assert.equal(health.status, 'green');
    assert.ok(health.staleDays < 1);
    assert.ok(health.tooltip.includes('Data backed up'));
  });

  await t.test('health is amber after three days without a sync', () => {
    const threeDaysAgo = new Date(baseTime.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const health = computeBackupHealth({
      lastLocalBackupAt: threeDaysAgo,
      lastSyncAt: threeDaysAgo,
      lastSyncOk: true,
      lastError: null
    }, baseTime);

    assert.equal(health.status, 'amber');
    assert.ok(health.staleDays >= 3 && health.staleDays < 7);
    assert.ok(health.tooltip.includes('Please sync soon'));
  });

  await t.test('health is red after seven days without a sync', () => {
    const eightDaysAgo = new Date(baseTime.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const health = computeBackupHealth({
      lastLocalBackupAt: eightDaysAgo,
      lastSyncAt: eightDaysAgo,
      lastSyncOk: true,
      lastError: null
    }, baseTime);

    assert.equal(health.status, 'red');
    assert.ok(health.staleDays >= 7);
    assert.ok(health.tooltip.includes('not been backed up for 8 days'));
  });

  await t.test('uses the live clock when no asOfDate is provided', () => {
    const freshTime = new Date().toISOString();
    const health = computeBackupHealth({
      lastLocalBackupAt: freshTime,
      lastSyncAt: freshTime,
      lastSyncOk: true,
      lastError: null
    });

    assert.equal(health.status, 'green');
  });

  await t.test('health is red if lastError is present', () => {
    const freshTime = new Date(baseTime.getTime() - 30 * 60 * 1000).toISOString();
    const health = computeBackupHealth({
      lastLocalBackupAt: freshTime,
      lastSyncAt: freshTime,
      lastSyncOk: false,
      lastError: 'E_SYNC_NETWORK: Timeout connecting to portal'
    }, baseTime);

    assert.equal(health.status, 'red');
    assert.ok(health.tooltip.includes('E_SYNC_NETWORK'));
  });
});
