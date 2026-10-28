# Invoix Standard Error Codes Reference

This document catalogs the stable, machine-parseable error codes emitted across the Invoix desktop application, shared engine, and web portal.

| Code | Subsystem | Severity | Meaning & Recovery Action |
|---|---|---|---|
| `E_DB_WRITE` | Database | `ERROR` / `FATAL` | Atomic file write or disk sync failed (e.g. disk full, permission denied). |
| `E_DB_CORRUPT` | Database | `FATAL` | SQLite file failed `PRAGMA integrity_check`, decryption failed, or file header was invalid. Preserved to `.corrupt-<timestamp>`. |
| `E_DB_NEWER_SCHEMA` | Database | `FATAL` | Database schema version is higher than supported by the running executable. App must be upgraded. |
| `E_MIGRATION_FAILED` | Database | `FATAL` | DDL or data migration threw an exception. Pre-migration snapshot `einvoice.db.premigration` is retained. |
| `E_NO_BACKUP` | Database | `WARN` / `ERROR` | Attempted restore operation failed because no backup files exist on disk. |
| `E_ENCRYPTION_KEY_MISSING` | Database | `FATAL` | Encryption envelope `INVOIXDB1` key derivation failed or required key passphrase missing. |
| `E_RENDERER_CRASH` | Window | `FATAL` | Electron webContents process died unexpectedly. Window is reloaded and route restored from `sessionStorage`. |
| `E_RENDERER_UNRESPONSIVE` | Window | `WARN` | Electron webContents stopped responding for > 5 seconds. Window reloaded with recovery notice. |
| `E_SYNC_AUTH` | Sync | `ERROR` | Portal rejected sync authentication credentials or session token expired. User must re-authenticate. |
| `E_SYNC_NETWORK` | Sync | `ERROR` | Network disconnected, connection timed out, or portal host could not be resolved. Offline operations continue. |
| `E_SYNC_SERVER` | Sync | `ERROR` | Portal returned HTTP 5xx internal server error. Auto-sync backs off with exponential delay. |
| `E_UPDATE_SIGNATURE` | Update | `FATAL` | Update manifest Ed25519 signature mismatch or ZIP SHA-256 hash differs from signed manifest. Discarded immediately. |
| `E_UPDATE_DOWNGRADE` | Update | `WARN` | Offered update package has a semver equal to or lower than current version. Update rejected. |
| `E_UPDATE_DOWNLOAD` | Update | `ERROR` | Network transfer failure during update package download. Temporary file cleaned up. |
| `E_IPC` | IPC | `ERROR` | IPC invocation threw an unhandled error or received invalid payload arguments. |
| `E_BACKUP` | Backup | `ERROR` | ZIP export or import archive extraction failed or was cancelled. |
| `E_IMPORT` | Interop | `ERROR` | Tally XML, Excel, or bank statement MT940 payload could not be parsed. |
