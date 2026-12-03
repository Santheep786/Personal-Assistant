import csv
import hashlib
import base64
import binascii
import io
import math
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode
from zoneinfo import ZoneInfo

import requests
from dotenv import load_dotenv, set_key
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from indicators import get_indicator
from options_health import build_options_health_review, technical_indicators, volatility_summary

from conditions import (
    ConditionEvaluationError,
    ConditionLibrary,
    ConditionValidationError,
    evaluate_many,
    validate_condition,
)
from portfolio import PortfolioStore
from portfolio.importers import PortfolioImportError, parse_statement
from portfolio.store import PortfolioDataError
from screener import ScreenerInputError, StockScreener
from strategies import (
    StrategyDraftError,
    StrategyLibrary,
    StrategyValidationError,
    draft_strategy,
    validate_strategy,
)
from swing_engine.config import SwingConfigError, load_config
from swing_engine.daily import DailyRunError, generate_daily_signals
from swing_engine.journal import JournalError, SwingJournal
from run_backtest import run_signal_batch

ENV_FILE = Path(__file__).with_name(".env")
load_dotenv(ENV_FILE, override=True)

app = FastAPI(title="Ledger Broker Sync")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    ],
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["*"],
)

_NIFTY500_CSV_URLS = (
    "https://niftyindices.com/IndexConstituent/ind_nifty500list.csv",
    "https://archives.nseindia.com/content/indices/ind_nifty500list.csv",
)
_NIFTY500_MEMBERS: tuple[datetime, list[dict[str, str]]] | None = None
_LIVE_DAILY_HISTORY: dict[str, tuple[datetime, list[list[Any]]]] = {}
_UPSTOX_FUNDAMENTALS: dict[str, tuple[datetime, dict[str, Any]]] = {}
_OPTIONS_HEALTH_SNAPSHOTS: dict[str, tuple[datetime, dict[str, Any]]] = {}
_OPTIONS_HEALTH_TTL = timedelta(minutes=3)
_STRATEGY_DEFAULT_SEED_LOCK = threading.Lock()
_NIFTY_50_INSTRUMENT_KEY = "NSE_INDEX|Nifty 50"
_INDIA_VIX_INSTRUMENT_KEY = "NSE_INDEX|India VIX"
_OPTIONS_HEALTH_HEAVYWEIGHTS = {
    "HDFCBANK": "NSE_EQ|INE040A01034",
    "RELIANCE": "NSE_EQ|INE002A01018",
    "ICICIBANK": "NSE_EQ|INE090A01021",
    "INFY": "NSE_EQ|INE009A01021",
    "TCS": "NSE_EQ|INE467B01029",
    "ITC": "NSE_EQ|INE154A01025",
    "LT": "NSE_EQ|INE018A01030",
    "BHARTIARTL": "NSE_EQ|INE397D01024",
    "SBIN": "NSE_EQ|INE062A01020",
    "AXISBANK": "NSE_EQ|INE238A01034",
}


def env(name: str) -> str:
    return os.getenv(name, "").strip()


def request_get_with_retries(url: str, **kwargs: Any) -> requests.Response:
    """Retry transient quote/holdings GET failures with a small bounded delay."""
    for attempt in range(3):
        try:
            response = requests.get(url, **kwargs)
        except requests.RequestException:
            if attempt == 2:
                raise
            time.sleep(0.25 * (2 ** attempt))
            continue
        if response.status_code not in {429, 500, 502, 503, 504} or attempt == 2:
            return response
        retry_after = response.headers.get("Retry-After", "")
        try:
            delay = min(2.0, max(0.0, float(retry_after)))
        except (TypeError, ValueError):
            delay = 0.25 * (2 ** attempt)
        time.sleep(delay)
    raise RuntimeError("GET retry loop exited unexpectedly")


def normalize(row: dict[str, Any], broker: str) -> dict[str, Any]:
    symbol = row.get("tradingsymbol") or row.get("trading_symbol") or row.get("symbol") or row.get("name") or ""
    exchange = row.get("exchange") or row.get("segment") or "NSE"
    quantity = row.get("quantity", row.get("net_quantity", row.get("qty", row.get("opening_quantity", 0)))) or 0
    if broker.strip().lower() == "zerodha" and any(
        key in row for key in ("quantity", "t1_quantity", "used_quantity")
    ):
        quantity = (
            float(row.get("quantity") or 0)
            + float(row.get("t1_quantity") or 0)
            - float(row.get("used_quantity") or 0)
        )
        quantity = max(0.0, quantity)
    average = row.get("average_price", row.get("averagePrice", row.get("avg_price", 0))) or 0
    last_price = row.get("last_price", row.get("ltp", row.get("lastPrice", 0))) or 0
    quantity = float(quantity)
    average = float(average)
    last_price = float(last_price)
    calculated_pnl = (last_price - average) * quantity
    broker_pnl = row.get("pnl")
    pnl = float(broker_pnl) if broker_pnl is not None and broker_pnl != "" else calculated_pnl
    pnl_pct = (pnl / (average * quantity) * 100) if average and quantity else 0
    day_pnl = row.get("day_change")
    if day_pnl is None or day_pnl == "":
        close_price = row.get("close_price")
        day_pnl = (last_price - float(close_price)) * quantity if close_price else 0
    else:
        day_pnl = float(day_pnl) * quantity
    asset_type = (
        "Stock"
        if broker.strip().lower() == "zerodha"
        else row.get("instrument_type") or row.get("product") or "Stock"
    )
    return {
        "broker": broker,
        "symbol": str(symbol),
        "name": str(row.get("company_name") or row.get("name") or symbol),
        "assetType": str(asset_type),
        "exchange": str(exchange),
        "quantity": quantity,
        "avgCost": average,
        "livePrice": last_price,
        "marketValue": last_price * quantity,
        "investedValue": average * quantity,
        "pnl": pnl,
        "pnlPct": pnl_pct,
        "dayPnl": float(day_pnl or 0),
        "updatedAt": row.get("updated_at") or row.get("timestamp") or "",
    }


