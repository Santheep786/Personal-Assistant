import React, { useState } from 'react';
import { Globe, Sparkles } from 'lucide-react';
import type { StockDataRow } from '../../types/ledger';
import { MetricTile, Panel, SectionHeading } from '../ui';
import { apiFetch } from '../../lib/apiClient';

interface UpstoxQuote {
  symbol: string;
  name: string;
  exchange: string;
  livePrice: number | null;
  previousClose: number | null;
  changePct: number | null;
}

const NSE_SECTOR_NAMES = [
  'Nifty Bank',
  'Nifty IT',
  'Nifty Pharma',
  'Nifty Auto',
  'Nifty FMCG',
  'Nifty Metal',
  'Nifty Energy',
  'Nifty Realty',
  'Nifty Financial Services',
  'Nifty Media',
  'Nifty PSU Bank',
  'Nifty Private Bank',
  'Nifty Commodities',
  'Nifty Infra',
  'Nifty Consumption',
  'Nifty Healthcare',
  'Nifty Oil & Gas',
];

const GLOBAL_CENTRAL_BANKS = [
  { bank: 'RBI (MPC)', region: 'India', benchmark: 'Repo Rate', focus: 'Inflation vs growth transmission & liquidity' },
  { bank: 'US Federal Reserve', region: 'United States', benchmark: 'Fed Funds', focus: 'Treasury yields, USD strength & EM FII flows' },
  { bank: 'ECB', region: 'Eurozone', benchmark: 'Deposit Facility', focus: 'Manufacturing softness & FX carry' },
  { bank: 'Bank of Japan', region: 'Japan', benchmark: 'Policy Rate', focus: 'Yen carry-trade unwind risk' },
];

