import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Check,
  CreditCard,
  Download,
  Edit3,
  Landmark,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  LedgerSettings,
  RecordVisibility,
  Reminder,
  TabKey,
  Transaction,
  TransactionType,
  UserRole,
} from '../types/ledger';
import { currentFYStartYear } from '../lib/defaults';
import {
  buildPayerOptions,
  categoriesFor,
  classifyPaymentChannel,
  csvSafeCell,
  extractActiveRenewalExpenses,
  fmtDateHuman,
  formatINR,
  formatINRShort,
  fyRange,
  getOutflowBucket,
  getTransactionPayer,
  getTransactionPayerScope,
  isAnimalExpenseTransaction,
  isCalcTransaction,
  isExpenseOutflow,
  isFarmTransaction,
  monthKey,
  monthLabel,
  parsePaymentMetaNote,
  parseRenewalMeta,
  paymentMethodsFor,
  rebuildNotesWithPaymentMeta,
  safeAmount,
  todayISO,
  txEffectiveDate,
  type PaymentChannelKind,
} from '../lib/ledgerMath';
import { ConfirmModal, EmptyState, Panel, SectionHeading } from './ui';

interface TransactionsViewProps {
  transactions: Transaction[];
  reminders?: Reminder[];
  settings?: LedgerSettings;
  userRole: UserRole;
  allowedModules?: Set<TabKey> | null;
  scope?: 'all' | 'owner' | 'common';
  initialPaymentFilter?: string;
  embedded?: boolean;
  onDeleteTransaction: (tx: Transaction) => Promise<void> | void;
  onUpdateTransaction?: (tx: Transaction) => Promise<void> | void;
  onBulkDeleteTransactions?: (txs: Transaction[]) => Promise<void> | void;
  onBulkApproveTransactions?: (txIds: string[], approved: boolean) => Promise<void> | void;
  onBulkUpdateCategory?: (txIds: string[], category: string) => Promise<void> | void;
  onRequestDeleteTransaction?: (tx: Transaction) => Promise<void> | void;
  onApproveTransaction: (txId: string, approved: boolean) => Promise<void> | void;
  onGoAdd: () => void;
  onGoAddIncome?: () => void;
  onRenewTransaction?: (tx: Transaction) => void;
  onNavigateScope?: (nextTab: 'commonExpenses' | 'ownerExpenses' | 'transactions') => void;
}

