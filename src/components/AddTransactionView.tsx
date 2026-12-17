import React, { useEffect, useMemo, useState } from 'react';
import { Bell, CheckCircle2, RefreshCw } from 'lucide-react';
import type {
  BondItem,
  BudgetMap,
  ChitFundItem,
  LedgerSettings,
  Loan,
  MFItem,
  RecordVisibility,
  Reminder,
  ReminderType,
  Transaction,
  TransactionBudgetOption,
  TransactionType,
  UserRole,
} from '../types/ledger';
import { ownerDisplayName } from '../lib/defaults';
import {
  bondSchedule,
  buildPayerOptions,
  categoriesFor,
  computeRenewalEndDate,
  defaultRenewalPresetForCategory,
  fmtDateHuman,
  formatINR,
  formatPaymentMetaNote,
  formatRenewalMetaNote,
  isRenewalExpenseCategory,
  loanSchedule,
  localDateISO,
  parsePaymentMetaNote,
  parseRenewalMeta,
  paymentMethodsFor,
  RENEWAL_PERIOD_OPTIONS,
  findMemberBudgetKey,
  resolveBudgetTargetFromPayer,
  todayISO,
  uid,
  type RenewalPresetKey,
} from '../lib/ledgerMath';
import { ConfirmModal, DuplicateWarningBanner, Panel, SectionHeading } from './ui';
import { describeTransactionMatch, findDuplicateTransactions } from '../lib/duplicateCheck';

interface AddTransactionProps {
  settings: LedgerSettings;
  budgets?: BudgetMap;
  loans: Loan[];
  mfPortfolio?: MFItem[];
  chitFunds?: ChitFundItem[];
  bonds?: BondItem[];
  transactions: Transaction[];
  userEmail: string;
  userRole: UserRole;
  initialType?: TransactionType;
  initialDraft?: Transaction | null;
  embedded?: boolean;
  onAddTransaction: (
    tx: Transaction,
    autoReminder?: Reminder,
    budgetOption?: TransactionBudgetOption
  ) => Promise<void> | void;
}

const TX_TYPES: TransactionType[] = ['Expense', 'Income', 'Investment', 'Loan Payment', 'Transfer'];
const CUSTOM_CATEGORY_VALUE = '__custom_category__';

