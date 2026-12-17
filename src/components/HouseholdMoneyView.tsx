import React from 'react';
import { List, PiggyBank, Plus, Shield } from 'lucide-react';
import type {
  BondItem,
  BudgetMap,
  ChitFundItem,
  ETFItem,
  LedgerState,
  MFItem,
  Reminder,
  TabKey,
  Transaction,
  TransactionBudgetOption,
  TransactionType,
  UserRole,
} from '../types/ledger';
import { ownerDisplayName } from '../lib/defaults';
import { AddTransactionView } from './AddTransactionView';
import { BudgetsView } from './MoneyToolsViews';
import { TransactionsView } from './TransactionsView';

export type HouseholdMoneySection =
  | 'common'
  | 'owner'
  | 'all'
  | 'addExpense'
  | 'addIncome'
  | 'budgets';

interface HouseholdMoneyViewProps {
  state: LedgerState;
  userEmail: string;
  userRole: UserRole;
  allowedModules?: Set<TabKey> | null;
  section: HouseholdMoneySection;
  initialPaymentFilter?: string;
  addInitialType?: TransactionType;
  addDraft?: Transaction | null;
  onSelectSection: (next: HouseholdMoneySection) => void;
  onAddTransaction: (
    tx: Transaction,
    autoReminder?: Reminder,
    budgetOption?: TransactionBudgetOption
  ) => Promise<void> | void;
  onDeleteTransaction: (tx: Transaction) => Promise<void> | void;
  onUpdateTransaction?: (tx: Transaction) => Promise<void> | void;
  onBulkDeleteTransactions?: (txs: Transaction[]) => Promise<void> | void;
  onBulkApproveTransactions?: (txIds: string[], approved: boolean) => Promise<void> | void;
  onBulkUpdateCategory?: (txIds: string[], category: string) => Promise<void> | void;
  onRequestDeleteTransaction?: (tx: Transaction) => Promise<void> | void;
  onApproveTransaction: (txId: string, approved: boolean) => Promise<void> | void;
  onRenewTransaction?: (tx: Transaction) => void;
  onSaveBudgets: (next: BudgetMap) => Promise<void> | void;
  onSaveFamilyBudgets?: (next: BudgetMap) => Promise<void> | void;
  onSaveMemberBudgets?: (next: Record<string, BudgetMap>) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}

