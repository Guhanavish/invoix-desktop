'use strict';

/**
 * Invoix Core — Encrypted Drive Catalog & Multi-Device Revision Merge
 *
 * Pure CommonJS (with zero `require()` calls so Vite's ESM transform loads it
 * directly in the browser as well as Electron main/Node).
 *
 * Stores workspace metadata inside `invoix-catalog.invc` in the user's Drive
 * `Invoix Backups` folder with NO raw Google email or accounting PII in Drive
 * filenames or unencrypted `appProperties`.
 */

const CATALOG_VERSION = 2;
const CATALOG_FILENAME = 'invoix-catalog.invc';
const CATALOG_MIME_TYPE = 'application/octet-stream';
const CATALOG_MAGIC = 'INVOIXCAT2';

function catalogError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function catalogPublicProperties({ vaultId = '', revision = 1, schemaVersion = 4 } = {}) {
  return {
    app: 'invoix',
    kind: 'catalog',
    v: String(CATALOG_VERSION),
    vaultId: String(vaultId || ''),
    rev: String(Math.max(1, Number(revision) || 1)),
    schemaVersion: String(Number(schemaVersion) || 4),
  };
}

function isCatalogFile(file) {
  if (!file || !file.id) return false;
  if (file.trashed === true) return false;
  const props = file.appProperties || {};
  if (props.app && props.app !== 'invoix') return false;
  if (props.kind === 'catalog') return true;
  if (props.kind && props.kind !== 'catalog') return false;
  return String(file.name || '') === CATALOG_FILENAME;
}

function normalizeAppProfile(profile = {}, fallbackTimestamp = '') {
  const src = profile && typeof profile === 'object' ? profile : {};
  return {
    displayName: String(src.displayName || src.businessName || '').trim(),
    businessName: String(src.businessName || src.displayName || '').trim(),
    businessRole: String(src.businessRole || '').trim(),
    phone: String(src.phone || '').trim(),
    address: String(src.address || '').trim(),
    city: String(src.city || '').trim(),
    defaultCurrency: String(src.defaultCurrency || 'INR').trim() || 'INR',
    theme: String(src.theme || 'system').trim() || 'system',
    updateChannel: src.updateChannel === 'preview' ? 'preview' : 'stable',
    updatedAt: String(src.updatedAt || fallbackTimestamp || ''),
  };
}