export function RegimeMacroTab({
  stockData,
  upstoxQuotes,
  upstoxConnected,
}: {
  stockData: StockDataRow[];
  upstoxQuotes: UpstoxQuote[];
  upstoxConnected: boolean;
}) {
  const [macroBrief, setMacroBrief] = useState('');
  const [macroLoading, setMacroLoading] = useState(false);
  const [macroError, setMacroError] = useState('');

  // Compute deterministic Market Regime score from supplied StockData + live Upstox Quotes
  const nifty = upstoxQuotes.find((q) => q.symbol.toLowerCase().includes('nifty 50') || q.name.toLowerCase().includes('nifty 50'));
  const vix = upstoxQuotes.find((q) => q.symbol.toLowerCase().includes('vix'));
  const avgChg = stockData.length
    ? stockData.reduce((s, r) => s + (Number(r.changePct) || 0), 0) / stockData.length
    : 0;
  const stage2Count = stockData.filter((r) => r.stage2).length;
  const momentumCount = stockData.filter((r) => r.momentum).length;
  const aboveVwapCount = stockData.filter((r) => r.aboveVwap).length;

  const hasMarketInputs = stockData.length > 0 || upstoxQuotes.length > 0;
  let regimeScore = 50;
  if (nifty?.changePct !== null && nifty?.changePct !== undefined) {
    regimeScore += nifty.changePct >= 0.4 ? 12 : nifty.changePct <= -0.5 ? -12 : 3;
  }
  if (vix?.livePrice !== null && vix?.livePrice !== undefined) {
    regimeScore += vix.livePrice < 14 ? 12 : vix.livePrice > 20 ? -15 : 4;
  }
  if (stockData.length > 0) {
    regimeScore += Math.round(((stage2Count + momentumCount) / (stockData.length * 2)) * 26 - 10);
  }
  regimeScore = Math.max(0, Math.min(100, regimeScore));
  const regimeLabel = !hasMarketInputs
    ? 'NO MARKET DATA'
    : regimeScore >= 65
      ? 'BULLISH / RISK-ON'
      : regimeScore >= 45
        ? 'CONSOLIDATION / NEUTRAL'
        : 'DEFENSIVE / RISK-OFF';

  // Aggregate sectors from StockData across standard 17-sector grid
  const bySector = stockData.reduce<Record<string, { count: number; avgChg: number; mom: number }>>((acc, row) => {
    const k = row.sector || 'Broad Market';
    if (!acc[k]) acc[k] = { count: 0, avgChg: 0, mom: 0 };
    acc[k].count += 1;
    acc[k].avgChg += Number(row.changePct) || 0;
    acc[k].mom += row.momentum ? 1 : 0;
    return acc;
  }, {});

  const sectorCards = NSE_SECTOR_NAMES.map((secName) => {
    const keyMatch = Object.keys(bySector).find((k) =>
      secName.toLowerCase().includes(k.toLowerCase().split(' ')[0]) ||
      k.toLowerCase().includes(secName.toLowerCase().replace('nifty ', ''))
    );
    const liveMatch = upstoxQuotes.find((q) =>
      q.symbol.toLowerCase().includes(secName.toLowerCase().replace('nifty ', ''))
    );
    const data = keyMatch ? bySector[keyMatch] : null;
    const chg =
      liveMatch?.changePct !== null && liveMatch?.changePct !== undefined
        ? liveMatch.changePct
        : data
          ? data.avgChg / Math.max(1, data.count)
          : null;
    return {
      name: secName,
      changePct: chg,
      source: liveMatch ? 'Upstox Live' : data ? `Sheet (${data.count})` : 'Unlinked',
    };
  });

  const generateMacroBrief = async () => {
    setMacroLoading(true);
    setMacroError('');
    try {
      const context = {
        regimeLabel,
        regimeScore: hasMarketInputs ? regimeScore : null,
        upstoxQuotes,
        stockUniverseSize: stockData.length,
        avgUniverseChangePct: Number(avgChg.toFixed(2)),
        stage2Ratio: `${stage2Count}/${stockData.length}`,
      };
      const res = await apiFetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system:
            'You are a quantitative Indian equity & macro strategist. Summarize only using the supplied metrics; explicitly note when live feed values are unavailable rather than inventing figures.',
          prompt: `Analyze current Indian market regime and sector breadth based on:\n${JSON.stringify(context)}\n\nGive 4 concise bullets: (1) Nifty & Volatility Posture, (2) Breadth & Stage-2 leadership, (3) Risk sizing posture, (4) Key macro watchpoint.`,
        }),
      });
      const json = (await res.json()) as { text?: string; error?: string };
      if (!res.ok) throw new Error(json.error || 'Macro AI failed');
      setMacroBrief(json.text || '');
    } catch (err) {
      setMacroError(err instanceof Error ? err.message : 'Unable to generate macro brief');
    } finally {
      setMacroLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <MetricTile
          label="Market Regime"
          value={regimeLabel}
          meta={hasMarketInputs ? `Score ${regimeScore} / 100` : 'Add StockData or connect Upstox'}
          tone={!hasMarketInputs ? 'default' : regimeScore >= 65 ? 'positive' : regimeScore >= 45 ? 'warning' : 'negative'}
        />
        <MetricTile
          label="Nifty 50 Spot"
          value={nifty?.livePrice != null ? nifty.livePrice.toLocaleString('en-IN') : 'Connect Upstox'}
          meta={nifty?.changePct != null ? `${nifty.changePct >= 0 ? '+' : ''}${nifty.changePct.toFixed(2)}%` : 'Index live feed'}
        />
        <MetricTile
          label="India VIX"
          value={vix?.livePrice != null ? vix.livePrice.toFixed(2) : 'Unlinked'}
          meta={vix?.livePrice != null ? (vix.livePrice < 15 ? 'Low Volatility' : 'Elevated Vol') : 'Connect Upstox for VIX'}
        />
        <MetricTile
          label="Stage-2 / Momentum Breadth"
          value={`${stage2Count} / ${stockData.length}`}
          meta={`VWAP+ ${aboveVwapCount} · Avg Chg ${avgChg >= 0 ? '+' : ''}${avgChg.toFixed(2)}%`}
        />
      </div>

      {/* Breadth & Live Quotes Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2">
          <SectionHeading
            title="17-Sector Heatmap"
            subtitle={upstoxConnected ? 'Blends Upstox index quotes with your StockData sector breadth' : 'Connect Upstox for live index feeds; showing StockData sector averages where available'}
          />
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {sectorCards.map((sec) => {
              const positive = sec.changePct !== null && sec.changePct >= 0;
              const negative = sec.changePct !== null && sec.changePct < 0;
              return (
                <div
                  key={sec.name}
                  className={`p-3 rounded-lg border text-xs ${
                    positive
                      ? 'bg-[#E9F3ED] dark:bg-[#173223] border-[#2F6647]/30'
                      : negative
                        ? 'bg-[#FCEAEA] dark:bg-[#331B1B] border-[#B83B3B]/30'
                        : 'bg-[#FAF8F3] dark:bg-[#1A2538] border-[#E4DDD0] dark:border-[#27354A]'
                  }`}
                >
                  <div className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">{sec.name}</div>
                  <div className="flex items-center justify-between mt-1 font-mono-num">
                    <span className={positive ? 'text-[#2F6647] dark:text-[#57B67D] font-semibold' : negative ? 'text-[#B83B3B] dark:text-[#EA7373] font-semibold' : 'text-[#535E70] dark:text-[#A6B3C6]'}>
                      {sec.changePct !== null ? `${sec.changePct >= 0 ? '+' : ''}${sec.changePct.toFixed(2)}%` : 'N/A'}
                    </span>
                    <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">{sec.source}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>

        <Panel className="h-fit space-y-4">
          <SectionHeading
            title="Regime Drivers & AI Brief"
            subtitle="On-demand Gemini macro readout"
            action={<Globe className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
          />
          <ul className="text-xs text-[#535E70] dark:text-[#A6B3C6] space-y-1.5">
            <li>• StockData Universe: <strong className="text-[#192231] dark:text-[#EEF2F7]">{stockData.length} tracked equities</strong></li>
            <li>• Momentum Passing: <strong className="text-[#2F6647] dark:text-[#57B67D]">{momentumCount} / {stockData.length}</strong></li>
            <li>• Stage-2 Uptrend: <strong className="text-[#2F6647] dark:text-[#57B67D]">{stage2Count} / {stockData.length}</strong></li>
            <li>• Live Broker Quote Stream: <strong>{upstoxQuotes.length > 0 ? `${upstoxQuotes.length} indices active` : 'Offline'}</strong></li>
          </ul>

          <button
            type="button"
            onClick={generateMacroBrief}
            disabled={macroLoading}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {macroLoading ? 'Generating Macro Brief...' : 'Generate AI Macro Readout'}
          </button>
          {macroError && <p className="text-xs text-[#B83B3B] dark:text-[#EA7373]">{macroError}</p>}
          {macroBrief && (
            <div className="p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-xs text-[#192231] dark:text-[#EEF2F7] whitespace-pre-wrap leading-relaxed">
              {macroBrief}
            </div>
          )}
        </Panel>
      </div>

      <Panel>
        <SectionHeading title="Global Central Banks & Macro Watchpoints" subtitle="Reference framework across RBI, Fed, ECB & BOJ affecting Indian capital flows" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {GLOBAL_CENTRAL_BANKS.map((cb) => (
            <div key={cb.bank} className="p-3 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] space-y-1">
              <div className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">{cb.bank}</div>
              <div className="text-[#2F6647] dark:text-[#57B67D] font-medium">{cb.region} · {cb.benchmark}</div>
              <p className="text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">{cb.focus}</p>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
