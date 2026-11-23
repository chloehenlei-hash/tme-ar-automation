# TME AR Automation

- Read `PROJECT_HANDOVER.md` and `docs/WORKLOG.md` before starting a new task. Confirm the working tree and branch before editing.
- Preserve the existing English, single-page workflow. Opening the app goes to Demo with synthetic data and visible results. Live batch data and Demo data use different browser storage keys.
- In Live, the Debtor List and Outstanding Invoice List are required. Credit Note and Payment Advice are optional. Keep file errors and reconciliation reasons readable. Keep unmatched receipts grouped by reason.
- Treat amounts as integer cents. Resolve a Collection Advice line to an exact invoice number or a uniquely recorded reference, then identify its DebtorCode and outlet. Verify the payer or bank reference and the cash total before allocating an incoming receipt. Keep unverified or ambiguous cases for review.
- Skip GrabMart and Touch ’n Go before matching, review and export. Keep their read-only Ignored records visible. Preserve the existing treatment of other payment gateways unless the user requests a rule change.
- Preserve human review, reconciliation checks and duplicate export protection. AutoCount exports are test XLS workbooks until validated in an AutoCount test company. Keep cross-debtor and credit-note export safeguards. Never perform a live accounting import without an explicit new request.
- The app is static and has no package dependencies. Use Node.js 24 for development. Run `node --test`. Start a local preview with `node scripts/preview.mjs`. No install or build step is required.
- Keep secrets, finance files, real customer/outlet records, browser backups and transcripts outside the repository and Cloud tasks. Use synthetic fixtures. Use browser-local configuration for the finance sheet link. Do not add production Site identity, service credentials or real data to the source.
- Keep `main` as the shared baseline. Work on a branch, use small commits, and review diffs before merging. Do not force-push, reset another checkout, publish a site or modify production integrations unless explicitly authorized.
- Ask before adding dependencies. When Python is needed for private tooling, use an activated `.venv` initialized with `uv venv --python 3.10` and use `uv pip` for package management.
- For longer tasks or handoffs, update `docs/WORKLOG.md` with changes, tests, blockers and the next action.
