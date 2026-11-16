'use strict';

const { app, BrowserWindow, Menu, dialog, crashReporter } = require('electron');
const path = require('path');
const fs = require('fs');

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
