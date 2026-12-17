import React, { useState } from 'react';
import { Bot, RefreshCw } from 'lucide-react';
import { formatINR } from '../../lib/ledgerMath';
import { EmptyState, MetricTile, Panel, ProgressTrack, SectionHeading } from '../ui';
import { apiFetch } from '../../lib/apiClient';

interface UpstoxExpiryItem {
  expiry: string;
  dte: number;
  lot_size: number | null;
}

interface OptionsHealthFactor {
  name: string;
  score: number | null;
  max: number;
  note: string;
}

interface ButterflyCandidate {
  structure: string;
  body: number;
  width: number;
  legs: string;
  net_per_lot: number;
  max_profit: number;
  max_loss: number;
  rr: number;
  breakevens: string;
  pop: number;
  score: number;
  exit_rule: string;
  payoff_curve?: Array<{ price: number; profit: number }>;
}

interface OptionsHealthPayload {
  meta: {
    underlying: string;
    spot: number;
    expiry: string;
    dte: number;
    pcr: number | null;
    lot_size: number;
    updated: string;
  };
  health: {
    score: number | null;
    label: string;
    confidence: number;
    coverage: number;
    coverage_points: number;
    factors: OptionsHealthFactor[];
  };
  technicals: {
    last: number;
    dma20: number | null;
    dma50: number | null;
    dma200: number | null;
    rsi: number;
    macd_hist: number;
    weekly_trend: 'up' | 'down';
  };
  volatility: {
    level: number;
    chg5: number;
    percentile: number;
  } | null;
  oi: {
    max_pain: number | null;
    support: number | null;
    resistance: number | null;
    pcr: number | null;
    atm_straddle: number;
    call_walls: Array<{ strike: number; oi: number }>;
    put_walls: Array<{ strike: number; oi: number }>;
  };
  chart: {
    spot: number;
    strikes: Array<{ strike: number; call_oi: number; put_oi: number }>;
  };
  levels: {
    expected_move: number;
    range_1sd: [number, number];
    support: number;
    resistance: number;
    prob_below_support: number;
    prob_in_range: number;
    prob_above_resistance: number;
  } | null;
  selected_regime: string;
  results: ButterflyCandidate[];
  unavailable: string[];
}