function normalizeCatalogCompanies(companies) {
  if (!Array.isArray(companies)) return [];
  const seen = new Set();
  const out = [];
  for (const row of companies) {
    if (!row || typeof row !== 'object') continue;
    const localId = row.localId != null ? Number(row.localId) : (row.id != null ? Number(row.id) : null);
    const stableUid = String(row.stableUid || row.stable_uid || (localId != null ? `cmp-${localId}` : '')).trim();
    const dedupeKey = stableUid || (localId != null ? `id:${localId}` : String(row.name || '').trim());
    if (!dedupeKey || seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({
      stableUid: stableUid || dedupeKey,
      localId: Number.isFinite(localId) ? localId : null,
      name: String(row.name || '').trim(),
      gstin: String(row.gstin || '').trim(),
      state: String(row.state || '').trim(),
      updatedAt: String(row.updatedAt || row.updated_at || ''),
    });
  }
  // ICU/locale-aware collation differs between Electron and browser sql.js;
  // use a fixed code-unit ordering for byte-stable catalogs.
  out.sort((a, b) => (a.stableUid < b.stableUid ? -1 : a.stableUid > b.stableUid ? 1 : 0));
  return out;
}

function extractCompanyManifest(db, updatedAt = '') {
  if (!db) return [];
  let rows = [];
  if (typeof db.prepare === 'function') {
    try {
      rows = db.prepare('SELECT id, name, gstin, state, stable_uid FROM company ORDER BY id ASC').all();
    } catch (_) {
      try {
        rows = db.prepare('SELECT id, name, gstin, state FROM company ORDER BY id ASC').all();
      } catch (_2) {
        rows = [];
      }
    }
  } else if (typeof db.exec === 'function') {
    let res = [];
    try {
      res = db.exec('SELECT id, name, gstin, state, stable_uid FROM company ORDER BY id ASC');
    } catch (_) {
      try {
        res = db.exec('SELECT id, name, gstin, state FROM company ORDER BY id ASC');
      } catch (_2) {
        res = [];
      }
    }
    if (res && res[0]) {
      const cols = res[0].columns;
      rows = (res[0].values || []).map((vals) => {
        const obj = {};
        for (let i = 0; i < cols.length; i += 1) obj[cols[i]] = vals[i];
        return obj;
      });
    }
  }
  return normalizeCatalogCompanies(
    rows.map((r) => ({
      localId: r.id,
      stableUid: r.stable_uid || `cmp-${r.id}`,
      name: r.name || '',
      gstin: r.gstin || '',
      state: r.state || '',
      updatedAt: updatedAt || '',
    }))
  );
}

function normalizeHead(head, fallbackRevision = 1, fallbackTimestamp = '', fallbackDeviceId = '') {
  if (!head || typeof head !== 'object') return null;
  const snapshotId = String(head.snapshotId || '').trim();
  const snapshotName = String(head.snapshotName || '').trim();
  if (!snapshotId && !snapshotName) return null;
  return {
    snapshotId,
    snapshotName,
    revision: Math.max(1, Number(head.revision ?? fallbackRevision) || 1),
    updatedAt: String(head.updatedAt || fallbackTimestamp || ''),
    deviceId: String(head.deviceId || fallbackDeviceId || ''),
    companyCount:
      head.companyCount !== null && head.companyCount !== undefined && Number.isFinite(Number(head.companyCount))
        ? Number(head.companyCount)
        : null,
    scopeLabel: String(head.scopeLabel || ''),
  };
}

function normalizeKeyRef(keyRef) {
  if (!keyRef || typeof keyRef !== 'object') return null;
  const keyId = String(keyRef.keyId || '').trim().toLowerCase();
  const keyFingerprint = String(keyRef.keyFingerprint || '').trim().toLowerCase();
  if (!keyId && !keyFingerprint) return null;
  return {
    keyId,
    keyFingerprint,
    version: Number(keyRef.version || 2),
  };
}

function createCatalog({
  vaultId,
  revision = 1,
  appProfile = {},
  companies = [],
  head = null,
  keyRef = null,
  deviceId = '',
  updatedAt,
} = {}) {
  const ts = updatedAt || '1970-01-01T00:00:00.000Z';
  const vid = String(vaultId || '').trim();
  if (!vid) {
    throw catalogError('E_CATALOG_FORMAT', 'A non-empty vaultId is required for the Invoix catalog.');
  }
  const rev = Math.max(1, Number(revision) || 1);
  return {
    v: CATALOG_VERSION,
    vaultId: vid,
    revision: rev,
    updatedAt: ts,
    updatedByDeviceId: String(deviceId || ''),
    appProfile: normalizeAppProfile(appProfile, ts),
    companies: normalizeCatalogCompanies(companies),
    head: normalizeHead(head, rev, ts, deviceId),
    keyRef: normalizeKeyRef(keyRef),
  };
}

function validateCatalog(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw catalogError('E_CATALOG_FORMAT', 'The Drive catalog is malformed.');
  }
  if (doc.v !== 1 && doc.v !== CATALOG_VERSION) {
    throw catalogError('E_CATALOG_FORMAT', 'This Drive catalog was created by a newer or unsupported version of Invoix.');
  }
  if (typeof doc.vaultId !== 'string' || !doc.vaultId.trim()) {
    throw catalogError('E_CATALOG_FORMAT', 'The Drive catalog is missing its vault id.');
  }
  const rev = Number(doc.revision);
  if (!Number.isInteger(rev) || rev < 1) {
    throw catalogError('E_CATALOG_FORMAT', 'The Drive catalog has an invalid revision number.');
  }
  return createCatalog(doc);
}

function serializeCatalog(doc) {
  const valid = validateCatalog(doc);
  return JSON.stringify(valid);
}

function parseCatalog(input) {
  let obj = input;
  if (typeof Uint8Array !== 'undefined' && input instanceof Uint8Array) {
    obj = new TextDecoder().decode(input);
  }
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj);
    } catch (_) {
      throw catalogError('E_CATALOG_FORMAT', 'The Drive catalog JSON is unreadable.');
    }
  }
  return validateCatalog(obj);
}

