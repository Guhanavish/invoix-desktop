'use strict';

const { app, BrowserWindow, Menu, dialog, crashReporter, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const LOCAL_DEV_ORIGINS = Object.freeze(['http://127.0.0.1:5173', 'http://localhost:5173']);
// Only known-safe external destinations may be promoted to the OS browser.
const EXTERNAL_ORIGIN_ALLOWLIST = Object.freeze([
  'accounts.google.com',
  'accounts.google.co.in',
  'console.cloud.google.com',
  'developers.google.com',
  'www.google.com',
  'invoix.in',
  'www.invoix.in',
  'invoix.app',
  'www.invoix.app',
  'invoixweb.vercel.app',
]);

function isLocalAppUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  const url = rawUrl.trim();
  if (url === 'about:blank') return true;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') return true;
    if (parsed.protocol !== 'http:') return false;
    return LOCAL_DEV_ORIGINS.some((origin) => {
      try {
        const allowed = new URL(origin);
        return parsed.hostname.toLowerCase() === allowed.hostname.toLowerCase() && parsed.port === allowed.port;
      } catch (_) {
        return false;
      }
    });
  } catch (_) {
    return false;
  }
}

function isAllowedExternalUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return EXTERNAL_ORIGIN_ALLOWLIST.includes(parsed.hostname.toLowerCase());
  } catch (_) {
    return false;
  }
}

/** Block in-window navigation to any origin other than the app's own frames. */
function applyNavigationGuards(webContents) {
  if (!webContents || typeof webContents.on !== 'function') return;
  const forbid = (event, url) => {
    if (!isLocalAppUrl(url)) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      logger.warn('E_IPC', `Blocked renderer navigation to untrusted origin: ${url}`);
    }
  };
  webContents.on('will-navigate', (event, url) => forbid(event, url));
  webContents.on('will-frame-navigate', (event, details) => forbid(event, details && details.url));
}

function handleWindowOpen({ url = '' } = {}) {
  if (!url || url === 'about:blank' || isLocalAppUrl(url)) return { action: 'allow' };
  if (isAllowedExternalUrl(url)) {
    try {
      Promise.resolve(shell.openExternal(url)).catch((err) => {
        logger.warn('E_IPC', `Could not open external link: ${err && err.message}`);
      });
    } catch (err) {
      logger.warn('E_IPC', `Could not open external link: ${err && err.message}`);
    }
  }
  return { action: 'deny' };
}

