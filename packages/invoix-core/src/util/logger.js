'use strict';

const fs = require('fs');
const path = require('path');
const clock = require('./clock');

const LEVELS = {
  DEBUG: 10,
  INFO: 20,
  WARN: 30,
  ERROR: 40,
  FATAL: 50
};

const DEFAULT_MAX_SIZE = 5 * 1024 * 1024; // 5 MB
const DEFAULT_MAX_GENERATIONS = 3;
const DEDUPE_WINDOW_MS = 60 * 1000; // 60 seconds

let activeLogFile = null;
let dedupeState = {
  key: null,
  count: 0,
  firstTime: 0,
  lastTime: 0,
  line: null,
  stack: null
};

// Patterns to redact
const TOKEN_REGEX = /Bearer\s+[A-Za-z0-9_\-\.]+/gi;
const GSTIN_REGEX = /\b\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}[Z]{1}[A-Z\d]{1}\b/g;

function redactSensitive(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(TOKEN_REGEX, 'Bearer [REDACTED]')
    .replace(GSTIN_REGEX, (gstin) => gstin.slice(0, 2) + 'XXXXXXXXX' + gstin.slice(-2));
}

function redactMeta(meta, depth = 0) {
  if (!meta || typeof meta !== 'object' || depth > 5) return meta;
  if (Array.isArray(meta)) {
    return meta.map((item) => redactMeta(item, depth + 1));
  }
  const copy = {};
  for (const [key, val] of Object.entries(meta)) {
    const lk = key.toLowerCase();
    if (
      lk.includes('token') ||
      lk.includes('password') ||
      lk.includes('secret') ||
      lk.includes('apikey') ||
      lk === 'key' ||
      lk === 'auth'
    ) {
      copy[key] = '[REDACTED]';
    } else if (lk.includes('gstin') && typeof val === 'string') {
      copy[key] = redactSensitive(val);
    } else if (typeof val === 'string') {
      copy[key] = redactSensitive(val);
    } else if (typeof val === 'object' && val !== null) {
      copy[key] = redactMeta(val, depth + 1);
    } else {
      copy[key] = val;
    }
  }
  return copy;
}

function setLogFilePath(filePath) {
  flushLog();
  activeLogFile = filePath;
}

function getLogFilePath() {
  return activeLogFile;
}

function rotateLogIfNeeded(filePath, maxSize = DEFAULT_MAX_SIZE, maxGen = DEFAULT_MAX_GENERATIONS) {
  if (!filePath || !fs.existsSync(filePath)) return;
  try {
    const stat = fs.statSync(filePath);
    if (stat.size >= maxSize) {
      for (let i = maxGen - 1; i >= 1; i--) {
        const from = `${filePath}.${i}`;
        const to = `${filePath}.${i + 1}`;
        if (fs.existsSync(from)) {
          try { fs.renameSync(from, to); } catch (e) {}
        }
      }
      try {
        fs.renameSync(filePath, `${filePath}.1`);
      } catch (e) {}
    }
  } catch (e) {}
}

function writeRaw(filePath, text) {
  if (!filePath) return;
  rotateLogIfNeeded(filePath);
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.appendFileSync(filePath, text, 'utf8');
  } catch (e) {}
}

function flushLog() {
  if (dedupeState.key && dedupeState.count > 1 && activeLogFile) {
    const summary = `${dedupeState.line} ×${dedupeState.count}\n`;
    writeRaw(activeLogFile, summary);
    if (dedupeState.stack) {
      writeRaw(activeLogFile, dedupeState.stack + '\n');
    }
  } else if (dedupeState.key && dedupeState.count === 1 && activeLogFile) {
    writeRaw(activeLogFile, dedupeState.line + '\n');
    if (dedupeState.stack) {
      writeRaw(activeLogFile, dedupeState.stack + '\n');
    }
  }
  dedupeState = {
    key: null,
    count: 0,
    firstTime: 0,
    lastTime: 0,
    line: null,
    stack: null
  };
}

function logMessage(levelName, scope, code, msg, meta = {}, options = {}) {
  const filePath = options.logFile || activeLogFile;
  const now = clock.currentDate();
  const ts = clock.now();

  const cleanMsg = redactSensitive(String(msg || ''));
  const cleanCode = String(code || 'E_UNKNOWN');
  const cleanMeta = redactMeta(meta || {});

  const stack = cleanMeta.stack || (cleanMeta.err && cleanMeta.err.stack) || null;
  const metaNoStack = { ...cleanMeta };
  delete metaNoStack.stack;

  const metaStr = Object.keys(metaNoStack).length > 0 ? ' ' + JSON.stringify(metaNoStack) : '';
  const line = `${ts} ${levelName} ${scope} ${cleanCode} ${cleanMsg}${metaStr}`;
  const stackStr = stack ? String(stack) : null;

  const dedupeKey = `${levelName}|${scope}|${cleanCode}|${cleanMsg}`;
  const nowMs = now.getTime();

  if (dedupeState.key === dedupeKey && (nowMs - dedupeState.firstTime) < DEDUPE_WINDOW_MS) {
    dedupeState.count++;
    dedupeState.lastTime = nowMs;
    return;
  }

  // Different message or window expired -> flush previous
  flushLog();

  dedupeState = {
    key: dedupeKey,
    count: 1,
    firstTime: nowMs,
    lastTime: nowMs,
    line,
    stack: stackStr
  };

  // Immediate write for the first occurrence
  if (filePath) {
    writeRaw(filePath, line + '\n');
    if (stackStr) {
      writeRaw(filePath, stackStr + '\n');
    }
  }
}

function createLogger(scope, options = {}) {
  const sc = String(scope || 'app');
  return {
    debug: (code, msg, meta) => logMessage('DEBUG', sc, code, msg, meta, options),
    info: (code, msg, meta) => logMessage('INFO', sc, code, msg, meta, options),
    warn: (code, msg, meta) => logMessage('WARN', sc, code, msg, meta, options),
    error: (code, msg, meta) => logMessage('ERROR', sc, code, msg, meta, options),
    fatal: (code, msg, meta) => logMessage('FATAL', sc, code, msg, meta, options),
    flush: flushLog
  };
}

module.exports = {
  LEVELS,
  DEFAULT_MAX_SIZE,
  DEFAULT_MAX_GENERATIONS,
  DEDUPE_WINDOW_MS,
  redactSensitive,
  redactMeta,
  setLogFilePath,
  getLogFilePath,
  rotateLogIfNeeded,
  flushLog,
  createLogger
};
