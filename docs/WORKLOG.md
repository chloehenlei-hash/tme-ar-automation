# TME AR Workspace

- Implemented browser-based CSV, TSV and XLSX ingestion, validation, matching, exception review, approval, archived test batches and legacy XLS test export.
- Source files are in `dist/`. The operational data, historical extraction and private standalone build are outside this checkout.
- The original template groups master data, payment detail and knock-off on one `AR Payment` worksheet. Export uses that column order. Cross-debtor and credit-note export remain held for AutoCount verification.
- The existing Sheets workbook holds the imported source records. This release uses browser storage for decisions and supports review CSV and workspace backup. Hosted Google Sheets connector eligibility is not exposed in the current Sites tool set.
- The matching engine is deterministic. Invoices need a matching code, positive outstanding balance and eligible document date. Approval verifies allocated cash, outstanding balance and credit balances.
- Verify syntax, source-to-Sheets row counts, package and private Site deployment. Validate the first generated test workbook in an AutoCount test company before enabling production import. Push code to the requested GitHub account when repository access is available.
