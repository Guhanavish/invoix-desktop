'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Set isolated profile path before loading sync-service
const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-auth-test-'));
process.env.INVOIX_USER_DATA = testUserData;

const syncService = require('../src/main/services/sync-service');

test('syncService: handoffGoogleIdToken rejects empty or missing token', async () => {
  const r1 = await syncService.handoffGoogleIdToken('');
  assert.equal(r1.success, false);
  assert.match(r1.error, /no id token/i);

  const r2 = await syncService.handoffGoogleIdToken(null);
  assert.equal(r2.success, false);
  assert.match(r2.error, /no id token/i);
});

test('syncService: handoffGoogleIdToken handles NEEDS_USER_ID (409) for new Google accounts', async () => {
  const mockFetch = async (url, opts) => {
    if (url.includes('/api/auth/google')) {
      const body = JSON.parse(opts.body);
      assert.equal(body.id_token, 'mock-new-google-token');
      return {
        ok: false,
        status: 409,
        json: async () => ({
          success: false,
          code: 'NEEDS_USER_ID',
          suggestedUserId: 'rahul-sharma',
          email: 'rahul@example.com',
          name: 'Rahul Sharma',
          error: 'Pick a user id to finish creating your Google account.',
        }),
      };
    }
    throw new Error('Unexpected URL: ' + url);
  };

  const res = await syncService.handoffGoogleIdToken('mock-new-google-token', {
    fetchImpl: mockFetch,
  });

  assert.equal(res.success, false);
  assert.equal(res.code, 'NEEDS_USER_ID');
  assert.equal(res.suggestedUserId, 'rahul-sharma');
  assert.equal(res.email, 'rahul@example.com');
  assert.equal(res.name, 'Rahul Sharma');
});

test('syncService: handoffGoogleIdToken completes login for existing account', async () => {
  let googleCalled = false;
  let meCalled = false;

  const mockFetch = async (url, opts) => {
    if (url.includes('/api/auth/google')) {
      googleCalled = true;
      const body = JSON.parse(opts.body);
      assert.equal(body.id_token, 'valid-google-jwt-token');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          token: 'mock-web-jwt-token-xyz',
          user: {
            userId: 'acme-corp',
            email: 'billing@acme.com',
            name: 'Acme Corp Admin',
          },
        }),
      };
    }
    if (url.includes('/api/auth/me')) {
      meCalled = true;
      assert.equal(opts.headers.Authorization, 'Bearer mock-web-jwt-token-xyz');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          user: {
            userId: 'acme-corp',
            email: 'billing@acme.com',
            name: 'Acme Corp Admin',
          },
        }),
      };
    }
    throw new Error('Unexpected URL: ' + url);
  };

  const res = await syncService.handoffGoogleIdToken('valid-google-jwt-token', {
    remember: true,
    fetchImpl: mockFetch,
  });

  assert.equal(res.success, true);
  assert.equal(googleCalled, true);
  assert.equal(meCalled, true);
  assert.equal(res.status.loggedIn, true);
  assert.equal(res.status.username, 'acme-corp');
  assert.equal(res.status.authMethod, 'google');
  assert.equal(res.status.email, 'billing@acme.com');

  const liveConfig = syncService.loadConfig();
  assert.equal(liveConfig.token, 'mock-web-jwt-token-xyz');
  assert.equal(liveConfig.username, 'acme-corp');
});

test('syncService: handoffGoogleIdToken handles network errors gracefully without crashing', async () => {
  const failingFetch = async () => {
    const err = new Error('fetch failed: connect ECONNREFUSED 127.0.0.1:3000');
    err.code = 'ECONNREFUSED';
    throw err;
  };

  const res = await syncService.handoffGoogleIdToken('any-token', {
    fetchImpl: failingFetch,
  });

  assert.equal(res.success, false);
  assert.match(res.error, /could not reach the web portal/i);
});

test('cleanup isolated profile', () => {
  try {
    fs.rmSync(testUserData, { recursive: true, force: true });
  } catch (e) {}
});
