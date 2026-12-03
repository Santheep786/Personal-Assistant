import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Download, Search, Trash2, X } from 'lucide-react';
import type { Transaction, TransactionType, UserRole } from '../types/ledger';
import { fmtDateHuman, formatINR, isFarmTransaction } from '../lib/ledgerMath';
import { ConfirmModal, EmptyState, Panel, SectionHeading } from './ui';

interface TransactionsViewProps {
  transactions: Transaction[];
  userRole: UserRole;
  scope?: 'all' | 'owner' | 'common';
  initialPaymentFilter?: string;
  onDeleteTransaction: (tx: Transaction) => void;
  onRequestDeleteTransaction?: (tx: Transaction) => void;
  onApproveTransaction: (txId: string, approved: boolean) => void;
  onGoAdd: () => void;
}

export function TransactionsView({
  transactions,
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
  const [paymentFilter, setPaymentFilter] = useState(initialPaymentFilter);
  const [sortBy, setSortBy] = useState<'date' | 'amount'>('date');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);

  useEffect(() => {
    setPaymentFilter(initialPaymentFilter);
  }, [initialPaymentFilter]);

  const visibleTx = useMemo(() => {
    return transactions.filter((t) => {
      if (userRole !== 'owner' && t.visibility === 'Only me') return false;
      if (scope === 'owner' && t.visibility !== 'Only me') return false;
      if (scope === 'common' && t.visibility !== 'Household' && !isFarmTransaction(t)) return false;
      if (typeFilter !== 'All' && t.type !== typeFilter) return false;
      if (paymentFilter && t.paymentMethod !== paymentFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${t.category} ${t.subcategory} ${t.paymentMethod} ${t.notes} ${t.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, userRole, scope, typeFilter, paymentFilter, search]);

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
    const headers = ['Date', 'Type', 'Category', 'Subcategory', 'Payment Method', 'Amount', 'Visibility', 'Notes'];
    const rows = sortedTx.map((t) => [
      t.date,
      t.type,
      t.category,
      t.subcategory,
      t.paymentMethod,
      String(t.amount),
      t.visibility,
      t.notes.replace(/"/g, '""'),
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.map((c) => `"${c}"`).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ledger-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const title =
    scope === 'owner'
      ? 'My Private Expenses'
      : scope === 'common'
        ? 'Family & Farm Expenses'
        : 'Transaction Log';

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70]">
            {sortedTx.length} matching entries
            {paymentFilter ? ` · Filtered by ${paymentFilter}` : ''}
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] mt-1">{title}</h1>
        </div>
        <div className="flex items-center gap-2">
          {paymentFilter && (
            <button
              type="button"
              onClick={() => setPaymentFilter('')}
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] bg-white text-xs font-semibold text-[#535E70] hover:text-[#192231]"
            >
              Clear payment filter
            </button>
          )}
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#E4DDD0] bg-white text-xs font-semibold text-[#192231] hover:bg-[#F3EEE3] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download CSV
          </button>
        </div>
      </header>

      {userRole === 'owner' && pendingApprovals.length > 0 && (
        <Panel>
          <SectionHeading
            title={`Pending Family Approvals (${pendingApprovals.length})`}
            subtitle="Review entries submitted by family members before finalizing them"
          />
          <div className="divide-y divide-[#EFE9DC]">
            {pendingApprovals.map((tx) => (
              <div key={tx.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-[#192231]">
                    {tx.category} · {formatINR(tx.amount)}
                  </div>
                  <div className="text-xs text-[#535E70]">
                    {fmtDateHuman(tx.date)} · {tx.addedBy || 'Family member'} · {tx.paymentMethod}
                    {tx.notes ? ` · ${tx.notes}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onApproveTransaction(tx.id, true)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
                  >
                    <Check className="w-3.5 h-3.5" /> Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => onApproveTransaction(tx.id, false)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] text-[#B83B3B] text-xs font-semibold hover:bg-[#FCEAEA]"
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
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-[#535E70] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search category, notes, method..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] text-xs text-[#192231] focus:outline-none focus:border-[#2F6647]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#F3EEE3] rounded-lg overflow-x-auto">
              {(['All', 'Income', 'Expense', 'Investment', 'Loan Payment', 'Transfer'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                    typeFilter === t
                      ? 'bg-white text-[#192231] shadow-xs'
                      : 'text-[#535E70] hover:text-[#192231]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => toggleSort('date')}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] text-xs font-semibold text-[#192231] whitespace-nowrap"
            >
              Date
              {sortBy === 'date' &&
                (sortDir === 'desc' ? <ArrowDown className="w-3.5 h-3.5" /> : <ArrowUp className="w-3.5 h-3.5" />)}
            </button>

            <button
              type="button"
              onClick={() => toggleSort('amount')}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] text-xs font-semibold text-[#192231] whitespace-nowrap"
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
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E4DDD0] text-xs font-semibold text-[#535E70]">
                  <th className="py-2.5 pr-4">Date</th>
                  <th className="py-2.5 pr-4">Category & Notes</th>
                  <th className="py-2.5 pr-4">Method</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 pr-4 text-right">Amount</th>
                  {userRole === 'owner' && <th className="py-2.5 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE9DC] text-sm">
                {sortedTx.map((t) => {
                  const amountTone =
                    t.type === 'Income'
                      ? 'text-[#2F6647]'
                      : t.type === 'Expense'
                        ? 'text-[#B83B3B]'
                        : t.type === 'Investment'
                          ? 'text-[#B87914]'
                          : 'text-[#192231]';
                  return (
                    <tr key={t.id} className="hover:bg-[#FAF8F3]/80 transition-colors">
                      <td className="py-3 pr-4 font-mono-num text-xs text-[#535E70] whitespace-nowrap">
                        {fmtDateHuman(t.date)}
                      </td>
                      <td className="py-3 pr-4 min-w-[200px]">
                        <div className="font-medium text-[#192231]">
                          {t.category}
                          {t.subcategory ? ` · ${t.subcategory}` : ''}
                        </div>
                        {t.notes && <div className="text-xs text-[#535E70] truncate max-w-md">{t.notes}</div>}
                      </td>
                      <td className="py-3 pr-4 text-xs text-[#535E70] whitespace-nowrap">
                        {t.paymentMethod}
                      </td>
                      <td className="py-3 pr-4 text-xs text-[#535E70] whitespace-nowrap">
                        {t.approvalStatus === 'pending' ? (
                          <span className="font-semibold text-[#B87914]">Pending approval</span>
                        ) : t.approvalStatus === 'rejected' ? (
                          <span className="font-semibold text-[#B83B3B]">Rejected</span>
                        ) : (
                          <span>
                            {t.type}
                            {t.visibility === 'Only me' ? ' · Private' : ''}
                          </span>
                        )}
                      </td>
                      <td className={`py-3 pr-4 text-right font-mono-num font-semibold whitespace-nowrap ${amountTone}`}>
                        {t.type === 'Income' ? '+' : '-'}
                        {formatINR(t.amount)}
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(t)}
                          aria-label={userRole === 'owner' ? `Delete ${t.category}` : `Request delete ${t.category}`}
                          className="p-1.5 rounded-lg text-[#535E70] hover:text-[#B83B3B] hover:bg-[#FCEAEA] transition-colors"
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
        onConfirm={() => {
          if (deleteTarget) {
            if (userRole !== 'owner' && onRequestDeleteTransaction) {
              onRequestDeleteTransaction(deleteTarget);
            } else {
              onDeleteTransaction(deleteTarget);
            }
          }
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
