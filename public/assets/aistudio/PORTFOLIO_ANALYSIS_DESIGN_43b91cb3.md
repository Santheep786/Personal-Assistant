# Portfolio Analysis Command Centre — Design Proposal

## Status and scope

This is a proposal for approval, not an implementation plan already in progress. It maps the supplied institutional-style portfolio prompt onto the existing Ledger/ITOS project. The current app is a vanilla HTML/JavaScript PWA with a FastAPI broker bridge and a separate SQLite quantitative portfolio ledger. It has no Next.js toolchain, analytics data provider, daily analytics scheduler, or charting package.

The portfolio ledger already supports accounts, holdings, transactions, cached prices, cash flows, imports, FIFO lots, splits/bonus events, dividends, basic summary metrics, and an ITOS portfolio view. The proposal extends that foundation without replacing the household Google Sheet or claiming analytics that the stored history cannot support.

## Architecture

```mermaid
flowchart LR
  UI["ITOS Portfolio Command Centre<br/>vanilla HTML/JS PWA"] --> API["FastAPI /api/v1/portfolio"]
  API --> SVC["Portfolio analytics services"]
  SVC --> LEDGER["Existing SQLite ledger<br/>accounts / holdings / transactions / cash_flows"]
  SVC --> PRICES["Price and benchmark history<br/>prices + provider interface"]
  JOB["Daily refresh job<br/>manual first, schedule after validation"] --> PROVIDER["DataProvider interface"]
  PROVIDER --> PRICES
  JOB --> SVC
  SVC --> RUNS["Analytics run + data-quality audit"]
  UI --> AI["AI insight endpoint"]
  AI --> SVC
  AI -. "computed, identifier-minimized metrics only" .-> MODEL["Configured server-side AI provider"]
```

### Project-fit decisions

- Keep the present no-build frontend and React UMD/DOM patterns. Next.js 15, TypeScript, Tailwind, Framer Motion, TanStack Query, Zustand, and pnpm would introduce a new application/toolchain and duplicate the working PWA shell. Reconsider only as a separate approved migration.
- Keep FastAPI and the existing SQLite portfolio database for the first analytics release. Do not introduce DuckDB, Parquet, Postgres, or a scheduler dependency until data volume and job requirements justify them.
- Put calculations in small backend analytics modules, not in UI code. The UI renders versioned JSON results and their data-quality metadata.
- Define a `DataProvider` protocol. Start with fixture-driven tests and the existing price cache; evaluate yfinance only after approval and data-quality/licensing review. Keep broker and official NSE/bhavcopy adapters replaceable.
- Use a manually triggered refresh first. Enable an after-close schedule only after provider reliability, stale-data handling, and Windows deployment behavior have been tested.
- AI receives only whitelisted aggregate/holding metrics needed for the requested explanation, with personal identifiers removed. It cannot run arbitrary code or place orders.

## Proposed folder layout

```text
portfolio/
  importers.py                 # Existing broker/generic statement parsers
  store.py                     # Existing ledger, FIFO lots, cached prices, cash flows
  analytics/
    performance.py             # TWR, XIRR, CAGR, rolling/calendar returns, attribution
    risk.py                    # Volatility, drawdown, VaR/CVaR, ratios, beta
    diversification.py         # Sector/market-cap, HHI, correlation, risk contributions
    factors.py                 # India proxy regressions and diagnostics
    optimization.py            # Constrained target weights and rebalance calculations
    simulation.py              # Stress, bootstrap and what-if calculations
    technicals.py              # Per-holding indicators with warm-up/missing-data states
    quality.py                 # Staleness, gaps, outliers, corporate-action checks
    providers.py               # DataProvider protocol and approved implementations
    service.py                 # Compose cached analytics snapshots
  report.py                    # Existing terminal/HTML report; extend after UI results settle
tests/
  test_portfolio_analytics_*.py # Known-value fixtures; no real household data
```

## Data model

### Existing tables — retain and use

