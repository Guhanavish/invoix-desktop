# Changelog

All notable changes to Invoix (web portal + desktop app) are recorded here.
Desktop releases ship a portable ZIP + NSIS installer together, always built
from the same source.

## [1.1.1] — 2026-10-20

- **Remediation & Double-Entry Accounting Engine Suite (Phase 1 Brief Completion)**:
  - Vendored `@invoix/core` with byte-identical parity check (`check:core-parity`) enforced across desktop and web repositories.
  - Implemented full double-entry posting matrix for all 20 voucher types with integer paise math and exact debit-credit balancing.
  - Built declarative 25-report engine (`ReportEngine`) returning standardized §6.1 contract (`ok`, `data`, `meta`) with honest `coverage` tracking.
  - Added byte-stable golden snapshot suite (`test:golden`) covering all 25 reports.
  - Built universal report exporters for CSV (UTF-8 BOM + RFC-4180 quoting), Excel XLSX (SheetJS), JSON, and PDF (pdfmake).
  - Cleaned statutory identifiers: zero local fabrication of IRN / EWB numbers, honest UI status badges, offline `statutory_jobs` queue, and `StatutoryPortalClient`.
  - Mounted `/api/data/v1/` web routes for all 25 reports, exports, master writes with 409 conflict checks, draft vouchers, settlements, and OpenAPI 3.1 specification.
  - Built legacy XML import pipeline (upload -> audit inspection -> idempotent atomic commit).
  - Implemented desktop background `JobRunner` with SQLite persistence.
  - Added desktop Accounting Reports Explorer with all 25 catalogue reports.
  - Implemented reverse legacy export endpoint (`GET /api/data/v1/export/legacy`) supporting LedgerList, StockItemList, GodownList, and VoucherList in XML/JSON formats.
  - Enforced statutory honesty on E-Way Bill application (eliminated fabricated random numbers; queued offline in `statutory_jobs` or registered via `StatutoryPortalClient`).
  - Added token revocation store and `POST /api/auth/signout-all` to invalidate all active sessions for a user.
  - Upgraded Desktop `sync-service.js` with incremental delta sync (`POST /api/sync/delta`), pulling and pushing operations with automatic fallback to full database upload on drift.
  - Enhanced Web Portal `Reports.jsx` with 25-report catalogue viewer, tabular data grid, direct exports, and legacy XML import staging/committing wizard.
  - Seeded default print templates across all 20 voucher types into `print_templates`.
- Overhauled desktop and web Google Authentication: dedicated `/auth/desktop` bridge with loopback receiver and instant popup closing.
- Separate new-user onboarding view (`/auth/google-setup`) collecting custom User ID / Username and Password for first-time Google signups.
- Dual-auth backend with scrypt password hashing; users can sign in with either Google or User ID + Password.
- Mandatory web cookies policy: removed decline option; unified cookie consent model.
- Fixed tax-breakup table CGST and SGST column ordering in PDF generator.
- Added automatic `saveDatabase()` persistence calls across customers, products, company, payment, and deletion handlers.
- Wired reverse charge (RCM) tax computation and storage (`rcm_cgst_total`, `rcm_sgst_total`, `rcm_igst_total`, `rcm_tax_total`).
- Plumbed `reference_type` and `reference_id` into customer ledger entries.
- Added SHA-256 integrity verification to auto-update downloaded ZIP files.
- Added HTML escaping in release notification emails.
- Made default `TOKEN_SECRET` fatal on all production hosts.

## [1.1.0] — 2026-10-12

- Added Bill Theme Customization: visual drag-and-drop designer for bill sections, custom accent colors, header styles, and 11 customizable sections.
- Unified bill theme tokens across desktop PDF generation and web paper preview.
- Added workspace dark mode with custom theme context, toggle, and responsive tokens.
- Interactive 3D Golden Fibonacci Orb animation on landing page hero.

## [1.0.6] — 2026-09-17

- Fixed Manage Organizations/company-switcher layout overflow and button clipping.
- Sidebar New Invoice double-highlight/touch-navigation fix.
- Username is always per-user (no personal data leaks across accounts).
- Completed web UI rebuild sweep (PageHead/Reveal/AnimatedList everywhere).
- Portable ZIP rebuilt Explorer-safe: single top-level folder, verified on write.

## [1.0.5] — 2026-09-12

- First-time Google sign-in picks a user-chosen User ID before account creation.
- Motion system v2 across web + desktop (transform/opacity only).
- Auto safety backup before updates, dark mode fixes, print-to-PDF.

## [1.0.4] — 2026-09-12

- Implemented web portal security gate and Google Identity Services button refinements.
- Tier-aware versioned storage reads (`loadVersionedJSON` with monotonic `__rev`).
- Cache-control max-age headers for fresh reads across storage tiers.

## [1.0.3] — 2026-09-11

- Added login gate and email OTP verification system.
- Cookie consent management and anonymous privacy-respecting analytics.
- Mobile navigation bar and responsive layout enhancements.

## [1.0.2] — 2026-09-07

- Added UI state coverage with loading skeletons, comprehensive validation, and pagination.
- Customer and product search with live filters.
- Aging buckets and receivables tracking in customer ledger.

## [1.0.1] — 2026-09-07

- Dual storage tier integration: Backblaze B2 primary object storage + Vercel Blob mirror.
- In-place auto-update service with background version checking and pre-update backup.
- Customer and product CSV/Excel import and export.

## [1.0.0] — 2026-08-28

- Initial public release of Invoix offline-first GST billing application.
- Desktop Electron app with in-memory `sql.js` SQLite database and PDF invoice generation via `pdfmake`.
- Full GST tax invoice calculation with CGST, SGST, IGST, cess, discounts, and amount in words.
- Web mirror portal with invoice drafts, pending approvals tray, and cloud synchronization.
