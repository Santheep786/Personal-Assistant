import React, { useState } from 'react';
import {
  ArrowRight,
  Bell,
  Briefcase,
  CalendarClock,
  CheckSquare,
  Egg,
  HeartPulse,
  PiggyBank,
  Plus,
  ShoppingBasket,
  Sprout,
  TrendingUp,
} from 'lucide-react';
import type { LedgerState, TabKey, UserRole } from '../types/ledger';
import { WEEKLY_DIET_PLAN, WEEKLY_WORKOUT_PLAN } from '../lib/defaults';
import {
  extractAnimalRegister,
  fmtDateHuman,
  formatINR,
  formatINRShort,
  fyMonthLabel,
  fyMonths,
  fyRange,
  isFarmTransaction,
  loanSchedule,
  monthKey,
  reminderDateFor,
  reminderDaysUntil,
  todayISO,
} from '../lib/ledgerMath';
import { EmptyState, MetricTile, Panel, ProgressTrack, SectionHeading } from './ui';

interface DashboardProps {
  state: LedgerState;
  userRole: UserRole;
  allowedModules?: Set<TabKey> | null;
  goToTab: (tab: TabKey) => void;
}

type PeriodScope = 'month' | 'fy';

function daysUntilDate(dateStr: string, todayStr: string): number {
  if (!dateStr) return 9999;
  const target = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  const today = new Date(`${todayStr}T00:00:00`);
  if (Number.isNaN(target.getTime()) || Number.isNaN(today.getTime())) return 9999;
  return Math.ceil((target.getTime() - today.getTime()) / 86400000);
}

function formatDueBadgeText(days: number): string {
  if (days < 0) return `Overdue ${Math.abs(days)}d`;
  if (days === 0) return 'Due today';
  if (days === 1) return 'Tomorrow';
  return `In ${days}d`;
}

