// Pure TypeScript quantitative & condition-evaluation math for market analysis backend routes.
// Ported from options_health_2f5fcf24.py, run_daily_96b59efb.py, and run_backtest_ae743aba.py.

export interface OptionChainRow {
  strike: number;
  ce_oi: number;
  pe_oi: number;
  ce_poi: number;
  pe_poi: number;
  ce_ltp: number;
  pe_ltp: number;
  ce_iv: number;
  pe_iv: number;
}

export interface TechnicalIndicators {
  last: number;
  dma20: number | null;
  dma50: number | null;
  dma200: number | null;
  rsi: number;
  macd: number;
  macd_signal: number;
  macd_hist: number;
  high20: number;
  low20: number;
  high52: number;
  low52: number;
  ret1: number;
  ret5: number;
  ret20: number;
  weekly_trend: 'up' | 'down';
}

export interface VolatilitySummary {
  level: number;
  chg5: number;
  percentile: number;
}

function clamp(value: number, lower: number, upper: number): number {
  return Math.max(lower, Math.min(upper, value));
}

function roundTo(value: number, digits = 0): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function emaSeries(values: number[], period: number): number[] {
  if (!values.length) return [];
  const mult = 2 / (period + 1);
  const res: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    res.push(values[i] * mult + res[i - 1] * (1 - mult));
  }
  return res;
}

export function smaLast(values: number[], period: number): number | null {
  if (values.length < period || period <= 0) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) {
    sum += values[i];
  }
  return sum / period;
}