def aggregate_broker_holdings(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Combine duplicate broker rows that share a symbol in the exchange-less ledger."""
    grouped: dict[tuple[str, str, str], list[dict[str, Any]]] = {}
    for row in rows:
        key = (
            str(row.get("broker") or "").strip().lower(),
            str(row.get("symbol") or "").strip().upper(),
            str(row.get("assetType") or "Stock").strip().lower(),
        )
        grouped.setdefault(key, []).append(row)

    aggregated: list[dict[str, Any]] = []
    for matching_rows in grouped.values():
        if len(matching_rows) == 1:
            aggregated.append(matching_rows[0])
            continue

        quantity = sum(float(row.get("quantity") or 0) for row in matching_rows)
        invested_value = sum(float(row.get("investedValue") or 0) for row in matching_rows)
        market_value = sum(float(row.get("marketValue") or 0) for row in matching_rows)
        combined = dict(matching_rows[0])
        combined.update({
            "quantity": quantity,
            "avgCost": invested_value / quantity if quantity else 0.0,
            "livePrice": market_value / quantity if quantity else 0.0,
            "investedValue": invested_value,
            "marketValue": market_value,
            "pnl": sum(float(row.get("pnl") or 0) for row in matching_rows),
            "dayPnl": sum(float(row.get("dayPnl") or 0) for row in matching_rows),
            "exchange": "Multiple",
        })
        aggregated.append(combined)
    return aggregated


def fetch_zerodha() -> list[dict[str, Any]]:
    api_key = env("ZERODHA_API_KEY")
    access_token = env("ZERODHA_ACCESS_TOKEN")
    if not api_key or not access_token:
        return []
    response = request_get_with_retries(
        "https://api.kite.trade/portfolio/holdings",
        headers={"X-Kite-Version": "3", "Authorization": f"token {api_key}:{access_token}"},
        timeout=20,
    )
    if not response.ok:
        raise HTTPException(response.status_code, f"Zerodha holdings request failed: {response.text[:300]}")
    return [normalize(item, "Zerodha") for item in response.json().get("data", [])]


def fetch_zerodha_mf() -> list[dict[str, Any]]:
    api_key = env("ZERODHA_API_KEY")
    access_token = env("ZERODHA_ACCESS_TOKEN")
    if not api_key or not access_token:
        return []
    response = request_get_with_retries(
        "https://api.kite.trade/mf/holdings",
        headers={"X-Kite-Version": "3", "Authorization": f"token {api_key}:{access_token}"},
        timeout=20,
    )
    if not response.ok:
        raise HTTPException(response.status_code, f"Zerodha MF holdings request failed: {response.text[:300]}")
    holdings = []
    for row in response.json().get("data", []):
        quantity = float(row.get("quantity") or 0)
        average_price = float(row.get("average_price") or 0)
        last_price = float(row.get("last_price") or 0)
        invested_value = average_price * quantity
        market_value = last_price * quantity
        pnl = market_value - invested_value
        holdings.append({
            "broker": "Zerodha",
            "symbol": str(row.get("tradingsymbol") or ""),
            "name": str(row.get("fund") or ""),
            "folio": str(row.get("folio") or ""),
            "quantity": quantity,
            "avgCost": average_price,
            "livePrice": last_price,
            "marketValue": market_value,
            "investedValue": invested_value,
            "pnl": pnl,
            "pnlPct": (pnl / invested_value * 100) if invested_value else 0,
            "lastPriceDate": str(row.get("last_price_date") or ""),
        })
    return holdings


def fetch_groww() -> list[dict[str, Any]]:
    token = env("GROWW_API_TOKEN")
    if not token:
        return []
    try:
        from growwapi import GrowwAPI
    except ImportError as exc:
        raise HTTPException(500, "Install the growwapi package to enable Groww sync") from exc
    try:
        client = GrowwAPI(token)
        result = client.get_holdings_for_user(timeout=20)
        rows = result.get("payload", result) if isinstance(result, dict) else result
        return [normalize(item, "Groww") for item in (rows or [])]
    except Exception as exc:
        raise HTTPException(502, f"Groww holdings request failed: {exc}") from exc



def fetch_upstox() -> list[dict[str, Any]]:
    access_token = env("UPSTOX_ACCESS_TOKEN")
    if not access_token:
        return []
    response = request_get_with_retries(
        "https://api.upstox.com/v2/portfolio/long-term-holdings",
        headers={"Accept": "application/json", "Authorization": "Bearer " + access_token},
        timeout=20,
    )
    if not response.ok:
        raise HTTPException(response.status_code, f"Upstox holdings request failed: {response.text[:300]}")
    return [normalize(item, "Upstox") for item in response.json().get("data", [])]


def fetch_upstox_analysis(instrument_keys: list[str] | None = None) -> dict[str, Any]:
    access_token = env("UPSTOX_ACCESS_TOKEN")
    if not access_token:
        raise HTTPException(503, "UPSTOX_ACCESS_TOKEN is not configured")
    if instrument_keys is None:
        instrument_keys = [item.strip() for item in env("UPSTOX_INSTRUMENT_KEYS").split(",") if item.strip()]
    if not instrument_keys:
        raise HTTPException(503, "Set UPSTOX_INSTRUMENT_KEYS to the Upstox instrument keys for ITOS analysis")
    response = request_get_with_retries(
        "https://api.upstox.com/v2/market-quote/ohlc",
        params={"instrument_key": ",".join(instrument_keys), "interval": "1d"},
        headers={"Accept": "application/json", "Authorization": "Bearer " + access_token},
        timeout=20,
    )
    if not response.ok:
        raise HTTPException(response.status_code, f"Upstox OHLC quote request failed: {response.text[:300]}")
    market_rows = []
    fetched_at = datetime.now(timezone.utc).isoformat()
    for response_key, quote in (response.json().get("data") or {}).items():
        key_parts = response_key.replace("|", ":").split(":", 1)
        exchange = key_parts[0] if len(key_parts) == 2 else ""
        key_symbol = key_parts[-1]
        ohlc = quote.get("ohlc") or {}
        last_price_value = quote.get("last_price")
        close_value = ohlc.get("close")
        last_price = float(last_price_value) if last_price_value not in (None, "") else None
        previous_close = float(close_value) if close_value not in (None, "") else None
        change_pct = (
            (last_price - previous_close) / previous_close * 100
            if last_price is not None and previous_close
            else None
        )
        market_rows.append({
            "symbol": str(quote.get("trading_symbol") or quote.get("symbol") or key_symbol),
            "name": str(quote.get("name") or quote.get("trading_symbol") or quote.get("symbol") or key_symbol),
            "exchange": exchange,
            "livePrice": last_price,
            "previousClose": previous_close,
            "changePct": change_pct,
            "volume": ohlc.get("volume"),
            "instrumentKey": quote.get("instrument_token") or response_key,
            "updatedAt": quote.get("timestamp") or ohlc.get("ts"),
            "fetchedAt": fetched_at,
            "source": "Upstox",
        })
    return {
        "marketData": market_rows,
        "stockData": [],
        "source": "Upstox",
        "fetchedAt": fetched_at,
        "dataStatus": "index_quotes_only",
        "unavailable": [
            "equity technicals",
            "exchange breadth",
            "FII/DII flows",
            "historical portfolio risk",
            "20-layer equity screening",
        ],
    }


def _nifty500_members() -> list[dict[str, str]]:
    global _NIFTY500_MEMBERS
    now = datetime.now(timezone.utc)
    if _NIFTY500_MEMBERS and now - _NIFTY500_MEMBERS[0] < timedelta(hours=12):
        return _NIFTY500_MEMBERS[1]
    failures: list[str] = []
    headers = {"Accept": "text/csv", "User-Agent": "Mozilla/5.0"}
    for url in _NIFTY500_CSV_URLS:
        try:
            response = request_get_with_retries(url, headers=headers, timeout=30)
        except requests.RequestException as exc:
            failures.append(f"{url}: {type(exc).__name__}")
            continue
        if not response.ok:
            failures.append(f"{url}: HTTP {response.status_code}")
            continue
        rows = list(csv.DictReader(io.StringIO(response.text)))
        members = []
        for row in rows:
            normalized = {str(key or "").strip().lower(): value for key, value in row.items()}
            symbol = str(normalized.get("symbol") or "").strip().upper()
            isin = str(normalized.get("isin code") or normalized.get("isin") or "").strip().upper()
            industry = str(normalized.get("industry") or "").strip()
            if symbol and isin.startswith("INE"):
                members.append({"symbol": symbol, "isin": isin, "industry": industry})
        if 400 <= len(members) <= 600:
            _NIFTY500_MEMBERS = (now, members)
            return members
        failures.append(f"{url}: invalid constituent count")
    raise HTTPException(
        502,
        "Nifty 500 constituents could not be loaded from Nifty Indices or the NSE CSV archive"
        + (". " + "; ".join(failures) if failures else ""),
    )


def _upstox_get(path: str, *, params: dict[str, str] | None = None) -> dict[str, Any]:
    token = env("UPSTOX_ACCESS_TOKEN")
    if not token:
        raise HTTPException(503, "UPSTOX_ACCESS_TOKEN is not configured")
    try:
        response = request_get_with_retries(
            "https://api.upstox.com/v2/" + path.lstrip("/"),
            params=params,
            headers={"Accept": "application/json", "Authorization": "Bearer " + token},
            timeout=20,
        )
    except requests.RequestException as exc:
        raise HTTPException(502, "Upstox market-data request failed") from exc
    if not response.ok:
        if response.status_code in {401, 403}:
            raise HTTPException(503, "Upstox authorization failed; reconnect the broker and retry")
        raise HTTPException(502, f"Upstox market-data request returned HTTP {response.status_code}")
    try:
        data = response.json()
    except ValueError as exc:
        raise HTTPException(502, "Upstox returned invalid market-data JSON") from exc
    if not isinstance(data, dict) or data.get("status") == "error":
        raise HTTPException(502, "Upstox did not return valid market data")
    return data


def _normalize_instrument_key(instrument_key: str) -> str:
    return instrument_key.strip().replace(":", "|").upper()


def _fetch_upstox_quotes(
    instrument_keys: list[str],
    symbols_by_instrument_key: dict[str, str] | None = None,
) -> dict[str, dict[str, Any]]:
    quotes: dict[str, dict[str, Any]] = {}
    requested_symbols = {
        _normalize_instrument_key(key): symbol.upper()
        for key, symbol in (symbols_by_instrument_key or {}).items()
    }
    for start in range(0, len(instrument_keys), 100):
        batch = instrument_keys[start : start + 100]
        response = _upstox_get("market-quote/quotes", params={"instrument_key": ",".join(batch)})
        data = response.get("data")
        if not isinstance(data, dict):
            raise HTTPException(502, "Upstox full quote response did not contain quote data")
        for response_key, quote_data in data.items():
            if not isinstance(quote_data, dict):
                continue
            symbol = str(quote_data.get("trading_symbol") or quote_data.get("symbol") or "").strip().upper()
            name = str(quote_data.get("name") or "").strip().upper()
            alias = requested_symbols.get(_normalize_instrument_key(str(response_key))) or symbol or name
            if alias:
                quotes[alias] = quote_data
    return quotes


def _fetch_upstox_daily_candles(
    instrument_key: str,
    from_date: date,
    to_date: date,
) -> list[list[Any]]:
    now = datetime.now(timezone.utc)
    cached = _LIVE_DAILY_HISTORY.get(instrument_key)
    if cached and now - cached[0] < timedelta(hours=8):
        cached_dates = []
        for candle in cached[1]:
            if isinstance(candle, list) and candle:
                try:
                    cached_dates.append(date.fromisoformat(str(candle[0])[:10]))
                except ValueError:
                    continue
        if cached_dates and min(cached_dates) <= from_date + timedelta(days=7) and max(cached_dates) >= to_date - timedelta(days=7):
            return cached[1]
    encoded_key = quote(instrument_key, safe="")
    response = _upstox_get(
        f"historical-candle/{encoded_key}/day/{to_date.isoformat()}/{from_date.isoformat()}"
    )
    data = response.get("data")
    candles = data.get("candles") if isinstance(data, dict) else None
    if not isinstance(candles, list):
        raise HTTPException(502, "Upstox daily history response did not contain candles")
    valid = [item for item in reversed(candles) if isinstance(item, list) and len(item) >= 6]
    if valid:
        _LIVE_DAILY_HISTORY[instrument_key] = (now, valid)
    return valid


def _nifty_option_contracts(
    today: date,
    max_expiry_days: int,
) -> list[tuple[date, dict[str, Any]]]:
    contracts_response = _upstox_get(
        "option/contract",
        params={"instrument_key": _NIFTY_50_INSTRUMENT_KEY},
    )
    contracts = contracts_response.get("data")
    if not isinstance(contracts, list) or not contracts:
        raise HTTPException(502, "Upstox did not return Nifty 50 option contracts")

    expiring: list[tuple[date, dict[str, Any]]] = []
    for contract in contracts:
        if not isinstance(contract, dict):
            continue
        try:
            contract_expiry = date.fromisoformat(str(contract.get("expiry") or "")[:10])
        except ValueError:
            continue
        days_to_expiry = (contract_expiry - today).days
        if 1 <= days_to_expiry <= max_expiry_days:
            expiring.append((contract_expiry, contract))
    return expiring


def get_upstox_options_expiries(
    max_expiry_days: int = 31,
    *,
    today: date | None = None,
) -> list[dict[str, Any]]:
    if isinstance(max_expiry_days, bool) or not isinstance(max_expiry_days, int) or not 1 <= max_expiry_days <= 31:
        raise HTTPException(400, "max_expiry_days must be an integer from 1 to 31")
    today = today or datetime.now(ZoneInfo("Asia/Kolkata")).date()
    expiring = _nifty_option_contracts(today, max_expiry_days)
    if not expiring:
        raise HTTPException(502, "Upstox returned no Nifty 50 option expiry within the requested horizon")
    expiries: dict[date, int | None] = {}
    for contract_expiry, contract in expiring:
        if contract_expiry not in expiries:
            lot_size = _finite_number(contract.get("lot_size"))
            expiries[contract_expiry] = (
                int(lot_size)
                if lot_size is not None and lot_size > 0 and lot_size.is_integer()
                else None
            )
    return [
        {
            "expiry": expiry.isoformat(),
            "dte": (expiry - today).days,
            "lot_size": lot_size,
        }
        for expiry, lot_size in sorted(expiries.items())
    ]


def _options_health_market_snapshot(
    expiry_date: str | None = None,
    max_expiry_days: int = 31,
) -> dict[str, Any]:
    if isinstance(max_expiry_days, bool) or not isinstance(max_expiry_days, int) or not 1 <= max_expiry_days <= 31:
        raise HTTPException(400, "max_expiry_days must be an integer from 1 to 31")
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
    expiring = _nifty_option_contracts(today, max_expiry_days)
    if not expiring:
        raise HTTPException(502, "Upstox returned no Nifty 50 option expiry within the requested horizon")
    if expiry_date:
        try:
            selected_expiry = date.fromisoformat(expiry_date)
        except ValueError as exc:
            raise HTTPException(400, "expiry_date must use YYYY-MM-DD format") from exc
        selected_contracts = [contract for expiry, contract in expiring if expiry == selected_expiry]
        if not selected_contracts:
            raise HTTPException(400, "expiry_date must be an available Upstox expiry within max_expiry_days")
        expiry_date_value = selected_expiry
        expiry_contract = selected_contracts[0]
    else:
        default_expiries = [item for item in expiring if (item[0] - today).days >= 2]
        if not default_expiries:
            raise HTTPException(502, "Upstox returned no Nifty 50 option expiry at least two days away")
        expiry_date_value = min(item[0] for item in default_expiries)
        expiry_contract = next(contract for expiry, contract in expiring if expiry == expiry_date_value)
    lot_size = _finite_number(expiry_contract.get("lot_size"))
    if lot_size is None or lot_size <= 0 or not lot_size.is_integer():
        raise HTTPException(502, "Upstox option contract did not include a valid current lot size")

    chain_response = _upstox_get(
        "option/chain",
        params={
            "instrument_key": _NIFTY_50_INSTRUMENT_KEY,
            "expiry_date": expiry_date_value.isoformat(),
        },
    )
    chain_data = chain_response.get("data")
    if not isinstance(chain_data, list) or not chain_data:
        raise HTTPException(502, "Upstox did not return the Nifty 50 option chain")
    if not isinstance(chain_data[0], dict):
        raise HTTPException(502, "Upstox option chain did not include valid market data")
    spot = _finite_number(chain_data[0].get("underlying_spot_price"))
    if spot is None or spot <= 0:
        raise HTTPException(502, "Upstox option chain did not include a valid Nifty 50 spot price")

    rows = []
    for item in chain_data:
        if not isinstance(item, dict):
            continue
        strike = _finite_number(item.get("strike_price"))
        if strike is None or strike <= 0:
            continue
        call = item.get("call_options") if isinstance(item.get("call_options"), dict) else {}
        put = item.get("put_options") if isinstance(item.get("put_options"), dict) else {}
        call_market = call.get("market_data") if isinstance(call.get("market_data"), dict) else {}
        put_market = put.get("market_data") if isinstance(put.get("market_data"), dict) else {}
        call_greeks = call.get("option_greeks") if isinstance(call.get("option_greeks"), dict) else {}
        put_greeks = put.get("option_greeks") if isinstance(put.get("option_greeks"), dict) else {}

        def number_or_zero(value: Any) -> float:
            return _finite_number(value) or 0.0

        rows.append({
            "strike": strike,
            "ce_ltp": number_or_zero(call_market.get("ltp")),
            "pe_ltp": number_or_zero(put_market.get("ltp")),
            "ce_oi": number_or_zero(call_market.get("oi")),
            "pe_oi": number_or_zero(put_market.get("oi")),
            "ce_poi": number_or_zero(call_market.get("prev_oi")),
            "pe_poi": number_or_zero(put_market.get("prev_oi")),
            "ce_iv": number_or_zero(call_greeks.get("iv")),
            "pe_iv": number_or_zero(put_greeks.get("iv")),
        })
    if len(rows) < 2:
        raise HTTPException(502, "Upstox option chain did not include enough valid strikes")

    candles = _fetch_upstox_daily_candles(
        _NIFTY_50_INSTRUMENT_KEY,
        today - timedelta(days=420),
        today,
    )
    try:
        technicals = technical_indicators(candles)
    except ValueError as exc:
        raise HTTPException(502, str(exc)) from exc

    unavailable: list[str] = []
    volatility = None
    try:
        vix_candles = _fetch_upstox_daily_candles(
            _INDIA_VIX_INSTRUMENT_KEY,
            today - timedelta(days=380),
            today,
        )
        volatility = volatility_summary(vix_candles)
        if volatility is None:
            unavailable.append("India VIX history is missing or too short; volatility is not scored.")
    except HTTPException as exc:
        unavailable.append(f"India VIX is unavailable: {exc.detail}")

    heavyweights = []
    try:
        quotes = _fetch_upstox_quotes(
            list(_OPTIONS_HEALTH_HEAVYWEIGHTS.values()),
            {key: symbol for symbol, key in _OPTIONS_HEALTH_HEAVYWEIGHTS.items()},
        )
        for symbol in _OPTIONS_HEALTH_HEAVYWEIGHTS:
            quote_data = quotes.get(symbol)
            if not isinstance(quote_data, dict):
                continue
            last_price = _finite_number(quote_data.get("last_price"))
            net_change = _finite_number(quote_data.get("net_change"))
            previous_close = last_price - net_change if last_price is not None and net_change is not None else None
            if previous_close is None or previous_close <= 0:
                continue
            heavyweights.append({
                "symbol": symbol,
                "chg_pct": (net_change / previous_close) * 100,
            })
        if not heavyweights:
            unavailable.append("No heavyweight quotes were returned; breadth is not scored.")
    except HTTPException as exc:
        unavailable.append(f"Heavyweight quotes are unavailable: {exc.detail}")

    return {
        "rows": rows,
        "spot": spot,
        "expiry": expiry_date_value.isoformat(),
        "dte": (expiry_date_value - today).days,
        "lot_size": int(lot_size),
        "technicals": technicals,
        "volatility": volatility,
        "heavyweights": heavyweights,
        "unavailable": unavailable,
        "updated": datetime.now(ZoneInfo("Asia/Kolkata")).isoformat(timespec="seconds"),
    }


def fetch_upstox_options_health(
    regime: str = "AUTO",
    *,
    refresh: bool = False,
    expiry_date: str | None = None,
    max_expiry_days: int = 31,
    maximum_loss: float = 100_000,
    minimum_open_interest: int = 5_000,
    minimum_reward_risk_debit: float = 2.0,
    minimum_reward_risk_credit: float = 0.4,
) -> dict[str, Any]:
    regime_override = str(regime or "AUTO").strip().upper()
    if regime_override not in {"AUTO", "BULL", "BEAR", "NEUTRAL"}:
        raise HTTPException(400, "regime must be AUTO, BULL, BEAR, or NEUTRAL")
    if isinstance(max_expiry_days, bool) or not isinstance(max_expiry_days, int) or not 1 <= max_expiry_days <= 31:
        raise HTTPException(400, "max_expiry_days must be an integer from 1 to 31")
    if expiry_date:
        try:
            date.fromisoformat(expiry_date)
        except ValueError as exc:
            raise HTTPException(400, "expiry_date must use YYYY-MM-DD format") from exc
    numeric_limits = {
        "maximum_loss": _finite_number(maximum_loss),
        "minimum_reward_risk_debit": _finite_number(minimum_reward_risk_debit),
        "minimum_reward_risk_credit": _finite_number(minimum_reward_risk_credit),
    }
    for label, value in numeric_limits.items():
        if value is None or value <= 0:
            raise HTTPException(400, f"{label} must be a finite number greater than zero")
    if isinstance(minimum_open_interest, bool) or not isinstance(minimum_open_interest, int) or minimum_open_interest < 1:
        raise HTTPException(400, "minimum_open_interest must be a positive integer")
    maximum_loss = float(numeric_limits["maximum_loss"])
    minimum_reward_risk_debit = float(numeric_limits["minimum_reward_risk_debit"])
    minimum_reward_risk_credit = float(numeric_limits["minimum_reward_risk_credit"])
    if maximum_loss > 100_000_000 or minimum_reward_risk_debit > 20 or minimum_reward_risk_credit > 20:
        raise HTTPException(400, "Options risk filters exceed their supported maximum")

    now = datetime.now(timezone.utc)
    cache_key = expiry_date or "default"
    cached = _OPTIONS_HEALTH_SNAPSHOTS.get(cache_key)
    if (
        not refresh
        and cached
        and now - cached[0] < _OPTIONS_HEALTH_TTL
        and int(cached[1].get("dte") or 0) <= max_expiry_days
    ):
        snapshot = cached[1]
    else:
        snapshot = _options_health_market_snapshot(expiry_date, max_expiry_days)
        _OPTIONS_HEALTH_SNAPSHOTS[cache_key] = (now, snapshot)
        if len(_OPTIONS_HEALTH_SNAPSHOTS) > 8:
            oldest_key = min(_OPTIONS_HEALTH_SNAPSHOTS, key=lambda key: _OPTIONS_HEALTH_SNAPSHOTS[key][0])
            del _OPTIONS_HEALTH_SNAPSHOTS[oldest_key]
    try:
        return build_options_health_review(
            snapshot,
            regime_override=regime_override,
            maximum_loss=maximum_loss,
            minimum_open_interest=minimum_open_interest,
            minimum_reward_risk_debit=minimum_reward_risk_debit,
            minimum_reward_risk_credit=minimum_reward_risk_credit,
        )
    except (KeyError, TypeError, ValueError, ZeroDivisionError) as exc:
        raise HTTPException(502, "Upstox market data was incomplete for the options health review") from exc


def _finite_number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _feature_scores(
    bars: dict[str, list[Any]],
    benchmark_close: list[float],
    sector_relative_return: float,
    relative_return_percentile: float,
) -> dict[str, float]:
    close = [float(value) for value in bars["close"]]
    high = [float(value) for value in bars["high"]]
    low = [float(value) for value in bars["low"]]
    volume = [float(value) for value in bars["volume"]]
    ema = get_indicator("ema")
    rsi = get_indicator("rsi")
    if ema is None or rsi is None or len(close) < 200 or len(benchmark_close) < 64:
        raise ValueError("At least 200 daily bars and benchmark history are required for feature scores")
    ema20 = list(ema.function(close, 20))
    ema50 = list(ema.function(close, 50))
    ema200 = list(ema.function(close, 200))
    trend_quality = sum(25 for condition in (
        close[-1] > ema20[-1],
        ema20[-1] > ema50[-1],
        ema50[-1] > ema200[-1],
        ema50[-1] > ema50[-21],
    ) if condition)
    up_volume = sum(volume[index] for index in range(-20, 0) if close[index] > close[index - 1])
    total_volume = sum(volume[-20:])
    volume_accumulation = min(100.0, max(0.0, (up_volume / total_volume * 100) if total_volume else 0))
    momentum = float(list(rsi.function(close, 14))[-1] or 0)
    true_range = [
        max(high[index] - low[index], abs(high[index] - close[index - 1]), abs(low[index] - close[index - 1]))
        for index in range(-14, 0)
    ]
    atr_pct = sum(true_range) / 14 / close[-1] * 100 if close[-1] else 100
    volatility_state = min(100.0, max(0.0, 100 - atr_pct * 10))
    stock_return = close[-1] / close[-64] - 1 if close[-64] else 0
    benchmark_return = benchmark_close[-1] / benchmark_close[-64] - 1 if benchmark_close[-64] else 0
    relative_strength = min(100.0, max(0.0, 50 + (stock_return - benchmark_return) * 250))
    sector_strength = min(100.0, max(0.0, 50 + sector_relative_return * 250))
    return {
        "trend_quality": float(trend_quality),
        "relative_strength": float(relative_strength * 0.5 + relative_return_percentile * 0.5),
        "volume_accumulation": float(volume_accumulation),
        "momentum": min(100.0, max(0.0, momentum)),
        "volatility_state": float(volatility_state),
        "sector_strength": float(sector_strength),
    }


def _stock_technical_health(
    candles: list[list[Any]],
    benchmark_candles: list[list[Any]] | None,
    quote_data: dict[str, Any] | None = None,
    benchmark_quote: dict[str, Any] | None = None,
    session_date: date | None = None,
) -> dict[str, Any]:
    bars = _bars_from_candles(candles, None, date.max)
    if quote_data and session_date:
        observed_at = _quote_timestamp(quote_data)
        quote_day = observed_at.astimezone(ZoneInfo("Asia/Kolkata")).date() if observed_at else None
        last_price = _finite_number(quote_data.get("last_price"))
        if quote_day == session_date and last_price is not None and last_price > 0:
            if bars["date"] and bars["date"][-1] == session_date.isoformat():
                bars["close"][-1] = last_price
            else:
                bars["date"].append(session_date.isoformat())
                bars["close"].append(last_price)
    closes = [float(value) for value in bars["close"]]
    if len(closes) < 200:
        raise ValueError("At least 200 daily Upstox candles are required for a technical health score")

    def exponential_average(values: list[float], period: int) -> list[float]:
        multiplier = 2 / (period + 1)
        seed = sum(values[:period]) / period
        averages = [seed] * period
        for value in values[period:]:
            averages.append((value - averages[-1]) * multiplier + averages[-1])
        return averages

    def score_clamped(value: float) -> float:
        return round(min(10.0, max(0.0, value)), 1)

    ema20 = exponential_average(closes, 20)
    ema50 = exponential_average(closes, 50)
    ema200 = exponential_average(closes, 200)
    trend_checks = [
        ("Close above EMA 20", closes[-1] > ema20[-1]),
        ("Close above EMA 50", closes[-1] > ema50[-1]),
        ("Close above EMA 200", closes[-1] > ema200[-1]),
        ("EMA 50 rising over 20 sessions", ema50[-1] > ema50[-21]),
    ]
    trend_score = sum(2.5 for _, passed in trend_checks if passed)

    return_63d_pct = (closes[-1] / closes[-64] - 1) * 100
    momentum_score = score_clamped(5 + return_63d_pct / 4)
    returns = [
        closes[index] / closes[index - 1] - 1
        for index in range(len(closes) - 63, len(closes))
    ]
    mean_return = sum(returns) / len(returns)
    annualized_volatility_pct = math.sqrt(
        sum((value - mean_return) ** 2 for value in returns) / len(returns) * 252
    ) * 100
    volatility_score = score_clamped(10 - max(0.0, annualized_volatility_pct - 10) / 5)
    if len(closes) >= 252:
        high_252d = max(closes[-252:])
        drawdown_pct = (closes[-1] / high_252d - 1) * 100
        drawdown_score = score_clamped(10 + drawdown_pct / 5)
        drawdown_evidence = f"Current close versus 252-session high: {drawdown_pct:.2f}%."
    else:
        drawdown_pct = None
        drawdown_score = None
        drawdown_evidence = "Not scored: at least 252 daily candles are required."

    benchmark_bars: dict[str, list[Any]] = {"date": [], "close": []}
    if benchmark_candles:
        parsed_benchmark = _bars_from_candles(benchmark_candles, None, date.max)
        if benchmark_quote and session_date:
            observed_at = _quote_timestamp(benchmark_quote)
            quote_day = observed_at.astimezone(ZoneInfo("Asia/Kolkata")).date() if observed_at else None
            last_price = _finite_number(benchmark_quote.get("last_price"))
            if quote_day == session_date and last_price is not None and last_price > 0:
                if parsed_benchmark["date"] and parsed_benchmark["date"][-1] == session_date.isoformat():
                    parsed_benchmark["close"][-1] = last_price
                else:
                    parsed_benchmark["date"].append(session_date.isoformat())
                    parsed_benchmark["close"].append(last_price)
        benchmark_bars = {
            "date": parsed_benchmark["date"],
            "close": [float(value) for value in parsed_benchmark["close"]],
        }
    relative_strength_score = None
    relative_strength_evidence = "Nifty 50 history is unavailable; this dimension is not scored."
    stock_closes_by_date = dict(zip(bars["date"], closes))
    benchmark_closes_by_date = dict(zip(benchmark_bars["date"], benchmark_bars["close"]))
    common_dates = sorted(stock_closes_by_date.keys() & benchmark_closes_by_date.keys())
    if len(common_dates) >= 64:
        stock_return = stock_closes_by_date[common_dates[-1]] / stock_closes_by_date[common_dates[-64]] - 1
        benchmark_return = (
            benchmark_closes_by_date[common_dates[-1]] / benchmark_closes_by_date[common_dates[-64]] - 1
        )
        excess_return_pct = (stock_return - benchmark_return) * 100
        relative_strength_score = score_clamped(5 + excess_return_pct / 4)
        relative_strength_evidence = (
            f"63-session excess return versus Nifty 50: {excess_return_pct:+.2f}%."
        )

    dimensions = [
        {
            "name": "Trend",
            "score": round(trend_score, 1),
            "evidence": "; ".join(
                f"{label}: {'yes' if passed else 'no'}" for label, passed in trend_checks
            ),
        },
        {
            "name": "Momentum",
            "score": momentum_score,
            "evidence": f"63-session price return: {return_63d_pct:+.2f}%.",
        },
        {
            "name": "Relative strength",
            "score": relative_strength_score,
            "evidence": relative_strength_evidence,
        },
        {
            "name": "Volatility",
            "score": volatility_score,
            "evidence": f"63-session annualized realized volatility: {annualized_volatility_pct:.2f}%.",
        },
        {
            "name": "Drawdown",
            "score": drawdown_score,
            "evidence": drawdown_evidence,
        },
    ]
    available_scores = [item["score"] for item in dimensions if item["score"] is not None]
    return {
        "status": "scored" if len(available_scores) == len(dimensions) else "partial",
        "as_of": bars["date"][-1] if bars["date"] else None,
        "market_state": "intraday_provisional" if quote_data else "daily_close",
        "market_timestamp": (
            _quote_timestamp(quote_data).isoformat()
            if quote_data and _quote_timestamp(quote_data)
            else None
        ),
        "live_price": _finite_number(quote_data.get("last_price")) if quote_data else None,
        "overall_score": round(sum(available_scores) / len(available_scores), 1),
        "scoring_method": (
            "Equal-weight average of available dimensions. Trend: 2.5 per passed EMA check; momentum and relative "
            "strength: clamp(5 + return_percent / 4, 0, 10); volatility: 10 at 10% or lower, minus 1 per additional "
            "5%; drawdown: clamp(10 + drawdown_percent / 5, 0, 10). Technical-only, not a fundamental rating."
        ),
        "dimensions": dimensions,
        "indicators": [
            {"name": "Close", "value": round(closes[-1], 2)},
            {"name": "EMA 20", "value": round(ema20[-1], 2)},
            {"name": "EMA 50", "value": round(ema50[-1], 2)},
            {"name": "EMA 200", "value": round(ema200[-1], 2)},
            {"name": "63-session return", "value": round(return_63d_pct, 2), "unit": "%"},
            {"name": "63-session annualized realized volatility", "value": round(annualized_volatility_pct, 2), "unit": "%"},
            *(
                [{"name": "252-session drawdown", "value": round(drawdown_pct, 2), "unit": "%"}]
                if drawdown_pct is not None
                else []
            ),
        ],
    }


def _bounded_fundamental_value(value: Any, *, depth: int = 0) -> tuple[Any, bool]:
    if depth >= 5:
        return "[nested data omitted]", True
    if isinstance(value, dict):
        limited = list(value.items())[:50]
        result: dict[str, Any] = {}
        truncated = len(value) > len(limited)
        for key, item in limited:
            result[str(key)[:100]], item_truncated = _bounded_fundamental_value(item, depth=depth + 1)
            truncated = truncated or item_truncated
        return result, truncated
    if isinstance(value, list):
        limited = value[:12]
        result = []
        truncated = len(value) > len(limited)
        for item in limited:
            bounded, item_truncated = _bounded_fundamental_value(item, depth=depth + 1)
            result.append(bounded)
            truncated = truncated or item_truncated
        return result, truncated
    if isinstance(value, str) and len(value) > 500:
        return value[:500], True
    if value is None or isinstance(value, (str, int, float, bool)):
        return value, False
    return str(value)[:500], True


def _fetch_upstox_fundamentals(isin: str) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    cached = _UPSTOX_FUNDAMENTALS.get(isin)
    if cached and now - cached[0] < timedelta(hours=8):
        return cached[1]

    requests_by_section = {
        "profile": (f"fundamentals/{isin}/profile", None),
        "key_ratios": (f"fundamentals/{isin}/key-ratios", None),
        "income_statement": (
            f"fundamentals/{isin}/income-statement",
            {"type": "consolidated", "time_period": "yearly"},
        ),
        "balance_sheet": (
            f"fundamentals/{isin}/balance-sheet",
            {"type": "consolidated"},
        ),
        "cash_flow": (
            f"fundamentals/{isin}/cash-flow",
            {"type": "consolidated"},
        ),
        "corporate_actions": (f"fundamentals/{isin}/corporate-actions", None),
    }
    sections: dict[str, Any] = {}
    unavailable: dict[str, str] = {}
    truncated_sections: list[str] = []
    for section, (path, params) in requests_by_section.items():
        try:
            response = _upstox_get(path, params=params)
        except HTTPException as error:
            unavailable[section] = str(error.detail)
            continue
        data = response.get("data")
        if data is None or data == [] or data == {}:
            unavailable[section] = "Upstox returned no data."
            continue
        bounded, was_truncated = _bounded_fundamental_value(data)
        sections[section] = bounded
        if was_truncated:
            truncated_sections.append(section)

    result = {
        "source": "Upstox fundamentals",
        "isin": isin,
        "as_of": now.isoformat(),
        "scoring_status": "not_scored",
        "sections": sections,
        "unavailable": unavailable,
        "truncated_sections": truncated_sections,
    }
    _UPSTOX_FUNDAMENTALS[isin] = (now, result)
    return result


def _quote_timestamp(quote_data: dict[str, Any]) -> datetime | None:
    value = (
        quote_data.get("last_trade_time")
        or quote_data.get("lastTradeTime")
        or quote_data.get("currentTs")
        or quote_data.get("current_ts")
        or quote_data.get("timestamp")
        or (quote_data.get("ohlc") or {}).get("ts")
    )
    if isinstance(value, (int, float)):
        try:
            return datetime.fromtimestamp(float(value) / (1000 if value > 10_000_000_000 else 1), tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        numeric_value = float(value)
    except ValueError:
        numeric_value = None
    if numeric_value is not None:
        try:
            return datetime.fromtimestamp(
                numeric_value / (1000 if numeric_value > 10_000_000_000 else 1),
                tz=timezone.utc,
            )
        except (OverflowError, OSError, ValueError):
            return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed


def _nse_regular_session_is_open(now_ist: datetime) -> bool:
    return (
        now_ist.weekday() < 5
        and (now_ist.hour, now_ist.minute) >= (9, 15)
        and (now_ist.hour, now_ist.minute) < (15, 30)
    )


def _quote_market_data_status(
    quote_time: datetime | None,
    now_utc: datetime,
    quote_price: float | None,
) -> tuple[str, float | None]:
    if quote_time is None or quote_price is None or quote_price <= 0:
        return "stale_or_unavailable", None

    age_seconds = (now_utc - quote_time.astimezone(timezone.utc)).total_seconds()
    now_ist = now_utc.astimezone(ZoneInfo("Asia/Kolkata"))
    quote_ist = quote_time.astimezone(ZoneInfo("Asia/Kolkata"))
    if age_seconds < -5 * 60:
        return "stale_or_unavailable", age_seconds
    age_seconds = max(0.0, age_seconds)
    if (
        _nse_regular_session_is_open(now_ist)
        and quote_ist.date() == now_ist.date()
        and age_seconds <= 15 * 60
    ):
        return "fresh", age_seconds
    if (
        not _nse_regular_session_is_open(now_ist)
        and quote_ist.date() <= now_ist.date()
        and age_seconds <= 7 * 24 * 60 * 60
    ):
        return "last_traded", age_seconds
    return "stale_or_unavailable", age_seconds


def _latest_daily_closes(
    candles: list[list[Any]],
    end_date: date,
) -> tuple[date, float, float | None] | None:
    closes: dict[date, float] = {}
    for candle in candles:
        if not isinstance(candle, list) or len(candle) < 5:
            continue
        try:
            candle_date = date.fromisoformat(str(candle[0])[:10])
        except ValueError:
            continue
        close = _finite_number(candle[4])
        if candle_date <= end_date and close is not None and close > 0:
            closes[candle_date] = close

    ordered = sorted(closes.items())
    if not ordered:
        return None
    latest_date, latest_close = ordered[-1]
    previous_close = ordered[-2][1] if len(ordered) > 1 else None
    return latest_date, latest_close, previous_close


def _bars_from_candles(
    candles: list[list[Any]],
    quote_data: dict[str, Any] | None,
    session_date: date,
) -> dict[str, list[Any]]:
    bars: dict[str, list[Any]] = {field: [] for field in ("date", "open", "high", "low", "close", "volume")}
    for candle in candles:
        timestamp = str(candle[0])
        parsed_date = timestamp[:10]
        try:
            datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
            values = [_finite_number(value) for value in candle[1:6]]
        except ValueError:
            continue
        if any(value is None for value in values) or any(value <= 0 for value in values[:4]) or values[4] < 0:
            continue
        for field, value in zip(("open", "high", "low", "close", "volume"), values):
            bars[field].append(value)
        bars["date"].append(parsed_date)
    if quote_data:
        observed_at = _quote_timestamp(quote_data)
        quote_day = observed_at.astimezone(ZoneInfo("Asia/Kolkata")).date() if observed_at else None
        last_price = _finite_number(quote_data.get("last_price"))
        ohlc = quote_data.get("ohlc") if isinstance(quote_data.get("ohlc"), dict) else {}
        open_price = _finite_number(ohlc.get("open"))
        high_price = _finite_number(ohlc.get("high"))
        low_price = _finite_number(ohlc.get("low"))
        volume = _finite_number(ohlc.get("volume"))
        if quote_day == session_date and all(value is not None for value in (last_price, open_price, high_price, low_price, volume)):
            current = {
                "date": session_date.isoformat(),
                "open": open_price,
                "high": high_price,
                "low": low_price,
                "close": last_price,
                "volume": volume,
            }
            if bars["date"] and bars["date"][-1] == session_date.isoformat():
                for field, value in current.items():
                    bars[field][-1] = value
            else:
                for field, value in current.items():
                    bars[field].append(value)
    return bars


def _best_quote_spread_bps(quote_data: dict[str, Any] | None) -> float | None:
    if not quote_data:
        return None
    depth = quote_data.get("depth")
    if not isinstance(depth, dict):
        return None
    buys = depth.get("buy")
    sells = depth.get("sell")
    if not isinstance(buys, list) or not buys or not isinstance(sells, list) or not sells:
        return None
    bid = _finite_number(buys[0].get("price") if isinstance(buys[0], dict) else None)
    ask = _finite_number(sells[0].get("price") if isinstance(sells[0], dict) else None)
    if bid is None or ask is None or bid <= 0 or ask < bid:
        return None
    mid = (bid + ask) / 2
    return (ask - bid) / mid * 10_000 if mid else None


def _circuit_proximity_pct(quote_data: dict[str, Any] | None) -> float | None:
    if not quote_data:
        return None
    price = _finite_number(quote_data.get("last_price"))
    upper = _finite_number(quote_data.get("upper_circuit_limit") or quote_data.get("upper_circuit"))
    lower = _finite_number(quote_data.get("lower_circuit_limit") or quote_data.get("lower_circuit"))
    if price is None or price <= 0 or upper is None or lower is None or lower < 0 or upper <= lower:
        return None
    return max(0.0, min((upper - price) / price * 100, (price - lower) / price * 100))


def _live_strategy_snapshot(*, criteria_only: bool = False) -> dict[str, Any]:
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
    members = _nifty500_members()
    if not env("UPSTOX_ACCESS_TOKEN"):
        raise HTTPException(503, "Connect Upstox before running the live Nifty 500 screen")
    instrument_keys = ["NSE_EQ|" + item["isin"] for item in members]
    index_keys = ["NSE_INDEX|Nifty 50", "NSE_INDEX|India VIX"]
    quote_keys = instrument_keys if criteria_only else instrument_keys + index_keys
    quotes = _fetch_upstox_quotes(quote_keys)
    quotes = {
        symbol: quote_data
        for symbol, quote_data in quotes.items()
        if (
            (observed_at := _quote_timestamp(quote_data)) is not None
            and observed_at.astimezone(ZoneInfo("Asia/Kolkata")).date() == today
        )
    }
    from_date = today - timedelta(days=370)
    failed_history: dict[str, str] = {}
    histories: dict[str, list[list[Any]]] = {}
    with ThreadPoolExecutor(max_workers=5) as executor:
        futures = {
            executor.submit(_fetch_upstox_daily_candles, "NSE_EQ|" + item["isin"], from_date, today): item["symbol"]
            for item in members
        }
        for future in as_completed(futures):
            symbol = futures[future]
            try:
                candles = future.result()
            except HTTPException as exc:
                failed_history[symbol] = f"Upstox history unavailable (HTTP {exc.status_code})."
                continue
            minimum_history = 50 if criteria_only else 200
            if len(candles) < minimum_history:
                failed_history[symbol] = (
                    f"Fewer than {minimum_history} daily candles are available."
                )
                continue
            histories[symbol] = candles
    if len(failed_history) > 250:
        raise HTTPException(503, "Upstox could not provide enough Nifty 500 daily history; no complete screen was run")
    if criteria_only:
        stock_data: dict[str, Any] = {}
        for member in members:
            symbol = member["symbol"]
            candles = histories.get(symbol)
            if not candles:
                continue
            bars = _bars_from_candles(candles, quotes.get(symbol), today)
            if len(bars["close"]) < 50:
                failed_history[symbol] = "Fewer than 50 valid daily candles are available for the 50-day EMA."
                continue
            stock_data[symbol] = {
                "sector": member["industry"] or "Unknown",
                "bars": bars,
            }
        if not stock_data:
            raise HTTPException(503, "No Nifty 500 stocks have enough daily history to calculate the 50-day EMA")
        return {
            "screen_name": "nifty-500",
            "session_date": today.isoformat(),
            "session_index": today.toordinal(),
            "market": {},
            "stocks": stock_data,
            "screen_metadata": {
                "source": "Upstox daily candles; Nifty Indices constituent CSV with NSE CSV archive fallback",
                "fetched_at": datetime.now(timezone.utc).isoformat(),
                "constituents": len(members),
                "live_quotes": sum(symbol in quotes for symbol in stock_data),
                "daily_histories": len(stock_data),
                "history_excluded": failed_history,
                "eligibility_checks_not_applied": [
                    "strategy score",
                    "market regime",
                    "spread/liquidity gate",
                    "circuit-proximity gate",
                    "ASM/GSM restrictions",
                    "F&O ban",
                    "corporate events",
                ],
            },
        }
    index_history: dict[str, list[list[Any]]] = {}
    for symbol, instrument_key in (
        ("NIFTY 50", index_keys[0]),
        ("INDIA VIX", index_keys[1]),
    ):
        index_history[symbol] = _fetch_upstox_daily_candles(instrument_key, from_date, today)
    nifty_bars = _bars_from_candles(index_history["NIFTY 50"], quotes.get("NIFTY 50"), today)
    vix_bars = _bars_from_candles(index_history["INDIA VIX"], quotes.get("INDIA VIX"), today)
    if len(nifty_bars["close"]) < 200 or not vix_bars["close"]:
        raise HTTPException(503, "Upstox Nifty 50 or India VIX history is insufficient for the strategy market-regime rules")
    nifty_close = [float(value) for value in nifty_bars["close"]]
    nifty_dates = [str(value) for value in nifty_bars["date"]]
    nifty_by_date = dict(zip(nifty_dates, nifty_close))
    stock_parts: dict[str, dict[str, Any]] = {}
    excess_returns: dict[str, float] = {}
    sector_returns: dict[str, list[float]] = {}
    for member in members:
        symbol = member["symbol"]
        candles = histories.get(symbol)
        if not candles:
            continue
        quote_data = quotes.get(symbol)
        bars = _bars_from_candles(candles, quote_data, today)
        if len(bars["close"]) < 200:
            failed_history[symbol] = "Fewer than 200 valid daily bars remain after parsing."
            continue
        closes = [float(value) for value in bars["close"]]
        dates = [str(value) for value in bars["date"]]
        benchmark = [nifty_by_date.get(day, math.nan) for day in dates]
        if len(benchmark) != len(closes) or any(not math.isfinite(value) for value in benchmark):
            failed_history[symbol] = "Aligned Nifty benchmark history is unavailable."
            continue
        benchmark_values = [float(value) for value in benchmark]
        if closes[-64] <= 0 or benchmark_values[-64] <= 0:
            failed_history[symbol] = "Aligned Nifty benchmark history is unavailable."
            continue
        excess = (closes[-1] / closes[-64] - 1) - (benchmark_values[-1] / benchmark_values[-64] - 1)
        excess_returns[symbol] = excess
        sector = member["industry"] or "Unknown"
        sector_returns.setdefault(sector, []).append(closes[-1] / closes[-64] - 1)
        stock_parts[symbol] = {
            "member": member,
            "quote": quote_data,
            "bars": bars,
            "benchmark": benchmark_values,
            "sector": sector,
        }
    if not stock_parts:
        raise HTTPException(503, "No Nifty 500 stocks have enough valid daily history to screen")
    nifty_return = nifty_close[-1] / nifty_close[-64] - 1
    sector_strength = {
        sector: (sum(values) / len(values) - nifty_return)
        for sector, values in sector_returns.items()
        if values
    }
    sorted_excess = sorted(excess_returns.values())
    stock_data: dict[str, Any] = {}
    advances = 0
    declines = 0
    breadth_count = 0
    for symbol, item in stock_parts.items():
        bars = item["bars"]
        close = [float(value) for value in bars["close"]]
        volume = [float(value) for value in bars["volume"]]
        quote_data = item["quote"]
        ltp = _finite_number(quote_data.get("last_price")) if quote_data else None
        previous_close = _finite_number((quote_data.get("ohlc") or {}).get("close")) if quote_data else None
        if ltp is not None and previous_close is not None:
            advances += int(ltp > previous_close)
            declines += int(ltp < previous_close)
        ema50 = list(get_indicator("ema").function(close, 50))[-1]
        breadth_count += int(ema50 is not None and close[-1] > ema50)
        excess = excess_returns[symbol]
        percentile = sum(value <= excess for value in sorted_excess) / len(sorted_excess) * 100
        atr_features = _feature_scores(
            bars,
            item["benchmark"],
            sector_strength[item["sector"]],
            percentile,
        )
        average_value_cr = sum(
            close[index] * volume[index] / 10_000_000
            for index in range(-20, 0)
        ) / min(20, len(close))
        stock_data[symbol] = {
            "sector": item["sector"],
            "bars": bars,
            "feature_scores": atr_features,
            "average_traded_value_20d_cr": average_value_cr,
            "spread_bps": _best_quote_spread_bps(quote_data),
            "circuit_proximity_pct": _circuit_proximity_pct(quote_data),
        }
    benchmark_return = nifty_return
    return {
        "screen_name": "nifty-500",
        "session_date": today.isoformat(),
        "session_index": today.toordinal(),
        "market": {
            "nifty_close": nifty_close[-200:],
            "india_vix": [float(value) for value in vix_bars["close"][-20:]],
            "breadth_above_50dma_pct": breadth_count / len(stock_data) * 100,
            "advance_decline_ratio": advances / declines if declines else (float(advances) if advances else 0.0),
        },
        "stocks": stock_data,
        "screen_metadata": {
            "source": "Upstox live quotes and daily candles; Nifty Indices constituent CSV with NSE CSV archive fallback",
            "fetched_at": datetime.now(timezone.utc).isoformat(),
            "constituents": len(members),
            "live_quotes": sum(symbol in quotes for symbol in stock_data),
            "daily_histories": len(stock_data),
            "history_excluded": failed_history,
            "benchmark_return_63d": benchmark_return,
            "eligibility_checks_not_applied": ["ASM/GSM restrictions", "F&O ban", "corporate events"],
        },
    }


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/ai")
def ai_proxy(body: dict[str, Any]) -> dict[str, Any]:
    """Proxy ITOS AI requests without exposing a provider key to the browser."""
    prompt_value = body.get("prompt")
    if not isinstance(prompt_value, str):
        raise HTTPException(400, "AI prompt must be text")
    prompt = prompt_value.strip()
    if not prompt:
        raise HTTPException(400, "AI prompt is required")
    if len(prompt) > 20_000:
        raise HTTPException(413, "AI prompt exceeds the 20000-character limit")

    system_value = body.get("system", "Return only valid compact JSON.")
    if not isinstance(system_value, str):
        raise HTTPException(400, "AI system instructions must be text")
    system = system_value.strip()
    if len(system) > 8_000:
        raise HTTPException(413, "AI system instructions exceed the 8000-character limit")

    max_tokens = body.get("max_tokens", 2000)
    if isinstance(max_tokens, bool) or not isinstance(max_tokens, int) or not 1 <= max_tokens <= 8192:
        raise HTTPException(400, "max_tokens must be an integer between 1 and 8192")

    openai_key = env("OPENAI_API_KEY")
    if openai_key:
        response = requests.post(
            "https://api.openai.com/v1/chat/completions",
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + openai_key,
            },
            json={
                "model": env("OPENAI_MODEL") or "gpt-4o-mini",
                "max_tokens": max_tokens,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": prompt},
                ],
            },
            timeout=60,
        )
        if not response.ok:
            raise HTTPException(response.status_code, f"OpenAI request failed with HTTP {response.status_code}")
        try:
            data = response.json()
        except ValueError as exc:
            raise HTTPException(502, "OpenAI returned invalid JSON") from exc
        choices = data.get("choices")
        message = choices[0].get("message") if isinstance(choices, list) and choices else None
        text = message.get("content") if isinstance(message, dict) else None
        if not isinstance(text, str):
            raise HTTPException(502, "OpenAI returned an unsupported response")
        return {"content": [{"type": "text", "text": text}]}

    openrouter_key = env("OPENROUTER_API_KEY")
    if openrouter_key:
        model = env("OPENROUTER_MODEL") or "openai/gpt-4o-mini"
        response = requests.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + openrouter_key,
            },
            json={
                "model": model,
                "max_tokens": max_tokens,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": prompt},
                ],
            },
            timeout=60,
        )
        if not response.ok:
            raise HTTPException(response.status_code, f"OpenRouter request failed with HTTP {response.status_code}")
        try:
            data = response.json()
        except ValueError as exc:
            raise HTTPException(502, "OpenRouter returned invalid JSON") from exc
        choices = data.get("choices")
        message = choices[0].get("message") if isinstance(choices, list) and choices else None
        text = message.get("content") if isinstance(message, dict) else None
        if not isinstance(text, str):
            raise HTTPException(502, "OpenRouter returned an unsupported response")
        return {"content": [{"type": "text", "text": text}]}

    anthropic_key = env("ANTHROPIC_API_KEY")
    if anthropic_key:
        response = requests.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "Content-Type": "application/json",
                "x-api-key": anthropic_key,
                "anthropic-version": "2023-06-01",
            },
            json={
                "model": env("ANTHROPIC_MODEL") or "claude-sonnet-4-6",
                "max_tokens": max_tokens,
                "system": system,
                "messages": [{"role": "user", "content": prompt}],
            },
            timeout=60,
        )
        if not response.ok:
            raise HTTPException(response.status_code, f"Anthropic request failed: {response.text[:300]}")
        return response.json()

    gemini_key = env("GEMINI_API_KEY")
    if gemini_key:
        response = requests.post(
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{env('GEMINI_MODEL') or 'gemini-2.0-flash'}:generateContent",
            params={"key": gemini_key},
            json={"contents": [{"parts": [{"text": f"{system}\n\n{prompt}"}]}]},
            timeout=60,
        )
        if not response.ok:
            raise HTTPException(response.status_code, f"Gemini request failed: {response.text[:300]}")
        text = response.json().get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text", "")
        return {"content": [{"type": "text", "text": text}]}

    raise HTTPException(
        503,
        "ITOS AI is not configured. Add OPENAI_API_KEY, OPENROUTER_API_KEY, ANTHROPIC_API_KEY, or GEMINI_API_KEY to .env.",
    )


@app.get("/api/brokers")
def brokers() -> dict[str, dict[str, Any]]:
    zerodha_configured = bool(env("ZERODHA_API_KEY") and env("ZERODHA_ACCESS_TOKEN"))
    upstox_configured = bool(env("UPSTOX_API_KEY") and env("UPSTOX_ACCESS_TOKEN"))

    def check_connection(configured: bool, url: str, headers: dict[str, str]) -> dict[str, Any]:
        if not configured:
            return {"configured": False, "connected": False, "status": "Login required"}
        try:
            response = requests.get(url, headers=headers, timeout=10)
        except requests.RequestException:
            return {"configured": True, "connected": False, "status": "Unavailable"}
        if response.ok:
            return {"configured": True, "connected": True, "status": "Connected"}
        if response.status_code in {401, 403}:
            return {"configured": True, "connected": False, "status": "Token rejected"}
        return {"configured": True, "connected": False, "status": "API error"}

    zerodha_key = env("ZERODHA_API_KEY")
    zerodha_token = env("ZERODHA_ACCESS_TOKEN")
    upstox_token = env("UPSTOX_ACCESS_TOKEN")
    return {
        "zerodha": check_connection(
            zerodha_configured,
            "https://api.kite.trade/user/profile",
            {"X-Kite-Version": "3", "Authorization": f"token {zerodha_key}:{zerodha_token}"},
        ),
        "groww": {
            "configured": bool(env("GROWW_API_TOKEN")),
            "connected": False,
            "status": "Connection check unavailable",
        },
        "upstox": check_connection(
            upstox_configured,
            "https://api.upstox.com/v2/user/profile",
            {"Accept": "application/json", "Authorization": "Bearer " + upstox_token},
        ),
    }


@app.get("/api/portfolio")
def portfolio() -> dict[str, Any]:
    zerodha_configured = bool(env("ZERODHA_API_KEY") and env("ZERODHA_ACCESS_TOKEN"))
    upstox_configured = bool(env("UPSTOX_API_KEY") and env("UPSTOX_ACCESS_TOKEN"))
    holdings: list[dict[str, Any]] = []
    errors: dict[str, str] = {}
    providers = (
        ("zerodha", fetch_zerodha),
        ("groww", fetch_groww),
        ("upstox", fetch_upstox),
    )
    for name, fetcher in providers:
        try:
            holdings.extend(fetcher())
        except HTTPException as exc:
            errors[name] = str(exc.detail)
        except requests.RequestException as exc:
            errors[name] = f"{name.title()} request failed: {exc}"
        except Exception as exc:
            errors[name] = f"{name.title()} sync failed: {exc}"
    return {
        "holdings": holdings,
        "zerodhaConfigured": zerodha_configured,
        "upstoxConfigured": upstox_configured,
        "errors": errors,
    }


@app.get("/api/quant-portfolio")
def quant_portfolio(account: str | None = None, asset_type: str | None = None) -> dict[str, Any]:
    """Return the separate SQLite portfolio summary without altering Sheet data."""
    try:
        return PortfolioStore().summary(account=account, asset_type=asset_type)
    except PortfolioDataError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/quant-portfolio/open-positions")
def quant_open_positions() -> dict[str, Any]:
    """Expose normalized open positions to downstream risk and swing tools."""
    try:
        store = PortfolioStore()
        positions = store.get_open_positions()
    except PortfolioDataError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"positions": positions, "total_equity": store.get_total_equity()}


def _mfapi_get(path: str, *, params: dict[str, str] | None = None) -> Any:
    try:
        response = request_get_with_retries(
            "https://api.mfapi.in/mf/" + path.lstrip("/"),
            params=params,
            headers={"Accept": "application/json"},
            timeout=15,
        )
    except requests.RequestException as exc:
        raise HTTPException(502, "Mutual-fund NAV provider could not be reached") from exc
    if not 200 <= response.status_code < 300:
        raise HTTPException(502, f"Mutual-fund NAV provider returned HTTP {response.status_code}")
    try:
        payload = response.json()
    except ValueError as exc:
        raise HTTPException(502, "Mutual-fund NAV provider returned invalid JSON") from exc
    if not isinstance(payload, (dict, list)):
        raise HTTPException(502, "Mutual-fund NAV provider returned an unsupported response")
    return payload


@app.get("/api/mf/search")
def search_mutual_fund_schemes(q: str) -> list[dict[str, Any]]:
    """Proxy mutual-fund scheme search to avoid browser-side MFAPI CORS failures."""
    query = q.strip()
    if not query or len(query) > 160:
        raise HTTPException(422, "q must contain between 1 and 160 characters")
    payload = _mfapi_get("search", params={"q": query})
    if not isinstance(payload, list) or any(
        not isinstance(item, dict) for item in payload
    ):
        raise HTTPException(502, "Mutual-fund scheme search returned an invalid response")
    return payload


@app.get("/api/mf/{scheme_code}")
def get_mutual_fund_nav(
    scheme_code: str,
    startDate: str,
    endDate: str,
) -> dict[str, Any]:
    """Proxy a scheme's NAV history to avoid browser-side MFAPI CORS failures."""
    if not re.fullmatch(r"[0-9]{1,12}", scheme_code):
        raise HTTPException(422, "scheme_code must be a numeric MF scheme code")
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", startDate) or not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}", endDate
    ):
        raise HTTPException(422, "startDate and endDate must use YYYY-MM-DD")
    try:
        start = date.fromisoformat(startDate)
        end = date.fromisoformat(endDate)
    except ValueError as exc:
        raise HTTPException(422, "startDate and endDate must use YYYY-MM-DD") from exc
    if start > end:
        raise HTTPException(422, "startDate must not be after endDate")
    payload = _mfapi_get(
        scheme_code,
        params={"startDate": start.isoformat(), "endDate": end.isoformat()},
    )
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise HTTPException(502, "Mutual-fund NAV history returned an invalid response")
    return payload


