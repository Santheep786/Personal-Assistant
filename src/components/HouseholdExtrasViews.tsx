import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ShoppingBasket, Trash2 } from 'lucide-react';
import type { DailyTask, GroceryItem, LedgerSettings, UserRole } from '../types/ledger';
import { calcGroceryLineTotal, formatINR, isDailyTaskDoneOn, todayISO, uid } from '../lib/ledgerMath';
import { ConfirmModal, DuplicateWarningBanner, EmptyState, MetricTile, Panel, SectionHeading } from './ui';
import { findDuplicateDailyTask, findDuplicateGrocery } from '../lib/duplicateCheck';

const GROCERY_CATEGORIES: GroceryItem['category'][] = ['Grocery', 'Cosmetic', 'Healthy'];
const WORK_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WORK_PERIODS: DailyTask['period'][] = ['Morning', 'Focus', 'Evening'];

export function GroceryListView({
  settings,
  userEmail,
  userRole = 'owner',
  onSaveSettings,
  onQueueApproval,
}: {
  settings: LedgerSettings;
  userEmail: string;
  userRole?: UserRole;
  onSaveSettings: (next: LedgerSettings) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}) {
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [itemName, setItemName] = useState('');
  const [category, setCategory] = useState<GroceryItem['category']>('Grocery');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('');
  const [activeCategory, setActiveCategory] = useState<'All' | GroceryItem['category']>('All');
  const [deleteItemTarget, setDeleteItemTarget] = useState<GroceryItem | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingDuplicateItem, setPendingDuplicateItem] = useState<{
    entry: GroceryItem;
    matches: string[];
  } | null>(null);

  const lists = settings.groceryLists && typeof settings.groceryLists === 'object' ? settings.groceryLists : {};
  const items: GroceryItem[] = Array.isArray(lists[month]) ? lists[month] : [];
  const visibleItems = activeCategory === 'All' ? items : items.filter((i) => (i.category || 'Grocery') === activeCategory);

  const groceryDupMatches = useMemo(
    () => findDuplicateGrocery(itemName, items).map((m) => m.summary),
    [itemName, items]
  );

  const monthlyTotal = items.reduce(
    (sum, item) => sum + calcGroceryLineTotal(item.price, item.quantity),
    0
  );
  const boughtCount = items.filter((i) => i.bought).length;

  const updateItems = async (nextItems: GroceryItem[]) => {
    setErrorMsg('');
    await onSaveSettings({
      ...settings,
      groceryLists: { ...lists, [month]: nextItems },
    });
  };

  const executeAddItem = async (entry: GroceryItem) => {
    setErrorMsg('');
    try {
      await updateItems([...items, entry]);
      setItemName('');
      setPrice('');
      setQuantity('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save grocery item to Google Sheets.');
    }
  };

  const addItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim()) return;
    const entry: GroceryItem = {
      id: uid(),
      name: itemName.trim(),
      category,
      price: price.trim(),
      quantity: quantity.trim(),
      bought: false,
      addedBy: userEmail || 'Household',
    };
    if (groceryDupMatches.length > 0) {
      setPendingDuplicateItem({ entry, matches: groceryDupMatches });
      return;
    }
    await executeAddItem(entry);
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Monthly Household Shopping</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Grocery List</h1>
        </div>
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="px-3 py-2 rounded-lg border border-[#E4DDD0] bg-white dark:bg-[#131C2B] dark:border-[#27354A] font-mono-num text-xs"
        />
      </header>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricTile label="Products Listed" value={String(items.length)} meta={`For ${month}`} />
        <MetricTile label="Picked Up" value={`${boughtCount} / ${items.length}`} tone="positive" />
        <MetricTile label="Estimated Monthly Total" value={formatINR(monthlyTotal)} meta="Price × Quantity" />
      </div>

      <Panel>
        <SectionHeading title="Add Product" subtitle="Track groceries, cosmetics, and health essentials per month" action={<ShoppingBasket className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />} />
        <form onSubmit={addItem} className="grid grid-cols-1 sm:grid-cols-5 gap-3">
          <input
            required
            value={itemName}
            onChange={(e) => setItemName(e.target.value)}
            placeholder="Product name"
            className="sm:col-span-2 px-3 py-2 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] dark:bg-[#1A2538] dark:border-[#27354A] text-xs"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as GroceryItem['category'])}
            className="px-3 py-2 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] dark:bg-[#1A2538] dark:border-[#27354A] text-xs"
          >
            {GROCERY_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <input
            type="number"
            min="0"
            step="0.01"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="Price / unit"
            className="px-3 py-2 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] dark:bg-[#1A2538] dark:border-[#27354A] font-mono-num text-xs"
          />
          <div className="flex gap-2">
            <input
              type="number"
              min="0"
              step="any"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              placeholder="Qty"
              className="w-20 px-3 py-2 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] dark:bg-[#1A2538] dark:border-[#27354A] font-mono-num text-xs"
            />
            <button
              type="submit"
              className="flex-1 px-3 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
            >
              Add
            </button>
          </div>
        </form>
        {errorMsg && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373] mt-3">{errorMsg}</p>}
        <DuplicateWarningBanner
          matches={groceryDupMatches}
          title="Possible Duplicate Grocery Item"
          subtitle={`"${itemName.trim()}" is already listed for ${month}:`}
          className="mt-3"
        />
      </Panel>

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <SectionHeading title={`Shopping Items (${visibleItems.length})`} />
          <div className="flex p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg gap-1">
            {(['All', ...GROCERY_CATEGORIES] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                  activeCategory === cat
                    ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                    : 'text-[#535E70] dark:text-[#A6B3C6]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {visibleItems.length === 0 ? (
          <EmptyState
            title="No items listed"
            description={`No ${activeCategory === 'All' ? '' : activeCategory.toLowerCase() + ' '}products added for ${month}.`}
          />
        ) : (
          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
            {visibleItems.map((item) => {
              const lineTotal = calcGroceryLineTotal(item.price, item.quantity);
              return (
                <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await updateItems(items.map((x) => (x.id === item.id ? { ...x, bought: !x.bought } : x)));
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'Failed to update grocery item.');
                        }
                      }}
                      aria-label={`Toggle ${item.name}`}
                      className={`mt-0.5 w-5 h-5 rounded border flex items-center justify-center shrink-0 ${
                        item.bought
                          ? 'bg-[#2F6647] border-[#2F6647] text-white'
                          : 'border-[#C8BFAF] bg-white dark:bg-[#1A2538]'
                      }`}
                    >
                      {item.bought && <Check className="w-3.5 h-3.5" />}
                    </button>
                    <div className="min-w-0">
                      <div className={`text-sm font-semibold ${item.bought ? 'line-through text-[#535E70] dark:text-[#A6B3C6]' : 'text-[#192231] dark:text-[#EEF2F7]'}`}>
                        {item.name}
                      </div>
                      <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] flex flex-wrap gap-x-2">
                        <span>{item.category}</span>
                        {item.quantity && <span>· Qty: {item.quantity}</span>}
                        {item.price && <span>· Unit: {formatINR(Number(item.price))}</span>}
                        {lineTotal > 0 && <strong className="text-[#192231] dark:text-[#EEF2F7]">· Total: {formatINR(lineTotal)}</strong>}
                        {item.addedBy && <span>· Added by {item.addedBy}</span>}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeleteItemTarget(item)}
                    className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                    aria-label={`Remove ${item.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      <ConfirmModal
        open={Boolean(deleteItemTarget)}
        title={userRole === 'owner' ? 'Remove Grocery Item?' : 'Request Owner Approval to Remove Item?'}
        message={
          deleteItemTarget
            ? userRole === 'owner'
              ? `Please confirm: remove "${deleteItemTarget.name}" (${deleteItemTarget.category}) from ${month}'s grocery list?`
              : `Family accounts require Owner approval before deleting anything. Send delete request for "${deleteItemTarget.name}" (${month}) to the Owner?`
            : ''
        }
        confirmLabel={userRole === 'owner' ? 'Remove Item' : 'Send Delete Request'}
        destructive
        onConfirm={async () => {
          if (deleteItemTarget) {
            try {
              if (userRole !== 'owner' && onQueueApproval) {
                await onQueueApproval('delete_grocery', deleteItemTarget.id, {
                  month,
                  itemId: deleteItemTarget.id,
                  name: `${deleteItemTarget.name} (${month})`,
                });
              } else {
                await updateItems(items.filter((x) => x.id !== deleteItemTarget.id));
              }
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : 'Failed to remove grocery item.');
            }
          }
          setDeleteItemTarget(null);
        }}
        onCancel={() => setDeleteItemTarget(null)}
      />

      <ConfirmModal
        open={Boolean(pendingDuplicateItem)}
        tone="warn"
        title="Possible Duplicate Grocery Item"
        message={
          pendingDuplicateItem
            ? `This product is already in ${month}'s list:\n• ${pendingDuplicateItem.matches.slice(0, 3).join('\n• ')}\n\nAdd it again anyway?`
            : ''
        }
        confirmLabel="Add Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicateItem(null)}
        onConfirm={async () => {
          if (!pendingDuplicateItem) return;
          const entry = pendingDuplicateItem.entry;
          setPendingDuplicateItem(null);
          await executeAddItem(entry);
        }}
      />
    </div>
  );
}

