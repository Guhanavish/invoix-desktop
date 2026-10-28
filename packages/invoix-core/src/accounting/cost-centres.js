'use strict';

const { round2 } = require('../util/money');

/**
 * Cost Centres and Capital Ledgers Management (§Wave 3, Item 34)
 */

/**
 * Lists all cost centres for a company.
 */
function listCostCentres(db, companyId = 1, { activeOnly = true } = {}) {
  let query = 'SELECT * FROM cost_centres WHERE company_id = ?';
  const params = [companyId];
  if (activeOnly) {
    query += ' AND is_active = 1';
  }
  query += ' ORDER BY code ASC, name ASC';
  return db.prepare(query).all(...params);
}

/**
 * Creates a new cost centre.
 */
function createCostCentre(db, {
  companyId = 1,
  name,
  code = '',
  parentId = 0,
  isActive = 1,
} = {}) {
  if (!name) throw new Error('Cost centre name is required');

  const res = db.prepare(`
    INSERT INTO cost_centres (company_id, name, code, parent_id, is_active)
    VALUES (?, ?, ?, ?, ?)
  `).run(companyId, name, code, parentId || 0, isActive ? 1 : 0);

  const id = res.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get()?.id;

  return {
    id,
    company_id: companyId,
    name,
    code,
    parent_id: parentId || 0,
    is_active: isActive ? 1 : 0,
  };
}

/**
 * Retrieves a cost centre by ID.
 */
function getCostCentre(db, id) {
  return db.prepare('SELECT * FROM cost_centres WHERE id = ?').get(id);
}

/**
 * Updates a cost centre.
 */
function updateCostCentre(db, id, { name, code, parentId, isActive } = {}) {
  const current = getCostCentre(db, id);
  if (!current) throw new Error(`Cost centre ${id} not found`);

  const updatedName = name !== undefined ? name : current.name;
  const updatedCode = code !== undefined ? code : current.code;
  const updatedParent = parentId !== undefined ? parentId : current.parent_id;
  const updatedActive = isActive !== undefined ? (isActive ? 1 : 0) : current.is_active;

  db.prepare(`
    UPDATE cost_centres
    SET name = ?, code = ?, parent_id = ?, is_active = ?
    WHERE id = ?
  `).run(updatedName, updatedCode, updatedParent, updatedActive, id);

  return getCostCentre(db, id);
}

/**
 * Lists capital ledgers linked to partners with their profit sharing and capital balances.
 */
function listCapitalLedgers(db, companyId = 1) {
  return db.prepare(`
    SELECT cl.id, cl.company_id, cl.ledger_id, cl.partner_name,
           cl.profit_sharing_ratio, cl.opening_capital, cl.current_capital,
           l.name as ledger_name, lg.name as group_name, lg.code as group_code
    FROM capital_ledgers cl
    JOIN ledgers l ON cl.ledger_id = l.id
    LEFT JOIN ledger_groups lg ON l.group_id = lg.id
    WHERE cl.company_id = ?
    ORDER BY cl.partner_name ASC
  `).all(companyId);
}

/**
 * Creates or links a capital ledger for a partner.
 */
