import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Edit3, Egg, Plus, Sprout, Trash2, X } from 'lucide-react';
import type {
  AnimalEntry,
  AnimalLog,
  HatchingRecord,
  LedgerSettings,
  MilkUser,
  TabKey,
  Transaction,
  UserRole,
} from '../types/ledger';
import { FARM_STAGES, ownerDisplayName } from '../lib/defaults';
import {
  buildPayerOptions,
  classifyPaymentChannel,
  extractAnimalRegister,
  fmtDateHuman,
  formatINR,
  formatINRShort,
  formatPaymentMetaNote,
  getTransactionPayer,
  isCalcTransaction,
  isExpenseOutflow,
  isFarmTransaction,
  localDateISO,
  parseAnimalOverrides,
  parsePaymentMetaNote,
  paymentMethodsFor,
  rebuildNotesWithPaymentMeta,
  stripAnimalOverridesTag,
  summarizeAnimalCosts,
  todayISO,
  uid,
} from '../lib/ledgerMath';
import { ConfirmModal, DuplicateWarningBanner, EmptyState, MetricTile, Panel, SectionHeading } from './ui';
import {
  describeTransactionMatch,
  findDuplicateAnimalId,
  findDuplicateAnimalLog,
  findDuplicateHatching,
  findDuplicateMilkUser,
  findDuplicateTransactions,
} from '../lib/duplicateCheck';

const ANIMAL_EXPENSE_ITEMS = [
  'Cattle Feed',
  'Fodder & Hay',
  'Veterinary & Medicine',
  'Supplements & Care',
  'Shed & Equipment',
  'Breeding / AI',
  'Other Animal Expense',
];

const FARM_EXPENSE_ITEMS = [
  'Farm Labor',
  'Seeds & Fertilizer',
  'Irrigation & Power',
  'Tractor & Fuel',
  'Tools & Maintenance',
  'Other Farm Expense',
];

