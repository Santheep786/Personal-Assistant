import React, { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  CloudUpload,
  Compass,
  CreditCard,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Landmark,
  List,
  Moon,
  PiggyBank,
  Plus,
  RotateCcw,
  Shield,
  ShoppingBasket,
  Sprout,
  Sun,
  Trash2,
  UserCheck,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type {
  BankAccountInfo,
  DeletedRecord,
  FamilyMemberProfile,
  LedgerSettings,
  LedgerState,
  PendingApproval,
  RecordVisibility,
  TabKey,
  Transaction,
  TransactionType,
  UserRole,
} from '../types/ledger';
import {
  DEFAULT_FAMILY_MODULES,
  EXPENSE_CATEGORIES,
  FAMILY_MODULE_OPTIONS,
  INCOME_CATEGORIES,
  normalizeAccessEmails,
} from '../lib/defaults';
import { fmtDateHuman, formatINR, uid } from '../lib/ledgerMath';
import { ConfirmModal, EmptyState, GoogleSignInButton, Panel, SectionHeading } from './ui';

// === 1. MORE HUB (Full Workspace Modules, Theme Toggle, Quick Add, Banks/FY Editor, CSV Export, Extended Clear) ===
export function MoreHubView({
  state,
  userRole,
  realUserRole,
  userEmail,
  allowedModules = null,
  previewUserEmail = '',
  onSetPreviewUser,
  googleTokenReady,
  offlineQueueCount,
  pendingCount = 0,
  theme = 'light',
  onToggleTheme,
  onQuickAdd,
  onSignInGoogle,
  onSignOutGoogle,
  onSyncPush,
  onSyncPull,
  onCreateSheet,
  onBackupDrive,
  onUpdateSettings,
  onImportFullBackup,
  onClearSection,
  goToTab,
}: {
  state: LedgerState;
  userRole: UserRole;
  realUserRole?: UserRole;
  userEmail: string;
  allowedModules?: Set<TabKey> | null;
  previewUserEmail?: string;
  onSetPreviewUser?: (email: string) => void;
  googleTokenReady: boolean;
  offlineQueueCount: number;
  pendingCount?: number;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onQuickAdd?: (text: string) => void;
  onSignInGoogle: () => void;
  onSignOutGoogle: () => void;
  onSyncPush: () => void;
  onSyncPull: () => void;
  onCreateSheet: () => void;
  onBackupDrive: () => void;
  onUpdateSettings: (next: LedgerSettings) => void;
  onImportFullBackup: (next: LedgerState) => void;
  onClearSection: (section: 'transactions' | 'loans' | 'reminders' | 'farm' | 'budgets' | 'portfolio') => void;
  goToTab: (tab: TabKey) => void;
}) {
  const [sheetIdInput, setSheetIdInput] = useState(state.settings.spreadsheetId || '');
  const [ownerEmailInput, setOwnerEmailInput] = useState(state.settings.ownerEmail || '');
  const [fyInput, setFyInput] = useState(String(state.settings.fyStartYear));
  const [newBankName, setNewBankName] = useState('');
  const [newAccessEmail, setNewAccessEmail] = useState('');
  const [accessError, setAccessError] = useState('');
  const [quickText, setQuickText] = useState('');
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    label: string;
    destructive?: boolean;
    run: () => void;
  } | null>(null);

  useEffect(() => {
    setSheetIdInput(state.settings.spreadsheetId || '');
    setOwnerEmailInput(state.settings.ownerEmail || '');
    setFyInput(String(state.settings.fyStartYear));
  }, [state.settings.spreadsheetId, state.settings.ownerEmail, state.settings.fyStartYear]);

  const authorizedFamilyEmails = normalizeAccessEmails([
    ...(state.settings.accessEmails || []),
    ...(state.settings.familyMembers || []).map((m) => m.email),
  ]).filter((e) => e !== state.settings.ownerEmail.trim().toLowerCase());
  const isRealOwner = (realUserRole ?? userRole) === 'owner';

  const navGroups: Array<{
    title: string;
    items: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }>; ownerOnly?: boolean; badge?: number }>;
  }> = [
    {
      title: 'Farm & Livestock',
      items: [
        { key: 'farm', label: 'Farm Entry', icon: Sprout },
        { key: 'animals', label: 'Animal Register', icon: Sprout },
        { key: 'hatching', label: 'Hatching Tracker', icon: Bell },
      ],
    },
    {
      title: 'Household Money',
      items: [
        { key: 'commonExpenses', label: 'Family & Farm Expenses', icon: List },
        { key: 'ownerExpenses', label: 'My Private Expenses', icon: List, ownerOnly: true },
        { key: 'transactions', label: 'Transaction Log', icon: List, ownerOnly: true },
        { key: 'groceryList', label: 'Grocery List', icon: ShoppingBasket },
        { key: 'loans', label: 'Loans', icon: Landmark },
        { key: 'cards', label: 'Credit Cards', icon: CreditCard, ownerOnly: true },
        { key: 'budgets', label: 'Budgets', icon: PiggyBank, ownerOnly: true },
        { key: 'reminders', label: 'Reminders', icon: Bell, ownerOnly: true },
        { key: 'insurance', label: 'Insurance', icon: Landmark, ownerOnly: true },
        { key: 'transport', label: 'Transportation', icon: Compass },
        { key: 'investments', label: 'Investments', icon: Landmark, ownerOnly: true },
        { key: 'familyMembers', label: 'Family Members', icon: Users, ownerOnly: true },
        { key: 'deletedRecords', label: 'Deleted Records', icon: Trash2, ownerOnly: true },
      ],
    },
    {
      title: 'Tools & Workspace',
      items: [
        { key: 'assist', label: 'Daily Assist', icon: Bell, ownerOnly: true },
        { key: 'dailyWork', label: 'Daily Work', icon: Check, ownerOnly: true },
        { key: 'planner', label: 'Weekly Planner', icon: List, ownerOnly: true },
        { key: 'import', label: 'Import Statement', icon: Plus, ownerOnly: true },
        { key: 'itos', label: 'Market Workspace', icon: Compass, ownerOnly: true },
        { key: 'notifications', label: 'Approvals & Alerts', icon: Bell, ownerOnly: true, badge: pendingCount },
      ],
    },
  ];

  const downloadBackup = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledger-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadTransactionsCsv = () => {
    const headers = ['Date', 'Type', 'Category', 'Subcategory', 'Payment Method', 'Amount', 'Visibility', 'Notes', 'Added By'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = state.transactions.map((t) =>
      [t.date, t.type, t.category, t.subcategory, t.paymentMethod, t.amount, t.visibility, t.notes, t.addedBy]
        .map(esc)
        .join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledger-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as LedgerState;
      if (parsed && Array.isArray(parsed.transactions)) {
        setConfirmAction({
          title: 'Restore Full JSON Backup?',
          message: `Replace current local workspace data with ${parsed.transactions.length} transactions from "${file.name}"?`,
          label: 'Restore Backup',
          run: () => onImportFullBackup(parsed),
        });
      }
    } catch {
      // ignore invalid JSON
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            Signed in: {userEmail || 'Local Household Mode'} · Role: {userRole === 'owner' ? 'Owner (Full Access)' : 'Family Member'}
            {offlineQueueCount > 0 ? ` · ${offlineQueueCount} queued changes` : ''}
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Workspace & Settings</h1>
        </div>
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-[#E7A83B]" /> : <Moon className="w-3.5 h-3.5 text-[#192231]" />}
            {theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          </button>
        )}
      </header>

      {/* Quick Add Natural Language Entry */}
      {onQuickAdd && (
        <Panel>
          <SectionHeading
            title="Quick Entry Shorthand"
            subtitle='Type something like "500 groceries cash" or "72000 salary icici" to log immediately'
            action={<Zap className="w-4 h-4 text-[#B87914]" />}
          />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!quickText.trim()) return;
              onQuickAdd(quickText.trim());
              setQuickText('');
            }}
            className="flex flex-wrap gap-2.5"
          >
            <input
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder='e.g. "450 vegetables upi" or "1800 fuel icici credit card"'
              className="flex-1 min-w-[240px] px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
            />
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]">
              Quick Add Transaction
            </button>
          </form>
        </Panel>
      )}

      {/* Navigation Directory */}
      <Panel>
        <SectionHeading title="All Ledger Modules" subtitle="Every section filtered accurately for your access level" />
        <div className="space-y-5">
          {navGroups.map((grp) => {
            const visibleItems = grp.items.filter(
              (item) =>
                userRole === 'owner' ||
                (allowedModules ? allowedModules.has(item.key) : !item.ownerOnly)
            );
            if (visibleItems.length === 0) return null;
            return (
              <div key={grp.title}>
                <h3 className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] uppercase tracking-wider mb-2.5">{grp.title}</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => goToTab(item.key)}
                        className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] hover:bg-[#EFE9DC] dark:hover:bg-[#223047] text-left text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] transition-colors"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Icon className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D] shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.badge && item.badge > 0 ? (
                          <span className="px-1.5 py-0.5 rounded bg-[#B83B3B] text-white font-mono-num text-[10px]">
                            {item.badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </Panel>

      {/* Google Sheets & Drive Integration */}
      <Panel>
        <SectionHeading
          title="Google Sheets & Drive Sync"
          subtitle="Connect your Google account to read/write your household spreadsheet and save Drive backups"
          action={<FileSpreadsheet className="w-4 h-4 text-[#2F6647]" />}
        />
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            {!googleTokenReady ? (
              <GoogleSignInButton onClick={onSignInGoogle} label="Connect Google Sheets" />
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      title: 'Pull Latest Data from Google Sheets?',
                      message: 'Load all tabs from your connected Google Spreadsheet into this workspace?',
                      label: 'Pull from Sheet',
                      run: onSyncPull,
                    })
                  }
                  className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
                >
                  Pull from Sheet
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      title: 'Push Workspace Changes to Google Sheets?',
                      message: 'Update your connected Google Spreadsheet with the current transactions, loans, budgets, farm records, and portfolio?',
                      label: 'Push to Sheet',
                      run: onSyncPush,
                    })
                  }
                  className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
                >
                  Push Changes to Sheet
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      title: 'Create New Ledger Spreadsheet?',
                      message: 'Create a brand-new Google Sheet pre-configured with all 14 Ledger tabs in your Google Drive?',
                      label: 'Create Spreadsheet',
                      run: onCreateSheet,
                    })
                  }
                  className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
                >
                  Create New Sheet
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      title: 'Upload JSON Backup to Google Drive?',
                      message: 'Save a full snapshot of your Ledger data to Google Drive?',
                      label: 'Save to Drive',
                      run: onBackupDrive,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
                >
                  <CloudUpload className="w-3.5 h-3.5" /> Backup to Drive
                </button>
                <button
                  type="button"
                  onClick={onSignOutGoogle}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold text-[#B83B3B] hover:bg-[#FCEAEA]"
                >
                  Sign Out
                </button>
              </>
            )}
          </div>

          {userRole === 'owner' && (
            <div className="space-y-4 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Google Spreadsheet ID</span>
                  <input
                    value={sheetIdInput}
                    onChange={(e) => setSheetIdInput(e.target.value)}
                    placeholder="Paste Google Sheet ID"
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Owner Email</span>
                  <input
                    type="email"
                    value={ownerEmailInput}
                    onChange={(e) => setOwnerEmailInput(e.target.value)}
                    placeholder="owner@gmail.com"
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Financial Year Start</span>
                  <input
                    type="number"
                    min="2020"
                    max="2040"
                    value={fyInput}
                    onChange={(e) => setFyInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...state.settings,
                    spreadsheetId: sheetIdInput.trim(),
                    ownerEmail: ownerEmailInput.trim() || state.settings.ownerEmail,
                    fyStartYear: Number(fyInput) || state.settings.fyStartYear,
                  })
                }
                className="px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold"
              >
                Save Settings
              </button>

              {/* Banks List Editor */}
              <div className="pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]">
                <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-2">Household Banks ({state.settings.banks.length})</span>
                <div className="flex flex-wrap gap-2 mb-2.5">
                  {state.settings.banks.map((b) => (
                    <span key={b} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-medium">
                      {b}
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({
                            title: `Remove Bank "${b}"?`,
                            message: `Please confirm: remove "${b}" from your household bank list? Existing transactions keep their bank name.`,
                            label: 'Remove Bank',
                            destructive: true,
                            run: () =>
                              onUpdateSettings({
                                ...state.settings,
                                banks: state.settings.banks.filter((x) => x !== b),
                              }),
                          })
                        }
                        className="text-[#535E70] hover:text-[#B83B3B]"
                        aria-label={`Remove ${b}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-2 max-w-sm">
                  <input
                    value={newBankName}
                    onChange={(e) => setNewBankName(e.target.value)}
                    placeholder="Add bank (e.g. Axis Bank)"
                    className="flex-1 px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = newBankName.trim();
                      if (!trimmed || state.settings.banks.includes(trimmed)) return;
                      onUpdateSettings({ ...state.settings, banks: [...state.settings.banks, trimmed] });
                      setNewBankName('');
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold"
                  >
                    Add Bank
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </Panel>

      {/* User-Based Access Control Panel (Owner) */}
      {isRealOwner && (
        <Panel>
          <SectionHeading
            title="User-Based Access & Permissions"
            subtitle="Control which Google accounts can open this workspace, customize per-user modules, or preview a user's view"
            action={<Shield className="w-4 h-4 text-[#2F6647]" />}
          />
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-3.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">Primary Owner Account</span>
                  <span className="text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D]">Full Access</span>
                </div>
                <div className="text-sm font-semibold font-mono-num text-[#192231] dark:text-[#EEF2F7]">
                  {state.settings.ownerEmail}
                </div>
                <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                  Sees private &ldquo;Only me&rdquo; entries, manages approvals, backups, investments, and user access.
                </p>
              </div>

              <div className="p-3.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">Preview As User</span>
                  {previewUserEmail && onSetPreviewUser ? (
                    <button
                      type="button"
                      onClick={() => onSetPreviewUser('')}
                      className="text-xs font-semibold text-[#B83B3B] hover:underline"
                    >
                      Exit Preview
                    </button>
                  ) : null}
                </div>
                {onSetPreviewUser ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Preview workspace as user"
                      value={previewUserEmail}
                      onChange={(e) => onSetPreviewUser(e.target.value)}
                      className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                    >
                      <option value="">Owner Mode ({state.settings.ownerEmail})</option>
                      {authorizedFamilyEmails.map((em) => {
                        const member = state.settings.familyMembers.find(
                          (m) => m.email.trim().toLowerCase() === em
                        );
                        return (
                          <option key={em} value={em}>
                            {member ? `${member.name} (${em})` : `${em} (Family Access)`}
                          </option>
                        );
                      })}
                    </select>
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                      <Eye className="w-3.5 h-3.5" />
                      {previewUserEmail ? 'Restricted view active' : 'Full owner view'}
                    </span>
                  </div>
                ) : null}
              </div>
            </div>

            {userRole === 'owner' && (
              <div className="space-y-3 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                    Authorized Family &amp; User Emails ({authorizedFamilyEmails.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => goToTab('familyMembers')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2F6647] hover:underline"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Configure Per-User Module Permissions
                  </button>
                </div>

                {authorizedFamilyEmails.length === 0 ? (
                  <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                    No additional user emails authorized yet. Any other Google account attempting to sign in will be blocked.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {authorizedFamilyEmails.map((em) => {
                      const linkedMember = state.settings.familyMembers.find(
                        (m) => m.email.trim().toLowerCase() === em
                      );
                      const modCount = linkedMember?.allowedModules?.length || DEFAULT_FAMILY_MODULES.length;
                      return (
                        <span
                          key={em}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
                        >
                          <span className="font-medium text-[#192231] dark:text-[#EEF2F7]">
                            {linkedMember ? `${linkedMember.name} · ` : ''}
                            <span className="font-mono-num">{em}</span>
                          </span>
                          <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                            ({modCount} tabs)
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmAction({
                                title: `Revoke Access for ${em}?`,
                                message: `Please confirm: revoke workspace login permission for ${em}?`,
                                label: 'Revoke Access',
                                destructive: true,
                                run: () => {
                                  const nextAccess = (state.settings.accessEmails || []).filter(
                                    (x) => x.trim().toLowerCase() !== em
                                  );
                                  const nextMembers = (state.settings.familyMembers || []).map((m) =>
                                    m.email.trim().toLowerCase() === em ? { ...m, email: '' } : m
                                  );
                                  onUpdateSettings({
                                    ...state.settings,
                                    accessEmails: nextAccess,
                                    familyMembers: nextMembers,
                                  });
                                },
                              })
                            }
                            className="text-[#535E70] hover:text-[#B83B3B]"
                            aria-label={`Revoke access for ${em}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = newAccessEmail.trim().toLowerCase();
                    if (!clean || !clean.includes('@') || !clean.includes('.')) {
                      setAccessError('Enter a valid Gmail / Google Workspace email address.');
                      return;
                    }
                    if (clean === state.settings.ownerEmail.trim().toLowerCase()) {
                      setAccessError('This email is already the primary Owner.');
                      return;
                    }
                    setAccessError('');
                    const nextAccess = normalizeAccessEmails([...(state.settings.accessEmails || []), clean]);
                    onUpdateSettings({ ...state.settings, accessEmails: nextAccess });
                    setNewAccessEmail('');
                  }}
                  className="flex flex-wrap gap-2 max-w-lg"
                >
                  <input
                    type="email"
                    value={newAccessEmail}
                    onChange={(e) => {
                      setNewAccessEmail(e.target.value);
                      if (accessError) setAccessError('');
                    }}
                    placeholder="Authorize Google email (e.g. family@gmail.com)"
                    className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
                  >
                    Grant Access
                  </button>
                </form>
                {accessError ? <p className="text-xs font-medium text-[#B83B3B]">{accessError}</p> : null}
              </div>
            )}
          </div>
        </Panel>
      )}

      {/* Sibling Panels: Backup Data & Danger Zone */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Panel>
          <SectionHeading title="Backup & Export" subtitle="Download JSON backup, CSV transactions, or restore snapshot" />
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={downloadBackup}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
            >
              <Download className="w-3.5 h-3.5" />
              Backup JSON
            </button>
            <button
              type="button"
              onClick={downloadTransactionsCsv}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Transactions CSV
            </button>
            {userRole === 'owner' && (
              <label className="cursor-pointer inline-flex items-center px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold">
                Restore Backup JSON
                <input type="file" accept=".json" onChange={handleRestoreFile} className="hidden" />
              </label>
            )}
          </div>
        </Panel>

        {userRole === 'owner' && (
          <Panel>
            <SectionHeading title="Danger Zone" subtitle="Selectively clear a workspace section (download a backup first)" />
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['transactions', 'Clear Transactions'],
                  ['loans', 'Clear Loans'],
                  ['reminders', 'Clear Reminders'],
                  ['budgets', 'Clear Budgets'],
                  ['portfolio', 'Clear Investments'],
                  ['farm', 'Clear Farm Logs'],
                ] as const
              ).map(([sec, label]) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      title: `${label}?`,
                      message: `This permanently clears all ${sec} records from your active workspace. Make sure you downloaded a backup first.`,
                      label: 'Clear Section',
                      destructive: true,
                      run: () => onClearSection(sec),
                    })
                  }
                  className="px-3 py-2 rounded-lg border border-[#B83B3B]/30 text-[#B83B3B] text-xs font-semibold hover:bg-[#FCEAEA]"
                >
                  {label}
                </button>
              ))}
            </div>
          </Panel>
        )}
      </div>

      <ConfirmModal
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        message={confirmAction?.message || ''}
        confirmLabel={confirmAction?.label || 'Confirm'}
        destructive={confirmAction?.destructive}
        onConfirm={() => {
          confirmAction?.run();
          setConfirmAction(null);
        }}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}