export function TransactionsView({
  transactions,
  reminders = [],
  settings,
  userRole,
  allowedModules = null,
  scope = 'all',
  initialPaymentFilter = '',
  embedded = false,
  onDeleteTransaction,
  onUpdateTransaction,
  onBulkDeleteTransactions,
  onBulkApproveTransactions,
  onBulkUpdateCategory,
  onRequestDeleteTransaction,
  onApproveTransaction,
  onGoAdd,
  onGoAddIncome,
  onRenewTransaction,
  onNavigateScope,
}: TransactionsViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'All' | TransactionType>('All');
  const [payerFilter, setPayerFilter] = useState<string>('All');
  const [channelFilter, setChannelFilter] = useState<'All' | PaymentChannelKind>('All');
  const [paymentFilter, setPaymentFilter] = useState(initialPaymentFilter);
  const [sortBy, setSortBy] = useState<'date' | 'amount'>('date');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);
  const [actionError, setActionError] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkCategory, setBulkCategory] = useState<string>(() =>
    categoriesFor('Expense', settings, transactions)[0] || 'Groceries'
  );
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false);

  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editType, setEditType] = useState<TransactionType>('Expense');
  const [editCategory, setEditCategory] = useState('');
  const [editSubcategory, setEditSubcategory] = useState('');
  const [editPaidBy, setEditPaidBy] = useState('');
  const [editPaidByCustom, setEditPaidByCustom] = useState('');
  const [editMethod, setEditMethod] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editVisibility, setEditVisibility] = useState<RecordVisibility>('Household');
  const [editNotes, setEditNotes] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const editPayerOptions = useMemo(() => buildPayerOptions(settings), [settings]);

  useEffect(() => {
    setPaymentFilter(initialPaymentFilter);
  }, [initialPaymentFilter]);

  useEffect(() => {
    if (!editingTx) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editSaving) setEditingTx(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingTx, editSaving]);

  const openEditModal = (tx: Transaction) => {
    const meta = parsePaymentMetaNote(tx, settings);
    setEditingTx(tx);
    setEditDate(tx.date);
    setEditType(tx.type);
    setEditCategory(tx.category);
    setEditSubcategory(tx.subcategory || '');
    const matchedPayer = editPayerOptions.find((p) => p.toLowerCase() === meta.paidBy.toLowerCase());
    if (matchedPayer) {
      setEditPaidBy(matchedPayer);
      setEditPaidByCustom('');
    } else if (meta.paidBy) {
      setEditPaidBy('__custom__');
      setEditPaidByCustom(meta.paidBy);
    } else {
      setEditPaidBy(editPayerOptions[0] || 'Household / Joint');
      setEditPaidByCustom('');
    }
    setEditMethod(meta.via || tx.paymentMethod || 'Cash');
    setEditAmount(String(tx.amount));
    setEditVisibility(tx.visibility || 'Household');
    setEditNotes(meta.cleanNotes || (tx.notes.startsWith('[') ? '' : tx.notes));
    setActionError('');
  };

  const payerFilterOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const add = (val: string) => {
      const trimmed = val.trim();
      if (!trimmed) return;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(trimmed);
    };
    buildPayerOptions(settings).forEach(add);
    transactions.forEach((t) => add(getTransactionPayer(t, settings)));
    return list;
  }, [transactions, settings]);

  const baseScopeTx = useMemo(() => {
    return transactions.filter((t) => {
      if (userRole !== 'owner' && t.visibility === 'Only me') return false;
      if (scope === 'owner' && getTransactionPayerScope(t, settings) !== 'my') return false;
      if (
        scope === 'common' &&
        getTransactionPayerScope(t, settings) !== 'family' &&
        !isFarmTransaction(t)
      ) {
        return false;
      }
      if (typeFilter !== 'All') {
        if (typeFilter === 'Expense') {
          if (t.type !== 'Expense' && !isAnimalExpenseTransaction(t)) return false;
        } else if (typeFilter === 'Investment') {
          if (t.type !== 'Investment' || isAnimalExpenseTransaction(t)) return false;
        } else if (t.type !== typeFilter) {
          return false;
        }
      }
      const payer = getTransactionPayer(t, settings);
      const via = parsePaymentMetaNote(t, settings).via || t.paymentMethod;
      if (payerFilter !== 'All' && payer.toLowerCase() !== payerFilter.toLowerCase()) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${t.category} ${t.subcategory} ${via} ${t.paymentMethod} ${payer} ${t.notes} ${t.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, settings, userRole, scope, typeFilter, payerFilter, search]);

  const channelBreakdown = useMemo(() => {
    const bankMap = new Map<string, { name: string; amount: number; count: number }>();
    const cardMap = new Map<string, { name: string; amount: number; count: number }>();
    const otherMap = new Map<string, { name: string; kind: PaymentChannelKind; amount: number; count: number }>();
    let bankTotal = 0;
    let bankCount = 0;
    let cardTotal = 0;
    let cardCount = 0;
    let upiTotal = 0;
    let upiCount = 0;
    let cashTotal = 0;
    let cashCount = 0;

    for (const t of baseScopeTx) {
      if (!isExpenseOutflow(t)) continue;
      const amt = Number(t.amount) || 0;
      const via = parsePaymentMetaNote(t, settings).via || t.paymentMethod;
      const info = classifyPaymentChannel(via, settings);
      if (info.kind === 'Bank') {
        bankTotal += amt;
        bankCount += 1;
        const prev = bankMap.get(info.methodLabel) || { name: info.methodLabel, amount: 0, count: 0 };
        prev.amount += amt;
        prev.count += 1;
        bankMap.set(info.methodLabel, prev);
      } else if (info.kind === 'Credit Card') {
        cardTotal += amt;
        cardCount += 1;
        const prev = cardMap.get(info.methodLabel) || { name: info.methodLabel, amount: 0, count: 0 };
        prev.amount += amt;
        prev.count += 1;
        cardMap.set(info.methodLabel, prev);
      } else {
        if (info.kind === 'UPI') {
          upiTotal += amt;
          upiCount += 1;
        } else {
          cashTotal += amt;
          cashCount += 1;
        }
        const prev = otherMap.get(info.methodLabel) || {
          name: info.methodLabel,
          kind: info.kind,
          amount: 0,
          count: 0,
        };
        prev.amount += amt;
        prev.count += 1;
        otherMap.set(info.methodLabel, prev);
      }
    }

    return {
      bankTotal,
      bankCount,
      cardTotal,
      cardCount,
      upiTotal,
      upiCount,
      cashTotal,
      cashCount,
      banks: Array.from(bankMap.values()).sort((a, b) => b.amount - a.amount),
      cards: Array.from(cardMap.values()).sort((a, b) => b.amount - a.amount),
      others: Array.from(otherMap.values()).sort((a, b) => b.amount - a.amount),
    };
  }, [baseScopeTx, settings]);

  const visibleTx = useMemo(() => {
    return baseScopeTx.filter((t) => {
      const via = parsePaymentMetaNote(t, settings).via || t.paymentMethod;
      const info = classifyPaymentChannel(via, settings);
      if (channelFilter !== 'All' && info.kind !== channelFilter) return false;
      if (paymentFilter && info.methodLabel !== paymentFilter && t.paymentMethod !== paymentFilter) return false;
      return true;
    });
  }, [baseScopeTx, settings, channelFilter, paymentFilter]);

  const sortedTx = useMemo(() => {
    const list = [...visibleTx];
    list.sort((a, b) => {
      if (sortBy === 'amount') {
        return sortDir === 'desc' ? b.amount - a.amount : a.amount - b.amount;
      }
      const cmp = String(a.date).localeCompare(String(b.date));
      return sortDir === 'desc' ? -cmp : cmp;
    });
    return list;
  }, [visibleTx, sortBy, sortDir]);

  const pendingApprovals = transactions.filter((t) => t.approvalStatus === 'pending');

  const scopedActiveRenewals = useMemo(() => {
    const scopeFiltered = transactions.filter((t) => {
      if (userRole !== 'owner' && t.visibility === 'Only me') return false;
      if (scope === 'owner' && getTransactionPayerScope(t, settings) !== 'my') return false;
      if (
        scope === 'common' &&
        getTransactionPayerScope(t, settings) !== 'family' &&
        !isFarmTransaction(t)
      ) {
        return false;
      }
      return true;
    });
    return extractActiveRenewalExpenses(scopeFiltered, reminders);
  }, [transactions, reminders, settings, userRole, scope]);

  const completingRenewals = useMemo(
    () => scopedActiveRenewals.filter((item) => item.meta.isExpired || item.meta.isCompletingSoon),
    [scopedActiveRenewals]
  );

  const toggleSort = (col: 'date' | 'amount') => {
    if (sortBy === col) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const exportCsv = () => {
    const headers = ['Date', 'Type', 'Category', 'Subcategory', 'Paid By', 'Payment Method', 'Amount', 'Visibility', 'Notes'];
    const rows = sortedTx.map((t) => [
      t.date,
      t.type,
      t.category,
      t.subcategory,
      getTransactionPayer(t, settings),
      parsePaymentMetaNote(t, settings).via || t.paymentMethod,
      String(t.amount),
      t.visibility,
      parsePaymentMetaNote(t, settings).cleanNotes || t.notes,
    ]);
    const csv = [
      headers.map((h) => csvSafeCell(h)).join(','),
      ...rows.map((r) => r.map((c) => csvSafeCell(c)).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ledger-transactions-${todayISO()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const selectedSortedTx = useMemo(
    () => sortedTx.filter((t) => selectedIds.has(t.id)),
    [sortedTx, selectedIds]
  );
  const allVisibleSelected = sortedTx.length > 0 && selectedSortedTx.length === sortedTx.length;
  const selectedPendingIds = useMemo(
    () => selectedSortedTx.filter((t) => t.approvalStatus === 'pending').map((t) => t.id),
    [selectedSortedTx]
  );
  const bulkCategoryOptions = useMemo(
    () => categoriesFor('Expense', settings, transactions),
    [settings, transactions]
  );

  const toggleSelectTx = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(sortedTx.map((t) => t.id)));
    }
  };

  const title =
    scope === 'owner'
      ? 'My Expenses'
      : scope === 'common'
        ? 'Family & Farm Expenses'
        : 'Transaction Log';

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            {embedded ? `${title} · ` : ''}
            {sortedTx.length} matching entries
            {paymentFilter ? ` · Filtered by ${paymentFilter}` : ''}
          </p>
          {!embedded && (
            <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">{title}</h1>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(paymentFilter || channelFilter !== 'All') && (
            <button
              type="button"
              onClick={() => {
                setPaymentFilter('');
                setChannelFilter('All');
              }}
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]"
            >
              Clear payment filter
            </button>
          )}
          {onGoAddIncome && (
            <button
              type="button"
              onClick={onGoAddIncome}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Income
            </button>
          )}
          <button
            type="button"
            onClick={onGoAdd}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5 text-[#B83B3B] dark:text-[#EA7373]" />
            Add Expense
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download CSV
          </button>
        </div>
      </header>

      {actionError && (
        <div className="px-4 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373]">
          {actionError}
        </div>
      )}

      {/* Expenses & Income Overview */}
      {(() => {
        const thisMonth = monthKey(todayISO());
        const thisMonthName = monthLabel(thisMonth);
        const fyStart = settings?.fyStartYear ?? currentFYStartYear();
        const { start, end } = fyRange(fyStart);
        const fyLabel = `FY ${fyStart}–${String(fyStart + 1).slice(-2)}`;
        const visibleCalcTx = transactions.filter(
          (t) => (userRole === 'owner' || t.visibility !== 'Only me') && isCalcTransaction(t)
        );
        const monthOutflows = visibleCalcTx.filter(
          (t) => isExpenseOutflow(t) && monthKey(txEffectiveDate(t)) === thisMonth
        );
        const fyOutflows = visibleCalcTx.filter((t) => {
          const d = txEffectiveDate(t);
          return isExpenseOutflow(t) && d >= start && d <= end;
        });
        const isInc = (t: Transaction) =>
          t.type === 'Income' || String(t.category || '').trim().toLowerCase() === 'mutual fund swp';
        const monthIncomes = visibleCalcTx.filter(
          (t) => isInc(t) && monthKey(txEffectiveDate(t)) === thisMonth
        );
        const fyIncomes = visibleCalcTx.filter((t) => {
          const d = txEffectiveDate(t);
          return isInc(t) && d >= start && d <= end;
        });

        const monthOutTotal = monthOutflows.reduce((s, t) => s + safeAmount(t.amount), 0);
        const fyOutTotal = fyOutflows.reduce((s, t) => s + safeAmount(t.amount), 0);
        const monthIncTotal = monthIncomes.reduce((s, t) => s + safeAmount(t.amount), 0);
        const fyIncTotal = fyIncomes.reduce((s, t) => s + safeAmount(t.amount), 0);
        const monthMyOut = monthOutflows
          .filter((t) => getTransactionPayerScope(t, settings) === 'my')
          .reduce((s, t) => s + safeAmount(t.amount), 0);
        const monthFamilyOut = monthOutflows
          .filter((t) => getTransactionPayerScope(t, settings) === 'family')
          .reduce((s, t) => s + safeAmount(t.amount), 0);
        const monthNet = monthIncTotal - monthOutTotal;

        const payerTotals = new Map<string, { name: string; out: number; inc: number; count: number }>();
        for (const t of [...fyOutflows, ...fyIncomes]) {
          const p = getTransactionPayer(t, settings);
          const prev = payerTotals.get(p) || { name: p, out: 0, inc: 0, count: 0 };
          if (isInc(t)) prev.inc += safeAmount(t.amount);
          else prev.out += safeAmount(t.amount);
          prev.count += 1;
          payerTotals.set(p, prev);
        }
        const topMembers = Array.from(payerTotals.values())
          .sort((a, b) => b.out - a.out || b.inc - a.inc)
          .slice(0, 4);

        const canAccessScope = (k: TabKey) =>
          userRole === 'owner' || (allowedModules ? allowedModules.has(k) : true);
        const recentEntries = transactions
          .filter((t) => userRole === 'owner' || t.visibility !== 'Only me')
          .sort((a, b) => txEffectiveDate(b).localeCompare(txEffectiveDate(a)))
          .slice(0, 4);

        return (
          <Panel>
            <SectionHeading
              title="Expenses & Income Overview"
              subtitle={`${thisMonthName} & ${fyLabel} · Quick overview of My Expenses, Family Expenses & Income entries`}
            />

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
              <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-3">
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">This Month Expenses</div>
                <div className="font-mono-num text-base font-semibold text-[#B83B3B] dark:text-[#EA7373] mt-0.5">
                  {formatINRShort(monthOutTotal)}
                </div>
                <div className="text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6] mt-0.5 truncate">
                  {userRole === 'owner'
                    ? `My ${formatINRShort(monthMyOut)} · Family ${formatINRShort(monthFamilyOut)}`
                    : `${monthOutflows.length} payment${monthOutflows.length === 1 ? '' : 's'}`}
                </div>
              </div>

              <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-3">
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">This Month Income</div>
                <div className="font-mono-num text-base font-semibold text-[#2F6647] dark:text-[#57B67D] mt-0.5">
                  +{formatINRShort(monthIncTotal)}
                </div>
                <div className="text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                  Net {monthNet >= 0 ? '+' : '-'}
                  {formatINRShort(Math.abs(monthNet))}
                </div>
              </div>

              <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-3">
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">{fyLabel} Expenses</div>
                <div className="font-mono-num text-base font-semibold text-[#192231] dark:text-[#EEF2F7] mt-0.5">
                  {formatINRShort(fyOutTotal)}
                </div>
                <div className="text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                  {fyOutflows.length} outflow entries
                </div>
              </div>

              <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-3">
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">{fyLabel} Income</div>
                <div className="font-mono-num text-base font-semibold text-[#2F6647] dark:text-[#57B67D] mt-0.5">
                  +{formatINRShort(fyIncTotal)}
                </div>
                <div className="text-[10px] font-mono-num text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                  {fyIncomes.length} income entries
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-3 space-y-2 text-xs">
                <div className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                  {fyLabel} Expenses &amp; Income by Member
                </div>
                {topMembers.length === 0 ? (
                  <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                    No expenses or income logged in {fyLabel} yet.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {topMembers.map((m) => (
                      <div key={m.name} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate font-medium text-[#192231] dark:text-[#EEF2F7]">
                          {m.name} ({m.count})
                        </span>
                        <span className="font-mono-num whitespace-nowrap shrink-0">
                          <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            Out {formatINRShort(m.out)}
                          </span>
                          {m.inc > 0 && (
                            <span className="text-[#2F6647] dark:text-[#57B67D] font-semibold ml-2">
                              In +{formatINRShort(m.inc)}
                            </span>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-3 space-y-2 text-xs">
                <div className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                  Recent Expenses &amp; Income
                </div>
                {recentEntries.length === 0 ? (
                  <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">No transactions recorded yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {recentEntries.map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate text-[#192231] dark:text-[#EEF2F7]">
                          {fmtDateHuman(t.date)} · {t.category} · {getTransactionPayer(t, settings)}
                        </span>
                        <span
                          className={`font-mono-num font-semibold whitespace-nowrap shrink-0 ${
                            t.type === 'Income'
                              ? 'text-[#2F6647] dark:text-[#57B67D]'
                              : 'text-[#192231] dark:text-[#EEF2F7]'
                          }`}
                        >
                          {t.type === 'Income' ? '+' : '-'}
                          {formatINRShort(t.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {onNavigateScope && (
              <div className="flex flex-wrap items-center gap-2 pt-3 mt-4 border-t border-[#EFE9DC] dark:border-[#27354A]">
                {canAccessScope('commonExpenses') && (
                  <button
                    type="button"
                    onClick={() => onNavigateScope('commonExpenses')}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors ${
                      scope === 'common'
                        ? 'border-[#2F6647] bg-[#2F6647] text-white'
                        : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] hover:bg-[#EFE9DC] dark:hover:bg-[#223047]'
                    }`}
                  >
                    Family &amp; Farm Expenses
                  </button>
                )}
                {userRole === 'owner' && (
                  <button
                    type="button"
                    onClick={() => onNavigateScope('ownerExpenses')}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors ${
                      scope === 'owner'
                        ? 'border-[#2F6647] bg-[#2F6647] text-white'
                        : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] hover:bg-[#EFE9DC] dark:hover:bg-[#223047]'
                    }`}
                  >
                    My Private Expenses
                  </button>
                )}
                {canAccessScope('transactions') && (
                  <button
                    type="button"
                    onClick={() => onNavigateScope('transactions')}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors ${
                      scope === 'all'
                        ? 'border-[#2F6647] bg-[#2F6647] text-white'
                        : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] hover:bg-[#EFE9DC] dark:hover:bg-[#223047]'
                    }`}
                  >
                    Full Transaction Log
                  </button>
                )}
              </div>
            )}
          </Panel>
        );
      })()}

      {userRole === 'owner' && pendingApprovals.length > 0 && (
        <Panel>
          <SectionHeading
            title={`Pending Family Approvals (${pendingApprovals.length})`}
            subtitle="Review entries submitted by family members before finalizing them"
          />
          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
            {pendingApprovals.map((tx) => (
              <div key={tx.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                    {tx.category} · {formatINR(tx.amount)}
                  </div>
                  <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                    {fmtDateHuman(tx.date)} · {tx.addedBy || 'Family member'} · {tx.paymentMethod}
                    {tx.notes ? ` · ${tx.notes}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      setActionError('');
                      try {
                        await onApproveTransaction(tx.id, true);
                      } catch (err) {
                        setActionError(err instanceof Error ? err.message : 'Approval sync failed');
                      }
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
                  >
                    <Check className="w-3.5 h-3.5" /> Approve
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setActionError('');
                      try {
                        await onApproveTransaction(tx.id, false);
                      } catch (err) {
                        setActionError(err instanceof Error ? err.message : 'Rejection sync failed');
                      }
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#B83B3B] dark:text-[#EA7373] text-xs font-semibold hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                  >
                    <X className="w-3.5 h-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {completingRenewals.length > 0 && (
        <Panel>
          <SectionHeading
            title={`Renewal Reminders · Completing Soon (${completingRenewals.length})`}
            subtitle="Recharges, subscriptions & time-bound expenses nearing completion or overdue"
            action={
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#8F5B09] dark:text-[#E7A83B]">
                <Bell className="w-3.5 h-3.5" />
                {scopedActiveRenewals.length} tracked
              </span>
            }
          />
          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
            {completingRenewals.map(({ tx, meta }) => {
              const urgencyText = meta.isExpired
                ? `Expired ${Math.abs(meta.daysLeft)}d ago`
                : meta.daysLeft === 0
                  ? 'Completes today'
                  : meta.daysLeft === 1
                    ? 'Completes tomorrow'
                    : `Completes in ${meta.daysLeft}d`;
              const urgencyTone = meta.isExpired || meta.daysLeft === 0
                ? 'text-[#B83B3B] dark:text-[#EA7373]'
                : 'text-[#8F5B09] dark:text-[#E7A83B]';
              return (
                <div key={tx.id} className="py-3 first:pt-1 last:pb-1 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      {tx.category}
                      {tx.subcategory ? ` · ${tx.subcategory}` : ''} ·{' '}
                      <span className="font-mono-num">{formatINR(tx.amount)}</span>
                    </div>
                    <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                      Period: <span className="font-mono-num font-medium">{meta.periodLabel}</span> · Paid{' '}
                      <span className="font-mono-num">{fmtDateHuman(tx.date)}</span> · Ends{' '}
                      <span className="font-mono-num font-medium">{fmtDateHuman(meta.endDate)}</span> ·{' '}
                      <span className={`font-semibold ${urgencyTone}`}>{urgencyText}</span>
                    </div>
                  </div>
                  {onRenewTransaction && (
                    <button
                      type="button"
                      onClick={() => onRenewTransaction(tx)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] transition-colors whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Renew Now
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-[#535E70] dark:text-[#A6B3C6] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="ledger-tx-search"
              type="text"
              aria-label="Search transactions"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search category, payer, notes... (press /)"
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs text-[#192231] dark:text-[#EEF2F7] placeholder:text-[#535E70]/70 dark:placeholder:text-[#A6B3C6]/70 focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg overflow-x-auto">
              {(['All', 'Income', 'Expense', 'Investment', 'Loan Payment', 'Transfer'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                    typeFilter === t
                      ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                      : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <select
              value={channelFilter}
              onChange={(e) => {
                setChannelFilter(e.target.value as 'All' | PaymentChannelKind);
                setPaymentFilter('');
              }}
              aria-label="Filter by payment type (Bank or Credit Card)"
              className="px-2.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
            >
              <option value="All">All Payment Modes</option>
              <option value="Bank">Bank Accounts</option>
              <option value="Credit Card">Credit Cards</option>
              <option value="UPI">UPI</option>
              <option value="Cash">Cash</option>
            </select>

            <select
              value={payerFilter}
              onChange={(e) => setPayerFilter(e.target.value)}
              aria-label="Filter by member or payer"
              className="px-2.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
            >
              <option value="All">All Members</option>
              {payerFilterOptions.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => toggleSort('date')}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap"
            >
              Date
              {sortBy === 'date' &&
                (sortDir === 'desc' ? <ArrowDown className="w-3.5 h-3.5" /> : <ArrowUp className="w-3.5 h-3.5" />)}
            </button>

            <button
              type="button"
              onClick={() => toggleSort('amount')}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap"
            >
              Amount
              {sortBy === 'amount' &&
                (sortDir === 'desc' ? <ArrowDown className="w-3.5 h-3.5" /> : <ArrowUp className="w-3.5 h-3.5" />)}
            </button>
          </div>
        </div>

        {sortedTx.length === 0 ? (
          <EmptyState
            title="No matching transactions"
            description="Adjust your search or filters, or log a new household entry."
            actionLabel={typeFilter === 'Income' && onGoAddIncome ? 'Add income' : 'Add transaction'}
            onAction={typeFilter === 'Income' && onGoAddIncome ? onGoAddIncome : onGoAdd}
          />
        ) : (
          <>
            {(() => {
              const totalIn = sortedTx
                .filter((t) => t.type === 'Income' || String(t.category || '').trim().toLowerCase() === 'mutual fund swp')
                .reduce((s, t) => s + safeAmount(t.amount), 0);
              const totalOut = sortedTx
                .filter((t) => isExpenseOutflow(t))
                .reduce((s, t) => s + safeAmount(t.amount), 0);
              const netFlow = totalIn - totalOut;
              return (
                <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 mb-4 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs">
                  <span className="font-medium text-[#535E70] dark:text-[#A6B3C6]">
                    Showing <strong className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">{sortedTx.length}</strong>{' '}
                    {sortedTx.length === 1 ? 'entry' : 'entries'}
                  </span>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-num">
                    <button
                      type="button"
                      onClick={() => setTypeFilter((curr) => (curr === 'Income' ? 'All' : 'Income'))}
                      className={`text-[#2F6647] dark:text-[#57B67D] font-semibold hover:underline ${
                        typeFilter === 'Income' ? 'underline' : ''
                      }`}
                      title="Filter Income entries"
                    >
                      In +{formatINR(totalIn)}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTypeFilter((curr) => (curr === 'Expense' ? 'All' : 'Expense'))}
                      className={`text-[#B83B3B] dark:text-[#EA7373] font-semibold hover:underline ${
                        typeFilter === 'Expense' ? 'underline' : ''
                      }`}
                      title="Filter Expense entries"
                    >
                      Out -{formatINR(totalOut)}
                    </button>
                    <span
                      className={`font-semibold ${
                        netFlow >= 0
                          ? 'text-[#2F6647] dark:text-[#57B67D]'
                          : 'text-[#B83B3B] dark:text-[#EA7373]'
                      }`}
                    >
                      Net {netFlow >= 0 ? '+' : '-'}
                      {formatINR(Math.abs(netFlow))}
                    </span>
                  </div>
                </div>
              );
            })()}

            {(channelBreakdown.bankCount > 0 ||
              channelBreakdown.cardCount > 0 ||
              channelBreakdown.upiCount > 0 ||
              channelBreakdown.cashCount > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
                {/* Bank Accounts Group + Specific Banks Below */}
                <div
                  className={`rounded-lg border p-3 space-y-2 transition-colors ${
                    channelFilter === 'Bank'
                      ? 'border-[#2F6647] dark:border-[#57B67D] bg-[#EAF3EE]/40 dark:bg-[#182B23]/40'
                      : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentFilter('');
                      setChannelFilter((curr) => (curr === 'Bank' ? 'All' : 'Bank'));
                    }}
                    className="w-full flex items-center justify-between gap-2 text-left text-xs cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      <Landmark className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
                      Bank Accounts ({channelBreakdown.bankCount} tx)
                    </span>
                    <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                      {formatINRShort(channelBreakdown.bankTotal)}
                    </span>
                  </button>
                  {channelBreakdown.banks.length === 0 ? (
                    <div className="pt-1.5 border-t border-[#EFE9DC] dark:border-[#27354A] text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                      No bank account outflows in this view.
                    </div>
                  ) : (
                    <div className="pt-1.5 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-1">
                      {channelBreakdown.banks.map((b) => {
                        const isSelected = paymentFilter === b.name;
                        return (
                          <button
                            key={b.name}
                            type="button"
                            onClick={() => {
                              setChannelFilter('Bank');
                              setPaymentFilter((curr) => (curr === b.name ? '' : b.name));
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded text-[11px] transition-colors ${
                              isSelected
                                ? 'bg-[#2F6647] text-white'
                                : 'text-[#535E70] dark:text-[#A6B3C6] hover:bg-white dark:hover:bg-[#131C2B] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                            }`}
                          >
                            <span className="truncate">
                              {b.name} ({b.count})
                            </span>
                            <span className="font-mono-num font-semibold whitespace-nowrap">
                              {formatINR(b.amount)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Credit Cards Group + Specific Cards Below */}
                <div
                  className={`rounded-lg border p-3 space-y-2 transition-colors ${
                    channelFilter === 'Credit Card'
                      ? 'border-[#B87914] dark:border-[#E7A83B] bg-[#FDF5E6]/40 dark:bg-[#2B2214]/40'
                      : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentFilter('');
                      setChannelFilter((curr) => (curr === 'Credit Card' ? 'All' : 'Credit Card'));
                    }}
                    className="w-full flex items-center justify-between gap-2 text-left text-xs cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      <CreditCard className="w-3.5 h-3.5 text-[#8F5B09] dark:text-[#E7A83B]" />
                      Credit Cards ({channelBreakdown.cardCount} tx)
                    </span>
                    <span className="font-mono-num font-semibold text-[#8F5B09] dark:text-[#E7A83B] whitespace-nowrap">
                      {formatINRShort(channelBreakdown.cardTotal)}
                    </span>
                  </button>
                  {channelBreakdown.cards.length === 0 ? (
                    <div className="pt-1.5 border-t border-[#EFE9DC] dark:border-[#27354A] text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                      No credit card outflows in this view.
                    </div>
                  ) : (
                    <div className="pt-1.5 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-1">
                      {channelBreakdown.cards.map((c) => {
                        const isSelected = paymentFilter === c.name;
                        return (
                          <button
                            key={c.name}
                            type="button"
                            onClick={() => {
                              setChannelFilter('Credit Card');
                              setPaymentFilter((curr) => (curr === c.name ? '' : c.name));
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded text-[11px] transition-colors ${
                              isSelected
                                ? 'bg-[#B87914] text-white'
                                : 'text-[#535E70] dark:text-[#A6B3C6] hover:bg-white dark:hover:bg-[#131C2B] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                            }`}
                          >
                            <span className="truncate">
                              {c.name} ({c.count})
                            </span>
                            <span className="font-mono-num font-semibold whitespace-nowrap">
                              {formatINR(c.amount)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {channelBreakdown.others.length > 0 && (
                  <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] px-3 py-2 text-[11px]">
                    <span className="font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                      UPI, Cash &amp; Other Modes
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {channelBreakdown.others.map((o) => {
                        const isSelected = paymentFilter === o.name && channelFilter === o.kind;
                        return (
                          <button
                            key={`${o.kind}:${o.name}`}
                            type="button"
                            onClick={() => {
                              setChannelFilter(o.kind);
                              setPaymentFilter((curr) => (curr === o.name ? '' : o.name));
                            }}
                            className={`px-2 py-1 rounded font-mono-num transition-colors ${
                              isSelected
                                ? 'bg-[#192231] dark:bg-[#2F6647] text-white'
                                : 'bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A] text-[#192231] dark:text-[#EEF2F7]'
                            }`}
                          >
                            {o.name} ({o.count}): {formatINRShort(o.amount)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {userRole === 'owner' && selectedSortedTx.length > 0 && (
              <div className="mb-4 px-3.5 py-2.5 rounded-lg border border-[#2F6647]/40 bg-[#EAF3EE] dark:bg-[#16271F] flex flex-wrap items-center justify-between gap-2.5 text-xs">
                <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                  <span className="font-mono-num">{selectedSortedTx.length}</span> selected
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedPendingIds.length > 0 && onBulkApproveTransactions && (
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={async () => {
                        setActionError('');
                        setBulkBusy(true);
                        try {
                          await onBulkApproveTransactions(selectedPendingIds, true);
                          setSelectedIds(new Set());
                        } catch (err) {
                          setActionError(err instanceof Error ? err.message : 'Bulk approve failed');
                        } finally {
                          setBulkBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2F6647] text-white font-semibold hover:bg-[#255239] disabled:opacity-60"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Approve ({selectedPendingIds.length})
                    </button>
                  )}
                  {onBulkUpdateCategory && (
                    <div className="inline-flex items-center gap-1.5">
                      <select
                        aria-label="Bulk recategorize target"
                        value={bulkCategory}
                        onChange={(e) => setBulkCategory(e.target.value)}
                        className="px-2 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-medium text-[#192231] dark:text-[#EEF2F7]"
                      >
                        {bulkCategoryOptions.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={bulkBusy || !bulkCategory}
                        onClick={async () => {
                          setActionError('');
                          setBulkBusy(true);
                          try {
                            await onBulkUpdateCategory(
                              selectedSortedTx.map((t) => t.id),
                              bulkCategory
                            );
                            setSelectedIds(new Set());
                          } catch (err) {
                            setActionError(err instanceof Error ? err.message : 'Bulk recategorize failed');
                          } finally {
                            setBulkBusy(false);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] disabled:opacity-60"
                      >
                        Set Category
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => setBulkDeleteConfirm(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#A12E2E] text-white font-semibold hover:bg-[#8A2626] disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete ({selectedSortedTx.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="px-2.5 py-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] font-semibold hover:underline"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}

            {/* Compact / Preview List (< lg) so prices are always visible without horizontal scrolling */}
            <div className="lg:hidden space-y-2">
              {userRole === 'owner' && sortedTx.length > 0 && (
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] cursor-pointer pb-1">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    className="accent-[#2F6647]"
                  />
                  <span>Select all {sortedTx.length} visible</span>
                </label>
              )}
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                {sortedTx.map((t) => {
                  const amt = Number(t.amount) || 0;
                  const payer = getTransactionPayer(t, settings);
                  const meta = parsePaymentMetaNote(t, settings);
                  const displayMethod = meta.via || t.paymentMethod || 'Cash';
                  const noteText = meta.cleanNotes || (t.notes.startsWith('[') ? '' : t.notes);
                  const bucket = getOutflowBucket(t);
                  const amountTone =
                    t.type === 'Income' || String(t.category || '').trim().toLowerCase() === 'mutual fund swp'
                      ? 'text-[#2F6647] dark:text-[#57B67D]'
                      : bucket === 'expense' || bucket === 'loan'
                        ? 'text-[#B83B3B] dark:text-[#EA7373]'
                        : bucket === 'investment'
                          ? 'text-[#8F5B09] dark:text-[#E7A83B]'
                          : 'text-[#192231] dark:text-[#EEF2F7]';
                  return (
                    <div key={t.id} className="py-3 first:pt-1 last:pb-1 space-y-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          {userRole === 'owner' && (
                            <input
                              type="checkbox"
                              aria-label={`Select ${t.category} ${formatINR(amt)}`}
                              checked={selectedIds.has(t.id)}
                              onChange={() => toggleSelectTx(t.id)}
                              className="mt-1 accent-[#2F6647] shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[#192231] dark:text-[#EEF2F7] break-words">
                              {t.category}
                              {t.subcategory ? ` · ${t.subcategory}` : ''}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className={`font-mono-num text-sm font-semibold whitespace-nowrap ${amountTone}`}>
                            {t.type === 'Income' ? '+' : '-'}
                            {formatINR(amt)}
                          </span>
                          {userRole === 'owner' && onUpdateTransaction && (
                            <button
                              type="button"
                              onClick={() => openEditModal(t)}
                              aria-label={`Edit ${t.category}`}
                              className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#2F6647] dark:hover:text-[#57B67D] hover:bg-[#EAF3EE] dark:hover:bg-[#182B23] transition-colors"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(t)}
                            aria-label={userRole === 'owner' ? `Delete ${t.category}` : `Request delete ${t.category}`}
                            className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B] transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                        <span className="font-mono-num">{fmtDateHuman(t.date)}</span>
                        <span>· {t.type === 'Income' ? 'Received by' : 'Paid by'} {payer}</span>
                        <span>
                          · {displayMethod} ({classifyPaymentChannel(displayMethod, settings).kind})
                        </span>
                        <span>
                          ·{' '}
                          {t.approvalStatus === 'pending' ? (
                            <span className="font-semibold text-[#8F5B09] dark:text-[#E7A83B]">Pending approval</span>
                          ) : t.approvalStatus === 'rejected' ? (
                            <span className="font-semibold text-[#B83B3B] dark:text-[#EA7373]">Rejected</span>
                          ) : (
                            <>
                              {t.type}
                              {t.visibility === 'Only me' ? ' · Private' : ''}
                            </>
                          )}
                        </span>
                      </div>
                      {noteText && (
                        <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] line-clamp-2">{noteText}</div>
                      )}
                      {(() => {
                        const rMeta = parseRenewalMeta(t);
                        if (!rMeta) return null;
                        const statusText = rMeta.isExpired
                          ? `Expired ${Math.abs(rMeta.daysLeft)}d ago`
                          : rMeta.daysLeft === 0
                            ? 'Completes today'
                            : `In ${rMeta.daysLeft}d`;
                        const tone =
                          rMeta.isExpired || rMeta.isCompletingSoon
                            ? 'text-[#8F5B09] dark:text-[#E7A83B] font-semibold'
                            : 'text-[#535E70] dark:text-[#A6B3C6]';
                        return (
                          <div className={`text-[11px] font-mono-num ${tone}`}>
                            Cycle: {rMeta.periodLabel} · Ends {fmtDateHuman(rMeta.endDate)} ({statusText})
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Desktop Table (>= lg) with fixed column proportions so Amount never clips off-screen */}
            <div className="hidden lg:block">
              <table className="w-full text-left border-collapse table-fixed">
                <thead>
                  <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                    {userRole === 'owner' && (
                      <th className="py-2.5 pr-2 w-[32px]">
                        <input
                          type="checkbox"
                          aria-label="Select all visible transactions"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAllVisible}
                          className="accent-[#2F6647]"
                        />
                      </th>
                    )}
                    <th className="py-2.5 pr-3 w-[100px]">Date</th>
                    <th className="py-2.5 pr-3 w-auto">Category &amp; Notes</th>
                    <th className="py-2.5 pr-3 w-[112px] xl:w-[126px]">By Whom</th>
                    <th className="py-2.5 pr-3 w-[116px] xl:w-[132px]">Method</th>
                    <th className="py-2.5 pr-3 w-[104px] xl:w-[116px]">Status</th>
                    <th className="py-2.5 pr-3 w-[114px] xl:w-[128px] text-right">Amount</th>
                    <th className="py-2.5 w-[72px] text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-sm">
                  {sortedTx.map((t) => {
                    const amt = Number(t.amount) || 0;
                    const payer = getTransactionPayer(t, settings);
                    const meta = parsePaymentMetaNote(t, settings);
                    const displayMethod = meta.via || t.paymentMethod || 'Cash';
                    const noteText = meta.cleanNotes || (t.notes.startsWith('[') ? '' : t.notes);
                    const bucket = getOutflowBucket(t);
                    const amountTone =
                      t.type === 'Income' || String(t.category || '').trim().toLowerCase() === 'mutual fund swp'
                        ? 'text-[#2F6647] dark:text-[#57B67D]'
                        : bucket === 'expense' || bucket === 'loan'
                          ? 'text-[#B83B3B] dark:text-[#EA7373]'
                          : bucket === 'investment'
                            ? 'text-[#8F5B09] dark:text-[#E7A83B]'
                            : 'text-[#192231] dark:text-[#EEF2F7]';
                    return (
                      <tr key={t.id} className="hover:bg-[#FAF8F3]/80 dark:hover:bg-[#1A2538]/60 transition-colors">
                        {userRole === 'owner' && (
                          <td className="py-3 pr-2">
                            <input
                              type="checkbox"
                              aria-label={`Select ${t.category} ${formatINR(amt)}`}
                              checked={selectedIds.has(t.id)}
                              onChange={() => toggleSelectTx(t.id)}
                              className="accent-[#2F6647]"
                            />
                          </td>
                        )}
                        <td className="py-3 pr-3 font-mono-num text-xs text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                          {fmtDateHuman(t.date)}
                        </td>
                        <td className="py-3 pr-3 min-w-0">
                          <div className="font-medium text-[#192231] dark:text-[#EEF2F7] truncate" title={`${t.category}${t.subcategory ? ` · ${t.subcategory}` : ''}`}>
                            {t.category}
                            {t.subcategory ? ` · ${t.subcategory}` : ''}
                          </div>
                          {noteText && (
                            <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] truncate" title={t.notes}>
                              {noteText}
                            </div>
                          )}
                          {(() => {
                            const rMeta = parseRenewalMeta(t);
                            if (!rMeta) return null;
                            const statusText = rMeta.isExpired
                              ? `Expired ${Math.abs(rMeta.daysLeft)}d ago`
                              : rMeta.daysLeft === 0
                                ? 'Completes today'
                                : `In ${rMeta.daysLeft}d`;
                            const tone =
                              rMeta.isExpired || rMeta.isCompletingSoon
                                ? 'text-[#8F5B09] dark:text-[#E7A83B] font-semibold'
                                : 'text-[#535E70] dark:text-[#A6B3C6]';
                            return (
                              <div className={`text-[11px] font-mono-num truncate ${tone}`}>
                                {rMeta.periodLabel} · Ends {fmtDateHuman(rMeta.endDate)} ({statusText})
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-3 pr-3 text-xs font-medium text-[#192231] dark:text-[#EEF2F7] truncate" title={payer}>
                          {payer}
                        </td>
                        <td className="py-3 pr-3 text-xs text-[#535E70] dark:text-[#A6B3C6] truncate" title={displayMethod}>
                          <div className="font-medium text-[#192231] dark:text-[#EEF2F7] truncate">
                            {displayMethod}
                          </div>
                          <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                            {classifyPaymentChannel(displayMethod, settings).kind}
                          </div>
                        </td>
                        <td className="py-3 pr-3 text-xs text-[#535E70] dark:text-[#A6B3C6] truncate">
                          {t.approvalStatus === 'pending' ? (
                            <span className="font-semibold text-[#8F5B09] dark:text-[#E7A83B]">Pending approval</span>
                          ) : t.approvalStatus === 'rejected' ? (
                            <span className="font-semibold text-[#B83B3B] dark:text-[#EA7373]">Rejected</span>
                          ) : (
                            <span>
                              {t.type}
                              {t.visibility === 'Only me' ? ' · Private' : ''}
                            </span>
                          )}
                        </td>
                        <td className={`py-3 pr-3 text-right font-mono-num font-semibold whitespace-nowrap ${amountTone}`}>
                          {t.type === 'Income' ? '+' : '-'}
                          {formatINR(amt)}
                        </td>
                        <td className="py-3 text-right whitespace-nowrap">
                          {userRole === 'owner' && onUpdateTransaction && (
                            <button
                              type="button"
                              onClick={() => openEditModal(t)}
                              aria-label={`Edit ${t.category}`}
                              className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#2F6647] dark:hover:text-[#57B67D] hover:bg-[#EAF3EE] dark:hover:bg-[#182B23] transition-colors mr-0.5"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(t)}
                            aria-label={userRole === 'owner' ? `Delete ${t.category}` : `Request delete ${t.category}`}
                            className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B] transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Panel>

      {editingTx && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !editSaving) setEditingTx(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-tx-modal-title"
            className="w-full max-w-lg rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 id="edit-tx-modal-title" className="text-base font-semibold text-[#192231] dark:text-[#EEF2F7]">
                Edit Transaction
              </h3>
              <button
                type="button"
                aria-label="Close edit modal"
                disabled={editSaving}
                onClick={() => setEditingTx(null)}
                className="p-1 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!onUpdateTransaction || editSaving) return;
                const parsedAmt = Number(editAmount);
                if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
                  setActionError('Enter a valid amount greater than ₹0.');
                  return;
                }
                setEditSaving(true);
                setActionError('');
                try {
                  const prevMeta = parsePaymentMetaNote(editingTx, settings);
                  const resolvedPaidBy =
                    editPaidBy === '__custom__'
                      ? editPaidByCustom.trim() || prevMeta.paidBy
                      : editPaidBy.trim() || prevMeta.paidBy;
                  const nextFormattedNotes = rebuildNotesWithPaymentMeta(editingTx.notes, {
                    paidBy: resolvedPaidBy,
                    fromWhom: prevMeta.fromWhom && prevMeta.fromWhom !== '—' ? prevMeta.fromWhom : undefined,
                    paymentMethod: editMethod,
                    cleanNotes: editNotes,
                  });
                  await onUpdateTransaction({
                    ...editingTx,
                    date: editDate,
                    type: editType,
                    category: editCategory.trim() || editingTx.category,
                    subcategory: editSubcategory.trim(),
                    paymentMethod: editMethod,
                    amount: parsedAmt,
                    visibility: editVisibility,
                    notes: nextFormattedNotes,
                  });
                  setEditingTx(null);
                } catch (err) {
                  setActionError(err instanceof Error ? err.message : 'Failed to update transaction.');
                } finally {
                  setEditSaving(false);
                }
              }}
              className="space-y-3 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Date</span>
                  <input
                    type="date"
                    required
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-[#192231] dark:text-[#EEF2F7]"
                  />
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Amount (INR)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-[#192231] dark:text-[#EEF2F7]"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Type</span>
                  <select
                    value={editType}
                    onChange={(e) => {
                      const nextType = e.target.value as TransactionType;
                      setEditType(nextType);
                      const nextCats = categoriesFor(nextType, settings, transactions);
                      if (!nextCats.includes(editCategory)) setEditCategory(nextCats[0] || 'Other');
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                  >
                    {(['Expense', 'Income', 'Investment', 'Loan Payment', 'Transfer'] as const).map((tp) => (
                      <option key={tp} value={tp}>
                        {tp}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Category</span>
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                  >
                    {Array.from(new Set([editCategory, ...categoriesFor(editType, settings, transactions)])).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Subcategory / Item</span>
                  <input
                    type="text"
                    value={editSubcategory}
                    onChange={(e) => setEditSubcategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                  />
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Payment Method</span>
                  <select
                    value={editMethod}
                    onChange={(e) => setEditMethod(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                  >
                    {Array.from(new Set([editMethod, ...paymentMethodsFor(editType, settings)])).map((pm) => (
                      <option key={pm} value={pm}>
                        {pm}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block">
                    <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                      {editType === 'Income' ? 'By Whom (Received By)' : 'By Whom (Paid By)'}
                    </span>
                    <select
                      value={editPaidBy}
                      onChange={(e) => setEditPaidBy(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                    >
                      {editPayerOptions.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                      <option value="__custom__">Other (Custom name)...</option>
                    </select>
                  </label>
                  {editPaidBy === '__custom__' && (
                    <input
                      type="text"
                      value={editPaidByCustom}
                      onChange={(e) => setEditPaidByCustom(e.target.value)}
                      placeholder="Enter person name"
                      className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                    />
                  )}
                </div>
                <label className="block">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Visibility</span>
                  <select
                    value={editVisibility}
                    onChange={(e) => setEditVisibility(e.target.value as RecordVisibility)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                  >
                    <option value="Household">Household</option>
                    <option value="Only me">Only me</option>
                  </select>
                </label>
              </div>
              <label className="block">
                <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Notes</span>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={editSaving}
                  onClick={() => setEditingTx(null)}
                  className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-2 rounded-lg bg-[#2F6647] text-white font-semibold hover:bg-[#255239] disabled:opacity-60"
                >
                  {editSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={bulkDeleteConfirm}
        title={`Move ${selectedSortedTx.length} Transactions to Deleted Archive?`}
        message={`Move all ${selectedSortedTx.length} selected transactions into Deleted Records? You can restore them individually later.`}
        confirmLabel={`Archive ${selectedSortedTx.length} Entries`}
        destructive
        onCancel={() => setBulkDeleteConfirm(false)}
        onConfirm={async () => {
          if (selectedSortedTx.length === 0) {
            setBulkDeleteConfirm(false);
            return;
          }
          setActionError('');
          setBulkBusy(true);
          try {
            if (onBulkDeleteTransactions) {
              await onBulkDeleteTransactions(selectedSortedTx);
            } else {
              for (const tx of selectedSortedTx) {
                await onDeleteTransaction(tx);
              }
            }
            setSelectedIds(new Set());
          } catch (err) {
            setActionError(err instanceof Error ? err.message : 'Bulk archive failed');
          } finally {
            setBulkBusy(false);
            setBulkDeleteConfirm(false);
          }
        }}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={
          userRole === 'owner'
            ? 'Move Transaction to Deleted Archive?'
            : 'Request Owner Approval to Delete?'
        }
        message={
          deleteTarget
            ? userRole === 'owner'
              ? `Please confirm: remove "${deleteTarget.category}" (${formatINR(deleteTarget.amount)} on ${fmtDateHuman(deleteTarget.date)}) from your active ledger and store a recoverable copy in Deleted Records?`
              : `Family accounts require Owner approval before deleting anything. Send a delete request for "${deleteTarget.category}" (${formatINR(deleteTarget.amount)} on ${fmtDateHuman(deleteTarget.date)}) to the Owner?`
            : ''
        }
        confirmLabel={userRole === 'owner' ? 'Move to Archive' : 'Send Delete Request'}
        destructive
        onConfirm={async () => {
          if (deleteTarget) {
            setActionError('');
            try {
              if (userRole !== 'owner' && onRequestDeleteTransaction) {
                await onRequestDeleteTransaction(deleteTarget);
              } else {
                await onDeleteTransaction(deleteTarget);
              }
              setDeleteTarget(null);
            } catch (err) {
              setActionError(err instanceof Error ? err.message : 'Failed to update Google Sheets');
              setDeleteTarget(null);
            }
          } else {
            setDeleteTarget(null);
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