/** Bring the existing main window back to the foreground (second-instance event). */
function focusMainWindow() {
  if (!mainWindow) return;
  try {
    if (typeof mainWindow.isMinimized === 'function' && mainWindow.isMinimized()) mainWindow.restore();
    if (typeof mainWindow.isVisible === 'function' && !mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  } catch (_) {}
}

/**
 * Acquire the single-instance lock for the current userData profile.
 *
 * This MUST run after app.setPath('userData', ...): the lock is per profile, so
 * two different profiles may run side by side while two copies of the SAME
 * profile can never race each other over the encrypted database or the
 * first-run keystore creation.
 *
 * @returns {boolean} false when another instance already owns this profile.
 */
function acquireSingleInstanceLock(electronApp = app, onSecondInstance) {
  if (!electronApp || typeof electronApp.requestSingleInstanceLock !== 'function') return true;
  const acquired = electronApp.requestSingleInstanceLock();
  if (!acquired) {
    try { electronApp.quit(); } catch (_) {}
    return false;
  }
  if (typeof electronApp.on === 'function') {
    electronApp.on('second-instance', () => {
      try {
        if (typeof onSecondInstance === 'function') onSecondInstance();
        else focusMainWindow();
      } catch (_) {}
    });
  }
  return true;
}


if (process.platform === 'win32' && app && typeof app.setAppUserModelId === 'function') {
  try {
    app.setAppUserModelId('com.invoix.app');
  } catch (e) {}
}

if (process.env.INVOIX_USER_DATA && app?.setPath) {
  try {
    app.setPath('userData', process.env.INVOIX_USER_DATA);
  } catch (e) {}
}

// Per-profile single-instance lock. Two copies of the same profile would
// overwrite each other's encrypted database and race first-run keystore
// creation, so the second instance quits before any window, IPC handler or
// database is opened.
if (!acquireSingleInstanceLock(app)) {
  module.exports = { acquireSingleInstanceLock };
  return;
}

const { initDatabase, setDbBasename, closeDatabase, getStartupNotice, restorePremigrationSnapshot, restoreBackup, listBackups } = require('./database');
const { registerIpcHandlers } = require('./ipc-handlers');
const { createLogger } = require('./lib/logger');
const { StartupError } = require('./lib/errors');

const logger = createLogger('main');
const rendererLogger = createLogger('renderer');

// Apply the same navigation policy to popups/child windows (e.g. receipt print)
// as to the primary window.
if (app && typeof app.on === 'function') {
  app.on('web-contents-created', (_event, contents) => {
    if (contents && contents.getType && contents.getType() === 'window') {
      applyNavigationGuards(contents);
    }
  });
}

process.on('uncaughtException', (err) => {
  logger.fatal('E_MAIN_CRASH', `Uncaught exception: ${err.message}`, { stack: err.stack });
});
process.on('unhandledRejection', (reason) => {
  logger.error('E_MAIN_REJECTION', `Unhandled rejection: ${reason}`);
});

// Start native crashpad reporter locally without automatic upload (§Wave 0, Item 8)
try {
  crashReporter.start({
    productName: 'Invoix',
    companyName: 'Invoix',
    submitURL: process.env.INVOIX_CRASH_SUBMIT_URL || '',
    uploadToServer: Boolean(process.env.INVOIX_CRASH_SUBMIT_URL),
    compress: true
  });
} catch (e) {
  // Crashpad may not be supported in some environments/tests
}

let mainWindow = null;
let globalStartupState = {
  error: null,
  selfHealNotice: null,
  premigrationSnapshotExists: false
};

function recoverRenderer(reason) {
  if (!mainWindow || (typeof mainWindow.isDestroyed === 'function' && mainWindow.isDestroyed())) return;
  try {
    const currentUrl = (mainWindow.webContents.getURL && mainWindow.webContents.getURL()) || '';
    const hash = currentUrl.split('#')[1] || '/';
    if (typeof mainWindow.webContents.reload === 'function') {
      mainWindow.webContents.reload();
    }
    if (typeof mainWindow.webContents.once === 'function') {
      mainWindow.webContents.once('did-finish-load', () => {
        try {
          if (typeof mainWindow.webContents.executeJavaScript === 'function') {
            mainWindow.webContents.executeJavaScript(
              `sessionStorage.setItem('crashRoute', ${JSON.stringify(hash)})`
            );
          }
        } catch (e) {}
      });
    }
    if (reason === 'hang' && dialog?.showMessageBoxSync) {
      dialog.showMessageBoxSync(mainWindow, {
        type: 'warning',
        title: 'Application Resumed',
        message: 'Invoix stopped responding. The window was reloaded — unsaved work may be lost.'
      });
    }
  } catch (err) {
    logger.error('E_RENDERER_CRASH', `Failed during recoverRenderer: ${err.message}`);
  }
}

function ensureStartMenuShortcut() {
  if (process.platform !== 'win32') return;
  try {
    const appData = process.env.APPDATA || (app?.getPath ? app.getPath('appData') : null);
    if (!appData) return;
    const shortcutDir = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    const shortcutPath = path.join(shortcutDir, 'Invoix.lnk');
    const targetPath = process.execPath;

    // Only configure shortcut when running the Invoix executable or packaged app
    if (!targetPath.toLowerCase().endsWith('invoix.exe') && !app.isPackaged) {
      return;
    }

    const rootDir = path.resolve(__dirname, '../../');
    const iconPath = path.join(rootDir, 'build', 'icon.ico');

    const { exec } = require('child_process');
    const escapedShortcut = shortcutPath.replace(/'/g, "''");
    const escapedTarget = targetPath.replace(/'/g, "''");
    const escapedWorkDir = path.dirname(targetPath).replace(/'/g, "''");
    const escapedIcon = iconPath.replace(/'/g, "''");

    const psCommand = `$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('${escapedShortcut}'); $s.TargetPath = '${escapedTarget}'; $s.WorkingDirectory = '${escapedWorkDir}'; $s.Description = 'Invoix — Professional GST & Invoice Management'; if (Test-Path '${escapedIcon}') { $s.IconLocation = '${escapedIcon},0' }; $s.Save()`;

    exec(`powershell -NoProfile -NonInteractive -Command "${psCommand}"`, (err) => {
      if (err) {
        logger.warn('E_START_MENU_SHORTCUT', `Could not create start menu shortcut: ${err.message}`);
      } else {
        logger.info('E_START_MENU_SHORTCUT', `Start menu shortcut verified at ${shortcutPath}`);
      }
    });
  } catch (e) {
    // Non-fatal
  }
}

function createWindow() {
  const iconPath = path.join(__dirname, '../../build/icon.ico');

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'Invoix',
    show: true,
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, '../preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
      // Packaged builds are an app, not a browser: no DevTools, no inspect.
      devTools: !app.isPackaged,
    },
  });

  applyNavigationGuards(mainWindow.webContents);
  if (typeof mainWindow.webContents.setWindowOpenHandler === 'function') {
    mainWindow.webContents.setWindowOpenHandler(handleWindowOpen);
  }

  // Permanently remove native window menu bar on Windows/Linux
  if (typeof mainWindow.removeMenu === 'function') {
    mainWindow.removeMenu();
  }
  if (typeof mainWindow.setMenuBarVisibility === 'function') {
    mainWindow.setMenuBarVisibility(false);
  }
  if (typeof mainWindow.setAutoHideMenuBar === 'function') {
    mainWindow.setAutoHideMenuBar(true);
  }

  try {
    if (app.isPackaged) {
      const filePath = path.join(__dirname, '../dist/index.html');
      logger.info('E_IPC', `Loading production file: ${filePath}`);
      mainWindow.loadFile(filePath).catch((err) => {
        logger.error('E_IPC', `loadFile failed: ${err.message}`, { stack: err.stack });
      });
    } else {
      logger.info('E_IPC', 'Loading dev URL: http://localhost:5173');
      mainWindow.loadURL('http://localhost:5173').catch((err) => {
        logger.warn('E_IPC', `loadURL failed: ${err.message}, falling back to built renderer file`);
        const fallbackPath = path.join(__dirname, '../dist/index.html');
        if (fs.existsSync(fallbackPath)) {
          mainWindow.loadFile(fallbackPath).catch((fErr) => {
            logger.error('E_IPC', `Fallback loadFile failed: ${fErr.message}`);
          });
        }
      });
      mainWindow.webContents.openDevTools();
    }
  } catch (e) {
    logger.error('E_IPC', `Error loading page: ${e.message}`, { stack: e.stack });
  }

  mainWindow.once('ready-to-show', () => {
    logger.info('E_IPC', 'ready-to-show event fired');
    if (typeof mainWindow.isMinimized === 'function' && mainWindow.isMinimized()) {
      if (typeof mainWindow.restore === 'function') mainWindow.restore();
    }
    if (typeof mainWindow.show === 'function') mainWindow.show();
    if (typeof mainWindow.focus === 'function') mainWindow.focus();
    try {
      if (mainWindow.webContents && typeof mainWindow.webContents.focus === 'function') {
        mainWindow.webContents.focus();
      }
    } catch (e) {}
  });

  mainWindow.on('close', () => {
    logger.info('E_IPC', 'mainWindow close event');
  });

  mainWindow.on('closed', () => {
    logger.info('E_IPC', 'mainWindow closed event');
  });

  mainWindow.on('focus', () => {
    try { mainWindow.webContents.focus(); } catch (e) {}
  });

  try {
    require('./services/sync-service').setMainWindow(mainWindow);
    require('./services/update-service').setMainWindow(mainWindow);
  } catch (e) {}

  mainWindow.webContents.on('console-message', (event, level, msg, line, sourceId) => {
    rendererLogger.debug('E_IPC', msg, { line, sourceId, level });
  });

  mainWindow.webContents.on('unresponsive', () => {
    rendererLogger.warn('E_RENDERER_UNRESPONSIVE', 'Renderer became unresponsive');
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.isUnresponsive()) {
        recoverRenderer('hang');
      }
    }, 5000);
  });

  mainWindow.webContents.on('crashed', (_event, details) => {
    rendererLogger.fatal('E_RENDERER_CRASH', 'Renderer crashed', details);
    recoverRenderer('crash');
  });

  mainWindow.webContents.on('did-fail-load', (_, code, desc, url) => {
    rendererLogger.error('E_IPC', `Failed loading ${url} - ${code}: ${desc}`);
  });

  return mainWindow;
}

