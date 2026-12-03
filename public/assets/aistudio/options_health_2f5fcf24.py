"""Pure calculations for the Nifty options market health review."""

from __future__ import annotations

import math
from typing import Any


def _clamp(value: float, lower: float, upper: float) -> float:
    return max(lower, min(upper, value))


def _round(value: float, digits: int = 0) -> float:
    return round(value, digits)


def _sum(values: list[dict[str, Any]], field: str) -> float:
    return sum(float(item.get(field) or 0) for item in values)


def _ema(values: list[float], period: int) -> list[float]:
    if not values:
        return []
    multiplier = 2 / (period + 1)
    result = [values[0]]
    for value in values[1:]:
        result.append(value * multiplier + result[-1] * (1 - multiplier))
    return result


def _rsi(values: list[float], period: int = 14) -> float:
    gains = 0.0
    losses = 0.0
    for previous, current in zip(values[: period + 1], values[1 : period + 1]):
        change = current - previous
        gains += max(change, 0)
        losses += max(-change, 0)
    average_gain = gains / period
    average_loss = losses / period
    for previous, current in zip(values[period:-1], values[period + 1 :]):
        change = current - previous
        average_gain = (average_gain * (period - 1) + max(change, 0)) / period
        average_loss = (average_loss * (period - 1) + max(-change, 0)) / period
    if average_loss == 0:
        return 100.0
    return 100 - 100 / (1 + average_gain / average_loss)


