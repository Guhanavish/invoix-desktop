'use strict';

const clock = require('./clock');

function computeBackupHealth({ lastLocalBackupAt = null, lastSyncAt = null, lastSyncOk = true, lastError = null } = {}, asOfDate = null) {
  const now = asOfDate ? new Date(asOfDate) : clock.currentDate();
  const nowMs = now.getTime();

  // Pick the latest between local backup and web sync
  const localMs = lastLocalBackupAt ? new Date(lastLocalBackupAt).getTime() : 0;
  const syncMs = (lastSyncAt && lastSyncOk) ? new Date(lastSyncAt).getTime() : 0;
  const effectiveMs = Math.max(localMs, syncMs);

  let staleDays = Infinity;
  if (effectiveMs > 0 && !isNaN(effectiveMs)) {
    const diffMs = Math.max(0, nowMs - effectiveMs);
    staleDays = diffMs / (24 * 60 * 60 * 1000);
  }

  let status = 'green';
  let message = 'All data backed up recently.';

  if (lastError || !lastSyncOk) {
    status = 'red';
    message = `Backup / Sync failed: ${lastError || 'Unknown error'}`;
  } else if (staleDays === Infinity) {
    status = 'red';
    message = 'No backup or sync has ever completed.';
  } else if (staleDays >= 7) {
    status = 'red';
    message = `Data has not been backed up for ${Math.floor(staleDays)} days.`;
  } else if (staleDays >= 1) {
    status = 'amber';
    message = `Last backup was ${Math.floor(staleDays)} day(s) ago. Please sync soon.`;
  } else {
    status = 'green';
    const hours = Math.floor(staleDays * 24);
    message = hours <= 0 ? 'Data backed up just now.' : `Data backed up ${hours} hour(s) ago.`;
  }

  return {
    lastLocalBackupAt,
    lastSyncAt,
    lastSyncOk: Boolean(lastSyncOk),
    lastError: lastError ? String(lastError) : null,
    staleDays: staleDays === Infinity ? null : Math.round(staleDays * 10) / 10,
    status,
    tooltip: message
  };
}

module.exports = {
  computeBackupHealth
};
