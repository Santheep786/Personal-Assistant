import React, { useEffect, useState } from 'react';
import { Activity, Bot, Plus, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import type { LedgerState } from '../../types/ledger';
import { bondValuation, chitValuation, dedupePortfolioHoldings, etfValuation, formatINR, formatINRShort, mfValuation, stockValuation } from '../../lib/ledgerMath';
import { ConfirmModal, EmptyState, MetricTile, Panel, SectionHeading } from '../ui';
import { apiFetch } from '../../lib/apiClient';

interface QuantHolding {
  id: string;
  account: string;
  symbol: string;
  name: string;
  asset_type: string;
  quantity: number;
  average_cost: number;
  current_price: number | null;
  sector?: string;
}

interface StockHealthDimension {
  name: string;
  score: number | null;
}

interface StockHealthRow {
  symbol: string;
  quantity: number;
  average_cost: number;
  market_data_status: string;
  market_data_price: number | null;
  day_change_pct: number | null;
  live_market_value: number | null;
  live_unrealized_pnl: number | null;
  data_source: string;
  availability_note: string;
  technical_health?: {
    status: string;
    overall_score?: number;
    reason?: string;
    dimensions?: StockHealthDimension[];
  };
}

export function PortfolioHealthTab({
  state,
  upstoxConnected,
}: {
  state: LedgerState;
  upstoxConnected: boolean;
}) {
  const [quantHoldings, setQuantHoldings] = useState<QuantHolding[]>([]);
  const [qSym, setQSym] = useState('');
  const [qQty, setQQty] = useState('');
  const [qAvg, setQAvg] = useState('');
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState('');
  const [deleteHoldingTarget, setDeleteHoldingTarget] = useState<QuantHolding | null>(null);
  const [healthRows, setHealthRows] = useState<StockHealthRow[]>([]);
  const [swingMultiplier, setSwingMultiplier] = useState<number>(() => {
    const saved = Number(localStorage.getItem('market.swingVolMultiplier'));
    return Number.isFinite(saved) && saved >= 1.3 && saved <= 1.6 ? saved : 1.45;
  });
  const [healthSubTab, setHealthSubTab] = useState<'trend' | 'drawdown'>('trend');

  const [aiPrompt, setAiPrompt] = useState('');
  const [aiAnalysis, setAiAnalysis] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  const loadQuantPortfolio = async () => {
    try {
      const r = await apiFetch('/api/quant-portfolio');
      if (r.ok) {
        const d = (await r.json()) as { holdings?: QuantHolding[] };
        setQuantHoldings(Array.isArray(d.holdings) ? d.holdings : []);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadQuantPortfolio();
  }, []);

  const runStockHealthCheck = async () => {
    setHealthLoading(true);
    setHealthError('');
    try {
      const positions = [
        ...quantHoldings.map((h) => ({
          symbol: h.symbol,
          name: h.name,
          asset_type: h.asset_type || 'stock',
          quantity: h.quantity,
          average_cost: h.average_cost,
          current_price: h.current_price,
        })),
        ...dedupePortfolioHoldings(state.portfolio).map((p) => ({
          symbol: p.symbol,
          name: p.name,
          asset_type: 'stock',
          quantity: p.quantity,
          average_cost: p.avgCost,
          current_price: p.livePrice,
        })),
        ...state.mfPortfolio.map((m) => ({
          symbol: m.schemeCode || m.name,
          name: m.name,
          asset_type: 'mutual_fund',
          quantity: m.units,
          average_cost: m.avgCost,
          nav_price: m.livePrice,
          nav_date: m.valuationDate,
          invested_amount: m.invested,
        })),
      ];
      // Deduplicate by symbol cleanly
      const seen = new Set<string>();
      const uniquePositions = positions.filter((p) => {
        const key = `${p.asset_type}:${p.symbol}`.toUpperCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      const r = await apiFetch('/api/quant-portfolio/stock-health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positions: uniquePositions, swingMultiplier }),
      });
      const json = (await r.json()) as { positions?: StockHealthRow[]; error?: string };
      if (!r.ok) throw new Error(json.error || 'Health check failed');
      setHealthRows(Array.isArray(json.positions) ? json.positions : []);
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Health check error');
    } finally {
      setHealthLoading(false);
    }
  };

  const cleanStocks = dedupePortfolioHoldings(state.portfolio);
  const unifiedRows = [
    ...cleanStocks.map((p) => {
      const v = stockValuation(p);
      return { kind: 'Equity', name: p.symbol, invested: v.invested, value: v.marketValue, pnl: v.pnl };
    }),
    ...state.mfPortfolio.map((m) => {
      const v = mfValuation(m, state.transactions);
      return { kind: 'Mutual Fund', name: m.name, invested: v.invested, value: v.marketValue, pnl: v.pnl };
    }),
    ...state.etfPortfolio.map((e) => {
      const v = etfValuation(e);
      return { kind: 'ETF', name: e.symbol, invested: v.invested, value: v.marketValue, pnl: v.pnl };
    }),
    ...(state.bonds || []).map((b) => {
      const v = bondValuation(b, state.transactions);
      return { kind: 'Bond', name: b.name, invested: v.invested, value: v.marketValue, pnl: v.pnl };
    }),
    ...(state.chitFunds || []).map((c) => {
      const v = chitValuation(c, state.transactions);
      return { kind: 'Chit Fund', name: c.name, invested: v.invested, value: v.marketValue, pnl: v.pnl };
    }),
  ].sort((a, b) => b.value - a.value);
  const totalInv = unifiedRows.reduce((s, r) => s + r.invested, 0);
  const totalVal = unifiedRows.reduce((s, r) => s + r.value, 0);
  const totalPnl = totalVal - totalInv;

  const maxSingleWeight = totalVal > 0
    ? Math.max(...unifiedRows.map((r) => (r.value / totalVal) * 100), 0)
    : 0;
  const diversificationScore = unifiedRows.length > 0 && totalVal > 0
    ? Math.max(15, Math.min(100, Math.round(115 - maxSingleWeight * 1.4)))
    : 0;
  const scoredHealth = healthRows.filter((r) => r.technical_health?.overall_score != null);
  const trendScore = scoredHealth.length
    ? Math.round(
        scoredHealth.reduce((s, r) => s + Number(r.technical_health?.overall_score || 0) * 10, 0) /
          scoredHealth.length
      )
    : state.stockData.length > 0
      ? Math.min(85, Math.round((state.stockData.filter((s) => s.stage2).length / state.stockData.length) * 100))
      : 0;
  const momentumScore = state.stockData.length > 0
    ? Math.min(95, Math.round((state.stockData.filter((s) => s.momentum).length / state.stockData.length) * 100))
    : 0;
  const qualityScore = state.stockData.length > 0
    ? Math.min(95, Math.round((state.stockData.filter((s) => s.roe >= 15 && s.fcfPositive).length / state.stockData.length) * 100))
    : 0;
  const drawdownSafety = unifiedRows.length > 0 && totalVal > 0
    ? Math.max(20, Math.min(95, Math.round(90 - Math.max(0, maxSingleWeight - 20) * 1.2)))
    : 0;

  const axes = [
    { label: 'Trend', val: trendScore },
    { label: 'Momentum', val: momentumScore },
    { label: 'Diversification', val: diversificationScore },
    { label: 'Quality', val: qualityScore },
    { label: 'Drawdown Guard', val: drawdownSafety },
  ];

  const cx = 110;
  const cy = 110;
  const maxR = 76;
  const polygonPoints = axes
    .map((ax, i) => {
      const angle = (Math.PI * 2 * i) / axes.length - Math.PI / 2;
      const r = (ax.val / 100) * maxR;
      return `${(cx + r * Math.cos(angle)).toFixed(1)},${(cy + r * Math.sin(angle)).toFixed(1)}`;
    })
    .join(' ');

  const runCustomPortfolioAI = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiLoading(true);
    try {
      const payload = {
        unifiedTotals: { totalInv, totalVal, totalPnl, holdingsCount: unifiedRows.length },
        topPositions: unifiedRows.slice(0, 12),
        quantWatchHoldings: quantHoldings,
        healthRows: healthRows.slice(0, 10),
        radarScores: axes,
      };
      const res = await apiFetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system:
            'You are a portfolio risk & asset-quality analyst. Evaluate concentration, diversification, drawdown risks, and missing data boundaries strictly from the provided portfolio metrics. Never give automated order instructions.',
          prompt: `Portfolio snapshot:\n${JSON.stringify(payload)}\n\nUser focus: ${aiPrompt.trim() || 'Give a comprehensive portfolio health & rebalancing review.'}`,
        }),
      });
      const json = (await res.json()) as { text?: string; error?: string };
      setAiAnalysis(json.text || json.error || 'No analysis returned.');
    } catch {
      setAiAnalysis('Could not run portfolio AI analysis right now.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <MetricTile label="Unified Portfolio Value" value={formatINRShort(totalVal)} meta={`Invested ${formatINRShort(totalInv)}`} />
        <MetricTile
          label="Unrealized P&L"
          value={formatINRShort(totalPnl)}
          tone={totalPnl >= 0 ? 'positive' : 'negative'}
          meta={totalInv > 0 ? `${((totalPnl / totalInv) * 100).toFixed(1)}% overall` : '—'}
        />
        <MetricTile label="Quant Watchlist Holdings" value={String(quantHoldings.length)} meta="Tracked in Quant DB" />
        <MetricTile label="Max Single-Asset Weight" value={`${maxSingleWeight.toFixed(1)}%`} tone={maxSingleWeight > 35 ? 'warning' : 'positive'} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel>
          <SectionHeading title="Portfolio Health Radar" subtitle="5-axis structure & risk balance" />
          <div className="flex flex-col items-center">
            <svg viewBox="0 0 220 220" className="w-56 h-56" aria-label="Portfolio health radar chart">
              {[25, 50, 75, 100].map((ring) => (
                <circle
                  key={ring}
                  cx={cx}
                  cy={cy}
                  r={(ring / 100) * maxR}
                  fill="none"
                  className="stroke-[#E4DDD0] dark:stroke-[#27354A]"
                  strokeDasharray="3 3"
                />
              ))}
              {axes.map((ax, i) => {
                const angle = (Math.PI * 2 * i) / axes.length - Math.PI / 2;
                const x2 = cx + maxR * Math.cos(angle);
                const y2 = cy + maxR * Math.sin(angle);
                const lx = cx + (maxR + 18) * Math.cos(angle);
                const ly = cy + (maxR + 18) * Math.sin(angle);
                return (
                  <g key={ax.label}>
                    <line x1={cx} y1={cy} x2={x2} y2={y2} className="stroke-[#D6CEC0] dark:stroke-[#32435C]" strokeWidth="1" />
                    <text
                      x={lx}
                      y={ly}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      className="fill-[#535E70] dark:fill-[#A6B3C6] text-[8px] font-semibold"
                    >
                      {ax.label}
                    </text>
                  </g>
                );
              })}
              <polygon
                points={polygonPoints}
                fill="rgba(47, 102, 71, 0.25)"
                stroke="#2F6647"
                strokeWidth="2"
              />
            </svg>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs mt-2 w-full">
              {axes.map((ax) => (
                <div key={ax.label} className="flex justify-between font-mono-num">
                  <span className="text-[#535E70] dark:text-[#A6B3C6]">{ax.label}</span>
                  <strong className="text-[#192231] dark:text-[#EEF2F7]">{ax.val}</strong>
                </div>
              ))}
            </div>
          </div>
        </Panel>

        <Panel className="lg:col-span-2 space-y-4">
          <SectionHeading
            title="Live Holding Technical Health & Volatility Guard"
            subtitle={upstoxConnected ? 'Queries Upstox daily candles per holding; missing data stays N/A' : 'Connect Upstox for live candle technicals; unavailable fields never fabricate scores'}
            action={
              <div className="flex items-center gap-2">
                <div className="inline-flex p-0.5 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-md text-[11px]">
                  <button
                    type="button"
                    onClick={() => setHealthSubTab('trend')}
                    className={`px-2.5 py-1 rounded ${healthSubTab === 'trend' ? 'bg-white dark:bg-[#131C2B] font-semibold' : ''}`}
                  >
                    Trend
                  </button>
                  <button
                    type="button"
                    onClick={() => setHealthSubTab('drawdown')}
                    className={`px-2.5 py-1 rounded ${healthSubTab === 'drawdown' ? 'bg-white dark:bg-[#131C2B] font-semibold' : ''}`}
                  >
                    Drawdown
                  </button>
                </div>
                <button
                  type="button"
                  onClick={runStockHealthCheck}
                  disabled={healthLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${healthLoading ? 'animate-spin' : ''}`} />
                  {healthLoading ? 'Scanning...' : 'Scan Stock Health'}
                </button>
              </div>
            }
          />

          <div className="p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#B87914] dark:text-[#E7A83B]" />
              <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Swing Volatility Guard Multiplier:</span>
              <span className="font-mono-num font-bold text-[#2F6647] dark:text-[#57B67D]">{swingMultiplier.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min="1.3"
              max="1.6"
              step="0.05"
              value={swingMultiplier}
              onChange={(e) => {
                const v = Number(e.target.value);
                setSwingMultiplier(v);
                localStorage.setItem('market.swingVolMultiplier', String(v));
              }}
              className="w-48 accent-[#2F6647]"
            />
          </div>

          {healthError && <p className="text-xs text-[#B83B3B] dark:text-[#EA7373]">{healthError}</p>}

          {healthRows.length === 0 ? (
            <EmptyState
              title="Run Technical Stock Health Scan"
              description="Click Scan Stock Health above to check Trend, Momentum, Relative Strength, and Drawdown across your Equity, MF, and Quant holdings."
              actionLabel="Run Scan"
              onAction={runStockHealthCheck}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-[#535E70] dark:text-[#A6B3C6]">
                    <th className="py-2 pr-3">Symbol</th>
                    <th className="py-2 pr-3 text-right">Qty</th>
                    <th className="py-2 pr-3 text-right">Avg / Live</th>
                    {healthSubTab === 'trend' ? (
                      <>
                        <th className="py-2 pr-3 text-right">Trend · Mom</th>
                        <th className="py-2 pr-3">Availability / Status</th>
                      </>
                    ) : (
                      <>
                        <th className="py-2 pr-3 text-right">Drawdown Score</th>
                        <th className="py-2 pr-3 text-right">Unrealized P&L</th>
                      </>
                    )}
                    <th className="py-2 text-right">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                  {healthRows.map((row) => {
                    const dims = row.technical_health?.dimensions || [];
                    const tr = dims.find((d) => d.name === 'Trend')?.score;
                    const mom = dims.find((d) => d.name === 'Momentum')?.score;
                    const dd = dims.find((d) => d.name === 'Drawdown')?.score;
                    return (
                      <tr key={row.symbol}>
                        <td className="py-2 pr-3 font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          {row.symbol}
                          <span className="block text-[10px] font-normal text-[#535E70] dark:text-[#A6B3C6]">{row.data_source}</span>
                        </td>
                        <td className="py-2 pr-3 text-right font-mono-num">{row.quantity}</td>
                        <td className="py-2 pr-3 text-right font-mono-num">
                          {formatINR(row.average_cost)} / {row.market_data_price != null ? formatINR(row.market_data_price) : 'N/A'}
                        </td>
                        {healthSubTab === 'trend' ? (
                          <>
                            <td className="py-2 pr-3 text-right font-mono-num">
                              {tr != null ? `${tr}/10` : 'N/A'} · {mom != null ? `${mom}/10` : 'N/A'}
                            </td>
                            <td className="py-2 pr-3 text-[#535E70] dark:text-[#A6B3C6]">
                              {row.technical_health?.reason || row.availability_note}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="py-2 pr-3 text-right font-mono-num">{dd != null ? `${dd}/10` : 'N/A'}</td>
                            <td className={`py-2 pr-3 text-right font-mono-num font-semibold ${(row.live_unrealized_pnl ?? 0) >= 0 ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'}`}>
                              {row.live_unrealized_pnl != null ? formatINR(row.live_unrealized_pnl) : 'N/A'}
                            </td>
                          </>
                        )}
                        <td className="py-2 text-right font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          {row.technical_health?.overall_score != null ? `${row.technical_health.overall_score}/10` : 'N/A'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel>
          <SectionHeading
            title="Quant Watchlist & Holdings (/api/quant-portfolio)"
            subtitle="Local JSON store positions used for stock-health & screener evaluations"
            action={<Activity className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
          />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!qSym.trim()) return;
              const r = await apiFetch('/api/quant-portfolio/holdings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  symbol: qSym.trim().toUpperCase(),
                  quantity: Number(qQty) || 0,
                  average_cost: Number(qAvg) || 0,
                }),
              });
              if (r.ok) {
                setQSym('');
                setQQty('');
                setQAvg('');
                await loadQuantPortfolio();
              }
            }}
            className="flex flex-wrap gap-2 mb-4"
          >
            <input required value={qSym} onChange={(e) => setQSym(e.target.value)} placeholder="Symbol (RELIANCE)" className="w-32 px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs uppercase" />
            <input required type="number" step="0.01" value={qQty} onChange={(e) => setQQty(e.target.value)} placeholder="Qty" className="w-24 px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input required type="number" step="0.01" value={qAvg} onChange={(e) => setQAvg(e.target.value)} placeholder="Avg Cost" className="w-28 px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <button type="submit" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold">
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </form>
          {quantHoldings.length === 0 ? (
            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">No Quant watchlist entries yet. Add a holding above to store it locally.</p>
          ) : (
            <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
              {quantHoldings.map((h) => (
                <div key={h.id} className="py-2 flex items-center justify-between">
                  <div>
                    <strong className="text-[#192231] dark:text-[#EEF2F7]">{h.symbol}</strong>
                    <span className="ml-2 font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                      {h.quantity} shares @ {formatINR(h.average_cost)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeleteHoldingTarget(h)}
                    className="p-1 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                    aria-label={`Remove ${h.symbol}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel>
          <SectionHeading
            title="Custom AI Portfolio Analyser"
            subtitle="Reviews unified Equities + MF + ETF + Bonds concentration & risk"
            action={<Bot className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
          />
          <form onSubmit={runCustomPortfolioAI} className="space-y-3">
            <input
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="Optional question (e.g. Check IT sector concentration & rebalancing needs)"
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
            />
            <button type="submit" disabled={aiLoading} className="px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60">
              {aiLoading ? 'Analyzing Portfolio...' : 'Run AI Portfolio Audit'}
            </button>
          </form>
          {aiAnalysis && (
            <div className="mt-3 p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-xs text-[#192231] dark:text-[#EEF2F7] whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
              {aiAnalysis}
            </div>
          )}
        </Panel>
      </div>

      <Panel>
        <SectionHeading title={`Unified Household Holdings (${unifiedRows.length})`} subtitle="Combined view of Stocks, Mutual Funds, ETFs, Bonds & Chit Funds" />
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-[#535E70] dark:text-[#A6B3C6]">
                <th className="py-2 pr-3">Instrument</th>
                <th className="py-2 pr-3">Asset Class</th>
                <th className="py-2 pr-3 text-right">Invested</th>
                <th className="py-2 pr-3 text-right">Current Value</th>
                <th className="py-2 pr-3 text-right">Weight</th>
                <th className="py-2 text-right">P&L</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
              {unifiedRows.map((row, idx) => {
                const weight = totalVal > 0 ? (row.value / totalVal) * 100 : 0;
                return (
                  <tr key={`${row.kind}-${row.name}-${idx}`}>
                    <td className="py-2 pr-3 font-semibold text-[#192231] dark:text-[#EEF2F7]">{row.name}</td>
                    <td className="py-2 pr-3 text-[#535E70] dark:text-[#A6B3C6]">{row.kind}</td>
                    <td className="py-2 pr-3 text-right font-mono-num">{formatINR(row.invested)}</td>
                    <td className="py-2 pr-3 text-right font-mono-num font-semibold">{formatINR(row.value)}</td>
                    <td className="py-2 pr-3 text-right font-mono-num">{weight.toFixed(1)}%</td>
                    <td className={`py-2 text-right font-mono-num font-semibold ${row.pnl >= 0 ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'}`}>
                      {row.pnl >= 0 ? '+' : ''}{formatINR(row.pnl)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <ConfirmModal
        open={Boolean(deleteHoldingTarget)}
        title="Remove Quant Holding?"
        message={
          deleteHoldingTarget
            ? `Please confirm: remove ${deleteHoldingTarget.symbol} (${deleteHoldingTarget.quantity} shares) from Quant Portfolio Holdings?`
            : ''
        }
        confirmLabel="Remove Holding"
        destructive
        onConfirm={async () => {
          if (deleteHoldingTarget) {
            await apiFetch(`/api/quant-portfolio/holdings/${encodeURIComponent(deleteHoldingTarget.id)}`, {
              method: 'DELETE',
            });
            await loadQuantPortfolio();
          }
          setDeleteHoldingTarget(null);
        }}
        onCancel={() => setDeleteHoldingTarget(null)}
      />
    </div>
  );
}