function getStartupState() {
  return globalStartupState;
}

app.whenReady().then(async () => {
  if (process.env.NODE_ENV === 'test') return;
  // No native menu strip — Invoix ships its own chrome in the renderer.
  if (Menu && typeof Menu.setApplicationMenu === 'function') Menu.setApplicationMenu(null);
  ensureStartMenuShortcut();
  try {
    logger.info('E_IPC', 'App starting...', {
      userData: app.getPath('userData'),
      isPackaged: app.isPackaged
    });

    try {
      const syncService = require('./services/sync-service');
      setDbBasename(syncService.resolveInitialDbBasename());
      await initDatabase();
      logger.info('E_DB_WRITE', 'Database initialized successfully');
      const notice = getStartupNotice();
      globalStartupState.selfHealNotice = notice.selfHealNotice;
      globalStartupState.premigrationSnapshotExists = notice.hasPremigrationSnapshot;
    } catch (dbErr) {
      logger.fatal(dbErr.code || 'E_DB_CORRUPT', `Database startup failure: ${dbErr.message}`, {
        detail: dbErr.detail,
        stack: dbErr.stack
      });
      globalStartupState.error = {
        code: dbErr.code || 'E_DB_CORRUPT',
        message: dbErr.message,
        detail: dbErr.detail
      };
    }

    registerIpcHandlers();
    logger.info('E_IPC', 'IPC handlers registered');

    if (!globalStartupState.error) {
      try {
        const st = require('./services/sync-service').getStatus();
        if (st.mode === 'google' && st.driveAuthorized) {
          require('./services/drive/drive-service').startAutoBackup();
          logger.info('E_IPC', 'Google Drive auto-backup started');
        }
      } catch (e) {
        logger.warn('E_SYNC_NETWORK', `Google Drive auto-backup error: ${e.message}`);
      }

      try {
        require('./services/update-service').startAutoCheck();
        logger.info('E_IPC', 'Auto update check started');
      } catch (e) {
        logger.warn('E_UPDATE_DOWNLOAD', `Auto update check error: ${e.message}`);
      }
    }

    createWindow();
    logger.info('E_IPC', 'Window created');

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  } catch (e) {
    logger.fatal('E_IPC', `FATAL STARTUP ERROR: ${e.message}`, { stack: e.stack });
    dialog.showErrorBox('Startup Error', `Failed to start: ${e.message}\n${e.stack}`);
  }
});

