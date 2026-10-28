'use strict';

/**
 * Standard Role Definitions (§Wave 4, Item 36)
 */
const ROLES = Object.freeze({
  OWNER: 'Owner',
  ACCOUNTANT: 'Accountant',
  SALES: 'Sales',
  VIEWER: 'Viewer',
  AUDITOR: 'Auditor'
});

/**
 * Canonical Role-to-Permissions Matrix.
 * Enforced uniformly across Desktop IPC handlers and Web REST endpoints.
 */
const DEFAULT_PERMISSIONS = Object.freeze({
  [ROLES.OWNER]: ['*'],
  [ROLES.ACCOUNTANT]: [
    'vouchers.read',
    'vouchers.write',
    'reports.read',
    'masters.read',
    'masters.write',
    'settlements.write',
    'invoices.read',
    'invoices.write',
    'customers.read',
    'customers.write',
    'products.read',
    'products.write',
    'inventory.read',
    'inventory.write'
  ],
  [ROLES.SALES]: [
    'invoices.read',
    'invoices.write',
    'customers.read',
    'customers.write',
    'products.read',
    'vouchers.read'
  ],
  [ROLES.VIEWER]: [
    'vouchers.read',
    'invoices.read',
    'reports.read',
    'masters.read',
    'customers.read',
    'products.read',
    'inventory.read'
  ],
  [ROLES.AUDITOR]: [
    'reports.read',
    'audit.read',
    'vouchers.read',
    'masters.read',
    'invoices.read'
  ]
});

/**
 * Checks whether a role possesses a given permission.
 * Supports wildcards:
 *   - '*' grants everything
 *   - '*.read' grants any read permission (e.g. 'vouchers.read')
 *
 * @param {string} role - Role name (Owner, Accountant, Sales, Viewer, Auditor)
 * @param {string} permission - Required permission string (e.g. 'vouchers.write')
 * @param {string[]} [customPermissions] - Optional explicit permissions array from database
 * @returns {boolean}
 */
function hasPermission(role, permission, customPermissions = null) {
  if (!role || !permission) return false;

  const normalizedRole = String(role).trim();
  if (normalizedRole === ROLES.OWNER) return true;

  const perms = Array.isArray(customPermissions) && customPermissions.length > 0
    ? customPermissions
    : (DEFAULT_PERMISSIONS[normalizedRole] || []);

  if (perms.includes('*')) return true;
  if (perms.includes(permission)) return true;

  // Wildcard pattern matching (e.g. *.read or vouchers.*)
  const [resource, action] = permission.split('.');
  if (action && perms.includes(`*.${action}`)) return true;
  if (resource && perms.includes(`${resource}.*`)) return true;

  return false;
}

/**
 * Asserts that a role possesses the required permission. Throws an error on violation.
 *
 * @param {string} role
 * @param {string} permission
 * @param {string[]} [customPermissions]
 */
function assertPermission(role, permission, customPermissions = null) {
  if (!hasPermission(role, permission, customPermissions)) {
    const err = new Error(`E_FORBIDDEN: Role '${role}' lacks required permission '${permission}'`);
    err.code = 'E_FORBIDDEN';
    err.statusCode = 403;
    throw err;
  }
}

/**
 * Retrieves permissions for a role from the database `role_permissions` table,
 * falling back to the canonical matrix if none are configured.
 *
 * @param {Object} db
 * @param {string} role
 * @returns {string[]}
 */
function getRolePermissions(db, role) {
  if (!db || !role) return DEFAULT_PERMISSIONS[role] || [];

  try {
    const rows = db.prepare(`SELECT permission FROM role_permissions WHERE role = ?`).all(role);
    if (rows && rows.length > 0) {
      return rows.map(r => r.permission);
    }
  } catch {
    // If table not yet present, fall back to matrix
  }

  return DEFAULT_PERMISSIONS[role] || [];
}

module.exports = {
  ROLES,
  DEFAULT_PERMISSIONS,
  hasPermission,
  assertPermission,
  getRolePermissions
};
