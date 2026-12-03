import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Calculator,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Home,
  Plus,
  RotateCcw,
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
  DEFAULT_LOANS,
  EXPENSE_CATEGORIES,
  REMINDER_FREQUENCIES,
  REMINDER_PRIORITIES,
  REMINDER_TYPES,
} from '../lib/defaults';
import {
  calcEMI,
  fmtDateHuman,
  formatINR,
  formatINRShort,
  fyRange,
  loanSchedule,
  monthKey,
  reminderDateFor,
  reminderDaysUntil,
  todayISO,
  uid,
} from '../lib/ledgerMath';
import { ConfirmModal, EmptyState, MetricTile, Panel, ProgressTrack, SectionHeading } from './ui';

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
  onSaveBudgets: (next: BudgetMap) => void;
  onSaveFamilyBudgets?: (next: BudgetMap) => void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => void;
}) {
  const [activeScope, setActiveScope] = useState<BudgetScope>('home');
  const [formScope, setFormScope] = useState<BudgetScope>('home');
  const [editingCat, setEditingCat] = useState(EXPENSE_CATEGORIES[6] || 'Groceries');
  const [limitAmount, setLimitAmount] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ scope: BudgetScope; cat: string; limit: number } | null>(null);
  const currentMonth = monthKey(todayISO());

  const monthSpendByCat = transactions
    .filter((t) => t.type === 'Expense' && monthKey(t.date) === currentMonth)
    .reduce<Record<string, number>>((acc, t) => {
      acc[t.category] = (acc[t.category] || 0) + (Number(t.amount) || 0);
      return acc;
    }, {});

  const homeTotal = Object.values(budgets).reduce((s, amt) => s + (Number(amt) || 0), 0);
  const familyTotal = Object.values(familyBudgets).reduce((s, amt) => s + (Number(amt) || 0), 0);
  const activeBudgetMap = activeScope === 'home' ? budgets : familyBudgets;
  const formBudgetMap = formScope === 'home' ? budgets : familyBudgets;

  const entries = Object.entries(activeBudgetMap).sort((a, b) => {
    const aPct = a[1] > 0 ? (monthSpendByCat[a[0]] || 0) / a[1] : 0;
    const bPct = b[1] > 0 ? (monthSpendByCat[b[0]] || 0) / b[1] : 0;
    return bPct - aPct;
  });

  const totalBudget = entries.reduce((s, [, amt]) => s + (Number(amt) || 0), 0);
  const totalSpent = entries.reduce((s, [cat]) => s + (monthSpendByCat[cat] || 0), 0);
  const remaining = totalBudget - totalSpent;
  const pct = totalBudget > 0 ? (totalSpent / totalBudget) * 100 : 0;

  const allCategoryOptions = Array.from(
    new Set([
      ...EXPENSE_CATEGORIES,
      ...Object.keys(budgets),
      ...Object.keys(familyBudgets),
    ])
  );

  const selectScope = (nextScope: BudgetScope) => {
    setActiveScope(nextScope);
    setFormScope(nextScope);
  };

  const handleSave = (e: React.FormEvent) => {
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
    if (formScope === 'family' && onSaveFamilyBudgets) {
      const next = { ...familyBudgets };
      next[editingCat] = num;
      onSaveFamilyBudgets(next);
    } else {
      const next = { ...budgets };
      next[editingCat] = num;
      onSaveBudgets(next);
    }
    setActiveScope(formScope);
    setLimitAmount('');
  };

  const confirmRemoveBudget = () => {
    if (!deleteTarget) return;
    const { scope, cat } = deleteTarget;
    if (userRole !== 'owner' && onQueueApproval) {
      onQueueApproval('delete_budget', `${scope}:${cat}`, {
        scope,
        category: cat,
        name: `${scope === 'home' ? 'Home' : 'Family'} · ${cat}`,
      });
    } else if (scope === 'family' && onSaveFamilyBudgets) {
      const next = { ...familyBudgets };
      delete next[cat];
      onSaveFamilyBudgets(next);
    } else {
      const next = { ...budgets };
      delete next[cat];
      onSaveBudgets(next);
    }
    setDeleteTarget(null);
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
                placeholder={String(formBudgetMap[editingCat] || 5000)}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm text-[#192231] dark:text-[#EEF2F7]"
              />
            </label>
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] transition-colors"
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

// === 2. LOANS VIEW (Full Edit, Manual EMI, Renewable Rate/Increase, Foreclose, Reorder, Restore Defaults, Family Approval Queue) ===
export function LoansView({
  loans,
  transactions,
  userRole,
  onSaveLoan,
  onUpdateLoan,
  onReorderLoans,
  onForecloseLoan,
  onRecordPayment,
  onDeleteLoan,
  onRestoreDefaults,
  onQueueApproval,
}: {
  loans: Loan[];
  transactions: Transaction[];
  userRole: UserRole;
  onSaveLoan: (loan: Loan) => void;
  onUpdateLoan?: (loan: Loan) => void;
  onReorderLoans?: (next: Loan[]) => void;
  onForecloseLoan?: (loan: Loan, foreclosureAmount: number, foreclosureDate: string) => void;
  onRecordPayment: (loan: Loan, amount: number) => void;
  onDeleteLoan: (loan: Loan) => void;
  onRestoreDefaults?: () => void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [name, setName] = useState('');
  const [lender, setLender] = useState('');
  const [principal, setPrincipal] = useState('');
  const [rate, setRate] = useState('9.5');
  const [tenureMonths, setTenureMonths] = useState('36');
  const [startDate, setStartDate] = useState(todayISO());
  const [dueDay, setDueDay] = useState('5');
  const [remindDaysBefore, setRemindDaysBefore] = useState('5');
  const [visibility, setVisibility] = useState<RecordVisibility>('Household');
  const [loanMode, setLoanMode] = useState<Loan['loanMode']>('EMI');
  const [manualEMI, setManualEMI] = useState('');
  const [renewalRate, setRenewalRate] = useState('8.5');
  const [renewalIncrease, setRenewalIncrease] = useState('0');

  const [foreclosingLoan, setForeclosingLoan] = useState<Loan | null>(null);
  const [forecloseAmount, setForecloseAmount] = useState('');
  const [forecloseDate, setForecloseDate] = useState(todayISO());

  const [calcP, setCalcP] = useState('300000');
  const [calcR, setCalcR] = useState('9.5');
  const [calcN, setCalcN] = useState('36');
  const [deleteTarget, setDeleteTarget] = useState<Loan | null>(null);

  const orderedLoans = [...loans].sort((a, b) => (a.loanOrder ?? 999) - (b.loanOrder ?? 999));
  const visibleLoans = orderedLoans.filter(
    (l) => userRole === 'owner' || l.visibility !== 'Only me'
  );
  const schedules = visibleLoans.map((l) => ({ loan: l, sched: loanSchedule(l, transactions) }));
  const totalOut = schedules.reduce((s, x) => s + x.sched.balance, 0);
  const totalEmi = schedules
    .filter((x) => x.loan.loanStatus !== 'Foreclosed')
    .reduce((s, x) => s + x.sched.payment, 0);

  const resetForm = () => {
    setEditingId('');
    setName('');
    setLender('');
    setPrincipal('');
    setRate('9.5');
    setTenureMonths('36');
    setStartDate(todayISO());
    setDueDay('5');
    setRemindDaysBefore('5');
    setVisibility('Household');
    setLoanMode('EMI');
    setManualEMI('');
    setRenewalRate('8.5');
    setRenewalIncrease('0');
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
    setDueDay(String(loan.dueDay || 5));
    setRemindDaysBefore(String(loan.remindDaysBefore ?? 5));
    setVisibility(loan.visibility || 'Household');
    setLoanMode(loan.loanMode || 'EMI');
    setManualEMI(loan.manualEMI ? String(loan.manualEMI) : '');
    setRenewalRate(loan.renewalRate !== undefined ? String(loan.renewalRate) : String(loan.rate));
    setRenewalIncrease(loan.renewalIncrease !== undefined ? String(loan.renewalIncrease) : '0');
    setShowForm(true);
  };

  const handleSubmitLoan = (e: React.FormEvent) => {
    e.preventDefault();
    const p = Number(principal);
    const r = Number(rate);
    const n = Number(tenureMonths);
    if (!name.trim() || !Number.isFinite(p) || p <= 0) return;

    const existing = editingId ? loans.find((l) => l.id === editingId) : undefined;
    const payload: Loan = {
      id: existing ? existing.id : uid(),
      name: name.trim(),
      lender: lender.trim() || 'Bank',
      principal: p,
      rate: Number.isFinite(r) ? r : 9,
      tenureMonths: Math.max(1, Number.isFinite(n) ? n : 12),
      startDate: startDate || todayISO(),
      dueDay: Math.min(28, Math.max(1, Number(dueDay) || 5)),
      remindDaysBefore: Math.max(0, Number(remindDaysBefore) || 5),
      visibility: userRole === 'owner' ? visibility : 'Household',
      manualEMI: manualEMI.trim() && Number(manualEMI) > 0 ? Number(manualEMI) : undefined,
      loanMode,
      renewalRate: loanMode === 'Renewable - interest only' ? Number(renewalRate) || r : undefined,
      renewalIncrease: loanMode === 'Renewable - interest only' ? Number(renewalIncrease) || 0 : undefined,
      loanStatus: existing?.loanStatus || 'Active',
      foreclosureDate: existing?.foreclosureDate,
      foreclosureAmount: existing?.foreclosureAmount,
      loanOrder: existing?.loanOrder ?? loans.length + 1,
      status: 'active',
      version: (existing?.version || 0) + 1,
      updatedAt: new Date().toISOString(),
    };

    if (userRole !== 'owner' && onQueueApproval) {
      onQueueApproval(editingId ? 'update_loan' : 'add_loan', payload.id, payload);
      resetForm();
      return;
    }

    if (editingId && onUpdateLoan) {
      onUpdateLoan(payload);
    } else {
      onSaveLoan(payload);
    }
    resetForm();
  };

  const moveLoan = (loanId: string, delta: number) => {
    if (!onReorderLoans) return;
    const idx = orderedLoans.findIndex((l) => l.id === loanId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= orderedLoans.length) return;
    const copy = [...orderedLoans];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    onReorderLoans(copy.map((l, i) => ({ ...l, loanOrder: i + 1 })));
  };

  const simEmi = calcEMI(Number(calcP) || 0, Number(calcR) || 0, Number(calcN) || 1);
  const simTotal = simEmi * Math.max(1, Number(calcN) || 1);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Debt & Amortization Tracking</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Loans</h1>
        </div>
        <div className="flex items-center gap-2">
          {loans.length === 0 && userRole === 'owner' && onRestoreDefaults && (
            <button
              type="button"
              onClick={onRestoreDefaults}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restore Default Loans ({DEFAULT_LOANS.length})
            </button>
          )}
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

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricTile label="Total Outstanding" value={formatINR(totalOut)} />
        <MetricTile label="Monthly Payment Commitment" value={formatINR(totalEmi)} />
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
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Loan name (e.g. Tractor Loan)"
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm"
            />
            <input
              type="text"
              value={lender}
              onChange={(e) => setLender(e.target.value)}
              placeholder="Lender (e.g. SBI)"
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm"
            />
            <input
              type="number"
              required
              min="1"
              value={principal}
              onChange={(e) => setPrincipal(e.target.value)}
              placeholder="Principal (INR)"
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
            />
            <input
              type="number"
              step="0.01"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              placeholder="Annual Rate %"
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
            />
            <input
              type="number"
              min="1"
              value={tenureMonths}
              onChange={(e) => setTenureMonths(e.target.value)}
              placeholder="Tenure (months)"
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
            />
            <select
              value={loanMode}
              onChange={(e) => setLoanMode(e.target.value as Loan['loanMode'])}
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm"
            >
              <option value="EMI">Monthly EMI</option>
              <option value="Renewable - interest only">Renewable - interest only</option>
            </select>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
            />
            <input
              type="number"
              min="1"
              max="28"
              value={dueDay}
              onChange={(e) => setDueDay(e.target.value)}
              placeholder="Due day of month (1-28)"
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
            />
            <input
              type="number"
              min="0"
              value={manualEMI}
              onChange={(e) => setManualEMI(e.target.value)}
              placeholder="Manual EMI Override (optional)"
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
            />
            {loanMode === 'Renewable - interest only' && (
              <>
                <input
                  type="number"
                  step="0.01"
                  value={renewalRate}
                  onChange={(e) => setRenewalRate(e.target.value)}
                  placeholder="Renewal Rate %"
                  className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
                />
                <input
                  type="number"
                  step="1"
                  value={renewalIncrease}
                  onChange={(e) => setRenewalIncrease(e.target.value)}
                  placeholder="Renewal Fee / Increase (INR)"
                  className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
                />
              </>
            )}
            <input
              type="number"
              min="0"
              max="30"
              value={remindDaysBefore}
              onChange={(e) => setRemindDaysBefore(e.target.value)}
              placeholder="Remind days before due"
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
            />
            {userRole === 'owner' && (
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as RecordVisibility)}
                className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm"
              >
                <option value="Household">Household (Shared)</option>
                <option value="Only me">Only me (Private)</option>
              </select>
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
                className="px-5 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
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
            onSubmit={(e) => {
              e.preventDefault();
              const amt = Number(forecloseAmount) || 0;
              if (userRole !== 'owner' && onQueueApproval) {
                onQueueApproval('foreclose_loan', foreclosingLoan.id, {
                  loanId: foreclosingLoan.id,
                  loanName: foreclosingLoan.name,
                  foreclosureAmount: amt,
                  foreclosureDate: forecloseDate,
                });
              } else if (onForecloseLoan) {
                onForecloseLoan(foreclosingLoan, amt, forecloseDate);
              }
              setForeclosingLoan(null);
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          {schedules.length === 0 ? (
            <Panel>
              <EmptyState
                title="No loans recorded"
                description="Add a loan to track EMIs and outstanding principal, or restore the sample loans."
                actionLabel={userRole === 'owner' && onRestoreDefaults ? 'Restore Default Loans' : undefined}
                onAction={onRestoreDefaults}
              />
            </Panel>
          ) : (
            schedules.map(({ loan, sched }, idx) => (
              <Panel key={loan.id}>
                <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      {loan.name}
                      {loan.loanStatus === 'Foreclosed' && (
                        <span className="ml-2 text-xs font-mono-num text-[#2F6647]">[Foreclosed]</span>
                      )}
                      {loan.visibility === 'Only me' && (
                        <span className="ml-2 text-xs text-[#535E70] dark:text-[#A6B3C6]">[Only me]</span>
                      )}
                    </h3>
                    <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                      {loan.lender} · {loan.loanMode || 'EMI'} · {sched.annualRate.toFixed(2)}% p.a.
                      {loan.manualEMI ? ` · Manual EMI ${formatINR(loan.manualEMI)}` : ''}
                      {loan.renewalIncrease ? ` · Renewal +${formatINR(loan.renewalIncrease)}` : ''} ·{' '}
                      <span className={sched.balance <= 0 ? 'text-[#2F6647] font-semibold' : 'text-[#B87914] font-semibold'}>
                        {sched.balance <= 0 ? 'Closed' : `Next due ${fmtDateHuman(sched.nextDue.toISOString().slice(0, 10))}`}
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {sched.balance > 0 && (
                      <button
                        type="button"
                        onClick={() => onRecordPayment(loan, Math.round(sched.payment))}
                        className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#273347]"
                      >
                        Record Payment ({formatINRShort(sched.payment)})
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
                        className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#B87914] hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]"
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
                      className="p-1.5 rounded-lg text-[#535E70] hover:text-[#B83B3B] hover:bg-[#FCEAEA]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs mb-3">
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Principal</span>
                    <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">{formatINR(loan.principal)}</span>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Monthly Payment</span>
                    <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">{formatINR(sched.payment)}</span>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Total Paid</span>
                    <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">{formatINR(sched.totalPaid)}</span>
                  </div>
                  <div>
                    <span className="text-[#535E70] dark:text-[#A6B3C6] block">Outstanding</span>
                    <span className="font-mono-num font-semibold text-[#B83B3B] dark:text-[#EA7373]">{formatINR(sched.balance)}</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                    <span>Repayment Progress</span>
                    <span className="font-mono-num">{sched.progressPct.toFixed(1)}%</span>
                  </div>
                  <ProgressTrack pct={sched.progressPct} tone="green" />
                </div>
              </Panel>
            ))
          )}
        </div>

        <Panel className="h-fit">
          <SectionHeading
            title="EMI Calculator"
            subtitle="Preview monthly installments & total interest"
            action={<Calculator className="w-4 h-4 text-[#535E70]" />}
          />
          <div className="space-y-3">
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Principal (INR)</span>
              <input
                type="number"
                value={calcP}
                onChange={(e) => setCalcP(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Annual Rate (%)</span>
              <input
                type="number"
                step="0.1"
                value={calcR}
                onChange={(e) => setCalcR(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Tenure (Months)</span>
              <input
                type="number"
                value={calcN}
                onChange={(e) => setCalcN(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
              />
            </label>
            <div className="pt-3 border-t border-[#E4DDD0] dark:border-[#27354A] space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[#535E70] dark:text-[#A6B3C6]">Estimated Monthly EMI</span>
                <strong className="font-mono-num text-sm text-[#192231] dark:text-[#EEF2F7]">{formatINR(simEmi)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-[#535E70] dark:text-[#A6B3C6]">Total Interest</span>
                <span className="font-mono-num text-[#B83B3B]">{formatINR(Math.max(0, simTotal - (Number(calcP) || 0)))}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#535E70] dark:text-[#A6B3C6]">Total Repayment</span>
                <span className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">{formatINR(simTotal)}</span>
              </div>
            </div>
          </div>
        </Panel>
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
        onConfirm={() => {
          if (deleteTarget) {
            if (userRole !== 'owner' && onQueueApproval) {
              onQueueApproval('delete_loan', deleteTarget.id, {
                loanId: deleteTarget.id,
                name: deleteTarget.name,
              });
            } else {
              onDeleteLoan(deleteTarget);
            }
          }
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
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
  onSaveCards: (cards: CardConfig[]) => void;
  onInspectCardTransactions: (cardName: string) => void;
}) {
  const [name, setName] = useState('');
  const [limit, setLimit] = useState('100000');
  const { start, end } = fyRange(settings.fyStartYear);
  const fyTx = transactions.filter((t) => t.date >= start && t.date <= end && t.type === 'Expense');

  const handleAddCard = (e: React.FormEvent) => {
    e.preventDefault();
    const numLimit = Number(limit);
    if (!name.trim() || !Number.isFinite(numLimit) || numLimit <= 0) return;
    onSaveCards([
      ...settings.cards,
      { id: uid(), name: name.trim(), creditLimit: numLimit, billingDay: 18, dueDay: 5 },
    ]);
    setName('');
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">FY {settings.fyStartYear}–{String(settings.fyStartYear + 1).slice(-2)} Spend & Limits</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Credit Cards</h1>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {settings.cards.map((card) => {
          const spend = fyTx
            .filter((t) => t.paymentMethod === card.name)
            .reduce((s, t) => s + (Number(t.amount) || 0), 0);
          const pct = card.creditLimit > 0 ? (spend / card.creditLimit) * 100 : 0;
          const high = pct > 80;
          return (
            <Panel key={card.id} className="flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">{card.name}</h3>
                  <span className={`font-mono-num text-xs font-semibold ${high ? 'text-[#B83B3B]' : 'text-[#2F6647]'}`}>
                    {pct.toFixed(1)}%
                  </span>
                </div>
                <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-1">
                  FY Spend {formatINR(spend)} of {formatINR(card.creditLimit)}
                  {high ? ' · Exceeds 80% utilization threshold' : ''}
                </p>
              </div>
              <div className="space-y-3">
                <ProgressTrack pct={pct} tone={high ? 'red' : pct > 50 ? 'amber' : 'green'} />
                <button
                  type="button"
                  onClick={() => onInspectCardTransactions(card.name)}
                  className="text-xs font-semibold text-[#2F6647] hover:underline"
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
            className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
          >
            Add Card
          </button>
        </form>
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
  onSaveReminder: (reminder: Reminder) => void;
  onToggleReminder: (id: string) => void;
  onDeleteReminder: (id: string) => void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => void;
}) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<ReminderType>('Recharge');
  const [dueDate, setDueDate] = useState(todayISO());
  const [frequency, setFrequency] = useState<ReminderFrequency>('Monthly');
  const [priority, setPriority] = useState<ReminderPriority>('Medium');
  const [remindDaysBefore, setRemindDaysBefore] = useState('3');
  const [notes, setNotes] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Reminder | null>(null);

  const sorted = [...reminders].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    return reminderDaysUntil(a) - reminderDaysUntil(b);
  });

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onSaveReminder({
      id: uid(),
      title: title.trim(),
      type,
      dueDate,
      frequency,
      priority,
      remindDaysBefore: Math.max(0, Number(remindDaysBefore) || 3),
      notes: notes.trim(),
      completed: false,
      status: 'active',
      version: 1,
      updatedAt: new Date().toISOString(),
    });
    setTitle('');
    setNotes('');
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Bills, Renewals & Household Milestones</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Reminders</h1>
      </header>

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
                    ? 'text-[#B83B3B] font-semibold'
                    : days <= 3
                      ? 'text-[#B87914] font-semibold'
                      : 'text-[#2F6647]';

                return (
                  <div key={r.id} className="py-3.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => onToggleReminder(r.id)}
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
                        <div className={`text-sm font-semibold ${r.completed ? 'line-through text-[#535E70]' : 'text-[#192231] dark:text-[#EEF2F7]'}`}>
                          {r.title}
                        </div>
                        <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                          {r.type} · {r.frequency} · {r.priority} priority ·{' '}
                          <span className={urgencyColor}>{urgencyText}</span> ({fmtDateHuman(nextDate.toISOString().slice(0, 10))})
                        </div>
                        {r.notes && <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-1">{r.notes}</div>}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(r)}
                      aria-label={`Delete ${r.title}`}
                      className="p-1.5 rounded-lg text-[#535E70] hover:text-[#B83B3B] hover:bg-[#FCEAEA]"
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
          <SectionHeading title="Add Reminder" action={<Bell className="w-4 h-4 text-[#B87914]" />} />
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
              className="w-full py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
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
        onConfirm={() => {
          if (deleteTarget) {
            if (userRole !== 'owner' && onQueueApproval) {
              onQueueApproval('delete_reminder', deleteTarget.id, {
                reminderId: deleteTarget.id,
                name: deleteTarget.title,
              });
            } else {
              onDeleteReminder(deleteTarget.id);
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
  onSavePolicies: (next: InsurancePolicy[]) => void;
  onSaveBookings: (next: TransportBooking[]) => void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => void;
  onLogTransportExpense?: (booking: TransportBooking) => void;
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
  const [remindDaysBefore, setRemindDaysBefore] = useState('15');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [insNotes, setInsNotes] = useState('');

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
    setRemindDaysBefore('15');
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
                        className="p-1.5 text-[#535E70] hover:text-[#192231] dark:hover:text-white"
                        aria-label="Edit policy"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletePolicyTarget(p)}
                        className="p-1.5 text-[#535E70] hover:text-[#B83B3B]"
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
              onSubmit={(e) => {
                e.preventDefault();
                if (!provider.trim()) return;
                const entry: InsurancePolicy = {
                  id: editingPolicyId || uid(),
                  type: insType,
                  ownerName: ownerName.trim() || 'Household',
                  provider: provider.trim(),
                  policyNumber: policyNumber.trim() || '—',
                  premium: Number(premium) || 0,
                  coverage: coverage.trim() || undefined,
                  startDate,
                  expiryDate,
                  remindDaysBefore: Number(remindDaysBefore) || 15,
                  vehicleNumber: isVehiclePolicy ? vehicleNumber.trim().toUpperCase() || undefined : undefined,
                  vehicleModel: isVehiclePolicy ? vehicleModel.trim() || undefined : undefined,
                  notes: insNotes.trim() || undefined,
                };
                if (editingPolicyId) {
                  onSavePolicies(policies.map((p) => (p.id === editingPolicyId ? entry : p)));
                } else {
                  onSavePolicies([...policies, entry]);
                }
                resetPolicyForm();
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
                  <input value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} placeholder="Reg No (TN 30 ...)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs uppercase" />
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
                <button type="submit" className="flex-1 py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]">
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
          onConfirm={() => {
            if (deletePolicyTarget) {
              if (userRole !== 'owner' && onQueueApproval) {
                onQueueApproval('delete_insurance', deletePolicyTarget.id, {
                  policyId: deletePolicyTarget.id,
                  provider: deletePolicyTarget.provider,
                  ownerName: deletePolicyTarget.ownerName,
                  name: `${deletePolicyTarget.type} · ${deletePolicyTarget.provider}`,
                });
              } else {
                onSavePolicies(policies.filter((x) => x.id !== deletePolicyTarget.id));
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
                      <span className={`w-1.5 h-1.5 rounded-full mt-0.5 ${isSelected ? 'bg-white' : 'bg-[#B87914]'}`} />
                    )}
                  </button>
                );
              })}
            </div>
          </Panel>

          <Panel>
            <SectionHeading title={`Bookings (${visibleBookings.length})`} action={<CalendarIcon className="w-4 h-4 text-[#2F6647]" />} />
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
                          onClick={() => onLogTransportExpense(b)}
                          className="px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] text-[11px] font-semibold text-[#2F6647] hover:bg-[#E9F3ED]"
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
                        className="p-1.5 text-[#535E70] hover:text-[#192231] dark:hover:text-white"
                        aria-label="Edit booking"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteBookingTarget(b)}
                        className="p-1.5 text-[#535E70] hover:text-[#B83B3B]"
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
            onSubmit={(e) => {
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
              if (editingBookingId) {
                onSaveBookings(bookings.map((b) => (b.id === editingBookingId ? entry : b)));
              } else {
                onSaveBookings([...bookings, entry]);
                if (alsoLogExpense && onLogTransportExpense && entry.fare > 0) {
                  onLogTransportExpense(entry);
                }
              }
              resetBookingForm();
            }}
            className="space-y-3"
          >
            <select value={trMode} onChange={(e) => setTrMode(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs">
              {['Train', 'Bus', 'Flight', 'Cab'].map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <input required value={trRoute} onChange={(e) => setTrRoute(e.target.value)} placeholder="Route (e.g. Chennai -> Salem)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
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
              <button type="submit" className="flex-1 py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]">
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
        onConfirm={() => {
          if (deleteBookingTarget) {
            if (userRole !== 'owner' && onQueueApproval) {
              onQueueApproval('delete_transport', deleteBookingTarget.id, {
                bookingId: deleteBookingTarget.id,
                name: `${deleteBookingTarget.mode} · ${deleteBookingTarget.route}`,
              });
            } else {
              onSaveBookings(bookings.filter((x) => x.id !== deleteBookingTarget.id));
            }
          }
          setDeleteBookingTarget(null);
        }}
        onCancel={() => setDeleteBookingTarget(null)}
      />
    </div>
  );
}