export function HouseholdMoneyView({
  state,
  userEmail,
  userRole,
  allowedModules = null,
  section,
  initialPaymentFilter = '',
  addInitialType = 'Expense',
  addDraft = null,
  onSelectSection,
  onAddTransaction,
  onDeleteTransaction,
  onUpdateTransaction,
  onBulkDeleteTransactions,
  onBulkApproveTransactions,
  onBulkUpdateCategory,
  onRequestDeleteTransaction,
  onApproveTransaction,
  onRenewTransaction,
  onSaveBudgets,
  onSaveFamilyBudgets,
  onSaveMemberBudgets,
  onQueueApproval,
}: HouseholdMoneyViewProps) {
  const can = (k: TabKey) => userRole === 'owner' || !allowedModules || allowedModules.has(k);
  const canCommon = can('commonExpenses');
  const canOwner = userRole === 'owner';
  const canAll = can('transactions');
  const canAdd = can('add');
  const canBudgets = can('budgets');

  const tabs: Array<{
    key: HouseholdMoneySection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
  }> = [
    { key: 'common', label: 'Family & Farm Expenses', icon: List, visible: canCommon },
    { key: 'owner', label: 'My Private Expenses', icon: Shield, visible: canOwner },
    { key: 'all', label: 'Transaction Log', icon: List, visible: canAll },
    { key: 'addExpense', label: 'Add Expense', icon: Plus, visible: canAdd },
    { key: 'addIncome', label: 'Add Income', icon: Plus, visible: canAdd },
    { key: 'budgets', label: 'Budgets', icon: PiggyBank, visible: canBudgets },
  ];

  const visibleTabs = tabs.filter((t) => t.visible);
  const activeTab: HouseholdMoneySection = visibleTabs.some((t) => t.key === section)
    ? section
    : visibleTabs[0]?.key || 'common';

  const effectiveAddType: TransactionType =
    activeTab === 'addIncome'
      ? 'Income'
      : activeTab === 'addExpense'
        ? addDraft?.type || 'Expense'
        : addInitialType;

  return (
    <div className="space-y-6">
      <header className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
              Household Money · Expenses, Income &amp; Budgets All in One
            </p>
            <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
              Expenses, Income &amp; Budgets
            </h1>
          </div>
        </div>

        {visibleTabs.length > 1 && (
          <div
            role="tablist"
            aria-label="Household Money Sections"
            onKeyDown={(e) => {
              const idx = visibleTabs.findIndex((t) => t.key === activeTab);
              if (idx < 0) return;
              let nextIdx = -1;
              if (e.key === 'ArrowRight') nextIdx = (idx + 1) % visibleTabs.length;
              else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + visibleTabs.length) % visibleTabs.length;
              else if (e.key === 'Home') nextIdx = 0;
              else if (e.key === 'End') nextIdx = visibleTabs.length - 1;
              if (nextIdx >= 0) {
                e.preventDefault();
                const nextTab = visibleTabs[nextIdx];
                onSelectSection(nextTab.key);
                window.requestAnimationFrame(() => {
                  document.getElementById(`hm-tab-${nextTab.key}`)?.focus();
                });
              }
            }}
            className="flex flex-wrap items-center gap-1.5 p-1 bg-[#F3EEE3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] rounded-xl w-fit"
          >
            {visibleTabs.map((t) => {
              const Icon = t.icon;
              const isActive = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  id={`hm-tab-${t.key}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`hm-panel-${t.key}`}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => onSelectSection(t.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                      : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      t.key === 'addExpense'
                        ? 'text-[#B83B3B] dark:text-[#EA7373]'
                        : 'text-[#2F6647] dark:text-[#57B67D]'
                    }`}
                  />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </header>

      <div id={`hm-panel-${activeTab}`} role="tabpanel" aria-labelledby={`hm-tab-${activeTab}`}>
        {(activeTab === 'common' || activeTab === 'owner' || activeTab === 'all') && (
          <TransactionsView
            transactions={state.transactions}
            reminders={state.reminders}
            settings={state.settings}
            userRole={userRole}
            allowedModules={allowedModules}
            scope={activeTab}
            initialPaymentFilter={initialPaymentFilter}
            embedded
            onDeleteTransaction={onDeleteTransaction}
            onUpdateTransaction={onUpdateTransaction}
            onBulkDeleteTransactions={onBulkDeleteTransactions}
            onBulkApproveTransactions={onBulkApproveTransactions}
            onBulkUpdateCategory={onBulkUpdateCategory}
            onRequestDeleteTransaction={onRequestDeleteTransaction}
            onApproveTransaction={onApproveTransaction}
            onGoAdd={() => onSelectSection('addExpense')}
            onGoAddIncome={() => onSelectSection('addIncome')}
            onRenewTransaction={onRenewTransaction}
            onNavigateScope={(nextTab) => {
              if (nextTab === 'commonExpenses') onSelectSection('common');
              else if (nextTab === 'ownerExpenses') onSelectSection('owner');
              else onSelectSection('all');
            }}
          />
        )}

        {(activeTab === 'addExpense' || activeTab === 'addIncome') && (
          <AddTransactionView
            settings={state.settings}
            budgets={state.budgets}
            loans={state.loans}
            mfPortfolio={state.mfPortfolio as MFItem[]}
            chitFunds={(state.chitFunds || []) as ChitFundItem[]}
            bonds={(state.bonds || []) as BondItem[]}
            transactions={state.transactions}
            userEmail={userEmail}
            userRole={userRole}
            initialType={effectiveAddType}
            initialDraft={addDraft}
            embedded
            onAddTransaction={onAddTransaction}
          />
        )}

        {activeTab === 'budgets' && (
          <BudgetsView
            budgets={state.budgets}
            familyBudgets={state.settings.familyBudgets || {}}
            memberBudgets={state.settings.memberBudgets || {}}
            ownerLabel={ownerDisplayName(state.settings)}
            transactions={state.transactions}
            settings={state.settings}
            userRole={userRole}
            loans={state.loans}
            mfPortfolio={state.mfPortfolio as MFItem[]}
            etfPortfolio={(state.etfPortfolio || []) as ETFItem[]}
            chitFunds={(state.chitFunds || []) as ChitFundItem[]}
            reminders={state.reminders}
            embedded
            onSaveBudgets={onSaveBudgets}
            onSaveFamilyBudgets={onSaveFamilyBudgets}
            onSaveMemberBudgets={onSaveMemberBudgets}
            onQueueApproval={onQueueApproval}
          />
        )}
      </div>
    </div>
  );
}
