import React, { useState, useMemo } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Edit3,
  Home,
  Plus,
  Repeat,
  ShieldCheck,
  Trash2,
  TrendingUp,
  User,
  Users,
} from 'lucide-react';
import type {
  BudgetMap,
  BudgetScope,
  CardConfig,
  ChitFundItem,
  ETFItem,
  InsurancePolicy,
  LedgerSettings,
  Loan,
  LoanPaymentDetails,
  MFItem,
  RecordVisibility,
  Reminder,
  ReminderFrequency,
  ReminderPriority,
  ReminderType,
  Transaction,
  TransportBooking,
  UserRole,
} from '../types/ledger';
import {
  EXPENSE_CATEGORIES,
  INVESTMENT_TYPES,
  REMINDER_FREQUENCIES,
  REMINDER_PRIORITIES,
  REMINDER_TYPES,
  ownerDisplayName,
} from '../lib/defaults';
import {
  categoriesFor,
  findMemberBudgetKey,
  fmtDateHuman,
  formatINR,
  formatINRShort,
  fyRange,
  getAllMemberBudgetTotal,
  getBudgetMemberNames,
  getTenureMonthlyCommitments,
  getTransactionPayer,
  getTransactionPayerScope,
  localDateISO,
  isCalcTransaction,
  isMonthlyBudgetOutflow,
  loanMatchingTransactions,
  loanSchedule,
  monthKey,
  monthLabel,
  parsePaymentMetaNote,
  reminderDateFor,
  reminderDaysUntil,
  resolveBudgetTargetFromPayer,
  safeAmount,
  todayISO,
  txBudgetDate,
  uid,
  type TenureCommitmentItem,
  type TenureMonthlySummary,
} from '../lib/ledgerMath';
import { ConfirmModal, DuplicateWarningBanner, EmptyState, MetricTile, Panel, ProgressTrack, SectionHeading } from './ui';
import { LoanPaymentForm } from './LoanPaymentForm';
import {
  findDuplicateCards,
  findDuplicateLoans,
  findDuplicatePolicies,
  findDuplicateReminders,
  findDuplicateTransport,
} from '../lib/duplicateCheck';

type BudgetTarget =
  | { scope: 'home'; memberName?: undefined }
  | { scope: 'family'; memberName?: undefined }
  | { scope: 'member'; memberName: string };

const CUSTOM_MEMBER_SENTINEL = '__custom_member__';