export function DailyWorkView({
  tasks,
  userRole = 'owner',
  onSaveTasks,
  onQueueApproval,
}: {
  tasks: DailyTask[];
  userRole?: UserRole;
  onSaveTasks: (next: DailyTask[]) => Promise<void> | void;
  onQueueApproval?: (action: string, targetId: string, payload: unknown) => Promise<void> | void;
}) {
  const [title, setTitle] = useState('');
  const [days, setDays] = useState<string[]>([...WORK_DAYS]);
  const [period, setPeriod] = useState<DailyTask['period']>('Morning');
  const [time, setTime] = useState('09:00');
  const [notes, setNotes] = useState('');
  const [editingId, setEditingId] = useState('');
  const [err, setErr] = useState('');
  const [deleteTaskTarget, setDeleteTaskTarget] = useState<DailyTask | null>(null);
  const [pendingDuplicateTask, setPendingDuplicateTask] = useState<{
    matches: string[];
  } | null>(null);

  const today = todayISO();
  const todayDayName = WORK_DAYS[new Date(`${today}T00:00:00`).getDay()];
  const ordered = [...tasks].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const openTasks = ordered.filter((t) => !isDailyTaskDoneOn(t, today));
  const doneTasks = ordered.filter((t) => isDailyTaskDoneOn(t, today));

  const taskDupMatches = useMemo(
    () => findDuplicateDailyTask(title, ordered, editingId || undefined).map((m) => m.summary),
    [title, ordered, editingId]
  );

  const resetForm = () => {
    setTitle('');
    setDays([...WORK_DAYS]);
    setPeriod('Morning');
    setTime('09:00');
    setNotes('');
    setEditingId('');
    setErr('');
  };

  const executeSaveTask = async () => {
    setErr('');
    try {
      if (editingId) {
        await onSaveTasks(
          ordered.map((t) =>
            t.id === editingId
              ? { ...t, title: title.trim(), days: [...days], period, time, notes: notes.trim() }
              : t
          )
        );
      } else {
        await onSaveTasks([
          ...ordered,
          {
            id: uid(),
            title: title.trim(),
            days: [...days],
            period,
            time,
            notes: notes.trim(),
            completed: false,
            completedOn: '',
            order: ordered.length,
          },
        ]);
      }
      resetForm();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save work item to Google Sheets.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setErr('Enter a title for this work item.');
      return;
    }
    if (days.length === 0) {
      setErr('Select at least one day of the week.');
      return;
    }
    if (taskDupMatches.length > 0) {
      setPendingDuplicateTask({ matches: taskDupMatches });
      return;
    }
    await executeSaveTask();
  };

  const toggleDay = (d: string) => {
    setDays((prev) =>
      prev.includes(d)
        ? prev.filter((x) => x !== d)
        : WORK_DAYS.filter((w) => prev.includes(w) || w === d)
    );
  };

  const toggleDone = async (task: DailyTask) => {
    const scheduledToday = !task.days?.length || task.days.includes(todayDayName);
    if (!scheduledToday) return;
    const isDone = isDailyTaskDoneOn(task, today);
    setErr('');
    try {
      await onSaveTasks(
        ordered.map((t) =>
          t.id === task.id
            ? { ...t, completed: !isDone, completedOn: isDone ? '' : today }
            : t
        )
      );
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to update task status.');
    }
  };

  const moveTask = async (task: DailyTask, offset: number, list: DailyTask[]) => {
    const idx = list.findIndex((t) => t.id === task.id);
    const targetIdx = idx + offset;
    if (idx < 0 || targetIdx < 0 || targetIdx >= list.length) return;
    const next = [...ordered];
    const posA = next.findIndex((t) => t.id === list[idx].id);
    const posB = next.findIndex((t) => t.id === list[targetIdx].id);
    [next[posA], next[posB]] = [next[posB], next[posA]];
    setErr('');
    try {
      await onSaveTasks(next.map((t, i) => ({ ...t, order: i })));
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to reorder task.');
    }
  };

  const renderRow = (task: DailyTask, idx: number, group: DailyTask[], completed: boolean) => {
    const scheduledToday = !task.days?.length || task.days.includes(todayDayName);
    return (
      <div key={task.id} className="py-3 flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <button
            type="button"
            disabled={!scheduledToday}
            onClick={() => toggleDone(task)}
            title={scheduledToday ? '' : `Scheduled for ${(task.days || []).join(', ')}`}
            className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
              completed
                ? 'bg-[#2F6647] border-[#2F6647] text-white'
                : 'border-[#C8BFAF] bg-white dark:bg-[#1A2538]'
            } ${!scheduledToday ? 'opacity-40 cursor-not-allowed' : ''}`}
          >
            {completed && <Check className="w-3 h-3" />}
          </button>
          <div className="min-w-0">
            <div className={`text-sm font-semibold ${completed ? 'line-through text-[#535E70] dark:text-[#A6B3C6]' : 'text-[#192231] dark:text-[#EEF2F7]'}`}>
              {task.title}
            </div>
            <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
              {(task.days?.length ? task.days : WORK_DAYS).map((d) => d.slice(0, 3)).join(' · ')} · {task.period} · {task.time}
            </div>
            {task.notes && <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-0.5">{task.notes}</div>}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={idx === 0}
            onClick={() => moveTask(task, -1, group)}
            className="p-1 rounded border border-[#E4DDD0] dark:border-[#27354A] disabled:opacity-40"
            aria-label="Move up"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={idx === group.length - 1}
            onClick={() => moveTask(task, 1, group)}
            className="p-1 rounded border border-[#E4DDD0] dark:border-[#27354A] disabled:opacity-40"
            aria-label="Move down"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingId(task.id);
              setTitle(task.title);
              setDays(task.days?.length ? [...task.days] : [...WORK_DAYS]);
              setPeriod(task.period);
              setTime(task.time);
              setNotes(task.notes || '');
            }}
            className="px-2 py-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={() => setDeleteTaskTarget(task)}
            className="p-1 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
            aria-label="Delete task"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Owner Routine & Priority Checklist</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Daily Work</h1>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Panel>
            <SectionHeading title={`Open Work (${openTasks.length})`} subtitle={`Scheduled items appear in Daily Assist on selected weekdays (Today: ${todayDayName})`} />
            {openTasks.length === 0 ? (
              <EmptyState title="All caught up for today" description="Add recurring weekday tasks on the right to organize morning, focus, and evening routines." />
            ) : (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                {openTasks.map((t, i) => renderRow(t, i, openTasks, false))}
              </div>
            )}
          </Panel>

          {doneTasks.length > 0 && (
            <Panel>
              <SectionHeading title={`Completed Today (${doneTasks.length})`} />
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                {doneTasks.map((t, i) => renderRow(t, i, doneTasks, true))}
              </div>
            </Panel>
          )}
        </div>

        <Panel className="h-fit">
          <SectionHeading title={editingId ? 'Edit Work Item' : 'Add Work Item'} />
          <form onSubmit={handleSave} className="space-y-3">
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What work needs to get done?"
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] dark:bg-[#1A2538] dark:border-[#27354A] text-xs"
            />
            <div>
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1.5">Repeat on</span>
              <div className="grid grid-cols-4 gap-1.5">
                {WORK_DAYS.map((d) => {
                  const selected = days.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => toggleDay(d)}
                      className={`py-1.5 rounded-md border text-xs font-semibold ${
                        selected
                          ? 'bg-[#2F6647] border-[#2F6647] text-white'
                          : 'border-[#E4DDD0] bg-[#FAF8F3] dark:bg-[#1A2538] dark:border-[#27354A] text-[#535E70] dark:text-[#A6B3C6]'
                      }`}
                    >
                      {d.slice(0, 3)}
                    </button>
                  );
                })}
              </div>
              <label className="inline-flex items-center gap-2 mt-2 text-xs text-[#535E70] dark:text-[#A6B3C6]">
                <input
                  type="checkbox"
                  checked={days.length === WORK_DAYS.length}
                  onChange={() => setDays(days.length === WORK_DAYS.length ? [] : [...WORK_DAYS])}
                />
                Every day
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={period}
                onChange={(e) => setPeriod(e.target.value as DailyTask['period'])}
                className="px-3 py-2 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] dark:bg-[#1A2538] dark:border-[#27354A] text-xs"
              >
                {WORK_PERIODS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] dark:bg-[#1A2538] dark:border-[#27354A] font-mono-num text-xs"
              />
            </div>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes or next step"
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] bg-[#FAF8F3] dark:bg-[#1A2538] dark:border-[#27354A] text-xs"
            />
            {err && <p className="text-xs text-[#B83B3B] dark:text-[#EA7373]">{err}</p>}
            <DuplicateWarningBanner
              matches={taskDupMatches}
              title="Possible Duplicate Daily Task"
              subtitle="A daily work task with this title already exists:"
            />
            <div className="flex gap-2">
              <button type="submit" className="flex-1 py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]">
                {editingId ? 'Save Changes' : 'Add to Daily Assist'}
              </button>
              {editingId && (
                <button type="button" onClick={resetForm} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold">
                  Cancel
                </button>
              )}
            </div>
          </form>
        </Panel>
      </div>

      <ConfirmModal
        open={Boolean(deleteTaskTarget)}
        title={userRole === 'owner' ? 'Delete Daily Work Task?' : 'Request Owner Approval to Delete Task?'}
        message={
          deleteTaskTarget
            ? userRole === 'owner'
              ? `Please confirm: delete "${deleteTaskTarget.title}" (${deleteTaskTarget.period} · ${deleteTaskTarget.time})?`
              : `Family accounts require Owner approval before deleting anything. Send delete request for task "${deleteTaskTarget.title}" to the Owner?`
            : ''
        }
        confirmLabel={userRole === 'owner' ? 'Delete Task' : 'Send Delete Request'}
        destructive
        onConfirm={async () => {
          if (deleteTaskTarget) {
            setErr('');
            try {
              if (userRole !== 'owner' && onQueueApproval) {
                await onQueueApproval('delete_daily_task', deleteTaskTarget.id, {
                  taskId: deleteTaskTarget.id,
                  name: deleteTaskTarget.title,
                });
              } else {
                await onSaveTasks(ordered.filter((t) => t.id !== deleteTaskTarget.id).map((t, i) => ({ ...t, order: i })));
                if (editingId === deleteTaskTarget.id) resetForm();
              }
            } catch (error) {
              setErr(error instanceof Error ? error.message : 'Failed to delete task in Google Sheets.');
            }
          }
          setDeleteTaskTarget(null);
        }}
        onCancel={() => setDeleteTaskTarget(null)}
      />

      <ConfirmModal
        open={Boolean(pendingDuplicateTask)}
        tone="warn"
        title="Possible Duplicate Daily Task"
        message={
          pendingDuplicateTask
            ? `A daily work task with this title already exists:\n• ${pendingDuplicateTask.matches.slice(0, 3).join('\n• ')}\n\nSave this duplicate work item anyway?`
            : ''
        }
        confirmLabel="Save Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicateTask(null)}
        onConfirm={async () => {
          setPendingDuplicateTask(null);
          await executeSaveTask();
        }}
      />
    </div>
  );
}
