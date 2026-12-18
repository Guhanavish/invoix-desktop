'use strict';

const clock = require('../util/clock');
const { recordStatutoryPortalCall } = require('./ewaybill');

/** Longest request/response body persisted to the statutory call log. */
const MAX_LOGGED_BODY_CHARS = 4000;

/** Field names whose values must never reach the audit log. */
const SENSITIVE_FIELD_RE = /(pass(word)?|app.?key|auth.?token|access.?token|refresh.?token|token|secret|api.?key|authorization|session.?key)/i;

/** Returns a deep copy with sensitive field values replaced by [REDACTED]. */
function redactSensitive(value) {
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = SENSITIVE_FIELD_RE.test(key) ? '[REDACTED]' : redactSensitive(val);
    }
    return out;
  }
  return value;
}

/** Caps a logged body so one huge payload cannot bloat the audit table. */
function truncateForLog(text, max = MAX_LOGGED_BODY_CHARS) {
  const str = String(text == null ? '' : text);
  if (str.length <= max) return str;
  return `${str.slice(0, max)}…[truncated ${str.length - max} chars]`;
}

/** True for the authentication endpoint, whose body must never be persisted. */
function isAuthPath(path) {
  return /\/auth\/?$/i.test(String(path || '').split('?')[0]);
}

/**
 * StatutoryPortalClient
 * Official NIC E-Invoice & E-Way Bill System integration client.
 *
 * Official References:
 * 1. NIC E-Invoice System API Specifications v1.03
 *    - Auth: POST /eivital/v1.03/auth
 *    - IRN Generation: POST /eivital/v1.03/Invoice
 *    - IRN Cancellation: POST /eivital/v1.03/Invoice/Cancel
 *    - IRN Status: GET /eivital/v1.03/Invoice/irn/{irn}
 * 2. NIC E-Way Bill System API Specifications v1.0
 *    - EWB Generation: POST /ewaybillapi/v1.03/ewayapi/genewaybill
 *    - EWB Cancellation: POST /ewaybillapi/v1.03/ewayapi/cancewb
 *    - EWB Extension: POST /ewaybillapi/v1.03/ewayapi/extendvalidity
 */

class StatutoryPortalError extends Error {
  constructor({ message, httpStatus = 0, portalCode = '', portalMessage = '', fieldErrors = [], retryable = false }) {
    super(message || portalMessage || 'Statutory Portal request failed');
    this.name = 'StatutoryPortalError';
    this.httpStatus = httpStatus;
    this.portalCode = portalCode;
    this.portalMessage = portalMessage || this.message;
    this.fieldErrors = fieldErrors;
    this.retryable = retryable;
  }
}

class StatutoryPortalClient {
  constructor({
    baseUrl = '',
    sandbox = true,
    authMode = 'NIC_SESSION', // NIC_SESSION | GSP_TOKEN
    credentials = {},
    timeoutMs = 30000,
    logger = null,
    mockHandler = null,
    db = null,
    jobId = 0,
  } = {}) {
    this.sandbox = Boolean(sandbox ?? process.env.INVOIX_PORTAL_SANDBOX !== 'false');
    this.baseUrl = baseUrl || process.env.INVOIX_PORTAL_BASE_URL || (this.sandbox
      ? 'https://einv-apisandbox.nic.in'
      : 'https://einvoice1.gst.gov.in');
    this.authMode = authMode || process.env.INVOIX_PORTAL_AUTH_MODE || 'NIC_SESSION';
    this.credentials = credentials;
    this.timeoutMs = timeoutMs;
    this.logger = logger || console;
    this.mockHandler = mockHandler; // Pluggable mock for hermetic testing
    this.db = db;
    this.jobId = jobId;

    this.authToken = null;
    this.tokenExpiry = 0;
    this.portalCalls = [];
  }

  /**
   * Performs authentication or token exchange with the portal / GSP.
   * Caches token until expiry.
   */
  async authenticate() {
    if (this.authToken && Date.now() < this.tokenExpiry - 60000) {
      return { token: this.authToken, cached: true };
    }

    if (this.authMode === 'GSP_TOKEN') {
      this.authToken = this.credentials.gspToken || process.env.INVOIX_GSP_TOKEN || 'test-gsp-bearer-token';
      this.tokenExpiry = Date.now() + 6 * 3600 * 1000;
      return { token: this.authToken, cached: false };
    }

    // NIC Session flow: POST /eivital/v1.03/auth
    const body = {
      UserName: this.credentials.username || process.env.INVOIX_PORTAL_USER || '',
      Password: this.credentials.password || process.env.INVOIX_PORTAL_PASS || '',
      AppKey: this.credentials.appKey || process.env.INVOIX_PORTAL_APP_KEY || '',
      ForceRefreshPassword: false,
    };

    const res = await this._callWithRetry({
      method: 'POST',
      path: '/eivital/v1.03/auth',
      body,
      headers: {
        'Gstin': this.credentials.gstin || '',
      },
    });

    if (res.status === '1' && res.data?.AuthToken) {
      this.authToken = res.data.AuthToken;
      // Tokens are typically valid for 6 hours in NIC API
      this.tokenExpiry = Date.now() + 6 * 3600 * 1000;
      return { token: this.authToken, cached: false };
    }

    throw new StatutoryPortalError({
      message: `Portal authentication failed: ${res.errorDetails?.[0]?.errorMessage || 'Invalid credentials'}`,
      portalCode: res.errorDetails?.[0]?.errorCode || 'AUTH_FAILED',
      portalMessage: res.errorDetails?.[0]?.errorMessage || 'Authentication failed',
      retryable: false,
    });
  }

