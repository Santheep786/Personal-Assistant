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
  monthlyLimit: number;
  monthlySpent: number;
  monthlyPct: number;
  yearlyLimit: number;
  yearlySpent: number;
  yearlyPct: number;
}

interface ScopeSummary {
  key: 'my' | 'family';
  title: string;
  subtitleTag: string;
  monthlyCap: number;
  monthlySpent: number;
  monthlyRemaining: number;
  monthlyPct: number;
  yearlyCap: number;
  yearlySpent: number;
  yearlyRemaining: number;
  yearlyPct: number;
  actualMonthlyScopeSpend: number;
  actualYearlyScopeSpend: number;
  rows: ScopeCategoryRow[];
}

function BudgetGaugeRing({
  spent,
  cap,
  pct,
  periodLabel,
  accentTone,
}: {
  spent: number;
  cap: number;
  pct: number;
  periodLabel: string;
  accentTone: 'green' | 'amber';
}) {
  const size = 76;
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const isOver = cap > 0 && spent > cap;
  const isTight = cap > 0 && pct >= 75 && !isOver;
  const hasUncappedSpend = cap <= 0 && spent > 0;
  const clampedFraction = cap > 0 ? Math.max(0, Math.min(1, spent / cap)) : hasUncappedSpend ? 1 : 0;
  const spentLen = clampedFraction * circumference;
  const remLen = cap > 0 ? Math.max(0, circumference - spentLen) : 0;

  const spentColorClass = isOver
    ? 'text-[#B83B3B] dark:text-[#EA7373]'
    : isTight
      ? 'text-[#B87914] dark:text-[#E7A83B]'
      : accentTone === 'amber'
        ? 'text-[#B87914] dark:text-[#E7A83B]'
        : 'text-[#2F6647] dark:text-[#57B67D]';

  return (
    <div className="relative w-[76px] h-[76px] shrink-0 flex items-center justify-center">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          className="text-[#EFE9DC] dark:text-[#131C2B]"
        />
        {cap > 0 && remLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${remLen} ${circumference}`}
            strokeDashoffset={-spentLen}
            className="text-[#3B6EB5] dark:text-[#609BF2]"
          />
        )}
        {(cap > 0 || hasUncappedSpend) && spentLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${spentLen} ${circumference}`}
            strokeDashoffset={0}
            className={spentColorClass}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-1 text-center">
        <span className="font-mono-num text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7] leading-none">
          {cap > 0 ? `${Math.round(pct)}%` : hasUncappedSpend ? formatINRShort(spent) : '—'}
        </span>
        <span className="text-[9px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5 leading-none">
          {periodLabel}
        </span>
      </div>
    </div>
  );
}

