'use strict';

const { detectAndParkConflict, listConflicts, resolveConflict } = require('./conflicts');

/**
 * Sync Operation Log Manager.
 * Implements incremental replication replacing whole-database uploads (§Wave 5, Item 50).
 */

/**
 * Records an operation in op_log inside the current transaction.
 *
 * @param {Object} db - SQLite database
 * @param {number} companyId
 * @param {string} entity
 * @param {number} entityId
 * @param {string} op - 'INSERT' | 'UPDATE' | 'DELETE'
 * @param {Object|string} [payload={}]
 * @param {string} [ruleDigest='']
 * @param {number|null} [baseSeq=null] - Upstream base sequence when the edit started
 * @param {string} [deviceId=''] - Unique originating device ID
 * @returns {number} Sequence number
 */
function recordOp(db, companyId, entity, entityId, op, payload = {}, ruleDigest = '', baseSeq = null, deviceId = '') {
  const payloadJson = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const stmt = db.prepare(`
    INSERT INTO op_log (company_id, entity, entity_id, op, payload_json, rule_digest, base_seq, device_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(companyId, entity, entityId, op, payloadJson, ruleDigest, baseSeq, deviceId || '');

  // Return the newly generated sequence number
  const row = db.prepare('SELECT last_insert_rowid() AS seq').get();
  return row ? row.seq : 0;
}

/**
 * Fetches delta operations since a given sequence number.
 */
function getDelta(db, companyId, sinceSeq = 0, limit = 500) {
  const rows = db.prepare(`
    SELECT seq, company_id, entity, entity_id, op, payload_json, rule_digest, ts, base_seq, device_id
    FROM op_log
    WHERE company_id = ? AND seq > ?
    ORDER BY seq ASC
    LIMIT ?
  `).all(companyId, sinceSeq, limit);

  const maxSeqRow = db.prepare(`
    SELECT MAX(seq) as max_seq FROM op_log WHERE company_id = ?
  `).get(companyId);

  return {
    ops: rows.map(r => ({
      ...r,
      payload: JSON.parse(r.payload_json || '{}')
    })),
    max_seq: maxSeqRow && maxSeqRow.max_seq ? maxSeqRow.max_seq : sinceSeq,
    count: rows.length
  };
}

/**
 * Applies delta operations idempotently to the target database.
 * If an operation conflicts with local un-synced edits, it is safely parked in `conflicts`.
 */
function applyDelta(db, companyId, ops = [], currentRuleDigest = '') {
  let appliedCount = 0;
  let parkedCount = 0;
  let lastAppliedSeq = 0;

  for (const item of ops) {
    if (item.rule_digest && currentRuleDigest && item.rule_digest !== currentRuleDigest) {
      throw new Error(`Incompatible rule set: operation rule digest ${item.rule_digest} does not match current ${currentRuleDigest}`);
    }

    // Conflict detection guard (§Wave 5, Item 50)
    const conflictCheck = detectAndParkConflict(db, companyId, item);
    if (conflictCheck.hasConflict) {
      parkedCount++;
      continue; // Parked in `conflicts` table; do not apply directly
    }

    const { entity, entity_id, op, payload } = item;
    const p = typeof payload === 'string' ? JSON.parse(payload) : (payload || {});

    // Idempotent dispatch per entity
    if (entity === 'customer') {
      if (op === 'INSERT' || op === 'UPDATE') {
        const existing = db.prepare('SELECT id FROM customers WHERE id = ?').get(entity_id);
        if (existing) {
          db.prepare(`
            UPDATE customers SET
              name = ?, gstin = ?, address = ?, city = ?, state = ?,
              state_code = ?, pincode = ?, phone = ?, email = ?
            WHERE id = ?
          `).run(
            p.name || '', p.gstin || '', p.address || '', p.city || '', p.state || '',
            p.state_code || 0, p.pincode || '', p.phone || '', p.email || '', entity_id
          );
        } else {
          db.prepare(`
            INSERT INTO customers (id, name, gstin, address, city, state, state_code, pincode, phone, email)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            entity_id, p.name || '', p.gstin || '', p.address || '', p.city || '', p.state || '',
            p.state_code || 0, p.pincode || '', p.phone || '', p.email || ''
          );
        }
      } else if (op === 'DELETE') {
        db.prepare('DELETE FROM customers WHERE id = ?').run(entity_id);
      }
    } else if (entity === 'product') {
      if (op === 'INSERT' || op === 'UPDATE') {
        const existing = db.prepare('SELECT id FROM products WHERE id = ?').get(entity_id);
        if (existing) {
          db.prepare(`
            UPDATE products SET
              name = ?, description = ?, hsn_code = ?, unit = ?,
              price = ?, gst_rate = ?, cess = ?, is_service = ?, stock_quantity = ?
            WHERE id = ?
          `).run(
            p.name || '', p.description || '', p.hsn_code || '', p.unit || 'NOS',
            p.price || 0, p.gst_rate || 0, p.cess || 0, p.is_service || 0, p.stock_quantity || 0, entity_id
          );
        } else {
          db.prepare(`
            INSERT INTO products (id, name, description, hsn_code, unit, price, gst_rate, cess, is_service, stock_quantity)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            entity_id, p.name || '', p.description || '', p.hsn_code || '', p.unit || 'NOS',
            p.price || 0, p.gst_rate || 0, p.cess || 0, p.is_service || 0, p.stock_quantity || 0
          );
        }
      } else if (op === 'DELETE') {
        db.prepare('DELETE FROM products WHERE id = ?').run(entity_id);
      }
    } else if (entity === 'ledger') {
      if (op === 'INSERT' || op === 'UPDATE') {
        const existing = db.prepare('SELECT id FROM ledgers WHERE id = ?').get(entity_id);
        if (existing) {
          db.prepare(`
            UPDATE ledgers SET name = ?, parent_group_id = ?, opening_balance = ?
            WHERE id = ?
          `).run(p.name || '', p.parent_group_id || p.group_id || 1, p.opening_balance || 0, entity_id);
        } else {
          db.prepare(`
            INSERT INTO ledgers (id, company_id, name, parent_group_id, opening_balance, is_active)
            VALUES (?, ?, ?, ?, ?, 1)
          `).run(entity_id, companyId, p.name || '', p.parent_group_id || p.group_id || 1, p.opening_balance || 0);
        }
      } else if (op === 'DELETE') {
        db.prepare('DELETE FROM ledgers WHERE id = ? AND is_system = 0').run(entity_id);
      }
    }

    appliedCount++;
    lastAppliedSeq = item.seq;
  }

  // Update sync state
  db.prepare(`
    INSERT INTO sync_state (company_id, last_pulled_seq, last_pulled_at, rule_digest)
    VALUES (?, ?, datetime('now','localtime'), ?)
    ON CONFLICT(company_id) DO UPDATE SET
      last_pulled_seq = excluded.last_pulled_seq,
      last_pulled_at = excluded.last_pulled_at,
      rule_digest = excluded.rule_digest
  `).run(companyId, lastAppliedSeq, currentRuleDigest);

  return {
    appliedCount,
    parkedCount,
    lastAppliedSeq
  };
}

module.exports = {
  recordOp,
  getDelta,
  applyDelta,
  detectAndParkConflict,
  listConflicts,
  resolveConflict
};
