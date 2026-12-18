'use strict';

const crypto = require('crypto');

/**
 * Generates and stores a new API key (§Wave 4, Item 37).
 * Hashes the raw key with SHA-256 before persisting; never stores plaintext keys.
 *
 * @param {Object} db - SQLite database
 * @param {Object} params
 * @param {number} params.companyId - Company ID
 * @param {string} params.name - User-facing description (e.g. 'Stripe Webhook Sync')
 * @param {string[]} [params.scopes=['*']] - Permission scopes
 * @returns {Object} { apiKey: string, record: Object }
 */
function generateApiKey(db, {
  companyId,
  name,
  scopes = ['*']
} = {}) {
  if (!companyId || !name) {
    throw new Error('companyId and name are required to generate an API key');
  }

  const randomSecret = crypto.randomBytes(24).toString('hex');
  const rawKey = `inv_live_${randomSecret}`;
  const keyPrefix = rawKey.slice(0, 16);
  const keyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
  const scopesJson = JSON.stringify(Array.isArray(scopes) ? scopes : [scopes]);

  const res = db.prepare(`
    INSERT INTO api_keys (
      company_id, name, key_prefix, key_hash, scopes_json, created_at
    ) VALUES (?, ?, ?, ?, ?, datetime('now','localtime'))
  `).run(companyId, name, keyPrefix, keyHash, scopesJson);

  return {
    apiKey: rawKey,
    record: {
      id: res.lastInsertRowid,
      company_id: companyId,
      name,
      key_prefix: keyPrefix,
      scopes: JSON.parse(scopesJson)
    }
  };
}

/**
 * Validates an incoming API key against stored SHA-256 hashes.
 * Enforces immediate rejection if key is revoked.
 *
 * @param {Object} db
 * @param {string} rawKey
 * @returns {Object} { valid: boolean, keyRecord?: Object, reason?: string }
 */
function verifyApiKey(db, rawKey) {
  if (!rawKey || typeof rawKey !== 'string') {
    return { valid: false, reason: 'MISSING_KEY' };
  }

  const keyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
  const record = db.prepare(`
    SELECT id, company_id, name, key_prefix, scopes_json, created_at, last_used_at, revoked_at
    FROM api_keys
    WHERE key_hash = ?
  `).get(keyHash);

  if (!record) {
    return { valid: false, reason: 'NOT_FOUND' };
  }

  if (record.revoked_at) {
    return { valid: false, reason: 'REVOKED' };
  }

  // Update last_used_at timestamp
  db.prepare(`
    UPDATE api_keys
    SET last_used_at = datetime('now','localtime')
    WHERE id = ?
  `).run(record.id);

  let scopes = ['*'];
  try {
    scopes = JSON.parse(record.scopes_json);
  } catch {}

  return {
    valid: true,
    keyRecord: {
      id: record.id,
      company_id: record.company_id,
      name: record.name,
      key_prefix: record.key_prefix,
      scopes
    }
  };
}

/**
 * Revokes an existing API key.
 *
 * @param {Object} db
 * @param {number} keyId
 * @param {number} companyId
 */
function revokeApiKey(db, keyId, companyId) {
  const res = db.prepare(`
    UPDATE api_keys
    SET revoked_at = datetime('now','localtime')
    WHERE id = ? AND company_id = ?
  `).run(keyId, companyId);

  return res.changes > 0;
}

/**
 * Lists API keys for a company.
 *
 * @param {Object} db
 * @param {number} companyId
 * @returns {Array}
 */
function listApiKeys(db, companyId) {
  const rows = db.prepare(`
    SELECT id, company_id, name, key_prefix, scopes_json, created_at, last_used_at, revoked_at
    FROM api_keys
    WHERE company_id = ?
    ORDER BY id DESC
  `).all(companyId);

  return rows.map(r => ({
    ...r,
    scopes: JSON.parse(r.scopes_json || '["*"]')
  }));
}

/**
 * Creates a registered webhook endpoint.
 *
 * @param {Object} db
 * @param {Object} params
 * @param {number} params.companyId
 * @param {string} params.url
 * @param {string} [params.secret]
 * @param {string[]} [params.events=['*']]
 */
function createWebhookEndpoint(db, {
  companyId,
  url,
  secret,
  events = ['*']
} = {}) {
  if (!companyId || !url) {
    throw new Error('companyId and url are required to create a webhook endpoint');
  }

  const endpointSecret = secret || `whsec_${crypto.randomBytes(24).toString('hex')}`;
  const eventsJson = JSON.stringify(Array.isArray(events) ? events : [events]);

  const res = db.prepare(`
    INSERT INTO webhook_endpoints (
      company_id, url, secret, events_json, is_active, created_at
    ) VALUES (?, ?, ?, ?, 1, datetime('now','localtime'))
  `).run(companyId, url, endpointSecret, eventsJson);

  return {
    id: res.lastInsertRowid,
    company_id: companyId,
    url,
    secret: endpointSecret,
    events: JSON.parse(eventsJson),
    is_active: 1
  };
}

