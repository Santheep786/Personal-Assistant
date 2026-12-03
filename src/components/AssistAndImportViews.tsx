import React, { useState } from 'react';
import { Calendar, Check, Edit3, FileSpreadsheet, MessageSquare, Send } from 'lucide-react';
import type { LedgerState, Loan, Reminder, TabKey, Transaction, WeeklyPlanDay } from '../types/ledger';
import { WEEKLY_DIET_PLAN, WEEKLY_WORKOUT_PLAN } from '../lib/defaults';
import {
  fmtDateHuman,
  formatINR,
  formatINRShort,
  loanSchedule,
  monthKey,
  nextDateForMondayIndexedDay,
  reminderDaysUntil,
  todayISO,
  uid,
} from '../lib/ledgerMath';
import { EmptyState, MetricTile, Panel, SectionHeading } from './ui';

type AssistMode = 'Morning' | 'Focus' | 'Evening' | 'Weekly diet' | 'Weekly workout';

// === 1. DAILY ASSIST ===
export function AssistView({
  state,
  goToTab,
  onToggleDailyTask,
  onRecordLoanPayment,
}: {
  state: LedgerState;
  goToTab: (tab: TabKey) => void;
  onToggleDailyTask?: (taskId: string) => void;
  onRecordLoanPayment?: (loan: Loan, amount: number) => void;
}) {
  const [mode, setMode] = useState<AssistMode>('Morning');
  const [dailyNote, setDailyNote] = useState(() => localStorage.getItem('ledger-daily-note-v2') || '');
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiAnswer, setAiAnswer] = useState('');
  const [aiError, setAiError] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  const today = todayISO();
  const thisMonth = monthKey(today);
  const todaySpend = state.transactions
    .filter((t) => t.type === 'Expense' && t.date === today)
    .reduce((s, t) => s + t.amount, 0);
  const monthSpend = state.transactions
    .filter((t) => t.type === 'Expense' && monthKey(t.date) === thisMonth)
    .reduce((s, t) => s + t.amount, 0);
  const openReminders = state.reminders
    .filter((r) => !r.completed)
    .sort((a, b) => reminderDaysUntil(a) - reminderDaysUntil(b));

  const weekdayName = new Date(`${today}T00:00:00`).toLocaleDateString('en-US', { weekday: 'long' });
  const dietWeek = state.settings.weeklyDietPlan?.length ? state.settings.weeklyDietPlan : WEEKLY_DIET_PLAN;
  const workWeek = state.settings.weeklyWorkPlan?.length ? state.settings.weeklyWorkPlan : WEEKLY_WORKOUT_PLAN;
  const dietPlan = dietWeek.find((d) => d.day === weekdayName) || WEEKLY_DIET_PLAN[0];
  const workoutPlan = workWeek.find((d) => d.day === weekdayName) || WEEKLY_WORKOUT_PLAN[0];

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

  // Active SIP plans (MF + ETF)
  const activeSips = [
    ...state.mfPortfolio
      .filter((m) => m.investmentType === 'SIP')
      .map((m) => ({ id: m.id, kind: 'MF', name: m.name, amount: m.monthlyAmount })),
    ...state.etfPortfolio
      .filter((e) => e.investmentType === 'SIP')
      .map((e) => ({ id: e.id, kind: 'ETF', name: e.name || e.symbol, amount: e.monthlyAmount || 0 })),
  ];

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
        <MetricTile label="Today's Work Items" value={`${todayTasks.filter((t) => t.completedOn === today || t.completed).length} / ${todayTasks.length}`} />
        <MetricTile label="Open Reminders" value={String(openReminders.length)} meta={`${currentGroceries.length} groceries left`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2 space-y-5">
          <SectionHeading
            title={mode.startsWith('Weekly') ? mode : `${mode} Routine & Priority Queue`}
            subtitle="Tasks, due EMIs, reminders, SIPs, and weekly health guides"
            action={
              <div className="flex items-center gap-3">
                <button type="button" onClick={() => goToTab('dailyWork')} className="text-xs font-semibold text-[#2F6647] hover:underline">
                  Manage Daily Work
                </button>
                <button type="button" onClick={() => goToTab('planner')} className="text-xs font-semibold text-[#2F6647] hover:underline">
                  Edit Weekly Plan
                </button>
              </div>
            }
          />

          {mode === 'Weekly diet' ? (
            <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
              {dietWeek.map((d) => (
                <div key={d.day} className="py-2.5 space-y-1">
                  <div className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">{d.day}</div>
                  <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Morning:</strong> {d.morning}</p>
                  <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Midday:</strong> {d.midday}</p>
                  <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Evening:</strong> {d.evening}</p>
                </div>
              ))}
            </div>
          ) : mode === 'Weekly workout' ? (
            <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
              {workWeek.map((w) => (
                <div key={w.day} className="py-2.5 space-y-1">
                  <div className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">{w.day}</div>
                  <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Morning:</strong> {w.morning}</p>
                  <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Midday:</strong> {w.midday}</p>
                  <p className="text-[#535E70] dark:text-[#A6B3C6]"><strong>Evening:</strong> {w.evening}</p>
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-4 border-b border-[#EFE9DC] dark:border-[#27354A]">
                <div>
                  <div className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Today's Nutrition ({dietPlan.day})</div>
                  <p className="text-sm text-[#192231] dark:text-[#EEF2F7]">
                    {mode === 'Morning' ? dietPlan.morning : mode === 'Focus' ? dietPlan.midday : dietPlan.evening}
                  </p>
                </div>
                <div>
                  <div className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Movement Focus</div>
                  <p className="text-sm text-[#192231] dark:text-[#EEF2F7]">
                    {mode === 'Morning' ? workoutPlan.morning : mode === 'Focus' ? workoutPlan.midday : workoutPlan.evening}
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
                      const done = task.completedOn === today || (!task.completedOn && task.completed);
                      return (
                        <div key={task.id} className="py-2 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => onToggleDailyTask?.(task.id)}
                              className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                                done ? 'bg-[#2F6647] border-[#2F6647] text-white' : 'border-[#C8BFAF]'
                              }`}
                            >
                              {done && <Check className="w-3 h-3" />}
                            </button>
                            <span className={`text-sm ${done ? 'line-through text-[#535E70]' : 'font-medium text-[#192231] dark:text-[#EEF2F7]'}`}>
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
                    {upcomingLoans.map(({ loan, sched }) => (
                      <div key={loan.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <span className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">{loan.name}</span>
                          <span className="ml-2 font-mono-num text-[#B87914] font-semibold">
                            {sched.dueInDays <= 0 ? 'Due today' : `In ${sched.dueInDays}d`} · {formatINR(sched.payment)}
                          </span>
                        </div>
                        {onRecordLoanPayment && (
                          <button
                            type="button"
                            onClick={() => onRecordLoanPayment(loan, Math.round(sched.payment))}
                            className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white font-semibold"
                          >
                            Record Payment
                          </button>
                        )}
                      </div>
                    ))}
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

              {activeSips.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider mb-2">
                    Active Monthly SIP Plans ({activeSips.length})
                  </h3>
                  <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                    {activeSips.map((sip) => (
                      <div key={sip.id} className="py-1.5 flex items-center justify-between">
                        <span className="text-[#192231] dark:text-[#EEF2F7] font-medium">{sip.name} ({sip.kind})</span>
                        <span className="font-mono-num font-semibold text-[#2F6647]">{formatINR(sip.amount)} / mo</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <div className="pt-4 border-t border-[#EFE9DC] dark:border-[#27354A]">
            <div className="flex items-center gap-2 mb-2">
              <MessageSquare className="w-4 h-4 text-[#2F6647]" />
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
            {aiError && <p className="text-xs text-[#B83B3B] mt-2">{aiError}</p>}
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

// === 2. WEEKLY PLANNER (Editable Diet + Workout Plans + Fixed Monday=0 -> Sunday=0 Weekday Alignment) ===
export function WeeklyPlannerView({
  dietPlan = WEEKLY_DIET_PLAN,
  workPlan = WEEKLY_WORKOUT_PLAN,
  onSaveWeeklyPlan,
  onScheduleReminders,
}: {
  dietPlan?: WeeklyPlanDay[];
  workPlan?: WeeklyPlanDay[];
  onSaveWeeklyPlan?: (kind: 'diet' | 'work', next: WeeklyPlanDay[]) => void;
  onScheduleReminders: (items: Reminder[]) => void;
}) {
  const [scheduledToast, setScheduledToast] = useState('');
  const [editingDay, setEditingDay] = useState<string>('');
  const [dMorning, setDMorning] = useState('');
  const [dMidday, setDMidday] = useState('');
  const [dEvening, setDEvening] = useState('');
  const [dPrep, setDPrep] = useState('');
  const [wMorning, setWMorning] = useState('');
  const [wMidday, setWMidday] = useState('');
  const [wEvening, setWEvening] = useState('');

  const activeDiet = dietPlan.length === 7 ? dietPlan : WEEKLY_DIET_PLAN;
  const activeWork = workPlan.length === 7 ? workPlan : WEEKLY_WORKOUT_PLAN;

  const handleSchedulePrep = () => {
    const newReminders: Reminder[] = activeDiet.map((plan, index) => ({
      id: uid(),
      title: `${plan.day} meal prep: ${plan.prepNote || plan.morning}`,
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
    onScheduleReminders(newReminders);
    setScheduledToast(`Scheduled ${newReminders.length} weekly meal prep reminders with exact weekday dates.`);
    window.setTimeout(() => setScheduledToast(''), 4000);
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

      {scheduledToast && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#2F6647]/10 text-[#2F6647] text-xs font-semibold">
          <Check className="w-4 h-4" />
          <span>{scheduledToast}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {activeDiet.map((diet, idx) => {
          const workout = activeWork[idx] || WEEKLY_WORKOUT_PLAN[idx];
          const nextDate = nextDateForMondayIndexedDay(idx);
          const isEditing = editingDay === diet.day;
          return (
            <Panel key={diet.day}>
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h3 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">{diet.day}</h3>
                  <span className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6]">Next: {fmtDateHuman(nextDate)}</span>
                </div>
                {onSaveWeeklyPlan && !isEditing && (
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#2F6647]"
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
                      onClick={() => {
                        if (onSaveWeeklyPlan) {
                          onSaveWeeklyPlan(
                            'diet',
                            activeDiet.map((x) =>
                              x.day === diet.day
                                ? { ...x, morning: dMorning, midday: dMidday, evening: dEvening, prepNote: dPrep }
                                : x
                            )
                          );
                          onSaveWeeklyPlan(
                            'work',
                            activeWork.map((x) =>
                              x.day === diet.day
                                ? { ...x, morning: wMorning, midday: wMidday, evening: wEvening }
                                : x
                            )
                          );
                        }
                        setEditingDay('');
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
                  <p><strong className="text-[#192231] dark:text-[#EEF2F7]">Morning:</strong> {diet.morning}</p>
                  <p><strong className="text-[#192231] dark:text-[#EEF2F7]">Midday:</strong> {diet.midday}</p>
                  <p><strong className="text-[#192231] dark:text-[#EEF2F7]">Evening:</strong> {diet.evening}</p>
                  {diet.prepNote && <p><strong className="text-[#B87914]">Prep:</strong> {diet.prepNote}</p>}
                  {workout && (
                    <p className="pt-1 border-t border-[#EFE9DC] dark:border-[#27354A]">
                      <strong className="text-[#2F6647] dark:text-[#57B67D]">Workout:</strong> {workout.morning} · {workout.midday} · {workout.evening}
                    </p>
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
  userEmail,
  onImportTransactions,
}: {
  userEmail: string;
  onImportTransactions: (txs: Transaction[]) => void;
}) {
  const [rawText, setRawText] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('ICICI Bank');
  const [drafts, setDrafts] = useState<Transaction[]>([]);
  const [statusMsg, setStatusMsg] = useState('');

  const parseStatementText = (text: string) => {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed: Transaction[] = [];

    for (const line of lines) {
      const cols = line.includes(',') ? line.split(',').map((c) => c.replace(/^"|"$/g, '').trim()) : line.split(/\t+/);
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

      const numericCols = cols
        .map((c) => Number(c.replace(/[₹,\s]/g, '')))
        .filter((n) => Number.isFinite(n) && n !== 0);
      if (numericCols.length === 0) continue;

      const val = numericCols[0];
      const amount = Math.abs(val);
      const desc = cols.find((c, i) => i !== dateIdx && !Number.isFinite(Number(c.replace(/[₹,\s]/g, '')))) || 'Imported entry';
      const isIncome = val > 0 && /credit|salary|interest|refund|cr\b/i.test(line);

      parsed.push({
        id: uid(),
        date: isoDate,
        type: isIncome ? 'Income' : 'Expense',
        category: isIncome ? 'Other Income' : 'Miscellaneous',
        subcategory: desc.slice(0, 60),
        paymentMethod,
        amount,
        notes: 'Imported from bank statement',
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
          action={<FileSpreadsheet className="w-4 h-4 text-[#2F6647]" />}
        />
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="file"
              accept=".csv,.txt"
              onChange={handleFile}
              className="text-xs text-[#535E70] file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:bg-[#192231] file:text-white file:text-xs file:font-semibold"
            />
            <input
              type="text"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              placeholder="Account / Card name"
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
            />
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
                onClick={() => {
                  onImportTransactions(drafts);
                  setStatusMsg(`Imported ${drafts.length} transactions into Ledger.`);
                  setDrafts([]);
                  setRawText('');
                }}
                className="px-5 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
              >
                Confirm Import ({drafts.length})
              </button>
            )}
          </div>
          {statusMsg && <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">{statusMsg}</p>}
        </div>

        {drafts.length > 0 ? (
          <div className="mt-5 pt-4 border-t border-[#EFE9DC] dark:border-[#27354A] divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
            {drafts.slice(0, 15).map((d) => (
              <div key={d.id} className="py-2 flex items-center justify-between text-xs">
                <span>{fmtDateHuman(d.date)} · {d.subcategory} ({d.type})</span>
                <span className="font-mono-num font-semibold">{formatINR(d.amount)}</span>
              </div>
            ))}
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
