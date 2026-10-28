'use strict';

const path = require('path');
const { app } = require('electron');
const coreLogger = require('../../../packages/invoix-core/src/util/logger');

function initAppLogger() {
  try {
    const userDir = app?.getPath ? app.getPath('userData') : process.cwd();
    const logPath = path.join(userDir, 'debug.log');
    coreLogger.setLogFilePath(logPath);
  } catch (e) {
    coreLogger.setLogFilePath(path.join(process.cwd(), 'debug.log'));
  }
}

initAppLogger();

function createLogger(scope) {
  return coreLogger.createLogger(scope);
}

module.exports = {
  LEVELS: coreLogger.LEVELS,
  createLogger,
  flushLog: coreLogger.flushLog,
  getLogPath: coreLogger.getLogFilePath,
  setLogFilePath: coreLogger.setLogFilePath,
  rotateLogIfNeeded: coreLogger.rotateLogIfNeeded
};
