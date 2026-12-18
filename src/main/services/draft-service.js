'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const {
  encryptDatabase,
  decryptDatabaseDetailed,
  legacyMachineKey,
  getKeyProvider,
} = require('../../../packages/invoix-core/src/util/encryption');

function getDraftKey() {
  const provider = getKeyProvider();
  if (typeof provider === 'function') {
    try {
      const k = provider();
      if (k) return k;
    } catch {}
  }
  return legacyMachineKey();
}

function getDraftsDir() {
  const base = app?.getPath ? app.getPath('userData') : (process.env.INVOIX_USER_DATA || process.cwd());
  const dir = path.join(base, 'drafts');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

// Reserved revisions per draft file. A revision is reserved before the write so
// a newer payload enqueued while an older save is still in flight can never be
// rejected as STALE_REVISION and silently dropped. Writes themselves are sync
// (write temp + atomic rename), so they are already serialized in-process.
const reservedRevisions = new Map();

function revisionKey(filePath) {
  return path.resolve(filePath).toLowerCase();
}

function restoreReservedRevision(filePath, previous) {
  const key = revisionKey(filePath);
  if (previous === undefined) reservedRevisions.delete(key);
  else reservedRevisions.set(key, previous);
}

/** Decrypts one draft file in place (no legacy fallback resolution). */
function inspectDraftFile(filePath) {
  try {
    const encrypted = fs.readFileSync(filePath);
    const { buffer } = decryptDatabaseDetailed(encrypted, getDraftKey(), { allowLegacyKey: true });
    const parsed = JSON.parse(buffer.toString('utf8'));
    return { ok: true, draft: parsed };
  } catch (err) {
    return { ok: false, error: err.message || 'Failed to read draft file' };
  }
}

/** Moves an unreadable draft aside as .corrupt-<timestamp> instead of deleting it. */
function quarantineCorruptDraft(filePath) {
  const backupPath = `${filePath}.corrupt-${Date.now()}`;
  fs.renameSync(filePath, backupPath);
  return backupPath;
}

function getDraftPath(companyId, userId) {
  const safeCid = parseInt(companyId, 10) || 1;
  if (userId !== undefined && userId !== null && String(userId).trim() !== '') {
    const safeUid = String(userId).replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(getDraftsDir(), `invoice-draft-u${safeUid}-c${safeCid}.enc`);
  }
  return path.join(getDraftsDir(), `invoice-draft-${safeCid}.enc`);
}

/**
 * Reads and decrypts the active draft envelope for a company and user.
 *
 * Returns:
 * - null: no draft file exists on disk
 * - { is_corrupt: true, error: string }: file exists but decryption/parse failed
 * - draft object (with schema_version, company_id, revision, submission_id, customer, invoice, shipping, items, active_modal, etc.)
 */
function getDraft(companyId, options = {}) {
  try {
    const cid = parseInt(companyId, 10) || 1;
    const uid = options?.userId !== undefined && options?.userId !== null ? String(options.userId) : null;
    let filePath = getDraftPath(cid, uid);
    let isLegacy = false;

    if (!fs.existsSync(filePath)) {
      // Check legacy single-company path if user-specific draft does not exist
      if (uid) {
        const legacyPath = getDraftPath(cid);
        if (fs.existsSync(legacyPath)) {
          filePath = legacyPath;
          isLegacy = true;
        } else {
          return null;
        }
      } else {
        return null;
      }
    }

    const encrypted = fs.readFileSync(filePath);
    try {
      const { buffer } = decryptDatabaseDetailed(encrypted, getDraftKey(), { allowLegacyKey: true });
      const jsonStr = buffer.toString('utf8');
      const parsed = JSON.parse(jsonStr);

      // Verify company isolation
      if (parsed.company_id && Number(parsed.company_id) !== Number(cid)) {
        return null;
      }

      // If resolving from legacy file, only adopt it if owner_id explicitly matches uid.
      // Foreign or ambiguous drafts are kept intact on disk without exposing or overwriting them.
      if (isLegacy && uid) {
        if (!parsed.owner_id || String(parsed.owner_id) !== String(uid)) {
          return null;
        }
      }

      return parsed;
    } catch (decErr) {
      console.warn(`Draft file corrupted or decryption failed for company ${cid}:`, decErr.message);
      return {
        is_corrupt: true,
        error: decErr.message || 'Decryption failed',
        company_id: cid,
        file_path: filePath,
      };
    }
  } catch (err) {
    return {
      is_corrupt: true,
      error: err.message || 'Failed reading draft file',
      company_id: parseInt(companyId, 10) || 1,
    };
  }
}

/**
 * Saves a draft envelope atomically with ordered revision enforcement and user isolation.
 */
function saveDraft(companyId, data = {}, options = {}) {
  let reservedKey = null;
  let previousReserved;
  try {
    const cid = parseInt(companyId, 10) || 1;
    const uid = options?.userId !== undefined && options?.userId !== null
      ? String(options.userId)
      : (data?.owner_id !== undefined && data?.owner_id !== null ? String(data.owner_id) : null);
    const filePath = getDraftPath(cid, uid);
    const tempPath = `${filePath}.tmp.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;

    // Read existing draft to enforce ordered revisions & prevent overwriting corrupted files
    const existing = getDraft(cid, { userId: uid });
    const existingCorrupt = Boolean(existing && existing.is_corrupt);
    let corruptBackupPath = '';

    if (existingCorrupt) {
      if (!options.forceOverwrite && !options.backupCorrupt) {
        return {
          success: false,
          error: 'EXISTING_DRAFT_CORRUPTED',
          message: 'Existing draft file is corrupted. Clear draft, or retry with backupCorrupt/forceOverwrite to preserve it as a .bak and continue.',
        };
      }
      // Back the unreadable file up as evidence instead of overwriting it in place.
      const sourcePath = existing.file_path || filePath;
      try {
        corruptBackupPath = quarantineCorruptDraft(sourcePath);
      } catch (backupErr) {
        return {
          success: false,
          error: 'DRAFT_BACKUP_FAILED',
          message: `Could not preserve the corrupted draft before overwriting it: ${backupErr.message}`,
        };
      }
    }

    const incomingRev = Number(data.revision) || 0;
    const currentRev = existingCorrupt ? 0 : (Number(existing?.revision) || 0);
    const key = revisionKey(filePath);
    reservedKey = key;
    previousReserved = reservedRevisions.has(key) ? reservedRevisions.get(key) : undefined;
    const reserved = Math.max(Number(previousReserved) || 0, currentRev);
    // Only a strictly older revision is stale. An equal revision is the newest
    // payload for that slot and is accepted (and bumped) instead of dropped.
    if (incomingRev > 0 && incomingRev < reserved) {
      return {
        success: false,
        error: 'STALE_REVISION',
        current_revision: reserved,
        message: `Stale save rejected: incoming revision ${incomingRev} < reserved ${reserved}`,
      };
    }
    const nextRevision = Math.max(incomingRev, reserved + 1);
    reservedRevisions.set(key, nextRevision);

    const draftId = data.draft_id || existing?.draft_id || ('draft_' + Math.random().toString(36).slice(2, 11) + '_' + Date.now().toString(36));
    const submissionId = data.submission_id || existing?.submission_id || ('sub_' + Math.random().toString(36).slice(2, 11) + '_' + Date.now().toString(36));

    const payload = {
      schema_version: 2,
      owner_id: uid ? (parseInt(uid, 10) || uid) : (data.owner_id || 1),
      company_id: cid,
      draft_id: draftId,
      revision: nextRevision,
      submission_id: submissionId,
      saved_at: new Date().toISOString(),
      customer: data.customer || {},
      invoice: data.invoice || {},
      shipping: data.shipping || {},
      items: Array.isArray(data.items) ? data.items : [],
      active_sections: data.active_sections || {},
      active_modal: data.active_modal || null,
      // Statutory (IRN / e-Way Bill) and the top-level address-role flags used
      // by the restore path. These used to be dropped on save and come back empty.
      statutory: data.statutory || {},
      same_as_bill_from: data.same_as_bill_from,
      dispatch_from_address: data.dispatch_from_address || '',
      same_as_bill_to: data.same_as_bill_to,
      ship_to_address: data.ship_to_address || '',
      form_payload: data.form_payload || {
        customer: data.customer || {},
        invoice: data.invoice || {},
        shipping: data.shipping || {},
        items: data.items || [],
        active_sections: data.active_sections || {},
        active_modal: data.active_modal || null,
        statutory: data.statutory || {},
        same_as_bill_from: data.same_as_bill_from,
        dispatch_from_address: data.dispatch_from_address || '',
        same_as_bill_to: data.same_as_bill_to,
        ship_to_address: data.ship_to_address || '',
      },
    };

    const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
    const encrypted = encryptDatabase(plaintext, getDraftKey());

    // Atomic write: write to temp file then atomic rename
    fs.writeFileSync(tempPath, encrypted);
    fs.renameSync(tempPath, filePath);

    return {
      success: true,
      saved_at: payload.saved_at,
      revision: payload.revision,
      draft_id: payload.draft_id,
      submission_id: payload.submission_id,
      ...(corruptBackupPath ? { corrupt_backup: corruptBackupPath } : {}),
    };
  } catch (err) {
    if (reservedKey) restoreReservedRevision(reservedKey, previousReserved);
    console.error('Failed to save draft:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Lists per-user draft files on disk. Used when a caller only knows the user
 * (e.g. clearInvoiceDraft({ userId })) and no company id was supplied.
 */
function listDraftsForUser(userId) {
  const safeUid = String(userId == null ? '' : userId).replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!safeUid) return [];
  const dir = getDraftsDir();
  const prefix = `invoice-draft-u${safeUid}-c`;
  return fs.readdirSync(dir)
    .filter((f) => f.startsWith(prefix) && f.endsWith('.enc'))
    .map((f) => {
      const m = f.match(/-c(\d+)\.enc$/);
      return { file: path.join(dir, f), companyId: m ? parseInt(m[1], 10) : 0 };
    })
    .filter((m) => m.companyId > 0);
}

/**
 * Clears the active draft envelope for a company and user.
 * Accepts { userId } so a corrupt per-user draft can be discarded without
 * touching another user's draft.
 */
function clearDraft(companyId, options = {}) {
  try {
    const cid = parseInt(companyId, 10) || 1;
    const uid = options?.userId !== undefined && options?.userId !== null ? String(options.userId) : null;
    const filePath = getDraftPath(cid, uid);
    const removed = [];
    let corruptBackup = '';

    reservedRevisions.delete(revisionKey(filePath));
    if (fs.existsSync(filePath)) {
      const inspected = inspectDraftFile(filePath);
      if (inspected.ok) {
        fs.unlinkSync(filePath);
        removed.push(filePath);
      } else {
        // Never destroy an unreadable draft outright - keep it as evidence.
        corruptBackup = quarantineCorruptDraft(filePath);
      }
    }

    // Legacy single-company draft: only remove it when it is provably this
    // user's draft. Foreign or unreadable legacy files are left untouched.
    if (uid) {
      const legacyPath = getDraftPath(cid);
      reservedRevisions.delete(revisionKey(legacyPath));
      if (fs.existsSync(legacyPath)) {
        const legacy = getDraft(cid, { userId: uid });
        if (legacy && !legacy.is_corrupt && String(legacy.owner_id) === String(uid)) {
          fs.unlinkSync(legacyPath);
          removed.push(legacyPath);
        }
      }
    }

    // Clean any lingering temp files
    const dir = getDraftsDir();
    try {
      const files = fs.readdirSync(dir);
      const prefix = uid
        ? `invoice-draft-u${String(uid).replace(/[^a-zA-Z0-9_-]/g, '_')}-c${cid}.enc.tmp.`
        : `invoice-draft-${cid}.enc.tmp.`;
      for (const f of files) {
        if (f.startsWith(prefix)) {
          try { fs.unlinkSync(path.join(dir, f)); } catch {}
        }
      }
    } catch {}

    return { success: true, removed, ...(corruptBackup ? { corrupt_backup: corruptBackup } : {}) };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

module.exports = {
  getDraft,
  saveDraft,
  clearDraft,
  getDraftPath,
  listDraftsForUser,
};
