'use strict';

/**
 * Generates an export XML envelope consumable by Tally (§Wave 5, Item 44).
 * Allows bidirectional synchronization where users can migrate or run Invoix and Tally side by side.
 *
 * @param {Object} params
 * @param {Object} [params.company]
 * @param {Array} [params.ledgers=[]]
 * @param {Array} [params.items=[]]
 * @param {Array} [params.vouchers=[]]
 * @returns {string} Tally Import XML Envelope
 */
function buildTallyExportXml({
  company = {},
  ledgers = [],
  items = [],
  vouchers = []
} = {}) {
  const sanitize = (val) => String(val || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  let messages = '';

  // 1. Export Ledgers
  for (const l of ledgers) {
    const parent = l.parent_group_name || l.group_name || 'Sundry Debtors';
    messages += `
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <LEDGER NAME="${sanitize(l.name)}" ACTION="Create">
          <NAME>${sanitize(l.name)}</NAME>
          <PARENT>${sanitize(parent)}</PARENT>
          <OPENINGBALANCE>${Number(l.opening_balance || 0).toFixed(2)}</OPENINGBALANCE>
          <ISBILLWISEON>Yes</ISBILLWISEON>
        </LEDGER>
      </TALLYMESSAGE>`;
  }

  // 2. Export Stock Items
  for (const item of items) {
    messages += `
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <STOCKITEM NAME="${sanitize(item.name)}" ACTION="Create">
          <NAME>${sanitize(item.name)}</NAME>
          <BASEUNITS>${sanitize(item.unit || 'Nos')}</BASEUNITS>
          <OPENINGBALANCE>${Number(item.stock_quantity || 0).toFixed(2)} ${sanitize(item.unit || 'Nos')}</OPENINGBALANCE>
        </STOCKITEM>
      </TALLYMESSAGE>`;
  }

  // 3. Export Vouchers
  for (const v of vouchers) {
    const vchType = v.voucher_type || 'Sales';
    const vchNo = v.voucher_no || `VCH-${v.id}`;
    const vchDate = (v.voucher_date || '').replace(/-/g, '') || '20261022';

    let ledgerEntries = '';
    const entries = v.entries || [];
    for (const e of entries) {
      const isDebit = Number(e.debit || 0) > 0;
      const amt = isDebit ? -Math.abs(Number(e.debit)) : Math.abs(Number(e.credit));
      ledgerEntries += `
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${sanitize(e.ledger_name || 'General Ledger')}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>${isDebit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
            <AMOUNT>${amt.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>`;
    }

    messages += `
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="${sanitize(vchType)}" ACTION="Create">
          <DATE>${vchDate}</DATE>
          <VOUCHERTYPENAME>${sanitize(vchType)}</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${sanitize(vchNo)}</VOUCHERNUMBER>
          <NARRATION>${sanitize(v.narration || '')}</NARRATION>${ledgerEntries}
        </VOUCHER>
      </TALLYMESSAGE>`;
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters and Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${sanitize(company.name || 'Invoix Company')}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${messages}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * Reads company data from the database and exports it to canonical Tally XML.
 *
 * @param {Object} db - SQLite database
 * @param {number} [companyId=1]
 * @returns {string} XML string
 */
function exportCompanyToTallyXml(db, companyId = 1) {
  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(companyId) || { name: 'Invoix Company' };
  const ledgers = db.prepare('SELECT l.*, g.name as parent_group_name FROM ledgers l LEFT JOIN ledger_groups g ON l.group_id = g.id WHERE l.company_id = ?').all(companyId);
  const items = db.prepare('SELECT * FROM products').all();
  const vouchers = db.prepare('SELECT * FROM vouchers WHERE company_id = ? ORDER BY id ASC LIMIT 500').all(companyId);

  // Attach entries to vouchers
  for (const v of vouchers) {
    v.entries = db.prepare(`
      SELECT ve.*, l.name as ledger_name
      FROM voucher_entries ve
      LEFT JOIN ledgers l ON ve.ledger_id = l.id
      WHERE ve.voucher_id = ?
    `).all(v.id);
  }

  return buildTallyExportXml({ company, ledgers, items, vouchers });
}

module.exports = {
  buildTallyExportXml,
  exportCompanyToTallyXml
};
