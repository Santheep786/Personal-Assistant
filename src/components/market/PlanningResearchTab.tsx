import React, { useState } from 'react';
import { Calculator, Compass, Layers, ShieldCheck, Sparkles } from 'lucide-react';
import type { StockDataRow } from '../../types/ledger';
import { formatINR, formatINRShort } from '../../lib/ledgerMath';
import { Panel, SectionHeading } from '../ui';
import { apiFetch } from '../../lib/apiClient';

const REFERENCE_ETFS = [
  { symbol: 'NIFTYBEES', name: 'Nippon India ETF Nifty 50 BeES', category: 'Large Cap Core', er: '0.04%', liquidity: 'High', role: 'Core market beta' },
  { symbol: 'JUNIORBEES', name: 'Nippon India ETF Nifty Next 50', category: 'Large/Mid Growth', er: '0.15%', liquidity: 'High', role: 'Growth satellite' },
  { symbol: 'BANKBEES', name: 'Nippon India ETF Bank BeES', category: 'Sectoral Financials', er: '0.19%', liquidity: 'Very High', role: 'Tactical financials' },
  { symbol: 'ITBEES', name: 'Nippon India ETF Nifty IT', category: 'Sectoral Tech', er: '0.22%', liquidity: 'Medium', role: 'Export / IT exposure' },
  { symbol: 'MID150BEES', name: 'Nippon India ETF Midcap 150', category: 'Mid Cap', er: '0.21%', liquidity: 'Medium', role: 'Domestic mid-cap compounding' },
  { symbol: 'GOLDBEES', name: 'Nippon India ETF Gold BeES', category: 'Commodity Hedge', er: '0.79%', liquidity: 'Very High', role: 'Inflation & equity drawdown hedge' },
  { symbol: 'LIQUIDBEES', name: 'Nippon India ETF Liquid BeES', category: 'Cash / T-Bill', er: '0.65%', liquidity: 'Very High', role: 'Dry powder / margin collateral' },
  { symbol: 'MON100', name: 'Motilal Oswal Nasdaq 100 ETF', category: 'International US Tech', er: '0.58%', liquidity: 'Medium', role: 'Geographic USD diversification' },
];

