# TME AR Automation project handover

## Objective

Give TME Finance a fast way to reconcile incoming bank receipts against outstanding invoices, including one head-office payment that pays invoices for several outlets. Produce a reviewable AutoCount AR Payment test workbook where data and the accounting treatment are verified. Preserve the existing project and continue development on the same private GitHub repository and Codex Cloud conversation from the iMac and MacBook.

## Requirements and decisions

- Use a single English page. Show a populated test experience immediately. The user can watch a sample check, inspect matching and exception results, review allocations and try a test export without providing a file.
- Preserve a distinct Live Batch view. Load and validate the Debtor List and Outstanding Invoice List before importing a statement. Credit Note is optional. Show a check for each loaded source and visible progress during reconciliation.
- Accept CSV, TSV and XLSX for supported inputs, the supplied AutoCount GZ layouts for debtor and outstanding invoice reports, the supported text-based Public Bank Account Summary PDF, and the supplied text-based Collection Advice PDF layout. Payment Advice also supports CSV or spreadsheets using the app's template.
- A collection advice should identify invoices first. Look up the exact underlying invoice or a unique explicitly recorded TME invoice/PO reference, use its actual DebtorCode to find the outlet, verify the allocations and totals, then match one bank credit by payer or explicit reference and exact amount. Allow one credit to span several debtor codes. Accounts staff review the result.
- Keep Matched, Unmatched and Ignored separate. Group unmatched transactions in expandable panels by reason. Show candidate invoices, outlets and amounts where evidence supports a possible match. Never infer an outlet solely from a head-office name or an amount.
- Ignore GrabMart and Touch ’n Go payouts before matching or review. Keep a read-only history in Ignored. Other gateway entries follow the existing review classification.
- Keep review approval and export separate. Preserve deduplication, the available balance and cash checks, reopen/exclusion controls, and an export history that supports re-download. AutoCount stays outside the app's write path.

## Implemented functionality

- The sample batch opens with synthetic accounting files, reconciliation results, a PDF-style Collection Advice example that spans three outlets, ignored payout samples, grouped issues and a preapproved sample for test export.
- Live reconciliation normalizes TME invoice references that run into earlier memo text or omit separators. It checks uniqueness, dates, currency and amounts. It supports single invoice matches, same-debtor and cross-debtor allocations, partial payments, and candidate matches requiring human confirmation.
- Reconciliation verifies individual bank balance movements and opening/closing totals for the supported bank PDF. The Collection Advice parser verifies its printed total against parsed lines and interprets the advice separately from the bank credit.
- The UI provides allocation review, exclusion and reopening. Live workspaces can be exported and restored as browser backups. A receipt in an existing test batch cannot enter a new test batch.
- Legacy XLS test export follows the existing AutoCount AR Payment column order. A preapproved single-debtor synthetic receipt was exercised end-to-end through approval/export, and a separate multi-outlet split was verified in the browser.

## Architecture and integrations

The original site is a static HTML, CSS and JavaScript app. `dist/` contains the browser runtime and is already the deployable build. There is no application server, database migration, external runtime dependency or secret environment variable.

| File | Purpose |
| --- | --- |
| `dist/index.html`, `dist/style.css` | Accessible single-page layout and styling |
| `dist/app.js` | Demo/live workspaces, controls, review, storage and exports |
| `dist/core.js` | Validation, reconciliation, allocation and payout rules |
| `dist/inputs.js` | Delimited/Excel routing, supported GZ and PDF layouts |
| `dist/workbook.js` | Browser XLSX reader and BIFF8 XLS writer |
| `dist/demo.js` | Synthetic fixture and preapproved sample |
| `scripts/preview.mjs`, `test/workspace.test.mjs` | Dependency-free development preview and smoke tests |
| `tools/local/` | Optional local-only report and workbook preparation tools |

- Google Sheets is a private archive used during prior work. The website has no live Sheets sync. Use the browser-local finance sheet link in Backups and finance tools as needed. Avoid storing the private workbook URL in Git. The connected Google Drive account and private workbook remain managed on the original workspace.
- The private Sites deployment is independent of GitHub migration. The private Site identifier and links were retained in the iMac backup. The migrated source declares the static directory, with no connection to the live Site.
- Browser state contains uploaded data, reviews and batches for that browser and origin. Demo and Live use different keys. The shared repository and Cloud Task synchronize development, while actual finance state remains in the authorized data location or a protected local backup.
- There is no application API key, database URL or `.env` requirement. The optional desktop export tools already relied on bundled `xml-js` and `@oai/artifact-tool` libraries. The cloud application and synthetic test suite do not need them.

## Known limits and open work

- A real AutoCount import has yet to be verified in an AutoCount test company. Validate payment method, numbering and invoice knock-offs. The app deliberately holds cross-debtor and credit-note cases from XLS export until the team confirms the accounting treatment. Reconciliation can show these cases for review.
- The PDF readers target the known text-based layouts. Other bank/vendor layouts and scanned files may require a different parser or a spreadsheet export. A Collection Advice with external document numbers or unrecorded PO references remains pending. A same-amount bank credit alone is insufficient evidence.
- Browser-based reviews do not automatically synchronize across devices. Private source files, finance spreadsheets, invoice/bank extracts and browser backups belong in authorized storage and must stay out of GitHub and Cloud tasks.
- Unresolved real batches remain unresolved. The latest supplied Collection Advice parsed and totaled correctly, but could not be linked to the available outstanding invoices or the available bank credits. Its actual row details and input file are in the private iMac materials.

## Code and conversation provenance

The migration contains the existing application and sanitized history, rather than a reimplementation. Six original site revisions were replayed in a separate checkout. Private integration locators were removed from the GitHub-bound history. The untouched iMac repository and local backup retain the original commit identities and full configuration. The commit map is stored locally alongside the archive.

The handover comes from the accessible `TME account system` Codex conversation, the relevant `TME account` ChatGPT conversation, the original Git history and the project worklog. A private local prose snapshot preserves 11 available Codex turns and 5 earlier ChatGPT turns. Connector results did not include the older ChatGPT attachment bodies. Some temporary source downloads were unavailable during migration. The available originals, prepared financial extracts and Excel deliverables remain in the private backup. No missing decisions or attachments were reconstructed from guesswork.

## Cloud setup and first task

- Repository target is `dshrui/tme-ar-automation`, with visibility set to Private and `main` as the baseline. Check the repository owner and effective access before any remote write.
- Use Node.js 24 and a private, owner-only environment where the account supports it. No install or environment variables are needed. Use `node --test` as the initial verification command, and `node scripts/preview.mjs` for a preview.
- First Cloud task should check out `main`, read this file and `AGENTS.md`, run the tests, then smoke-test the static assets. It should report the checked-out SHA and any limits. Use synthetic Demo data for the check.
- After the initial task exists, open that same task on either device while signed in to the same ChatGPT account and workspace. Continue by sending a follow-up in that task. Use feature branches and review commits before merging to `main`.

## Recommended next steps

1. Finish repository and Codex Cloud verification against the migrated `main` commit.
2. Validate the supported XLS schema in an AutoCount test company using synthetic or approved isolated data.
3. If Finance requests real cross-device shared review state, confirm the authorized storage and syncing requirements before implementation. The private Sheets archive and per-browser session remain separate until then.
