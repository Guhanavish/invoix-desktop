'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');

const signer = require('../packages/invoix-core/src/util/update-signer');
const { createUpdateService } = require('../src/main/services/update-service');

// Fixture signatures must use an ephemeral key pair. The production pinned
// public key has no private counterpart in source, by design.
const { privateKey: fixturePrivateKeyObject, publicKey: fixturePublicKeyObject } =
  crypto.generateKeyPairSync('ed25519');
const TEST_FIXTURE_PRIVATE_KEY = fixturePrivateKeyObject.export({ type: 'pkcs8', format: 'pem' });
const TEST_FIXTURE_PUBLIC_KEY = fixturePublicKeyObject.export({ type: 'spki', format: 'pem' });

let deriveUpdateUiState;

function buildPortableZipBuffer(version, { includeResources = true } = {}) {
  const zip = new AdmZip();
  if (includeResources) {
    const rootDir = 'Invoix-win32-x64';
    zip.addFile(`${rootDir}/Invoix.exe`, Buffer.from('FAKE-EXE-BINARY'));
    zip.addFile(
      `${rootDir}/resources/app/package.json`,
      Buffer.from(JSON.stringify({ name: 'invoix-app', version }, null, 2), 'utf8')
    );
  } else {
    zip.addFile('README.txt', Buffer.from('empty package', 'utf8'));
  }
  return zip.toBuffer();
}

function buildMockAsarFile(outPath, pkgJsonObj) {
  const pkgBytes = Buffer.from(JSON.stringify(pkgJsonObj), 'utf8');
  const tree = { files: { 'package.json': { size: pkgBytes.length, offset: '0' } } };
  const jsonBuf = Buffer.from(JSON.stringify(tree), 'utf8');
  const paddedJsonLen = Math.ceil(jsonBuf.length / 4) * 4;
  const headerBuf = Buffer.alloc(16 + paddedJsonLen);
  headerBuf.writeUInt32LE(4, 0);
  headerBuf.writeUInt32LE(8 + paddedJsonLen, 4);
  headerBuf.writeUInt32LE(4 + paddedJsonLen, 8);
  headerBuf.writeUInt32LE(jsonBuf.length, 12);
  jsonBuf.copy(headerBuf, 16);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.concat([headerBuf, pkgBytes]));
}

function makeSignedManifest({
  version,
  zipBuf,
  urlPath = '/pkg.zip',
  channel = 'stable',
  platform = 'win32',
  arch = 'x64',
  mandatory = false,
  notes = 'Release notes',
  extra = {},
  privateKey = TEST_FIXTURE_PRIVATE_KEY,
  sign = true,
  msi = null,
}) {
  const sha = zipBuf ? crypto.createHash('sha256').update(zipBuf).digest('hex') : '0'.repeat(64);
  const manifest = {
    version,
    latest: version,
    channel,
    platform,
    arch,
    mandatory,
    notes,
    publishedAt: '2026-11-25T10:00:00.000Z',
    zip: zipBuf
      ? {
          name: `Invoix-v${version}.zip`,
          url: urlPath,
          size: zipBuf.length,
          sha256: sha,
          version,
          platform,
          arch,
        }
      : null,
    exe: { name: `Invoix Setup ${version}.exe`, size: 100, sha256: 'a'.repeat(64) },
    ...(msi ? { msi } : {}),
    ...extra,
  };
  manifest.files = { zip: manifest.zip, exe: manifest.exe, msi: manifest.msi || null };
  if (sign) {
    manifest.signature = signer.signManifest(manifest, privateKey);
  }
  return manifest;
}

async function createFixtureServer(handler) {
  const srv = http.createServer(handler);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => srv.close(resolve)),
  };
}