// === 2. FAMILY MEMBERS & OWNER PROFILE VIEW ===
export function FamilyMembersView({
  settings,
  onSaveSettings,
}: {
  settings: LedgerSettings;
  onSaveSettings: (next: LedgerSettings) => void;
}) {
  // Owner Profile state
  const [ownerName, setOwnerName] = useState(settings.ownerProfile.name || '');
  const [ownerBirthday, setOwnerBirthday] = useState(settings.ownerProfile.birthday || '');
  const [ownerMobile1, setOwnerMobile1] = useState(settings.ownerProfile.mobile1 || settings.ownerProfile.mobile || '');
  const [ownerMobile2, setOwnerMobile2] = useState(settings.ownerProfile.mobile2 || '');
  const [ownerBanks, setOwnerBanks] = useState<BankAccountInfo[]>(settings.ownerProfile.bankAccounts || []);

  // Family Member form state
  const [editingMemberId, setEditingMemberId] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [relationship, setRelationship] = useState('Spouse');
  const [birthday, setBirthday] = useState('');
  const [mobile1, setMobile1] = useState('');
  const [mobile2, setMobile2] = useState('');
  const [memberBanks, setMemberBanks] = useState<BankAccountInfo[]>([]);
  const [allowedModules, setAllowedModules] = useState<TabKey[]>(DEFAULT_FAMILY_MODULES);
  const [deleteTarget, setDeleteTarget] = useState<FamilyMemberProfile | null>(null);

  const resetMemberForm = () => {
    setEditingMemberId('');
    setName('');
    setEmail('');
    setRelationship('Spouse');
    setBirthday('');
    setMobile1('');
    setMobile2('');
    setMemberBanks([]);
    setAllowedModules(DEFAULT_FAMILY_MODULES);
  };

  const toggleModule = (modKey: TabKey) => {
    if (modKey === 'dashboard' || modKey === 'more') return; // always required
    setAllowedModules((prev) =>
      prev.includes(modKey) ? prev.filter((k) => k !== modKey) : [...prev, modKey]
    );
  };

  const renderBankRepeater = (list: BankAccountInfo[], setList: (next: BankAccountInfo[]) => void) => (
    <div className="space-y-2 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">Bank Accounts ({list.length})</span>
        <button
          type="button"
          onClick={() => setList([...list, { bankName: '', accountNumber: '', ifsc: '', accountType: 'Savings' }])}
          className="text-xs font-semibold text-[#2F6647] hover:underline"
        >
          + Add Bank Account
        </button>
      </div>
      {list.map((acc, i) => (
        <div key={i} className="grid grid-cols-2 gap-2 p-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]">
          <input
            value={acc.bankName}
            onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, bankName: e.target.value } : x)))}
            placeholder="Bank name"
            className="px-2 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
          />
          <input
            value={acc.accountNumber}
            onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, accountNumber: e.target.value } : x)))}
            placeholder="Account No."
            className="px-2 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
          />
          <input
            value={acc.ifsc}
            onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, ifsc: e.target.value.toUpperCase() } : x)))}
            placeholder="IFSC Code"
            className="px-2 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs uppercase"
          />
          <div className="flex gap-1">
            <select
              value={acc.accountType}
              onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, accountType: e.target.value } : x)))}
              className="flex-1 px-2 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
            >
              <option value="Savings">Savings</option>
              <option value="Current">Current</option>
              <option value="Salary">Salary</option>
              <option value="Joint">Joint</option>
            </select>
            <button
              type="button"
              onClick={() => setList(list.filter((_, j) => j !== i))}
              className="px-2 text-[#B83B3B] hover:bg-[#FCEAEA] rounded"
              aria-label="Remove account"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Owner Profile, Household Directory & Multi-Bank Accounts</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Family Members</h1>
      </header>

      {/* Owner Profile Panel */}
      <Panel>
        <SectionHeading title="My Profile (Owner)" subtitle={settings.ownerEmail} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSaveSettings({
              ...settings,
              ownerProfile: {
                ...settings.ownerProfile,
                name: ownerName.trim() || 'Household Owner',
                email: settings.ownerEmail,
                birthday: ownerBirthday,
                mobile: ownerMobile1.trim(),
                mobile1: ownerMobile1.trim(),
                mobile2: ownerMobile2.trim(),
                bankAccounts: ownerBanks.filter((b) => b.bankName.trim() || b.accountNumber.trim()),
              },
            });
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Your Name" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
            <input type="date" value={ownerBirthday} onChange={(e) => setOwnerBirthday(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input value={ownerMobile1} onChange={(e) => setOwnerMobile1(e.target.value)} placeholder="Mobile 1" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input value={ownerMobile2} onChange={(e) => setOwnerMobile2(e.target.value)} placeholder="Mobile 2 (optional)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
          </div>
          {renderBankRepeater(ownerBanks, setOwnerBanks)}
          <div className="flex justify-end">
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold">
              Save Owner Profile
            </button>
          </div>
        </form>
      </Panel>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel className="lg:col-span-2">
          <SectionHeading title={`Saved Profiles (${settings.familyMembers.length})`} />
          {settings.familyMembers.length === 0 ? (
            <EmptyState title="No family members added" description="Add family members so they can access Loans, Transport, Grocery List, and Farm entries using their Google account." />
          ) : (
            <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
              {settings.familyMembers.map((m: FamilyMemberProfile) => (
                <div key={m.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">{m.name} · {m.relationship}</div>
                    <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                      {m.email || 'No email'}
                      {m.mobile1 ? ` · ${m.mobile1}` : ''}
                      {m.mobile2 ? ` / ${m.mobile2}` : ''}
                      {m.birthday ? ` · DOB ${fmtDateHuman(m.birthday)}` : ''}
                    </div>
                    {m.bankAccounts?.length > 0 && (
                      <div className="text-xs text-[#2F6647] dark:text-[#57B67D] mt-0.5 font-mono-num">
                        {m.bankAccounts.map((b) => `${b.bankName}${b.accountNumber ? ` (${b.accountNumber})` : ''}`).join(' · ')}
                      </div>
                    )}
                    <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1">
                      Access ({(m.allowedModules?.length ? m.allowedModules : DEFAULT_FAMILY_MODULES).length} modules):{' '}
                      {(m.allowedModules?.length ? m.allowedModules : DEFAULT_FAMILY_MODULES)
                        .map((k) => FAMILY_MODULE_OPTIONS.find((opt) => opt.key === k)?.label || k)
                        .join(', ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMemberId(m.id);
                        setName(m.name);
                        setEmail(m.email);
                        setRelationship(m.relationship);
                        setBirthday(m.birthday || '');
                        setMobile1(m.mobile1 || '');
                        setMobile2(m.mobile2 || '');
                        setMemberBanks(m.bankAccounts || []);
                        setAllowedModules(
                          m.allowedModules?.length ? m.allowedModules : DEFAULT_FAMILY_MODULES
                        );
                      }}
                      className="p-1.5 text-[#535E70] hover:text-[#192231] dark:hover:text-white"
                      aria-label="Edit member"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(m)}
                      className="p-1.5 text-[#535E70] hover:text-[#B83B3B]"
                      aria-label="Delete member"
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
          <SectionHeading title={editingMemberId ? 'Edit Family Member' : 'Add Family Member'} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              const cleanEmail = email.trim().toLowerCase();
              const normalizedMods = Array.from(new Set<TabKey>(['dashboard', 'more', ...allowedModules]));
              const profile: FamilyMemberProfile = {
                id: editingMemberId || uid(),
                name: name.trim(),
                email: cleanEmail,
                relationship: relationship.trim() || 'Family',
                birthday: birthday || undefined,
                mobile1: mobile1.trim() || undefined,
                mobile2: mobile2.trim() || undefined,
                bankAccounts: memberBanks.filter((b) => b.bankName.trim() || b.accountNumber.trim()),
                allowedModules: normalizedMods,
              };
              const prevEmail = editingMemberId
                ? settings.familyMembers.find((x) => x.id === editingMemberId)?.email.trim().toLowerCase()
                : '';
              const nextMembers = editingMemberId
                ? settings.familyMembers.map((x) => (x.id === editingMemberId ? profile : x))
                : [...settings.familyMembers, profile];
              const nextEmails = normalizeAccessEmails([
                ...(settings.accessEmails || []).filter((em) => !prevEmail || em.trim().toLowerCase() !== prevEmail),
                ...(cleanEmail ? [cleanEmail] : []),
              ]);
              onSaveSettings({
                ...settings,
                familyMembers: nextMembers,
                accessEmails: nextEmails,
              });
              resetMemberForm();
            }}
            className="space-y-3"
          >
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Google Email" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
            <div className="grid grid-cols-2 gap-2">
              <input value={relationship} onChange={(e) => setRelationship(e.target.value)} placeholder="Relationship" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
              <input type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input value={mobile1} onChange={(e) => setMobile1(e.target.value)} placeholder="Mobile 1" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
              <input value={mobile2} onChange={(e) => setMobile2(e.target.value)} placeholder="Mobile 2" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            </div>

            <div className="space-y-2 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                  Allowed Sections ({allowedModules.length})
                </span>
                <button
                  type="button"
                  onClick={() => setAllowedModules(DEFAULT_FAMILY_MODULES)}
                  className="text-[11px] font-semibold text-[#2F6647] hover:underline"
                >
                  Reset Standard
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-1">
                {FAMILY_MODULE_OPTIONS.map((opt) => {
                  const checked = allowedModules.includes(opt.key);
                  const locked = opt.key === 'dashboard' || opt.key === 'more';
                  return (
                    <label
                      key={opt.key}
                      className={`flex items-center gap-1.5 px-2 py-1.5 rounded border text-[11px] cursor-pointer ${
                        checked
                          ? 'border-[#2F6647]/40 bg-[#E9F3ED]/60 dark:bg-[#1D3226] text-[#192231] dark:text-[#EEF2F7]'
                          : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]'
                      } ${locked ? 'opacity-75 cursor-not-allowed' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={locked}
                        onChange={() => toggleModule(opt.key)}
                        className="accent-[#2F6647]"
                      />
                      <span className="truncate">{opt.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {renderBankRepeater(memberBanks, setMemberBanks)}
            <div className="flex gap-2">
              <button type="submit" className="flex-1 py-2.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold">
                {editingMemberId ? 'Save Updates' : 'Save Member'}
              </button>
              {editingMemberId && (
                <button type="button" onClick={resetMemberForm} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold">
                  Cancel
                </button>
              )}
            </div>
          </form>
        </Panel>
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Remove Family Member?"
        message={deleteTarget ? `Remove "${deleteTarget.name}" (${deleteTarget.email || 'no email'}) from your Household Directory and revoke access?` : ''}
        confirmLabel="Approve Delete"
        destructive
        onConfirm={() => {
          if (deleteTarget) {
            onSaveSettings({
              ...settings,
              familyMembers: settings.familyMembers.filter((x) => x.id !== deleteTarget.id),
              accessEmails: settings.accessEmails.filter((e) => e !== deleteTarget.email),
            });
          }
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

// === 3. DELETED RECORDS ARCHIVE ===
export function DeletedRecordsView({
  records,
  onRestoreRecord,
}: {
  records: DeletedRecord[];
  onRestoreRecord: (record: DeletedRecord) => void;
}) {
  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Audit & Recovery Archive</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Deleted Records</h1>
      </header>
      <Panel>
        <SectionHeading title={`Archived Items (${records.length})`} />
        {records.length === 0 ? (
          <EmptyState title="Archive is empty" description="Deleted transactions and loans are safely stored here so they can be restored anytime." />
        ) : (
          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
            {records.map((rec) => {
              let summary = rec.entityType;
              try {
                const snap = JSON.parse(rec.recordSnapshot) as { category?: string; name?: string; amount?: number };
                summary = `${rec.entityType}: ${snap.category || snap.name || rec.id}`;
              } catch {
                // keep default
              }
              return (
                <div key={rec.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">{summary}</div>
                    <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                      Deleted {fmtDateHuman(rec.deletedAt)} by {rec.deletedBy || 'Owner'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRestoreRecord(rec)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Restore
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}

// === 4. NOTIFICATIONS, OWNER APPROVAL QUEUE & PWA INSTALL ===
export function NotificationsView({
  state,
  userRole = 'owner',
  onUpdateAndApproveTx,
  onRejectTx,
  onResolvePendingApproval,
}: {
  state?: LedgerState;
  userRole?: UserRole;
  onUpdateAndApproveTx?: (txId: string, patch: Partial<Transaction>) => void;
  onRejectTx?: (txId: string) => void;
  onResolvePendingApproval?: (approval: PendingApproval, approve: boolean) => void;
}) {
  const [perm, setPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [txEdits, setTxEdits] = useState<Record<string, { type: TransactionType; visibility: RecordVisibility; category: string }>>({});

  const pendingTxs = (state?.transactions || []).filter((t) => t.approvalStatus === 'pending');
  const pendingQueue = (state?.pendingApprovals || []).filter((a) => a.status === 'pending');

  const requestPerm = async () => {
    if (typeof Notification === 'undefined') return;
    const res = await Notification.requestPermission();
    setPerm(res);
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Owner Approval Queue, Alerts & Progressive Web App Setup</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Approvals & Notifications</h1>
      </header>

      {userRole === 'owner' && (
        <Panel>
          <SectionHeading
            title={`Owner Approval Queue (${pendingTxs.length + pendingQueue.length})`}
            subtitle="Review family member transaction submissions (with inline Type/Visibility/Category edits) and loan/insurance/investment requests"
          />
          {pendingTxs.length === 0 && pendingQueue.length === 0 ? (
            <EmptyState
              title="No pending family approvals"
              description="When family members submit expenses, loan requests, or policy changes, they appear here for your review."
            />
          ) : (
            <div className="space-y-4">
              {pendingTxs.map((tx) => {
                const draft = txEdits[tx.id] || {
                  type: tx.type,
                  visibility: tx.visibility,
                  category: tx.category,
                };
                const cats = draft.type === 'Income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
                return (
                  <div key={tx.id} className="p-3.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          {tx.subcategory || tx.category} · {formatINR(tx.amount)}
                        </span>
                        <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                          Submitted by {tx.addedBy} on {fmtDateHuman(tx.date)} {tx.notes ? `· "${tx.notes}"` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                      <select
                        value={draft.type}
                        onChange={(e) => setTxEdits({ ...txEdits, [tx.id]: { ...draft, type: e.target.value as TransactionType } })}
                        className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B]"
                      >
                        {(['Expense', 'Income', 'Investment', 'Loan Payment', 'Transfer'] as const).map((tp) => (
                          <option key={tp} value={tp}>{tp}</option>
                        ))}
                      </select>
                      <select
                        value={draft.category}
                        onChange={(e) => setTxEdits({ ...txEdits, [tx.id]: { ...draft, category: e.target.value } })}
                        className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B]"
                      >
                        {[draft.category, ...cats.filter((c) => c !== draft.category)].map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <select
                        value={draft.visibility}
                        onChange={(e) => setTxEdits({ ...txEdits, [tx.id]: { ...draft, visibility: e.target.value as RecordVisibility } })}
                        className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B]"
                      >
                        <option value="Household">Household</option>
                        <option value="Only me">Only me</option>
                      </select>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => onRejectTx?.(tx.id)}
                        className="px-3 py-1.5 rounded border border-[#B83B3B]/40 text-xs font-semibold text-[#B83B3B]"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateAndApproveTx?.(tx.id, draft)}
                        className="px-4 py-1.5 rounded bg-[#2F6647] text-white text-xs font-semibold"
                      >
                        Approve & Save
                      </button>
                    </div>
                  </div>
                );
              })}

              {pendingQueue.map((item) => {
                let parsed: Record<string, unknown> = {};
                try {
                  parsed = JSON.parse(item.payload) as Record<string, unknown>;
                } catch {
                  // ignore
                }
                const rawAction = String(parsed.action || 'Request');
                const actionLabels: Record<string, string> = {
                  add_loan: 'Add Loan Request',
                  update_loan: 'Edit Loan Request',
                  foreclose_loan: 'Foreclose Loan Request',
                  delete_loan: 'Delete Loan Request',
                  delete_transaction: 'Delete Transaction Request',
                  delete_budget: 'Delete Budget Request',
                  delete_reminder: 'Delete Reminder Request',
                  delete_insurance: 'Delete Insurance Policy Request',
                  delete_transport: 'Delete Transport Booking Request',
                  delete_milk_user: 'Delete Milk User Request',
                  delete_hatching: 'Delete Egg Batch Request',
                  delete_grocery: 'Delete Grocery Item Request',
                  delete_daily_task: 'Delete Daily Work Task Request',
                };
                const actionLabel = actionLabels[rawAction] || rawAction;
                const isDeleteReq = rawAction.startsWith('delete_');
                const detail = String(parsed.name || parsed.loanName || parsed.provider || parsed.symbol || item.target_id);
                return (
                  <div key={item.id} className="p-3.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {actionLabel}: {detail}
                      </div>
                      <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                        Requested by {item.submitted_by} on {fmtDateHuman(item.submitted_at)}
                        {isDeleteReq ? ' · Requires Owner Approval to Delete' : ''}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => onResolvePendingApproval?.(item, false)}
                        className="px-3 py-1.5 rounded border border-[#B83B3B]/40 text-xs font-semibold text-[#B83B3B]"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        onClick={() => onResolvePendingApproval?.(item, true)}
                        className={`px-4 py-1.5 rounded text-white text-xs font-semibold ${
                          isDeleteReq ? 'bg-[#B83B3B] hover:bg-[#9C2F2F]' : 'bg-[#2F6647] hover:bg-[#255239]'
                        }`}
                      >
                        {isDeleteReq ? 'Approve Delete' : 'Approve & Apply'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Panel>
          <SectionHeading title="Browser Notification Permission" subtitle={`Current status: ${perm}`} />
          <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] leading-relaxed mb-4">
            Local alerts remind you of due EMIs and household bills while Ledger is open. Enable browser permission below.
          </p>
          <button
            type="button"
            onClick={requestPerm}
            disabled={perm === 'granted' || perm === 'unsupported'}
            className="px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60"
          >
            {perm === 'granted' ? 'Notifications Enabled' : 'Enable Notifications'}
          </button>
        </Panel>
        <Panel>
          <SectionHeading title="Install Ledger on Mobile" subtitle="Works offline via Service Worker & IndexedDB" />
          <div className="space-y-2 text-xs text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">
            <p><strong className="text-[#192231] dark:text-[#EEF2F7]">iPhone Safari:</strong> Tap the Share icon, then choose <strong>Add to Home Screen</strong>.</p>
            <p><strong className="text-[#192231] dark:text-[#EEF2F7]">Android Chrome:</strong> Open the browser menu and tap <strong>Install app</strong>.</p>
          </div>
        </Panel>
      </div>
    </div>
  );
}
