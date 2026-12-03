"""Run research-only end-of-day signal generation on a local JSON data snapshot."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from swing_engine.config import SwingConfigError, load_config
from swing_engine.daily import DailyRunError, generate_daily_signals
from swing_engine.journal import JournalError, SwingJournal
from swing_engine.reports import write_csv, write_html
from strategies import StrategyLibrary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate research-only swing signals from supplied JSON data.")
    parser.add_argument("--data", type=Path, required=True, help="Local JSON market snapshot; no provider is fetched.")
    parser.add_argument("--config", type=Path, help="Optional swing YAML configuration.")
    parser.add_argument("--output-dir", type=Path, default=Path("reports"))
    parser.add_argument("--journal-db", type=Path, help="Separate local swing-journal SQLite path.")
    parser.add_argument("--strategy", help="Optional saved strategy name.")
    parser.add_argument("--strategy-version", type=int, help="Strategy version; defaults to latest.")
    parser.add_argument("--strategy-dir", type=Path, help="Optional strategy-definition directory.")
    parser.add_argument("--condition-dir", type=Path, help="Optional condition library directory.")
    args = parser.parse_args(argv)
    try:
        payload: Any = json.loads(args.data.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            raise DailyRunError("Input JSON must contain an object.")
        if args.strategy_version is not None and not args.strategy:
            raise DailyRunError("--strategy-version requires --strategy.")
        config = load_config(args.config)
        journal = SwingJournal(args.journal_db)
        strategies = StrategyLibrary(
            args.strategy_dir,
            condition_directory=args.condition_dir,
        )
        strategy = strategies.get(args.strategy, args.strategy_version) if args.strategy else None
        result = generate_daily_signals(
            payload,
            config=config,
            journal=journal,
            strategy=strategy,
            condition_library=strategies.conditions,
        )
        session_date = str(payload["session_date"])
        csv_path = write_csv(result["signals"], args.output_dir / f"signals-{session_date}.csv")
        html_path = write_html(
            result["signals"],
            args.output_dir / f"signals-{session_date}.html",
            session_date=session_date,
        )
        print(
            f"Run {result['run_id']}: {len(result['signals'])} qualified research signal(s); "
            f"CSV {csv_path}; HTML {html_path}"
        )
        return 0
    except (OSError, json.JSONDecodeError, SwingConfigError, DailyRunError, JournalError, ValueError) as exc:
        print(f"Swing research error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
