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
function saveDraft(companyId, data, options = {}) {
  try {
    const cid = parseInt(companyId, 10) || 1;
    const uid = options?.userId !== undefined && options?.userId !== null
      ? String(options.userId)
      : (data?.owner_id !== undefined && data?.owner_id !== null ? String(data.owner_id) : null);
    const filePath = getDraftPath(cid, uid);
    const tempPath = `${filePath}.tmp.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;

    // Read existing draft to enforce ordered revisions & prevent overwriting corrupted files
    const existing = getDraft(cid, { userId: uid });
    if (existing && existing.is_corrupt && !options.forceOverwrite) {
      return {
        success: false,
        error: 'EXISTING_DRAFT_CORRUPTED',
        message: 'Existing draft file is corrupted. Clear draft or force overwrite to proceed.',
      };
    }

    const incomingRev = Number(data.revision) || 0;
    const currentRev = Number(existing?.revision) || 0;
    if (existing && !existing.is_corrupt && incomingRev > 0 && incomingRev <= currentRev) {
      return {
        success: false,
        error: 'STALE_REVISION',
        current_revision: currentRev,
        message: `Stale save rejected: incoming revision ${incomingRev} <= current ${currentRev}`,
      };
    }

    const nextRevision = incomingRev > currentRev ? incomingRev : (currentRev + 1);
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
      form_payload: data.form_payload || {
        customer: data.customer || {},
        invoice: data.invoice || {},
        shipping: data.shipping || {},
        items: data.items || [],
        active_sections: data.active_sections || {},
        active_modal: data.active_modal || null,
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
    };
  } catch (err) {
    console.error('Failed to save draft:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Clears the active draft envelope for a company and user.
 */
function clearDraft(companyId, options = {}) {
  try {
    const cid = parseInt(companyId, 10) || 1;
    const uid = options?.userId !== undefined && options?.userId !== null ? String(options.userId) : null;
    const filePath = getDraftPath(cid, uid);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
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

    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

module.exports = {
  getDraft,
  saveDraft,
  clearDraft,
  getDraftPath,
};
