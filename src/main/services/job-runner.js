'use strict';

const { getDatabase } = require('../database');

/**
 * Background Job Runner (§8)
 * Persists tasks in SQLite `jobs` table to survive app restarts.
 * Handles background statutory calls, exports, and sync tasks.
 */
class JobRunner {
  constructor() {
    this._handlers = new Map();
    this._timer = null;
    this._running = false;
    this._activeCount = 0;
  }

  /**
   * Registers a job processor handler.
   */
  register(name, handler, { concurrency = 1, maxAttempts = 3 } = {}) {
    this._handlers.set(name, {
      handler,
      concurrency,
      maxAttempts,
    });
  }

  /**
   * Enqueues a job into SQLite jobs table.
   */
  enqueue(name, payload = {}, { dedupeKey = '' } = {}) {
    const db = getDatabase();
    if (!db) return null;

    if (dedupeKey) {
      const existing = db.prepare(
        "SELECT * FROM jobs WHERE dedupe_key = ? AND status IN ('QUEUED', 'RUNNING') LIMIT 1"
      ).get(dedupeKey);
      if (existing) {
        return existing;
      }
    }

    const maxAttempts = this._handlers.get(name)?.maxAttempts || 3;
    const payloadStr = JSON.stringify(payload);

    db.prepare(`
      INSERT INTO jobs (name, payload_json, dedupe_key, status, attempts, max_attempts, created_at, updated_at)
      VALUES (?, ?, ?, 'QUEUED', 0, ?, datetime('now','localtime'), datetime('now','localtime'))
    `).run(name, payloadStr, dedupeKey, maxAttempts);

    const id = db.prepare('SELECT last_insert_rowid() as id').get()?.id;
    const job = this.get(id);

    // Trigger queue drain
    setImmediate(() => this.drain());
    return job;
  }

  /**
   * Retrieves a job by id.
   */
  get(id) {
    const db = getDatabase();
    if (!db) return null;
    const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    if (!row) return null;
    let payload = {};
    try { payload = JSON.parse(row.payload_json); } catch (e) {}
    return { ...row, payload };
  }

  /**
   * Lists jobs by status.
   */
  list({ status = null, limit = 50 } = {}) {
    const db = getDatabase();
    if (!db) return [];
    let sql = 'SELECT * FROM jobs';
    const params = [];
    if (status) {
      sql += ' WHERE status = ?';
      params.push(status);
    }
    sql += ' ORDER BY id DESC LIMIT ?';
    params.push(limit);

    return db.prepare(sql).all(...params).map(row => {
      let payload = {};
      try { payload = JSON.parse(row.payload_json); } catch (e) {}
      return { ...row, payload };
    });
  }

  /**
   * Cancels a queued job.
   */
  cancel(id) {
    const db = getDatabase();
    if (!db) return false;
    const res = db.prepare(
      "UPDATE jobs SET status = 'CANCELLED', updated_at = datetime('now','localtime') WHERE id = ? AND status = 'QUEUED'"
    ).run(id);
    return res.changes > 0;
  }

  /**
   * Starts periodic queue processing worker.
   */
  start(intervalMs = 5000) {
    if (this._timer) return;
    this._timer = setInterval(() => this.drain(), intervalMs);
    this.drain();
  }

  /**
   * Stops queue processing worker.
   */
  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  /**
   * Drains ready jobs from the queue.
   */
  async drain() {
    if (this._running) return;
    this._running = true;

    try {
      const db = getDatabase();
      if (!db) return;

      const queuedJobs = db.prepare(
        "SELECT * FROM jobs WHERE status = 'QUEUED' ORDER BY id ASC LIMIT 10"
      ).all();

      for (const row of queuedJobs) {
        const reg = this._handlers.get(row.name);
        if (!reg) continue;

        let payload = {};
        try { payload = JSON.parse(row.payload_json); } catch (e) {}

        // Mark RUNNING
        db.prepare(
          "UPDATE jobs SET status = 'RUNNING', attempts = attempts + 1, updated_at = datetime('now','localtime') WHERE id = ?"
        ).run(row.id);

        try {
          await reg.handler(payload, row);
          // Mark COMPLETED
          db.prepare(
            "UPDATE jobs SET status = 'COMPLETED', finished_at = datetime('now','localtime'), updated_at = datetime('now','localtime') WHERE id = ?"
          ).run(row.id);
        } catch (err) {
          const attempts = row.attempts + 1;
          const status = attempts >= (row.max_attempts || reg.maxAttempts) ? 'FAILED' : 'QUEUED';
          db.prepare(
            "UPDATE jobs SET status = ?, last_error = ?, updated_at = datetime('now','localtime') WHERE id = ?"
          ).run(status, err.message || String(err), row.id);
        }
      }
    } catch (e) {
      console.error('[JobRunner] Error draining jobs:', e);
    } finally {
      this._running = false;
    }
  }
}

const defaultJobRunner = new JobRunner();

module.exports = {
  JobRunner,
  jobRunner: defaultJobRunner,
};
