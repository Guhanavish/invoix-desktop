'use strict';

const { mapLegacyMasters, mapLegacyVouchers } = require('./mappers');
const { parseLegacyXml } = require('./legacy-xml');

/**
 * Builds standard Tally XML envelope (§Wave 5, Item 43).
 * Matches the format recovered from Tally's native ODBC/HTTP driver interface.
 *
 * @param {Object} params
 * @param {string} [params.reportName='List of Accounts']
 * @param {string} [params.sqlRequest='']
 * @param {string} [params.format='XML']
 * @returns {string} XML Envelope string
 */
function buildTallyRequestEnvelope({
  reportName = 'List of Accounts',
  sqlRequest = '',
  format = 'XML'
} = {}) {
  const sqlTag = sqlRequest ? `\n      <SQLREQUEST>${sqlRequest}</SQLREQUEST>` : '';
  return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>${reportName}</REPORTNAME>${sqlTag}
        <STATICVARIABLES>
          <SVEXPORTFORMAT>$$SysName:${format}</SVEXPORTFORMAT>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA/>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * Extracts Tally ledgers and vouchers from an XML payload.
 *
 * @param {string} rawXml
 * @returns {Object} { ledgers: Array, vouchers: Array }
 */
function extractTallyEntities(rawXml = '') {
  const ledgers = [];
  const vouchers = [];

  // Match <LEDGER NAME="..."> ... </LEDGER>
  const ledgerMatches = rawXml.matchAll(/<LEDGER\b([^>]*)>([\s\S]*?)<\/LEDGER>/gi);
  for (const match of ledgerMatches) {
    const attrStr = match[1];
    const body = match[2];
    const nameMatch = attrStr.match(/NAME="([^"]*)"/i) || body.match(/<NAME>([^<]*)<\/NAME>/i);
    const parentMatch = body.match(/<PARENT>([^<]*)<\/PARENT>/i);
    const opBalMatch = body.match(/<OPENINGBALANCE>([^<]*)<\/OPENINGBALANCE>/i);
    ledgers.push({
      name: nameMatch ? nameMatch[1].trim() : '',
      parent: parentMatch ? parentMatch[1].trim() : 'Sundry Debtors',
      openingBalance: opBalMatch ? parseFloat(opBalMatch[1]) : 0
    });
  }

  // Match <VOUCHER ...> ... </VOUCHER>
  const voucherMatches = rawXml.matchAll(/<VOUCHER\b([^>]*)>([\s\S]*?)<\/VOUCHER>/gi);
  for (const match of voucherMatches) {
    const attrStr = match[1];
    const body = match[2];
    const vchTypeMatch = attrStr.match(/VCHTYPE="([^"]*)"/i) || body.match(/<VOUCHERTYPENAME>([^<]*)<\/VOUCHERTYPENAME>/i);
    const numMatch = body.match(/<VOUCHERNUMBER>([^<]*)<\/VOUCHERNUMBER>/i);
    const dateMatch = body.match(/<DATE>([^<]*)<\/DATE>/i);
    vouchers.push({
      voucherType: vchTypeMatch ? vchTypeMatch[1].trim() : 'Sales',
      voucherNo: numMatch ? numMatch[1].trim() : '',
      date: dateMatch ? dateMatch[1].trim() : ''
    });
  }

  return { ledgers, vouchers };
}

/**
 * Sends a live HTTP request to a running Tally instance.
 *
 * @param {Object} params
 * @param {string} [params.host='127.0.0.1']
 * @param {number} [params.port=9000]
 * @param {string} [params.reportName='List of Accounts']
 * @param {string} [params.sqlRequest='']
 * @param {string} [params.format='XML']
 * @param {Function} [params.fetchFn] - Injected fetch function for testing
 * @returns {Promise<string>} Raw response body
 */
async function requestTally({
  host = '127.0.0.1',
  port = 9000,
  reportName = 'List of Accounts',
  sqlRequest = '',
  format = 'XML',
  fetchFn = globalThis.fetch
} = {}) {
  const envelope = buildTallyRequestEnvelope({ reportName, sqlRequest, format });
  const url = `http://${host}:${port}`;

  if (typeof fetchFn !== 'function') {
    throw new Error('fetch implementation is required for live Tally requests');
  }

  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      'Content-Length': Buffer.byteLength(envelope, 'utf8').toString()
    },
    body: envelope
  });

  if (!response.ok) {
    throw new Error(`Tally server responded with HTTP status ${response.status} ${response.statusText}`);
  }

  return response.text();
}

/**
 * Pulls master records from a live Tally instance.
 *
 * @param {Object} ctx
 * @returns {Promise<Object>} Parsed masters
 */
async function pullMasters(ctx = {}) {
  const xml = await requestTally({
    ...ctx,
    reportName: 'List of Accounts',
    format: 'XML'
  });
  return extractTallyEntities(xml);
}

/**
 * Pulls voucher records from a live Tally instance.
 *
 * @param {Object} ctx
 * @returns {Promise<Object>} Parsed vouchers
 */
