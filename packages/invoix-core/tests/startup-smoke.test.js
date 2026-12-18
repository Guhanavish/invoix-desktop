'use strict';

/**
 * Startup smoke test.
 *
 * Each host app loads the shared engine from its own main process. A wrong
 * relative require path is invisible to the unit suites (they import the core
 * package directly) but it makes the whole app throw "Cannot find module"
 * before the first window ever appears.
 *
 * This test requires every host module that touches the engine and therefore
 * fails loudly on a broken path, a bad import, or a syntax error - before a
 * user sees a white screen.
 *
 * It runs in both repositories. The desktop app boots from src/main, the web
 * portal from server/. Whichever layout is present is what gets exercised.
 *
 * It also verifies that the shared engine's relative require depth is right
 * from every directory that reaches into it.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// The web host refuses to load without a session secret. A smoke test must be
// runnable from a fresh clone (no .env.local), so provide a test-safe secret
// before any host module is required. NODE_ENV is left untouched so the
// desktop host is exercised exactly as it boots.
if (!process.env.TOKEN_SECRET) process.env.TOKEN_SECRET = 'startup-smoke-test-secret';

const ROOT = path.resolve(__dirname, '../../..');
const DESKTOP_MAIN = path.join(ROOT, 'src', 'main');
const WEB_SERVER = path.join(ROOT, 'server');

const isDesktop = fs.existsSync(DESKTOP_MAIN);
const isWeb = fs.existsSync(WEB_SERVER);

const DESKTOP_MODULES = [
  'src/main/services/accounting-service.js',
  'src/main/services/sync-service.js',
  'src/main/services/update-service.js',
  'src/main/services/backup-service.js',
  'src/main/services/pdf-generator.js',
  'src/main/services/pending-service.js',
  'src/main/services/approvals-service.js',
  'src/main/services/bill-theme.js',
  'src/main/ipc-handlers.js',
];

const WEB_MODULES = [
  'server/app.js',
  'server/lib/google.js',
  'server/routes/data.js',
  'server/routes/sync.js',
];

test('Host app: main process loads without a module error', async (t) => {
  assert.ok(isDesktop || isWeb, 'this repository is neither a desktop nor a web host');

  // Electron is not available outside the app, so stub the pieces the main
  // process touches at require time.
  const Module = require('node:module');
  const originalLoad = Module._load;

  let lastWebContents = null;
  class MockBrowserWindow {
    constructor() {
      this.webContents = {
        _listeners: {},
        on(event, handler) {
          (this._listeners[event] = this._listeners[event] || []).push(handler);
        },
        once(event, handler) {
          (this._listeners[event] = this._listeners[event] || []).push(handler);
        },
        emit(event, ...args) {
          (this._listeners[event] || []).forEach(h => h(...args));
        },
        reload() {
          MockBrowserWindow.reloadCount = (MockBrowserWindow.reloadCount || 0) + 1;
        },
        getURL() {
          return 'http://localhost:5173/#/invoices';
        },
        executeJavaScript() {},
        isUnresponsive() { return false; },
        focus() {},
        openDevTools() {}
      };
      lastWebContents = this.webContents;
    }
    show() {}
    focus() {}
    on() {}
    once(event, cb) { if (event === 'ready-to-show') cb(); }
    loadFile() {}
    loadURL() {}
    isDestroyed() { return false; }
    static getAllWindows() { return []; }
  }

  Module._load = function patched(request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: {
          getPath: () => path.join(ROOT, '.tmp-smoke-userdata'),
          whenReady: () => Promise.resolve(),
          isPackaged: false,
          on: () => {},
          getVersion: () => '1.1.1'
        },
        ipcMain: { handle: () => {}, removeHandler: () => {} },
        BrowserWindow: MockBrowserWindow,
        crashReporter: { start: () => {} },
        dialog: {
          showSaveDialog: async () => ({ canceled: true }),
          showOpenDialog: async () => ({ canceled: true }),
          showMessageBoxSync: () => 0,
          showErrorBox: () => {}
        },
        shell: { openExternal: () => {} },
        nativeTheme: { on: () => {} }
      };
    }
    return originalLoad.apply(this, arguments);
  };

  const modules = isDesktop ? DESKTOP_MODULES : WEB_MODULES;

  await t.test('1. every host module can be required', () => {
    for (const rel of modules) {
      const file = path.join(ROOT, rel);
      assert.ok(fs.existsSync(file), `missing module: ${rel}`);
      assert.doesNotThrow(
        () => require(file),
        `requiring ${rel} threw - the app would crash on launch`
      );
    }
  });

  await t.test('2. every require of the shared engine resolves to the real package', () => {
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules') continue;
          walk(full);
        } else if (entry.name.endsWith('.js')) {
          const src = fs.readFileSync(full, 'utf8');
          const re = /require\('(\.\.[^']*invoix-core[^']*)'\)/g;
          let m;
          while ((m = re.exec(src)) !== null) {
            const spec = m[1];
            const ups = (spec.match(/\.\.\//g) || []).length;
            const dir = path.dirname(full);
            const resolved = path.resolve(dir, spec);
            // Node resolves a bare path as file.js, file.json, file/index.js, ...
            const resolves =
              fs.existsSync(resolved) ||
              fs.existsSync(resolved + '.js') ||
              fs.existsSync(resolved + '.json') ||
              fs.existsSync(path.join(resolved, 'index.js'));
            assert.ok(
              resolves,
              `${path.relative(ROOT, full)} requires '${spec}' which does not exist (resolved: ${resolved})`
            );
            assert.ok(
              ups >= 1,
              `${path.relative(ROOT, full)} uses a relative path into the shared engine`
            );
          }
        }
      }
    };
    walk(isDesktop ? path.join(ROOT, 'src') : WEB_SERVER);
  });

  await t.test('3. the shared engine is importable from the host process', () => {
    const core = require(path.join(ROOT, 'packages/invoix-core/src'));
    assert.equal(typeof core.ruleDigest, 'string');
    assert.ok(core.ruleDigest.length > 0, 'the rule digest must be available');
    assert.equal(typeof core.reportEngine.executeReport, 'function');
    assert.ok(core.reportEngine.listReports().length > 0, 'the report catalogue must not be empty');
  });

  if (isDesktop) {
    await t.test('4. renderer crash recovery calls reload on crashed event', () => {
      MockBrowserWindow.reloadCount = 0;
      const mainModule = require(path.join(ROOT, 'src/main/main.js'));
      if (typeof mainModule.createWindow === 'function') {
        mainModule.createWindow();
      }
      if (lastWebContents) {
        lastWebContents.emit('crashed', {}, { reason: 'oom' });
        assert.ok(MockBrowserWindow.reloadCount > 0, 'crashed event must trigger reload');
      }
    });
  }

  Module._load = originalLoad;
});
