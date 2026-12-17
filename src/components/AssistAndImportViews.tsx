import React, { useMemo, useRef, useState } from 'react';
import { Bell, Calendar, Check, CheckCircle2, Edit3, FileSpreadsheet, MessageSquare, RefreshCw, Send } from 'lucide-react';
import type {
  BondItem,
  BondPaymentDetails,
  ChitFundItem,
  ChitPaymentDetails,
  LedgerSettings,
  LedgerState,
  Loan,
  LoanPaymentDetails,
  MFItem,
  MFSipPaymentDetails,
  Reminder,
  TabKey,
  Transaction,
  WeeklyPlanDay,
} from '../types/ledger';
import {
  bondSchedule,
  buildPayerOptions,
  chitSchedule,
  extractActiveRenewalExpenses,
  fmtDateHuman,
  formatINR,
  formatINRShort,
  formatPaymentMetaNote,
  isCalcTransaction,
  isDailyTaskDoneOn,
  isExpenseOutflow,
  loanSchedule,
  localDateISO,
  mfSchedule,
  monthKey,
  nextDateForMondayIndexedDay,
  reminderDateFor,
  reminderDaysUntil,
  safeAmount,
  todayISO,
  txEffectiveDate,
  uid,
} from '../lib/ledgerMath';
import { ConfirmModal, DuplicateWarningBanner, EmptyState, MetricTile, Panel, SectionHeading } from './ui';
import { BondPaymentForm } from './BondPaymentForm';
import { ChitPaymentForm } from './ChitPaymentForm';
import { LoanPaymentForm } from './LoanPaymentForm';
import { MFSipPaymentForm } from './MFSipPaymentForm';
import { describeTransactionMatch, findDuplicateTransactions } from '../lib/duplicateCheck';
import { apiFetch } from '../lib/apiClient';