// === 1. FARM ENTRY & MILK USERS ===
export function FarmView({
  transactions,
  milkUsers,
  settings,
  userEmail,
  userRole = 'owner',
  embedded = false,
  onAddTransaction,
  onUpdateTransaction,
  onDeleteTransaction,
  onSaveMilkUsers,
  onQueueApproval,
}: {
  transactions: Transaction[];
  milkUsers: MilkUser[];
  settings?: LedgerSettings;
  userEmail: string;
  userRole?: UserRole;
  embedded?: boolean;
  onAddTransaction: (tx: Transaction) => Promise<void> | void;
  onUpdateTransaction?: (tx: Transaction) => Promise<void> | void;
  onDeleteTransaction?: (tx: Transaction) => Promise<void> | void;
  onSaveMilkUsers: (next: MilkUser[]) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}) {
  const [entryMode, setEntryMode] = useState<'milk' | 'income' | 'expense' | 'animal_expense' | 'animal'>('milk');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [expenseItem, setExpenseItem] = useState('');
  const [linkedAnimalRef, setLinkedAnimalRef] = useState('');
  const [animalType, setAnimalType] = useState<'Cow' | 'Goat' | 'Hen'>('Cow');
  const [animalId, setAnimalId] = useState('');
  const [batchName, setBatchName] = useState('');
  const [breed, setBreed] = useState('');
  const [farmErr, setFarmErr] = useState('');

  const payerOptions = useMemo(() => buildPayerOptions(settings, userEmail), [settings, userEmail]);
  const defaultPaidBy = useMemo(() => {
    if (userRole !== 'owner' && userEmail) {
      const clean = userEmail.trim().toLowerCase();
      const member = (settings?.familyMembers || []).find(
        (m) => m.email?.trim().toLowerCase() === clean
      );
      return member?.name?.trim() || (userEmail.includes('@') ? userEmail.split('@')[0] : userEmail);
    }
    return payerOptions[0] || ownerDisplayName(settings);
  }, [payerOptions, settings, userEmail, userRole]);

  const [paidByChoice, setPaidByChoice] = useState<string>(defaultPaidBy);
  const [customPaidBy, setCustomPaidBy] = useState<string>('');

  useEffect(() => {
    setPaidByChoice((curr) => {
      if (curr === '__custom__') return curr;
      if (!curr || curr === 'Primary Account' || !payerOptions.includes(curr)) {
        return defaultPaidBy;
      }
      return curr;
    });
  }, [defaultPaidBy, payerOptions]);

  const activeTxType = entryMode === 'milk' || entryMode === 'income' ? 'Income' : 'Expense';
  const availablePaymentMethods = useMemo(
    () => paymentMethodsFor(activeTxType, settings),
    [activeTxType, settings]
  );
  const [paymentMethod, setPaymentMethod] = useState<string>(
    () => availablePaymentMethods[0] || 'Cash'
  );

  useEffect(() => {
    setPaymentMethod((curr) =>
      availablePaymentMethods.includes(curr) ? curr : availablePaymentMethods[0] || 'Cash'
    );
  }, [availablePaymentMethods]);

  const [editingFarmTx, setEditingFarmTx] = useState<Transaction | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editSubcategory, setEditSubcategory] = useState('');
  const [editPaidBy, setEditPaidBy] = useState('');
  const [editPaidByCustom, setEditPaidByCustom] = useState('');
  const [editMethod, setEditMethod] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [deleteFarmTxTarget, setDeleteFarmTxTarget] = useState<Transaction | null>(null);

  const [muName, setMuName] = useState('');
  const [muAnimalId, setMuAnimalId] = useState('');
  const [muUsage, setMuUsage] = useState('');
  const [milkErr, setMilkErr] = useState('');
  const [deleteMilkTarget, setDeleteMilkTarget] = useState<MilkUser | null>(null);
  const [pendingDuplicateFarmTx, setPendingDuplicateFarmTx] = useState<{
    tx: Transaction;
    matches: string[];
  } | null>(null);
  const [pendingDuplicateMilk, setPendingDuplicateMilk] = useState<{
    entry: MilkUser;
    matches: string[];
  } | null>(null);

  const farmTx = transactions.filter(isFarmTransaction).sort((a, b) => b.date.localeCompare(a.date));
  const calcFarmTx = farmTx.filter(isCalcTransaction);
  const totalIn = calcFarmTx.filter((t) => t.type === 'Income').reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const totalOut = calcFarmTx.filter((t) => isExpenseOutflow(t)).reduce((s, t) => s + (Number(t.amount) || 0), 0);

  const registeredAnimals = useMemo(
    () => extractAnimalRegister(transactions.filter(isCalcTransaction)),
    [transactions]
  );

  const resolvedPaidBy =
    paidByChoice === '__custom__' ? customPaidBy.trim() || defaultPaidBy : paidByChoice.trim() || defaultPaidBy;

  const farmDupMatches = useMemo(() => {
    const num = Number(amount);
    const out: string[] = [];
    if (Number.isFinite(num) && num > 0 && date) {
      const txType = activeTxType;
      const txCat =
        entryMode === 'animal'
          ? `Livestock - ${animalType}`
          : entryMode === 'animal_expense'
            ? 'Animal Expense'
            : entryMode === 'milk'
              ? 'Cow Milk Sale'
              : entryMode === 'income'
                ? 'Farm Income'
                : 'Farm Expense';
      findDuplicateTransactions(
        { date, type: txType, category: txCat, amount: num },
        transactions
      ).forEach((t) => out.push(describeTransactionMatch(t)));
    }
    if (entryMode === 'animal' && animalId.trim()) {
      const ids = animalId
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const singleId of ids) {
        findDuplicateAnimalId(singleId, registeredAnimals).forEach((m) =>
          out.push(`Animal ID already registered: ${m.summary}`)
        );
      }
    }
    return out;
  }, [amount, date, activeTxType, entryMode, animalType, animalId, transactions, registeredAnimals]);

  const milkDupMatches = useMemo(
    () =>
      findDuplicateMilkUser(
        { userName: muName, animalId: muAnimalId },
        milkUsers
      ).map((m) => m.summary),
    [muName, muAnimalId, milkUsers]
  );

  const executeAddFarmTx = async (tx: Transaction) => {
    setFarmErr('');
    try {
      await onAddTransaction(tx);
      setAmount('');
      setNotes('');
      setExpenseItem('');
      setLinkedAnimalRef('');
      setAnimalId('');
      setBatchName('');
      setBreed('');
    } catch (err) {
      setFarmErr(err instanceof Error ? err.message : 'Failed to save farm entry to Google Sheets.');
    }
  };

  const executeAddMilkUser = async (entry: MilkUser) => {
    setMilkErr('');
    try {
      await onSaveMilkUsers([...milkUsers, entry]);
      setMuName('');
      setMuAnimalId('');
      setMuUsage('');
    } catch (err) {
      setMilkErr(err instanceof Error ? err.message : 'Failed to save milk allocation to Google Sheets.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFarmErr('');
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setFarmErr('Enter a valid amount greater than ₹0.');
      return;
    }

    const approvalStatus = userRole === 'owner' ? 'approved' : 'pending';
    const cleanedIds = animalId
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const code =
      cleanedIds.length > 0
        ? cleanedIds.join(', ')
        : `${animalType.toUpperCase()}-${String(Date.now()).slice(-3)}`;

    const metaFormatted = formatPaymentMetaNote({
      paidBy: resolvedPaidBy,
      paymentMethod,
      notes: notes.trim(),
    });

    const animalExpenseSub = [
      expenseItem.trim() || 'Animal care & feed',
      linkedAnimalRef.trim() ? linkedAnimalRef.trim() : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const tx: Transaction =
      entryMode === 'animal'
        ? {
            id: uid(),
            date,
            type: 'Expense',
            category: `Livestock - ${animalType}`,
            subcategory: `Animal Register | Breed: ${breed.trim() || 'Local'} | Gender: Female | Purpose: ${
              animalType === 'Cow' ? 'Milk' : animalType === 'Hen' ? 'Eggs' : 'Breeding'
            } | Status: Active`,
            paymentMethod,
            amount: num,
            notes: `[Farm Entry: ${animalType} | Batch: ${batchName.trim() || 'Main'} | Animal ID: ${code}] ${metaFormatted}`.trim(),
            addedBy: userEmail,
            timestamp: new Date().toISOString(),
            approvalStatus,
            visibility: 'Household',
            status: 'active',
            version: 1,
            updatedAt: new Date().toISOString(),
          }
        : entryMode === 'animal_expense'
          ? {
              id: uid(),
              date,
              type: 'Expense',
              category: 'Animal Expense',
              subcategory: animalExpenseSub,
              paymentMethod,
              amount: num,
              notes: metaFormatted,
              addedBy: userEmail,
              timestamp: new Date().toISOString(),
              approvalStatus,
              visibility: 'Household',
              status: 'active',
              version: 1,
              updatedAt: new Date().toISOString(),
            }
          : {
              id: uid(),
              date,
              type: entryMode === 'expense' ? 'Expense' : 'Income',
              category: entryMode === 'milk' ? 'Cow Milk Sale' : entryMode === 'income' ? 'Farm Income' : 'Farm Expense',
              subcategory:
                entryMode === 'milk'
                  ? 'Dairy yield settlement'
                  : entryMode === 'expense'
                    ? expenseItem.trim() || 'Farm operation'
                    : 'Farm operation',
              paymentMethod,
              amount: num,
              notes: metaFormatted,
              addedBy: userEmail,
              timestamp: new Date().toISOString(),
              approvalStatus,
              visibility: 'Household',
              status: 'active',
              version: 1,
              updatedAt: new Date().toISOString(),
            };

    if (farmDupMatches.length > 0) {
      setPendingDuplicateFarmTx({ tx, matches: farmDupMatches });
      return;
    }
    await executeAddFarmTx(tx);
  };

  const openEditFarmModal = (tx: Transaction) => {
    const meta = parsePaymentMetaNote(tx, settings);
    setEditingFarmTx(tx);
    setEditDate(tx.date);
    setEditAmount(String(tx.amount));
    setEditCategory(tx.category);
    setEditSubcategory(tx.subcategory || '');
    const payerInOpts = payerOptions.find((p) => p.toLowerCase() === meta.paidBy.toLowerCase());
    if (payerInOpts) {
      setEditPaidBy(payerInOpts);
      setEditPaidByCustom('');
    } else if (meta.paidBy) {
      setEditPaidBy('__custom__');
      setEditPaidByCustom(meta.paidBy);
    } else {
      setEditPaidBy(defaultPaidBy);
      setEditPaidByCustom('');
    }
    setEditMethod(meta.via || tx.paymentMethod || 'Cash');
    setEditNotes(stripAnimalOverridesTag(meta.cleanNotes || '').replace(/\[Farm Entry:\s*.*?\]/i, '').trim());
    setFarmErr('');
  };

  return (
    <div className="space-y-6">
      {!embedded && (
        <header>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Dairy, Feed, Livestock &amp; Operations</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Farm Operations</h1>
        </header>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricTile label="Farm Income (All-time)" value={formatINR(totalIn)} tone="positive" />
        <MetricTile label="Farm & Animal Expense (All-time)" value={formatINR(totalOut)} tone="negative" />
        <MetricTile label="Farm Net Cash (All-time)" value={formatINR(totalIn - totalOut)} tone={totalIn >= totalOut ? 'positive' : 'negative'} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2">
          <SectionHeading title="Log Farm Activity" action={<Sprout className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />} />
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg mb-4">
            {[
              ['milk', 'Milk Sale'],
              ['income', 'Farm Income'],
              ['expense', 'Farm Expense'],
              ['animal_expense', 'Animal Expense'],
              ['animal', 'Buy Livestock'],
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setEntryMode(k as typeof entryMode)}
                className={`py-2 px-2.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  entryMode === k
                    ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                    : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <input
                type="number"
                required
                min="1"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="Amount (INR)"
                className="px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] placeholder:text-[#535E70]/70 dark:placeholder:text-[#A6B3C6]/70 font-mono-num text-sm"
              />
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] font-mono-num text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block">
                  <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                    {activeTxType === 'Income' ? 'Received By' : 'Paid By'}
                  </span>
                  <select
                    value={paidByChoice}
                    onChange={(e) => setPaidByChoice(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs font-medium"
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
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs"
                  />
                )}
              </div>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Payment Method
                </span>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs font-medium"
                >
                  {availablePaymentMethods.map((pm) => (
                    <option key={pm} value={pm}>
                      {pm}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {entryMode === 'expense' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={FARM_EXPENSE_ITEMS.includes(expenseItem) ? expenseItem : ''}
                  onChange={(e) => setExpenseItem(e.target.value)}
                  aria-label="Farm expense item preset"
                  className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs"
                >
                  <option value="">Select farm expense type (optional)</option>
                  {FARM_EXPENSE_ITEMS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <input
                  value={expenseItem}
                  onChange={(e) => setExpenseItem(e.target.value)}
                  placeholder="Subcategory / item (e.g. Borewell repair, Labor)"
                  className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs"
                />
              </div>
            )}

            {entryMode === 'animal_expense' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={ANIMAL_EXPENSE_ITEMS.includes(expenseItem) ? expenseItem : ''}
                  onChange={(e) => setExpenseItem(e.target.value)}
                  aria-label="Animal expense item preset"
                  className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs"
                >
                  <option value="">Select animal expense item</option>
                  {ANIMAL_EXPENSE_ITEMS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <input
                  value={expenseItem}
                  onChange={(e) => setExpenseItem(e.target.value)}
                  placeholder="Item (e.g. Cattle Feed, Vet Bill)"
                  className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs"
                />
                <select
                  value={linkedAnimalRef}
                  onChange={(e) => setLinkedAnimalRef(e.target.value)}
                  aria-label="Animal or group reference"
                  className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs"
                >
                  <option value="">All / General Livestock</option>
                  <option value="Cow">Cows</option>
                  <option value="Goat">Goats</option>
                  <option value="Hen">Hens / Poultry</option>
                  {registeredAnimals.map((a) => (
                    <option key={`${a.sourceTransactionId}-${a.animalId}`} value={`${a.animalType} (${a.animalId})`}>
                      {a.animalId} · {a.animalType}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {entryMode === 'animal' && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <select
                  value={animalType}
                  onChange={(e) => setAnimalType(e.target.value as 'Cow' | 'Goat' | 'Hen')}
                  className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs"
                >
                  <option value="Cow">Cow</option>
                  <option value="Goat">Goat</option>
                  <option value="Hen">Hen</option>
                </select>
                <input value={animalId} onChange={(e) => setAnimalId(e.target.value)} placeholder="Animal ID(s) (e.g. COW-02 or GOAT-001, GOAT-002)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
                <input value={batchName} onChange={(e) => setBatchName(e.target.value)} placeholder="Batch / Shed" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
                <input value={breed} onChange={(e) => setBreed(e.target.value)} placeholder="Breed" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
              </div>
            )}

            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notes (e.g. 120L @ ₹45/L, cattle feed bags)"
              className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] placeholder:text-[#535E70]/70 dark:placeholder:text-[#A6B3C6]/70 text-sm"
            />
            {farmErr && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">{farmErr}</p>}
            <DuplicateWarningBanner
              matches={farmDupMatches}
              title="Possible Duplicate Farm Entry"
              subtitle="Matching farm ledger entry or Animal ID already exists:"
            />
            <button
              type="submit"
              className="px-5 py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
            >
              Record Farm Entry
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-[#EFE9DC] dark:border-[#27354A]">
            <h3 className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider mb-3">
              Recent Farm &amp; Animal Ledger
            </h3>
            {farmTx.length === 0 ? (
              <EmptyState title="No farm transactions yet" description="Use the form above to log milk sales, feed purchases, animal care, or livestock acquisitions." />
            ) : (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                {farmTx.slice(0, 10).map((t) => {
                  const meta = parsePaymentMetaNote(t, settings);
                  const payer = getTransactionPayer(t, settings);
                  const via = meta.via || t.paymentMethod || 'Cash';
                  const viaKind = classifyPaymentChannel(via, settings).kind;
                  const cleanNote = stripAnimalOverridesTag(meta.cleanNotes || '').replace(/\[Farm Entry:\s*.*?\]/i, '').trim();
                  return (
                    <div key={t.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <div className="font-medium text-[#192231] dark:text-[#EEF2F7] truncate">
                          {t.category}
                          {t.subcategory && !t.subcategory.startsWith('Animal Register |') ? ` · ${t.subcategory}` : ''}
                        </div>
                        <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] truncate">
                          {fmtDateHuman(t.date)} · {t.type === 'Income' ? 'By' : 'Paid by'} {payer} · {via} ({viaKind})
                          {cleanNote ? ` · ${cleanNote}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`font-mono-num font-semibold ${t.type === 'Income' ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'}`}>
                          {t.type === 'Income' ? '+' : '-'}{formatINR(t.amount)}
                        </span>
                        {userRole === 'owner' && onUpdateTransaction && (
                          <button
                            type="button"
                            onClick={() => openEditFarmModal(t)}
                            aria-label={`Edit ${t.category}`}
                            className="p-1 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#2F6647] dark:hover:text-[#57B67D]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onDeleteTransaction && (
                          <button
                            type="button"
                            onClick={() => setDeleteFarmTxTarget(t)}
                            aria-label={`Delete ${t.category}`}
                            className="p-1 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Panel>

        <Panel className="h-fit">
          <SectionHeading title="Milk Distribution" subtitle="Track daily home & customer allocations" />
          <div className="space-y-3 mb-4">
            {milkUsers.length === 0 ? (
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">No milk allocations added yet.</p>
            ) : (
              milkUsers.map((mu) => (
                <div key={mu.id} className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#EFE9DC] dark:border-[#27354A] last:border-b-0">
                  <div>
                    <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">{mu.userName}</div>
                    <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">{mu.animalId} · {mu.milkUsageType}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeleteMilkTarget(mu)}
                    className="p-1 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                    aria-label="Delete milk user"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setMilkErr('');
              if (!muName.trim()) {
                setMilkErr('Enter recipient or customer name.');
                return;
              }
              const entry: MilkUser = {
                id: uid(),
                animalId: muAnimalId.trim(),
                userName: muName.trim(),
                milkUsageType: muUsage.trim(),
                createdDate: todayISO(),
                notes: '',
                status: 'active',
                version: 1,
              };
              if (milkDupMatches.length > 0) {
                setPendingDuplicateMilk({ entry, matches: milkDupMatches });
                return;
              }
              await executeAddMilkUser(entry);
            }}
            className="space-y-2.5 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]"
          >
            <input required value={muName} onChange={(e) => setMuName(e.target.value)} placeholder="Recipient / Customer" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
            <input value={muAnimalId} onChange={(e) => setMuAnimalId(e.target.value)} placeholder="Animal ID (e.g. COW-01)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
            <input required value={muUsage} onChange={(e) => setMuUsage(e.target.value)} placeholder="Quantity / Usage (e.g. 2L Daily)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
            {milkErr && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">{milkErr}</p>}
            <DuplicateWarningBanner
              matches={milkDupMatches}
              title="Possible Duplicate Allocation"
              subtitle="This recipient & animal ID is already listed:"
            />
            <button type="submit" className="w-full py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#273347] dark:hover:bg-[#255239]">
              Add Milk Allocation
            </button>
          </form>
        </Panel>
      </div>

      <ConfirmModal
        open={Boolean(deleteMilkTarget)}
        title={userRole === 'owner' ? 'Remove Milk Allocation?' : 'Request Owner Approval to Remove?'}
        message={
          deleteMilkTarget
            ? userRole === 'owner'
              ? `Please confirm: remove "${deleteMilkTarget.userName}" (${deleteMilkTarget.animalId} · ${deleteMilkTarget.milkUsageType}) from Milk Distribution?`
              : `Family accounts require Owner approval before deleting anything. Send delete request for "${deleteMilkTarget.userName}" to the Owner?`
            : ''
        }
        confirmLabel={userRole === 'owner' ? 'Remove Allocation' : 'Send Delete Request'}
        destructive
        onConfirm={async () => {
          if (deleteMilkTarget) {
            setMilkErr('');
            try {
              if (userRole !== 'owner' && onQueueApproval) {
                await onQueueApproval('delete_milk_user', deleteMilkTarget.id, {
                  milkUserId: deleteMilkTarget.id,
                  name: `${deleteMilkTarget.userName} (${deleteMilkTarget.animalId})`,
                });
              } else {
                await onSaveMilkUsers(milkUsers.filter((x) => x.id !== deleteMilkTarget.id));
              }
            } catch (err) {
              setMilkErr(err instanceof Error ? err.message : 'Failed to update Google Sheets.');
            }
          }
          setDeleteMilkTarget(null);
        }}
        onCancel={() => setDeleteMilkTarget(null)}
      />

      <ConfirmModal
        open={Boolean(pendingDuplicateFarmTx)}
        tone="warn"
        title="Possible Duplicate Farm Entry"
        message={
          pendingDuplicateFarmTx
            ? `This farm entry matches an existing record:\n• ${pendingDuplicateFarmTx.matches.slice(0, 3).join('\n• ')}\n\nSave this duplicate entry anyway?`
            : ''
        }
        confirmLabel="Save Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicateFarmTx(null)}
        onConfirm={async () => {
          if (!pendingDuplicateFarmTx) return;
          const tx = pendingDuplicateFarmTx.tx;
          setPendingDuplicateFarmTx(null);
          await executeAddFarmTx(tx);
        }}
      />

      <ConfirmModal
        open={Boolean(pendingDuplicateMilk)}
        tone="warn"
        title="Possible Duplicate Milk Allocation"
        message={
          pendingDuplicateMilk
            ? `This milk allocation matches an existing recipient:\n• ${pendingDuplicateMilk.matches.slice(0, 3).join('\n• ')}\n\nAdd this duplicate entry anyway?`
            : ''
        }
        confirmLabel="Add Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicateMilk(null)}
        onConfirm={async () => {
          if (!pendingDuplicateMilk) return;
          const entry = pendingDuplicateMilk.entry;
          setPendingDuplicateMilk(null);
          await executeAddMilkUser(entry);
        }}
      />

      <ConfirmModal
        open={Boolean(deleteFarmTxTarget)}
        title={userRole === 'owner' ? 'Remove Farm Transaction?' : 'Request Owner Approval to Delete?'}
        message={
          deleteFarmTxTarget
            ? `Move "${deleteFarmTxTarget.category}" (${formatINR(deleteFarmTxTarget.amount)} on ${fmtDateHuman(deleteFarmTxTarget.date)}) to Deleted Records?`
            : ''
        }
        confirmLabel={userRole === 'owner' ? 'Move to Archive' : 'Send Delete Request'}
        destructive
        onCancel={() => setDeleteFarmTxTarget(null)}
        onConfirm={async () => {
          if (deleteFarmTxTarget && onDeleteTransaction) {
            setFarmErr('');
            try {
              await onDeleteTransaction(deleteFarmTxTarget);
            } catch (err) {
              setFarmErr(err instanceof Error ? err.message : 'Failed to delete farm entry.');
            }
          }
          setDeleteFarmTxTarget(null);
        }}
      />

      {editingFarmTx && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !editSaving) setEditingFarmTx(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-farm-tx-title"
            className="w-full max-w-lg rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 id="edit-farm-tx-title" className="text-base font-semibold text-[#192231] dark:text-[#EEF2F7]">
                Edit Farm Transaction
              </h3>
              <button
                type="button"
                aria-label="Close edit modal"
                disabled={editSaving}
                onClick={() => setEditingFarmTx(null)}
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
                  setFarmErr('Enter a valid amount greater than ₹0.');
                  return;
                }
                const resolvedEditPaidBy =
                  editPaidBy === '__custom__'
                    ? editPaidByCustom.trim() || defaultPaidBy
                    : editPaidBy.trim() || defaultPaidBy;
                const prevMeta = parsePaymentMetaNote(editingFarmTx, settings);
                const nextNotes = rebuildNotesWithPaymentMeta(editingFarmTx.notes, {
                  paidBy: resolvedEditPaidBy,
                  fromWhom: prevMeta.fromWhom && prevMeta.fromWhom !== '—' ? prevMeta.fromWhom : undefined,
                  paymentMethod: editMethod,
                  cleanNotes: editNotes,
                });
                setEditSaving(true);
                setFarmErr('');
                try {
                  await onUpdateTransaction({
                    ...editingFarmTx,
                    date: editDate,
                    amount: parsedAmt,
                    category: editCategory.trim() || editingFarmTx.category,
                    subcategory: editSubcategory.trim(),
                    paymentMethod: editMethod,
                    notes: nextNotes,
                  });
                  setEditingFarmTx(null);
                } catch (err) {
                  setFarmErr(err instanceof Error ? err.message : 'Failed to update farm entry.');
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
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Category</span>
                  <input
                    type="text"
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                  />
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Subcategory / Item</span>
                  <input
                    type="text"
                    value={editSubcategory}
                    onChange={(e) => setEditSubcategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block">
                    <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                      {editingFarmTx.type === 'Income' ? 'Received By' : 'Paid By'}
                    </span>
                    <select
                      value={editPaidBy}
                      onChange={(e) => setEditPaidBy(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                    >
                      {payerOptions.map((p) => (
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
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Payment Method</span>
                  <select
                    value={editMethod}
                    onChange={(e) => setEditMethod(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
                  >
                    {Array.from(
                      new Set([editMethod, ...paymentMethodsFor(editingFarmTx.type, settings)])
                    ).map((pm) => (
                      <option key={pm} value={pm}>
                        {pm}
                      </option>
                    ))}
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
                  onClick={() => setEditingFarmTx(null)}
                  className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] font-semibold text-[#535E70] dark:text-[#A6B3C6]"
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
    </div>
  );
}

// === 2. ANIMAL REGISTER (Clean React state editing — zero DOM hacks / reloads) ===
const ANIMAL_TYPE_PALETTE: Record<'Cow' | 'Goat' | 'Hen' | 'General', { stroke: string; fill: string; label: string }> = {
  Cow: { stroke: '#2F6647', fill: 'bg-[#2F6647]', label: 'Cow' },
  Goat: { stroke: '#B87914', fill: 'bg-[#B87914]', label: 'Goat' },
  Hen: { stroke: '#3B638C', fill: 'bg-[#3B638C]', label: 'Hen' },
  General: { stroke: '#6E7787', fill: 'bg-[#6E7787]', label: 'General Livestock' },
};

export function AnimalRegisterView({
  transactions,
  animalLogs,
  settings,
  userRole,
  embedded = false,
  onUpdateAnimalTransaction,
  onSaveAnimalLogs,
  onEditingChange,
}: {
  transactions: Transaction[];
  animalLogs: AnimalLog[];
  settings?: LedgerSettings;
  userRole: UserRole;
  embedded?: boolean;
  onUpdateAnimalTransaction: (txId: string, updates: Partial<Transaction>) => Promise<void> | void;
  onSaveAnimalLogs: (next: AnimalLog[]) => Promise<void> | void;
  onEditingChange?: (editing: boolean) => void;
}) {
  const [selectedType, setSelectedType] = useState<string>('All');
  const [ledgerKindFilter, setLedgerKindFilter] = useState<'All' | 'Acquisition' | 'Expense'>('All');
  const [expandedAnimalKey, setExpandedAnimalKey] = useState<string | null>(null);
  const [editAnimalTxFilter, setEditAnimalTxFilter] = useState<'All' | 'Acquisition' | 'Expense'>('All');
  const [editDraft, setEditDraft] = useState<AnimalEntry | null>(null);
  const [editOriginalId, setEditOriginalId] = useState<string>('');
  const [pendingSave, setPendingSave] = useState<AnimalEntry | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [animalErr, setAnimalErr] = useState('');

  useEffect(() => {
    onEditingChange?.(Boolean(editDraft));
  }, [editDraft, onEditingChange]);

  const [logAnimalId, setLogAnimalId] = useState('');
  const [logAnimalType, setLogAnimalType] = useState<'Cow' | 'Goat' | 'Hen'>('Cow');
  const [logStage, setLogStage] = useState(FARM_STAGES.Cow[0]);
  const [logNotes, setLogNotes] = useState('');
  const [pendingDuplicateLog, setPendingDuplicateLog] = useState<{
    entry: AnimalLog;
    matches: string[];
  } | null>(null);

  const [searchAnimal, setSearchAnimal] = useState('');

  const costSummary = useMemo(
    () => summarizeAnimalCosts(transactions, settings),
    [transactions, settings]
  );
  const animals = costSummary.animals;
  const activeAnimals = useMemo(() => animals.filter((a) => a.status === 'Active'), [animals]);

  const txById = useMemo(() => {
    const map = new Map<string, Transaction>();
    for (const t of transactions) map.set(t.id, t);
    return map;
  }, [transactions]);

  const openAnimalEdit = (animal: AnimalEntry) => {
    const srcTx = txById.get(animal.sourceTransactionId);
    const meta = srcTx ? parsePaymentMetaNote(srcTx, settings) : null;
    const cleanUserNotes = meta
      ? stripAnimalOverridesTag(meta.cleanNotes || '').replace(/\[Farm Entry:\s*.*?\]/i, '').trim()
      : animal.notes;
    setAnimalErr('');
    setEditOriginalId(animal.animalId);
    setEditDraft({
      ...animal,
      notes: cleanUserNotes,
    });
  };

  const typeTabs = useMemo(() => {
    const base: Array<'All' | 'Cow' | 'Goat' | 'Hen' | 'General'> = ['All', 'Cow', 'Goat', 'Hen'];
    if (costSummary.byType.General.expenseTotal > 0) {
      base.push('General');
    }
    return base;
  }, [costSummary.byType.General.expenseTotal]);

  const handleSelectType = (nextType: string) => {
    setSelectedType(nextType);
    setLedgerKindFilter('All');
    setSearchAnimal('');
    if (nextType === 'Cow' || nextType === 'Goat' || nextType === 'Hen') {
      setLogAnimalType(nextType);
      setLogStage(FARM_STAGES[nextType][0]);
    }
  };

  const selectedTypeKey = (
    selectedType === 'Cow' || selectedType === 'Goat' || selectedType === 'Hen' || selectedType === 'General'
      ? selectedType
      : null
  ) as 'Cow' | 'Goat' | 'Hen' | 'General' | null;

  const selectedTypeSummary = selectedTypeKey ? costSummary.byType[selectedTypeKey] : null;

  const filteredAnimals = useMemo(() => {
    if (!selectedTypeKey || selectedTypeKey === 'General') return [];
    return animals.filter((a) => {
      if (a.animalType !== selectedTypeKey) return false;
      if (searchAnimal.trim()) {
        const q = searchAnimal.trim().toLowerCase();
        const hay = `${a.animalId} ${a.batchName} ${a.breed} ${a.animalType} ${a.status} ${a.purpose}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [animals, selectedTypeKey, searchAnimal]);

  const filteredAnimalsTotals = useMemo(() => {
    return filteredAnimals.reduce(
      (acc, a) => {
        const key = `${a.sourceTransactionId}::${a.sourceAnimalKey || a.animalId}`;
        const row = costSummary.perAnimal[key];
        const acq = row ? row.acquisitionCost : Number(a.amount) || 0;
        const exp = row ? row.directExpenseTotal : 0;
        acc.acquisition += acq;
        acc.expenses += exp;
        acc.total += acq + exp;
        return acc;
      },
      { acquisition: 0, expenses: 0, total: 0 }
    );
  }, [filteredAnimals, costSummary.perAnimal]);

  const filteredLedgerItems = useMemo(() => {
    if (!selectedTypeSummary) return [];
    const q = searchAnimal.trim().toLowerCase();
    return selectedTypeSummary.ledgerItems.filter((item) => {
      if (ledgerKindFilter !== 'All' && item.kind !== ledgerKindFilter) return false;
      if (q) {
        const hay = `${item.title} ${item.subtitle} ${item.paidBy} ${item.paymentMethod} ${item.linkedAnimalIds.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [selectedTypeSummary, ledgerKindFilter, searchAnimal]);

  const filteredStageLogs = useMemo(() => {
    if (!selectedTypeKey || selectedTypeKey === 'General') return animalLogs;
    return animalLogs.filter((l) => l.animalType === selectedTypeKey);
  }, [animalLogs, selectedTypeKey]);

  const editIdDupMatches = useMemo(() => {
    if (!editDraft?.animalId.trim()) return [];
    return findDuplicateAnimalId(
      editDraft.animalId,
      animals,
      editDraft.sourceTransactionId,
      editDraft.sourceAnimalKey
    ).map((m) => m.summary);
  }, [editDraft, animals]);

  const stageLogDupMatches = useMemo(
    () =>
      findDuplicateAnimalLog(
        { animalId: logAnimalId, stage: logStage, logDate: todayISO() },
        animalLogs
      ).map((m) => m.summary),
    [logAnimalId, logStage, animalLogs]
  );

  const executeAddAnimalLog = async (entry: AnimalLog) => {
    setAnimalErr('');
    try {
      await onSaveAnimalLogs([entry, ...animalLogs]);
      setLogAnimalId('');
      setLogNotes('');
    } catch (err) {
      setAnimalErr(err instanceof Error ? err.message : 'Failed to save animal stage log to Google Sheets.');
    }
  };

  const applyAnimalEdit = async (draft: AnimalEntry) => {
    setAnimalErr('');
    setIsSavingEdit(true);
    const isBulkGroup = (draft.groupSize || 1) > 1;

    try {
      if (isBulkGroup) {
        const overrides = parseAnimalOverrides(draft.sourceNotes);
        const key = draft.sourceAnimalKey || draft.animalId;
        overrides[key] = {
          animalId: draft.animalId.trim() || key,
          animalType: draft.animalType,
          batchName: draft.batchName.trim() || 'Main Herd',
          breed: draft.breed.trim() || 'Local',
          gender: draft.gender || 'Female',
          purpose: draft.purpose || 'Breeding',
          status: draft.status,
          amount: Number(draft.amount) || 0,
        };
        const cleanedNotes = stripAnimalOverridesTag(draft.sourceNotes);
        const nextNotes = `${cleanedNotes} [AnimalOverrides: ${JSON.stringify(overrides)}]`.trim();

        await onUpdateAnimalTransaction(draft.sourceTransactionId, {
          notes: nextNotes,
          updatedAt: new Date().toISOString(),
        });
      } else {
        const srcTx = txById.get(draft.sourceTransactionId);
        const meta = srcTx ? parsePaymentMetaNote(srcTx, settings) : null;
        const metadata = [draft.animalType, draft.batchName ? `Batch: ${draft.batchName}` : '', `Animal ID: ${draft.animalId}`]
          .filter(Boolean)
          .join(' | ');
        const cleanedNotes = stripAnimalOverridesTag(draft.sourceNotes);
        const noteWithFarmTag = /\[Farm Entry:/i.test(cleanedNotes)
          ? cleanedNotes.replace(/\[Farm Entry:\s*.*?\]/i, `[Farm Entry: ${metadata}]`)
          : `[Farm Entry: ${metadata}] ${cleanedNotes}`;
        const nextNotes = rebuildNotesWithPaymentMeta(noteWithFarmTag, {
          paidBy: meta?.paidBy,
          paymentMethod: meta?.via || srcTx?.paymentMethod,
          cleanNotes: draft.notes.trim(),
        });
        const nextSubcategory = [
          'Animal Register',
          `Breed: ${draft.breed || 'Local'}`,
          `Gender: ${draft.gender || 'Female'}`,
          `Purpose: ${draft.purpose || 'Milk'}`,
          `Status: ${draft.status}`,
        ].join(' | ');

        await onUpdateAnimalTransaction(draft.sourceTransactionId, {
          category: `Livestock - ${draft.animalType}`,
          date: draft.date || srcTx?.date,
          amount: Number(draft.amount) || 0,
          notes: nextNotes,
          subcategory: nextSubcategory,
          updatedAt: new Date().toISOString(),
        });
      }
      setEditDraft(null);
      setPendingSave(null);
    } catch (err) {
      setAnimalErr(err instanceof Error ? err.message : 'Failed to update animal record in Google Sheets.');
      setPendingSave(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Chart calculations for All view
  const availableTypes = costSummary.orderedTypes;
  const maxTypeCombined = useMemo(
    () => Math.max(...availableTypes.map((tp) => costSummary.byType[tp].combinedTotal), 1),
    [availableTypes, costSummary.byType]
  );

  const donutSegments = useMemo(() => {
    const total = costSummary.totalCombined;
    if (total <= 0) return [];
    const radius = 54;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    return availableTypes
      .map((tp) => {
        const val = costSummary.byType[tp].combinedTotal;
        const fraction = val / total;
        const length = fraction * circumference;
        const seg = {
          type: tp,
          value: val,
          pct: Math.round(fraction * 1000) / 10,
          dashArray: `${length} ${Math.max(circumference - length, 0)}`,
          dashOffset: -offset,
          color: ANIMAL_TYPE_PALETTE[tp].stroke,
        };
        offset += length;
        return seg;
      })
      .filter((s) => s.value > 0);
  }, [availableTypes, costSummary.byType, costSummary.totalCombined]);

  const tabButtonLabel = (t: 'All' | 'Cow' | 'Goat' | 'Hen' | 'General') => {
    if (t === 'All') return 'All Types';
    if (t === 'General') return `General (${costSummary.byType.General.expenseCount})`;
    const count = costSummary.byType[t].totalAnimals;
    const expCount = costSummary.byType[t].expenseCount;
    if (count > 0) return `${t} (${count})`;
    if (expCount > 0) return `${t} (${expCount} exp)`;
    return `${t} (0)`;
  };

  const renderTypeSelector = () => (
    <div className="flex flex-wrap items-center gap-2">
      {selectedType !== 'All' && (
        <input
          type="search"
          value={searchAnimal}
          onChange={(e) => setSearchAnimal(e.target.value)}
          placeholder={`Filter ${selectedType} ID, batch, breed...`}
          className="px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs w-52"
        />
      )}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg">
        {typeTabs.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => handleSelectType(t)}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              selectedType === t
                ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
            }`}
          >
            {tabButtonLabel(t)}
          </button>
        ))}
      </div>
    </div>
  );

  if (editDraft) {
    const editKey = `${editDraft.sourceTransactionId}::${editDraft.sourceAnimalKey || editDraft.animalId}`;
    const editBreakdown = costSummary.perAnimal[editKey];
    const linkedExpenseTxs = (editBreakdown?.directExpenseTxIds || [])
      .map((id) => txById.get(id))
      .filter((tx): tx is Transaction => Boolean(tx))
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const srcTx = txById.get(editDraft.sourceTransactionId);
    const srcMeta = srcTx ? parsePaymentMetaNote(srcTx, settings) : null;
    const isBulkGroup = (editDraft.groupSize || 1) > 1;
    const directExpTotal = editBreakdown ? editBreakdown.directExpenseTotal : 0;
    const combinedAnimalCost = (Number(editDraft.amount) || 0) + directExpTotal;
    const matchingStageLogs = animalLogs.filter((l) => {
      const idNorm = l.animalId.trim().toLowerCase();
      return (
        idNorm === editDraft.animalId.trim().toLowerCase() ||
        (editOriginalId && idNorm === editOriginalId.trim().toLowerCase())
      );
    });
    const purposeOptions = ['Milk', 'Breeding', 'Meat', 'Eggs', 'Dairy', 'Work'];

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
              Animal Register · {selectedType === 'All' ? editDraft.animalType : selectedType}
            </p>
            <h2 className="font-display text-2xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-0.5">
              Edit {editDraft.animalId}
            </h2>
          </div>
          <button
            type="button"
            disabled={isSavingEdit}
            onClick={() => {
              setEditDraft(null);
              setPendingSave(null);
              setAnimalErr('');
            }}
            className="px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            ← Back to {selectedType === 'All' ? 'All Types' : selectedType}
          </button>
        </div>

        {animalErr && (
          <div className="px-4 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373]">
            {animalErr}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <MetricTile
            label="Acquisition Cost"
            value={formatINR(Number(editDraft.amount) || 0)}
            meta={fmtDateHuman(editDraft.date)}
          />
          <MetricTile
            label="Linked Expenses"
            value={formatINR(directExpTotal)}
            tone="negative"
            meta={`${linkedExpenseTxs.length} linked entry(s)`}
          />
          <MetricTile
            label="Total Animal Outlay"
            value={formatINR(combinedAnimalCost)}
            meta="Acquisition + Expenses"
          />
          <MetricTile
            label="Record Details"
            value={isBulkGroup ? `Lot of ${editDraft.groupSize}` : 'Single Record'}
            meta={srcMeta ? `${srcMeta.paidBy} · ${srcMeta.via}` : editDraft.animalType}
          />
        </div>

        <Panel className="space-y-5">
          <SectionHeading
            title={`Animal Details — ${editDraft.animalId}`}
            subtitle="Edit fields below and click Save Changes to save and return to the previous page"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Animal ID</span>
              <input
                value={editDraft.animalId}
                onChange={(e) => setEditDraft({ ...editDraft, animalId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Animal Type</span>
              <select
                value={editDraft.animalType}
                onChange={(e) =>
                  setEditDraft({ ...editDraft, animalType: e.target.value as 'Cow' | 'Goat' | 'Hen' })
                }
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm"
              >
                <option value="Cow">Cow</option>
                <option value="Goat">Goat</option>
                <option value="Hen">Hen</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Batch / Shed</span>
              <input
                value={editDraft.batchName}
                onChange={(e) => setEditDraft({ ...editDraft, batchName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Breed</span>
              <input
                value={editDraft.breed}
                onChange={(e) => setEditDraft({ ...editDraft, breed: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Gender</span>
              <select
                value={editDraft.gender}
                onChange={(e) => setEditDraft({ ...editDraft, gender: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm"
              >
                <option value="Female">Female</option>
                <option value="Male">Male</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Purpose</span>
              <select
                value={editDraft.purpose}
                onChange={(e) => setEditDraft({ ...editDraft, purpose: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm"
              >
                {purposeOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
                {!purposeOptions.includes(editDraft.purpose) && editDraft.purpose && (
                  <option value={editDraft.purpose}>{editDraft.purpose}</option>
                )}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Status</span>
              <select
                value={editDraft.status}
                onChange={(e) => setEditDraft({ ...editDraft, status: e.target.value as AnimalEntry['status'] })}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm"
              >
                <option value="Active">Active</option>
                <option value="Sold">Sold</option>
                <option value="Deceased">Deceased</option>
                <option value="Transferred">Transferred</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Acquisition Cost (INR)</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={editDraft.amount}
                onChange={(e) => setEditDraft({ ...editDraft, amount: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] font-mono-num text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Purchase Date {isBulkGroup ? '(Shared by lot)' : ''}
              </span>
              <input
                type="date"
                disabled={isBulkGroup}
                value={editDraft.date}
                onChange={(e) => setEditDraft({ ...editDraft, date: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] font-mono-num text-sm disabled:opacity-60"
              />
            </label>
          </div>

          <label className="block">
            <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
              Notes {isBulkGroup ? '(Shared lot purchase notes)' : ''}
            </span>
            <input
              type="text"
              disabled={isBulkGroup}
              value={editDraft.notes}
              onChange={(e) => setEditDraft({ ...editDraft, notes: e.target.value })}
              placeholder="Purchase notes, seller details, markings..."
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm disabled:opacity-60"
            />
          </label>

          <DuplicateWarningBanner
            matches={editIdDupMatches}
            title="Duplicate Animal ID Detected"
            subtitle="Another registered livestock entry already uses this Animal ID:"
          />

          <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
            <button
              type="button"
              disabled={isSavingEdit}
              onClick={() => {
                setEditDraft(null);
                setPendingSave(null);
                setAnimalErr('');
              }}
              className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSavingEdit}
              onClick={() => setPendingSave(editDraft)}
              className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-50"
            >
              {isSavingEdit ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </Panel>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Panel className="space-y-3">
            {(() => {
              const animalAcquisitionTxItem = {
                id: `acq-${editDraft.sourceTransactionId}-${editDraft.sourceAnimalKey || editDraft.animalId}`,
                kind: 'Acquisition' as const,
                date: editDraft.date || srcTx?.date || todayISO(),
                category: srcTx?.category || `Livestock - ${editDraft.animalType}`,
                item: `${editDraft.animalId} · ${editDraft.animalType} Acquisition`,
                subtitle: [
                  `${editDraft.batchName} · ${editDraft.breed} · ${editDraft.gender} · ${editDraft.purpose}`,
                  isBulkGroup ? `Lot of ${editDraft.groupSize} (${formatINR(srcTx?.amount || 0)} total lot cost)` : '',
                  editDraft.notes,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Livestock purchase / registration',
                paidBy: srcMeta?.paidBy || (srcTx ? getTransactionPayer(srcTx, settings) : '—'),
                paymentMethod: srcMeta?.via || srcTx?.paymentMethod || 'Cash',
                amount: Number(editDraft.amount) || 0,
                tx: srcTx,
              };

              const animalExpenseTxItems = linkedExpenseTxs.map((tx) => {
                const txMeta = parsePaymentMetaNote(tx, settings);
                return {
                  id: `exp-${tx.id}`,
                  kind: 'Expense' as const,
                  date: tx.date,
                  category: tx.category,
                  item: tx.subcategory || tx.category,
                  subtitle: txMeta.cleanNotes || '',
                  paidBy: txMeta.paidBy || getTransactionPayer(tx, settings),
                  paymentMethod: txMeta.via || tx.paymentMethod || 'Cash',
                  amount: tx.amount,
                  tx,
                };
              });

              const allAnimalTransactions = [animalAcquisitionTxItem, ...animalExpenseTxItems];
              const filteredAnimalTransactions =
                editAnimalTxFilter === 'Acquisition'
                  ? [animalAcquisitionTxItem]
                  : editAnimalTxFilter === 'Expense'
                    ? animalExpenseTxItems
                    : allAnimalTransactions;

              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SectionHeading
                      title={`Transactions for ${editDraft.animalId} (${allAnimalTransactions.length})`}
                      subtitle={`Acquisition ${formatINR(Number(editDraft.amount) || 0)} + Expenses ${formatINR(directExpTotal)} = Total ${formatINR(combinedAnimalCost)}`}
                    />
                    <div className="flex items-center gap-1 p-0.5 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg">
                      {(['All', 'Acquisition', 'Expense'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setEditAnimalTxFilter(mode)}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                            editAnimalTxFilter === mode
                              ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                              : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                          }`}
                        >
                          {mode === 'All'
                            ? `All (${allAnimalTransactions.length})`
                            : mode === 'Acquisition'
                              ? 'Acquisition (1)'
                              : `Expenses (${animalExpenseTxItems.length})`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                          <th className="py-2 pr-3">Date</th>
                          <th className="py-2 pr-3">Type</th>
                          <th className="py-2 pr-3">Transaction / Item</th>
                          <th className="py-2 pr-3">Paid By &amp; Method</th>
                          <th className="py-2 text-right">Amount (INR)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                        {filteredAnimalTransactions.map((txItem) => (
                          <tr key={txItem.id}>
                            <td className="py-2 pr-3 font-mono-num text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                              {fmtDateHuman(txItem.date)}
                            </td>
                            <td className="py-2 pr-3 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                  txItem.kind === 'Acquisition'
                                    ? 'bg-[#2F6647]/15 text-[#2F6647] dark:text-[#57B67D]'
                                    : 'bg-[#B87914]/15 text-[#B87914] dark:text-[#E2A83E]'
                                }`}
                              >
                                {txItem.kind}
                              </span>
                            </td>
                            <td className="py-2 pr-3">
                              <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{txItem.item}</div>
                              {txItem.subtitle && (
                                <div className="text-[#535E70] dark:text-[#A6B3C6] text-[11px]">{txItem.subtitle}</div>
                              )}
                            </td>
                            <td className="py-2 pr-3 text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                              {txItem.paidBy} · {txItem.paymentMethod}
                            </td>
                            <td className="py-2 text-right font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                              {formatINR(txItem.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          <td colSpan={4} className="py-2 pr-3">
                            Total ({filteredAnimalTransactions.length} records · Acquisition + Expenses)
                          </td>
                          <td className="py-2 text-right font-mono-num">
                            {formatINR(filteredAnimalTransactions.reduce((s, it) => s + it.amount, 0))}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </>
              );
            })()}
          </Panel>

          <Panel className="space-y-3">
            <SectionHeading
              title={`Stage Logs for ${editDraft.animalId} (${matchingStageLogs.length})`}
              subtitle="Recorded health, lactation & breeding milestones"
            />
            {matchingStageLogs.length === 0 ? (
              <EmptyState
                title={`No stage logs for ${editDraft.animalId}`}
                description="Stage updates added for this Animal ID will appear here."
              />
            ) : (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] max-h-64 overflow-y-auto">
                {matchingStageLogs.map((l) => (
                  <div key={l.id} className="py-2.5 text-xs">
                    <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      {l.stage}
                    </div>
                    <div className="text-[#535E70] dark:text-[#A6B3C6]">
                      {fmtDateHuman(l.logDate)} {l.notes ? `· ${l.notes}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>

        <ConfirmModal
          open={Boolean(pendingSave)}
          tone={editIdDupMatches.length > 0 ? 'warn' : 'default'}
          title={editIdDupMatches.length > 0 ? 'Duplicate Animal ID · Confirm Update' : 'Confirm Animal Record Update'}
          message={
            pendingSave
              ? editIdDupMatches.length > 0
                ? `Warning: Animal ID "${pendingSave.animalId}" already exists (${editIdDupMatches[0]}).\n\nSave changes for ${pendingSave.animalId} (${pendingSave.animalType}, ${formatINR(pendingSave.amount)}) anyway?`
                : `Save changes for ${pendingSave.animalId} (${pendingSave.animalType}, ${formatINR(pendingSave.amount)})?`
              : ''
          }
          confirmLabel={isSavingEdit ? 'Saving...' : 'Save Update'}
          onConfirm={() => pendingSave && applyAnimalEdit(pendingSave)}
          onCancel={() => {
            if (!isSavingEdit) setPendingSave(null);
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!embedded ? (
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Herd Inventory, Acquisition &amp; Expenses</p>
            <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Animal Register</h1>
          </div>
          {renderTypeSelector()}
        </header>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
          <div>
            <h2 className="font-display text-xl font-semibold text-[#192231] dark:text-[#EEF2F7]">Animal Register</h2>
            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">Herd Inventory, Acquisition &amp; Expenses</p>
          </div>
          {renderTypeSelector()}
        </div>
      )}

      {selectedType === 'All' ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <MetricTile
              label="Total Registered Animals"
              value={String(animals.length)}
              meta={`${activeAnimals.length} active · ${availableTypes.filter((t) => t !== 'General').length} types with data`}
            />
            <MetricTile
              label="Total Acquisition Cost"
              value={formatINR(costSummary.totalAcquisition)}
              meta="All livestock purchases"
            />
            <MetricTile
              label="Related Animal Expenses"
              value={formatINR(costSummary.totalExpense)}
              tone="negative"
              meta="Feed, vet & animal care"
            />
            <MetricTile
              label="Total Livestock Outlay"
              value={formatINR(costSummary.totalCombined)}
              meta="Acquisition + Expenses"
            />
          </div>

          {availableTypes.length === 0 ? (
            <Panel>
              <EmptyState
                title="No animal data recorded yet"
                description="Purchase or register a Cow, Goat, or Hen or log an Animal Expense from Farm Entry to see species charts and per-animal cost breakdowns."
              />
            </Panel>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Bar Comparison Chart: Acquisition vs Related Expenses across all available animal types */}
              <Panel className="lg:col-span-2 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <SectionHeading
                    title="All Animal Types — Acquisition & Expenses Chart"
                    subtitle="Click any animal type bar to inspect individual animals, acquisitions, and expenses"
                  />
                  <div className="flex items-center gap-4 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#2F6647]" aria-hidden="true" />
                      Acquisition
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#B87914]" aria-hidden="true" />
                      Expenses
                    </span>
                  </div>
                </div>

                <div className="space-y-3">
                  {availableTypes.map((tp) => {
                    const row = costSummary.byType[tp];
                    const acqWidth = Math.round((row.acquisitionTotal / maxTypeCombined) * 100);
                    const expWidth = Math.round((row.expenseTotal / maxTypeCombined) * 100);
                    const sharePct =
                      costSummary.totalCombined > 0
                        ? Math.round((row.combinedTotal / costSummary.totalCombined) * 100)
                        : 0;
                    return (
                      <button
                        key={tp}
                        type="button"
                        onClick={() => handleSelectType(tp)}
                        className="w-full text-left p-3.5 rounded-xl border border-[#EFE9DC] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]/60 hover:border-[#2F6647] dark:hover:border-[#57B67D] transition-colors group"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                          <div className="flex items-baseline gap-2">
                            <span className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7] group-hover:text-[#2F6647] dark:group-hover:text-[#57B67D]">
                              {ANIMAL_TYPE_PALETTE[tp].label}
                            </span>
                            <span className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                              {tp === 'General'
                                ? `${row.expenseCount} unlinked expenses`
                                : `${row.activeAnimals} active / ${row.totalAnimals} total`}
                            </span>
                          </div>
                          <div className="text-xs font-mono-num text-[#192231] dark:text-[#EEF2F7] font-semibold">
                            {formatINR(row.combinedTotal)}{' '}
                            <span className="text-[#535E70] dark:text-[#A6B3C6] font-normal">({sharePct}%)</span>
                          </div>
                        </div>

                        <div className="w-full h-3.5 rounded-full bg-[#EFE9DC] dark:bg-[#131C2B] overflow-hidden flex">
                          {acqWidth > 0 && (
                            <div
                              className="h-full bg-[#2F6647] transition-all duration-500"
                              style={{ width: `${acqWidth}%` }}
                              title={`Acquisition: ${formatINR(row.acquisitionTotal)}`}
                            />
                          )}
                          {expWidth > 0 && (
                            <div
                              className="h-full bg-[#B87914] transition-all duration-500"
                              style={{ width: `${expWidth}%` }}
                              title={`Related Expenses: ${formatINR(row.expenseTotal)}`}
                            />
                          )}
                        </div>

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                          <span>
                            Acquisition:{' '}
                            <strong className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">
                              {formatINR(row.acquisitionTotal)}
                            </strong>
                            {' · '}Expenses:{' '}
                            <strong className="font-mono-num text-[#B83B3B] dark:text-[#EA7373]">
                              {formatINR(row.expenseTotal)}
                            </strong>
                          </span>
                          <span className="font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap shrink-0">
                            Open {ANIMAL_TYPE_PALETTE[tp].label} →
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </Panel>

              {/* Donut Chart & Herd Status Distribution */}
              <Panel className="space-y-4">
                <SectionHeading
                  title="Outlay & Herd Share"
                  subtitle="Available data across registered species"
                />

                {donutSegments.length > 0 ? (
                  <div className="flex flex-col items-center">
                    <div className="relative w-36 h-36">
                      <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90" role="img" aria-label="Animal type cost share chart">
                        <circle
                          cx="70"
                          cy="70"
                          r="54"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="16"
                          className="text-[#EFE9DC] dark:text-[#1A2538]"
                        />
                        {donutSegments.map((seg) => (
                          <circle
                            key={seg.type}
                            cx="70"
                            cy="70"
                            r="54"
                            fill="none"
                            stroke={seg.color}
                            strokeWidth="16"
                            strokeDasharray={seg.dashArray}
                            strokeDashoffset={seg.dashOffset}
                            className="cursor-pointer transition-opacity hover:opacity-80"
                            onClick={() => handleSelectType(seg.type)}
                          />
                        ))}
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                        <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">Combined</span>
                        <span className="font-mono-num text-sm font-bold text-[#192231] dark:text-[#EEF2F7]">
                          {formatINRShort(costSummary.totalCombined)}
                        </span>
                      </div>
                    </div>

                    <div className="w-full mt-4 divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                      {donutSegments.map((seg) => (
                        <button
                          key={seg.type}
                          type="button"
                          onClick={() => handleSelectType(seg.type)}
                          className="w-full py-2 flex items-center justify-between gap-2 text-left hover:text-[#2F6647] dark:hover:text-[#57B67D]"
                        >
                          <span className="inline-flex items-center gap-2 font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0"
                              style={{ backgroundColor: seg.color }}
                              aria-hidden="true"
                            />
                            {ANIMAL_TYPE_PALETTE[seg.type].label}
                          </span>
                          <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                            {formatINR(seg.value)} · {seg.pct}%
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                    No acquisition or expense values recorded yet.
                  </p>
                )}

                <div className="pt-3 border-t border-[#EFE9DC] dark:border-[#27354A] grid grid-cols-2 gap-2 text-xs">
                  <div className="text-[#535E70] dark:text-[#A6B3C6]">
                    Active: <strong className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">{activeAnimals.length}</strong>
                  </div>
                  <div className="text-[#535E70] dark:text-[#A6B3C6]">
                    Sold: <strong className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">{animals.filter((a) => a.status === 'Sold').length}</strong>
                  </div>
                  <div className="text-[#535E70] dark:text-[#A6B3C6]">
                    Deceased: <strong className="font-mono-num text-[#B83B3B] dark:text-[#EA7373]">{animals.filter((a) => a.status === 'Deceased').length}</strong>
                  </div>
                  <div className="text-[#535E70] dark:text-[#A6B3C6]">
                    Transferred: <strong className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">{animals.filter((a) => a.status === 'Transferred').length}</strong>
                  </div>
                </div>
              </Panel>
            </div>
          )}
        </>
      ) : (
        selectedTypeSummary && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {selectedTypeKey === 'General' ? (
                <MetricTile
                  label="Unlinked Entries"
                  value={String(selectedTypeSummary.expenseCount)}
                  meta="General livestock expenses"
                />
              ) : (
                <MetricTile
                  label={`Registered ${selectedTypeKey}s`}
                  value={String(selectedTypeSummary.totalAnimals)}
                  meta={`${selectedTypeSummary.activeAnimals} active · ${
                    selectedTypeSummary.soldAnimals +
                    selectedTypeSummary.deceasedAnimals +
                    selectedTypeSummary.transferredAnimals
                  } inactive`}
                />
              )}
              <MetricTile
                label={`${selectedTypeKey} Acquisition`}
                value={formatINR(selectedTypeSummary.acquisitionTotal)}
                meta={`${selectedTypeSummary.acquisitionCount} purchase record(s)`}
              />
              <MetricTile
                label={`${selectedTypeKey} Expenses`}
                value={formatINR(selectedTypeSummary.expenseTotal)}
                tone="negative"
                meta={
                  selectedTypeSummary.directExpenseTotal > 0 && selectedTypeSummary.generalExpenseTotal > 0
                    ? `Direct ${formatINR(selectedTypeSummary.directExpenseTotal)} + Herd ${formatINR(selectedTypeSummary.generalExpenseTotal)}`
                    : `${selectedTypeSummary.expenseCount} expense entry(s)`
                }
              />
              <MetricTile
                label={`Total ${selectedTypeKey} Cost`}
                value={formatINR(selectedTypeSummary.combinedTotal)}
                meta="Acquisition + Expenses"
              />
            </div>

            {animalErr && (
              <div className="px-4 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373]">
                {animalErr}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {selectedTypeKey !== 'General' && (
                <Panel className="lg:col-span-2">
                  <SectionHeading
                    title={`Registered ${selectedTypeKey}s (${filteredAnimals.length})`}
                    subtitle="Individual acquisition cost plus expenses linked to each animal ID"
                  />
                  {filteredAnimals.length === 0 ? (
                    <EmptyState
                      title={`No ${selectedTypeKey} records found`}
                      description={`Register a ${selectedTypeKey} from Farm Entry or clear the search filter.`}
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                            <th className="py-2 pr-2 w-8" />
                            <th className="py-2 pr-3">ID &amp; Type</th>
                            <th className="py-2 pr-3">Batch / Breed</th>
                            <th className="py-2 pr-3">Status</th>
                            <th className="py-2 pr-3 text-right">Acquisition</th>
                            <th className="py-2 pr-3 text-right">Expenses</th>
                            <th className="py-2 pr-3 text-right">Total Cost</th>
                            {userRole === 'owner' && <th className="py-2 text-right">Edit</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-sm">
                          {filteredAnimals.map((a) => {
                            const key = `${a.sourceTransactionId}::${a.sourceAnimalKey || a.animalId}`;
                            const breakdown = costSummary.perAnimal[key];
                            const acqCost = breakdown ? breakdown.acquisitionCost : Number(a.amount) || 0;
                            const expCost = breakdown ? breakdown.directExpenseTotal : 0;
                            const expCount = breakdown ? breakdown.directExpenseCount : 0;
                            const totCost = acqCost + expCost;
                            const isExpanded = expandedAnimalKey === key;

                            return (
                              <React.Fragment key={key}>
                                <tr className={isExpanded ? 'bg-[#FAF8F3]/60 dark:bg-[#131C2B]/60' : undefined}>
                                  <td className="py-2.5 pr-2 w-8">
                                    <button
                                      type="button"
                                      onClick={() => setExpandedAnimalKey(isExpanded ? null : key)}
                                      aria-expanded={isExpanded}
                                      aria-label={`${isExpanded ? 'Collapse' : 'Expand'} transactions for ${a.animalId}`}
                                      className="p-1 rounded text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7] hover:bg-[#EFE9DC] dark:hover:bg-[#1A2538] transition-colors"
                                    >
                                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                    </button>
                                  </td>
                                  <td className="py-2.5 pr-3">
                                    <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{a.animalId}</div>
                                    <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                                      {a.animalType} · {a.gender} · {a.purpose}
                                    </div>
                                  </td>
                                  <td className="py-2.5 pr-3 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                                    {a.batchName} · {a.breed}
                                    <div className="text-[11px] text-[#535E70]/80 dark:text-[#A6B3C6]/80">
                                      {(a.groupSize || 1) > 1 ? `Lot of ${a.groupSize} · ` : ''}
                                      {fmtDateHuman(a.date)}
                                    </div>
                                  </td>
                                  <td className="py-2.5 pr-3 text-xs font-semibold">
                                    <span
                                      className={
                                        a.status === 'Active'
                                          ? 'text-[#2F6647] dark:text-[#57B67D]'
                                          : 'text-[#B83B3B] dark:text-[#EA7373]'
                                      }
                                    >
                                      {a.status}
                                    </span>
                                  </td>
                                  <td className="py-2.5 pr-3 text-right font-mono-num text-[#192231] dark:text-[#EEF2F7]">
                                    {formatINR(acqCost)}
                                  </td>
                                  <td className="py-2.5 pr-3 text-right font-mono-num">
                                    <div className={expCost > 0 ? 'text-[#B83B3B] dark:text-[#EA7373] font-medium' : 'text-[#535E70] dark:text-[#A6B3C6]'}>
                                      {formatINR(expCost)}
                                    </div>
                                    {expCount > 0 && (
                                      <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                        {expCount} entry
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2.5 pr-3 text-right font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                                    {formatINR(totCost)}
                                  </td>
                                  {userRole === 'owner' && (
                                    <td className="py-2.5 text-right">
                                      <button
                                        type="button"
                                        onClick={() => openAnimalEdit(a)}
                                        aria-label={`Edit ${a.animalId}`}
                                        className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7] hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538]"
                                      >
                                        <Edit3 className="w-4 h-4" />
                                      </button>
                                    </td>
                                  )}
                                </tr>
                                {isExpanded && (
                                  <tr key={`${key}-details`} className="bg-[#FAF8F3] dark:bg-[#111A29]">
                                    <td colSpan={userRole === 'owner' ? 8 : 7} className="p-4 border-b border-[#E4DDD0] dark:border-[#27354A]">
                                      <div className="space-y-3">
                                        {/* Acquisition Transaction Details */}
                                        <div className="rounded-lg border border-[#2F6647]/30 bg-[#2F6647]/5 dark:bg-[#2F6647]/10 p-3">
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                              <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-[#2F6647]/15 text-[#2F6647] dark:text-[#57B67D]">
                                                Acquisition Transaction
                                              </span>
                                              <span className="font-semibold text-xs text-[#192231] dark:text-[#EEF2F7]">
                                                {breakdown?.acquisitionTxId || a.sourceTransactionId}
                                              </span>
                                            </div>
                                            <span className="font-mono-num font-semibold text-sm text-[#2F6647] dark:text-[#57B67D]">
                                              {formatINR(acqCost)}
                                            </span>
                                          </div>
                                          <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                                            <div>
                                              <span className="block text-[10px] uppercase tracking-wide">Purchase Date</span>
                                              <strong className="text-[#192231] dark:text-[#EEF2F7]">
                                                {fmtDateHuman(breakdown?.acquisitionDate || a.date)}
                                              </strong>
                                            </div>
                                            <div>
                                              <span className="block text-[10px] uppercase tracking-wide">Paid By</span>
                                              <strong className="text-[#192231] dark:text-[#EEF2F7]">
                                                {breakdown?.acquisitionPaidBy || '—'}
                                              </strong>
                                            </div>
                                            <div>
                                              <span className="block text-[10px] uppercase tracking-wide">Payment Method</span>
                                              <strong className="text-[#192231] dark:text-[#EEF2F7]">
                                                {breakdown?.acquisitionPaymentMethod || 'Cash'}
                                              </strong>
                                            </div>
                                            <div>
                                              <span className="block text-[10px] uppercase tracking-wide">Lot / Batch</span>
                                              <strong className="text-[#192231] dark:text-[#EEF2F7]">
                                                {(a.groupSize || 1) > 1 ? `Lot of ${a.groupSize}` : a.batchName || 'Single'}
                                              </strong>
                                            </div>
                                          </div>
                                          {breakdown?.acquisitionNotes && (
                                            <div className="mt-2 text-xs text-[#535E70] dark:text-[#A6B3C6] border-t border-[#2F6647]/20 pt-1.5">
                                              Note: {breakdown.acquisitionNotes}
                                            </div>
                                          )}
                                        </div>

                                        {/* Linked Direct Expenses */}
                                        {expCount > 0 ? (
                                          <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-3 space-y-2">
                                            <div className="flex items-center justify-between text-xs">
                                              <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                                                Direct Expenses Linked to {a.animalId} ({expCount})
                                              </span>
                                              <span className="font-mono-num font-semibold text-[#B83B3B] dark:text-[#EA7373]">
                                                {formatINR(expCost)}
                                              </span>
                                            </div>
                                            <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                                              {(breakdown?.directExpenseTxIds || []).map((expId) => {
                                                const expTx = txById.get(expId);
                                                if (!expTx) return null;
                                                const meta = parsePaymentMetaNote(expTx, settings);
                                                return (
                                                  <div key={expId} className="py-2 flex flex-wrap items-center justify-between gap-2">
                                                    <div className="space-y-0.5">
                                                      <div className="flex items-center gap-2">
                                                        <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6] text-[11px]">
                                                          {fmtDateHuman(expTx.date)}
                                                        </span>
                                                        <span className="font-medium text-[#192231] dark:text-[#EEF2F7]">
                                                          {expTx.subcategory || expTx.category}
                                                        </span>
                                                      </div>
                                                      {meta.cleanNotes && (
                                                        <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                                          {meta.cleanNotes}
                                                        </div>
                                                      )}
                                                    </div>
                                                    <div className="flex items-center gap-3">
                                                      <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                                        {meta.paidBy || getTransactionPayer(expTx, settings)} · {meta.via || expTx.paymentMethod || 'Cash'}
                                                      </span>
                                                      <span className="font-mono-num font-semibold text-[#B83B3B] dark:text-[#EA7373]">
                                                        {formatINR(expTx.amount)}
                                                      </span>
                                                    </div>
                                                  </div>
                                                );
                                              })}
                                            </div>
                                          </div>
                                        ) : (
                                          <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] italic px-1">
                                            No direct expenses linked to {a.animalId} yet.
                                          </div>
                                        )}

                                        {/* Footer Outlay & Edit Action */}
                                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#EFE9DC] dark:border-[#27354A]">
                                          <span className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                                            Total Combined Outlay: <strong className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">{formatINR(totCost)}</strong>
                                            {' · '}Acquisition {formatINR(acqCost)} + Expenses {formatINR(expCost)}
                                          </span>
                                          {userRole === 'owner' && (
                                            <button
                                              type="button"
                                              onClick={() => openAnimalEdit(a)}
                                              className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline inline-flex items-center gap-1.5"
                                            >
                                              <Edit3 className="w-3.5 h-3.5" />
                                              Edit Animal &amp; View Full Transaction History →
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="border-t-2 border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            <td colSpan={4} className="py-2.5 pr-3">
                              Subtotal ({filteredAnimals.length} {selectedTypeKey}
                              {filteredAnimals.length === 1 ? '' : 's'})
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono-num">
                              {formatINR(filteredAnimalsTotals.acquisition)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono-num text-[#B83B3B] dark:text-[#EA7373]">
                              {formatINR(filteredAnimalsTotals.expenses)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono-num">
                              {formatINR(filteredAnimalsTotals.total)}
                            </td>
                            {userRole === 'owner' && <td />}
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </Panel>
              )}

              <Panel className={`h-fit ${selectedTypeKey === 'General' ? 'lg:col-span-3' : ''}`}>
                <SectionHeading
                  title={selectedTypeKey === 'General' ? 'Animal Stage Logs' : `${selectedTypeKey} Stage Logs`}
                  subtitle="Track health, breeding & lactation stages"
                />
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!logAnimalId.trim()) return;
                    const entry: AnimalLog = {
                      id: uid(),
                      animalId: logAnimalId.trim(),
                      animalType: logAnimalType,
                      batchName: 'Main',
                      logType: 'Stage Update',
                      stage: logStage,
                      logDate: todayISO(),
                      notes: logNotes.trim(),
                      status: 'active',
                      version: 1,
                    };
                    if (stageLogDupMatches.length > 0) {
                      setPendingDuplicateLog({ entry, matches: stageLogDupMatches });
                      return;
                    }
                    await executeAddAnimalLog(entry);
                  }}
                  className="space-y-2.5 mb-4"
                >
                  <input
                    required
                    list="registered-animal-ids"
                    value={logAnimalId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLogAnimalId(val);
                      const match = animals.find((a) => a.animalId.toLowerCase() === val.trim().toLowerCase());
                      if (match && match.animalType !== logAnimalType) {
                        setLogAnimalType(match.animalType);
                        setLogStage(FARM_STAGES[match.animalType][0]);
                      }
                    }}
                    placeholder="Animal ID (e.g. GOAT-001)"
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs"
                  />
                  <datalist id="registered-animal-ids">
                    {(selectedTypeKey && selectedTypeKey !== 'General'
                      ? animals.filter((a) => a.animalType === selectedTypeKey)
                      : animals
                    ).map((a) => (
                      <option key={`${a.sourceTransactionId}::${a.sourceAnimalKey || a.animalId}`} value={a.animalId}>
                        {a.animalType} · {a.batchName}
                      </option>
                    ))}
                  </datalist>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={logAnimalType}
                      onChange={(e) => {
                        const t = e.target.value as 'Cow' | 'Goat' | 'Hen';
                        setLogAnimalType(t);
                        setLogStage(FARM_STAGES[t][0]);
                      }}
                      className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs"
                    >
                      <option value="Cow">Cow</option>
                      <option value="Goat">Goat</option>
                      <option value="Hen">Hen</option>
                    </select>
                    <select
                      value={logStage}
                      onChange={(e) => setLogStage(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs"
                    >
                      {(FARM_STAGES[logAnimalType] || []).map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                  <input
                    value={logNotes}
                    onChange={(e) => setLogNotes(e.target.value)}
                    placeholder="Log notes"
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs"
                  />
                  <DuplicateWarningBanner
                    matches={stageLogDupMatches}
                    title="Possible Duplicate Stage Log"
                    subtitle="This animal already has a stage log for today:"
                  />
                  <button
                    type="submit"
                    className="w-full py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#273347] dark:hover:bg-[#255239]"
                  >
                    Add Stage Log
                  </button>
                </form>

                <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] max-h-64 overflow-y-auto">
                  {filteredStageLogs.length === 0 ? (
                    <p className="py-3 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                      No stage logs recorded for {selectedTypeKey}.
                    </p>
                  ) : (
                    filteredStageLogs.map((l) => (
                      <div key={l.id} className="py-2 text-xs">
                        <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          {l.animalId} · {l.stage}
                        </div>
                        <div className="text-[#535E70] dark:text-[#A6B3C6]">
                          {fmtDateHuman(l.logDate)} {l.notes ? `· ${l.notes}` : ''}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </Panel>
            </div>

            {/* Acquisition & Related Expenses counted below each animal type */}
            <Panel className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <SectionHeading
                  title={`${selectedTypeKey} Acquisition & Related Expenses (${filteredLedgerItems.length})`}
                  subtitle={`Acquisition ${formatINR(selectedTypeSummary.acquisitionTotal)} + Expenses ${formatINR(
                    selectedTypeSummary.expenseTotal
                  )} = Total ${formatINR(selectedTypeSummary.combinedTotal)}`}
                />
                <div className="flex items-center gap-1 p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg">
                  {(['All', 'Acquisition', 'Expense'] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => setLedgerKindFilter(kind)}
                      className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        ledgerKindFilter === kind
                          ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                          : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                      }`}
                    >
                      {kind}
                    </button>
                  ))}
                </div>
              </div>

              {filteredLedgerItems.length === 0 ? (
                <EmptyState
                  title={`No ${ledgerKindFilter === 'All' ? 'acquisition or expense' : ledgerKindFilter.toLowerCase()} entries for ${selectedTypeKey}`}
                  description={`Purchases and animal care expenses linked to ${selectedTypeKey} will appear here automatically.`}
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Entry Type</th>
                        <th className="py-2 pr-3">Animal / Expense Item</th>
                        <th className="py-2 pr-3">Paid By &amp; Method</th>
                        <th className="py-2 text-right">Amount (INR)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-sm">
                      {filteredLedgerItems.map((item) => (
                        <tr key={item.id}>
                          <td className="py-2.5 pr-3 font-mono-num text-xs text-[#535E70] dark:text-[#A6B3C6] whitespace-nowrap">
                            {fmtDateHuman(item.date)}
                          </td>
                          <td className="py-2.5 pr-3 text-xs font-semibold whitespace-nowrap">
                            <span
                              className={
                                item.kind === 'Acquisition'
                                  ? 'text-[#2F6647] dark:text-[#57B67D]'
                                  : 'text-[#B87914] dark:text-[#E2A83E]'
                              }
                            >
                              {item.kind}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-[#192231] dark:text-[#EEF2F7]">{item.title}</div>
                            {item.subtitle && (
                              <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">{item.subtitle}</div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                            {item.paidBy} · {item.paymentMethod}
                          </td>
                          <td className="py-2.5 text-right font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                            {formatINR(item.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        <td colSpan={4} className="py-2.5 pr-3">
                          Total ({filteredLedgerItems.length} records · Acquisition + Expenses)
                        </td>
                        <td className="py-2.5 text-right font-mono-num">
                          {formatINR(filteredLedgerItems.reduce((s, item) => s + item.amount, 0))}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </Panel>
          </>
        )
      )}

      <ConfirmModal
        open={Boolean(pendingSave)}
        tone={editIdDupMatches.length > 0 ? 'warn' : 'default'}
        title={editIdDupMatches.length > 0 ? 'Duplicate Animal ID · Confirm Update' : 'Confirm Animal Record Update'}
        message={
          pendingSave
            ? editIdDupMatches.length > 0
              ? `Warning: Animal ID "${pendingSave.animalId}" already exists (${editIdDupMatches[0]}).\n\nSave changes for ${pendingSave.animalId} (${pendingSave.animalType}, ${formatINR(pendingSave.amount)}) anyway?`
              : `Save changes for ${pendingSave.animalId} (${pendingSave.animalType}, ${formatINR(pendingSave.amount)})?`
            : ''
        }
        confirmLabel="Save Update"
        onConfirm={() => pendingSave && applyAnimalEdit(pendingSave)}
        onCancel={() => setPendingSave(null)}
      />

      <ConfirmModal
        open={Boolean(pendingDuplicateLog)}
        tone="warn"
        title="Possible Duplicate Stage Log"
        message={
          pendingDuplicateLog
            ? `A stage log for this animal already exists today:\n• ${pendingDuplicateLog.matches.slice(0, 3).join('\n• ')}\n\nAdd this duplicate stage log anyway?`
            : ''
        }
        confirmLabel="Add Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicateLog(null)}
        onConfirm={async () => {
          if (!pendingDuplicateLog) return;
          const entry = pendingDuplicateLog.entry;
          setPendingDuplicateLog(null);
          await executeAddAnimalLog(entry);
        }}
      />
    </div>
  );
}

// === 3. HATCHING TRACKER ===
export function HatchingView({
  records,
  userRole = 'owner',
  embedded = false,
  onSaveRecords,
  onQueueApproval,
}: {
  records: HatchingRecord[];
  userRole?: UserRole;
  embedded?: boolean;
  onSaveRecords: (next: HatchingRecord[]) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}) {
  const [eggId, setEggId] = useState('');
  const [startDate, setStartDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [hatchErr, setHatchErr] = useState('');
  const [deleteBatchTarget, setDeleteBatchTarget] = useState<HatchingRecord | null>(null);
  const [pendingDuplicateHatch, setPendingDuplicateHatch] = useState<{
    entry: HatchingRecord;
    matches: string[];
  } | null>(null);

  const hatchDupMatches = useMemo(
    () => findDuplicateHatching(eggId, records).map((m) => m.summary),
    [eggId, records]
  );

  const executeAddBatch = async (entry: HatchingRecord) => {
    setHatchErr('');
    try {
      await onSaveRecords([entry, ...records]);
      setEggId('');
      setNotes('');
    } catch (err) {
      setHatchErr(err instanceof Error ? err.message : 'Failed to save egg batch to Google Sheets.');
    }
  };

  const addBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eggId.trim()) return;
    const expected = new Date(`${startDate}T00:00:00`);
    expected.setDate(expected.getDate() + 21);
    const entry: HatchingRecord = {
      id: uid(),
      eggId: eggId.trim(),
      startDate,
      expectedHatchDate: localDateISO(expected),
      currentStage: 'Setting',
      lastUpdated: todayISO(),
      hatchingStatus: 'Incubating',
      notes: notes.trim(),
      status: 'active',
      version: 1,
    };
    if (hatchDupMatches.length > 0) {
      setPendingDuplicateHatch({ entry, matches: hatchDupMatches });
      return;
    }
    await executeAddBatch(entry);
  };

  return (
    <div className="space-y-6">
      {!embedded ? (
        <header>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">21-Day Incubation &amp; Candling Schedule</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Hatching Tracker</h1>
        </header>
      ) : (
        <div className="pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
          <h2 className="font-display text-xl font-semibold text-[#192231] dark:text-[#EEF2F7]">Hatching Tracker</h2>
          <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">21-Day Incubation &amp; Candling Schedule</p>
        </div>
      )}

      {hatchErr && (
        <div className="px-4 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373]">
          {hatchErr}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2">
          <SectionHeading title="Egg Batches" action={<Egg className="w-4 h-4 text-[#B87914] dark:text-[#E7A83B]" />} />
          {records.length === 0 ? (
            <EmptyState title="No egg batches incubating" description="Add an egg batch on the right to calculate its hatch window automatically." />
          ) : (
            <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
              {records.map((r) => (
                <div key={r.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">{r.eggId} · {r.currentStage}</div>
                    <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                      Started {fmtDateHuman(r.startDate)} · Expected hatch {fmtDateHuman(r.expectedHatchDate)}
                    </div>
                    {r.notes && <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-0.5">{r.notes}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={r.hatchingStatus}
                      onChange={async (e) => {
                        const status = e.target.value as HatchingRecord['hatchingStatus'];
                        setHatchErr('');
                        try {
                          await onSaveRecords(
                            records.map((item) =>
                              item.id === r.id
                                ? {
                                    ...item,
                                    hatchingStatus: status,
                                    currentStage: status === 'Hatched' ? 'Hatched' : item.currentStage,
                                    lastUpdated: todayISO(),
                                  }
                                : item
                            )
                          );
                        } catch (err) {
                          setHatchErr(err instanceof Error ? err.message : 'Failed to update hatching status in Google Sheets.');
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs font-semibold"
                    >
                      <option value="Incubating">Incubating</option>
                      <option value="Hatched">Hatched</option>
                      <option value="Failed">Failed</option>
                    </select>
                    {r.hatchingStatus === 'Incubating' && (
                      <button
                        type="button"
                        onClick={async () => {
                          setHatchErr('');
                          try {
                            await onSaveRecords(
                              records.map((item) =>
                                item.id === r.id
                                  ? { ...item, hatchingStatus: 'Hatched', currentStage: 'Hatched', lastUpdated: todayISO() }
                                  : item
                              )
                            );
                          } catch (err) {
                            setHatchErr(err instanceof Error ? err.message : 'Failed to mark hatched in Google Sheets.');
                          }
                        }}
                        className="p-1.5 rounded-lg bg-[#2F6647] text-white"
                        aria-label="Mark hatched"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDeleteBatchTarget(r)}
                      className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                      aria-label="Delete batch"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel className="h-fit">
          <SectionHeading title="Start New Batch" action={<Plus className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />} />
          <form onSubmit={addBatch} className="space-y-3">
            <input required value={eggId} onChange={(e) => setEggId(e.target.value)} placeholder="Batch ID (e.g. BATCH-A2)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] font-mono-num text-xs" />
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Count & breed notes" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
            <DuplicateWarningBanner
              matches={hatchDupMatches}
              title="Duplicate Hatching Batch ID"
              subtitle="A batch with this ID already exists in Hatching Tracker:"
            />
            <button type="submit" className="w-full py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold">Start Incubation</button>
          </form>
        </Panel>
      </div>

      <ConfirmModal
        open={Boolean(deleteBatchTarget)}
        title={userRole === 'owner' ? 'Delete Egg Batch?' : 'Request Owner Approval to Delete Batch?'}
        message={
          deleteBatchTarget
            ? userRole === 'owner'
              ? `Please confirm: delete hatching batch "${deleteBatchTarget.eggId}" (${deleteBatchTarget.currentStage})?`
              : `Family accounts require Owner approval before deleting anything. Send delete request for batch "${deleteBatchTarget.eggId}" to the Owner?`
            : ''
        }
        confirmLabel={userRole === 'owner' ? 'Delete Batch' : 'Send Delete Request'}
        destructive
        onConfirm={async () => {
          if (deleteBatchTarget) {
            setHatchErr('');
            try {
              if (userRole !== 'owner' && onQueueApproval) {
                await onQueueApproval('delete_hatching', deleteBatchTarget.id, {
                  hatchingId: deleteBatchTarget.id,
                  name: `${deleteBatchTarget.eggId} (${deleteBatchTarget.currentStage})`,
                });
              } else {
                await onSaveRecords(records.filter((x) => x.id !== deleteBatchTarget.id));
              }
            } catch (err) {
              setHatchErr(err instanceof Error ? err.message : 'Failed to delete batch in Google Sheets.');
            }
          }
          setDeleteBatchTarget(null);
        }}
        onCancel={() => setDeleteBatchTarget(null)}
      />

      <ConfirmModal
        open={Boolean(pendingDuplicateHatch)}
        tone="warn"
        title="Duplicate Hatching Batch ID"
        message={
          pendingDuplicateHatch
            ? `A hatching batch with ID "${pendingDuplicateHatch.entry.eggId}" already exists:\n• ${pendingDuplicateHatch.matches.slice(0, 3).join('\n• ')}\n\nStart this duplicate batch anyway?`
            : ''
        }
        confirmLabel="Start Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicateHatch(null)}
        onConfirm={async () => {
          if (!pendingDuplicateHatch) return;
          const entry = pendingDuplicateHatch.entry;
          setPendingDuplicateHatch(null);
          await executeAddBatch(entry);
        }}
      />
    </div>
  );
}

// === 4. UNIFIED FARM REGISTER (Farm Entry + Animal Register + Hatching Tracker) ===
export function FarmRegisterView({
  transactions,
  milkUsers,
  animalLogs,
  hatchingRecords,
  settings,
  userEmail,
  userRole = 'owner',
  allowedModules = null,
  initialSection = 'all',
  onAddTransaction,
  onUpdateTransaction,
  onDeleteTransaction,
  onSaveMilkUsers,
  onUpdateAnimalTransaction,
  onSaveAnimalLogs,
  onSaveHatchingRecords,
  onQueueApproval,
}: {
  transactions: Transaction[];
  milkUsers: MilkUser[];
  animalLogs: AnimalLog[];
  hatchingRecords: HatchingRecord[];
  settings?: LedgerSettings;
  userEmail: string;
  userRole?: UserRole;
  allowedModules?: Set<TabKey> | null;
  initialSection?: 'all' | 'entry' | 'animals' | 'hatching';
  onAddTransaction: (tx: Transaction) => Promise<void> | void;
  onUpdateTransaction?: (tx: Transaction) => Promise<void> | void;
  onDeleteTransaction?: (tx: Transaction) => Promise<void> | void;
  onSaveMilkUsers: (next: MilkUser[]) => Promise<void> | void;
  onUpdateAnimalTransaction: (txId: string, updates: Partial<Transaction>) => Promise<void> | void;
  onSaveAnimalLogs: (next: AnimalLog[]) => Promise<void> | void;
  onSaveHatchingRecords: (next: HatchingRecord[]) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}) {
  const [section, setSection] = useState<'all' | 'entry' | 'animals' | 'hatching'>(initialSection);
  const [editingAnimal, setEditingAnimal] = useState(false);

  useEffect(() => {
    setSection(initialSection);
    setEditingAnimal(false);
  }, [initialSection]);

  const hasFullFarmAccess = userRole === 'owner' || !allowedModules || allowedModules.has('farm');
  const canEntry = hasFullFarmAccess;
  const canAnimals = hasFullFarmAccess || Boolean(allowedModules?.has('animals'));
  const canHatching = hasFullFarmAccess || Boolean(allowedModules?.has('hatching'));

  const animalCount = extractAnimalRegister(transactions.filter(isCalcTransaction)).filter((a) => a.status === 'Active').length;
  const incubatingCount = hatchingRecords.filter((h) => h.hatchingStatus === 'Incubating').length;

  const allTabs: Array<{ key: 'all' | 'entry' | 'animals' | 'hatching'; label: string; visible: boolean }> = [
    { key: 'all', label: 'All Sections', visible: [canEntry, canAnimals, canHatching].filter(Boolean).length > 1 },
    { key: 'entry', label: 'Farm Entry', visible: canEntry },
    { key: 'animals', label: `Animal Register (${animalCount})`, visible: canAnimals },
    { key: 'hatching', label: `Hatching Tracker (${incubatingCount})`, visible: canHatching },
  ];
  const tabs = allTabs.filter((t) => t.visible);

  const effectiveSection =
    section === 'entry' && !canEntry
      ? canAnimals
        ? 'animals'
        : 'hatching'
      : section === 'animals' && !canAnimals
        ? canEntry
          ? 'entry'
          : 'hatching'
        : section === 'hatching' && !canHatching
          ? canEntry
            ? 'entry'
            : 'animals'
          : section;

  return (
    <div className="space-y-6">
      {!editingAnimal && (
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
              Farm Entry, Animal Register &amp; Hatching Tracker
            </p>
            <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
              Farm Register
            </h1>
          </div>
          {tabs.length > 1 && (
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg">
              {tabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setSection(t.key)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    effectiveSection === t.key
                      ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                      : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
        </header>
      )}

      {!editingAnimal && effectiveSection === 'all' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          {/* Farm Financial & Milk Chart */}
          <Panel className="space-y-3">
            <SectionHeading title="Farm Cash Flow" subtitle="All-time income vs expense" />
            {(() => {
              const farmTx = transactions.filter(isFarmTransaction).filter(isCalcTransaction);
              const inTot = farmTx.filter((t) => t.type === 'Income').reduce((s, t) => s + (Number(t.amount) || 0), 0);
              const outTot = farmTx.filter((t) => isExpenseOutflow(t)).reduce((s, t) => s + (Number(t.amount) || 0), 0);
              const maxVal = Math.max(inTot, outTot, 1);
              const inPct = Math.round((inTot / maxVal) * 100);
              const outPct = Math.round((outTot / maxVal) * 100);
              return (
                <div className="space-y-3 pt-1">
                  <div>
                    <div className="flex justify-between text-xs font-semibold mb-1">
                      <span className="text-[#2F6647] dark:text-[#57B67D]">Income</span>
                      <span className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">{formatINR(inTot)}</span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden">
                      <div className="h-full bg-[#2F6647] rounded-full transition-all duration-500" style={{ width: `${inPct}%` }} />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between text-xs font-semibold mb-1">
                      <span className="text-[#B83B3B] dark:text-[#EA7373]">Expense</span>
                      <span className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">{formatINR(outTot)}</span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden">
                      <div className="h-full bg-[#B83B3B] rounded-full transition-all duration-500" style={{ width: `${outPct}%` }} />
                    </div>
                  </div>
                  <div className="pt-2 border-t border-[#EFE9DC] dark:border-[#27354A] flex justify-between items-center text-xs">
                    <span className="text-[#535E70] dark:text-[#A6B3C6]">Milk Allocations</span>
                    <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">{milkUsers.length} active</span>
                  </div>
                </div>
              );
            })()}
          </Panel>

          {/* Animal Register Breakdown Chart */}
          <Panel className="space-y-3">
            <SectionHeading title="Animal Herd Distribution" subtitle="Active livestock by species" />
            {(() => {
              const animals = extractAnimalRegister(transactions.filter(isCalcTransaction)).filter((a) => a.status === 'Active');
              const cowC = animals.filter((a) => a.animalType === 'Cow').length;
              const goatC = animals.filter((a) => a.animalType === 'Goat').length;
              const henC = animals.filter((a) => a.animalType === 'Hen').length;
              const totalHead = Math.max(animals.length, 1);
              return (
                <div className="space-y-2.5 pt-1">
                  {[
                    ['Cows', cowC, 'bg-[#2F6647]'],
                    ['Goats', goatC, 'bg-[#B87914]'],
                    ['Hens', henC, 'bg-[#535E70]'],
                  ].map(([label, count, color]) => {
                    const pct = Math.round(((Number(count) || 0) / totalHead) * 100);
                    return (
                      <div key={String(label)}>
                        <div className="flex justify-between text-xs font-semibold mb-1">
                          <span className="text-[#192231] dark:text-[#EEF2F7]">{label} ({count})</span>
                          <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">{pct}%</span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden">
                          <div className={`h-full ${color} rounded-full transition-all duration-500`} style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                  <div className="pt-2 border-t border-[#EFE9DC] dark:border-[#27354A] flex justify-between items-center text-xs">
                    <span className="text-[#535E70] dark:text-[#A6B3C6]">Stage Logs Recorded</span>
                    <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">{animalLogs.length} updates</span>
                  </div>
                </div>
              );
            })()}
          </Panel>

          {/* Hatching Status Chart */}
          <Panel className="space-y-3">
            <SectionHeading title="Hatching Tracker" subtitle="Egg batch incubation status" />
            {(() => {
              const incubatingC = hatchingRecords.filter((h) => h.hatchingStatus === 'Incubating').length;
              const hatchedC = hatchingRecords.filter((h) => h.hatchingStatus === 'Hatched').length;
              const failedC = hatchingRecords.filter((h) => h.hatchingStatus === 'Failed').length;
              const totalBatches = Math.max(hatchingRecords.length, 1);
              return (
                <div className="space-y-2.5 pt-1">
                  {[
                    ['Incubating', incubatingC, 'bg-[#B87914]'],
                    ['Hatched', hatchedC, 'bg-[#2F6647]'],
                    ['Failed', failedC, 'bg-[#B83B3B]'],
                  ].map(([label, count, color]) => {
                    const pct = Math.round(((Number(count) || 0) / totalBatches) * 100);
                    return (
                      <div key={String(label)}>
                        <div className="flex justify-between text-xs font-semibold mb-1">
                          <span className="text-[#192231] dark:text-[#EEF2F7]">{label} ({count})</span>
                          <span className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">{pct}%</span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden">
                          <div className={`h-full ${color} rounded-full transition-all duration-500`} style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                  <div className="pt-2 border-t border-[#EFE9DC] dark:border-[#27354A] flex justify-between items-center text-xs">
                    <span className="text-[#535E70] dark:text-[#A6B3C6]">Total Tracked Batches</span>
                    <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">{hatchingRecords.length} batches</span>
                  </div>
                </div>
              );
            })()}
          </Panel>
        </div>
      )}

      {!editingAnimal && canEntry && (effectiveSection === 'all' || effectiveSection === 'entry') && (
        <FarmView
          transactions={transactions}
          milkUsers={milkUsers}
          settings={settings}
          userEmail={userEmail}
          userRole={userRole}
          embedded
          onAddTransaction={onAddTransaction}
          onUpdateTransaction={onUpdateTransaction}
          onDeleteTransaction={onDeleteTransaction}
          onSaveMilkUsers={onSaveMilkUsers}
          onQueueApproval={onQueueApproval}
        />
      )}

      {canAnimals && (effectiveSection === 'all' || effectiveSection === 'animals') && (
        <AnimalRegisterView
          transactions={transactions}
          animalLogs={animalLogs}
          settings={settings}
          userRole={userRole}
          embedded
          onUpdateAnimalTransaction={onUpdateAnimalTransaction}
          onSaveAnimalLogs={onSaveAnimalLogs}
          onEditingChange={setEditingAnimal}
        />
      )}

      {!editingAnimal && canHatching && (effectiveSection === 'all' || effectiveSection === 'hatching') && (
        <HatchingView
          records={hatchingRecords}
          userRole={userRole}
          embedded
          onSaveRecords={onSaveHatchingRecords}
          onQueueApproval={onQueueApproval}
        />
      )}
    </div>
  );
}