@app.post("/api/quant-portfolio/live-stock-health")
def quant_portfolio_live_stock_health(body: dict[str, Any]) -> dict[str, Any]:
    """Pair Overview securities with fresh quotes or recent last-traded market data."""
    raw_holdings = body.get("holdings")
    if not isinstance(raw_holdings, list) or len(raw_holdings) > 300:
        raise HTTPException(422, "holdings must be a list containing no more than 300 positions")

    supported_types = {
        "stock": "stock",
        "stocks": "stock",
        "cnc": "stock",
        "equity": "stock",
        "etf": "etf",
        "mutual_fund": "mutual_fund",
        "mutual fund": "mutual_fund",
        "mf": "mutual_fund",
    }
    holdings: list[dict[str, Any]] = []
    for index, raw_holding in enumerate(raw_holdings):
        if not isinstance(raw_holding, dict):
            raise HTTPException(422, f"holdings[{index}] must be an object")
        asset_type = supported_types.get(str(raw_holding.get("asset_type") or "").strip().lower())
        if asset_type is None:
            continue
        symbol = str(raw_holding.get("symbol") or "").strip()
        quantity = _finite_number(raw_holding.get("quantity"))
        average_cost = _finite_number(raw_holding.get("average_cost")) or 0
        invested_amount = _finite_number(raw_holding.get("invested_amount"))
        if not symbol or quantity is None or quantity <= 0 or average_cost < 0:
            raise HTTPException(422, f"holdings[{index}] has invalid symbol, quantity, or average_cost")
        if invested_amount is None or invested_amount <= 0:
            invested_amount = quantity * average_cost
        holdings.append({
            "symbol": symbol.upper() if asset_type != "mutual_fund" else symbol,
            "name": str(raw_holding.get("name") or symbol),
            "asset_type": asset_type,
            "quantity": quantity,
            "average_cost": average_cost,
            "invested_amount": invested_amount,
            "nav_price": _finite_number(raw_holding.get("nav_price")),
            "nav_date": str(raw_holding.get("nav_date") or "").strip(),
        })

    now_utc = datetime.now(timezone.utc)
    now_ist = now_utc.astimezone(ZoneInfo("Asia/Kolkata"))
    stock_holdings = [item for item in holdings if item["asset_type"] in {"stock", "etf"}]
    matched_members: dict[str, dict[str, str]] = {}
    quotes: dict[str, dict[str, Any]] = {}
    upstox_configured = bool(env("UPSTOX_ACCESS_TOKEN"))
    if stock_holdings and upstox_configured:
        members_by_symbol = {
            item["symbol"].strip().upper(): item for item in _nifty500_members()
        }
        matched_members = {
            item["symbol"]: members_by_symbol[item["symbol"]]
            for item in stock_holdings
            if item["symbol"] in members_by_symbol
        }
        instrument_symbols = {
            "NSE_EQ|" + item["isin"]: item["symbol"]
            for item in matched_members.values()
        }
        quotes = _fetch_upstox_quotes(
            list(instrument_symbols),
            instrument_symbols,
        ) if instrument_symbols else {}

    health_positions = []
    for position in holdings:
        quantity = position["quantity"]
        invested_amount = position["invested_amount"]
        is_fund = position["asset_type"] == "mutual_fund"
        market_data_price = None
        market_data_timestamp = None
        market_data_status = "stale_or_unavailable"
        data_source = "Upstox"
        instrument_status = "not_applicable"
        previous_close = None
        day_change_pct = None
        availability_note = ""

        if is_fund:
            data_source = "Dated Portfolio Overview NAV"
            nav_date = None
            try:
                nav_date = date.fromisoformat(position["nav_date"])
            except ValueError:
                pass
            nav_price = position["nav_price"]
            nav_age_days = (now_ist.date() - nav_date).days if nav_date else None
            market_data_timestamp = position["nav_date"] or None
            if nav_price is not None and nav_price > 0 and nav_age_days is not None and 0 <= nav_age_days <= 7:
                market_data_price = nav_price
                market_data_status = "fresh"
            data_age = nav_age_days
        else:
            symbol = position["symbol"]
            member = matched_members.get(symbol)
            instrument_status = "mapped" if member else "outside_supported_upstox_constituent_map"
            quote = quotes.get(symbol)
            quote_time = _quote_timestamp(quote) if quote else None
            quote_age_seconds = (
                (now_utc - quote_time.astimezone(timezone.utc)).total_seconds()
                if quote_time
                else None
            )
            market_data_timestamp = quote_time.isoformat() if quote_time else None
            quote_price = _finite_number(quote.get("last_price")) if quote else None
            market_data_status, quote_age_seconds = _quote_market_data_status(
                quote_time,
                now_utc,
                quote_price,
            )
            if market_data_status in {"fresh", "last_traded"}:
                market_data_price = quote_price
                previous_close = _finite_number((quote.get("ohlc") or {}).get("close"))
                if previous_close is not None and previous_close > 0:
                    day_change_pct = (quote_price - previous_close) / previous_close * 100
            elif not _nse_regular_session_is_open(now_ist) and member:
                try:
                    candles = _fetch_upstox_daily_candles(
                        "NSE_EQ|" + member["isin"],
                        now_ist.date() - timedelta(days=14),
                        now_ist.date(),
                    )
                except HTTPException as error:
                    availability_note = "Last-traded daily data unavailable: " + str(error.detail)
                else:
                    latest_candle = _latest_daily_closes(candles, now_ist.date())
                    if latest_candle:
                        traded_date, market_data_price, previous_close = latest_candle
                        market_data_timestamp = traded_date.isoformat()
                        market_data_status = "last_traded"
                        data_source = "Upstox daily candle"
                        quote_age_seconds = (now_ist.date() - traded_date).days * 24 * 60 * 60
                        if previous_close is not None and previous_close > 0:
                            day_change_pct = (market_data_price - previous_close) / previous_close * 100
            data_age = round(quote_age_seconds / 60, 1) if quote_age_seconds is not None else None

        has_usable_market_data = market_data_status in {"fresh", "last_traded"}
        live_market_value = market_data_price * quantity if has_usable_market_data else None
        health_positions.append({
            "symbol": position["symbol"],
            "name": position["name"],
            "asset_type": position["asset_type"],
            "quantity": quantity,
            "average_cost": position["average_cost"],
            "invested_amount": invested_amount,
            "market_data_price": market_data_price,
            "market_data_timestamp": market_data_timestamp,
            "market_data_age": data_age,
            "market_data_status": market_data_status,
            "data_source": data_source,
            "previous_close": previous_close,
            "day_change_pct": day_change_pct,
            "live_market_value": live_market_value,
            "live_unrealized_pnl": live_market_value - invested_amount if live_market_value is not None else None,
            "instrument_status": instrument_status,
            "availability_note": (
                "Upstox is not connected"
                if position["asset_type"] in {"stock", "etf"} and not upstox_configured
                else "Market closed; using the last traded market data from the timestamp shown."
                if market_data_status == "last_traded"
                else availability_note
                if availability_note
                else "No supported current quote or dated NAV is available"
                if not has_usable_market_data
                else ""
            ),
        })

    return {
        "fetched_at": now_utc.isoformat(),
        "source": "Upstox quotes and Google Sheets mutual-fund NAVs",
        "fresh_quote_window_minutes": 15,
        "fresh_nav_window_days": 7,
        "positions": health_positions,
    }