app.on('window-all-closed', () => {
  logger.info('E_IPC', 'app window-all-closed fired');
  if (process.platform !== 'darwin') app.quit();
});

let quitFlushStarted = false;
app.on('before-quit', (event) => {
  logger.info('E_IPC', 'app before-quit fired');
  if (quitFlushStarted) return;

  let drive = null;
  try {
    drive = require('./services/drive/drive-service');
  } catch (e) {}

  if (!drive || !drive.hasPendingBackup()) {
    const closeResult = closeDatabase();
    if (closeResult && closeResult.ok === false && dialog?.showErrorBox) {
      try {
        dialog.showErrorBox(
          'Invoix could not save your last changes',
          `${closeResult.error?.message || 'The database could not be written.'}\n\nA diagnostic entry was written to the app log.`
        );
      } catch (_) {}
    }
    return;
  }

  event.preventDefault();
  quitFlushStarted = true;

  const cap = new Promise((resolve) => {
    const timer = setTimeout(resolve, 6000);
    if (timer.unref) timer.unref();
  });

  Promise.race([drive.flushBeforeQuit().catch(() => {}), cap]).finally(() => {
    try {
      closeDatabase();
    } catch (e) {}
    app.quit();
  });
});

module.exports = {
  createWindow,
  recoverRenderer,
  focusMainWindow,
  acquireSingleInstanceLock,
  getStartupState,
  isLocalAppUrl,
  isAllowedExternalUrl,
  applyNavigationGuards,
  handleWindowOpen,
};
