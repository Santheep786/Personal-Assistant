import React from 'react';
import {
  ArrowRight,
  CheckSquare,
  Egg,
  HeartPulse,
  Plus,
  ShoppingBasket,
  Sprout,
} from 'lucide-react';
import type { BudgetMap, LedgerState, TabKey, UserRole } from '../types/ledger';
import {
  bondValuation,
  calcGroceryLineTotal,
  chitValuation,
  dedupePortfolioHoldings,
  etfValuation,
  extractAnimalRegister,
  findMemberBudgetKey,
  fmtDateHuman,
  formatINR,
  formatINRShort,
  fyRange,
  getAllMemberBudgetTotal,
  getTransactionPayer,
  getTransactionPayerScope,
  isCalcTransaction,
  isDailyTaskDoneOn,
  isExpenseOutflow,
  isFarmTransaction,
  loanSchedule,
  mfValuation,
  monthKey,
  parsePaymentMetaNote,
  reminderDaysUntil,
  safeAmount,
  stockValuation,
  todayISO,
  txEffectiveDate,
} from '../lib/ledgerMath';
import { EmptyState, MetricTile, Panel, ProgressTrack, SectionHeading } from './ui';
import { DashboardLoansSection } from './DashboardLoansSection';
import { DashboardBudgetsSection } from './DashboardBudgetsSection';
import { ownerDisplayName } from '../lib/defaults';

interface DashboardProps {
  state: LedgerState;
  userRole: UserRole;
  allowedModules?: Set<TabKey> | null;
  goToTab: (tab: TabKey) => void;
  onAddIncome?: () => void;
  onAddExpense?: () => void;
  onSaveBudgets?: (next: BudgetMap) => Promise<void> | void;
  onSaveFamilyBudgets?: (next: BudgetMap) => Promise<void> | void;
  onSaveMemberBudgets?: (next: Record<string, BudgetMap>) => Promise<void> | void;
}

function formatDueBadgeText(days: number): string {
  if (days < 0) return `Overdue ${Math.abs(days)}d`;
  if (days === 0) return 'Due today';
  if (days === 1) return 'Tomorrow';
  return `In ${days}d`;
}