@app.post("/api/quant-portfolio/stock-health")
def quant_portfolio_stock_health(body: dict[str, Any]) -> dict[str, Any]:
    raw_symbols = body.get("symbols")
    if not isinstance(raw_symbols, list) or len(raw_symbols) > 100:
        raise HTTPException(422, "symbols must be a list containing no more than 100 stock symbols")
    symbols: list[str] = []
    for index, value in enumerate(raw_symbols):
        if not isinstance(value, str):
            raise HTTPException(422, f"symbols[{index}] must be text")
        symbol = value.strip().upper()
        if not symbol or len(symbol) > 32 or not re.fullmatch(r"[A-Z0-9&._-]+", symbol):
            raise HTTPException(422, f"symbols[{index}] is not a valid stock symbol")
        if symbol not in symbols:
            symbols.append(symbol)
    if not symbols:
        return {"source": "Upstox daily candles", "positions": []}
    if not env("UPSTOX_ACCESS_TOKEN"):
        raise HTTPException(503, "Connect Upstox before requesting per-stock technical health")

    members_by_symbol = {
        item["symbol"].strip().upper(): item for item in _nifty500_members()
    }
    matched = {symbol: members_by_symbol[symbol] for symbol in symbols if symbol in members_by_symbol}
    now_utc = datetime.now(timezone.utc)
    now_ist = now_utc.astimezone(ZoneInfo("Asia/Kolkata"))
    today = now_ist.date()
    market_open = _nse_regular_session_is_open(now_ist)
    from_date = today - timedelta(days=370)
    benchmark_candles = None
    benchmark_error = None
    if matched:
        try:
            benchmark_candles = _fetch_upstox_daily_candles(
                "NSE_INDEX|Nifty 50",
                from_date,
                today,
            )
        except HTTPException as error:
            benchmark_error = str(error.detail)

    live_quotes: dict[str, dict[str, Any]] = {}
    quote_error = None
    if market_open and matched:
        instrument_symbols = {
            "NSE_INDEX|Nifty 50": "NIFTY 50",
            **{
                "NSE_EQ|" + member["isin"]: symbol
                for symbol, member in matched.items()
            },
        }
        try:
            live_quotes = _fetch_upstox_quotes(
                list(instrument_symbols),
                instrument_symbols,
            )
        except HTTPException as error:
            quote_error = str(error.detail)

    def current_quote(symbol: str) -> tuple[dict[str, Any] | None, datetime | None]:
        quote_data = live_quotes.get(symbol)
        if not quote_data:
            return None, None
        quote_time = _quote_timestamp(quote_data)
        quote_price = _finite_number(quote_data.get("last_price"))
        quote_status, _ = _quote_market_data_status(quote_time, now_utc, quote_price)
        if quote_status != "fresh" or quote_time is None:
            return None, quote_time
        return quote_data, quote_time

    benchmark_quote, benchmark_quote_time = current_quote("NIFTY 50") if market_open else (None, None)
    results: dict[str, dict[str, Any]] = {
        symbol: {"symbol": symbol, "technical_health": None, "fundamentals": None}
        for symbol in matched
    }
    with ThreadPoolExecutor(max_workers=max(1, min(8, len(matched)))) as executor:
        candle_futures = {
            executor.submit(
                _fetch_upstox_daily_candles,
                "NSE_EQ|" + member["isin"],
                from_date,
                today,
            ): symbol
            for symbol, member in matched.items()
        }
        fundamentals_futures = {
            executor.submit(_fetch_upstox_fundamentals, member["isin"]): symbol
            for symbol, member in matched.items()
        }
        for future in as_completed([*candle_futures, *fundamentals_futures]):
            symbol = candle_futures.get(future) or fundamentals_futures[future]
            if future in fundamentals_futures:
                try:
                    results[symbol]["fundamentals"] = future.result()
                except HTTPException as error:
                    results[symbol]["fundamentals"] = {
                        "source": "Upstox fundamentals",
                        "scoring_status": "not_scored",
                        "sections": {},
                        "unavailable": {"provider": str(error.detail)},
                        "truncated_sections": [],
                    }
                continue
            try:
                stock_quote, stock_quote_time = current_quote(symbol) if market_open else (None, None)
                synchronized_quotes = (
                    stock_quote is not None
                    and benchmark_quote is not None
                    and stock_quote_time is not None
                    and benchmark_quote_time is not None
                    and abs((stock_quote_time - benchmark_quote_time).total_seconds()) <= 15 * 60
                )
                health = _stock_technical_health(
                    future.result(),
                    benchmark_candles,
                    stock_quote if synchronized_quotes else None,
                    benchmark_quote if synchronized_quotes else None,
                    today if synchronized_quotes else None,
                )
                latest_candle_date = date.fromisoformat(str(health["as_of"]))
                candle_age_days = (today - latest_candle_date).days
                if candle_age_days < 0 or candle_age_days > 7:
                    raise ValueError(
                        f"Latest Upstox daily candle is dated {latest_candle_date.isoformat()} and is outside the 7-day window"
                    )
            except HTTPException as error:
                results[symbol]["technical_health"] = {
                    "status": "unavailable",
                    "reason": str(error.detail),
                }
            except ValueError as error:
                results[symbol]["technical_health"] = {
                    "status": "unavailable",
                    "reason": str(error),
                }
            else:
                if benchmark_error:
                    for dimension in health["dimensions"]:
                        if dimension["name"] == "Relative strength":
                            dimension["evidence"] = "Not scored: Nifty 50 candle history request failed: " + benchmark_error
                if market_open and not synchronized_quotes:
                    health["market_state"] = "intraday_unavailable"
                    if quote_error:
                        health["market_state_reason"] = "Intraday Upstox quote request failed: " + quote_error
                    elif stock_quote is None:
                        health["market_state_reason"] = (
                            "A stock quote with a current timestamp and positive price is unavailable."
                        )
                    elif benchmark_quote is None:
                        health["market_state_reason"] = (
                            "A fresh Nifty 50 quote is unavailable; provisional relative strength cannot be calculated."
                        )
                    else:
                        health["market_state_reason"] = (
                            "The stock and Nifty 50 quote timestamps are more than 15 minutes apart."
                        )
                elif not market_open:
                    health["market_state"] = "daily_close"
                results[symbol]["technical_health"] = health

    positions = []
    for symbol in symbols:
        if symbol in matched:
            results[symbol]["symbol"] = symbol
            positions.append(results[symbol])
        else:
            positions.append({
                "symbol": symbol,
                "technical_health": {
                    "status": "unavailable",
                    "reason": "The symbol is not in the supported Nifty 500 instrument map.",
                },
                "fundamentals": {
                    "source": "Upstox fundamentals",
                    "scoring_status": "not_scored",
                    "sections": {},
                    "unavailable": {"instrument": "The symbol has no supported ISIN mapping."},
                    "truncated_sections": [],
                },
            })
    return {
        "source": "Upstox fundamentals, historical daily candles, and synchronized live quotes during NSE hours",
        "market_session_open": market_open,
        "benchmark": "Nifty 50",
        "from_date": from_date.isoformat(),
        "to_date": today.isoformat(),
        "positions": positions,
    }