- `accounts`: source and account label.
- `holdings`: latest position snapshot, asset type, average cost, optional cached price, sector and market cap.
- `transactions`: buy/sell/dividend/split/bonus events and external references; sells consume FIFO lots.
- `prices`: dated prices keyed by symbol/date/source.
- `cash_flows`: dated contributions, withdrawals, and dividends.

### Proposed additions (approval required before migration)

- `benchmarks`: benchmark daily close/return series and source metadata, or store benchmark rows in `prices` using a documented symbol convention after confirming current constraints.
- `analytics_runs`: run ID, requested/as-of date, provider/source, status, timestamps, code/config version, counts, quality summary, and safe error detail.
- `analytics_snapshots`: versioned computed result JSON keyed by run and view, for fast dashboard reads and reproducible explanations.
- `watchlists` and journal metadata only if the existing ITOS/Sheet watchlist and swing journal cannot serve the use case without changing household data.

No schema change should occur until the owner approves the data source, retention behavior, and migration. `SCHEMA.md` and the migration utility must be updated together if a migration is approved.

## API proposal

Retain the existing `/api/quant-portfolio` routes for imports and manual ledger operations. Add versioned read/compute endpoints:

| Endpoint | Responsibility |
|---|---|
| `GET /api/v1/portfolio/overview?as_of=&account=&asset_type=` | Latest snapshot, KPIs, allocation, freshness and quality warnings |
| `GET /api/v1/portfolio/performance?period=&benchmark=` | Equity/return series, rolling and calendar returns, attribution |
| `GET /api/v1/portfolio/risk?period=&confidence=` | Risk ratios, drawdown, VaR/CVaR, beta and breach history |
| `GET /api/v1/portfolio/diversification?period=` | HHI, effective bets, correlations, risk contribution and structure |
| `GET /api/v1/portfolio/holdings/{symbol}` | Holding/lot drill-down, technicals, liquidity and linked evidence |
| `POST /api/v1/portfolio/what-if` | Recompute hypothetical position changes without persisting trades |
| `POST /api/v1/portfolio/optimization` | Proposed target weights/rebalance, clearly labelled hypothetical |
| `POST /api/v1/portfolio/refresh` | Start an idempotent data/analytics refresh and return a run ID |
| `GET /api/v1/portfolio/runs/{run_id}` | Job status and data-quality report |
| `POST /api/v1/portfolio/insights` | Whitelisted AI narrative from supplied computed metrics only |

Responses include `as_of`, `generated_at`, `source`, `freshness`, `quality_warnings`, `available_metrics`, and `unavailable_metrics`. Missing history is `unavailable`, never zero or an inferred pass.

## Portfolio UI wireframe

### 1. Overview — first sidebar destination

```text
Portfolio · as of [date] · data freshness [badge] · [Refresh]
[Account] [Asset type] [Benchmark] [1M 3M 6M 1Y 3Y 5Y Max] [FY/calendar]

[Market value] [Invested] [TWR] [XIRR] [Day P&L] [Max drawdown]
[Equity curve + Nifty benchmark + event markers          ][Risk profile]
[Sector / asset / market-cap allocation treemap          ][Top concentration]
[Contribution-to-return waterfall                       ][Data quality]
[Holdings table: weight, value, P&L, return, risk, price age, liquidity]
[What changed today] [Top risks] [Top opportunities] [View methodology]
```

### 2. Holding drill-down

```text
Symbol · name · account · freshness
[Price / value / weight / P&L / XIRR / beta / days-to-liquidate]
[Candles with EMA/RSI/MACD/Bollinger/ATR and corporate-action markers]
[Lots and transactions] [Return contribution] [Risk contribution]
[Technical values and signal-confluence explanation] [Source and caveats]
```

### 3. Risk and diversification

```text
[Volatility] [Sharpe/Sortino] [VaR/CVaR] [Beta] [Max drawdown/recovery]
[Underwater + regime shading] [VaR breach history]
[Correlation heatmap + cluster groups] [Sector/size/style exposures]
[HHI/effective bets] [Marginal/component risk]
```

### 4. Construction and scenarios

