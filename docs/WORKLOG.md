# TME AR Workspace

- Implemented browser-based CSV, TSV and XLSX ingestion, validation, matching, exception review, approval, archived test batches and legacy XLS test export.
- Source files are in `dist/`. The operational data, historical extraction and private standalone build are outside this checkout.
- The original template groups master data, payment detail and knock-off on one `AR Payment` worksheet. Export uses that column order. Cross-debtor and credit-note export remain held for AutoCount verification.
- The existing Sheets workbook holds the imported source records. This release uses browser storage for decisions and supports review CSV and workspace backup. Hosted Google Sheets connector eligibility is not exposed in the current Sites tool set.
- The matching engine is deterministic. Invoices need a matching code, positive outstanding balance and eligible document date. Approval verifies allocated cash, outstanding balance and credit balances.
- Recovered 893 complete debtor rows, 4,047 open invoices, 25 debit notes and 228 statement credits. Six debtor rows lacked a matching name in the report extraction. All open-item debtor codes joined to the loaded master. No credit-note or payment-advice source records were recovered.
- Verified source-to-Sheets end rows, statement opening-to-closing reconciliation, Node validation and the browser workflow using a synthetic receipt. The browser generated one test batch, disabled repeat export and kept its re-download action available. AutoCount import has not been tested.
- Site published privately at `[existing private Site]` from commit `88424ba2a2f785b223b40803fb2056a80a98db02`. A preloaded local HTML and a code-only ZIP are in the task outputs.
- Next steps are to obtain the remaining source files and validate payment method, receipt numbering, knock-off and cross-debtor handling in an AutoCount test company. The connected GitHub reader found `dshrui`, but repository creation needs that account's authenticated write session. The local GitHub CLI is signed in to a different account.

## Single-page revision

- Replaced the dashboard with a single Chinese-language flow. Debtor List, Outstanding Invoice and Credit Note each receive a check mark after validation. The third valid file unlocks the bank upload. The progress bar advances during reading and matching, and results display matched receipts and one reason per unmatched receipt.
- Preserved browser backups, review actions and test exports under the same page. Added native browser readers for the supplied AutoCount GZ reports and text-based Public Bank PDF. Excel and CSV remain supported.
- The PDF footer identifies the source as Public Bank. Read back 228 transactions and compared every date, amount, running balance and prior memo fingerprint with the original extraction. The report balances reconcile. Migrated the old browser keys while preserving associated reviews and batch keys.
- Browser tested from an empty batch using both original AutoCount reports, an empty Credit Note CSV and the original PDF. Confirmed the upload lock, three check marks, progress to 100%, 228 result rows and individual exception reasons.

## Optional Credit Note

- Only Debtor List and Outstanding Invoice are required to unlock bank upload. Credit Note retains its usual parsing and validation when supplied. The workspace reuses existing source uploads and review storage.
- Browser verified that both preloaded reports unlock bank upload while Credit Note is blank, and that the saved statement still reaches 100% and shows 228 results.

## English UI and outlet matching

- Translated the full one-page interface, including validation, progress, results, reviews and exports. Unmatched receipts now appear in expandable issue groups that retain their per-receipt reason.
- Recognized full TME references when the bank memo runs them into preceding text or omits separators. Kept invoice date, uniqueness and amount checks. The recovered 228 credits now show 8 matched, 6 possible matches and 2 AEON receipts needing outlet-level advice.
- Put optional Payment Advice and its CSV template beside bank upload. Uses exact invoice and DebtorCode allocations and checks that the cash split equals the bank amount before matching. Browser verified that one test receipt was automatically rechecked and split into two outlets after payment advice upload.

## Demo and Collection Advice PDFs

- Defaulted the English site to a sample-only demo with preloaded accounting files, a three-outlet reconciliation, grouped exceptions, ignored receipts and a ready sample XLS export. Live and demo data use separate browser storage.
- Recognized GrabMart and Touch n Go in bank memo text and put them only in Ignored. This runs before matching and excludes the same entries from review and export. Rechecked the original Public Bank PDF and verified 21 ignored receipts in the historical batch.
- Added PDF support for the supplied Collection Advice format. Verified the printed total from its 31 lines. The workflow resolves invoice numbers and recorded PO references to DebtorCodes, then requires bank payer/reference and amount evidence. The supplied PDF remains pending against the historical invoices and bank credits.
- Verified the default demo with zero file inputs, a three-outlet match, ignored payouts and a generated synthetic XLS in the browser. Tested the supplied PDF through the local browser upload and verified the private standalone copy preloads the parsed advice in its live view.

