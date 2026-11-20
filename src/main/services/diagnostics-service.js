'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { app } = require('electron');
const AdmZip = require('adm-zip');
const core = require('../../../packages/invoix-core/src');
const { getDatabase, isDatabaseHealthy, getDbPath } = require('../database');
const { createLogger, getLogPath } = require('../lib/logger');
const {
  redactDiagnosticsData,
  buildRedactedSummary
} = require('../../../packages/invoix-core/src/util/diagnostics');

const logger = createLogger('diagnostics');

function getTailLines(filePath, maxLines = 100) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const lines = content.split('\n');
    return lines.slice(-maxLines).join('\n');
  } catch (e) {
    return `Error reading log tail: ${e.message}`;
  }
}

function collectDiagnostics({ companyId = 1, redact = true } = {}) {
  let dbIntegrity = false;
  let summary = { companyCount: 0, voucherCount: 0, ledgerCount: 0, invoiceCount: 0 };
  let schemaVer = 0;

  try {
    const db = getDatabase();
    dbIntegrity = isDatabaseHealthy(db._db);
    const verRow = db.prepare('SELECT version FROM db_schema_version WHERE id = 1').get();
    schemaVer = verRow ? verRow.version : 0;
    summary = buildRedactedSummary(db, companyId);
  } catch (e) {
    logger.warn('E_DB_CORRUPT', `Diagnostics DB inspection warning: ${e.message}`);
  }

  const logTail = getTailLines(getLogPath(), 150);

  let syncState = null;
  try {
    const syncService = require('./sync-service');
    syncState = syncService.getStatus();
  } catch (e) {}

  const rawData = {
    timestamp: new Date().toISOString(),
    appVersion: app?.getVersion?.() || require('../../../package.json').version,
    electronVersion: process.versions.electron || 'unknown',
    chromeVersion: process.versions.chrome || 'unknown',
    nodeVersion: process.versions.node || process.version,
    platform: process.platform,
    arch: process.arch,
    schemaVersion: schemaVer,
    ruleDigest: core.ruleDigest,
    dbIntegrity,
    dbPath: getDbPath(),
    syncState,
    redactedSummary: summary,
    logTail
  };

  return redact ? redactDiagnosticsData(rawData) : rawData;
}

async function exportDiagnostics(outPath, opts = {}) {
  const diagData = collectDiagnostics(opts);
  const zip = new AdmZip();

  // Add diagnostics JSON
  zip.addFile(
    'diagnostics.json',
    Buffer.from(JSON.stringify(diagData, null, 2), 'utf8'),
    'Invoix Diagnostics Metadata'
  );

  // Add tail of debug.log
  const logTail = getTailLines(getLogPath(), 500);
  zip.addFile(
    'debug.log.tail',
    Buffer.from(logTail, 'utf8'),
    'Recent Debug Log Output'
  );

  const destination = outPath || path.join(
    app?.getPath ? app.getPath('downloads') : os.tmpdir(),
    `invoix-diagnostics-${Date.now()}.zip`
  );

  await new Promise((resolve, reject) => {
    zip.writeZip(destination, (err) => {
      if (err) {
        logger.error('E_BACKUP', `Failed to write diagnostics zip: ${err.message}`);
        reject(err);
      } else {
        logger.info('E_BACKUP', `Exported diagnostics zip to ${destination}`);
        resolve(destination);
      }
    });
  });

  return { success: true, filePath: destination };
}

function listCrashReports() {
  const pendingDir = path.join(
    app?.getPath ? app.getPath('userData') : process.cwd(),
    'Crashpad',
    'pending'
  );

  if (!fs.existsSync(pendingDir)) {
    return [];
  }

  try {
    const files = fs.readdirSync(pendingDir);
    return files
      .filter((f) => f.endsWith('.dmp') || f.endsWith('.dmp.gz'))
      .map((f) => {
        const full = path.join(pendingDir, f);
        const stat = fs.statSync(full);
        return {
          filename: f,
          path: full,
          size: stat.size,
          mtime: stat.mtime
        };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch (err) {
    logger.warn('E_RENDERER_CRASH', `Could not list crash dumps: ${err.message}`);
    return [];
  }
}

module.exports = {
  collectDiagnostics,
  exportDiagnostics,
  listCrashReports
};
