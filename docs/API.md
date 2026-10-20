# Invoix REST & Web API v1 Specification (§7)

The Invoix Web API provides authenticated endpoints under `/api/data/v1/` for master records, financial documents, settlements, declarative reports, and legacy XML imports.

---

## 1. Authentication & Security (§7.1)

All `/api/data/v1/` endpoints require a valid JSON Web Token in the `Authorization` header:
```http
Authorization: Bearer <jwt-token>
```
The authenticated user ID is extracted solely from the token. Access to tenant data is hermetically isolated to the user's SQLite database.

---

## 2. Master Data Write Endpoints (§7.2)

Master data endpoints write directly into the tenant database, validate against duplicate names (returning `409 Conflict`), and record an `op_log` row for client synchronization.

### 2.1 Customers
- **Create**: `POST /api/data/v1/customers`
  - Body: `{ name, phone, email, gstin, address, city, state, state_code, pincode }`
  - Rejects duplicates with `409 Conflict` and `{ existing_id }`.
- **Update**: `PATCH /api/data/v1/customers/:id`
  - Body: Partial customer fields.

### 2.2 Products / Stock Items
- **Create**: `POST /api/data/v1/products`
  - Body: `{ name, description, hsn_code, unit, price, gst_rate, cess, is_service, stock_quantity, reorder_level }`
  - Rejects duplicates with `409 Conflict`.
- **Update**: `PATCH /api/data/v1/products/:id`

### 2.3 Ledgers
- **Create**: `POST /api/data/v1/ledgers`
  - Body: `{ company_id, group_id, name, code, kind, opening_balance, opening_type }`
  - Rejects duplicates with `409 Conflict`.
- **Update**: `PATCH /api/data/v1/ledgers/:id`

### 2.4 Godowns & Tax Units
- `POST /api/data/v1/godowns`, `PATCH /api/data/v1/godowns/:id`
- `POST /api/data/v1/tax-units`, `PATCH /api/data/v1/tax-units/:id`

---

## 3. Financial Documents & Draft Workflow (§7.3)

Draft vouchers allow web clients to create unposted vouchers that are inspected and approved by the desktop client or authorized administrators.

- **Create Draft**: `POST /api/data/v1/vouchers/drafts`
  - Accepts full voucher payload with line items, tax details, and entry splits.
  - Returns `201 Created` with unique draft UUID.
- **List Drafts**: `GET /api/data/v1/vouchers/drafts`
- **Get Draft**: `GET /api/data/v1/vouchers/drafts/:id`
- **Approve Draft**: `POST /api/data/v1/vouchers/drafts/:id/approve`
  - Atomically writes voucher + entries + stock ledger into live database.
  - Idempotent: repeated approval calls return `{ success: true, idempotent: true }`.
- **Reject / Delete Draft**:
  - `POST /api/data/v1/vouchers/drafts/:id/reject`
  - `DELETE /api/data/v1/vouchers/drafts/:id`

---

## 4. Settlements (§7.4)

- **Record Settlement**: `POST /api/data/v1/settlements`
  - Body: `{ company_id, party_id, voucher_id, invoice_id, amount, mode, cheque_no, cheque_date, bank_name, is_pdc, pdc_due_date }`
  - Automatically updates `invoices.paid_amount` and appends `op_log`.
- **Query Settlements**: `GET /api/data/v1/settlements?company_id=&party_id=&from=&to=`

---

## 5. Legacy XML Import Pipeline (§7.5)

Tolerant XML import pipeline supporting Tally XML export envelopes:

1. **Upload & Stage**: `POST /api/data/v1/import/legacy`
   - Accepts multipart file or JSON body with XML payload.
   - Parses ledgers, stock items, godowns, and vouchers into a staged audit payload.
   - Returns `{ job_id, counts, audit }`.
2. **Audit Inspection**: `GET /api/data/v1/import/legacy/:job_id`
   - Returns opening balance summaries, voucher counts per type, and unmatched rows.
3. **Error Report**: `GET /api/data/v1/import/legacy/:job_id/errors?format=csv`
   - Downloads CSV error report with UTF-8 BOM.
4. **Commit Staged Records**: `POST /api/data/v1/import/legacy/:job_id/commit`
   - Atomically inserts staged records and writes `op_log` entries.
   - Idempotent: subsequent commit requests are safe no-ops.

---

## 6. Declarative Reports (§6.2, §6.3)

- **List Catalogue**: `GET /api/data/v1/reports`
- **Execute Report**: `GET /api/data/v1/reports/:name`
  - Parameters: `company_id`, `as_of_date`, `from`, `to`, `ledger_id`, `limit`, `offset`.
  - Returns standard `{ ok: true, data, meta }` response contract.
- **Export Report**: `GET /api/data/v1/reports/:name/export?format=csv|xlsx|json|pdf`

---

## 7. OpenAPI 3.1 & Deprecated v0 Aliases (§7.6)

- **OpenAPI 3.1 Specification**: `GET /api/data/v1/openapi.json`
- **Deprecated v0 Route Aliases**:
  - `/api/data/reports/trial-balance`
  - `/api/data/reports/day-book`
  - `/api/data/reports/gstr1`
  - `/api/data/reports/gstr3b`
  - `/api/data/reports/aging`