@app.get("/api/quant-portfolio/tax-lots")
def quant_tax_lots() -> dict[str, Any]:
    """Return FIFO acquisition lots for downstream tax and journal views."""
    return {"lots": PortfolioStore().get_tax_lots()}


@app.post("/api/quant-portfolio/holdings")
def add_quant_holding(body: dict[str, Any]) -> dict[str, Any]:
    """Create or update one manual holding snapshot."""
    required = ("source", "account_name", "symbol", "quantity")
    if any(not isinstance(body.get(key), str) or not body[key].strip() for key in required[:3]):
        raise HTTPException(400, "source, account_name, and symbol are required text values")
    if "quantity" not in body:
        raise HTTPException(400, "quantity is required")
    try:
        store = PortfolioStore()
        store.upsert_holding(
            source=body["source"],
            account_name=body["account_name"],
            symbol=body["symbol"],
            quantity=body["quantity"],
            average_cost=body.get("average_cost", 0),
            current_price=body.get("current_price"),
            price_date=body.get("price_date"),
            name=str(body.get("name") or ""),
            asset_type=str(body.get("asset_type") or "stock"),
            sector=str(body.get("sector") or ""),
            market_cap_cr=body.get("market_cap_cr"),
        )
    except PortfolioDataError as exc:
        raise HTTPException(400, str(exc)) from exc
    return store.summary()