def technical_indicators(candles: list[list[Any]]) -> dict[str, Any]:
    """Calculate daily Nifty trend and momentum from oldest-to-newest candles."""
    valid = [
        candle
        for candle in candles
        if isinstance(candle, list)
        and len(candle) >= 5
        and isinstance(candle[2], (int, float))
        and isinstance(candle[3], (int, float))
        and isinstance(candle[4], (int, float))
        and candle[4] > 0
    ]
    if len(valid) < 200:
        raise ValueError("At least 200 valid daily Nifty candles are required for the market health review.")

    closes = [float(candle[4]) for candle in valid]
    last = closes[-1]
    sma = lambda period: sum(closes[-period:]) / period if len(closes) >= period else None
    ema_26 = _ema(closes, 26)
    macd = [fast - slow for fast, slow in zip(_ema(closes, 12), ema_26)]
    signal = _ema(macd, 9)
    weekly_closes = [closes[-1 - offset * 5] for offset in range(min(10, (len(closes) - 1) // 5 + 1))]
    highs_20 = [float(candle[2]) for candle in valid[-20:]]
    lows_20 = [float(candle[3]) for candle in valid[-20:]]
    highs_52 = [float(candle[2]) for candle in valid[-250:]]
    lows_52 = [float(candle[3]) for candle in valid[-250:]]

    def price_return(period: int) -> float:
        return _round((last / closes[-1 - period] - 1) * 100, 2)

    return {
        "last": last,
        "dma20": _round(sma(20)),
        "dma50": _round(sma(50)),
        "dma200": _round(sma(200)),
        "rsi": _round(_rsi(closes), 1),
        "macd": _round(macd[-1], 1),
        "macd_signal": _round(signal[-1], 1),
        "macd_hist": _round(macd[-1] - signal[-1], 1),
        "high20": max(highs_20),
        "low20": min(lows_20),
        "high52": max(highs_52),
        "low52": min(lows_52),
        "ret1": price_return(1),
        "ret5": price_return(5),
        "ret20": price_return(20),
        "weekly_trend": "up" if last > sum(weekly_closes) / len(weekly_closes) else "down",
    }


def volatility_summary(candles: list[list[Any]]) -> dict[str, float] | None:
    closes = [
        float(candle[4])
        for candle in candles
        if isinstance(candle, list)
        and len(candle) >= 5
        and isinstance(candle[4], (int, float))
        and candle[4] > 0
    ]
    if len(closes) < 6:
        return None
    last = closes[-1]
    return {
        "level": _round(last, 2),
        "chg5": _round((last / closes[-6] - 1) * 100, 1),
        "percentile": round(sum(value <= last for value in closes) / len(closes) * 100),
    }


def max_pain(rows: list[dict[str, Any]]) -> float | None:
    if not rows:
        return None
    best_strike: float | None = None
    best_pain = math.inf
    for candidate in rows:
        strike = float(candidate["strike"])
        pain = sum(
            float(row.get("ce_oi") or 0) * max(strike - float(row["strike"]), 0)
            + float(row.get("pe_oi") or 0) * max(float(row["strike"]) - strike, 0)
            for row in rows
        )
        if pain < best_pain:
            best_strike = strike
            best_pain = pain
    return best_strike


def atm_iv(rows: list[dict[str, Any]], spot: float) -> float | None:
    if not rows:
        return None
    atm = min(rows, key=lambda row: abs(float(row["strike"]) - spot))
    values = [
        float(atm.get(field) or 0)
        for field in ("ce_iv", "pe_iv")
        if float(atm.get(field) or 0) > 0
    ]
    if not values:
        return None
    value = sum(values) / len(values)
    return value / 100 if value > 1 else value


def oi_profile(rows: list[dict[str, Any]], spot: float) -> dict[str, Any]:
    calls = _sum(rows, "ce_oi")
    puts = _sum(rows, "pe_oi")
    atm = min(rows, key=lambda row: abs(float(row["strike"]) - spot))
    call_walls = sorted(
        (row for row in rows if float(row["strike"]) > spot and float(row.get("ce_oi") or 0) > 0),
        key=lambda row: float(row.get("ce_oi") or 0),
        reverse=True,
    )[:3]
    put_walls = sorted(
        (row for row in rows if float(row["strike"]) < spot and float(row.get("pe_oi") or 0) > 0),
        key=lambda row: float(row.get("pe_oi") or 0),
        reverse=True,
    )[:3]

    def wall(row: dict[str, Any], field: str) -> dict[str, float]:
        return {"strike": float(row["strike"]), "oi": float(row.get(field) or 0)}

    return {
        "call_walls": [wall(row, "ce_oi") for row in call_walls],
        "put_walls": [wall(row, "pe_oi") for row in put_walls],
        "call_oi_change": sum(
            float(row.get("ce_oi") or 0) - float(row.get("ce_poi") or 0) for row in rows
        ),
        "put_oi_change": sum(
            float(row.get("pe_oi") or 0) - float(row.get("pe_poi") or 0) for row in rows
        ),
        "atm_straddle": _round(float(atm.get("ce_ltp") or 0) + float(atm.get("pe_ltp") or 0), 1),
        "max_pain": max_pain(rows),
        "pcr": puts / calls if calls > 0 else None,
        "support": float(put_walls[0]["strike"]) if put_walls else None,
        "resistance": float(call_walls[0]["strike"]) if call_walls else None,
    }


def _normal_cdf(value: float) -> float:
    return (1 + math.erf(value / math.sqrt(2))) / 2


def expiry_levels(
    spot: float,
    iv: float,
    dte: int,
    support: float,
    resistance: float,
) -> dict[str, Any]:
    sigma = iv * math.sqrt(dte / 365)
    if sigma <= 0 or spot <= 0 or support <= 0 or resistance <= 0:
        raise ValueError("Positive spot, volatility, support, and resistance are required.")

    def cdf(level: float) -> float:
        z_score = (math.log(level / spot) - 0.5 * sigma * sigma) / sigma
        return _normal_cdf(z_score)

    return {
        "expected_move": round(spot * sigma),
        "range_1sd": [round(spot * (1 - sigma)), round(spot * (1 + sigma))],
        "support": support,
        "resistance": resistance,
        "prob_below_support": _round(cdf(support), 3),
        "prob_in_range": _round(cdf(resistance) - cdf(support), 3),
        "prob_above_resistance": _round(1 - cdf(resistance), 3),
    }


def regime_from_score(score: float) -> str:
    return "BULL" if score > 30 else "BEAR" if score < -30 else "NEUTRAL"


def regime_health(
    technicals: dict[str, Any],
    volatility: dict[str, float] | None,
    oi: dict[str, Any],
    heavyweights: list[dict[str, Any]],
) -> dict[str, Any]:
    factors: list[dict[str, Any]] = []
    trend_score = sum(
        10 if technicals["last"] > technicals[field] else -10
        for field in ("dma20", "dma50", "dma200")
        if technicals.get(field) is not None
    )
    factors.append({
        "name": "Trend",
        "score": trend_score,
        "max": 30,
        "note": "Price vs 20/50/200 DMA; weekly trend " + str(technicals["weekly_trend"]),
    })
    momentum = _clamp((float(technicals["rsi"]) - 50) * 0.4, -10, 10)
    momentum += 10 if float(technicals["macd_hist"]) > 0 else -10
    factors.append({
        "name": "Momentum",
        "score": _round(momentum),
        "max": 20,
        "note": f"RSI {technicals['rsi']}, MACD histogram {technicals['macd_hist']}",
    })
    if volatility is None:
        factors.append({"name": "Volatility", "score": None, "max": 0, "note": "India VIX data unavailable"})
    else:
        factors.append({
            "name": "Volatility",
            "score": _round(_clamp(-volatility["chg5"] * 0.5, -10, 10)),
            "max": 10,
            "note": f"India VIX {volatility['level']} ({volatility['chg5']:+.1f}% in 5d, {volatility['percentile']}th percentile)",
        })

    pcr = oi.get("pcr")
    if pcr is None:
        factors.append({"name": "Options sentiment", "score": None, "max": 0, "note": "Put/call ratio unavailable"})
    else:
        call_change = float(oi["call_oi_change"])
        put_change = float(oi["put_oi_change"])
        bias = (put_change - call_change) / (abs(put_change) + abs(call_change) + 1)
        score = _clamp((float(pcr) - 1) * 40, -8, 8) + _clamp(bias * 7, -7, 7)
        note = (
            f"PCR {_round(float(pcr), 2)}; more put OI added than call OI added"
            if put_change > call_change
            else f"PCR {_round(float(pcr), 2)}; more call OI added than put OI added"
        )
        factors.append({"name": "Options sentiment", "score": _round(score), "max": 15, "note": note})

    valid_heavyweights = [
        row for row in heavyweights if isinstance(row.get("chg_pct"), (int, float))
    ]
    if not valid_heavyweights:
        factors.append({"name": "Heavyweights", "score": None, "max": 0, "note": "Heavyweight quotes unavailable"})
    else:
        advances = sum(float(row["chg_pct"]) > 0 for row in valid_heavyweights)
        declines = sum(float(row["chg_pct"]) < 0 for row in valid_heavyweights)
        factors.append({
            "name": "Heavyweights",
            "score": _round((advances - declines) / len(valid_heavyweights) * 15),
            "max": 15,
            "note": f"{advances} advancing, {declines} declining of {len(valid_heavyweights)}",
        })

    scored = [factor for factor in factors if factor["max"] > 0]
    total = sum(float(factor["score"] or 0) for factor in scored)
    maximum = sum(float(factor["max"]) for factor in scored)
    score = round(total / maximum * 100) if maximum else None
    active = [factor for factor in scored if factor["score"]]
    agreeing = sum(float(factor["score"]) * total > 0 for factor in active)
    return {
        "score": score,
        "label": regime_from_score(score) if score is not None else "UNAVAILABLE",
        "confidence": round(agreeing / len(active) * 100) if active else 0,
        "coverage": round(maximum / 90 * 100),
        "coverage_points": round(maximum),
        "factors": factors,
    }


def _legs(structure: str, body: float, width: float) -> list[tuple[str, float, int]]:
    if structure == "call_fly":
        return [("ce", body - width, 1), ("ce", body, -2), ("ce", body + width, 1)]
    if structure == "put_fly":
        return [("pe", body + width, 1), ("pe", body, -2), ("pe", body - width, 1)]
    return [("ce", body, -1), ("pe", body, -1), ("ce", body + width, 1), ("pe", body - width, 1)]


def _evaluate(legs: list[tuple[str, float, int]], by_strike: dict[float, dict[str, Any]], spot: float) -> dict[str, Any]:
    net = sum(quantity * float(by_strike[strike][option + "_ltp"]) for option, strike, quantity in legs)
    points = sorted(set([0.0, spot * 3] + [strike for _, strike, _ in legs]))
    values = [_payoff_at_expiry(legs, by_strike, point, net=net) for point in points]
    breakevens: set[float] = set()
    for index in range(len(points) - 1):
        x0, x1 = points[index], points[index + 1]
        y0, y1 = values[index], values[index + 1]
        if y0 == 0:
            breakevens.add(round(x0, 2))
        elif y0 * y1 < 0:
            breakevens.add(round(x0 - y0 * (x1 - x0) / (y1 - y0), 2))
    return {
        "net": net,
        "max_profit": max(values),
        "max_loss": -min(values),
        "breakevens": sorted(breakevens),
    }


def _payoff_at_expiry(
    legs: list[tuple[str, float, int]],
    by_strike: dict[float, dict[str, Any]],
    price: float,
    *,
    net: float | None = None,
) -> float:
    entry_cost = net
    if entry_cost is None:
        entry_cost = sum(
            quantity * float(by_strike[strike][option + "_ltp"])
            for option, strike, quantity in legs
        )
    intrinsic = sum(
        quantity * (max(price - strike, 0) if option == "ce" else max(strike - price, 0))
        for option, strike, quantity in legs
    )
    return intrinsic - entry_cost


def _probability_between(lower: float, upper: float, spot: float, iv: float, dte: int) -> float:
    sigma = iv * math.sqrt(dte / 365)

    def cdf(level: float) -> float:
        z_score = (math.log(level / spot) - 0.5 * sigma * sigma) / sigma
        return _normal_cdf(z_score)

    return cdf(upper) - cdf(lower)


def screen_butterflies(
    rows: list[dict[str, Any]],
    spot: float,
    regime: str,
    dte: int,
    iv: float,
    support: float | None,
    resistance: float | None,
    max_pain_strike: float | None,
    lot_size: int,
    *,
    capital_limit: float = 100_000,
    min_open_interest: int = 5_000,
    minimum_reward_risk_debit: float = 2.0,
    minimum_reward_risk_credit: float = 0.4,
    top_n: int = 5,
) -> list[dict[str, Any]]:
    if len(rows) < 2 or iv <= 0 or spot <= 0 or dte <= 0 or lot_size <= 0:
        return []
    ordered = sorted(rows, key=lambda row: float(row["strike"]))
    strikes = [float(row["strike"]) for row in ordered]
    steps = [right - left for left, right in zip(strikes, strikes[1:]) if right > left]
    if not steps:
        return []
    step = min(steps)
    by_strike = {float(row["strike"]): row for row in ordered}
    expected_move = spot * iv * math.sqrt(dte / 365)
    if expected_move <= 0:
        return []
    anchor_support = support or strikes[0]
    anchor_resistance = resistance or strikes[-1]
    anchor_max_pain = max_pain_strike or spot
    atm = min(strikes, key=lambda strike: abs(strike - spot))

    if regime == "BULL":
        plan = [("call_fly", [anchor_resistance])]
    elif regime == "BEAR":
        plan = [("put_fly", [anchor_support])]
    else:
        plan = [("iron_fly", [anchor_max_pain, atm]), ("call_fly", [atm])]
    widths = sorted({
        max(step, round(multiplier * expected_move / step) * step)
        for multiplier in (0.5, 0.75, 1.0, 1.5)
    })
    curve_low = max(strikes[0], spot - 2 * expected_move)
    curve_high = min(strikes[-1], spot + 2 * expected_move)
    if curve_high <= curve_low:
        curve_low, curve_high = strikes[0], strikes[-1]
    curve_prices = [
        curve_low + (curve_high - curve_low) * index / 60
        for index in range(61)
    ]
    candidates: list[dict[str, Any]] = []
    seen: set[tuple[str, float, float]] = set()
    for structure, anchors in plan:
        for anchor in anchors:
            base = round(anchor / step) * step
            for offset in range(-2, 3):
                body = base + offset * step
                if regime == "BULL" and body <= spot:
                    continue
                if regime == "BEAR" and body >= spot:
                    continue
                for width in widths:
                    key = (structure, body, width)
                    if key in seen:
                        continue
                    legs = _legs(structure, body, width)
                    if any(strike not in by_strike for _, strike, _ in legs):
                        continue
                    if any(
                        float(by_strike[strike].get(option + "_ltp") or 0) <= 0
                        or float(by_strike[strike].get(option + "_oi") or 0) < min_open_interest
                        for option, strike, _ in legs
                    ):
                        continue
                    result = _evaluate(legs, by_strike, spot)
                    breakevens = result["breakevens"]
                    if result["max_profit"] <= 0 or result["max_loss"] <= 0 or len(breakevens) != 2:
                        continue
                    if result["max_loss"] * lot_size > capital_limit:
                        continue
                    reward_risk = result["max_profit"] / result["max_loss"]
                    credit = result["net"] < 0
                    if reward_risk < (
                        minimum_reward_risk_credit if credit else minimum_reward_risk_debit
                    ):
                        continue
                    lower, upper = breakevens
                    if structure == "iron_fly" and (lower < anchor_support or upper > anchor_resistance):
                        continue
                    probability = _probability_between(lower, upper, spot, iv, dte)
                    target = (
                        anchor_resistance if regime == "BULL"
                        else anchor_support if regime == "BEAR"
                        else anchor_max_pain
                    )
                    alignment = max(0, 1 - abs(body - target) / expected_move)
                    reward_risk_score = min(reward_risk / (1.0 if credit else 5.0), 1.0)
                    score = 0.35 * reward_risk_score + 0.35 * probability + 0.30 * alignment
                    seen.add(key)
                    candidates.append({
                        "structure": structure,
                        "body": body,
                        "width": width,
                        "legs": " | ".join(
                            ("B" if quantity > 0 else "S")
                            + str(abs(quantity))
                            + f" {strike:g}{option.upper()}"
                            for option, strike, quantity in legs
                        ),
                        "net_per_lot": round(result["net"] * lot_size),
                        "max_profit": round(result["max_profit"] * lot_size),
                        "max_loss": round(result["max_loss"] * lot_size),
                        "rr": _round(reward_risk, 2),
                        "breakevens": f"{round(lower)} - {round(upper)}",
                        "pop": _round(probability, 3),
                        "score": _round(score, 3),
                        "exit_rule": "Model only: exit at 50% of max profit or 1 day before expiry",
                        "payoff_curve": [
                            {
                                "price": _round(price, 2),
                                "profit": _round(
                                    _payoff_at_expiry(legs, by_strike, price, net=result["net"]) * lot_size,
                                ),
                            }
                            for price in curve_prices
                        ],
                    })
    candidates.sort(key=lambda candidate: candidate["score"], reverse=True)
    return candidates[:top_n]


def build_options_health_review(
    snapshot: dict[str, Any],
    *,
    regime_override: str = "AUTO",
    maximum_loss: float = 100_000,
    minimum_open_interest: int = 5_000,
    minimum_reward_risk_debit: float = 2.0,
    minimum_reward_risk_credit: float = 0.4,
) -> dict[str, Any]:
    rows = snapshot["rows"]
    spot = float(snapshot["spot"])
    expiry = str(snapshot["expiry"])
    dte = int(snapshot["dte"])
    lot_size = int(snapshot["lot_size"])
    oi = oi_profile(rows, spot)
    volatility = snapshot.get("volatility")
    technicals = snapshot["technicals"]
    heavyweights = snapshot.get("heavyweights") or []
    health = regime_health(technicals, volatility, oi, heavyweights)
    selected_regime = health["label"] if regime_override == "AUTO" else regime_override
    iv = atm_iv(rows, spot)
    missing = list(snapshot.get("unavailable") or [])
    levels = None
    candidates: list[dict[str, Any]] = []
    if iv is None:
        missing.append("Usable at-the-money implied volatility is unavailable; expiry odds and candidate spreads are not scored.")
    elif oi["support"] is None or oi["resistance"] is None:
        missing.append("Open-interest support or resistance is unavailable; expiry odds and candidate spreads are not scored.")
    else:
        levels = expiry_levels(spot, iv, dte, oi["support"], oi["resistance"])
        if health["label"] != "UNAVAILABLE":
            candidates = screen_butterflies(
                rows,
                spot,
                selected_regime,
                dte,
                iv,
                oi["support"],
                oi["resistance"],
                oi["max_pain"],
                lot_size,
                capital_limit=maximum_loss,
                min_open_interest=minimum_open_interest,
                minimum_reward_risk_debit=minimum_reward_risk_debit,
                minimum_reward_risk_credit=minimum_reward_risk_credit,
            )
    return {
        "meta": {
            "underlying": "Nifty 50",
            "spot": spot,
            "expiry": expiry,
            "dte": dte,
            "pcr": _round(float(oi["pcr"]), 2) if oi["pcr"] is not None else None,
            "lot_size": lot_size,
            "updated": snapshot["updated"],
            "source": "Upstox",
        },
        "health": health,
        "technicals": technicals,
        "volatility": volatility,
        "oi": oi,
        "chart": {
            "spot": spot,
            "strikes": [
                {
                    "strike": float(row["strike"]),
                    "call_oi": float(row.get("ce_oi") or 0),
                    "put_oi": float(row.get("pe_oi") or 0),
                }
                for row in sorted(rows, key=lambda row: float(row["strike"]))
            ],
        },
        "levels": levels,
        "selected_regime": selected_regime,
        "results": candidates,
        "unavailable": missing,
        "filters": {
            "minimum_open_interest": minimum_open_interest,
            "maximum_loss": maximum_loss,
            "minimum_reward_risk_debit": minimum_reward_risk_debit,
            "minimum_reward_risk_credit": minimum_reward_risk_credit,
        },
        "disclaimer": "Market research only, not financial advice. Spread estimates exclude brokerage, taxes, slippage, and margin requirements.",
    }
