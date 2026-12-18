'use strict';

const clock = require('../util/clock');

/**
 * Standard Multi-Channel Message Templates (§Wave 4, Item 39)
 */
const MESSAGE_TEMPLATES = Object.freeze({
  invoice_dispatch: {
    id: 'invoice_dispatch',
    channels: ['whatsapp', 'sms', 'telegram', 'email'],
    template: 'Hello {{customer_name}}, your invoice {{invoice_no}} for ₹{{grand_total}} has been generated. Due date: {{due_date}}. View and pay online: {{payment_url}}'
  },
  payment_receipt: {
    id: 'payment_receipt',
    channels: ['whatsapp', 'sms', 'telegram', 'email'],
    template: 'Thank you {{customer_name}}! We have received your payment of ₹{{amount}} (Ref: {{payment_ref}}). Receipt No: {{receipt_no}}.'
  },
  payment_reminder: {
    id: 'payment_reminder',
    channels: ['whatsapp', 'sms', 'telegram'],
    template: 'Dear {{customer_name}}, invoice {{invoice_no}} is overdue by {{overdue_days}} days. Balance due: ₹{{amount_due}}. Please settle here: {{payment_url}}'
  },
  daily_summary: {
    id: 'daily_summary',
    channels: ['whatsapp', 'telegram', 'email'],
    template: '📊 Daily Summary for {{company_name}}:\nToday\'s Sales: ₹{{today_sales}}\nOutstanding Receivables: ₹{{outstanding_total}}\nOverdue Invoices: {{overdue_count}}'
  }
});

/**
 * Checks whether a given timestamp falls into statutory quiet hours (21:00 to 09:00).
 * Prevents unsolicited notifications during restricted evening/early morning hours.
 *
 * @param {string|Date} [timestamp] - ISO timestamp or Date object (defaults to current time)
 * @returns {boolean} True if within quiet hours
 */
function isQuietHours(timestamp) {
  const d = timestamp ? new Date(timestamp) : clock.currentDate();
  const hour = d.getHours();
  // Quiet hours: 21 (9 PM) through 8:59 AM (hour < 9 or hour >= 21)
  return hour >= 21 || hour < 9;
}

/**
 * Renders a message template by substituting {{variable}} placeholders.
 *
 * @param {string} templateId - Template identifier
 * @param {Object} vars - Key-value map of template variables
 * @returns {string} Rendered message string
 */
function renderMessageTemplate(templateId, vars = {}) {
  const tplObj = MESSAGE_TEMPLATES[templateId];
  if (!tplObj) {
    throw new Error(`Unknown message template: ${templateId}`);
  }

  let text = tplObj.template;
  for (const [key, value] of Object.entries(vars)) {
    const placeholder = new RegExp(`{{\\s*${key}\\s*}}`, 'g');
    text = text.replace(placeholder, value !== undefined && value !== null ? String(value) : '');
  }
  return text;
}

/**
 * Logs a dispatched message into the `message_log` audit table.
 *
 * @param {Object} db
 * @param {Object} params
 * @param {number} params.companyId
 * @param {string} params.channel - 'whatsapp' | 'sms' | 'telegram' | 'email'
 * @param {string} params.recipient - Phone number or email
 * @param {string} params.template - Template key
 * @param {Object} params.payload - Variables or message body
 * @param {string} [params.status='SENT'] - 'SENT' | 'FAILED' | 'REJECTED_QUIET_HOURS'
 * @param {string} [params.providerRef='']
 * @param {string} [params.error='']
 * @returns {Object} Log record
 */
function logMessageDispatch(db, {
  companyId,
  channel,
  recipient,
  template,
  payload,
  status = 'SENT',
  providerRef = '',
  error = ''
} = {}) {
  if (!companyId || !channel || !recipient) {
    throw new Error('companyId, channel, and recipient are required to log dispatch');
  }

  const payloadJson = typeof payload === 'string' ? payload : JSON.stringify(payload || {});

  const res = db.prepare(`
    INSERT INTO message_log (
      company_id, channel, recipient, template, payload_json, status, provider_ref, error, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))
  `).run(companyId, channel, recipient, template || '', payloadJson, status, providerRef, error);

  return {
    id: res.lastInsertRowid,
    company_id: companyId,
    channel,
    recipient,
    template,
    status,
    provider_ref: providerRef
  };
}

/**
 * High-level dispatch function with quiet hours validation.
 *
 * @param {Object} db
 * @param {Object} params
 * @param {number} params.companyId
 * @param {string} params.channel - 'whatsapp' | 'sms' | 'telegram' | 'email'
 * @param {string} params.recipient
 * @param {string} params.template
 * @param {Object} params.vars
 * @param {boolean} [params.enforceQuietHours=true]
 * @param {string|Date} [params.currentTime]
 */
function sendMessage(db, {
  companyId,
  channel,
  recipient,
  template,
  vars = {},
  enforceQuietHours = true,
  currentTime,
  // Callers without a delivery provider must pass simulate:true so the log
  // records SIMULATED instead of claiming a message was sent.
  simulate = false
} = {}) {
  if (enforceQuietHours && isQuietHours(currentTime)) {
    logMessageDispatch(db, {
      companyId,
      channel,
      recipient,
      template,
      payload: vars,
      status: 'REJECTED_QUIET_HOURS',
      error: 'Message rejected: quiet hours in effect (21:00 - 09:00)'
    });
    throw new Error('E_QUIET_HOURS: Dispatch rejected during quiet hours (21:00 - 09:00)');
  }

  const rendered = renderMessageTemplate(template, vars);
  const status = simulate ? 'SIMULATED' : 'SENT';
  const providerRef = `${simulate ? 'SIM' : 'MSG'}-${String(channel).toUpperCase()}-${Date.now()}`;

  const log = logMessageDispatch(db, {
    companyId,
    channel,
    recipient,
    template,
    payload: { rendered, vars },
    status,
    providerRef
  });

  return {
    success: true,
    simulated: simulate,
    status,
    messageId: log.id,
    rendered,
    providerRef
  };
}

module.exports = {
  MESSAGE_TEMPLATES,
  isQuietHours,
  renderMessageTemplate,
  logMessageDispatch,
  sendMessage
};