## Development migration

- Saved a private iMac backup of the workspace, original Git objects, available source reports and accessible conversation prose. The original checkout remains on its original commit.
- Replayed the six original revisions in a separate checkout. Removed direct private spreadsheet links and live Sites locators from the new history. The finance sheet link can be set locally in the browser. Kept the baseline and original-to-migrated commit map in the offline backup.
- Added `PROJECT_HANDOVER.md`, `AGENTS.md`, `.gitignore`, a dependency-free static preview server and a synthetic regression suite. Preserved and adapted the optional desktop extraction tools under `tools/local/`.
- Verified `node --test` with Node.js 24. All eight checks passed. They cover static assets, the three-outlet sample, invoice/bank checks, skipped payment channels, supported PDF shapes and the test XLS container.
- The target repository is Private under `dshrui`. At preparation time the GitHub connector had no repository creation operation and the target repository was absent. Codex Cloud listed a runnable default environment with no repositories attached. Production Sites and finance services are outside this migration.

## Current UI for private GitHub review

- Added the batch rail, contextual start action, full-width desktop table and action-based receipt reviewer. The reviewer can suggest partial payment where a verified payer has one referenced invoice. Review later stores a draft, and the export section presents both eligible test receipts and confirmed receipts on hold.
- Preserved the existing browser-local finance sheet setting and synthetic demo. The standalone containing the original finance batch stays outside the repository.
- Verify with `node --test`; open `dist/index.html` for the synthetic Demo.

## AutoCount PDF uploads

- Debtor List and Outstanding Invoice List accept the PDF exports of AutoCount's Debtor Listing and Outstanding AR Invoice. Invoice rows must add up to the total printed for each currency. Page numbering must be complete. The Debtor Listing prints no total to check.
- AutoCount's AR Credit Note Listing PDF cuts the last digit off numbers such as CN-YYMM-NNNN, so that file is refused with an explanation. The listing also shows original amounts, not what is still available.
- AutoCount PDFs declare a smaller compression window than they use. `pdfPageText` reads those streams as raw deflate.

## Credit note knock-off and matching audit

- Credit Note accepts AutoCount's "AR Credit Note Listing with KnockOff Detail" in Excel. Only the part not yet knocked off is available. Count and total must match the report.
- A short payment that names its invoices takes an unused credit note of the same account when exactly one set of up to three covers the gap. Without a named invoice it is only a suggestion in Needs Review. Receipts with a deduction stay on hold for OR export.
- Audited matches against a later outstanding list. Amount-only matches for an unknown payer were often wrong, so they moved to Needs Review. A lone combination of invoices that adds up is no longer preselected. Whole months or the dates named in the bank memo are.
- Payer names now tolerate missing spaces, names cut by the bank and small spelling differences. Near spellings show "Check name" and are left out of bulk confirmation, as are all suggestions.

## Demo removed

- At the user's request the app has no demo. Sample results were mistaken for real ones. The sample batch is now a test fixture, and the list header names the loaded statement and its dates.

## Simpler review

- The review panel shows the bank statement and the invoice side by side with one short verdict. Longer reasons and the raw bank memo are under Details.

- The panel is one table with a tick for Name, Invoice no. and Amount. Invoice no. is ticked only when the bank text names that invoice or a payment advice lists it. A similar but unequal name is not ticked.

## Name and amount rules (user, 7 Dec)

- Name and amount agree with exactly one open invoice: Matched, even without an invoice number. When several of the customer's open invoices share that amount, it goes to Needs Review with all of them listed (the user rejected picking the oldest).
- Name agrees, amount does not: Needs Review.
- Name not recognised: every open invoice of that amount is listed with its invoice number and customer, in Needs Review.

## Copy for AutoCount

- AutoCount's Import AR Payment reads the clipboard, not a file. The user pasted the whole exported sheet and got "Not valid Doc No for import found", probably because the note column and the two rows above the column names came along. OR Export now copies only the column names and rows, tab separated with dd/MM/yyyy dates, and keeps the XLS as a fallback. The paste itself has not been verified in AutoCount.

- Finance tools can clear the export history so confirmed receipts can be exported again (after a failed paste). The payment method defaults to BANK:PBB, the user's AutoCount code for Public Bank.
