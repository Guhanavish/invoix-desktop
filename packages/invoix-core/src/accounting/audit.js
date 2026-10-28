'use strict';

const clock = require('../util/clock');

/**
 * Records an entry into the audit_log table.
 */
function recordAudit(db, {
  companyId = 1,
  userId = 'local',
  entity,
  entityId = 0,
  action,
  field = '',
  oldValue = '',
  newValue = '',
  reason = ''
} = {}) {
  if (!entity || !action) {
    throw new Error('entity and action are required for audit logging');
  }

  const oldStr = typeof oldValue === 'object' && oldValue !== null ? JSON.stringify(oldValue) : String(oldValue ?? '');
  const newStr = typeof newValue === 'object' && newValue !== null ? JSON.stringify(newValue) : String(newValue ?? '');

  const stmt = db.prepare(`
    INSERT INTO audit_log (
      company_id, user_id, entity, entity_id, action, field, old_value, new_value, reason, ts
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    companyId,
    String(userId || 'local'),
    entity,
    Number(entityId || 0),
    action.toUpperCase(),
    field,
    oldStr,
    newStr,
    reason,
    clock.now()
  );

  const id = db.prepare('SELECT last_insert_rowid() AS id').get()?.id || 0;
  return { id, ok: true };
}

/**
 * Queries the audit_log with optional filters and pagination.
 */
function queryAuditLog(db, companyId, {
  entity = '',
  action = '',
  userId = '',
  from = '',
  to = '',
  limit = 50,
  offset = 0
} = {}) {
  let where = 'WHERE company_id = ?';
  const params = [companyId];

  if (entity) {
    where += ' AND entity = ?';
    params.push(entity);
  }
  if (action) {
    where += ' AND action = ?';
    params.push(action.toUpperCase());
  }
  if (userId) {
    where += ' AND user_id = ?';
    params.push(userId);
  }
  if (from) {
    where += ' AND ts >= ?';
    params.push(from);
  }
  if (to) {
    where += ' AND ts <= ?';
    params.push(to);
  }

  const countRow = db.prepare(`SELECT COUNT(*) AS total FROM audit_log ${where}`).get(...params);
  const total = countRow ? countRow.total : 0;

  const rows = db.prepare(`
    SELECT * FROM audit_log
    ${where}
    ORDER BY id DESC
    LIMIT ? OFFSET ?
  `).all(...params, Number(limit || 50), Number(offset || 0));

  return {
    total,
    rows,
    limit,
    offset,
  };
}

module.exports = {
  recordAudit,
  queryAuditLog,
};
