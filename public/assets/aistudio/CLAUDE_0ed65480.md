# Ledger — Household Expense Manager

## Project overview

Ledger is a browser-based household finance and farm-management app backed by a
Google Sheet. The main application is a large, single-file React app in
`index.html`. `broker_sync.py` is an optional local FastAPI bridge for broker
quotes, holdings, and ITOS AI requests. The project has no Git metadata,
JavaScript package manifest, bundler, or configured frontend test/lint runner;
dependency-free Python regression tests live under `tests/`.

Treat financial data, OAuth configuration, spreadsheet identifiers, and broker
credentials as sensitive. Never copy values from `.env` or expose tokens in
browser code, logs, prompts, or commits.

## Stack

- Front end: HTML, CSS, plain JavaScript, React 18 UMD globals, and inline
  `React.createElement` components; no JSX build step.
- Data: Google Sheets API, with browser-side authentication and local IndexedDB
  snapshots/offline write queue.
- Optional local API: Python 3.13, FastAPI, Requests, python-dotenv, Uvicorn,
  and Groww API client.
- PWA: `manifest.json` and `sw.js`.
- Package managers: none for the front end; `requirements-broker-sync.txt`
  lists Python bridge requirements.

## Commands

Run commands from the project root in PowerShell or a terminal configured for
the project.

```powershell
# Serve the browser app locally at http://localhost:8000/
python -m http.server 8000 --bind 127.0.0.1

# Run the optional broker bridge at http://127.0.0.1:8787/
python -m uvicorn broker_sync:app --host 127.0.0.1 --port 8787

# Syntax-check the Python bridge without installing tools
python -m py_compile broker_sync.py

# Run dependency-free regression tests
python -m unittest discover -s tests -v

# Check the bridge health endpoint while it is running
curl.exe -fsS http://127.0.0.1:8787/api/health
```

There is currently no frontend build or lint command. The tests use Python's
standard library and include source-contract checks for important browser
flows. Do not claim a frontend build/lint passed or add a dependency/toolchain
without the owner's approval. For browser behavior, use the local site and
verify the relevant screen and persistence path. The broker bridge requires
local `.env` credentials for live broker functionality.

## Folder and file map

- `index.html` — Ledger UI, application state, Google Sheets access, and
  ITOS loading/configuration.
- `itos-document.js` — deferred ITOS source, fetched only when Market Workspace
  opens.
- `itos-portfolio.js` — combined local and Sheet-backed investment overview
  data and table renderer, loaded only when Market Workspace opens.
- `itos-strategy.js` — prompt-based strategy drafting and validation controls,
  loaded only when Market Workspace opens.
- `icons/` — PWA and Apple touch icon assets.
- `tests/` — dependency-free Python regression and source-contract tests.
- `broker_sync.py` — optional FastAPI endpoints for health, AI proxy, broker
  holdings, and Upstox/Zerodha OAuth callbacks.
- `requirements-broker-sync.txt` — dependencies for the optional Python bridge.
- `.env.example` — names and descriptions of local-only broker/AI settings;
  `.env` is ignored and must remain private.
- `manifest.json`, `sw.js` — PWA metadata, icons, and offline shell/dynamic
  asset caching.
- `expense_dashboard.html` — separate static expense dashboard.
- `SCHEMA.md` — Google Sheet schema notes.
- `HOW_TO_INSTALL.txt`, `ROLE_BASED_ACCESS_SETUP.md` — setup and access
  documentation.
- `IMPLEMENTATION_SUMMARY.md`, `WEBSITE_PROMPT.md` — project history and
  product context.
- `_update_transactions_table.py` — one-off Sheets migration utility; inspect
  its effects before running it.
- `.venv/`, `.venv-1/` — local virtual environments; do not inspect, modify, or
  commit their contents.

## Working conventions

- Keep the existing Ledger visual identity and make narrowly scoped changes.
- The front end is intentionally dependency-light and currently lives in
  `index.html`; follow nearby component, naming, and inline-style patterns.
- Components use function declarations and React hooks, then return
  `React.createElement` trees. No JSX, TypeScript, npm scripts, or formatter is
  configured.
- Preserve the Google Sheet schema and versioned-write behavior. Inspect
  conflict, deletion, offline-queue, and reload behavior before changing
  persistence.
- Keep provider secrets in `.env` or a trusted server-side secret store.
  Browser-visible OAuth client IDs are not provider secrets; spreadsheet IDs
  and household data still deserve privacy protection.
- Prefer semantic HTML, keyboard support, visible focus, and accessible names.
- Respect explicit approval gates for significant changes and deployments.
- Never run migrations, submit test finance data, publish a deployment, or
  clear browser/Sheet data without explicit approval.

## Claude Code project files

Project instructions and repository-safe defaults live here and under
`.claude/`. `CLAUDE.local.md` and `.claude/settings.local.json` are personal,
ignored files. No MCP server is configured: this local project has no Git
repository or verified project-specific MCP integration.
