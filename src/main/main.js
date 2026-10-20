const { app, BrowserWindow, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { initDatabase, closeDatabase } = require('./database');
const { registerIpcHandlers } = require('./ipc-handlers');

let mainWindow = null;
const logPath = path.join(app.getPath('userData'), 'debug.log');

function log(msg, err) {
  try {
    const ts = new Date().toISOString();
    const line = err ? `${ts}: ${msg}\n${err.stack || err}\n` : `${ts}: ${msg}\n`;
    fs.appendFileSync(logPath, line);
  } catch (e) {}
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'Invoix',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });

  try {
    if (app.isPackaged) {
      const filePath = path.join(__dirname, '../dist/index.html');
      log(`Loading production file: ${filePath}`);
      mainWindow.loadFile(filePath);
    } else {
      log('Loading dev URL: http://localhost:5173');
      mainWindow.loadURL('http://localhost:5173');
      mainWindow.webContents.openDevTools();
    }
  } catch (e) {
    log('Error loading page', e);
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
    // Keyboard focus must reach the page itself, otherwise text boxes won't
    // accept typing until the user alt+tabs away and back (Windows).
    try { mainWindow.webContents.focus(); } catch (e) {}
  });

  // Re-assert page keyboard focus whenever the window regains OS focus
  // (e.g. after a modal dialog closes). Without this, inputs can look
  // focused but swallow keystrokes until an alt+tab cycle.
  mainWindow.on('focus', () => {
    try { mainWindow.webContents.focus(); } catch (e) {}
  });

  require('./services/sync-service').setMainWindow(mainWindow);
  require('./services/update-service').setMainWindow(mainWindow);

  mainWindow.webContents.on('console-message', (event, level, msg, line, sourceId) => {
    log(`RENDERER: [${level}] ${msg} (${sourceId}:${line})`);
  });

  mainWindow.webContents.on('unresponsive', () => {
    log('RENDERER UNRESPONSIVE');
  });

  mainWindow.webContents.on('crashed', () => {
    log('RENDERER CRASHED');
  });

  mainWindow.webContents.on('did-fail-load', (_, code, desc, url) => {
    log(`FAIL LOAD: ${url} - ${code}: ${desc}`);
  });
}

app.whenReady().then(async () => {
  try {
    log('App starting...');
    log(`User data: ${app.getPath('userData')}`);
    log(`Is packaged: ${app.isPackaged}`);
    log(`__dirname: ${__dirname}`);

    await initDatabase();
    log('Database initialized');

    registerIpcHandlers();
    log('IPC handlers registered');

    try {
      require('./services/sync-service').startAutoSync();
      log('Auto web sync started');
    } catch (e) {
      log('Auto web sync error', e);
    }

    try {
      require('./services/update-service').startAutoCheck();
      log('Auto update check started');
    } catch (e) {
      log('Auto update check error', e);
    }

    createWindow();
    log('Window created');

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  } catch (e) {
    log('FATAL ERROR', e);
    dialog.showErrorBox('Startup Error', `Failed to start: ${e.message}\n${e.stack}`);
  }
});

app.on('window-all-closed', () => {
  closeDatabase();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  closeDatabase();
});