```text
[Current vs target weights] [Constraints and views]
[Efficient frontier / optimizer choice] [Rebalance quantities]
[Estimated costs and tax assumptions] [Review-only proposal; no order placement]
[Historical stress replay] [Custom shock] [Monte Carlo fan chart]
[What-if position editor and before/after metrics]
```

### 5. Journal, backtesting, and insights

```text
[Trade/journal history] [Setup and holding-period distributions]
[Walk-forward backtest] [Costs/slippage] [Overfit/look-ahead warnings]
[Deterministic alerts with metric links]
[AI question box using whitelisted analytics tools]
[Daily/weekly tear-sheet export] [Audit trail]
```

Across all views: responsive bento layout, existing ITOS dark theme, keyboard-accessible controls, visible focus, reduced-motion support, INR/lakh/crore and IST formatting, loading/error/empty states, and the footer disclaimer: “Analytics for information only. Not investment advice.”

## Analytics and data-quality rules

- Performance: distinguish time-weighted return from money-weighted XIRR; calculate CAGR only where cash-flow assumptions support it. Benchmark comparisons require aligned adjusted return history.
- Risk: annualization and risk-free-rate assumptions are explicit. VaR/CVaR variants and sample window are named; historical VaR breach tests require enough observations.
- Attribution/factors: Brinson-Fachler and factor regression are unavailable until holdings classifications and synchronized sector/benchmark/factor series exist.
- Diversification: HHI, correlation, PCA, and risk contributions require aligned return history. A single price snapshot cannot support them.
- Optimization: outputs are hypothetical, constrained by user-approved limits, costs, lot sizes, and available tax-lot evidence; no broker execution.
- Simulation: Monte Carlo/stress results show assumptions and sample size. Synthetic fixtures validate code but are not evidence of expected returns.
- Technicals/liquidity: only compute when sufficient adjusted OHLCV/volume exists; report indicator warm-up and stale-price status.
- Daily pipeline: idempotent run IDs, bounded retries, response timeouts, audit row, and visible missing/stale/outlier/corporate-action warnings.
- AI: narrative facts must cite metric keys and values from the computed payload; unsupported claims are rejected or marked unknown. No identifiers or raw credentials enter the prompt.

## Phases and approval gates

1. **Foundation and data quality:** finalize provider and benchmark coverage; define adjusted-price/corporate-action policy; add approved persistence and audit records; fixture-based provider and quality tests.
2. **Overview shell:** dashboard KPIs, filters, freshness badge, holdings and allocation views, cached snapshot rendering, responsive states.
3. **Performance and attribution:** TWR/XIRR/CAGR validation, equity curve, rolling/calendar returns, benchmark comparisons, sector and holding attribution where data supports it.
4. **Risk and diversification:** ratios, beta, drawdowns, VaR/CVaR, concentration, correlation, HHI/effective bets; add advanced estimators only when input-history thresholds are met.
5. **Factors and regime:** proxy regression, current/historical regime, breadth/VIX/sector views; FII/DII remains a provider stub unless a reliable free source is verified.
6. **Construction and scenarios:** optimizer, constraints, rebalance cost/tax estimates, stress, what-if, Monte Carlo; all outputs remain review-only.
7. **Technicals, backtesting, journal:** indicator panels, cost-aware walk-forward backtests, trade analytics and overfit/look-ahead warnings.
8. **AI insights and exports:** deterministic alerts, grounded narrative, safe whitelisted queries, PDF/CSV reports.
9. **PWA, performance, accessibility and operations:** offline last snapshot, performance profiling, accessibility/visual checks, runbook and deployment readiness.

Each phase ends with known-value tests and a review before the next phase. Do not install dependencies, migrate storage, contact a data vendor, schedule jobs, or deploy before explicit approval.

## Initial implementation boundary

The first approved implementation should be Phase 1 plus the smallest useful Phase 2 slice: render the current local ledger with accurate value/invested/P&L/XIRR/allocation, explicit price freshness, available history, and missing-data badges. It should not fabricate a benchmark curve, risk score, forecast, factor exposure, or AI insight from a single holdings snapshot.
