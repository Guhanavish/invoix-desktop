'use strict';

/**
 * Minimal Google Drive v3 client for the backup engine.
 *
 * Only the handful of calls Invoix needs are implemented, using the global
 * `fetch` that ships with Electron's Node runtime. No googleapis dependency.
 */

const {
  BACKUP_FOLDER_NAME,
  buildMultipartBody,
  mapDriveError,
  isSnapshotFile,
  isProposalFile,
} = require('./drive-logic');

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FILE_FIELDS = 'id,name,createdTime,modifiedTime,size,headRevisionId,appProperties';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 45 * 1000;
const RETRY_DELAYS_MS = [500, 1500];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeQueryValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function driveError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

class DriveClient {
  /**
   * @param {object} options
   * @param {(forceRefresh?: boolean) => Promise<string>} options.getAccessToken
   * @param {typeof fetch} [options.fetchImpl]
   */
  constructor({ getAccessToken, fetchImpl } = {}) {
    if (typeof getAccessToken !== 'function') {
      throw new Error('DriveClient requires a getAccessToken function.');
    }
    this.getAccessToken = getAccessToken;
    this.fetchImpl = fetchImpl || fetch;
  }

  async request(url, { method = 'GET', body, headers = {}, allowAuthRetry = true } = {}) {
    let lastError = null;

    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      let token;
      try {
        token = await this.getAccessToken(false);
      } catch (err) {
        throw err;
      }
      if (!token) throw driveError('E_DRIVE_NOT_CONNECTED', 'Connect Google Drive first.');

      let response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...headers,
          },
          body,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (err) {
        lastError = driveError(
          'E_DRIVE_NETWORK',
          'Could not reach Google Drive. Check your internet connection.'
        );
        if (attempt < RETRY_DELAYS_MS.length) {
          await sleep(RETRY_DELAYS_MS[attempt]);
          continue;
        }
        throw lastError;
      }

      if (response.status === 401 && allowAuthRetry) {
        // Force one token refresh, then retry exactly once.
        try {
          const fresh = await this.getAccessToken(true);
          if (fresh) {
            return this.request(url, { method, body, headers, allowAuthRetry: false });
          }
        } catch (err) {
          throw err;
        }
        throw driveError('E_DRIVE_REAUTH', 'Google Drive access expired. Reconnect your Google account.');
      }

      if (response.status === 204) return null;

