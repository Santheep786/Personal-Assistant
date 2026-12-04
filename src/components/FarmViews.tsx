import React, { useState } from 'react';
import { Check, Edit3, Egg, Plus, Sprout, Trash2 } from 'lucide-react';
import type {
  AnimalEntry,
  AnimalLog,
  HatchingRecord,
  MilkUser,
  Transaction,
  UserRole,
} from '../types/ledger';
import { FARM_STAGES } from '../lib/defaults';
import {
  extractAnimalRegister,
  fmtDateHuman,
  formatINR,
  isCalcTransaction,
  isFarmTransaction,
  localDateISO,
  todayISO,
  uid,
} from '../lib/ledgerMath';
import { ConfirmModal, EmptyState, MetricTile, Panel, SectionHeading } from './ui';

// === 1. FARM ENTRY & MILK USERS ===
export function FarmView({
  transactions,
  milkUsers,
  userEmail,
  userRole = 'owner',
  onAddTransaction,
  onSaveMilkUsers,
  onQueueApproval,
}: {
  transactions: Transaction[];
  milkUsers: MilkUser[];
  userEmail: string;
  userRole?: UserRole;
  onAddTransaction: (tx: Transaction) => Promise<void> | void;
  onSaveMilkUsers: (next: MilkUser[]) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}) {
  const [entryMode, setEntryMode] = useState<'milk' | 'income' | 'expense' | 'animal'>('milk');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [animalType, setAnimalType] = useState<'Cow' | 'Goat' | 'Hen'>('Cow');
  const [animalId, setAnimalId] = useState('');
  const [batchName, setBatchName] = useState('');
  const [breed, setBreed] = useState('');
  const [farmErr, setFarmErr] = useState('');

  const [muName, setMuName] = useState('');
  const [muAnimalId, setMuAnimalId] = useState('');
  const [muUsage, setMuUsage] = useState('');
  const [milkErr, setMilkErr] = useState('');
  const [deleteMilkTarget, setDeleteMilkTarget] = useState<MilkUser | null>(null);

  const farmTx = transactions.filter(isFarmTransaction).sort((a, b) => b.date.localeCompare(a.date));
  const calcFarmTx = farmTx.filter(isCalcTransaction);
  const totalIn = calcFarmTx.filter((t) => t.type === 'Income').reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const totalOut = calcFarmTx.filter((t) => t.type === 'Expense').reduce((s, t) => s + (Number(t.amount) || 0), 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFarmErr('');
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setFarmErr('Enter a valid amount greater than ₹0.');
      return;
    }

    const approvalStatus = userRole === 'owner' ? 'approved' : 'pending';
    try {
      if (entryMode === 'animal') {
        const code = animalId.trim() || `${animalType.toUpperCase()}-${String(Date.now()).slice(-3)}`;
        await onAddTransaction({
          id: uid(),
          date,
          type: 'Investment',
          category: `Livestock - ${animalType}`,
          subcategory: `Animal Register | Breed: ${breed.trim() || 'Local'} | Gender: Female | Purpose: ${
            animalType === 'Cow' ? 'Milk' : animalType === 'Hen' ? 'Eggs' : 'Breeding'
          } | Status: Active`,
          paymentMethod: 'Cash',
          amount: num,
          notes: `[Farm Entry: ${animalType} | Batch: ${batchName.trim() || 'Main'} | Animal ID: ${code}] ${notes.trim()}`.trim(),
          addedBy: userEmail,
          timestamp: new Date().toISOString(),
          approvalStatus,
          visibility: 'Household',
          status: 'active',
          version: 1,
          updatedAt: new Date().toISOString(),
        });
      } else {
        await onAddTransaction({
          id: uid(),
          date,
          type: entryMode === 'expense' ? 'Expense' : 'Income',
          category: entryMode === 'milk' ? 'Cow Milk Sale' : entryMode === 'income' ? 'Farm Income' : 'Farm Expense',
          subcategory: entryMode === 'milk' ? 'Dairy yield settlement' : 'Farm operation',
          paymentMethod: 'Cash',
          amount: num,
          notes: notes.trim(),
          addedBy: userEmail,
          timestamp: new Date().toISOString(),
          approvalStatus,
          visibility: 'Household',
          status: 'active',
          version: 1,
          updatedAt: new Date().toISOString(),
        });
      }
      setAmount('');
      setNotes('');
      setAnimalId('');
      setBatchName('');
      setBreed('');
    } catch (err) {
      setFarmErr(err instanceof Error ? err.message : 'Failed to save farm entry to Google Sheets.');
    }
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Dairy, Feed, Livestock &amp; Operations</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Farm Operations</h1>
      </header>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricTile label="Farm Income (All-time)" value={formatINR(totalIn)} tone="positive" />
        <MetricTile label="Farm Expense (All-time)" value={formatINR(totalOut)} tone="negative" />
        <MetricTile label="Farm Net Cash (All-time)" value={formatINR(totalIn - totalOut)} tone={totalIn >= totalOut ? 'positive' : 'negative'} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2">
          <SectionHeading title="Log Farm Activity" action={<Sprout className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />} />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg mb-4">
            {[
              ['milk', 'Milk Sale'],
              ['income', 'Farm Income'],
              ['expense', 'Farm Expense'],
              ['animal', 'Buy Livestock'],
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setEntryMode(k as typeof entryMode)}
                className={`py-2 px-3 rounded-md text-xs font-semibold transition-colors ${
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
                <input value={animalId} onChange={(e) => setAnimalId(e.target.value)} placeholder="Animal ID (e.g. COW-02)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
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
            <button
              type="submit"
              className="px-5 py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
            >
              Record Farm Entry
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-[#EFE9DC] dark:border-[#27354A]">
            <h3 className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider mb-3">
              Recent Farm Ledger
            </h3>
            {farmTx.length === 0 ? (
              <EmptyState title="No farm transactions yet" description="Use the form above to log milk sales, feed purchases, or livestock acquisitions." />
            ) : (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                {farmTx.slice(0, 8).map((t) => (
                  <div key={t.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                    <div>
                      <div className="font-medium text-[#192231] dark:text-[#EEF2F7]">{t.category}</div>
                      <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">{fmtDateHuman(t.date)} · {t.notes || t.subcategory}</div>
                    </div>
                    <span className={`font-mono-num font-semibold ${t.type === 'Income' ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'}`}>
                      {t.type === 'Income' ? '+' : '-'}{formatINR(t.amount)}
                    </span>
                  </div>
                ))}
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
              try {
                await onSaveMilkUsers([
                  ...milkUsers,
                  {
                    id: uid(),
                    animalId: muAnimalId.trim(),
                    userName: muName.trim(),
                    milkUsageType: muUsage.trim(),
                    createdDate: todayISO(),
                    notes: '',
                    status: 'active',
                    version: 1,
                  },
                ]);
                setMuName('');
                setMuAnimalId('');
                setMuUsage('');
              } catch (err) {
                setMilkErr(err instanceof Error ? err.message : 'Failed to save milk allocation to Google Sheets.');
              }
            }}
            className="space-y-2.5 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]"
          >
            <input required value={muName} onChange={(e) => setMuName(e.target.value)} placeholder="Recipient / Customer" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
            <input value={muAnimalId} onChange={(e) => setMuAnimalId(e.target.value)} placeholder="Animal ID (e.g. COW-01)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
            <input required value={muUsage} onChange={(e) => setMuUsage(e.target.value)} placeholder="Quantity / Usage (e.g. 2L Daily)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
            {milkErr && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">{milkErr}</p>}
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
    </div>
  );
}

