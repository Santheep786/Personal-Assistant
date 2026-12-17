import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Landmark,
  Plus,
  Repeat,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type {
  BudgetMap,
  CardConfig,
  ChitFundItem,
  ETFItem,
  LedgerSettings,
  Loan,
  MFItem,
  Reminder,
  Transaction,
} from '../types/ledger';
import {
  cardMatchesMember,
  cardMatchesOwner,
  classifyPaymentChannel,
  fmtDateHuman,
  formatINR,
  formatINRShort,
  fyRange,
  getMemberBudgetMap,
  getMergedFamilyBudgetMap,
  getOutflowBucket,
  getTenureMonthlyCommitments,
  getTransactionPayer,
  getTransactionPayerScope,
  isCalcTransaction,
  isExpenseOutflow,
  monthKey,
  monthLabel,
  parsePaymentMetaNote,
  safeAmount,
  todayISO,
  txEffectiveDate,
  type PaymentChannelKind,
  type TenureCommitmentItem,
  type TenureMonthlySummary,
} from '../lib/ledgerMath';
import { EmptyState, Panel } from './ui';

type BudgetScopeFilter = 'all' | 'my' | 'family';

interface DashboardBudgetsSectionProps {
  myBudgets: BudgetMap;
  familyBudgets: BudgetMap;
  memberBudgets?: Record<string, BudgetMap>;
  transactions: Transaction[];
  settings?: LedgerSettings;
  fyStartYear: number;
  ownerLabel: string;
  showMyScope?: boolean;
  loans?: Loan[];
  mfPortfolio?: MFItem[];
  etfPortfolio?: ETFItem[];
  chitFunds?: ChitFundItem[];
  reminders?: Reminder[];
  onOpenBudgets?: () => void;
  onAddIncome?: () => void;
  onAddExpense?: () => void;
  onSaveBudgets?: (next: BudgetMap) => Promise<void> | void;
  onSaveFamilyBudgets?: (next: BudgetMap) => Promise<void> | void;
  onSaveMemberBudgets?: (next: Record<string, BudgetMap>) => Promise<void> | void;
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

interface ScopeBucketTotals {
  expense: number;
  loan: number;
  investment: number;
}

interface ScopeIncomeRow {
  category: string;
  monthly: number;
  yearly: number;
  monthlyCount: number;
  yearlyCount: number;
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
  monthlyIncome: number;
  yearlyIncome: number;
  monthlyIncomeTxCount: number;
  yearlyIncomeTxCount: number;
  incomeRows: ScopeIncomeRow[];
  monthlyBuckets: ScopeBucketTotals;
  yearlyBuckets: ScopeBucketTotals;
  monthlyRemaining: number;
  yearlyRemaining: number;
  monthlyBudgetPct: number;
  yearlyBudgetPct: number;
  monthlyTxCount: number;
  yearlyTxCount: number;
  budgetedRows: ScopeCategoryRow[];
  uncappedRows: ScopeCategoryRow[];
}

interface PaymentChannelMethod {
  key: string;
  name: string;
  kind: PaymentChannelKind;
  cardConfig?: CardConfig;
  total: number;
  count: number;
  expense: number;
  loan: number;
  investment: number;
  categories: Array<{ name: string; amount: number; count: number }>;
  recentTxs: Array<{
    id: string;
    date: string;
    category: string;
    subcategory: string;
    payer: string;
    amount: number;
    type: Transaction['type'];
  }>;
}

interface PaymentChannelBreakdown {
  bankMethods: PaymentChannelMethod[];
  cardMethods: PaymentChannelMethod[];
  upiCashMethods: PaymentChannelMethod[];
  bankTotals: { total: number; count: number };
  cardTotals: { total: number; count: number };
  upiTotals: { total: number; count: number };
  cashOtherTotals: { total: number; count: number };
  grandTotal: number;
  grandCount: number;
  totalCardLimit: number;
}

interface PayerPeriodDetail {
  total: number;
  count: number;
  expense: number;
  loan: number;
  investment: number;
  income: number;
  transfers: number;
  totalTxCount: number;
  categories: Array<{ name: string; amount: number; count: number }>;
  methods: Array<{ name: string; amount: number; count: number }>;
  recentTxs: Array<{
    id: string;
    date: string;
    category: string;
    subcategory: string;
    type: string;
    via: string;
    amount: number;
    isOutflow: boolean;
  }>;
  paymentBreakdown: PaymentChannelBreakdown;
}

interface PayerSummaryRow {
  payer: string;
  roleLabel: string;
  scope: 'my' | 'family';
  isConfiguredMember: boolean;
  budgetMap: BudgetMap;
  monthlyBudgetCap: number;
  yearlyBudgetCap: number;
  monthly: PayerPeriodDetail;
  yearly: PayerPeriodDetail;
  allTime: PayerPeriodDetail;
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
  income = 0,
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
  income?: number;
  remaining: number;
  budgetPct: number;
  txCount: number;
  combinedPeriodTotal: number;
  tone: 'green' | 'amber';
}) {
  const hasCap = cap > 0;
  const sharePct = combinedPeriodTotal > 0 ? (totalSpent / combinedPeriodTotal) * 100 : 0;
  const netFlow = income - totalSpent;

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

          <div className="pt-1 border-t border-[#EFE9DC] dark:border-[#243247] flex items-center justify-between gap-2">
            <span className="text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">Income</span>
            <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
              +{formatINRShort(income)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">Net Flow</span>
            <span
              className={`font-mono-num font-semibold whitespace-nowrap ${
                netFlow >= 0
                  ? 'text-[#2F6647] dark:text-[#57B67D]'
                  : 'text-[#B83B3B] dark:text-[#EA7373]'
              }`}
            >
              {netFlow >= 0 ? '+' : '-'}
              {formatINRShort(Math.abs(netFlow))}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function MemberExpenseDonutRing({
  expense,
  loan,
  investment,
  sharePct,
}: {
  expense: number;
  loan: number;
  investment: number;
  sharePct: number;
}) {
  const size = 76;
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const total = Math.max(expense + loan + investment, 0);
  const eLen = total > 0 ? (expense / total) * circumference : 0;
  const lLen = total > 0 ? (loan / total) * circumference : 0;
  const iLen = total > 0 ? (investment / total) * circumference : 0;
  const displayPct = Math.round(Math.max(0, Math.min(100, sharePct)));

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
        {iLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${iLen} ${circumference}`}
            strokeDashoffset={-(eLen + lLen)}
            className="text-[#B87914] dark:text-[#E7A83B]"
          />
        )}
        {lLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${lLen} ${circumference}`}
            strokeDashoffset={-eLen}
            className="text-[#3B6EB5] dark:text-[#609BF2]"
          />
        )}
        {eLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${eLen} ${circumference}`}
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
          share
        </span>
      </div>
    </div>
  );
}

export function DashboardBudgetsSection({
  myBudgets,
  familyBudgets,
  memberBudgets = {},
  transactions,
  settings,
  fyStartYear,
  ownerLabel,
  showMyScope = true,
  loans = [],
  mfPortfolio = [],
  etfPortfolio = [],
  chitFunds = [],
  reminders = [],
  onOpenBudgets,
  onAddIncome,
  onAddExpense,
  onSaveBudgets,
  onSaveFamilyBudgets,
  onSaveMemberBudgets,
}: DashboardBudgetsSectionProps) {
  const today = todayISO();
  const thisMonth = monthKey(today);
  const scopeFilter = (showMyScope ? 'all' : 'family') as BudgetScopeFilter;
  const [periodMode, setPeriodMode] = useState<'monthly' | 'yearly'>('monthly');
  const [selectedMonth, setSelectedMonth] = useState<string>(thisMonth);
  const [expandedPayers, setExpandedPayers] = useState<string[]>([]);
  const [expandedChannels, setExpandedChannels] = useState<string[]>([]);
  const [showAllCombinedCats, setShowAllCombinedCats] = useState(false);
  const [isTenureExpanded, setIsTenureExpanded] = useState(true);
  const [tenureFilter, setTenureFilter] = useState<'all' | 'loan' | 'invest' | 'renewal'>('all');

  const { start, end } = fyRange(fyStartYear);
  const fyLabel = `FY ${fyStartYear}–${String(fyStartYear + 1).slice(-2)}`;

  const availableMonths = useMemo(() => {
    const set = new Set<string>([thisMonth]);
    for (const tx of transactions) {
      if (!isCalcTransaction(tx)) continue;
      const mk = monthKey(txEffectiveDate(tx));
      if (/^\d{4}-\d{2}$/.test(mk)) set.add(mk);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions, thisMonth]);

  const activeMonth = availableMonths.includes(selectedMonth) ? selectedMonth : thisMonth;
  const activeMonthLabel = monthLabel(activeMonth);
  const isMonthly = periodMode === 'monthly';
  const activePeriodLabel = isMonthly ? activeMonthLabel : fyLabel;

  // Tenure obligations dynamically calculated for activeMonth
  const tenureSummary = useMemo(
    () =>
      getTenureMonthlyCommitments(activeMonth, {
        loans,
        mfPortfolio,
        etfPortfolio,
        chitFunds,
        reminders,
        transactions,
        settings,
      }),
    [activeMonth, loans, mfPortfolio, etfPortfolio, chitFunds, reminders, transactions, settings]
  );

  // Filtered by active scope (all, my, or family)
  const scopedCommitments = useMemo(() => {
    if (scopeFilter === 'my') return tenureSummary.items.filter((i) => i.payerScope === 'my');
    if (scopeFilter === 'family') return tenureSummary.items.filter((i) => i.payerScope === 'family');
    return tenureSummary.items;
  }, [tenureSummary, scopeFilter]);

  const filteredCommitments = useMemo(() => {
    if (tenureFilter === 'all') return scopedCommitments;
    if (tenureFilter === 'loan') return scopedCommitments.filter((i) => i.kind === 'loan');
    if (tenureFilter === 'invest') return scopedCommitments.filter((i) => i.kind === 'mf_sip' || i.kind === 'etf_sip' || i.kind === 'chit');
    if (tenureFilter === 'renewal') return scopedCommitments.filter((i) => i.kind === 'renewal');
    return scopedCommitments;
  }, [scopedCommitments, tenureFilter]);

  const {
    mySummary,
    familySummary,
    payerRows,
    excludedStats,
    scopeAllTimeOutflow,
    scopeAllTimeCount,
  } = useMemo(() => {
    const calcTx = transactions.filter(isCalcTransaction);
    const expenseTx = calcTx.filter(isExpenseOutflow);
    const monthExpenses = expenseTx.filter((t) => monthKey(txEffectiveDate(t)) === activeMonth);
    const fyExpenses = expenseTx.filter((t) => {
      const d = txEffectiveDate(t);
      return d >= start && d <= end;
    });
    const isIncomeInflow = (t: Transaction) =>
      t.type === 'Income' || String(t.category || '').trim().toLowerCase() === 'mutual fund swp';
    const incomeTx = calcTx.filter(isIncomeInflow);
    const monthIncomes = incomeTx.filter((t) => monthKey(txEffectiveDate(t)) === activeMonth);
    const fyIncomes = incomeTx.filter((t) => {
      const d = txEffectiveDate(t);
      return d >= start && d <= end;
    });

    const excludedTx = calcTx.filter((t) => t.type !== 'Income' && !isExpenseOutflow(t));
    const excludedMonth = excludedTx
      .filter((t) => monthKey(txEffectiveDate(t)) === activeMonth)
      .reduce(
        (acc, t) => ({ sum: acc.sum + safeAmount(t.amount), count: acc.count + 1 }),
        { sum: 0, count: 0 }
      );
    const excludedFy = excludedTx
      .filter((t) => {
        const d = txEffectiveDate(t);
        return d >= start && d <= end;
      })
      .reduce(
        (acc, t) => ({ sum: acc.sum + safeAmount(t.amount), count: acc.count + 1 }),
        { sum: 0, count: 0 }
      );

    const sumBuckets = (list: Transaction[]): ScopeBucketTotals => {
      const buckets: ScopeBucketTotals = { expense: 0, loan: 0, investment: 0 };
      for (const t of list) {
        const amt = safeAmount(t.amount);
        const b = getOutflowBucket(t);
        if (b === 'expense') buckets.expense += amt;
        else if (b === 'loan') buckets.loan += amt;
        else if (b === 'investment') buckets.investment += amt;
      }
      return buckets;
    };

    const buildScopeSummary = (
      key: 'my' | 'family',
      title: string,
      subtitleTag: string,
      map: BudgetMap
    ): ScopeSummary => {
      const scopeMonthExpenses = monthExpenses.filter((t) => getTransactionPayerScope(t, settings) === key);
      const scopeFyExpenses = fyExpenses.filter((t) => getTransactionPayerScope(t, settings) === key);
      const scopeMonthIncomes = monthIncomes.filter((t) => getTransactionPayerScope(t, settings) === key);
      const scopeFyIncomes = fyIncomes.filter((t) => getTransactionPayerScope(t, settings) === key);

      const incomeCatMap = new Map<string, ScopeIncomeRow>();
      for (const t of scopeMonthIncomes) {
        const cat = t.category || 'Other Income';
        const prev = incomeCatMap.get(cat) || { category: cat, monthly: 0, yearly: 0, monthlyCount: 0, yearlyCount: 0 };
        prev.monthly += safeAmount(t.amount);
        prev.monthlyCount += 1;
        incomeCatMap.set(cat, prev);
      }
      for (const t of scopeFyIncomes) {
        const cat = t.category || 'Other Income';
        const prev = incomeCatMap.get(cat) || { category: cat, monthly: 0, yearly: 0, monthlyCount: 0, yearlyCount: 0 };
        prev.yearly += safeAmount(t.amount);
        prev.yearlyCount += 1;
        incomeCatMap.set(cat, prev);
      }
      const incomeRows = Array.from(incomeCatMap.values()).sort(
        (a, b) => Math.max(b.monthly, b.yearly) - Math.max(a.monthly, a.yearly)
      );
      const monthlyIncome = scopeMonthIncomes.reduce((s, t) => s + safeAmount(t.amount), 0);
      const yearlyIncome = scopeFyIncomes.reduce((s, t) => s + safeAmount(t.amount), 0);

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
            sum += safeAmount(t.amount);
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
        monthlyIncome,
        yearlyIncome,
        monthlyIncomeTxCount: scopeMonthIncomes.length,
        yearlyIncomeTxCount: scopeFyIncomes.length,
        incomeRows,
        monthlyBuckets: sumBuckets(scopeMonthExpenses),
        yearlyBuckets: sumBuckets(scopeFyExpenses),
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

    const effectiveFamilyBudgets = getMergedFamilyBudgetMap(familyBudgets, memberBudgets);
    const mySummary = buildScopeSummary(
      'my',
      `${ownerLabel}'s Expenses (My)`,
      'Personal scope · Expenses, EMIs & Investments',
      myBudgets
    );
    const familySummary = buildScopeSummary(
      'family',
      'Family Expenses',
      'Household, shared & member limits · All payments',
      effectiveFamilyBudgets
    );

    const scopeAllTimeOutflow = { my: 0, family: 0 };
    const scopeAllTimeCount = { my: 0, family: 0 };
    for (const tx of expenseTx) {
      const sc = getTransactionPayerScope(tx, settings);
      scopeAllTimeOutflow[sc] += safeAmount(tx.amount);
      scopeAllTimeCount[sc] += 1;
    }

    // Build complete person-by-person ("All Family Persons & Payers") tally across active scope
    const emptyPeriod = (): {
      total: number;
      count: number;
      expense: number;
      loan: number;
      investment: number;
      income: number;
      transfers: number;
      totalTxCount: number;
      catMap: Map<string, { amount: number; count: number }>;
      methodMap: Map<string, { amount: number; count: number }>;
      recentTxs: PayerPeriodDetail['recentTxs'];
      outflowTxs: Transaction[];
    } => ({
      total: 0,
      count: 0,
      expense: 0,
      loan: 0,
      investment: 0,
      income: 0,
      transfers: 0,
      totalTxCount: 0,
      catMap: new Map(),
      methodMap: new Map(),
      recentTxs: [],
      outflowTxs: [],
    });

    type PayerAccum = {
      payer: string;
      roleLabel: string;
      scope: 'my' | 'family';
      isConfiguredMember: boolean;
      orderRank: number;
      monthly: ReturnType<typeof emptyPeriod>;
      yearly: ReturnType<typeof emptyPeriod>;
      allTime: ReturnType<typeof emptyPeriod>;
    };

    const payerMap = new Map<string, PayerAccum>();
    let seedRank = 0;

    const isScopeIncluded = (scope: 'my' | 'family') => {
      if (!showMyScope && scope === 'my') return false;
      if (showMyScope && scopeFilter !== 'all' && scope !== scopeFilter) return false;
      return true;
    };

    const seedPayer = (
      payerName: string,
      scope: 'my' | 'family',
      roleLabel: string,
      isConfiguredMember: boolean
    ) => {
      const cleanName = String(payerName || '').trim();
      if (!cleanName || !isScopeIncluded(scope)) return null;
      const key = `${scope}:${cleanName.toLowerCase()}`;
      let entry = payerMap.get(key);
      if (!entry) {
        entry = {
          payer: cleanName,
          roleLabel,
          scope,
          isConfiguredMember,
          orderRank: seedRank++,
          monthly: emptyPeriod(),
          yearly: emptyPeriod(),
          allTime: emptyPeriod(),
        };
        payerMap.set(key, entry);
      }
      return entry;
    };

    // 1) Pre-seed Owner
    seedPayer(ownerLabel || 'Primary Account', 'my', 'Owner', true);

    // 2) Pre-seed all configured Family Members & Access Emails
    const ownerEmailLower = String(settings?.ownerEmail || '').trim().toLowerCase();
    const seenEmails = new Set<string>(ownerEmailLower ? [ownerEmailLower] : []);
    for (const m of settings?.familyMembers || []) {
      const mEmail = String(m.email || '').trim().toLowerCase();
      if (mEmail && mEmail === ownerEmailLower) continue;
      if (mEmail) seenEmails.add(mEmail);
      const displayName = m.name?.trim() || (mEmail.includes('@') ? mEmail.split('@')[0] : mEmail);
      if (displayName) {
        seedPayer(displayName, 'family', m.relationship?.trim() || 'Family Member', true);
      }
    }
    for (const rawEmail of settings?.accessEmails || []) {
      const clean = String(rawEmail || '').trim().toLowerCase();
      if (!clean || seenEmails.has(clean)) continue;
      seenEmails.add(clean);
      const displayName = clean.includes('@') ? clean.split('@')[0] : clean;
      if (displayName) {
        seedPayer(displayName, 'family', 'Family Access', true);
      }
    }

    // 3) Pre-seed Shared / Household bucket
    seedPayer('Household / Joint', 'family', 'Shared', true);

    const addToPeriod = (acc: ReturnType<typeof emptyPeriod>, tx: Transaction) => {
      const amt = safeAmount(tx.amount);
      const bucket = getOutflowBucket(tx);
      const isOutflow = bucket !== 'excluded';
      const catLower = String(tx.category || '').trim().toLowerCase();
      const meta = parsePaymentMetaNote(tx, settings);
      const via = meta.via || tx.paymentMethod || 'Cash';

      acc.totalTxCount += 1;

      if (isOutflow) {
        acc.total += amt;
        acc.count += 1;
        acc.outflowTxs.push(tx);
        if (bucket === 'expense') acc.expense += amt;
        else if (bucket === 'loan') acc.loan += amt;
        else if (bucket === 'investment') acc.investment += amt;

        const cat = tx.category || 'Miscellaneous';
        const prevCat = acc.catMap.get(cat) || { amount: 0, count: 0 };
        acc.catMap.set(cat, { amount: prevCat.amount + amt, count: prevCat.count + 1 });

        const prevVia = acc.methodMap.get(via) || { amount: 0, count: 0 };
        acc.methodMap.set(via, { amount: prevVia.amount + amt, count: prevVia.count + 1 });
      } else if (tx.type === 'Income' || catLower === 'mutual fund swp') {
        acc.income += amt;
      } else if (tx.type === 'Transfer') {
        acc.transfers += amt;
      }

      acc.recentTxs.push({
        id: tx.id,
        date: txEffectiveDate(tx),
        category: tx.category || tx.type,
        subcategory: tx.subcategory || '',
        type: tx.type,
        via,
        amount: amt,
        isOutflow,
      });
    };

    const ensurePayerForTx = (tx: Transaction) => {
      const payer = getTransactionPayer(tx, settings);
      const scope = getTransactionPayerScope(tx, settings);
      if (!isScopeIncluded(scope)) return null;
      return seedPayer(
        payer,
        scope,
        scope === 'my' ? 'Owner' : payer === 'Household / Joint' ? 'Shared' : 'Recorded Payer',
        false
      );
    };

    // Sort all calcTx newest-first before accumulating so recentTxs is already chronologically ordered
    const sortedCalcTx = [...calcTx].sort((a, b) =>
      txEffectiveDate(b).localeCompare(txEffectiveDate(a))
    );

    for (const tx of sortedCalcTx) {
      const entry = ensurePayerForTx(tx);
      if (!entry) continue;
      const effDate = txEffectiveDate(tx);
      addToPeriod(entry.allTime, tx);
      if (monthKey(effDate) === activeMonth) {
        addToPeriod(entry.monthly, tx);
      }
      if (effDate >= start && effDate <= end) {
        addToPeriod(entry.yearly, tx);
      }
    }

    const buildPersonPaymentBreakdown = (
      scope: 'my' | 'family',
      payerName: string,
      outflowTxs: Transaction[]
    ): PaymentChannelBreakdown => {
      interface MethodAcc {
        key: string;
        name: string;
        kind: PaymentChannelKind;
        cardConfig?: CardConfig;
        total: number;
        count: number;
        expense: number;
        loan: number;
        investment: number;
        catMap: Map<string, { amount: number; count: number }>;
        recentTxs: PaymentChannelMethod['recentTxs'];
      }

      const methodMap = new Map<string, MethodAcc>();

      const seedMethod = (name: string, kind: PaymentChannelKind, cardConfig?: CardConfig) => {
        const cleaned = name.trim();
        if (!cleaned) return null;
        const key = `${kind}::${cleaned.toLowerCase()}`;
        let entry = methodMap.get(key);
        if (!entry) {
          entry = {
            key,
            name: cleaned,
            kind,
            cardConfig,
            total: 0,
            count: 0,
            expense: 0,
            loan: 0,
            investment: 0,
            catMap: new Map(),
            recentTxs: [],
          };
          methodMap.set(key, entry);
        } else if (cardConfig && !entry.cardConfig) {
          entry.cardConfig = cardConfig;
        }
        return entry;
      };

      if (scope === 'my') {
        for (const b of settings?.banks || []) {
          seedMethod(b, 'Bank');
        }
        for (const acc of settings?.ownerProfile?.bankAccounts || []) {
          if (acc.bankName) seedMethod(acc.bankName, 'Bank');
        }
        for (const c of settings?.cards || []) {
          if (cardMatchesOwner(c, settings)) {
            seedMethod(c.name, 'Credit Card', c);
          }
        }
      } else if (payerName !== 'Household / Joint') {
        const payerLower = payerName.trim().toLowerCase();
        const member = (settings?.familyMembers || []).find((m) => {
          const n = (m.name || '').trim().toLowerCase();
          const e = (m.email || '').trim().toLowerCase();
          const prefix = e.includes('@') ? e.split('@')[0] : e;
          return (n && n === payerLower) || (prefix && prefix === payerLower);
        });
        for (const acc of member?.bankAccounts || []) {
          if (acc.bankName) seedMethod(acc.bankName, 'Bank');
        }
        if (member) {
          for (const c of settings?.cards || []) {
            if (cardMatchesMember(c, member)) {
              seedMethod(c.name, 'Credit Card', c);
            }
          }
        }
      }

      for (const tx of outflowTxs) {
        const amt = safeAmount(tx.amount);
        const parsed = parsePaymentMetaNote(tx, settings);
        const rawVia = parsed.via || tx.paymentMethod || 'Cash';
        const { kind, methodLabel, matchedCard } = classifyPaymentChannel(rawVia, settings);
        const entry = seedMethod(methodLabel, kind, matchedCard);
        if (!entry) continue;

        entry.total += amt;
        entry.count += 1;
        const bucket = getOutflowBucket(tx);
        if (bucket === 'loan') entry.loan += amt;
        else if (bucket === 'investment') entry.investment += amt;
        else entry.expense += amt;

        const catKey = tx.category || 'Other';
        const prevCat = entry.catMap.get(catKey) || { amount: 0, count: 0 };
        prevCat.amount += amt;
        prevCat.count += 1;
        entry.catMap.set(catKey, prevCat);

        if (entry.recentTxs.length < 6) {
          entry.recentTxs.push({
            id: tx.id,
            date: txEffectiveDate(tx),
            category: catKey,
            subcategory: tx.subcategory || '',
            payer: getTransactionPayer(tx, settings),
            amount: amt,
            type: tx.type,
          });
        }
      }

      const toMethodList = (kinds: PaymentChannelKind[]): PaymentChannelMethod[] =>
        Array.from(methodMap.values())
          .filter((m) => kinds.includes(m.kind))
          .map((m) => ({
            ...m,
            categories: Array.from(m.catMap.entries())
              .map(([name, info]) => ({ name, amount: info.amount, count: info.count }))
              .sort((a, b) => b.amount - a.amount),
          }))
          .sort((a, b) => b.total - a.total || b.count - a.count || a.name.localeCompare(b.name));

      const bankMethods = toMethodList(['Bank']);
      const cardMethods = toMethodList(['Credit Card']);
      const upiMethods = toMethodList(['UPI']);
      const cashOtherMethods = toMethodList(['Cash', 'Other']);

      const sumMethods = (list: PaymentChannelMethod[]) => ({
        total: list.reduce((s, m) => s + m.total, 0),
        count: list.reduce((s, m) => s + m.count, 0),
      });

      const bankTotals = sumMethods(bankMethods);
      const cardTotals = sumMethods(cardMethods);
      const upiTotals = sumMethods(upiMethods);
      const cashOtherTotals = sumMethods(cashOtherMethods);
      const grandTotal = bankTotals.total + cardTotals.total + upiTotals.total + cashOtherTotals.total;
      const grandCount = bankTotals.count + cardTotals.count + upiTotals.count + cashOtherTotals.count;
      const totalCardLimit = cardMethods.reduce(
        (s, m) => s + Math.max(0, Number(m.cardConfig?.creditLimit) || 0),
        0
      );

      return {
        bankMethods,
        cardMethods,
        upiCashMethods: [...upiMethods, ...cashOtherMethods].filter((m) => m.total > 0 || m.count > 0),
        bankTotals,
        cardTotals,
        upiTotals,
        cashOtherTotals,
        grandTotal,
        grandCount,
        totalCardLimit,
      };
    };

    const toDetail = (
      p: ReturnType<typeof emptyPeriod>,
      scope: 'my' | 'family',
      payerName: string
    ): PayerPeriodDetail => ({
      total: p.total,
      count: p.count,
      expense: p.expense,
      loan: p.loan,
      investment: p.investment,
      income: p.income,
      transfers: p.transfers,
      totalTxCount: p.totalTxCount,
      categories: Array.from(p.catMap.entries())
        .map(([name, info]) => ({ name, amount: info.amount, count: info.count }))
        .sort((a, b) => b.amount - a.amount),
      methods: Array.from(p.methodMap.entries())
        .map(([name, info]) => ({ name, amount: info.amount, count: info.count }))
        .sort((a, b) => b.amount - a.amount),
      recentTxs: p.recentTxs.slice(0, 6),
      paymentBreakdown: buildPersonPaymentBreakdown(scope, payerName, p.outflowTxs),
    });

    const settingsWithMembers: Partial<LedgerSettings> = {
      ...(settings || {}),
      memberBudgets,
    };

    const payerRows: PayerSummaryRow[] = Array.from(payerMap.values())
      .map((entry) => {
        const budgetMap: BudgetMap =
          entry.scope === 'my'
            ? myBudgets
            : entry.payer === 'Household / Joint'
              ? familyBudgets
              : getMemberBudgetMap(settingsWithMembers, entry.payer);
        const monthlyBudgetCap = Object.values(budgetMap).reduce(
          (s, v) => s + Math.max(0, Number(v) || 0),
          0
        );
        return {
          payer: entry.payer,
          roleLabel: entry.roleLabel,
          scope: entry.scope,
          isConfiguredMember: entry.isConfiguredMember,
          orderRank: entry.orderRank,
          budgetMap,
          monthlyBudgetCap,
          yearlyBudgetCap: monthlyBudgetCap * 12,
          monthly: toDetail(entry.monthly, entry.scope, entry.payer),
          yearly: toDetail(entry.yearly, entry.scope, entry.payer),
          allTime: toDetail(entry.allTime, entry.scope, entry.payer),
        };
      })
      .sort(
        (a, b) =>
          b.monthly.total - a.monthly.total ||
          b.yearly.total - a.yearly.total ||
          b.allTime.total - a.allTime.total ||
          b.monthlyBudgetCap - a.monthlyBudgetCap ||
          Number(b.isConfiguredMember) - Number(a.isConfiguredMember) ||
          a.orderRank - b.orderRank ||
          a.payer.localeCompare(b.payer)
      )
      .map(({ orderRank: _ignored, ...rest }) => rest);

    return {
      mySummary,
      familySummary,
      payerRows,
      excludedStats: { month: excludedMonth, fy: excludedFy },
      scopeAllTimeOutflow,
      scopeAllTimeCount,
    };
  }, [myBudgets, familyBudgets, memberBudgets, transactions, settings, activeMonth, start, end, ownerLabel, showMyScope, scopeFilter]);

  const activeScopes = useMemo(() => {
    const list: ScopeSummary[] = [];
    if (showMyScope && (scopeFilter === 'all' || scopeFilter === 'my')) list.push(mySummary);
    if (scopeFilter === 'all' || scopeFilter === 'family') list.push(familySummary);
    return list;
  }, [showMyScope, scopeFilter, mySummary, familySummary]);

  const combinedMonthlyCap = activeScopes.reduce((s, sc) => s + sc.monthlyCap, 0);
  const combinedYearlyCap = combinedMonthlyCap * 12;
  const combinedCappedMonthlySpent = activeScopes.reduce((s, sc) => s + sc.cappedMonthlySpent, 0);
  const combinedCappedYearlySpent = activeScopes.reduce((s, sc) => s + sc.cappedYearlySpent, 0);
  const combinedTotalMonthlySpent = activeScopes.reduce((s, sc) => s + sc.totalMonthlySpent, 0);
  const combinedTotalYearlySpent = activeScopes.reduce((s, sc) => s + sc.totalYearlySpent, 0);
  const combinedMonthlyIncome = activeScopes.reduce((s, sc) => s + sc.monthlyIncome, 0);
  const combinedYearlyIncome = activeScopes.reduce((s, sc) => s + sc.yearlyIncome, 0);
  const combinedMonthlyNet = combinedMonthlyIncome - combinedTotalMonthlySpent;
  const combinedYearlyNet = combinedYearlyIncome - combinedTotalYearlySpent;
  const combinedAllTimeOutflow = activeScopes.reduce((s, sc) => s + scopeAllTimeOutflow[sc.key], 0);
  const combinedAllTimeCount = activeScopes.reduce((s, sc) => s + scopeAllTimeCount[sc.key], 0);
  const hasAnyData =
    combinedMonthlyCap > 0 ||
    combinedTotalMonthlySpent > 0 ||
    combinedTotalYearlySpent > 0 ||
    combinedMonthlyIncome > 0 ||
    combinedYearlyIncome > 0 ||
    combinedAllTimeOutflow > 0 ||
    (settings?.familyMembers?.length || 0) > 0 ||
    (settings?.accessEmails?.length || 0) > 0;

  const mixSegments: OutflowMixSegment[] = useMemo(() => {
    const segs: OutflowMixSegment[] = [];
    if (showMyScope && (scopeFilter === 'all' || scopeFilter === 'my')) {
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
    if (!showMyScope || scopeFilter === 'all' || scopeFilter === 'family') {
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
    }
    return segs;
  }, [isMonthly, showMyScope, scopeFilter, mySummary, familySummary]);

  return (
    <Panel>
      {!hasAnyData ? (
        <EmptyState
          title="No monthly or yearly income, expenses, or limits yet"
          description="Log income, expenses, loan EMIs, and MF SIPs or set category limits to track My and Family monthly and financial-year cash flow."
          actionLabel={onAddIncome ? 'Add Income' : onOpenBudgets ? 'Set Limits' : undefined}
          onAction={onAddIncome || onOpenBudgets}
        />
      ) : (
        <div className="space-y-6">
          {/* Common Dashboard Period Bar (Monthly / Yearly) */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#EFE9DC] dark:border-[#27354A]">
            <div className="min-w-0">
              <h3 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">
                Expense &amp; Budget Overview · {isMonthly ? `Monthly (${activeMonthLabel})` : `Yearly (${fyLabel})`}
              </h3>
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] font-mono-num mt-0.5">
                Income +{formatINRShort(isMonthly ? combinedMonthlyIncome : combinedYearlyIncome)} · Outflow{' '}
                {formatINRShort(isMonthly ? combinedTotalMonthlySpent : combinedTotalYearlySpent)} · Net{' '}
                {(isMonthly ? combinedMonthlyNet : combinedYearlyNet) >= 0 ? '+' : '-'}
                {formatINRShort(Math.abs(isMonthly ? combinedMonthlyNet : combinedYearlyNet))}
                {(isMonthly ? combinedMonthlyCap : combinedYearlyCap) > 0
                  ? ` · Cap ${formatINRShort(isMonthly ? combinedMonthlyCap : combinedYearlyCap)}`
                  : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isMonthly && (
                <select
                  aria-label="Select month"
                  value={activeMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:ring-2 focus:ring-[#2F6647]"
                >
                  {availableMonths.map((mk) => (
                    <option key={mk} value={mk}>
                      {monthLabel(mk)}
                      {mk === thisMonth ? ' (Current)' : ''}
                    </option>
                  ))}
                </select>
              )}

              <div
                className="inline-flex rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-0.5 text-xs font-semibold shrink-0"
                role="group"
                aria-label="Dashboard period selection"
              >
                <button
                  type="button"
                  onClick={() => setPeriodMode('monthly')}
                  className={`px-3 py-1 rounded-md transition-colors whitespace-nowrap ${
                    isMonthly
                      ? 'bg-[#192231] dark:bg-[#2F6647] text-white'
                      : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setPeriodMode('yearly')}
                  className={`px-3 py-1 rounded-md transition-colors whitespace-nowrap ${
                    !isMonthly
                      ? 'bg-[#192231] dark:bg-[#2F6647] text-white'
                      : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                  }`}
                >
                  Yearly ({fyLabel})
                </button>
              </div>
            </div>
          </div>

          {/* Top Summary: Outflow Mix Donut + Active Period KPIs */}
          <div className="grid grid-cols-1 lg:grid-cols-[310px_1fr] gap-4 pb-5 border-b border-[#EFE9DC] dark:border-[#27354A]">
            <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] p-4 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                  Outflow &amp; Budget Mix
                </span>
                <span className="font-mono-num text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                  {activePeriodLabel}
                </span>
              </div>

              <OutflowMixDonut
                segments={mixSegments}
                totalOutflow={isMonthly ? combinedTotalMonthlySpent : combinedTotalYearlySpent}
                periodSubtitle={activePeriodLabel}
                cappedSpent={isMonthly ? combinedCappedMonthlySpent : combinedCappedYearlySpent}
                totalCap={isMonthly ? combinedMonthlyCap : combinedYearlyCap}
              />
            </div>

            <div className={`grid grid-cols-1 ${showMyScope ? 'sm:grid-cols-2' : ''} gap-3 content-stretch`}>
              {showMyScope && (
                <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                    <span>
                      {isMonthly ? `My Monthly Outflow (${activeMonthLabel})` : `My Yearly Outflow (${fyLabel})`}
                    </span>
                    <span className="font-mono-num whitespace-nowrap">
                      {isMonthly ? mySummary.monthlyTxCount : mySummary.yearlyTxCount} tx
                    </span>
                  </div>
                  <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                    {formatINR(isMonthly ? mySummary.totalMonthlySpent : mySummary.totalYearlySpent)}
                  </div>
                  <div className="space-y-0.5 text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                    <div className="flex items-center justify-between gap-2">
                      <span>Budgeted</span>
                      <span className="whitespace-nowrap">
                        <span className="font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          {formatINRShort(isMonthly ? mySummary.cappedMonthlySpent : mySummary.cappedYearlySpent)}
                        </span>
                        {(isMonthly ? mySummary.monthlyCap : mySummary.yearlyCap) > 0
                          ? ` / ${formatINRShort(isMonthly ? mySummary.monthlyCap : mySummary.yearlyCap)} (${Math.round(isMonthly ? mySummary.monthlyBudgetPct : mySummary.yearlyBudgetPct)}%)`
                          : ' · No cap'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Uncapped</span>
                      <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                        {formatINRShort(isMonthly ? mySummary.uncappedMonthlySpent : mySummary.uncappedYearlySpent)}
                      </span>
                    </div>
                    <div className="pt-1 border-t border-[#EFE9DC] dark:border-[#243247] text-[10px] truncate">
                      Exp {formatINRShort(isMonthly ? mySummary.monthlyBuckets.expense : mySummary.yearlyBuckets.expense)} · Loan{' '}
                      {formatINRShort(isMonthly ? mySummary.monthlyBuckets.loan : mySummary.yearlyBuckets.loan)} · Inv{' '}
                      {formatINRShort(isMonthly ? mySummary.monthlyBuckets.investment : mySummary.yearlyBuckets.investment)}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="text-[#2F6647] dark:text-[#57B67D] font-semibold">
                        Income +{formatINRShort(isMonthly ? mySummary.monthlyIncome : mySummary.yearlyIncome)}
                      </span>
                      <span
                        className={`font-semibold ${
                          (isMonthly
                            ? mySummary.monthlyIncome - mySummary.totalMonthlySpent
                            : mySummary.yearlyIncome - mySummary.totalYearlySpent) >= 0
                            ? 'text-[#2F6647] dark:text-[#57B67D]'
                            : 'text-[#B83B3B] dark:text-[#EA7373]'
                        }`}
                      >
                        Net{' '}
                        {(isMonthly
                          ? mySummary.monthlyIncome - mySummary.totalMonthlySpent
                          : mySummary.yearlyIncome - mySummary.totalYearlySpent) >= 0
                          ? '+'
                          : '-'}
                        {formatINRShort(
                          Math.abs(
                            isMonthly
                              ? mySummary.monthlyIncome - mySummary.totalMonthlySpent
                              : mySummary.yearlyIncome - mySummary.totalYearlySpent
                          )
                        )}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                  <span>
                    {isMonthly ? `Family Monthly Outflow (${activeMonthLabel})` : `Family Yearly Outflow (${fyLabel})`}
                  </span>
                  <span className="font-mono-num whitespace-nowrap">
                    {isMonthly ? familySummary.monthlyTxCount : familySummary.yearlyTxCount} tx
                  </span>
                </div>
                <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                  {formatINR(isMonthly ? familySummary.totalMonthlySpent : familySummary.totalYearlySpent)}
                </div>
                <div className="space-y-0.5 text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                  <div className="flex items-center justify-between gap-2">
                    <span>Budgeted</span>
                    <span className="whitespace-nowrap">
                      {(isMonthly ? familySummary.monthlyCap : familySummary.yearlyCap) > 0 ? (
                        <>
                          <span className="font-semibold text-[#B87914] dark:text-[#E7A83B]">
                            {formatINRShort(isMonthly ? familySummary.cappedMonthlySpent : familySummary.cappedYearlySpent)}
                          </span>
                          {` / ${formatINRShort(isMonthly ? familySummary.monthlyCap : familySummary.yearlyCap)} (${Math.round(isMonthly ? familySummary.monthlyBudgetPct : familySummary.yearlyBudgetPct)}%)`}
                        </>
                      ) : (
                        'No limits set'
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Uncapped</span>
                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                      {formatINRShort(isMonthly ? familySummary.uncappedMonthlySpent : familySummary.uncappedYearlySpent)}
                    </span>
                  </div>
                  <div className="pt-1 border-t border-[#EFE9DC] dark:border-[#243247] text-[10px] truncate">
                    Exp {formatINRShort(isMonthly ? familySummary.monthlyBuckets.expense : familySummary.yearlyBuckets.expense)} · Loan{' '}
                    {formatINRShort(isMonthly ? familySummary.monthlyBuckets.loan : familySummary.yearlyBuckets.loan)} · Inv{' '}
                    {formatINRShort(isMonthly ? familySummary.monthlyBuckets.investment : familySummary.yearlyBuckets.investment)}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="text-[#2F6647] dark:text-[#57B67D] font-semibold">
                      Income +{formatINRShort(isMonthly ? familySummary.monthlyIncome : familySummary.yearlyIncome)}
                    </span>
                    <span
                      className={`font-semibold ${
                        (isMonthly
                          ? familySummary.monthlyIncome - familySummary.totalMonthlySpent
                          : familySummary.yearlyIncome - familySummary.totalYearlySpent) >= 0
                          ? 'text-[#2F6647] dark:text-[#57B67D]'
                          : 'text-[#B83B3B] dark:text-[#EA7373]'
                      }`}
                    >
                      Net{' '}
                      {(isMonthly
                        ? familySummary.monthlyIncome - familySummary.totalMonthlySpent
                        : familySummary.yearlyIncome - familySummary.totalYearlySpent) >= 0
                        ? '+'
                        : '-'}
                      {formatINRShort(
                        Math.abs(
                          isMonthly
                            ? familySummary.monthlyIncome - familySummary.totalMonthlySpent
                            : familySummary.yearlyIncome - familySummary.totalYearlySpent
                        )
                      )}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Tenure-Linked Obligations & Regular Spends Section */}
          <div className="rounded-xl border border-[#3B6EB5]/30 dark:border-[#609BF2]/30 bg-[#FAF8F3]/70 dark:bg-[#1A2538]/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-[#EFE9DC] dark:border-[#27354A]">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#3B6EB5] dark:text-[#609BF2]" />
                  <h4 className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                    Tenure-Linked Obligations &amp; Regular Spends ({activePeriodLabel})
                  </h4>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#3B6EB5]/10 dark:bg-[#609BF2]/20 text-[#3B6EB5] dark:text-[#609BF2] font-semibold">
                    {scopedCommitments.length} Active {showMyScope ? 'My & Family' : 'Family'}
                  </span>
                </div>
                <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                  Loan EMIs, Investment SIPs, Chit Funds &amp; Recurring Spends tied directly to their active tenure period.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsTenureExpanded((prev) => !prev)}
                  className="p-1 rounded-md text-[#535E70] dark:text-[#A6B3C6] hover:bg-[#EFE9DC] dark:hover:bg-[#27354A] transition-colors"
                  aria-label={isTenureExpanded ? 'Collapse tenure obligations' : 'Expand tenure obligations'}
                >
                  {isTenureExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {isTenureExpanded && (
              <div className="space-y-3 pt-1">
                {/* Metric Strip */}
                {scopedCommitments.length > 0 && (() => {
                  const totalObligation = scopedCommitments.reduce((s, i) => s + i.monthlyAmount, 0);
                  const totalPaid = scopedCommitments.reduce((s, i) => s + i.paidInMonth, 0);
                  const pendingDue = Math.max(0, totalObligation - totalPaid);
                  const paidCount = scopedCommitments.filter((i) => i.isPaidThisMonth).length;

                  return (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                      <div className="p-2 rounded-lg bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A]">
                        <span className="block text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Monthly Obligation</span>
                        <span className="font-mono-num text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          {formatINR(totalObligation)}
                        </span>
                      </div>
                      <div className="p-2 rounded-lg bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A]">
                        <span className="block text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Paid in {activeMonthLabel}</span>
                        <span className="font-mono-num text-sm font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          {formatINR(totalPaid)}
                        </span>
                      </div>
                      <div className="p-2 rounded-lg bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A]">
                        <span className="block text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Pending / Due</span>
                        <span className="font-mono-num text-sm font-semibold text-[#B87914] dark:text-[#E7A83B]">
                          {formatINR(pendingDue)}
                        </span>
                      </div>
                      <div className="p-2 rounded-lg bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A]">
                        <span className="block text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Payment Status</span>
                        <span
                          className={`font-mono-num text-sm font-semibold ${
                            paidCount === scopedCommitments.length
                              ? 'text-[#2F6647] dark:text-[#57B67D]'
                              : 'text-[#192231] dark:text-[#EEF2F7]'
                          }`}
                        >
                          {paidCount} of {scopedCommitments.length} Paid
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Filter Pills */}
                {scopedCommitments.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setTenureFilter('all')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                        tenureFilter === 'all'
                          ? 'bg-[#3B6EB5] text-white'
                          : 'bg-[#EFE9DC] dark:bg-[#27354A] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                      }`}
                    >
                      All ({scopedCommitments.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTenureFilter('loan')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                        tenureFilter === 'loan'
                          ? 'bg-[#3B6EB5] text-white'
                          : 'bg-[#EFE9DC] dark:bg-[#27354A] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                      }`}
                    >
                      Loan EMIs ({scopedCommitments.filter((i) => i.kind === 'loan').length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTenureFilter('invest')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                        tenureFilter === 'invest'
                          ? 'bg-[#3B6EB5] text-white'
                          : 'bg-[#EFE9DC] dark:bg-[#27354A] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                      }`}
                    >
                      Investments &amp; Chits ({scopedCommitments.filter((i) => i.kind === 'mf_sip' || i.kind === 'etf_sip' || i.kind === 'chit').length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTenureFilter('renewal')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                        tenureFilter === 'renewal'
                          ? 'bg-[#3B6EB5] text-white'
                          : 'bg-[#EFE9DC] dark:bg-[#27354A] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                      }`}
                    >
                      Regular Spends ({scopedCommitments.filter((i) => i.kind === 'renewal').length})
                    </button>
                  </div>
                )}

                {/* Items Grid */}
                {filteredCommitments.length === 0 ? (
                  <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] py-3 text-center border border-dashed border-[#E4DDD0] dark:border-[#27354A] rounded-lg">
                    No active tenure commitments scheduled for {activeMonthLabel}.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {filteredCommitments.map((item) => {
                      const budgetMapForScope = item.payerScope === 'my' ? myBudgets : familyBudgets;
                      const isBudgeted = (budgetMapForScope[item.category] || 0) >= item.monthlyAmount;

                      return (
                        <div
                          key={item.id}
                          className="p-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] space-y-1.5 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate block">
                                {item.name}
                              </span>
                              <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] truncate block">
                                {item.category}
                                {item.institutionOrOrganizer && ` · ${item.institutionOrOrganizer}`}
                              </span>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="font-mono-num font-semibold text-xs text-[#192231] dark:text-[#EEF2F7]">
                                {formatINR(item.monthlyAmount)}
                              </span>
                              <span className="block text-[9px] text-[#535E70] dark:text-[#A6B3C6]">/mo</span>
                            </div>
                          </div>

                          {/* Tenure Progress Track */}
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-between text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                              <span className="truncate">{item.tenureLabel}</span>
                              <span className="font-mono-num shrink-0">{Math.round(item.tenureProgressPct)}%</span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#3B6EB5] dark:bg-[#609BF2]"
                                style={{ width: `${Math.min(100, Math.max(2, item.tenureProgressPct))}%` }}
                              />
                            </div>
                          </div>

                          {/* Status and Scope Badge */}
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#EFE9DC] dark:border-[#27354A]/60 text-[10px]">
                            <div>
                              {item.isPaidThisMonth ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-[#2F6647] dark:text-[#57B67D]">
                                  <CheckCircle2 className="w-3 h-3" />
                                  Paid {formatINRShort(item.paidInMonth)}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 font-medium text-[#B87914] dark:text-[#E7A83B]">
                                  <Clock className="w-3 h-3" />
                                  Due in {activeMonthLabel}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[#535E70] dark:text-[#A6B3C6]">
                                {item.payerScope === 'my' ? 'My' : 'Family'}
                              </span>
                              {isBudgeted ? (
                                <span className="inline-flex items-center gap-0.5 text-[#2F6647] dark:text-[#57B67D] font-medium">
                                  <Check className="w-3 h-3" />
                                  Budgeted
                                </span>
                              ) : (
                                <span className="text-[#B83B3B] dark:text-[#EA7373] font-medium">
                                  Unbudgeted
                                </span>
                              )}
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

          {/* Income & Net Cash Flow Breakdown */}
          {(() => {
            const periodTag = activePeriodLabel;
            const totalIncome = isMonthly ? combinedMonthlyIncome : combinedYearlyIncome;
            const totalOutflow = isMonthly ? combinedTotalMonthlySpent : combinedTotalYearlySpent;
            const netFlow = isMonthly ? combinedMonthlyNet : combinedYearlyNet;

            const incomeCatRows = activeScopes
              .flatMap((sc) =>
                sc.incomeRows.map((row) => ({
                  id: `${sc.key}::${row.category}`,
                  category: row.category,
                  scopeTag: sc.key === 'my' ? 'My' : 'Family',
                  amount: isMonthly ? row.monthly : row.yearly,
                  count: isMonthly ? row.monthlyCount : row.yearlyCount,
                }))
              )
              .filter((r) => r.amount > 0)
              .sort((a, b) => b.amount - a.amount);

            const maxIncomeRow = Math.max(1, ...incomeCatRows.map((r) => r.amount));
            const maxCompare = Math.max(1, totalIncome, totalOutflow);

            return (
              <div className="rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3]/60 dark:bg-[#1A2538]/70 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      Income &amp; Net Cash Flow ({periodTag})
                    </h4>
                    <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                      Income sources vs total outflows ·{' '}
                      {incomeCatRows.length > 0
                        ? `${incomeCatRows.length} active income source${incomeCatRows.length === 1 ? '' : 's'}`
                        : `No income entries logged for ${periodTag}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono-num">
                    <span className="font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                      In +{formatINR(totalIncome)}
                    </span>
                    <span className="font-semibold text-[#B83B3B] dark:text-[#EA7373] whitespace-nowrap">
                      Out -{formatINR(totalOutflow)}
                    </span>
                    <span
                      className={`font-semibold whitespace-nowrap ${
                        netFlow >= 0 ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'
                      }`}
                    >
                      Net {netFlow >= 0 ? '+' : '-'}
                      {formatINR(Math.abs(netFlow))}
                    </span>
                    {onAddIncome && (
                      <button
                        type="button"
                        onClick={onAddIncome}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#2F6647] text-white text-[11px] font-sans font-semibold hover:bg-[#255239] transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-3 h-3" />
                        Add Income
                      </button>
                    )}
                    {onAddExpense && (
                      <button
                        type="button"
                        onClick={onAddExpense}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] text-[11px] font-sans font-semibold hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-3 h-3 text-[#B83B3B] dark:text-[#EA7373]" />
                        Add Expense
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                  <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-3 space-y-2.5 text-xs">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-[#192231] dark:text-[#EEF2F7]">Total Income ({periodTag})</span>
                        <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          +{formatINR(totalIncome)}
                        </span>
                      </div>
                      <div className="w-full h-2.5 rounded-md bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden">
                        <div
                          className="h-full rounded-md bg-[#2F6647] dark:bg-[#57B67D]"
                          style={{ width: `${totalIncome > 0 ? Math.max(2, (totalIncome / maxCompare) * 100) : 0}%` }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-[#192231] dark:text-[#EEF2F7]">Total Outflow ({periodTag})</span>
                        <span className="font-mono-num font-semibold text-[#B83B3B] dark:text-[#EA7373]">
                          -{formatINR(totalOutflow)}
                        </span>
                      </div>
                      <div className="w-full h-2.5 rounded-md bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden">
                        <div
                          className="h-full rounded-md bg-[#B83B3B] dark:bg-[#EA7373]"
                          style={{ width: `${totalOutflow > 0 ? Math.max(2, (totalOutflow / maxCompare) * 100) : 0}%` }}
                        />
                      </div>
                    </div>

                    <div className="pt-1.5 border-t border-[#EFE9DC] dark:border-[#27354A] flex items-center justify-between text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                      <span>
                        {showMyScope ? `My In +${formatINRShort(isMonthly ? mySummary.monthlyIncome : mySummary.yearlyIncome)}` : 'Family Scope'}
                      </span>
                      <span>
                        Family In +{formatINRShort(isMonthly ? familySummary.monthlyIncome : familySummary.yearlyIncome)}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                      <span>Income Sources ({periodTag})</span>
                      <span className="font-mono-num">
                        {incomeCatRows.length} {incomeCatRows.length === 1 ? 'category' : 'categories'}
                      </span>
                    </div>
                    {incomeCatRows.length === 0 ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 py-2 text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                        <span>Salary, farm sales, milk income, dividends, or SWP will break down here.</span>
                        {onAddIncome && (
                          <button
                            type="button"
                            onClick={onAddIncome}
                            className="font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                          >
                            Log first income →
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {incomeCatRows.slice(0, 6).map((row) => {
                          const sharePct = totalIncome > 0 ? (row.amount / totalIncome) * 100 : 0;
                          const barW = Math.min(100, (row.amount / maxIncomeRow) * 100);
                          return (
                            <div key={row.id} className="space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="truncate font-medium text-[#192231] dark:text-[#EEF2F7]">
                                  {row.category}
                                  {activeScopes.length > 1 && (
                                    <span className="text-[10px] font-normal text-[#535E70] dark:text-[#A6B3C6] ml-1">
                                      · {row.scopeTag}
                                    </span>
                                  )}
                                  {row.count > 0 && (
                                    <span className="text-[10px] font-normal text-[#535E70] dark:text-[#A6B3C6] ml-1">
                                      · {row.count} tx
                                    </span>
                                  )}
                                </span>
                                <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap shrink-0">
                                  +{formatINRShort(row.amount)} ({Math.round(sharePct)}%)
                                </span>
                              </div>
                              <div className="w-full h-1.5 rounded-sm bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden">
                                <div
                                  className="h-full rounded-sm bg-[#2F6647] dark:bg-[#57B67D]"
                                  style={{ width: `${Math.max(2, barW)}%` }}
                                />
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
          })()}

          {/* Combined Budget vs Actual Expense Chart (Same Axis & Bar Track) */}
          {(() => {
            const periodTag = activePeriodLabel;
            const totalCap = isMonthly ? combinedMonthlyCap : combinedYearlyCap;
            const totalSpent = isMonthly ? combinedTotalMonthlySpent : combinedTotalYearlySpent;
            const totalCapped = isMonthly ? combinedCappedMonthlySpent : combinedCappedYearlySpent;
            const totalUncapped = Math.max(0, totalSpent - totalCapped);
            const totalBudgetPct = totalCap > 0 ? (totalSpent / totalCap) * 100 : 0;
            const totalScaleMax = Math.max(1, totalCap, totalSpent);
            const totalCapPctOnScale = totalCap > 0 ? Math.min(100, (totalCap / totalScaleMax) * 100) : 0;
            const totalSpentPctOnScale = totalSpent > 0 ? Math.min(100, (totalSpent / totalScaleMax) * 100) : 0;
            const totalDelta = totalCap - totalSpent;

            const combinedRows = activeScopes
              .flatMap((scope) => {
                const scopeTag = scope.key === 'my' ? 'My' : 'Family';
                return [...scope.budgetedRows, ...scope.uncappedRows].map((row) => {
                  const limit = isMonthly ? row.monthlyLimit : row.yearlyLimit;
                  const spent = isMonthly ? row.monthlySpent : row.yearlySpent;
                  const txCount = isMonthly ? row.monthlyTxCount : row.yearlyTxCount;
                  const pct = limit > 0 ? (spent / limit) * 100 : isMonthly ? row.monthlyPct : row.yearlyPct;
                  return {
                    id: `${scope.key}::${row.category}`,
                    category: row.category,
                    scopeKey: scope.key,
                    scopeTag,
                    limit,
                    spent,
                    txCount,
                    pct,
                  };
                });
              })
              .filter((r) => r.limit > 0 || r.spent > 0)
              .sort((a, b) => Math.max(b.limit, b.spent) - Math.max(a.limit, a.spent) || b.spent - a.spent);

            if (combinedRows.length === 0 && totalCap <= 0 && totalSpent <= 0) return null;

            const maxRowScale = Math.max(1, ...combinedRows.map((r) => Math.max(r.limit, r.spent)));
            const visibleRows = showAllCombinedCats ? combinedRows : combinedRows.slice(0, 8);

            return (
              <div className="rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3]/60 dark:bg-[#1A2538]/70 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      Budget vs Actual Expense — Combined Chart ({periodTag})
                    </h4>
                    <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                      Budget cap frame &amp; actual outflow plotted together on the same scale ·{' '}
                      {combinedRows.length} {combinedRows.length === 1 ? 'category' : 'categories'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-xs border border-[#3B6EB5] dark:border-[#609BF2] bg-[#3B6EB5]/20 dark:bg-[#609BF2]/20" />
                        Budget Cap
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#2F6647] dark:bg-[#57B67D]" />
                        Under
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#B87914] dark:bg-[#E7A83B]" />
                        Tight (&ge;75%)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#B83B3B] dark:bg-[#EA7373]" />
                        Over
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#64748B] dark:bg-[#94A3B8]" />
                        Uncapped
                      </span>
                    </div>
                  </div>
                </div>

                {/* Overall Total Combined Budget vs Total Actual Expense Bar */}
                <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-3 space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      Total Combined Outflow vs Total Budget Cap
                    </span>
                    <div className="flex flex-wrap items-center gap-2 font-mono-num text-[11px] whitespace-nowrap">
                      <span className="text-[#192231] dark:text-[#EEF2F7] font-semibold">
                        Expense {formatINR(totalSpent)}
                      </span>
                      {totalCap > 0 && (
                        <>
                          <span className="text-[#535E70] dark:text-[#A6B3C6]">/</span>
                          <span className="text-[#3B6EB5] dark:text-[#609BF2] font-semibold">
                            Budget {formatINR(totalCap)}
                          </span>
                          <span
                            className={`font-semibold ${
                              totalDelta < 0
                                ? 'text-[#B83B3B] dark:text-[#EA7373]'
                                : totalBudgetPct >= 75
                                  ? 'text-[#B87914] dark:text-[#E7A83B]'
                                  : 'text-[#2F6647] dark:text-[#57B67D]'
                            }`}
                          >
                            ({Math.round(totalBudgetPct)}% ·{' '}
                            {totalDelta < 0
                              ? `${formatINRShort(Math.abs(totalDelta))} over`
                              : `${formatINRShort(totalDelta)} left`}
                            )
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="relative w-full h-4 rounded-md bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden">
                    {totalCap > 0 && (
                      <div
                        className="absolute inset-y-0 left-0 bg-[#3B6EB5]/20 dark:bg-[#609BF2]/20 border-r-2 border-[#3B6EB5] dark:border-[#609BF2]"
                        style={{ width: `${totalCapPctOnScale}%` }}
                        title={`Total Budget Cap: ${formatINR(totalCap)}`}
                      />
                    )}
                    {totalSpent > 0 && (
                      <div
                        className={`absolute top-1 bottom-1 left-0 rounded-xs transition-all ${
                          totalCap <= 0
                            ? 'bg-[#64748B] dark:bg-[#94A3B8]'
                            : totalSpent > totalCap
                              ? 'bg-[#B83B3B] dark:bg-[#EA7373]'
                              : totalBudgetPct >= 75
                                ? 'bg-[#B87914] dark:bg-[#E7A83B]'
                                : 'bg-[#2F6647] dark:bg-[#57B67D]'
                        }`}
                        style={{ width: `${Math.max(1.5, totalSpentPctOnScale)}%` }}
                        title={`Total Actual Expense: ${formatINR(totalSpent)}`}
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                    <span>
                      Budgeted Spend {formatINRShort(totalCapped)} · Uncapped Outflow {formatINRShort(totalUncapped)}
                    </span>
                    {totalCap > 0 && (
                      <span>
                        Blue marker = {formatINRShort(totalCap)} budget ceiling
                      </span>
                    )}
                  </div>
                </div>

                {/* Category-Level Combined Budget & Expense Bars */}
                {combinedRows.length > 0 && (
                  <div className="space-y-2.5">
                    {visibleRows.map((row) => {
                      const hasCap = row.limit > 0;
                      const capPctOnScale = hasCap ? Math.min(100, (row.limit / maxRowScale) * 100) : 0;
                      const spentPctOnScale = row.spent > 0 ? Math.min(100, (row.spent / maxRowScale) * 100) : 0;
                      const isOver = hasCap && row.spent > row.limit;
                      const isTight = hasCap && !isOver && row.pct >= 75;
                      const diff = row.limit - row.spent;

                      const barToneClass = !hasCap
                        ? 'bg-[#64748B] dark:bg-[#94A3B8]'
                        : isOver
                          ? 'bg-[#B83B3B] dark:bg-[#EA7373]'
                          : isTight
                            ? 'bg-[#B87914] dark:bg-[#E7A83B]'
                            : 'bg-[#2F6647] dark:bg-[#57B67D]';

                      const statusColorClass = !hasCap
                        ? 'text-[#535E70] dark:text-[#A6B3C6]'
                        : isOver
                          ? 'text-[#B83B3B] dark:text-[#EA7373]'
                          : isTight
                            ? 'text-[#B87914] dark:text-[#E7A83B]'
                            : 'text-[#2F6647] dark:text-[#57B67D]';

                      return (
                        <div key={row.id} className="space-y-1">
                          <div className="flex items-baseline justify-between gap-2 text-xs">
                            <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                              {row.category}
                              {activeScopes.length > 1 && (
                                <span className="font-normal text-[10px] text-[#535E70] dark:text-[#A6B3C6] ml-1.5">
                                  · {row.scopeTag}
                                </span>
                              )}
                              {row.txCount > 0 && (
                                <span className="font-normal text-[10px] text-[#535E70] dark:text-[#A6B3C6] ml-1.5">
                                  · {row.txCount} tx
                                </span>
                              )}
                            </span>
                            <span className="font-mono-num text-[11px] whitespace-nowrap shrink-0">
                              <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                                {formatINRShort(row.spent)}
                              </span>
                              {hasCap ? (
                                <>
                                  <span className="text-[#535E70] dark:text-[#A6B3C6]">
                                    {' '}
                                    / {formatINRShort(row.limit)}
                                  </span>
                                  <span className={`font-semibold ml-1.5 ${statusColorClass}`}>
                                    {Math.round(row.pct)}%
                                    {isOver
                                      ? ` (+${formatINRShort(Math.abs(diff))})`
                                      : row.spent > 0
                                        ? ` (${formatINRShort(diff)} left)`
                                        : ''}
                                  </span>
                                </>
                              ) : (
                                <span className="text-[#535E70] dark:text-[#A6B3C6] ml-1.5">· Uncapped</span>
                              )}
                            </span>
                          </div>

                          <div className="relative w-full h-3 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                            {hasCap && (
                              <div
                                className="absolute inset-y-0 left-0 bg-[#3B6EB5]/20 dark:bg-[#609BF2]/20 border-r-2 border-[#3B6EB5] dark:border-[#609BF2]"
                                style={{ width: `${Math.max(1.5, capPctOnScale)}%` }}
                                title={`${row.category} Budget Cap: ${formatINR(row.limit)}`}
                              />
                            )}
                            {row.spent > 0 && (
                              <div
                                className={`absolute top-0.5 bottom-0.5 left-0 rounded-xs transition-all ${barToneClass}`}
                                style={{ width: `${Math.max(1.5, spentPctOnScale)}%` }}
                                title={`${row.category} Actual Expense: ${formatINR(row.spent)}`}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {combinedRows.length > 8 && (
                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => setShowAllCombinedCats((prev) => !prev)}
                          className="text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
                        >
                          {showAllCombinedCats
                            ? 'Show top 8 categories'
                            : `Show all ${combinedRows.length} categories`}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* All Family Persons & Payers — Loan-Style Charts & Direct Transaction Tally */}
          {payerRows.length > 0 && (() => {
            const personMonthlySum = payerRows.reduce((s, r) => s + r.monthly.total, 0);
            const personYearlySum = payerRows.reduce((s, r) => s + r.yearly.total, 0);
            const personActiveSum = isMonthly ? personMonthlySum : personYearlySum;
            const combinedActiveTotal = isMonthly ? combinedTotalMonthlySpent : combinedTotalYearlySpent;
            const activeVariance = Math.round(personActiveSum - combinedActiveTotal);
            const isTalliedExact = activeVariance === 0;

            const periodLabel = activePeriodLabel;
            const getActiveDetail = (row: PayerSummaryRow) => (isMonthly ? row.monthly : row.yearly);
            const getMemberCapForPeriod = (row: PayerSummaryRow) =>
              isMonthly ? row.monthlyBudgetCap : row.yearlyBudgetCap;

            const personActiveCount = payerRows.reduce((s, r) => s + getActiveDetail(r).count, 0);
            const combinedActiveCount = activeScopes.reduce(
              (s, sc) => s + (isMonthly ? sc.monthlyTxCount : sc.yearlyTxCount),
              0
            );
            const activePeriodGrandTotal = payerRows.reduce((s, r) => s + getActiveDetail(r).total, 0);
            const maxMemberTotal = Math.max(
              1,
              ...payerRows.map((r) => Math.max(getActiveDetail(r).total, getMemberCapForPeriod(r)))
            );
            const anyMemberHasCap = payerRows.some((r) => getMemberCapForPeriod(r) > 0);
            const activeExcluded = isMonthly ? excludedStats.month : excludedStats.fy;

            return (
              <div className="space-y-4">
                {/* Header */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      Family Members Expense &amp; Budget Charts ({periodLabel} · {payerRows.length}{' '}
                      {payerRows.length === 1 ? 'person' : 'people'})
                    </h4>
                    <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                      Each member&apos;s {isMonthly ? 'monthly' : 'yearly'} budget cap vs expenses, loan EMIs &amp; investments tallied from transactions · Click a card for details
                    </p>
                  </div>
                  {activeExcluded.count > 0 && (
                    <span className="text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                      Excluded transfers/SWP ({periodLabel}): {formatINRShort(activeExcluded.sum)}
                    </span>
                  )}
                </div>

                {/* All-Members Horizontal Stacked Comparison Bar Chart */}
                <div className="rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3]/60 dark:bg-[#1A2538]/70 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      Member Budget &amp; Spend Comparison ({periodLabel}) · {formatINR(activePeriodGrandTotal)} total
                    </span>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                      {anyMemberHasCap && (
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-xs border border-[#3B6EB5] dark:border-[#609BF2] bg-[#3B6EB5]/20 dark:bg-[#609BF2]/20" />
                          Budget Cap
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#2F6647] dark:bg-[#57B67D]" />
                        Expenses
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#3B6EB5] dark:bg-[#609BF2]" />
                        Loan EMI
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#B87914] dark:bg-[#E7A83B]" />
                        Investments
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {payerRows.map((row) => {
                      const d = getActiveDetail(row);
                      const memberCap = getMemberCapForPeriod(row);
                      const rowBarWidthPct = maxMemberTotal > 0 ? (d.total / maxMemberTotal) * 100 : 0;
                      const capWidthPct = memberCap > 0 ? Math.min(100, (memberCap / maxMemberTotal) * 100) : 0;
                      const expWidthPct = d.total > 0 ? (d.expense / d.total) * 100 : 0;
                      const loanWidthPct = d.total > 0 ? (d.loan / d.total) * 100 : 0;
                      const invWidthPct = d.total > 0 ? (d.investment / d.total) * 100 : 0;
                      const sharePct = activePeriodGrandTotal > 0 ? (d.total / activePeriodGrandTotal) * 100 : 0;
                      const capUsedPct = memberCap > 0 ? (d.total / memberCap) * 100 : 0;
                      const isOverCap = memberCap > 0 && d.total > memberCap;

                      return (
                        <div key={`cmp:${row.scope}:${row.payer.toLowerCase()}`} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="truncate text-[#192231] dark:text-[#EEF2F7] font-medium">
                              {row.payer}
                              <span className="text-[#535E70] dark:text-[#A6B3C6] font-normal"> · {row.roleLabel}</span>
                            </span>
                            <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap shrink-0">
                              {formatINRShort(d.total)}
                              {memberCap > 0 ? (
                                <span
                                  className={`text-[10px] font-semibold ml-1 ${
                                    isOverCap
                                      ? 'text-[#B83B3B] dark:text-[#EA7373]'
                                      : 'text-[#3B6EB5] dark:text-[#609BF2]'
                                  }`}
                                >
                                  / {formatINRShort(memberCap)} ({Math.round(capUsedPct)}%)
                                </span>
                              ) : (
                                <span className="text-[10px] font-normal text-[#535E70] dark:text-[#A6B3C6]">
                                  {' '}
                                  ({Math.round(sharePct)}% · {d.count} tx)
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="relative w-full h-3 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                            {memberCap > 0 && (
                              <div
                                className="absolute inset-y-0 left-0 bg-[#3B6EB5]/20 dark:bg-[#609BF2]/20 border-r-2 border-[#3B6EB5] dark:border-[#609BF2]"
                                style={{ width: `${Math.max(1.5, capWidthPct)}%` }}
                                title={`${row.payer} Budget Cap: ${formatINR(memberCap)}`}
                              />
                            )}
                            {d.total > 0 && (
                              <div
                                className="relative h-2 top-0.5 flex overflow-hidden rounded-xs"
                                style={{ width: `${Math.max(1.5, Math.min(100, rowBarWidthPct))}%` }}
                              >
                                {expWidthPct > 0 && (
                                  <div
                                    className="h-full bg-[#2F6647] dark:bg-[#57B67D]"
                                    style={{ width: `${expWidthPct}%` }}
                                  />
                                )}
                                {loanWidthPct > 0 && (
                                  <div
                                    className="h-full bg-[#3B6EB5] dark:bg-[#609BF2]"
                                    style={{ width: `${loanWidthPct}%` }}
                                  />
                                )}
                                {invWidthPct > 0 && (
                                  <div
                                    className="h-full bg-[#B87914] dark:bg-[#E7A83B]"
                                    style={{ width: `${invWidthPct}%` }}
                                  />
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 2-Column Loan-Style Per-Member Chart Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                  {payerRows.map((row) => {
                    const rowKey = `${row.scope}:${row.payer.toLowerCase()}`;
                    const isOpen = expandedPayers.includes(rowKey);
                    const activeDetail = getActiveDetail(row);
                    const sharePct =
                      activePeriodGrandTotal > 0 ? (activeDetail.total / activePeriodGrandTotal) * 100 : 0;
                    const barDenom = Math.max(activeDetail.total, 1);
                    const expSegPct = activeDetail.total > 0 ? (activeDetail.expense / barDenom) * 100 : 0;
                    const loanSegPct = activeDetail.total > 0 ? (activeDetail.loan / barDenom) * 100 : 0;
                    const invSegPct = activeDetail.total > 0 ? (activeDetail.investment / barDenom) * 100 : 0;

                    const drillDetail = activeDetail;
                    const drillLabel = periodLabel;
                    const hasAnyTx = activeDetail.totalTxCount > 0;

                    const memberCap = getMemberCapForPeriod(row);
                    const hasMemberBudget = memberCap > 0;
                    const capDelta = memberCap - activeDetail.total;
                    const capPct = hasMemberBudget ? (activeDetail.total / memberCap) * 100 : 0;
                    const cardScaleMax = Math.max(1, activeDetail.total, memberCap);
                    const capLinePct = hasMemberBudget ? Math.min(100, (memberCap / cardScaleMax) * 100) : 0;
                    const spendFillPct = activeDetail.total > 0 ? Math.min(100, (activeDetail.total / cardScaleMax) * 100) : 0;

                    const drillCapMultiplier = isMonthly ? 1 : 12;

                    const drillSpendMap = new Map(drillDetail.categories.map((c) => [c.name, c]));
                    const memberCatRows = Array.from(
                      new Set([
                        ...Object.keys(row.budgetMap).filter((k) => (Number(row.budgetMap[k]) || 0) > 0),
                        ...drillDetail.categories.map((c) => c.name),
                      ])
                    )
                      .map((name) => {
                        const spent = drillSpendMap.get(name)?.amount || 0;
                        const count = drillSpendMap.get(name)?.count || 0;
                        const limit = (Number(row.budgetMap[name]) || 0) * drillCapMultiplier;
                        return { name, spent, count, limit };
                      })
                      .filter((r) => r.spent > 0 || r.limit > 0)
                      .sort((a, b) => Math.max(b.limit, b.spent) - Math.max(a.limit, a.spent));
                    const memberCatScaleMax = Math.max(1, ...memberCatRows.map((r) => Math.max(r.limit, r.spent)));

                    const {
                      bankMethods,
                      cardMethods,
                      upiCashMethods,
                      bankTotals,
                      cardTotals,
                      upiTotals,
                      cashOtherTotals,
                      grandTotal,
                      grandCount,
                      totalCardLimit,
                    } = activeDetail.paymentBreakdown;

                    const payDenom = Math.max(grandTotal, 1);
                    const bankShare = grandTotal > 0 ? (bankTotals.total / payDenom) * 100 : 0;
                    const cardShare = grandTotal > 0 ? (cardTotals.total / payDenom) * 100 : 0;
                    const upiShare = grandTotal > 0 ? (upiTotals.total / payDenom) * 100 : 0;
                    const cashShare = grandTotal > 0 ? (cashOtherTotals.total / payDenom) * 100 : 0;
                    const cardUtilPct = totalCardLimit > 0 ? (cardTotals.total / totalCardLimit) * 100 : 0;

                    const renderPersonChannelRow = (
                      m: PaymentChannelMethod,
                      groupTotal: number,
                      tone: 'bank' | 'card' | 'neutral'
                    ) => {
                      const expandKey = `${rowKey}::${m.key}`;
                      const isChannelOpen = expandedChannels.includes(expandKey);
                      const groupSharePct = groupTotal > 0 ? (m.total / groupTotal) * 100 : 0;
                      const cardLimit = Number(m.cardConfig?.creditLimit) || 0;
                      const cardLimitPct = cardLimit > 0 ? (m.total / cardLimit) * 100 : 0;
                      const barPct =
                        tone === 'card' && cardLimit > 0
                          ? Math.min(100, cardLimitPct)
                          : groupTotal > 0
                            ? Math.min(100, groupSharePct)
                            : 0;
                      const barClass =
                        tone === 'card'
                          ? cardLimit > 0 && cardLimitPct > 80
                            ? 'bg-[#B83B3B] dark:bg-[#EA7373]'
                            : 'bg-[#B87914] dark:bg-[#E7A83B]'
                          : tone === 'bank'
                            ? 'bg-[#2F6647] dark:bg-[#57B67D]'
                            : 'bg-[#3B6EB5] dark:bg-[#609BF2]';

                      return (
                        <div
                          key={expandKey}
                          className={`rounded-lg border transition-colors bg-[#FAF8F3]/70 dark:bg-[#1A2538]/70 ${
                            isChannelOpen
                              ? 'border-[#2F6647] dark:border-[#57B67D]'
                              : 'border-[#EFE9DC] dark:border-[#243247] hover:border-[#D6CEC0] dark:hover:border-[#344661]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedChannels((prev) =>
                                prev.includes(expandKey) ? prev.filter((k) => k !== expandKey) : [...prev, expandKey]
                              )
                            }
                            aria-expanded={isChannelOpen}
                            className="w-full text-left p-2.5 space-y-1.5 cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate block">
                                  {m.name}
                                  {m.kind === 'UPI' || m.kind === 'Cash' || m.kind === 'Other' ? (
                                    <span className="font-normal text-[10px] text-[#535E70] dark:text-[#A6B3C6] ml-1.5">
                                      · {m.kind}
                                    </span>
                                  ) : null}
                                </span>
                                <span className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] font-mono-num">
                                  {m.count} tx
                                  {m.cardConfig
                                    ? ` · Bill ${m.cardConfig.billingDay} / Due ${m.cardConfig.dueDay}`
                                    : m.total > 0
                                      ? ` · Exp ${formatINRShort(m.expense)} · EMI ${formatINRShort(m.loan)} · Inv ${formatINRShort(m.investment)}`
                                      : ' · No outflows in period'}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <div className="text-right font-mono-num">
                                  <div className="font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                    {formatINR(m.total)}
                                  </div>
                                  <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                                    {tone === 'card' && cardLimit > 0
                                      ? `Cap ${formatINRShort(cardLimit)} (${Math.round(cardLimitPct)}%)`
                                      : `${Math.round(groupSharePct)}% of ${m.kind}`}
                                  </div>
                                </div>
                                <span className="p-1 rounded-md text-[#535E70] dark:text-[#A6B3C6] bg-white dark:bg-[#131C2B]">
                                  {isChannelOpen ? (
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  )}
                                </span>
                              </div>
                            </div>

                            <div className="w-full h-1.5 rounded-full bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${barClass}`}
                                style={{ width: `${m.total > 0 ? Math.max(2, barPct) : 0}%` }}
                              />
                            </div>
                          </button>

                          {isChannelOpen && (
                            <div className="px-2.5 pb-2.5 pt-2 border-t border-[#EFE9DC] dark:border-[#243247] space-y-2 text-[11px]">
                              {m.count === 0 ? (
                                <div className="text-[#535E70] dark:text-[#A6B3C6]">
                                  No transactions paid via {m.name} by {row.payer} in {periodLabel}.
                                </div>
                              ) : (
                                <>
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                                    <span>
                                      Expenses {formatINRShort(m.expense)} · Loan EMI {formatINRShort(m.loan)} ·
                                      Investments {formatINRShort(m.investment)}
                                    </span>
                                    <span>{m.categories.length} categories</span>
                                  </div>

                                  {m.categories.length > 0 && (
                                    <div className="space-y-1">
                                      <div className="text-[10px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                                        Top Categories
                                      </div>
                                      {m.categories.slice(0, 5).map((c) => {
                                        const catPct = m.total > 0 ? (c.amount / m.total) * 100 : 0;
                                        return (
                                          <div key={c.name} className="flex items-center justify-between gap-2">
                                            <span className="truncate text-[#192231] dark:text-[#EEF2F7]">
                                              {c.name} ({c.count})
                                            </span>
                                            <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                              {formatINR(c.amount)} ({Math.round(catPct)}%)
                                            </span>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {m.recentTxs.length > 0 && (
                                    <div className="pt-1.5 border-t border-[#EFE9DC] dark:border-[#243247] space-y-1">
                                      <div className="text-[10px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                                        Recent Entries ({m.count} total)
                                      </div>
                                      {m.recentTxs.slice(0, 4).map((tx) => (
                                        <div key={tx.id} className="flex items-center justify-between gap-2">
                                          <span className="truncate text-[#535E70] dark:text-[#A6B3C6]">
                                            {fmtDateHuman(tx.date)} · {tx.category}
                                            {tx.subcategory ? ` (${tx.subcategory})` : ''}
                                          </span>
                                          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                            {formatINR(tx.amount)}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    };

                    return (
                      <div
                        key={rowKey}
                        className={`rounded-xl border transition-colors bg-[#FAF8F3]/60 dark:bg-[#1A2538]/70 ${
                          isOpen
                            ? 'md:col-span-2 border-[#2F6647] dark:border-[#57B67D]'
                            : 'border-[#E4DDD0] dark:border-[#27354A] hover:border-[#C9BFA9] dark:hover:border-[#3A4D68]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPayers((prev) =>
                              prev.includes(rowKey) ? prev.filter((k) => k !== rowKey) : [...prev, rowKey]
                            )
                          }
                          aria-expanded={isOpen}
                          className="w-full text-left p-4 flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <h5 className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                              {row.payer}
                            </h5>
                            <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5 truncate">
                              {row.roleLabel}
                              {' · '}
                              {row.scope === 'my' ? 'Personal' : 'Family'}
                              {' · '}
                              {activeDetail.count} payment{activeDetail.count === 1 ? '' : 's'}
                            </p>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            <div className="text-right">
                              <div className="font-mono-num text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                {formatINR(activeDetail.total)}
                              </div>
                              <div className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                                {hasMemberBudget ? (
                                  <span
                                    className={
                                      capDelta < 0
                                        ? 'text-[#B83B3B] dark:text-[#EA7373] font-semibold'
                                        : 'text-[#3B6EB5] dark:text-[#609BF2] font-semibold'
                                    }
                                  >
                                    Cap {formatINRShort(memberCap)} ({Math.round(capPct)}%)
                                  </span>
                                ) : (
                                  `${Math.round(sharePct)}% of ${periodLabel}`
                                )}
                              </div>
                            </div>
                            <span className="p-1 rounded-md text-[#535E70] dark:text-[#A6B3C6] bg-[#EFE9DC]/70 dark:bg-[#131C2B]">
                              {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                            </span>
                          </div>
                        </button>

                        {/* Loan-Style Donut Ring + Segmented Budget & Expense Bar + 4-Col Amounts + Payment Split */}
                        <div className="px-4 pb-4 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]">
                          <div className="flex items-center gap-4 pb-3 mb-3 border-b border-[#EFE9DC] dark:border-[#27354A]">
                            <MemberExpenseDonutRing
                              expense={activeDetail.expense}
                              loan={activeDetail.loan}
                              investment={activeDetail.investment}
                              sharePct={hasMemberBudget ? Math.min(999, capPct) : sharePct}
                            />

                            <div className="flex-1 min-w-0 space-y-2">
                              <div className="flex items-baseline justify-between gap-2 text-xs">
                                <span className="text-[#535E70] dark:text-[#A6B3C6]">
                                  {hasMemberBudget ? `${periodLabel} vs Cap` : `${periodLabel} Spend`}
                                </span>
                                <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                  {formatINR(activeDetail.total)}
                                  {hasMemberBudget && (
                                    <span className="text-[#3B6EB5] dark:text-[#609BF2] font-normal">
                                      {' '}
                                      / {formatINRShort(memberCap)}
                                    </span>
                                  )}
                                </span>
                              </div>
                              <div className="relative w-full h-3 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                                {hasMemberBudget && (
                                  <div
                                    className="absolute inset-y-0 left-0 bg-[#3B6EB5]/20 dark:bg-[#609BF2]/20 border-r-2 border-[#3B6EB5] dark:border-[#609BF2]"
                                    style={{ width: `${Math.max(2, capLinePct)}%` }}
                                    title={`${row.payer} Budget Cap: ${formatINR(memberCap)}`}
                                  />
                                )}
                                {activeDetail.total > 0 && (
                                  <div
                                    className={`relative flex overflow-hidden rounded-xs ${
                                      hasMemberBudget ? 'h-2 top-0.5' : 'h-full'
                                    }`}
                                    style={{ width: `${Math.max(2, hasMemberBudget ? spendFillPct : 100)}%` }}
                                  >
                                    {expSegPct > 0 && (
                                      <div
                                        className="h-full bg-[#2F6647] dark:bg-[#57B67D]"
                                        style={{ width: `${Math.min(100, expSegPct)}%` }}
                                      />
                                    )}
                                    {loanSegPct > 0 && (
                                      <div
                                        className="h-full bg-[#3B6EB5] dark:bg-[#609BF2]"
                                        style={{ width: `${Math.min(100, loanSegPct)}%` }}
                                      />
                                    )}
                                    {invSegPct > 0 && (
                                      <div
                                        className="h-full bg-[#B87914] dark:bg-[#E7A83B]"
                                        style={{ width: `${Math.min(100, invSegPct)}%` }}
                                      />
                                    )}
                                  </div>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                <span className="inline-flex items-center gap-1">
                                  <span className="w-2 h-2 rounded-xs bg-[#2F6647] dark:bg-[#57B67D]" />
                                  Expenses
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <span className="w-2 h-2 rounded-xs bg-[#3B6EB5] dark:bg-[#609BF2]" />
                                  Loan EMI
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <span className="w-2 h-2 rounded-xs bg-[#B87914] dark:bg-[#E7A83B]" />
                                  Investments
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2 text-xs">
                            <div>
                              <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Expenses</div>
                              <div className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                                {formatINRShort(activeDetail.expense)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Loan EMI</div>
                              <div className="font-mono-num font-semibold text-[#3B6EB5] dark:text-[#609BF2] whitespace-nowrap">
                                {formatINRShort(activeDetail.loan)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Investments</div>
                              <div className="font-mono-num font-semibold text-[#B87914] dark:text-[#E7A83B] whitespace-nowrap">
                                {formatINRShort(activeDetail.investment)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                {hasMemberBudget ? (isMonthly ? 'Monthly Cap' : 'Yearly Cap') : `Share (${periodLabel})`}
                              </div>
                              <div className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                {hasMemberBudget ? formatINRShort(memberCap) : `${Math.round(sharePct)}%`}
                              </div>
                            </div>
                          </div>

                          <div className="mt-2 pt-2 border-t border-[#EFE9DC] dark:border-[#243247] flex items-center justify-between gap-2 text-[11px] font-mono-num">
                            <span className="text-[#2F6647] dark:text-[#57B67D] font-semibold">
                              Income +{formatINRShort(activeDetail.income)}
                            </span>
                            <span
                              className={`font-semibold ${
                                activeDetail.income - activeDetail.total >= 0
                                  ? 'text-[#2F6647] dark:text-[#57B67D]'
                                  : 'text-[#B83B3B] dark:text-[#EA7373]'
                              }`}
                            >
                              Net {activeDetail.income - activeDetail.total >= 0 ? '+' : '-'}
                              {formatINRShort(Math.abs(activeDetail.income - activeDetail.total))}
                            </span>
                          </div>

                          {/* Payment Channel Split Bar (Bank vs Credit Card) inside each person's card */}
                          {(grandTotal > 0 || bankMethods.length > 0 || cardMethods.length > 0) && (
                            <div className="mt-2.5 pt-2.5 border-t border-[#EFE9DC] dark:border-[#243247] space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                                  Payment Split ({periodLabel}) · {formatINR(grandTotal)} ({grandCount} tx)
                                </span>
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] font-mono-num">
                                  {(bankTotals.total > 0 || bankMethods.length > 0) && (
                                    <span className="inline-flex items-center gap-1 text-[#2F6647] dark:text-[#57B67D] font-semibold">
                                      <span className="w-2 h-2 rounded-xs bg-[#2F6647] dark:bg-[#57B67D]" />
                                      Bank {formatINRShort(bankTotals.total)} ({Math.round(bankShare)}%)
                                    </span>
                                  )}
                                  {(cardTotals.total > 0 || cardMethods.length > 0) && (
                                    <span className="inline-flex items-center gap-1 text-[#B87914] dark:text-[#E7A83B] font-semibold">
                                      <span className="w-2 h-2 rounded-xs bg-[#B87914] dark:bg-[#E7A83B]" />
                                      Credit Card {formatINRShort(cardTotals.total)} ({Math.round(cardShare)}%)
                                    </span>
                                  )}
                                  {upiTotals.total > 0 && (
                                    <span className="inline-flex items-center gap-1 text-[#3B6EB5] dark:text-[#609BF2] font-semibold">
                                      <span className="w-2 h-2 rounded-xs bg-[#3B6EB5] dark:bg-[#609BF2]" />
                                      UPI {formatINRShort(upiTotals.total)} ({Math.round(upiShare)}%)
                                    </span>
                                  )}
                                  {cashOtherTotals.total > 0 && (
                                    <span className="inline-flex items-center gap-1 text-[#535E70] dark:text-[#A6B3C6] font-semibold">
                                      <span className="w-2 h-2 rounded-xs bg-[#64748B] dark:bg-[#94A3B8]" />
                                      Cash/Other {formatINRShort(cashOtherTotals.total)} ({Math.round(cashShare)}%)
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="w-full h-2.5 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden flex">
                                {bankTotals.total > 0 && (
                                  <div
                                    className="h-full bg-[#2F6647] dark:bg-[#57B67D] transition-all"
                                    style={{ width: `${Math.max(1.5, bankShare)}%` }}
                                    title={`Bank Accounts: ${formatINR(bankTotals.total)} (${Math.round(bankShare)}%)`}
                                  />
                                )}
                                {cardTotals.total > 0 && (
                                  <div
                                    className="h-full bg-[#B87914] dark:bg-[#E7A83B] transition-all"
                                    style={{ width: `${Math.max(1.5, cardShare)}%` }}
                                    title={`Credit Cards: ${formatINR(cardTotals.total)} (${Math.round(cardShare)}%)`}
                                  />
                                )}
                                {upiTotals.total > 0 && (
                                  <div
                                    className="h-full bg-[#3B6EB5] dark:bg-[#609BF2] transition-all"
                                    style={{ width: `${Math.max(1.5, upiShare)}%` }}
                                    title={`UPI: ${formatINR(upiTotals.total)} (${Math.round(upiShare)}%)`}
                                  />
                                )}
                                {cashOtherTotals.total > 0 && (
                                  <div
                                    className="h-full bg-[#64748B] dark:bg-[#94A3B8] transition-all"
                                    style={{ width: `${Math.max(1.5, cashShare)}%` }}
                                    title={`Cash / Other: ${formatINR(cashOtherTotals.total)} (${Math.round(cashShare)}%)`}
                                  />
                                )}
                              </div>
                            </div>
                          )}

                          {/* Expandable Bank Accounts, Credit Cards, Categories & Entries Drawer */}
                          {isOpen && (
                            <div className="mt-3 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-3 text-xs">
                              {!hasAnyTx && memberCatRows.length === 0 && bankMethods.length === 0 && cardMethods.length === 0 ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                  <span>
                                    No transactions or separate budget recorded for {row.payer} in {periodLabel}.
                                  </span>
                                  {onOpenBudgets && (
                                    <button
                                      type="button"
                                      onClick={onOpenBudgets}
                                      className="font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                                    >
                                      Set {row.payer}&apos;s budget →
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <>
                                  {/* Bank Accounts vs Credit Cards Breakdown for this Person */}
                                  {(bankMethods.length > 0 || cardMethods.length > 0 || upiCashMethods.length > 0) && (
                                    <div className="space-y-3">
                                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                        {/* Bank Accounts Column */}
                                        <div className="rounded-lg border border-[#EFE9DC] dark:border-[#243247] bg-white/90 dark:bg-[#131C2B] p-3 space-y-2.5">
                                          <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#EFE9DC] dark:border-[#243247]">
                                            <div className="flex items-center gap-2 min-w-0">
                                              <Landmark className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D] shrink-0" />
                                              <div className="min-w-0">
                                                <h6 className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                                                  Bank Accounts
                                                </h6>
                                                <p className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                                  {bankMethods.length} bank{bankMethods.length === 1 ? '' : 's'} ·{' '}
                                                  {bankTotals.count} payment{bankTotals.count === 1 ? '' : 's'}
                                                </p>
                                              </div>
                                            </div>
                                            <div className="text-right font-mono-num shrink-0">
                                              <div className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                                                {formatINR(bankTotals.total)}
                                              </div>
                                              <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                                                {Math.round(bankShare)}% of outflows
                                              </div>
                                            </div>
                                          </div>

                                          {bankMethods.length === 0 ? (
                                            <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                              No bank account outflows for {row.payer} in {periodLabel}.
                                            </p>
                                          ) : (
                                            <div className="space-y-2">
                                              {bankMethods.map((m) =>
                                                renderPersonChannelRow(m, bankTotals.total, 'bank')
                                              )}
                                            </div>
                                          )}
                                        </div>

                                        {/* Credit Cards Column */}
                                        <div className="rounded-lg border border-[#EFE9DC] dark:border-[#243247] bg-white/90 dark:bg-[#131C2B] p-3 space-y-2.5">
                                          <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#EFE9DC] dark:border-[#243247]">
                                            <div className="flex items-center gap-2 min-w-0">
                                              <CreditCard className="w-4 h-4 text-[#B87914] dark:text-[#E7A83B] shrink-0" />
                                              <div className="min-w-0">
                                                <h6 className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                                                  Credit Cards
                                                </h6>
                                                <p className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                                  {cardMethods.length} card{cardMethods.length === 1 ? '' : 's'} ·{' '}
                                                  {cardTotals.count} payment{cardTotals.count === 1 ? '' : 's'}
                                                  {totalCardLimit > 0
                                                    ? ` · ${Math.round(cardUtilPct)}% of ${formatINRShort(totalCardLimit)} limit`
                                                    : ''}
                                                </p>
                                              </div>
                                            </div>
                                            <div className="text-right font-mono-num shrink-0">
                                              <div className="text-xs font-semibold text-[#B87914] dark:text-[#E7A83B] whitespace-nowrap">
                                                {formatINR(cardTotals.total)}
                                              </div>
                                              <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                                                {Math.round(cardShare)}% of outflows
                                              </div>
                                            </div>
                                          </div>

                                          {cardMethods.length === 0 ? (
                                            <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                              No credit card outflows for {row.payer} in {periodLabel}.
                                            </p>
                                          ) : (
                                            <div className="space-y-2">
                                              {cardMethods.map((m) =>
                                                renderPersonChannelRow(m, cardTotals.total, 'card')
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      </div>

                                      {/* UPI, Cash & Other Modes */}
                                      {upiCashMethods.length > 0 && (
                                        <div className="rounded-lg border border-[#EFE9DC] dark:border-[#243247] bg-white/90 dark:bg-[#131C2B] p-3 space-y-2.5">
                                          <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#EFE9DC] dark:border-[#243247]">
                                            <div className="flex items-center gap-2 min-w-0">
                                              <Wallet className="w-4 h-4 text-[#3B6EB5] dark:text-[#609BF2] shrink-0" />
                                              <div className="min-w-0">
                                                <h6 className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                                                  UPI, Cash &amp; Other Modes
                                                </h6>
                                                <p className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                                  {upiTotals.count + cashOtherTotals.count} direct payment
                                                  {upiTotals.count + cashOtherTotals.count === 1 ? '' : 's'}
                                                </p>
                                              </div>
                                            </div>
                                            <div className="text-right font-mono-num shrink-0">
                                              <div className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                                {formatINR(upiTotals.total + cashOtherTotals.total)}
                                              </div>
                                              <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                                                {Math.round(upiShare + cashShare)}% of outflows
                                              </div>
                                            </div>
                                          </div>

                                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                            {upiCashMethods.map((m) =>
                                              renderPersonChannelRow(
                                                m,
                                                upiTotals.total + cashOtherTotals.total,
                                                'neutral'
                                              )
                                            )}
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {/* Categories & Budget + Recent Tallied Transactions */}
                                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                                    <div className="rounded-lg border border-[#EFE9DC] dark:border-[#243247] bg-white/90 dark:bg-[#131C2B] p-3 space-y-2">
                                      <div className="flex items-center justify-between text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                                        <span>Categories &amp; Budget ({drillLabel})</span>
                                        <span className="font-mono-num">{drillDetail.count} tx</span>
                                      </div>
                                      {memberCatRows.length === 0 ? (
                                        <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                          No categories in {drillLabel}.
                                        </div>
                                      ) : (
                                        memberCatRows.slice(0, 6).map((c) => {
                                          const cHasCap = c.limit > 0;
                                          const cPct = cHasCap ? (c.spent / c.limit) * 100 : 0;
                                          const cCapW = cHasCap ? Math.min(100, (c.limit / memberCatScaleMax) * 100) : 0;
                                          const cSpentW = c.spent > 0 ? Math.min(100, (c.spent / memberCatScaleMax) * 100) : 0;
                                          const cOver = cHasCap && c.spent > c.limit;
                                          return (
                                            <div key={c.name} className="space-y-1 text-[11px]">
                                              <div className="flex items-center justify-between gap-2">
                                                <span className="truncate text-[#192231] dark:text-[#EEF2F7]">
                                                  {c.name}
                                                  {c.count > 0 ? ` (${c.count})` : ''}
                                                </span>
                                                <span className="font-mono-num whitespace-nowrap shrink-0">
                                                  <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                                                    {formatINRShort(c.spent)}
                                                  </span>
                                                  {cHasCap && (
                                                    <span
                                                      className={`ml-1 ${
                                                        cOver
                                                          ? 'text-[#B83B3B] dark:text-[#EA7373] font-semibold'
                                                          : 'text-[#3B6EB5] dark:text-[#609BF2]'
                                                      }`}
                                                    >
                                                      / {formatINRShort(c.limit)} ({Math.round(cPct)}%)
                                                    </span>
                                                  )}
                                                </span>
                                              </div>
                                              <div className="relative w-full h-1.5 rounded-sm bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden">
                                                {cHasCap && (
                                                  <div
                                                    className="absolute inset-y-0 left-0 bg-[#3B6EB5]/25 dark:bg-[#609BF2]/25 border-r border-[#3B6EB5] dark:border-[#609BF2]"
                                                    style={{ width: `${Math.max(2, cCapW)}%` }}
                                                  />
                                                )}
                                                {c.spent > 0 && (
                                                  <div
                                                    className={`absolute inset-y-0 left-0 rounded-xs ${
                                                      cOver
                                                        ? 'bg-[#B83B3B] dark:bg-[#EA7373]'
                                                        : cHasCap
                                                          ? 'bg-[#2F6647] dark:bg-[#57B67D]'
                                                          : 'bg-[#64748B] dark:bg-[#94A3B8]'
                                                    }`}
                                                    style={{ width: `${Math.max(2, cSpentW)}%` }}
                                                  />
                                                )}
                                              </div>
                                            </div>
                                          );
                                        })
                                      )}
                                    </div>

                                    <div className="rounded-lg border border-[#EFE9DC] dark:border-[#243247] bg-white/90 dark:bg-[#131C2B] p-3 space-y-1.5">
                                      <div className="flex items-center justify-between text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                                        <span>Recent Tallied Transactions ({drillLabel})</span>
                                        <span className="font-mono-num">{activeDetail.totalTxCount} total</span>
                                      </div>
                                      {activeDetail.recentTxs.length === 0 ? (
                                        <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                          No transactions in {drillLabel}.
                                        </div>
                                      ) : (
                                        activeDetail.recentTxs.slice(0, 6).map((tx) => (
                                          <div key={tx.id} className="flex items-center justify-between gap-2 text-[11px]">
                                            <span className="truncate text-[#192231] dark:text-[#EEF2F7]">
                                              {fmtDateHuman(tx.date)} · {tx.category} · {tx.via}
                                            </span>
                                            <span
                                              className={`font-mono-num font-semibold whitespace-nowrap ${
                                                tx.isOutflow
                                                  ? 'text-[#192231] dark:text-[#EEF2F7]'
                                                  : 'text-[#2F6647] dark:text-[#57B67D]'
                                              }`}
                                            >
                                              {tx.type === 'Income' ? '+' : ''}
                                              {formatINR(tx.amount)}
                                            </span>
                                          </div>
                                        ))
                                      )}
                                      {(activeDetail.income > 0 || activeDetail.transfers > 0) && (
                                        <div className="pt-1.5 border-t border-[#EFE9DC] dark:border-[#243247] text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                                          Inflow +{formatINRShort(activeDetail.income)} · Transfers{' '}
                                          {formatINRShort(activeDetail.transfers)}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-2.5 border-t border-[#E4DDD0] dark:border-[#27354A] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                  <span>
                    Reconciled Tally ({periodLabel}) · {personActiveCount}/{combinedActiveCount} outflow tx matched
                    <span
                      className={`ml-2 font-semibold ${
                        isTalliedExact
                          ? 'text-[#2F6647] dark:text-[#57B67D]'
                          : 'text-[#B87914] dark:text-[#E7A83B]'
                      }`}
                    >
                      {isTalliedExact
                        ? '· Tallied (₹0 variance)'
                        : `· Diff ${formatINRShort(Math.abs(activeVariance))}`}
                    </span>
                  </span>
                  <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                    {periodLabel} {formatINR(personActiveSum)}
                  </span>
                </div>
              </div>
            );
          })()}

          {/* Separate My & Family Scope Cards (Active Period Only) */}
          <div className={`grid grid-cols-1 ${activeScopes.length > 1 ? 'lg:grid-cols-2' : ''} gap-4`}>
            {activeScopes.map((scope) => {
              const accentTone = scope.key === 'my' ? 'green' : 'amber';
              const budgetedBarColorClass =
                scope.key === 'my' ? 'bg-[#2F6647] dark:bg-[#57B67D]' : 'bg-[#B87914] dark:bg-[#E7A83B]';

              const scopeCap = isMonthly ? scope.monthlyCap : scope.yearlyCap;
              const scopeCappedSpent = isMonthly ? scope.cappedMonthlySpent : scope.cappedYearlySpent;
              const scopeUncappedSpent = isMonthly ? scope.uncappedMonthlySpent : scope.uncappedYearlySpent;
              const scopeTotalSpent = isMonthly ? scope.totalMonthlySpent : scope.totalYearlySpent;
              const scopeIncome = isMonthly ? scope.monthlyIncome : scope.yearlyIncome;
              const scopeRemaining = isMonthly ? scope.monthlyRemaining : scope.yearlyRemaining;
              const scopeBudgetPct = isMonthly ? scope.monthlyBudgetPct : scope.yearlyBudgetPct;
              const scopeTxCount = isMonthly ? scope.monthlyTxCount : scope.yearlyTxCount;
              const combinedPeriodTotal = isMonthly ? combinedTotalMonthlySpent : combinedTotalYearlySpent;

              const activeBudgetedRows = [...scope.budgetedRows].sort((a, b) => {
                const aPct = isMonthly ? a.monthlyPct : a.yearlyPct;
                const bPct = isMonthly ? b.monthlyPct : b.yearlyPct;
                const aLim = isMonthly ? a.monthlyLimit : a.yearlyLimit;
                const bLim = isMonthly ? b.monthlyLimit : b.yearlyLimit;
                return bPct - aPct || bLim - aLim;
              });

              const activeUncappedRows = scope.uncappedRows
                .filter((r) => (isMonthly ? r.monthlySpent : r.yearlySpent) > 0)
                .sort((a, b) =>
                  isMonthly ? b.monthlySpent - a.monthlySpent : b.yearlySpent - a.yearlySpent
                );

              const hasAnyRows = activeBudgetedRows.length > 0 || activeUncappedRows.length > 0;

              return (
                <div
                  key={scope.key}
                  className="rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3]/60 dark:bg-[#1A2538]/70 p-4 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                          {scope.title} · {activePeriodLabel}
                        </h4>
                        <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                          {scope.subtitleTag} · {activeBudgetedRows.length} budgeted · {activeUncappedRows.length}{' '}
                          uncapped
                        </p>
                      </div>
                      <div className="text-right font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap shrink-0">
                        {scopeCap > 0
                          ? `Cap ${formatINRShort(scopeCap)}/${isMonthly ? 'mo' : 'yr'}`
                          : 'No cap set'}
                      </div>
                    </div>

                    {/* Active Period Summary Card */}
                    <div className="pb-3 border-b border-[#EFE9DC] dark:border-[#27354A]">
                      <ScopePeriodSummaryCard
                        heading={isMonthly ? `Monthly (${activeMonthLabel})` : `Yearly (${fyLabel})`}
                        cap={scopeCap}
                        cappedSpent={scopeCappedSpent}
                        uncappedSpent={scopeUncappedSpent}
                        totalSpent={scopeTotalSpent}
                        income={scopeIncome}
                        remaining={scopeRemaining}
                        budgetPct={scopeBudgetPct}
                        txCount={scopeTxCount}
                        combinedPeriodTotal={combinedPeriodTotal}
                        tone={accentTone}
                      />
                    </div>

                    {/* Category Breakdown */}
                    {!hasAnyRows ? (
                      <div className="rounded-lg border border-dashed border-[#D6CEC0] dark:border-[#2C3C55] p-3.5 text-xs space-y-1.5">
                        <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          No {scope.key === 'my' ? 'personal' : 'family'} expenses or limits in {activePeriodLabel}
                        </div>
                        <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                          Expenses, loan EMIs, and investments paid by {scope.key === 'my' ? ownerLabel : 'Family'} in{' '}
                          {activePeriodLabel} will appear here automatically.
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
                        {activeBudgetedRows.length > 0 && (
                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                              <span>Budgeted Limits ({activeBudgetedRows.length})</span>
                              <span className="font-mono-num whitespace-nowrap">
                                {formatINRShort(scopeCappedSpent)} / {formatINRShort(scopeCap)}
                              </span>
                            </div>

                            {activeBudgetedRows.map((row) => {
                              const rowLimit = isMonthly ? row.monthlyLimit : row.yearlyLimit;
                              const rowSpent = isMonthly ? row.monthlySpent : row.yearlySpent;
                              const rowTxCount = isMonthly ? row.monthlyTxCount : row.yearlyTxCount;
                              const rowPct = isMonthly ? row.monthlyPct : row.yearlyPct;
                              const fillPct = Math.max(0, Math.min(100, rowPct));
                              const isOver = rowPct > 100;

                              return (
                                <div key={row.category} className="space-y-1.5">
                                  <div className="flex items-baseline justify-between gap-2 text-xs">
                                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                                      {row.category}
                                      {rowTxCount > 0 && (
                                        <span className="font-normal text-[10px] text-[#535E70] dark:text-[#A6B3C6] ml-1.5">
                                          · {rowTxCount} tx
                                        </span>
                                      )}
                                    </span>
                                    <span className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap shrink-0">
                                      {formatINRShort(rowSpent)} / {formatINRShort(rowLimit)}
                                      <span
                                        className={`ml-1.5 font-semibold ${
                                          isOver ? 'text-[#B83B3B] dark:text-[#EA7373]' : 'text-[#192231] dark:text-[#EEF2F7]'
                                        }`}
                                      >
                                        ({Math.round(rowPct)}%)
                                      </span>
                                    </span>
                                  </div>

                                  <div className="w-full h-2 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                                    <div
                                      className={`h-full rounded-md ${
                                        isOver ? 'bg-[#B83B3B] dark:bg-[#EA7373]' : budgetedBarColorClass
                                      }`}
                                      style={{ width: `${fillPct}%` }}
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {activeUncappedRows.length > 0 && (
                          <div
                            className={`space-y-2.5 ${
                              activeBudgetedRows.length > 0
                                ? 'pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]'
                                : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                              <span>Uncapped Outflows ({activeUncappedRows.length})</span>
                              <span className="font-mono-num font-normal whitespace-nowrap">
                                Share of {scope.key === 'my' ? 'My' : 'Family'} spend ({activePeriodLabel})
                              </span>
                            </div>

                            {activeUncappedRows.map((row) => {
                              const rowSpent = isMonthly ? row.monthlySpent : row.yearlySpent;
                              const rowTxCount = isMonthly ? row.monthlyTxCount : row.yearlyTxCount;
                              const rowPct = isMonthly ? row.monthlyPct : row.yearlyPct;
                              const shareFill = Math.max(0, Math.min(100, rowPct));

                              return (
                                <div key={row.category} className="space-y-1.5">
                                  <div className="flex items-baseline justify-between gap-2 text-xs">
                                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                                      {row.category}
                                      {rowTxCount > 0 && (
                                        <span className="font-normal text-[10px] text-[#535E70] dark:text-[#A6B3C6] ml-1.5">
                                          · {rowTxCount} tx
                                        </span>
                                      )}
                                    </span>
                                    <span className="font-mono-num text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap shrink-0">
                                      {formatINRShort(rowSpent)} ({Math.round(rowPct)}%)
                                    </span>
                                  </div>

                                  <div className="w-full h-2 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                                    <div
                                      className={`h-full rounded-md ${
                                        isMonthly ? 'bg-[#3B6EB5] dark:bg-[#609BF2]' : 'bg-[#64748B] dark:bg-[#94A3B8]'
                                      }`}
                                      style={{ width: `${shareFill}%` }}
                                    />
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
                    <span>
                      Scope Total ({activePeriodLabel}) ·{' '}
                      <span className="text-[#2F6647] dark:text-[#57B67D] font-semibold">
                        In +{formatINRShort(scopeIncome)}
                      </span>
                    </span>
                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                      Outflow {formatINR(scopeTotalSpent)}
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