@app.post("/api/quant-portfolio/cash-flows")
def add_quant_cash_flow(body: dict[str, Any]) -> dict[str, Any]:
    """Record an external contribution, withdrawal, or dividend."""
    required_text = ("source", "account_name", "flow_date", "flow_type")
    if any(not isinstance(body.get(key), str) or not body[key].strip() for key in required_text):
        raise HTTPException(400, "source, account_name, flow_date, and flow_type are required text values")
    if "amount" not in body:
        raise HTTPException(400, "amount is required")
    try:
        store = PortfolioStore()
        store.record_cash_flow(
            source=body["source"],
            account_name=body["account_name"],
            flow_date=body["flow_date"],
            flow_type=body["flow_type"],
            amount=body["amount"],
            source_key=str(body.get("source_key") or "") or None,
            description=str(body.get("description") or ""),
        )
    except PortfolioDataError as exc:
        raise HTTPException(400, str(exc)) from exc
    return store.summary()


@app.post("/api/quant-portfolio/transactions")
def add_quant_transaction(body: dict[str, Any]) -> dict[str, Any]:
    """Record one manual buy, sell, dividend, split, or bonus event."""
    required_text = ("source", "account_name", "event_type", "symbol", "event_date")
    if any(not isinstance(body.get(key), str) or not body[key].strip() for key in required_text):
        raise HTTPException(400, "source, account_name, event_type, symbol, and event_date are required text values")
    try:
        store = PortfolioStore()
        store.add_manual_transaction(
            source=body["source"],
            account_name=body["account_name"],
            event_type=body["event_type"],
            symbol=body["symbol"],
            event_date=body["event_date"],
            quantity=body.get("quantity", 0),
            price=body.get("price", 0),
            fees=body.get("fees", 0),
            amount=body.get("amount", 0),
            adjustment_ratio=body.get("adjustment_ratio"),
            description=str(body.get("description") or ""),
            asset_type=str(body.get("asset_type") or "stock"),
            external_id=str(body.get("external_id") or "") or None,
        )
    except PortfolioDataError as exc:
        raise HTTPException(400, str(exc)) from exc
    return store.summary()