// === 2. ANIMAL REGISTER (Clean React state editing — zero DOM hacks / reloads) ===
export function AnimalRegisterView({
  transactions,
  animalLogs,
  userRole,
  onUpdateAnimalTransaction,
  onSaveAnimalLogs,
}: {
  transactions: Transaction[];
  animalLogs: AnimalLog[];
  userRole: UserRole;
  onUpdateAnimalTransaction: (txId: string, updates: Partial<Transaction>) => Promise<void> | void;
  onSaveAnimalLogs: (next: AnimalLog[]) => Promise<void> | void;
}) {
  const [selectedType, setSelectedType] = useState<string>('All');
  const [editDraft, setEditDraft] = useState<AnimalEntry | null>(null);
  const [pendingSave, setPendingSave] = useState<AnimalEntry | null>(null);
  const [animalErr, setAnimalErr] = useState('');

  const [logAnimalId, setLogAnimalId] = useState('');
  const [logAnimalType, setLogAnimalType] = useState<'Cow' | 'Goat' | 'Hen'>('Cow');
  const [logStage, setLogStage] = useState(FARM_STAGES.Cow[0]);
  const [logNotes, setLogNotes] = useState('');

  const animals = extractAnimalRegister(transactions.filter(isCalcTransaction));
  const filtered = selectedType === 'All' ? animals : animals.filter((a) => a.animalType === selectedType);

  const applyAnimalEdit = async (draft: AnimalEntry) => {
    setAnimalErr('');
    const metadata = [draft.animalType, draft.batchName ? `Batch: ${draft.batchName}` : '', `Animal ID: ${draft.animalId}`]
      .filter(Boolean)
      .join(' | ');
    const baseNotes = draft.sourceNotes.includes('[Farm Entry:')
      ? draft.sourceNotes.replace(/\[Farm Entry:\s*.*?\]/, `[Farm Entry: ${metadata}]`)
      : `[Farm Entry: ${metadata}] ${draft.notes}`;
    const nextSubcategory = [
      'Animal Register',
      `Breed: ${draft.breed || 'Local'}`,
      `Gender: ${draft.gender || 'Female'}`,
      `Purpose: ${draft.purpose || 'Milk'}`,
      `Status: ${draft.status}`,
    ].join(' | ');

    try {
      await onUpdateAnimalTransaction(draft.sourceTransactionId, {
        amount: draft.amount,
        notes: baseNotes,
        subcategory: nextSubcategory,
        updatedAt: new Date().toISOString(),
      });
      setEditDraft(null);
      setPendingSave(null);
    } catch (err) {
      setAnimalErr(err instanceof Error ? err.message : 'Failed to update animal record in Google Sheets.');
      setPendingSave(null);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Herd Inventory &amp; Stage Logs</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Animal Register</h1>
        </div>
        <div className="flex items-center gap-1 p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg">
          {['All', 'Cow', 'Goat', 'Hen'].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setSelectedType(t)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                selectedType === t
                  ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                  : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </header>

      {animalErr && (
        <div className="px-4 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373]">
          {animalErr}
        </div>
      )}

      {editDraft && (
        <Panel>
          <SectionHeading title={`Edit ${editDraft.animalId}`} subtitle="Updates the underlying livestock acquisition record cleanly without page reloads" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Animal ID</span>
              <input value={editDraft.animalId} onChange={(e) => setEditDraft({ ...editDraft, animalId: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm" />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Batch / Shed</span>
              <input value={editDraft.batchName} onChange={(e) => setEditDraft({ ...editDraft, batchName: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm" />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Breed</span>
              <input value={editDraft.breed} onChange={(e) => setEditDraft({ ...editDraft, breed: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm" />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Gender</span>
              <select value={editDraft.gender} onChange={(e) => setEditDraft({ ...editDraft, gender: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm">
                <option value="Female">Female</option>
                <option value="Male">Male</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Status</span>
              <select value={editDraft.status} onChange={(e) => setEditDraft({ ...editDraft, status: e.target.value as AnimalEntry['status'] })} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-sm">
                <option value="Active">Active</option>
                <option value="Sold">Sold</option>
                <option value="Deceased">Deceased</option>
                <option value="Transferred">Transferred</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Acquisition Cost (INR)</span>
              <input type="number" min="1" value={editDraft.amount} onChange={(e) => setEditDraft({ ...editDraft, amount: Number(e.target.value) })} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] font-mono-num text-sm" />
            </label>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <button type="button" onClick={() => setEditDraft(null)} className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
              Cancel
            </button>
            <button type="button" onClick={() => setPendingSave(editDraft)} className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]">
              Save Changes
            </button>
          </div>
        </Panel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2">
          <SectionHeading title={`Registered Animals (${filtered.length})`} />
          {filtered.length === 0 ? (
            <EmptyState title="No livestock recorded" description="Purchase or register a Cow, Goat, or Hen from the Farm tab to manage it here." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                    <th className="py-2 pr-3">ID & Type</th>
                    <th className="py-2 pr-3">Batch / Breed</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3 text-right">Cost (INR)</th>
                    {userRole === 'owner' && <th className="py-2 text-right">Edit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-sm">
                  {filtered.map((a) => (
                    <tr key={a.sourceTransactionId}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{a.animalId}</div>
                        <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">{a.animalType} · {a.gender} · {a.purpose}</div>
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                        {a.batchName} · {a.breed}
                      </td>
                      <td className="py-2.5 pr-3 text-xs font-semibold">
                        <span className={a.status === 'Active' ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'}>
                          {a.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {formatINR(a.amount)}
                      </td>
                      {userRole === 'owner' && (
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setEditDraft(a)}
                            aria-label={`Edit ${a.animalId}`}
                            className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7] hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538]"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel className="h-fit">
          <SectionHeading title="Animal Stage Logs" subtitle="Track health, breeding & lactation stages" />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!logAnimalId.trim()) return;
              setAnimalErr('');
              try {
                await onSaveAnimalLogs([
                  {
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
                  },
                  ...animalLogs,
                ]);
                setLogAnimalId('');
                setLogNotes('');
              } catch (err) {
                setAnimalErr(err instanceof Error ? err.message : 'Failed to save animal stage log to Google Sheets.');
              }
            }}
            className="space-y-2.5 mb-4"
          >
            <input required value={logAnimalId} onChange={(e) => setLogAnimalId(e.target.value)} placeholder="Animal ID (e.g. COW-01)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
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
              <select value={logStage} onChange={(e) => setLogStage(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs">
                {(FARM_STAGES[logAnimalType] || []).map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
            </div>
            <input value={logNotes} onChange={(e) => setLogNotes(e.target.value)} placeholder="Log notes" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs" />
            <button type="submit" className="w-full py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#273347] dark:hover:bg-[#255239]">Add Stage Log</button>
          </form>

          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] max-h-64 overflow-y-auto">
            {animalLogs.map((l) => (
              <div key={l.id} className="py-2 text-xs">
                <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{l.animalId} · {l.stage}</div>
                <div className="text-[#535E70] dark:text-[#A6B3C6]">{fmtDateHuman(l.logDate)} {l.notes ? `· ${l.notes}` : ''}</div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <ConfirmModal
        open={Boolean(pendingSave)}
        title="Confirm Animal Record Update"
        message={pendingSave ? `Save changes for ${pendingSave.animalId} (${pendingSave.animalType}, ${formatINR(pendingSave.amount)})?` : ''}
        confirmLabel="Save Update"
        onConfirm={() => pendingSave && applyAnimalEdit(pendingSave)}
        onCancel={() => setPendingSave(null)}
      />
    </div>
  );
}

// === 3. HATCHING TRACKER ===
export function HatchingView({
  records,
  userRole = 'owner',
  onSaveRecords,
  onQueueApproval,
}: {
  records: HatchingRecord[];
  userRole?: UserRole;
  onSaveRecords: (next: HatchingRecord[]) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}) {
  const [eggId, setEggId] = useState('');
  const [startDate, setStartDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [hatchErr, setHatchErr] = useState('');
  const [deleteBatchTarget, setDeleteBatchTarget] = useState<HatchingRecord | null>(null);

  const addBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eggId.trim()) return;
    setHatchErr('');
    const expected = new Date(`${startDate}T00:00:00`);
    expected.setDate(expected.getDate() + 21);
    try {
      await onSaveRecords([
        {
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
        },
        ...records,
      ]);
      setEggId('');
      setNotes('');
    } catch (err) {
      setHatchErr(err instanceof Error ? err.message : 'Failed to save egg batch to Google Sheets.');
    }
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">21-Day Incubation &amp; Candling Schedule</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Hatching Tracker</h1>
      </header>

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
    </div>
  );
}
