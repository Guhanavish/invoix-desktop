const syncService = require('./sync-service');

/**
 * Every function returns an explicit outcome envelope:
 *   { success: boolean, status: string, error: string|null, ...payload }
 * Callers must never infer success from a missing throw.
 */

function getBaseUrl() {
  const c = syncService.loadConfig();
  const base = String(c.serverUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('Web Sync is not configured. Set the Web Portal URL in Settings.');
  const token = c.token;
  if (!token) throw new Error('Not signed in to Web Sync. Sign in first.');
  return { base, token };
}

function failure(error, extra = {}) {
  return { success: false, status: 'error', error: String(error || 'Unknown error'), ...extra };
}

async function listApprovals() {
  try {
    const { base, token } = getBaseUrl();
    const res = await fetch(`${base}/api/approvals`, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return failure(data.error || `Failed to load approvals (HTTP ${res.status})`, { approvals: [] });
    }
    return { success: true, status: 'ok', approvals: data.approvals || [], error: null };
  } catch (err) {
    return failure(err.message, { approvals: [] });
  }
}

async function approveApproval(id) {
  try {
    const { base, token } = getBaseUrl();
    const res = await fetch(`${base}/api/approvals/${id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return failure(data.error || `Failed to approve (HTTP ${res.status})`, { approval: null });
    }
    const approval = data.approval || null;
    const status = String(approval?.status || 'approved').toLowerCase();
    if (status !== 'approved') {
      return {
        success: false,
        status,
        approval,
        error: `The server did not confirm the approval (status: ${status}).`,
      };
    }
    return { success: true, status: 'approved', approval, error: null };
  } catch (err) {
    return failure(err.message, { approval: null });
  }
}

async function rejectApproval(id) {
  try {
    const { base, token } = getBaseUrl();
    const res = await fetch(`${base}/api/approvals/${id}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return failure(data.error || `Failed to reject (HTTP ${res.status})`, { approval: null });
    }
    const approval = data.approval || null;
    const status = String(approval?.status || 'rejected').toLowerCase();
    if (status !== 'rejected') {
      return {
        success: false,
        status,
        approval,
        error: `The server did not confirm the rejection (status: ${status}).`,
      };
    }
    return { success: true, status: 'rejected', approval, error: null };
  } catch (err) {
    return failure(err.message, { approval: null });
  }
}

module.exports = { listApprovals, approveApproval, rejectApproval };
