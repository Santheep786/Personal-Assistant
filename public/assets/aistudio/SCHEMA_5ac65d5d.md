# Ledger Sheet Schema

The Ledger app uses append-only versioning for mutable records. Existing spreadsheets remain readable: missing IDs are backfilled by appending a migrated copy, and legacy rows are never deleted.

## Version fields

Mutable tabs include these fields after their domain columns:

- `id`: stable client-generated UUID for the logical record.
- `status`: `active`, `edited`, or `deleted`.
- `version`: monotonically increasing version for the logical `id`.
- `supersedesId`: ID of the prior version row.
- `updatedAt`: ISO timestamp of the appended version.
- `expectedVersion`: version observed by the writer before appending.

Reads group by `id`, keep the greatest `version`, and exclude `status=deleted`.

## Tabs

### Transactions

`id, date, type, category, subcategory, paymentMethod, amount, notes, addedBy, timestamp, approvalStatus, reviewedBy, reviewedAt, reviewNote, visibility, pendingAction, status, version, supersedesId, updatedAt, expectedVersion, loanId`

### Loans

`id, name, lender, principal, rate, tenureMonths, startDate, dueDay, status, version, supersedesId, updatedAt, expectedVersion`

### Reminders

`id, title, type, dueDate, frequency, priority, remindDaysBefore, notes, completed, status, version, supersedesId, updatedAt, expectedVersion`

### MilkUsers

`id, animalId, userName, milkUsageType, createdDate, notes, status, version, supersedesId, updatedAt, expectedVersion`

### AnimalLogs

`id, animalId, animalType, batchName, logType, stage, logDate, notes, status, version, supersedesId, updatedAt, expectedVersion`

### HatchingTracker

`id, eggId, startDate, expectedHatchDate, currentStage, lastUpdated, status, notes, version, supersedesId, updatedAt, expectedVersion`

The existing hatching `status` field remains the domain status for backward compatibility. Version tombstones for this tab use the same status field with `deleted`; future migrations should split this into `hatchingStatus` and `recordStatus` when the sheet can be migrated safely.

### PendingApproval

`id, submitted_by, submitted_at, target_id, payload, status, reviewed_by, reviewed_at`

`payload` is JSON containing the requested new or edited record. `status` is `pending`, `approved`, or `rejected`.

### Settings

Key/value rows: `key, value`.

### Budgets

Category rows: `category, amount`.

### Portfolio

`id, symbol, name, assetType, quantity, avgCost, exchange, livePrice, marketValue, pnl, pnlPct, targetWeight, notes, updatedAt`

### MFPortfolio

`id, name, category, units, avgCost, livePrice, invested, marketValue, pnl, pnlPct, notes, updatedAt, investmentType, startMonth, startDate, remindDaysBefore, contributions, monthlyAmount, schemeCode`

For SIP entries, `monthlyAmount` stores the recurring rupee contribution and `units` stores accumulated fund units. MF current value is calculated from dated SIP/contribution amounts and historical NAVs, then valued at the latest available NAV. `schemeCode` identifies the matching MF scheme for NAV lookup.

### ETFPortfolio

`id, symbol, name, category, quantity, avgCost, exchange, livePrice, marketValue, pnl, pnlPct, notes, updatedAt, investmentType, startMonth, startDate, remindDaysBefore, contributions`

### MarketData

`symbol, name, assetType, exchange, livePrice, previousClose, change, changePct, updatedAt`

### StockData

`symbol, name, sector, price, changePct, volumeRatio, deliveryPct, rs, momentum, aboveVwap, stage2, rsi, macdBullish, atrExpansion, oiBullish, smartMoney, breakout, sectorRank, marketCapCr, roe, roce, debtEquity, fcfPositive, volumeProfile, bullishOb, bosConfirmed, correlation, winRate, risk, updatedAt`

### StockData collection boundary

Google Sheets can store the complete `StockData` result, but `GOOGLEFINANCE` alone cannot collect every field required by the 20-layer screener. It can provide basic quote and market fields such as price, change, volume, market cap, PE, EPS, 52-week high/low, and beta when supported by the exchange data.

The following fields require a server-side NSE/broker or fundamentals data source before they can be marked valid: delivery percentage, open interest, VWAP, RSI/MACD history, ATR expansion, smart-money activity, breakouts, sector rank, ROE, ROCE, debt/equity, free cash flow, volume profile, bullish order blocks, BOS confirmation, portfolio correlation, and historical win rate. Blank or unavailable values must fail the related layer rather than being treated as passing data.

The current ITOS screen displays 20 layer labels, but its source rows implement only 16 distinct predicates. The screener wrapper reports those 16 checks and their `pass`, `fail`, or `unavailable` outcomes; it does not claim that all 20 displayed layers are tested. The existing `momentum` flag is not treated as verified multi-timeframe alignment. Moving-average stack, support/resistance, institutional-flow, and global-filter inputs are not currently present as independent validated fields. Missing or invalid values do not pass a check.

The optional `/api/screener/evaluate` endpoint accepts `{ "stockData": [...], "limit": 25 }` and returns per-row results, ranked candidates, check reasons, and data-boundary notes. The ITOS screen uses it when the configured local broker bridge responds; if unavailable, it logs a warning and retains its local StockData fallback. Scan membership remains restricted to rows already supplied by the existing Google Sheet; the endpoint does not fetch another universe or create saved scans.

## Separate SQLite Quantitative Portfolio

The local broker bridge can maintain an independent SQLite portfolio ledger. It does not migrate, overwrite, or replace the Google Sheet tabs above. Its default database is stored in the user's application-data directory; set `LEDGER_PORTFOLIO_DB` in `.env` to select another private local path. SQLite files are ignored by Git.

