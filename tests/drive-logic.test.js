'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const {
  createPkcePair,
  buildAuthUrl,
  parseTokenResponse,
  validateIdTokenClaims,
  snapshotName,
  proposalName,
  isSnapshotFile,
  isProposalFile,
  proposalStatus,
  sortSnapshotsNewestFirst,
  sortProposalsNewestFirst,
  selectPruneIds,
  detectConflict,
  buildMultipartBody,
  mapDriveError,
  DRIVE_SCOPES,
} = require('../src/main/services/drive/drive-logic');

test('PKCE challenge is the SHA-256 of the verifier', () => {
  const { verifier, challenge } = createPkcePair();
  assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
  const expected = crypto.createHash('sha256').update(verifier).digest('base64url');
  assert.equal(challenge, expected);
});

test('authorization URL carries PKCE, offline access and the Drive scope', () => {
  const url = new URL(
    buildAuthUrl({
      clientId: 'client.apps.googleusercontent.com',
      redirectUri: 'http://127.0.0.1:49152/oauth2callback',
      codeChallenge: 'challenge',
      state: 'state-1',
      loginHint: 'owner@example.com',
    })
  );

  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('client_id'), 'client.apps.googleusercontent.com');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.ok(url.searchParams.get('prompt').includes('select_account'));
  assert.ok(url.searchParams.get('prompt').includes('consent'));
  assert.equal(url.searchParams.get('login_hint'), 'owner@example.com');
  assert.ok(url.searchParams.get('scope').includes(DRIVE_SCOPES[DRIVE_SCOPES.length - 1]));
});

test('token responses require a refresh token on first consent', () => {
  assert.throws(
    () => parseTokenResponse({ access_token: 'a', expires_in: 3600 }, { requireRefresh: true }),
    (err) => err.code === 'E_DRIVE_OAUTH'
  );

  const tokens = parseTokenResponse(
    { access_token: 'a', refresh_token: 'r', expires_in: 3600, id_token: 'x.y.z' },
    { requireRefresh: true, now: 1000 }
  );
  assert.equal(tokens.refreshToken, 'r');
  assert.equal(tokens.expiresAt, 1000 + 3600 * 1000);
});

test('ID token claims are checked for issuer, audience and expiry', () => {
  const claims = {
    iss: 'https://accounts.google.com',
    aud: 'client-id',
    exp: 2000,
    sub: '123',
  };
  assert.equal(validateIdTokenClaims(claims, { clientId: 'client-id', now: 1000 }).sub, '123');
  assert.throws(
    () => validateIdTokenClaims(claims, { clientId: 'other-client', now: 1000 }),
    /different application/
  );
  assert.throws(() => validateIdTokenClaims(claims, { clientId: 'client-id', now: 3_000_000 }), /expired/);
});

test('snapshot names are filesystem-safe and sortable', () => {
  const name = snapshotName(new Date('2026-10-25T10:11:12.345Z'));
  assert.match(name, /^invoix-\d{8}-\d{6}-\d{3}\.invb$/);
  assert.equal(name, 'invoix-20261025-101112-345.invb');
});

test('snapshots are sorted by Drive createdTime, newest first', () => {
  const files = [
    { id: 'old', createdTime: '2026-01-01T00:00:00Z', appProperties: { app: 'invoix', kind: 'snapshot' } },
    { id: 'new', createdTime: '2026-03-01T00:00:00Z', appProperties: { app: 'invoix', kind: 'snapshot' } },
    { id: 'mid', createdTime: '2026-02-01T00:00:00Z', appProperties: { app: 'invoix', kind: 'snapshot' } },
    { id: 'foreign', createdTime: '2026-04-01T00:00:00Z', appProperties: { app: 'other', kind: 'snapshot' } },
  ];
  assert.deepEqual(
    sortSnapshotsNewestFirst(files).map((file) => file.id),
    ['new', 'mid', 'old']
  );
});

test('retention keeps the newest ten snapshots', () => {
  const files = Array.from({ length: 14 }, (_, index) => ({
    id: `f${index}`,
    createdTime: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
    appProperties: { app: 'invoix', kind: 'snapshot' },
  }));
  const prune = selectPruneIds(files, 10);
  assert.equal(prune.length, 4);
  assert.deepEqual(prune.sort(), ['f0', 'f1', 'f2', 'f3']);
});

