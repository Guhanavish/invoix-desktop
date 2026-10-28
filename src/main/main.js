'use strict';

const { app, BrowserWindow, Menu, dialog, crashReporter } = require('electron');
const path = require('path');
const fs = require('fs');

if (process.env.INVOIX_USER_DATA && app?.setPath) {
  try {
    app.setPath('userData', process.env.INVOIX_USER_DATA);
  } catch (e) {}
}
const { initDatabase, closeDatabase, getStartupNotice, restorePremigrationSnapshot, restoreBackup, listBackups } = require('./database');
const { registerIpcHandlers } = require('./ipc-handlers');
const { createLogger } = require('./lib/logger');
const { StartupError } = require('./lib/errors');

const logger = createLogger('main');
const rendererLogger = createLogger('renderer');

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

const ICON_SCHEMES = {
  'blue-gradient': 'icon-blue-gradient',
  'dark-blue': 'icon-dark-blue',
  'navy': 'icon-navy',
  'light': 'icon-light',
  'monochrome': 'icon-monochrome'
};

function getPrefsPath() {
  const dir = app?.getPath ? app.getPath('userData') : (process.env.INVOIX_USER_DATA || process.cwd());
  return path.join(dir, 'app-preferences.json');
}

function getSavedAppIconScheme() {
  try {
    const p = getPrefsPath();
    if (fs.existsSync(p)) {
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (data.taskbarIcon && ICON_SCHEMES[data.taskbarIcon]) {
        return data.taskbarIcon;
      }
    }
  } catch (e) {}
  return 'blue-gradient';
}

function saveAppIconScheme(scheme) {
  try {
    const p = getPrefsPath();
    let data = {};
    if (fs.existsSync(p)) {
      try { data = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) {}
    }
    data.taskbarIcon = scheme;
    fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {}
}

function resolveAppIconPath(scheme) {
  const baseName = ICON_SCHEMES[scheme] || 'icon-blue-gradient';
  const rootDir = path.resolve(__dirname, '../../');
  const icoPath = path.join(rootDir, 'resources', 'icons', `${baseName}.ico`);
  const pngPath = path.join(rootDir, 'resources', 'icons', `${baseName}.png`);

  if (process.platform === 'win32' && fs.existsSync(icoPath)) {
    return icoPath;
  }
  if (fs.existsSync(pngPath)) {
    return pngPath;
  }
  const fallbackIco = path.join(rootDir, 'build', 'icon.ico');
  if (fs.existsSync(fallbackIco)) return fallbackIco;
  return pngPath;
}

function setAppIcon(scheme) {
  if (!ICON_SCHEMES[scheme]) return false;
  saveAppIconScheme(scheme);
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      const { nativeImage } = require('electron');
      const iconPath = resolveAppIconPath(scheme);
      if (fs.existsSync(iconPath)) {
        const img = nativeImage.createFromPath(iconPath);
        if (!img.isEmpty()) {
          mainWindow.setIcon(img);
        }
      }
    } catch (e) {
      logger.error('E_IPC', `Failed updating window icon: ${e.message}`);
    }
  }
  return true;
}

function getAvailableAppIcons() {
  return [
    { id: 'blue-gradient', name: 'Electric Blue', description: 'Vibrant blue gradient with white emblem' },
    { id: 'dark-blue', name: 'Dark Slate', description: 'Dark charcoal with glowing electric-blue emblem' },
    { id: 'navy', name: 'Midnight Navy', description: 'Deep royal navy with crisp white emblem' },
    { id: 'light', name: 'Minimal Light', description: 'Clean light squircle with dark obsidian emblem' },
    { id: 'monochrome', name: 'Pitch Black', description: 'Pitch black squircle with pure white emblem' },
  ];
}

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

function createWindow() {
  const currentScheme = getSavedAppIconScheme();
  const iconPath = resolveAppIconPath(currentScheme);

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
        logger.error('E_IPC', `loadURL failed: ${err.message}`, { stack: err.stack });
      });
      mainWindow.webContents.openDevTools();
    }
  } catch (e) {
    logger.error('E_IPC', `Error loading page: ${e.message}`, { stack: e.stack });
  }

  mainWindow.once('ready-to-show', () => {
    logger.info('E_IPC', 'ready-to-show event fired');
    mainWindow.focus();
    try { mainWindow.webContents.focus(); } catch (e) {}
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
  try {
    logger.info('E_IPC', 'App starting...', {
      userData: app.getPath('userData'),
      isPackaged: app.isPackaged
    });

    try {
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
        require('./services/drive/drive-service').startAutoBackup();
        logger.info('E_IPC', 'Google Drive auto-backup started');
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
    closeDatabase();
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
  getStartupState,
  getSavedAppIconScheme,
  setAppIcon,
  getAvailableAppIcons,
  resolveAppIconPath
};