export function rsiWilder(values: number[], period = 14): number {
  if (values.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const chg = values[i] - values[i - 1];
    if (chg > 0) gains += chg;
    else losses += -chg;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < values.length; i++) {
    const chg = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(chg, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-chg, 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

// Normal CDF approximation (Abramowitz & Stegun 7.1.26)
function erfApprox(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t);
  return sign * (1 - poly * Math.exp(-ax * ax));
}

function normalCdf(value: number): number {
  return (1 + erfApprox(value / Math.SQRT2)) / 2;
}

export function computeTechnicalIndicators(candlesOldestFirst: unknown[]): TechnicalIndicators {
  const valid = candlesOldestFirst.filter(
    (c): c is [unknown, unknown, number, number, number, ...unknown[]] =>
      Array.isArray(c) &&
      c.length >= 5 &&
      typeof c[2] === 'number' &&
      typeof c[3] === 'number' &&
      typeof c[4] === 'number' &&
      Number.isFinite(c[4]) &&
      c[4] > 0
  );
  if (valid.length < 200) {
    throw new Error('At least 200 valid daily Nifty candles are required for the market health review.');
  }
  const closes = valid.map((c) => Number(c[4]));
  const last = closes[closes.length - 1];
  const ema12 = emaSeries(closes, 12);
  const ema26 = emaSeries(closes, 26);
  const macd = ema12.map((fast, idx) => fast - ema26[idx]);
  const signal = emaSeries(macd, 9);
  const weeklyCount = Math.min(10, Math.floor((closes.length - 1) / 5) + 1);
  const weeklyCloses: number[] = [];
  for (let offset = 0; offset < weeklyCount; offset++) {
    weeklyCloses.push(closes[closes.length - 1 - offset * 5]);
  }
  const recent20 = valid.slice(-20);
  const recent250 = valid.slice(-250);
  const priceReturn = (period: number) =>
    roundTo((last / closes[closes.length - 1 - period] - 1) * 100, 2);

  const d20 = smaLast(closes, 20);
  const d50 = smaLast(closes, 50);
  const d200 = smaLast(closes, 200);
  const weeklyMean = weeklyCloses.reduce((s, v) => s + v, 0) / Math.max(1, weeklyCloses.length);

  return {
    last,
    dma20: d20 != null ? roundTo(d20) : null,
    dma50: d50 != null ? roundTo(d50) : null,
    dma200: d200 != null ? roundTo(d200) : null,
    rsi: roundTo(rsiWilder(closes, 14), 1),
    macd: roundTo(macd[macd.length - 1], 1),
    macd_signal: roundTo(signal[signal.length - 1], 1),
    macd_hist: roundTo(macd[macd.length - 1] - signal[signal.length - 1], 1),
    high20: Math.max(...recent20.map((c) => Number(c[2]))),
    low20: Math.min(...recent20.map((c) => Number(c[3]))),
    high52: Math.max(...recent250.map((c) => Number(c[2]))),
    low52: Math.min(...recent250.map((c) => Number(c[3]))),
    ret1: priceReturn(1),
    ret5: priceReturn(5),
    ret20: priceReturn(20),
    weekly_trend: last > weeklyMean ? 'up' : 'down',
  };
}

export function computeVolatilitySummary(candlesOldestFirst: unknown[]): VolatilitySummary | null {
  const closes = candlesOldestFirst
    .filter(
      (c): c is [unknown, unknown, unknown, unknown, number, ...unknown[]] =>
        Array.isArray(c) && c.length >= 5 && typeof c[4] === 'number' && Number.isFinite(c[4]) && c[4] > 0
    )
    .map((c) => Number(c[4]));
  if (closes.length < 6) return null;
  const last = closes[closes.length - 1];
  const leCount = closes.filter((v) => v <= last).length;
  return {
    level: roundTo(last, 2),
    chg5: roundTo((last / closes[closes.length - 6] - 1) * 100, 1),
    percentile: Math.round((leCount / closes.length) * 100),
  };
}

export function computeMaxPain(rows: OptionChainRow[]): number | null {
  if (!rows.length) return null;
  let bestStrike: number | null = null;
  let bestPain = Infinity;
  for (const cand of rows) {
    const strike = cand.strike;
    let pain = 0;
    for (const row of rows) {
      pain += row.ce_oi * Math.max(strike - row.strike, 0) + row.pe_oi * Math.max(row.strike - strike, 0);
    }
    if (pain < bestPain) {
      bestPain = pain;
      bestStrike = strike;
    }
  }
  return bestStrike;
}

export function computeAtmIv(rows: OptionChainRow[], spot: number): number | null {
  if (!rows.length) return null;
  let atm = rows[0];
  for (const row of rows) {
    if (Math.abs(row.strike - spot) < Math.abs(atm.strike - spot)) atm = row;
  }
  const vals = [atm.ce_iv, atm.pe_iv].filter((v) => Number.isFinite(v) && v > 0);
  if (!vals.length) return null;
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  return mean > 1 ? mean / 100 : mean;
}

export function computeOiProfile(rows: OptionChainRow[], spot: number) {
  const calls = rows.reduce((s, r) => s + r.ce_oi, 0);
  const puts = rows.reduce((s, r) => s + r.pe_oi, 0);
  const atm = rows.reduce(
    (best, row) => (Math.abs(row.strike - spot) < Math.abs(best.strike - spot) ? row : best),
    rows[0]
  );
  const callWalls = rows
    .filter((r) => r.strike > spot && r.ce_oi > 0)
    .sort((a, b) => b.ce_oi - a.ce_oi)
    .slice(0, 3)
    .map((r) => ({ strike: r.strike, oi: r.ce_oi }));
  const putWalls = rows
    .filter((r) => r.strike < spot && r.pe_oi > 0)
    .sort((a, b) => b.pe_oi - a.pe_oi)
    .slice(0, 3)
    .map((r) => ({ strike: r.strike, oi: r.pe_oi }));

  return {
    call_walls: callWalls,
    put_walls: putWalls,
    call_oi_change: rows.reduce((s, r) => s + (r.ce_oi - r.ce_poi), 0),
    put_oi_change: rows.reduce((s, r) => s + (r.pe_oi - r.pe_poi), 0),
    atm_straddle: atm ? roundTo(atm.ce_ltp + atm.pe_ltp, 1) : 0,
    max_pain: computeMaxPain(rows),
    pcr: calls > 0 ? puts / calls : null,
    support: putWalls[0]?.strike ?? null,
    resistance: callWalls[0]?.strike ?? null,
  };
}

export function computeExpiryLevels(spot: number, iv: number, dte: number, support: number, resistance: number) {
  const sigma = iv * Math.sqrt(dte / 365);
  if (sigma <= 0 || spot <= 0 || support <= 0 || resistance <= 0) {
    throw new Error('Positive spot, volatility, support, and resistance are required.');
  }
  const cdf = (level: number) => {
    const z = (Math.log(level / spot) + 0.5 * sigma * sigma) / sigma;
    return normalCdf(z);
  };
  return {
    expected_move: Math.round(spot * sigma),
    range_1sd: [Math.round(spot * (1 - sigma)), Math.round(spot * (1 + sigma))],
    support,
    resistance,
    prob_below_support: roundTo(cdf(support), 3),
    prob_in_range: roundTo(cdf(resistance) - cdf(support), 3),
    prob_above_resistance: roundTo(1 - cdf(resistance), 3),
  };
}

export function computeRegimeHealth(
  technicals: TechnicalIndicators,
  volatility: VolatilitySummary | null,
  oi: ReturnType<typeof computeOiProfile>,
  heavyweights: Array<{ chg_pct?: number }>
) {
  const factors: Array<{ name: string; score: number | null; max: number; note: string }> = [];
  let trendScore = 0;
  for (const field of ['dma20', 'dma50', 'dma200'] as const) {
    const val = technicals[field];
    if (val != null) {
      trendScore += technicals.last > val ? 10 : -10;
    }
  }
  factors.push({
    name: 'Trend',
    score: trendScore,
    max: 30,
    note: `Price vs 20/50/200 DMA; weekly trend ${technicals.weekly_trend}`,
  });

  let momentum = clamp((technicals.rsi - 50) * 0.4, -10, 10);
  momentum += technicals.macd_hist > 0 ? 10 : -10;
  factors.push({
    name: 'Momentum',
    score: roundTo(momentum),
    max: 20,
    note: `RSI ${technicals.rsi}, MACD histogram ${technicals.macd_hist}`,
  });

  if (!volatility) {
    factors.push({ name: 'Volatility', score: null, max: 0, note: 'India VIX data unavailable' });
  } else {
    factors.push({
      name: 'Volatility',
      score: roundTo(clamp(-volatility.chg5 * 0.5, -10, 10)),
      max: 10,
      note: `India VIX ${volatility.level} (${volatility.chg5 >= 0 ? '+' : ''}${volatility.chg5.toFixed(1)}% in 5d, ${volatility.percentile}th percentile)`,
    });
  }

  if (oi.pcr == null) {
    factors.push({ name: 'Options sentiment', score: null, max: 0, note: 'Put/call ratio unavailable' });
  } else {
    const callChg = oi.call_oi_change;
    const putChg = oi.put_oi_change;
    const bias = (putChg - callChg) / (Math.abs(putChg) + Math.abs(callChg) + 1);
    const optScore = clamp((oi.pcr - 1) * 40, -8, 8) + clamp(bias * 7, -7, 7);
    factors.push({
      name: 'Options sentiment',
      score: roundTo(optScore),
      max: 15,
      note:
        putChg > callChg
          ? `PCR ${roundTo(oi.pcr, 2)}; more put OI added than call OI added`
          : `PCR ${roundTo(oi.pcr, 2)}; more call OI added than put OI added`,
    });
  }

  const validHeavy = heavyweights.filter((h) => typeof h.chg_pct === 'number' && Number.isFinite(h.chg_pct));
  if (!validHeavy.length) {
    factors.push({ name: 'Heavyweights', score: null, max: 0, note: 'Heavyweight quotes unavailable' });
  } else {
    const advances = validHeavy.filter((h) => (h.chg_pct ?? 0) > 0).length;
    const declines = validHeavy.filter((h) => (h.chg_pct ?? 0) < 0).length;
    factors.push({
      name: 'Heavyweights',
      score: roundTo(((advances - declines) / validHeavy.length) * 15),
      max: 15,
      note: `${advances} advancing, ${declines} declining of ${validHeavy.length}`,
    });
  }

  const scored = factors.filter((f) => f.max > 0);
  const total = scored.reduce((s, f) => s + (f.score ?? 0), 0);
  const maximum = scored.reduce((s, f) => s + f.max, 0);
  const score = maximum > 0 ? Math.round((total / maximum) * 100) : null;
  const active = scored.filter((f) => (f.score ?? 0) !== 0);
  const agreeing = active.filter((f) => (f.score ?? 0) * total > 0).length;
  const label = score == null ? 'UNAVAILABLE' : score > 30 ? 'BULL' : score < -30 ? 'BEAR' : 'NEUTRAL';

  return {
    score,
    label,
    confidence: active.length ? Math.round((agreeing / active.length) * 100) : 0,
    coverage: Math.round((maximum / 90) * 100),
    coverage_points: Math.round(maximum),
    factors,
  };
}

type Leg = ['ce' | 'pe', number, number];

function butterflyLegs(structure: string, body: number, width: number): Leg[] {
  if (structure === 'call_fly') {
    return [
      ['ce', body - width, 1],
      ['ce', body, -2],
      ['ce', body + width, 1],
    ];
  }
  if (structure === 'put_fly') {
    return [
      ['pe', body + width, 1],
      ['pe', body, -2],
      ['pe', body - width, 1],
    ];
  }
  return [
    ['ce', body, -1],
    ['pe', body, -1],
    ['ce', body + width, 1],
    ['pe', body - width, 1],
  ];
}

function payoffAtExpiry(legs: Leg[], byStrike: Map<number, OptionChainRow>, price: number, net: number): number {
  let intrinsic = 0;
  for (const [opt, strike, qty] of legs) {
    intrinsic += qty * (opt === 'ce' ? Math.max(price - strike, 0) : Math.max(strike - price, 0));
  }
  return intrinsic - net;
}

export function screenButterflies(
  rows: OptionChainRow[],
  spot: number,
  regime: string,
  dte: number,
  iv: number,
  support: number | null,
  resistance: number | null,
  maxPainStrike: number | null,
  lotSize: number,
  opts: {
    capitalLimit?: number;
    minOpenInterest?: number;
    minRrDebit?: number;
    minRrCredit?: number;
    topN?: number;
  } = {}
) {
  const capitalLimit = opts.capitalLimit ?? 100_000;
  const minOi = opts.minOpenInterest ?? 5_000;
  const minRrDebit = opts.minRrDebit ?? 2.0;
  const minRrCredit = opts.minRrCredit ?? 0.4;
  const topN = opts.topN ?? 5;

  if (rows.length < 2 || iv <= 0 || spot <= 0 || dte <= 0 || lotSize <= 0) return [];
  const ordered = [...rows].sort((a, b) => a.strike - b.strike);
  const strikes = ordered.map((r) => r.strike);
  const steps: number[] = [];
  for (let i = 0; i < strikes.length - 1; i++) {
    const diff = strikes[i + 1] - strikes[i];
    if (diff > 0) steps.push(diff);
  }
  if (!steps.length) return [];
  const step = Math.min(...steps);
  const byStrike = new Map<number, OptionChainRow>(ordered.map((r) => [r.strike, r]));
  const expectedMove = spot * iv * Math.sqrt(dte / 365);
  if (expectedMove <= 0) return [];

  const anchorSupport = support ?? strikes[0];
  const anchorResistance = resistance ?? strikes[strikes.length - 1];
  const anchorMaxPain = maxPainStrike ?? spot;
  const atm = strikes.reduce((b, s) => (Math.abs(s - spot) < Math.abs(b - spot) ? s : b), strikes[0]);

  const plan: Array<[string, number[]]> =
    regime === 'BULL'
      ? [['call_fly', [anchorResistance]]]
      : regime === 'BEAR'
        ? [['put_fly', [anchorSupport]]]
        : [
            ['iron_fly', [anchorMaxPain, atm]],
            ['call_fly', [atm]],
          ];

  const widths = Array.from(
    new Set([0.5, 0.75, 1.0, 1.5].map((m) => Math.max(step, Math.round((m * expectedMove) / step) * step)))
  ).sort((a, b) => a - b);

  let curveLow = Math.max(strikes[0], spot - 2 * expectedMove);
  let curveHigh = Math.min(strikes[strikes.length - 1], spot + 2 * expectedMove);
  if (curveHigh <= curveLow) {
    curveLow = strikes[0];
    curveHigh = strikes[strikes.length - 1];
  }
  const curvePrices = Array.from({ length: 61 }, (_, i) => curveLow + ((curveHigh - curveLow) * i) / 60);

  const candidates: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();

  for (const [structure, anchors] of plan) {
    for (const anchor of anchors) {
      const base = Math.round(anchor / step) * step;
      for (let offset = -2; offset <= 2; offset++) {
        const body = base + offset * step;
        if (regime === 'BULL' && body <= spot) continue;
        if (regime === 'BEAR' && body >= spot) continue;
        for (const width of widths) {
          const key = `${structure}|${body}|${width}`;
          if (seen.has(key)) continue;
          const legs = butterflyLegs(structure, body, width);
          if (legs.some(([, strike]) => !byStrike.has(strike))) continue;
          const liquid = legs.every(([opt, strike]) => {
            const row = byStrike.get(strike)!;
            const ltp = opt === 'ce' ? row.ce_ltp : row.pe_ltp;
            const oi = opt === 'ce' ? row.ce_oi : row.pe_oi;
            return ltp > 0 && oi >= minOi;
          });
          if (!liquid) continue;

          const net = legs.reduce((s, [opt, strike, qty]) => {
            const row = byStrike.get(strike)!;
            return s + qty * (opt === 'ce' ? row.ce_ltp : row.pe_ltp);
          }, 0);
          const points = Array.from(new Set([0, spot * 3, ...legs.map(([, strike]) => strike)])).sort((a, b) => a - b);
          const vals = points.map((p) => payoffAtExpiry(legs, byStrike, p, net));
          const maxProfit = Math.max(...vals);
          const maxLoss = -Math.min(...vals);
          const breakevensSet = new Set<number>();
          for (let i = 0; i < points.length - 1; i++) {
            const x0 = points[i];
            const x1 = points[i + 1];
            const y0 = vals[i];
            const y1 = vals[i + 1];
            if (y0 === 0) breakevensSet.add(roundTo(x0, 2));
            else if (y0 * y1 < 0) breakevensSet.add(roundTo(x0 - (y0 * (x1 - x0)) / (y1 - y0), 2));
          }
          const breakevens = Array.from(breakevensSet).sort((a, b) => a - b);
          if (maxProfit <= 0 || maxLoss <= 0 || breakevens.length !== 2) continue;
          if (maxLoss * lotSize > capitalLimit) continue;

          const rr = maxProfit / maxLoss;
          const isCredit = net < 0;
          if (rr < (isCredit ? minRrCredit : minRrDebit)) continue;

          const [lower, upper] = breakevens;
          if (structure === 'iron_fly' && (lower < anchorSupport || upper > anchorResistance)) continue;

          const sigma = iv * Math.sqrt(dte / 365);
          const cdf = (lvl: number) => normalCdf((Math.log(lvl / spot) + 0.5 * sigma * sigma) / sigma);
          const probability = clamp(cdf(upper) - cdf(lower), 0, 1);

          const target =
            regime === 'BULL' ? anchorResistance : regime === 'BEAR' ? anchorSupport : anchorMaxPain;
          const alignment = Math.max(0, 1 - Math.abs(body - target) / expectedMove);
          const rrScore = Math.min(rr / (isCredit ? 1.0 : 5.0), 1.0);
          const score = 0.35 * rrScore + 0.35 * probability + 0.3 * alignment;

          seen.add(key);
          candidates.push({
            structure,
            body,
            width,
            legs: legs
              .map(([opt, strike, qty]) => `${qty > 0 ? 'B' : 'S'}${Math.abs(qty)} ${strike}${opt.toUpperCase()}`)
              .join(' | '),
            net_per_lot: Math.round(net * lotSize),
            max_profit: Math.round(maxProfit * lotSize),
            max_loss: Math.round(maxLoss * lotSize),
            rr: roundTo(rr, 2),
            breakevens: `${Math.round(lower)} - ${Math.round(upper)}`,
            pop: roundTo(probability, 3),
            score: roundTo(score, 3),
            exit_rule: 'Model only: exit at 50% of max profit or 1 day before expiry',
            payoff_curve: curvePrices.map((price) => ({
              price: roundTo(price, 2),
              profit: Math.round(payoffAtExpiry(legs, byStrike, price, net) * lotSize),
            })),
          });
        }
      }
    }
  }

  candidates.sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
  return candidates.slice(0, topN);
}

// --- Safe Condition AST Validator & Evaluator (zero eval/Function) ---
export interface SeriesData {
  closes: number[];
  highs?: number[];
  lows?: number[];
  volumes?: number[];
}

function resolveOperandValue(token: string, series: SeriesData): number {
  const t = token.trim().toLowerCase();
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  const { closes, volumes } = series;
  if (!closes.length) throw new Error('Series closes must be non-empty.');
  if (t === 'close' || t === 'last') return closes[closes.length - 1];
  if (t === 'prev_close') return closes[Math.max(0, closes.length - 2)];
  if (t === 'volume') return volumes?.length ? volumes[volumes.length - 1] : 0;

  const emaMatch = t.match(/^ema\((\d{1,3})\)$/);
  if (emaMatch) {
    const p = Number(emaMatch[1]);
    if (p < 1 || p > 500) throw new Error(`Invalid EMA period ${p}`);
    const s = emaSeries(closes, p);
    return s[s.length - 1];
  }

  const smaMatch = t.match(/^sma\((\d{1,3})\)$/);
  if (smaMatch) {
    const p = Number(smaMatch[1]);
    if (p < 1 || p > 500) throw new Error(`Invalid SMA period ${p}`);
    const val = smaLast(closes, p);
    if (val == null) throw new Error(`Insufficient candles (${closes.length}) for sma(${p})`);
    return val;
  }

  const rsiMatch = t.match(/^rsi\((\d{1,3})\)$/);
  if (rsiMatch) {
    const p = Number(rsiMatch[1]);
    if (p < 2 || p > 100) throw new Error(`Invalid RSI period ${p}`);
    return rsiWilder(closes, p);
  }

  throw new Error(`Unsupported condition operand: "${token}"`);
}

export function validateConditionAst(node: unknown, depth = 0): string[] {
  const errors: string[] = [];
  if (depth > 8) return ['Condition nesting depth exceeds maximum (8).'];
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    return ['Condition node must be an object.'];
  }
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj.all)) {
    if (obj.all.length === 0) errors.push('"all" array cannot be empty.');
    obj.all.forEach((child) => errors.push(...validateConditionAst(child, depth + 1)));
    return errors;
  }
  if (Array.isArray(obj.any)) {
    if (obj.any.length === 0) errors.push('"any" array cannot be empty.');
    obj.any.forEach((child) => errors.push(...validateConditionAst(child, depth + 1)));
    return errors;
  }
  if (obj.not !== undefined) {
    errors.push(...validateConditionAst(obj.not, depth + 1));
    return errors;
  }
  if (typeof obj.expr === 'string') {
    const expr = obj.expr.trim();
    const betweenRe = /^(.+?)\s+between\s+\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]$/i;
    const cmpRe = /^(.+?)\s*(>=|<=|==|!=|>|<)\s*(.+)$/;
    if (!betweenRe.test(expr) && !cmpRe.test(expr)) {
      errors.push(`Invalid expression syntax: "${expr}"`);
    }
    return errors;
  }
  return ['Condition node must specify "all", "any", "not", or "expr".'];
}