test('conflict detection handles first backup, other devices and remote edits', () => {
  const snapshot = (id, deviceId, revision) => ({
    id,
    headRevisionId: revision,
    createdTime: '2026-10-25T10:00:00Z',
    appProperties: { app: 'invoix', kind: 'snapshot', deviceId },
  });

  assert.equal(detectConflict({ state: {}, newest: null, deviceId: 'me' }), null);

  const other = detectConflict({ state: {}, newest: snapshot('a', 'other', 'r1'), deviceId: 'me' });
  assert.equal(other.reason, 'other-device');

  const same = detectConflict({
    state: { lastFileId: 'a', lastRevisionId: 'r1' },
    newest: snapshot('a', 'me', 'r1'),
    deviceId: 'me',
  });
  assert.equal(same, null);

  const changed = detectConflict({
    state: { lastFileId: 'a', lastRevisionId: 'r1' },
    newest: snapshot('a', 'me', 'r2'),
    deviceId: 'me',
  });
  assert.equal(changed.reason, 'remote-change');

  const replaced = detectConflict({
    state: { lastFileId: 'a', lastRevisionId: 'r1' },
    newest: snapshot('b', 'me', 'r9'),
    deviceId: 'me',
  });
  assert.equal(replaced.reason, 'other-device');
});

test('multipart upload body includes metadata and payload', () => {
  const content = Buffer.from('payload');
  const { body, contentType } = buildMultipartBody({ name: 'x.invb' }, content, 'BOUNDARY');
  const text = body.toString('latin1');
  assert.equal(contentType, 'multipart/related; boundary=BOUNDARY');
  assert.ok(text.includes('"name":"x.invb"'));
  assert.ok(text.includes('Content-Type: application/octet-stream'));
  assert.ok(body.includes(content));
  assert.ok(text.endsWith('--BOUNDARY--\r\n'));
});

test('Drive errors map to actionable codes', () => {
  assert.equal(mapDriveError(401, {}).code, 'E_DRIVE_REAUTH');
  assert.equal(mapDriveError(429, {}).code, 'E_DRIVE_RATE_LIMIT');
  assert.equal(
    mapDriveError(403, { error: { message: 'The user has exceeded their Drive storage quota' } }).code,
    'E_DRIVE_QUOTA'
  );
  assert.equal(mapDriveError(503, {}).code, 'E_DRIVE_NETWORK');
});

test('proposal file naming and state helpers (§Phase 5c)', () => {
  const ts = new Date('2026-10-26T14:30:00.000Z');
  const pendingName = proposalName(ts, 'web', 'pending');
  assert.equal(pendingName, 'invoix-proposal-20261026-143000-000-web.invb');

  const acceptedName = proposalName(ts, 'web', 'accepted');
  assert.equal(acceptedName, 'invoix-proposal-20261026-143000-000-web.accepted.invb');

  const rejectedName = proposalName(ts, 'web', 'rejected');
  assert.equal(rejectedName, 'invoix-proposal-20261026-143000-000-web.rejected.invb');

  const pendingFile = { id: 'p1', name: pendingName, appProperties: { app: 'invoix', kind: 'proposal' } };
  const acceptedFile = { id: 'p2', name: acceptedName, appProperties: { app: 'invoix', kind: 'proposal', status: 'accepted' } };
  const rejectedFile = { id: 'p3', name: rejectedName, appProperties: { app: 'invoix', kind: 'proposal', status: 'rejected' } };
  const headSnapshot = { id: 's1', name: 'invoix-20261026-100000-000.invb', appProperties: { app: 'invoix', kind: 'snapshot' } };

  assert.equal(isProposalFile(pendingFile), true);
  assert.equal(isProposalFile(acceptedFile), true);
  assert.equal(isProposalFile(rejectedFile), true);
  assert.equal(isProposalFile(headSnapshot), false);

  // Crucial: snapshots must NOT include proposals
  assert.equal(isSnapshotFile(pendingFile), false);
  assert.equal(isSnapshotFile(acceptedFile), false);
  assert.equal(isSnapshotFile(rejectedFile), false);
  assert.equal(isSnapshotFile(headSnapshot), true);

  assert.equal(proposalStatus(pendingFile), 'pending');
  assert.equal(proposalStatus(acceptedFile), 'accepted');
  assert.equal(proposalStatus(rejectedFile), 'rejected');

  const sorted = sortProposalsNewestFirst([
    { id: 'old', createdTime: '2026-01-01T00:00:00Z', name: 'invoix-proposal-1-web.invb', appProperties: { app: 'invoix', kind: 'proposal' } },
    { id: 'new', createdTime: '2026-03-01T00:00:00Z', name: 'invoix-proposal-2-web.invb', appProperties: { app: 'invoix', kind: 'proposal' } },
  ]);
  assert.deepEqual(sorted.map((f) => f.id), ['new', 'old']);
});