@app.post("/api/quant-portfolio/import")
def import_quant_portfolio(body: dict[str, Any]) -> dict[str, Any]:
    """Import one local CSV/XLSX statement into the isolated SQLite ledger."""
    source = body.get("source", "generic")
    filename = body.get("filename")
    account_name = body.get("account_name")
    if not isinstance(source, str) or not isinstance(filename, str):
        raise HTTPException(400, "source and filename must be text")
    if account_name is not None and not isinstance(account_name, str):
        raise HTTPException(400, "account_name must be text")

    content = body.get("content")
    encoded_content = body.get("content_base64")
    if isinstance(content, str):
        file_bytes = content.encode("utf-8")
    elif isinstance(encoded_content, str):
        if len(encoded_content) > 28 * 1024 * 1024:
            raise HTTPException(413, "Portfolio import files must be 20 MB or smaller")
        try:
            file_bytes = base64.b64decode(encoded_content, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise HTTPException(400, "content_base64 must contain valid base64 data") from exc
    else:
        raise HTTPException(400, "Provide text content for CSV or content_base64 for XLSX")
    if len(file_bytes) > 20 * 1024 * 1024:
        raise HTTPException(413, "Portfolio import files must be 20 MB or smaller")

    try:
        batch = parse_statement(source, filename, file_bytes, account_name)
        result = PortfolioStore().import_batch(batch)
    except (PortfolioImportError, PortfolioDataError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"source": batch.source, "account_name": batch.account_name, **result}


@app.post("/api/quant-portfolio/sync-brokers")
def sync_quant_portfolio() -> dict[str, Any]:
    """Refresh SQLite holdings snapshots from the existing broker integrations."""
    broker_data = portfolio()
    store = PortfolioStore()
    synced = 0
    holding_rows = aggregate_broker_holdings(list(broker_data["holdings"]))
    errors = dict(broker_data["errors"])
    try:
        mutual_fund_rows = fetch_zerodha_mf()
    except HTTPException as exc:
        errors["zerodha_mf"] = str(exc.detail)
        mutual_fund_rows = []
    except requests.RequestException as exc:
        errors["zerodha_mf"] = f"Zerodha MF sync failed: {exc}"
        mutual_fund_rows = []
    for item in holding_rows:
        store.upsert_holding(
            source=str(item.get("broker") or "broker"),
            account_name=f"{str(item.get('broker') or 'Broker').title()} account",
            symbol=str(item.get("symbol") or ""),
            name=str(item.get("name") or ""),
            asset_type=str(item.get("assetType") or "stock"),
            quantity=item.get("quantity", 0),
            average_cost=item.get("avgCost", 0),
            current_price=item.get("livePrice"),
            sector=str(item.get("sector") or ""),
        )
        synced += 1
    for item in mutual_fund_rows:
        store.upsert_holding(
            source="Zerodha",
            account_name=f"Zerodha MF {str(item.get('folio') or 'account')}",
            symbol=str(item.get("symbol") or item.get("name") or ""),
            name=str(item.get("name") or ""),
            asset_type="mutual_fund",
            quantity=item.get("quantity", 0),
            average_cost=item.get("avgCost", 0),
            current_price=item.get("livePrice"),
        )
        synced += 1
    zerodha_sync_succeeded = (
        bool(broker_data.get("zerodhaConfigured"))
        and "zerodha" not in errors
    )
    reconciled = 0
    if zerodha_sync_succeeded:
        zerodha_stock_symbols = {
            str(item.get("symbol") or "").strip().upper()
            for item in holding_rows
            if str(item.get("broker") or "").strip().lower() == "zerodha"
            and str(item.get("assetType") or "").strip().lower() == "stock"
            and str(item.get("symbol") or "").strip()
        }
        reconciled = store.zero_missing_snapshot_holdings(
            source="Zerodha",
            account_name="Zerodha account",
            asset_type="stock",
            active_symbols=zerodha_stock_symbols,
        )
        reconciled += store.zero_missing_snapshot_holdings(
            source="Zerodha",
            account_name="Zerodha account",
            asset_type="cnc",
            active_symbols=set(),
        )
    return {
        "synced": synced,
        "reconciled_to_zero": reconciled,
        "errors": errors,
        "summary": store.summary(),
    }


@app.post("/api/screener/evaluate")
def evaluate_screener(body: dict[str, Any]) -> dict[str, Any]:
    """Evaluate the existing StockData snapshot with explicit per-check outcomes."""
    rows = body.get("stockData")
    if not isinstance(rows, list):
        raise HTTPException(400, "stockData must be a list of row objects")
    if len(rows) > 5000:
        raise HTTPException(413, "A screener request can include at most 5000 rows")
    limit = body.get("limit", 25)
    try:
        result = StockScreener().evaluate(rows, limit=limit)
    except ScreenerInputError as exc:
        raise HTTPException(400, str(exc)) from exc
    return result.as_dict()


def _condition_library() -> ConditionLibrary:
    return ConditionLibrary()


def _strategy_library() -> StrategyLibrary:
    return StrategyLibrary()


@app.get("/api/conditions")
def list_conditions() -> dict[str, Any]:
    try:
        return {"conditions": _condition_library().list()}
    except ConditionValidationError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/conditions/{name}")
def get_condition_api(name: str) -> dict[str, Any]:
    try:
        return {"condition": _condition_library().get(name)}
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ConditionValidationError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/conditions/validate")
def validate_condition_api(body: dict[str, Any]) -> dict[str, Any]:
    try:
        definition = validate_condition(body.get("definition"))
    except ConditionValidationError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"valid": True, "definition": definition}


@app.post("/api/conditions")
def save_condition_api(body: dict[str, Any]) -> dict[str, Any]:
    definition = body.get("definition")
    file_format = body.get("format", "yaml")
    if not isinstance(file_format, str):
        raise HTTPException(400, "format must be JSON or YAML text")
    try:
        target = _condition_library().save(definition, file_format)
        return {"saved": True, "path": str(target), "definition": _condition_library().get(target.stem)}
    except (ConditionValidationError, OSError) as exc:
        raise HTTPException(400, str(exc)) from exc


@app.delete("/api/conditions/{name}")
def delete_condition_api(name: str, body: dict[str, Any]) -> dict[str, Any]:
    if body.get("confirm") is not True:
        raise HTTPException(400, "Condition deletion requires confirm=true")
    try:
        deleted = _condition_library().delete(name, confirm=True)
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ConditionValidationError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"deleted": True, "path": str(deleted)}


@app.post("/api/conditions/evaluate")
def evaluate_condition_api(body: dict[str, Any]) -> dict[str, Any]:
    definition = body.get("definition")
    universe = body.get("universe")
    parameters = body.get("parameters", {})
    if not isinstance(universe, dict) or not universe or len(universe) > 500:
        raise HTTPException(400, "universe must contain between 1 and 500 symbol histories")
    _validate_history_payload(universe, max_bars=3000)
    try:
        outcomes = evaluate_many(definition, universe, parameters=parameters)
    except (ConditionEvaluationError, ConditionValidationError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"results": {symbol: outcome.as_dict() for symbol, outcome in outcomes.items()}}


@app.get("/api/strategies")
def list_strategies() -> dict[str, Any]:
    try:
        library = _strategy_library()
        with _STRATEGY_DEFAULT_SEED_LOCK:
            strategies = library.list()
            if not any(item.get("strategy_type") == "options_butterfly" for item in strategies):
                existing_names = {str(item.get("name", "")).casefold() for item in strategies}
                name = "Nifty Butterfly"
                if name.casefold() in existing_names:
                    name = "Nifty Butterfly Options"
                    suffix = 2
                    while name.casefold() in existing_names:
                        name = f"Nifty Butterfly Options {suffix}"
                        suffix += 1
                library.add({
                    "name": name,
                    "version": 1,
                    "strategy_type": "options_butterfly",
                    "options": {
                        "underlying": _NIFTY_50_INSTRUMENT_KEY,
                        "regime": "AUTO",
                        "max_expiry_days": 31,
                        "minimum_open_interest": 5000,
                        "maximum_loss": 100000,
                        "minimum_reward_risk_debit": 2,
                        "minimum_reward_risk_credit": 0.4,
                    },
                })
                strategies = library.list()
        return {"strategies": strategies}
    except StrategyValidationError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/strategies/{name}")
def get_strategy_api(name: str, version: int | None = None) -> dict[str, Any]:
    try:
        return {"strategy": _strategy_library().get(name, version)}
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except StrategyValidationError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/strategies/validate")
def validate_strategy_api(body: dict[str, Any]) -> dict[str, Any]:
    try:
        definition = validate_strategy(
            body.get("definition"),
            condition_library=_condition_library(),
        )
    except (StrategyValidationError, ConditionValidationError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"valid": True, "strategy": definition}


@app.post("/api/strategies/draft")
def draft_strategy_api(body: dict[str, Any]) -> dict[str, Any]:
    prompt = body.get("request")
    name = body.get("strategy_name")
    if not isinstance(prompt, str):
        raise HTTPException(400, "Strategy request must be text.")
    if not isinstance(name, str):
        raise HTTPException(400, "Strategy name must be text.")
    try:
        definition = validate_strategy(
            draft_strategy(prompt, name),
            condition_library=_condition_library(),
        )
    except (StrategyDraftError, StrategyValidationError, ConditionValidationError, ValueError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"valid": True, "strategy": definition, "generated_locally": True}


@app.post("/api/strategies")
def add_strategy_api(body: dict[str, Any]) -> dict[str, Any]:
    try:
        target = _strategy_library().add(body.get("definition"))
    except (StrategyValidationError, ConditionValidationError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"saved": True, "path": str(target)}


@app.post("/api/strategies/version")
def version_strategy_api(body: dict[str, Any]) -> dict[str, Any]:
    name = body.get("name")
    if not isinstance(name, str) or not name.strip():
        raise HTTPException(400, "name is required")
    try:
        target = _strategy_library().create_version(name, body.get("definition"))
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except (StrategyValidationError, ConditionValidationError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"saved": True, "path": str(target)}


@app.post("/api/strategies/clone")
def clone_strategy_api(body: dict[str, Any]) -> dict[str, Any]:
    source = body.get("source")
    new_name = body.get("new_name")
    if not isinstance(source, str) or not isinstance(new_name, str):
        raise HTTPException(400, "source and new_name are required text values")
    try:
        target = _strategy_library().clone(source, new_name)
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except (StrategyValidationError, ConditionValidationError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"saved": True, "path": str(target)}


@app.delete("/api/strategies/{name}")
def delete_strategy_api(name: str, body: dict[str, Any]) -> dict[str, Any]:
    if body.get("confirm") is not True:
        raise HTTPException(400, "Strategy deletion requires confirm=true")
    try:
        deleted = _strategy_library().delete(name, confirm=True)
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except StrategyValidationError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"deleted": True, "versions": len(deleted)}


@app.get("/api/swing/portfolio")
def swing_portfolio_context() -> dict[str, Any]:
    try:
        store = PortfolioStore()
        positions = store.get_open_positions()
        return {
            "equity": store.get_total_equity(),
            "positions": positions,
            "note": "Set explicit stop and risk_amount for each open position before using it in a swing run.",
        }
    except PortfolioDataError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/swing/live-screen")
def run_swing_live_screen_api(body: dict[str, Any]) -> dict[str, Any]:
    strategy_name = body.get("strategy_name")
    strategy_version = body.get("strategy_version")
    if not isinstance(strategy_name, str) or not strategy_name.strip():
        raise HTTPException(400, "strategy_name is required")
    if strategy_version is not None and (
        isinstance(strategy_version, bool) or not isinstance(strategy_version, int) or strategy_version < 1
    ):
        raise HTTPException(400, "strategy_version must be a positive integer")
    try:
        strategy = _strategy_library().get(strategy_name, strategy_version)
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except StrategyValidationError as exc:
        raise HTTPException(409, str(exc)) from exc
    if strategy.get("strategy_type") == "options_butterfly":
        raise HTTPException(400, "Options strategies cannot be used for Nifty 500 stock screening")
    screen_name = str(strategy["universe"]["screen"]).strip().lower().replace("_", "-")
    if screen_name not in {"nifty-500", "nifty500"}:
        raise HTTPException(400, "The live screen currently supports strategies using the Nifty 500 universe")
    payload = _live_strategy_snapshot(
        criteria_only=strategy.get("screen_mode") == "criteria_only",
    )
    try:
        result = generate_daily_signals(
            payload,
            config=load_config(),
            strategy=strategy,
            condition_library=_condition_library(),
            screen_only=True,
            max_results=len(payload["stocks"]),
        )
    except (DailyRunError, SwingConfigError, JournalError, StrategyValidationError, ConditionValidationError) as exc:
        raise HTTPException(400, str(exc)) from exc
    skipped = result.get("skipped")
    if isinstance(skipped, dict):
        for symbol, reason in payload["screen_metadata"]["history_excluded"].items():
            skipped.setdefault(symbol, reason)
    result["screen_metadata"] = payload["screen_metadata"]
    return result


