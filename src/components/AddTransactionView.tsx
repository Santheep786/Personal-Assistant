import React, { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type {
  LedgerSettings,
  Loan,
  RecordVisibility,
  Transaction,
  TransactionType,
  UserRole,
} from '../types/ledger';
import {
  categoriesFor,
  formatINR,
  loanSchedule,
  paymentMethodsFor,
  todayISO,
  uid,
} from '../lib/ledgerMath';
import { Panel, SectionHeading } from './ui';

interface AddTransactionProps {
  settings: LedgerSettings;
  loans: Loan[];
  transactions: Transaction[];
  userEmail: string;
  userRole: UserRole;
  onAddTransaction: (tx: Transaction) => void;
}

const TX_TYPES: TransactionType[] = ['Expense', 'Income', 'Investment', 'Loan Payment', 'Transfer'];

export function AddTransactionView({
  settings,
  loans,
  transactions,
  userEmail,
  userRole,
  onAddTransaction,
}: AddTransactionProps) {
  const [type, setType] = useState<TransactionType>('Expense');
  const [date, setDate] = useState<string>(todayISO());
  const categories = categoriesFor(type);
  const [category, setCategory] = useState<string>(categories[0] || 'Groceries');
  const [subcategory, setSubcategory] = useState<string>('');
  const paymentMethods = paymentMethodsFor(type, settings);
  const [paymentMethod, setPaymentMethod] = useState<string>(paymentMethods[0] || 'Cash');
  const [amount, setAmount] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [visibility, setVisibility] = useState<RecordVisibility>('Household');
  const [selectedLoanId, setSelectedLoanId] = useState<string>(loans[0]?.id || '');
  const [savedNotice, setSavedNotice] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');

  const handleTypeChange = (nextType: TransactionType) => {
    setType(nextType);
    const nextCats = categoriesFor(nextType);
    setCategory(nextCats[0] || 'Other');
    const nextMethods = paymentMethodsFor(nextType, settings);
    if (!nextMethods.includes(paymentMethod)) {
      setPaymentMethod(nextMethods[0] || 'Cash');
    }
    if (nextType === 'Loan Payment' && loans.length > 0) {
      const targetLoan = loans.find((l) => l.id === selectedLoanId) || loans[0];
      setSelectedLoanId(targetLoan.id);
      setSubcategory(targetLoan.name);
      const sched = loanSchedule(targetLoan, transactions);
      if (!amount) setAmount(String(Math.round(sched.payment)));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setErrorMsg('Enter a valid amount greater than ₹0.');
      return;
    }

    const activeLoan = type === 'Loan Payment' ? loans.find((l) => l.id === selectedLoanId) : undefined;
    const entry: Transaction = {
      id: uid(),
      date,
      type,
      category,
      subcategory: activeLoan ? activeLoan.name : subcategory.trim(),
      paymentMethod,
      amount: numAmount,
      notes: notes.trim(),
      addedBy: userEmail || settings.ownerEmail,
      timestamp: new Date().toISOString(),
      approvalStatus: userRole === 'owner' ? 'approved' : 'pending',
      visibility: userRole === 'owner' ? visibility : 'Household',
      loanId: activeLoan?.id || '',
      status: 'active',
      version: 1,
      updatedAt: new Date().toISOString(),
    };

    onAddTransaction(entry);
    setAmount('');
    setSubcategory('');
    setNotes('');
    setSavedNotice(
      userRole === 'owner'
        ? `Saved ${type} · ${category} (${formatINR(numAmount)})`
        : `Submitted ${type} (${formatINR(numAmount)}) for owner approval`
    );
    window.setTimeout(() => setSavedNotice(''), 3500);
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Fast Ledger Entry</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Add Transaction</h1>
      </header>

      <Panel>
        <SectionHeading
          title="Transaction Details"
          subtitle="Select a type to automatically adapt categories and payment accounts"
        />

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-2">Transaction Type</span>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg">
              {TX_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => handleTypeChange(t)}
                  className={`px-3 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    type === t
                      ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                      : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Amount (INR)</span>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="e.g. 1250"
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:border-[#2F6647]"
              />
            </label>

            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Date</span>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:border-[#2F6647]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:border-[#2F6647]"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Payment Method</span>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:border-[#2F6647]"
              >
                {paymentMethods.map((pm) => (
                  <option key={pm} value={pm}>
                    {pm}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {type === 'Loan Payment' && loans.length > 0 ? (
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Loan Account</span>
              <select
                value={selectedLoanId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedLoanId(id);
                  const found = loans.find((l) => l.id === id);
                  if (found) setSubcategory(found.name);
                }}
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:border-[#2F6647]"
              >
                {loans.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.lender})
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Subcategory / Item</span>
              <input
                type="text"
                value={subcategory}
                onChange={(e) => setSubcategory(e.target.value)}
                placeholder="e.g. Monthly groceries, Electricity bill"
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:border-[#2F6647]"
              />
            </label>
          )}

          <label className="block">
            <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Notes</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional context or receipt reference"
              className="w-full px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:border-[#2F6647]"
            />
          </label>

          {userRole === 'owner' && (
            <div>
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-2">Visibility</span>
              <div className="inline-flex p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg gap-1">
                {(['Household', 'Only me'] as RecordVisibility[]).map((vis) => (
                  <button
                    key={vis}
                    type="button"
                    onClick={() => setVisibility(vis)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                      visibility === vis
                        ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                        : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white'
                    }`}
                  >
                    {vis}
                  </button>
                ))}
              </div>
            </div>
          )}

          {errorMsg && (
            <p className="text-xs font-medium text-[#B83B3B]">{errorMsg}</p>
          )}

          {savedNotice && (
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2F6647] bg-[#2F6647]/10 px-3.5 py-2.5 rounded-lg">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          <div className="pt-2">
            <button
              type="submit"
              className="w-full sm:w-auto px-6 py-2.5 rounded-lg bg-[#2F6647] text-white text-sm font-semibold hover:bg-[#255239] transition-colors"
            >
              Save Transaction
            </button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