export function DashboardView({ state, userRole, allowedModules = null, goToTab }: DashboardProps) {
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);
  const [period, setPeriod] = useState<PeriodScope>('month');

  const {
    transactions,
    loans,
    budgets,
    reminders,
    settings,
    milkUsers,
    animalLogs,
    hatchingTracker,
    portfolio,
    mfPortfolio,
    etfPortfolio,
    stockData,
    pendingApprovals,
  } = state;

  const today = todayISO();
  const thisMonth = monthKey(today);
  const { start, end } = fyRange(settings.fyStartYear);
  const fyLabel = `FY ${settings.fyStartYear}–${String(settings.fyStartYear + 1).slice(-2)}`;
  const weekdayName = new Date(`${today}T00:00:00`).toLocaleDateString('en-US', { weekday: 'long' });

  const monthTx = transactions.filter((t) => monthKey(t.date) === thisMonth);
  const fyTx = transactions.filter((t) => t.date >= start && t.date <= end);
  const scopedPeriodTx = period === 'month' ? monthTx : fyTx;

  // Cash flow aggregates
  const sumByType = (list: typeof transactions, type: string) =>
    list.filter((t) => t.type === type).reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

  const periodIncome = sumByType(scopedPeriodTx, 'Income');
  const periodExpense = sumByType(scopedPeriodTx, 'Expense');
  const periodInvestmentOutflow = sumByType(scopedPeriodTx, 'Investment');
  const periodLoanOutflow = sumByType(scopedPeriodTx, 'Loan Payment');
  const periodNet = periodIncome - periodExpense;
  const periodSavingsRate = periodIncome > 0 ? (periodNet / periodIncome) * 100 : 0;

  const todayExpense = sumByType(
    transactions.filter((t) => t.date === today),
    'Expense'
  );

  const fyIncome = sumByType(fyTx, 'Income');
  const fyExpense = sumByType(fyTx, 'Expense');
  const fyInvested = sumByType(fyTx, 'Investment');
  const fyDebtPaid = sumByType(fyTx, 'Loan Payment');

  // Farm, Livestock, Dairy & Hatching
  const farmIncome = fyTx
    .filter((t) => t.type === 'Income' && isFarmTransaction(t))
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const farmExpense = fyTx
    .filter((t) => t.type === 'Expense' && isFarmTransaction(t))
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const farmNet = farmIncome - farmExpense;

  const allAnimals = extractAnimalRegister(transactions);
  const activeAnimals = allAnimals.filter((a) => a.status === 'Active');
  const livestockValue = activeAnimals.reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
  const cowCount = activeAnimals.filter((a) => a.animalType === 'Cow').length;
  const goatCount = activeAnimals.filter((a) => a.animalType === 'Goat').length;
  const henCount = activeAnimals.filter((a) => a.animalType === 'Hen').length;

  const incubatingBatches = hatchingTracker.filter((h) => h.hatchingStatus === 'Incubating');
  const hatchedBatches = hatchingTracker.filter((h) => h.hatchingStatus === 'Hatched');
  const nextHatch = [...incubatingBatches]
    .filter((h) => h.expectedHatchDate)
    .sort((a, b) => a.expectedHatchDate.localeCompare(b.expectedHatchDate))[0];

  const latestAnimalLog = [...animalLogs].sort((a, b) =>
    String(b.logDate || '').localeCompare(String(a.logDate || ''))
  )[0];

  // Loans & Debt
  const activeLoans = loans.filter((l) => l.loanStatus !== 'Foreclosed');
  const loanSchedules = activeLoans
    .map((l) => ({
      loan: l,
      schedule: loanSchedule(l, transactions),
    }))
    .sort((a, b) => a.schedule.dueInDays - b.schedule.dueInDays);

  const openLoanSchedules = loanSchedules.filter((x) => x.schedule.balance > 0);
  const openLoanCount = openLoanSchedules.length;
  const totalOutstanding = openLoanSchedules.reduce((sum, x) => sum + x.schedule.balance, 0);
  const totalMonthlyEmi = openLoanSchedules.reduce((sum, x) => sum + x.schedule.payment, 0);
  const nextLoanDue = openLoanSchedules[0];

  // Investments & Net Worth
  const stockValue = portfolio.reduce((s, p) => s + (Number(p.marketValue) || 0), 0);
  const stockInvested = portfolio.reduce((s, p) => s + (Number(p.quantity) || 0) * (Number(p.avgCost) || 0), 0);
  const stockPnl = stockValue - stockInvested;

  const mfValue = mfPortfolio.reduce((s, m) => s + (Number(m.marketValue) || 0), 0);
  const mfInvested = mfPortfolio.reduce((s, m) => s + (Number(m.invested) || 0), 0);
  const mfPnl = mfValue - mfInvested;
  const mfMonthlySip = mfPortfolio
    .filter((m) => m.investmentType === 'SIP')
    .reduce((s, m) => s + (Number(m.monthlyAmount) || 0), 0);

  const etfValue = etfPortfolio.reduce((s, e) => s + (Number(e.marketValue) || 0), 0);
  const etfInvested = etfPortfolio.reduce((s, e) => s + (Number(e.quantity) || 0) * (Number(e.avgCost) || 0), 0);
  const etfPnl = etfValue - etfInvested;
  const etfMonthlySip = etfPortfolio
    .filter((e) => e.investmentType === 'SIP')
    .reduce((s, e) => s + (Number(e.monthlyAmount) || 0), 0);

  const totalInvestmentsValue = stockValue + mfValue + etfValue;
  const totalInvestmentsCost = stockInvested + mfInvested + etfInvested;
  const totalInvestmentsPnl = totalInvestmentsValue - totalInvestmentsCost;
  const totalInvestmentsPnlPct = totalInvestmentsCost > 0 ? (totalInvestmentsPnl / totalInvestmentsCost) * 100 : 0;
  const totalMonthlySip = mfMonthlySip + etfMonthlySip;

  const totalAssets = totalInvestmentsValue + livestockValue;
  const estimatedNetWorth = totalAssets - totalOutstanding;

  // ITOS Market Watchlist Signals
  const breakoutsCount = stockData.filter((s) => s.breakout).length;
  const stage2Count = stockData.filter((s) => s.stage2).length;
  const topSignals = [...stockData]
    .filter((s) => s.breakout || s.stage2 || s.smartMoney)
    .sort((a, b) => Number(b.breakout) - Number(a.breakout) || (b.rs || 0) - (a.rs || 0))
    .slice(0, 3);

  // Budgets (Home + Family) & Credit Cards
  const familyBudgets = settings.familyBudgets || {};
  const homeBudgetTotal = Object.values(budgets).reduce((s, v) => s + (Number(v) || 0), 0);
  const familyBudgetTotal = Object.values(familyBudgets).reduce((s, v) => s + (Number(v) || 0), 0);
  const combinedBudgets: Record<string, number> = { ...budgets };
  Object.entries(familyBudgets).forEach(([cat, amt]) => {
    combinedBudgets[cat] = (combinedBudgets[cat] || 0) + (Number(amt) || 0);
  });
  const totalBudget = homeBudgetTotal + familyBudgetTotal;
  const totalMonthBudgetSpend = Object.keys(combinedBudgets).reduce(
    (s, cat) =>
      s +
      monthTx
        .filter((t) => t.type === 'Expense' && t.category === cat)
        .reduce((cs, t) => cs + (Number(t.amount) || 0), 0),
    0
  );
  const budgetUsedPct = totalBudget > 0 ? Math.round((totalMonthBudgetSpend / totalBudget) * 100) : 0;
  const overBudgetItems = Object.entries(combinedBudgets)
    .map(([cat, limit]) => {
      const spent = monthTx
        .filter((t) => t.type === 'Expense' && t.category === cat)
        .reduce((cs, t) => cs + (Number(t.amount) || 0), 0);
      return { cat, limit, spent, pct: limit > 0 ? (spent / limit) * 100 : 0 };
    })
    .filter((b) => b.limit > 0)
    .sort((a, b) => b.pct - a.pct);

  const cardUtilization = (settings.cards || []).map((card) => {
    const spend = monthTx
      .filter((t) => t.type === 'Expense' && t.paymentMethod === card.name)
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
    const pct = card.creditLimit > 0 ? (spend / card.creditLimit) * 100 : 0;
    return { ...card, spend, pct };
  });

  // Expense Categories & Payment Channels (for active PeriodScope)
  const expenseByCategory: Record<string, number> = {};
  scopedPeriodTx
    .filter((t) => t.type === 'Expense')
    .forEach((t) => {
      expenseByCategory[t.category] = (expenseByCategory[t.category] || 0) + (Number(t.amount) || 0);
    });
  const topCategories = Object.entries(expenseByCategory)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  const maxCategorySpend = topCategories.length > 0 ? topCategories[0][1] : 1;

  const outflowByMethod: Record<string, number> = {};
  scopedPeriodTx
    .filter((t) => t.type === 'Expense' || t.type === 'Loan Payment' || t.type === 'Investment')
    .forEach((t) => {
      const pm = t.paymentMethod || 'Unspecified';
      outflowByMethod[pm] = (outflowByMethod[pm] || 0) + (Number(t.amount) || 0);
    });
  const topPaymentMethods = Object.entries(outflowByMethod)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  const totalPaymentOutflow = topPaymentMethods.reduce((s, [, amt]) => s + amt, 0) || 1;

  // Reminders, Insurance, Groceries, Transport, Daily Tasks & Plans
  const openReminders = [...reminders]
    .filter((r) => !r.completed)
    .sort((a, b) => reminderDaysUntil(a) - reminderDaysUntil(b));
  const dueSoonReminders = openReminders.filter((r) => reminderDaysUntil(r) <= 14);

  const insurancePolicies = [...(settings.insurancePolicies || [])].sort((a, b) =>
    String(a.expiryDate || '9999').localeCompare(String(b.expiryDate || '9999'))
  );
  const totalInsurancePremium = insurancePolicies.reduce((s, p) => s + (Number(p.premium) || 0), 0);
  const nextExpiringPolicy = insurancePolicies[0];

  const currentMonthGroceries = settings.groceryLists?.[thisMonth] || [];
  const pendingGroceries = currentMonthGroceries.filter((g) => !g.bought);
  const pendingGroceryEstimate = pendingGroceries.reduce((s, g) => s + (Number(g.price) || 0), 0);

  const upcomingTransport = [...(settings.transportBookings || [])]
    .filter((b) => !b.travelDate || b.travelDate >= today)
    .sort((a, b) => String(a.travelDate || '').localeCompare(String(b.travelDate || '')));
  const allTransportSorted = [...(settings.transportBookings || [])].sort((a, b) =>
    String(b.travelDate || '').localeCompare(String(a.travelDate || ''))
  );

  const todayTasks = [...(settings.dailyTasks || [])]
    .filter((t) => !t.days?.length || t.days.includes(weekdayName))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const todayTasksDone = todayTasks.filter((t) => t.completed && t.completedOn === today).length;
  const taskProgressPct = todayTasks.length > 0 ? Math.round((todayTasksDone / todayTasks.length) * 100) : 0;

  const dietWeek = settings.weeklyDietPlan?.length ? settings.weeklyDietPlan : WEEKLY_DIET_PLAN;
  const workWeek = settings.weeklyWorkPlan?.length ? settings.weeklyWorkPlan : WEEKLY_WORKOUT_PLAN;
  const todayDiet = dietWeek.find((d) => d.day === weekdayName) || WEEKLY_DIET_PLAN[0];
  const todayWorkout = workWeek.find((w) => w.day === weekdayName) || WEEKLY_WORKOUT_PLAN[0];

  const pendingApprovalsCount =
    transactions.filter((t) => t.approvalStatus === 'pending').length +
    pendingApprovals.filter((a) => a.status === 'pending').length;

  const recentTx = [...transactions]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
    .slice(0, 6);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  // ============================================================================
  // FAMILY WORKSPACE DASHBOARD (strictly adheres to user's allowedModules)
  // ============================================================================
  if (userRole === 'family') {
    const can = (t: TabKey) => !allowedModules || allowedModules.has(t);
    const canLoans = can('loans');
    const canFarm = can('farm') || can('animals') || can('hatching');
    const canGrocery = can('groceryList');
    const canTransport = can('transport');
    const canBudgets = can('budgets');
    const canCards = can('cards');
    const canReminders = can('reminders');
    const canInsurance = can('insurance');
    const canDailyWork = can('dailyWork');
    const canPlanner = can('planner');
    const canCommon = can('commonExpenses');
    const canTransactions = can('transactions');

    const activeModuleLabels = [
      canLoans ? 'Loans' : '',
      canFarm ? 'Farm & Livestock' : '',
      canGrocery ? 'Groceries' : '',
      canTransport ? 'Transport' : '',
      canReminders ? 'Reminders' : '',
      canBudgets ? 'Budgets' : '',
    ].filter(Boolean);

    const kpiCount =
      (canLoans ? 2 : 0) + (canFarm ? 1 : 0) + (canGrocery || canTransport ? 1 : 0);

    return (
      <div className="space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4DDD0] dark:border-[#27354A] pb-5">
          <div>
            <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
              {new Date().toLocaleDateString('en-GB', {
                weekday: 'long',
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
              {' · '}Family Workspace · {activeModuleLabels.join(' · ') || 'Shared View'}
            </p>
            <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
              {greeting}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {can('farm') && (
              <button
                type="button"
                onClick={() => goToTab('farm')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] transition-colors whitespace-nowrap shrink-0"
              >
                <Sprout className="w-3.5 h-3.5" />
                Farm Entry
              </button>
            )}
            {canGrocery && (
              <button
                type="button"
                onClick={() => goToTab('groceryList')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] text-xs font-semibold hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] transition-colors whitespace-nowrap shrink-0"
              >
                <ShoppingBasket className="w-3.5 h-3.5 text-[#2F6647]" />
                Grocery ({pendingGroceries.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => goToTab('add')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] text-xs font-semibold hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Entry
            </button>
          </div>
        </header>

        {kpiCount > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {canLoans && (
              <>
                <MetricTile
                  label="Active Household Loans"
                  value={String(openLoanCount)}
                  meta={
                    nextLoanDue
                      ? `Next: ${nextLoanDue.loan.name} · ${formatDueBadgeText(nextLoanDue.schedule.dueInDays)}`
                      : `${activeLoans.length} tracked`
                  }
                />
                <MetricTile
                  label="Total Loan Balance"
                  value={formatINRShort(totalOutstanding)}
                  meta={`Monthly EMI ${formatINRShort(totalMonthlyEmi)}`}
                />
              </>
            )}
            {canFarm && (
              <MetricTile
                label="Farm Net (FY)"
                value={formatINRShort(farmNet)}
                meta={`In ${formatINRShort(farmIncome)} · Out ${formatINRShort(farmExpense)} · ${activeAnimals.length} animals`}
                tone={farmNet >= 0 ? 'positive' : 'negative'}
              />
            )}
            {(canGrocery || canTransport) && (
              <MetricTile
                label={canGrocery ? 'Pending Groceries' : 'Upcoming Travel'}
                value={
                  canGrocery
                    ? String(pendingGroceries.length)
                    : String(upcomingTransport.length)
                }
                meta={
                  canGrocery
                    ? `${currentMonthGroceries.length} total this month${pendingGroceryEstimate > 0 ? ` · Est. ${formatINRShort(pendingGroceryEstimate)}` : ''}`
                    : upcomingTransport[0]
                      ? `Next: ${upcomingTransport[0].route} (${fmtDateHuman(upcomingTransport[0].travelDate)})`
                      : 'No upcoming trips'
                }
              />
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {canLoans && (
            <Panel>
              <SectionHeading
                title="Household Loans"
                subtitle="Active balances, payoff progress & due dates"
                action={
                  <button
                    type="button"
                    onClick={() => goToTab('loans')}
                    className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                  >
                    Open loans
                  </button>
                }
              />
              {loanSchedules.length === 0 ? (
                <EmptyState
                  title="No active loans"
                  description="Active household and farm loans will appear here once added."
                />
              ) : (
                <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                  {loanSchedules.map(({ loan, schedule }) => (
                    <div key={loan.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                            {loan.name}
                          </div>
                          <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                            {loan.lender}
                            {' · '}
                            {schedule.balance <= 0
                              ? 'Paid off'
                              : `${fmtDateHuman(schedule.nextDue.toISOString().slice(0, 10))} (${formatDueBadgeText(schedule.dueInDays)})`}
                          </div>
                        </div>
                        <div className="text-right font-mono-num shrink-0">
                          <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            {formatINRShort(schedule.balance)}
                          </div>
                          <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                            EMI {formatINRShort(schedule.payment)}
                          </div>
                        </div>
                      </div>
                      <ProgressTrack pct={schedule.progressPct} tone="green" />
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          )}

          {canFarm && (
            <Panel>
              <SectionHeading
                title="Farm, Livestock & Hatching"
                subtitle={`${activeAnimals.length} active animals · ${milkUsers.length} milk users · ${incubatingBatches.length} incubating`}
                action={
                  <button
                    type="button"
                    onClick={() => goToTab(can('farm') ? 'farm' : can('animals') ? 'animals' : 'hatching')}
                    className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                  >
                    Open farm
                  </button>
                }
              />
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                <div className="pb-3 flex items-center justify-between">
                  <span className="text-[#535E70] dark:text-[#A6B3C6]">Active Herd Breakdown</span>
                  <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                    Cow {cowCount} · Goat {goatCount} · Hen {henCount}
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-[#535E70] dark:text-[#A6B3C6]">Dairy Supply Users</span>
                  <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                    {milkUsers.length} active
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-[#535E70] dark:text-[#A6B3C6]">Egg Hatching Tracker</span>
                  <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                    {incubatingBatches.length} incubating · {hatchedBatches.length} hatched
                  </span>
                </div>
                {nextHatch && (
                  <div className="py-3 flex items-center justify-between">
                    <span className="text-[#535E70] dark:text-[#A6B3C6]">Next Expected Hatch ({nextHatch.eggId})</span>
                    <span className="font-mono-num font-semibold text-[#B87914] dark:text-[#E7A83B]">
                      {fmtDateHuman(nextHatch.expectedHatchDate)}
                    </span>
                  </div>
                )}
                {latestAnimalLog && (
                  <div className="pt-3 flex items-center justify-between gap-3">
                    <span className="text-[#535E70] dark:text-[#A6B3C6] truncate">
                      Latest Log: {latestAnimalLog.animalType} · {latestAnimalLog.logType} ({latestAnimalLog.stage})
                    </span>
                    <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                      {fmtDateHuman(latestAnimalLog.logDate)}
                    </span>
                  </div>
                )}
              </div>
            </Panel>
          )}

          {(canGrocery || canTransport) && (
            <Panel>
              <SectionHeading
                title="Groceries & Travel"
                subtitle={`${pendingGroceries.length} items pending · ${upcomingTransport.length} upcoming bookings`}
                action={
                  <button
                    type="button"
                    onClick={() => goToTab(canGrocery ? 'groceryList' : 'transport')}
                    className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                  >
                    Manage
                  </button>
                }
              />
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                {canGrocery && (
                  <div className="pb-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        Pending This Month ({pendingGroceries.length})
                      </span>
                      {pendingGroceryEstimate > 0 && (
                        <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                          Est. {formatINR(pendingGroceryEstimate)}
                        </span>
                      )}
                    </div>
                    {pendingGroceries.length === 0 ? (
                      <p className="text-[#535E70] dark:text-[#A6B3C6]">All items bought for {thisMonth}.</p>
                    ) : (
                      <div className="space-y-1">
                        {pendingGroceries.slice(0, 4).map((item) => (
                          <div key={item.id} className="flex items-center justify-between text-[#535E70] dark:text-[#A6B3C6]">
                            <span className="truncate pr-2">
                              {item.name}
                              {item.quantity ? ` (${item.quantity})` : ''} · {item.category}
                            </span>
                            {item.price && <span className="font-mono-num shrink-0">{formatINR(Number(item.price) || 0)}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {canTransport && (
                  <div className={`${canGrocery ? 'pt-3' : ''} space-y-1.5`}>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Transport Bookings</span>
                      <button
                        type="button"
                        onClick={() => goToTab('transport')}
                        className="text-[#2F6647] dark:text-[#57B67D] font-semibold hover:underline"
                      >
                        View ({settings.transportBookings?.length || 0})
                      </button>
                    </div>
                    {allTransportSorted.length === 0 ? (
                      <p className="text-[#535E70] dark:text-[#A6B3C6]">No bookings recorded.</p>
                    ) : (
                      allTransportSorted.slice(0, 3).map((b) => (
                        <div key={b.id} className="flex items-center justify-between text-[#535E70] dark:text-[#A6B3C6]">
                          <span className="truncate pr-2">
                            {b.mode} · {b.route}
                          </span>
                          <span className="font-mono-num shrink-0">
                            {fmtDateHuman(b.travelDate)} · {formatINRShort(b.fare)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </Panel>
          )}

          {(canDailyWork || canPlanner || canReminders || canInsurance || canBudgets || canCards) && (
            <Panel>
              <SectionHeading
                title="Schedule, Limits & Renewals"
                subtitle="Permitted household tasks, reminders & policies"
                action={
                  <button
                    type="button"
                    onClick={() =>
                      goToTab(
                        canDailyWork
                          ? 'dailyWork'
                          : canReminders
                            ? 'reminders'
                            : canBudgets
                              ? 'budgets'
                              : 'planner'
                      )
                    }
                    className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                  >
                    Open
                  </button>
                }
              />
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                {canDailyWork && (
                  <div className="pb-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        Today&apos;s Daily Work ({weekdayName})
                      </span>
                      <span className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">
                        {todayTasksDone} / {todayTasks.length} done
                      </span>
                    </div>
                    <ProgressTrack pct={taskProgressPct} tone="green" />
                  </div>
                )}
                {canPlanner && (
                  <div className="py-3 space-y-1">
                    <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      Today&apos;s Plan ({weekdayName})
                    </div>
                    <div className="text-[#535E70] dark:text-[#A6B3C6] truncate">
                      Diet: {todayDiet.morning} · {todayDiet.midday}
                    </div>
                    <div className="text-[#535E70] dark:text-[#A6B3C6] truncate">
                      Workout: {todayWorkout.morning}
                    </div>
                  </div>
                )}
                {canReminders && (
                  <div className="py-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Upcoming Reminders</span>
                      <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                        {openReminders.length} open
                      </span>
                    </div>
                    {openReminders.slice(0, 3).map((r) => (
                      <div key={r.id} className="flex items-center justify-between text-[#535E70] dark:text-[#A6B3C6]">
                        <span className="truncate pr-2">{r.title}</span>
                        <span className="font-mono-num shrink-0">{formatDueBadgeText(reminderDaysUntil(r))}</span>
                      </div>
                    ))}
                  </div>
                )}
                {canInsurance && (
                  <div className="py-3 flex items-center justify-between">
                    <span className="text-[#535E70] dark:text-[#A6B3C6]">
                      Insurance Policies ({insurancePolicies.length})
                    </span>
                    <span className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">
                      {nextExpiringPolicy
                        ? `Next ${fmtDateHuman(nextExpiringPolicy.expiryDate)}`
                        : 'None added'}
                    </span>
                  </div>
                )}
                {(canBudgets || canCards) && totalBudget > 0 && (
                  <div className="pt-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Monthly Budget Used</span>
                      <span className="font-mono-num">{budgetUsedPct}%</span>
                    </div>
                    <ProgressTrack
                      pct={budgetUsedPct}
                      tone={budgetUsedPct >= 100 ? 'red' : budgetUsedPct >= 75 ? 'amber' : 'green'}
                    />
                  </div>
                )}
              </div>
            </Panel>
          )}

          {(canCommon || canTransactions) && (
            <Panel className="lg:col-span-2">
              <SectionHeading
                title="Shared Household & Farm Activity"
                subtitle={`${transactions.length} visible entries`}
                action={
                  <button
                    type="button"
                    onClick={() => goToTab(canTransactions ? 'transactions' : 'commonExpenses')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                  >
                    Full log <ArrowRight className="w-3 h-3" />
                  </button>
                }
              />
              {recentTx.length === 0 ? (
                <EmptyState
                  title="No shared entries yet"
                  description="Shared household and farm transactions visible to your profile will appear here."
                  actionLabel="Add entry"
                  onAction={() => goToTab('add')}
                />
              ) : (
                <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                  {recentTx.map((t) => {
                    const amountColor =
                      t.type === 'Income'
                        ? 'text-[#2F6647] dark:text-[#57B67D]'
                        : t.type === 'Expense'
                          ? 'text-[#B83B3B] dark:text-[#EA7373]'
                          : 'text-[#192231] dark:text-[#EEF2F7]';
                    return (
                      <div key={t.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#192231] dark:text-[#EEF2F7] truncate">
                            {t.category}
                            {t.subcategory ? ` · ${t.subcategory}` : ''}
                          </div>
                          <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                            {fmtDateHuman(t.date)} · {t.paymentMethod}
                            {t.addedBy ? ` · ${t.addedBy.split('@')[0]}` : ''}
                          </div>
                        </div>
                        <div className={`font-mono-num text-sm font-semibold shrink-0 ${amountColor}`}>
                          {t.type === 'Income' ? '+' : '-'}
                          {formatINR(t.amount)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // OWNER COMMAND DASHBOARD (Full Financial, Investment, Farm & Daily Overview)
  // ============================================================================
  const fyMonthsList = fyMonths(settings.fyStartYear);
  const trendData = fyMonthsList.map((mk) => {
    const mTx = transactions.filter((t) => monthKey(t.date) === mk);
    const income = Math.round(sumByType(mTx, 'Income'));
    const expense = Math.round(sumByType(mTx, 'Expense'));
    const invested = Math.round(sumByType(mTx, 'Investment'));
    const debt = Math.round(sumByType(mTx, 'Loan Payment'));
    return {
      key: mk,
      label: fyMonthLabel(`${mk}-01`),
      income,
      expense,
      invested,
      debt,
      capital: invested + debt,
      net: income - expense,
    };
  });
  const hasTrendActivity = trendData.some((d) => d.income > 0 || d.expense > 0 || d.capital > 0);
  const maxBarValue = Math.max(1, ...trendData.flatMap((d) => [d.income, d.expense, d.capital]));
  const hoveredTrend = trendData.find((d) => d.key === hoveredMonth);

  // Asset Allocation Shares
  const wealthSegments = [
    { label: 'Stocks', value: stockValue, tone: 'green' as const },
    { label: 'Mutual Funds', value: mfValue, tone: 'ink' as const },
    { label: 'ETFs', value: etfValue, tone: 'amber' as const },
    { label: 'Active Livestock', value: livestockValue, tone: 'green' as const },
  ];
  const totalAllocationAssets = wealthSegments.reduce((s, x) => s + x.value, 0) || 1;

  return (
    <div className="space-y-6">
      {/* Top Executive Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4DDD0] dark:border-[#27354A] pb-5">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            {new Date().toLocaleDateString('en-GB', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
            {' · '}
            {fyLabel}
            {' · '}
            Today&apos;s Spend{' '}
            <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
              {formatINR(todayExpense)}
            </span>
            {pendingApprovalsCount > 0 && (
              <>
                {' · '}
                <button
                  type="button"
                  onClick={() => goToTab('notifications')}
                  className="font-semibold text-[#B87914] dark:text-[#E7A83B] hover:underline"
                >
                  {pendingApprovalsCount} pending approval{pendingApprovalsCount === 1 ? '' : 's'}
                </button>
              </>
            )}
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
            {greeting}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-0.5 rounded-lg bg-[#EFE9DC] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A]">
            <button
              type="button"
              onClick={() => setPeriod('month')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                period === 'month'
                  ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-2xs'
                  : 'text-[#535E70] dark:text-[#A6B3C6]'
              }`}
            >
              This Month
            </button>
            <button
              type="button"
              onClick={() => setPeriod('fy')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                period === 'fy'
                  ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-2xs'
                  : 'text-[#535E70] dark:text-[#A6B3C6]'
              }`}
            >
              Full FY
            </button>
          </div>

          <button
            type="button"
            onClick={() => goToTab('add')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Entry
          </button>
          <button
            type="button"
            onClick={() => goToTab('farm')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] text-xs font-semibold hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] transition-colors whitespace-nowrap shrink-0"
          >
            <Sprout className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
            Farm
          </button>
          <button
            type="button"
            onClick={() => goToTab('investments')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] text-xs font-semibold hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] transition-colors whitespace-nowrap shrink-0"
          >
            <TrendingUp className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
            Investments
          </button>
          <button
            type="button"
            onClick={() => goToTab('assist')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] text-xs font-semibold hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] transition-colors whitespace-nowrap shrink-0"
          >
            <Briefcase className="w-3.5 h-3.5 text-[#B87914] dark:text-[#E7A83B]" />
            Daily Assist
          </button>
        </div>
      </header>

      {/* Band 1: 5-Tile Executive KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        <MetricTile
          label="Estimated Net Worth"
          value={formatINRShort(estimatedNetWorth)}
          meta={`Assets ${formatINRShort(totalAssets)} · Debt ${formatINRShort(totalOutstanding)}`}
          tone={estimatedNetWorth >= 0 ? 'positive' : 'negative'}
        />
        <MetricTile
          label={period === 'month' ? 'This Month Net' : 'FY Net Cash Flow'}
          value={formatINRShort(periodNet)}
          meta={`In ${formatINRShort(periodIncome)} · Out ${formatINRShort(periodExpense)} · ${periodSavingsRate.toFixed(0)}% saved`}
          tone={periodNet >= 0 ? 'positive' : 'negative'}
        />
        <MetricTile
          label="Investments Portfolio"
          value={formatINRShort(totalInvestmentsValue)}
          meta={
            totalInvestmentsCost > 0
              ? `P&L ${totalInvestmentsPnl >= 0 ? '+' : ''}${formatINRShort(totalInvestmentsPnl)} (${totalInvestmentsPnlPct.toFixed(1)}%)`
              : `${portfolio.length + mfPortfolio.length + etfPortfolio.length} holdings`
          }
          tone={totalInvestmentsPnl >= 0 ? 'positive' : 'negative'}
        />
        <MetricTile
          label="Outstanding Debt"
          value={formatINRShort(totalOutstanding)}
          meta={
            openLoanCount > 0
              ? `${openLoanCount} open · EMI ${formatINRShort(totalMonthlyEmi)}${nextLoanDue ? ` · ${formatDueBadgeText(nextLoanDue.schedule.dueInDays)}` : ''}`
              : 'All loans closed'
          }
        />
        <MetricTile
          label="Farm & Operations (FY)"
          value={formatINRShort(farmNet)}
          meta={`${activeAnimals.length} animals · ${milkUsers.length} milk · ${incubatingBatches.length} incubating`}
          tone={farmNet >= 0 ? 'positive' : 'negative'}
        />
      </div>

      {/* Band 2: Primary Analytics Row (FY Cash Flow + Wealth & Payment Channels) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Panel className="lg:col-span-8 flex flex-col justify-between">
          <div>
            <SectionHeading
              title="Financial Year Cash Flow & Capital Outflow"
              subtitle={`Monthly income, expense & capital deployed across ${fyLabel}`}
              action={
                hoveredTrend ? (
                  <div className="text-right text-xs font-mono-num">
                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{hoveredTrend.label}</span>
                    {' · '}
                    <span className="text-[#2F6647] dark:text-[#57B67D]">In {formatINRShort(hoveredTrend.income)}</span>
                    {' · '}
                    <span className="text-[#B83B3B] dark:text-[#EA7373]">Out {formatINRShort(hoveredTrend.expense)}</span>
                    {hoveredTrend.capital > 0 && (
                      <>
                        {' · '}
                        <span className="text-[#B87914] dark:text-[#E7A83B]">
                          Cap {formatINRShort(hoveredTrend.capital)}
                        </span>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-4 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#2F6647]" />
                      Income
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#B83B3B]" />
                      Expense
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#B87914]" />
                      Invest &amp; EMI
                    </span>
                  </div>
                )
              }
            />

            {!hasTrendActivity ? (
              <EmptyState
                title="No cash flow recorded for this financial year"
                description="Add your first income, expense, investment, or loan payment entry to see monthly cash flow trends."
                actionLabel="Log first transaction"
                onAction={() => goToTab('add')}
              />
            ) : (
              <div className="overflow-x-auto pb-2">
                <div className="min-w-[580px] h-52 flex items-end gap-1.5 pt-4 border-b border-[#E4DDD0] dark:border-[#27354A]">
                  {trendData.map((m) => {
                    const incHeight = Math.max(2, Math.round((m.income / maxBarValue) * 160));
                    const expHeight = Math.max(2, Math.round((m.expense / maxBarValue) * 160));
                    const capHeight = Math.max(2, Math.round((m.capital / maxBarValue) * 160));
                    const isActive = m.key === thisMonth || m.key === hoveredMonth;
                    return (
                      <button
                        key={m.key}
                        type="button"
                        onMouseEnter={() => setHoveredMonth(m.key)}
                        onFocus={() => setHoveredMonth(m.key)}
                        onMouseLeave={() => setHoveredMonth(null)}
                        className={`flex-1 flex flex-col items-center gap-1.5 pb-1 rounded-t-md transition-colors ${
                          isActive ? 'bg-[#F3EEE3]/80 dark:bg-[#1A2538]' : 'hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]/50'
                        }`}
                      >
                        <div className="w-full flex items-end justify-center gap-0.5 h-42 px-0.5">
                          <div
                            className="w-2.5 rounded-t-xs bg-[#2F6647] transition-all"
                            style={{ height: `${m.income > 0 ? incHeight : 2}px` }}
                            title={`${m.label} Income: ${formatINR(m.income)}`}
                          />
                          <div
                            className="w-2.5 rounded-t-xs bg-[#B83B3B] transition-all"
                            style={{ height: `${m.expense > 0 ? expHeight : 2}px` }}
                            title={`${m.label} Expense: ${formatINR(m.expense)}`}
                          />
                          <div
                            className="w-2.5 rounded-t-xs bg-[#B87914] transition-all"
                            style={{ height: `${m.capital > 0 ? capHeight : 2}px` }}
                            title={`${m.label} Invest & Loan EMI: ${formatINR(m.capital)}`}
                          />
                        </div>
                        <span className="text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                          {m.label.split(' ')[0]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 mt-4 border-t border-[#EFE9DC] dark:border-[#27354A]">
            <div>
              <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">FY Income</div>
              <div className="font-mono-num text-sm font-semibold text-[#2F6647] dark:text-[#57B67D] mt-0.5">
                {formatINRShort(fyIncome)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">FY Expense</div>
              <div className="font-mono-num text-sm font-semibold text-[#B83B3B] dark:text-[#EA7373] mt-0.5">
                {formatINRShort(fyExpense)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">FY Invested</div>
              <div className="font-mono-num text-sm font-semibold text-[#B87914] dark:text-[#E7A83B] mt-0.5">
                {formatINRShort(fyInvested)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">FY Loan Payments</div>
              <div className="font-mono-num text-sm font-semibold text-[#192231] dark:text-[#EEF2F7] mt-0.5">
                {formatINRShort(fyDebtPaid)}
              </div>
            </div>
          </div>
        </Panel>

        <Panel className="lg:col-span-4 space-y-5">
          <div>
            <SectionHeading
              title="Asset Mix & Channels"
              subtitle={`Wealth split · ${period === 'month' ? 'This month' : fyLabel} outflows`}
              action={
                <button
                  type="button"
                  onClick={() => goToTab('investments')}
                  className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  Portfolio
                </button>
              }
            />
            {totalAssets <= 0 ? (
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                Add Stocks, Mutual Funds, ETFs, or Livestock to track asset distribution.
              </p>
            ) : (
              <div className="space-y-2.5">
                {wealthSegments.map((seg) => {
                  const pct = (seg.value / totalAllocationAssets) * 100;
                  return (
                    <div key={seg.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#192231] dark:text-[#EEF2F7] font-medium">{seg.label}</span>
                        <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                          {formatINRShort(seg.value)} · {pct.toFixed(0)}%
                        </span>
                      </div>
                      <ProgressTrack pct={pct} tone={seg.tone} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-[#EFE9DC] dark:border-[#27354A]">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                Payment Channels ({period === 'month' ? 'Month' : 'FY'})
              </span>
              <span className="text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                {settings.banks?.length || 0} banks · {settings.cards?.length || 0} cards
              </span>
            </div>
            {topPaymentMethods.length === 0 ? (
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                No outflows recorded for this period.
              </p>
            ) : (
              <div className="space-y-2">
                {topPaymentMethods.map(([method, amt]) => {
                  const share = (amt / totalPaymentOutflow) * 100;
                  return (
                    <div key={method} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#535E70] dark:text-[#A6B3C6] truncate">
                        {method.replace(' Credit Card', '')}
                      </span>
                      <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] shrink-0">
                        {formatINRShort(amt)} ({share.toFixed(0)}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Panel>
      </div>

      {/* Band 3: Categories & Budgets | Loans & Credit Cards | Reminders, Insurance & Approvals */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel>
          <SectionHeading
            title="Spending & Budgets"
            subtitle={
              totalBudget > 0
                ? `${period === 'month' ? 'This month' : fyLabel} top spend · Monthly budget ${budgetUsedPct}% used`
                : `${period === 'month' ? 'This month' : fyLabel} expense distribution`
            }
            action={
              <button
                type="button"
                onClick={() => goToTab('budgets')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
              >
                <PiggyBank className="w-3.5 h-3.5" />
                Budgets
              </button>
            }
          />

          {totalBudget > 0 && (
            <div className="pb-4 mb-4 border-b border-[#EFE9DC] dark:border-[#27354A] space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                  Monthly Cap ({formatINRShort(totalMonthBudgetSpend)} / {formatINRShort(totalBudget)})
                </span>
                <span
                  className={`font-mono-num font-semibold ${
                    budgetUsedPct >= 100
                      ? 'text-[#B83B3B] dark:text-[#EA7373]'
                      : budgetUsedPct >= 75
                        ? 'text-[#B87914] dark:text-[#E7A83B]'
                        : 'text-[#2F6647] dark:text-[#57B67D]'
                  }`}
                >
                  {budgetUsedPct}%
                </span>
              </div>
              {familyBudgetTotal > 0 && (
                <div className="text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                  Home {formatINRShort(homeBudgetTotal)} · Family {formatINRShort(familyBudgetTotal)}
                </div>
              )}
              <ProgressTrack
                pct={budgetUsedPct}
                tone={budgetUsedPct >= 100 ? 'red' : budgetUsedPct >= 75 ? 'amber' : 'green'}
              />
              {overBudgetItems.filter((b) => b.pct >= 90).length > 0 && (
                <div className="text-[11px] text-[#B83B3B] dark:text-[#EA7373] pt-0.5">
                  Tight:{' '}
                  {overBudgetItems
                    .filter((b) => b.pct >= 90)
                    .slice(0, 2)
                    .map((b) => `${b.cat} (${Math.round(b.pct)}%)`)
                    .join(' · ')}
                </div>
              )}
            </div>
          )}

          {topCategories.length === 0 ? (
            <EmptyState
              title="No expenses logged"
              description="Expenses in this period will rank here by category."
              actionLabel="Add expense"
              onAction={() => goToTab('add')}
            />
          ) : (
            <div className="space-y-3">
              {topCategories.map(([cat, amount]) => (
                <div key={cat} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#192231] dark:text-[#EEF2F7] truncate pr-2">{cat}</span>
                    <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      {formatINRShort(amount)}
                    </span>
                  </div>
                  <ProgressTrack pct={(amount / maxCategorySpend) * 100} tone="ink" />
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel>
          <SectionHeading
            title="Loans & Credit Cards"
            subtitle={`${openLoanCount} open loans · ${cardUtilization.length} tracked cards`}
            action={
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => goToTab('loans')}
                  className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  Loans
                </button>
                <button
                  type="button"
                  onClick={() => goToTab('cards')}
                  className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  Cards
                </button>
              </div>
            }
          />

          <div className="space-y-4">
            {openLoanSchedules.length === 0 ? (
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">No open loans right now.</p>
            ) : (
              <div className="space-y-3 pb-3 border-b border-[#EFE9DC] dark:border-[#27354A]">
                {openLoanSchedules.slice(0, 3).map(({ loan, schedule }) => (
                  <div key={loan.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">{loan.name}</span>
                      <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] shrink-0">
                        {formatINRShort(schedule.balance)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                      <span>
                        {loan.lender} · {formatDueBadgeText(schedule.dueInDays)}
                      </span>
                      <span className="font-mono-num">EMI {formatINRShort(schedule.payment)}</span>
                    </div>
                    <ProgressTrack pct={schedule.progressPct} tone="green" />
                  </div>
                ))}
              </div>
            )}

            {cardUtilization.length === 0 ? (
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">No credit cards configured in Settings.</p>
            ) : (
              <div className="space-y-2.5">
                {cardUtilization.slice(0, 3).map((card) => {
                  const high = card.pct > 80;
                  return (
                    <div key={card.id} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[#192231] dark:text-[#EEF2F7] truncate">
                          {card.name.replace(' Credit Card', '')}
                          <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                            {' · '}Bill {card.billingDay} / Due {card.dueDay}
                          </span>
                        </span>
                        <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                          {formatINRShort(card.spend)} / {formatINRShort(card.creditLimit)}
                        </span>
                      </div>
                      <ProgressTrack pct={card.pct} tone={high ? 'red' : card.pct > 50 ? 'amber' : 'green'} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Panel>

        <Panel>
          <SectionHeading
            title="Obligations & Renewals"
            subtitle={`${openReminders.length} open reminders · ${insurancePolicies.length} policies`}
            action={
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => goToTab('reminders')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  <Bell className="w-3.5 h-3.5" />
                  Reminders
                </button>
                <button
                  type="button"
                  onClick={() => goToTab('insurance')}
                  className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  Insurance
                </button>
              </div>
            }
          />

          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
            {pendingApprovalsCount > 0 && (
              <div className="pb-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#B87914] dark:text-[#E7A83B]">
                    Family Entries Awaiting Review
                  </div>
                  <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                    {pendingApprovalsCount} queued item{pendingApprovalsCount === 1 ? '' : 's'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => goToTab('notifications')}
                  className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline shrink-0"
                >
                  Review
                </button>
              </div>
            )}

            <div className={`${pendingApprovalsCount > 0 ? 'py-3' : 'pb-3'} space-y-2`}>
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                  Upcoming Reminders ({dueSoonReminders.length} within 14d)
                </span>
                <CalendarClock className="w-3.5 h-3.5 text-[#535E70] dark:text-[#A6B3C6]" />
              </div>
              {openReminders.length === 0 ? (
                <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">No pending reminders.</p>
              ) : (
                <div className="space-y-1.5">
                  {openReminders.slice(0, 4).map((r) => {
                    const days = reminderDaysUntil(r);
                    const nextDt = reminderDateFor(r);
                    const dateStr = Number.isNaN(nextDt.getTime()) ? r.dueDate : nextDt.toISOString().slice(0, 10);
                    return (
                      <div key={r.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-[#192231] dark:text-[#EEF2F7] truncate">
                          {r.title}
                          <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]"> · {r.type}</span>
                        </span>
                        <span
                          className={`font-mono-num shrink-0 font-semibold ${
                            days <= 0
                              ? 'text-[#B83B3B] dark:text-[#EA7373]'
                              : days <= 7
                                ? 'text-[#B87914] dark:text-[#E7A83B]'
                                : 'text-[#535E70] dark:text-[#A6B3C6]'
                          }`}
                        >
                          {fmtDateHuman(dateStr)} · {formatDueBadgeText(days)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="pt-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                  Insurance Coverage ({insurancePolicies.length})
                </span>
                <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                  {formatINRShort(totalInsurancePremium)}/yr
                </span>
              </div>
              {insurancePolicies.length === 0 ? (
                <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">No policies registered yet.</p>
              ) : (
                insurancePolicies.slice(0, 2).map((p) => {
                  const days = daysUntilDate(p.expiryDate, today);
                  return (
                    <div key={p.id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#535E70] dark:text-[#A6B3C6] truncate">
                        {p.type} · {p.provider} ({p.ownerName})
                      </span>
                      <span
                        className={`font-mono-num shrink-0 ${
                          days <= 30 ? 'text-[#B87914] dark:text-[#E7A83B] font-semibold' : 'text-[#535E70] dark:text-[#A6B3C6]'
                        }`}
                      >
                        {fmtDateHuman(p.expiryDate)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </Panel>
      </div>

      {/* Band 4: Investments & ITOS | Farm, Dairy & Hatching | Daily Work, Groceries & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel>
          <SectionHeading
            title="Portfolio & ITOS Screener"
            subtitle={
              totalMonthlySip > 0
                ? `Active SIPs ${formatINRShort(totalMonthlySip)}/mo · ${stockData.length} screener stocks`
                : `${portfolio.length + mfPortfolio.length + etfPortfolio.length} total holdings`
            }
            action={
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => goToTab('investments')}
                  className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  Holdings
                </button>
                <button
                  type="button"
                  onClick={() => goToTab('itos')}
                  className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  ITOS
                </button>
              </div>
            }
          />

          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
            {[
              { label: 'Direct Stocks', count: portfolio.length, value: stockValue, pnl: stockPnl },
              { label: 'Mutual Funds', count: mfPortfolio.length, value: mfValue, pnl: mfPnl },
              { label: 'ETFs', count: etfPortfolio.length, value: etfValue, pnl: etfPnl },
            ].map((bucket) => (
              <div key={bucket.label} className="py-2.5 first:pt-0 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{bucket.label}</div>
                  <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">{bucket.count} tracked</div>
                </div>
                <div className="text-right font-mono-num">
                  <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                    {formatINRShort(bucket.value)}
                  </div>
                  <div
                    className={
                      bucket.pnl >= 0
                        ? 'text-[#2F6647] dark:text-[#57B67D]'
                        : 'text-[#B83B3B] dark:text-[#EA7373]'
                    }
                  >
                    {bucket.pnl >= 0 ? '+' : ''}
                    {formatINRShort(bucket.pnl)}
                  </div>
                </div>
              </div>
            ))}

            <div className="pt-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">ITOS Market Watchlist</span>
                <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                  {breakoutsCount} breakout · {stage2Count} Stage 2
                </span>
              </div>
              {topSignals.length === 0 ? (
                <p className="text-[#535E70] dark:text-[#A6B3C6]">
                  Add stocks in ITOS Terminal to monitor breakout and Stage 2 signals.
                </p>
              ) : (
                topSignals.map((s) => (
                  <div key={s.symbol} className="flex items-center justify-between">
                    <span className="text-[#192231] dark:text-[#EEF2F7] font-medium truncate pr-2">
                      {s.symbol} · {s.sector}
                    </span>
                    <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6] shrink-0">
                      {formatINR(s.price)} ({s.changePct >= 0 ? '+' : ''}
                      {s.changePct.toFixed(1)}%)
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </Panel>

        <Panel>
          <SectionHeading
            title="Farm, Dairy & Hatching"
            subtitle={`FY In ${formatINRShort(farmIncome)} · Out ${formatINRShort(farmExpense)}`}
            action={
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => goToTab('animals')}
                  className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  Animals
                </button>
                <button
                  type="button"
                  onClick={() => goToTab('hatching')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  <Egg className="w-3.5 h-3.5" />
                  Hatching
                </button>
              </div>
            }
          />

          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
            <div className="pb-2.5 flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Active Livestock</div>
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                  Cow {cowCount} · Goat {goatCount} · Hen {henCount}
                </div>
              </div>
              <div className="text-right font-mono-num">
                <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{activeAnimals.length} head</div>
                <div className="text-[#535E70] dark:text-[#A6B3C6]">{formatINRShort(livestockValue)} capital</div>
              </div>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Milk Supply Users</div>
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                  {milkUsers.length > 0
                    ? milkUsers
                        .slice(0, 3)
                        .map((u) => u.userName)
                        .join(', ')
                    : 'No consumers logged'}
                </div>
              </div>
              <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] shrink-0">
                {milkUsers.length} active
              </span>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Egg Incubation</div>
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                  {nextHatch
                    ? `Batch ${nextHatch.eggId} · ${nextHatch.currentStage}`
                    : `${hatchedBatches.length} completed batches`}
                </div>
              </div>
              <div className="text-right font-mono-num shrink-0">
                <div className="font-semibold text-[#B87914] dark:text-[#E7A83B]">
                  {incubatingBatches.length} incubating
                </div>
                {nextHatch && (
                  <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                    Hatch {fmtDateHuman(nextHatch.expectedHatchDate)}
                  </div>
                )}
              </div>
            </div>

            <div className="pt-2.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Latest Animal Log</span>
                <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">{animalLogs.length} total</span>
              </div>
              {latestAnimalLog ? (
                <div className="flex items-center justify-between gap-2 text-[#535E70] dark:text-[#A6B3C6]">
                  <span className="truncate">
                    {latestAnimalLog.animalType} ({latestAnimalLog.batchName || latestAnimalLog.animalId}) ·{' '}
                    {latestAnimalLog.logType}
                  </span>
                  <span className="font-mono-num shrink-0">{fmtDateHuman(latestAnimalLog.logDate)}</span>
                </div>
              ) : (
                <p className="text-[#535E70] dark:text-[#A6B3C6]">No animal health or stage logs yet.</p>
              )}
            </div>
          </div>
        </Panel>

        <Panel>
          <SectionHeading
            title="Routine, Groceries & Travel"
            subtitle={`${weekdayName} · ${settings.familyMembers?.length || 0} family profiles`}
            action={
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => goToTab('dailyWork')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  Tasks
                </button>
                <button
                  type="button"
                  onClick={() => goToTab('groceryList')}
                  className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  Grocery
                </button>
              </div>
            }
          />

          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
            <div className="pb-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Daily Work Checklist</span>
                <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">
                  {todayTasksDone} / {todayTasks.length} done ({taskProgressPct}%)
                </span>
              </div>
              <ProgressTrack pct={taskProgressPct} tone="green" />
            </div>

            <div className="py-2.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#192231] dark:text-[#EEF2F7]">
                  <HeartPulse className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
                  Today&apos;s Diet &amp; Workout
                </span>
                <button
                  type="button"
                  onClick={() => goToTab('planner')}
                  className="text-[#2F6647] dark:text-[#57B67D] font-semibold hover:underline"
                >
                  Plan
                </button>
              </div>
              <div className="text-[#535E70] dark:text-[#A6B3C6] truncate">
                Diet: {todayDiet.morning} · {todayDiet.midday}
              </div>
              <div className="text-[#535E70] dark:text-[#A6B3C6] truncate">
                Move: {todayWorkout.morning}
              </div>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Month Grocery List</div>
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] truncate">
                  {pendingGroceries.length > 0
                    ? pendingGroceries
                        .slice(0, 3)
                        .map((g) => g.name)
                        .join(', ')
                    : `${currentMonthGroceries.length} items checked`}
                </div>
              </div>
              <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] shrink-0">
                {pendingGroceries.length} left
              </span>
            </div>

            <div className="pt-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Transport Bookings</div>
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] truncate">
                  {upcomingTransport[0]
                    ? `${upcomingTransport[0].mode} · ${upcomingTransport[0].route}`
                    : allTransportSorted[0]
                      ? `Last: ${allTransportSorted[0].route}`
                      : 'No bookings added'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => goToTab('transport')}
                className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline shrink-0"
              >
                {upcomingTransport[0] ? fmtDateHuman(upcomingTransport[0].travelDate) : `${allTransportSorted.length} total`}
              </button>
            </div>
          </div>
        </Panel>
      </div>

      {/* Band 5: Recent Ledger Activity Strip */}
      <Panel>
        <SectionHeading
          title="Recent Ledger Activity"
          subtitle={`Latest ${recentTx.length} of ${transactions.length} active entries across household, farm & investments`}
          action={
            <button
              type="button"
              onClick={() => goToTab('transactions')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
            >
              Full transaction log <ArrowRight className="w-3 h-3" />
            </button>
          }
        />
        {recentTx.length === 0 ? (
          <EmptyState
            title="No transactions logged"
            description="Tap Add Entry to record your first transaction."
            actionLabel="Add transaction"
            onAction={() => goToTab('add')}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 divide-y md:divide-y-0 border-t border-[#EFE9DC] dark:border-[#27354A] pt-3">
            {recentTx.map((t) => {
              const amountColor =
                t.type === 'Income'
                  ? 'text-[#2F6647] dark:text-[#57B67D]'
                  : t.type === 'Expense'
                    ? 'text-[#B83B3B] dark:text-[#EA7373]'
                    : t.type === 'Investment'
                      ? 'text-[#B87914] dark:text-[#E7A83B]'
                      : 'text-[#192231] dark:text-[#EEF2F7]';
              return (
                <div
                  key={t.id}
                  className="py-2.5 flex items-center justify-between gap-3 border-b border-[#EFE9DC]/70 dark:border-[#27354A]/70"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#192231] dark:text-[#EEF2F7] truncate">
                      {t.category}
                      {t.subcategory ? ` · ${t.subcategory}` : ''}
                    </div>
                    <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] truncate">
                      {fmtDateHuman(t.date)} · {t.paymentMethod}
                      {t.visibility === 'Only me' ? ' · Private' : ''}
                      {t.approvalStatus === 'pending' ? ' · Pending' : ''}
                    </div>
                  </div>
                  <div className={`font-mono-num text-sm font-semibold shrink-0 ${amountColor}`}>
                    {t.type === 'Income' ? '+' : '-'}
                    {formatINR(t.amount)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}