function BudgetCategoryDonutRing({
  withinCapSpent,
  overOrUncapped,
  remainingCap,
  progressPct,
  hasLimit,
}: {
  withinCapSpent: number;
  overOrUncapped: number;
  remainingCap: number;
  progressPct: number;
  hasLimit: boolean;
}) {
  const size = 76;
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const total = Math.max(withinCapSpent + overOrUncapped + remainingCap, 0);
  const sShare = total > 0 ? withinCapSpent / total : 0;
  const oShare = total > 0 ? overOrUncapped / total : 0;
  const rShare = total > 0 ? remainingCap / total : hasLimit ? 1 : 0;

  const sLen = sShare * circumference;
  const oLen = oShare * circumference;
  const rLen = rShare * circumference;

  const displayPct = Math.round(Math.max(0, Math.min(999, progressPct)));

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
            strokeDashoffset={-(sLen + oLen)}
            className="text-[#3B6EB5] dark:text-[#609BF2]"
          />
        )}
        {oLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${oLen} ${circumference}`}
            strokeDashoffset={-sLen}
            className={overOrUncapped > 0 && hasLimit ? 'text-[#B83B3B] dark:text-[#EA7373]' : 'text-[#B87914] dark:text-[#E7A83B]'}
          />
        )}
        {sLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={`${sLen} ${circumference}`}
            strokeDashoffset={0}
            className="text-[#2F6647] dark:text-[#57B67D]"
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <span className="font-mono-num text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] leading-none">
          {hasLimit ? `${displayPct}%` : '—'}
        </span>
        <span className="text-[9px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5 leading-none">
          {!hasLimit ? 'uncap' : overOrUncapped > 0 ? 'over' : 'used'}
        </span>
      </div>
    </div>
  );
}

function BudgetMixRingChart({
  budgetedSpent,
  overOrUncapped,
  remainingCap,
  overallUsedPct,
}: {
  budgetedSpent: number;
  overOrUncapped: number;
  remainingCap: number;
  overallUsedPct: number;
}) {
  const size = 152;
  const stroke = 14;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = Math.max(budgetedSpent + overOrUncapped + remainingCap, 0);

  const sLen = total > 0 ? (budgetedSpent / total) * circumference : 0;
  const oLen = total > 0 ? (overOrUncapped / total) * circumference : 0;
  const rLen = total > 0 ? (remainingCap / total) * circumference : circumference;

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
              strokeDashoffset={-(sLen + oLen)}
              className="text-[#3B6EB5] dark:text-[#609BF2]"
            />
          )}
          {oLen > 0.5 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeDasharray={`${oLen} ${circumference}`}
              strokeDashoffset={-sLen}
              className="text-[#B87914] dark:text-[#E7A83B]"
            />
          )}
          {sLen > 0.5 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeDasharray={`${sLen} ${circumference}`}
              strokeDashoffset={0}
              className="text-[#2F6647] dark:text-[#57B67D]"
            />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
          <span className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] leading-tight">
            {overallUsedPct.toFixed(1)}%
          </span>
          <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] leading-tight mt-0.5">
            budget used
          </span>
        </div>
      </div>

      <div className="w-full space-y-1.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#535E70] dark:text-[#A6B3C6]">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#2F6647] dark:bg-[#57B67D]" />
            Paid (Budgeted)
          </span>
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {formatINRShort(budgetedSpent)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#535E70] dark:text-[#A6B3C6]">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#3B6EB5] dark:bg-[#609BF2]" />
            Remaining Cap
          </span>
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {formatINRShort(remainingCap)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[#535E70] dark:text-[#A6B3C6]">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#B87914] dark:bg-[#E7A83B]" />
            Over Cap / Unbudgeted
          </span>
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {formatINRShort(overOrUncapped)}
          </span>
        </div>
      </div>
    </div>
  );
}

// === 1. BUDGETS VIEW ===
export function BudgetsView({
  budgets,
  familyBudgets = {},
  memberBudgets = {},
  ownerLabel = 'Primary Account',
  transactions,
  settings,
  userRole = 'owner',
  loans = [],
  mfPortfolio = [],
  etfPortfolio = [],
  chitFunds = [],
  reminders = [],
  embedded = false,
  onSaveBudgets,
  onSaveFamilyBudgets,
  onSaveMemberBudgets,
  onQueueApproval,
}: {
  budgets: BudgetMap;
  familyBudgets?: BudgetMap;
  memberBudgets?: Record<string, BudgetMap>;
  ownerLabel?: string;
  transactions: Transaction[];
  settings?: LedgerSettings;
  userRole?: UserRole;
  loans?: Loan[];
  mfPortfolio?: MFItem[];
  etfPortfolio?: ETFItem[];
  chitFunds?: ChitFundItem[];
  reminders?: Reminder[];
  embedded?: boolean;
  onSaveBudgets: (next: BudgetMap) => Promise<void> | void;
  onSaveFamilyBudgets?: (next: BudgetMap) => Promise<void> | void;
  onSaveMemberBudgets?: (next: Record<string, BudgetMap>) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}) {
  const [activeTarget, setActiveTarget] = useState<BudgetTarget>({ scope: 'home' });
  const [formTargetValue, setFormTargetValue] = useState<string>('home');
  const [customMemberName, setCustomMemberName] = useState('');
  const [editingCat, setEditingCat] = useState(EXPENSE_CATEGORIES[6] || 'Groceries');
  const [limitAmount, setLimitAmount] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{
    scope: BudgetScope;
    memberName?: string;
    cat: string;
    limit: number;
  } | null>(null);
  const [budgetErr, setBudgetErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [tenureFilter, setTenureFilter] = useState<'all' | 'loan' | 'invest' | 'renewal'>('all');
  const [isTenureExpanded, setIsTenureExpanded] = useState(true);
  const [budgetChartFilter, setBudgetChartFilter] = useState<'all' | 'budgeted' | 'over'>('all');
  const [showIndividualBudgetCharts, setShowIndividualBudgetCharts] = useState(true);
  const [expandedBudgetCats, setExpandedBudgetCats] = useState<string[]>([]);
  const currentMonth = monthKey(todayISO());

  const toggleBudgetCatDropdown = (cat: string) => {
    setExpandedBudgetCats((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  // Tenure-linked obligations calculation for the current active month
  const tenureSummary = useMemo(
    () =>
      getTenureMonthlyCommitments(currentMonth, {
        loans,
        mfPortfolio,
        etfPortfolio,
        chitFunds,
        reminders,
        transactions,
        settings,
      }),
    [currentMonth, loans, mfPortfolio, etfPortfolio, chitFunds, reminders, transactions, settings]
  );

  const memberEntries = getBudgetMemberNames(settings, transactions);

  const getMapForTarget = (target: BudgetTarget): BudgetMap => {
    if (target.scope === 'home') return budgets;
    if (target.scope === 'family') return familyBudgets;
    const key = findMemberBudgetKey(memberBudgets, target.memberName, settings);
    return key ? memberBudgets[key] || {} : {};
  };

  const getTargetLabel = (target: BudgetTarget): string => {
    if (target.scope === 'home') return `Home (${ownerLabel})`;
    if (target.scope === 'family') return 'Family (Shared)';
    return target.memberName;
  };

  const monthSpendDataForTarget = (target: BudgetTarget): { sums: Record<string, number>; counts: Record<string, number> } => {
    const sums: Record<string, number> = {};
    const counts: Record<string, number> = {};
    const targetMap = getMapForTarget(target);
    for (const t of transactions) {
      if (!isCalcTransaction(t) || !isMonthlyBudgetOutflow(t, targetMap)) continue;
      if (monthKey(txBudgetDate(t)) !== currentMonth) continue;
      const tScope = getTransactionPayerScope(t, settings);
      if (target.scope === 'home') {
        if (tScope !== 'my') continue;
      } else if (target.scope === 'family') {
        if (tScope !== 'family') continue;
      } else {
        if (tScope !== 'family') continue;
        const payer = getTransactionPayer(t, settings);
        if (payer.trim().toLowerCase() !== target.memberName.trim().toLowerCase()) continue;
      }
      sums[t.category] = (sums[t.category] || 0) + safeAmount(t.amount);
      counts[t.category] = (counts[t.category] || 0) + 1;
    }
    return { sums, counts };
  };

  const { sums: monthSpendByCat, counts: monthTxCountByCat } = monthSpendDataForTarget(activeTarget);

  const homeTotal = Object.values(budgets).reduce((s, amt) => s + Math.max(0, Number(amt) || 0), 0);
  const familyTotal = Object.values(familyBudgets).reduce((s, amt) => s + Math.max(0, Number(amt) || 0), 0);
  const allMembersTotal = getAllMemberBudgetTotal(memberBudgets);

  const parseFormTarget = (): BudgetTarget => {
    if (formTargetValue === 'home') return { scope: 'home' };
    if (formTargetValue === 'family') return { scope: 'family' };
    if (formTargetValue === CUSTOM_MEMBER_SENTINEL) {
      return { scope: 'member', memberName: customMemberName.trim() };
    }
    if (formTargetValue.startsWith('member:')) {
      return { scope: 'member', memberName: formTargetValue.slice(7) };
    }
    return { scope: 'home' };
  };

  const activeBudgetMap = getMapForTarget(activeTarget);
  const formTarget = parseFormTarget();
  const formBudgetMap = formTarget.scope === 'member' && !formTarget.memberName ? {} : getMapForTarget(formTarget);

  const entries = Object.entries(activeBudgetMap).sort((a, b) => {
    const aPct = a[1] > 0 ? (monthSpendByCat[a[0]] || 0) / a[1] : 0;
    const bPct = b[1] > 0 ? (monthSpendByCat[b[0]] || 0) / b[1] : 0;
    return bPct - aPct;
  });

  const totalBudget = entries.reduce((s, [, amt]) => s + Math.max(0, Number(amt) || 0), 0);
  const totalSpent = entries.reduce(
    (s, [cat, amt]) => s + ((Number(amt) || 0) > 0 ? (monthSpendByCat[cat] || 0) : 0),
    0
  );
  const remaining = totalBudget - totalSpent;
  const pct = totalBudget > 0 ? (totalSpent / totalBudget) * 100 : 0;

  const EXCLUDED_BUDGET_CATEGORIES = new Set([
    'stocks / share market',
    'fixed deposit',
    'provident fund (pf)',
    'gold',
    'bonds',
    'bond purchase',
    'bond redemption',
    'mutual fund',
    'mutual fund lumpsum',
    'chit fund payout',
    'animal register',
    'other investment',
    'credit card bill payment',
  ]);

  const allCategoryOptions = Array.from(
    new Set([
      ...categoriesFor('Expense', settings, transactions).filter((c) => {
        const low = c.trim().toLowerCase();
        return !EXCLUDED_BUDGET_CATEGORIES.has(low) && !low.startsWith('livestock');
      }),
      'Loan EMI',
      'Loan Interest',
      'Mutual Fund SIP',
      'Chit Fund',
      'ETF SIP',
      ...(settings?.customCategories?.['Loan Payment'] || []),
      ...Object.keys(budgets),
      ...Object.keys(familyBudgets),
      ...Object.values(memberBudgets).flatMap((m) => Object.keys(m || {})),
    ])
  );

  const selectTarget = (nextTarget: BudgetTarget) => {
    setActiveTarget(nextTarget);
    if (nextTarget.scope === 'home') setFormTargetValue('home');
    else if (nextTarget.scope === 'family') setFormTargetValue('family');
    else setFormTargetValue(`member:${nextTarget.memberName}`);
  };

  // Target-specific tenure commitments
  const targetCommitments = useMemo(() => {
    return tenureSummary.items.filter((item) => {
      if (activeTarget.scope === 'home') return item.payerScope === 'my';
      if (activeTarget.scope === 'family') return item.payerScope === 'family';
      return item.paidBy.trim().toLowerCase() === activeTarget.memberName.trim().toLowerCase();
    });
  }, [tenureSummary, activeTarget]);

  const filteredCommitments = useMemo(() => {
    if (tenureFilter === 'all') return targetCommitments;
    if (tenureFilter === 'loan') return targetCommitments.filter((i) => i.kind === 'loan');
    if (tenureFilter === 'invest') return targetCommitments.filter((i) => i.kind === 'mf_sip' || i.kind === 'etf_sip' || i.kind === 'chit');
    if (tenureFilter === 'renewal') return targetCommitments.filter((i) => i.kind === 'renewal');
    return targetCommitments;
  }, [targetCommitments, tenureFilter]);

  const targetCommitmentTotal = targetCommitments.reduce((s, i) => s + i.monthlyAmount, 0);
  const targetPaidTotal = targetCommitments.reduce((s, i) => s + i.paidInMonth, 0);

  // Group by category to see how much is needed vs budgeted
  const commitmentCatTotals = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of targetCommitments) {
      map[item.category] = (map[item.category] || 0) + item.monthlyAmount;
    }
    return map;
  }, [targetCommitments]);

  const paidCommitmentCount = targetCommitments.filter((i) => i.isPaidThisMonth).length;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = parseFormTarget();
    if (target.scope === 'member' && !target.memberName) {
      setBudgetErr('Enter a member name for this budget.');
      return;
    }
    const num = Number(limitAmount);
    if (!Number.isFinite(num) || num < 0) return;

    const currentMap = getMapForTarget(target);
    if (num === 0) {
      const currentLimit = currentMap[editingCat];
      if (currentLimit !== undefined) {
        setDeleteTarget({
          scope: target.scope,
          memberName: target.scope === 'member' ? target.memberName : undefined,
          cat: editingCat,
          limit: currentLimit,
        });
      }
      setLimitAmount('');
      return;
    }

    setBudgetErr('');
    setSaving(true);
    try {
      if (target.scope === 'member' && onSaveMemberBudgets) {
        const existingKey = findMemberBudgetKey(memberBudgets, target.memberName, settings);
        const canonicalKey = existingKey || target.memberName;
        const nextMembers: Record<string, BudgetMap> = { ...memberBudgets };
        nextMembers[canonicalKey] = {
          ...(nextMembers[canonicalKey] || {}),
          [editingCat]: num,
        };
        await onSaveMemberBudgets(nextMembers);
        selectTarget({ scope: 'member', memberName: canonicalKey });
        setCustomMemberName('');
      } else if (target.scope === 'family' && onSaveFamilyBudgets) {
        const next = { ...familyBudgets };
        next[editingCat] = num;
        await onSaveFamilyBudgets(next);
        selectTarget({ scope: 'family' });
      } else {
        const next = { ...budgets };
        next[editingCat] = num;
        await onSaveBudgets(next);
        selectTarget({ scope: 'home' });
      }
      setLimitAmount('');
    } catch (err) {
      setBudgetErr(err instanceof Error ? err.message : 'Failed to save budget to Google Sheets.');
    } finally {
      setSaving(false);
    }
  };

  const confirmRemoveBudget = async () => {
    if (!deleteTarget) return;
    const { scope, memberName, cat } = deleteTarget;
    setBudgetErr('');
    setSaving(true);
    try {
      if (userRole !== 'owner' && onQueueApproval) {
        const targetLabel =
          scope === 'member' && memberName
            ? memberName
            : scope === 'home'
              ? 'Home'
              : 'Family';
        await onQueueApproval(
          'delete_budget',
          scope === 'member' && memberName ? `member:${memberName}:${cat}` : `${scope}:${cat}`,
          {
            scope,
            memberName,
            category: cat,
            name: `${targetLabel} · ${cat}`,
          }
        );
      } else if (scope === 'member' && memberName && onSaveMemberBudgets) {
        const existingKey = findMemberBudgetKey(memberBudgets, memberName, settings) || memberName;
        const nextMembers: Record<string, BudgetMap> = { ...memberBudgets };
        const nextMemberMap = { ...(nextMembers[existingKey] || {}) };
        delete nextMemberMap[cat];
        if (Object.keys(nextMemberMap).length === 0) {
          delete nextMembers[existingKey];
        } else {
          nextMembers[existingKey] = nextMemberMap;
        }
        await onSaveMemberBudgets(nextMembers);
      } else if (scope === 'family' && onSaveFamilyBudgets) {
        const next = { ...familyBudgets };
        delete next[cat];
        await onSaveFamilyBudgets(next);
      } else {
        const next = { ...budgets };
        delete next[cat];
        await onSaveBudgets(next);
      }
      setDeleteTarget(null);
    } catch (err) {
      setBudgetErr(err instanceof Error ? err.message : 'Failed to remove budget in Google Sheets.');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const combinedAllCap = homeTotal + familyTotal + allMembersTotal;

  const isTargetSelected = (t: BudgetTarget) => {
    if (t.scope !== activeTarget.scope) return false;
    if (t.scope !== 'member' || activeTarget.scope !== 'member') return true;
    return t.memberName.toLowerCase() === activeTarget.memberName.toLowerCase();
  };

  const visibleMemberEntries = memberEntries.filter((m) => {
    const mTarget: BudgetTarget = { scope: 'member', memberName: m.name };
    const mMap = getMapForTarget(mTarget);
    const hasCaps = Object.keys(mMap).length > 0;
    const hasMonthSpend = Object.keys(monthSpendDataForTarget(mTarget).sums).length > 0;
    const hasCommitments = tenureSummary.items.some(
      (item) => item.paidBy.trim().toLowerCase() === m.name.trim().toLowerCase()
    );
    return hasCaps || hasMonthSpend || hasCommitments || isTargetSelected(mTarget);
  });

  const showFamilyTab =
    Object.keys(familyBudgets).length > 0 ||
    Object.keys(monthSpendDataForTarget({ scope: 'family' }).sums).length > 0 ||
    tenureSummary.byScope.family.items.length > 0 ||
    activeTarget.scope === 'family';

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
              {monthLabel(currentMonth)} Monthly Budget · Total Cap{' '}
              <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                {formatINR(combinedAllCap)}
              </span>
              {allMembersTotal > 0 && (
                <>
                  {' · '}
                  Member Caps{' '}
                  <span className="font-mono-num font-semibold text-[#3B6EB5] dark:text-[#609BF2]">
                    {formatINRShort(allMembersTotal)}
                  </span>
                </>
              )}
            </p>
            {!embedded && (
              <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
                Budgets
              </h1>
            )}
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Member & Household Budget Tabs"
          className="inline-flex flex-wrap p-1 rounded-lg bg-[#EFE9DC] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTarget.scope === 'home'}
            onClick={() => selectTarget({ scope: 'home' })}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeTarget.scope === 'home'
                ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
            }`}
          >
            <Home className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
            Home · {ownerLabel} ({Object.keys(budgets).length}) ·{' '}
            <span className="font-mono-num">{formatINRShort(homeTotal)}</span>
          </button>

          {visibleMemberEntries.map((m) => {
            const mTarget: BudgetTarget = { scope: 'member', memberName: m.name };
            const mMap = getMapForTarget(mTarget);
            const mTotal = Object.values(mMap).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0);
            const selected = isTargetSelected(mTarget);
            return (
              <button
                key={`tab:${m.name.toLowerCase()}`}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => selectTarget(mTarget)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  selected
                    ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                    : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                }`}
              >
                <User className="w-3.5 h-3.5 text-[#3B6EB5] dark:text-[#609BF2]" />
                {m.name} ({Object.keys(mMap).length}) ·{' '}
                <span className="font-mono-num">{formatINRShort(mTotal)}</span>
              </button>
            );
          })}

          {showFamilyTab && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTarget.scope === 'family'}
              onClick={() => selectTarget({ scope: 'family' })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeTarget.scope === 'family'
                  ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                  : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-[#B87914] dark:text-[#E7A83B]" />
              Family Shared ({Object.keys(familyBudgets).length}) ·{' '}
              <span className="font-mono-num">{formatINRShort(familyTotal)}</span>
            </button>
          )}
        </div>
      </header>

      {/* Loan-Style Budget & Amount Analytics Chart */}
      {(() => {
        const commitmentPaidByCat: Record<string, number> = {};
        for (const item of targetCommitments) {
          commitmentPaidByCat[item.category] = (commitmentPaidByCat[item.category] || 0) + item.paidInMonth;
        }

        const allCats = Array.from(
          new Set([
            ...Object.keys(activeBudgetMap),
            ...Object.keys(monthSpendByCat),
            ...Object.keys(commitmentCatTotals),
          ])
        );

        const chartItems = allCats
          .map((cat) => {
            const limit = Math.max(0, Number(activeBudgetMap[cat]) || 0);
            const hasLimit = limit > 0;
            const spent = monthSpendByCat[cat] || 0;
            const txCount = monthTxCountByCat[cat] || 0;
            const tenureRequired = commitmentCatTotals[cat] || 0;
            const tenurePaid = commitmentPaidByCat[cat] || 0;
            const tenurePending = Math.max(0, tenureRequired - tenurePaid);
            const withinCapSpent = hasLimit ? Math.min(spent, limit) : 0;
            const overOrUncapped = hasLimit ? Math.max(0, spent - limit) : spent;
            const remainingCap = hasLimit ? Math.max(0, limit - spent) : 0;
            const catPct = hasLimit ? (spent / limit) * 100 : spent > 0 ? 100 : 0;
            const isOverOrUncapped = (hasLimit && spent > limit) || (!hasLimit && (spent > 0 || tenureRequired > 0));
            return {
              cat,
              limit,
              hasLimit,
              spent,
              txCount,
              tenureRequired,
              tenurePaid,
              tenurePending,
              withinCapSpent,
              overOrUncapped,
              remainingCap,
              catPct,
              isOverOrUncapped,
            };
          })
          .filter((i) => i.hasLimit || i.spent > 0 || i.tenureRequired > 0)
          .sort((a, b) => {
            if (a.hasLimit !== b.hasLimit) return a.hasLimit ? -1 : 1;
            return b.catPct - a.catPct || b.limit - a.limit || b.spent - a.spent;
          });

        const budgetedChartItems = chartItems.filter((i) => i.hasLimit);
        const overOrUncappedItems = chartItems.filter((i) => i.isOverOrUncapped);
        const filteredChartItems =
          budgetChartFilter === 'budgeted'
            ? budgetedChartItems
            : budgetChartFilter === 'over'
              ? overOrUncappedItems
              : chartItems;

        const totalAllActualSpent = Object.values(monthSpendByCat).reduce((s, v) => s + v, 0);
        const totalUncappedSpent = Math.max(0, totalAllActualSpent - totalSpent);
        const totalWithinCap = chartItems.reduce((s, i) => s + i.withinCapSpent, 0);
        const totalOverAndUncapped = chartItems.reduce((s, i) => s + i.overOrUncapped, 0);
        const totalRemainingCap = Math.max(0, totalBudget - totalSpent);
        const totalPendingCommitments = Math.max(0, targetCommitmentTotal - targetPaidTotal);

        return (
          <Panel>
            <SectionHeading
              title={`${getTargetLabel(activeTarget)} · ${monthLabel(currentMonth)} Budget & Expenses`}
              subtitle={`${entries.length} budgeted categor${entries.length === 1 ? 'y' : 'ies'} · Payable expenses & commitments for ${monthLabel(currentMonth)}`}
              action={
                chartItems.length > 0 ? (
                  <div
                    className="inline-flex rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-0.5"
                    role="group"
                    aria-label="Filter budget categories"
                  >
                    {(
                      [
                        { key: 'all', label: `All (${chartItems.length})` },
                        { key: 'budgeted', label: `Budgeted (${budgetedChartItems.length})` },
                        { key: 'over', label: `Due / Over (${overOrUncappedItems.length})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setBudgetChartFilter(tab.key)}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                          budgetChartFilter === tab.key
                            ? 'bg-[#192231] dark:bg-[#2F6647] text-white'
                            : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                ) : undefined
              }
            />

            <div className="space-y-6">
              {/* Budget Mix Ring + 2x2 Summary Totals (Same layout as Loan Chart in Dashboard) */}
              <div className="grid grid-cols-1 lg:grid-cols-[270px_1fr] gap-4 pb-5 border-b border-[#EFE9DC] dark:border-[#27354A]">
                <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] p-4 flex flex-col justify-between">
                  <div className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] mb-3">
                    Budget Mix ({monthLabel(currentMonth)})
                  </div>
                  <BudgetMixRingChart
                    budgetedSpent={totalWithinCap}
                    overOrUncapped={totalOverAndUncapped}
                    remainingCap={totalRemainingCap}
                    overallUsedPct={pct}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 content-stretch">
                  <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                    <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                      Monthly Budget ({monthLabel(currentMonth)})
                    </div>
                    <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1 whitespace-nowrap">
                      {formatINR(totalBudget)}
                    </div>
                    <div className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1 whitespace-nowrap">
                      {entries.length} category limit{entries.length === 1 ? '' : 's'} · Due {formatINRShort(targetCommitmentTotal)}
                    </div>
                  </div>

                  <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                    <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                      Paid This Month ({monthLabel(currentMonth)})
                    </div>
                    <div className="font-mono-num text-xl font-semibold text-[#2F6647] dark:text-[#57B67D] mt-1 whitespace-nowrap">
                      {formatINR(totalAllActualSpent)}
                    </div>
                    <div className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1 whitespace-nowrap">
                      Budgeted {formatINRShort(totalSpent)}
                      {totalUncappedSpent > 0 ? ` · Unbudgeted ${formatINRShort(totalUncappedSpent)}` : ''}
                    </div>
                  </div>

                  <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                    <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">Remaining Budget</div>
                    <div
                      className={`font-mono-num text-xl font-semibold mt-1 whitespace-nowrap ${
                        remaining >= 0 ? 'text-[#3B6EB5] dark:text-[#609BF2]' : 'text-[#B83B3B] dark:text-[#EA7373]'
                      }`}
                    >
                      {formatINR(remaining)}
                    </div>
                    <div className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1 whitespace-nowrap">
                      {pct.toFixed(1)}% used ({formatINRShort(totalSpent)} / {formatINRShort(totalBudget)})
                    </div>
                  </div>

                  <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] px-4 py-3.5 flex flex-col justify-center">
                    <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                      Payable Commitments ({monthLabel(currentMonth)})
                    </div>
                    <div className="font-mono-num text-xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1 whitespace-nowrap">
                      {formatINR(targetCommitmentTotal)}
                    </div>
                    <div className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1 whitespace-nowrap">
                      Paid {formatINRShort(targetPaidTotal)} · Still to Pay {formatINRShort(totalPendingCommitments)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Individual Category Charts — Same expandable card & ring pattern as DashboardLoansSection */}
              {filteredChartItems.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3]/60 dark:bg-[#1A2538]/70 px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (showIndividualBudgetCharts) {
                          setShowIndividualBudgetCharts(false);
                          setExpandedBudgetCats([]);
                        } else {
                          setShowIndividualBudgetCharts(true);
                        }
                      }}
                      aria-expanded={showIndividualBudgetCharts}
                      className="flex items-center gap-2 text-left min-w-0 cursor-pointer"
                    >
                      <span className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        Individual Budget Categories ({filteredChartItems.length})
                      </span>
                      <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] hidden sm:inline">
                        {showIndividualBudgetCharts
                          ? '· Click any category to view its chart'
                          : '· Hidden until expanded'}
                      </span>
                    </button>
                    <div className="flex items-center gap-3 shrink-0">
                      {showIndividualBudgetCharts && filteredChartItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const visibleCats = filteredChartItems.map((i) => i.cat);
                            const allOpen = visibleCats.every((c) => expandedBudgetCats.includes(c));
                            setExpandedBudgetCats(allOpen ? [] : visibleCats);
                          }}
                          className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7] whitespace-nowrap cursor-pointer"
                        >
                          {filteredChartItems.every((i) => expandedBudgetCats.includes(i.cat))
                            ? 'Close all charts'
                            : 'Open all charts'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (showIndividualBudgetCharts) {
                            setShowIndividualBudgetCharts(false);
                            setExpandedBudgetCats([]);
                          } else {
                            setShowIndividualBudgetCharts(true);
                          }
                        }}
                        aria-expanded={showIndividualBudgetCharts}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        {showIndividualBudgetCharts ? 'Collapse all' : 'Expand all'}
                        {showIndividualBudgetCharts ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {showIndividualBudgetCharts && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                      {filteredChartItems.map((item) => {
                        const isExpanded = expandedBudgetCats.includes(item.cat);
                        const barTotal = Math.max(item.withinCapSpent + item.overOrUncapped + item.remainingCap, item.limit, 1);
                        const sSharePct = (item.withinCapSpent / barTotal) * 100;
                        const oSharePct = (item.overOrUncapped / barTotal) * 100;
                        const rSharePct = (item.remainingCap / barTotal) * 100;

                        return (
                          <div
                            key={item.cat}
                            className={`rounded-xl border transition-colors bg-[#FAF8F3]/60 dark:bg-[#1A2538]/70 ${
                              isExpanded
                                ? 'border-[#2F6647] dark:border-[#57B67D]'
                                : 'border-[#E4DDD0] dark:border-[#27354A] hover:border-[#C9BFA9] dark:hover:border-[#3A4D68]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleBudgetCatDropdown(item.cat)}
                              aria-expanded={isExpanded}
                              className="w-full text-left p-4 flex items-center justify-between gap-3 cursor-pointer"
                            >
                              <div className="min-w-0">
                                <h4 className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                                  {item.cat}
                                </h4>
                                <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5 truncate">
                                  {item.hasLimit ? `Cap ${formatINRShort(item.limit)}/mo` : 'Unbudgeted'}
                                  {' · '}
                                  Paid {formatINRShort(item.spent)} ({item.txCount})
                                  {item.tenureRequired > 0 && ` · Due ${formatINRShort(item.tenureRequired)}`}
                                </p>
                              </div>
                              <div className="flex items-center gap-2.5 shrink-0">
                                <div className="text-right">
                                  <div
                                    className={`font-mono-num text-xs font-semibold whitespace-nowrap ${
                                      !item.hasLimit
                                        ? item.tenurePending > 0
                                          ? 'text-[#B87914] dark:text-[#E7A83B]'
                                          : 'text-[#2F6647] dark:text-[#57B67D]'
                                        : item.overOrUncapped > 0
                                          ? 'text-[#B83B3B] dark:text-[#EA7373]'
                                          : 'text-[#3B6EB5] dark:text-[#609BF2]'
                                    }`}
                                  >
                                    {!item.hasLimit
                                      ? item.tenurePending > 0
                                        ? `To Pay ${formatINRShort(item.tenurePending)}`
                                        : `Paid ${formatINRShort(item.spent)}`
                                      : item.overOrUncapped > 0
                                        ? `Over ${formatINRShort(item.overOrUncapped)}`
                                        : `Left ${formatINRShort(item.remainingCap)}`}
                                  </div>
                                  <div className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                                    {item.hasLimit
                                      ? `${item.catPct.toFixed(0)}% used`
                                      : item.tenureRequired > 0
                                        ? `Due ${formatINRShort(item.tenureRequired)}/mo`
                                        : 'No limit set'}
                                  </div>
                                </div>
                                <span className="p-1 rounded-md text-[#535E70] dark:text-[#A6B3C6] bg-[#EFE9DC]/70 dark:bg-[#131C2B]">
                                  {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                                </span>
                              </div>
                            </button>

                            {isExpanded && (
                              <div className="px-4 pb-4 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]">
                                {/* Donut Gauge + Segmented Amount Proportion Bar */}
                                <div className="flex items-center gap-4 pb-3 mb-3 border-b border-[#EFE9DC] dark:border-[#27354A]">
                                  <BudgetCategoryDonutRing
                                    withinCapSpent={item.withinCapSpent}
                                    overOrUncapped={item.overOrUncapped}
                                    remainingCap={item.remainingCap}
                                    progressPct={item.catPct}
                                    hasLimit={item.hasLimit}
                                  />

                                  <div className="flex-1 min-w-0 space-y-2">
                                    <div className="flex items-baseline justify-between gap-2 text-xs">
                                      <span className="text-[#535E70] dark:text-[#A6B3C6]">
                                        {item.hasLimit ? 'Monthly Limit' : 'Paid This Month'}
                                      </span>
                                      <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                        {formatINR(item.hasLimit ? item.limit : item.spent)}
                                      </span>
                                    </div>
                                    <div className="w-full h-2.5 rounded-md bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden flex">
                                      {sSharePct > 0 && (
                                        <div
                                          className="h-full bg-[#2F6647] dark:bg-[#57B67D]"
                                          style={{ width: `${Math.min(100, sSharePct)}%` }}
                                        />
                                      )}
                                      {oSharePct > 0 && (
                                        <div
                                          className={`h-full ${item.hasLimit ? 'bg-[#B83B3B] dark:bg-[#EA7373]' : 'bg-[#B87914] dark:bg-[#E7A83B]'}`}
                                          style={{ width: `${Math.min(100, oSharePct)}%` }}
                                        />
                                      )}
                                      {rSharePct > 0 && (
                                        <div
                                          className="h-full bg-[#3B6EB5] dark:bg-[#609BF2]"
                                          style={{ width: `${Math.min(100, rSharePct)}%` }}
                                        />
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                      <span className="inline-flex items-center gap-1">
                                        <span className="w-2 h-2 rounded-xs bg-[#2F6647] dark:bg-[#57B67D]" />
                                        Paid
                                      </span>
                                      <span className="inline-flex items-center gap-1">
                                        <span className={`w-2 h-2 rounded-xs ${item.hasLimit ? 'bg-[#B83B3B] dark:bg-[#EA7373]' : 'bg-[#B87914] dark:bg-[#E7A83B]'}`} />
                                        {item.hasLimit ? 'Over Cap' : 'Unbudgeted'}
                                      </span>
                                      <span className="inline-flex items-center gap-1">
                                        <span className="w-2 h-2 rounded-xs bg-[#3B6EB5] dark:bg-[#609BF2]" />
                                        Remaining
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                {/* Tabular Breakdown matching Loan Chart Card */}
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2.5 text-xs">
                                  <div>
                                    <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Budget Limit</div>
                                    <div className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                      {item.hasLimit ? formatINRShort(item.limit) : 'Not set'}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Paid</div>
                                    <div className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                                      {formatINRShort(item.spent)}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                      {item.overOrUncapped > 0 && item.hasLimit ? 'Over Cap' : 'Remaining'}
                                    </div>
                                    <div
                                      className={`font-mono-num font-semibold whitespace-nowrap ${
                                        item.overOrUncapped > 0 && item.hasLimit
                                          ? 'text-[#B83B3B] dark:text-[#EA7373]'
                                          : 'text-[#3B6EB5] dark:text-[#609BF2]'
                                      }`}
                                    >
                                      {item.overOrUncapped > 0 && item.hasLimit
                                        ? formatINRShort(item.overOrUncapped)
                                        : formatINRShort(item.remainingCap)}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Utilization</div>
                                    <div className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                      {item.hasLimit ? `${item.catPct.toFixed(1)}%` : '—'}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Due Req.</div>
                                    <div className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                                      {formatINRShort(item.tenureRequired)}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Paid Due</div>
                                    <div className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                                      {formatINRShort(item.tenurePaid)}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">Still to Pay</div>
                                    <div className="font-mono-num font-semibold text-[#B87914] dark:text-[#E7A83B] whitespace-nowrap">
                                      {formatINRShort(item.tenurePending)}
                                    </div>
                                  </div>
                                  <div className="flex items-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        selectTarget(activeTarget);
                                        setEditingCat(item.cat);
                                        setLimitAmount(String(item.limit || item.tenureRequired || ''));
                                      }}
                                      className="text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
                                    >
                                      {item.hasLimit ? 'Edit Limit' : 'Set Limit'}
                                    </button>
                                    {item.hasLimit && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setDeleteTarget({
                                            scope: activeTarget.scope,
                                            memberName: activeTarget.scope === 'member' ? activeTarget.memberName : undefined,
                                            cat: item.cat,
                                            limit: item.limit,
                                          })
                                        }
                                        aria-label={`Remove ${item.cat} budget`}
                                        className="p-0.5 rounded text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] transition-colors"
                                        title="Remove budget limit"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {filteredChartItems.length === 0 && (
                <EmptyState
                  title={`No ${monthLabel(currentMonth)} budget limits or payable expenses yet`}
                  description={`Set a monthly category limit for ${getTargetLabel(activeTarget)} below or add this month's EMIs, SIPs, and recurring bills.`}
                />
              )}
            </div>
          </Panel>
        );
      })()}

      {/* Due Commitments This Month + Set Category Limit Side-by-Side */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
      <Panel className="lg:col-span-2 border-l-4 border-l-[#3B6EB5] dark:border-l-[#609BF2]">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#EFE9DC] dark:border-[#27354A]">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#3B6EB5] dark:text-[#609BF2]" />
              <h2 className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                Due Commitments ({monthLabel(currentMonth)})
              </h2>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#3B6EB5]/10 dark:bg-[#609BF2]/20 text-[#3B6EB5] dark:text-[#609BF2] font-semibold">
                {targetCommitments.length} Active · {getTargetLabel(activeTarget)}
              </span>
            </div>
            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
              Loan EMIs, investment SIPs/chits, and recurring bills opted into monthly budget from their entry forms.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsTenureExpanded((prev) => !prev)}
              className="p-1.5 rounded-md text-[#535E70] dark:text-[#A6B3C6] hover:bg-[#EFE9DC] dark:hover:bg-[#27354A] transition-colors"
              aria-label={isTenureExpanded ? 'Collapse tenure section' : 'Expand tenure section'}
            >
              {isTenureExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {isTenureExpanded && (
          <div className="mt-4 space-y-4">
            {/* Summary Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-2.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A]">
                <span className="block text-[11px] text-[#535E70] dark:text-[#A6B3C6]">Monthly Obligation</span>
                <span className="font-mono-num text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                  {formatINR(targetCommitmentTotal)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A]">
                <span className="block text-[11px] text-[#535E70] dark:text-[#A6B3C6]">Paid This Month</span>
                <span className="font-mono-num text-sm font-semibold text-[#2F6647] dark:text-[#57B67D]">
                  {formatINR(targetPaidTotal)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A]">
                <span className="block text-[11px] text-[#535E70] dark:text-[#A6B3C6]">Pending to Pay</span>
                <span className="font-mono-num text-sm font-semibold text-[#B87914] dark:text-[#E7A83B]">
                  {formatINR(Math.max(0, targetCommitmentTotal - targetPaidTotal))}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A]">
                <span className="block text-[11px] text-[#535E70] dark:text-[#A6B3C6]">Payment Status</span>
                <span
                  className={`font-mono-num text-sm font-semibold ${
                    targetCommitments.length > 0 && paidCommitmentCount === targetCommitments.length
                      ? 'text-[#2F6647] dark:text-[#57B67D]'
                      : 'text-[#192231] dark:text-[#EEF2F7]'
                  }`}
                >
                  {paidCommitmentCount} of {targetCommitments.length} Paid
                </span>
              </div>
            </div>

            {/* Filter Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setTenureFilter('all')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  tenureFilter === 'all'
                    ? 'bg-[#3B6EB5] text-white'
                    : 'bg-[#EFE9DC] dark:bg-[#27354A] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                }`}
              >
                All ({targetCommitments.length})
              </button>
              <button
                type="button"
                onClick={() => setTenureFilter('loan')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  tenureFilter === 'loan'
                    ? 'bg-[#3B6EB5] text-white'
                    : 'bg-[#EFE9DC] dark:bg-[#27354A] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                }`}
              >
                Loan EMIs ({targetCommitments.filter((i) => i.kind === 'loan').length})
              </button>
              <button
                type="button"
                onClick={() => setTenureFilter('invest')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  tenureFilter === 'invest'
                    ? 'bg-[#3B6EB5] text-white'
                    : 'bg-[#EFE9DC] dark:bg-[#27354A] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                }`}
              >
                Investments &amp; Chits ({targetCommitments.filter((i) => i.kind === 'mf_sip' || i.kind === 'etf_sip' || i.kind === 'chit').length})
              </button>
              <button
                type="button"
                onClick={() => setTenureFilter('renewal')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  tenureFilter === 'renewal'
                    ? 'bg-[#3B6EB5] text-white'
                    : 'bg-[#EFE9DC] dark:bg-[#27354A] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                }`}
              >
                Regular Spends ({targetCommitments.filter((i) => i.kind === 'renewal').length})
              </button>
            </div>

            {/* List / Cards */}
            {filteredCommitments.length === 0 ? (
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] py-3 text-center border border-dashed border-[#E4DDD0] dark:border-[#27354A] rounded-lg">
                No active commitments under this filter for {getTargetLabel(activeTarget)}.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredCommitments.map((item) => {
                  const isBudgeted = (activeBudgetMap[item.category] || 0) >= item.monthlyAmount;
                  return (
                    <div
                      key={item.id}
                      className="p-3 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3]/70 dark:bg-[#1A2538]/80 space-y-2 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                              {item.name}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] truncate">
                            {item.category}
                            {item.institutionOrOrganizer && ` · ${item.institutionOrOrganizer}`}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-mono-num font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">
                            {formatINR(item.monthlyAmount)}
                          </span>
                          <span className="block text-[10px] text-[#535E70] dark:text-[#A6B3C6]">/ month</span>
                        </div>
                      </div>

                      {/* Tenure Progress Track */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                          <span>{item.tenureLabel}</span>
                          <span className="font-mono-num">{Math.round(item.tenureProgressPct)}%</span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#3B6EB5] dark:bg-[#609BF2]"
                            style={{ width: `${Math.min(100, Math.max(2, item.tenureProgressPct))}%` }}
                          />
                        </div>
                      </div>

                      {/* Status Badges & Quick Action */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#EFE9DC] dark:border-[#27354A]/60 text-[11px]">
                        <div>
                          {item.isPaidThisMonth ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-[#2F6647] dark:text-[#57B67D]">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Paid ({formatINR(item.paidInMonth)})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-medium text-[#B87914] dark:text-[#E7A83B]">
                              <Clock className="w-3.5 h-3.5" />
                              Due this month
                            </span>
                          )}
                        </div>

                        <div>
                          {isBudgeted ? (
                            <span className="inline-flex items-center gap-1 text-[#2F6647] dark:text-[#57B67D] font-medium">
                              <Check className="w-3 h-3" />
                              Budgeted ({formatINRShort(activeBudgetMap[item.category])})
                            </span>
                          ) : (
                            <span className="text-[#535E70] dark:text-[#A6B3C6]">
                              {item.paidBy}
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
      </Panel>

        <Panel>
          <SectionHeading title="Set Category Limit" subtitle={`${monthLabel(currentMonth)} monthly cap · Set 0 to remove`} />
          <form onSubmit={handleSave} className="space-y-4">
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">
                Member / Budget Scope
              </span>
              <select
                value={formTargetValue}
                onChange={(e) => {
                  const val = e.target.value;
                  setFormTargetValue(val);
                  if (val === 'home') setActiveTarget({ scope: 'home' });
                  else if (val === 'family') setActiveTarget({ scope: 'family' });
                  else if (val.startsWith('member:')) {
                    setActiveTarget({ scope: 'member', memberName: val.slice(7) });
                  }
                }}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7]"
              >
                <option value="home">Home · {ownerLabel}</option>
                {memberEntries.map((m) => (
                  <option key={`opt:${m.name.toLowerCase()}`} value={`member:${m.name}`}>
                    Member · {m.name} ({m.roleLabel})
                  </option>
                ))}
                <option value="family">Family (Shared Household)</option>
                <option value={CUSTOM_MEMBER_SENTINEL}>+ New / Custom Member…</option>
              </select>
            </label>

            {formTargetValue === CUSTOM_MEMBER_SENTINEL && (
              <label className="block">
                <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">
                  Member Name
                </span>
                <input
                  type="text"
                  required
                  value={customMemberName}
                  onChange={(e) => setCustomMemberName(e.target.value)}
                  placeholder="e.g. Anitha, Suresh"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7]"
                />
              </label>
            )}

            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Category</span>
              <select
                value={editingCat}
                onChange={(e) => setEditingCat(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7]"
              >
                {allCategoryOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">
                {formTarget.scope === 'member'
                  ? `${formTarget.memberName || 'Member'} Monthly Limit (INR)`
                  : formTarget.scope === 'home'
                    ? 'Home Monthly Limit (INR)'
                    : 'Family Shared Monthly Limit (INR)'}
              </span>
              <input
                type="number"
                min="0"
                required
                value={limitAmount}
                onChange={(e) => setLimitAmount(e.target.value)}
                placeholder={formBudgetMap[editingCat] ? String(formBudgetMap[editingCat]) : 'Monthly limit (INR)'}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm text-[#192231] dark:text-[#EEF2F7]"
              />
            </label>
            {Object.keys(commitmentCatTotals).length > 0 && (
              <div className="space-y-1.5 pt-1">
                <span className="block text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                  Active Tenure Obligations ({getTargetLabel(activeTarget)}):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(commitmentCatTotals).map(([c, amt]) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setEditingCat(c);
                        setLimitAmount(String(amt));
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#EFE9DC] dark:bg-[#27354A] text-[#192231] dark:text-[#EEF2F7] text-[11px] hover:bg-[#E4DDD0] dark:hover:bg-[#32435E] transition-colors"
                      title={`Click to set ${c} budget to exact tenure monthly obligation ${formatINR(amt)}`}
                    >
                      <Clock className="w-3 h-3 text-[#3B6EB5] dark:text-[#609BF2]" />
                      <span>{c}:</span>
                      <span className="font-mono-num font-semibold">{formatINRShort(amt)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {budgetErr && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">{budgetErr}</p>}
            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] transition-colors disabled:opacity-60"
            >
              Save{' '}
              {formTarget.scope === 'member'
                ? formTarget.memberName || 'Member'
                : formTarget.scope === 'home'
                  ? 'Home'
                  : 'Family'}{' '}
              Budget Limit
            </button>
          </form>
        </Panel>
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={userRole === 'owner' ? 'Remove Budget Limit?' : 'Request Owner Approval to Remove Budget?'}
        message={
          deleteTarget
            ? userRole === 'owner'
              ? `Please confirm: remove the ${
                  deleteTarget.scope === 'member' && deleteTarget.memberName
                    ? deleteTarget.memberName
                    : deleteTarget.scope === 'home'
                      ? 'Home'
                      : 'Family'
                } monthly budget for "${deleteTarget.cat}" (${formatINR(deleteTarget.limit)})?`
              : `Family accounts require Owner approval before deleting anything. Send delete request for "${deleteTarget.cat}" budget to the Owner?`
            : ''
        }
        confirmLabel={userRole === 'owner' ? 'Remove Budget' : 'Send Delete Request'}
        destructive
        onConfirm={confirmRemoveBudget}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

// === 2. LOANS VIEW (Full Edit, Manual EMI, Renewable Rate/Increase, Foreclose, Reorder, Family Approval Queue) ===
export function LoansView({
  loans,
  transactions,
  settings,
  userEmail,
  userRole,
  onSaveLoan,
  onUpdateLoan,
  onReorderLoans,
  onForecloseLoan,
  onRecordPayment,
  onUpdateLoanTransaction,
  onDeleteLoanTransaction,
  onDeleteLoan,
  onQueueApproval,
}: {
  loans: Loan[];
  transactions: Transaction[];
  settings?: LedgerSettings;
  userEmail?: string;
  userRole: UserRole;
  onSaveLoan: (loan: Loan) => Promise<void> | void;
  onUpdateLoan?: (loan: Loan) => Promise<void> | void;
  onReorderLoans?: (next: Loan[]) => Promise<void> | void;
  onForecloseLoan?: (loan: Loan, foreclosureAmount: number, foreclosureDate: string) => Promise<void> | void;
  onRecordPayment: (loan: Loan, payment: number | LoanPaymentDetails) => Promise<void> | void;
  onUpdateLoanTransaction?: (tx: Transaction, loan: Loan, details: LoanPaymentDetails) => Promise<void> | void;
  onDeleteLoanTransaction?: (tx: Transaction) => Promise<void> | void;
  onDeleteLoan: (loan: Loan) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [name, setName] = useState('');
  const [lender, setLender] = useState('');
  const [principal, setPrincipal] = useState('');
  const [rate, setRate] = useState('');
  const [tenureMonths, setTenureMonths] = useState('');
  const [startDate, setStartDate] = useState(todayISO());
  const [dueDay, setDueDay] = useState('');
  const [remindDaysBefore, setRemindDaysBefore] = useState('');
  const [visibility, setVisibility] = useState<RecordVisibility>('Household');
  const [loanMode, setLoanMode] = useState<Loan['loanMode']>('EMI');
  const [manualEMI, setManualEMI] = useState('');
  const [renewalRate, setRenewalRate] = useState('');
  const [renewalIncrease, setRenewalIncrease] = useState('');
  const [includeInBudget, setIncludeInBudget] = useState(true);
  const [budgetScope, setBudgetScope] = useState('home');
  const [budgetTouched, setBudgetTouched] = useState(false);
  const [loanErr, setLoanErr] = useState('');
  const [saving, setSaving] = useState(false);

  const budgetMemberEntries = useMemo(
    () => getBudgetMemberNames(settings, transactions),
    [settings, transactions]
  );
  const loanOwnerLabel = ownerDisplayName(settings);

  const inferLoanBudgetScope = (loan?: Loan): string => {
    if (loan?.budgetScope?.trim()) return loan.budgetScope.trim();
    const rawPaidBy = loan?._extra?.paidBy?.trim();
    if (rawPaidBy) {
      const resolved = resolveBudgetTargetFromPayer(rawPaidBy, settings, transactions);
      if (resolved.scope === 'member' && resolved.memberName) return `member:${resolved.memberName}`;
      return resolved.scope;
    }
    return 'home';
  };

  const [recordingLoanId, setRecordingLoanId] = useState<string>('');
  const [editingTx, setEditingTx] = useState<{ loanId: string; tx: Transaction } | null>(null);
  const [expandedTallyLoanId, setExpandedTallyLoanId] = useState<string>('');
  const [expandedTxLoanIds, setExpandedTxLoanIds] = useState<string[]>([]);

  const toggleTxDropdown = (loanId: string) => {
    setExpandedTxLoanIds((prev) =>
      prev.includes(loanId) ? prev.filter((id) => id !== loanId) : [...prev, loanId]
    );
  };

  const [foreclosingLoan, setForeclosingLoan] = useState<Loan | null>(null);
  const [forecloseAmount, setForecloseAmount] = useState('');
  const [forecloseDate, setForecloseDate] = useState(todayISO());
  const [deleteTarget, setDeleteTarget] = useState<Loan | null>(null);
  const [deleteTxTarget, setDeleteTxTarget] = useState<{ loan: Loan; tx: Transaction } | null>(null);
  const [pendingDuplicateLoan, setPendingDuplicateLoan] = useState<{
    payload: Loan;
    matches: string[];
  } | null>(null);

  const loanDupMatches = useMemo(
    () =>
      findDuplicateLoans(
        {
          name,
          lender,
          principal: Number(principal) || 0,
          startDate,
        },
        loans,
        editingId || undefined
      ).map((m) => m.summary),
    [name, lender, principal, startDate, loans, editingId]
  );

  const orderedLoans = [...loans].sort((a, b) => (a.loanOrder ?? 999) - (b.loanOrder ?? 999));
  const visibleLoans = orderedLoans.filter(
    (l) => userRole === 'owner' || l.visibility !== 'Only me'
  );
  const schedules = visibleLoans.map((l) => ({ loan: l, sched: loanSchedule(l, transactions) }));
  const totalOut = schedules.reduce((s, x) => s + x.sched.balance, 0);
  const totalPayableAll = schedules.reduce((s, x) => s + x.sched.totalPayable, 0);
  const totalInterestAll = schedules.reduce((s, x) => s + x.sched.totalInterest, 0);
  const totalPaidAll = schedules.reduce((s, x) => s + x.sched.totalPaid, 0);
  const totalEmi = schedules
    .filter((x) => x.loan.loanStatus !== 'Foreclosed' && x.sched.balance > 0)
    .reduce((s, x) => s + x.sched.payment, 0);

  const resetForm = () => {
    setEditingId('');
    setName('');
    setLender('');
    setPrincipal('');
    setRate('');
    setTenureMonths('');
    setStartDate(todayISO());
    setDueDay('');
    setRemindDaysBefore('');
    setVisibility('Household');
    setLoanMode('EMI');
    setManualEMI('');
    setRenewalRate('');
    setRenewalIncrease('');
    setIncludeInBudget(true);
    setBudgetScope('home');
    setBudgetTouched(false);
    setShowForm(false);
  };

  const startEdit = (loan: Loan) => {
    setEditingId(loan.id);
    setName(loan.name);
    setLender(loan.lender);
    setPrincipal(String(loan.principal));
    setRate(String(loan.rate));
    setTenureMonths(String(loan.tenureMonths));
    setStartDate(loan.startDate || todayISO());
    setDueDay(String(loan.dueDay || ''));
    setRemindDaysBefore(String(loan.remindDaysBefore ?? ''));
    setVisibility(loan.visibility || 'Household');
    setLoanMode(loan.loanMode || 'EMI');
    setManualEMI(loan.manualEMI ? String(loan.manualEMI) : '');
    setRenewalRate(loan.renewalRate !== undefined ? String(loan.renewalRate) : String(loan.rate));
    setRenewalIncrease(loan.renewalIncrease !== undefined ? String(loan.renewalIncrease) : '');
    setIncludeInBudget(loan.includeInBudget !== false);
    setBudgetScope(inferLoanBudgetScope(loan));
    setBudgetTouched(true);
    setShowForm(true);
  };

  const executeSaveLoan = async (payload: Loan) => {
    setLoanErr('');
    setSaving(true);
    try {
      if (userRole !== 'owner' && onQueueApproval) {
        await onQueueApproval(editingId ? 'update_loan' : 'add_loan', payload.id, payload);
        resetForm();
        return;
      }

      if (editingId && onUpdateLoan) {
        await onUpdateLoan(payload);
      } else {
        await onSaveLoan(payload);
      }
      resetForm();
    } catch (err) {
      setLoanErr(err instanceof Error ? err.message : 'Failed to save loan to Google Sheets.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = Number(principal);
    const r = Number(rate);
    const n = Number(tenureMonths);
    const dDay = dueDay.trim() ? Number(dueDay) : 1;
    if (!name.trim() || !Number.isFinite(p) || p <= 0) {
      setLoanErr('Enter a valid loan name and positive principal amount.');
      return;
    }
    if (!Number.isFinite(r) || r < 0 || !Number.isFinite(n) || n < 1) {
      setLoanErr('Enter a valid annual interest rate and tenure in months.');
      return;
    }

    const existing = editingId ? loans.find((l) => l.id === editingId) : undefined;
    const payload: Loan = {
      id: existing ? existing.id : uid(),
      name: name.trim(),
      lender: lender.trim(),
      principal: p,
      rate: r,
      tenureMonths: Math.max(1, n),
      startDate: startDate || todayISO(),
      dueDay: Math.min(28, Math.max(1, Number.isFinite(dDay) ? dDay : 1)),
      remindDaysBefore: Math.max(0, Number(remindDaysBefore) || 0),
      visibility: userRole === 'owner' ? visibility : 'Household',
      manualEMI: manualEMI.trim() && Number(manualEMI) > 0 ? Number(manualEMI) : undefined,
      loanMode,
      renewalRate: loanMode === 'Renewable - interest only' ? (renewalRate.trim() ? Number(renewalRate) : r) : undefined,
      renewalIncrease: loanMode === 'Renewable - interest only' ? Number(renewalIncrease) || 0 : undefined,
      loanStatus: existing?.loanStatus || 'Active',
      foreclosureDate: existing?.foreclosureDate,
      foreclosureAmount: existing?.foreclosureAmount,
      loanOrder: existing?.loanOrder ?? loans.length + 1,
      includeInBudget,
      budgetScope,
      _extra: existing?._extra,
      status: 'active',
      version: (existing?.version || 0) + 1,
      updatedAt: new Date().toISOString(),
    };

    if (loanDupMatches.length > 0) {
      setPendingDuplicateLoan({ payload, matches: loanDupMatches });
      return;
    }

    await executeSaveLoan(payload);
  };

  const moveLoan = async (loanId: string, delta: number) => {
    if (!onReorderLoans) return;
    const idx = orderedLoans.findIndex((l) => l.id === loanId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= orderedLoans.length) return;
    const copy = [...orderedLoans];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setLoanErr('');
    try {
      await onReorderLoans(copy.map((l, i) => ({ ...l, loanOrder: i + 1 })));
    } catch (err) {
      setLoanErr(err instanceof Error ? err.message : 'Failed to reorder loans in Google Sheets.');
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Debt & Amortization Tracking</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Loans</h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (showForm) resetForm();
              else setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
          >
            <Plus className="w-3.5 h-3.5" />
            {showForm ? 'Close Form' : userRole === 'owner' ? 'Add Loan' : 'Request Loan Entry'}
          </button>
        </div>
      </header>
      {loanErr && (
        <div className="px-3.5 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B]">
          {loanErr}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricTile
          label="Total Remaining"
          value={formatINR(totalOut)}
          meta={`Payable ${formatINRShort(totalPayableAll)} · Paid ${formatINRShort(totalPaidAll)}`}
        />
        <MetricTile
          label="Monthly Payment Commitment"
          value={formatINR(totalEmi)}
          meta={`Total Interest ${formatINRShort(totalInterestAll)}`}
        />
        <MetricTile
          label="Active Loans"
          value={String(schedules.filter((x) => x.sched.balance > 0).length)}
          meta={`${visibleLoans.length} accounts shown`}
        />
      </div>

      {showForm && (
        <Panel>
          <SectionHeading
            title={editingId ? 'Edit Loan Account' : userRole === 'owner' ? 'New Loan Account' : 'Request Loan Addition (Owner Approval)'}
          />
          <form onSubmit={handleSubmitLoan} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Loan Name
              </span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Loan name (e.g. Tractor Loan)"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Lender / Bank
              </span>
              <input
                type="text"
                value={lender}
                onChange={(e) => setLender(e.target.value)}
                placeholder="Lender (e.g. SBI)"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Principal Amount (INR)
              </span>
              <input
                type="number"
                required
                min="1"
                value={principal}
                onChange={(e) => setPrincipal(e.target.value)}
                placeholder="Principal (INR)"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Annual Interest Rate (%)
              </span>
              <input
                type="number"
                required
                min="0"
                step="0.01"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                placeholder="Annual Rate %"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Tenure (Months)
              </span>
              <input
                type="number"
                required
                min="1"
                value={tenureMonths}
                onChange={(e) => setTenureMonths(e.target.value)}
                placeholder="Tenure (months)"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Repayment Mode
              </span>
              <select
                value={loanMode}
                onChange={(e) => {
                  const nextMode = e.target.value as Loan['loanMode'];
                  setLoanMode(nextMode);
                  if (!editingId && !budgetTouched) {
                    setIncludeInBudget(nextMode === 'EMI');
                  }
                }}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm"
              >
                <option value="EMI">Monthly EMI</option>
                <option value="Renewable - interest only">Renewable - interest only</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Loan Start Date
              </span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                EMI Due Day (1–31)
              </span>
              <input
                type="number"
                min="1"
                max="31"
                value={dueDay}
                onChange={(e) => setDueDay(e.target.value)}
                placeholder="Due day of month (1-31)"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Manual EMI Override (Optional)
              </span>
              <input
                type="number"
                min="0"
                value={manualEMI}
                onChange={(e) => setManualEMI(e.target.value)}
                placeholder="Manual EMI Override (optional)"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
              />
            </label>
            {loanMode === 'Renewable - interest only' && (
              <>
                <label className="block">
                  <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                    Renewal Rate (%)
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    value={renewalRate}
                    onChange={(e) => setRenewalRate(e.target.value)}
                    placeholder="Renewal Rate %"
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
                  />
                </label>
                <label className="block">
                  <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                    Renewal Fee / Increase (INR)
                  </span>
                  <input
                    type="number"
                    step="1"
                    value={renewalIncrease}
                    onChange={(e) => setRenewalIncrease(e.target.value)}
                    placeholder="Renewal Fee / Increase (INR)"
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
                  />
                </label>
              </>
            )}
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Remind Days Before Due
              </span>
              <input
                type="number"
                min="0"
                max="30"
                value={remindDaysBefore}
                onChange={(e) => setRemindDaysBefore(e.target.value)}
                placeholder="Remind days before due"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
              />
            </label>
            {userRole === 'owner' && (
              <label className="block">
                <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Visibility
                </span>
                <select
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as RecordVisibility)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm"
                >
                  <option value="Household">Household (Shared)</option>
                  <option value="Only me">Only me (Private)</option>
                </select>
              </label>
            )}
            <div className="sm:col-span-3 rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeInBudget}
                  onChange={(e) => {
                    setBudgetTouched(true);
                    setIncludeInBudget(e.target.checked);
                  }}
                  className="rounded border-[#C8BFAF] text-[#2F6647] focus:ring-[#2F6647]"
                />
                <span>Include monthly EMI in Monthly Budget</span>
              </label>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                  Budget Scope:
                </span>
                <select
                  value={budgetScope}
                  disabled={!includeInBudget}
                  onChange={(e) => setBudgetScope(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs disabled:opacity-50"
                >
                  <option value="home">Home ({loanOwnerLabel})</option>
                  {budgetMemberEntries.map((m) => (
                    <option key={`loan-scope:${m.name}`} value={`member:${m.name}`}>
                      Member · {m.name}
                    </option>
                  ))}
                  <option value="family">Family (Shared)</option>
                </select>
              </div>
              <p className="w-full text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                {includeInBudget
                  ? 'Automatically updates the Loan EMI budget cap for the selected scope when saved.'
                  : 'Excluded from Monthly Budget and Due Commitments totals (useful for small or pass-through loans).'}
              </p>
            </div>
            <DuplicateWarningBanner
              matches={loanDupMatches}
              title="Possible Duplicate Loan Account"
              subtitle="A loan with this name or lender & principal already exists:"
              className="sm:col-span-3"
            />
            <div className="sm:col-span-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={resetForm}
                className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
              >
                {editingId ? 'Save Loan Updates' : userRole === 'owner' ? 'Save Loan Account' : 'Submit Request'}
              </button>
            </div>
          </form>
        </Panel>
      )}

      {foreclosingLoan && (
        <Panel>
          <SectionHeading
            title={`Foreclose "${foreclosingLoan.name}"`}
            subtitle={userRole === 'owner' ? 'Marks loan as Foreclosed and optionally logs payoff transaction.' : 'Submits a foreclosure request to the Owner.'}
          />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const amt = Number(forecloseAmount) || 0;
              setLoanErr('');
              setSaving(true);
              try {
                if (userRole !== 'owner' && onQueueApproval) {
                  await onQueueApproval('foreclose_loan', foreclosingLoan.id, {
                    loanId: foreclosingLoan.id,
                    loanName: foreclosingLoan.name,
                    foreclosureAmount: amt,
                    foreclosureDate: forecloseDate,
                  });
                } else if (onForecloseLoan) {
                  await onForecloseLoan(foreclosingLoan, amt, forecloseDate);
                }
                setForeclosingLoan(null);
              } catch (err) {
                setLoanErr(err instanceof Error ? err.message : 'Failed to foreclose loan in Google Sheets.');
              } finally {
                setSaving(false);
              }
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <label className="text-xs">
              <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Settlement Amount (INR)</span>
              <input
                type="number"
                required
                min="0"
                value={forecloseAmount}
                onChange={(e) => setForecloseAmount(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num"
              />
            </label>
            <label className="text-xs">
              <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Foreclosure Date</span>
              <input
                type="date"
                required
                value={forecloseDate}
                onChange={(e) => setForecloseDate(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num"
              />
            </label>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#B83B3B] text-white text-xs font-semibold">
              Confirm Foreclosure
            </button>
            <button type="button" onClick={() => setForeclosingLoan(null)} className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold">
              Cancel
            </button>
          </form>
        </Panel>
      )}

      <div className="space-y-4">
          {schedules.length === 0 ? (
            <Panel>
              <EmptyState
                title="No loans recorded"
                description="Add a loan to track EMIs and outstanding principal directly in your Google Sheet."
              />
            </Panel>
          ) : (
            schedules.map(({ loan, sched }, idx) => {
              const matchingTxs = loanMatchingTransactions(loan, transactions);
              const isRecording = recordingLoanId === loan.id;
              const isTallyOpen = expandedTallyLoanId === loan.id;
              const isTxOpen = expandedTxLoanIds.includes(loan.id) || editingTx?.loanId === loan.id;

              const tallyByPerson = new Map<string, { amount: number; count: number }>();
              const tallyBySource = new Map<string, { amount: number; count: number }>();
              const tallyByMethod = new Map<string, { amount: number; count: number }>();
              const tallyByMonth = new Map<string, { amount: number; count: number }>();

              for (const tx of matchingTxs) {
                const meta = parsePaymentMetaNote(tx, settings);
                const amt = Number(tx.amount) || 0;
                const prevP = tallyByPerson.get(meta.paidBy) || { amount: 0, count: 0 };
                tallyByPerson.set(meta.paidBy, { amount: prevP.amount + amt, count: prevP.count + 1 });

                const srcKey = meta.fromWhom && meta.fromWhom !== '—' ? meta.fromWhom : 'Primary / Unspecified';
                const prevS = tallyBySource.get(srcKey) || { amount: 0, count: 0 };
                tallyBySource.set(srcKey, { amount: prevS.amount + amt, count: prevS.count + 1 });

                const viaKey = meta.via || tx.paymentMethod || 'Cash';
                const prevM = tallyByMethod.get(viaKey) || { amount: 0, count: 0 };
                tallyByMethod.set(viaKey, { amount: prevM.amount + amt, count: prevM.count + 1 });

                const mk = monthKey(tx.loanInstallmentDate || tx.date);
                if (mk) {
                  const prevMo = tallyByMonth.get(mk) || { amount: 0, count: 0 };
                  tallyByMonth.set(mk, { amount: prevMo.amount + amt, count: prevMo.count + 1 });
                }
              }

              const sortedTxsDesc = [...matchingTxs].reverse();

              return (
              <Panel key={loan.id}>
                <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      {loan.name}
                      {loan.loanStatus === 'Foreclosed' && (
                        <span className="ml-2 text-xs font-mono-num text-[#2F6647] dark:text-[#57B67D]">[Foreclosed]</span>
                      )}
                      {loan.visibility === 'Only me' && (
                        <span className="ml-2 text-xs text-[#535E70] dark:text-[#A6B3C6]">[Only me]</span>
                      )}
                    </h3>
                    <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                      {loan.lender} · {loan.loanMode || 'EMI'} · {sched.annualRate.toFixed(2)}% p.a.
                      {loan.manualEMI ? ` · Manual EMI ${formatINR(loan.manualEMI)}` : ''}
                      {loan.renewalIncrease ? ` · Renewal +${formatINR(loan.renewalIncrease)}` : ''} ·{' '}
                      <span className={sched.balance <= 0 ? 'text-[#2F6647] dark:text-[#57B67D] font-semibold' : 'text-[#B87914] dark:text-[#E7A83B] font-semibold'}>
                        {sched.balance <= 0 ? 'Closed' : `Next due ${fmtDateHuman(localDateISO(sched.nextDue))}`}
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {sched.balance > 0 && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setLoanErr('');
                          setEditingTx(null);
                          setRecordingLoanId((curr) => (curr === loan.id ? '' : loan.id));
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#273347] disabled:opacity-60"
                      >
                        {isRecording ? 'Close Payment Form' : `Record Payment (${formatINRShort(sched.payment)})`}
                      </button>
                    )}
                    {sched.balance > 0 && loan.loanStatus !== 'Foreclosed' && (
                      <button
                        type="button"
                        onClick={() => {
                          setForeclosingLoan(loan);
                          setForecloseAmount(String(Math.round(sched.balance)));
                          setForecloseDate(todayISO());
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#B87914] dark:text-[#E7A83B] hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]"
                      >
                        Foreclose
                      </button>
                    )}
                    {userRole === 'owner' && onReorderLoans && (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveLoan(loan.id, -1)}
                          aria-label={`Move ${loan.name} up`}
                          className="p-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] disabled:opacity-40"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === schedules.length - 1}
                          onClick={() => moveLoan(loan.id, 1)}
                          aria-label={`Move ${loan.name} down`}
                          className="p-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] disabled:opacity-40"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => startEdit(loan)}
                      aria-label={`Edit ${loan.name}`}
                      className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(loan)}
                      aria-label={`Remove ${loan.name}`}
                      className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {isRecording && (
                  <div className="mb-4">
                    <LoanPaymentForm
                      loan={loan}
                      schedule={sched}
                      settings={settings}
                      userEmail={userEmail}
                      userRole={userRole}
                      existingTransactions={transactions}
                      onSubmit={async (details) => {
                        setLoanErr('');
                        await onRecordPayment(loan, details);
                        setRecordingLoanId('');
                        setExpandedTallyLoanId(loan.id);
                      }}
                      onCancel={() => setRecordingLoanId('')}
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs mb-3">
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Principal</span>
                    <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">{formatINR(loan.principal)}</span>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Monthly EMI ({loan.tenureMonths}m)</span>
                    <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">{formatINR(sched.payment)}</span>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Total Payable</span>
                    <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">{formatINR(sched.totalPayable)}</span>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Total Interest</span>
                    <span className="font-mono-num font-semibold text-[#B87914] dark:text-[#E7A83B] whitespace-nowrap">{formatINR(sched.totalInterest)}</span>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Total Paid</span>
                    <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">{formatINR(sched.totalPaid)}</span>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Principal Paid</span>
                    <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">{formatINR(sched.principalPaid)}</span>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Interest Paid</span>
                    <span className="font-mono-num font-semibold text-[#B87914] dark:text-[#E7A83B] whitespace-nowrap">{formatINR(sched.interestPaid)}</span>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Remaining</span>
                    <span className="font-mono-num font-semibold text-[#B83B3B] dark:text-[#EA7373] whitespace-nowrap">{formatINR(sched.balance)}</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                    <span>Repayment Progress ({sched.installmentsPaidCount} payment{sched.installmentsPaidCount === 1 ? '' : 's'} tallied)</span>
                    <span className="font-mono-num">{sched.progressPct.toFixed(1)}%</span>
                  </div>
                  <ProgressTrack pct={sched.progressPct} tone="green" />
                </div>

                <div className="mt-3 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleTxDropdown(loan.id)}
                      aria-expanded={isTxOpen}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] hover:text-[#2F6647] dark:hover:text-[#57B67D] cursor-pointer"
                    >
                      <span>Loan Transactions ({matchingTxs.length})</span>
                      {matchingTxs.length > 0 && (
                        <span className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">
                          · {formatINR(sched.totalPaid)}
                        </span>
                      )}
                      <span className="p-0.5 rounded bg-[#EFE9DC]/70 dark:bg-[#131C2B] text-[#535E70] dark:text-[#A6B3C6]">
                        {isTxOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                    {matchingTxs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpandedTallyLoanId((curr) => (curr === loan.id ? '' : loan.id))}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline cursor-pointer"
                      >
                        <span>{isTallyOpen ? 'Hide Tally Breakdown' : 'Tally Breakdown'}</span>
                        {isTallyOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    )}
                  </div>

                  {isTallyOpen && matchingTxs.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                      <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                        <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                          Tally by Person (By Whom)
                        </span>
                        {Array.from(tallyByPerson.entries()).map(([person, info]) => (
                          <div key={person} className="flex justify-between gap-2 py-0.5">
                            <span className="truncate">{person} ({info.count})</span>
                            <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">{formatINR(info.amount)}</span>
                          </div>
                        ))}
                      </div>

                      <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                        <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                          Tally by Source (From Whom)
                        </span>
                        {Array.from(tallyBySource.entries()).map(([source, info]) => (
                          <div key={source} className="flex justify-between gap-2 py-0.5">
                            <span className="truncate">{source} ({info.count})</span>
                            <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                          </div>
                        ))}
                      </div>

                      <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                        <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                          Tally by Mode (By Which)
                        </span>
                        {Array.from(tallyByMethod.entries()).map(([method, info]) => (
                          <div key={method} className="flex justify-between gap-2 py-0.5">
                            <span className="truncate">{method} ({info.count})</span>
                            <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                          </div>
                        ))}
                      </div>

                      <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                        <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                          Tally by Month / Year
                        </span>
                        {Array.from(tallyByMonth.entries())
                          .sort((a, b) => b[0].localeCompare(a[0]))
                          .map(([mk, info]) => (
                            <div key={mk} className="flex justify-between gap-2 py-0.5">
                              <span>{monthLabel(mk)} ({info.count})</span>
                              <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  {isTxOpen && (
                    <div className="space-y-3">
                      {editingTx?.loanId === loan.id && (
                        <LoanPaymentForm
                          key={editingTx.tx.id}
                          loan={loan}
                          schedule={sched}
                          settings={settings}
                          userEmail={userEmail}
                          userRole={userRole}
                          compact
                          initialTransaction={editingTx.tx}
                          existingTransactions={transactions}
                          onSubmit={async (details) => {
                            setLoanErr('');
                            if (onUpdateLoanTransaction) {
                              await onUpdateLoanTransaction(editingTx.tx, loan, details);
                            }
                            setEditingTx(null);
                          }}
                          onCancel={() => setEditingTx(null)}
                        />
                      )}

                      {matchingTxs.length === 0 ? (
                        <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                          No transactions recorded for this loan yet.
                        </p>
                      ) : (
                        <div className="overflow-x-auto rounded-lg border border-[#E4DDD0] dark:border-[#27354A]">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-[#FAF8F3] dark:bg-[#1A2538] text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                              <tr>
                                <th className="px-2.5 py-1.5 font-semibold">Date Paid</th>
                                <th className="px-2.5 py-1.5 font-semibold">Type</th>
                                <th className="px-2.5 py-1.5 font-semibold">By Whom</th>
                                <th className="px-2.5 py-1.5 font-semibold">From Whom</th>
                                <th className="px-2.5 py-1.5 font-semibold">By Which</th>
                                <th className="px-2.5 py-1.5 font-semibold">Notes</th>
                                <th className="px-2.5 py-1.5 font-semibold text-right">Amount</th>
                                <th className="px-2.5 py-1.5 font-semibold text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                              {sortedTxsDesc.map((tx) => {
                                const meta = parsePaymentMetaNote(tx, settings);
                                const isRowEditing = editingTx?.tx.id === tx.id;
                                return (
                                  <tr
                                    key={tx.id}
                                    className={
                                      isRowEditing
                                        ? 'bg-[#E9F3ED]/60 dark:bg-[#142A21]/60'
                                        : undefined
                                    }
                                  >
                                    <td className="px-2.5 py-1.5 font-mono-num whitespace-nowrap text-[#192231] dark:text-[#EEF2F7]">
                                      {fmtDateHuman(tx.loanInstallmentDate || tx.date)}
                                    </td>
                                    <td className="px-2.5 py-1.5 text-[#192231] dark:text-[#EEF2F7]">{tx.category}</td>
                                    <td className="px-2.5 py-1.5 text-[#192231] dark:text-[#EEF2F7]">{meta.paidBy}</td>
                                    <td className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6]">{meta.fromWhom}</td>
                                    <td className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6]">{meta.via}</td>
                                    <td className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6] max-w-[180px] truncate" title={meta.cleanNotes || ''}>
                                      {meta.cleanNotes || '—'}
                                    </td>
                                    <td className="px-2.5 py-1.5 font-mono-num font-semibold text-right text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                                      {formatINR(tx.amount)}
                                    </td>
                                    <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center justify-end gap-1">
                                        {onUpdateLoanTransaction && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setLoanErr('');
                                              setRecordingLoanId('');
                                              setEditingTx((curr) =>
                                                curr?.tx.id === tx.id ? null : { loanId: loan.id, tx }
                                              );
                                            }}
                                            aria-label={`Edit ${tx.category} payment on ${fmtDateHuman(tx.loanInstallmentDate || tx.date)}`}
                                            title="Edit transaction"
                                            className={`p-1 rounded-md transition-colors ${
                                              isRowEditing
                                                ? 'bg-[#2F6647] text-white'
                                                : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]'
                                            }`}
                                          >
                                            <Edit3 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                        {onDeleteLoanTransaction && (
                                          <button
                                            type="button"
                                            onClick={() => setDeleteTxTarget({ loan, tx })}
                                            aria-label={`Delete ${tx.category} payment on ${fmtDateHuman(tx.loanInstallmentDate || tx.date)}`}
                                            title="Delete transaction"
                                            className="p-1 rounded-md text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B] transition-colors"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </Panel>
              );
            })
          )}
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={userRole === 'owner' ? 'Remove Loan Account?' : 'Request Owner Approval to Remove Loan?'}
        message={
          deleteTarget
            ? userRole === 'owner'
              ? `Please confirm: archive "${deleteTarget.name}" from active loans? Existing payment transactions remain in your history.`
              : `Family accounts require Owner approval before deleting anything. Send a delete request for loan "${deleteTarget.name}" to the Owner?`
            : ''
        }
        confirmLabel={userRole === 'owner' ? 'Remove Loan' : 'Send Delete Request'}
        destructive
        onConfirm={async () => {
          if (deleteTarget) {
            setLoanErr('');
            try {
              if (userRole !== 'owner' && onQueueApproval) {
                await onQueueApproval('delete_loan', deleteTarget.id, {
                  loanId: deleteTarget.id,
                  name: deleteTarget.name,
                });
              } else {
                await onDeleteLoan(deleteTarget);
              }
            } catch (err) {
              setLoanErr(err instanceof Error ? err.message : 'Failed to remove loan in Google Sheets.');
            }
          }
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmModal
        open={Boolean(deleteTxTarget)}
        title={userRole === 'owner' ? 'Delete Loan Transaction?' : 'Request Approval to Delete Loan Transaction?'}
        message={
          deleteTxTarget
            ? userRole === 'owner'
              ? `Archive the ${deleteTxTarget.tx.category} payment of ${formatINR(deleteTxTarget.tx.amount)} (${fmtDateHuman(deleteTxTarget.tx.loanInstallmentDate || deleteTxTarget.tx.date)}) for "${deleteTxTarget.loan.name}"? Loan balances will recalculate immediately.`
              : `Family accounts require approval before deleting transactions. Send a delete request for ${deleteTxTarget.tx.category} (${formatINR(deleteTxTarget.tx.amount)}) on "${deleteTxTarget.loan.name}"?`
            : ''
        }
        confirmLabel={userRole === 'owner' ? 'Delete Transaction' : 'Send Delete Request'}
        destructive
        onConfirm={async () => {
          if (deleteTxTarget && onDeleteLoanTransaction) {
            setLoanErr('');
            try {
              if (editingTx?.tx.id === deleteTxTarget.tx.id) {
                setEditingTx(null);
              }
              await onDeleteLoanTransaction(deleteTxTarget.tx);
            } catch (err) {
              setLoanErr(err instanceof Error ? err.message : 'Failed to delete loan transaction.');
            }
          }
          setDeleteTxTarget(null);
        }}
        onCancel={() => setDeleteTxTarget(null)}
      />

      <ConfirmModal
        open={Boolean(pendingDuplicateLoan)}
        tone="warn"
        title="Possible Duplicate Loan Account"
        message={
          pendingDuplicateLoan
            ? `This loan matches an existing record:\n• ${pendingDuplicateLoan.matches.slice(0, 3).join('\n• ')}\n\nSave this duplicate loan account anyway?`
            : ''
        }
        confirmLabel="Save Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicateLoan(null)}
        onConfirm={async () => {
          if (!pendingDuplicateLoan) return;
          const payload = pendingDuplicateLoan.payload;
          setPendingDuplicateLoan(null);
          await executeSaveLoan(payload);
        }}
      />
    </div>
  );
}

// === 3. CREDIT CARDS VIEW ===
export function CardsView({
  settings,
  transactions,
  onSaveCards,
  onInspectCardTransactions,
}: {
  settings: LedgerSettings;
  transactions: Transaction[];
  onSaveCards: (cards: CardConfig[]) => Promise<void> | void;
  onInspectCardTransactions: (cardName: string) => void;
}) {
  const [name, setName] = useState('');
  const [limit, setLimit] = useState('');
  const [cardErr, setCardErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingDuplicateCard, setPendingDuplicateCard] = useState<{
    card: CardConfig;
    matches: string[];
  } | null>(null);
  const { start, end } = fyRange(settings.fyStartYear);
  const thisMonth = monthKey(todayISO());
  const calcExpenses = transactions.filter((t) => isCalcTransaction(t) && t.type === 'Expense');
  const monthTx = calcExpenses.filter((t) => monthKey(t.date) === thisMonth);
  const fyTx = calcExpenses.filter((t) => t.date >= start && t.date <= end);

  const cardDupMatches = useMemo(
    () => findDuplicateCards(name, settings.cards).map((m) => m.summary),
    [name, settings.cards]
  );

  const executeAddCard = async (card: CardConfig) => {
    setCardErr('');
    setSaving(true);
    try {
      await onSaveCards([...settings.cards, card]);
      setName('');
      setLimit('');
    } catch (err) {
      setCardErr(err instanceof Error ? err.message : 'Failed to save card to Google Sheets.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault();
    const numLimit = Number(limit);
    if (!name.trim() || !Number.isFinite(numLimit) || numLimit <= 0) return;
    const card: CardConfig = {
      id: uid(),
      name: name.trim(),
      creditLimit: numLimit,
      billingDay: 1,
      dueDay: 18,
    };
    if (cardDupMatches.length > 0) {
      setPendingDuplicateCard({ card, matches: cardDupMatches });
      return;
    }
    await executeAddCard(card);
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
          Current Month Limit Utilization &amp; FY {settings.fyStartYear}–{String(settings.fyStartYear + 1).slice(-2)} Spend
        </p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Credit Cards</h1>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {settings.cards.map((card) => {
          const monthSpend = monthTx
            .filter((t) => t.paymentMethod === card.name)
            .reduce((s, t) => s + (Number(t.amount) || 0), 0);
          const fySpend = fyTx
            .filter((t) => t.paymentMethod === card.name)
            .reduce((s, t) => s + (Number(t.amount) || 0), 0);
          const pct = card.creditLimit > 0 ? (monthSpend / card.creditLimit) * 100 : 0;
          const high = pct > 80;
          return (
            <Panel key={card.id} className="flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">{card.name}</h3>
                  <span className={`font-mono-num text-xs font-semibold ${high ? 'text-[#B83B3B] dark:text-[#EA7373]' : 'text-[#2F6647] dark:text-[#57B67D]'}`}>
                    {pct.toFixed(1)}%
                  </span>
                </div>
                <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-1">
                  This Month {formatINR(monthSpend)} of {formatINR(card.creditLimit)}
                  {high ? ' · Exceeds 80% threshold' : ''}
                </p>
                <p className="text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                  FY Total Spend: {formatINR(fySpend)}
                </p>
              </div>
              <div className="space-y-3">
                <ProgressTrack pct={pct} tone={high ? 'red' : pct > 50 ? 'amber' : 'green'} />
                <button
                  type="button"
                  onClick={() => onInspectCardTransactions(card.name)}
                  className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
                >
                  View card transactions
                </button>
              </div>
            </Panel>
          );
        })}
      </div>

      <Panel className="max-w-xl">
        <SectionHeading title="Add Credit Card" />
        <form onSubmit={handleAddCard} className="flex flex-wrap gap-3">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Card name (e.g. SBI SimplyClick Credit Card)"
            className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm"
          />
          <input
            type="number"
            required
            min="1000"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            placeholder="Credit limit"
            className="w-36 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
          />
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
          >
            Add Card
          </button>
        </form>
        {cardErr && <p className="mt-2.5 text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">{cardErr}</p>}
        <DuplicateWarningBanner
          matches={cardDupMatches}
          title="Possible Duplicate Credit Card"
          subtitle="A card with this name already exists:"
          className="mt-3"
        />
      </Panel>

      <ConfirmModal
        open={Boolean(pendingDuplicateCard)}
        tone="warn"
        title="Possible Duplicate Credit Card"
        message={
          pendingDuplicateCard
            ? `A credit card matching "${pendingDuplicateCard.card.name}" already exists:\n• ${pendingDuplicateCard.matches.join('\n• ')}\n\nAdd this duplicate credit card anyway?`
            : ''
        }
        confirmLabel="Add Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicateCard(null)}
        onConfirm={async () => {
          if (!pendingDuplicateCard) return;
          const card = pendingDuplicateCard.card;
          setPendingDuplicateCard(null);
          await executeAddCard(card);
        }}
      />
    </div>
  );
}

// === 4. REMINDERS VIEW ===
export function RemindersView({
  reminders,
  userRole = 'owner',
  onSaveReminder,
  onToggleReminder,
  onDeleteReminder,
  onQueueApproval,
}: {
  reminders: Reminder[];
  userRole?: UserRole;
  onSaveReminder: (reminder: Reminder) => Promise<void> | void;
  onToggleReminder: (id: string) => Promise<void> | void;
  onDeleteReminder: (id: string) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<ReminderType>('Recharge');
  const [dueDate, setDueDate] = useState(todayISO());
  const [frequency, setFrequency] = useState<ReminderFrequency>('Monthly');
  const [priority, setPriority] = useState<ReminderPriority>('Medium');
  const [remindDaysBefore, setRemindDaysBefore] = useState('');
  const [notes, setNotes] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Reminder | null>(null);
  const [remErr, setRemErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingDuplicateRem, setPendingDuplicateRem] = useState<{
    reminder: Reminder;
    matches: string[];
  } | null>(null);

  const remDupMatches = useMemo(
    () => findDuplicateReminders({ title, type, dueDate }, reminders).map((m) => m.summary),
    [title, type, dueDate, reminders]
  );

  const sorted = [...reminders].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    return reminderDaysUntil(a) - reminderDaysUntil(b);
  });

  const executeAddReminder = async (reminder: Reminder) => {
    setRemErr('');
    setSaving(true);
    try {
      await onSaveReminder(reminder);
      setTitle('');
      setNotes('');
      setRemindDaysBefore('');
    } catch (err) {
      setRemErr(err instanceof Error ? err.message : 'Failed to save reminder to Google Sheets.');
    } finally {
      setSaving(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const reminder: Reminder = {
      id: uid(),
      title: title.trim(),
      type,
      dueDate,
      frequency,
      priority,
      remindDaysBefore: Math.max(0, Number(remindDaysBefore) || 0),
      notes: notes.trim(),
      completed: false,
      status: 'active',
      version: 1,
      updatedAt: new Date().toISOString(),
    };
    if (remDupMatches.length > 0) {
      setPendingDuplicateRem({ reminder, matches: remDupMatches });
      return;
    }
    await executeAddReminder(reminder);
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Bills, Renewals & Household Milestones</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Reminders</h1>
      </header>
      {remErr && (
        <div className="px-3.5 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">
          {remErr}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2">
          <SectionHeading title="Upcoming & Recurring" subtitle="Sorted by urgency and completion state" />
          {sorted.length === 0 ? (
            <EmptyState title="No reminders yet" description="Add a household bill, recharge, birthday, or renewal reminder." />
          ) : (
            <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
              {sorted.map((r) => {
                const days = reminderDaysUntil(r);
                const nextDate = reminderDateFor(r);
                const leadWindow = Math.max(0, Number(r.remindDaysBefore) || 0);
                const inAlertWindow = !r.completed && days <= leadWindow;
                const urgencyText = r.completed
                  ? 'Completed'
                  : days < 0
                    ? `Overdue by ${Math.abs(days)}d`
                    : days === 0
                      ? 'Due today'
                      : inAlertWindow
                        ? `Completing soon · In ${days}d`
                        : `In ${days}d`;
                const urgencyColor = r.completed
                  ? 'text-[#535E70] dark:text-[#A6B3C6]'
                  : days <= 0
                    ? 'text-[#B83B3B] dark:text-[#EA7373] font-semibold'
                    : inAlertWindow || days <= 3
                      ? 'text-[#B87914] dark:text-[#E7A83B] font-semibold'
                      : 'text-[#2F6647] dark:text-[#57B67D]';

                return (
                  <div key={r.id} className="py-3.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={async () => {
                          setRemErr('');
                          try {
                            await onToggleReminder(r.id);
                          } catch (err) {
                            setRemErr(err instanceof Error ? err.message : 'Failed to update reminder in Google Sheets.');
                          }
                        }}
                        aria-label={`Toggle ${r.title}`}
                        className={`mt-0.5 w-5 h-5 rounded border flex items-center justify-center transition-colors ${
                          r.completed
                            ? 'bg-[#2F6647] border-[#2F6647] text-white'
                            : 'border-[#C8BFAF] bg-white dark:bg-[#1A2538] hover:border-[#2F6647]'
                        }`}
                      >
                        {r.completed && <Check className="w-3.5 h-3.5" />}
                      </button>
                      <div>
                        <div className={`text-sm font-semibold ${r.completed ? 'line-through text-[#535E70] dark:text-[#A6B3C6]' : 'text-[#192231] dark:text-[#EEF2F7]'}`}>
                          {r.title}
                        </div>
                        <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                          {r.type} · {r.frequency} · {r.priority} priority ·{' '}
                          <span className={urgencyColor}>{urgencyText}</span> ({fmtDateHuman(Number.isNaN(nextDate.getTime()) ? r.dueDate : localDateISO(nextDate))})
                        </div>
                        {r.notes && <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-1">{r.notes}</div>}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(r)}
                      aria-label={`Delete ${r.title}`}
                      className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel className="h-fit">
          <SectionHeading title="Add Reminder" action={<Bell className="w-4 h-4 text-[#B87914] dark:text-[#E7A83B]" />} />
          <form onSubmit={handleAdd} className="space-y-3">
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title (e.g. Health insurance renewal)"
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={type}
                onChange={(e) => setType(e.target.value as ReminderType)}
                className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
              >
                {REMINDER_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as ReminderFrequency)}
                className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
              >
                {REMINDER_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="col-span-2 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs"
              />
              <input
                type="number"
                min="0"
                max="30"
                value={remindDaysBefore}
                onChange={(e) => setRemindDaysBefore(e.target.value)}
                placeholder="Days pre"
                className="px-2 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs"
              />
            </div>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as ReminderPriority)}
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
            >
              {REMINDER_PRIORITIES.map((p) => (
                <option key={p} value={p}>{p} Priority</option>
              ))}
            </select>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes"
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
            />
            <DuplicateWarningBanner
              matches={remDupMatches}
              title="Possible Duplicate Reminder"
              subtitle="A reminder with a matching title and due date/type already exists:"
            />
            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
            >
              Save Reminder
            </button>
          </form>
        </Panel>
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={userRole === 'owner' ? 'Delete Reminder?' : 'Request Owner Approval to Delete Reminder?'}
        message={
          deleteTarget
            ? userRole === 'owner'
              ? `Please confirm: remove reminder "${deleteTarget.title}" (${deleteTarget.type})?`
              : `Family accounts require Owner approval before deleting anything. Send delete request for reminder "${deleteTarget.title}" to the Owner?`
            : ''
        }
        confirmLabel={userRole === 'owner' ? 'Delete Reminder' : 'Send Delete Request'}
        destructive
        onConfirm={async () => {
          if (deleteTarget) {
            setRemErr('');
            try {
              if (userRole !== 'owner' && onQueueApproval) {
                await onQueueApproval('delete_reminder', deleteTarget.id, {
                  reminderId: deleteTarget.id,
                  name: deleteTarget.title,
                });
              } else {
                await onDeleteReminder(deleteTarget.id);
              }
            } catch (err) {
              setRemErr(err instanceof Error ? err.message : 'Failed to delete reminder in Google Sheets.');
            }
          }
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmModal
        open={Boolean(pendingDuplicateRem)}
        tone="warn"
        title="Possible Duplicate Reminder"
        message={
          pendingDuplicateRem
            ? `This reminder matches an existing entry:\n• ${pendingDuplicateRem.matches.slice(0, 3).join('\n• ')}\n\nSave this duplicate reminder anyway?`
            : ''
        }
        confirmLabel="Save Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicateRem(null)}
        onConfirm={async () => {
          if (!pendingDuplicateRem) return;
          const rem = pendingDuplicateRem.reminder;
          setPendingDuplicateRem(null);
          await executeAddReminder(rem);
        }}
      />
    </div>
  );
}

// === 5. INSURANCE & TRANSPORT VIEWS (Full Edit, Vehicle Specs, Interactive Travel Calendar, Expense Auto-Log) ===
export function InsuranceTransportView({
  mode,
  userRole = 'owner',
  policies,
  bookings,
  onSavePolicies,
  onSaveBookings,
  onQueueApproval,
  onLogTransportExpense,
}: {
  mode: 'insurance' | 'transport';
  userRole?: UserRole;
  policies: InsurancePolicy[];
  bookings: TransportBooking[];
  onSavePolicies: (next: InsurancePolicy[]) => Promise<void> | void;
  onSaveBookings: (next: TransportBooking[]) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
  onLogTransportExpense?: (booking: TransportBooking) => Promise<void> | void;
}) {
  const [editingPolicyId, setEditingPolicyId] = useState('');
  const [insType, setInsType] = useState<InsurancePolicy['type']>('Person');
  const [ownerName, setOwnerName] = useState('');
  const [provider, setProvider] = useState('');
  const [policyNumber, setPolicyNumber] = useState('');
  const [premium, setPremium] = useState('');
  const [coverage, setCoverage] = useState('');
  const [paidDate, setPaidDate] = useState('');
  const [startDate, setStartDate] = useState(todayISO());
  const [expiryDate, setExpiryDate] = useState(todayISO());
  const [remindDaysBefore, setRemindDaysBefore] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [insNotes, setInsNotes] = useState('');
  const [insTrErr, setInsTrErr] = useState('');
  const [saving, setSaving] = useState(false);

  // Transport state & monthly calendar
  const [editingBookingId, setEditingBookingId] = useState('');
  const [trMode, setTrMode] = useState('Train');
  const [trRoute, setTrRoute] = useState('');
  const [trDate, setTrDate] = useState(todayISO());
  const [trFare, setTrFare] = useState('');
  const [trNotes, setTrNotes] = useState('');
  const [alsoLogExpense, setAlsoLogExpense] = useState(true);
  const [calMonth, setCalMonth] = useState(todayISO().slice(0, 7)); // YYYY-MM
  const [selectedCalDate, setSelectedCalDate] = useState<string>('');
  const [deletePolicyTarget, setDeletePolicyTarget] = useState<InsurancePolicy | null>(null);
  const [deleteBookingTarget, setDeleteBookingTarget] = useState<TransportBooking | null>(null);
  const [pendingDuplicatePolicy, setPendingDuplicatePolicy] = useState<{
    entry: InsurancePolicy;
    matches: string[];
  } | null>(null);
  const [pendingDuplicateBooking, setPendingDuplicateBooking] = useState<{
    entry: TransportBooking;
    matches: string[];
  } | null>(null);

  const policyDupMatches = useMemo(
    () =>
      findDuplicatePolicies(
        {
          policyNumber,
          provider,
          type: insType,
          ownerName,
          expiryDate,
        },
        policies,
        editingPolicyId || undefined
      ).map((m) => m.summary),
    [policyNumber, provider, insType, ownerName, expiryDate, policies, editingPolicyId]
  );

  const bookingDupMatches = useMemo(
    () =>
      findDuplicateTransport(
        {
          mode: trMode,
          route: trRoute,
          travelDate: trDate,
          fare: Number(trFare) || 0,
        },
        bookings,
        editingBookingId || undefined
      ).map((m) => m.summary),
    [trMode, trRoute, trDate, trFare, bookings, editingBookingId]
  );

  const resetPolicyForm = () => {
    setEditingPolicyId('');
    setInsType('Person');
    setOwnerName('');
    setProvider('');
    setPolicyNumber('');
    setPremium('');
    setCoverage('');
    setPaidDate('');
    setStartDate(todayISO());
    setExpiryDate(todayISO());
    setRemindDaysBefore('');
    setVehicleNumber('');
    setVehicleModel('');
    setInsNotes('');
  };

  const resetBookingForm = () => {
    setEditingBookingId('');
    setTrMode('Train');
    setTrRoute('');
    setTrDate(selectedCalDate || todayISO());
    setTrFare('');
    setTrNotes('');
  };

  const executeSavePolicy = async (entry: InsurancePolicy) => {
    setInsTrErr('');
    setSaving(true);
    try {
      if (editingPolicyId) {
        await onSavePolicies(policies.map((p) => (p.id === editingPolicyId ? entry : p)));
      } else {
        await onSavePolicies([...policies, entry]);
      }
      resetPolicyForm();
    } catch (err) {
      setInsTrErr(err instanceof Error ? err.message : 'Failed to save insurance policy to Google Sheets.');
    } finally {
      setSaving(false);
    }
  };

  const executeSaveBooking = async (entry: TransportBooking) => {
    setInsTrErr('');
    setSaving(true);
    try {
      if (editingBookingId) {
        await onSaveBookings(bookings.map((b) => (b.id === editingBookingId ? entry : b)));
      } else {
        await onSaveBookings([...bookings, entry]);
        if (alsoLogExpense && onLogTransportExpense && entry.fare > 0) {
          await onLogTransportExpense(entry);
        }
      }
      resetBookingForm();
    } catch (err) {
      setInsTrErr(err instanceof Error ? err.message : 'Failed to save booking to Google Sheets.');
    } finally {
      setSaving(false);
    }
  };

  const isVehiclePolicy = insType === 'Car' || insType === 'Bike' || insType === 'Vehicle';

  if (mode === 'insurance') {
    return (
      <div className="space-y-6">
        <header>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Policy Vault (Person, Car, Bike & Household)</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Insurance Policies</h1>
        </header>
        {insTrErr && (
          <div className="px-3.5 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B]">
            {insTrErr}
          </div>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Panel className="lg:col-span-2">
            <SectionHeading title={`Active Policies (${policies.length})`} />
            {policies.length === 0 ? (
              <EmptyState title="No insurance policies recorded" description="Add health, person, car, or bike policies to track coverage and renewal reminders." />
            ) : (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                {policies.map((p) => (
                  <div key={p.id} className="py-3.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {p.type} Insurance · {p.provider}
                      </div>
                      <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                        {p.ownerName} · Policy {p.policyNumber || '—'} · Expires {fmtDateHuman(p.expiryDate)}
                        {p.paidDate ? ` · Paid ${fmtDateHuman(p.paidDate)}` : ''}
                        {p.coverage ? ` · Cover ${p.coverage}` : ''}
                      </div>
                      {(p.vehicleNumber || p.vehicleModel) && (
                        <div className="text-xs font-mono-num text-[#2F6647] dark:text-[#57B67D] mt-0.5">
                          {[p.vehicleModel, p.vehicleNumber].filter(Boolean).join(' · ')}
                        </div>
                      )}
                      {p.notes && <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-0.5">{p.notes}</div>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-num text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">{formatINR(p.premium)}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPolicyId(p.id);
                          setInsType(p.type);
                          setOwnerName(p.ownerName);
                          setProvider(p.provider);
                          setPolicyNumber(p.policyNumber);
                          setPremium(String(p.premium || ''));
                          setCoverage(p.coverage || '');
                          setPaidDate(p.paidDate || '');
                          setStartDate(p.startDate || todayISO());
                          setExpiryDate(p.expiryDate);
                          setRemindDaysBefore(String(p.remindDaysBefore ?? 15));
                          setVehicleNumber(p.vehicleNumber || '');
                          setVehicleModel(p.vehicleModel || '');
                          setInsNotes(p.notes || '');
                        }}
                        className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                        aria-label="Edit policy"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletePolicyTarget(p)}
                        className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                        aria-label="Delete policy"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel className="h-fit">
            <SectionHeading title={editingPolicyId ? 'Edit Policy' : 'Add Policy'} />
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!provider.trim()) return;
                const entry: InsurancePolicy = {
                  id: editingPolicyId || uid(),
                  type: insType,
                  ownerName: ownerName.trim(),
                  provider: provider.trim(),
                  policyNumber: policyNumber.trim() || '—',
                  premium: Number(premium) || 0,
                  coverage: coverage.trim() || undefined,
                  paidDate: paidDate || undefined,
                  startDate,
                  expiryDate,
                  remindDaysBefore: Number(remindDaysBefore) || 0,
                  vehicleNumber: isVehiclePolicy ? vehicleNumber.trim().toUpperCase() || undefined : undefined,
                  vehicleModel: isVehiclePolicy ? vehicleModel.trim() || undefined : undefined,
                  notes: insNotes.trim() || undefined,
                };
                if (policyDupMatches.length > 0) {
                  setPendingDuplicatePolicy({ entry, matches: policyDupMatches });
                  return;
                }
                await executeSavePolicy(entry);
              }}
              className="space-y-3"
            >
              <select
                value={insType}
                onChange={(e) => setInsType(e.target.value as InsurancePolicy['type'])}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
              >
                {(['Person', 'Car', 'Bike', 'Health', 'Life', 'Vehicle', 'Property', 'Other'] as const).map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Insured member / asset owner" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
              <input required value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="Provider (e.g. Star Health, HDFC Ergo)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
              <input value={policyNumber} onChange={(e) => setPolicyNumber(e.target.value)} placeholder="Policy number" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
              <div className="grid grid-cols-2 gap-2">
                <input type="number" value={premium} onChange={(e) => setPremium(e.target.value)} placeholder="Paid / Annual premium" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
                <input value={coverage} onChange={(e) => setCoverage(e.target.value)} placeholder="Coverage (e.g. 10L)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
              </div>
              {isVehiclePolicy && (
                <div className="grid grid-cols-2 gap-2">
                  <input value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} placeholder="Reg No" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs uppercase" />
                  <input value={vehicleModel} onChange={(e) => setVehicleModel(e.target.value)} placeholder="Vehicle model" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
                </div>
              )}
              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <label>
                  <span className="text-[#535E70] dark:text-[#A6B3C6] block mb-0.5">Paid Date</span>
                  <input type="date" value={paidDate} onChange={(e) => setPaidDate(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
                </label>
                <label>
                  <span className="text-[#535E70] dark:text-[#A6B3C6] block mb-0.5">Start Date</span>
                  <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
                </label>
                <label>
                  <span className="text-[#535E70] dark:text-[#A6B3C6] block mb-0.5">Expiry Date</span>
                  <input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
                </label>
              </div>
              <input type="number" min="0" value={remindDaysBefore} onChange={(e) => setRemindDaysBefore(e.target.value)} placeholder="Remind days before expiry" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
              <textarea rows={2} value={insNotes} onChange={(e) => setInsNotes(e.target.value)} placeholder="Policy notes / NCB / agent info" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
              <DuplicateWarningBanner
                matches={policyDupMatches}
                title="Possible Duplicate Policy"
                subtitle="A policy with this policy number or provider/holder already exists:"
              />
              <div className="flex gap-2">
                <button type="submit" disabled={saving} className="flex-1 py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60">
                  {editingPolicyId ? 'Update Policy' : 'Save Policy'}
                </button>
                {editingPolicyId && (
                  <button type="button" onClick={resetPolicyForm} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold">
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </Panel>
        </div>

        <ConfirmModal
          open={Boolean(deletePolicyTarget)}
          title={userRole === 'owner' ? 'Delete Insurance Policy?' : 'Request Owner Approval to Delete Policy?'}
          message={
            deletePolicyTarget
              ? userRole === 'owner'
                ? `Please confirm: delete ${deletePolicyTarget.type} policy from ${deletePolicyTarget.provider} (${deletePolicyTarget.ownerName})?`
                : `Family accounts require Owner approval before deleting anything. Send delete request for policy "${deletePolicyTarget.provider}" (${deletePolicyTarget.ownerName}) to the Owner?`
              : ''
          }
          confirmLabel={userRole === 'owner' ? 'Delete Policy' : 'Send Delete Request'}
          destructive
          onConfirm={async () => {
            if (deletePolicyTarget) {
              setInsTrErr('');
              try {
                if (userRole !== 'owner' && onQueueApproval) {
                  await onQueueApproval('delete_insurance', deletePolicyTarget.id, {
                    policyId: deletePolicyTarget.id,
                    provider: deletePolicyTarget.provider,
                    ownerName: deletePolicyTarget.ownerName,
                    name: `${deletePolicyTarget.type} · ${deletePolicyTarget.provider}`,
                  });
                } else {
                  await onSavePolicies(policies.filter((x) => x.id !== deletePolicyTarget.id));
                }
              } catch (err) {
                setInsTrErr(err instanceof Error ? err.message : 'Failed to delete policy in Google Sheets.');
              }
            }
            setDeletePolicyTarget(null);
          }}
          onCancel={() => setDeletePolicyTarget(null)}
        />

        <ConfirmModal
          open={Boolean(pendingDuplicatePolicy)}
          tone="warn"
          title="Possible Duplicate Insurance Policy"
          message={
            pendingDuplicatePolicy
              ? `This policy matches an existing entry:\n• ${pendingDuplicatePolicy.matches.slice(0, 3).join('\n• ')}\n\nSave this duplicate policy anyway?`
              : ''
          }
          confirmLabel="Save Duplicate Anyway"
          cancelLabel="Cancel & Review"
          onCancel={() => setPendingDuplicatePolicy(null)}
          onConfirm={async () => {
            if (!pendingDuplicatePolicy) return;
            const entry = pendingDuplicatePolicy.entry;
            setPendingDuplicatePolicy(null);
            await executeSavePolicy(entry);
          }}
        />
      </div>
    );
  }

  // Monthly calendar math for Transport Bookings
  const [yrStr, moStr] = calMonth.split('-');
  const calYear = Number(yrStr) || new Date().getFullYear();
  const calMonIdx = Math.max(0, Math.min(11, (Number(moStr) || 1) - 1));
  const firstDayOfWeek = new Date(calYear, calMonIdx, 1).getDay(); // 0=Sun..6=Sat
  const monOffset = (firstDayOfWeek + 6) % 7; // Monday=0 .. Sunday=6
  const daysInMonth = new Date(calYear, calMonIdx + 1, 0).getDate();
  const calCells: Array<string | null> = [
    ...Array.from({ length: monOffset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => {
      const d = String(i + 1).padStart(2, '0');
      return `${calYear}-${String(calMonIdx + 1).padStart(2, '0')}-${d}`;
    }),
  ];
  const shiftCalMonth = (delta: number) => {
    const dt = new Date(calYear, calMonIdx + delta, 1);
    setCalMonth(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`);
  };
  const bookingsByDate = bookings.reduce<Record<string, TransportBooking[]>>((acc, b) => {
    if (!acc[b.travelDate]) acc[b.travelDate] = [];
    acc[b.travelDate].push(b);
    return acc;
  }, {});
  const visibleBookings = (selectedCalDate ? bookings.filter((b) => b.travelDate === selectedCalDate) : bookings)
    .slice()
    .sort((a, b) => (a.travelDate < b.travelDate ? -1 : 1));

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Travel Calendar, Tickets & Weekend Transport Expenses</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Transportation</h1>
      </header>
      {insTrErr && (
        <div className="px-3.5 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">
          {insTrErr}
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Panel>
            <SectionHeading
              title="Travel Date Calendar"
              subtitle={selectedCalDate ? `Showing bookings for ${fmtDateHuman(selectedCalDate)}` : 'Select any date to prefill booking date or filter bookings'}
              action={
                <div className="flex items-center gap-2">
                  {selectedCalDate && (
                    <button
                      type="button"
                      onClick={() => setSelectedCalDate('')}
                      className="px-2.5 py-1 rounded-md border border-[#E4DDD0] dark:border-[#27354A] text-[11px] font-semibold"
                    >
                      All dates
                    </button>
                  )}
                  <button type="button" onClick={() => shiftCalMonth(-1)} className="p-1.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A]" aria-label="Previous month">
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono-num text-xs font-semibold min-w-[78px] text-center">{calMonth}</span>
                  <button type="button" onClick={() => shiftCalMonth(1)} className="p-1.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A]" aria-label="Next month">
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              }
            />
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {calCells.map((iso, idx) => {
                if (!iso) return <div key={`blank-${idx}`} className="h-10" />;
                const dayNum = Number(iso.slice(-2));
                const dayBookings = bookingsByDate[iso] || [];
                const isSelected = selectedCalDate === iso;
                const isToday = iso === todayISO();
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => {
                      setSelectedCalDate((prev) => (prev === iso ? '' : iso));
                      setTrDate(iso);
                    }}
                    className={`h-10 rounded-lg border text-xs font-mono-num flex flex-col items-center justify-center transition-colors ${
                      isSelected
                        ? 'bg-[#2F6647] border-[#2F6647] text-white'
                        : isToday
                          ? 'border-[#2F6647] bg-[#E9F3ED] dark:bg-[#1E3B2B] text-[#192231] dark:text-[#EEF2F7]'
                          : 'border-[#EFE9DC] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] hover:border-[#2F6647]'
                    }`}
                  >
                    <span>{dayNum}</span>
                    {dayBookings.length > 0 && (
                      <span className={`w-1.5 h-1.5 rounded-full mt-0.5 ${isSelected ? 'bg-white' : 'bg-[#B87914] dark:bg-[#E7A83B]'}`} />
                    )}
                  </button>
                );
              })}
            </div>
          </Panel>

          <Panel>
            <SectionHeading title={`Bookings (${visibleBookings.length})`} action={<CalendarIcon className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />} />
            {visibleBookings.length === 0 ? (
              <EmptyState title="No bookings saved" description="Log train, bus, or flight bookings to track upcoming trips." />
            ) : (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                {visibleBookings.map((b) => (
                  <div key={b.id} className="py-3 flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">{b.mode} · {b.route}</div>
                      <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">{fmtDateHuman(b.travelDate)}</div>
                      {b.notes && <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-0.5">{b.notes}</div>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-num text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">{formatINR(b.fare)}</span>
                      {onLogTransportExpense && b.fare > 0 && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={async () => {
                            setInsTrErr('');
                            setSaving(true);
                            try {
                              await onLogTransportExpense(b);
                            } catch (err) {
                              setInsTrErr(err instanceof Error ? err.message : 'Failed to log transport expense to Google Sheets.');
                            } finally {
                              setSaving(false);
                            }
                          }}
                          className="px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D] hover:bg-[#E9F3ED] dark:hover:bg-[#142A21] disabled:opacity-60"
                        >
                          Log Expense
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingBookingId(b.id);
                          setTrMode(b.mode);
                          setTrRoute(b.route);
                          setTrDate(b.travelDate);
                          setTrFare(String(b.fare || ''));
                          setTrNotes(b.notes || '');
                        }}
                        className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                        aria-label="Edit booking"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteBookingTarget(b)}
                        className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                        aria-label="Delete booking"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>

        <Panel className="h-fit">
          <SectionHeading title={editingBookingId ? 'Edit Booking' : 'Add Booking'} />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!trRoute.trim()) return;
              const entry: TransportBooking = {
                id: editingBookingId || uid(),
                mode: trMode,
                route: trRoute.trim(),
                travelDate: trDate,
                fare: Number(trFare) || 0,
                notes: trNotes.trim() || undefined,
                createdAt: new Date().toISOString(),
              };
              if (bookingDupMatches.length > 0) {
                setPendingDuplicateBooking({ entry, matches: bookingDupMatches });
                return;
              }
              await executeSaveBooking(entry);
            }}
            className="space-y-3"
          >
            <select value={trMode} onChange={(e) => setTrMode(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs">
              {['Train', 'Bus', 'Flight', 'Cab'].map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <input required value={trRoute} onChange={(e) => setTrRoute(e.target.value)} placeholder="Route (e.g. Origin -> Destination)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
            <input type="date" value={trDate} onChange={(e) => setTrDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input type="number" value={trFare} onChange={(e) => setTrFare(e.target.value)} placeholder="Fare (INR)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <textarea rows={2} value={trNotes} onChange={(e) => setTrNotes(e.target.value)} placeholder="Seat / PNR / Notes" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
            {!editingBookingId && onLogTransportExpense && (
              <label className="flex items-center gap-2 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                <input
                  type="checkbox"
                  checked={alsoLogExpense}
                  onChange={(e) => setAlsoLogExpense(e.target.checked)}
                />
                Also log as Weekend Transport expense
              </label>
            )}
            <DuplicateWarningBanner
              matches={bookingDupMatches}
              title="Possible Duplicate Booking"
              subtitle="A booking with the same mode, route, travel date, and fare already exists:"
            />
            <div className="flex gap-2">
              <button type="submit" disabled={saving} className="flex-1 py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60">
                {editingBookingId ? 'Update Booking' : 'Save Booking'}
              </button>
              {editingBookingId && (
                <button type="button" onClick={resetBookingForm} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold">
                  Cancel
                </button>
              )}
            </div>
          </form>
        </Panel>
      </div>

      <ConfirmModal
        open={Boolean(deleteBookingTarget)}
        title={userRole === 'owner' ? 'Delete Transport Booking?' : 'Request Owner Approval to Delete Booking?'}
        message={
          deleteBookingTarget
            ? userRole === 'owner'
              ? `Please confirm: delete ${deleteBookingTarget.mode} booking "${deleteBookingTarget.route}" on ${fmtDateHuman(deleteBookingTarget.travelDate)}?`
              : `Family accounts require Owner approval before deleting anything. Send delete request for "${deleteBookingTarget.mode} · ${deleteBookingTarget.route}" to the Owner?`
            : ''
        }
        confirmLabel={userRole === 'owner' ? 'Delete Booking' : 'Send Delete Request'}
        destructive
        onConfirm={async () => {
          if (deleteBookingTarget) {
            setInsTrErr('');
            try {
              if (userRole !== 'owner' && onQueueApproval) {
                await onQueueApproval('delete_transport', deleteBookingTarget.id, {
                  bookingId: deleteBookingTarget.id,
                  name: `${deleteBookingTarget.mode} · ${deleteBookingTarget.route}`,
                });
              } else {
                await onSaveBookings(bookings.filter((x) => x.id !== deleteBookingTarget.id));
              }
            } catch (err) {
              setInsTrErr(err instanceof Error ? err.message : 'Failed to delete booking in Google Sheets.');
            }
          }
          setDeleteBookingTarget(null);
        }}
        onCancel={() => setDeleteBookingTarget(null)}
      />

      <ConfirmModal
        open={Boolean(pendingDuplicateBooking)}
        tone="warn"
        title="Possible Duplicate Booking"
        message={
          pendingDuplicateBooking
            ? `This travel booking matches an existing entry:\n• ${pendingDuplicateBooking.matches.slice(0, 3).join('\n• ')}\n\nSave this duplicate booking anyway?`
            : ''
        }
        confirmLabel="Save Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicateBooking(null)}
        onConfirm={async () => {
          if (!pendingDuplicateBooking) return;
          const entry = pendingDuplicateBooking.entry;
          setPendingDuplicateBooking(null);
          await executeSaveBooking(entry);
        }}
      />
    </div>
  );
}
