import React, { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { BudgetMap, LedgerSettings, Transaction } from '../types/ledger';
import {
  formatINR,
  formatINRShort,
  fyRange,
  getTransactionPayerScope,
  isCalcTransaction,
  isExpenseOutflow,
  monthKey,
  todayISO,
} from '../lib/ledgerMath';
import { EmptyState, Panel, SectionHeading } from './ui';

type BudgetScopeFilter = 'all' | 'my' | 'family';

interface DashboardBudgetsSectionProps {
  myBudgets: BudgetMap;
  familyBudgets: BudgetMap;
  transactions: Transaction[];
  settings?: LedgerSettings;
  fyStartYear: number;
  ownerLabel: string;
  showMyScope?: boolean;
  onOpenBudgets?: () => void;
}

interface ScopeCategoryRow {
  category: string;
  hasLimit: boolean;
  monthlyLimit: number;
  monthlySpent: number;
  monthlyTxCount: number;
  monthlyPct: number;
  yearlyLimit: number;
  yearlySpent: number;
  yearlyTxCount: number;
  yearlyPct: number;
}

interface ScopeSummary {
  key: 'my' | 'family';
  title: string;
  subtitleTag: string;
  monthlyCap: number;
  yearlyCap: number;
  cappedMonthlySpent: number;
  cappedYearlySpent: number;
  uncappedMonthlySpent: number;
  uncappedYearlySpent: number;
  totalMonthlySpent: number;
  totalYearlySpent: number;
  monthlyRemaining: number;
  yearlyRemaining: number;
  monthlyBudgetPct: number;
  yearlyBudgetPct: number;
  monthlyTxCount: number;
  yearlyTxCount: number;
  budgetedRows: ScopeCategoryRow[];
  uncappedRows: ScopeCategoryRow[];
}

function ScopeGaugeRing({
  value,
  denom,
  centerPrimary,
  centerSecondary,
  tone,
  isShareMode = false,
}: {
  value: number;
  denom: number;
  centerPrimary: string;
  centerSecondary: string;
  tone: 'green' | 'amber';
  isShareMode?: boolean;
}) {
  const size = 68;
  const stroke = 7;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const hasDenom = denom > 0;
  const pct = hasDenom ? (value / denom) * 100 : 0;
  const isOver = !isShareMode && hasDenom && value > denom;
  const isTight = !isShareMode && hasDenom && pct >= 75 && !isOver;

  const clampedFraction = hasDenom ? Math.max(0, Math.min(1, value / denom)) : 0;
  const fillLen = clampedFraction * circumference;
  const remLen = hasDenom ? Math.max(0, circumference - fillLen) : 0;

  const activeColorClass = isOver
    ? 'text-[#B83B3B] dark:text-[#EA7373]'
    : isTight
      ? 'text-[#B87914] dark:text-[#E7A83B]'
      : tone === 'amber'
        ? 'text-[#B87914] dark:text-[#E7A83B]'
        : 'text-[#2F6647] dark:text-[#57B67D]';

  const trackRemainClass = isShareMode
    ? 'text-[#E4DDD0] dark:text-[#243247]'
    : 'text-[#3B6EB5] dark:text-[#609BF2]';

  return (
    <div className="relative w-[68px] h-[68px] shrink-0 flex items-center justify-center">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          className="text-[#EFE9DC] dark:text-[#1D293D]"
        />
        {hasDenom && remLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${remLen} ${circumference}`}
            strokeDashoffset={-fillLen}
            className={trackRemainClass}
          />
        )}
        {hasDenom && fillLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${fillLen} ${circumference}`}
            strokeDashoffset={0}
            className={activeColorClass}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-1 text-center">
        <span className="font-mono-num text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7] leading-none whitespace-nowrap">
          {centerPrimary}
        </span>
        <span className="text-[9px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5 leading-none whitespace-nowrap">
          {centerSecondary}
        </span>
      </div>
    </div>
  );
}

interface OutflowMixSegment {
  key: string;
  label: string;
  amount: number;
  colorClass: string;
  swatchClass: string;
}

function OutflowMixDonut({
  segments,
  totalOutflow,
  periodSubtitle,
  cappedSpent,
  totalCap,
}: {
  segments: OutflowMixSegment[];
  totalOutflow: number;
  periodSubtitle: string;
  cappedSpent: number;
  totalCap: number;
}) {
  const size = 148;
  const stroke = 14;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const denom = Math.max(totalOutflow, 1);
  let cumulativeLen = 0;
  const arcs = segments.map((seg) => {
    const len = totalOutflow > 0 ? (seg.amount / denom) * circumference : 0;
    const offset = -cumulativeLen;
    cumulativeLen += len;
    return { ...seg, len, offset };
  });

  const capPct = totalCap > 0 ? (cappedSpent / totalCap) * 100 : 0;
  const capRemaining = totalCap - cappedSpent;
  const capBarFill = Math.max(0, Math.min(100, capPct));

  return (
    <div className="flex flex-col items-center justify-between gap-4 h-full">
      <div className="relative w-[148px] h-[148px] flex items-center justify-center">
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            className="text-[#EFE9DC] dark:text-[#1D293D]"
          />
          {arcs.map(
            (arc) =>
              arc.len > 0.5 && (
                <circle
                  key={arc.key}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={stroke}
                  strokeDasharray={`${arc.len} ${circumference}`}
                  strokeDashoffset={arc.offset}
                  className={arc.colorClass}
                />
              )
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
          <span className="font-mono-num text-base font-semibold text-[#192231] dark:text-[#EEF2F7] leading-tight whitespace-nowrap">
            {formatINRShort(totalOutflow)}
          </span>
          <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] leading-tight mt-0.5 whitespace-nowrap">
            {periodSubtitle}
          </span>
        </div>
      </div>

      <div className="w-full space-y-1.5 text-xs">
        {segments.map((seg) => {
          const sharePct = totalOutflow > 0 ? (seg.amount / totalOutflow) * 100 : 0;
          return (
            <div key={seg.key} className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[#535E70] dark:text-[#A6B3C6] min-w-0 truncate">
                <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${seg.swatchClass}`} />
                <span className="truncate">{seg.label}</span>
              </span>
              <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap shrink-0">
                {formatINRShort(seg.amount)}
                {totalOutflow > 0 && (
                  <span className="text-[10px] font-normal text-[#535E70] dark:text-[#A6B3C6] ml-1">
                    ({sharePct >= 10 || sharePct === 0 ? Math.round(sharePct) : sharePct.toFixed(1)}%)
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>

      <div className="w-full pt-2.5 border-t border-[#E4DDD0] dark:border-[#27354A] space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">Budgeted Cap Used</span>
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
            {totalCap > 0 ? `${formatINRShort(cappedSpent)} / ${formatINRShort(totalCap)}` : 'No caps set'}
          </span>
        </div>
        <div className="w-full h-1.5 rounded-full bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
          <div
            className={`h-full rounded-full ${
              capPct > 100
                ? 'bg-[#B83B3B] dark:bg-[#EA7373]'
                : capPct >= 75
                  ? 'bg-[#B87914] dark:bg-[#E7A83B]'
                  : 'bg-[#2F6647] dark:bg-[#57B67D]'
            }`}
            style={{ width: `${capBarFill}%` }}
          />
        </div>
        {totalCap > 0 && (
          <div className="flex items-center justify-between text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
            <span>{Math.round(capPct)}% utilized</span>
            <span
              className={
                capRemaining < 0
                  ? 'text-[#B83B3B] dark:text-[#EA7373] font-semibold'
                  : 'text-[#3B6EB5] dark:text-[#609BF2] font-semibold'
              }
            >
              {capRemaining < 0
                ? `Over ${formatINRShort(Math.abs(capRemaining))}`
                : `${formatINRShort(capRemaining)} left`}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function ScopePeriodSummaryCard({
  heading,
  cap,
  cappedSpent,
  uncappedSpent,
  totalSpent,
  remaining,
  budgetPct,
  txCount,
  combinedPeriodTotal,
  tone,
}: {
  heading: string;
  cap: number;
  cappedSpent: number;
  uncappedSpent: number;
  totalSpent: number;
  remaining: number;
  budgetPct: number;
  txCount: number;
  combinedPeriodTotal: number;
  tone: 'green' | 'amber';
}) {
  const hasCap = cap > 0;
  const sharePct = combinedPeriodTotal > 0 ? (totalSpent / combinedPeriodTotal) * 100 : 0;

  return (
    <div className="rounded-lg bg-white/90 dark:bg-[#131C2B] border border-[#EFE9DC] dark:border-[#27354A] p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">{heading}</span>
        <span className="font-mono-num text-[10px] text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
          {txCount} tx
        </span>
      </div>

      <div className="flex items-center gap-3">
        <ScopeGaugeRing
          value={hasCap ? cappedSpent : totalSpent}
          denom={hasCap ? cap : combinedPeriodTotal}
          centerPrimary={
            hasCap
              ? `${Math.round(budgetPct)}%`
              : combinedPeriodTotal > 0
                ? `${sharePct >= 10 || sharePct === 0 ? Math.round(sharePct) : sharePct.toFixed(1)}%`
                : '0%'
          }
          centerSecondary={hasCap ? 'budget' : 'of total'}
          tone={tone}
          isShareMode={!hasCap}
        />

        <div className="min-w-0 flex-1 space-y-1 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">Budget Cap</span>
            <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
              {hasCap ? formatINRShort(cap) : 'No limit'}
            </span>
          </div>

          {hasCap && (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">Budget Spent</span>
                <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                  {formatINRShort(cappedSpent)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                  {remaining < 0 ? 'Over Cap' : 'Cap Left'}
                </span>
                <span
                  className={`font-mono-num font-semibold whitespace-nowrap ${
                    remaining < 0
                      ? 'text-[#B83B3B] dark:text-[#EA7373]'
                      : 'text-[#3B6EB5] dark:text-[#609BF2]'
                  }`}
                >
                  {formatINRShort(Math.abs(remaining))}
                </span>
              </div>
            </>
          )}

          <div
            className={`flex items-center justify-between gap-2 ${
              hasCap ? 'pt-1 border-t border-[#EFE9DC] dark:border-[#243247]' : ''
            }`}
          >
            <span className="text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">Uncapped</span>
            <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
              {formatINRShort(uncappedSpent)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">Total Outflow</span>
            <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
              {formatINRShort(totalSpent)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DashboardBudgetsSection({
  myBudgets,
  familyBudgets,
  transactions,
  settings,
  fyStartYear,
  ownerLabel,
  showMyScope = true,
  onOpenBudgets,
}: DashboardBudgetsSectionProps) {
  const [scopeFilter, setScopeFilter] = useState<BudgetScopeFilter>(showMyScope ? 'all' : 'family');
  const [ringPeriod, setRingPeriod] = useState<'monthly' | 'yearly'>('monthly');

  const today = todayISO();
  const thisMonth = monthKey(today);
  const { start, end } = fyRange(fyStartYear);
  const fyLabel = `FY ${fyStartYear}–${String(fyStartYear + 1).slice(-2)}`;

  const { mySummary, familySummary } = useMemo(() => {
    const expenseTx = transactions.filter((t) => isCalcTransaction(t) && isExpenseOutflow(t));
    const monthExpenses = expenseTx.filter((t) => monthKey(t.date) === thisMonth);
    const fyExpenses = expenseTx.filter((t) => t.date >= start && t.date <= end);

    const buildScopeSummary = (
      key: 'my' | 'family',
      title: string,
      subtitleTag: string,
      map: BudgetMap
    ): ScopeSummary => {
      const scopeMonthExpenses = monthExpenses.filter((t) => getTransactionPayerScope(t, settings) === key);
      const scopeFyExpenses = fyExpenses.filter((t) => getTransactionPayerScope(t, settings) === key);

      const categorySet = new Set<string>();
      for (const [cat, val] of Object.entries(map)) {
        if ((Number(val) || 0) > 0) categorySet.add(cat);
      }
      for (const t of scopeMonthExpenses) {
        if (t.category) categorySet.add(t.category);
      }
      for (const t of scopeFyExpenses) {
        if (t.category) categorySet.add(t.category);
      }

      const aggCat = (list: Transaction[], cat: string) => {
        let sum = 0;
        let count = 0;
        for (const t of list) {
          if (t.category === cat) {
            sum += Number(t.amount) || 0;
            count += 1;
          }
        }
        return { sum, count };
      };

      const rawRows = Array.from(categorySet)
        .map((category) => {
          const monthlyLimit = Math.max(0, Number(map[category]) || 0);
          const yearlyLimit = monthlyLimit * 12;
          const m = aggCat(scopeMonthExpenses, category);
          const y = aggCat(scopeFyExpenses, category);
          return {
            category,
            hasLimit: monthlyLimit > 0,
            monthlyLimit,
            monthlySpent: m.sum,
            monthlyTxCount: m.count,
            yearlyLimit,
            yearlySpent: y.sum,
            yearlyTxCount: y.count,
          };
        })
        .filter((r) => r.hasLimit || r.monthlySpent > 0 || r.yearlySpent > 0);

      const totalMonthlySpent = rawRows.reduce((s, r) => s + r.monthlySpent, 0);
      const totalYearlySpent = rawRows.reduce((s, r) => s + r.yearlySpent, 0);

      const rows: ScopeCategoryRow[] = rawRows.map((r) => ({
        category: r.category,
        hasLimit: r.hasLimit,
        monthlyLimit: r.monthlyLimit,
        monthlySpent: r.monthlySpent,
        monthlyTxCount: r.monthlyTxCount,
        monthlyPct: r.hasLimit
          ? (r.monthlySpent / r.monthlyLimit) * 100
          : totalMonthlySpent > 0
            ? (r.monthlySpent / totalMonthlySpent) * 100
            : 0,
        yearlyLimit: r.yearlyLimit,
        yearlySpent: r.yearlySpent,
        yearlyTxCount: r.yearlyTxCount,
        yearlyPct: r.hasLimit
          ? (r.yearlySpent / r.yearlyLimit) * 100
          : totalYearlySpent > 0
            ? (r.yearlySpent / totalYearlySpent) * 100
            : 0,
      }));

      const budgetedRows = rows
        .filter((r) => r.hasLimit)
        .sort(
          (a, b) =>
            b.monthlyPct - a.monthlyPct ||
            b.yearlyPct - a.yearlyPct ||
            b.monthlyLimit - a.monthlyLimit
        );

      const uncappedRows = rows
        .filter((r) => !r.hasLimit)
        .sort((a, b) => b.monthlySpent - a.monthlySpent || b.yearlySpent - a.yearlySpent);

      const monthlyCap = budgetedRows.reduce((s, r) => s + r.monthlyLimit, 0);
      const yearlyCap = monthlyCap * 12;
      const cappedMonthlySpent = budgetedRows.reduce((s, r) => s + r.monthlySpent, 0);
      const cappedYearlySpent = budgetedRows.reduce((s, r) => s + r.yearlySpent, 0);
      const uncappedMonthlySpent = uncappedRows.reduce((s, r) => s + r.monthlySpent, 0);
      const uncappedYearlySpent = uncappedRows.reduce((s, r) => s + r.yearlySpent, 0);

      return {
        key,
        title,
        subtitleTag,
        monthlyCap,
        yearlyCap,
        cappedMonthlySpent,
        cappedYearlySpent,
        uncappedMonthlySpent,
        uncappedYearlySpent,
        totalMonthlySpent,
        totalYearlySpent,
        monthlyRemaining: monthlyCap - cappedMonthlySpent,
        yearlyRemaining: yearlyCap - cappedYearlySpent,
        monthlyBudgetPct: monthlyCap > 0 ? (cappedMonthlySpent / monthlyCap) * 100 : 0,
        yearlyBudgetPct: yearlyCap > 0 ? (cappedYearlySpent / yearlyCap) * 100 : 0,
        monthlyTxCount: scopeMonthExpenses.length,
        yearlyTxCount: scopeFyExpenses.length,
        budgetedRows,
        uncappedRows,
      };
    };

    const mySummary = buildScopeSummary(
      'my',
      `${ownerLabel}'s Expenses (My)`,
      'Personal scope · EMIs & SIPs',
      myBudgets
    );
    const familySummary = buildScopeSummary(
      'family',
      'Family Expenses',
      'Household & shared scope',
      familyBudgets
    );

    return { mySummary, familySummary };
  }, [myBudgets, familyBudgets, transactions, settings, thisMonth, start, end, ownerLabel]);

  const activeScopes = useMemo(() => {
    const list: ScopeSummary[] = [];
    if (showMyScope && (scopeFilter === 'all' || scopeFilter === 'my')) list.push(mySummary);
    if (scopeFilter === 'all' || scopeFilter === 'family') list.push(familySummary);
    return list;
  }, [showMyScope, scopeFilter, mySummary, familySummary]);

  const combinedMonthlyCap = (showMyScope ? mySummary.monthlyCap : 0) + familySummary.monthlyCap;
  const combinedYearlyCap = combinedMonthlyCap * 12;
  const combinedCappedMonthlySpent =
    (showMyScope ? mySummary.cappedMonthlySpent : 0) + familySummary.cappedMonthlySpent;
  const combinedCappedYearlySpent =
    (showMyScope ? mySummary.cappedYearlySpent : 0) + familySummary.cappedYearlySpent;
  const combinedTotalMonthlySpent =
    (showMyScope ? mySummary.totalMonthlySpent : 0) + familySummary.totalMonthlySpent;
  const combinedTotalYearlySpent =
    (showMyScope ? mySummary.totalYearlySpent : 0) + familySummary.totalYearlySpent;
  const hasAnyData =
    combinedMonthlyCap > 0 || combinedTotalMonthlySpent > 0 || combinedTotalYearlySpent > 0;

  const mixSegments: OutflowMixSegment[] = useMemo(() => {
    const isMonthly = ringPeriod === 'monthly';
    const segs: OutflowMixSegment[] = [];
    if (showMyScope) {
      segs.push({
        key: 'my-budgeted',
        label: 'My Budgeted',
        amount: isMonthly ? mySummary.cappedMonthlySpent : mySummary.cappedYearlySpent,
        colorClass: 'text-[#2F6647] dark:text-[#57B67D]',
        swatchClass: 'bg-[#2F6647] dark:bg-[#57B67D]',
      });
      segs.push({
        key: 'my-uncapped',
        label: 'My Uncapped',
        amount: isMonthly ? mySummary.uncappedMonthlySpent : mySummary.uncappedYearlySpent,
        colorClass: 'text-[#3B6EB5] dark:text-[#609BF2]',
        swatchClass: 'bg-[#3B6EB5] dark:bg-[#609BF2]',
      });
    }
    segs.push({
      key: 'family-budgeted',
      label: 'Family Budgeted',
      amount: isMonthly ? familySummary.cappedMonthlySpent : familySummary.cappedYearlySpent,
      colorClass: 'text-[#B87914] dark:text-[#E7A83B]',
      swatchClass: 'bg-[#B87914] dark:bg-[#E7A83B]',
    });
    segs.push({
      key: 'family-uncapped',
      label: 'Family Uncapped',
      amount: isMonthly ? familySummary.uncappedMonthlySpent : familySummary.uncappedYearlySpent,
      colorClass: 'text-[#64748B] dark:text-[#94A3B8]',
      swatchClass: 'bg-[#64748B] dark:bg-[#94A3B8]',
    });
    return segs;
  }, [ringPeriod, showMyScope, mySummary, familySummary]);

  return (
    <Panel>
      <SectionHeading
        title="Expense Manager · Monthly & Yearly"
        subtitle={`${fyLabel} · Total Outflow ${formatINRShort(combinedTotalMonthlySpent)}/mo · ${formatINRShort(combinedTotalYearlySpent)}/yr${
          combinedMonthlyCap > 0
            ? ` · Budget Caps ${formatINRShort(combinedMonthlyCap)}/mo (${formatINRShort(combinedYearlyCap)}/yr)`
            : ''
        }`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {showMyScope && (
              <div
                className="inline-flex rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-0.5"
                role="group"
                aria-label="Filter budget scope"
              >
                {(
                  [
                    { key: 'all', label: 'Both' },
                    { key: 'my', label: 'My Expenses' },
                    { key: 'family', label: 'Family Expenses' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setScopeFilter(tab.key)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      scopeFilter === tab.key
                        ? 'bg-[#192231] dark:bg-[#2F6647] text-white'
                        : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}
            {onOpenBudgets && (
              <button
                type="button"
                onClick={onOpenBudgets}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
              >
                Manage limits
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        }
      />

      {!hasAnyData ? (
        <EmptyState
          title="No monthly or yearly expenses or limits yet"
          description="Set category limits or log expenses, loan EMIs, and MF SIPs to track My and Family monthly and financial-year spending."
          actionLabel={onOpenBudgets ? 'Set Limits' : undefined}
          onAction={onOpenBudgets}
        />
      ) : (
        <div className="space-y-6">
          {/* Top Summary: Outflow Mix Donut + Reconciled Budgeted/Uncapped/Total KPIs */}
          <div className="grid grid-cols-1 lg:grid-cols-[310px_1fr] gap-4 pb-5 border-b border-[#EFE9DC] dark:border-[#27354A]">
            <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] p-4 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                  Outflow &amp; Budget Mix
                </span>
                <div className="inline-flex rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-0.5 text-[10px] font-semibold shrink-0">
                  <button
                    type="button"
                    onClick={() => setRingPeriod('monthly')}
                    className={`px-2 py-0.5 rounded transition-colors whitespace-nowrap ${
                      ringPeriod === 'monthly'
                        ? 'bg-[#192231] dark:bg-[#2F6647] text-white'
                        : 'text-[#535E70] dark:text-[#A6B3C6]'
                    }`}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => setRingPeriod('yearly')}
                    className={`px-2 py-0.5 rounded transition-colors whitespace-nowrap ${
                      ringPeriod === 'yearly'
                        ? 'bg-[#192231] dark:bg-[#2F6647] text-white'
                        : 'text-[#535E70] dark:text-[#A6B3C6]'
                    }`}
                  >
                    Yearly
                  </button>
                </div>
              </div>

              <OutflowMixDonut
                segments={mixSegments}
                totalOutflow={ringPeriod === 'monthly' ? combinedTotalMonthlySpent : combinedTotalYearlySpent}
                periodSubtitle={ringPeriod === 'monthly' ? 'this month' : fyLabel}
                cappedSpent={ringPeriod === 'monthly' ? combinedCappedMonthlySpent : combinedCappedYearlySpent}
                totalCap={ringPeriod === 'monthly' ? combinedMonthlyCap : combinedYearlyCap}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 content-stretch">
              {showMyScope && (
                <>
                  <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-between gap-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                      <span>My Monthly Outflow</span>
                      <span className="font-mono-num whitespace-nowrap">{mySummary.monthlyTxCount} tx</span>
                    </div>
                    <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                      {formatINR(mySummary.totalMonthlySpent)}
                    </div>
                    <div className="space-y-0.5 text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                      <div className="flex items-center justify-between gap-2">
                        <span>Budgeted</span>
                        <span className="whitespace-nowrap">
                          <span className="font-semibold text-[#2F6647] dark:text-[#57B67D]">
                            {formatINRShort(mySummary.cappedMonthlySpent)}
                          </span>
                          {mySummary.monthlyCap > 0
                            ? ` / ${formatINRShort(mySummary.monthlyCap)} (${Math.round(mySummary.monthlyBudgetPct)}%)`
                            : ' · No cap'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>Uncapped</span>
                        <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {formatINRShort(mySummary.uncappedMonthlySpent)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-between gap-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                      <span>My Yearly Outflow ({fyLabel})</span>
                      <span className="font-mono-num whitespace-nowrap">{mySummary.yearlyTxCount} tx</span>
                    </div>
                    <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                      {formatINR(mySummary.totalYearlySpent)}
                    </div>
                    <div className="space-y-0.5 text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                      <div className="flex items-center justify-between gap-2">
                        <span>Budgeted</span>
                        <span className="whitespace-nowrap">
                          <span className="font-semibold text-[#2F6647] dark:text-[#57B67D]">
                            {formatINRShort(mySummary.cappedYearlySpent)}
                          </span>
                          {mySummary.yearlyCap > 0
                            ? ` / ${formatINRShort(mySummary.yearlyCap)} (${Math.round(mySummary.yearlyBudgetPct)}%)`
                            : ' · No cap'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>Uncapped</span>
                        <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {formatINRShort(mySummary.uncappedYearlySpent)}
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              )}

              <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                  <span>Family Monthly Outflow</span>
                  <span className="font-mono-num whitespace-nowrap">{familySummary.monthlyTxCount} tx</span>
                </div>
                <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                  {formatINR(familySummary.totalMonthlySpent)}
                </div>
                <div className="space-y-0.5 text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                  <div className="flex items-center justify-between gap-2">
                    <span>Budgeted</span>
                    <span className="whitespace-nowrap">
                      {familySummary.monthlyCap > 0 ? (
                        <>
                          <span className="font-semibold text-[#B87914] dark:text-[#E7A83B]">
                            {formatINRShort(familySummary.cappedMonthlySpent)}
                          </span>
                          {` / ${formatINRShort(familySummary.monthlyCap)} (${Math.round(familySummary.monthlyBudgetPct)}%)`}
                        </>
                      ) : (
                        'No limits set'
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Uncapped</span>
                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                      {formatINRShort(familySummary.uncappedMonthlySpent)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                  <span>Family Yearly Outflow ({fyLabel})</span>
                  <span className="font-mono-num whitespace-nowrap">{familySummary.yearlyTxCount} tx</span>
                </div>
                <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                  {formatINR(familySummary.totalYearlySpent)}
                </div>
                <div className="space-y-0.5 text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                  <div className="flex items-center justify-between gap-2">
                    <span>Budgeted</span>
                    <span className="whitespace-nowrap">
                      {familySummary.yearlyCap > 0 ? (
                        <>
                          <span className="font-semibold text-[#B87914] dark:text-[#E7A83B]">
                            {formatINRShort(familySummary.cappedYearlySpent)}
                          </span>
                          {` / ${formatINRShort(familySummary.yearlyCap)} (${Math.round(familySummary.yearlyBudgetPct)}%)`}
                        </>
                      ) : (
                        'No limits set'
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Uncapped</span>
                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                      {formatINRShort(familySummary.uncappedYearlySpent)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Separate My & Family Scope Cards */}
          <div className={`grid grid-cols-1 ${activeScopes.length > 1 ? 'lg:grid-cols-2' : ''} gap-4`}>
            {activeScopes.map((scope) => {
              const accentTone = scope.key === 'my' ? 'green' : 'amber';
              const budgetedBarColorClass =
                scope.key === 'my' ? 'bg-[#2F6647] dark:bg-[#57B67D]' : 'bg-[#B87914] dark:bg-[#E7A83B]';
              const hasAnyRows = scope.budgetedRows.length > 0 || scope.uncappedRows.length > 0;

              return (
                <div
                  key={scope.key}
                  className="rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3]/60 dark:bg-[#1A2538]/70 p-4 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                          {scope.title}
                        </h4>
                        <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                          {scope.subtitleTag} · {scope.budgetedRows.length} budgeted · {scope.uncappedRows.length}{' '}
                          uncapped
                        </p>
                      </div>
                      <div className="text-right font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap shrink-0">
                        {scope.monthlyCap > 0
                          ? `Cap ${formatINRShort(scope.monthlyCap)}/mo · ${formatINRShort(scope.yearlyCap)}/yr`
                          : 'No cap set'}
                      </div>
                    </div>

                    {/* Dual Monthly & Yearly Summary Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-[#EFE9DC] dark:border-[#27354A]">
                      <ScopePeriodSummaryCard
                        heading="Monthly"
                        cap={scope.monthlyCap}
                        cappedSpent={scope.cappedMonthlySpent}
                        uncappedSpent={scope.uncappedMonthlySpent}
                        totalSpent={scope.totalMonthlySpent}
                        remaining={scope.monthlyRemaining}
                        budgetPct={scope.monthlyBudgetPct}
                        txCount={scope.monthlyTxCount}
                        combinedPeriodTotal={combinedTotalMonthlySpent}
                        tone={accentTone}
                      />
                      <ScopePeriodSummaryCard
                        heading={`Yearly (${fyLabel})`}
                        cap={scope.yearlyCap}
                        cappedSpent={scope.cappedYearlySpent}
                        uncappedSpent={scope.uncappedYearlySpent}
                        totalSpent={scope.totalYearlySpent}
                        remaining={scope.yearlyRemaining}
                        budgetPct={scope.yearlyBudgetPct}
                        txCount={scope.yearlyTxCount}
                        combinedPeriodTotal={combinedTotalYearlySpent}
                        tone={accentTone}
                      />
                    </div>

                    {/* Category Breakdown */}
                    {!hasAnyRows ? (
                      <div className="rounded-lg border border-dashed border-[#D6CEC0] dark:border-[#2C3C55] p-3.5 text-xs space-y-1.5">
                        <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          No {scope.key === 'my' ? 'personal' : 'family'} expenses or limits yet
                        </div>
                        <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                          Expenses and loan EMIs paid by {scope.key === 'my' ? ownerLabel : 'Family'} will appear here
                          automatically.
                        </p>
                        {onOpenBudgets && (
                          <button
                            type="button"
                            onClick={onOpenBudgets}
                            className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
                          >
                            Configure {scope.key === 'my' ? 'My' : 'Family'} limits →
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {scope.budgetedRows.length > 0 && (
                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                              <span>Budgeted Limits ({scope.budgetedRows.length})</span>
                              <span className="font-mono-num whitespace-nowrap">
                                Mo {formatINRShort(scope.cappedMonthlySpent)}/{formatINRShort(scope.monthlyCap)} · Yr{' '}
                                {formatINRShort(scope.cappedYearlySpent)}/{formatINRShort(scope.yearlyCap)}
                              </span>
                            </div>

                            {scope.budgetedRows.map((row) => {
                              const monthFill = Math.max(0, Math.min(100, row.monthlyPct));
                              const yearFill = Math.max(0, Math.min(100, row.yearlyPct));
                              const monthOver = row.monthlyPct > 100;
                              const yearOver = row.yearlyPct > 100;
                              const totalRowTx = row.yearlyTxCount || row.monthlyTxCount;

                              return (
                                <div key={row.category} className="space-y-1.5">
                                  <div className="flex items-baseline justify-between gap-2 text-xs">
                                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                                      {row.category}
                                      {totalRowTx > 0 && (
                                        <span className="font-normal text-[10px] text-[#535E70] dark:text-[#A6B3C6] ml-1.5">
                                          · {totalRowTx} tx
                                        </span>
                                      )}
                                    </span>
                                    <span className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap shrink-0">
                                      Mo {formatINRShort(row.monthlySpent)}/{formatINRShort(row.monthlyLimit)} · Yr{' '}
                                      {formatINRShort(row.yearlySpent)}/{formatINRShort(row.yearlyLimit)}
                                    </span>
                                  </div>

                                  <div className="grid grid-cols-2 gap-2.5">
                                    <div className="space-y-0.5">
                                      <div className="flex items-center justify-between text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                        <span>Monthly</span>
                                        <span
                                          className={`font-mono-num font-semibold whitespace-nowrap ${
                                            monthOver ? 'text-[#B83B3B] dark:text-[#EA7373]' : ''
                                          }`}
                                        >
                                          {Math.round(row.monthlyPct)}%
                                        </span>
                                      </div>
                                      <div className="w-full h-2 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                                        <div
                                          className={`h-full rounded-md ${
                                            monthOver ? 'bg-[#B83B3B] dark:bg-[#EA7373]' : budgetedBarColorClass
                                          }`}
                                          style={{ width: `${monthFill}%` }}
                                        />
                                      </div>
                                    </div>

                                    <div className="space-y-0.5">
                                      <div className="flex items-center justify-between text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                        <span>Yearly</span>
                                        <span
                                          className={`font-mono-num font-semibold whitespace-nowrap ${
                                            yearOver ? 'text-[#B83B3B] dark:text-[#EA7373]' : ''
                                          }`}
                                        >
                                          {Math.round(row.yearlyPct)}%
                                        </span>
                                      </div>
                                      <div className="w-full h-2 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                                        <div
                                          className={`h-full rounded-md ${
                                            yearOver ? 'bg-[#B83B3B] dark:bg-[#EA7373]' : 'bg-[#3B6EB5] dark:bg-[#609BF2]'
                                          }`}
                                          style={{ width: `${yearFill}%` }}
                                        />
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {scope.uncappedRows.length > 0 && (
                          <div
                            className={`space-y-2.5 ${
                              scope.budgetedRows.length > 0
                                ? 'pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]'
                                : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                              <span>Uncapped Outflows ({scope.uncappedRows.length})</span>
                              <span className="font-mono-num font-normal whitespace-nowrap">
                                Share of {scope.key === 'my' ? 'My' : 'Family'} spend
                              </span>
                            </div>

                            {scope.uncappedRows.map((row) => {
                              const monthShareFill = Math.max(0, Math.min(100, row.monthlyPct));
                              const yearShareFill = Math.max(0, Math.min(100, row.yearlyPct));
                              const totalRowTx = row.yearlyTxCount || row.monthlyTxCount;

                              return (
                                <div key={row.category} className="space-y-1.5">
                                  <div className="flex items-baseline justify-between gap-2 text-xs">
                                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                                      {row.category}
                                      {totalRowTx > 0 && (
                                        <span className="font-normal text-[10px] text-[#535E70] dark:text-[#A6B3C6] ml-1.5">
                                          · {totalRowTx} tx
                                        </span>
                                      )}
                                    </span>
                                    <span className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap shrink-0">
                                      Mo {formatINRShort(row.monthlySpent)} · Yr {formatINRShort(row.yearlySpent)}
                                    </span>
                                  </div>

                                  <div className="grid grid-cols-2 gap-2.5">
                                    <div className="space-y-0.5">
                                      <div className="flex items-center justify-between text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                        <span>Monthly</span>
                                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                          {formatINRShort(row.monthlySpent)}
                                          {row.monthlySpent > 0 ? ` (${Math.round(row.monthlyPct)}%)` : ''}
                                        </span>
                                      </div>
                                      <div className="w-full h-2 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                                        <div
                                          className="h-full rounded-md bg-[#3B6EB5] dark:bg-[#609BF2]"
                                          style={{ width: `${monthShareFill}%` }}
                                        />
                                      </div>
                                    </div>

                                    <div className="space-y-0.5">
                                      <div className="flex items-center justify-between text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                        <span>Yearly</span>
                                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                          {formatINRShort(row.yearlySpent)}
                                          {row.yearlySpent > 0 ? ` (${Math.round(row.yearlyPct)}%)` : ''}
                                        </span>
                                      </div>
                                      <div className="w-full h-2 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                                        <div
                                          className="h-full rounded-md bg-[#64748B] dark:bg-[#94A3B8]"
                                          style={{ width: `${yearShareFill}%` }}
                                        />
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Scope Total Reconciliation Footer */}
                  <div className="pt-2.5 border-t border-[#E4DDD0] dark:border-[#27354A] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                    <span>Scope Total Outflow</span>
                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                      Mo {formatINR(scope.totalMonthlySpent)} · FY {formatINR(scope.totalYearlySpent)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Panel>
  );
}
