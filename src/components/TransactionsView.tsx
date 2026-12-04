import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Download, Search, Trash2, X } from 'lucide-react';
import type { LedgerSettings, Transaction, TransactionType, UserRole } from '../types/ledger';
import {
  buildPayerOptions,
  fmtDateHuman,
  formatINR,
  getTransactionPayer,
  getTransactionPayerScope,
  isExpenseOutflow,
  isFarmTransaction,
  parsePaymentMetaNote,
  todayISO,
} from '../lib/ledgerMath';
import { ConfirmModal, EmptyState, Panel, SectionHeading } from './ui';

interface TransactionsViewProps {
  transactions: Transaction[];
  settings?: LedgerSettings;
  userRole: UserRole;
  scope?: 'all' | 'owner' | 'common';
  initialPaymentFilter?: string;
  onDeleteTransaction: (tx: Transaction) => Promise<void> | void;
  onRequestDeleteTransaction?: (tx: Transaction) => Promise<void> | void;
  onApproveTransaction: (txId: string, approved: boolean) => Promise<void> | void;
  onGoAdd: () => void;
}

export function TransactionsView({
  transactions,
  settings,
  userRole,
  scope = 'all',
  initialPaymentFilter = '',
  onDeleteTransaction,
  onRequestDeleteTransaction,
  onApproveTransaction,
  onGoAdd,
}: TransactionsViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'All' | TransactionType>('All');
  const [payerFilter, setPayerFilter] = useState<string>('All');
  const [paymentFilter, setPaymentFilter] = useState(initialPaymentFilter);
  const [sortBy, setSortBy] = useState<'date' | 'amount'>('date');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    setPaymentFilter(initialPaymentFilter);
  }, [initialPaymentFilter]);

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

  const visibleTx = useMemo(() => {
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
      if (typeFilter !== 'All' && t.type !== typeFilter) return false;
      if (paymentFilter && t.paymentMethod !== paymentFilter) return false;
      const payer = getTransactionPayer(t, settings);
      if (payerFilter !== 'All' && payer.toLowerCase() !== payerFilter.toLowerCase()) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${t.category} ${t.subcategory} ${t.paymentMethod} ${payer} ${t.notes} ${t.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, settings, userRole, scope, typeFilter, paymentFilter, payerFilter, search]);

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
      t.paymentMethod,
      String(t.amount),
      t.visibility,
      (parsePaymentMetaNote(t, settings).cleanNotes || t.notes).replace(/"/g, '""'),
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.map((c) => `"${c}"`).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ledger-transactions-${todayISO()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const title =
    scope === 'owner'
      ? 'My Expenses'
      : scope === 'common'
        ? 'Family & Farm Expenses'
        : 'Transaction Log';

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            {sortedTx.length} matching entries
            {paymentFilter ? ` · Filtered by ${paymentFilter}` : ''}
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">{title}</h1>
        </div>
        <div className="flex items-center gap-2">
          {paymentFilter && (
            <button
              type="button"
              onClick={() => setPaymentFilter('')}
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]"
            >
              Clear payment filter
            </button>
          )}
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

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-[#535E70] dark:text-[#A6B3C6] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search category, payer, notes..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs text-[#192231] dark:text-[#EEF2F7] placeholder:text-[#535E70]/70 dark:placeholder:text-[#A6B3C6]/70 focus:outline-none focus:border-[#2F6647]"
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
              value={payerFilter}
              onChange={(e) => setPayerFilter(e.target.value)}
              aria-label="Filter by payer"
              className="px-2.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
            >
              <option value="All">All Payers</option>
              {payerFilterOptions.map((p) => (
                <option key={p} value={p}>
                  Paid by: {p}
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
            actionLabel="Add transaction"
            onAction={onGoAdd}
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 mb-4 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs">
              <span className="font-medium text-[#535E70] dark:text-[#A6B3C6]">
                Showing <strong className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">{sortedTx.length}</strong>{' '}
                {sortedTx.length === 1 ? 'entry' : 'entries'}
              </span>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-num">
                <span className="text-[#2F6647] dark:text-[#57B67D] font-semibold">
                  In +{formatINR(sortedTx.filter((t) => t.type === 'Income').reduce((s, t) => s + (Number(t.amount) || 0), 0))}
                </span>
                <span className="text-[#B83B3B] dark:text-[#EA7373] font-semibold">
                  Out -{formatINR(sortedTx.filter((t) => t.type !== 'Income').reduce((s, t) => s + (Number(t.amount) || 0), 0))}
                </span>
              </div>
            </div>

            {/* Compact / Preview List (< lg) so prices are always visible without horizontal scrolling */}
            <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] lg:hidden">
              {sortedTx.map((t) => {
                const amt = Number(t.amount) || 0;
                const payer = getTransactionPayer(t, settings);
                const meta = parsePaymentMetaNote(t, settings);
                const noteText = meta.cleanNotes || (t.notes.startsWith('[') ? '' : t.notes);
                const amountTone =
                  t.type === 'Income'
                    ? 'text-[#2F6647] dark:text-[#57B67D]'
                    : isExpenseOutflow(t)
                      ? 'text-[#B83B3B] dark:text-[#EA7373]'
                      : t.type === 'Investment'
                        ? 'text-[#B87914] dark:text-[#E7A83B]'
                        : 'text-[#192231] dark:text-[#EEF2F7]';
                return (
                  <div key={t.id} className="py-3 first:pt-1 last:pb-1 space-y-1">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#192231] dark:text-[#EEF2F7] break-words">
                          {t.category}
                          {t.subcategory ? ` · ${t.subcategory}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`font-mono-num text-sm font-semibold whitespace-nowrap ${amountTone}`}>
                          {t.type === 'Income' ? '+' : '-'}
                          {formatINR(amt)}
                        </span>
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
                      <span>· Paid by {payer}</span>
                      <span>· {t.paymentMethod}</span>
                      <span>
                        ·{' '}
                        {t.approvalStatus === 'pending' ? (
                          <span className="font-semibold text-[#B87914] dark:text-[#E7A83B]">Pending approval</span>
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
                  </div>
                );
              })}
            </div>

            {/* Desktop Table (>= lg) with fixed column proportions so Amount never clips off-screen */}
            <div className="hidden lg:block">
              <table className="w-full text-left border-collapse table-fixed">
                <thead>
                  <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                    <th className="py-2.5 pr-3 w-[104px]">Date</th>
                    <th className="py-2.5 pr-3 w-auto">Category &amp; Notes</th>
                    <th className="py-2.5 pr-3 w-[112px] xl:w-[130px]">Paid By</th>
                    <th className="py-2.5 pr-3 w-[118px] xl:w-[136px]">Method</th>
                    <th className="py-2.5 pr-3 w-[106px] xl:w-[120px]">Status</th>
                    <th className="py-2.5 pr-3 w-[116px] xl:w-[132px] text-right">Amount</th>
                    <th className="py-2.5 w-[44px] text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-sm">
                  {sortedTx.map((t) => {
                    const amt = Number(t.amount) || 0;
                    const payer = getTransactionPayer(t, settings);
                    const meta = parsePaymentMetaNote(t, settings);
                    const noteText = meta.cleanNotes || (t.notes.startsWith('[') ? '' : t.notes);
                    const amountTone =
                      t.type === 'Income'
                        ? 'text-[#2F6647] dark:text-[#57B67D]'
                        : isExpenseOutflow(t)
                          ? 'text-[#B83B3B] dark:text-[#EA7373]'
                          : t.type === 'Investment'
                            ? 'text-[#B87914] dark:text-[#E7A83B]'
                            : 'text-[#192231] dark:text-[#EEF2F7]';
                    return (
                      <tr key={t.id} className="hover:bg-[#FAF8F3]/80 dark:hover:bg-[#1A2538]/60 transition-colors">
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
                        </td>
                        <td className="py-3 pr-3 text-xs font-medium text-[#192231] dark:text-[#EEF2F7] truncate" title={payer}>
                          {payer}
                        </td>
                        <td className="py-3 pr-3 text-xs text-[#535E70] dark:text-[#A6B3C6] truncate" title={t.paymentMethod}>
                          {t.paymentMethod}
                        </td>
                        <td className="py-3 pr-3 text-xs text-[#535E70] dark:text-[#A6B3C6] truncate">
                          {t.approvalStatus === 'pending' ? (
                            <span className="font-semibold text-[#B87914] dark:text-[#E7A83B]">Pending approval</span>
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
                        <td className="py-3 text-right">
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
