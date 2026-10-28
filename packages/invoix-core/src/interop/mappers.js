'use strict';

const clock = require('../util/clock');

const { parseLegacyXml, buildLegacyResponseXml, escapeXml } = require('./legacy-xml');
const { round2 } = require('../util/money');

/**
 * Finds all descendant nodes matching a given tag name (case-insensitive).
 */
function findNodes(node, tagName) {
  if (!node) return [];
  const results = [];
  const target = tagName.toUpperCase();

  function traverse(n) {
    if (n.tag && n.tag.toUpperCase() === target) {
      results.push(n);
    }
    for (const child of (n.children || [])) {
      traverse(child);
    }
  }

  traverse(node);
  return results;
}

/**
 * Gets direct text of a child element by tag name.
 */
function getChildText(node, tagName) {
  if (!node || !node.children) return '';
  const target = tagName.toUpperCase();
  const child = node.children.find(c => c.tag && c.tag.toUpperCase() === target);
  return child ? (child.text || child.attributes.NAME || child.attributes.Name || '') : '';
}

/**
 * Maps legacy LEDGER list to Invoix ledger objects.
 */
function mapLegacyLedgers(xmlRoot, companyId = 1) {
  const ledgerNodes = findNodes(xmlRoot, 'LEDGER');
  const ledgers = [];

  for (const node of ledgerNodes) {
    const name = node.attributes.NAME || node.attributes.Name || getChildText(node, 'NAME');
    const parent = node.attributes.PARENT || node.attributes.Parent || getChildText(node, 'PARENT') || 'Indirect Expenses';
    const isGroup = (node.attributes.ISGROUP || node.attributes.IsGroup || '').toLowerCase() === 'yes' ? 1 : 0;
    const openingBalStr = getChildText(node, 'OPENINGBALANCE') || node.attributes.OPENINGBALANCE || '0';
    const openingBal = round2(parseFloat(openingBalStr) || 0);

    let kind = 'GENERAL';
    const parentUpper = parent.toUpperCase();
    if (parentUpper.includes('SUNDRY DEBTOR') || parentUpper.includes('RECEIVABLE')) {
      kind = 'RECEIVABLE';
    } else if (parentUpper.includes('SUNDRY CREDITOR') || parentUpper.includes('PAYABLE')) {
      kind = 'PAYABLE';
    } else if (parentUpper.includes('BANK')) {
      kind = 'BANK';
    } else if (parentUpper.includes('CASH')) {
      kind = 'CASH';
    }

    if (name) {
      ledgers.push({
        company_id: companyId,
        name,
        group_name: parent,
        is_group: isGroup,
        kind,
        opening_balance: openingBal,
        external_id: node.attributes.ID || node.attributes.Id || name
      });
    }
  }

  return ledgers;
}

/**
 * Maps legacy STOCKITEM list to Invoix products.
 */
function mapLegacyStockItems(xmlRoot, companyId = 1) {
  const itemNodes = findNodes(xmlRoot, 'STOCKITEM');
  const items = [];

  for (const node of itemNodes) {
    const name = node.attributes.NAME || node.attributes.Name || getChildText(node, 'NAME');
    const hsn = getChildText(node, 'HSNCODE') || getChildText(node, 'HSN') || '';
    const unit = getChildText(node, 'BASEUNITS') || getChildText(node, 'UOM') || 'NOS';
    const priceStr = getChildText(node, 'RATE') || '0';
    const gstRateStr = getChildText(node, 'GSTRATE') || '18';
    const openingQtyStr = getChildText(node, 'OPENINGBALANCE') || '0';

    if (name) {
      items.push({
        company_id: companyId,
        name,
        description: name,
        hsn_code: hsn,
        unit,
        price: round2(parseFloat(priceStr) || 0),
        gst_rate: round2(parseFloat(gstRateStr) || 0),
        cess: 0,
        is_service: 0,
        stock_quantity: round2(parseFloat(openingQtyStr) || 0),
        external_id: node.attributes.ID || node.attributes.Id || name
      });
    }
  }

  return items;
}

/**
 * Maps legacy GODOWN list to Invoix godowns.
 */
function mapLegacyGodowns(xmlRoot, companyId = 1) {
  const godownNodes = findNodes(xmlRoot, 'GODOWN');
  const godowns = [];

  for (const node of godownNodes) {
    const name = node.attributes.NAME || node.attributes.Name || getChildText(node, 'NAME');
    const location = getChildText(node, 'LOCATION') || '';
    if (name) {
      godowns.push({
        company_id: companyId,
        name,
        location,
        is_default: 0,
        is_active: 1,
        external_id: node.attributes.ID || node.attributes.Id || name
      });
    }
  }

  return godowns;
}