// === 1. DAILY ASSIST ===
export function AssistView({
  state,
  goToTab,
  onToggleDailyTask,
  onToggleReminder,
  onRenewTransaction,
  onRecordLoanPayment,
  onRecordMFPayment,
  onRecordChitPayment,
  onRecordBondPayment,
}: {
  state: LedgerState;
  goToTab: (tab: TabKey) => void;
  onToggleDailyTask?: (taskId: string) => Promise<void> | void;
  onToggleReminder?: (reminderId: string) => Promise<void> | void;
  onRenewTransaction?: (tx: Transaction) => void;
  onRecordLoanPayment?: (loan: Loan, payment: number | LoanPaymentDetails) => Promise<void> | void;
  onRecordMFPayment?: (mf: MFItem, details: MFSipPaymentDetails) => Promise<void> | void;
  onRecordChitPayment?: (chit: ChitFundItem, details: ChitPaymentDetails) => Promise<void> | void;
  onRecordBondPayment?: (bond: BondItem, details: BondPaymentDetails) => Promise<void> | void;
}) {
  const [dailyNote, setDailyNote] = useState(() => localStorage.getItem('ledger-daily-note-v2') || '');
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiAnswer, setAiAnswer] = useState('');
  const [aiError, setAiError] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [recordingLoanId, setRecordingLoanId] = useState('');
  const [recordingMfId, setRecordingMfId] = useState('');
  const [recordingChitId, setRecordingChitId] = useState('');
  const [recordingBondId, setRecordingBondId] = useState('');
  const actionSectionRef = useRef<HTMLDivElement | null>(null);

  const today = todayISO();
  const thisMonth = monthKey(today);
  const calcTransactions = state.transactions.filter(isCalcTransaction);
  const todaySpend = calcTransactions
    .filter((t) => isExpenseOutflow(t) && txEffectiveDate(t) === today)
    .reduce((s, t) => s + safeAmount(t.amount), 0);
  const monthSpend = calcTransactions
    .filter((t) => isExpenseOutflow(t) && monthKey(txEffectiveDate(t)) === thisMonth)
    .reduce((s, t) => s + safeAmount(t.amount), 0);

  const openReminders = state.reminders
    .filter((r) => !r.completed)
    .sort((a, b) => reminderDaysUntil(a) - reminderDaysUntil(b));
  const dueRemindersToday = openReminders.filter((r) => {
    const days = reminderDaysUntil(r);
    const leadWindow = Math.max(0, Number(r.remindDaysBefore) || 0);
    return days <= leadWindow;
  });

  const activeRenewals = extractActiveRenewalExpenses(calcTransactions, state.reminders);
  const dueRenewalsToday = activeRenewals.filter(
    (item) => item.meta.isExpired || item.meta.daysLeft <= 0 || item.meta.isCompletingSoon
  );

  const weekdayName = new Date(`${today}T00:00:00`).toLocaleDateString('en-US', { weekday: 'long' });

  // Today's Daily Routine Work (filtered by weekday, sorted chronologically)
  const todayTasks = [...(state.settings.dailyTasks || [])]
    .filter((t) => !t.days?.length || t.days.includes(weekdayName))
    .sort((a, b) => (a.time || '').localeCompare(b.time || '') || (a.order ?? 0) - (b.order ?? 0));
  const doneTasksCount = todayTasks.filter((t) => isDailyTaskDoneOn(t, today)).length;
  const remainingTasksCount = todayTasks.length - doneTasksCount;

  // Loans due today / overdue / inside alert window
  const dueLoansToday = state.loans
    .filter((l) => l.loanStatus !== 'Foreclosed')
    .map((loan) => ({ loan, sched: loanSchedule(loan, state.transactions) }))
    .filter((x) => {
      const leadWindow = Math.max(0, Number(x.loan.remindDaysBefore) || 0);
      return x.sched.balance > 0 && x.sched.dueInDays <= leadWindow;
    })
    .sort((a, b) => a.sched.dueInDays - b.sched.dueInDays);

  // Pending Groceries this month
  const currentGroceries = (state.settings.groceryLists?.[thisMonth] || []).filter((g) => !g.bought);

  // Unpaid Mutual Fund SIPs due today / overdue / inside alert window
  const dueMfSipsToday = state.mfPortfolio
    .filter((m) => m.investmentType === 'SIP' && m.mfStatus !== 'Paused' && m.mfStatus !== 'Closed')
    .map((mf) => ({ mf, sched: mfSchedule(mf, state.transactions) }))
    .filter(({ mf, sched }) => {
      const leadWindow = Math.max(0, Number(mf.remindDaysBefore) || 0);
      return !sched.paidThisMonth && sched.dueInDays <= leadWindow;
    })
    .sort((a, b) => a.sched.dueInDays - b.sched.dueInDays);

  // Unpaid Chit Funds due today / overdue / inside alert window
  const activeChitsWithSchedule = (state.chitFunds || [])
    .filter((c) => c.chitStatus !== 'Paused' && c.chitStatus !== 'Closed')
    .map((chit) => ({ chit, sched: chitSchedule(chit, state.transactions) }))
    .filter(({ sched }) => sched.tenureMonths === 0 || sched.installmentsPaidCount < sched.tenureMonths);

  const dueChitsToday = activeChitsWithSchedule
    .filter(({ chit, sched }) => {
      const leadWindow = Math.max(0, Number(chit.remindDaysBefore) || 0);
      return !sched.paidThisMonth && sched.dueInDays <= leadWindow;
    })
    .sort((a, b) => a.sched.dueInDays - b.sched.dueInDays);

  const upcomingChitReminder = activeChitsWithSchedule
    .filter(({ chit, sched }) => {
      const leadWindow = Math.max(0, Number(chit.remindDaysBefore) || 0);
      return sched.paidThisMonth || sched.dueInDays > leadWindow;
    })
    .sort((a, b) => a.sched.dueInDays - b.sched.dueInDays)[0];

  // Bond interest payouts & maturities due today / inside alert window
  const activeBondsWithSchedule = (state.bonds || [])
    .filter((b) => (b.bondStatus || 'Active') === 'Active')
    .map((bond) => ({ bond, sched: bondSchedule(bond, state.transactions) }));

  const dueBondsToday = activeBondsWithSchedule
    .filter(({ bond, sched }) => {
      const leadWindow = Math.max(0, Number(bond.remindDaysBefore) || 0);
      return !sched.paidThisCycle && (sched.dueInDays <= leadWindow || sched.isMaturedOrMaturingSoon);
    })
    .sort((a, b) => a.sched.dueInDays - b.sched.dueInDays);

  const upcomingBondReminder = activeBondsWithSchedule
    .filter(({ bond, sched }) => {
      const leadWindow = Math.max(0, Number(bond.remindDaysBefore) || 0);
      return sched.paidThisCycle || (sched.dueInDays > leadWindow && !sched.isMaturedOrMaturingSoon);
    })
    .sort((a, b) => a.sched.dueInDays - b.sched.dueInDays)[0];

  const askHouseholdAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiQuestion.trim()) return;
    setAiLoading(true);
    setAiError('');
    try {
      const contextSummary = {
        today,
        weekdayName,
        todaySpend,
        monthSpend,
        todayTasksPending: todayTasks.filter((t) => !isDailyTaskDoneOn(t, today)).map((t) => `${t.time} ${t.title}`),
        dueRemindersToday: dueRemindersToday.map((r) => `${r.title} (${r.dueDate})`),
        dueRenewalsToday: dueRenewalsToday.map((r) => `${r.tx.category} (${r.meta.daysLeft}d left)`),
        dueLoansToday: dueLoansToday.map((x) => `${x.loan.name} (${x.sched.dueInDays <= 0 ? 'due today/overdue' : `in ${x.sched.dueInDays}d`})`),
        dueMfSipsToday: dueMfSipsToday.map((x) => `${x.mf.name} (${x.sched.dueInDays <= 0 ? 'due today/overdue' : `in ${x.sched.dueInDays}d`})`),
        dueChitsToday: dueChitsToday.map((x) => `${x.chit.name} (${x.sched.dueInDays <= 0 ? 'due today/overdue' : `in ${x.sched.dueInDays}d`} · ${formatINR(x.sched.monthlyContribution)})`),
        dueBondsToday: dueBondsToday.map((x) => `${x.bond.name} (${x.sched.dueInDays <= 0 ? 'coupon due/overdue' : `coupon in ${x.sched.dueInDays}d`} · ${formatINR(x.sched.perPayoutInterestNet)} net)`),
        pendingGroceries: currentGroceries.length,
      };
      const res = await apiFetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system:
            'You are a concise, practical personal assistant for daily routines, reminders, renewals, and household action items. Use INR currency formatting. Keep answers grounded in today’s supplied summary and plain language.',
          prompt: `Today's context:\n${JSON.stringify(contextSummary)}\n\nQuestion: ${aiQuestion.trim()}`,
        }),
      });
      const json = (await res.json()) as { text?: string; error?: string };
      if (!res.ok) throw new Error(json.error || `AI request failed (${res.status})`);
      setAiAnswer(json.text || '');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to reach AI assistant');
    } finally {
      setAiLoading(false);
    }
  };

  const todayActionCount = dueLoansToday.length + dueMfSipsToday.length + dueChitsToday.length + dueBondsToday.length;
  const todayRemindersTotal = dueRemindersToday.length + dueRenewalsToday.length;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            {weekdayName} · {fmtDateHuman(today)} · Personal Assistant
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Daily Assist</h1>
        </div>
      </header>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <MetricTile
          label="Today's Routine Work"
          value={`${doneTasksCount} / ${todayTasks.length}`}
          meta={remainingTasksCount === 0 && todayTasks.length > 0 ? 'All routines completed' : `${remainingTasksCount} pending today`}
        />
        <MetricTile
          label="Due Reminders & Renewals"
          value={String(todayRemindersTotal)}
          meta={`${openReminders.length} total open · ${activeRenewals.length} tracked renewals`}
        />
        <MetricTile
          label="Due Action Payments"
          value={String(todayActionCount)}
          meta={`${dueLoansToday.length} EMIs · ${dueMfSipsToday.length} SIPs · ${dueChitsToday.length} Chits · ${dueBondsToday.length} Bonds`}
        />
        <MetricTile
          label="Today's Spend"
          value={formatINR(todaySpend)}
          meta={`This month: ${formatINRShort(monthSpend)}`}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2 space-y-5">
          <SectionHeading
            title="Today's Routine & Action Queue"
            subtitle={`${weekdayName}'s daily routines, due reminders, renewals, and scheduled actions`}
            action={
              <div className="flex items-center gap-3">
                <button type="button" onClick={() => goToTab('dailyWork')} className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap">
                  Manage Daily Work
                </button>
                <button type="button" onClick={() => goToTab('reminders')} className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap">
                  All Reminders ({openReminders.length})
                </button>
              </div>
            }
          />

          {actionError && (
            <div className="px-3 py-2 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373]">
              {actionError}
            </div>
          )}

          {actionNotice && (
            <div
              role="status"
              className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#2F6647]/30 bg-[#E9F3ED] dark:bg-[#142A21] text-xs font-semibold text-[#2F6647] dark:text-[#57B67D]"
            >
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{actionNotice}</span>
            </div>
          )}

          {/* Today's Scheduled Daily Routine Work */}
          <div>
            <h3 className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider mb-2">
              Today&apos;s Daily Routine ({doneTasksCount} / {todayTasks.length})
            </h3>
            {todayTasks.length === 0 ? (
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                No daily work scheduled for {weekdayName}. Add recurring items in Daily Work.
              </p>
            ) : (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                {todayTasks.map((task) => {
                  const done = isDailyTaskDoneOn(task, today);
                  return (
                    <div key={task.id} className="py-2.5 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={async () => {
                            setActionError('');
                            try {
                              await onToggleDailyTask?.(task.id);
                            } catch (err) {
                              setActionError(err instanceof Error ? err.message : 'Failed to update task in Google Sheets.');
                            }
                          }}
                          aria-label={`Toggle ${task.title}`}
                          className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                            done ? 'bg-[#2F6647] border-[#2F6647] text-white' : 'border-[#C8BFAF]'
                          }`}
                        >
                          {done && <Check className="w-3 h-3" />}
                        </button>
                        <div className="min-w-0">
                          <div className={`text-sm ${done ? 'line-through text-[#535E70] dark:text-[#A6B3C6]' : 'font-medium text-[#192231] dark:text-[#EEF2F7]'}`}>
                            {task.title}
                          </div>
                          {task.notes && (
                            <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] truncate">
                              {task.notes}
                            </div>
                          )}
                        </div>
                      </div>
                      <span className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                        {task.period} · {task.time}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Today's Reminders & Renewals */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-[#B87914] dark:text-[#E7A83B]" />
                Reminders &amp; Renewals for Today ({todayRemindersTotal})
              </h3>
              <button
                type="button"
                onClick={() => goToTab('reminders')}
                className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
              >
                Manage Reminders
              </button>
            </div>

            {dueRenewalsToday.length > 0 && (
              <div className="mb-3 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-3 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#535E70] dark:text-[#A6B3C6]">
                  Expense Renewals Due ({dueRenewalsToday.length})
                </div>
                <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                  {dueRenewalsToday.map(({ tx, meta }) => {
                    const statusText = meta.isExpired
                      ? `Expired ${Math.abs(meta.daysLeft)}d ago`
                      : meta.daysLeft === 0
                        ? 'Completes today'
                        : meta.daysLeft === 1
                          ? 'Tomorrow'
                          : `In ${meta.daysLeft}d`;
                    const tone =
                      meta.isExpired || meta.daysLeft === 0
                        ? 'text-[#B83B3B] dark:text-[#EA7373]'
                        : 'text-[#B87914] dark:text-[#E7A83B]';
                    return (
                      <div key={tx.id} className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            {tx.category}
                            {tx.subcategory ? ` · ${tx.subcategory}` : ''} ·{' '}
                            <span className="font-mono-num">{formatINR(tx.amount)}</span>
                          </div>
                          <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                            Period: <span className="font-mono-num">{meta.periodLabel}</span> · Ends{' '}
                            <span className="font-mono-num">{fmtDateHuman(meta.endDate)}</span> ·{' '}
                            <span className={`font-semibold font-mono-num ${tone}`}>{statusText}</span>
                          </div>
                        </div>
                        {onRenewTransaction && (
                          <button
                            type="button"
                            onClick={() => onRenewTransaction(tx)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] whitespace-nowrap shrink-0"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Renew
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {dueRemindersToday.length === 0 && dueRenewalsToday.length === 0 ? (
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                No reminders or renewals due today.
                {openReminders.length > 0 ? ` (${openReminders.length} scheduled for upcoming days)` : ''}
              </p>
            ) : dueRemindersToday.length > 0 ? (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                {dueRemindersToday.map((r) => {
                  const days = reminderDaysUntil(r);
                  const nextDate = reminderDateFor(r);
                  const dueText =
                    days < 0
                      ? `Overdue ${Math.abs(days)}d`
                      : days === 0
                        ? 'Due today'
                        : days === 1
                          ? 'Tomorrow'
                          : `In ${days}d`;
                  const dueTone =
                    days <= 0
                      ? 'text-[#B83B3B] dark:text-[#EA7373] font-semibold'
                      : 'text-[#B87914] dark:text-[#E7A83B] font-semibold';
                  return (
                    <div key={r.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {onToggleReminder && (
                          <button
                            type="button"
                            onClick={async () => {
                              setActionError('');
                              try {
                                await onToggleReminder(r.id);
                              } catch (err) {
                                setActionError(
                                  err instanceof Error ? err.message : 'Failed to update reminder in Google Sheets.'
                                );
                              }
                            }}
                            aria-label={`Mark ${r.title} complete`}
                            className="w-4 h-4 rounded border border-[#C8BFAF] bg-white dark:bg-[#131C2B] hover:border-[#2F6647] flex items-center justify-center shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-[#192231] dark:text-[#EEF2F7] truncate">{r.title}</div>
                          <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                            {r.type} · {r.frequency} · {fmtDateHuman(Number.isNaN(nextDate.getTime()) ? r.dueDate : localDateISO(nextDate))}
                          </div>
                        </div>
                      </div>
                      <span className={`font-mono-num text-xs shrink-0 ${dueTone}`}>{dueText}</span>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>

          {/* Financial Action Work Due Today (Loans, SIPs, Chit Funds & Bonds) */}
          {(dueLoansToday.length > 0 ||
            dueMfSipsToday.length > 0 ||
            dueChitsToday.length > 0 ||
            dueBondsToday.length > 0 ||
            upcomingChitReminder ||
            upcomingBondReminder) && (
            <div ref={actionSectionRef} tabIndex={-1} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 rounded-lg space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider">
                  Action Work Due Today ({todayActionCount})
                </h3>
                {(activeChitsWithSchedule.length > 0 || activeBondsWithSchedule.length > 0) && (
                  <button
                    type="button"
                    onClick={() => goToTab('investments')}
                    className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                  >
                    Manage Bonds &amp; Chits ({activeBondsWithSchedule.length + activeChitsWithSchedule.length})
                  </button>
                )}
              </div>
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                {dueLoansToday.map(({ loan, sched }) => {
                  const isRecording = recordingLoanId === loan.id;
                  return (
                    <div key={loan.id} className="py-2 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <span className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">{loan.name} (EMI)</span>
                          <span
                            className={`ml-2 font-mono-num font-semibold ${
                              sched.dueInDays <= 0
                                ? 'text-[#B83B3B] dark:text-[#EA7373]'
                                : 'text-[#B87914] dark:text-[#E7A83B]'
                            }`}
                          >
                            {sched.dueInDays < 0
                              ? `Overdue ${Math.abs(sched.dueInDays)}d`
                              : sched.dueInDays === 0
                                ? 'Due today'
                                : `In ${sched.dueInDays}d`}{' '}
                            · {formatINR(sched.payment)}
                          </span>
                        </div>
                        {onRecordLoanPayment && (
                          <button
                            type="button"
                            onClick={() => {
                              setActionError('');
                              setRecordingLoanId((curr) => (curr === loan.id ? '' : loan.id));
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white font-semibold whitespace-nowrap shrink-0"
                          >
                            {isRecording ? 'Close' : 'Record Payment'}
                          </button>
                        )}
                      </div>
                      {isRecording && onRecordLoanPayment && (
                        <LoanPaymentForm
                          loan={loan}
                          schedule={sched}
                          settings={state.settings}
                          existingTransactions={state.transactions}
                          userEmail={state.settings.ownerEmail}
                          userRole="owner"
                          compact
                          onSubmit={async (details) => {
                            setActionError('');
                            actionSectionRef.current?.focus({ preventScroll: true });
                            await onRecordLoanPayment(loan, details);
                            setRecordingLoanId('');
                            setActionNotice(`Recorded EMI (${formatINR(details.amount)}) for ${loan.name}`);
                          }}
                          onCancel={() => {
                            actionSectionRef.current?.focus({ preventScroll: true });
                            setRecordingLoanId('');
                          }}
                        />
                      )}
                    </div>
                  );
                })}
                {dueMfSipsToday.map(({ mf, sched }) => {
                  const isRecordingMf = recordingMfId === mf.id;
                  const dueText =
                    sched.dueInDays < 0
                      ? `Overdue ${Math.abs(sched.dueInDays)}d`
                      : sched.dueInDays === 0
                        ? 'Due today'
                        : `In ${sched.dueInDays}d`;
                  return (
                    <div key={mf.id} className="py-2 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <span className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">
                            {mf.name} (SIP)
                          </span>
                          <span
                            className={`ml-2 font-mono-num font-semibold ${
                              sched.dueInDays <= 0
                                ? 'text-[#B83B3B] dark:text-[#EA7373]'
                                : 'text-[#B87914] dark:text-[#E7A83B]'
                            }`}
                          >
                            {dueText} · {formatINR(sched.monthlySip)} / mo
                          </span>
                          {mf.paidBy && (
                            <span className="ml-2 text-[#535E70] dark:text-[#A6B3C6]">
                              · {mf.paidBy}
                            </span>
                          )}
                        </div>
                        {onRecordMFPayment && (
                          <button
                            type="button"
                            onClick={() => {
                              setActionError('');
                              setRecordingMfId((curr) => (curr === mf.id ? '' : mf.id));
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white font-semibold whitespace-nowrap shrink-0"
                          >
                            {isRecordingMf ? 'Close' : 'Record SIP'}
                          </button>
                        )}
                      </div>
                      {isRecordingMf && onRecordMFPayment && (
                        <MFSipPaymentForm
                          mf={mf}
                          schedule={sched}
                          settings={state.settings}
                          existingTransactions={state.transactions}
                          userEmail={state.settings.ownerEmail}
                          userRole="owner"
                          compact
                          onSubmit={async (details) => {
                            setActionError('');
                            actionSectionRef.current?.focus({ preventScroll: true });
                            await onRecordMFPayment(mf, details);
                            setRecordingMfId('');
                            setActionNotice(`Recorded ${details.category} (${formatINR(details.amount)}) for ${mf.name}`);
                          }}
                          onCancel={() => {
                            actionSectionRef.current?.focus({ preventScroll: true });
                            setRecordingMfId('');
                          }}
                        />
                      )}
                    </div>
                  );
                })}
                {dueChitsToday.map(({ chit, sched }) => {
                  const isRecordingChit = recordingChitId === chit.id;
                  const dueText =
                    sched.dueInDays < 0
                      ? `Overdue ${Math.abs(sched.dueInDays)}d`
                      : sched.dueInDays === 0
                        ? 'Due today'
                        : `In ${sched.dueInDays}d`;
                  return (
                    <div key={chit.id} className="py-2 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <span className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">
                            {chit.name} (Chit Fund)
                          </span>
                          <span
                            className={`ml-2 font-mono-num font-semibold ${
                              sched.dueInDays <= 0
                                ? 'text-[#B83B3B] dark:text-[#EA7373]'
                                : 'text-[#B87914] dark:text-[#E7A83B]'
                            }`}
                          >
                            {dueText} · {formatINR(sched.monthlyContribution)} / mo
                          </span>
                          {(chit.organizer || chit.paidBy) && (
                            <span className="ml-2 text-[#535E70] dark:text-[#A6B3C6]">
                              · {[chit.organizer, chit.paidBy].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </div>
                        {onRecordChitPayment && (
                          <button
                            type="button"
                            onClick={() => {
                              setActionError('');
                              setRecordingChitId((curr) => (curr === chit.id ? '' : chit.id));
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white font-semibold whitespace-nowrap shrink-0"
                          >
                            {isRecordingChit ? 'Close' : 'Record Chit'}
                          </button>
                        )}
                      </div>
                      {isRecordingChit && onRecordChitPayment && (
                        <ChitPaymentForm
                          chit={chit}
                          schedule={sched}
                          settings={state.settings}
                          existingTransactions={state.transactions}
                          userEmail={state.settings.ownerEmail}
                          userRole="owner"
                          compact
                          onSubmit={async (details) => {
                            setActionError('');
                            actionSectionRef.current?.focus({ preventScroll: true });
                            await onRecordChitPayment(chit, details);
                            setRecordingChitId('');
                            setActionNotice(
                              `Recorded ${details.category} (${formatINR(details.amount)}) for ${chit.name}`
                            );
                          }}
                          onCancel={() => {
                            actionSectionRef.current?.focus({ preventScroll: true });
                            setRecordingChitId('');
                          }}
                        />
                      )}
                    </div>
                  );
                })}
                {dueBondsToday.map(({ bond, sched }) => {
                  const isRecordingBond = recordingBondId === bond.id;
                  const dueText =
                    sched.dueInDays < 0
                      ? `Overdue ${Math.abs(sched.dueInDays)}d`
                      : sched.dueInDays === 0
                        ? 'Coupon due today'
                        : `Coupon in ${sched.dueInDays}d`;
                  return (
                    <div key={bond.id} className="py-2 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <span className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">
                            {bond.name} (Bond Interest)
                          </span>
                          <span
                            className={`ml-2 font-mono-num font-semibold ${
                              sched.dueInDays <= 0
                                ? 'text-[#2F6647] dark:text-[#57B67D]'
                                : 'text-[#B87914] dark:text-[#E7A83B]'
                            }`}
                          >
                            {dueText} · {formatINR(sched.perPayoutInterestNet)} net
                          </span>
                          {sched.isMaturedOrMaturingSoon && bond.maturityDate && (
                            <span className="ml-2 font-mono-num font-semibold text-[#B87914] dark:text-[#E7A83B]">
                              · Maturity {fmtDateHuman(bond.maturityDate)}
                            </span>
                          )}
                          {(bond.issuer || bond.paidBy) && (
                            <span className="ml-2 text-[#535E70] dark:text-[#A6B3C6]">
                              · {[bond.issuer, bond.payoutFrequency, bond.paidBy].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </div>
                        {onRecordBondPayment && (
                          <button
                            type="button"
                            onClick={() => {
                              setActionError('');
                              setRecordingBondId((curr) => (curr === bond.id ? '' : bond.id));
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#2F6647] text-white font-semibold whitespace-nowrap shrink-0"
                          >
                            {isRecordingBond ? 'Close' : 'Record Interest'}
                          </button>
                        )}
                      </div>
                      {isRecordingBond && onRecordBondPayment && (
                        <BondPaymentForm
                          bond={bond}
                          schedule={sched}
                          settings={state.settings}
                          existingTransactions={state.transactions}
                          userEmail={state.settings.ownerEmail}
                          userRole="owner"
                          compact
                          onSubmit={async (details) => {
                            setActionError('');
                            actionSectionRef.current?.focus({ preventScroll: true });
                            await onRecordBondPayment(bond, details);
                            setRecordingBondId('');
                            setActionNotice(
                              `Recorded ${details.category} (${formatINR(details.amount)}) for ${bond.name}`
                            );
                          }}
                          onCancel={() => {
                            actionSectionRef.current?.focus({ preventScroll: true });
                            setRecordingBondId('');
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
              {dueChitsToday.length === 0 && upcomingChitReminder && (
                <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] pt-1">
                  Next Chit Reminder: <strong className="text-[#192231] dark:text-[#EEF2F7]">{upcomingChitReminder.chit.name}</strong> ·{' '}
                  <span className="font-mono-num">{formatINR(upcomingChitReminder.sched.monthlyContribution)}</span> due{' '}
                  <span className="font-mono-num">{fmtDateHuman(localDateISO(upcomingChitReminder.sched.nextDue))}</span>
                  {upcomingChitReminder.sched.paidThisMonth ? ' (Paid this month)' : ''}
                </p>
              )}
              {dueBondsToday.length === 0 && upcomingBondReminder && (
                <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] pt-0.5">
                  Next Bond Coupon: <strong className="text-[#192231] dark:text-[#EEF2F7]">{upcomingBondReminder.bond.name}</strong> ·{' '}
                  <span className="font-mono-num">{formatINR(upcomingBondReminder.sched.perPayoutInterestNet)}</span> net on{' '}
                  <span className="font-mono-num">{fmtDateHuman(localDateISO(upcomingBondReminder.sched.nextDue))}</span>
                  {upcomingBondReminder.sched.paidThisCycle ? ' (Received this cycle)' : ''}
                </p>
              )}
            </div>
          )}

          <div className="pt-4 border-t border-[#EFE9DC] dark:border-[#27354A]">
            <div className="flex items-center gap-2 mb-2">
              <MessageSquare className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />
              <h3 className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">Ask Household AI</h3>
            </div>
            <form onSubmit={askHouseholdAi} className="flex gap-2">
              <input
                type="text"
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                placeholder="Ask about spending pace, upcoming loan dues, or grocery planning..."
                className="flex-1 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
              />
              <button
                type="submit"
                disabled={aiLoading}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                {aiLoading ? 'Thinking...' : 'Ask'}
              </button>
            </form>
            {aiError && <p className="text-xs text-[#B83B3B] dark:text-[#EA7373] mt-2">{aiError}</p>}
            {aiAnswer && (
              <div className="mt-3 p-3.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-sm text-[#192231] dark:text-[#EEF2F7] whitespace-pre-wrap leading-relaxed">
                {aiAnswer}
              </div>
            )}
          </div>
        </Panel>

        <Panel className="h-fit">
          <SectionHeading title="Daily Scratchpad" subtitle="Saved locally on this device" />
          <textarea
            rows={8}
            value={dailyNote}
            onChange={(e) => {
              const next = e.target.value;
              setDailyNote(next);
              localStorage.setItem('ledger-daily-note-v2', next);
            }}
            placeholder="Write focus priorities, errands, or evening check-ins..."
            className="w-full px-3 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm leading-relaxed"
          />
          <div className="grid grid-cols-2 gap-2 mt-4">
            <button type="button" onClick={() => goToTab('add')} className="py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold">
              Log Entry
            </button>
            <button type="button" onClick={() => goToTab('groceryList')} className="py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
              Grocery List
            </button>
            <button type="button" onClick={() => goToTab('dailyWork')} className="py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
              Daily Work
            </button>
            <button type="button" onClick={() => goToTab('reminders')} className="py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
              Reminders
            </button>
          </div>
        </Panel>
      </div>
    </div>
  );
}

const DAYS_OF_WEEK: WeeklyPlanDay['day'][] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

function normalizeWeekScaffold(rows: WeeklyPlanDay[]): WeeklyPlanDay[] {
  return DAYS_OF_WEEK.map((day) => {
    const existing = rows.find((r) => r.day === day);
    return existing || { day, morning: '', midday: '', evening: '', prepNote: '' };
  });
}

// === 2. WEEKLY PLANNER (Editable Diet + Workout Plans + Fixed Monday=0 -> Sunday=0 Weekday Alignment) ===
export function WeeklyPlannerView({
  dietPlan = [],
  workPlan = [],
  onSaveWeeklyPlans,
  onScheduleReminders,
}: {
  dietPlan?: WeeklyPlanDay[];
  workPlan?: WeeklyPlanDay[];
  onSaveWeeklyPlans?: (nextDiet: WeeklyPlanDay[], nextWork: WeeklyPlanDay[]) => Promise<void> | void;
  onScheduleReminders: (items: Reminder[]) => Promise<void> | void;
}) {
  const [planTab, setPlanTab] = useState<'all' | 'diet' | 'workout'>('all');
  const [scheduledToast, setScheduledToast] = useState('');
  const [plannerErr, setPlannerErr] = useState('');
  const [editingDay, setEditingDay] = useState<string>('');
  const [dMorning, setDMorning] = useState('');
  const [dMidday, setDMidday] = useState('');
  const [dEvening, setDEvening] = useState('');
  const [dPrep, setDPrep] = useState('');
  const [wMorning, setWMorning] = useState('');
  const [wMidday, setWMidday] = useState('');
  const [wEvening, setWEvening] = useState('');

  const activeDiet = normalizeWeekScaffold(dietPlan);
  const activeWork = normalizeWeekScaffold(workPlan);

  const handleSchedulePrep = async () => {
    setPlannerErr('');
    const configuredDays = activeDiet
      .map((plan, index) => ({ plan, index }))
      .filter(({ plan }) => Boolean((plan.prepNote || plan.morning).trim()));
    if (configuredDays.length === 0) {
      setPlannerErr('Add meal or prep notes to at least one day before scheduling reminders.');
      return;
    }
    const newReminders: Reminder[] = configuredDays.map(({ plan, index }) => ({
      id: uid(),
      title: `${plan.day} meal prep: ${(plan.prepNote || plan.morning).trim()}`,
      type: 'Other',
      dueDate: nextDateForMondayIndexedDay(index),
      frequency: 'Weekly',
      priority: 'Low',
      remindDaysBefore: 0,
      notes: 'Scheduled from Weekly Diet & Workout (aligned Monday–Sunday)',
      completed: false,
      status: 'active',
      version: 1,
    }));
    try {
      await onScheduleReminders(newReminders);
      setScheduledToast(`Scheduled ${newReminders.length} weekly meal prep reminders with exact weekday dates.`);
      window.setTimeout(() => setScheduledToast(''), 4000);
    } catch (err) {
      setPlannerErr(err instanceof Error ? err.message : 'Failed to schedule prep reminders in Google Sheets.');
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Editable 7-Day Weekly Diet &amp; Weekly Workout Schedule</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Weekly Diet &amp; Workout</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg gap-1">
            {(
              [
                { id: 'all', label: 'Both' },
                { id: 'diet', label: 'Weekly diet' },
                { id: 'workout', label: 'Weekly workout' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPlanTab(opt.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  planTab === opt.id
                    ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                    : 'text-[#535E70] dark:text-[#A6B3C6]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleSchedulePrep}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] whitespace-nowrap"
          >
            <Calendar className="w-3.5 h-3.5" />
            Schedule Prep Reminders
          </button>
        </div>
      </header>

      {plannerErr && (
        <div className="px-4 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373]">
          {plannerErr}
        </div>
      )}

      {scheduledToast && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#2F6647]/10 dark:bg-[#142A21] text-[#2F6647] dark:text-[#57B67D] text-xs font-semibold">
          <Check className="w-4 h-4" />
          <span>{scheduledToast}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {activeDiet.map((diet, idx) => {
          const workout = activeWork[idx];
          const nextDate = nextDateForMondayIndexedDay(idx);
          const isEditing = editingDay === diet.day;
          const hasDiet = Boolean(diet.morning || diet.midday || diet.evening || diet.prepNote);
          const hasWorkout = Boolean(workout?.morning || workout?.midday || workout?.evening);
          const showDiet = planTab !== 'workout';
          const showWorkout = planTab !== 'diet';
          return (
            <Panel key={diet.day}>
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h3 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">{diet.day}</h3>
                  <span className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6]">Next: {fmtDateHuman(nextDate)}</span>
                </div>
                {onSaveWeeklyPlans && !isEditing && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDay(diet.day);
                      setDMorning(diet.morning);
                      setDMidday(diet.midday);
                      setDEvening(diet.evening);
                      setDPrep(diet.prepNote || '');
                      setWMorning(workout?.morning || '');
                      setWMidday(workout?.midday || '');
                      setWEvening(workout?.evening || '');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#2F6647] dark:text-[#57B67D]"
                  >
                    <Edit3 className="w-3 h-3" /> Edit
                  </button>
                )}
              </div>

              {isEditing ? (
                <div className="space-y-2 text-xs">
                  {showDiet && (
                    <>
                      <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Weekly diet</div>
                      <input value={dMorning} onChange={(e) => setDMorning(e.target.value)} placeholder="Morning meal" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                      <input value={dMidday} onChange={(e) => setDMidday(e.target.value)} placeholder="Midday meal" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                      <input value={dEvening} onChange={(e) => setDEvening(e.target.value)} placeholder="Evening meal" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                      <input value={dPrep} onChange={(e) => setDPrep(e.target.value)} placeholder="Prep note" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                    </>
                  )}
                  {showWorkout && (
                    <>
                      <div className={`font-semibold text-[#192231] dark:text-[#EEF2F7] ${showDiet ? 'pt-1' : ''}`}>Weekly workout</div>
                      <input value={wMorning} onChange={(e) => setWMorning(e.target.value)} placeholder="Morning movement" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                      <input value={wMidday} onChange={(e) => setWMidday(e.target.value)} placeholder="Midday mobility" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                      <input value={wEvening} onChange={(e) => setWEvening(e.target.value)} placeholder="Evening training" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                    </>
                  )}
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={async () => {
                        setPlannerErr('');
                        if (onSaveWeeklyPlans) {
                          try {
                            await onSaveWeeklyPlans(
                              activeDiet.map((x) =>
                                x.day === diet.day
                                  ? { ...x, morning: dMorning.trim(), midday: dMidday.trim(), evening: dEvening.trim(), prepNote: dPrep.trim() }
                                  : x
                              ),
                              activeWork.map((x) =>
                                x.day === diet.day
                                  ? { ...x, morning: wMorning.trim(), midday: wMidday.trim(), evening: wEvening.trim() }
                                  : x
                              )
                            );
                            setEditingDay('');
                          } catch (err) {
                            setPlannerErr(err instanceof Error ? err.message : 'Failed to save day to Google Sheets.');
                          }
                        } else {
                          setEditingDay('');
                        }
                      }}
                      className="px-3.5 py-1.5 rounded bg-[#2F6647] text-white font-semibold"
                    >
                      Save Day
                    </button>
                    <button type="button" onClick={() => setEditingDay('')} className="px-3 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A]">
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                  {(showDiet && !showWorkout && !hasDiet) ||
                  (showWorkout && !showDiet && !hasWorkout) ||
                  (showDiet && showWorkout && !hasDiet && !hasWorkout) ? (
                    <p>
                      No {planTab === 'diet' ? 'diet plan' : planTab === 'workout' ? 'workout plan' : 'meals or workout'} configured yet. Click Edit to add {diet.day}&apos;s plan.
                    </p>
                  ) : (
                    <>
                      {showDiet && hasDiet && (
                        <>
                          <p><strong className="text-[#192231] dark:text-[#EEF2F7]">Morning:</strong> {diet.morning || '—'}</p>
                          <p><strong className="text-[#192231] dark:text-[#EEF2F7]">Midday:</strong> {diet.midday || '—'}</p>
                          <p><strong className="text-[#192231] dark:text-[#EEF2F7]">Evening:</strong> {diet.evening || '—'}</p>
                          {diet.prepNote && <p><strong className="text-[#B87914] dark:text-[#E7A83B]">Prep:</strong> {diet.prepNote}</p>}
                        </>
                      )}
                      {showWorkout && hasWorkout && (
                        <div className={showDiet && hasDiet ? 'pt-1.5 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-1' : 'space-y-1'}>
                          {planTab === 'workout' ? (
                            <>
                              <p><strong className="text-[#2F6647] dark:text-[#57B67D]">Morning:</strong> {workout.morning || '—'}</p>
                              <p><strong className="text-[#2F6647] dark:text-[#57B67D]">Midday:</strong> {workout.midday || '—'}</p>
                              <p><strong className="text-[#2F6647] dark:text-[#57B67D]">Evening:</strong> {workout.evening || '—'}</p>
                            </>
                          ) : (
                            <p>
                              <strong className="text-[#2F6647] dark:text-[#57B67D]">Workout:</strong> {[workout.morning, workout.midday, workout.evening].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </Panel>
          );
        })}
      </div>
    </div>
  );
}

// === 3. IMPORT STATEMENT (Clean CSV / Tabular Parser) ===
export function ImportStatementView({
  banks = [],
  settings,
  transactions = [],
  userEmail,
  onImportTransactions,
}: {
  banks?: string[];
  settings?: LedgerSettings;
  transactions?: Transaction[];
  userEmail: string;
  onImportTransactions: (txs: Transaction[]) => Promise<void> | void;
}) {
  const [rawText, setRawText] = useState('');
  const [paymentMethod, setPaymentMethod] = useState(banks[0] || '');
  const payerOptions = useMemo(() => buildPayerOptions(settings, userEmail), [settings, userEmail]);
  const [paidBy, setPaidBy] = useState(payerOptions[0] || 'Household / Joint');
  const [drafts, setDrafts] = useState<Transaction[]>([]);
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [confirmDupImport, setConfirmDupImport] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [importErr, setImportErr] = useState('');

  const annotatedDrafts = useMemo(() => {
    const seenInFile = new Map<string, number>();
    return drafts.map((d, idx) => {
      const ledgerMatches = findDuplicateTransactions(
        {
          date: d.date,
          type: d.type,
          category: d.category,
          subcategory: d.subcategory,
          amount: d.amount,
          paymentMethod: d.paymentMethod,
        },
        transactions,
        { looseCategoryMatch: true, dateWindowDays: 0 }
      );
      const sig = `${d.date}|${d.type}|${Number(d.amount).toFixed(2)}|${(d.subcategory || '').trim().toLowerCase()}`;
      const prevRow = seenInFile.get(sig);
      if (prevRow === undefined) {
        seenInFile.set(sig, idx + 1);
      }
      const inFileDuplicate = prevRow !== undefined;
      const isDuplicate = ledgerMatches.length > 0 || inFileDuplicate;
      const reasons: string[] = [];
      if (ledgerMatches.length > 0) {
        reasons.push(`Matches ledger: ${describeTransactionMatch(ledgerMatches[0])}`);
      }
      if (inFileDuplicate) {
        reasons.push(`Repeats row #${prevRow} in this file`);
      }
      return {
        tx: d,
        isDuplicate,
        reasons,
      };
    });
  }, [drafts, transactions]);

  const duplicateRows = useMemo(
    () => annotatedDrafts.filter((row) => row.isDuplicate),
    [annotatedDrafts]
  );

  const selectedDrafts = useMemo(
    () => annotatedDrafts.filter((row) => !excludedIds.has(row.tx.id)),
    [annotatedDrafts, excludedIds]
  );

  const selectedDuplicateCount = useMemo(
    () => selectedDrafts.filter((row) => row.isDuplicate).length,
    [selectedDrafts]
  );

  const parseStatementText = (text: string) => {
    setImportErr('');
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const splitRow = (line: string) =>
      line.includes(',')
        ? line.split(',').map((c) => c.replace(/^"|"$/g, '').trim())
        : line.split(/\t+/).map((c) => c.trim());

    const headerCols = lines.length > 0 ? splitRow(lines[0]).map((h) => h.toLowerCase()) : [];
    const hasHeader =
      headerCols.some((h) => /date/.test(h)) &&
      headerCols.some((h) => /debit|credit|withdrawal|deposit|amount|price|amt|value/.test(h));
    const debitColIdx = hasHeader ? headerCols.findIndex((h) => /debit|withdrawal|dr\b/.test(h)) : -1;
    const creditColIdx = hasHeader ? headerCols.findIndex((h) => /credit|deposit|cr\b/.test(h)) : -1;
    const descColIdx = hasHeader
      ? headerCols.findIndex((h) => /desc|narration|particular|remark|detail/.test(h))
      : -1;
    const balanceColIdx = hasHeader ? headerCols.findIndex((h) => /balance|closing/.test(h)) : -1;

    const parsed: Transaction[] = [];
    const dataLines = hasHeader ? lines.slice(1) : lines;

    for (const line of dataLines) {
      const cols = splitRow(line);
      if (cols.length < 3) continue;
      const dateIdx = cols.findIndex((c) => /\d{4}-\d{2}-\d{2}|\d{2}[/-]\d{2}[/-]\d{4}/.test(c));
      if (dateIdx === -1) continue;
      const rawDate = cols[dateIdx];
      let isoDate = todayISO();
      if (/^\d{4}-\d{2}-\d{2}/.test(rawDate)) {
        isoDate = rawDate.slice(0, 10);
      } else {
        const m = rawDate.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
        if (m) isoDate = `${m[3]}-${m[2]}-${m[1]}`;
      }

      const toNum = (raw?: string) => {
        if (!raw) return NaN;
        const cleaned = raw
          .replace(/^(?:rs\.?|inr)\s*/i, '')
          .replace(/[₹$€£,\s]/g, '')
          .replace(/\b(cr|dr)\b/gi, '');
        return cleaned ? Number(cleaned) : NaN;
      };

      let amount = 0;
      let isIncome = false;

      if (debitColIdx >= 0 || creditColIdx >= 0) {
        const debitVal = debitColIdx >= 0 ? Math.abs(toNum(cols[debitColIdx]) || 0) : 0;
        const creditVal = creditColIdx >= 0 ? Math.abs(toNum(cols[creditColIdx]) || 0) : 0;
        if (creditVal > 0 && debitVal === 0) {
          amount = creditVal;
          isIncome = true;
        } else if (debitVal > 0) {
          amount = debitVal;
          isIncome = false;
        }
      }

      if (amount <= 0) {
        const numericCols = cols
          .map((c, idx) => ({ idx, num: toNum(c), raw: c }))
          .filter((x) => x.idx !== dateIdx && x.idx !== balanceColIdx && Number.isFinite(x.num) && x.num !== 0);
        if (numericCols.length === 0) continue;
        const val = numericCols[0].num;
        amount = Math.abs(val);
        isIncome = (val > 0 && /credit|salary|interest|refund|cr\b/i.test(line)) || /\bcr\b/i.test(numericCols[0].raw);
      }

      const desc =
        (descColIdx >= 0 && cols[descColIdx]) ||
        cols.find((c, i) => i !== dateIdx && !Number.isFinite(toNum(c))) ||
        'Imported entry';

      const pm = paymentMethod.trim() || 'Cash';
      parsed.push({
        id: uid(),
        date: isoDate,
        type: isIncome ? 'Income' : 'Expense',
        category: isIncome ? 'Other Income' : 'Miscellaneous',
        subcategory: desc.slice(0, 60),
        paymentMethod: pm,
        amount,
        notes: formatPaymentMetaNote({
          paidBy,
          paymentMethod: pm,
          notes: 'Imported from bank statement',
        }),
        addedBy: userEmail,
        timestamp: new Date().toISOString(),
        approvalStatus: 'approved',
        visibility: 'Household',
        status: 'active',
        version: 1,
      });
    }

    setDrafts(parsed);
    setExcludedIds(new Set());
    setStatusMsg(parsed.length > 0 ? `Parsed ${parsed.length} rows ready for review.` : 'No valid dated rows found. Expected CSV columns: Date, Description, Amount.');
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawText(text);
    parseStatementText(text);
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Bank CSV / Statement Batch Loader</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Import Statement</h1>
      </header>

      <Panel>
        <SectionHeading
          title="Upload CSV or Paste Rows"
          subtitle="Supports YYYY-MM-DD or DD/MM/YYYY dated rows with amount and description"
          action={<FileSpreadsheet className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
        />
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="file"
              accept=".csv,.txt"
              onChange={handleFile}
              className="text-xs text-[#535E70] dark:text-[#A6B3C6] file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:bg-[#192231] dark:file:bg-[#2F6647] file:text-white file:text-xs file:font-semibold"
            />
            <input
              type="text"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              placeholder="Account / Card name (e.g. HDFC Bank)"
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
            />
            <select
              value={paidBy}
              onChange={(e) => setPaidBy(e.target.value)}
              aria-label="Paid By"
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
            >
              {payerOptions.map((p) => (
                <option key={p} value={p}>
                  Paid by: {p}
                </option>
              ))}
            </select>
          </div>

          <textarea
            rows={5}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={'2026-12-01, Grocery Store, -1450\n2026-12-02, Salary Credit, 72000'}
            className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs"
          />

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => parseStatementText(rawText)}
              className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
            >
              Parse Preview
            </button>
            {drafts.length > 0 && (
              <>
                {duplicateRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setExcludedIds(new Set(duplicateRows.map((row) => row.tx.id)))
                    }
                    className="px-4 py-2 rounded-lg border border-[#B87914]/45 bg-[#FDF5E6] dark:bg-[#2C2212] text-xs font-semibold text-[#7A4E0B] dark:text-[#F4C46D]"
                  >
                    Skip All Duplicates ({duplicateRows.length})
                  </button>
                )}
                <button
                  type="button"
                  disabled={selectedDrafts.length === 0}
                  onClick={async () => {
                    if (selectedDrafts.length === 0) return;
                    if (selectedDuplicateCount > 0) {
                      setConfirmDupImport(true);
                      return;
                    }
                    setImportErr('');
                    try {
                      const taggedDrafts = selectedDrafts.map(({ tx: d }) => ({
                        ...d,
                        notes: formatPaymentMetaNote({
                          paidBy,
                          paymentMethod: d.paymentMethod,
                          notes: 'Imported from bank statement',
                        }),
                      }));
                      await onImportTransactions(taggedDrafts);
                      setStatusMsg(`Imported ${taggedDrafts.length} transactions into Google Sheets.`);
                      setDrafts([]);
                      setExcludedIds(new Set());
                      setRawText('');
                    } catch (err) {
                      setImportErr(err instanceof Error ? err.message : 'Failed to import transactions to Google Sheets.');
                    }
                  }}
                  className="px-5 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-50"
                >
                  Confirm Import ({selectedDrafts.length})
                </button>
              </>
            )}
          </div>
          {importErr && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">{importErr}</p>}
          {statusMsg && <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">{statusMsg}</p>}
          {duplicateRows.length > 0 && (
            <DuplicateWarningBanner
              matches={duplicateRows.map((r) => `${fmtDateHuman(r.tx.date)} · ${r.tx.subcategory} · ${formatINR(r.tx.amount)} (${r.reasons[0]})`)}
              title={`${duplicateRows.length} Possible Duplicate Row${duplicateRows.length === 1 ? '' : 's'} Detected`}
              subtitle="Review highlighted rows below or click Skip All Duplicates before importing:"
            />
          )}
        </div>

        {drafts.length > 0 ? (
          <div className="mt-5 pt-4 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-1.5">
            {annotatedDrafts.slice(0, 25).map(({ tx: d, isDuplicate, reasons }) => {
              const skipped = excludedIds.has(d.id);
              return (
                <div
                  key={d.id}
                  className={`px-3 py-2 rounded-lg border flex items-center justify-between gap-3 text-xs ${
                    skipped
                      ? 'border-[#EFE9DC] dark:border-[#27354A] opacity-55 bg-[#FAF8F3]/60 dark:bg-[#1A2538]/40'
                      : isDuplicate
                        ? 'border-[#B87914]/45 bg-[#FDF5E6]/75 dark:bg-[#2C2212]/75'
                        : 'border-[#EFE9DC] dark:border-[#27354A] bg-transparent'
                  }`}
                >
                  <label className="flex items-start gap-2.5 min-w-0 cursor-pointer flex-1">
                    <input
                      type="checkbox"
                      checked={!skipped}
                      onChange={() =>
                        setExcludedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(d.id)) next.delete(d.id);
                          else next.add(d.id);
                          return next;
                        })
                      }
                      className="mt-0.5 accent-[#2F6647]"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-[#192231] dark:text-[#EEF2F7]">
                        <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">{fmtDateHuman(d.date)}</span>
                        <span>·</span>
                        <span className="truncate font-medium">{d.subcategory} ({d.type})</span>
                        {isDuplicate && (
                          <span className="px-1.5 py-0.5 rounded bg-[#B87914]/15 text-[10px] font-semibold text-[#7A4E0B] dark:text-[#F4C46D]">
                            Possible Duplicate
                          </span>
                        )}
                      </div>
                      {isDuplicate && reasons.length > 0 && (
                        <div className="text-[11px] text-[#7A4E0B] dark:text-[#F4C46D] mt-0.5 truncate">
                          {reasons.join(' · ')}
                        </div>
                      )}
                    </div>
                  </label>
                  <span
                    className={`font-mono-num font-semibold shrink-0 whitespace-nowrap ${
                      d.type === 'Income'
                        ? 'text-[#2F6647] dark:text-[#57B67D]'
                        : 'text-[#B83B3B] dark:text-[#EA7373]'
                    }`}
                  >
                    {d.type === 'Income' ? '+' : '-'}
                    {formatINR(d.amount)}
                  </span>
                </div>
              );
            })}
            {drafts.length > 25 && (
              <div className="pt-2 text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                Showing first 25 of {drafts.length} parsed entries.
              </div>
            )}
          </div>
        ) : (
          !statusMsg && (
            <div className="mt-5">
              <EmptyState title="Ready for CSV import" description="Select a bank statement CSV file or paste rows above to preview entries before importing." />
            </div>
          )
        )}
      </Panel>

      <ConfirmModal
        open={confirmDupImport}
        tone="warn"
        title="Possible Duplicate Rows in Import"
        message={`${selectedDuplicateCount} selected statement row${selectedDuplicateCount === 1 ? ' matches' : 's match'} existing ledger entries or repeat another row in this file.\n\nImport all ${selectedDrafts.length} selected transactions anyway, or cancel to skip duplicates?`}
        confirmLabel={`Import ${selectedDrafts.length} Anyway`}
        cancelLabel="Cancel & Review"
        onCancel={() => setConfirmDupImport(false)}
        onConfirm={async () => {
          setConfirmDupImport(false);
          setImportErr('');
          try {
            const taggedDrafts = selectedDrafts.map(({ tx: d }) => ({
              ...d,
              notes: formatPaymentMetaNote({
                paidBy,
                paymentMethod: d.paymentMethod,
                notes: 'Imported from bank statement',
              }),
            }));
            await onImportTransactions(taggedDrafts);
            setStatusMsg(`Imported ${taggedDrafts.length} transactions into Google Sheets.`);
            setDrafts([]);
            setExcludedIds(new Set());
            setRawText('');
          } catch (err) {
            setImportErr(err instanceof Error ? err.message : 'Failed to import transactions to Google Sheets.');
          }
        }}
      />
    </div>
  );
}
