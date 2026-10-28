'use strict';

/**
 * Sync Conflict Resolution Manager (§Wave 5, Item 50).
 * Prevents last-writer-wins data loss when concurrent edits occur across desktop and web.
 */

/**
 * Checks if an incoming op conflicts with local mutations committed since incomingOp.base_seq.
 * If conflict detected, parks it in `conflicts` table for human review.
 *
 * @param {Object} db - SQLite database
 * @param {number} companyId
 * @param {Object} incomingOp
 * @returns {Object} { hasConflict: boolean, conflictId?: number }
 */
function detectAndParkConflict(db, companyId, incomingOp) {
  const { entity, entity_id, base_seq = 0, device_id = '', seq = 0, payload } = incomingOp;

  if (!base_seq) {
    // If no base_seq is specified, no historical conflict check possible
    return { hasConflict: false };
  }

  // Check if there are local ops for this entity with seq > base_seq from a different device
  const conflictingLocalOp = db.prepare(`
    SELECT seq, payload_json, device_id
    FROM op_log
    WHERE company_id = ?
      AND entity = ?
      AND entity_id = ?
      AND seq > ?
      AND (device_id IS NULL OR device_id != ?)
    ORDER BY seq DESC
    LIMIT 1
  `).get(companyId, entity, entity_id, base_seq, device_id);

  if (conflictingLocalOp) {
    // Concurrent edit detected: park incoming op in conflicts table
    const remoteJson = typeof payload === 'string' ? payload : JSON.stringify(payload || {});
    const localJson = conflictingLocalOp.payload_json || '{}';

    const res = db.prepare(`
      INSERT INTO conflicts (
        company_id, entity, entity_id, local_op_id, remote_op_id,
        local_json, remote_json, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', datetime('now','localtime'))
    `).run(
      companyId,
      entity,
      entity_id,
      conflictingLocalOp.seq,
      seq,
      localJson,
      remoteJson
    );

    return {
      hasConflict: true,
      conflictId: res.lastInsertRowid,
      localOpId: conflictingLocalOp.seq
    };
  }

  return { hasConflict: false };
}

/**
 * Lists conflicts requiring resolution.
 *
 * @param {Object} db
 * @param {number} [companyId=1]
 * @param {string} [status='PENDING']
 * @returns {Array<Object>}
 */
function listConflicts(db, companyId = 1, status = 'PENDING') {
  return db.prepare(`
    SELECT * FROM conflicts
    WHERE company_id = ? AND status = ?
    ORDER BY id DESC
  `).all(companyId, status).map(c => ({
    ...c,
    local: JSON.parse(c.local_json || '{}'),
    remote: JSON.parse(c.remote_json || '{}')
  }));
}

/**
 * Resolves a parked conflict by applying the preferred resolution strategy.
 *
 * @param {Object} db
 * @param {number} conflictId
 * @param {Object} params
 * @param {string} [params.resolution='REMOTE'] - 'LOCAL' | 'REMOTE' | 'MERGE'
 * @param {Object} [params.mergedData] - Merged payload if resolution is 'MERGE'
 * @returns {Object} Resolution result
 */
function resolveConflict(db, conflictId, { resolution = 'REMOTE', mergedData = null } = {}) {
  const conflict = db.prepare('SELECT * FROM conflicts WHERE id = ?').get(conflictId);
  if (!conflict) {
    throw new Error(`Conflict record #${conflictId} not found`);
  }

  let finalPayload = {};
  if (resolution === 'REMOTE') {
    finalPayload = JSON.parse(conflict.remote_json || '{}');
  } else if (resolution === 'LOCAL') {
    finalPayload = JSON.parse(conflict.local_json || '{}');
  } else if (resolution === 'MERGE') {
    finalPayload = mergedData || {};
  }

  // Mark conflict as resolved
  db.prepare(`
    UPDATE conflicts
    SET status = 'RESOLVED', resolved_at = datetime('now','localtime')
    WHERE id = ?
  `).run(conflictId);

  return {
    conflictId,
    status: 'RESOLVED',
    resolution,
    appliedPayload: finalPayload
  };
}

module.exports = {
  detectAndParkConflict,
  listConflicts,
  resolveConflict
};
