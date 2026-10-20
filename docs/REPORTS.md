# Invoix Reports Engine Specification (§6)

The Invoix reporting engine is declarative, deterministic, and powered entirely by `@invoix/core/src/reports/engine.js`. It exposes **25 catalogue reports** accessible through the v1 Web API and the native Desktop Accounting explorer.

---

## 1. Response Contract (§6.1)

Every report endpoint returns a standardized JSON envelope:

```jsonc
{
  "ok": true,
  "data": {
    /* Report-specific calculation data */
  },
  "meta": {
    "report": "trial-balance",
    "rule_digest": "497e47ecbd56698bf54b1c7be4e06ee5a4a28e839e9f0ce5d9ce29afb920087a",
    "generated_at": "2026-10-20T12:00:00.000Z",
    "row_count": 28,
    "truncated": false,
    "coverage": {
      "scope": "company",
      "status": "complete", // "complete" | "partial" | "unknown"
      "facet_availability": { "period": "complete", "entity": "complete" },
      "omitted_count": 0,
      "notes": []
    }
  }
}
```

### Invariants:
1. **Deterministic Data**: Non-deterministic fields (`generated_at`, request ids) live strictly within `meta`, never inside `data`, ensuring byte-stable snapshots in golden tests.
2. **Honest Coverage**: If data is queried over a partial sync or older build, `meta.coverage.status` explicitly reports `"partial"` with diagnostic notes.

---

## 2. Complete Catalogue of 25 Reports (§6.3)

| # | Report Name | Endpoint Slug | Calculation Source & Nature |
|---|---|---|---|
| 1 | **Trial Balance** | `trial-balance` | Aggregates `voucher_entries` joined to `ledgers`. Calculates opening balances, period debit/credit movements, and closing debit/credit totals with balance verification. |
| 2 | **Balance Sheet** | `balance-sheet` | Aggregates Asset groups (`ASSET`), Liability groups (`LIAB`), and Equity groups (`EQUITY`) as at target date. Equity dynamically includes net P&L profit. |
| 3 | **Profit & Loss** | `profit-and-loss` | Net Revenue (`REVENUE`) minus Direct & Indirect Expenses (`EXPENSE`) for period, yielding Gross & Net Profit/Loss. |
| 4 | **Cash & Bank** | `cash-and-bank` | Balances and day-wise movement breakdown for all ledgers where `kind IN ('CASH', 'BANK')`. |
| 5 | **Cash Flow** | `cash-flow` | Indirect cash flow: Operating activities (P&L adjusted for working capital changes), Investing activities, and Financing activities. |
| 6 | **Day Book** | `day-book` | Sequential chronological listing of all vouchers posted on a date (or range), detailing voucher type, party, narration, debit/credit, and running balance. |
| 7 | **Sales Register** | `sales-register` | Period-wise sales documents with taxable values, CGST, SGST, IGST, cess splits, and grand totals. |
| 8 | **Purchase Register** | `purchase-register` | Period-wise inward supply invoices with supplier GSTIN, tax breakup, and gross purchase amounts. |
| 9 | **Outstanding / Ageing** | `outstanding` | Customer receivable and vendor payable ageing buckets (`0-30`, `31-60`, `61-90`, `90+` days) derived from `settlements` and unpaid invoices. |
| 10 | **Stock Summary** | `stock-summary` | Current inventory positions by item, godown, and batch with unit of measure and total valuation. |
| 11 | **Stock Ageing** | `stock-ageing` | Inventory ageing analysis based on days elapsed since last stock inward movement. |
| 12 | **Stock Valuation** | `stock-valuation` | Quantity × valuation rate per item and godown; strictly reconciles with `stock_ledger.balance_value`. |
| 13 | **Reorder Report** | `reorder` | Identifies inventory items where available balance quantity is below defined `reorder_level`. |
| 14 | **Batch Expiry** | `batch-expiry` | Monitors item batches nearing expiry within a configurable horizon (default 90 days). |
| 15 | **Bank Reconciliation** | `bank-reconciliation` | Reconciles bank statement lines with book entries, detailing statement balance, book balance, and unreconciled differences. |
| 16 | **Cheque / PDC** | `pdc` | Tracks post-dated cheques (issued, due, cleared, bounced) grouped by bank and maturity week. |
| 17 | **TDS Summary** | `tds-summary` | Tax Deducted at Source entries by section, taxable base, deducted amount, and deposit challan details. |
| 18 | **TCS Summary** | `tcs-summary` | Tax Collected at Source entries by section, collectable base, and collected amounts. |
| 19 | **GSTR-1** | `gstr1` | Outward supplies mapped into B2B, B2CL, B2CS, CDNR, and HSN summary payloads. |
| 20 | **GSTR-3B** | `gstr3b` | Summary return tables: 3.1 Outward supplies, 4. Eligible ITC, 5. Values of exempt/nil-rated supplies. |
| 21 | **GSTR-2A Reconciliation** | `gstr2a-reconciliation` | Fuzzy matcher comparing book purchase invoices against portal 2A/2B inward feeds with mismatch classification. |
| 22 | **Excise Register** | `excise-register` | Head-wise excise duty records where applicable. |
| 23 | **Payroll Register** | `payroll-register` | Employee monthly earnings, statutory deductions (PF, ESI, TDS), and net payout registers. |
| 24 | **Godown Summary** | `godown-summary` | Multi-location inventory stock levels and valuation breakdown per godown. |
| 25 | **Ledger Statement** | `ledger-statement` | Full account statement for a specific ledger: opening balance, chronological movements, voucher references, and running balance. |

---

## 3. Universal Exporters (§6.4)

Exporting is invoked via `/api/data/v1/reports/<slug>/export?format=<format>`:
- **`csv`**: UTF-8 encoded with byte order mark (`\uFEFF` / `0xEF 0xBB 0xBF`) for Excel compatibility, strict RFC-4180 quotation.
- **`xlsx`**: Multi-sheet workbook generated via SheetJS.
- **`json`**: Structured deterministic report JSON with full metadata.
- **`pdf`**: PDF document definition compatible with `pdfmake` and bill-theme print templates.
