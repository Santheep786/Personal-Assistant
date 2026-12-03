"""Backtest a supplied, precomputed signal batch; no strategy signals are synthesized."""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

from swing_engine.backtest import backtest_signals
from swing_engine.config import SwingConfigError, load_config
from swing_engine.journal import JournalError, SwingJournal


def run_signal_batch(
    payload: dict[str, Any],
    *,
    config: dict[str, Any],
    journal: SwingJournal,
) -> dict[str, Any]:
    """Run a supplied batch and persist the signals, trades, and aggregate metrics."""
    signals = payload.get("signals")
    bars_by_symbol = payload.get("bars_by_symbol")
    if not isinstance(signals, list) or not isinstance(bars_by_symbol, dict):
        raise ValueError("Backtest input must contain 'signals' and 'bars_by_symbol'.")
    name = payload.get("strategy_name", "signal-batch")
    version = payload.get("strategy_version", 1)
    if not isinstance(name, str) or not name.strip():
        raise ValueError("strategy_name must be non-empty text.")
    if isinstance(version, bool) or not isinstance(version, int) or version < 1:
        raise ValueError("strategy_version must be a positive integer.")
    run_id = journal.start_run(name, version, "signal_backtest", {"signal_count": len(signals)})
    signal_ids: dict[tuple[str, str, str | None], list[str]] = defaultdict(list)
    try:
        for signal in signals:
            if not isinstance(signal, dict):
                raise ValueError("Each signal must be an object.")
            symbol = signal.get("symbol")
            bars = bars_by_symbol.get(symbol)
            if not isinstance(symbol, str) or not isinstance(bars, dict):
                raise ValueError(f"Signal {symbol!r} has no matching historical bars.")
            signal_date = signal.get("signal_date") or _bar_date(bars, signal.get("signal_index"))
            if not isinstance(signal_date, str) or not signal_date:
                raise ValueError(f"Signal {symbol!r} has no valid signal date.")
            saved = {
                **signal,
                "signal_date": signal_date,
                "regime": str(signal.get("regime", "unavailable")),
                "targets": signal.get("targets", []),
                "reasons": signal.get("reasons", []),
                "score_breakdown": signal.get("score_breakdown", {}),
            }
            signal_id = journal.record_signal(run_id, saved)
            key = (symbol, str(signal.get("setup", "")), signal_date)
            signal_ids[key].append(signal_id)
        result = backtest_signals(
            signals,
            bars_by_symbol,
            config["costs"],
            initial_equity=float(config["capital"]["initial_equity"]),
            max_gap_atr=float(config["risk"].get("max_entry_gap_atr", 1.5)),
            time_stop_sessions=int(config["risk"].get("time_stop_sessions", 7)),
            no_progress_sessions=int(config["risk"].get("no_progress_sessions", 7)),
            scale_out_fraction=float(config["risk"].get("scale_out_fraction", 1 / 3)),
            target_r=float(config["risk"].get("first_target_r", 2)),
            trail_atr_multiple=float(config["risk"].get("chandelier_atr_multiple", 3)),
            monte_carlo_runs=int(config.get("monte_carlo_runs", 1000)),
            benchmark_close=payload.get("benchmark_close"),
        )
        for trade in result["trades"]:
            key = (trade["symbol"], trade["setup"], trade["signal_date"])
            matching_ids = signal_ids.get(key, [])
            signal_id = matching_ids.pop(0) if matching_ids else None
            journal.record_trade(run_id, trade, signal_id=signal_id)
        journal.finish_run(run_id, result["metrics"])
        return {"run_id": run_id, **result}
    except (ValueError, KeyError, TypeError, JournalError) as exc:
        journal.finish_run(run_id, {"error": str(exc)}, status="failed")
        raise


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Backtest a precomputed signal batch on supplied OHLC history.")
    parser.add_argument("--data", type=Path, required=True, help="Local JSON signal batch and OHLC history.")
    parser.add_argument("--config", type=Path, help="Optional swing YAML config.")
    parser.add_argument("--output", type=Path, default=Path("backtest-results.json"))
    parser.add_argument("--journal-db", type=Path, help="Separate local swing-journal SQLite path.")
    args = parser.parse_args(argv)
    try:
        payload = json.loads(args.data.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("Backtest JSON must contain an object.")
        config = load_config(args.config)
        result = run_signal_batch(payload, config=config, journal=SwingJournal(args.journal_db))
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(
            json.dumps(result, indent=2, allow_nan=False) + "\n",
            encoding="utf-8",
        )
        print(
            f"Run {result['run_id']}: {result['metrics']['trade_count']} filled trade(s); "
            f"results written to {args.output}"
        )
        return 0
    except (OSError, json.JSONDecodeError, SwingConfigError, JournalError, ValueError) as exc:
        print(f"Backtest error: {exc}", file=sys.stderr)
        return 2


def _bar_date(bars: dict[str, Any], index: Any) -> str | None:
    dates = bars.get("date")
    if (
        isinstance(index, bool)
        or not isinstance(index, int)
        or not isinstance(dates, list)
        or index < 0
        or index >= len(dates)
    ):
        return None
    return str(dates[index])[:10]


if __name__ == "__main__":
    raise SystemExit(main())