export function PlanningResearchTab({ stockData }: { stockData: StockDataRow[] }) {
  // 1. Portfolio Allocation Engine
  const [allocCapital, setAllocCapital] = useState('');
  const [allocRisk, setAllocRisk] = useState('Moderate');
  const [allocHorizon, setAllocHorizon] = useState('5+ Years');
  const [allocGoal, setAllocGoal] = useState('');
  const [allocOut, setAllocOut] = useState('');
  const [allocLoading, setAllocLoading] = useState(false);

  // 2. SIP Optimizer & Goal Planner
  const [sipMonthly, setSipMonthly] = useState('');
  const [sipReturn, setSipReturn] = useState('');
  const [sipStepUp, setSipStepUp] = useState('');
  const [sipYears, setSipYears] = useState('');
  const [sipTarget, setSipTarget] = useState('');

  // 3. Risk & Position Sizing Calculator
  const [acctCapital, setAcctCapital] = useState('');
  const [riskPct, setRiskPct] = useState('');
  const [entryPrice, setEntryPrice] = useState('');
  const [stopPrice, setStopPrice] = useState('');
  const [winRate, setWinRate] = useState('');

  // 4. SMC Structure Analysis
  const [smcSymbol, setSmcSymbol] = useState(stockData[0]?.symbol || '');
  const [smcOut, setSmcOut] = useState('');
  const [smcLoading, setSmcLoading] = useState(false);

  // Compute deterministic SIP table year-by-year only when user enters values
  const yearsCount = Math.max(0, Math.min(40, Number(sipYears) || 0));
  const annualR = Math.max(-0.99, (Number(sipReturn) || 0) / 100);
  const monthlyR = annualR / 12;
  const stepUpRate = Math.max(-0.99, (Number(sipStepUp) || 0) / 100);
  let sipInvested = 0;
  let sipCorpus = 0;
  let currMonthly = Math.max(0, Number(sipMonthly) || 0);
  const sipYearlyRows: Array<{ year: number; monthly: number; invested: number; corpus: number; gain: number }> = [];
  if (currMonthly > 0 && yearsCount > 0) {
    for (let yr = 1; yr <= yearsCount; yr++) {
      for (let m = 0; m < 12; m++) {
        sipInvested += currMonthly;
        sipCorpus = (sipCorpus + currMonthly) * (1 + monthlyR);
      }
      sipYearlyRows.push({
        year: yr,
        monthly: Math.round(currMonthly),
        invested: Math.round(sipInvested),
        corpus: Math.round(sipCorpus),
        gain: Math.round(sipCorpus - sipInvested),
      });
      currMonthly = currMonthly * (1 + stepUpRate);
    }
  }
  const targetNum = Number(sipTarget) || 0;
  const goalDiff = sipCorpus - targetNum;

  // Compute deterministic Position Sizing
  const capNum = Math.max(0, Number(acctCapital) || 0);
  const rPct = Math.max(0, Number(riskPct) || 0);
  const riskAmt = capNum * (rPct / 100);
  const ent = Number(entryPrice) || 0;
  const stp = Number(stopPrice) || 0;
  const riskPerShare = ent > 0 && stp > 0 ? Math.abs(ent - stp) : 0;
  const posShares = riskPerShare > 0 ? Math.floor(riskAmt / riskPerShare) : 0;
  const posValue = posShares * ent;
  const hasTargets = ent > 0 && stp > 0 && ent !== stp;
  const target1R = ent > stp ? ent + riskPerShare : ent - riskPerShare;
  const target2R = ent > stp ? ent + 2 * riskPerShare : ent - 2 * riskPerShare;
  const target3R = ent > stp ? ent + 3 * riskPerShare : ent - 3 * riskPerShare;
  const wrRaw = Number(winRate) || 0;
  const wr = wrRaw > 0 ? Math.max(0.05, Math.min(0.95, wrRaw / 100)) : 0;
  const kellyPct = wr > 0 ? Math.max(0, (wr - (1 - wr) / 2) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Row 1: Allocation Engine + Risk Position Sizer */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel>
          <SectionHeading
            title="Portfolio Allocation Engine"
            subtitle="Suggests strategic Equity / Index / Debt / Gold split via Gemini AI"
            action={<Compass className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
          />
          <div className="grid grid-cols-2 gap-3 text-xs mb-3">
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Capital (INR)</span>
              <input type="number" value={allocCapital} onChange={(e) => setAllocCapital(e.target.value)} placeholder="e.g. 1000000" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
            </label>
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Risk Appetite</span>
              <select value={allocRisk} onChange={(e) => setAllocRisk(e.target.value)} className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]">
                <option value="Conservative">Conservative</option>
                <option value="Moderate">Moderate</option>
                <option value="Growth">Growth</option>
                <option value="Aggressive">Aggressive</option>
              </select>
            </label>
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Horizon</span>
              <select value={allocHorizon} onChange={(e) => setAllocHorizon(e.target.value)} className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]">
                <option value="1-3 Years">1-3 Years</option>
                <option value="3-5 Years">3-5 Years</option>
                <option value="5+ Years">5+ Years</option>
                <option value="10+ Years">10+ Years</option>
              </select>
            </label>
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Primary Goal</span>
              <input value={allocGoal} onChange={(e) => setAllocGoal(e.target.value)} placeholder="e.g. Wealth Compounding" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
            </label>
          </div>
          <button
            type="button"
            disabled={allocLoading || !Number(allocCapital)}
            onClick={async () => {
              setAllocLoading(true);
              try {
                const res = await apiFetch('/api/ai', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    system: 'You are an Indian asset allocation planner. Provide clear INR allocations across Large-Cap Index ETFs, Mid/Flexi Equity, Gold Hedge, and Debt/Liquid buffers. Educational research only.',
                    prompt: `Capital: ₹${allocCapital}, Risk: ${allocRisk}, Horizon: ${allocHorizon}, Goal: ${allocGoal || 'Long-term wealth compounding'}. Produce a concise % + INR table and rebalancing rule.`,
                  }),
                });
                const json = (await res.json()) as { text?: string; error?: string };
                setAllocOut(json.text || json.error || '');
              } finally {
                setAllocLoading(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {allocLoading ? 'Building Allocation...' : 'Run Allocation Engine'}
          </button>
          {allocOut && (
            <div className="mt-3 p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-xs whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto">
              {allocOut}
            </div>
          )}
        </Panel>

        <Panel>
          <SectionHeading
            title="Risk Dashboard & Position Sizing Calculator"
            subtitle="Deterministic R-multiple sizing (Shares = Risk Amount / |Entry - Stop|)"
            action={<ShieldCheck className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
          />
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs mb-4">
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Account Capital</span>
              <input type="number" value={acctCapital} onChange={(e) => setAcctCapital(e.target.value)} placeholder="e.g. 500000" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
            </label>
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Risk / Trade (%)</span>
              <input type="number" step="0.25" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} placeholder="e.g. 1" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
            </label>
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Hist. Win Rate %</span>
              <input type="number" min="10" max="90" value={winRate} onChange={(e) => setWinRate(e.target.value)} placeholder="e.g. 50" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
            </label>
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Entry Price</span>
              <input type="number" step="0.5" value={entryPrice} onChange={(e) => setEntryPrice(e.target.value)} placeholder="Entry" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
            </label>
            <label>
              <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Stop Loss</span>
              <input type="number" step="0.5" value={stopPrice} onChange={(e) => setStopPrice(e.target.value)} placeholder="Stop" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
            </label>
            <div className="p-2 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A]">
              <span className="text-[#535E70] dark:text-[#A6B3C6] block">Half-Kelly (2R)</span>
              <strong className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">{wr > 0 ? `${(kellyPct / 2).toFixed(1)}% cap` : '—'}</strong>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-xs font-mono-num">
            <div><span className="text-[#535E70] dark:text-[#A6B3C6] block font-sans">Max Risk</span><strong>{formatINR(riskAmt)}</strong></div>
            <div><span className="text-[#535E70] dark:text-[#A6B3C6] block font-sans">Shares to Size</span><strong className="text-[#2F6647] dark:text-[#57B67D]">{posShares} qty</strong></div>
            <div><span className="text-[#535E70] dark:text-[#A6B3C6] block font-sans">Position Value</span><strong>{formatINRShort(posValue)}</strong></div>
            <div><span className="text-[#535E70] dark:text-[#A6B3C6] block font-sans">1R / 2R / 3R</span><strong>{hasTargets ? `${target1R.toFixed(0)} / ${target2R.toFixed(0)} / ${target3R.toFixed(0)}` : '—'}</strong></div>
          </div>
        </Panel>
      </div>

      {/* SIP Optimizer & Step-Up Projection */}
      <Panel>
        <SectionHeading
          title="SIP Optimizer & Goal Step-Up Planner"
          subtitle={
            sipYearlyRows.length > 0
              ? `Projected Final Corpus: ${formatINRShort(sipCorpus)}${targetNum > 0 ? ` (${goalDiff >= 0 ? `Surplus +${formatINRShort(goalDiff)}` : `Shortfall ${formatINRShort(Math.abs(goalDiff))}`})` : ''}`
              : 'Enter monthly SIP amount, expected return %, and tenure to project your corpus'
          }
          action={<Calculator className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
        />
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs mb-4">
          <label>
            <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Monthly SIP (INR)</span>
            <input type="number" step="500" value={sipMonthly} onChange={(e) => setSipMonthly(e.target.value)} placeholder="e.g. 15000" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
          </label>
          <label>
            <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Exp. Return % p.a.</span>
            <input type="number" step="0.5" value={sipReturn} onChange={(e) => setSipReturn(e.target.value)} placeholder="e.g. 12" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
          </label>
          <label>
            <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Annual Step-Up %</span>
            <input type="number" step="1" value={sipStepUp} onChange={(e) => setSipStepUp(e.target.value)} placeholder="0" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
          </label>
          <label>
            <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Tenure (Years)</span>
            <input type="number" min="1" max="40" value={sipYears} onChange={(e) => setSipYears(e.target.value)} placeholder="e.g. 12" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
          </label>
          <label>
            <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6] block mb-1">Target Goal (INR)</span>
            <input type="number" step="50000" value={sipTarget} onChange={(e) => setSipTarget(e.target.value)} placeholder="Optional" className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
          </label>
        </div>

        {sipYearlyRows.length === 0 ? (
          <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] py-3">
            Enter a monthly SIP amount and tenure above to generate the projection table.
          </p>
        ) : (
          <div className="overflow-x-auto max-h-64">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-[#535E70] dark:text-[#A6B3C6]">
                  <th className="py-1.5 pr-3">Year</th>
                  <th className="py-1.5 pr-3 text-right">Monthly SIP</th>
                  <th className="py-1.5 pr-3 text-right">Total Invested</th>
                  <th className="py-1.5 pr-3 text-right">Est. Wealth Gain</th>
                  <th className="py-1.5 text-right">Projected Corpus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] font-mono-num">
                {sipYearlyRows.map((row) => (
                  <tr key={row.year}>
                    <td className="py-1.5 pr-3 font-semibold">Yr {row.year}</td>
                    <td className="py-1.5 pr-3 text-right">{formatINR(row.monthly)}</td>
                    <td className="py-1.5 pr-3 text-right">{formatINR(row.invested)}</td>
                    <td className="py-1.5 pr-3 text-right text-[#2F6647] dark:text-[#57B67D]">{formatINR(row.gain)}</td>
                    <td className="py-1.5 text-right font-semibold">{formatINR(row.corpus)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* ETF Research Matrix & SMC Analysis */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2">
          <SectionHeading title="ETF Research & Comparison Matrix" subtitle="Core Indian & Global ETF benchmarks by expense ratio & liquidity" />
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-[#535E70] dark:text-[#A6B3C6]">
                  <th className="py-2 pr-3">Symbol</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3 text-right">Expense Ratio</th>
                  <th className="py-2 pr-3">Liquidity</th>
                  <th className="py-2">Portfolio Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                {REFERENCE_ETFS.map((e) => (
                  <tr key={e.symbol}>
                    <td className="py-2 pr-3 font-semibold text-[#192231] dark:text-[#EEF2F7]">{e.symbol}</td>
                    <td className="py-2 pr-3 text-[#535E70] dark:text-[#A6B3C6]">{e.category}</td>
                    <td className="py-2 pr-3 text-right font-mono-num">{e.er}</td>
                    <td className="py-2 pr-3">{e.liquidity}</td>
                    <td className="py-2 text-[#535E70] dark:text-[#A6B3C6]">{e.role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="h-fit">
          <SectionHeading
            title="SMC Structure Analysis"
            subtitle="Order blocks, BOS/CHOCH & liquidity sweep checklist"
            action={<Layers className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
          />
          <div className="flex gap-2 mb-3">
            <input
              value={smcSymbol}
              onChange={(e) => setSmcSymbol(e.target.value.toUpperCase())}
              placeholder="Enter symbol"
              className="flex-1 px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs uppercase"
            />
            <button
              type="button"
              disabled={smcLoading || !smcSymbol.trim()}
              onClick={async () => {
                setSmcLoading(true);
                const snap = stockData.find((s) => s.symbol.toUpperCase() === smcSymbol.trim().toUpperCase()) || null;
                try {
                  const res = await apiFetch('/api/ai', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      system: 'You are a technical market structure (SMC) researcher. Evaluate Market Structure (BOS/CHOCH), Liquidity Sweep, FVG, and Order Block checklist strictly using the provided StockData snapshot; explicitly state when intraday OHLC is not provided.',
                      prompt: `Symbol: ${smcSymbol}\nSnapshot: ${JSON.stringify(snap)}`,
                    }),
                  });
                  const json = (await res.json()) as { text?: string; error?: string };
                  setSmcOut(json.text || json.error || '');
                } finally {
                  setSmcLoading(false);
                }
              }}
              className="px-3.5 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60"
            >
              {smcLoading ? 'Running...' : 'Analyze SMC'}
            </button>
          </div>
          {smcOut && (
            <div className="p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-xs whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
              {smcOut}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