/**
 * Deletes a webhook endpoint (and its queued deliveries) for a company.
 * Company-scoped so one tenant can never delete another's endpoint.
 */
function deleteWebhookEndpoint(db, webhookId, companyId) {
  const id = Number(webhookId);
  const cid = Number(companyId);
  if (!id || !cid) {
    throw new Error('webhookId and companyId are required to delete a webhook endpoint');
  }
  const existing = db.prepare(
    'SELECT id FROM webhook_endpoints WHERE id = ? AND company_id = ?'
  ).get(id, cid);
  if (!existing) {
    throw new Error(`Webhook endpoint #${id} not found for company ${cid}`);
  }
  try {
    db.prepare('DELETE FROM webhook_deliveries WHERE endpoint_id = ?').run(id);
  } catch (e) {
    // Older schemas may not have the deliveries table.
  }
  db.prepare('DELETE FROM webhook_endpoints WHERE id = ? AND company_id = ?').run(id, cid);
  return { id, company_id: cid, deleted: true };
}

/**
 * Signs a webhook payload using HMAC-SHA256.
 * Header format: sha256=<hex>
 *
 * @param {string} payloadStr - Raw stringified JSON body
 * @param {string} secret - Webhook endpoint shared secret
 * @returns {string} Signature header string
 */
function signWebhookPayload(payloadStr, secret) {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(payloadStr, 'utf8');
  const digest = hmac.digest('hex');
  return `sha256=${digest}`;
}

/**
 * Verifies a webhook signature using constant-time comparison.
 *
 * @param {string} payloadStr
 * @param {string} secret
 * @param {string} signatureHeader
 * @returns {boolean}
 */
function verifyWebhookSignature(payloadStr, secret, signatureHeader) {
  if (!payloadStr || !secret || !signatureHeader) return false;

  const expected = signWebhookPayload(payloadStr, secret);
  const cleanHeader = signatureHeader.trim();

  if (cleanHeader.length !== expected.length) return false;

  return crypto.timingSafeEqual(
    Buffer.from(cleanHeader, 'utf8'),
    Buffer.from(expected, 'utf8')
  );
}

/**
 * Queues webhook deliveries for active matching endpoints on an event.
 *
 * @param {Object} db
 * @param {Object} params
 * @param {number} params.companyId
 * @param {string} params.event - e.g. 'invoice.created', 'voucher.posted', 'payment.received'
 * @param {Object} params.payload - Event payload data
 * @returns {Array} Queued deliveries
 */
function queueWebhook(db, {
  companyId,
  event,
  payload
} = {}) {
  const endpoints = db.prepare(`
    SELECT id, url, secret, events_json
    FROM webhook_endpoints
    WHERE company_id = ? AND is_active = 1
  `).all(companyId);

  const payloadStr = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const queued = [];

  for (const ep of endpoints) {
    let events = ['*'];
    try {
      events = JSON.parse(ep.events_json);
    } catch {}

    if (events.includes('*') || events.includes(event)) {
      const signature = signWebhookPayload(payloadStr, ep.secret);
      const res = db.prepare(`
        INSERT INTO webhook_deliveries (
          endpoint_id, event, payload_json, signature, status, created_at
        ) VALUES (?, ?, ?, ?, 'PENDING', datetime('now','localtime'))
      `).run(ep.id, event, payloadStr, signature);

      queued.push({
        id: res.lastInsertRowid,
        endpoint_id: ep.id,
        url: ep.url,
        event,
        signature
      });
    }
  }

  return queued;
}

/**
 * Records the HTTP execution result of a webhook delivery attempt.
 *
 * @param {Object} db
 * @param {number} deliveryId
 * @param {Object} result
 */
function recordWebhookDelivery(db, deliveryId, {
  statusCode = 0,
  responseBody = '',
  status = 'DELIVERED'
} = {}) {
  db.prepare(`
    UPDATE webhook_deliveries
    SET status_code = ?, response_body = ?, status = ?, delivered_at = datetime('now','localtime')
    WHERE id = ?
  `).run(statusCode, String(responseBody).slice(0, 1000), status, deliveryId);
}

module.exports = {
  generateApiKey,
  verifyApiKey,
  revokeApiKey,
  listApiKeys,
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  signWebhookPayload,
  verifyWebhookSignature,
  queueWebhook,
  recordWebhookDelivery
};
