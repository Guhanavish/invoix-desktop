'use strict';

const clock = require('../util/clock');
const { round2 } = require('../util/money');

/**
 * Calculates days between two date strings (YYYY-MM-DD).
 * Uses Date.UTC with parsed integers to avoid wall clock or timezone dependency.
 */
function getDaysDiff(d1Str, d2Str) {
  if (!d1Str || !d2Str) return 999;
  const p1 = String(d1Str).slice(0, 10).split('-');
  const p2 = String(d2Str).slice(0, 10).split('-');
  if (p1.length !== 3 || p2.length !== 3) return 999;
  const t1 = Date.UTC(parseInt(p1[0], 10), parseInt(p1[1], 10) - 1, parseInt(p1[2], 10));
  const t2 = Date.UTC(parseInt(p2[0], 10), parseInt(p2[1], 10) - 1, parseInt(p2[2], 10));
  return Math.abs(Math.round((t1 - t2) / (1000 * 60 * 60 * 24)));
}

/**
 * Normalizes text for matching (e.g. party name or ref number).
 */
function normalizeRef(str) {
  if (!str) return '';
  return String(str).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Lists bank accounts, auto-seeding from BANK ledgers if table is empty.
 */
function listBankAccounts(db, companyId) {
  let rows = db.prepare(`
    SELECT b.*, l.name AS ledger_name
    FROM bank_accounts b
    JOIN ledgers l ON b.ledger_id = l.id
    WHERE b.company_id = ?
    ORDER BY b.id ASC
  `).all(companyId);

  if (rows.length === 0) {
    // Auto-seed from existing ledgers of kind BANK
    const bankLedgers = db.prepare(`
      SELECT id, name FROM ledgers
      WHERE company_id = ? AND (kind = 'BANK' OR name LIKE '%Bank%')
    `).all(companyId);

    const stmt = db.prepare(`
      INSERT INTO bank_accounts (company_id, ledger_id, name, bank_name, account_no, ifsc, opening_balance, opening_date)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    `);

    for (const bl of bankLedgers) {
      stmt.run(companyId, bl.id, bl.name, bl.name, 'AC-' + bl.id, 'INVOIX001', clock.today());
    }

    rows = db.prepare(`
      SELECT b.*, l.name AS ledger_name
      FROM bank_accounts b
      JOIN ledgers l ON b.ledger_id = l.id
      WHERE b.company_id = ?
      ORDER BY b.id ASC
    `).all(companyId);
  }

  return rows;
}

/**
 * Creates a new bank account record linked to a ledger.
 */
function createBankAccount(db, companyId, {
  ledgerId,
  name,
  bankName = '',
  accountNo = '',
  ifsc = '',
  swiftCode = '',
  openingBalance = 0,
  openingDate = ''
} = {}) {
  if (!ledgerId || !name) {
    throw new Error('ledgerId and name are required for a bank account');
  }

  db.prepare(`
    INSERT INTO bank_accounts (
      company_id, ledger_id, name, bank_name, account_no, ifsc, swift_code, opening_balance, opening_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    companyId,
    ledgerId,
    name,
    bankName || name,
    accountNo,
    ifsc,
    swiftCode,
    round2(openingBalance),
    openingDate || clock.today()
  );

  const id = db.prepare('SELECT last_insert_rowid() AS id').get()?.id || 0;
  return { id, ok: true };
}

/**
 * Imports statement lines into bank_statement_lines.
 */
function importBankStatement(db, companyId, bankAccountId, lines = []) {
  if (!Array.isArray(lines) || lines.length === 0) {
    return { ok: true, imported: 0 };
  }

  const stmt = db.prepare(`
    INSERT INTO bank_statement_lines (
      company_id, bank_account_id, statement_date, value_date, description, reference, debit, credit, balance, matched, matched_settlement_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)
  `);

  let count = 0;
  for (const line of lines) {
    stmt.run(
      companyId,
      bankAccountId,
      line.statement_date || line.date || clock.today(),
      line.value_date || line.statement_date || line.date || clock.today(),
      line.description || line.narration || '',
      line.reference || line.ref || '',
      round2(line.debit || 0),
      round2(line.credit || 0),
      round2(line.balance || 0)
    );
    count++;
  }

  return { ok: true, imported: count };
}

/**
 * Pure matching algorithm for statement lines vs book entries.
 */
function reconcileBankStatements(statementLines = [], bookEntries = [], options = {}) {
  const availableEntries = bookEntries.map(e => ({
    ...e,
    matched: false,
    entryAmount: round2(e.debit > 0 ? e.debit : e.credit),
    isDebit: Number(e.debit || 0) > 0
  }));

  const matchedLines = [];
  const suggestedLines = [];
  const ambiguousLines = [];
  const unmatchedLines = [];

  for (const stLine of statementLines) {
    const isStatementCredit = Number(stLine.credit || 0) > 0;
    const stAmount = round2(isStatementCredit ? stLine.credit : stLine.debit);
    const stRef = normalizeRef(stLine.reference);
    const stDesc = String(stLine.description || '').toUpperCase();

    // In double-entry banking:
    // Statement Credit = Deposit in bank -> Dr Bank in books.
    // Statement Debit = Withdrawal from bank -> Cr Bank in books.
    const requiredBookDebit = isStatementCredit;

    const candidates = [];

    for (const b of availableEntries) {
      if (b.matched) continue;
      if (b.isDebit !== requiredBookDebit) continue;

      let score = 0;

      // 1. Amount match (+50)
      if (Math.abs(b.entryAmount - stAmount) < 0.01) {
        score += 50;
      } else if (Math.abs(b.entryAmount - stAmount) <= 1.0) {
        score += 30;
      } else {
        continue;
      }

      // 2. Date match
      const daysDiff = getDaysDiff(stLine.statement_date || stLine.statementDate, b.entry_date);
      if (daysDiff === 0) {
        score += 25;
      } else if (daysDiff <= 2) {
        score += 20;
      } else if (daysDiff <= 5) {
        score += 10;
      } else if (daysDiff <= 10) {
        score += 5;
      }

      // 3. Reference match (+20)
      const bRef = normalizeRef(b.reference_no || b.narration);
      if (stRef && bRef && (stRef.includes(bRef) || bRef.includes(stRef))) {
        score += 20;
      }

      // 4. Party match (+15)
      const partyName = String(b.party_name || '').toUpperCase();
      if (partyName && stDesc.includes(partyName)) {
        score += 15;
      }

      candidates.push({ entry: b, score });
    }

    candidates.sort((a, b) => b.score - a.score);

    if (candidates.length === 0 || candidates[0].score < 50) {
      unmatchedLines.push({
        line: stLine,
        status: 'UNMATCHED',
        match_score: candidates.length > 0 ? candidates[0].score : 0,
        matched_voucher_id: 0
      });
    } else if (candidates.length > 1 && Math.abs(candidates[0].score - candidates[1].score) < 5) {
      ambiguousLines.push({
        line: stLine,
        status: 'AMBIGUOUS',
        match_score: candidates[0].score,
        matched_voucher_id: candidates[0].entry.voucher_id || 0,
        candidate_voucher_ids: [candidates[0].entry.voucher_id, candidates[1].entry.voucher_id]
      });
    } else {
      const best = candidates[0];
      best.entry.matched = true;
      if (best.score >= 70) {
        matchedLines.push({
          line: stLine,
          status: 'MATCHED',
          match_score: best.score,
          matched_voucher_id: best.entry.voucher_id || 0,
          entry: best.entry
        });
      } else {
        suggestedLines.push({
          line: stLine,
          status: 'SUGGESTED',
          match_score: best.score,
          matched_voucher_id: best.entry.voucher_id || 0,
          entry: best.entry
        });
      }
    }
  }

  return {
    summary: {
      total_statement_lines: statementLines.length,
      matched_count: matchedLines.length,
      suggested_count: suggestedLines.length,
      ambiguous_count: ambiguousLines.length,
      unmatched_count: unmatchedLines.length
    },
    matched: matchedLines,
    suggested: suggestedLines,
    ambiguous: ambiguousLines,
    unmatched: unmatchedLines
  };
}

/**
 * Assistant function: reconciles bank statement against settlements & voucher entries.
 *
 * 1. Reads bank account and its ledger
 * 2. Fetches statement lines and matching candidates
 * 3. Auto-matches exact entries within ±3 days
 * 4. Writes results to bank_reconciliations and sets settlements.reconciled = 1
 */
function reconcileBank(db, companyId, { bankAccountId, from = '', to = '' } = {}) {
  const bankAccount = db.prepare(`
    SELECT * FROM bank_accounts WHERE id = ? AND company_id = ?
  `).get(bankAccountId, companyId);

  if (!bankAccount) {
    throw new Error(`Bank account #${bankAccountId} not found for company ${companyId}`);
  }

  const ledgerId = bankAccount.ledger_id;

  // 1. Fetch statement lines
  let stSql = 'SELECT * FROM bank_statement_lines WHERE company_id = ? AND bank_account_id = ?';
  const stParams = [companyId, bankAccountId];
  if (from) {
    stSql += ' AND statement_date >= ?';
    stParams.push(from);
  }
  if (to) {
    stSql += ' AND statement_date <= ?';
    stParams.push(to);
  }
  stSql += ' ORDER BY statement_date ASC, id ASC';
  const statementLines = db.prepare(stSql).all(...stParams);

  // 2. Fetch book entries (from settlements and bank voucher entries)
  const settlements = db.prepare(`
    SELECT
      s.id AS settlement_id,
      s.voucher_id,
      s.party_id,
      s.amount,
      s.mode,
      s.cheque_no,
      s.cheque_date AS entry_date,
      s.reconciled,
      c.name AS party_name,
      'RECEIPT' AS direction
    FROM settlements s
    LEFT JOIN customers c ON s.party_id = c.id
    WHERE s.company_id = ? AND s.reconciled = 0
  `).all(companyId);

  const voucherEntries = db.prepare(`
    SELECT
      ve.id,
      ve.voucher_id,
      ve.ledger_id,
      ve.party_id,
      ve.entry_date,
      ve.narration,
      ve.debit,
      ve.credit,
      v.reference_no,
      c.name AS party_name
    FROM voucher_entries ve
    LEFT JOIN vouchers v ON ve.voucher_id = v.id
    LEFT JOIN customers c ON ve.party_id = c.id
    WHERE ve.company_id = ? AND ve.ledger_id = ?
    ORDER BY ve.entry_date ASC
  `).all(companyId, ledgerId);

  // Auto-match statement lines against settlements
  let matchedCount = 0;
  const updateStmt = db.prepare(`
    UPDATE bank_statement_lines
    SET matched = 1, matched_settlement_id = ?
    WHERE id = ?
  `);
  const updateSettlement = db.prepare(`
    UPDATE settlements
    SET reconciled = 1
    WHERE id = ?
  `);

  for (const st of statementLines) {
    if (st.matched === 1) continue;
    const stAmount = round2(st.credit > 0 ? st.credit : st.debit);

    // Look for settlement candidate with exact amount and date within 3 days
    const candidate = settlements.find(s => {
      if (s.reconciled === 1) return false;
      const amtMatch = Math.abs(round2(s.amount) - stAmount) < 0.01;
      const dateDiff = getDaysDiff(st.statement_date, s.entry_date || clock.today());
      return amtMatch && dateDiff <= 3;
    });

    if (candidate) {
      candidate.reconciled = 1;
      updateStmt.run(candidate.settlement_id, st.id);
      updateSettlement.run(candidate.settlement_id);
      st.matched = 1;
      st.matched_settlement_id = candidate.settlement_id;
      matchedCount++;
    }
  }

  // 3. Compute balances
  let statementTotalCr = 0;
  let statementTotalDr = 0;
  for (const st of statementLines) {
    statementTotalCr = round2(statementTotalCr + (st.credit || 0));
    statementTotalDr = round2(statementTotalDr + (st.debit || 0));
  }
  const statementBalance = round2(
    (bankAccount.opening_balance || 0) + statementTotalCr - statementTotalDr
  );

  let bookTotalDr = 0;
  let bookTotalCr = 0;
  for (const ve of voucherEntries) {
    bookTotalDr = round2(bookTotalDr + (ve.debit || 0));
    bookTotalCr = round2(bookTotalCr + (ve.credit || 0));
  }
  const bookBalance = round2(
    (bankAccount.opening_balance || 0) + bookTotalDr - bookTotalCr
  );

  const difference = round2(statementBalance - bookBalance);
  const status = Math.abs(difference) < 0.01 ? 'RECONCILED' : 'OPEN';

  // 4. Save to bank_reconciliations
  const periodStart = from || (statementLines[0]?.statement_date || clock.today());
  const periodEnd = to || (statementLines[statementLines.length - 1]?.statement_date || clock.today());

  db.prepare(`
    INSERT INTO bank_reconciliations (
      company_id, bank_account_id, period_start, period_end,
      statement_balance, book_balance, reconciled_balance, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    companyId,
    bankAccountId,
    periodStart,
    periodEnd,
    statementBalance,
    bookBalance,
    bookBalance,
    status
  );

  const reconId = db.prepare('SELECT last_insert_rowid() AS id').get()?.id || 0;

  const unmatchedLines = statementLines.filter(s => s.matched !== 1);

  return {
    reconciliation_id: reconId,
    bank_account_id: bankAccountId,
    period_start: periodStart,
    period_end: periodEnd,
    statement_balance: statementBalance,
    book_balance: bookBalance,
    reconciled_balance: bookBalance,
    difference,
    status,
    matched_count: matchedCount,
    unmatched_statement_lines: unmatchedLines
  };
}

module.exports = {
  getDaysDiff,
  normalizeRef,
  listBankAccounts,
  createBankAccount,
  importBankStatement,
  reconcileBankStatements,
  reconcileBank
};