function CombinedPortfolioBudgetRing({
  mySpent,
  familySpent,
  totalCap,
  label,
}: {
  mySpent: number;
  familySpent: number;
  totalCap: number;
  label: string;
}) {
  const size = 148;
  const stroke = 14;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const totalSpent = mySpent + familySpent;
  const denom = Math.max(totalCap, totalSpent, 1);
  const remaining = Math.max(0, totalCap - totalSpent);

  const myLen = (mySpent / denom) * circumference;
  const famLen = (familySpent / denom) * circumference;
  const remLen = (remaining / denom) * circumference;
  const usedPct = totalCap > 0 ? (totalSpent / totalCap) * 100 : 0;

  return (
    <div className="flex flex-col items-center justify-center gap-3">
      <div className="relative w-[148px] h-[148px] flex items-center justify-center">
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            className="text-[#EFE9DC] dark:text-[#131C2B]"
          />
          {remLen > 0.5 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeDasharray={`${remLen} ${circumference}`}
              strokeDashoffset={-(myLen + famLen)}
              className="text-[#3B6EB5] dark:text-[#609BF2]"
            />
          )}
          {famLen > 0.5 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeDasharray={`${famLen} ${circumference}`}
              strokeDashoffset={-myLen}
              className="text-[#B87914] dark:text-[#E7A83B]"
            />
          )}
          {myLen > 0.5 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeDasharray={`${myLen} ${circumference}`}
              strokeDashoffset={0}
              className="text-[#2F6647] dark:text-[#57B67D]"
            />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
          <span className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] leading-tight">
            {totalCap > 0 ? `${usedPct.toFixed(1)}%` : formatINRShort(totalSpent)}
          </span>
          <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] leading-tight mt-0.5">
            {label}
          </span>
        </div>
      </div>

      <div className="w-full space-y-1.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#535E70] dark:text-[#A6B3C6]">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#2F6647] dark:bg-[#57B67D]" />
            My Spent
          </span>
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {formatINRShort(mySpent)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#535E70] dark:text-[#A6B3C6]">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#B87914] dark:bg-[#E7A83B]" />
            Family Spent
          </span>
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {formatINRShort(familySpent)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#535E70] dark:text-[#A6B3C6]">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#3B6EB5] dark:bg-[#609BF2]" />
            Remaining Cap
          </span>
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {formatINRShort(remaining)}
          </span>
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

      const sumCat = (list: Transaction[], cat: string) =>
        list
          .filter((t) => t.category === cat)
          .reduce((s, t) => s + (Number(t.amount) || 0), 0);

      const rows: ScopeCategoryRow[] = Array.from(categorySet)
        .map((category) => {
          const monthlyLimit = Math.max(0, Number(map[category]) || 0);
          const yearlyLimit = monthlyLimit * 12;
          const monthlySpent = sumCat(scopeMonthExpenses, category);
          const yearlySpent = sumCat(scopeFyExpenses, category);
          return {
            category,
            monthlyLimit,
            monthlySpent,
            monthlyPct: monthlyLimit > 0 ? (monthlySpent / monthlyLimit) * 100 : 0,
            yearlyLimit,
            yearlySpent,
            yearlyPct: yearlyLimit > 0 ? (yearlySpent / yearlyLimit) * 100 : 0,
          };
        })
        .filter((r) => r.monthlyLimit > 0 || r.monthlySpent > 0 || r.yearlySpent > 0)
        .sort(
          (a, b) =>
            b.monthlySpent - a.monthlySpent ||
            b.yearlySpent - a.yearlySpent ||
            b.monthlyPct - a.monthlyPct ||
            b.monthlyLimit - a.monthlyLimit
        );

      const monthlyCap = rows.reduce((s, r) => s + r.monthlyLimit, 0);
      const yearlyCap = monthlyCap * 12;
      const monthlySpent = rows.reduce((s, r) => s + r.monthlySpent, 0);
      const yearlySpent = rows.reduce((s, r) => s + r.yearlySpent, 0);

      return {
        key,
        title,
        subtitleTag,
        monthlyCap,
        monthlySpent,
        monthlyRemaining: monthlyCap - monthlySpent,
        monthlyPct: monthlyCap > 0 ? (monthlySpent / monthlyCap) * 100 : 0,
        yearlyCap,
        yearlySpent,
        yearlyRemaining: yearlyCap - yearlySpent,
        yearlyPct: yearlyCap > 0 ? (yearlySpent / yearlyCap) * 100 : 0,
        actualMonthlyScopeSpend: monthlySpent,
        actualYearlyScopeSpend: yearlySpent,
        rows,
      };
    };

    const mySummary = buildScopeSummary(
      'my',
      `${ownerLabel}'s Expenses (My)`,
      'Paid by me / personal scope (incl. EMIs)',
      myBudgets
    );
    const familySummary = buildScopeSummary(
      'family',
      'Family Expenses',
      'Paid by family / household (incl. EMIs)',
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
  const combinedMonthlySpent = (showMyScope ? mySummary.monthlySpent : 0) + familySummary.monthlySpent;
  const combinedYearlySpent = (showMyScope ? mySummary.yearlySpent : 0) + familySummary.yearlySpent;
  const hasAnyBudgets = combinedMonthlyCap > 0;

  return (
    <Panel>
      <SectionHeading
        title="Expense Manager · Monthly & Yearly"
        subtitle={`${fyLabel} · Monthly ${formatINRShort(combinedMonthlySpent)} / ${formatINRShort(combinedMonthlyCap)} · Yearly ${formatINRShort(combinedYearlySpent)} / ${formatINRShort(combinedYearlyCap)}`}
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

      {!hasAnyBudgets && mySummary.actualYearlyScopeSpend === 0 && familySummary.actualYearlyScopeSpend === 0 ? (
        <EmptyState
          title="No monthly or yearly expense limits configured"
          description="Set category limits for My and Family expenses to track monthly and financial-year spending against targets."
          actionLabel={onOpenBudgets ? 'Set Limits' : undefined}
          onAction={onOpenBudgets}
        />
      ) : (
        <div className="space-y-6">
          {/* Combined Expense Mix Ring + 4 Monthly/Yearly Totals for My & Family */}
          <div className="grid grid-cols-1 lg:grid-cols-[270px_1fr] gap-4 pb-5 border-b border-[#EFE9DC] dark:border-[#27354A]">
            <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] p-4 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">Expense Mix</span>
                <div className="inline-flex rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-0.5 text-[10px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setRingPeriod('monthly')}
                    className={`px-2 py-0.5 rounded transition-colors ${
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
                    className={`px-2 py-0.5 rounded transition-colors ${
                      ringPeriod === 'yearly'
                        ? 'bg-[#192231] dark:bg-[#2F6647] text-white'
                        : 'text-[#535E70] dark:text-[#A6B3C6]'
                    }`}
                  >
                    Yearly
                  </button>
                </div>
              </div>

              <CombinedPortfolioBudgetRing
                mySpent={
                  showMyScope
                    ? ringPeriod === 'monthly'
                      ? mySummary.monthlySpent
                      : mySummary.yearlySpent
                    : 0
                }
                familySpent={ringPeriod === 'monthly' ? familySummary.monthlySpent : familySummary.yearlySpent}
                totalCap={ringPeriod === 'monthly' ? combinedMonthlyCap : combinedYearlyCap}
                label={ringPeriod === 'monthly' ? 'monthly used' : `${fyLabel} used`}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 content-stretch">
              {showMyScope && (
                <>
                  <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                    <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                      My Monthly Limit
                    </div>
                    <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
                      {formatINR(mySummary.monthlyCap)}
                    </div>
                    <div className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1">
                      Spent{' '}
                      <span className="font-semibold text-[#2F6647] dark:text-[#57B67D]">
                        {formatINRShort(mySummary.monthlySpent)}
                      </span>
                      {mySummary.monthlyCap > 0 && ` · ${Math.round(mySummary.monthlyPct)}% used`}
                    </div>
                  </div>

                  <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                    <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                      My Yearly Limit ({fyLabel})
                    </div>
                    <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
                      {formatINR(mySummary.yearlyCap)}
                    </div>
                    <div className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1">
                      FY Spent{' '}
                      <span className="font-semibold text-[#2F6647] dark:text-[#57B67D]">
                        {formatINRShort(mySummary.yearlySpent)}
                      </span>
                      {mySummary.yearlyCap > 0 && ` · ${Math.round(mySummary.yearlyPct)}% used`}
                    </div>
                  </div>
                </>
              )}

              <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                  Family Monthly Limit
                </div>
                <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
                  {formatINR(familySummary.monthlyCap)}
                </div>
                <div className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1">
                  Spent{' '}
                  <span className="font-semibold text-[#B87914] dark:text-[#E7A83B]">
                    {formatINRShort(familySummary.monthlySpent)}
                  </span>
                  {familySummary.monthlyCap > 0 && ` · ${Math.round(familySummary.monthlyPct)}% used`}
                </div>
              </div>

              <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                  Family Yearly Limit ({fyLabel})
                </div>
                <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
                  {formatINR(familySummary.yearlyCap)}
                </div>
                <div className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1">
                  FY Spent{' '}
                  <span className="font-semibold text-[#B87914] dark:text-[#E7A83B]">
                    {formatINRShort(familySummary.yearlySpent)}
                  </span>
                  {familySummary.yearlyCap > 0 && ` · ${Math.round(familySummary.yearlyPct)}% used`}
                </div>
              </div>
            </div>
          </div>

          {/* Separate My & Family Cards with Dual Monthly / Yearly Donut Charts & Category Bars */}
          <div className={`grid grid-cols-1 ${activeScopes.length > 1 ? 'lg:grid-cols-2' : ''} gap-4`}>
            {activeScopes.map((scope) => {
              const accentTone = scope.key === 'my' ? 'green' : 'amber';
              const barColorClass =
                scope.key === 'my' ? 'bg-[#2F6647] dark:bg-[#57B67D]' : 'bg-[#B87914] dark:bg-[#E7A83B]';
              const maxMonthlyRowSpend = Math.max(1, ...scope.rows.map((r) => r.monthlySpent));
              const maxYearlyRowSpend = Math.max(1, ...scope.rows.map((r) => r.yearlySpent));
              const limitCount = scope.rows.filter((r) => r.monthlyLimit > 0).length;

              return (
                <div
                  key={scope.key}
                  className="rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3]/60 dark:bg-[#1A2538]/70 p-4 space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h4 className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                        {scope.title}
                      </h4>
                      <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                        {scope.subtitleTag} · {scope.rows.length} categor{scope.rows.length === 1 ? 'y' : 'ies'} ({limitCount} capped)
                      </p>
                    </div>
                    <div className="text-right font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                      {scope.monthlyCap > 0
                        ? `${formatINRShort(scope.monthlyCap)}/mo · ${formatINRShort(scope.yearlyCap)}/yr`
                        : 'No cap set'}
                    </div>
                  </div>

                  {/* Dual Monthly & Yearly Donut Charts + Numeric Breakdown */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-[#EFE9DC] dark:border-[#27354A]">
                    <div className="rounded-lg bg-white/80 dark:bg-[#131C2B] border border-[#EFE9DC] dark:border-[#27354A] p-3 flex items-center gap-3">
                      <BudgetGaugeRing
                        spent={scope.monthlySpent}
                        cap={scope.monthlyCap}
                        pct={scope.monthlyPct}
                        periodLabel="month"
                        accentTone={accentTone}
                      />
                      <div className="min-w-0 flex-1 space-y-1 text-xs">
                        <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Monthly</div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#535E70] dark:text-[#A6B3C6]">Limit</span>
                          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            {scope.monthlyCap > 0 ? formatINRShort(scope.monthlyCap) : 'No limit'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#535E70] dark:text-[#A6B3C6]">Spent</span>
                          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            {formatINRShort(scope.monthlySpent)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#535E70] dark:text-[#A6B3C6]">
                            {scope.monthlyCap <= 0 ? 'Status' : scope.monthlyRemaining < 0 ? 'Over' : 'Left'}
                          </span>
                          <span
                            className={`font-mono-num font-semibold ${
                              scope.monthlyCap <= 0
                                ? 'text-[#535E70] dark:text-[#A6B3C6]'
                                : scope.monthlyRemaining < 0
                                  ? 'text-[#B83B3B] dark:text-[#EA7373]'
                                  : 'text-[#3B6EB5] dark:text-[#609BF2]'
                            }`}
                          >
                            {scope.monthlyCap <= 0
                              ? 'Tracked'
                              : formatINRShort(Math.abs(scope.monthlyRemaining))}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-lg bg-white/80 dark:bg-[#131C2B] border border-[#EFE9DC] dark:border-[#27354A] p-3 flex items-center gap-3">
                      <BudgetGaugeRing
                        spent={scope.yearlySpent}
                        cap={scope.yearlyCap}
                        pct={scope.yearlyPct}
                        periodLabel="year"
                        accentTone={accentTone}
                      />
                      <div className="min-w-0 flex-1 space-y-1 text-xs">
                        <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Yearly ({fyLabel})</div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#535E70] dark:text-[#A6B3C6]">Limit</span>
                          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            {scope.yearlyCap > 0 ? formatINRShort(scope.yearlyCap) : 'No limit'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#535E70] dark:text-[#A6B3C6]">Spent</span>
                          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            {formatINRShort(scope.yearlySpent)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#535E70] dark:text-[#A6B3C6]">
                            {scope.yearlyCap <= 0 ? 'Status' : scope.yearlyRemaining < 0 ? 'Over' : 'Left'}
                          </span>
                          <span
                            className={`font-mono-num font-semibold ${
                              scope.yearlyCap <= 0
                                ? 'text-[#535E70] dark:text-[#A6B3C6]'
                                : scope.yearlyRemaining < 0
                                  ? 'text-[#B83B3B] dark:text-[#EA7373]'
                                  : 'text-[#3B6EB5] dark:text-[#609BF2]'
                            }`}
                          >
                            {scope.yearlyCap <= 0
                              ? 'Tracked'
                              : formatINRShort(Math.abs(scope.yearlyRemaining))}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Category-wise Monthly & Yearly Bar Breakdown */}
                  {scope.rows.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[#D6CEC0] dark:border-[#2C3C55] p-3.5 text-xs space-y-1.5">
                      <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        No {scope.key === 'my' ? 'personal' : 'family'} expenses or limits yet
                      </div>
                      <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                        Expenses and loan EMIs paid by {scope.key === 'my' ? ownerLabel : 'Family'} will appear here automatically.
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
                    <div className="space-y-3">
                      {scope.rows.map((row) => {
                        const hasCap = row.monthlyLimit > 0;
                        const monthFill = hasCap
                          ? Math.max(0, Math.min(100, row.monthlyPct))
                          : row.monthlySpent > 0
                            ? Math.max(4, Math.min(100, (row.monthlySpent / maxMonthlyRowSpend) * 100))
                            : 0;
                        const yearFill = hasCap
                          ? Math.max(0, Math.min(100, row.yearlyPct))
                          : row.yearlySpent > 0
                            ? Math.max(4, Math.min(100, (row.yearlySpent / maxYearlyRowSpend) * 100))
                            : 0;
                        const monthOver = hasCap && row.monthlyPct > 100;
                        const yearOver = hasCap && row.yearlyPct > 100;

                        return (
                          <div key={row.category} className="space-y-1.5">
                            <div className="flex items-baseline justify-between gap-2 text-xs">
                              <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                                {row.category}
                              </span>
                              <span className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                                {hasCap
                                  ? `Mo ${formatINRShort(row.monthlySpent)}/${formatINRShort(row.monthlyLimit)} · Yr ${formatINRShort(row.yearlySpent)}/${formatINRShort(row.yearlyLimit)}`
                                  : `Mo ${formatINRShort(row.monthlySpent)} · Yr ${formatINRShort(row.yearlySpent)}`}
                              </span>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-0.5">
                                <div className="flex items-center justify-between text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                  <span>Monthly</span>
                                  <span
                                    className={`font-mono-num font-semibold ${
                                      monthOver ? 'text-[#B83B3B] dark:text-[#EA7373]' : ''
                                    }`}
                                  >
                                    {hasCap ? `${Math.round(row.monthlyPct)}%` : formatINRShort(row.monthlySpent)}
                                  </span>
                                </div>
                                <div className="w-full h-2 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                                  <div
                                    className={`h-full rounded-md ${
                                      monthOver ? 'bg-[#B83B3B] dark:bg-[#EA7373]' : barColorClass
                                    }`}
                                    style={{ width: `${monthFill}%` }}
                                  />
                                </div>
                              </div>

                              <div className="space-y-0.5">
                                <div className="flex items-center justify-between text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                  <span>Yearly</span>
                                  <span
                                    className={`font-mono-num font-semibold ${
                                      yearOver ? 'text-[#B83B3B] dark:text-[#EA7373]' : ''
                                    }`}
                                  >
                                    {hasCap ? `${Math.round(row.yearlyPct)}%` : formatINRShort(row.yearlySpent)}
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
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Panel>
  );
}