/**
 * Maps legacy VOUCHER list to Invoix vouchers + items.
 */
function mapLegacyVouchers(xmlRoot, companyId = 1) {
  const voucherNodes = findNodes(xmlRoot, 'VOUCHER');
  const vouchers = [];

  for (const node of voucherNodes) {
    const vType = (node.attributes.VOUCHERTYPENAME || getChildText(node, 'VOUCHERTYPENAME') || 'JOURNAL').toUpperCase();
    const vNo = node.attributes.VOUCHERNUMBER || getChildText(node, 'VOUCHERNUMBER') || '';
    const dateRaw = getChildText(node, 'DATE') || '';
    let vDate = '';
    if (/^\d{8}$/.test(dateRaw)) {
      vDate = `${dateRaw.slice(0, 4)}-${dateRaw.slice(4, 6)}-${dateRaw.slice(6, 8)}`;
    } else {
      vDate = dateRaw || clock.today();
    }
    const narration = getChildText(node, 'NARRATION') || '';
    const partyName = getChildText(node, 'PARTYLEDGERNAME') || getChildText(node, 'PARTYNAME') || '';

    // Extract entries / ledger lines
    const ledgerEntriesNodes = findNodes(node, 'ALLLEDGERENTRIES.LIST');
    const entries = [];
    let subTotal = 0;

    for (const le of ledgerEntriesNodes) {
      const ledgerName = getChildText(le, 'LEDGERNAME');
      const amountStr = getChildText(le, 'AMOUNT');
      const amount = parseFloat(amountStr) || 0;
      // In legacy Tally format: negative amount is Credit, positive amount is Debit
      const debit = amount > 0 ? round2(amount) : 0;
      const credit = amount < 0 ? round2(Math.abs(amount)) : 0;

      entries.push({
        ledger_name: ledgerName,
        debit,
        credit
      });
      subTotal += (debit > 0 ? debit : credit);
    }

    vouchers.push({
      company_id: companyId,
      voucher_type_name: vType,
      voucher_no: vNo,
      voucher_date: vDate,
      party_name: partyName,
      narration,
      grand_total: round2(subTotal / 2),
      entries,
      external_id: node.attributes.GUID || node.attributes.Id || vNo
    });
  }

  return vouchers;
}

/**
 * Serializes Invoix Ledgers into legacy XML collection.
 */
function exportLedgersToXml(ledgers) {
  const rows = ledgers.map(l =>
    `        <LEDGER Name="${escapeXml(l.name)}" Parent="${escapeXml(l.group_name || 'Sundry Debtors')}" Id="${l.id}" IsGroup="${l.is_group ? 'Yes' : 'No'}">\n` +
    `          <OPENINGBALANCE>${round2(l.opening_balance || 0)}</OPENINGBALANCE>\n` +
    `        </LEDGER>`
  ).join('\n');

  return buildLegacyResponseXml('LedgerList', `        <LEDGERLIST>\n${rows}\n        </LEDGERLIST>`);
}

/**
 * Serializes Invoix Products into legacy XML collection.
 */
function exportProductsToXml(products) {
  const rows = products.map(p =>
    `        <STOCKITEM Name="${escapeXml(p.name)}" Id="${p.id}">\n` +
    `          <HSNCODE>${escapeXml(p.hsn_code || '')}</HSNCODE>\n` +
    `          <BASEUNITS>${escapeXml(p.unit || 'NOS')}</BASEUNITS>\n` +
    `          <RATE>${round2(p.price || 0)}</RATE>\n` +
    `          <GSTRATE>${round2(p.gst_rate || 0)}</GSTRATE>\n` +
    `          <OPENINGBALANCE>${round2(p.stock_quantity || 0)}</OPENINGBALANCE>\n` +
    `        </STOCKITEM>`
  ).join('\n');

  return buildLegacyResponseXml('StockItemList', `        <STOCKITEMLIST>\n${rows}\n        </STOCKITEMLIST>`);
}

module.exports = {
  mapLegacyLedgers,
  mapLegacyStockItems,
  mapLegacyGodowns,
  mapLegacyVouchers,
  exportLedgersToXml,
  exportProductsToXml
};
