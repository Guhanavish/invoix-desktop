'use strict';

const { round2 } = require('../util/money');

/**
 * Calculates days between two date strings (YYYY-MM-DD).
 */
function getDaysDiff(d1Str, d2Str) {
  const d1 = new Date(d1Str);
  const d2 = new Date(d2Str);
  if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return 999;
  return Math.abs(Math.round((d1.getTime() - d2.getTime()) / (1000 * 60 * 60 * 24)));
}

/**
 * Normalizes text for matching (e.g. party name or ref number).
 */
function normalizeRef(str) {
  if (!str) return '';
  return String(str).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Reconciles bank statement lines against bank voucher entries.
 * @param {Array} statementLines - array of bank_statement_lines
 * @param {Array} bookEntries - array of voucher_entries for the bank ledger
 * @param {Object} options - { scoringRules, dateWindowDays: 7 }
 * @returns {Object} Reconciliation results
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
    // A bank deposit (Statement Credit) is a Debit to Bank Ledger in books (Dr Bank).
    // A bank withdrawal (Statement Debit) is a Credit to Bank Ledger in books (Cr Bank).
    const requiredBookDebit = isStatementCredit;

    // Filter candidate book entries
    const candidates = [];

    for (const b of availableEntries) {
      if (b.matched) continue;
      if (b.isDebit !== requiredBookDebit) continue;

      let score = 0;

      // 1. Amount match (+50)
      if (Math.abs(b.entryAmount - stAmount) < 0.01) {
        score += 50;
      } else if (Math.abs(b.entryAmount - stAmount) <= 1.0) {
        score += 30; // within ₹1 tolerance
      } else {
        // Different amount -> unlikely match
        continue;
      }

      // 2. Date match
      const daysDiff = getDaysDiff(stLine.statementDate, b.entry_date);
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

      // 4. Party name match (+15)
      const partyName = String(b.party_name || '').toUpperCase();
      if (partyName && stDesc.includes(partyName)) {
        score += 15;
      }

      candidates.push({ entry: b, score });
    }

    // Sort descending by score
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
      if (best.score >= 75) {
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

  // Summary balances
  const totalMatchedDebit = round2(matchedLines.reduce((acc, m) => acc + (m.line.debit || 0), 0));
  const totalMatchedCredit = round2(matchedLines.reduce((acc, m) => acc + (m.line.credit || 0), 0));

  return {
    summary: {
      total_statement_lines: statementLines.length,
      matched_count: matchedLines.length,
      suggested_count: suggestedLines.length,
      ambiguous_count: ambiguousLines.length,
      unmatched_count: unmatchedLines.length,
      total_matched_debit: totalMatchedDebit,
      total_matched_credit: totalMatchedCredit
    },
    results: [
      ...matchedLines,
      ...suggestedLines,
      ...ambiguousLines,
      ...unmatchedLines
    ]
  };
}

module.exports = {
  reconcileBankStatements,
  normalizeRef
};
