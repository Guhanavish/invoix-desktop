'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-auth-test-'));
process.env.INVOIX_USER_DATA = testUserData;
process.env.INVOIX_DB_KEY = 'test-auth-isolation-key';

const database = require('../src/main/database');
const syncService = require('../src/main/services/sync-service');

test('Desktop Guest Mode, Google-Only Identity & Shared-PC Isolation (§4)', async (t) => {
  await database.initDatabase();

  t.after(() => {
    database.closeDatabase();
    try { fs.rmSync(testUserData, { recursive: true, force: true }); } catch (_) {}
  });

  await t.test('1. First-run starts unset; Continue offline enables full guest workspace', async () => {
    syncService.resetConfigForTests();
    const st0 = syncService.getStatus();
    assert.equal(st0.mode, 'unset');
    assert.equal(st0.loggedIn, false);
    assert.equal(st0.localWorkspaceAvailable, true);

    const res = await syncService.continueOffline({ databaseImpl: database });
    assert.equal(res.success, true);
    assert.equal(res.mode, 'guest');
    assert.equal(res.status.isGuest, true);
    assert.equal(res.status.loggedIn, false);
    assert.equal(res.status.driveAuthorized, false);
    assert.equal(res.status.vaultUnlocked, false);
    assert.equal(res.status.headLoaded, false);

    // Guest can write local companies & invoices
    const db = database.getDatabase();
    db.prepare('INSERT INTO company (name, gstin) VALUES (?, ?)').run('Guest Co', '27GUEST0000A1Z5');
    database.saveDatabase();
    const row = db.prepare("SELECT * FROM company WHERE name = 'Guest Co'").get();
    assert.ok(row && row.id);
  });

  await t.test('2. Returning guest reopens local workspace directly without login prompt', () => {
    syncService.resetConfigForTests();
    const st = syncService.getStatus();
    assert.equal(st.mode, 'guest');
    assert.equal(st.enteredWorkspace, true);
    const db = database.getDatabase();
    const row = db.prepare("SELECT * FROM company WHERE name = 'Guest Co'").get();
    assert.ok(row, 'Returning guest keeps their local company');
  });

  await t.test('3. Linking guest data to Google with remote books prompts explicit choice (never clobbers silently)', async () => {
    const res = await syncService.googleLogin(true, {
      authorizeOnly: true,
      hasRemoteDriveBooks: true,
      authorizeFn: async () => ({
        accessToken: 'at-1',
        refreshToken: 'rt-1',
        claims: { sub: 'sub-user-A', email: 'a@example.com', name: 'Alice' },
      }),
      databaseImpl: database,
    });
    assert.equal(res.success, true);
    assert.equal(res.needsWorkspaceLinkChoice, true);
    assert.equal(res.pendingLinkChoice.candidateSub, 'sub-user-A');

    const chosen = await syncService.resolveWorkspaceLinkChoice('link-local', { databaseImpl: database });
    assert.equal(chosen.success, true);
    assert.equal(chosen.status.boundSub, 'sub-user-A');
    assert.equal(chosen.status.googleSignedIn, true);
  });

  await t.test('4. Shared PC: Guest never implicitly unlocks signed-in User A workspace', async () => {
    await syncService.logout({ revokeDrive: false });
    const stOut = syncService.getStatus();
    assert.equal(stOut.mode, 'unset');
    assert.equal(stOut.boundSub, 'sub-user-A');

    const guestRes = await syncService.continueOffline({ databaseImpl: database });
    assert.equal(guestRes.success, true);
    assert.equal(guestRes.status.activeDbFile, 'guest-einvoice.db.enc');
    const guestDb = database.getDatabase();
    const leaked = guestDb.prepare("SELECT * FROM company WHERE name = 'Guest Co'").get();
    assert.equal(leaked || null, null, 'Guest on shared PC MUST NOT read signed-in User A companies');
  });

  await t.test('5. Different Google sub B gets isolated workspace (never keyed solely by email)', async () => {
    const resB = await syncService.googleLogin(true, {
      authorizeOnly: true,
      authorizeFn: async () => ({
        accessToken: 'at-2',
        refreshToken: 'rt-2',
        claims: { sub: 'sub-user-B', email: 'a@example.com', name: 'User B Same Email' },
      }),
      databaseImpl: database,
    });
    assert.equal(resB.success, true);
    assert.notEqual(resB.status.activeDbFile, 'einvoice.db.enc');
    assert.match(resB.status.activeDbFile, /^workspace-/);
    const dbB = database.getDatabase();
    const fromA = dbB.prepare("SELECT * FROM company WHERE name = 'Guest Co'").get();
    assert.equal(fromA || null, null, 'Different Google sub cannot open User A books even with same email');
  });

  await t.test('6. remember=false keeps session in memory only and scrubs disk persistence across reload', async () => {
    const r = await syncService.googleLogin(false, {
      authorizeOnly: true,
      authorizeFn: async () => ({
        accessToken: 'at-3',
        refreshToken: 'rt-3',
        claims: { sub: 'sub-user-A', email: 'a@example.com', name: 'Alice' },
      }),
      databaseImpl: database,
    });
    assert.equal(r.success, true);
    assert.equal(syncService.getStatus().googleSignedIn, true);
    assert.equal(syncService.getStatus().rememberMe, false);

    // Verify sync-config.json on disk contains NO persisted session sub when remember=false
    const onDisk = JSON.parse(fs.readFileSync(path.join(testUserData, 'sync-config.json'), 'utf8'));
    assert.equal(onDisk.mode, 'unset');
    assert.equal(onDisk.googleSub, null);

    syncService.resetConfigForTests();
    assert.equal(syncService.getStatus().googleSignedIn, false, 'Restart with remember=false clears sign-in');
  });

  await t.test('7. Legacy password / server ID-token handoff return retired errors', async () => {
    const pw = await syncService.loginWithPassword({ username: 'x', password: 'y' });
    assert.equal(pw.success, false);
    assert.equal(pw.retired, true);
    const idt = await syncService.handoffGoogleIdToken('tok');
    assert.equal(idt.success, false);
    assert.equal(idt.retired, true);
  });
});