The SQLite schema is initialized by `portfolio.store.PortfolioStore`:

- `accounts`: broker/source and account label.
- `holdings`: latest imported/manual holdings snapshot, including quantity, average cost, optional cached price, sector, and market-cap metadata. Snapshots are upserted by account, symbol, and asset type.
- `transactions`: idempotent buy, sell, dividend, split, and bonus events with account, asset type, date, and source reference. Sells consume FIFO lots; split/bonus `adjustment_ratio` is the multiplier applied to outstanding shares.
- `prices`: cached, dated closing prices keyed by symbol, date, and source.
- `cash_flows`: explicit contributions, withdrawals, and dividends for return calculations. Cash balances are represented as `holdings` with `asset_type=cash`; contributions are not added to current equity. Overall XIRR uses external contributions/withdrawals and current marked equity; per-position XIRR uses imported transaction events. CAGR is shown only when there is a single recorded contribution and no withdrawals, avoiding misleading estimates for multiple cash flows.

CSV/XLSX importers are selected with `generic`, `zerodha`, `groww`, or `upstox`. The generic transaction template uses `date,type,symbol,asset_type,quantity,price,fees,amount,adjustment_ratio,account,external_id`; a holdings file uses `symbol,name,asset_type,quantity,average_cost,current_price,price_date,sector,market_cap_cr,account`. `price_date` is optional and is required before an imported holding price is treated as a dated cached close; otherwise it remains an undated snapshot. Excel imports require the optional broker-sync requirements, including `openpyxl`. Vendor export layouts vary; the importer accepts documented common aliases and rejects unsupported event types instead of silently treating them as trades.

The bridge exposes `/api/quant-portfolio`, `/api/quant-portfolio/open-positions`, `/api/quant-portfolio/tax-lots`, `/api/quant-portfolio/holdings`, `/api/quant-portfolio/transactions`, `/api/quant-portfolio/cash-flows`, `/api/quant-portfolio/import`, and `/api/quant-portfolio/sync-brokers`. `get_open_positions()` and `get_total_equity()` in the Python package are the direct hooks for future risk controls. The price table is a cache, not an independent market-data downloader; only explicitly dated imported prices or calls to `record_price()` are dated closes. Broker GET requests use timeouts and bounded retries. A successful Zerodha holdings sync reconciles missing symbols and legacy `cnc`-classified snapshots in its dedicated account to zero quantity without deleting rows; a failed or unconfigured provider response does not trigger reconciliation. Zero-quantity snapshot rows are omitted from open-position summaries.

## Local reusable conditions

The condition builder currently stores named JSON/YAML files under the user's local application-data directory (override with `LEDGER_CONDITION_DIR`); it adds no Google Sheet tabs and no SQLite tables. YAML uses PyYAML's safe loader. The supported rule shape is a nested `all`/`any`/`not` tree with restricted `expr` strings; expressions support numeric OHLCV fields, comparisons, arithmetic, boolean operators, `between`, and registered indicator calls. The built-ins are `sma`, `ema`, `rsi`, `highest`, `lowest`, `crosses_above`, `crosses_below`, and cross-sectional `rs_rank`.

The CLI is `python -m conditions` with `indicators`, `list`, `validate`, `add`, `edit`, `delete --confirm`, and `test` commands. Parameter sensitivity is described by `parameter_ranges` in a definition and evaluated with `test --sensitivity`. Evaluation consumes caller-supplied, equally aligned historical arrays and returns the condition outcome for the final bar only. It never requests quotes, adjusts prices for corporate actions, persists scan results, or backtests trades. Missing fields and indicator warm-up are reported as unavailable. The engine is not yet wired into the ITOS screener or a strategy/backtest runner.

## Local strategy definitions

Strategies are safe-loaded YAML files outside the Google Sheet and SQLite portfolio database. The default directory is the user's application-data directory; `LEDGER_STRATEGY_DIR` overrides it. Each strategy uses `<slug>-vNNN.yaml`; a new definition starts at v1 and versioning writes a new file without changing older versions. The validator requires universe, all three regime actions, at least one setup, entry/stop/target methods, position-sizing method and limits, and a positive session time stop. It rejects missing condition references and risk-per-trade limits larger than the total open-risk budget.

The strategy CLI provides `list`, `validate`, `add`, `show`, `clone`, `version`, and `delete --confirm`. It adds no DB tables or migrations. The strategy CLI does not execute rules or create run records. Daily research-run journaling is provided separately; strategy-driven backtests and comparison reports remain incomplete.

## Separate swing research journal

The approved swing research journal uses its own SQLite file; it never reuses or migrates the portfolio database or Google Sheet. `swing_engine.journal.SwingJournal` creates:

- `strategy_runs`: strategy name/version, run mode, parameters, status, timestamps, and summary metrics.
- `market_regimes`: per-run session classification and input summary.
- `swing_signals`: ranked candidate signal, entry/stop/targets, score breakdown, sector, and reasons.
- `swing_trades`: signal-linked trade outcomes, costs, R multiple, and exit reason.
- `circuit_breaker_state`: persisted equity peak and pause window, keyed as a single local state record.

The default path is the user's application-data directory; `LEDGER_SWING_DB` selects a private local path. SQLite files match the existing `*.sqlite3` ignore rule. The current daily runner requires caller-supplied historical market JSON and explicit open positions. It does not import real holdings automatically or fetch market data. The backtest helper consumes precomputed signal records and OHLC arrays; it does not yet execute a saved strategy or model concurrent portfolio exposure. See `README.md` for the data boundary and CLI.
