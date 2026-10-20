# Invoix Architecture Specification

## 1. System Overview

Invoix is an enterprise double-entry accounting, inventory management, and statutory compliance platform designed with an **offline-first, single-engine architecture**. It is deployed across two synchronized environments:

1. **Desktop Client (`invoix-app@1.1.1`)**: Electron-based desktop application providing zero-latency billing, native printing, local SQLite persistence, and offline statutory queue draining.
2. **Web Cloud Portal (`invoix-web@1.1.1`)**: React + Express cloud portal providing multi-device ledger inspection, 25 declarative reports, draft approvals, settlements, and legacy XML migration.

Both environments share the vendored **`@invoix/core`** engine package, which is pinned and verified byte-for-byte across both repositories via the `check:core-parity` SHA-256 tree digest gate.

```
+---------------------------------------------------------------------------------+
|                                 @invoix/core                                    |
|   - TDL Rule Registry & Canonical Digest Engine (SHA-256)                       |
|   - Integer Paise Double-Entry Posting Engine (20 Voucher Types)                |
|   - Statutory Compliance (GSTR-1, GSTR-3B, GSTR-2A, E-Way Bill, E-Invoice)       |
|   - 25-Report Engine with Deterministic Snapshots & Universal Exporters         |
|   - Legacy Tally XML Serialization & Tolerant Parser Pipeline                  |
+---------------------------------------------------------------------------------+
          ^                                                       ^
          | (Byte-identical vendoring)                            | (Byte-identical vendoring)
+------------------------------------+                 +------------------------------------+
|            Desktop Client          |                 |             Web Portal             |
|          (Electron / SQLite)       |                 |        (Express / asm.js)          |
|  - Native POS / Offline Billing    |   Bi-directional|  - Cloud Ledger & Dashboard        |
|  - Background JobRunner Engine     |<================>  - 25 v1 Report Endpoints & Export |
|  - Statutory Portal Queue Drainer  |   Op-Log Delta  |  - V1 Master Writes & Draft Inbox  |
|  - Local Direct Print Pipelines    |                 |  - Legacy XML Staging & Commit     |
+------------------------------------+                 +------------------------------------+
```

---

## 2. Invariants & Accounting Rules

### 2.1 Double-Entry Balance & Integer Paise Arithmetic
- Every financial document posted through `core.posting.postVoucher` satisfies:
  $$\sum \text{Debit} \equiv \sum \text{Credit}$$
  computed in integer paise ($1 \text{ INR} = 100 \text{ paise}$) to completely eliminate floating-point rounding errors.
- Unbalanced transactions throw a typed `UnbalancedVoucherError` and are rejected before touching persistent storage.
- All 20 statutory voucher types (`SALES`, `PURCHASE`, `RECEIPT`, `PAYMENT`, `CONTRA`, `JOURNAL`, `DEBIT_NOTE`, `CREDIT_NOTE`, etc.) are asserted across a comprehensive table-driven balance matrix.

### 2.2 Dual-Table Relationship: `invoices` vs `vouchers`
To ensure clean forward migration without breaking legacy desktop print templates:
- **Authoritative Source for Accounting & Reports**: The `vouchers` and `voucher_entries` tables are the sole source of truth for double-entry ledgers, stock valuation, trial balances, and statutory returns.
- **Legacy `invoices` Table**: Serves as a read-compatible projection containing document printing metadata (shipping terms, dispatch documents, vehicle numbers, theme settings).
- **Write-Path Synchronization**: Any bill created locally or approved from a web draft atomically writes the `vouchers` record and the `invoices` projection inside a single SQLite transaction.

---

## 3. Statutory Honesty Architecture (§5)

### 3.1 Zero Fabrication Principle
Official statutory identifiers (Invoice Reference Number `IRN`, E-Way Bill Number `EWB`, Acknowledgement Number `AckNo`) cannot be generated locally.
- **Reference Hash**: `computeLocalReferenceHash()` generates a deterministic SHA-256 string for internal correlation and duplicate request prevention. It is strictly forbidden to display this value as an IRN or embed it into a verification QR code.
- **Status State Machine**:
  $$\text{NOT\_APPLICABLE} \longrightarrow \text{QUEUED} \longrightarrow \begin{cases} \text{REGISTERED} & (\text{Portal IRN \& QR assigned}) \\ \text{FAILED} & (\text{Actionable portal error surfaced}) \end{cases}$$
- **Document Rendering**: Invoices and PDFs display honest status badges (`Not registered`, `Queued`, `Registered`, `Failed - retry`). Official QR codes are only rendered when issued directly by the NIC/GSP portal.

### 3.2 Offline-First Statutory Queue
- Billing and local invoice generation operate 100% offline.
- When an invoice requires statutory registration, a job is inserted into `statutory_jobs` with a deduplication key.
- The `JobRunner` background daemon attempts portal authentication and registration when network connectivity is available, recording raw HTTP requests and responses in `statutory_portal_calls` for forensic auditability.

---

## 4. Background Job Engine (§8)

Both client and server utilize persistent background job queues:
- **Desktop `JobRunner` (`src/main/services/job-runner.js`)**:
  - Persists jobs in SQLite `jobs` table with deduplication keys, retry counters, and exponential backoff.
  - Automatically drains statutory registration jobs, backup routines, and synchronization deltas.
- **Web Import & Draft Worker**:
  - Handles asynchronous parsing of legacy XML documents and stages records in `import_jobs`.

---

## 5. Synchronization & Core Parity (§3)

- **Operation Log (`op_log`)**: All write actions (creation, update, deletion of masters, vouchers, and settlements) record sequential mutation entries keyed with the canonical `rule_digest`.
- **Sync Protocol**: The `/api/sync/delta` endpoint transfers bi-directional operation logs between desktop and web, verifying rule digest compatibility before applying changes.
- **Parity Gate**: The `npm run check:core-parity` CLI script hashes all files in `packages/invoix-core` (excluding `PARITY.txt`) and enforces identical digests across both repositories. Divergence breaks CI immediately.