function makeTestEnv(version, opts = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-upd-suite-'));
  const userDataDir = path.join(base, 'userData');
  const tmpRoot = path.join(base, 'tmp');
  const appDir = path.join(base, 'app');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(tmpRoot, { recursive: true });
  fs.mkdirSync(appDir, { recursive: true });
  // Seed dummy non-empty einvoice.db so safety backup succeeds when expected
  fs.writeFileSync(path.join(userDataDir, 'einvoice.db'), Buffer.from('SQLite-encrypted-placeholder'));
  fs.writeFileSync(path.join(userDataDir, 'keystore.bin'), Buffer.from('dpapi-key-placeholder'));

  const events = [];
  const fakeWin = {
    isDestroyed: () => false,
    webContents: { send: (_ch, payload) => events.push(payload) },
  };
  let launchCount = 0;
  let backupCount = 0;

  const svc = createUpdateService({
    currentVersion: version,
    channel: opts.channel,
    platform: opts.platform || 'win32',
    arch: opts.arch || 'x64',
    packageType: opts.packageType || 'portable',
    feedUrl: opts.feedUrl,
    publicKey: TEST_FIXTURE_PUBLIC_KEY,
    userDataDir,
    tmpRoot,
    appDir,
    exeName: 'Invoix.exe',
    launchUpdater: async () => { launchCount++; },
    createBackup: opts.createBackup || ((v) => {
      backupCount++;
      return { dir: path.join(userDataDir, 'backups', `pre-${v}`), copied: ['einvoice.db'], at: new Date().toISOString(), version: v };
    }),
  });
  svc.setMainWindow(fakeWin);

  return {
    svc,
    base,
    userDataDir,
    tmpRoot,
    appDir,
    events,
    getLaunchCount: () => launchCount,
    getBackupCount: () => backupCount,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

test('Updater Eligibility, Signed Manifest, Embedded Version & Stale Cache Matrix (§9.7)', async (t) => {
  ({ deriveUpdateUiState } = await import('../src/renderer/src/lib/updateState.js'));

  await t.test('Case 1: Installed 2.2.0 vs remote 2.1.5 claiming updateAvailable+mandatory -> refused everywhere', async () => {
    let zipRequests = 0;
    const srv = await createFixtureServer((req, res) => {
      if (req.url.startsWith('/api/version/check')) {
        const z = buildPortableZipBuffer('2.1.5');
        const m = makeSignedManifest({ version: '2.1.5', zipBuf: z, mandatory: true });
        m.updateAvailable = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(m));
      }
      zipRequests++;
      res.writeHead(200);
      res.end(buildPortableZipBuffer('2.1.5'));
    });

    const env = makeTestEnv('2.2.0', { feedUrl: srv.baseUrl });
    try {
      const chk = await env.svc.checkForUpdates();
      assert.equal(chk.available, false);
      assert.equal(chk.eligible, false);
      assert.equal(chk.mandatory, false);
      assert.equal(chk.reason, 'ahead-of-release');

      const st = env.svc.status();
      const ui = deriveUpdateUiState(st);
      assert.equal(ui.canOfferUpdate, false);
      assert.equal(ui.showDownload, false);
      assert.equal(ui.showInstall, false);
      assert.equal(ui.showMandatoryBadge, false);
      // A feed older than the installed app is reported as stale, not as a
      // legitimate "you are ahead" state.
      assert.equal(ui.badge.label, 'update feed is stale (v2.1.5)');

      const dl = await env.svc.downloadUpdate();
      assert.equal(dl.downloaded, false);
      assert.equal(dl.ineligible, true);
      assert.equal(zipRequests, 0, 'Must not transfer ZIP when ineligible');

      await assert.rejects(() => env.svc.applyUpdate(), /No verified newer update ready/);
      assert.equal(env.getLaunchCount(), 0);
      assert.equal(env.getBackupCount(), 0);
    } finally {
      env.cleanup();
      await srv.close();
    }
  });

  await t.test('Case 2: Installed 2.1.5 vs 2.1.5, v2.1.5, 2.1.5+other -> up to date & clears stale state', async () => {
    for (const remoteVer of ['2.1.5', 'v2.1.5', '2.1.5+other']) {
      const z = buildPortableZipBuffer('2.1.5');
      const m = makeSignedManifest({ version: remoteVer, zipBuf: z, mandatory: true });
      const srv = await createFixtureServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(m));
      });
      const env = makeTestEnv('2.1.5', { feedUrl: srv.baseUrl });
      // Seed stale state suggesting an actionable update once existed
      fs.writeFileSync(path.join(env.userDataDir, 'update-state.json'), JSON.stringify({
        currentVersion: '2.1.4',
        latestVersion: '2.1.5',
        mandatory: true,
        dismissedVersion: '2.1.5',
      }));
      try {
        const chk = await env.svc.checkForUpdates();
        assert.equal(chk.available, false);
        assert.equal(chk.reason, 'up-to-date');
        assert.equal(chk.mandatory, false);
        const ui = deriveUpdateUiState(env.svc.status());
        assert.equal(ui.showDownload, false);
        assert.equal(ui.showInstall, false);
        assert.equal(ui.badge.label, 'up to date');
      } finally {
        env.cleanup();
        await srv.close();
      }
    }
  });

  await t.test('Case 3: Installed 2.9.9 vs valid 2.10.0 -> check once, idempotent download once, verify, apply once', async () => {
    const zipBuf = buildPortableZipBuffer('2.10.0');
    const manifest = makeSignedManifest({ version: '2.10.0', zipBuf, mandatory: false, notes: 'Feature update' });
    let checkCalls = 0;
    let zipCalls = 0;
    const srv = await createFixtureServer((req, res) => {
      if (req.url.startsWith('/api/version/check')) {
        checkCalls++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(manifest));
      }
      if (req.url === '/pkg.zip') {
        zipCalls++;
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zipBuf.length });
        return res.end(zipBuf);
      }
      res.writeHead(404).end();
    });

    const env = makeTestEnv('2.9.9', { feedUrl: srv.baseUrl });
    try {
      const [c1, c2] = await Promise.all([env.svc.checkForUpdates(), env.svc.checkForUpdates()]);
      assert.equal(c1.available, true);
      assert.equal(c2.available, true);
      assert.equal(checkCalls, 1, 'Concurrent checks coalesce to 1 network request');

      const uiAvail = deriveUpdateUiState(env.svc.status());
      assert.equal(uiAvail.showDownload, true);
      assert.equal(uiAvail.showInstall, false);

      // Concurrent download calls coalesce, then repeat download reuses cached verified stage
      const [d1, d2] = await Promise.all([env.svc.downloadUpdate(), env.svc.downloadUpdate()]);
      assert.equal(d1.downloaded, true);
      assert.equal(d2.downloaded, true);
      assert.equal(zipCalls, 1, 'Concurrent downloads fetch ZIP only once');

      const d3 = await env.svc.downloadUpdate();
      assert.equal(d3.cached, true);
      assert.equal(zipCalls, 1, 'Cached verified stage does not re-download ZIP');

      const uiReady = deriveUpdateUiState(env.svc.status());
      assert.equal(uiReady.showInstall, true);
      assert.equal(uiReady.showDownload, false);

      const [a1, a2] = await Promise.all([env.svc.applyUpdate(), env.svc.applyUpdate()]);
      assert.equal(a1.applying, true);
      assert.equal(a2.alreadyInProgress, true);
      assert.equal(env.getBackupCount(), 1);
      assert.equal(env.getLaunchCount(), 1);
      assert.ok(env.events.some((e) => e.event === 'update:checked' && e.available === true));
      assert.ok(env.events.some((e) => e.event === 'update:downloaded' && e.version === '2.10.0'));
      assert.ok(env.events.some((e) => e.event === 'update:applying' && e.version === '2.10.0'));
    } finally {
      env.cleanup();
      await srv.close();
    }
  });

  await t.test('Case 4: Installed 2.10.0 vs 2.9.10 -> numeric comparison rejects (no string-sort bug)', async () => {
    const zipBuf = buildPortableZipBuffer('2.9.10');
    const manifest = makeSignedManifest({ version: '2.9.10', zipBuf });
    const srv = await createFixtureServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(manifest));
    });
    const env = makeTestEnv('2.10.0', { feedUrl: srv.baseUrl });
    try {
      const chk = await env.svc.checkForUpdates();
      assert.equal(chk.available, false);
      assert.equal(chk.reason, 'ahead-of-release');
    } finally {
      env.cleanup();
      await srv.close();
    }
  });

  await t.test('Case 5: Installed 2.1.5 on stable vs 2.1.6-beta.1 -> excluded on stable channel', async () => {
    const zipBuf = buildPortableZipBuffer('2.1.6-beta.1');
    const manifest = makeSignedManifest({ version: '2.1.6-beta.1', channel: 'beta', zipBuf });
    const srv = await createFixtureServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(manifest));
    });
    const env = makeTestEnv('2.1.5', { channel: 'stable', feedUrl: srv.baseUrl });
    try {
      const chk = await env.svc.checkForUpdates();
      assert.equal(chk.available, false);
      assert.equal(chk.reason, 'prerelease-excluded');
      const dl = await env.svc.downloadUpdate();
      assert.equal(dl.downloaded, false);
      assert.equal(deriveUpdateUiState(env.svc.status()).showDownload, false);
    } finally {
      env.cleanup();
      await srv.close();
    }
  });

  await t.test('Case 6: Preview beta channel 2.1.6-beta.2 -> 2.1.6-beta.10 -> final 2.1.6', async () => {
    let currentManifest = makeSignedManifest({
      version: '2.1.6-beta.10',
      channel: 'beta',
      zipBuf: buildPortableZipBuffer('2.1.6-beta.10'),
    });
    const srv = await createFixtureServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(currentManifest));
    });

    const env1 = makeTestEnv('2.1.6-beta.2', { channel: 'beta', feedUrl: srv.baseUrl });
    const env2 = makeTestEnv('2.1.6-beta.10', { channel: 'beta', feedUrl: srv.baseUrl });
    try {
      const c1 = await env1.svc.checkForUpdates();
      assert.equal(c1.eligible, true);
      assert.equal(c1.latest, '2.1.6-beta.10');

      currentManifest = makeSignedManifest({
        version: '2.1.6',
        channel: 'stable',
        zipBuf: buildPortableZipBuffer('2.1.6'),
      });
      const c2 = await env2.svc.checkForUpdates();
      assert.equal(c2.eligible, true);
      assert.equal(c2.latest, '2.1.6');
    } finally {
      env1.cleanup();
      env2.cleanup();
      await srv.close();
    }
  });

  await t.test('Case 7: Missing, malformed, wrong-platform, unsigned, corrupt hash & offline -> rejected cleanly', async () => {
    const validZip = buildPortableZipBuffer('2.2.0');
    const scenarios = [
      { label: 'malformed', body: { version: '2.2', zip: { name: 'a.zip', url: '/p.zip', sha256: 'a'.repeat(64) } }, reason: 'invalid-manifest' },
      { label: 'wrong-platform', body: makeSignedManifest({ version: '2.2.0', zipBuf: validZip, platform: 'darwin' }), reason: 'wrong-platform' },
      { label: 'unsigned', body: makeSignedManifest({ version: '2.2.0', zipBuf: validZip, sign: false }), reason: 'invalid-signature' },
      { label: 'missing-artifact', body: makeSignedManifest({ version: '2.2.0', zipBuf: null }), reason: 'no-compatible-artifact' },
    ];

    for (const sc of scenarios) {
      const srv = await createFixtureServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(sc.body));
      });
      const env = makeTestEnv('2.1.5', { feedUrl: srv.baseUrl });
      try {
        const chk = await env.svc.checkForUpdates();
        assert.equal(chk.available, false, `${sc.label} must not offer`);
        assert.equal(chk.reason, sc.reason, `${sc.label} reason`);
        const dl = await env.svc.downloadUpdate();
        assert.equal(dl.downloaded, false, `${sc.label} must refuse download`);
      } finally {
        env.cleanup();
        await srv.close();
      }
    }

    // Corrupt ZIP payload at download time
    const goodZip = buildPortableZipBuffer('2.2.0');
    const manifest = makeSignedManifest({ version: '2.2.0', zipBuf: goodZip });
    const srvCorrupt = await createFixtureServer((req, res) => {
      if (req.url.startsWith('/api/version/check')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(manifest));
      }
      res.writeHead(200);
      res.end(Buffer.from('CORRUPTED-BYTES'));
    });
    const envCorrupt = makeTestEnv('2.1.5', { feedUrl: srvCorrupt.baseUrl });
    try {
      await assert.rejects(() => envCorrupt.svc.downloadUpdate(), /E_UPDATE_SIGNATURE/);
      assert.equal(envCorrupt.svc.status().ready, false);
    } finally {
      envCorrupt.cleanup();
      await srvCorrupt.close();
    }

    // Server offline
    const envOff = makeTestEnv('2.1.5', { feedUrl: 'http://127.0.0.1:1' });
    try {
      const chk = await envOff.svc.checkForUpdates();
      assert.equal(chk.available, false);
      assert.equal(chk.reason, 'could-not-check');
      assert.equal(deriveUpdateUiState(envOff.svc.status()).badge.label, 'could not check');
    } finally {
      envOff.cleanup();
    }
  });

  await t.test('Case 8: Cached "ready" 2.1.5 when installed 2.2.0 + untrusted outside stagedPath protection', async () => {
    const env = makeTestEnv('2.2.0', { feedUrl: 'http://127.0.0.1:1' });
    const staleDir = path.join(env.tmpRoot, 'invoix-update-2.1.5', 'staged');
    fs.mkdirSync(path.join(staleDir, 'resources', 'app'), { recursive: true });
    fs.writeFileSync(path.join(staleDir, 'resources', 'app', 'package.json'), JSON.stringify({ version: '2.1.5' }));
    const zipBuf = buildPortableZipBuffer('2.1.5');
    const staleManifest = makeSignedManifest({ version: '2.1.5', zipBuf, mandatory: true });

    // 8a: Owned stale dir gets cleaned & disarmed
    fs.writeFileSync(path.join(env.userDataDir, 'update-state.json'), JSON.stringify({
      currentVersion: '2.1.4',
      downloadedVersion: '2.1.5',
      stagedPath: staleDir,
      stagedManifest: staleManifest,
      latestVersion: '2.1.5',
      mandatory: true,
    }));
    try {
      const st = env.svc.status();
      assert.equal(st.ready, false);
      assert.equal(st.downloadedVersion, null);
      assert.equal(st.mandatory, false);
      assert.equal(fs.existsSync(path.join(env.tmpRoot, 'invoix-update-2.1.5')), false, 'Owned stale temp dir cleaned');
      await assert.rejects(() => env.svc.applyUpdate(), /No verified newer update ready/);
      assert.equal(env.getBackupCount(), 0);
      assert.equal(env.getLaunchCount(), 0);

      // 8b: Untrusted outside path in tampered state MUST NOT be deleted recursively!
      const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-outside-victim-'));
      fs.writeFileSync(path.join(outsideDir, 'keep.txt'), 'precious');
      fs.writeFileSync(path.join(env.userDataDir, 'update-state.json'), JSON.stringify({
        currentVersion: '2.2.0',
        downloadedVersion: '2.9.0',
        stagedPath: outsideDir,
        stagedManifest: makeSignedManifest({ version: '2.9.0', zipBuf }),
      }));
      const st2 = env.svc.status();
      assert.equal(st2.ready, false);
      assert.ok(fs.existsSync(path.join(outsideDir, 'keep.txt')), 'Untrusted path outside invoix-update-* MUST NOT be deleted');
      fs.rmSync(outsideDir, { recursive: true, force: true });
    } finally {
      env.cleanup();
    }
  });

  await t.test('Case 9: Manifest 2.2.0 whose ZIP embeds 2.1.4 (or empty stage / app.asar check)', async () => {
    const mismatchedZip = buildPortableZipBuffer('2.1.4');
    const badManifest = makeSignedManifest({ version: '2.2.0', zipBuf: mismatchedZip });
    const srvMismatch = await createFixtureServer((req, res) => {
      if (req.url.startsWith('/api/version/check')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(badManifest));
      }
      res.writeHead(200);
      res.end(mismatchedZip);
    });

    const env = makeTestEnv('2.1.5', { feedUrl: srvMismatch.baseUrl });
    try {
      await assert.rejects(() => env.svc.downloadUpdate(), /E_UPDATE_VERSION_MISMATCH/);
      const st = env.svc.status();
      assert.equal(st.ready, false);
      assert.equal(st.downloadedVersion, null);
      assert.equal(deriveUpdateUiState(st).showInstall, false);

      // Missing resources / empty stage check
      const emptyZip = buildPortableZipBuffer('2.2.0', { includeResources: false });
      const emptyManifest = makeSignedManifest({ version: '2.2.0', zipBuf: emptyZip });
      const srvEmpty = await createFixtureServer((req, res) => {
        if (req.url.startsWith('/api/version/check')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(emptyManifest));
        }
        res.writeHead(200);
        res.end(emptyZip);
      });
      const envEmpty = makeTestEnv('2.1.5', { feedUrl: srvEmpty.baseUrl });
      try {
        await assert.rejects(() => envEmpty.svc.downloadUpdate(), /Update package invalid/);
        assert.equal(envEmpty.svc.verifyStaged(path.join(envEmpty.tmpRoot, 'invoix-update-9.9.9', 'staged')).ok, false);
      } finally {
        envEmpty.cleanup();
        await srvEmpty.close();
      }
    } finally {
      env.cleanup();
      await srvMismatch.close();
    }
  });

  await t.test('ASAR package version reader + MSI installer-managed handoff work accurately', async () => {
    const env = makeTestEnv('2.1.5', { feedUrl: 'http://127.0.0.1:1', packageType: 'msi' });
    try {
      const stagedAsarRoot = path.join(env.tmpRoot, 'invoix-update-2.2.0', 'staged');
      buildMockAsarFile(path.join(stagedAsarRoot, 'resources', 'app.asar'), { name: 'invoix-app', version: '2.2.0' });
      const vOk = env.svc.verifyStaged(stagedAsarRoot, '2.2.0');
      assert.equal(vOk.ok, true);
      assert.equal(vOk.embeddedVersion, '2.2.0');
      assert.equal(vOk.packageType, 'asar');

      const vMismatch = env.svc.verifyStaged(stagedAsarRoot, '2.2.1');
      assert.equal(vMismatch.ok, false);
      assert.match(vMismatch.error, /E_UPDATE_VERSION_MISMATCH/);
    } finally {
      env.cleanup();
    }
  });
});

test('update-signer never exports a signing private key', () => {
  assert.equal(Object.prototype.hasOwnProperty.call(signer, 'TEST_SIGNING_PRIVATE_KEY'), false);
  for (const [name, value] of Object.entries(signer)) {
    if (typeof value === 'string') {
      assert.equal(
        value.includes('BEGIN PRIVATE KEY'),
        false,
        `signer.${name} must not contain a private key`
      );
    }
  }
});