      let payload = null;
      const text = await response.text().catch(() => '');
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch (e) {
          payload = null;
        }
      }

      if (response.ok) return payload;

      const retryable =
        response.status === 429 ||
        response.status === 500 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504;
      if (retryable && attempt < RETRY_DELAYS_MS.length) {
        lastError = mapDriveError(response.status, payload, 'Google Drive is busy.');
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }

      throw mapDriveError(response.status, payload);
    }

    throw lastError || driveError('E_DRIVE_NETWORK', 'Could not reach Google Drive.');
  }

  /** Find (or create) the folder Invoix owns. */
  async ensureFolder() {
    const appQuery =
      "mimeType = '" +
      FOLDER_MIME +
      "' and trashed = false and appProperties has { key='app' and value='invoix' }";
    const byApp = await this.request(
      `${DRIVE_API}/files?q=${encodeURIComponent(appQuery)}&fields=${encodeURIComponent(
        `files(${FILE_FIELDS})`
      )}&pageSize=10&spaces=drive`
    );
    const found = (byApp && byApp.files) || [];
    if (found.length > 0) return found[0];

    const byName = await this.request(
      `${DRIVE_API}/files?q=${encodeURIComponent(
        `mimeType = '${FOLDER_MIME}' and name = '${escapeQueryValue(BACKUP_FOLDER_NAME)}' and trashed = false`
      )}&fields=${encodeURIComponent(`files(${FILE_FIELDS})`)}&pageSize=10&spaces=drive`
    );
    const named = (byName && byName.files) || [];
    if (named.length > 0) return named[0];

    return this.request(`${DRIVE_API}/files?fields=${encodeURIComponent(FILE_FIELDS)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({
        name: BACKUP_FOLDER_NAME,
        mimeType: FOLDER_MIME,
        appProperties: { app: 'invoix', kind: 'folder' },
      }),
    });
  }

  /** List every file in the Invoix folder (snapshots, key files, proposals). */
  async listFolderFiles(folderId) {
    if (!folderId) throw driveError('E_DRIVE_NOT_CONFIGURED', 'The Drive backup folder is missing.');

    const files = [];
    let pageToken = null;
    let pages = 0;

    do {
      const params = new URLSearchParams({
        q: `'${escapeQueryValue(folderId)}' in parents and trashed = false`,
        fields: `nextPageToken,files(${FILE_FIELDS})`,
        pageSize: '100',
        orderBy: 'createdTime desc',
        spaces: 'drive',
      });
      if (pageToken) params.set('pageToken', pageToken);
      const page = await this.request(`${DRIVE_API}/files?${params.toString()}`);
      if (page && Array.isArray(page.files)) files.push(...page.files);
      pageToken = page && page.nextPageToken ? page.nextPageToken : null;
      pages += 1;
    } while (pageToken && pages < 10);

    return files;
  }

  /** List only Invoix `.invb` snapshots; key files and proposals are excluded. */
  async listSnapshots(folderId) {
    const files = await this.listFolderFiles(folderId);
    return files.filter(isSnapshotFile);
  }

  async uploadSnapshot({ folderId, name, buffer, appProperties }) {
    if (!folderId) throw driveError('E_DRIVE_NOT_CONFIGURED', 'The Drive backup folder is missing.');
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw driveError('E_BACKUP_EMPTY', 'There is no backup data to upload.');
    }

    const metadata = {
      name,
      parents: [folderId],
      mimeType: 'application/octet-stream',
      appProperties,
    };
    const { body, contentType } = buildMultipartBody(metadata, buffer);

    return this.request(
      `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body,
      }
    );
  }

  async uploadKeyFile({ folderId, name, buffer, appProperties }) {
    return this.uploadJsonFile({ folderId, name, buffer, appProperties });
  }

  async uploadJsonFile({ folderId, name, buffer, appProperties }) {
    if (!folderId) throw driveError('E_DRIVE_NOT_CONFIGURED', 'The Drive backup folder is missing.');
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw driveError('E_KEY_FILE_FORMAT', 'There is no sync-key data to upload.');
    }

    const metadata = {
      name,
      parents: [folderId],
      mimeType: 'application/json',
      appProperties,
    };
    const { body, contentType } = buildMultipartBody(metadata, buffer);

    return this.request(
      `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body,
      }
    );
  }

  /** Replace the contents of an existing key file in place (keeps its id). */
  async updateFileContent(fileId, buffer, mimeType = 'application/json') {
    if (!fileId) throw driveError('E_DRIVE_NOT_FOUND', 'The file was not found in Google Drive.');
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw driveError('E_KEY_FILE_FORMAT', 'There is no data to upload.');
    }
    return this.request(
      `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=${encodeURIComponent(
        FILE_FIELDS
      )}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': mimeType },
        body: buffer,
      }
    );
  }

  /** Update file metadata (e.g. rename or update appProperties). */
  async renameFile(fileId, newName, appProperties = {}) {
    if (!fileId) throw driveError('E_DRIVE_NOT_FOUND', 'The file was not found in Google Drive.');
    return this.request(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({
          name: newName,
          appProperties,
        }),
      }
    );
  }

  /** List proposals in the folder (§Phase 5c). */
  async listProposals(folderId) {
    const files = await this.listFolderFiles(folderId);
    return files.filter(isProposalFile);
  }

  /** Upload an encrypted proposal envelope to Drive. */
  async uploadProposal({ folderId, name, buffer, appProperties = {} }) {
    if (!folderId) throw driveError('E_DRIVE_NOT_CONFIGURED', 'The Drive backup folder is missing.');
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw driveError('E_BACKUP_EMPTY', 'There is no proposal data to upload.');
    }

    const metadata = {
      name,
      parents: [folderId],
      mimeType: 'application/octet-stream',
      appProperties: {
        app: 'invoix',
        kind: 'proposal',
        status: 'pending',
        ...appProperties,
      },
    };
    const { body, contentType } = buildMultipartBody(metadata, buffer);

    return this.request(
      `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body,
      }
    );
  }

  async downloadFile(fileId, { label = 'file' } = {}) {
    if (!fileId) throw driveError('E_DRIVE_NOT_FOUND', 'Choose a file to download.');

    const response = await this.requestRaw(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`,
      { method: 'GET' }
    );

    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > MAX_DOWNLOAD_BYTES) {
      throw driveError('E_DRIVE_TOO_LARGE', `That ${label} is too large to open.`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_DOWNLOAD_BYTES) {
      throw driveError('E_DRIVE_TOO_LARGE', `That ${label} is too large to open.`);
    }
    if (buffer.length === 0) {
      throw driveError('E_BACKUP_FORMAT', `The ${label} in Google Drive is empty.`);
    }
    return buffer;
  }

  async downloadSnapshot(fileId) {
    return this.downloadFile(fileId, { label: 'backup' });
  }

  /** Raw request used for binary downloads. */
  async requestRaw(url, { method = 'GET', headers = {}, allowAuthRetry = true } = {}) {
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      const token = await this.getAccessToken(attempt > 0 && allowAuthRetry);
      if (!token) throw driveError('E_DRIVE_NOT_CONNECTED', 'Connect Google Drive first.');

      let response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers: { Authorization: `Bearer ${token}`, ...headers },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (err) {
        if (attempt < RETRY_DELAYS_MS.length) {
          await sleep(RETRY_DELAYS_MS[attempt]);
          continue;
        }
        throw driveError('E_DRIVE_NETWORK', 'Could not reach Google Drive. Check your internet connection.');
      }

      if (response.status === 401 && allowAuthRetry) {
        await this.getAccessToken(true);
        return this.requestRaw(url, { method, headers, allowAuthRetry: false });
      }
      if (response.ok) return response;

      let payload = null;
      const text = await response.text().catch(() => '');
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch (e) {}
      }
      const retryable = response.status === 429 || response.status >= 500;
      if (retryable && attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      throw mapDriveError(response.status, payload);
    }
    throw driveError('E_DRIVE_NETWORK', 'Could not reach Google Drive.');
  }

  async deleteSnapshot(fileId) {
    if (!fileId) return false;
    try {
      await this.request(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
      return true;
    } catch (err) {
      if (err.code === 'E_DRIVE_NOT_FOUND') return true;
      throw err;
    }
  }

  async getAccount() {
    return this.request(
      `${DRIVE_API}/about?fields=${encodeURIComponent(
        'user(displayName,emailAddress),storageQuota(limit,usage)'
      )}`
    );
  }
}

module.exports = {
  DriveClient,
  DRIVE_API,
  DRIVE_UPLOAD_API,
  FILE_FIELDS,
  MAX_DOWNLOAD_BYTES,
  escapeQueryValue,
};