export function DashboardView({
  state,
  userRole,
  allowedModules = null,
  goToTab,
  onAddIncome,
  onAddExpense,
  onSaveBudgets,
  onSaveFamilyBudgets,
  onSaveMemberBudgets,
}: DashboardProps) {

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
    chitFunds = [],
    bonds = [],
    stockData,
  } = state;

  const today = todayISO();
  const thisMonth = monthKey(today);
  const { start, end } = fyRange(settings.fyStartYear);
  const weekdayName = new Date(`${today}T00:00:00`).toLocaleDateString('en-US', { weekday: 'long' });

  const calcTransactions = transactions.filter(isCalcTransaction);
  const monthTx = calcTransactions.filter((t) => monthKey(txEffectiveDate(t)) === thisMonth);
  const fyTx = calcTransactions.filter((t) => {
    const d = txEffectiveDate(t);
    return d >= start && d <= end;
  });

  // Farm, Livestock, Dairy & Hatching
  const farmIncome = fyTx
    .filter((t) => t.type === 'Income' && isFarmTransaction(t))
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const farmExpense = fyTx
    .filter((t) => isExpenseOutflow(t) && isFarmTransaction(t))
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const farmNet = farmIncome - farmExpense;

  const allAnimals = extractAnimalRegister(calcTransactions);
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
      schedule: loanSchedule(l, calcTransactions),
    }))
    .sort((a, b) => a.schedule.dueInDays - b.schedule.dueInDays);

  const openLoanSchedules = loanSchedules.filter((x) => x.schedule.balance > 0);
  const openLoanCount = openLoanSchedules.length;
  const totalOutstanding = openLoanSchedules.reduce((sum, x) => sum + x.schedule.balance, 0);
  const totalMonthlyEmi = openLoanSchedules.reduce((sum, x) => sum + x.schedule.payment, 0);
  const nextLoanDue = openLoanSchedules[0];

  // Investments & Net Worth
  const cleanStocks = dedupePortfolioHoldings(portfolio);
  const stockVals = cleanStocks.map(stockValuation);
  const stockValue = stockVals.reduce((s, v) => s + v.marketValue, 0);
  const stockInvested = stockVals.reduce((s, v) => s + v.invested, 0);
  const stockPnl = stockValue - stockInvested;

  const mfVals = mfPortfolio.map((m) => mfValuation(m, calcTransactions));
  const mfValue = mfVals.reduce((s, v) => s + v.marketValue, 0);
  const mfInvested = mfVals.reduce((s, v) => s + v.invested, 0);
  const mfPnl = mfValue - mfInvested;
  const mfMonthlySip = mfPortfolio
    .filter((m) => m.investmentType === 'SIP' && m.mfStatus !== 'Paused' && m.mfStatus !== 'Closed')
    .reduce((s, m) => s + (Number(m.monthlyAmount) || 0), 0);

  const etfVals = etfPortfolio.map(etfValuation);
  const etfValue = etfVals.reduce((s, v) => s + v.marketValue, 0);
  const etfInvested = etfVals.reduce((s, v) => s + v.invested, 0);
  const etfPnl = etfValue - etfInvested;
  const etfMonthlySip = etfPortfolio
    .filter((e) => e.investmentType === 'SIP')
    .reduce((s, e) => s + (Number(e.monthlyAmount) || 0), 0);

  const chitVals = chitFunds.map((c) => chitValuation(c, calcTransactions));
  const chitValue = chitVals.reduce((s, v) => s + v.marketValue, 0);
  const chitPnl = chitVals.reduce((s, v) => s + v.pnl, 0);

  const bondVals = bonds.map((b) => bondValuation(b, calcTransactions));
  const bondValue = bondVals.reduce((s, v) => s + v.marketValue, 0);
  const bondPnl = bondVals.reduce((s, v) => s + v.pnl, 0);

  const totalMonthlySip = mfMonthlySip + etfMonthlySip;

  // Market Watchlist Signals
  const breakoutsCount = stockData.filter((s) => s.breakout).length;
  const stage2Count = stockData.filter((s) => s.stage2).length;
  const topSignals = [...stockData]
    .filter((s) => s.breakout || s.stage2 || s.smartMoney)
    .sort((a, b) => Number(b.breakout) - Number(a.breakout) || (b.rs || 0) - (a.rs || 0))
    .slice(0, 3);

  // Budgets (Home + Member Budgets + Shared Family) — strictly scoped by who paid
  const familyBudgets = settings.familyBudgets || {};
  const memberBudgets = settings.memberBudgets || {};
  const homeBudgetTotal = Object.values(budgets).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0);
  const sharedFamilyBudgetTotal = Object.values(familyBudgets).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0);
  const memberBudgetTotal = getAllMemberBudgetTotal(memberBudgets);
  const familyBudgetTotal = sharedFamilyBudgetTotal + memberBudgetTotal;
  const totalBudget = homeBudgetTotal + familyBudgetTotal;

  const myMonthSpendByCat: Record<string, number> = {};
  const familyMonthSpendByCat: Record<string, number> = {};
  const memberMonthSpendByCat: Record<string, Record<string, number>> = {};
  for (const t of monthTx) {
    if (!isExpenseOutflow(t)) continue;
    const amt = safeAmount(t.amount);
    if (getTransactionPayerScope(t, settings) === 'my') {
      myMonthSpendByCat[t.category] = (myMonthSpendByCat[t.category] || 0) + amt;
    } else {
      familyMonthSpendByCat[t.category] = (familyMonthSpendByCat[t.category] || 0) + amt;
      const rawPayer = getTransactionPayer(t, settings);
      const matchedKey = findMemberBudgetKey(memberBudgets, rawPayer, settings);
      const payerKey = matchedKey || rawPayer.trim().toLowerCase();
      if (!memberMonthSpendByCat[payerKey]) memberMonthSpendByCat[payerKey] = {};
      memberMonthSpendByCat[payerKey][t.category] = (memberMonthSpendByCat[payerKey][t.category] || 0) + amt;
    }
  }

  const totalMonthBudgetSpend =
    Object.entries(budgets).reduce(
      (s, [cat, lim]) => s + ((Number(lim) || 0) > 0 ? myMonthSpendByCat[cat] || 0 : 0),
      0
    ) +
    Object.entries(familyBudgets).reduce(
      (s, [cat, lim]) => s + ((Number(lim) || 0) > 0 ? familyMonthSpendByCat[cat] || 0 : 0),
      0
    ) +
    Object.entries(memberBudgets).reduce((sum, [memberName, mMap]) => {
      const mSpend =
        memberMonthSpendByCat[memberName] ||
        memberMonthSpendByCat[memberName.trim().toLowerCase()] ||
        {};
      return (
        sum +
        Object.entries(mMap || {}).reduce(
          (s, [cat, lim]) => s + ((Number(lim) || 0) > 0 ? mSpend[cat] || 0 : 0),
          0
        )
      );
    }, 0);

  const budgetUsedPct = totalBudget > 0 ? Math.round((totalMonthBudgetSpend / totalBudget) * 100) : 0;

  // Reminders, Insurance, Groceries, Transport, Daily Tasks & Plans
  const openReminders = [...reminders]
    .filter((r) => !r.completed)
    .sort((a, b) => reminderDaysUntil(a) - reminderDaysUntil(b));

  const insurancePolicies = [...(settings.insurancePolicies || [])].sort((a, b) =>
    String(a.expiryDate || '9999').localeCompare(String(b.expiryDate || '9999'))
  );
  const nextExpiringPolicy = insurancePolicies[0];

  const currentMonthGroceries = settings.groceryLists?.[thisMonth] || [];
  const pendingGroceries = currentMonthGroceries.filter((g) => !g.bought);
  const pendingGroceryEstimate = pendingGroceries.reduce(
    (s, g) => s + calcGroceryLineTotal(g.price, g.quantity),
    0
  );

  const upcomingTransport = [...(settings.transportBookings || [])]
    .filter((b) => Boolean(b.travelDate && b.travelDate >= today))
    .sort((a, b) => String(a.travelDate || '').localeCompare(String(b.travelDate || '')));
  const allTransportSorted = [...(settings.transportBookings || [])].sort((a, b) =>
    String(b.travelDate || '').localeCompare(String(a.travelDate || ''))
  );

  const todayTasks = [...(settings.dailyTasks || [])]
    .filter((t) => !t.days?.length || t.days.includes(weekdayName))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const todayTasksDone = todayTasks.filter((t) => isDailyTaskDoneOn(t, today)).length;
  const taskProgressPct = todayTasks.length > 0 ? Math.round((todayTasksDone / todayTasks.length) * 100) : 0;

  const dietWeek = settings.weeklyDietPlan || [];
  const workWeek = settings.weeklyWorkPlan || [];
  const todayDiet = dietWeek.find((d) => d.day === weekdayName);
  const todayWorkout = workWeek.find((w) => w.day === weekdayName);

  const recentTx = [...transactions]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
    .slice(0, 6);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const ownerLabel = settings.ownerProfile?.name?.trim() || ownerDisplayName(settings);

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
                Farm Register
              </button>
            )}
            {canGrocery && (
              <button
                type="button"
                onClick={() => goToTab('groceryList')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] text-xs font-semibold hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] transition-colors whitespace-nowrap shrink-0"
              >
                <ShoppingBasket className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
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

        {(canBudgets || canCommon || canTransactions) && (
          <DashboardBudgetsSection
            myBudgets={budgets}
            familyBudgets={familyBudgets}
            memberBudgets={memberBudgets}
            transactions={calcTransactions}
            settings={settings}
            fyStartYear={settings.fyStartYear}
            ownerLabel={ownerLabel}
            showMyScope={false}
            loans={loans}
            mfPortfolio={mfPortfolio}
            etfPortfolio={etfPortfolio}
            chitFunds={chitFunds}
            reminders={reminders}
            onOpenBudgets={canBudgets ? () => goToTab('budgets') : undefined}
            onAddIncome={onAddIncome}
            onAddExpense={onAddExpense}
            onSaveBudgets={onSaveBudgets}
            onSaveFamilyBudgets={onSaveFamilyBudgets}
            onSaveMemberBudgets={onSaveMemberBudgets}
          />
        )}

        {canLoans && (
          <DashboardLoansSection
            loans={loans}
            transactions={calcTransactions}
            onOpenLoans={() => goToTab('loans')}
            title="Household Loans & Amount Breakdown"
          />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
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
                            {calcGroceryLineTotal(item.price, item.quantity) > 0 && (
                              <span className="font-mono-num shrink-0">
                                {formatINR(calcGroceryLineTotal(item.price, item.quantity))}
                              </span>
                            )}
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
                      {todayDiet && (todayDiet.morning || todayDiet.midday)
                        ? `Diet: ${[todayDiet.morning, todayDiet.midday].filter(Boolean).join(' · ')}`
                        : 'Diet: Not configured yet'}
                    </div>
                    <div className="text-[#535E70] dark:text-[#A6B3C6] truncate">
                      {todayWorkout?.morning ? `Workout: ${todayWorkout.morning}` : 'Workout: Not configured yet'}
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
                    const payer = getTransactionPayer(t, settings);
                    const amountColor =
                      t.type === 'Income'
                        ? 'text-[#2F6647] dark:text-[#57B67D]'
                        : isExpenseOutflow(t)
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
                            {fmtDateHuman(t.date)} · {parsePaymentMetaNote(t, settings).via || t.paymentMethod} ·{' '}
                            {t.type === 'Income' ? 'Received by' : 'Paid by'} {payer}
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
  return (
    <div className="space-y-6">
      {/* Band 1: Full-Width Expense Manager (Monthly / Yearly) */}
      <DashboardBudgetsSection
        myBudgets={budgets}
        familyBudgets={familyBudgets}
        memberBudgets={memberBudgets}
        transactions={calcTransactions}
        settings={settings}
        fyStartYear={settings.fyStartYear}
        ownerLabel={ownerLabel}
        showMyScope={true}
        loans={loans}
        mfPortfolio={mfPortfolio}
        etfPortfolio={etfPortfolio}
        chitFunds={chitFunds}
        reminders={reminders}
        onOpenBudgets={() => goToTab('budgets')}
        onAddIncome={onAddIncome}
        onAddExpense={onAddExpense}
        onSaveBudgets={onSaveBudgets}
        onSaveFamilyBudgets={onSaveFamilyBudgets}
        onSaveMemberBudgets={onSaveMemberBudgets}
      />

      {/* Band 2: Portfolio & Market | Farm, Dairy & Hatching | Routine, Groceries & Travel */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel>
          <SectionHeading
            title="Portfolio & Screener"
            subtitle={
              totalMonthlySip > 0
                ? `Active SIPs ${formatINRShort(totalMonthlySip)}/mo · ${stockData.length} screener stocks`
                : `${cleanStocks.length + mfPortfolio.length + etfPortfolio.length + chitFunds.length + bonds.length} total holdings`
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
                  onClick={() => goToTab('market')}
                  className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline whitespace-nowrap"
                >
                  Market
                </button>
              </div>
            }
          />

          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
            {[
              { label: 'Direct Stocks', count: cleanStocks.length, value: stockValue, pnl: stockPnl },
              { label: 'Mutual Funds', count: mfPortfolio.length, value: mfValue, pnl: mfPnl },
              { label: 'ETFs', count: etfPortfolio.length, value: etfValue, pnl: etfPnl },
              { label: 'Bonds', count: bonds.length, value: bondValue, pnl: bondPnl },
              { label: 'Chit Funds', count: chitFunds.length, value: chitValue, pnl: chitPnl },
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
                <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Market Watchlist</span>
                <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                  {breakoutsCount} breakout · {stage2Count} Stage 2
                </span>
              </div>
              {topSignals.length === 0 ? (
                <p className="text-[#535E70] dark:text-[#A6B3C6]">
                  Add stocks in Market Workspace to monitor breakout and Stage 2 signals.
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
                {todayDiet && (todayDiet.morning || todayDiet.midday)
                  ? `Diet: ${[todayDiet.morning, todayDiet.midday].filter(Boolean).join(' · ')}`
                  : 'Diet: Not configured yet'}
              </div>
              <div className="text-[#535E70] dark:text-[#A6B3C6] truncate">
                {todayWorkout?.morning ? `Move: ${todayWorkout.morning}` : 'Move: Not configured yet'}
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

      {/* Band 3: Full-Width All Loans & Amount Analytics */}
      <DashboardLoansSection
        loans={loans}
        transactions={calcTransactions}
        onOpenLoans={() => goToTab('loans')}
      />
    </div>
  );
}
