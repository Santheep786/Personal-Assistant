import React, { useMemo, useState } from 'react';
import { Calendar, Check, Edit3, FileSpreadsheet, MessageSquare, Send } from 'lucide-react';
import type {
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
  buildPayerOptions,
  fmtDateHuman,
  formatINR,
  formatINRShort,
  formatPaymentMetaNote,
  isCalcTransaction,
  isDailyTaskDoneOn,
  isExpenseOutflow,
  loanSchedule,
  mfSchedule,
  monthKey,
  nextDateForMondayIndexedDay,
  reminderDaysUntil,
  todayISO,
  uid,
} from '../lib/ledgerMath';
import { EmptyState, MetricTile, Panel, SectionHeading } from './ui';
import { LoanPaymentForm } from './LoanPaymentForm';
import { MFSipPaymentForm } from './MFSipPaymentForm';

type AssistMode = 'Morning' | 'Focus' | 'Evening' | 'Weekly diet' | 'Weekly workout';

// === 1. DAILY ASSIST ===
export function AssistView({
  state,
  goToTab,
  onToggleDailyTask,
  onRecordLoanPayment,
  onRecordMFPayment,
}: {
  state: LedgerState;
  goToTab: (tab: TabKey) => void;
  onToggleDailyTask?: (taskId: string) => Promise<void> | void;
  onRecordLoanPayment?: (loan: Loan, payment: number | LoanPaymentDetails) => Promise<void> | void;
  onRecordMFPayment?: (mf: MFItem, details: MFSipPaymentDetails) => Promise<void> | void;
}) {
  const [mode, setMode] = useState<AssistMode>('Morning');
  const [dailyNote, setDailyNote] = useState(() => localStorage.getItem('ledger-daily-note-v2') || '');
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiAnswer, setAiAnswer] = useState('');
  const [aiError, setAiError] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [actionError, setActionError] = useState('');
  const [recordingLoanId, setRecordingLoanId] = useState('');
  const [recordingMfId, setRecordingMfId] = useState('');

  const today = todayISO();
  const thisMonth = monthKey(today);
  const calcTransactions = state.transactions.filter(isCalcTransaction);
  const todaySpend = calcTransactions
    .filter((t) => isExpenseOutflow(t) && t.date === today)
    .reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const monthSpend = calcTransactions
    .filter((t) => isExpenseOutflow(t) && monthKey(t.date) === thisMonth)
    .reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const openReminders = state.reminders
    .filter((r) => !r.completed)
    .sort((a, b) => reminderDaysUntil(a) - reminderDaysUntil(b));

  const weekdayName = new Date(`${today}T00:00:00`).toLocaleDateString('en-US', { weekday: 'long' });
  const dietWeek = state.settings.weeklyDietPlan || [];
  const workWeek = state.settings.weeklyWorkPlan || [];
  const dietPlan = dietWeek.find((d) => d.day === weekdayName);
  const workoutPlan = workWeek.find((d) => d.day === weekdayName);

  // Today's Daily Tasks (filtered by weekday)
  const todayTasks = [...(state.settings.dailyTasks || [])]
    .filter((t) => !t.days?.length || t.days.includes(weekdayName))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  // Loans due soon (within remind window)
  const upcomingLoans = state.loans
    .filter((l) => l.loanStatus !== 'Foreclosed')
    .map((loan) => ({ loan, sched: loanSchedule(loan, state.transactions) }))
    .filter((x) => x.sched.balance > 0 && x.sched.dueInDays <= Math.max(7, x.loan.remindDaysBefore || 5))
    .sort((a, b) => a.sched.dueInDays - b.sched.dueInDays);

  // Pending Groceries this month
  const currentGroceries = (state.settings.groceryLists?.[thisMonth] || []).filter((g) => !g.bought);

  // Mutual Fund Monthly SIP schedules
  const mfSipSchedules = state.mfPortfolio
    .filter((m) => m.investmentType === 'SIP' && m.mfStatus !== 'Paused' && m.mfStatus !== 'Closed')
    .map((mf) => ({ mf, sched: mfSchedule(mf, state.transactions) }))
    .sort((a, b) => Number(a.sched.paidThisMonth) - Number(b.sched.paidThisMonth) || a.sched.dueInDays - b.sched.dueInDays);

  const etfActiveSips = state.etfPortfolio
    .filter((e) => e.investmentType === 'SIP')
    .map((e) => ({ id: e.id, kind: 'ETF', name: e.name || e.symbol, amount: e.monthlyAmount || 0 }));

  const askHouseholdAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiQuestion.trim()) return;
    setAiLoading(true);
    setAiError('');
    try {
      const contextSummary = {
        today,
        todaySpend,
        monthSpend,
        activeLoansCount: state.loans.filter((l) => l.loanStatus !== 'Foreclosed').length,
        upcomingLoans: upcomingLoans.map((x) => `${x.loan.name} due in ${x.sched.dueInDays}d`),
        upcomingReminders: openReminders.slice(0, 5).map((r) => `${r.title} (${r.dueDate})`),
        pendingGroceries: currentGroceries.length,
        todayTasksCount: todayTasks.length,
        budgets: state.budgets,
      };
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system:
            'You are a concise, practical household finance and daily planning assistant for Ledger. Use INR currency formatting. Keep answers grounded in the supplied household summary and plain language.',
          prompt: `Household context:\n${JSON.stringify(contextSummary)}\n\nQuestion: ${aiQuestion.trim()}`,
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

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">{weekdayName} · Personal Cockpit</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Daily Assist</h1>
        </div>
        <div className="flex flex-wrap p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg gap-1">
          {(['Morning', 'Focus', 'Evening', 'Weekly diet', 'Weekly workout'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                mode === m
                  ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                  : 'text-[#535E70] dark:text-[#A6B3C6]'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </header>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <MetricTile label="Today's Spend" value={formatINR(todaySpend)} />
        <MetricTile label="This Month Spend" value={formatINRShort(monthSpend)} />
        <MetricTile label="Today's Work Items" value={`${todayTasks.filter((t) => isDailyTaskDoneOn(t, today)).length} / ${todayTasks.length}`} />
        <MetricTile label="Open Reminders" value={String(openReminders.length)} meta={`${currentGroceries.length} groceries left`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2 space-y-5">
          <SectionHeading
            title={mode.startsWith('Weekly') ? mode : `${mode} Routine & Priority Queue`}
            subtitle="Tasks, due EMIs, reminders, SIPs, and weekly health guides"
            action={
              <div className="flex items-center gap-3">
                <button type="button" onClick={() => goToTab('dailyWork')} className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline">
                  Manage Daily Work
                </button>
                <button type="button" onClick={() => goToTab('planner')} className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline">
                  Edit Weekly Plan
                </button>
              </div>
            }
          />

          {actionError && (
            <div className="px-3 py-2 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373]">
              {actionError}
            </div>
          )}

          {mode === 'Weekly diet' ? (
            dietWeek.length === 0 ? (
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                No weekly diet plan configured yet. Open <strong>Edit Weekly Plan</strong> to add your schedule.
              </p>
            ) : (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                {dietWeek.map((d) => (
                  <div key={d.day} className="py-2.5 space-y-1">
                    <div className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">{d.day}</div>
                    <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Morning:</strong> {d.morning || '—'}</p>
                    <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Midday:</strong> {d.midday || '—'}</p>
                    <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Evening:</strong> {d.evening || '—'}</p>
                  </div>
                ))}
              </div>
            )
          ) : mode === 'Weekly workout' ? (
            workWeek.length === 0 ? (
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                No weekly workout plan configured yet. Open <strong>Edit Weekly Plan</strong> to add your schedule.
              </p>
            ) : (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                {workWeek.map((w) => (
                  <div key={w.day} className="py-2.5 space-y-1">
                    <div className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">{w.day}</div>
                    <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Morning:</strong> {w.morning || '—'}</p>
                    <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Midday:</strong> {w.midday || '—'}</p>
                    <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Evening:</strong> {w.evening || '—'}</p>
                  </div>
                ))}
              </div>
            )
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-4 border-b border-[#EFE9DC] dark:border-[#27354A]">
                <div>
                  <div className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Today's Nutrition ({weekdayName})</div>
                  <p className="text-sm text-[#192231] dark:text-[#EEF2F7]">
                    {dietPlan
                      ? (mode === 'Morning' ? dietPlan.morning : mode === 'Focus' ? dietPlan.midday : dietPlan.evening) || 'Not set for this period'
                      : 'No diet plan configured yet.'}
                  </p>
                </div>
                <div>
                  <div className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Movement Focus</div>
                  <p className="text-sm text-[#192231] dark:text-[#EEF2F7]">
                    {workoutPlan
                      ? (mode === 'Morning' ? workoutPlan.morning : mode === 'Focus' ? workoutPlan.midday : workoutPlan.evening) || 'Not set for this period'
                      : 'No workout plan configured yet.'}
                  </p>
                </div>
              </div>

              {/* Today's Scheduled Daily Work */}
              <div>
                <h3 className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider mb-2">
                  Today's Scheduled Tasks ({todayTasks.length})
                </h3>
                {todayTasks.length === 0 ? (
                  <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">No tasks scheduled for {weekdayName}.</p>
                ) : (
                  <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                    {todayTasks.map((task) => {
                      const done = isDailyTaskDoneOn(task, today);
                      return (
                        <div key={task.id} className="py-2 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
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
                              className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                                done ? 'bg-[#2F6647] border-[#2F6647] text-white' : 'border-[#C8BFAF]'
                              }`}
                            >
                              {done && <Check className="w-3 h-3" />}
                            </button>
                            <span className={`text-sm ${done ? 'line-through text-[#535E70] dark:text-[#A6B3C6]' : 'font-medium text-[#192231] dark:text-[#EEF2F7]'}`}>
                              {task.title}
                            </span>
                          </div>
                          <span className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6]">{task.period} · {task.time}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Loans Due Soon + Priority Queue */}
              {upcomingLoans.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider mb-2">
                    Due Loan Payments
                  </h3>
                  <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                    {upcomingLoans.map(({ loan, sched }) => {
                      const isRecording = recordingLoanId === loan.id;
                      return (
                        <div key={loan.id} className="py-2 space-y-2.5 text-xs">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <span className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">{loan.name}</span>
                              <span className="ml-2 font-mono-num text-[#B87914] dark:text-[#E7A83B] font-semibold">
                                {sched.dueInDays <= 0 ? 'Due today' : `In ${sched.dueInDays}d`} · {formatINR(sched.payment)}
                              </span>
                            </div>
                            {onRecordLoanPayment && (
                              <button
                                type="button"
                                onClick={() => {
                                  setActionError('');
                                  setRecordingLoanId((curr) => (curr === loan.id ? '' : loan.id));
                                }}
                                className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white font-semibold"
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
                              userEmail={state.settings.ownerEmail}
                              userRole="owner"
                              compact
                              onSubmit={async (details) => {
                                setActionError('');
                                await onRecordLoanPayment(loan, details);
                                setRecordingLoanId('');
                              }}
                              onCancel={() => setRecordingLoanId('')}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <h3 className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider mb-2">
                  Reminder Priorities & Pending Groceries ({currentGroceries.length})
                </h3>
                {openReminders.length === 0 ? (
                  <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">No pending reminders.</p>
                ) : (
                  <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                    {openReminders.slice(0, 5).map((r) => (
                      <div key={r.id} className="py-2 flex items-center justify-between text-sm">
                        <span className="font-medium text-[#192231] dark:text-[#EEF2F7]">{r.title}</span>
                        <span className="font-mono-num text-xs text-[#535E70] dark:text-[#A6B3C6]">{fmtDateHuman(r.dueDate)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {(mfSipSchedules.length > 0 || etfActiveSips.length > 0) && (
                <div>
                  <h3 className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider mb-2">
                    Monthly Mutual Fund &amp; ETF SIPs ({mfSipSchedules.length + etfActiveSips.length})
                  </h3>
                  <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                    {mfSipSchedules.map(({ mf, sched }) => {
                      const isRecordingMf = recordingMfId === mf.id;
                      const dueText = sched.paidThisMonth
                        ? 'Paid this month'
                        : sched.dueInDays < 0
                          ? `Overdue ${Math.abs(sched.dueInDays)}d`
                          : sched.dueInDays === 0
                            ? 'Due today'
                            : `In ${sched.dueInDays}d`;
                      return (
                        <div key={mf.id} className="py-2 space-y-2.5">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <span className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">
                                {mf.name}
                              </span>
                              <span
                                className={`ml-2 font-mono-num font-semibold ${
                                  sched.paidThisMonth
                                    ? 'text-[#2F6647] dark:text-[#57B67D]'
                                    : sched.dueInDays <= 0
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
                            {onRecordMFPayment && !sched.paidThisMonth && (
                              <button
                                type="button"
                                onClick={() => {
                                  setActionError('');
                                  setRecordingMfId((curr) => (curr === mf.id ? '' : mf.id));
                                }}
                                className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white font-semibold shrink-0"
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
                              userEmail={state.settings.ownerEmail}
                              userRole="owner"
                              compact
                              onSubmit={async (details) => {
                                setActionError('');
                                await onRecordMFPayment(mf, details);
                                setRecordingMfId('');
                              }}
                              onCancel={() => setRecordingMfId('')}
                            />
                          )}
                        </div>
                      );
                    })}
                    {etfActiveSips.map((sip) => (
                      <div key={sip.id} className="py-1.5 flex items-center justify-between">
                        <span className="text-[#192231] dark:text-[#EEF2F7] font-medium">
                          {sip.name} ({sip.kind})
                        </span>
                        <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          {formatINR(sip.amount)} / mo
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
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
      notes: 'Scheduled from Weekly Planner (aligned Monday–Sunday)',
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
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Editable 7-Day Household Diet & Movement Schedule</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Weekly Planner</h1>
        </div>
        <button
          type="button"
          onClick={handleSchedulePrep}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
        >
          <Calendar className="w-3.5 h-3.5" />
          Schedule Prep Reminders
        </button>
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
                  <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Diet Plan</div>
                  <input value={dMorning} onChange={(e) => setDMorning(e.target.value)} placeholder="Morning meal" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                  <input value={dMidday} onChange={(e) => setDMidday(e.target.value)} placeholder="Midday meal" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                  <input value={dEvening} onChange={(e) => setDEvening(e.target.value)} placeholder="Evening meal" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                  <input value={dPrep} onChange={(e) => setDPrep(e.target.value)} placeholder="Prep note" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                  <div className="font-semibold text-[#192231] dark:text-[#EEF2F7] pt-1">Workout Plan</div>
                  <input value={wMorning} onChange={(e) => setWMorning(e.target.value)} placeholder="Morning movement" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                  <input value={wMidday} onChange={(e) => setWMidday(e.target.value)} placeholder="Midday mobility" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
                  <input value={wEvening} onChange={(e) => setWEvening(e.target.value)} placeholder="Evening training" className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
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
                  {!hasDiet && !hasWorkout ? (
                    <p>No meals or workout configured yet. Click Edit to add {diet.day}'s plan.</p>
                  ) : (
                    <>
                      {hasDiet && (
                        <>
                          <p><strong className="text-[#192231] dark:text-[#EEF2F7]">Morning:</strong> {diet.morning || '—'}</p>
                          <p><strong className="text-[#192231] dark:text-[#EEF2F7]">Midday:</strong> {diet.midday || '—'}</p>
                          <p><strong className="text-[#192231] dark:text-[#EEF2F7]">Evening:</strong> {diet.evening || '—'}</p>
                          {diet.prepNote && <p><strong className="text-[#B87914] dark:text-[#E7A83B]">Prep:</strong> {diet.prepNote}</p>}
                        </>
                      )}
                      {hasWorkout && (
                        <p className={hasDiet ? 'pt-1 border-t border-[#EFE9DC] dark:border-[#27354A]' : ''}>
                          <strong className="text-[#2F6647] dark:text-[#57B67D]">Workout:</strong> {[workout.morning, workout.midday, workout.evening].filter(Boolean).join(' · ')}
                        </p>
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
  userEmail,
  onImportTransactions,
}: {
  banks?: string[];
  settings?: LedgerSettings;
  userEmail: string;
  onImportTransactions: (txs: Transaction[]) => Promise<void> | void;
}) {
  const [rawText, setRawText] = useState('');
  const [paymentMethod, setPaymentMethod] = useState(banks[0] || '');
  const payerOptions = useMemo(() => buildPayerOptions(settings, userEmail), [settings, userEmail]);
  const [paidBy, setPaidBy] = useState(payerOptions[0] || 'Household / Joint');
  const [drafts, setDrafts] = useState<Transaction[]>([]);
  const [statusMsg, setStatusMsg] = useState('');
  const [importErr, setImportErr] = useState('');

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
              <button
                type="button"
                onClick={async () => {
                  setImportErr('');
                  try {
                    const taggedDrafts = drafts.map((d) => ({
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
                    setRawText('');
                  } catch (err) {
                    setImportErr(err instanceof Error ? err.message : 'Failed to import transactions to Google Sheets.');
                  }
                }}
                className="px-5 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
              >
                Confirm Import ({drafts.length})
              </button>
            )}
          </div>
          {importErr && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">{importErr}</p>}
          {statusMsg && <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">{statusMsg}</p>}
        </div>

        {drafts.length > 0 ? (
          <div className="mt-5 pt-4 border-t border-[#EFE9DC] dark:border-[#27354A] divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
            {drafts.slice(0, 15).map((d) => (
              <div key={d.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                <span className="min-w-0 truncate text-[#192231] dark:text-[#EEF2F7]">
                  <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">{fmtDateHuman(d.date)}</span>
                  {' · '}
                  {d.subcategory} ({d.type})
                </span>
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
            ))}
            {drafts.length > 15 && (
              <div className="pt-2 text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                Showing first 15 of {drafts.length} parsed entries.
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
    </div>
  );
}