function createCapitalLedger(db, {
  companyId = 1,
  ledgerId = null,
  partnerName,
  profitSharingRatio = 0,
  openingCapital = 0,
  currentCapital = null,
} = {}) {
  if (!partnerName) throw new Error('Partner name is required for capital ledger');

  let actualLedgerId = ledgerId;

  // If no ledgerId provided, find or create one in the Capital Account group
  if (!actualLedgerId) {
    const capGroup = db.prepare("SELECT id FROM ledger_groups WHERE code = 'CAP' AND company_id = ?").get(companyId)
      || db.prepare("SELECT id FROM ledger_groups WHERE name LIKE '%Capital%' AND company_id = ?").get(companyId);
    const groupId = capGroup ? capGroup.id : 1;

    const existingLedger = db.prepare('SELECT id FROM ledgers WHERE company_id = ? AND name = ?').get(companyId, `${partnerName} Capital A/c`);
    if (existingLedger) {
      actualLedgerId = existingLedger.id;
    } else {
      const lRes = db.prepare(`
        INSERT INTO ledgers (company_id, group_id, name, kind, opening_balance, is_system)
        VALUES (?, ?, ?, 'CREDIT', ?, 0)
      `).run(companyId, groupId, `${partnerName} Capital A/c`, openingCapital);
      actualLedgerId = lRes.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get()?.id;
    }
  }

  const curCap = currentCapital !== null ? currentCapital : openingCapital;

  const res = db.prepare(`
    INSERT INTO capital_ledgers (
      company_id, ledger_id, partner_name, profit_sharing_ratio, opening_capital, current_capital
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    companyId,
    actualLedgerId,
    partnerName,
    profitSharingRatio,
    openingCapital,
    curCap
  );

  const id = res.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get()?.id;

  return {
    id,
    company_id: companyId,
    ledger_id: actualLedgerId,
    partner_name: partnerName,
    profit_sharing_ratio: profitSharingRatio,
    opening_capital: openingCapital,
    current_capital: curCap,
  };
}

/**
 * Updates a capital ledger.
 */
function updateCapitalLedger(db, id, { partnerName, profitSharingRatio, openingCapital, currentCapital } = {}) {
  const current = db.prepare('SELECT * FROM capital_ledgers WHERE id = ?').get(id);
  if (!current) throw new Error(`Capital ledger ${id} not found`);

  const pName = partnerName !== undefined ? partnerName : current.partner_name;
  const ratio = profitSharingRatio !== undefined ? profitSharingRatio : current.profit_sharing_ratio;
  const opCap = openingCapital !== undefined ? openingCapital : current.opening_capital;
  const curCap = currentCapital !== undefined ? currentCapital : current.current_capital;

  db.prepare(`
    UPDATE capital_ledgers
    SET partner_name = ?, profit_sharing_ratio = ?, opening_capital = ?, current_capital = ?
    WHERE id = ?
  `).run(pName, ratio, opCap, curCap, id);

  return db.prepare('SELECT * FROM capital_ledgers WHERE id = ?').get(id);
}

/**
 * Generates a summary report of voucher transactions filtered by cost centre.
 */
function getCostCentreReport(db, {
  companyId = 1,
  costCentreId = null,
  from = '',
  to = '',
} = {}) {
  let ccWhere = 've.company_id = ?';
  const params = [companyId];

  if (costCentreId) {
    ccWhere += ' AND ve.cost_centre_id = ?';
    params.push(costCentreId);
  }
  if (from) {
    ccWhere += ' AND ve.entry_date >= ?';
    params.push(from);
  }
  if (to) {
    ccWhere += ' AND ve.entry_date <= ?';
    params.push(to);
  }

  const rows = db.prepare(`
    SELECT 
      ve.cost_centre_id,
      COALESCE(cc.name, 'Unallocated') as cost_centre_name,
      COALESCE(cc.code, '') as cost_centre_code,
      l.id as ledger_id,
      l.name as ledger_name,
      lg.name as group_name,
      COALESCE(SUM(ve.debit), 0) as total_debit,
      COALESCE(SUM(ve.credit), 0) as total_credit,
      COUNT(ve.id) as transaction_count
    FROM voucher_entries ve
    LEFT JOIN cost_centres cc ON ve.cost_centre_id = cc.id
    JOIN ledgers l ON ve.ledger_id = l.id
    LEFT JOIN ledger_groups lg ON l.group_id = lg.id
    WHERE ${ccWhere}
    GROUP BY ve.cost_centre_id, ve.ledger_id
    ORDER BY cc.name, l.name
  `).all(...params);

  let grandDebit = 0;
  let grandCredit = 0;
  const items = rows.map((r) => {
    const dr = round2(r.total_debit);
    const cr = round2(r.total_credit);
    grandDebit = round2(grandDebit + dr);
    grandCredit = round2(grandCredit + cr);

    return {
      cost_centre_id: r.cost_centre_id,
      cost_centre_name: r.cost_centre_name,
      cost_centre_code: r.cost_centre_code,
      ledger_id: r.ledger_id,
      ledger_name: r.ledger_name,
      group_name: r.group_name,
      debit: dr,
      credit: cr,
      net: round2(dr - cr),
      transaction_count: r.transaction_count,
    };
  });

  return {
    ok: true,
    data: {
      cost_centre_id: costCentreId,
      items,
      summary: {
        total_debit: grandDebit,
        total_credit: grandCredit,
        net_variance: round2(grandDebit - grandCredit),
      },
    },
  };
}

module.exports = {
  listCostCentres,
  createCostCentre,
  getCostCentre,
  updateCostCentre,
  listCapitalLedgers,
  createCapitalLedger,
  updateCapitalLedger,
  getCostCentreReport,
};