export function OptionsHealthTab({
  upstoxConnected,
  upstoxExpiries,
  selectedExpiry,
  setSelectedExpiry,
  liveLotSize,
  setLiveLotSize,
  spot,
  setSpot,
}: {
  upstoxConnected: boolean;
  upstoxExpiries: UpstoxExpiryItem[];
  selectedExpiry: string;
  setSelectedExpiry: (exp: string) => void;
  liveLotSize: number;
  setLiveLotSize: (size: number) => void;
  spot: number;
  setSpot: (spot: number) => void;
}) {
  const [regime, setRegime] = useState<'AUTO' | 'BULL' | 'BEAR' | 'NEUTRAL'>('AUTO');
  const [maxLossInr, setMaxLossInr] = useState('');
  const [minOi, setMinOi] = useState('');
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState('');
  const [healthData, setHealthData] = useState<OptionsHealthPayload | null>(null);
  const [selectedCandidateIdx, setSelectedCandidateIdx] = useState(0);

  // Interactive Butterfly Payoff Inspector
  const [wingWidth, setWingWidth] = useState('');
  const [netDebit, setNetDebit] = useState('');
  const [hoverStrike, setHoverStrike] = useState<number | null>(null);

  // 4-Week Expiry Multi-AI Debate (Bull / Bear / Judge)
  const [debateLoading, setDebateLoading] = useState(false);
  const [debateOut, setDebateOut] = useState<{ bull: string; bear: string; judge: string } | null>(null);

  const loadLiveOptionsHealth = async () => {
    setHealthLoading(true);
    setHealthError('');
    try {
      const qs = new URLSearchParams({ regime });
      if (maxLossInr.trim() && Number(maxLossInr) > 0) qs.set('maximum_loss', String(Number(maxLossInr)));
      if (minOi.trim() && Number(minOi) >= 0) qs.set('minimum_open_interest', String(Number(minOi)));
      if (selectedExpiry) qs.set('expiry_date', selectedExpiry);
      const r = await apiFetch(`/api/upstox/options-health?${qs.toString()}`);
      const json = (await r.json()) as OptionsHealthPayload & { error?: string };
      if (!r.ok) throw new Error(json.error || `Failed (${r.status})`);
      setHealthData(json);
      setSelectedCandidateIdx(0);
      if (json.meta?.spot) setSpot(Math.round(json.meta.spot));
      if (json.meta?.lot_size) setLiveLotSize(json.meta.lot_size);
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Unable to compute options health');
    } finally {
      setHealthLoading(false);
    }
  };

  const wingWidthNum = Math.max(0, Number(wingWidth) || 0);
  const netDebitNum = Math.max(0, Number(netDebit) || 0);

  const runOptionsMultiAIDebate = async () => {
    if (!healthData && (spot <= 0 || wingWidthNum <= 0)) {
      setHealthError('Connect Upstox and run Live Options Health, or enter a positive Nifty spot and wing width first.');
      return;
    }
    setDebateLoading(true);
    setHealthError('');
    try {
      const snapshot = healthData
        ? {
            meta: healthData.meta,
            health: healthData.health,
            technicals: healthData.technicals,
            oi: healthData.oi,
            levels: healthData.levels,
            topCandidate: healthData.results?.[selectedCandidateIdx] || null,
          }
        : {
            mode: 'manual_payoff_inputs',
            spot,
            wingWidth: wingWidthNum,
            netDebit: netDebitNum,
            lotSize: liveLotSize,
            expiry: selectedExpiry || 'unspecified',
          };
      const callAi = async (system: string, prompt: string) => {
        const res = await apiFetch('/api/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ system, prompt }),
        });
        const j = (await res.json()) as { text?: string; error?: string };
        if (!res.ok) throw new Error(j.error || 'AI error');
        return j.text || '';
      };
      const [bull, bear] = await Promise.all([
        callAi(
          'You are the Options BULL Strategist. Argue constructive/pinning case using only supplied Nifty OI walls, PCR, IV, and butterfly payoffs.',
          `Options snapshot:\n${JSON.stringify(snapshot)}\n\nProvide 3 concise Bull/Range points.`
        ),
        callAi(
          'You are the Options BEAR / Tail-Risk Strategist. Highlight gamma, breakout, VIX spike, and breakeven risks strictly from supplied snapshot.',
          `Options snapshot:\n${JSON.stringify(snapshot)}\n\nProvide 3 concise Bear/Tail-Risk points.`
        ),
      ]);
      const judge = await callAi(
        'You are the Neutral Options Risk Judge. Weigh Bull vs Bear cases and state whether a defined-risk Butterfly matches the current 1-4 week regime. Educational research only.',
        `Snapshot:\n${JSON.stringify(snapshot)}\n\nBULL:\n${bull}\n\nBEAR:\n${bear}`
      );
      setDebateOut({ bull, bear, judge });
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Options AI debate failed');
    } finally {
      setDebateLoading(false);
    }
  };

  const selectedCandidate = healthData?.results?.[selectedCandidateIdx] || null;
  const activeLot = healthData?.meta?.lot_size || liveLotSize;
  const hasManualPayoff = !selectedCandidate && spot > 0 && wingWidthNum > 0;
  const offlineCenter = spot > 0 ? Math.round(spot / 50) * 50 : 0;
  const offlineLower = offlineCenter - wingWidthNum;
  const offlineUpper = offlineCenter + wingWidthNum;
  const offlineStrikes = hasManualPayoff
    ? Array.from({ length: 13 }, (_, i) => offlineCenter - 300 + i * 50)
    : [];

  // Use exact backend payoff_curve sampled down to ~16 points, always retaining peak profit / body strike
  const curveBars: Array<{ strike: number; pnl: number }> = selectedCandidate?.payoff_curve?.length
    ? (() => {
        const pts = selectedCandidate.payoff_curve!;
        let peakIdx = 0;
        for (let i = 1; i < pts.length; i++) {
          if (pts[i].profit > pts[peakIdx].profit) peakIdx = i;
        }
        return pts
          .filter((_, idx) => idx % 4 === 0 || idx === pts.length - 1 || idx === peakIdx)
          .map((pt) => ({ strike: Math.round(pt.price), pnl: pt.profit }));
      })()
    : hasManualPayoff
      ? offlineStrikes.map((s) => {
          const intrinsic =
            Math.max(0, s - offlineLower) - 2 * Math.max(0, s - offlineCenter) + Math.max(0, s - offlineUpper);
          return { strike: s, pnl: (intrinsic - netDebitNum) * activeLot };
        })
      : [];

  const maxProfit = selectedCandidate
    ? selectedCandidate.max_profit
    : hasManualPayoff
      ? (wingWidthNum - netDebitNum) * activeLot
      : 0;
  const maxLoss = selectedCandidate
    ? -Math.abs(selectedCandidate.max_loss)
    : hasManualPayoff
      ? -netDebitNum * activeLot
      : 0;
  const activeStrike = hoverStrike ?? (selectedCandidate ? selectedCandidate.body : offlineCenter);
  const inspectedBar =
    curveBars.length > 0
      ? curveBars.reduce(
          (best, cur) => (Math.abs(cur.strike - activeStrike) < Math.abs(best.strike - activeStrike) ? cur : best),
          curveBars[0]
        )
      : { strike: activeStrike, pnl: 0 };

  const maxOi = Math.max(
    1,
    ...(healthData?.chart?.strikes || []).map((st) => Math.max(st.call_oi || 0, st.put_oi || 0))
  );

  return (
    <div className="space-y-6">
      <Panel>
        <SectionHeading
          title="Nifty 50 Options Market Health Review"
          subtitle={
            upstoxConnected
              ? 'Live Upstox option chain, Nifty 50 daily candles, India VIX & butterfly screener'
              : 'Connect Upstox in Overview to unlock live option chain & OI walls; offline payoff simulator remains ready below'
          }
          action={
            <button
              type="button"
              onClick={loadLiveOptionsHealth}
              disabled={!upstoxConnected || healthLoading}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${healthLoading ? 'animate-spin' : ''}`} />
              {healthLoading ? 'Analyzing Chain...' : 'Run Live Options Health'}
            </button>
          }
        />

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <label>
            <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Scenario Regime</span>
            <select
              value={regime}
              onChange={(e) => setRegime(e.target.value as typeof regime)}
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]"
            >
              <option value="AUTO">AUTO (Detect Regime)</option>
              <option value="NEUTRAL">NEUTRAL / Pinning</option>
              <option value="BULL">BULL</option>
              <option value="BEAR">BEAR</option>
            </select>
          </label>
          <label>
            <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">
              Nifty Expiry {upstoxExpiries.length > 0 ? '(Upstox)' : ''}
            </span>
            {upstoxExpiries.length > 0 ? (
              <select
                value={selectedExpiry}
                onChange={(e) => {
                  setSelectedExpiry(e.target.value);
                  const m = upstoxExpiries.find((x) => x.expiry === e.target.value);
                  if (m?.lot_size) setLiveLotSize(m.lot_size);
                }}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num"
              >
                {upstoxExpiries.map((exp) => (
                  <option key={exp.expiry} value={exp.expiry}>
                    {exp.expiry} ({exp.dte}d)
                  </option>
                ))}
              </select>
            ) : (
              <div className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6] font-mono-num">
                Lot {liveLotSize} (Offline)
              </div>
            )}
          </label>
          <label>
            <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Max Loss Cap (INR)</span>
            <input
              type="number"
              step="5000"
              value={maxLossInr}
              onChange={(e) => setMaxLossInr(e.target.value)}
              placeholder="e.g. 25000"
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num"
            />
          </label>
          <label>
            <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Min Strike OI</span>
            <input
              type="number"
              step="1000"
              value={minOi}
              onChange={(e) => setMinOi(e.target.value)}
              placeholder="e.g. 5000"
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num"
            />
          </label>
        </div>

        {healthError && <p className="text-xs text-[#B83B3B] dark:text-[#EA7373] mt-3">{healthError}</p>}
      </Panel>

      {healthData && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <MetricTile
              label="Regime Verdict"
              value={healthData.selected_regime}
              meta={`Score ${healthData.health.score ?? 'N/A'} / 100 · Conf ${healthData.health.confidence}%`}
              tone={
                healthData.selected_regime === 'BULL'
                  ? 'positive'
                  : healthData.selected_regime === 'BEAR'
                    ? 'negative'
                    : 'warning'
              }
            />
            <MetricTile
              label="OI Support / Resistance"
              value={`${healthData.oi.support ?? '—'} – ${healthData.oi.resistance ?? '—'}`}
              meta={`Max Pain ${healthData.oi.max_pain ?? '—'} · PCR ${healthData.oi.pcr != null ? healthData.oi.pcr.toFixed(2) : 'N/A'}`}
            />
            <MetricTile
              label="Expected 1SD Move"
              value={healthData.levels ? `±${healthData.levels.expected_move} pts` : 'N/A'}
              meta={
                healthData.levels
                  ? `${healthData.levels.range_1sd[0]} to ${healthData.levels.range_1sd[1]} (${Math.round(healthData.levels.prob_in_range * 100)}% S–R prob)`
                  : 'IV unavailable'
              }
            />
            <MetricTile
              label="India VIX / RSI14"
              value={`${healthData.volatility?.level?.toFixed(2) ?? 'N/A'} · RSI ${healthData.technicals.rsi.toFixed(1)}`}
              meta={`Spot ${Math.round(healthData.meta.spot)} · ${healthData.meta.dte} DTE · Straddle ${healthData.oi.atm_straddle}`}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Panel>
              <SectionHeading
                title="Market Health Factors"
                subtitle={`Factor coverage: ${healthData.health.coverage}% (${healthData.health.coverage_points}/90 pts)`}
              />
              <div className="space-y-3 text-xs">
                {healthData.health.factors.map((f) => {
                  const pct =
                    f.score != null && f.max > 0
                      ? Math.min(100, Math.max(0, Math.round(((f.score + f.max) / (2 * f.max)) * 100)))
                      : 0;
                  return (
                    <div key={f.name} className="space-y-1">
                      <div className="flex justify-between">
                        <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{f.name}</span>
                        <span className="font-mono-num">
                          {f.score != null ? `${f.score >= 0 ? '+' : ''}${f.score} / ±${f.max}` : 'Unavailable'}
                        </span>
                      </div>
                      <ProgressTrack
                        pct={pct}
                        tone={(f.score ?? 0) > 0 ? 'green' : (f.score ?? 0) < 0 ? 'red' : 'amber'}
                      />
                      <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">{f.note}</p>
                    </div>
                  );
                })}
              </div>
              {healthData.unavailable.length > 0 && (
                <div className="mt-3 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A] text-[11px] text-[#B87914] dark:text-[#E7A83B]">
                  {healthData.unavailable.map((u, i) => (
                    <div key={i}>• {u}</div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel>
              <SectionHeading
                title={`Ranked Butterfly Candidates (${healthData.results.length})`}
                subtitle="Click any spread row to preview its expiry payoff curve below"
              />
              {healthData.results.length === 0 ? (
                <EmptyState
                  title="No qualifying spreads"
                  description="Adjust Max Loss or Min OI thresholds above and re-run."
                />
              ) : (
                <div className="overflow-x-auto max-h-64">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-[#535E70] dark:text-[#A6B3C6]">
                        <th className="py-1.5 pr-2">Structure & Legs</th>
                        <th className="py-1.5 pr-2 text-right">Net/Lot</th>
                        <th className="py-1.5 pr-2 text-right">Max Profit</th>
                        <th className="py-1.5 pr-2 text-right">Max Loss</th>
                        <th className="py-1.5 text-right">R:R · PoP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] font-mono-num">
                      {healthData.results.map((cand, idx) => (
                        <tr
                          key={`${cand.structure}-${cand.body}-${cand.width}`}
                          onClick={() => setSelectedCandidateIdx(idx)}
                          className={`cursor-pointer ${
                            idx === selectedCandidateIdx
                              ? 'bg-[#E9F3ED] dark:bg-[#173223]'
                              : 'hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]'
                          }`}
                        >
                          <td className="py-1.5 pr-2 font-sans">
                            <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                              {cand.structure.replace(/_/g, ' ').toUpperCase()} ({cand.body}±{cand.width})
                            </div>
                            <div className="text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">{cand.legs}</div>
                          </td>
                          <td className="py-1.5 pr-2 text-right">{formatINR(cand.net_per_lot)}</td>
                          <td className="py-1.5 pr-2 text-right text-[#2F6647] dark:text-[#57B67D]">{formatINR(cand.max_profit)}</td>
                          <td className="py-1.5 pr-2 text-right text-[#B83B3B] dark:text-[#EA7373]">{formatINR(cand.max_loss)}</td>
                          <td className="py-1.5 text-right">
                            {cand.rr.toFixed(2)}x · {(cand.pop * 100).toFixed(0)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {selectedCandidate && (
                <div className="mt-3 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A] text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                  <strong>Breakevens:</strong> {selectedCandidate.breakevens} · {selectedCandidate.exit_rule}
                </div>
              )}
            </Panel>
          </div>
        </>
      )}

      {/* Interactive Butterfly Payoff & OI Inspector */}
      <Panel>
        <SectionHeading
          title={
            selectedCandidate
              ? `Payoff Curve: ${selectedCandidate.legs}`
              : hasManualPayoff
                ? `Butterfly Expiry Payoff Inspector (${offlineLower} / ${offlineCenter}×2 / ${offlineUpper})`
                : 'Butterfly Expiry Payoff Inspector'
          }
          subtitle={
            selectedCandidate || hasManualPayoff
              ? `Lot size ${activeLot} · Max Profit ${formatINR(maxProfit)} · Max Risk ${formatINR(Math.abs(maxLoss))}`
              : 'Run Live Options Health above or enter Spot Price, Wing Width, and Net Debit to model expiry payoffs'
          }
          action={
            selectedCandidate && (
              <button
                type="button"
                onClick={() => setSelectedCandidateIdx(-1)}
                className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
              >
                Switch to Manual Inputs
              </button>
            )
          }
        />
        {!selectedCandidate && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5 text-xs">
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Nifty Spot</span>
              <input
                type="number"
                step="50"
                min="0"
                value={spot > 0 ? spot : ''}
                onChange={(e) => setSpot(Math.max(0, Number(e.target.value) || 0))}
                placeholder="Enter Nifty spot"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num"
              />
            </label>
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Wing Width (pts)</span>
              <input
                type="number"
                step="50"
                min="50"
                value={wingWidth}
                onChange={(e) => setWingWidth(e.target.value)}
                placeholder="e.g. 200"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num"
              />
            </label>
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Net Debit (pts)</span>
              <input
                type="number"
                step="5"
                min="0"
                value={netDebit}
                onChange={(e) => setNetDebit(e.target.value)}
                placeholder="e.g. 55"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num"
              />
            </label>
          </div>
        )}

        {curveBars.length === 0 ? (
          <EmptyState
            title="No payoff curve yet"
            description="Connect Upstox and run Live Options Health, or enter Nifty Spot and Wing Width above."
          />
        ) : (
          <>
            <div className="flex items-center justify-between text-xs mb-2 font-mono-num">
              <span>
                Inspected Level: <strong>{inspectedBar.strike}</strong>
              </span>
              <span className={inspectedBar.pnl >= 0 ? 'text-[#2F6647] dark:text-[#57B67D] font-semibold' : 'text-[#B83B3B] dark:text-[#EA7373] font-semibold'}>
                Modeled Expiry P&L: {formatINR(inspectedBar.pnl)}
              </span>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="min-w-[440px] flex gap-1 items-end h-44 pt-4 border-b border-[#E4DDD0] dark:border-[#27354A]">
                {curveBars.map((bar, idx) => {
                  const pct = Math.max(
                    8,
                    Math.round((Math.abs(bar.pnl) / Math.max(1, maxProfit, Math.abs(maxLoss))) * 100)
                  );
                  const oiHit = healthData?.chart?.strikes?.find((x) => Math.abs(x.strike - bar.strike) <= 25);
                  return (
                    <button
                      key={`${bar.strike}-${idx}`}
                      type="button"
                      onMouseEnter={() => setHoverStrike(bar.strike)}
                      onFocus={() => setHoverStrike(bar.strike)}
                      className="flex-1 flex flex-col items-center gap-1"
                    >
                      {oiHit && (
                        <div className="w-full flex gap-0.5 justify-center h-6 items-end opacity-60">
                          <span
                            className="w-1 bg-[#B83B3B]"
                            style={{ height: `${Math.round((oiHit.call_oi / maxOi) * 24)}px` }}
                            title={`CE OI: ${oiHit.call_oi}`}
                          />
                          <span
                            className="w-1 bg-[#2F6647]"
                            style={{ height: `${Math.round((oiHit.put_oi / maxOi) * 24)}px` }}
                            title={`PE OI: ${oiHit.put_oi}`}
                          />
                        </div>
                      )}
                      <div
                        className={`w-full rounded-t-sm ${bar.pnl >= 0 ? 'bg-[#2F6647]' : 'bg-[#B83B3B]'} ${
                          inspectedBar.strike === bar.strike ? 'opacity-100' : 'opacity-70'
                        }`}
                        style={{ height: `${pct}px` }}
                        title={`${bar.strike}: ${formatINR(bar.pnl)}`}
                      />
                      <span className="text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                        {String(bar.strike).slice(-3)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-2">
              Modeled estimate at expiry excluding brokerage, STT, slippage, and margin. Research only.
            </p>
          </>
        )}
      </Panel>

      {/* 4-Week Expiry Multi-AI Debate */}
      <Panel>
        <SectionHeading
          title="4-Week Expiry Multi-AI Debate (Bull / Bear / Judge)"
          subtitle="Runs Bull strategist, Bear risk officer, and Judge verdict on your live Nifty options data or simulator"
          action={
            <button
              type="button"
              onClick={runOptionsMultiAIDebate}
              disabled={debateLoading}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60"
            >
              <Bot className="w-3.5 h-3.5" />
              {debateLoading ? 'Debating Expiry...' : 'Run 3-AI Expiry Debate'}
            </button>
          }
        />
        {debateOut ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
            <div className="p-3.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]">
              <h4 className="font-semibold text-[#2F6647] dark:text-[#57B67D] uppercase mb-1.5">Bull / Pinning Case</h4>
              <div className="whitespace-pre-wrap leading-relaxed">{debateOut.bull}</div>
            </div>
            <div className="p-3.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]">
              <h4 className="font-semibold text-[#B83B3B] dark:text-[#EA7373] uppercase mb-1.5">Bear / Tail Risk</h4>
              <div className="whitespace-pre-wrap leading-relaxed">{debateOut.bear}</div>
            </div>
            <div className="p-3.5 rounded-lg border border-[#192231]/20 dark:border-[#27354A] bg-white dark:bg-[#131C2B]">
              <h4 className="font-semibold text-[#192231] dark:text-[#EEF2F7] uppercase mb-1.5">Neutral Judge Verdict</h4>
              <div className="whitespace-pre-wrap leading-relaxed">{debateOut.judge}</div>
            </div>
          </div>
        ) : (
          <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
            Click Run 3-AI Expiry Debate above to stress-test your current Nifty expiry outlook and butterfly strikes.
          </p>
        )}
      </Panel>
    </div>
  );
}