export function evaluateConditionAst(
  node: unknown,
  series: SeriesData
): { matched: boolean; details: string[] } {
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj.all)) {
    const sub = obj.all.map((child) => evaluateConditionAst(child, series));
    return {
      matched: sub.every((s) => s.matched),
      details: sub.flatMap((s) => s.details),
    };
  }
  if (Array.isArray(obj.any)) {
    const sub = obj.any.map((child) => evaluateConditionAst(child, series));
    return {
      matched: sub.some((s) => s.matched),
      details: sub.flatMap((s) => s.details),
    };
  }
  if (obj.not !== undefined) {
    const inner = evaluateConditionAst(obj.not, series);
    return {
      matched: !inner.matched,
      details: [`NOT(${!inner.matched ? 'true' : 'false'})`],
    };
  }
  const expr = String(obj.expr || '').trim();
  const betweenMatch = expr.match(/^(.+?)\s+between\s+\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]$/i);
  if (betweenMatch) {
    const lhs = resolveOperandValue(betweenMatch[1], series);
    const lo = Number(betweenMatch[2]);
    const hi = Number(betweenMatch[3]);
    const matched = lhs >= lo && lhs <= hi;
    return {
      matched,
      details: [`${betweenMatch[1].trim()}=${roundTo(lhs, 2)} between [${lo}, ${hi}] -> ${matched ? 'PASS' : 'FAIL'}`],
    };
  }
  const cmpMatch = expr.match(/^(.+?)\s*(>=|<=|==|!=|>|<)\s*(.+)$/);
  if (!cmpMatch) throw new Error(`Invalid expression: ${expr}`);
  const lhs = resolveOperandValue(cmpMatch[1], series);
  const op = cmpMatch[2];
  const rhs = resolveOperandValue(cmpMatch[3], series);
  const matched =
    op === '>'
      ? lhs > rhs
      : op === '<'
        ? lhs < rhs
        : op === '>='
          ? lhs >= rhs
          : op === '<='
            ? lhs <= rhs
            : op === '=='
              ? Math.abs(lhs - rhs) < 1e-6
              : Math.abs(lhs - rhs) >= 1e-6;
  return {
    matched,
    details: [`${cmpMatch[1].trim()}=${roundTo(lhs, 2)} ${op} ${cmpMatch[3].trim()}=${roundTo(rhs, 2)} -> ${matched ? 'PASS' : 'FAIL'}`],
  };
}

