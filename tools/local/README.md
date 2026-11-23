# Local report tools

These tools preserve the prior desktop preparation workflow. The static app and Cloud smoke tests run without them. Keep real report inputs and generated financial files in protected local storage.

- `prepare.mjs` extracts rows from the supported AutoCount debtor and outstanding GZ reports and reconciles a locally extracted statement text file. Arguments are debtor GZ, outstanding GZ, bank text and output JSON. It uses the existing `xml-js` package, optionally from `TME_NODE_PACKAGES`.
- `read-xls.mjs` inspects the legacy AutoCount workbook. Its single argument is the XLS path.
- `export-tme-lists.mjs` uses the existing desktop `xml-js` and `@oai/artifact-tool` packages. Arguments are original debtor GZ, prepared archive JSON, output directory and preview directory.
- `standalone.mjs` creates a standalone HTML copy. Supply an output path and, if required on a trusted computer, a local workspace JSON and optional parsed advice JSON. It refuses to replace an existing file.

The earlier financial regression baselines and original input material remain in the local backup. `node --test` uses synthetic data and can be run on either machine or in Codex Cloud.