  /**
   * Registers an invoice with the e-invoice portal to obtain an official IRN.
   * NIC E-Invoice API v1.03: POST /eivital/v1.03/Invoice
   *
   * @param {object} payload - Validated NIC v1.1 invoice request payload
   * @returns {Promise<{ irn: string, ackNo: string, ackDate: string, signedQr: string, signedPayload: string }>}
   */
  async registerEinvoice(payload) {
    await this.authenticate();

    const res = await this._callWithRetry({
      method: 'POST',
      path: '/eivital/v1.03/Invoice',
      body: payload,
      headers: {
        'AuthToken': this.authToken,
        'Gstin': payload.SellerDtls?.Gstin || this.credentials.gstin || '',
      },
    });

    if (res.status === '1' && res.data?.Irn) {
      return {
        irn: res.data.Irn,
        ackNo: String(res.data.AckNo || ''),
        ackDate: res.data.AckDt || clock.now(),
        signedQr: res.data.SignedQRCode || '',
        signedPayload: res.data.SignedInvoice || '',
      };
    }

    const err = res.errorDetails?.[0] || {};
    throw new StatutoryPortalError({
      message: `E-Invoice registration rejected: ${err.errorMessage || 'Unknown error'}`,
      httpStatus: 200,
      portalCode: err.errorCode || 'EINVOICE_FAILED',
      portalMessage: err.errorMessage || 'Registration rejected by portal',
      fieldErrors: res.errorDetails || [],
      retryable: false,
    });
  }

  /**
   * Cancels a previously issued IRN.
   * NIC E-Invoice API v1.03: POST /eivital/v1.03/Invoice/Cancel
   */
  async cancelEinvoice({ irn, reason = '1', remark = 'Cancelled by user' }) {
    await this.authenticate();

    const res = await this._callWithRetry({
      method: 'POST',
      path: '/eivital/v1.03/Invoice/Cancel',
      body: {
        Irn: irn,
        CnlRsn: String(reason), // 1=Duplicate, 2=Data entry mistake, 3=Order cancelled, 4=Others
        CnlRem: remark,
      },
      headers: {
        'AuthToken': this.authToken,
      },
    });

    return {
      status: res.status === '1' ? 'CANCELLED' : 'FAILED',
      irn: res.data?.Irn || irn,
      cancelDate: res.data?.CancelDate || clock.now(),
    };
  }

  /**
   * Queries status and details of an IRN.
   * NIC E-Invoice API v1.03: GET /eivital/v1.03/Invoice/irn/{irn}
   */
  async getEinvoiceStatus({ irn }) {
    await this.authenticate();

    const res = await this._callWithRetry({
      method: 'GET',
      path: `/eivital/v1.03/Invoice/irn/${encodeURIComponent(irn)}`,
      headers: {
        'AuthToken': this.authToken,
      },
    });

    return res.data;
  }

  /**
   * Generates an official E-Way Bill.
   * NIC EWB API v1.03: POST /ewaybillapi/v1.03/ewayapi/genewaybill
   *
   * @param {object} payload - EWB Part A & Part B payload
   * @returns {Promise<{ ewbNo: string, validFrom: string, validTo: string }>}
   */
  async generateEwaybill(payload) {
    await this.authenticate();

    const res = await this._callWithRetry({
      method: 'POST',
      path: '/ewaybillapi/v1.03/ewayapi/genewaybill',
      body: payload,
      headers: {
        'AuthToken': this.authToken,
        'Gstin': payload.fromGstin || this.credentials.gstin || '',
      },
    });

    const ewbNumber = res.data?.ewayBillNo || res.data?.EwbNo || res.data?.ewbNo;
    if (res.status === '1' && ewbNumber) {
      return {
        ewbNo: String(ewbNumber),
        validFrom: res.data.validFrom || res.data.EwbDt || clock.now(),
        validTo: res.data.validUpto || res.data.ValidUpto || '',
        data: res.data,
      };
    }

    const err = res.errorDetails?.[0] || {};
    throw new StatutoryPortalError({
      message: `E-Way bill generation rejected: ${err.errorMessage || 'Unknown error'}`,
      httpStatus: 200,
      portalCode: err.errorCode || 'EWAYBILL_FAILED',
      portalMessage: err.errorMessage || 'Generation rejected by portal',
      fieldErrors: res.errorDetails || [],
      retryable: false,
    });
  }