// --- Deterministic Signal Backtest Engine (from run_backtest_ae743aba.py) ---
export interface BacktestSignal {
  symbol: string;
  date?: string;
  setup?: string;
  entry?: number;
  trigger?: number;
  stop?: number;
  target1?: number;
  target2?: number;
}

export interface OhlcBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export function runDeterministicBacktest(
  signals: BacktestSignal[],
  barsBySymbol: Record<string, OhlcBar[]>,
  opts: { initialCapital?: number; maxHoldingSessions?: number; riskPerTradePct?: number } = {}
) {
  const initialCapital = opts.initialCapital && opts.initialCapital > 0 ? opts.initialCapital : 1_000_000;
  const maxSessions = opts.maxHoldingSessions && opts.maxHoldingSessions > 0 ? opts.maxHoldingSessions : 20;
  const riskPct = opts.riskPerTradePct && opts.riskPerTradePct > 0 ? opts.riskPerTradePct : 1.0;

  let equity = initialCapital;
  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;

  const trades: Array<Record<string, unknown>> = [];

  for (const sig of signals) {
    const sym = String(sig.symbol || '').trim().toUpperCase();
    const bars = Array.isArray(barsBySymbol[sym]) ? barsBySymbol[sym] : [];
    const entryPrice = Number(sig.entry ?? sig.trigger);
    const stopPrice = Number(sig.stop);
    const targetPrice = Number(sig.target2 ?? sig.target1 ?? (entryPrice > stopPrice ? entryPrice + 2 * (entryPrice - stopPrice) : 0));
    if (!sym || !bars.length || !Number.isFinite(entryPrice) || !Number.isFinite(stopPrice) || entryPrice <= stopPrice) {
      continue;
    }

    const startIndex = sig.date ? Math.max(0, bars.findIndex((b) => String(b.date) >= String(sig.date))) : 0;
    const riskPerShare = entryPrice - stopPrice;
    const allocatedRisk = (equity * riskPct) / 100;
    const qty = Math.max(1, Math.floor(allocatedRisk / riskPerShare));

    const endLimit = Math.min(bars.length, startIndex + maxSessions);
    let entered = false;
    let entryDate = bars[startIndex]?.date || sig.date || '';
    let exitPrice = bars[Math.max(0, endLimit - 1)].close;
    let exitDate = bars[Math.max(0, endLimit - 1)].date;
    let exitReason = endLimit < bars.length ? 'TIME_STOP' : 'END_OF_SERIES';

    for (let i = startIndex; i < endLimit; i++) {
      const bar = bars[i];
      if (!entered) {
        if (bar.high >= entryPrice) {
          entered = true;
          entryDate = bar.date;
          if (bar.low <= stopPrice) {
            exitPrice = stopPrice;
            exitDate = bar.date;
            exitReason = 'STOP_LOSS';
            break;
          }
          if (targetPrice > 0 && bar.high >= targetPrice) {
            exitPrice = targetPrice;
            exitDate = bar.date;
            exitReason = 'TARGET_HIT';
            break;
          }
          exitPrice = bar.close;
          exitDate = bar.date;
          exitReason = 'TIME_STOP';
        }
        continue;
      }
      if (bar.low <= stopPrice) {
        exitPrice = stopPrice;
        exitDate = bar.date;
        exitReason = 'STOP_LOSS';
        break;
      }
      if (targetPrice > 0 && bar.high >= targetPrice) {
        exitPrice = targetPrice;
        exitDate = bar.date;
        exitReason = 'TARGET_HIT';
        break;
      }
      exitPrice = bar.close;
      exitDate = bar.date;
      exitReason = 'TIME_STOP';
    }

    if (!entered) continue;

    const pnl = (exitPrice - entryPrice) * qty;
    const rMultiple = (exitPrice - entryPrice) / riskPerShare;
    const returnPct = ((exitPrice - entryPrice) / entryPrice) * 100;
    equity += pnl;
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    trades.push({
      symbol: sym,
      setup: sig.setup || 'swing',
      entryDate,
      exitDate,
      entryPrice: roundTo(entryPrice, 2),
      stopPrice: roundTo(stopPrice, 2),
      targetPrice: roundTo(targetPrice, 2),
      exitPrice: roundTo(exitPrice, 2),
      qty,
      pnl: roundTo(pnl, 2),
      returnPct: roundTo(returnPct, 2),
      rMultiple: roundTo(rMultiple, 2),
      exitReason,
    });
  }

  const wins = trades.filter((t) => Number(t.pnl) > 0);
  const losses = trades.filter((t) => Number(t.pnl) <= 0);
  const grossWin = wins.reduce((s, t) => s + Number(t.pnl), 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + Number(t.pnl), 0));
  const avgR = trades.length
    ? trades.reduce((s, t) => s + Number(t.rMultiple), 0) / trades.length
    : 0;

  return {
    metrics: {
      trades: trades.length,
      wins: wins.length,
      losses: losses.length,
      win_rate_pct: trades.length ? roundTo((wins.length / trades.length) * 100, 1) : 0,
      profit_factor: grossLoss > 0 ? roundTo(grossWin / grossLoss, 2) : grossWin > 0 ? 99 : 0,
      expectancy_r: roundTo(avgR, 2),
      total_return_pct: roundTo(((equity - initialCapital) / initialCapital) * 100, 2),
      final_equity: roundTo(equity, 2),
      max_drawdown_pct: roundTo(maxDrawdownPct, 2),
    },
    trades,
  };
}
