import React, { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { Loan, Transaction } from '../types/ledger';
import { fmtDateHuman, formatINR, formatINRShort, localDateISO, loanSchedule } from '../lib/ledgerMath';
import { EmptyState, Panel, SectionHeading } from './ui';

type LoanFilter = 'all' | 'open' | 'closed';

interface DashboardLoansSectionProps {
  loans: Loan[];
  transactions: Transaction[];
  onOpenLoans: () => void;
  title?: string;
}

interface LoanAnalyticsItem {
  loan: Loan;
  schedule: ReturnType<typeof loanSchedule>;
  statusKind: 'open' | 'paid' | 'foreclosed';
  principal: number;
  principalPaid: number;
  remainingBalance: number;
  interestPaid: number;
  totalPaid: number;
  monthlyObligation: number;
  foreclosureAmount: number;
  settledDisplay: number;
}

function formatDueText(days: number): string {
  if (days < 0) return `Overdue ${Math.abs(days)}d`;
  if (days === 0) return 'Due today';
  if (days === 1) return 'Tomorrow';
  return `In ${days}d`;
}

function LoanDonutRing({
  principalPaid,
  interestPaid,
  remainingBalance,
  progressPct,
  isClosed,
}: {
  principalPaid: number;
  interestPaid: number;
  remainingBalance: number;
  progressPct: number;
  isClosed: boolean;
}) {
  const size = 76;
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const total = Math.max(principalPaid + interestPaid + remainingBalance, 0);
  const pShare = total > 0 ? principalPaid / total : isClosed ? 1 : 0;
  const iShare = total > 0 ? interestPaid / total : 0;
  const rShare = total > 0 ? remainingBalance / total : isClosed ? 0 : 1;

  const pLen = pShare * circumference;
  const iLen = iShare * circumference;
  const rLen = rShare * circumference;

  const displayPct = Math.round(Math.max(0, Math.min(100, isClosed ? 100 : progressPct)));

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
          className="text-[#EFE9DC] dark:text-[#1A2538]"
        />
        {rLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${rLen} ${circumference}`}
            strokeDashoffset={-(pLen + iLen)}
            className="text-[#3B6EB5] dark:text-[#609BF2]"
          />
        )}
        {iLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${iLen} ${circumference}`}
            strokeDashoffset={-pLen}
            className="text-[#B87914] dark:text-[#E7A83B]"
          />
        )}
        {pLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${pLen} ${circumference}`}
            strokeDashoffset={0}
            className="text-[#2F6647] dark:text-[#57B67D]"
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <span className="font-mono-num text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] leading-none">
          {displayPct}%
        </span>
        <span className="text-[9px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5 leading-none">
          {isClosed ? 'closed' : 'paid'}
        </span>
      </div>
    </div>
  );
}

function PortfolioRingChart({
  principalPaid,
  interestPaid,
  remainingBalance,
  overallPayoffPct,
}: {
  principalPaid: number;
  interestPaid: number;
  remainingBalance: number;
  overallPayoffPct: number;
}) {
  const size = 152;
  const stroke = 14;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = Math.max(principalPaid + interestPaid + remainingBalance, 0);

  const pLen = total > 0 ? (principalPaid / total) * circumference : 0;
  const iLen = total > 0 ? (interestPaid / total) * circumference : 0;
  const rLen = total > 0 ? (remainingBalance / total) * circumference : circumference;

  return (
    <div className="flex flex-col items-center justify-center gap-3">
      <div className="relative w-[152px] h-[152px] flex items-center justify-center">
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            className="text-[#EFE9DC] dark:text-[#1A2538]"
          />
          {rLen > 0.5 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeDasharray={`${rLen} ${circumference}`}
              strokeDashoffset={-(pLen + iLen)}
              className="text-[#3B6EB5] dark:text-[#609BF2]"
            />
          )}
          {iLen > 0.5 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeDasharray={`${iLen} ${circumference}`}
              strokeDashoffset={-pLen}
              className="text-[#B87914] dark:text-[#E7A83B]"
            />
          )}
          {pLen > 0.5 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeDasharray={`${pLen} ${circumference}`}
              strokeDashoffset={0}
              className="text-[#2F6647] dark:text-[#57B67D]"
            />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
          <span className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] leading-tight">
            {overallPayoffPct.toFixed(1)}%
          </span>
          <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] leading-tight mt-0.5">
            principal repaid
          </span>
        </div>
      </div>

      <div className="w-full space-y-1.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#535E70] dark:text-[#A6B3C6]">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#2F6647] dark:bg-[#57B67D]" />
            Principal Paid
          </span>
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {formatINRShort(principalPaid)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#535E70] dark:text-[#A6B3C6]">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#3B6EB5] dark:bg-[#609BF2]" />
            Remaining Balance
          </span>
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {formatINRShort(remainingBalance)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#535E70] dark:text-[#A6B3C6]">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#B87914] dark:bg-[#E7A83B]" />
            Interest Paid
          </span>
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {formatINRShort(interestPaid)}
          </span>
        </div>
      </div>
    </div>
  );
}

export function DashboardLoansSection({
  loans,
  transactions,
  onOpenLoans,
  title = 'All Loans & Amount Analytics',
}: DashboardLoansSectionProps) {
  const [filter, setFilter] = useState<LoanFilter>('all');
  const [activeLoanId, setActiveLoanId] = useState<string | null>(null);

  const items = useMemo<LoanAnalyticsItem[]>(() => {
    return [...loans]
      .sort((a, b) => {
        const orderA = Number.isFinite(Number(a.loanOrder)) ? Number(a.loanOrder) : 9999;
        const orderB = Number.isFinite(Number(b.loanOrder)) ? Number(b.loanOrder) : 9999;
        if (orderA !== orderB) return orderA - orderB;
        const closedA = a.loanStatus === 'Foreclosed' ? 1 : 0;
        const closedB = b.loanStatus === 'Foreclosed' ? 1 : 0;
        if (closedA !== closedB) return closedA - closedB;
        return a.name.localeCompare(b.name);
      })
      .map((loan) => {
        const schedule = loanSchedule(loan, transactions);
        const principal = Math.max(0, Number(loan.principal) || 0);
        const foreclosureAmount = Math.max(0, Number(loan.foreclosureAmount) || 0);
        const isForeclosed = loan.loanStatus === 'Foreclosed';
        const statusKind: LoanAnalyticsItem['statusKind'] = isForeclosed
          ? 'foreclosed'
          : schedule.balance <= 0
            ? 'paid'
            : 'open';

        const remainingBalance = statusKind === 'open' ? Math.max(0, schedule.balance) : 0;
        const principalPaid = Math.max(0, schedule.principalPaid);
        const interestPaid = Math.max(0, schedule.interestPaid);
        const totalPaid = Math.max(0, schedule.totalPaid);
        const monthlyObligation = statusKind === 'open' ? Math.max(0, schedule.payment) : 0;
        const settledDisplay =
          statusKind === 'foreclosed' && principalPaid + interestPaid === 0 && foreclosureAmount > 0
            ? foreclosureAmount
            : principalPaid;

        return {
          loan,
          schedule,
          statusKind,
          principal,
          principalPaid,
          remainingBalance,
          interestPaid,
          totalPaid,
          monthlyObligation,
          foreclosureAmount,
          settledDisplay,
        };
      });
  }, [loans, transactions]);

  const openItems = useMemo(() => items.filter((i) => i.statusKind === 'open'), [items]);
  const closedItems = useMemo(() => items.filter((i) => i.statusKind !== 'open'), [items]);
  const paidCount = useMemo(() => items.filter((i) => i.statusKind === 'paid').length, [items]);
  const foreclosedCount = useMemo(() => items.filter((i) => i.statusKind === 'foreclosed').length, [items]);

  const filteredItems = useMemo(() => {
    if (filter === 'open') return openItems;
    if (filter === 'closed') return closedItems;
    return items;
  }, [filter, items, openItems, closedItems]);

  const totals = useMemo(() => {
    const scope = filteredItems;
    const totalPrincipal = scope.reduce((s, i) => s + i.principal, 0);
    const totalRemaining = scope.reduce((s, i) => s + i.remainingBalance, 0);
    const totalPrincipalPaid = scope.reduce((s, i) => s + i.principalPaid, 0);
    const totalSettledVisual = scope.reduce((s, i) => s + i.settledDisplay, 0);
    const totalInterestPaid = scope.reduce((s, i) => s + i.interestPaid, 0);
    const totalPaid = scope.reduce((s, i) => s + i.totalPaid, 0);
    const totalMonthlyObligation = scope.reduce((s, i) => s + i.monthlyObligation, 0);
    const overallPayoffPct =
      totalPrincipal > 0
        ? Math.min(100, ((totalPrincipal - totalRemaining) / totalPrincipal) * 100)
        : 0;
    return {
      totalPrincipal,
      totalRemaining,
      totalPrincipalPaid,
      totalSettledVisual,
      totalInterestPaid,
      totalPaid,
      totalMonthlyObligation,
      overallPayoffPct,
    };
  }, [filteredItems]);

  const subtitleParts = [`${items.length} total loan${items.length === 1 ? '' : 's'}`, `${openItems.length} open`];
  if (paidCount > 0) subtitleParts.push(`${paidCount} paid off`);
  if (foreclosedCount > 0) subtitleParts.push(`${foreclosedCount} foreclosed`);

  return (
    <Panel>
      <SectionHeading
        title={title}
        subtitle={items.length > 0 ? subtitleParts.join(' · ') : 'Track original principal, repaid amounts, interest & remaining balance'}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {items.length > 0 && (
              <div
                className="inline-flex rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-0.5"
                role="group"
                aria-label="Filter loans by status"
              >
                {(
                  [
                    { key: 'all', label: `All (${items.length})` },
                    { key: 'open', label: `Open (${openItems.length})` },
                    { key: 'closed', label: `Closed (${closedItems.length})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFilter(tab.key)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      filter === tab.key
                        ? 'bg-[#192231] dark:bg-[#2F6647] text-white'
                        : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={onOpenLoans}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
            >
              Open loans
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        }
      />

      {items.length === 0 ? (
        <EmptyState
          title="No loans added yet"
          description="Add household, vehicle, farm, or personal loans to visualize principal, interest, and payoff progress."
          actionLabel="Add Loan"
          onAction={onOpenLoans}
        />
      ) : filteredItems.length === 0 ? (
        <EmptyState
          title={`No ${filter === 'open' ? 'open' : 'closed'} loans`}
          description="Switch the filter back to All to inspect every tracked loan account."
          actionLabel="Show All Loans"
          onAction={() => setFilter('all')}
        />
      ) : (
        <div className="space-y-6">
          {/* Portfolio Mix Ring + Summary Totals */}
          <div className="grid grid-cols-1 lg:grid-cols-[270px_1fr] gap-4 pb-5 border-b border-[#EFE9DC] dark:border-[#27354A]">
            <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] p-4 flex flex-col justify-between">
              <div className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] mb-3">
                Portfolio Mix
              </div>
              <PortfolioRingChart
                principalPaid={totals.totalSettledVisual}
                interestPaid={totals.totalInterestPaid}
                remainingBalance={totals.totalRemaining}
                overallPayoffPct={totals.overallPayoffPct}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 content-stretch">
              <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">Original Principal</div>
                <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
                  {formatINR(totals.totalPrincipal)}
                </div>
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1">
                  Across {filteredItems.length} loan{filteredItems.length === 1 ? '' : 's'}
                </div>
              </div>

              <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">Remaining Balance</div>
                <div className="font-mono-num text-xl font-semibold text-[#3B6EB5] dark:text-[#609BF2] mt-1">
                  {formatINR(totals.totalRemaining)}
                </div>
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1">
                  {totals.overallPayoffPct.toFixed(1)}% principal settled
                </div>
              </div>

              <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">Total Paid (Prin. + Int.)</div>
                <div className="font-mono-num text-xl font-semibold text-[#2F6647] dark:text-[#57B67D] mt-1">
                  {formatINR(totals.totalPaid)}
                </div>
                <div className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1">
                  Prin. {formatINRShort(totals.totalPrincipalPaid)} · Int. {formatINRShort(totals.totalInterestPaid)}
                </div>
              </div>

              <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">Monthly EMI / Interest</div>
                <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
                  {formatINR(totals.totalMonthlyObligation)}
                </div>
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1">
                  {openItems.length > 0 ? `${openItems.length} active monthly schedule${openItems.length === 1 ? '' : 's'}` : 'No active monthly dues'}
                </div>
              </div>
            </div>
          </div>

          {/* Individual Loan Cards Grid — Displays ALL Filtered Loans Without Truncation */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredItems.map((item) => {
              const { loan, schedule, statusKind } = item;
              const isOverdue = statusKind === 'open' && schedule.dueInDays < 0;
              const isInterestOnly = loan.loanMode === 'Renewable - interest only';
              const barTotal = Math.max(item.settledDisplay + item.remainingBalance + item.interestPaid, item.principal, 1);
              const pSharePct = (item.settledDisplay / barTotal) * 100;
              const rSharePct = (item.remainingBalance / barTotal) * 100;
              const iSharePct = (item.interestPaid / barTotal) * 100;

              const statusSummary =
                statusKind === 'foreclosed'
                  ? loan.foreclosureDate
                    ? `Foreclosed · ${fmtDateHuman(loan.foreclosureDate)}`
                    : 'Foreclosed'
                  : statusKind === 'paid'
                    ? 'Paid off'
                    : `${fmtDateHuman(localDateISO(schedule.nextDue))} · ${formatDueText(schedule.dueInDays)}`;

              return (
                <div
                  key={loan.id}
                  onMouseEnter={() => setActiveLoanId(loan.id)}
                  onMouseLeave={() => setActiveLoanId((prev) => (prev === loan.id ? null : prev))}
                  className={`rounded-xl border p-4 transition-colors bg-[#FAF8F3]/60 dark:bg-[#1A2538]/70 ${
                    activeLoanId === loan.id
                      ? 'border-[#2F6647] dark:border-[#57B67D]'
                      : 'border-[#E4DDD0] dark:border-[#27354A]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="min-w-0">
                      <h4 className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                        {loan.name}
                      </h4>
                      <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5 truncate">
                        {loan.lender}
                        {' · '}
                        {isInterestOnly ? 'Interest only' : 'EMI'}
                        {' · '}
                        {schedule.annualRate}% p.a.
                        {' · '}
                        {schedule.installmentsPaidCount} payment{schedule.installmentsPaidCount === 1 ? '' : 's'}
                      </p>
                    </div>
                    <div
                      className={`text-right text-[11px] font-medium shrink-0 ${
                        isOverdue
                          ? 'text-[#B83B3B] dark:text-[#EA7373]'
                          : statusKind === 'open'
                            ? 'text-[#535E70] dark:text-[#A6B3C6]'
                            : 'text-[#2F6647] dark:text-[#57B67D]'
                      }`}
                    >
                      {statusSummary}
                    </div>
                  </div>

                  {/* Donut Gauge + Segmented Amount Proportion Bar */}
                  <div className="flex items-center gap-4 pb-3 mb-3 border-b border-[#EFE9DC] dark:border-[#27354A]">
                    <LoanDonutRing
                      principalPaid={item.settledDisplay}
                      interestPaid={item.interestPaid}
                      remainingBalance={item.remainingBalance}
                      progressPct={schedule.progressPct}
                      isClosed={statusKind !== 'open'}
                    />

                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="text-[#535E70] dark:text-[#A6B3C6]">Amount Mix</span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          {formatINR(item.principal)}
                        </span>
                      </div>
                      <div className="w-full h-2.5 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden flex">
                        {pSharePct > 0 && (
                          <div
                            className="h-full bg-[#2F6647] dark:bg-[#57B67D]"
                            style={{ width: `${Math.min(100, pSharePct)}%` }}
                          />
                        )}
                        {rSharePct > 0 && (
                          <div
                            className="h-full bg-[#3B6EB5] dark:bg-[#609BF2]"
                            style={{ width: `${Math.min(100, rSharePct)}%` }}
                          />
                        )}
                        {iSharePct > 0 && (
                          <div
                            className="h-full bg-[#B87914] dark:bg-[#E7A83B]"
                            style={{ width: `${Math.min(100, iSharePct)}%` }}
                          />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-xs bg-[#2F6647] dark:bg-[#57B67D]" />
                          Prin. Paid
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-xs bg-[#3B6EB5] dark:bg-[#609BF2]" />
                          Balance
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-xs bg-[#B87914] dark:bg-[#E7A83B]" />
                          Interest
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Complete Tabular Breakdown of All Amounts Considered */}
                  <div className="grid grid-cols-3 gap-x-3 gap-y-2.5 text-xs">
                    <div>
                      <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Principal</div>
                      <div className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {formatINRShort(item.principal)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Remaining</div>
                      <div className="font-mono-num font-semibold text-[#3B6EB5] dark:text-[#609BF2]">
                        {formatINRShort(item.remainingBalance)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Principal Paid</div>
                      <div className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">
                        {formatINRShort(item.principalPaid)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Interest Paid</div>
                      <div className="font-mono-num font-semibold text-[#B87914] dark:text-[#E7A83B]">
                        {formatINRShort(item.interestPaid)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Total Paid</div>
                      <div className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {formatINRShort(item.totalPaid)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                        {statusKind === 'foreclosed'
                          ? item.foreclosureAmount > 0
                            ? 'Foreclosure'
                            : 'Status'
                          : isInterestOnly
                            ? 'Interest / mo'
                            : 'Monthly EMI'}
                      </div>
                      <div className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {statusKind === 'foreclosed'
                          ? item.foreclosureAmount > 0
                            ? formatINRShort(item.foreclosureAmount)
                            : 'Settled'
                          : statusKind === 'paid'
                            ? formatINRShort(0)
                            : formatINRShort(item.monthlyObligation)}
                      </div>
                    </div>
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
