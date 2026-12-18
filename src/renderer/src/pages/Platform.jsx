import React, { useState, useEffect, useCallback } from 'react';
import {
  Globe, Key, Webhook, Shield, Bell, Send, Copy,
  ExternalLink, AlertTriangle, CheckCircle, RefreshCw, Plus, Trash2, Clock
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Tabs from '../components/Tabs';
import Modal from '../components/Modal';
import Toast from '../components/Toast';
import ConfirmDialog from '../components/ConfirmDialog';
import EmptyState from '../components/EmptyState';

export default function Platform() {
  const [activeTab, setActiveTab] = useState('paymentLinks');
  const [toast, setToast] = useState(null);
  const companyId = Number(localStorage.getItem('activeCompanyId') || 1);

  const showToast = (msg, isErr = false) => {
    setToast({ msg, isErr });
    setTimeout(() => setToast(null), 3500);
  };

  // --- Payment Links State ---
  const [paymentLinks, setPaymentLinks] = useState([]);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkForm, setLinkForm] = useState({ invoiceId: '', amount: '', kind: 'PAYMENT', expiresAt: '' });
  const [invoicesList, setInvoicesList] = useState([]);
  const [previewLink, setPreviewLink] = useState(null);

  // --- API Keys State ---
  const [apiKeys, setApiKeys] = useState([]);
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [keyForm, setKeyForm] = useState({ name: '', scopes: ['*'] });
  const [newlyCreatedKey, setNewlyCreatedKey] = useState(null);
  const [revokeTarget, setRevokeTarget] = useState(null);

  // --- Webhooks State ---
  const [webhooks, setWebhooks] = useState([]);
  const [webhookDeliveries, setWebhookDeliveries] = useState([]);
  const [webhookModalOpen, setWebhookModalOpen] = useState(false);
  const [webhookDeleteTarget, setWebhookDeleteTarget] = useState(null);
  const [webhookForm, setWebhookForm] = useState({
    targetUrl: '',
    events: ['invoice.created', 'payment.received']
  });

  // --- Roles & Permissions State ---
  const [roleMatrix, setRoleMatrix] = useState(null);

  // --- Messaging & Notifications State ---
  const [notifications, setNotifications] = useState([]);
  const [messageLogs, setMessageLogs] = useState([]);
  const [companyName, setCompanyName] = useState('');
  const [msgForm, setMsgForm] = useState({
    channel: 'whatsapp',
    template: 'invoice_dispatch',
    invoiceId: '',
    recipient: '',
  });
  const [msgPreview, setMsgPreview] = useState(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const [isQuiet, setIsQuiet] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Load all platform data
  const loadData = useCallback(async () => {
    setLoadError('');
    try {
      if (window.electronAPI) {
        // Payment Links
        const links = await window.electronAPI.listPaymentLinks?.(companyId);
        setPaymentLinks(links || []);

        // Invoices for dropdown
        const invs = await window.electronAPI.getInvoices?.({ company_id: companyId });
        setInvoicesList(invs || []);

        // API Keys
        const keys = await window.electronAPI.listApiKeys?.(companyId);
        setApiKeys(keys || []);

        // Webhooks
        const whs = await window.electronAPI.listWebhooks?.(companyId);
        setWebhooks(whs || []);
        const deliveries = await window.electronAPI.getWebhookDeliveries?.(25);
        setWebhookDeliveries(deliveries || []);

        // Roles matrix
        const matrixRes = await window.electronAPI.getPermissionsMatrix?.();
        setRoleMatrix(matrixRes || null);

        // Notifications & logs
        const notifs = await window.electronAPI.listNotifications?.(companyId, false, 50);
        setNotifications(notifs || []);
        const logs = await window.electronAPI.getMessageLogs?.(companyId, 25);
        setMessageLogs(logs || []);
        const company = await window.electronAPI.getCompany?.(companyId);
        setCompanyName(company?.name || '');
      }
    } catch (e) {
      console.error('Failed to load platform data:', e);
      setLoadError(e.message || 'Could not load platform data.');
    }
  }, [companyId]);

  useEffect(() => {
    loadData();
    // Check quiet hours (21:00 to 09:00)
    const hour = new Date().getHours();
    setIsQuiet(hour >= 21 || hour < 9);
  }, [loadData]);

  // --- Payment Links Actions ---
  const handleCreateLink = async (e) => {
    e.preventDefault();
    if (!linkForm.invoiceId) {
      showToast('Please select an invoice', true);
      return;
    }
    try {
      const res = await window.electronAPI?.createPaymentLink?.({
        companyId,
        invoiceId: Number(linkForm.invoiceId),
        amount: linkForm.amount ? Number(linkForm.amount) : undefined,
        kind: linkForm.kind,
        expiresAt: linkForm.expiresAt || null
      });
      if (!res?.token) {
        showToast(res?.error || 'Could not create the payment link', true);
        return;
      }
      showToast(`Payment link created: /pay/${res.token.slice(0, 8)}...`);
      setLinkModalOpen(false);
      setLinkForm({ invoiceId: '', amount: '', kind: 'PAYMENT', expiresAt: '' });
      loadData();
    } catch (err) {
      showToast(err.message, true);
    }
  };

  // --- API Key Actions ---
  const handleCreateApiKey = async (e) => {
    e.preventDefault();
    if (!keyForm.name) {
      showToast('Key name is required', true);
      return;
    }
    try {
      const res = await window.electronAPI?.generateApiKey?.({
        companyId,
        name: keyForm.name,
        scopes: keyForm.scopes
      });
      if (!res?.apiKey) {
        showToast(res?.error || 'Could not generate the API key', true);
        return;
      }
      setNewlyCreatedKey(res.apiKey);
      setKeyModalOpen(false);
      setKeyForm({ name: '', scopes: ['*'] });
      loadData();
      showToast('API Key generated successfully');
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleRevokeApiKey = async () => {
    if (!revokeTarget) return;
    try {
      await window.electronAPI?.revokeApiKey?.(revokeTarget.id, companyId);
      showToast('API Key revoked');
      setRevokeTarget(null);
      loadData();
    } catch (err) {
      showToast(err.message, true);
    }
  };

  // --- Webhook Actions ---
  const handleDeleteWebhook = async () => {
    if (!webhookDeleteTarget) return;
    try {
      await window.electronAPI?.deleteWebhook?.(webhookDeleteTarget.id, companyId);
      showToast('Webhook endpoint deleted');
      setWebhookDeleteTarget(null);
      loadData();
    } catch (err) {
      showToast(err.message || 'Could not delete the webhook endpoint.', true);
    }
  };

  const handleCreateWebhook = async (e) => {
    e.preventDefault();
    if (!webhookForm.targetUrl) {
      showToast('Target URL is required', true);
      return;
    }
    try {
      await window.electronAPI?.createWebhook?.({
        companyId,
        url: webhookForm.targetUrl,
        events: webhookForm.events
      });
      showToast('Webhook endpoint configured');
      setWebhookModalOpen(false);
      setWebhookForm({ targetUrl: '', events: ['invoice.created', 'payment.received'] });
      loadData();
    } catch (err) {
      showToast(err.message, true);
    }
  };

  // --- Messaging Actions ---
  // Mirrors MESSAGE_TEMPLATES in packages/invoix-core/src/accounting/messaging.js.
  // This screen only renders a preview: no messaging provider is wired up, so
  // nothing is sent and nothing is logged as SENT.
  const MESSAGE_TEMPLATE_TEXT = {
    invoice_dispatch:
      'Hello {{customer_name}}, your invoice {{invoice_no}} for ₹{{grand_total}} has been generated. Due date: {{due_date}}. View and pay online: {{payment_url}}',
    payment_receipt:
      'Thank you {{customer_name}}! We have received your payment of ₹{{amount}} (Ref: {{payment_ref}}). Receipt No: {{receipt_no}}.',
    payment_reminder:
      'Dear {{customer_name}}, invoice {{invoice_no}} is overdue by {{overdue_days}} days. Balance due: ₹{{amount_due}}. Please settle here: {{payment_url}}',
    daily_summary:
      "📊 Daily Summary for {{company_name}}:\nToday's Sales: ₹{{today_sales}}\nOutstanding Receivables: ₹{{outstanding_total}}\nOverdue Invoices: {{overdue_count}}",
  };

  const formatInr = (value) => Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

  const selectedMsgInvoice = invoicesList.find((inv) => String(inv.id) === String(msgForm.invoiceId)) || null;
  const selectedMsgLink = selectedMsgInvoice
    ? paymentLinks.find((link) => Number(link.invoice_id) === Number(selectedMsgInvoice.id))
    : null;

  const buildMessageVars = () => {
    if (msgForm.template === 'daily_summary') {
      const todayStr = new Date().toISOString().slice(0, 10);
      const todaySales = invoicesList
        .filter((inv) => String(inv.invoice_date || '').slice(0, 10) === todayStr)
        .reduce((sum, inv) => sum + Number(inv.grand_total || 0), 0);
      const outstanding = invoicesList.reduce(
        (sum, inv) => sum + Math.max(0, Number(inv.grand_total || 0) - Number(inv.paid_amount || 0)),
        0
      );
      const overdueCount = invoicesList.filter(
        (inv) =>
          inv.due_date &&
          new Date(inv.due_date).getTime() < Date.now() &&
          Number(inv.grand_total || 0) > Number(inv.paid_amount || 0)
      ).length;
      return {
        company_name: companyName || 'your company',
        today_sales: formatInr(todaySales),
        outstanding_total: formatInr(outstanding),
        overdue_count: String(overdueCount),
      };
    }
    const invoice = selectedMsgInvoice;
    const dueDate = invoice?.due_date || invoice?.invoice_date || '';
    const dueMs = dueDate ? new Date(dueDate).getTime() : NaN;
    const overdueDays = Number.isFinite(dueMs) ? Math.max(0, Math.floor((Date.now() - dueMs) / 86400000)) : '';
    const balance = Math.max(0, Number(invoice?.grand_total || 0) - Number(invoice?.paid_amount || 0));
    return {
      customer_name: invoice?.customer_name || 'Customer',
      invoice_no: invoice?.invoice_no || '',
      grand_total: formatInr(invoice?.grand_total),
      amount: formatInr(msgForm.template === 'payment_reminder' ? balance : invoice?.grand_total),
      amount_due: formatInr(balance),
      due_date: dueDate || 'not set',
      overdue_days: String(overdueDays),
      payment_url: selectedMsgLink?.token
        ? `https://invoix.app/pay/${selectedMsgLink.token}`
        : 'not available — create a payment link first',
      // There is no payment/receipt picker on this screen, so these stay
      // explicit rather than invented.
      payment_ref: 'not recorded',
      receipt_no: 'not recorded',
    };
  };

  const handleInvoicePick = async (value) => {
    const invoice = invoicesList.find((inv) => String(inv.id) === value);
    let customer = null;
    if (invoice?.customer_id) {
      try {
        customer = await window.electronAPI?.getCustomer?.(invoice.customer_id);
      } catch (err) {}
    }
    setMsgForm((current) => ({
      ...current,
      invoiceId: value,
      recipient: customer?.phone || customer?.email || current.recipient,
    }));
  };

  const handleCreateLinkForInvoice = async () => {
    if (!selectedMsgInvoice) return;
    setLinkBusy(true);
    try {
      const res = await window.electronAPI?.createPaymentLink?.({
        companyId,
        invoiceId: Number(selectedMsgInvoice.id),
        kind: 'PAYMENT',
      });
      if (res?.token) {
        showToast('Payment link created for this invoice');
        await loadData();
      } else {
        showToast(res?.error || 'Could not create a payment link', true);
      }
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setLinkBusy(false);
    }
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!msgForm.recipient.trim()) {
      showToast('Recipient is required', true);
      return;
    }
    if (msgForm.template !== 'daily_summary' && !selectedMsgInvoice) {
      showToast('Pick an invoice so the message uses real data', true);
      return;
    }
    const template = MESSAGE_TEMPLATE_TEXT[msgForm.template];
    if (!template) {
      showToast('Unknown message template', true);
      return;
    }
    const vars = buildMessageVars();
    const text = Object.entries(vars).reduce(
      (out, [key, value]) => out.replace(new RegExp(`{{\\s*${key}\\s*}}`, 'g'), String(value ?? '')),
      template
    );
    setMsgPreview({ text, channel: msgForm.channel, recipient: msgForm.recipient });
  };

  const handleGenerateAlerts = async () => {
    try {
      const alerts = await window.electronAPI?.generateSystemAlerts?.(companyId);
      showToast(`Generated ${alerts?.length || 0} system alerts`);
      loadData();
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleMarkNotifRead = async (id) => {
    try {
      await window.electronAPI?.markNotificationRead?.(id);
      loadData();
    } catch (err) {
      showToast(err.message || 'Could not mark the alert as read', true);
    }
  };

  const copyText = async (txt) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is not available');
      await navigator.clipboard.writeText(txt);
      showToast('Copied to clipboard!');
    } catch (err) {
      showToast(`Could not copy: ${err.message}`, true);
    }
  };

  return (
    <div className="page">
      <PageHeader
        icon={Globe}
        title="Platform & Integrations"
        badge={<span className="badge badge-info">Wave 4</span>}
        subtitle="Client payment portal, developer API keys, secure webhooks, role access, and multi-channel messaging."
        actions={
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadData}>
            <RefreshCw size={14} /> Refresh
          </button>
        }
      />

      <Toast message={toast?.msg} type={toast?.isErr ? 'error' : 'success'} />

      {loadError && (
        <div className="alert alert-warn" role="alert" style={{ marginBottom: 16 }}>
          <AlertTriangle size={15} />
          <span style={{ flex: 1 }}>Could not load platform data: {loadError}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={loadData}>
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      )}

      <FolioStrip
        items={[
          {
            label: 'Payment links',
            value: paymentLinks.length,
            meta: 'Client-facing invoices',
            icon: Globe,
            accent: true,
          },
          {
            label: 'API keys',
            value: apiKeys.length,
            meta: 'Developer access tokens',
            icon: Key,
          },
          {
            label: 'Webhooks',
            value: webhooks.length,
            meta: 'Outbound event endpoints',
            icon: Webhook,
          },
          {
            label: 'Alerts sent',
            value: messageLogs.length,
            meta: 'Messaging log entries',
            icon: Bell,
          },
        ]}
      />

      <Tabs
        ariaLabel="Platform sections"
        value={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'paymentLinks', label: 'Payment Links', icon: Globe },
          { id: 'apiKeys', label: 'API Keys', icon: Key },
          { id: 'webhooks', label: 'Webhooks', icon: Webhook },
          { id: 'roles', label: 'Roles & Permissions', icon: Shield },
          { id: 'messaging', label: 'Messaging & Alerts', icon: Bell },
        ]}
      />

      {activeTab === 'paymentLinks' && (
        <div className="stack">
          <div className="section-head">
            <div>
              <h2 className="section-title">Client Payment Portal Links</h2>
              <p className="section-sub">
                Shareable links for clients to view invoice breakdowns and pay via UPI, card, or net banking.
              </p>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setLinkModalOpen(true)}>
              <Plus size={14} /> Generate Payment Link
            </button>
          </div>

          <div className="table-card">
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Invoice #</th>
                    <th>Customer</th>
                    <th className="num">Amount</th>
                    <th>Status</th>
                    <th>Kind</th>
                    <th>Expires</th>
                    <th className="num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paymentLinks.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="tbl-empty">
                        No payment links generated yet. Use “Generate Payment Link” to create one.
                      </td>
                    </tr>
                  ) : (
                    paymentLinks.map((link) => (
                      <tr key={link.id}>
                        <td className="mono strong">{link.invoice_no || `Inv #${link.invoice_id}`}</td>
                        <td>{link.customer_name || '—'}</td>
                        <td className="num mono strong">₹{Number(link.amount).toFixed(2)}</td>
                        <td>
                          <span
                            className={`badge ${
                              link.status === 'PAID'
                                ? 'badge-success'
                                : link.status === 'EXPIRED'
                                  ? 'badge-danger'
                                  : 'badge-info'
                            }`}
                          >
                            {link.status}
                          </span>
                        </td>
                        <td>{link.kind}</td>
                        <td className="small text-muted">
                          {link.expires_at ? link.expires_at.slice(0, 10) : 'Never'}
                        </td>
                        <td className="num">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => copyText(`https://invoix.app/pay/${link.token}`)}
                            title="Copy link URL"
                          >
                            <Copy size={13} /> Copy Link
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setPreviewLink(link)}
                          >
                            <ExternalLink size={13} /> Preview
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'apiKeys' && (
        <div className="stack">
          <div className="section-head">
            <div>
              <h2 className="section-title">REST API Keys</h2>
              <p className="section-sub">
                Secure programmatic access to Invoix. Keys are hashed with SHA-256 before storage.
              </p>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setKeyModalOpen(true)}>
              <Plus size={14} /> Generate New Key
            </button>
          </div>

          {newlyCreatedKey && (
            <div className="alert alert-warn">
              <AlertTriangle size={16} />
              <div className="stack" style={{ gap: 8, flex: 1 }}>
                <div>
                  <strong>Important: copy your API key now.</strong>
                  <div className="small">For security reasons, this key will never be displayed in plaintext again.</div>
                </div>
                <div className="row">
                  <input
                    type="text"
                    readOnly
                    value={newlyCreatedKey}
                    className="input mono"
                    aria-label="New API key"
                    style={{ flex: 1, minWidth: 220 }}
                  />
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => copyText(newlyCreatedKey)}>
                    <Copy size={14} /> Copy Key
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNewlyCreatedKey(null)}>
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="table-card">
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Name / Label</th>
                    <th>Prefix</th>
                    <th>Scopes</th>
                    <th>Status</th>
                    <th>Created</th>
                    <th className="num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {apiKeys.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="tbl-empty">No active API keys found.</td>
                    </tr>
                  ) : (
                    apiKeys.map((apiKey) => (
                      <tr key={apiKey.id}>
                        <td className="strong">{apiKey.name}</td>
                        <td className="mono">{apiKey.key_prefix}…</td>
                        <td>
                          <div className="row">
                            {(Array.isArray(apiKey.scopes) ? apiKey.scopes : ['*']).map((scope) => (
                              <span key={scope} className="badge badge-neutral mono">{scope}</span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <span className={`badge ${apiKey.revoked_at ? 'badge-danger' : 'badge-success'}`}>
                            {apiKey.revoked_at ? 'Revoked' : 'Active'}
                          </span>
                        </td>
                        <td className="small text-muted">
                          {apiKey.created_at ? apiKey.created_at.slice(0, 10) : '—'}
                        </td>
                        <td className="num">
                          {!apiKey.revoked_at && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm text-danger"
                              onClick={() => setRevokeTarget(apiKey)}
                            >
                              <Trash2 size={13} /> Revoke
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'webhooks' && (
        <div className="stack">
          <div className="section-head">
            <div>
              <h2 className="section-title">Webhook Subscriptions &amp; Delivery Log</h2>
              <p className="section-sub">
                Outbound HTTP POST payloads signed with HMAC-SHA256 (header: <code>X-Invoix-Signature</code>).
              </p>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setWebhookModalOpen(true)}>
              <Plus size={14} /> Add Webhook Endpoint
            </button>
          </div>

          <div className="table-card">
            <div className="card-head">
              <h3 className="card-title">Configured Endpoints</h3>
            </div>
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Target URL</th>
                    <th>Subscribed Events</th>
                    <th>Status</th>
                    <th>Signing Secret</th>
                  </tr>
                </thead>
                <tbody>
                  {webhooks.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="tbl-empty">No webhooks configured yet.</td>
                    </tr>
                  ) : (
                    webhooks.map((hook) => {
                      let events = [];
                      try {
                        const parsed = JSON.parse(hook.events_json || '[]');
                        events = Array.isArray(parsed) ? parsed : [];
                      } catch (err) {
                        events = [];
                      }
                      const lastDelivery = webhookDeliveries.find((d) => Number(d.endpoint_id) === Number(hook.id));
                      const enabled = hook.is_active !== 0;
                      return (
                        <tr key={hook.id}>
                          <td className="mono">{hook.url}</td>
                          <td>{events.length > 0 ? events.join(', ') : '—'}</td>
                          <td>
                            <span className={`badge ${enabled ? 'badge-success' : 'badge-neutral'}`}>
                              {enabled ? 'Enabled' : 'Disabled'}
                            </span>
                            <div className="small text-muted" style={{ marginTop: 2 }}>
                              {lastDelivery
                                ? `Last delivery: ${lastDelivery.status || 'unknown'}${lastDelivery.status_code ? ` (HTTP ${lastDelivery.status_code})` : ''}`
                                : 'No deliveries yet'}
                            </div>
                          </td>
                          <td className="mono small text-muted">
                            {hook.secret ? `whsec_${hook.secret.slice(0, 10)}…` : '—'}
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ color: 'var(--danger)', marginLeft: 8 }}
                              aria-label={`Delete webhook ${hook.url}`}
                              onClick={() => setWebhookDeleteTarget(hook)}
                            >
                              <Trash2 size={13} /> Delete
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="table-card">
            <div className="card-head">
              <h3 className="card-title">Recent Delivery Logs</h3>
              <span className="small text-muted">HMAC-SHA256 signed</span>
            </div>
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Status</th>
                    <th className="num">HTTP</th>
                    <th>Delivered At</th>
                  </tr>
                </thead>
                <tbody>
                  {webhookDeliveries.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="tbl-empty">No webhook deliveries logged yet.</td>
                    </tr>
                  ) : (
                    webhookDeliveries.map((delivery) => (
                      <tr key={delivery.id}>
                        <td className="strong">{delivery.event_type || delivery.event || '—'}</td>
                        <td>
                          <span className={`badge ${delivery.status === 'DELIVERED' ? 'badge-success' : delivery.status === 'FAILED' ? 'badge-danger' : 'badge-neutral'}`}>
                            {delivery.status || 'unknown'}
                          </span>
                        </td>
                        <td className="num mono">{delivery.status_code ?? '—'}</td>
                        <td className="small text-muted">{delivery.delivered_at || delivery.created_at || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'roles' && (() => {
        const roleNames = roleMatrix?.roles ? Object.values(roleMatrix.roles) : [];
        const permissionMatrix = roleMatrix?.matrix || {};
        const descriptionOf = {
          'vouchers.read': 'View Day Book & Vouchers',
          'vouchers.write': 'Create / Cancel Vouchers',
          'reports.read': 'Run P&L, Trial Balance, GSTR',
          'masters.read': 'Read Ledgers & Cost Centres',
          'masters.write': 'Create Ledgers & Cost Centres',
          'settlements.write': 'Allocate Payments to Bills',
          'invoices.read': 'Read Sales Invoices',
          'invoices.write': 'Create / Update Sales Invoices',
          'audit.read': 'Access Full Audit Log & Trail',
          'settings.write': 'Company & Security Settings',
          'customers.read': 'Read Customers',
          'customers.write': 'Create / Update Customers',
          'products.read': 'Read Products',
          'products.write': 'Create / Update Products',
          'inventory.read': 'Read Inventory',
          'inventory.write': 'Adjust Inventory',
        };
        const scopes = Array.from(new Set(Object.values(permissionMatrix).flat().filter((p) => p !== '*'))).sort();
        const allows = (role, scope) => {
          const perms = permissionMatrix[role] || [];
          if (perms.includes('*') || perms.includes(scope)) return true;
          const [resource, action] = scope.split('.');
          return Boolean((action && perms.includes(`*.${action}`)) || (resource && perms.includes(`${resource}.*`)));
        };
        return (
          <div className="stack">
            <div className="section-head">
              <div>
                <h2 className="section-title">Roles &amp; Permissions Matrix</h2>
                <p className="section-sub">
                  Read live from the app&apos;s permission service (core defaults). Per-install overrides in the
                  role_permissions table may differ.
                </p>
              </div>
            </div>

            <div className="table-card">
              <div className="table-wrap">
                {roleNames.length === 0 || scopes.length === 0 ? (
                  <div className="empty-state">
                    <AlertTriangle size={24} />
                    <div className="empty-title">Permission matrix unavailable</div>
                    <div className="empty-sub">The app did not return a role matrix. Nothing is assumed here.</div>
                  </div>
                ) : (
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Permission Scope</th>
                        {roleNames.map((role) => (
                          <th key={role} className="center">{role}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {scopes.map((scope) => (
                        <tr key={scope}>
                          <td>
                            <div className="strong mono">{scope}</div>
                            {descriptionOf[scope] && <div className="small text-muted">{descriptionOf[scope]}</div>}
                          </td>
                          {roleNames.map((role) => (
                            <td key={role} className="center">
                              {allows(role, scope) ? (
                                <span className="text-success strong" aria-label="Allowed">✓</span>
                              ) : (
                                <span className="text-danger" aria-label="Denied">✕</span>
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {activeTab === 'messaging' && (
        <div className="grid-2">
          <div className="stack">
            <div className="section-head">
              <div>
                <h2 className="section-title">System Notifications &amp; Alerts</h2>
                <p className="section-sub">Receivables, reconciliation, and compliance alerts raised by the ledger.</p>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleGenerateAlerts}>
                <RefreshCw size={12} /> Scan for Alerts
              </button>
            </div>

            <div className="card">
              <div className="card-body stack" style={{ maxHeight: 520, overflowY: 'auto' }}>
                {notifications.length === 0 ? (
                  <EmptyState
                    icon={CheckCircle}
                    title="No active system alerts"
                    subtitle="All reconciliations and receivables are on schedule."
                  />
                ) : (
                  notifications.map((notification) => (
                    <div
                      key={notification.id}
                      className="notif-card"
                      data-severity={notification.severity}
                      data-read={notification.read_at ? 'true' : 'false'}
                    >
                      <div>
                        <div className="strong">{notification.title}</div>
                        <div className="small text-muted">{notification.body}</div>
                        <div className="notif-meta">{notification.created_at}</div>
                      </div>
                      {!notification.read_at && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => handleMarkNotifRead(notification.id)}
                        >
                          Mark Read
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="stack">
            <div className="section-head">
              <div>
                <h2 className="section-title">Multi-Channel Dispatcher</h2>
                <p className="section-sub">Compose WhatsApp, SMS, Telegram, and email messages from real invoice data.</p>
              </div>
            </div>

            <div className="alert alert-info">
              <AlertTriangle size={14} />
              <span>
                No messaging provider is configured in this build. The action below is a
                <b> simulation</b>: it renders the exact message and sends nothing.
              </span>
            </div>

            {isQuiet && (
              <div className="alert alert-warn">
                <Clock size={14} />
                <span>Quiet hours are active (21:00 to 09:00). Dispatching is disabled until 09:00.</span>
              </div>
            )}

            <form onSubmit={handleSendMessage} className="card">
              <div className="card-body stack">
                <div className="field">
                  <label htmlFor="platform-channel">Channel</label>
                  <select
                    id="platform-channel"
                    className="select"
                    value={msgForm.channel}
                    onChange={(e) => setMsgForm({ ...msgForm, channel: e.target.value })}
                  >
                    <option value="whatsapp">WhatsApp (Business API)</option>
                    <option value="sms">SMS (DLT Registered)</option>
                    <option value="telegram">Telegram Bot</option>
                    <option value="email">Email</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="platform-template">Template</label>
                  <select
                    id="platform-template"
                    className="select"
                    value={msgForm.template}
                    onChange={(e) => { setMsgForm({ ...msgForm, template: e.target.value }); setMsgPreview(null); }}
                  >
                    <option value="invoice_dispatch">Invoice Dispatch</option>
                    <option value="payment_receipt">Payment Receipt</option>
                    <option value="payment_reminder">Payment Reminder</option>
                    <option value="daily_summary">Daily Summary</option>
                  </select>
                </div>

                {msgForm.template !== 'daily_summary' && (
                  <div className="field">
                    <label htmlFor="platform-invoice">Invoice (fills the template with real data) *</label>
                    <select
                      id="platform-invoice"
                      className="select"
                      value={msgForm.invoiceId}
                      onChange={(e) => handleInvoicePick(e.target.value)}
                    >
                      <option value="">— Choose Invoice —</option>
                      {invoicesList.map((invoice) => (
                        <option key={invoice.id} value={invoice.id}>
                          {invoice.invoice_no} · {invoice.customer_name} · ₹{Number(invoice.grand_total || 0).toFixed(2)}
                        </option>
                      ))}
                    </select>
                    {selectedMsgInvoice && (
                      <div className="small text-muted" style={{ marginTop: 6 }}>
                        Due {selectedMsgInvoice.due_date || 'not set'} · Balance ₹
                        {Math.max(0, Number(selectedMsgInvoice.grand_total || 0) - Number(selectedMsgInvoice.paid_amount || 0)).toFixed(2)}
                        {selectedMsgLink ? ' · payment link ready' : (
                          <button
                            type="button"
                            className="btn btn-link"
                            style={{ padding: 0, marginLeft: 6 }}
                            onClick={handleCreateLinkForInvoice}
                            disabled={linkBusy}
                          >
                            {linkBusy ? 'Creating link…' : 'Create payment link'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="field">
                  <label htmlFor="platform-recipient">Recipient</label>
                  <input
                    id="platform-recipient"
                    type="text"
                    className="input"
                    value={msgForm.recipient}
                    onChange={(e) => setMsgForm({ ...msgForm, recipient: e.target.value })}
                    placeholder="Phone number or email"
                  />
                </div>

                <button
                  type="submit"
                  className="btn btn-primary btn-block"
                  disabled={isQuiet}
                  title={isQuiet ? 'Disabled during quiet hours (21:00 - 09:00)' : 'Render the message without sending it'}
                >
                  <Send size={14} /> Simulate dispatch
                </button>
                {isQuiet && (
                  <span className="small text-muted">
                    Dispatch is disabled during quiet hours. Schedule it after 09:00 instead.
                  </span>
                )}

                {msgPreview && (
                  <div className="panel-inset stack" aria-live="polite">
                    <div className="row between">
                      <span className="small text-muted">
                        Preview · {msgPreview.channel.toUpperCase()} → {msgPreview.recipient}
                      </span>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyText(msgPreview.text)}>
                        <Copy size={13} /> Copy
                      </button>
                    </div>
                    <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'var(--font-body)', fontSize: 13 }}>
                      {msgPreview.text}
                    </pre>
                    <div className="small text-muted">
                      Nothing was sent and no message log entry was written.
                    </div>
                  </div>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      <Modal
        open={Boolean(previewLink)}
        onClose={() => setPreviewLink(null)}
        title="Client Payment Portal (preview)"
        subtitle={previewLink ? `Token: ${previewLink.token?.slice(0, 16)}…` : ''}
        size="modal-lg"
        footer={
          <button type="button" className="btn btn-secondary" onClick={() => setPreviewLink(null)}>
            Close preview
          </button>
        }
      >
        {previewLink && (
          <div className="stack">
            <div className="alert alert-info">
              <AlertTriangle size={14} />
              <span>
                This is a read-only preview of the client portal. No payment is processed here and nothing is
                posted to your books.
              </span>
            </div>

            <div className="panel-inset stack">
              <div className="row between">
                <span className="small text-muted">Invoice Reference</span>
                <span className="strong mono">{previewLink.invoice_no || `INV-${previewLink.invoice_id}`}</span>
              </div>
              <div className="row between">
                <span className="small text-muted">Customer</span>
                <span className="strong">{previewLink.customer_name || 'Valued Client'}</span>
              </div>
              <div className="total-row">
                <span className="strong">Amount Due</span>
                <span className="amount-lg">₹{Number(previewLink.amount).toFixed(2)}</span>
              </div>
            </div>

            <div className="field">
              <span className="label">Payment methods the client would see</span>
              <div className="choice-grid">
                {['UPI (GPay / PhonePe)', 'Credit / Debit Card', 'Net Banking'].map((mode) => (
                  <div key={mode} className="choice-card" aria-disabled="true" style={{ cursor: 'default' }}>
                    {mode}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={linkModalOpen}
        onClose={() => setLinkModalOpen(false)}
        title="Generate Client Payment Link"
        subtitle="The link opens the hosted portal where the client can review and pay."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setLinkModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="payment-link-form" className="btn btn-primary">Generate Link</button>
          </>
        }
      >
        <form id="payment-link-form" onSubmit={handleCreateLink} className="stack">
          <div className="field">
            <label htmlFor="link-invoice">Select Invoice *</label>
            <select
              id="link-invoice"
              className="select"
              value={linkForm.invoiceId}
              onChange={(e) => setLinkForm({ ...linkForm, invoiceId: e.target.value })}
              required
            >
              <option value="">— Choose Invoice —</option>
              {invoicesList.map((invoice) => (
                <option key={invoice.id} value={invoice.id}>
                  {invoice.invoice_no} (Total: ₹{invoice.grand_total})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="link-amount">Amount (leave empty for full balance)</label>
            <input
              id="link-amount"
              type="number"
              step="0.01"
              placeholder="Auto-calculates unpaid balance"
              className="input mono"
              value={linkForm.amount}
              onChange={(e) => setLinkForm({ ...linkForm, amount: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="link-expiry">Expiration Date (optional)</label>
            <input
              id="link-expiry"
              type="date"
              className="input"
              value={linkForm.expiresAt}
              onChange={(e) => setLinkForm({ ...linkForm, expiresAt: e.target.value })}
            />
          </div>
        </form>
      </Modal>

      <Modal
        open={keyModalOpen}
        onClose={() => setKeyModalOpen(false)}
        title="Create Developer API Key"
        subtitle="Scopes limit what the key can read or write."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setKeyModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="api-key-form" className="btn btn-primary">Generate API Key</button>
          </>
        }
      >
        <form id="api-key-form" onSubmit={handleCreateApiKey} className="stack">
          <div className="field">
            <label htmlFor="key-name">Application / Key Name *</label>
            <input
              id="key-name"
              type="text"
              placeholder="e.g. ERP Integration, Stripe Webhooks"
              className="input"
              value={keyForm.name}
              onChange={(e) => setKeyForm({ ...keyForm, name: e.target.value })}
              required
            />
          </div>

          <div className="field">
            <span className="label">Permission Scopes</span>
            <div className="stack" style={{ gap: 6 }}>
              {[
                { scope: '*', label: 'Full Access (All Scopes)' },
                { scope: 'vouchers.read', label: 'Read Vouchers & Day Book' },
                { scope: 'vouchers.write', label: 'Post Vouchers' },
                { scope: 'reports.read', label: 'Generate Reports' },
                { scope: 'invoices.read', label: 'Read Invoices' },
              ].map((scope) => (
                <label key={scope.scope} className="check-row">
                  <input
                    type="checkbox"
                    checked={keyForm.scopes.includes(scope.scope)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setKeyForm({ ...keyForm, scopes: [...keyForm.scopes, scope.scope] });
                      } else {
                        setKeyForm({ ...keyForm, scopes: keyForm.scopes.filter((item) => item !== scope.scope) });
                      }
                    }}
                  />
                  <span>{scope.label}</span>
                </label>
              ))}
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={webhookModalOpen}
        onClose={() => setWebhookModalOpen(false)}
        title="Configure Webhook Endpoint"
        subtitle="Invoix signs every delivery with HMAC-SHA256."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setWebhookModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="webhook-form" className="btn btn-primary">Save Endpoint</button>
          </>
        }
      >
        <form id="webhook-form" onSubmit={handleCreateWebhook} className="stack">
          <div className="field">
            <label htmlFor="webhook-url">Endpoint URL (HTTPS) *</label>
            <input
              id="webhook-url"
              type="url"
              placeholder="https://api.mycompany.com/webhooks/invoix"
              className="input mono"
              value={webhookForm.targetUrl}
              onChange={(e) => setWebhookForm({ ...webhookForm, targetUrl: e.target.value })}
              required
            />
          </div>

          <div className="field">
            <span className="label">Subscribed Events</span>
            <div className="stack" style={{ gap: 6 }}>
              {['invoice.created', 'payment.received', 'voucher.posted', 'gstr2a.reconciled'].map((eventName) => (
                <label key={eventName} className="check-row">
                  <input
                    type="checkbox"
                    checked={webhookForm.events.includes(eventName)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setWebhookForm({ ...webhookForm, events: [...webhookForm.events, eventName] });
                      } else {
                        setWebhookForm({
                          ...webhookForm,
                          events: webhookForm.events.filter((item) => item !== eventName),
                        });
                      }
                    }}
                  />
                  <span className="mono">{eventName}</span>
                </label>
              ))}
            </div>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke API key?"
        message={
          revokeTarget
            ? `Revoke “${revokeTarget.name}”? Applications using this key will immediately be denied.`
            : ''
        }
        confirmLabel="Revoke Key"
        danger
        onConfirm={handleRevokeApiKey}
        onCancel={() => setRevokeTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(webhookDeleteTarget)}
        title="Delete webhook endpoint?"
        message={
          webhookDeleteTarget
            ? `${webhookDeleteTarget.url} and its delivery history will be permanently removed. Integrations pointing at it will stop receiving events.`
            : ''
        }
        confirmLabel="Delete endpoint"
        danger
        onConfirm={handleDeleteWebhook}
        onCancel={() => setWebhookDeleteTarget(null)}
      />
    </div>
  );
}
