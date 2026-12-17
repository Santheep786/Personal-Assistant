import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Layers,
  PieChart,
  Sparkles,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type {
  BondItem,
  ChitFundItem,
  ETFItem,
  LedgerState,
  MFItem,
  PortfolioItem,
  Transaction,
} from '../../types/ledger';
import {
  bondSchedule,
  bondValuation,
  chitSchedule,
  chitValuation,
  dedupePortfolioHoldings,
  etfValuation,
  formatINR,
  formatINRShort,
  mfSchedule,
  mfValuation,
  stockValuation,
} from '../../lib/ledgerMath';

export type ChartViewTab = 'overview' | 'stocks' | 'mf' | 'chit' | 'bond';

export interface AssetSliceData {
  key: 'stocks' | 'mf' | 'etf' | 'chit' | 'bond';
  label: string;
  sublabel: string;
  count: number;
  countLabel: string;
  marketValue: number;
  invested: number;
  pnl: number;
  pnlPct: number;
  pctOfTotal: number;
  colorHex: string;
  colorHexDark: string;
  colorClass: string;
  textClass: string;
  strokeClass: string;
}

export function InvestmentPortfolioRingChart({
  slices,
  grandTotalValue,
  grandTotalPnl,
  grandTotalPnlPct,
  activeKey,
  onHoverSlice,
  onSelectSlice,
}: {
  slices: AssetSliceData[];
  grandTotalValue: number;
  grandTotalPnl: number;
  grandTotalPnlPct: number;
  activeKey: string | null;
  onHoverSlice: (key: string | null) => void;
  onSelectSlice: (key: 'stocks' | 'mf' | 'etf' | 'chit' | 'bond') => void;
}) {
  const size = 176;
  const stroke = 18;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const activeSlice = slices.find((s) => s.key === activeKey);
  const positiveSlices = slices.filter((s) => s.marketValue > 0);

  let accumulatedLen = 0;
  const renderedSlices = positiveSlices.map((s) => {
    const len = grandTotalValue > 0 ? (s.marketValue / grandTotalValue) * circumference : 0;
    const offset = accumulatedLen;
    accumulatedLen += len;
    return {
      ...s,
      len,
      offset,
    };
  });

  return (
    <div className="flex flex-col sm:flex-row items-center gap-6">
      <div className="relative w-[176px] h-[176px] shrink-0 flex items-center justify-center">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90 shrink-0 select-none"
          aria-label="Investment Asset Allocation Donut Chart"
        >
          {/* Base background circle */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            className="text-[#EFE9DC] dark:text-[#1A2538]"
          />
          {renderedSlices.map((s) => {
            const isActive = activeKey === s.key;
            return (
              <circle
                key={s.key}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeWidth={isActive ? stroke + 4 : stroke}
                strokeDasharray={`${s.len} ${circumference}`}
                strokeDashoffset={-s.offset}
                className={`${s.strokeClass} transition-all duration-300 cursor-pointer ${
                  activeKey && !isActive ? 'opacity-35' : 'opacity-100'
                }`}
                onMouseEnter={() => onHoverSlice(s.key)}
                onMouseLeave={() => onHoverSlice(null)}
                onClick={() => onSelectSlice(s.key)}
              />
            );
          })}
        </svg>

        {/* Center Readout */}
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none p-3">
          {activeSlice ? (
            <>
              <span className="text-[10px] font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider truncate max-w-[124px]">
                {activeSlice.label}
              </span>
              <span className="font-mono-num text-lg font-bold text-[#192231] dark:text-[#EEF2F7] leading-tight my-0.5">
                {formatINRShort(activeSlice.marketValue)}
              </span>
              <span className={`text-[11px] font-bold font-mono-num ${activeSlice.textClass}`}>
                {activeSlice.pctOfTotal.toFixed(1)}% of total
              </span>
            </>
          ) : (
            <>
              <span className="text-[10px] font-medium uppercase tracking-wider text-[#535E70] dark:text-[#A6B3C6]">
                Total Portfolio
              </span>
              <span className="font-mono-num text-lg font-bold text-[#192231] dark:text-[#EEF2F7] leading-tight my-0.5">
                {formatINRShort(grandTotalValue)}
              </span>
              <span
                className={`text-[11px] font-bold font-mono-num ${
                  grandTotalPnl >= 0
                    ? 'text-[#2F6647] dark:text-[#57B67D]'
                    : 'text-[#B83B3B] dark:text-[#EA7373]'
                }`}
              >
                {grandTotalPnl >= 0 ? '+' : ''}
                {formatINRShort(grandTotalPnl)} ({grandTotalPnlPct >= 0 ? '+' : ''}
                {grandTotalPnlPct.toFixed(1)}%)
              </span>
            </>
          )}
        </div>
      </div>

      {/* Interactive Legend with click-to-filter & hover highlights */}
      <div className="flex-1 w-full space-y-1.5 min-w-[210px]">
        <div className="flex items-center justify-between text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] pb-1 border-b border-[#EFE9DC] dark:border-[#27354A]">
          <span>Asset Class</span>
          <span>Market Value · Share</span>
        </div>
        <div className="space-y-1">
          {slices.map((s) => {
            const isHovered = activeKey === s.key;
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => onSelectSlice(s.key)}
                onMouseEnter={() => onHoverSlice(s.key)}
                onMouseLeave={() => onHoverSlice(null)}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors text-xs ${
                  isHovered
                    ? 'bg-[#E9F3ED] dark:bg-[#1A2E24]'
                    : 'hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${s.colorClass}`} />
                  <div className="min-w-0">
                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] block truncate">
                      {s.label}
                    </span>
                    <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                      {s.countLabel}
                    </span>
                  </div>
                </div>
                <div className="text-right shrink-0 font-mono-num">
                  <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] block">
                    {formatINR(s.marketValue)}
                  </span>
                  <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                    {s.pctOfTotal.toFixed(1)}%
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function InvestedVsCurrentValueComparison({
  slices,
  grandTotalValue,
  grandTotalInvested,
  grandTotalPnl,
  grandTotalPnlPct,
  onSelectSlice,
}: {
  slices: AssetSliceData[];
  grandTotalValue: number;
  grandTotalInvested: number;
  grandTotalPnl: number;
  grandTotalPnlPct: number;
  onSelectSlice: (key: 'stocks' | 'mf' | 'etf' | 'chit' | 'bond') => void;
}) {
  const maxVal = Math.max(
    ...slices.map((x) => Math.max(x.marketValue, x.invested)),
    grandTotalValue > 0 ? grandTotalValue / 2 : 1,
    1
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-[#EFE9DC] dark:border-[#27354A]">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#535E70] dark:text-[#A6B3C6]">
            Invested vs Current Market Value
          </h3>
          <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
            Capital deployed vs current market valuation across asset classes
          </p>
        </div>
        <div className="text-right font-mono-num">
          <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] block">Overall Return</span>
          <span
            className={`text-xs font-bold ${
              grandTotalPnl >= 0 ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'
            }`}
          >
            {grandTotalPnl >= 0 ? '+' : ''}
            {formatINR(grandTotalPnl)} ({grandTotalPnlPct >= 0 ? '+' : ''}
            {grandTotalPnlPct.toFixed(1)}%)
          </span>
        </div>
      </div>

      <div className="space-y-3">
        {slices.map((s) => {
          const mvPct = Math.min(100, Math.round((s.marketValue / maxVal) * 100));
          const invPct = Math.min(100, Math.round((s.invested / maxVal) * 100));
          const hasData = s.marketValue > 0 || s.invested > 0;

          return (
            <div
              key={s.key}
              className="p-2.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A] space-y-1.5"
            >
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${s.colorClass}`} />
                  <button
                    type="button"
                    onClick={() => onSelectSlice(s.key)}
                    className="font-semibold text-[#192231] dark:text-[#EEF2F7] hover:underline truncate"
                  >
                    {s.label}
                  </button>
                  <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                    · {s.countLabel}
                  </span>
                </div>
                {hasData ? (
                  <span
                    className={`font-mono-num font-semibold text-[11px] shrink-0 ${
                      s.pnl >= 0
                        ? 'text-[#2F6647] dark:text-[#57B67D]'
                        : 'text-[#B83B3B] dark:text-[#EA7373]'
                    }`}
                  >
                    {s.pnl >= 0 ? '+' : ''}
                    {formatINR(s.pnl)} ({s.pnlPct >= 0 ? '+' : ''}
                    {s.pnlPct.toFixed(1)}%)
                  </span>
                ) : (
                  <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                    No holdings
                  </span>
                )}
              </div>

              {/* Comparative Dual Bars */}
              <div className="space-y-1 font-mono-num text-[11px]">
                {/* Market Value Bar */}
                <div className="flex items-center gap-2">
                  <span className="w-14 text-[10px] font-sans text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                    Market Val
                  </span>
                  <div className="flex-1 h-2 rounded-full bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                    <div
                      className={`h-full ${s.colorClass} rounded-full transition-all duration-500`}
                      style={{ width: `${Math.max(mvPct, s.marketValue > 0 ? 3 : 0)}%` }}
                    />
                  </div>
                  <span className="w-20 text-right font-semibold text-[#192231] dark:text-[#EEF2F7] shrink-0">
                    {formatINR(s.marketValue)}
                  </span>
                </div>

                {/* Invested Capital Bar */}
                <div className="flex items-center gap-2">
                  <span className="w-14 text-[10px] font-sans text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                    Invested
                  </span>
                  <div className="flex-1 h-2 rounded-full bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                    <div
                      className="h-full bg-[#64748B] dark:bg-[#94A3B8] rounded-full transition-all duration-500"
                      style={{ width: `${Math.max(invPct, s.invested > 0 ? 3 : 0)}%` }}
                    />
                  </div>
                  <span className="w-20 text-right text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                    {formatINR(s.invested)}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function StocksBreakdownChart({
  stocks,
  totalStockValue,
  totalStockInvested,
}: {
  stocks: PortfolioItem[];
  totalStockValue: number;
  totalStockInvested: number;
}) {
  const stockPnl = totalStockValue - totalStockInvested;
  const stockPnlPct = totalStockInvested > 0 ? (stockPnl / totalStockInvested) * 100 : 0;

  const rankedStocks = useMemo(() => {
    return [...stocks]
      .map((p) => {
        const v = stockValuation(p);
        return {
          ...p,
          val: v,
        };
      })
      .sort((a, b) => b.val.marketValue - a.val.marketValue);
  }, [stocks]);

  const maxHoldingVal = Math.max(...rankedStocks.map((s) => s.val.marketValue), 1);
  const nseCount = stocks.filter((s) => (s.exchange || 'NSE').toUpperCase() === 'NSE').length;
  const bseCount = stocks.length - nseCount;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A]">
        <div>
          <span className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider block">
            Stocks Portfolio Total
          </span>
          <span className="font-mono-num text-xl font-bold text-[#192231] dark:text-[#EEF2F7]">
            {formatINR(totalStockValue)}
          </span>
          <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] ml-2">
            Invested: {formatINR(totalStockInvested)}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] block">Net Return</span>
            <span
              className={`font-mono-num font-bold text-xs ${
                stockPnl >= 0 ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'
              }`}
            >
              {stockPnl >= 0 ? '+' : ''}
              {formatINR(stockPnl)} ({stockPnlPct >= 0 ? '+' : ''}
              {stockPnlPct.toFixed(1)}%)
            </span>
          </div>
          <div className="px-2.5 py-1 rounded bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A] text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
            {nseCount} NSE · {bseCount} BSE
          </div>
        </div>
      </div>

      {rankedStocks.length === 0 ? (
        <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] py-3 text-center">
          No stock holdings logged yet. Add equity holdings to see weight distribution charts.
        </p>
      ) : (
        <div className="space-y-2.5">
          <span className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider block">
            Holdings Ranked by Portfolio Value
          </span>
          <div className="space-y-2">
            {rankedStocks.map((item) => {
              const weightPct =
                totalStockValue > 0 ? (item.val.marketValue / totalStockValue) * 100 : 0;
              const barPct = Math.round((item.val.marketValue / maxHoldingVal) * 100);

              return (
                <div
                  key={item.id}
                  className="p-2.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A] space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">
                        {item.symbol}
                      </span>
                      {item.name && item.name !== item.symbol && (
                        <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] truncate max-w-[160px]">
                          {item.name}
                        </span>
                      )}
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                        {item.exchange || 'NSE'} · {item.quantity} shares
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono-num">
                      <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {formatINR(item.val.marketValue)}
                      </span>
                      <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                        ({weightPct.toFixed(1)}%)
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          item.val.pnl >= 0
                            ? 'text-[#2F6647] dark:text-[#57B67D]'
                            : 'text-[#B83B3B] dark:text-[#EA7373]'
                        }`}
                      >
                        {item.val.pnl >= 0 ? '+' : ''}
                        {formatINR(item.val.pnl)} ({item.val.pnlPct >= 0 ? '+' : ''}
                        {item.val.pnlPct.toFixed(1)}%)
                      </span>
                    </div>
                  </div>

                  {/* Proportional visual bar */}
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-2 rounded-full bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                      <div
                        className="h-full bg-[#2F6647] rounded-full transition-all duration-500"
                        style={{ width: `${Math.max(barPct, 4)}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                      Avg: {formatINR(item.avgCost)} · Live: {formatINR(item.val.livePrice)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function MutualFundsBreakdownChart({
  mfPortfolio,
  transactions,
  totalMfValue,
  totalMfInvested,
}: {
  mfPortfolio: MFItem[];
  transactions: Transaction[];
  totalMfValue: number;
  totalMfInvested: number;
}) {
  const mfPnl = totalMfValue - totalMfInvested;
  const mfPnlPct = totalMfInvested > 0 ? (mfPnl / totalMfInvested) * 100 : 0;

  // Category Aggregation
  const categoryGroups = useMemo(() => {
    const map = new Map<string, { count: number; value: number; invested: number }>();
    for (const m of mfPortfolio) {
      const cat = m.category?.trim() || 'Other Funds';
      const v = mfValuation(m, transactions);
      const curr = map.get(cat) || { count: 0, value: 0, invested: 0 };
      map.set(cat, {
        count: curr.count + 1,
        value: curr.value + v.marketValue,
        invested: curr.invested + v.invested,
      });
    }
    return Array.from(map.entries())
      .map(([cat, data]) => ({
        category: cat,
        ...data,
        pct: totalMfValue > 0 ? (data.value / totalMfValue) * 100 : 0,
      }))
      .sort((a, b) => b.value - a.value);
  }, [mfPortfolio, transactions, totalMfValue]);

  // Active SIPs
  const activeSips = mfPortfolio.filter(
    (m) => m.investmentType === 'SIP' && m.mfStatus !== 'Closed' && m.mfStatus !== 'Paused'
  );
  const totalMonthlySip = activeSips.reduce((s, m) => s + (Number(m.monthlyAmount) || 0), 0);
  const maxSipAmt = Math.max(...activeSips.map((m) => Number(m.monthlyAmount) || 0), 1);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A]">
        <div>
          <span className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider block">
            Mutual Funds Total Value
          </span>
          <span className="font-mono-num text-xl font-bold text-[#192231] dark:text-[#EEF2F7]">
            {formatINR(totalMfValue)}
          </span>
          <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] ml-2">
            Invested: {formatINR(totalMfInvested)}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right font-mono-num">
            <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] block">Unrealized Gain</span>
            <span
              className={`font-bold text-xs ${
                mfPnl >= 0 ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'
              }`}
            >
              {mfPnl >= 0 ? '+' : ''}
              {formatINR(mfPnl)} ({mfPnlPct >= 0 ? '+' : ''}
              {mfPnlPct.toFixed(1)}%)
            </span>
          </div>
          <div className="px-2.5 py-1 rounded bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A] text-[11px]">
            <span className="text-[#535E70] dark:text-[#A6B3C6]">Monthly SIP: </span>
            <strong className="font-mono-num text-[#2563EB] dark:text-[#60A5FA]">
              {formatINR(totalMonthlySip)}/mo
            </strong>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Category Breakdown */}
        <div className="p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A] space-y-2.5">
          <span className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider block">
            Category Asset Allocation ({categoryGroups.length} categories)
          </span>
          {categoryGroups.length === 0 ? (
            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">No mutual funds logged.</p>
          ) : (
            <div className="space-y-2">
              {categoryGroups.map((cg) => (
                <div key={cg.category} className="space-y-1 text-xs">
                  <div className="flex justify-between items-center font-medium">
                    <span className="text-[#192231] dark:text-[#EEF2F7]">
                      {cg.category}{' '}
                      <span className="text-[#535E70] dark:text-[#A6B3C6]">({cg.count} funds)</span>
                    </span>
                    <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      {formatINR(cg.value)} ({cg.pct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                    <div
                      className="h-full bg-[#2563EB] rounded-full transition-all duration-500"
                      style={{ width: `${Math.max(cg.pct, 3)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Active SIP Outflows */}
        <div className="p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A] space-y-2.5">
          <div className="flex justify-between items-center">
            <span className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider">
              Monthly SIP Outflow Commitment
            </span>
            <span className="font-mono-num font-semibold text-xs text-[#2563EB] dark:text-[#60A5FA]">
              {formatINR(totalMonthlySip)} / month
            </span>
          </div>
          {activeSips.length === 0 ? (
            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">No active SIPs configured.</p>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {activeSips.map((sip) => {
                const amt = Number(sip.monthlyAmount) || 0;
                const pct = Math.round((amt / maxSipAmt) * 100);
                return (
                  <div key={sip.id} className="space-y-1 text-xs">
                    <div className="flex justify-between items-center">
                      <span className="text-[#192231] dark:text-[#EEF2F7] truncate max-w-[200px]">
                        {sip.name}
                      </span>
                      <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {formatINR(amt)}/mo
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-1.5 rounded-full bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                        <div
                          className="h-full bg-[#2563EB] rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] font-mono-num shrink-0">
                        Day {sip.dueDay || 5}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ChitFundsBreakdownChart({
  chitFunds,
  transactions,
  totalChitValue,
  totalChitInvested,
}: {
  chitFunds: ChitFundItem[];
  transactions: Transaction[];
  totalChitValue: number;
  totalChitInvested: number;
}) {
  const chitPnl = totalChitValue - totalChitInvested;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A]">
        <div>
          <span className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider block">
            Chit Funds Current Valuation
          </span>
          <span className="font-mono-num text-xl font-bold text-[#192231] dark:text-[#EEF2F7]">
            {formatINR(totalChitValue)}
          </span>
          <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] ml-2">
            Paid to Date: {formatINR(totalChitInvested)}
          </span>
        </div>
        <div className="text-right font-mono-num">
          <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] block">Net Dividend / Return</span>
          <span
            className={`font-bold text-xs ${
              chitPnl >= 0 ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'
            }`}
          >
            {chitPnl >= 0 ? '+' : ''}
            {formatINR(chitPnl)}
          </span>
        </div>
      </div>

      {chitFunds.length === 0 ? (
        <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] py-3 text-center">
          No chit funds logged. Add chit funds to track installment progress and prized auctions.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {chitFunds.map((chit) => {
            const sched = chitSchedule(chit, transactions);
            const tenurePct =
              sched.tenureMonths > 0
                ? Math.min(100, Math.round((sched.installmentsPaidCount / sched.tenureMonths) * 100))
                : 0;

            return (
              <div
                key={chit.id}
                className="p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A] space-y-2 text-xs"
              >
                <div className="flex justify-between items-start">
                  <div>
                    <h4 className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">
                      {chit.name}
                    </h4>
                    {chit.organizer && (
                      <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                        Organizer: {chit.organizer}
                      </span>
                    )}
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#B87914]/20 text-[#8F5B09] dark:text-[#F59E0B]">
                    {chit.chitStatus || 'Active'}
                  </span>
                </div>

                {/* Tenure Progress Track */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-mono-num">
                    <span className="text-[#535E70] dark:text-[#A6B3C6]">Tenure Completed</span>
                    <strong className="text-[#192231] dark:text-[#EEF2F7]">
                      {sched.installmentsPaidCount} / {sched.tenureMonths} mos ({tenurePct}%)
                    </strong>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                    <div
                      className="h-full bg-[#B87914] rounded-full transition-all duration-500"
                      style={{ width: `${tenurePct}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1 border-t border-[#EFE9DC] dark:border-[#27354A] text-[11px] font-mono-num">
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block font-sans">Chit Value</span>
                    <strong className="text-[#192231] dark:text-[#EEF2F7]">
                      {formatINR(sched.chitValue)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block font-sans">Total Paid</span>
                    <strong className="text-[#192231] dark:text-[#EEF2F7]">
                      {formatINR(sched.totalPaid)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block font-sans">Monthly</span>
                    <strong className="text-[#B87914] dark:text-[#F59E0B]">
                      {formatINR(sched.monthlyContribution)}
                    </strong>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function BondsBreakdownChart({
  bonds,
  transactions,
  totalBondValue,
  totalBondInvested,
  bondAnnualNetInterest,
}: {
  bonds: BondItem[];
  transactions: Transaction[];
  totalBondValue: number;
  totalBondInvested: number;
  bondAnnualNetInterest: number;
}) {
  const maxCoupon = Math.max(...bonds.map((b) => Number(b.couponRate) || 0), 12);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A]">
        <div>
          <span className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider block">
            Bonds &amp; Fixed Income Valuation
          </span>
          <span className="font-mono-num text-xl font-bold text-[#192231] dark:text-[#EEF2F7]">
            {formatINR(totalBondValue)}
          </span>
          <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] ml-2">
            Invested: {formatINR(totalBondInvested)}
          </span>
        </div>
        <div className="text-right font-mono-num">
          <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] block">Expected Annual Income</span>
          <span className="font-bold text-xs text-[#0E8A76] dark:text-[#2DD4BF]">
            +{formatINR(bondAnnualNetInterest)} / year
          </span>
        </div>
      </div>

      {bonds.length === 0 ? (
        <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] py-3 text-center">
          No bonds logged yet. Add corporate bonds, SGBs, or G-Secs to track passive income yields.
        </p>
      ) : (
        <div className="space-y-2.5">
          <span className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider block">
            Bond Yield &amp; Annual Income Cashflow
          </span>
          <div className="space-y-2">
            {bonds.map((bond) => {
              const sched = bondSchedule(bond, transactions);
              const couponPct = Math.round(((Number(bond.couponRate) || 0) / maxCoupon) * 100);

              return (
                <div
                  key={bond.id}
                  className="p-2.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A] space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">
                        {bond.name}
                      </span>
                      {bond.issuer && (
                        <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                          · {bond.issuer}
                        </span>
                      )}
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#0E8A76]/15 text-[#0E8A76] dark:text-[#2DD4BF] font-semibold">
                        {bond.couponRate}% p.a.
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono-num">
                      <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {formatINR(sched.currentHoldingValue)}
                      </span>
                      <span className="text-[#0E8A76] dark:text-[#2DD4BF] font-semibold text-[11px]">
                        +{formatINR(sched.annualInterestNet)}/yr net
                      </span>
                    </div>
                  </div>

                  {/* Coupon Rate Bar */}
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-2 rounded-full bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                      <div
                        className="h-full bg-[#0E8A76] rounded-full"
                        style={{ width: `${couponPct}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                      {bond.payoutFrequency || 'Monthly'} · {sched.units} units
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function InvestmentsMasterAnalytics({
  state,
  stockTotal,
  stockInvested,
  stockPnl,
  stockPnlPct,
  cleanStocks,
  mfTotal,
  mfInvested,
  mfPnl,
  mfPnlPct,
  etfTotal,
  etfInvested,
  etfPnl,
  etfPnlPct,
  chitFunds,
  chitTotal,
  chitInvested,
  chitPnl,
  chitPnlPct,
  bonds,
  bondTotal,
  bondInvested,
  bondPnl,
  bondPnlPct,
  bondAnnualNetInterest,
  onSelectTab,
}: {
  state: LedgerState;
  stockTotal: number;
  stockInvested: number;
  stockPnl: number;
  stockPnlPct: number;
  cleanStocks: PortfolioItem[];
  mfTotal: number;
  mfInvested: number;
  mfPnl: number;
  mfPnlPct: number;
  etfTotal: number;
  etfInvested: number;
  etfPnl: number;
  etfPnlPct: number;
  chitFunds: ChitFundItem[];
  chitTotal: number;
  chitInvested: number;
  chitPnl: number;
  chitPnlPct: number;
  bonds: BondItem[];
  bondTotal: number;
  bondInvested: number;
  bondPnl: number;
  bondPnlPct: number;
  bondAnnualNetInterest: number;
  onSelectTab: (tab: 'stocks' | 'mf' | 'etf' | 'chit' | 'bond') => void;
}) {
  const [showCharts, setShowCharts] = useState(true);
  const [chartsView, setChartsView] = useState<ChartViewTab>('overview');
  const [activeDonutSlice, setActiveDonutSlice] = useState<string | null>(null);

  const grandTotalValue = stockTotal + mfTotal + etfTotal + chitTotal + bondTotal;
  const grandTotalInvested = stockInvested + mfInvested + etfInvested + chitInvested + bondInvested;
  const grandTotalPnl = grandTotalValue - grandTotalInvested;
  const grandTotalPnlPct = grandTotalInvested > 0 ? (grandTotalPnl / grandTotalInvested) * 100 : 0;

  const assetSlices = useMemo(() => {
    const rawSlices = [
      {
        key: 'stocks' as const,
        label: 'Stocks',
        sublabel: 'Direct Equities',
        count: cleanStocks.length,
        countLabel: `${cleanStocks.length} holdings`,
        marketValue: stockTotal,
        invested: stockInvested,
        pnl: stockPnl,
        pnlPct: stockPnlPct,
        colorHex: '#2F6647',
        colorHexDark: '#57B67D',
        colorClass: 'bg-[#2F6647]',
        textClass: 'text-[#2F6647] dark:text-[#57B67D]',
        strokeClass: 'text-[#2F6647] dark:text-[#57B67D]',
      },
      {
        key: 'mf' as const,
        label: 'Mutual Funds',
        sublabel: 'SIP & Lumpsum',
        count: state.mfPortfolio.length,
        countLabel: `${state.mfPortfolio.length} funds`,
        marketValue: mfTotal,
        invested: mfInvested,
        pnl: mfPnl,
        pnlPct: mfPnlPct,
        colorHex: '#2563EB',
        colorHexDark: '#60A5FA',
        colorClass: 'bg-[#2563EB]',
        textClass: 'text-[#2563EB] dark:text-[#60A5FA]',
        strokeClass: 'text-[#2563EB] dark:text-[#60A5FA]',
      },
      {
        key: 'etf' as const,
        label: 'ETFs',
        sublabel: 'Exchange Traded',
        count: state.etfPortfolio.length,
        countLabel: `${state.etfPortfolio.length} ETFs`,
        marketValue: etfTotal,
        invested: etfInvested,
        pnl: etfPnl,
        pnlPct: etfPnlPct,
        colorHex: '#8B5CF6',
        colorHexDark: '#A78BFA',
        colorClass: 'bg-[#8B5CF6]',
        textClass: 'text-[#8B5CF6] dark:text-[#A78BFA]',
        strokeClass: 'text-[#8B5CF6] dark:text-[#A78BFA]',
      },
      {
        key: 'chit' as const,
        label: 'Chit Funds',
        sublabel: 'Savings & Auctions',
        count: chitFunds.length,
        countLabel: `${chitFunds.length} chits`,
        marketValue: chitTotal,
        invested: chitInvested,
        pnl: chitPnl,
        pnlPct: chitPnlPct,
        colorHex: '#B87914',
        colorHexDark: '#F59E0B',
        colorClass: 'bg-[#B87914]',
        textClass: 'text-[#B87914] dark:text-[#F59E0B]',
        strokeClass: 'text-[#B87914] dark:text-[#F59E0B]',
      },
      {
        key: 'bond' as const,
        label: 'Bonds',
        sublabel: 'Fixed Income & G-Sec',
        count: bonds.length,
        countLabel: `${bonds.length} bonds`,
        marketValue: bondTotal,
        invested: bondInvested,
        pnl: bondPnl,
        pnlPct: bondPnlPct,
        colorHex: '#0E8A76',
        colorHexDark: '#2DD4BF',
        colorClass: 'bg-[#0E8A76]',
        textClass: 'text-[#0E8A76] dark:text-[#2DD4BF]',
        strokeClass: 'text-[#0E8A76] dark:text-[#2DD4BF]',
      },
    ];

    return rawSlices.map((s) => ({
      ...s,
      pctOfTotal: grandTotalValue > 0 ? (s.marketValue / grandTotalValue) * 100 : 0,
    }));
  }, [
    cleanStocks.length,
    stockTotal,
    stockInvested,
    stockPnl,
    stockPnlPct,
    state.mfPortfolio.length,
    mfTotal,
    mfInvested,
    mfPnl,
    mfPnlPct,
    state.etfPortfolio.length,
    etfTotal,
    etfInvested,
    etfPnl,
    etfPnlPct,
    chitFunds.length,
    chitTotal,
    chitInvested,
    chitPnl,
    chitPnlPct,
    bonds.length,
    bondTotal,
    bondInvested,
    bondPnl,
    bondPnlPct,
    grandTotalValue,
  ]);

  return (
    <div className="rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-4 sm:p-5 space-y-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#EFE9DC] dark:border-[#27354A]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#E9F3ED] dark:bg-[#1A2E24] flex items-center justify-center text-[#2F6647] dark:text-[#57B67D]">
            <PieChart className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">
              Portfolio Analytics &amp; Asset Charts
            </h2>
            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
              Interactive asset distribution, capital deployed vs returns, and section analytics
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Sub-view switcher tabs */}
          <div className="inline-flex p-0.5 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg gap-0.5 text-xs">
            {[
              { id: 'overview', label: 'All Portfolio' },
              { id: 'stocks', label: `Stocks (${cleanStocks.length})` },
              { id: 'mf', label: `Mutual Funds (${state.mfPortfolio.length})` },
              { id: 'chit', label: `Chit Funds (${chitFunds.length})` },
              { id: 'bond', label: `Bonds (${bonds.length})` },
            ].map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => {
                  setChartsView(btn.id as ChartViewTab);
                  if (!showCharts) setShowCharts(true);
                }}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  chartsView === btn.id && showCharts
                    ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                    : 'text-[#535E70] dark:text-[#A6B3C6]'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowCharts((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
          >
            {showCharts ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {showCharts ? 'Hide Charts' : 'Show Charts'}
          </button>
        </div>
      </div>

      {showCharts && (
        <div className="space-y-4 pt-1">
          {chartsView === 'overview' && (
            <div className="space-y-4">
              {/* Top Segmented Proportion Bar */}
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                  <span>Portfolio Asset Mix</span>
                  <span className="font-mono-num">{formatINR(grandTotalValue)}</span>
                </div>
                <div className="w-full h-3 rounded-full bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden flex shadow-inner">
                  {assetSlices
                    .filter((s) => s.marketValue > 0)
                    .map((s) => (
                      <div
                        key={s.key}
                        className={`h-full ${s.colorClass} transition-all duration-500 cursor-pointer ${
                          activeDonutSlice && activeDonutSlice !== s.key ? 'opacity-35' : 'opacity-100'
                        }`}
                        style={{ width: `${s.pctOfTotal}%` }}
                        onMouseEnter={() => setActiveDonutSlice(s.key)}
                        onMouseLeave={() => setActiveDonutSlice(null)}
                        onClick={() => onSelectTab(s.key)}
                        title={`${s.label}: ${formatINR(s.marketValue)} (${s.pctOfTotal.toFixed(1)}%)`}
                      />
                    ))}
                </div>
              </div>

              {/* 2-Column Responsive: Donut Ring on Left, Comparison Bars on Right */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
                <div className="p-4 rounded-xl bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A] flex flex-col justify-center">
                  <span className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider mb-3 block">
                    Asset Allocation Donut Ring
                  </span>
                  <InvestmentPortfolioRingChart
                    slices={assetSlices}
                    grandTotalValue={grandTotalValue}
                    grandTotalPnl={grandTotalPnl}
                    grandTotalPnlPct={grandTotalPnlPct}
                    activeKey={activeDonutSlice}
                    onHoverSlice={setActiveDonutSlice}
                    onSelectSlice={onSelectTab}
                  />
                </div>

                <div className="p-4 rounded-xl bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#EFE9DC] dark:border-[#27354A]">
                  <InvestedVsCurrentValueComparison
                    slices={assetSlices}
                    grandTotalValue={grandTotalValue}
                    grandTotalInvested={grandTotalInvested}
                    grandTotalPnl={grandTotalPnl}
                    grandTotalPnlPct={grandTotalPnlPct}
                    onSelectSlice={onSelectTab}
                  />
                </div>
              </div>
            </div>
          )}

          {chartsView === 'stocks' && (
            <StocksBreakdownChart
              stocks={cleanStocks}
              totalStockValue={stockTotal}
              totalStockInvested={stockInvested}
            />
          )}

          {chartsView === 'mf' && (
            <MutualFundsBreakdownChart
              mfPortfolio={state.mfPortfolio}
              transactions={state.transactions}
              totalMfValue={mfTotal}
              totalMfInvested={mfInvested}
            />
          )}

          {chartsView === 'chit' && (
            <ChitFundsBreakdownChart
              chitFunds={chitFunds}
              transactions={state.transactions}
              totalChitValue={chitTotal}
              totalChitInvested={chitInvested}
            />
          )}

          {chartsView === 'bond' && (
            <BondsBreakdownChart
              bonds={bonds}
              transactions={state.transactions}
              totalBondValue={bondTotal}
              totalBondInvested={bondInvested}
              bondAnnualNetInterest={bondAnnualNetInterest}
            />
          )}
        </div>
      )}
    </div>
  );
}
