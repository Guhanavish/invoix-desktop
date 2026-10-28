'use strict';

/**
 * Anomaly & Risk Detection Engine (§Wave 5, Item 45).
 * Evaluates accounting books against declarative risk rules.
 */

const ANOMALY_RULES = Object.freeze([
  {
    id: 'A001',
    name: 'Round amount just under statutory threshold',
    severity: 'MEDIUM',
    category: 'TAX_EVASION_RISK',
    description: 'Transaction amount is structured just below the ₹2,00,000 Section 194 / TCS statutory threshold.',
    run: (db, companyId) => {
      // Look for entries between 190000 and 199999
      return db.prepare(`
        SELECT v.id, v.voucher_no as ref_no, v.voucher_date as date, ve.debit as amount, v.party_id
        FROM vouchers v
        JOIN voucher_entries ve ON ve.voucher_id = v.id
        WHERE v.company_id = ?
          AND ve.debit >= 190000 AND ve.debit < 200000
      `).all(companyId).map(row => ({
        ruleId: 'A001',
        severity: 'MEDIUM',
        title: 'Amount just under ₹2,00,000 threshold',
        voucherId: row.id,
        refNo: row.ref_no,
        date: row.date,
        amount: row.amount,
        partyId: row.party_id,
        detail: `Voucher #${row.ref_no} amount ₹${Number(row.amount).toFixed(2)} is positioned within 5% of statutory ₹2,00,000 reporting threshold.`
      }));
    }
  },
  {
    id: 'A002',
    name: 'Cash payment after established bank transfer history',
    severity: 'HIGH',
    category: 'COMPLIANCE_RISK',
    description: 'Customer or vendor with regular bank settlements suddenly transacted in physical cash.',
    run: (db, companyId) => {
      return db.prepare(`
        SELECT v.id, v.voucher_no as ref_no, v.voucher_date as date, ve.debit as amount, v.party_id, c.name as party_name
        FROM vouchers v
        JOIN voucher_entries ve ON ve.voucher_id = v.id
        JOIN customers c ON c.id = v.party_id
        JOIN ledgers l ON l.id = ve.ledger_id
        WHERE v.company_id = ?
          AND ve.debit > 10000
          AND (l.name LIKE '%Cash%' OR l.name LIKE '%Petty%')
          AND EXISTS (
            SELECT 1 FROM vouchers v_prev
            JOIN voucher_entries ve_prev ON ve_prev.voucher_id = v_prev.id
            JOIN ledgers l_prev ON l_prev.id = ve_prev.ledger_id
            WHERE v_prev.party_id = v.party_id
              AND v_prev.id != v.id
              AND (l_prev.name LIKE '%Bank%' OR l_prev.name LIKE '%HDFC%' OR l_prev.name LIKE '%ICICI%')
          )
      `).all(companyId).map(row => ({
        ruleId: 'A002',
        severity: 'HIGH',
        title: 'Unusual cash transaction for banked party',
        voucherId: row.id,
        refNo: row.ref_no,
        date: row.date,
        amount: row.amount,
        partyId: row.party_id,
        detail: `Party '${row.party_name}' with regular electronic banking history transacted ₹${Number(row.amount).toFixed(2)} in physical cash.`
      }));
    }
  },
  {
    id: 'A003',
    name: 'Duplicate invoice number sequence',
    severity: 'HIGH',
    category: 'INTEGRITY_RISK',
    description: 'Multiple sales invoices share the identical invoice numbering string.',
    run: (db, companyId) => {
      return db.prepare(`
        SELECT invoice_no as ref_no, COUNT(*) as cnt, MIN(id) as first_id, MAX(id) as dup_id
        FROM invoices
        WHERE company_id = ?
        GROUP BY invoice_no
        HAVING COUNT(*) > 1
      `).all(companyId).map(row => ({
        ruleId: 'A003',
        severity: 'HIGH',
        title: 'Duplicate invoice number detected',
        voucherId: row.dup_id,
        refNo: row.ref_no,
        detail: `Invoice number '${row.ref_no}' appears ${row.cnt} times in company records (IDs: #${row.first_id}, #${row.dup_id}).`
      }));
    }
  },
  {
    id: 'A004',
    name: 'High-value transaction without PAN on record',
    severity: 'HIGH',
    category: 'STATUTORY_RISK',
    description: 'Transaction exceeds ₹2,00,000 without mandatory PAN under Rule 114B.',
    run: (db, companyId) => {
      return db.prepare(`
        SELECT v.id, v.voucher_no as ref_no, v.voucher_date as date, ve.debit as amount, v.party_id, c.name as party_name
        FROM vouchers v
        JOIN voucher_entries ve ON ve.voucher_id = v.id
        JOIN customers c ON c.id = v.party_id
        WHERE v.company_id = ?
          AND ve.debit >= 200000
          AND (c.gstin IS NULL OR c.gstin = '' OR LENGTH(c.gstin) < 15)
      `).all(companyId).map(row => ({
        ruleId: 'A004',
        severity: 'HIGH',
        title: 'High-value transaction missing PAN',
        voucherId: row.id,
        refNo: row.ref_no,
        date: row.date,
        amount: row.amount,
        partyId: row.party_id,
        detail: `High-value voucher #${row.ref_no} of ₹${Number(row.amount).toFixed(2)} involves party '${row.party_name}' with no valid PAN/GSTIN on file.`
      }));
    }
  },
  {
    id: 'A005',
    name: 'Weekend voucher posting',
    severity: 'LOW',
    category: 'OPERATIONAL_RISK',
    description: 'Vouchers dated or posted on non-working weekend days (Sunday/Saturday).',
    run: (db, companyId) => {
      return db.prepare(`
        SELECT id, voucher_no as ref_no, voucher_date as date
        FROM vouchers
        WHERE company_id = ?
          AND strftime('%w', voucher_date) IN ('0', '6')
        LIMIT 25
      `).all(companyId).map(row => ({
        ruleId: 'A005',
        severity: 'LOW',
        title: 'Weekend voucher posting',
        voucherId: row.id,
        refNo: row.ref_no,
        date: row.date,
        detail: `Voucher #${row.ref_no} was dated on a weekend (${row.date}).`
      }));
    }
  },
  {
    id: 'A006',
    name: 'Large opening balance on ledger',
    severity: 'MEDIUM',
    category: 'AUDIT_RISK',
    description: 'Ledger account carries an unusually large opening balance (> ₹10,00,000).',
    run: (db, companyId) => {
      return db.prepare(`
        SELECT id, name as ref_no, opening_balance as amount
        FROM ledgers
        WHERE company_id = ?
          AND ABS(opening_balance) >= 1000000
      `).all(companyId).map(row => ({
        ruleId: 'A006',
        severity: 'MEDIUM',
        title: 'Large ledger opening balance',
        entityId: row.id,
        refNo: row.ref_no,
        amount: row.amount,
        detail: `Ledger '${row.ref_no}' has an opening balance of ₹${Number(row.amount).toFixed(2)}, requiring initial auditor verification.`
      }));
    }
  }
]);

/**
 * Runs all anomaly detection rules against the company's ledger database.
 *
 * @param {Object} db - SQLite database
 * @param {number} [companyId=1]
 * @returns {Array<Object>} List of anomaly findings
 */
function scanAnomalies(db, companyId = 1) {
  const findings = [];

  for (const rule of ANOMALY_RULES) {
    try {
      const results = rule.run(db, companyId);
      if (Array.isArray(results)) {
        findings.push(...results);
      }
    } catch (err) {
      console.warn(`[anomalies] Rule ${rule.id} evaluation skipped: ${err.message}`);
    }
  }

  return findings;
}

module.exports = {
  ANOMALY_RULES,
  scanAnomalies
};