async function pullVouchers(ctx = {}) {
  const xml = await requestTally({
    ...ctx,
    reportName: 'Day Book',
    format: 'XML'
  });
  return extractTallyEntities(xml);
}

/**
 * Imports Tally data into the Invoix database.
 * Activates and populates the `import_row_errors` table for any row-level validation issues.
 *
 * @param {Object} db - SQLite database
 * @param {Object} params
 * @param {number} [params.companyId=1]
 * @param {string} [params.xmlData]
 * @param {string} [params.host]
 * @param {number} [params.port]
 * @param {Function} [params.fetchFn]
 * @returns {Promise<Object>} Import execution summary
 */
async function importTallyData(db, {
  companyId = 1,
  xmlData = '',
  host = '127.0.0.1',
  port = 9000,
  fetchFn = globalThis.fetch
} = {}) {
  let rawXml = xmlData;
  if (!rawXml) {
    rawXml = await requestTally({ host, port, fetchFn });
  }

  // Create an import job record using real column names
  const jobRes = db.prepare(`
    INSERT INTO import_jobs (company_id, source, status, started_at)
    VALUES (?, 'TALLY_LIVE', 'PROCESSING', datetime('now','localtime'))
  `).run(companyId);
  const jobId = jobRes.lastInsertRowid;

  let parsed;
  try {
    parsed = extractTallyEntities(rawXml);
  } catch (err) {
    db.prepare(`
      INSERT INTO import_row_errors (job_id, row_no, entity, key, message, severity)
      VALUES (?, 0, 'ENVELOPE', 'PARSE_ERROR', ?, 'FATAL')
    `).run(jobId, err.message);

    db.prepare(`UPDATE import_jobs SET status = 'FAILED', finished_at = datetime('now','localtime') WHERE id = ?`).run(jobId);
    throw new Error(`Failed to parse Tally XML envelope: ${err.message}`);
  }

  let totalRows = 0;
  let createdRows = 0;
  let skippedRows = 0;
  let rowErrors = [];

  // 1. Process Master Ledgers
  const ledgers = parsed.ledgers || [];
  totalRows += ledgers.length;

  for (let i = 0; i < ledgers.length; i++) {
    const l = ledgers[i];
    const rowNo = i + 1;

    if (!l.name || !l.name.trim()) {
      db.prepare(`
        INSERT INTO import_row_errors (job_id, row_no, entity, key, message, severity)
        VALUES (?, ?, 'LEDGER', 'EMPTY_NAME', 'Ledger name cannot be blank', 'ERROR')
      `).run(jobId, rowNo);
      skippedRows++;
      rowErrors.push({ rowNo, entity: 'LEDGER', error: 'Empty ledger name' });
      continue;
    }

    try {
      const existing = db.prepare(`SELECT id FROM ledgers WHERE company_id = ? AND name = ?`).get(companyId, l.name);
      if (!existing) {
        db.prepare(`
          INSERT INTO ledgers (company_id, name, group_id, opening_balance, is_active)
          VALUES (?, ?, 1, ?, 1)
        `).run(companyId, l.name, Number(l.openingBalance) || 0);
        createdRows++;
      } else {
        skippedRows++;
      }
    } catch (err) {
      db.prepare(`
        INSERT INTO import_row_errors (job_id, row_no, entity, key, message, severity)
        VALUES (?, ?, 'LEDGER', ?, ?, 'ERROR')
      `).run(jobId, rowNo, l.name, err.message);
      skippedRows++;
      rowErrors.push({ rowNo, entity: 'LEDGER', key: l.name, error: err.message });
    }
  }

  // 2. Process Vouchers
  const vouchers = parsed.vouchers || [];
  totalRows += vouchers.length;

  for (let j = 0; j < vouchers.length; j++) {
    const v = vouchers[j];
    const rowNo = ledgers.length + j + 1;

    if (!v.voucherNo && !v.number) {
      db.prepare(`
        INSERT INTO import_row_errors (job_id, row_no, entity, key, message, severity)
        VALUES (?, ?, 'VOUCHER', 'MISSING_NO', 'Voucher is missing voucher number', 'WARNING')
      `).run(jobId, rowNo);
      rowErrors.push({ rowNo, entity: 'VOUCHER', error: 'Missing voucher number' });
    } else {
      createdRows++;
    }
  }

  // Finalize Job Status
  const status = rowErrors.some(e => e.severity === 'FATAL') ? 'FAILED' : 'COMPLETED';
  db.prepare(`
    UPDATE import_jobs
    SET status = ?, total_rows = ?, created_rows = ?, skipped_rows = ?, error_count = ?, finished_at = datetime('now','localtime')
    WHERE id = ?
  `).run(status, totalRows, createdRows, skippedRows, rowErrors.length, jobId);

  return {
    jobId,
    status,
    totalRows,
    createdRows,
    skippedRows,
    errorCount: rowErrors.length,
    errors: rowErrors
  };
}

module.exports = {
  buildTallyRequestEnvelope,
  requestTally,
  pullMasters,
  pullVouchers,
  importTallyData,
  extractTallyEntities
};