export function AddTransactionView({
  settings,
  budgets = {},
  loans,
  mfPortfolio = [],
  chitFunds = [],
  bonds = [],
  transactions,
  userEmail,
  userRole,
  initialType = 'Expense',
  initialDraft = null,
  embedded = false,
  onAddTransaction,
}: AddTransactionProps) {
  const [type, setType] = useState<TransactionType>(initialDraft?.type || initialType);
  const [date, setDate] = useState<string>(todayISO());
  const categories = useMemo(
    () => categoriesFor(type, settings, transactions),
    [type, settings, transactions]
  );
  const [category, setCategory] = useState<string>(
    () =>
      initialDraft?.category ||
      categoriesFor(initialDraft?.type || initialType, settings, transactions)[0] ||
      'Groceries'
  );
  const [customCategory, setCustomCategory] = useState<string>('');
  const [subcategory, setSubcategory] = useState<string>(initialDraft?.subcategory || '');
  const paymentMethods = paymentMethodsFor(type, settings);
  const [paymentMethod, setPaymentMethod] = useState<string>(
    () => initialDraft?.paymentMethod || paymentMethodsFor(initialDraft?.type || initialType, settings)[0] || 'Cash'
  );
  const [amount, setAmount] = useState<string>(() => (initialDraft?.amount ? String(initialDraft.amount) : ''));
  const [notes, setNotes] = useState<string>('');
  const [visibility, setVisibility] = useState<RecordVisibility>(initialDraft?.visibility || 'Household');
  const [selectedLoanId, setSelectedLoanId] = useState<string>(loans[0]?.id || '');
  const [selectedMfId, setSelectedMfId] = useState<string>(mfPortfolio[0]?.id || '');
  const [selectedChitId, setSelectedChitId] = useState<string>(chitFunds[0]?.id || '');
  const [selectedBondId, setSelectedBondId] = useState<string>(bonds[0]?.id || '');
  const [renewalPreset, setRenewalPreset] = useState<RenewalPresetKey>(() =>
    defaultRenewalPresetForCategory(
      initialDraft?.category ||
        categoriesFor(initialDraft?.type || initialType, settings, transactions)[0] ||
        ''
    )
  );
  const [renewalCustomDays, setRenewalCustomDays] = useState<string>('45');
  const [renewalCustomEndDate, setRenewalCustomEndDate] = useState<string>('');
  const [renewalRemindDays, setRenewalRemindDays] = useState<string>('3');
  const [autoCreateReminder, setAutoCreateReminder] = useState<boolean>(true);
  const [renewalTouched, setRenewalTouched] = useState<boolean>(false);
  const [includeInBudget, setIncludeInBudget] = useState<boolean>(false);
  const [budgetLimitInput, setBudgetLimitInput] = useState<string>('');
  const [budgetIncludeTouched, setBudgetIncludeTouched] = useState<boolean>(false);
  const [budgetLimitTouched, setBudgetLimitTouched] = useState<boolean>(false);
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

  useEffect(() => {
    setPaidByChoice((curr) => {
      if (curr === '__custom__') return curr;
      if (!curr || curr === 'Primary Account' || !payerOptions.includes(curr)) {
        return defaultPaidBy;
      }
      return curr;
    });
  }, [defaultPaidBy, payerOptions]);
  const [savedNotice, setSavedNotice] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [pendingDuplicate, setPendingDuplicate] = useState<{
    entry: Transaction;
    autoReminder?: Reminder;
    budgetOption?: TransactionBudgetOption;
    matchLines: string[];
  } | null>(null);

  const resolvedPaidBy =
    paidByChoice === '__custom__' ? customPaidBy.trim() : paidByChoice.trim() || defaultPaidBy;

  const effectiveCategory = useMemo(() => {
    if (category === CUSTOM_CATEGORY_VALUE) {
      const trimmed = customCategory.trim();
      if (!trimmed) return '';
      return categories.find((c) => c.toLowerCase() === trimmed.toLowerCase()) || trimmed;
    }
    return category;
  }, [category, customCategory, categories]);

  const computedRenewal = useMemo(() => {
    if (type !== 'Expense') return null;
    return computeRenewalEndDate(
      date,
      renewalPreset,
      Number(renewalCustomDays) || 0,
      renewalCustomEndDate
    );
  }, [type, date, renewalPreset, renewalCustomDays, renewalCustomEndDate]);

  const reminderWindowStartISO = useMemo(() => {
    if (!computedRenewal) return '';
    const end = new Date(`${computedRenewal.endDate}T00:00:00`);
    if (Number.isNaN(end.getTime())) return '';
    const leadDays = Math.max(0, Number(renewalRemindDays) || 0);
    end.setDate(end.getDate() - leadDays);
    return localDateISO(end);
  }, [computedRenewal, renewalRemindDays]);

  const isMfCategory =
    type === 'Investment' &&
    (effectiveCategory === 'Mutual Fund' || effectiveCategory === 'Mutual Fund SIP');

  const isChitCategory =
    type === 'Investment' &&
    (effectiveCategory === 'Chit Fund' || effectiveCategory === 'Chit Fund Payout');

  const isBondIncome = type === 'Income' && effectiveCategory === 'Bond Interest';
  const isBondInvestment =
    type === 'Investment' &&
    ['Bonds', 'Bond Purchase', 'Bond Redemption'].includes(effectiveCategory);
  const isBondCategory = isBondIncome || isBondInvestment;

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

  const applyChitSelection = (chit: ChitFundItem | undefined, catName: string) => {
    if (!chit) return;
    setSubcategory(chit.name);
    if (catName === 'Chit Fund' && chit.monthlyAmount > 0) {
      setAmount(String(Math.round(chit.monthlyAmount)));
    } else if (catName === 'Chit Fund Payout' && (chit.prizedAmount || chit.chitValue) > 0) {
      setAmount(String(Math.round(chit.prizedAmount || chit.chitValue)));
    }
    if (chit.paidBy?.trim()) {
      const match = payerOptions.find((p) => p.toLowerCase() === chit.paidBy!.trim().toLowerCase());
      if (match) setPaidByChoice(match);
      else {
        setPaidByChoice('__custom__');
        setCustomPaidBy(chit.paidBy.trim());
      }
    }
    if (chit.paymentMethod && paymentMethods.includes(chit.paymentMethod)) {
      setPaymentMethod(chit.paymentMethod);
    }
  };

  const applyBondSelection = (bond: BondItem | undefined, catName: string) => {
    if (!bond) return;
    setSubcategory(bond.name);
    const sched = bondSchedule(bond, transactions);
    if (catName === 'Bond Interest' && sched.perPayoutInterestNet > 0) {
      setAmount(String(Math.round(sched.perPayoutInterestNet)));
    } else if (catName === 'Bond Redemption' && (sched.totalFaceValue || sched.invested) > 0) {
      setAmount(String(Math.round(sched.totalFaceValue || sched.invested)));
    } else if ((catName === 'Bond Purchase' || catName === 'Bonds') && bond.purchasePricePerUnit > 0) {
      setAmount(String(Math.round(bond.purchasePricePerUnit)));
    }
    if (bond.paidBy?.trim()) {
      const match = payerOptions.find((p) => p.toLowerCase() === bond.paidBy!.trim().toLowerCase());
      if (match) setPaidByChoice(match);
      else {
        setPaidByChoice('__custom__');
        setCustomPaidBy(bond.paidBy.trim());
      }
    }
    if (bond.paymentMethod && paymentMethods.includes(bond.paymentMethod)) {
      setPaymentMethod(bond.paymentMethod);
    }
    if (catName === 'Bond Interest' && bond.issuer?.trim()) {
      setFromWhom(`${bond.issuer.trim()} (Issuer)`);
    }
  };

  const applyCategoryRenewalSuggestion = (catName: string) => {
    if (renewalTouched) return;
    const nextPreset = defaultRenewalPresetForCategory(catName);
    setRenewalPreset(nextPreset);
    if (!budgetIncludeTouched) {
      setIncludeInBudget(nextPreset !== 'none');
    }
  };

  const handleTypeChange = (nextType: TransactionType) => {
    setType(nextType);
    const nextCats = categoriesFor(nextType, settings, transactions);
    const nextCat = nextCats[0] || 'Other';
    setCategory(nextCat);
    setCustomCategory('');
    setRenewalTouched(false);
    const nextPreset = nextType === 'Expense' ? defaultRenewalPresetForCategory(nextCat) : 'none';
    setRenewalPreset(nextPreset);
    setBudgetIncludeTouched(false);
    setBudgetLimitTouched(false);
    setIncludeInBudget(nextType === 'Expense' && nextPreset !== 'none');
    setBudgetLimitInput('');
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
    } else if (nextType === 'Income' && bonds.length > 0 && nextCat === 'Bond Interest') {
      const targetBond = bonds.find((b) => b.id === selectedBondId) || bonds[0];
      setSelectedBondId(targetBond.id);
      applyBondSelection(targetBond, nextCat);
    } else if (nextType === 'Investment' && mfPortfolio.length > 0 && (nextCat === 'Mutual Fund' || nextCat === 'Mutual Fund SIP')) {
      const targetMf = mfPortfolio.find((m) => m.id === selectedMfId) || mfPortfolio[0];
      setSelectedMfId(targetMf.id);
      applyMfSelection(targetMf);
    } else if (nextType === 'Investment' && chitFunds.length > 0 && (nextCat === 'Chit Fund' || nextCat === 'Chit Fund Payout')) {
      const targetChit = chitFunds.find((c) => c.id === selectedChitId) || chitFunds[0];
      setSelectedChitId(targetChit.id);
      applyChitSelection(targetChit, nextCat);
    } else if (
      nextType === 'Investment' &&
      bonds.length > 0 &&
      ['Bonds', 'Bond Purchase', 'Bond Redemption'].includes(nextCat)
    ) {
      const targetBond = bonds.find((b) => b.id === selectedBondId) || bonds[0];
      setSelectedBondId(targetBond.id);
      applyBondSelection(targetBond, nextCat);
    }
  };

  useEffect(() => {
    if (initialDraft) {
      const draftType = initialDraft.type || initialType;
      setType(draftType);
      setDate(todayISO());
      const draftCat = initialDraft.category || categoriesFor(draftType, settings, transactions)[0] || 'Other';
      setCategory(draftCat);
      setCustomCategory('');
      setSubcategory(initialDraft.subcategory || '');
      if (initialDraft.amount > 0) setAmount(String(initialDraft.amount));
      const meta = parsePaymentMetaNote(initialDraft, settings);
      const methodCandidate = meta.via || initialDraft.paymentMethod;
      const methods = paymentMethodsFor(draftType, settings);
      setPaymentMethod(methods.includes(methodCandidate) ? methodCandidate : methods[0] || 'Cash');
      setVisibility(initialDraft.visibility || 'Household');
      const rMeta = parseRenewalMeta(initialDraft);
      if (rMeta) {
        const matchedOpt = RENEWAL_PERIOD_OPTIONS.find(
          (o) =>
            (o.days && o.days === rMeta.periodDays) ||
            (o.months &&
              ((o.months === 1 && rMeta.periodLabel === '1 Month') ||
                (o.months === 3 && rMeta.periodLabel === '3 Months') ||
                (o.months === 6 && rMeta.periodLabel === '6 Months') ||
                (o.months === 12 && rMeta.periodLabel === '1 Year')))
        );
        if (matchedOpt) {
          setRenewalPreset(matchedOpt.key);
        } else {
          setRenewalPreset('custom_days');
          setRenewalCustomDays(String(rMeta.periodDays || 30));
        }
        setRenewalRemindDays(String(rMeta.remindDaysBefore ?? 3));
        setAutoCreateReminder(true);
        setRenewalTouched(true);
        setIncludeInBudget(initialDraft.includeInBudget !== false);
        setBudgetIncludeTouched(true);
      } else {
        setRenewalTouched(false);
        const nextPreset = draftType === 'Expense' ? defaultRenewalPresetForCategory(draftCat) : 'none';
        setRenewalPreset(nextPreset);
        setIncludeInBudget(nextPreset !== 'none');
        setBudgetIncludeTouched(false);
      }
      return;
    }

    setType(initialType);
    const nextCats = categoriesFor(initialType, settings, transactions);
    const nextCat = nextCats[0] || 'Other';
    setCategory(nextCat);
    setCustomCategory('');
    setRenewalTouched(false);
    const nextPreset = initialType === 'Expense' ? defaultRenewalPresetForCategory(nextCat) : 'none';
    setRenewalPreset(nextPreset);
    setBudgetIncludeTouched(false);
    setBudgetLimitTouched(false);
    setIncludeInBudget(initialType === 'Expense' && nextPreset !== 'none');
    const nextMethods = paymentMethodsFor(initialType, settings);
    setPaymentMethod(nextMethods[0] || 'Cash');
  }, [initialType, initialDraft]);

  const budgetScopeTarget = useMemo(
    () => resolveBudgetTargetFromPayer(resolvedPaidBy || defaultPaidBy, settings, transactions),
    [resolvedPaidBy, defaultPaidBy, settings, transactions]
  );

  const existingCategoryBudgetLimit = useMemo(() => {
    if (!effectiveCategory) return 0;
    if (budgetScopeTarget.scope === 'member' && budgetScopeTarget.memberName) {
      const mKey = findMemberBudgetKey(settings.memberBudgets, budgetScopeTarget.memberName, settings);
      return mKey ? Number(settings.memberBudgets?.[mKey]?.[effectiveCategory] || 0) : 0;
    }
    if (budgetScopeTarget.scope === 'family') {
      return Number(settings.familyBudgets?.[effectiveCategory] || 0);
    }
    return Number(budgets[effectiveCategory] || 0);
  }, [budgetScopeTarget, settings, budgets, effectiveCategory]);

  useEffect(() => {
    if (budgetLimitTouched) return;
    if (existingCategoryBudgetLimit > 0) {
      setBudgetLimitInput(String(existingCategoryBudgetLimit));
    } else if (amount && Number(amount) > 0) {
      setBudgetLimitInput(amount);
    } else {
      setBudgetLimitInput('');
    }
  }, [existingCategoryBudgetLimit, amount, budgetLimitTouched]);

  const liveSubtext = useMemo(() => {
    const activeLoan = type === 'Loan Payment' ? loans.find((l) => l.id === selectedLoanId) : undefined;
    const activeMf = isMfCategory ? mfPortfolio.find((m) => m.id === selectedMfId) : undefined;
    const activeChit = isChitCategory ? chitFunds.find((c) => c.id === selectedChitId) : undefined;
    const activeBond = isBondCategory ? bonds.find((b) => b.id === selectedBondId) || bonds[0] : undefined;
    return activeLoan?.name || activeMf?.name || activeChit?.name || activeBond?.name || subcategory.trim();
  }, [
    type,
    loans,
    selectedLoanId,
    isMfCategory,
    mfPortfolio,
    selectedMfId,
    isChitCategory,
    chitFunds,
    selectedChitId,
    isBondCategory,
    bonds,
    selectedBondId,
    subcategory,
  ]);

  const duplicateMatches = useMemo(() => {
    const numAmt = Number(amount);
    if (!Number.isFinite(numAmt) || numAmt <= 0 || !date || !effectiveCategory) return [];
    const activeLoan = type === 'Loan Payment' ? loans.find((l) => l.id === selectedLoanId) : undefined;
    const activeMf = isMfCategory ? mfPortfolio.find((m) => m.id === selectedMfId) : undefined;
    const activeChit = isChitCategory ? chitFunds.find((c) => c.id === selectedChitId) : undefined;
    const activeBond = isBondCategory ? bonds.find((b) => b.id === selectedBondId) || bonds[0] : undefined;
    return findDuplicateTransactions(
      {
        date,
        type,
        category: effectiveCategory,
        subcategory: liveSubtext,
        amount: numAmt,
        loanId: activeLoan?.id,
        mfId: activeMf?.id,
        chitId: activeChit?.id,
        bondId: activeBond?.id,
      },
      transactions
    );
  }, [
    amount,
    date,
    effectiveCategory,
    type,
    liveSubtext,
    loans,
    selectedLoanId,
    isMfCategory,
    mfPortfolio,
    selectedMfId,
    isChitCategory,
    chitFunds,
    selectedChitId,
    isBondCategory,
    bonds,
    selectedBondId,
    transactions,
  ]);

  const duplicateMatchLines = useMemo(
    () => duplicateMatches.map(describeTransactionMatch),
    [duplicateMatches]
  );

  const frequentPresets = useMemo(() => {
    const counts = new Map<
      string,
      {
        key: string;
        type: TransactionType;
        category: string;
        subcategory: string;
        paymentMethod: string;
        amount: number;
        paidBy: string;
        count: number;
        latestDate: string;
      }
    >();
    for (const tx of transactions) {
      if (userRole !== 'owner' && tx.visibility === 'Only me') continue;
      if (tx.approvalStatus === 'rejected') continue;
      if (tx.type !== 'Expense' && tx.type !== 'Income') continue;
      const cleanSub = String(tx.subcategory || '').trim();
      const k = `${tx.type}|${tx.category}|${cleanSub.toLowerCase()}|${tx.paymentMethod}`;
      const payer = parsePaymentMetaNote(tx, settings).paidBy;
      const prev = counts.get(k);
      if (prev) {
        prev.count += 1;
        if (String(tx.date) >= prev.latestDate) {
          prev.latestDate = String(tx.date);
          prev.amount = Number(tx.amount) || prev.amount;
          prev.paidBy = payer || prev.paidBy;
        }
      } else {
        counts.set(k, {
          key: k,
          type: tx.type,
          category: tx.category,
          subcategory: cleanSub,
          paymentMethod: tx.paymentMethod,
          amount: Number(tx.amount) || 0,
          paidBy: payer,
          count: 1,
          latestDate: String(tx.date || ''),
        });
      }
    }
    return Array.from(counts.values())
      .filter((p) => p.amount > 0)
      .sort((a, b) => b.count - a.count || b.latestDate.localeCompare(a.latestDate))
      .slice(0, 5);
  }, [transactions, settings, userRole]);

  const suggestedCategoryForSubcategory = useMemo(() => {
    const q = subcategory.trim().toLowerCase();
    if (q.length < 3 || type !== 'Expense') return '';
    const match = transactions.find(
      (t) =>
        t.type === 'Expense' &&
        (userRole === 'owner' || t.visibility !== 'Only me') &&
        t.subcategory?.trim().toLowerCase() === q
    );
    if (!match || match.category.toLowerCase() === effectiveCategory.toLowerCase()) return '';
    return match.category;
  }, [subcategory, type, transactions, userRole, effectiveCategory]);

  const applyFrequentPreset = (preset: (typeof frequentPresets)[number]) => {
    setErrorMsg('');
    setSavedNotice('');
    setType(preset.type);
    const cats = categoriesFor(preset.type, settings, transactions);
    if (cats.some((c) => c.toLowerCase() === preset.category.toLowerCase())) {
      setCategory(cats.find((c) => c.toLowerCase() === preset.category.toLowerCase()) || preset.category);
      setCustomCategory('');
    } else {
      setCategory(CUSTOM_CATEGORY_VALUE);
      setCustomCategory(preset.category);
    }
    setSubcategory(preset.subcategory);
    setAmount(String(preset.amount));
    const methods = paymentMethodsFor(preset.type, settings);
    if (methods.includes(preset.paymentMethod)) {
      setPaymentMethod(preset.paymentMethod);
    }
    if (preset.paidBy) {
      const matchPayer = payerOptions.find((p) => p.toLowerCase() === preset.paidBy.toLowerCase());
      if (matchPayer) {
        setPaidByChoice(matchPayer);
      } else {
        setPaidByChoice('__custom__');
        setCustomPaidBy(preset.paidBy);
      }
    }
    setRenewalTouched(false);
    if (preset.type === 'Expense') {
      applyCategoryRenewalSuggestion(preset.category);
    }
  };

  const performSave = async (
    entry: Transaction,
    autoReminder?: Reminder,
    budgetOption?: TransactionBudgetOption
  ) => {
    setSaving(true);
    try {
      await onAddTransaction(entry, autoReminder, budgetOption);
      setCategory(entry.category);
      setCustomCategory('');
      setAmount('');
      setSubcategory('');
      setNotes('');
      setRenewalTouched(false);
      const resetPreset = entry.type === 'Expense' ? defaultRenewalPresetForCategory(entry.category) : 'none';
      setRenewalPreset(resetPreset);
      setBudgetIncludeTouched(false);
      setBudgetLimitTouched(false);
      setIncludeInBudget(entry.type === 'Expense' && resetPreset !== 'none');
      setBudgetLimitInput('');
      const reminderNote = entry.renewalEndDate
        ? autoReminder
          ? ` · Reminder set for ${fmtDateHuman(entry.renewalEndDate)}`
          : ` · Ends ${fmtDateHuman(entry.renewalEndDate)}`
        : '';
      setSavedNotice(
        userRole === 'owner'
          ? `Saved ${entry.type} · ${entry.category} (${formatINR(entry.amount)})${reminderNote}`
          : `Submitted ${entry.type} · ${entry.category} (${formatINR(entry.amount)})${reminderNote} for owner approval`
      );
      window.setTimeout(() => setSavedNotice(''), 4500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save transaction to Google Sheets.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setErrorMsg('');
    setSavedNotice('');
    if (!effectiveCategory) {
      setErrorMsg('Enter a new category name or select an existing category.');
      return;
    }
    if (type === 'Expense' && renewalPreset !== 'none' && !computedRenewal) {
      setErrorMsg('Enter a valid renewal time period or end date (must be on or after the transaction date).');
      return;
    }
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setErrorMsg('Enter a valid amount greater than ₹0.');
      return;
    }

    const activeLoan = type === 'Loan Payment' ? loans.find((l) => l.id === selectedLoanId) : undefined;
    const activeMf = isMfCategory ? mfPortfolio.find((m) => m.id === selectedMfId) : undefined;
    const activeChit = isChitCategory ? chitFunds.find((c) => c.id === selectedChitId) : undefined;
    const activeBond = isBondCategory ? bonds.find((b) => b.id === selectedBondId) || bonds[0] : undefined;
    const finalPaidBy = resolvedPaidBy || defaultPaidBy;
    const baseNote = formatPaymentMetaNote({
      paidBy: finalPaidBy,
      fromWhom: type === 'Loan Payment' || activeMf || activeChit || activeBond ? fromWhom : undefined,
      paymentMethod,
      notes,
    });
    const leadDays = Math.max(0, Number(renewalRemindDays) || 0);
    const shouldMakeReminder = Boolean(type === 'Expense' && computedRenewal && autoCreateReminder);
    const generatedReminderId = shouldMakeReminder ? uid() : '';
    const renewalTag =
      type === 'Expense' && computedRenewal
        ? formatRenewalMetaNote({
            periodLabel: computedRenewal.periodLabel,
            periodDays: computedRenewal.periodDays,
            endDate: computedRenewal.endDate,
            remindDaysBefore: leadDays,
            reminderId: generatedReminderId,
          })
        : '';

    const formattedNotes = [
      baseNote,
      activeMf ? `[MF: ${activeMf.name}]` : '',
      activeChit ? `[Chit: ${activeChit.name}]` : '',
      activeBond ? `[Bond: ${activeBond.name}]` : '',
      renewalTag,
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    const subText = activeLoan
      ? activeLoan.name
      : activeMf
        ? activeMf.name
        : activeChit
          ? activeChit.name
          : activeBond
            ? activeBond.name
            : subcategory.trim();
    const entry: Transaction = {
      id: uid(),
      date,
      type,
      category: effectiveCategory,
      subcategory: subText,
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
      chitId: activeChit?.id || '',
      chitInstallmentDate: activeChit ? date : undefined,
      bondId: activeBond?.id || '',
      bondPayoutDate: activeBond ? date : undefined,
      ...(type === 'Expense'
        ? {
            includeInBudget,
          }
        : {}),
      ...(type === 'Expense' && computedRenewal
        ? {
            renewalPeriodLabel: computedRenewal.periodLabel,
            renewalPeriodDays: computedRenewal.periodDays,
            renewalEndDate: computedRenewal.endDate,
            renewalRemindDaysBefore: leadDays,
            reminderId: generatedReminderId || undefined,
          }
        : {}),
      status: 'active',
      version: 1,
      updatedAt: new Date().toISOString(),
    };

    const parsedCapLimit = budgetLimitInput.trim() ? Number(budgetLimitInput) : numAmount;
    const budgetOption: TransactionBudgetOption | undefined =
      type === 'Expense' &&
      includeInBudget &&
      Number.isFinite(parsedCapLimit) &&
      parsedCapLimit > 0
        ? {
            includeInBudget: true,
            category: effectiveCategory,
            monthlyLimit: Math.round(parsedCapLimit),
            paidBy: finalPaidBy,
          }
        : undefined;

    const lowCat = effectiveCategory.toLowerCase();
    const reminderType: ReminderType = lowCat.includes('recharge')
      ? 'Recharge'
      : lowCat.includes('insurance')
        ? 'Insurance Renewal'
        : 'Subscription';

    const autoReminder: Reminder | undefined =
      shouldMakeReminder && computedRenewal
        ? {
            id: generatedReminderId,
            title: `${subText || effectiveCategory} Renewal (${computedRenewal.periodLabel})`,
            type: reminderType,
            dueDate: computedRenewal.endDate,
            frequency: 'Once',
            priority: leadDays >= 3 ? 'High' : 'Medium',
            remindDaysBefore: leadDays,
            notes: `Auto-scheduled from ${effectiveCategory}${subText ? ` (${subText})` : ''} · ${formatINR(numAmount)} paid on ${fmtDateHuman(date)} · Period: ${computedRenewal.periodLabel}`,
            completed: false,
            status: 'active',
            version: 1,
            updatedAt: new Date().toISOString(),
          }
        : undefined;

    if (duplicateMatchLines.length > 0) {
      setPendingDuplicate({
        entry,
        autoReminder,
        budgetOption,
        matchLines: duplicateMatchLines,
      });
      return;
    }

    await performSave(entry, autoReminder, budgetOption);
  };

  return (
    <div className={embedded ? 'max-w-3xl space-y-6' : 'max-w-2xl mx-auto space-y-6'}>
      {!embedded && (
        <header>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Fast Ledger Entry</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Add Transaction</h1>
        </header>
      )}

      <Panel>
        <SectionHeading
          title="Transaction Details"
          subtitle="Select a type to automatically adapt categories and payment accounts"
        />

        <form onSubmit={handleSubmit} className="space-y-5">
          {frequentPresets.length > 0 && (
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                1-Tap Frequent Presets
              </span>
              <div className="flex flex-wrap gap-1.5">
                {frequentPresets.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => applyFrequentPreset(p)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-medium text-[#192231] dark:text-[#EEF2F7] hover:border-[#2F6647] dark:hover:border-[#57B67D] transition-colors"
                  >
                    <span className="font-semibold">{p.subcategory || p.category}</span>
                    <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                      {formatINR(p.amount)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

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
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
              />
            </label>

            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Date</span>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block">
                <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Category</span>
                <select
                  value={category}
                  onChange={(e) => {
                    const nextCat = e.target.value;
                    setCategory(nextCat);
                    if (nextCat !== CUSTOM_CATEGORY_VALUE) {
                      setCustomCategory('');
                      if (type === 'Expense') {
                        applyCategoryRenewalSuggestion(nextCat);
                      }
                    }
                    if (type === 'Income' && bonds.length > 0 && nextCat === 'Bond Interest') {
                      const targetBond = bonds.find((b) => b.id === selectedBondId) || bonds[0];
                      setSelectedBondId(targetBond.id);
                      applyBondSelection(targetBond, nextCat);
                    } else if (type === 'Investment' && mfPortfolio.length > 0 && (nextCat === 'Mutual Fund' || nextCat === 'Mutual Fund SIP')) {
                      const targetMf = mfPortfolio.find((m) => m.id === selectedMfId) || mfPortfolio[0];
                      setSelectedMfId(targetMf.id);
                      applyMfSelection(targetMf);
                    } else if (type === 'Investment' && chitFunds.length > 0 && (nextCat === 'Chit Fund' || nextCat === 'Chit Fund Payout')) {
                      const targetChit = chitFunds.find((c) => c.id === selectedChitId) || chitFunds[0];
                      setSelectedChitId(targetChit.id);
                      applyChitSelection(targetChit, nextCat);
                    } else if (
                      type === 'Investment' &&
                      bonds.length > 0 &&
                      ['Bonds', 'Bond Purchase', 'Bond Redemption'].includes(nextCat)
                    ) {
                      const targetBond = bonds.find((b) => b.id === selectedBondId) || bonds[0];
                      setSelectedBondId(targetBond.id);
                      applyBondSelection(targetBond, nextCat);
                    }
                  }}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
                >
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                  <option value={CUSTOM_CATEGORY_VALUE}>+ Add new category...</option>
                </select>
              </label>
              {category === CUSTOM_CATEGORY_VALUE && (
                <input
                  type="text"
                  required
                  value={customCategory}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomCategory(val);
                    if (type === 'Expense') {
                      applyCategoryRenewalSuggestion(val);
                    }
                  }}
                  placeholder="Enter new category name (saved for next entries)"
                  autoFocus
                  className="w-full px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
                />
              )}
            </div>

            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Payment Method</span>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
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
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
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
                  className="w-full px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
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
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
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
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
                >
                  {mfPortfolio.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.investmentType}{m.monthlyAmount ? ` · ${formatINR(m.monthlyAmount)}/mo` : ''})
                    </option>
                  ))}
                </select>
              </label>
            ) : isChitCategory && chitFunds.length > 0 ? (
              <label className="block">
                <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Chit Fund Plan</span>
                <select
                  value={selectedChitId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedChitId(id);
                    const found = chitFunds.find((c) => c.id === id);
                    applyChitSelection(found, effectiveCategory);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
                >
                  {chitFunds.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.organizer || 'Chit'} · {formatINR(c.monthlyAmount)}/mo)
                    </option>
                  ))}
                </select>
              </label>
            ) : isBondCategory && bonds.length > 0 ? (
              <label className="block">
                <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Bond Holding / Instrument</span>
                <select
                  value={selectedBondId || bonds[0]?.id || ''}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedBondId(id);
                    const found = bonds.find((b) => b.id === id);
                    applyBondSelection(found, effectiveCategory);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
                >
                  {bonds.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.issuer || b.bondType} · {b.couponRate}% {b.payoutFrequency})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="block">
                <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">
                  {type === 'Loan Payment'
                    ? 'Loan / Lender Name'
                    : isMfCategory
                      ? 'Mutual Fund Name'
                      : isChitCategory
                        ? 'Chit Fund Name'
                        : isBondCategory
                          ? 'Bond Name'
                          : 'Subcategory / Item'}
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
                        : isChitCategory
                          ? 'e.g. Margadarsi ₹5L Chit'
                          : isBondCategory
                            ? 'e.g. NHAI Tax-Free Bond 2030'
                            : 'e.g. Monthly groceries, Electricity bill'
                  }
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
                />
                {suggestedCategoryForSubcategory && (
                  <button
                    type="button"
                    onClick={() => {
                      const matched = categories.find(
                        (c) => c.toLowerCase() === suggestedCategoryForSubcategory.toLowerCase()
                      );
                      if (matched) {
                        setCategory(matched);
                        setCustomCategory('');
                      } else {
                        setCategory(CUSTOM_CATEGORY_VALUE);
                        setCustomCategory(suggestedCategoryForSubcategory);
                      }
                      applyCategoryRenewalSuggestion(suggestedCategoryForSubcategory);
                    }}
                    className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
                  >
                    Use matching category: {suggestedCategoryForSubcategory}
                  </button>
                )}
              </label>
            )}
          </div>

          {(type === 'Loan Payment' ||
            (isMfCategory && mfPortfolio.length > 0) ||
            (isChitCategory && chitFunds.length > 0) ||
            (isBondCategory && bonds.length > 0)) && (
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">
                From Whom (Source / Account)
              </span>
              <input
                type="text"
                value={fromWhom}
                onChange={(e) => setFromWhom(e.target.value)}
                placeholder="Source account or person"
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
              />
            </label>
          )}

          {type === 'Expense' && (
            <div className="rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />
                  <span className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                    Renewal / Validity Time Period
                  </span>
                </div>
                {isRenewalExpenseCategory(effectiveCategory) && (
                  <span className="text-[11px] font-medium text-[#2F6647] dark:text-[#57B67D]">
                    Renewal category · auto-tracks expiry reminder
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                    Validity / Renewal Cycle
                  </span>
                  <select
                    value={renewalPreset}
                    onChange={(e) => {
                      const nextPreset = e.target.value as RenewalPresetKey;
                      setRenewalTouched(true);
                      setRenewalPreset(nextPreset);
                      if (!budgetIncludeTouched) {
                        setIncludeInBudget(nextPreset !== 'none');
                      }
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
                  >
                    {RENEWAL_PERIOD_OPTIONS.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                {renewalPreset !== 'none' && (
                  <label className="block">
                    <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                      Show Reminder Before Completion
                    </span>
                    <select
                      value={renewalRemindDays}
                      onChange={(e) => setRenewalRemindDays(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
                    >
                      <option value="0">On completion day (0d)</option>
                      <option value="1">1 day before</option>
                      <option value="2">2 days before</option>
                      <option value="3">3 days before</option>
                      <option value="5">5 days before</option>
                      <option value="7">7 days before</option>
                      <option value="14">14 days before</option>
                      <option value="30">30 days before</option>
                    </select>
                  </label>
                )}
              </div>

              {renewalPreset === 'custom_days' && (
                <label className="block">
                  <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                    Custom Time Period (Days)
                  </span>
                  <input
                    type="number"
                    min="1"
                    max="3650"
                    value={renewalCustomDays}
                    onChange={(e) => setRenewalCustomDays(e.target.value)}
                    placeholder="e.g. 45, 90, 180"
                    className="w-full sm:w-56 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
                  />
                </label>
              )}

              {renewalPreset === 'custom_date' && (
                <label className="block">
                  <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                    Renewal / Completion Date
                  </span>
                  <input
                    type="date"
                    min={date}
                    value={renewalCustomEndDate}
                    onChange={(e) => setRenewalCustomEndDate(e.target.value)}
                    className="w-full sm:w-56 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
                  />
                </label>
              )}

              {computedRenewal && (
                <div className="pt-1 space-y-2 border-t border-[#E4DDD0]/70 dark:border-[#27354A]">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#192231] dark:text-[#EEF2F7]">
                    <Bell className="w-3.5 h-3.5 text-[#B87914] dark:text-[#E7A83B] shrink-0" />
                    <span>
                      Valid for <strong className="font-mono-num">{computedRenewal.periodLabel}</strong> · Completes on{' '}
                      <strong className="font-mono-num">{fmtDateHuman(computedRenewal.endDate)}</strong>
                      {reminderWindowStartISO && (
                        <span className="text-[#535E70] dark:text-[#A6B3C6]">
                          {' '}
                          · Reminder alerts from{' '}
                          <span className="font-mono-num font-semibold">{fmtDateHuman(reminderWindowStartISO)}</span>
                        </span>
                      )}
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-[#535E70] dark:text-[#A6B3C6] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoCreateReminder}
                      onChange={(e) => setAutoCreateReminder(e.target.checked)}
                      className="rounded border-[#C8BFAF] text-[#2F6647] focus:ring-[#2F6647]"
                    />
                    <span>Create automatic reminder in Reminders &amp; Dashboard when nearing completion</span>
                  </label>
                </div>
              )}

              <div className="pt-2 border-t border-[#E4DDD0]/70 dark:border-[#27354A] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeInBudget}
                      onChange={(e) => {
                        setBudgetIncludeTouched(true);
                        setIncludeInBudget(e.target.checked);
                      }}
                      className="rounded border-[#C8BFAF] text-[#2F6647] focus:ring-[#2F6647]"
                    />
                    <span>Include {effectiveCategory || 'this expense'} in Monthly Budget</span>
                  </label>
                  <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                    Scope:{' '}
                    {budgetScopeTarget.scope === 'home'
                      ? `Home (${ownerDisplayName(settings)})`
                      : budgetScopeTarget.scope === 'member'
                        ? budgetScopeTarget.memberName
                        : 'Family (Shared)'}
                  </span>
                </div>
                {includeInBudget ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="block">
                      <span className="block text-[10px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                        Monthly Cap for {effectiveCategory || 'Category'} (INR)
                      </span>
                      <input
                        type="number"
                        min="1"
                        step="10"
                        value={budgetLimitInput}
                        onChange={(e) => {
                          setBudgetLimitTouched(true);
                          setBudgetLimitInput(e.target.value);
                        }}
                        placeholder={amount || 'e.g. 2000'}
                        className="w-44 px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs text-[#192231] dark:text-[#EEF2F7]"
                      />
                    </label>
                    <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] pt-3">
                      {existingCategoryBudgetLimit > 0
                        ? `Current cap: ${formatINR(existingCategoryBudgetLimit)} · Updates cap directly on save.`
                        : 'Sets this monthly category budget automatically on save.'}
                    </p>
                  </div>
                ) : (
                  computedRenewal && (
                    <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                      Unchecked — this renewal reminder will not be added to Monthly Budget commitments.
                    </p>
                  )
                )}
              </div>
            </div>
          )}

          <label className="block">
            <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Notes</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional context or receipt reference"
              className="w-full px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm text-[#192231] dark:text-[#EEF2F7] focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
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

          <DuplicateWarningBanner
            matches={duplicateMatchLines}
            title="Possible Duplicate Transaction Detected"
            subtitle="A transaction with the same date, type, category, and amount already exists in your ledger:"
          />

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

      <ConfirmModal
        open={Boolean(pendingDuplicate)}
        tone="warn"
        title="Possible Duplicate Transaction"
        message={
          pendingDuplicate
            ? `This entry matches ${pendingDuplicate.matchLines.length} existing ${
                pendingDuplicate.matchLines.length === 1 ? 'record' : 'records'
              }:\n• ${pendingDuplicate.matchLines.slice(0, 3).join('\n• ')}\n\nDo you still want to save this duplicate entry?`
            : ''
        }
        confirmLabel="Save Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicate(null)}
        onConfirm={async () => {
          if (!pendingDuplicate) return;
          const payload = pendingDuplicate;
          setPendingDuplicate(null);
          await performSave(payload.entry, payload.autoReminder, payload.budgetOption);
        }}
      />
    </div>
  );
}
