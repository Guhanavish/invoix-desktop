'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  createLogger,
  setLogFilePath,
  flushLog,
  redactSensitive,
  redactMeta,
  rotateLogIfNeeded,
  DEDUPE_WINDOW_MS
} = require('../src/util/logger');
const clock = require('../src/util/clock');

test('Logger suite (§Wave 0, Item 6 & 7)', async (t) => {
  const tmpDir = path.join(os.tmpdir(), 'invoix-logger-test-' + Date.now());
  fs.mkdirSync(tmpDir, { recursive: true });
  const logFile = path.join(tmpDir, 'debug.log');
  setLogFilePath(logFile);

  t.after(() => {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    setLogFilePath(null);
  });

  await t.test('log lines carry level, scope, code and a parseable timestamp', () => {
    const logger = createLogger('database');
    logger.info('E_DB_WRITE', 'Writing database file', { bytes: 1024 });
    flushLog();

    const content = fs.readFileSync(logFile, 'utf8');
    assert.ok(content.includes('INFO'), 'contains level INFO');
    assert.ok(content.includes('database'), 'contains scope database');
    assert.ok(content.includes('E_DB_WRITE'), 'contains error code E_DB_WRITE');
    assert.ok(content.includes('Writing database file'), 'contains message');

    const firstLine = content.split('\n')[0];
    const timestampPart = firstLine.split(' ')[0];
    const parsedDate = new Date(timestampPart);
    assert.ok(!isNaN(parsedDate.getTime()), 'timestamp is valid parseable ISO string');
  });

  await t.test('stack traces are preserved', () => {
    const logger = createLogger('renderer');
    const fakeErr = new Error('Renderer crashed due to bad state');
    logger.error('E_RENDERER_CRASH', 'Fatal window error', { stack: fakeErr.stack });
    flushLog();

    const content = fs.readFileSync(logFile, 'utf8');
    assert.ok(content.includes('E_RENDERER_CRASH'), 'code present');
    assert.ok(content.includes('Error: Renderer crashed due to bad state'), 'error message from stack is preserved');
  });

  await t.test('the log never contains a raw token', () => {
    const logger = createLogger('sync');
    const rawToken = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.secretpayload';
    logger.warn('E_SYNC_AUTH', `Auth failed for ${rawToken}`, {
      token: rawToken,
      secret: 'supersecretpassword123',
      nested: { apiKey: 'key-12345' },
      partyGstin: '29ABCDE1234F1Z5'
    });
    flushLog();

    const content = fs.readFileSync(logFile, 'utf8');
    assert.ok(!content.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'), 'JWT token must be redacted');
    assert.ok(!content.includes('supersecretpassword123'), 'password must be redacted');
    assert.ok(!content.includes('key-12345'), 'apiKey must be redacted');
    assert.ok(!content.includes('29ABCDE1234F1Z5'), 'Full GSTIN must be masked');
    assert.ok(content.includes('[REDACTED]'), '[REDACTED] placeholder present');
  });

  await t.test('the log rotates at the size cap', () => {
    const rotateDir = path.join(tmpDir, 'rotate-test');
    fs.mkdirSync(rotateDir, { recursive: true });
    const targetFile = path.join(rotateDir, 'debug.log');

    // Write 6 MB of data
    const bigChunk = 'X'.repeat(1024 * 1024);
    for (let i = 0; i < 6; i++) {
      fs.appendFileSync(targetFile, bigChunk);
    }
    assert.ok(fs.statSync(targetFile).size >= 5 * 1024 * 1024);

    rotateLogIfNeeded(targetFile, 5 * 1024 * 1024, 3);
    assert.ok(fs.existsSync(`${targetFile}.1`), 'Rotated generation debug.log.1 exists');
  });

  await t.test('repeated identical errors are collapsed', () => {
    const dedupeFile = path.join(tmpDir, 'dedupe.log');
    setLogFilePath(dedupeFile);

    const logger = createLogger('sync');
    // Log identical error 5 times
    for (let i = 0; i < 5; i++) {
      logger.error('E_SYNC_NETWORK', 'Connection refused -10061');
    }
    flushLog();

    const content = fs.readFileSync(dedupeFile, 'utf8');
    assert.ok(content.includes('×5'), 'Repeated errors collapsed with ×5 counter');
  });
});