  /**
   * Cancels an existing E-Way Bill within allowed cancellation window (typically 24 hours).
   * NIC EWB API v1.03: POST /ewaybillapi/v1.03/ewayapi/cancewb
   */
  async cancelEwaybill({ ewbNo, reason = '1', remark = 'Cancelled by consignor' }) {
    await this.authenticate();

    const res = await this._callWithRetry({
      method: 'POST',
      path: '/ewaybillapi/v1.03/ewayapi/cancewb',
      body: {
        ewbNo: Number(ewbNo),
        cancelRsnCode: Number(reason),
        cancelRmrk: remark,
      },
      headers: {
        'AuthToken': this.authToken,
      },
    });

    return {
      status: res.status === '1' ? 'CANCELLED' : 'FAILED',
      ewbNo: String(ewbNo),
      cancelDate: res.data?.cancelDate || clock.now(),
    };
  }

  async generateEwayBill(payload) {
    return this.generateEwaybill(payload);
  }

  /**
   * Internal HTTP execution with bounded retry (<= 3 attempts) on transient 5xx/network errors.
   * 4xx client errors are NEVER retried.
   */
  async _callWithRetry({ method, path, body = null, headers = {} }, maxAttempts = 3) {
    const url = `${this.baseUrl.replace(/\/$/, '')}${path}`;
    let attempt = 0;
    let lastError = null;

    while (attempt < maxAttempts) {
      attempt++;
      const startTime = Date.now();
      // Auth request bodies carry the portal password and app key: they are
      // never persisted. Every other body is redacted and truncated first.
      const loggedRequestBody = body && !isAuthPath(path)
        ? truncateForLog(JSON.stringify(redactSensitive(body)))
        : '';
      const callLog = {
        direction: 'OUT',
        method,
        url,
        request_body: loggedRequestBody,
        response_body: '',
        http_status: 0,
        duration_ms: 0,
        error: '',
      };

      try {
        let responseJson;
        let httpStatus = 200;

        if (this.mockHandler) {
          const mockRes = await this.mockHandler({ method, path, url, body, headers, attempt });
          httpStatus = mockRes.httpStatus || 200;
          responseJson = mockRes.body;
        } else {
          // Live fetch with AbortSignal timeout
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), this.timeoutMs);
          try {
            const resp = await fetch(url, {
              method,
              headers: {
                'Content-Type': 'application/json',
                ...headers,
              },
              body: body ? JSON.stringify(body) : undefined,
              signal: controller.signal,
            });
            clearTimeout(timer);
            httpStatus = resp.status;
            responseJson = await resp.json();
          } catch (fetchErr) {
            clearTimeout(timer);
            throw fetchErr;
          }
        }

        callLog.http_status = httpStatus;
        callLog.duration_ms = Date.now() - startTime;
        callLog.response_body = truncateForLog(JSON.stringify(redactSensitive(responseJson)));
        this.portalCalls.push(callLog);

        if (this.db) {
          try {
            recordStatutoryPortalCall(this.db, {
              jobId: this.jobId || 0,
              direction: callLog.direction,
              method: callLog.method,
              url: callLog.url,
              requestBody: callLog.request_body,
              responseBody: callLog.response_body,
              httpStatus: callLog.http_status,
              durationMs: callLog.duration_ms,
              error: '',
            });
          } catch {
            // Non-fatal
          }
        }

        if (httpStatus >= 400 && httpStatus < 500) {
          // 4xx is NOT retryable
          const firstErr = responseJson?.errorDetails?.[0];
          const portalMsg = firstErr?.errorMessage || responseJson?.message || responseJson?.error || 'Client rejection';
          const portalCode = firstErr?.errorCode || responseJson?.errorCode || 'PORTAL_CLIENT_ERROR';
          throw new StatutoryPortalError({
            message: `Portal request failed with HTTP ${httpStatus}: ${portalMsg}`,
            httpStatus,
            portalCode,
            portalMessage: portalMsg,
            fieldErrors: responseJson?.errorDetails || [],
            retryable: false,
          });
        }

        if (httpStatus >= 500) {
          throw new StatutoryPortalError({
            message: `Portal server error HTTP ${httpStatus}`,
            httpStatus,
            retryable: true,
          });
        }

        return responseJson;
      } catch (err) {
        callLog.duration_ms = Date.now() - startTime;
        callLog.error = err.message;
        this.portalCalls.push(callLog);
        if (this.db) {
          try {
            recordStatutoryPortalCall(this.db, {
              jobId: this.jobId || 0,
              direction: callLog.direction,
              method: callLog.method,
              url: callLog.url,
              requestBody: callLog.request_body,
              responseBody: callLog.response_body,
              httpStatus: callLog.http_status,
              durationMs: callLog.duration_ms,
              error: err.message,
            });
          } catch {
            // Non-fatal
          }
        }
        lastError = err;

        if (err instanceof StatutoryPortalError && !err.retryable) {
          throw err;
        }

        if (attempt >= maxAttempts) {
          break;
        }

        // Exponential backoff: 200ms, 400ms...
        const backoffMs = Math.pow(2, attempt) * 100;
        await new Promise(r => setTimeout(r, backoffMs));
      }
    }

    throw lastError || new StatutoryPortalError({
      message: `Failed after ${maxAttempts} attempts`,
      retryable: false,
    });
  }
}

module.exports = {
  StatutoryPortalClient,
  StatutoryPortalError,
};