function mergeCatalogRevisions({ base = null, local, remote, now } = {}) {
  if (!remote) {
    const validLocal = validateCatalog(local);
    return { merged: validLocal, conflict: false, conflictFields: [], reason: null };
  }
  if (!local) {
    const validRemote = validateCatalog(remote);
    return { merged: validRemote, conflict: false, conflictFields: [], reason: null };
  }

  const r = validateCatalog(remote);
  const l = validateCatalog(local);
  const b = base ? validateCatalog(base) : null;

  if (r.vaultId !== l.vaultId) {
    return {
      merged: null,
      conflict: true,
      reason: 'vault_mismatch',
      conflictFields: ['vaultId'],
      local: l,
      remote: r,
    };
  }

  // 1. Check authoritative head divergence
  const baseHeadId = b?.head?.snapshotId || '';
  const localHeadId = l.head?.snapshotId || '';
  const remoteHeadId = r.head?.snapshotId || '';
  const localHeadChanged = localHeadId !== baseHeadId;
  const remoteHeadChanged = remoteHeadId !== baseHeadId;

  let mergedHead = r.head || l.head || null;
  if (localHeadChanged && remoteHeadChanged && localHeadId !== remoteHeadId) {
    return {
      merged: null,
      conflict: true,
      reason: 'head_diverged',
      conflictFields: ['head'],
      local: l,
      remote: r,
    };
  }
  if (localHeadChanged && !remoteHeadChanged) {
    mergedHead = l.head;
  } else if (!localHeadChanged && remoteHeadChanged) {
    mergedHead = r.head;
  }

  // 2. Field-level merge for appProfile
  const profileKeys = [
    'displayName',
    'businessName',
    'businessRole',
    'phone',
    'address',
    'city',
    'defaultCurrency',
    'theme',
    'updateChannel',
  ];
  const mergedProfile = { ...r.appProfile };
  const conflictFields = [];
  for (const field of profileKeys) {
    const bv = b ? b.appProfile[field] : undefined;
    const lv = l.appProfile[field];
    const rv = r.appProfile[field];
    const lChanged = b ? lv !== bv : lv !== rv;
    const rChanged = b ? rv !== bv : rv !== lv;

    if (b) {
      if (lChanged && !rChanged) mergedProfile[field] = lv;
      else if (!lChanged && rChanged) mergedProfile[field] = rv;
      else if (lChanged && rChanged && lv !== rv) {
        // Pick newer timestamped side for profile preferences, and record field notice
        mergedProfile[field] = String(l.appProfile.updatedAt || '') >= String(r.appProfile.updatedAt || '') ? lv : rv;
        conflictFields.push(`appProfile.${field}`);
      } else {
        mergedProfile[field] = rv;
      }
    } else if (lv !== rv) {
      mergedProfile[field] = String(l.appProfile.updatedAt || '') >= String(r.appProfile.updatedAt || '') ? lv : rv;
      conflictFields.push(`appProfile.${field}`);
    }
  }
  const ts = now || '1970-01-01T00:00:00.000Z';
  mergedProfile.updatedAt =
    String(l.appProfile.updatedAt || '') > String(r.appProfile.updatedAt || '')
      ? l.appProfile.updatedAt
      : r.appProfile.updatedAt || ts;

  // 3. Union companies by stableUid
  const compMap = new Map();
  for (const c of r.companies || []) compMap.set(c.stableUid, c);
  for (const c of l.companies || []) {
    const existing = compMap.get(c.stableUid);
    if (!existing || String(c.updatedAt || '') >= String(existing.updatedAt || '')) {
      compMap.set(c.stableUid, c);
    }
  }

  const nextRevision = Math.max(r.revision, l.revision) + 1;
  const merged = createCatalog({
    vaultId: r.vaultId,
    revision: nextRevision,
    appProfile: mergedProfile,
    companies: Array.from(compMap.values()),
    head: mergedHead ? { ...mergedHead, revision: nextRevision } : null,
    keyRef: l.keyRef || r.keyRef,
    deviceId: l.updatedByDeviceId || r.updatedByDeviceId,
    updatedAt: ts,
  });

  return {
    merged,
    conflict: false,
    conflictFields,
    reason: null,
  };
}

module.exports = {
  CATALOG_VERSION,
  CATALOG_FILENAME,
  CATALOG_MIME_TYPE,
  CATALOG_MAGIC,
  catalogPublicProperties,
  isCatalogFile,
  normalizeAppProfile,
  normalizeCatalogCompanies,
  extractCompanyManifest,
  createCatalog,
  validateCatalog,
  serializeCatalog,
  parseCatalog,
  mergeCatalogRevisions,
};
