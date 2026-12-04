import React, { useMemo, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type {
  LedgerSettings,
  Loan,
  MFItem,
  RecordVisibility,
  Transaction,
  TransactionType,
  UserRole,
} from '../types/ledger';
import { ownerDisplayName } from '../lib/defaults';
import {
  buildPayerOptions,
  categoriesFor,
  formatINR,
  formatPaymentMetaNote,
  loanSchedule,
  paymentMethodsFor,
  todayISO,
  uid,
} from '../lib/ledgerMath';
import { Panel, SectionHeading } from './ui';

interface AddTransactionProps {
  settings: LedgerSettings;
  loans: Loan[];
  mfPortfolio?: MFItem[];
  transactions: Transaction[];
  userEmail: string;
  userRole: UserRole;
  onAddTransaction: (tx: Transaction) => Promise<void> | void;
}

const TX_TYPES: TransactionType[] = ['Expense', 'Income', 'Investment', 'Loan Payment', 'Transfer'];

export function AddTransactionView({
  settings,
  loans,
  mfPortfolio = [],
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
  const [selectedMfId, setSelectedMfId] = useState<string>(mfPortfolio[0]?.id || '');
  const payerOptions = useMemo(() => buildPayerOptions(settings, userEmail), [settings, userEmail]);
  const defaultPaidBy = useMemo(() => {
    if (userRole !== 'owner' && userEmail) {
      const clean = userEmail.trim().toLowerCase();
      const member = (settings.familyMembers || []).find(
        (m) => m.email?.trim().toLowerCase() === clean
      );
      return member?.name?.trim() || (userEmail.includes('@') ? userEmail.split('@')[0] : userEmail);
    }
    return payerOptions[0] || ownerDisplayName(settings);
  }, [payerOptions, settings, userEmail, userRole]);

  const [paidByChoice, setPaidByChoice] = useState<string>(defaultPaidBy);
  const [customPaidBy, setCustomPaidBy] = useState<string>('');
  const [fromWhom, setFromWhom] = useState<string>('Self / Primary Account');
  const [savedNotice, setSavedNotice] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [saving, setSaving] = useState(false);

  const resolvedPaidBy =
    paidByChoice === '__custom__' ? customPaidBy.trim() : paidByChoice.trim() || defaultPaidBy;

  const isMfCategory =
    type === 'Investment' &&
    (category === 'Mutual Fund' || category === 'Mutual Fund SIP');

  const applyMfSelection = (mf: MFItem | undefined) => {
    if (!mf) return;
    setSubcategory(mf.name);
    if (mf.monthlyAmount > 0) setAmount(String(Math.round(mf.monthlyAmount)));
    if (mf.paidBy?.trim()) {
      const match = payerOptions.find((p) => p.toLowerCase() === mf.paidBy!.trim().toLowerCase());
      if (match) setPaidByChoice(match);
      else {
        setPaidByChoice('__custom__');
        setCustomPaidBy(mf.paidBy.trim());
      }
    }
    if (mf.paymentMethod && paymentMethods.includes(mf.paymentMethod)) {
      setPaymentMethod(mf.paymentMethod);
    }
  };

  const handleTypeChange = (nextType: TransactionType) => {
    setType(nextType);
    const nextCats = categoriesFor(nextType);
    const nextCat = nextCats[0] || 'Other';
    setCategory(nextCat);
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
    } else if (nextType === 'Investment' && mfPortfolio.length > 0 && (nextCat === 'Mutual Fund' || nextCat === 'Mutual Fund SIP')) {
      const targetMf = mfPortfolio.find((m) => m.id === selectedMfId) || mfPortfolio[0];
      setSelectedMfId(targetMf.id);
      applyMfSelection(targetMf);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSavedNotice('');
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setErrorMsg('Enter a valid amount greater than ₹0.');
      return;
    }

    const activeLoan = type === 'Loan Payment' ? loans.find((l) => l.id === selectedLoanId) : undefined;
    const activeMf = isMfCategory ? mfPortfolio.find((m) => m.id === selectedMfId) : undefined;
    const finalPaidBy = resolvedPaidBy || defaultPaidBy;
    const baseNote = formatPaymentMetaNote({
      paidBy: finalPaidBy,
      fromWhom: type === 'Loan Payment' || activeMf ? fromWhom : undefined,
      paymentMethod,
      notes,
    });
    const formattedNotes = activeMf
      ? `${baseNote}${baseNote ? ' ' : ''}[MF: ${activeMf.name}]`.trim()
      : baseNote;
    const entry: Transaction = {
      id: uid(),
      date,
      type,
      category,
      subcategory: activeLoan ? activeLoan.name : activeMf ? activeMf.name : subcategory.trim(),
      paymentMethod,
      amount: numAmount,
      notes: formattedNotes,
      addedBy: userEmail || settings.ownerEmail,
      timestamp: new Date().toISOString(),
      approvalStatus: userRole === 'owner' ? 'approved' : 'pending',
      visibility: userRole === 'owner' ? visibility : 'Household',
      loanId: activeLoan?.id || '',
      loanInstallmentDate: activeLoan ? date : undefined,
      mfId: activeMf?.id || '',
      mfInstallmentDate: activeMf ? date : undefined,
      status: 'active',
      version: 1,
      updatedAt: new Date().toISOString(),
    };

    setSaving(true);
    try {
      await onAddTransaction(entry);
      setAmount('');
      setSubcategory('');
      setNotes('');
      setSavedNotice(
        userRole === 'owner'
          ? `Saved ${type} · ${category} (${formatINR(numAmount)}) to Google Sheets`
          : `Submitted ${type} (${formatINR(numAmount)}) to Google Sheets for owner approval`
      );
      window.setTimeout(() => setSavedNotice(''), 3500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save transaction to Google Sheets.');
    } finally {
      setSaving(false);
    }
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
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setCategory(nextCat);
                  if (type === 'Investment' && mfPortfolio.length > 0 && (nextCat === 'Mutual Fund' || nextCat === 'Mutual Fund SIP')) {
                    const targetMf = mfPortfolio.find((m) => m.id === selectedMfId) || mfPortfolio[0];
                    setSelectedMfId(targetMf.id);
                    applyMfSelection(targetMf);
                  }
                }}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block">
                <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">
                  {type === 'Income' ? 'By Whom (Received By)' : 'By Whom (Paid By)'}
                </span>
                <select
                  value={paidByChoice}
                  onChange={(e) => setPaidByChoice(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:border-[#2F6647]"
                >
                  {payerOptions.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                  <option value="__custom__">Other (Custom name)...</option>
                </select>
              </label>
              {paidByChoice === '__custom__' && (
                <input
                  type="text"
                  value={customPaidBy}
                  onChange={(e) => setCustomPaidBy(e.target.value)}
                  placeholder="Enter person name"
                  className="w-full px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:border-[#2F6647]"
                />
              )}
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
            ) : isMfCategory && mfPortfolio.length > 0 ? (
              <label className="block">
                <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Mutual Fund Plan</span>
                <select
                  value={selectedMfId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedMfId(id);
                    const found = mfPortfolio.find((m) => m.id === id);
                    applyMfSelection(found);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:border-[#2F6647]"
                >
                  {mfPortfolio.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.investmentType}{m.monthlyAmount ? ` · ${formatINR(m.monthlyAmount)}/mo` : ''})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="block">
                <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">
                  {type === 'Loan Payment' ? 'Loan / Lender Name' : isMfCategory ? 'Mutual Fund Name' : 'Subcategory / Item'}
                </span>
                <input
                  type="text"
                  value={subcategory}
                  onChange={(e) => setSubcategory(e.target.value)}
                  placeholder={
                    type === 'Loan Payment'
                      ? 'e.g. Car Loan, Personal Loan'
                      : isMfCategory
                        ? 'e.g. Parag Parikh Flexi Cap'
                        : 'e.g. Monthly groceries, Electricity bill'
                  }
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus:outline-none focus:border-[#2F6647]"
                />
              </label>
            )}
          </div>

          {(type === 'Loan Payment' || (isMfCategory && mfPortfolio.length > 0)) && (
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">
                From Whom (Source / Account)
              </span>
              <input
                type="text"
                value={fromWhom}
                onChange={(e) => setFromWhom(e.target.value)}
                placeholder="Source account or person"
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
            <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">{errorMsg}</p>
          )}

          {savedNotice && (
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] bg-[#2F6647]/10 dark:bg-[#142A21] px-3.5 py-2.5 rounded-lg">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          <div className="pt-2">
            <button
              type="submit"
              disabled={saving}
              className="w-full sm:w-auto px-6 py-2.5 rounded-lg bg-[#2F6647] text-white text-sm font-semibold hover:bg-[#255239] transition-colors disabled:opacity-60"
            >
              {saving ? 'Saving to Google Sheets...' : 'Save Transaction'}
            </button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
