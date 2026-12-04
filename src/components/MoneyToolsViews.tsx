import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Edit3,
  Home,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  BudgetMap,
  BudgetScope,
  CardConfig,
  InsurancePolicy,
  LedgerSettings,
  Loan,
  LoanPaymentDetails,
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
  REMINDER_FREQUENCIES,
  REMINDER_PRIORITIES,
  REMINDER_TYPES,
} from '../lib/defaults';
import {
  fmtDateHuman,
  formatINR,
  formatINRShort,
  fyRange,
  isCalcTransaction,
  isExpenseOutflow,
  localDateISO,
  loanMatchingTransactions,
  loanSchedule,
  monthKey,
  monthLabel,
  parsePaymentMetaNote,
  reminderDateFor,
  reminderDaysUntil,
  todayISO,
  uid,
} from '../lib/ledgerMath';
import { ConfirmModal, EmptyState, MetricTile, Panel, ProgressTrack, SectionHeading } from './ui';
import { LoanPaymentForm } from './LoanPaymentForm';

// === 1. BUDGETS VIEW ===
export function BudgetsView({
  budgets,
  familyBudgets = {},
  transactions,
  userRole = 'owner',
  onSaveBudgets,
  onSaveFamilyBudgets,
  onQueueApproval,
}: {
  budgets: BudgetMap;
  familyBudgets?: BudgetMap;
  transactions: Transaction[];
  userRole?: UserRole;
  onSaveBudgets: (next: BudgetMap) => Promise<void> | void;
  onSaveFamilyBudgets?: (next: BudgetMap) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}) {
  const [activeScope, setActiveScope] = useState<BudgetScope>('home');
  const [formScope, setFormScope] = useState<BudgetScope>('home');
  const [editingCat, setEditingCat] = useState(EXPENSE_CATEGORIES[6] || 'Groceries');
  const [limitAmount, setLimitAmount] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ scope: BudgetScope; cat: string; limit: number } | null>(null);
  const [budgetErr, setBudgetErr] = useState('');
  const [saving, setSaving] = useState(false);
  const currentMonth = monthKey(todayISO());

  const monthSpendByCat = transactions
    .filter((t) => isCalcTransaction(t) && isExpenseOutflow(t) && monthKey(t.date) === currentMonth)
    .reduce<Record<string, number>>((acc, t) => {
      acc[t.category] = (acc[t.category] || 0) + (Number(t.amount) || 0);
      return acc;
    }, {});

  const homeTotal = Object.values(budgets).reduce((s, amt) => s + Math.max(0, Number(amt) || 0), 0);
  const familyTotal = Object.values(familyBudgets).reduce((s, amt) => s + Math.max(0, Number(amt) || 0), 0);
  const activeBudgetMap = activeScope === 'home' ? budgets : familyBudgets;
  const formBudgetMap = formScope === 'home' ? budgets : familyBudgets;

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

  const allCategoryOptions = Array.from(
    new Set([
      ...EXPENSE_CATEGORIES,
      'Mutual Fund SIP',
      'Mutual Fund',
      'Loan EMI',
      ...Object.keys(budgets),
      ...Object.keys(familyBudgets),
    ])
  );

  const selectScope = (nextScope: BudgetScope) => {
    setActiveScope(nextScope);
    setFormScope(nextScope);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(limitAmount);
    if (!Number.isFinite(num) || num < 0) return;
    if (num === 0) {
      const currentLimit = formBudgetMap[editingCat];
      if (currentLimit !== undefined) {
        setDeleteTarget({ scope: formScope, cat: editingCat, limit: currentLimit });
      }
      setLimitAmount('');
      return;
    }
    setBudgetErr('');
    setSaving(true);
    try {
      if (formScope === 'family' && onSaveFamilyBudgets) {
        const next = { ...familyBudgets };
        next[editingCat] = num;
        await onSaveFamilyBudgets(next);
      } else {
        const next = { ...budgets };
        next[editingCat] = num;
        await onSaveBudgets(next);
      }
      setActiveScope(formScope);
      setLimitAmount('');
    } catch (err) {
      setBudgetErr(err instanceof Error ? err.message : 'Failed to save budget to Google Sheets.');
    } finally {
      setSaving(false);
    }
  };

  const confirmRemoveBudget = async () => {
    if (!deleteTarget) return;
    const { scope, cat } = deleteTarget;
    setBudgetErr('');
    setSaving(true);
    try {
      if (userRole !== 'owner' && onQueueApproval) {
        await onQueueApproval('delete_budget', `${scope}:${cat}`, {
          scope,
          category: cat,
          name: `${scope === 'home' ? 'Home' : 'Family'} · ${cat}`,
        });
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

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            Monthly Category Controls · Combined Cap{' '}
            <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
              {formatINR(homeTotal + familyTotal)}
            </span>
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
            Budgets
          </h1>
        </div>

        <div
          role="tablist"
          aria-label="Budget Scope"
          className="inline-flex p-1 rounded-lg bg-[#EFE9DC] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeScope === 'home'}
            onClick={() => selectScope('home')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeScope === 'home'
                ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
            }`}
          >
            <Home className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
            Home ({Object.keys(budgets).length}) · <span className="font-mono-num">{formatINRShort(homeTotal)}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeScope === 'family'}
            onClick={() => selectScope('family')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeScope === 'family'
                ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-[#B87914] dark:text-[#E7A83B]" />
            Family ({Object.keys(familyBudgets).length}) · <span className="font-mono-num">{formatINRShort(familyTotal)}</span>
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricTile
          label={activeScope === 'home' ? 'Home Monthly Budget' : 'Family Monthly Budget'}
          value={formatINR(totalBudget)}
          meta={`${entries.length} category limit${entries.length === 1 ? '' : 's'}`}
        />
        <MetricTile
          label="Spent This Month"
          value={formatINR(totalSpent)}
          meta={`${pct.toFixed(0)}% used`}
          tone={pct >= 100 ? 'negative' : pct >= 75 ? 'warning' : 'positive'}
        />
        <MetricTile
          label="Remaining"
          value={formatINR(remaining)}
          meta={activeScope === 'home' ? `Family Cap ${formatINRShort(familyTotal)}` : `Home Cap ${formatINRShort(homeTotal)}`}
          tone={remaining >= 0 ? 'positive' : 'negative'}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2">
          <SectionHeading
            title={activeScope === 'home' ? 'Home Category Utilization' : 'Family Category Utilization'}
            subtitle="Sorted by categories closest to or over their monthly limit"
          />
          {entries.length === 0 ? (
            <EmptyState
              title={`No ${activeScope === 'home' ? 'Home' : 'Family'} budgets configured`}
              description={`Set a monthly ${activeScope === 'home' ? 'Home' : 'Family'} category limit on the right to track spending pressure.`}
            />
          ) : (
            <div className="space-y-4">
              {entries.map(([cat, limit]) => {
                const spent = monthSpendByCat[cat] || 0;
                const catPct = limit > 0 ? (spent / limit) * 100 : 0;
                const tone = catPct >= 100 ? 'red' : catPct >= 75 ? 'amber' : 'green';
                return (
                  <div key={cat} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <button
                        type="button"
                        onClick={() => {
                          setFormScope(activeScope);
                          setEditingCat(cat);
                          setLimitAmount(String(limit));
                        }}
                        className="font-medium text-[#192231] dark:text-[#EEF2F7] hover:text-[#2F6647] dark:hover:text-[#57B67D] text-left truncate"
                        title="Click to edit limit"
                      >
                        {cat}
                      </button>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="font-mono-num text-xs">
                          <strong className={tone === 'red' ? 'text-[#B83B3B] dark:text-[#EA7373]' : 'text-[#192231] dark:text-[#EEF2F7]'}>
                            {formatINR(spent)}
                          </strong>{' '}
                          <span className="text-[#535E70] dark:text-[#A6B3C6]">
                            / {formatINR(limit)} ({catPct.toFixed(0)}%)
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ scope: activeScope, cat, limit })}
                          aria-label={`Remove ${cat} budget`}
                          className="p-1 rounded text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <ProgressTrack pct={catPct} tone={tone} />
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel>
          <SectionHeading title="Set Category Limit" subtitle="Choose Home or Family · Set 0 to remove" />
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">
                Budget Option
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => selectScope('home')}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                    formScope === 'home'
                      ? 'border-[#2F6647] bg-[#E9F3ED] dark:bg-[#193326] text-[#2F6647] dark:text-[#57B67D]'
                      : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]'
                  }`}
                >
                  <Home className="w-3.5 h-3.5" />
                  Home
                </button>
                <button
                  type="button"
                  onClick={() => selectScope('family')}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                    formScope === 'family'
                      ? 'border-[#B87914] bg-[#FDF5E6] dark:bg-[#2F2411] text-[#B87914] dark:text-[#E7A83B]'
                      : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  Family
                </button>
              </div>
            </div>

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
                {formScope === 'home' ? 'Home' : 'Family'} Monthly Limit (INR)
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
            {budgetErr && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">{budgetErr}</p>}
            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] transition-colors disabled:opacity-60"
            >
              Save {formScope === 'home' ? 'Home' : 'Family'} Budget Limit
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
              ? `Please confirm: remove the ${deleteTarget.scope === 'home' ? 'Home' : 'Family'} monthly budget for "${deleteTarget.cat}" (${formatINR(deleteTarget.limit)})?`
              : `Family accounts require Owner approval before deleting anything. Send delete request for "${deleteTarget.cat}" (${deleteTarget.scope === 'home' ? 'Home' : 'Family'} budget) to the Owner?`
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
  const [loanErr, setLoanErr] = useState('');
  const [saving, setSaving] = useState(false);

  const [recordingLoanId, setRecordingLoanId] = useState<string>('');
  const [editingTx, setEditingTx] = useState<{ loanId: string; tx: Transaction } | null>(null);
  const [expandedTallyLoanId, setExpandedTallyLoanId] = useState<string>('');

  const [foreclosingLoan, setForeclosingLoan] = useState<Loan | null>(null);
  const [forecloseAmount, setForecloseAmount] = useState('');
  const [forecloseDate, setForecloseDate] = useState(todayISO());
  const [deleteTarget, setDeleteTarget] = useState<Loan | null>(null);
  const [deleteTxTarget, setDeleteTxTarget] = useState<{ loan: Loan; tx: Transaction } | null>(null);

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
    setShowForm(true);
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
      status: 'active',
      version: (existing?.version || 0) + 1,
      updatedAt: new Date().toISOString(),
    };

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
                onChange={(e) => setLoanMode(e.target.value as Loan['loanMode'])}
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
                    <span className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      Loan Transactions ({matchingTxs.length})
                      {matchingTxs.length > 0 && (
                        <span className="ml-2 font-mono-num text-[#2F6647] dark:text-[#57B67D]">
                          · {formatINR(sched.totalPaid)}
                        </span>
                      )}
                    </span>
                    {matchingTxs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpandedTallyLoanId((curr) => (curr === loan.id ? '' : loan.id))}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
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
  const { start, end } = fyRange(settings.fyStartYear);
  const thisMonth = monthKey(todayISO());
  const calcExpenses = transactions.filter((t) => isCalcTransaction(t) && t.type === 'Expense');
  const monthTx = calcExpenses.filter((t) => monthKey(t.date) === thisMonth);
  const fyTx = calcExpenses.filter((t) => t.date >= start && t.date <= end);

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault();
    const numLimit = Number(limit);
    if (!name.trim() || !Number.isFinite(numLimit) || numLimit <= 0) return;
    setCardErr('');
    setSaving(true);
    try {
      await onSaveCards([
        ...settings.cards,
        { id: uid(), name: name.trim(), creditLimit: numLimit, billingDay: 1, dueDay: 18 },
      ]);
      setName('');
      setLimit('');
    } catch (err) {
      setCardErr(err instanceof Error ? err.message : 'Failed to save card to Google Sheets.');
    } finally {
      setSaving(false);
    }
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
      </Panel>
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

  const sorted = [...reminders].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    return reminderDaysUntil(a) - reminderDaysUntil(b);
  });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setRemErr('');
    setSaving(true);
    try {
      await onSaveReminder({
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
      });
      setTitle('');
      setNotes('');
      setRemindDaysBefore('');
    } catch (err) {
      setRemErr(err instanceof Error ? err.message : 'Failed to save reminder to Google Sheets.');
    } finally {
      setSaving(false);
    }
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
                const urgencyText = r.completed
                  ? 'Completed'
                  : days < 0
                    ? `Overdue by ${Math.abs(days)}d`
                    : days === 0
                      ? 'Due today'
                      : `In ${days}d`;
                const urgencyColor = r.completed
                  ? 'text-[#535E70] dark:text-[#A6B3C6]'
                  : days <= 0
                    ? 'text-[#B83B3B] dark:text-[#EA7373] font-semibold'
                    : days <= 3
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

  const resetPolicyForm = () => {
    setEditingPolicyId('');
    setInsType('Person');
    setOwnerName('');
    setProvider('');
    setPolicyNumber('');
    setPremium('');
    setCoverage('');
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
                setInsTrErr('');
                setSaving(true);
                const entry: InsurancePolicy = {
                  id: editingPolicyId || uid(),
                  type: insType,
                  ownerName: ownerName.trim(),
                  provider: provider.trim(),
                  policyNumber: policyNumber.trim() || '—',
                  premium: Number(premium) || 0,
                  coverage: coverage.trim() || undefined,
                  startDate,
                  expiryDate,
                  remindDaysBefore: Number(remindDaysBefore) || 0,
                  vehicleNumber: isVehiclePolicy ? vehicleNumber.trim().toUpperCase() || undefined : undefined,
                  vehicleModel: isVehiclePolicy ? vehicleModel.trim() || undefined : undefined,
                  notes: insNotes.trim() || undefined,
                };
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
                <input type="number" value={premium} onChange={(e) => setPremium(e.target.value)} placeholder="Annual premium" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
                <input value={coverage} onChange={(e) => setCoverage(e.target.value)} placeholder="Coverage (e.g. 10L)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
              </div>
              {isVehiclePolicy && (
                <div className="grid grid-cols-2 gap-2">
                  <input value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} placeholder="Reg No" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs uppercase" />
                  <input value={vehicleModel} onChange={(e) => setVehicleModel(e.target.value)} placeholder="Vehicle model" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
                </div>
              )}
              <div className="grid grid-cols-2 gap-2 text-[11px]">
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
              setInsTrErr('');
              setSaving(true);
              const entry: TransportBooking = {
                id: editingBookingId || uid(),
                mode: trMode,
                route: trRoute.trim(),
                travelDate: trDate,
                fare: Number(trFare) || 0,
                notes: trNotes.trim() || undefined,
                createdAt: new Date().toISOString(),
              };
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
    </div>
  );
}