@app.post("/api/swing/daily")
def run_swing_daily_api(body: dict[str, Any]) -> dict[str, Any]:
    payload = body.get("payload")
    if not isinstance(payload, dict):
        raise HTTPException(400, "payload must be an EOD market snapshot object")
    stocks = payload.get("stocks")
    if isinstance(stocks, dict):
        if len(stocks) > 1000:
            raise HTTPException(413, "A daily snapshot can include at most 1000 symbols")
        histories = {
            symbol: stock.get("bars")
            for symbol, stock in stocks.items()
            if isinstance(symbol, str) and isinstance(stock, dict) and isinstance(stock.get("bars"), dict)
        }
        _validate_history_payload(histories, max_bars=3000)
    strategy_name = body.get("strategy_name")
    strategy_version = body.get("strategy_version")
    strategy = None
    if strategy_name is not None:
        if not isinstance(strategy_name, str) or not strategy_name.strip():
            raise HTTPException(400, "strategy_name must be non-empty text")
        try:
            strategy = _strategy_library().get(strategy_name, strategy_version)
        except FileNotFoundError as exc:
            raise HTTPException(404, str(exc)) from exc
        except StrategyValidationError as exc:
            raise HTTPException(409, str(exc)) from exc
        if strategy.get("strategy_type") == "options_butterfly":
            raise HTTPException(400, "Options strategies cannot be used for daily stock analysis")
    try:
        result = generate_daily_signals(
            payload,
            config=load_config(),
            journal=SwingJournal(),
            strategy=strategy,
            condition_library=_condition_library(),
        )
    except (DailyRunError, SwingConfigError, JournalError, StrategyValidationError, ConditionValidationError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return result


@app.post("/api/swing/backtest")
def run_swing_backtest_api(body: dict[str, Any]) -> dict[str, Any]:
    signals = body.get("signals")
    bars_by_symbol = body.get("bars_by_symbol")
    if not isinstance(signals, list) or not isinstance(bars_by_symbol, dict):
        raise HTTPException(400, "signals and bars_by_symbol are required")
    if len(signals) > 5000 or len(bars_by_symbol) > 1000:
        raise HTTPException(413, "Backtest request exceeds the supported signal or symbol limit")
    _validate_history_payload(bars_by_symbol, max_bars=10000)
    config = load_config()
    try:
        return run_signal_batch(
            body,
            config=config,
            journal=SwingJournal(),
        )
    except (ValueError, KeyError, SwingConfigError, JournalError) as exc:
        raise HTTPException(400, str(exc)) from exc


def _validate_history_payload(
    universe: dict[str, Any],
    *,
    max_bars: int,
) -> None:
    for symbol, history in universe.items():
        if not isinstance(symbol, str) or not isinstance(history, dict):
            raise HTTPException(400, "Each market-history item must map a symbol to fields.")
        for field, values in history.items():
            if isinstance(values, list) and len(values) > max_bars:
                raise HTTPException(
                    413,
                    f"{symbol}.{field} exceeds the {max_bars}-bar request limit.",
                )


@app.get("/api/zerodha/mf-holdings")
def zerodha_mf_holdings() -> dict[str, Any]:
    configured = bool(env("ZERODHA_API_KEY") and env("ZERODHA_ACCESS_TOKEN"))
    try:
        return {"configured": configured, "holdings": fetch_zerodha_mf(), "error": ""}
    except HTTPException as exc:
        return {"configured": configured, "holdings": [], "error": str(exc.detail)}
    except requests.RequestException as exc:
        return {"configured": configured, "holdings": [], "error": f"Zerodha MF holdings request failed: {exc}"}


@app.get("/api/upstox/analysis")
def upstox_analysis() -> dict[str, Any]:
    return fetch_upstox_analysis()


@app.get("/api/upstox/options-health")
def upstox_options_health(
    regime: str = "AUTO",
    refresh: bool = False,
    expiry_date: str | None = None,
    max_expiry_days: int = 31,
    maximum_loss: float = 100_000,
    minimum_open_interest: int = 5_000,
    minimum_reward_risk_debit: float = 2.0,
    minimum_reward_risk_credit: float = 0.4,
) -> dict[str, Any]:
    return fetch_upstox_options_health(
        regime,
        refresh=refresh,
        expiry_date=expiry_date,
        max_expiry_days=max_expiry_days,
        maximum_loss=maximum_loss,
        minimum_open_interest=minimum_open_interest,
        minimum_reward_risk_debit=minimum_reward_risk_debit,
        minimum_reward_risk_credit=minimum_reward_risk_credit,
    )


@app.get("/api/upstox/options-expiries")
def upstox_options_expiries(max_expiry_days: int = 31) -> dict[str, Any]:
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
    expiries = get_upstox_options_expiries(max_expiry_days, today=today)
    return {
        "as_of": today.isoformat(),
        "through": (today + timedelta(days=max_expiry_days)).isoformat(),
        "expiries": expiries,
    }


def validate_upstox_instrument_keys(value: Any) -> list[str]:
    if not isinstance(value, list) or not 1 <= len(value) <= 50:
        raise HTTPException(400, "instrument_keys must be a list containing between 1 and 50 keys")

    keys: list[str] = []
    for item in value:
        if not isinstance(item, str):
            raise HTTPException(400, "Each Upstox instrument key must be text")
        key = item.strip()
        if not key or len(key) > 128 or any(ord(character) < 32 for character in key):
            raise HTTPException(400, "Each Upstox instrument key must contain 1 to 128 printable characters")
        if key not in keys:
            keys.append(key)
    return keys


@app.post("/api/upstox/analysis")
def upstox_analysis_with_inputs(body: dict[str, Any]) -> dict[str, Any]:
    instrument_keys = validate_upstox_instrument_keys(body.get("instrument_keys"))
    return fetch_upstox_analysis(instrument_keys)


@app.get("/api/itos/settings")
def itos_settings() -> dict[str, Any]:
    openai_key = env("OPENAI_API_KEY")
    openrouter_key = env("OPENROUTER_API_KEY")
    anthropic_key = env("ANTHROPIC_API_KEY")
    gemini_key = env("GEMINI_API_KEY")
    if openai_key:
        ai_provider = "OpenAI"
        ai_model = env("OPENAI_MODEL") or "gpt-4o-mini"
    elif openrouter_key:
        ai_provider = "OpenRouter"
        ai_model = env("OPENROUTER_MODEL") or "openai/gpt-4o-mini"
    elif anthropic_key:
        ai_provider = "Anthropic"
        ai_model = env("ANTHROPIC_MODEL") or "claude-sonnet-4-6"
    elif gemini_key:
        ai_provider = "Gemini"
        ai_model = env("GEMINI_MODEL") or "gemini-2.0-flash"
    else:
        ai_provider = "Not configured"
        ai_model = ""

    instrument_keys = [item.strip() for item in env("UPSTOX_INSTRUMENT_KEYS").split(",") if item.strip()]
    upstox_configured = bool(env("UPSTOX_ACCESS_TOKEN"))
    return {
        "services": [
            {
                "feature": "Market quotes and regime analysis",
                "provider": "Upstox",
                "api": "GET http://127.0.0.1:8787/api/upstox/analysis → GET https://api.upstox.com/v2/market-quote/ohlc",
                "inputs": "Configured Upstox instrument keys; may be overridden in ITOS",
                "configured": upstox_configured,
            },
            {
                "feature": "Holdings and portfolio views",
                "provider": "Ledger bridge, Zerodha, and Google Sheets",
                "api": "GET /api/portfolio; GET /api/quant-portfolio; GET /api/zerodha/mf-holdings; Kite GET /portfolio/holdings and /mf/holdings; Google Sheets https://sheets.googleapis.com/v4/spreadsheets/{id}",
                "inputs": "Broker holdings and Sheet-backed Portfolio, MFPortfolio, and ETFPortfolio tabs",
                "configured": True,
            },
            {
                "feature": "Mutual-fund NAV valuation",
                "provider": "MFAPI.in",
                "api": "GET https://api.mfapi.in/mf/search?q={fund name}; GET https://api.mfapi.in/mf/{scheme code}",
                "inputs": "Fund name or scheme code from the MF portfolio",
                "configured": True,
            },
            {
                "feature": "Stock screener",
                "provider": "Ledger screener with Google Sheets StockData",
                "api": "POST http://127.0.0.1:8787/api/screener/evaluate; local StockData fallback if unavailable",
                "inputs": "Current StockData sheet snapshot",
                "configured": True,
            },
            {
                "feature": "Strategy drafts and saved strategies",
                "provider": "Local deterministic generator and Ledger bridge",
                "api": "POST /api/strategies/draft; GET /api/strategies and /api/strategies/{name}; POST /api/strategies, /validate, /version",
                "inputs": "Strategy description or saved strategy definition; drafting does not call an AI provider",
                "configured": True,
            },
            {
                "feature": "Live strategy screening",
                "provider": "Ledger bridge and Upstox",
                "api": "POST /api/swing/live-screen → GET https://api.upstox.com/v2/historical-candle/{instrument_key}/day/{to_date}/{from_date}; Nifty Indices/NSE constituent CSV",
                "inputs": "Saved strategy, Nifty 500 constituents, and market history",
                "configured": upstox_configured,
            },
            {
                "feature": "Per-stock technical health radars",
                "provider": "Upstox",
                "api": "POST /api/quant-portfolio/stock-health → Upstox GET /v2/fundamentals/{ISIN}/profile, /key-ratios, /income-statement, /balance-sheet, /cash-flow, /corporate-actions; /v2/historical-candle/{instrument_key}/day/{to_date}/{from_date}",
                "inputs": "Portfolio stock symbols mapped to ISINs, up to 370 calendar days of daily candles (latest candle within 7 days), and Nifty 50 candles; fundamentals and dividends are shown as evidence, not scored",
                "configured": upstox_configured,
            },
            {
                "feature": "Daily analysis and backtesting",
                "provider": "Ledger research engine (local bridge)",
                "api": "POST /api/swing/daily; POST /api/swing/backtest",
                "inputs": "Supplied end-of-day snapshot or explicit signal batch",
                "configured": True,
            },
            {
                "feature": "Conditions",
                "provider": "Ledger condition engine (local bridge)",
                "api": "GET/POST /api/conditions; GET /api/conditions/{name}; POST /api/conditions/validate and /api/conditions/evaluate",
                "inputs": "Condition definition and supplied series data",
                "configured": True,
            },
            {
                "feature": "AI Bot and AI-assisted analysis",
                "provider": ai_provider,
                "api": (
                    "POST /api/ai → POST https://api.openai.com/v1/chat/completions"
                    if openai_key
                    else "POST /api/ai → POST https://openrouter.ai/api/v1/chat/completions"
                    if openrouter_key
                    else "POST /api/ai → POST https://api.anthropic.com/v1/messages"
                    if anthropic_key
                    else "POST /api/ai → POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
                ),
                "inputs": "The requested symbol and available ITOS research data",
                "configured": bool(openai_key or openrouter_key or anthropic_key or gemini_key),
                "model": ai_model,
            },
            {
                "feature": "Broker sign-in",
                "provider": "Zerodha Kite Connect and Upstox",
                "api": "GET /api/zerodha/login → Kite Connect; GET /api/upstox/login → https://api.upstox.com/v2/login/authorization/dialog",
                "inputs": "OAuth app configuration stored in the local .env file",
                "configured": bool(env("ZERODHA_API_KEY") or env("UPSTOX_API_KEY")),
            },
        ],
        "upstoxInstrumentKeys": instrument_keys,
    }


@app.get("/api/upstox/login")
def upstox_login() -> RedirectResponse:
    api_key = env("UPSTOX_API_KEY")
    redirect_uri = env("UPSTOX_REDIRECT_URI")
    if not api_key or not redirect_uri:
        raise HTTPException(503, "UPSTOX_API_KEY and UPSTOX_REDIRECT_URI are not configured")
    query = urlencode({
        "client_id": api_key,
        "redirect_uri": redirect_uri,
        "response_type": "code",
    })
    return RedirectResponse(f"https://api.upstox.com/v2/login/authorization/dialog?{query}")


@app.get("/api/upstox/callback")
def upstox_callback(code: str) -> RedirectResponse:
    api_key = env("UPSTOX_API_KEY")
    api_secret = env("UPSTOX_API_SECRET")
    redirect_uri = env("UPSTOX_REDIRECT_URI")
    if not api_key or not api_secret or not redirect_uri:
        raise HTTPException(503, "Upstox OAuth settings are not configured")
    response = requests.post(
        "https://api.upstox.com/v2/login/authorization/token",
        headers={"Accept": "application/json", "Content-Type": "application/x-www-form-urlencoded"},
        data={
            "code": code,
            "client_id": api_key,
            "client_secret": api_secret,
            "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
        },
        timeout=20,
    )
    if not response.ok:
        raise HTTPException(response.status_code, f"Upstox login failed: {response.text[:300]}")
    token = response.json().get("access_token", "")
    if not token:
        raise HTTPException(502, "Upstox did not return an access token")
    set_key(str(ENV_FILE), "UPSTOX_ACCESS_TOKEN", token)
    os.environ["UPSTOX_ACCESS_TOKEN"] = token
    return RedirectResponse("http://localhost:8000/?upstox=connected", status_code=303)


@app.get("/api/zerodha/login")
def zerodha_login() -> RedirectResponse:
    api_key = env("ZERODHA_API_KEY")
    if not api_key:
        raise HTTPException(503, "ZERODHA_API_KEY is not configured")
    query = urlencode({"v": "3", "api_key": api_key})
    return RedirectResponse(f"https://kite.zerodha.com/connect/login?{query}")


@app.get("/api/zerodha/callback")
def zerodha_callback(
    request_token: str | None = None,
    status: str | None = None,
    error: str | None = None,
) -> RedirectResponse:
    if status == "error" or error:
        return RedirectResponse("http://127.0.0.1:8000/?zerodha=failed", status_code=303)
    if not request_token:
        raise HTTPException(400, "Zerodha callback did not include a request token")
    api_key = env("ZERODHA_API_KEY")
    api_secret = env("ZERODHA_API_SECRET")
    if not api_key or not api_secret:
        raise HTTPException(503, "Zerodha API credentials are not configured")
    checksum = hashlib.sha256(f"{api_key}{request_token}{api_secret}".encode()).hexdigest()
    response = requests.post(
        "https://api.kite.trade/session/token",
        data={"api_key": api_key, "request_token": request_token, "checksum": checksum},
        timeout=20,
    )
    if not response.ok:
        raise HTTPException(response.status_code, f"Zerodha login failed: {response.text[:300]}")
    token = response.json().get("data", {}).get("access_token", "")
    if not token:
        raise HTTPException(502, "Zerodha did not return an access token")
    set_key(str(ENV_FILE), "ZERODHA_ACCESS_TOKEN", token)
    os.environ["ZERODHA_ACCESS_TOKEN"] = token
    return RedirectResponse("http://127.0.0.1:8000/?zerodha=connected", status_code=303)
