const syncService = require('./sync-service');

function getBaseUrl() {
  const c = syncService.loadConfig();
  const base = String(c.serverUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('Web Sync is not configured. Set the Web Portal URL in Settings.');
  const token = c.token;
  if (!token) throw new Error('Not signed in to Web Sync. Sign in first.');
  return { base, token };
}

async function listApprovals() {
  const { base, token } = getBaseUrl();
  const res = await fetch(`${base}/api/approvals`, { headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to load approvals (HTTP ${res.status})`);
  return data.approvals || [];
}

async function approveApproval(id) {
  const { base, token } = getBaseUrl();
  const res = await fetch(`${base}/api/approvals/${id}/approve`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to approve (HTTP ${res.status})`);
  return data.approval;
}

async function rejectApproval(id) {
  const { base, token } = getBaseUrl();
  const res = await fetch(`${base}/api/approvals/${id}/reject`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to reject (HTTP ${res.status})`);
  return data.approval;
}

module.exports = { listApprovals, approveApproval, rejectApproval };
