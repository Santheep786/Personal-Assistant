import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Car,
  Check,
  CheckCircle2,
  ChevronRight,
  CloudUpload,
  Compass,
  CreditCard,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Landmark,
  List,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Shield,
  ShoppingBasket,
  Sprout,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  AutoExpenseAccess,
  BankAccountInfo,
  CardConfig,
  DeletedRecord,
  FamilyMemberProfile,
  InsurancePolicy,
  LedgerSettings,
  LedgerState,
  PendingApproval,
  RecordVisibility,
  SyncAuditReport,
  TabKey,
  Transaction,
  TransactionType,
  UserRole,
  VehicleInfo,
  VehicleServiceRecord,
} from '../types/ledger';
import {
  DEFAULT_FAMILY_MODULES,
  EXPENSE_CATEGORIES,
  FAMILY_MODULE_OPTIONS,
  getUserAutoExpenseAccess,
  INCOME_CATEGORIES,
  normalizeAccessEmails,
  ownerDisplayName,
} from '../lib/defaults';
import {
  categoriesFor,
  csvSafeCell,
  fmtDateHuman,
  formatINR,
  todayISO,
  uid,
} from '../lib/ledgerMath';
import { DEFAULT_GOOGLE_OAUTH_CLIENT_ID, getAuthDiagnostics } from '../lib/firebaseAuth';
import { extractAutoDetectTag, stripAutoDetectTag } from '../lib/gmailExpenseScanner';
import { extractSpreadsheetId, type DriveSpreadsheetInfo } from '../lib/googleSheets';
import {
  describeTransactionMatch,
  findDuplicateFamilyMember,
  findDuplicateTransactions,
} from '../lib/duplicateCheck';
import { ConfirmModal, DuplicateWarningBanner, EmptyState, GoogleSignInButton, Panel, SectionHeading } from './ui';

const BANK_PROVIDER_OPTIONS = [
  'SBI',
  'HDFC Bank',
  'ICICI Bank',
  'Axis Bank',
  'Kotak Mahindra Bank',
  'Canara Bank',
  'Indian Bank',
  'Bank of Baroda',
  'Union Bank of India',
  'Punjab National Bank',
  'Indian Overseas Bank',
  'IDFC FIRST Bank',
  'IndusInd Bank',
  'Federal Bank',
  'Karur Vysya Bank',
  'Tamilnad Mercantile Bank',
  'City Union Bank',
  'Yes Bank',
  'RBL Bank',
] as const;

const INSURANCE_PROVIDER_OPTIONS = [
  'HDFC Ergo',
  'ICICI Lombard',
  'Bajaj Allianz',
  'Tata AIG',
  'New India Assurance',
  'United India Insurance',
  'National Insurance',
  'Oriental Insurance',
  'SBI General',
  'Reliance General',
  'Digit Insurance',
  'Acko',
  'Cholamandalam MS',
  'IFFCO Tokio',
  'Royal Sundaram',
  'Future Generali',
  'Star Health',
  'Niva Bupa',
  'Care Health',
  'LIC',
  'HDFC Life',
  'ICICI Prudential',
  'SBI Life',
  'Max Life',
] as const;

const FASTAG_PROVIDER_OPTIONS = [
  'ICICI Bank',
  'HDFC Bank',
  'SBI',
  'Axis Bank',
  'Kotak Mahindra Bank',
  'IDFC FIRST Bank',
  'Airtel Payments Bank',
  'Paytm / NHAI',
  'Bank of Baroda',
  'IndusInd Bank',
  'Federal Bank',
  'Canara Bank',
  'Union Bank of India',
  'Punjab National Bank',
  'Equitas Small Finance Bank',
] as const;

const VEHICLE_SERVICE_TYPE_OPTIONS = [
  '1st Free Service',
  '2nd Free Service',
  '3rd Free Service',
  'Periodic / Annual Service',
  'Paid General Service',
  'Oil & Filter Change',
  'General Checkup',
  'Wheel Alignment & Balancing',
  'Brake / Clutch Service',
  'Battery Replacement',
  'Tyre Change',
  'AC Service',
  'Body / Accidental Repair',
  'Washing & Detailing',
] as const;

const VEHICLE_YEAR_OPTIONS = Array.from({ length: 38 }, (_, idx) =>
  String(new Date().getFullYear() + 1 - idx)
);

function SelectWithCustom({
  value,
  onChange,
  options,
  placeholder,
  customPlaceholder = 'Enter custom value...',
  className = '',
  selectClassName = '',
}: {
  value: string;
  onChange: (next: string) => void;
  options: readonly string[];
  placeholder: string;
  customPlaceholder?: string;
  className?: string;
  selectClassName?: string;
}) {
  const isPreset = value !== '' && options.includes(value);
  const [customMode, setCustomMode] = useState(() => value !== '' && !options.includes(value));

  useEffect(() => {
    if (value !== '' && !options.includes(value)) {
      setCustomMode(true);
    } else if (value !== '' && options.includes(value)) {
      setCustomMode(false);
    }
  }, [value, options]);

  const selectValue = customMode ? '__other__' : isPreset ? value : '';

  return (
    <div className={`space-y-1.5 ${className}`}>
      <select
        value={selectValue}
        onChange={(e) => {
          const picked = e.target.value;
          if (picked === '__other__') {
            setCustomMode(true);
            if (isPreset) onChange('');
          } else {
            setCustomMode(false);
            onChange(picked);
          }
        }}
        className={`w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs ${selectClassName}`}
      >
        <option value="">{placeholder}</option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
        <option value="__other__">Other (Custom)...</option>
      </select>
      {customMode && (
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={customPlaceholder}
          className="w-full px-2.5 py-1.5 rounded border border-[#2F6647]/40 dark:border-[#57B67D]/40 bg-white dark:bg-[#131C2B] text-xs"
        />
      )}
    </div>
  );
}

// === 1. MORE HUB & SETTINGS VIEW TYPES ===
export type MoreHubProps = {
  state: LedgerState;
  userRole: UserRole;
  realUserRole?: UserRole;
  userEmail: string;
  allowedModules?: Set<TabKey> | null;
  previewUserEmail?: string;
  onSetPreviewUser?: (email: string) => void;
  googleTokenReady: boolean;
  sheetConnectError?: string;
  availableSheets?: DriveSpreadsheetInfo[];
  syncAudit?: SyncAuditReport | null;
  sheetBusy?: boolean;
  offlineQueueCount: number;
  onRetryOfflineSync?: () => Promise<void> | void;
  pendingCount?: number;
  onSignInGoogle: (mode?: 'auto' | 'gis' | 'firebase') => Promise<void> | void;
  onUpdateOAuthClientId?: (clientId: string) => void;
  onSignOutGoogle: () => void;
  onSyncPush: () => Promise<void> | void;
  onSyncPull: () => Promise<void> | void;
  onAuditSync?: () => Promise<SyncAuditReport | null> | void;
  onReconcileSyncAll?: () => Promise<void> | void;
  onLinkSpreadsheet?: (sheetId: string) => Promise<void> | void;
  onCreateSheet: () => Promise<void> | void;
  onRefreshSheets?: () => Promise<void> | void;
  onBackupDrive: () => Promise<void> | void;
  onUpdateSettings: (next: LedgerSettings) => Promise<void> | void;
  onImportFullBackup: (next: LedgerState) => Promise<void> | void;
  onClearSection: (section: 'transactions' | 'loans' | 'reminders' | 'farm' | 'budgets' | 'portfolio') => Promise<void> | void;
  goToTab: (tab: TabKey) => void;
};

// === 1A. MORE HUB (Workspace Modules Directory & Tools) ===
export function MoreHubView({
  state,
  userRole,
  userEmail,
  allowedModules = null,
  pendingCount = 0,
  googleTokenReady,
  syncAudit = null,
  goToTab,
}: MoreHubProps) {
  const ownerLabel = ownerDisplayName(state.settings);
  const currentFamilyMember = (state.settings.familyMembers || []).find(
    (m) => m.email.trim().toLowerCase() === (userEmail || '').trim().toLowerCase()
  );

  const navGroups: Array<{
    title: string;
    items: Array<{
      id?: string;
      key: TabKey;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      ownerOnly?: boolean;
      badge?: number;
      onClick?: () => void;
    }>;
  }> = [
    {
      title: 'Farm & Livestock',
      items: [
        {
          id: 'farm-register',
          key:
            userRole === 'owner' || !allowedModules || allowedModules.has('farm')
              ? 'farm'
              : allowedModules.has('animals')
                ? 'animals'
                : 'hatching',
          label: 'Farm Register',
          icon: Sprout,
        },
      ],
    },
    {
      title: 'Household Money',
      items: [
        { key: 'groceryList', label: 'Grocery List', icon: ShoppingBasket },
        { key: 'loans', label: 'Loans', icon: Landmark },
        { key: 'reminders', label: 'Reminders', icon: Bell, ownerOnly: true },
        { key: 'transport', label: 'Transportation', icon: Compass },
        { key: 'investments', label: 'Investments', icon: Landmark, ownerOnly: true },
        { key: 'deletedRecords', label: 'Deleted Records', icon: Trash2, ownerOnly: true },
      ],
    },
    {
      title: 'Tools & Workspace',
      items: [
        {
          id: 'tools-expenses',
          key:
            userRole === 'owner'
              ? 'transactions'
              : !allowedModules || allowedModules.has('commonExpenses')
                ? 'commonExpenses'
                : 'transactions',
          label: 'Expenses',
          icon: List,
        },
        {
          id: 'tools-auto-tracker',
          key: 'autoTracker',
          label: 'Messages & Gmail Tracker',
          icon: Mail,
        },
        { key: 'assist', label: 'Daily Assist', icon: Bell, ownerOnly: true },
        { key: 'dailyWork', label: 'Daily Work', icon: Check, ownerOnly: true },
        { key: 'planner', label: 'Weekly Diet & Workout', icon: List, ownerOnly: true },
        { key: 'import', label: 'Import Statement', icon: Plus, ownerOnly: true },
        { key: 'market', label: 'Market Workspace', icon: Compass, ownerOnly: true },
        { key: 'notifications', label: 'Approvals & Alerts', icon: Bell, ownerOnly: true, badge: pendingCount },
        { id: 'tools-settings', key: 'settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            Signed in: {userEmail || 'Not signed in (Google Sheets required)'} · Account: {userRole === 'owner' ? `${ownerLabel} (Full Access)` : currentFamilyMember?.name?.trim() || 'Family Member'}
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Workspace Hub &amp; Modules</h1>
        </div>
      </header>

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
                        key={item.id || item.key}
                        type="button"
                        onClick={() => (item.onClick ? item.onClick() : goToTab(item.key))}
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


    </div>
  );
}

// === 1B. SETTINGS & CLOUD SYNC VIEW (Google Sheets & Drive Sync + Account & Permissions + Backups) ===
export function SettingsView({
  state,
  userRole,
  realUserRole,
  userEmail,
  allowedModules = null,
  previewUserEmail = '',
  onSetPreviewUser,
  googleTokenReady,
  sheetConnectError = '',
  availableSheets = [],
  syncAudit = null,
  sheetBusy = false,
  offlineQueueCount,
  onRetryOfflineSync,
  onSignInGoogle,
  onUpdateOAuthClientId,
  onSignOutGoogle,
  onSyncPush,
  onSyncPull,
  onAuditSync,
  onReconcileSyncAll,
  onLinkSpreadsheet,
  onCreateSheet,
  onRefreshSheets,
  onBackupDrive,
  onUpdateSettings,
  onImportFullBackup,
  onClearSection,
  goToTab,
}: MoreHubProps) {
  type SettingsTabKey = 'family' | 'sync' | 'backup' | 'danger';
  const [activeSettingsTab, setActiveSettingsTab] = useState<SettingsTabKey | null>(null);
  const [sheetIdInput, setSheetIdInput] = useState(state.settings.spreadsheetId || '');
  const [ownerNameInput, setOwnerNameInput] = useState(state.settings.ownerProfile?.name || '');
  const [ownerEmailInput, setOwnerEmailInput] = useState(state.settings.ownerEmail || '');
  const [fyInput, setFyInput] = useState(String(state.settings.fyStartYear));
  const [oauthClientInput, setOauthClientInput] = useState(() => getAuthDiagnostics().clientId);
  const [copiedOrigin, setCopiedOrigin] = useState(false);
  const [newBankName, setNewBankName] = useState('');
  const [hubError, setHubError] = useState('');
  const [hubBusy, setHubBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    label: string;
    destructive?: boolean;
    run: () => Promise<void> | void;
  } | null>(null);

  useEffect(() => {
    setSheetIdInput(state.settings.spreadsheetId || '');
    setOwnerNameInput(state.settings.ownerProfile?.name || '');
    setOwnerEmailInput(state.settings.ownerEmail || '');
    setFyInput(String(state.settings.fyStartYear));
  }, [
    state.settings.spreadsheetId,
    state.settings.ownerProfile?.name,
    state.settings.ownerEmail,
    state.settings.fyStartYear,
  ]);

  const ownerLabel = ownerDisplayName(state.settings);
  const currentFamilyMember = (state.settings.familyMembers || []).find(
    (m) => m.email.trim().toLowerCase() === (userEmail || '').trim().toLowerCase()
  );
  const isRealOwner = (realUserRole ?? userRole) === 'owner';

  const settingsTabs: Array<{
    key: SettingsTabKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    ...(isRealOwner || userRole === 'owner'
      ? [{ key: 'family' as const, label: 'Family Members', icon: Users }]
      : []),
    { key: 'sync', label: 'Google Sheets & Drive Sync', icon: FileSpreadsheet },
    { key: 'backup', label: 'Backup & Export', icon: Download },
    ...(userRole === 'owner'
      ? [{ key: 'danger' as const, label: 'Danger Zone', icon: AlertTriangle }]
      : []),
  ];

  const resolvedSettingsTab: SettingsTabKey | null =
    activeSettingsTab && settingsTabs.some((t) => t.key === activeSettingsTab)
      ? activeSettingsTab
      : null;
  const activeTabMeta = resolvedSettingsTab
    ? settingsTabs.find((t) => t.key === resolvedSettingsTab) || null
    : null;

  const downloadBackup = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledger-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadTransactionsCsv = () => {
    const headers = ['Date', 'Type', 'Category', 'Subcategory', 'Payment Method', 'Amount', 'Visibility', 'Notes', 'Added By'];
    const rows = state.transactions.map((t) =>
      [t.date, t.type, t.category, t.subcategory, t.paymentMethod, t.amount, t.visibility, t.notes, t.addedBy]
        .map((c) => csvSafeCell(c))
        .join(',')
    );
    const csv = [headers.map((h) => csvSafeCell(h)).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledger-transactions-${todayISO()}.csv`;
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
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (resolvedSettingsTab) {
              setActiveSettingsTab(null);
            } else {
              goToTab('more');
            }
          }}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {resolvedSettingsTab ? 'Back to Settings' : 'Back to Tools & Workspace Hub'}
        </button>
      </div>

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            Signed in: {userEmail || 'Not signed in (Google Sheets required)'} · Account: {userRole === 'owner' ? `${ownerLabel} (Full Access)` : currentFamilyMember?.name?.trim() || 'Family Member'}
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
            {activeTabMeta ? activeTabMeta.label : 'Workspace Settings & Cloud Sync'}
          </h1>
        </div>
      </header>

      {!resolvedSettingsTab ? (
        <Panel>
          <SectionHeading
            title="Settings Sections"
            subtitle="Tap a section to open and manage its options"
          />
          <div className="flex flex-col gap-2">
            {settingsTabs.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.key}
                  id={`settings-tab-${t.key}`}
                  type="button"
                  onClick={() => setActiveSettingsTab(t.key)}
                  className="w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] hover:bg-[#EFE9DC] dark:hover:bg-[#223047] text-left text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] transition-colors"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        t.key === 'danger'
                          ? 'text-[#B83B3B] dark:text-[#EA7373]'
                          : 'text-[#2F6647] dark:text-[#57B67D]'
                      }`}
                    />
                    <span className="truncate">{t.label}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#535E70] dark:text-[#A6B3C6] shrink-0" />
                </button>
              );
            })}
          </div>
        </Panel>
      ) : (
        <div className="min-w-0">
          {/* Family Members & Per-Person Access Management Tab */}
          {resolvedSettingsTab === 'family' && (isRealOwner || userRole === 'owner') && (
            <div id="settings-panel-family">
              <FamilyMembersView
                settings={state.settings}
                onSaveSettings={onUpdateSettings}
                embedded
                userRole={userRole}
                isRealOwner={isRealOwner}
                previewUserEmail={previewUserEmail}
                onSetPreviewUser={onSetPreviewUser}
                goToTab={goToTab}
              />
            </div>
          )}

          {/* Google Sheets & Drive Integration */}
          {resolvedSettingsTab === 'sync' && (
            <div id="settings-panel-sync">
          <Panel>
            <SectionHeading
              title="Google Sheets & Drive Sync"
              subtitle="Connect your Google account to read/write your household spreadsheet and save Drive backups"
              action={<FileSpreadsheet className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
            />
        <div className="space-y-4">
          <div className="px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[#192231] dark:text-[#EEF2F7] font-medium">
              {!googleTokenReady
                ? userEmail
                  ? `Session expired for ${userEmail} — click Connect Google Sheets to resume live sync.`
                  : 'Not connected to Google Sheets.'
                : state.settings.spreadsheetId.trim()
                  ? `Connected as ${userEmail} · Linked Sheet: ${state.settings.spreadsheetId.trim()}`
                  : `Signed in as ${userEmail} · No Google Sheet linked yet.`}
            </span>
            {state.settings.spreadsheetId.trim() && (
              <a
                href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(extractSpreadsheetId(state.settings.spreadsheetId))}/edit`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline shrink-0"
              >
                Open Sheet
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>

          {offlineQueueCount > 0 && (
            <div className="px-3.5 py-2.5 rounded-lg border border-[#B87914]/40 bg-[#FDF5E6] dark:bg-[#2C2212] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#7A4E0B] dark:text-[#F4C46D]">
                <strong className="font-mono-num">{offlineQueueCount}</strong> offline workspace change
                {offlineQueueCount === 1 ? '' : 's'} queued safely in browser storage and waiting for Google Sheets sync.
              </span>
              {googleTokenReady && onRetryOfflineSync && (
                <button
                  type="button"
                  disabled={hubBusy || sheetBusy}
                  onClick={() => void onRetryOfflineSync()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#8F5B09] text-white font-semibold hover:bg-[#7A4E0B] disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Sync Queued Changes ({offlineQueueCount})
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {!googleTokenReady ? (
              <>
                <GoogleSignInButton onClick={() => void onSignInGoogle('auto')} loading={sheetBusy} label="Connect Google Sheets" />
                <button
                  type="button"
                  disabled={sheetBusy}
                  onClick={() => void onSignInGoogle('gis')}
                  className="px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#EFE9DC] dark:hover:bg-[#223047] disabled:opacity-50"
                >
                  Use Custom OAuth Client
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={hubBusy || sheetBusy || !state.settings.spreadsheetId.trim()}
                  onClick={() =>
                    setConfirmAction({
                      title: 'Pull Latest Data from Google Sheets?',
                      message: 'Load all tabs from your connected Google Spreadsheet into this workspace?',
                      label: 'Pull from Sheet',
                      run: onSyncPull,
                    })
                  }
                  className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] disabled:opacity-50"
                >
                  Pull from Sheet
                </button>
                <button
                  type="button"
                  disabled={hubBusy || sheetBusy || !state.settings.spreadsheetId.trim()}
                  onClick={() =>
                    setConfirmAction({
                      title: 'Push Workspace Changes to Google Sheets?',
                      message: 'Update your connected Google Spreadsheet with the current transactions, loans, budgets, farm records, and portfolio?',
                      label: 'Push to Sheet',
                      run: onSyncPush,
                    })
                  }
                  className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-50"
                >
                  Push Changes to Sheet
                </button>
                {onAuditSync && (
                  <button
                    type="button"
                    disabled={hubBusy || sheetBusy || !state.settings.spreadsheetId.trim()}
                    onClick={onAuditSync}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] disabled:opacity-50"
                  >
                    <Search className="w-3.5 h-3.5" /> Check Sheet Sync
                  </button>
                )}
                {onReconcileSyncAll && (
                  <button
                    type="button"
                    disabled={hubBusy || sheetBusy || !state.settings.spreadsheetId.trim()}
                    onClick={() =>
                      setConfirmAction({
                        title: 'Reconcile & Sync All Data?',
                        message: 'Merge missing Google Sheets records into the app, keep formulas and extra columns intact, and sync any unpushed workspace records back to Google Sheets?',
                        label: 'Sync All Now',
                        run: onReconcileSyncAll,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Sync All (Reconcile)
                  </button>
                )}
                <button
                  type="button"
                  disabled={hubBusy || sheetBusy}
                  onClick={() =>
                    setConfirmAction({
                      title: 'Create New Ledger Spreadsheet?',
                      message: 'Create a brand-new Google Sheet pre-configured with all 15 Ledger tabs in your Google Drive?',
                      label: 'Create Spreadsheet',
                      run: onCreateSheet,
                    })
                  }
                  className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] disabled:opacity-50"
                >
                  {sheetBusy ? 'Working...' : 'Create New Sheet'}
                </button>
                {onRefreshSheets && (
                  <button
                    type="button"
                    disabled={hubBusy || sheetBusy}
                    onClick={onRefreshSheets}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Find My Sheets
                  </button>
                )}
                <button
                  type="button"
                  disabled={hubBusy || sheetBusy}
                  onClick={() =>
                    setConfirmAction({
                      title: 'Upload JSON Backup to Google Drive?',
                      message: 'Save a full snapshot of your Ledger data to Google Drive?',
                      label: 'Save to Drive',
                      run: onBackupDrive,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] disabled:opacity-50"
                >
                  <CloudUpload className="w-3.5 h-3.5" /> Backup to Drive
                </button>
                <button
                  type="button"
                  onClick={onSignOutGoogle}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                >
                  Sign Out
                </button>
              </>
            )}
          </div>

          {sheetConnectError && (
            <div className="px-3.5 py-2.5 rounded-lg border border-[#B83B3B]/40 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs text-[#8F2424] dark:text-[#F39B9B] space-y-2">
              <div className="font-semibold">Connection Error: {sheetConnectError}</div>
              {!googleTokenReady && (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span>
                    Authorized JS Origin needed for custom Client ID:{' '}
                    <code className="font-mono-num">{getAuthDiagnostics().origin}</code>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(getAuthDiagnostics().origin);
                      setCopiedOrigin(true);
                      window.setTimeout(() => setCopiedOrigin(false), 2000);
                    }}
                    className="px-2 py-0.5 rounded border border-[#B83B3B]/40 bg-white/80 dark:bg-[#131C2B] font-semibold"
                  >
                    {copiedOrigin ? 'Copied!' : 'Copy Origin'}
                  </button>
                </div>
              )}
            </div>
          )}

          {onUpdateOAuthClientId && !googleTokenReady && (
            <div className="px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] space-y-2 text-xs">
              <div className="font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                Google OAuth Client ID (Current Origin: <code className="font-mono-num">{getAuthDiagnostics().origin}</code>)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={oauthClientInput}
                  onChange={(e) => setOauthClientInput(e.target.value)}
                  placeholder={DEFAULT_GOOGLE_OAUTH_CLIENT_ID}
                  className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs text-[#192231] dark:text-[#EEF2F7]"
                />
                <button
                  type="button"
                  onClick={() => onUpdateOAuthClientId(oauthClientInput)}
                  className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold"
                >
                  Save Client ID
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOauthClientInput(DEFAULT_GOOGLE_OAUTH_CLIENT_ID);
                    onUpdateOAuthClientId(DEFAULT_GOOGLE_OAUTH_CLIENT_ID);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]"
                >
                  Reset
                </button>
              </div>
            </div>
          )}

          {googleTokenReady && syncAudit && (
            <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  {syncAudit.inSync ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />
                      <span className="text-[#2F6647] dark:text-[#57B67D]">
                        All {syncAudit.tabs.length} Ledger tabs verified in sync with Google Sheets
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-4 h-4 text-[#C6831E] dark:text-[#E2A948]" />
                      <span className="text-[#9E6512] dark:text-[#E2A948]">
                        {syncAudit.totalIssues} sync discrepancy / non-synced item(s) detected
                      </span>
                    </>
                  )}
                </div>
                <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                  Last checked: {fmtDateHuman(syncAudit.checkedAt.slice(0, 10))}
                </span>
              </div>

              {syncAudit.extraTabs.length > 0 && (
                <div className="px-3 py-2 rounded border border-[#C6831E]/40 bg-[#FDF5E6] dark:bg-[#2A2215] text-xs text-[#7D4F0C] dark:text-[#F0C274] space-y-1">
                  <div className="font-semibold">
                    Unmapped Tabs in Google Sheets ({syncAudit.extraTabs.length}) — currently not part of standard Ledger schema:
                  </div>
                  {syncAudit.extraTabs.map((extra) => (
                    <div key={extra.title} className="text-[11px]">
                      <span className="font-semibold">{extra.title}</span>: {extra.nonEmptyRows} data row(s)
                      {extra.headers.length > 0 ? ` · Columns: ${extra.headers.slice(0, 8).join(', ')}${extra.headers.length > 8 ? '…' : ''}` : ''}
                    </div>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="text-left text-[#535E70] dark:text-[#A6B3C6] border-b border-[#E4DDD0] dark:border-[#27354A]">
                      <th className="py-1.5 pr-3 font-semibold">Sheet Tab</th>
                      <th className="py-1.5 px-2 font-semibold text-right">Sheet Rows</th>
                      <th className="py-1.5 px-2 font-semibold text-right">App</th>
                      <th className="py-1.5 px-2 font-semibold text-right">Not in App</th>
                      <th className="py-1.5 px-2 font-semibold text-right">Unpushed</th>
                      <th className="py-1.5 px-2 font-semibold text-right">Diffs</th>
                      <th className="py-1.5 px-2 font-semibold text-right">Skipped</th>
                      <th className="py-1.5 pl-2 font-semibold">Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {syncAudit.tabs.map((row) => {
                      const hasIssue =
                        row.onlyInSheet > 0 ||
                        row.onlyInApp > 0 ||
                        row.modifiedDiffs > 0 ||
                        row.skippedRows > 0 ||
                        row.formulaErrors > 0;
                      const noteParts: string[] = [];
                      if (row.archivedOrSuperseded > 0) noteParts.push(`${row.archivedOrSuperseded} archived/superseded`);
                      if (row.formulaErrors > 0) noteParts.push(`${row.formulaErrors} formula err(s)`);
                      if (row.extraColumns.length > 0) noteParts.push(`extra cols: ${row.extraColumns.join(', ')}`);
                      if (row.skippedSamples.length > 0) noteParts.push(row.skippedSamples.slice(0, 2).join('; '));
                      if (row.notes.length > 0) noteParts.push(row.notes.join('; '));
                      return (
                        <tr
                          key={row.tab}
                          className={`border-b border-[#EFE9DC] dark:border-[#27354A]/60 ${
                            hasIssue ? 'bg-[#FDF5E6]/60 dark:bg-[#2A2215]/40' : ''
                          }`}
                        >
                          <td className="py-1.5 pr-3 font-semibold text-[#192231] dark:text-[#EEF2F7]">{row.tab}</td>
                          <td className="py-1.5 px-2 text-right font-mono-num">{row.activeSheetRecords}</td>
                          <td className="py-1.5 px-2 text-right font-mono-num">{row.appRecords}</td>
                          <td className={`py-1.5 px-2 text-right font-mono-num ${row.onlyInSheet > 0 ? 'font-bold text-[#C6831E] dark:text-[#F0C274]' : ''}`}>
                            {row.onlyInSheet}
                          </td>
                          <td className={`py-1.5 px-2 text-right font-mono-num ${row.onlyInApp > 0 ? 'font-bold text-[#C6831E] dark:text-[#F0C274]' : ''}`}>
                            {row.onlyInApp}
                          </td>
                          <td className={`py-1.5 px-2 text-right font-mono-num ${row.modifiedDiffs > 0 ? 'font-bold text-[#C6831E] dark:text-[#F0C274]' : ''}`}>
                            {row.modifiedDiffs}
                          </td>
                          <td className={`py-1.5 px-2 text-right font-mono-num ${row.skippedRows > 0 ? 'font-bold text-[#B83B3B] dark:text-[#EA7373]' : ''}`}>
                            {row.skippedRows}
                          </td>
                          <td className="py-1.5 pl-2 text-[#535E70] dark:text-[#A6B3C6]">
                            {noteParts.length > 0 ? noteParts.join(' · ') : 'In sync'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {googleTokenReady && availableSheets.length > 0 && onLinkSpreadsheet && (
            <div className="pt-3 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-2">
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                Spreadsheets Found in Your Google Drive ({availableSheets.length})
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {availableSheets.map((s) => {
                  const isActive = extractSpreadsheetId(state.settings.spreadsheetId) === s.id;
                  return (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">{s.name}</div>
                        <div className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6] truncate">{s.id}</div>
                      </div>
                      {isActive ? (
                        <span className="px-2.5 py-1 rounded bg-[#E9F3ED] dark:bg-[#142A21] text-[#2F6647] dark:text-[#57B67D] font-semibold shrink-0">
                          Active
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={hubBusy || sheetBusy}
                          onClick={() =>
                            setConfirmAction({
                              title: `Load "${s.name}"?`,
                              message: 'Switch this workspace to load and write directly to the selected Google Spreadsheet?',
                              label: 'Load Sheet',
                              run: () => onLinkSpreadsheet(s.id),
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-[#2F6647] text-white font-semibold hover:bg-[#255239] disabled:opacity-50 shrink-0"
                        >
                          Load Sheet
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {userRole === 'owner' && (
            <div className="space-y-4 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Google Spreadsheet ID or URL</span>
                  <input
                    value={sheetIdInput}
                    onChange={(e) => setSheetIdInput(e.target.value)}
                    placeholder="Paste Google Sheet URL or ID"
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Account Display Name</span>
                  <input
                    type="text"
                    value={ownerNameInput}
                    onChange={(e) => setOwnerNameInput(e.target.value)}
                    placeholder="Enter your name"
                    className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Primary Account Email</span>
                  <input
                    type="email"
                    value={ownerEmailInput}
                    onChange={(e) => setOwnerEmailInput(e.target.value)}
                    placeholder="you@gmail.com"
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
              <div className="flex flex-wrap items-center gap-2.5">
                {onLinkSpreadsheet && (
                  <button
                    type="button"
                    disabled={hubBusy || sheetBusy || !googleTokenReady || !extractSpreadsheetId(sheetIdInput)}
                    onClick={async () => {
                      const cleanId = extractSpreadsheetId(sheetIdInput);
                      if (!cleanId) return;
                      setHubError('');
                      setHubBusy(true);
                      try {
                        await onLinkSpreadsheet(cleanId);
                      } catch (err) {
                        setHubError(err instanceof Error ? err.message : 'Failed to load Google Sheet.');
                      } finally {
                        setHubBusy(false);
                      }
                    }}
                    className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-50"
                  >
                    Link &amp; Load Sheet
                  </button>
                )}
                <button
                  type="button"
                  disabled={hubBusy || sheetBusy}
                  onClick={async () => {
                    setHubError('');
                    setHubBusy(true);
                    try {
                      const nextEmail = ownerEmailInput.trim() || state.settings.ownerEmail;
                      await onUpdateSettings({
                        ...state.settings,
                        spreadsheetId: extractSpreadsheetId(sheetIdInput),
                        ownerEmail: nextEmail,
                        ownerProfile: {
                          ...state.settings.ownerProfile,
                          name: ownerNameInput.trim(),
                          email: nextEmail,
                        },
                        fyStartYear: Number(fyInput) || state.settings.fyStartYear,
                      });
                    } catch (err) {
                      setHubError(err instanceof Error ? err.message : 'Failed to save settings to Google Sheets.');
                    } finally {
                      setHubBusy(false);
                    }
                  }}
                  className="px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-50"
                >
                  Save Settings
                </button>
              </div>
              {hubError && (
                <div className="px-3 py-2 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B]">
                  {hubError}
                </div>
              )}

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
                        className="text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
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
                    onChange={(e) => {
                      setNewBankName(e.target.value);
                      if (hubError) setHubError('');
                    }}
                    placeholder="Add bank (e.g. Axis Bank)"
                    className="flex-1 px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
                  />
                  <button
                    type="button"
                    disabled={hubBusy}
                    onClick={async () => {
                      const trimmed = newBankName.trim();
                      if (!trimmed) return;
                      if (state.settings.banks.some((b) => b.trim().toLowerCase() === trimmed.toLowerCase())) {
                        setHubError(`Bank "${trimmed}" already exists in Household Banks.`);
                        return;
                      }
                      setHubError('');
                      setHubBusy(true);
                      try {
                        await onUpdateSettings({ ...state.settings, banks: [...state.settings.banks, trimmed] });
                        setNewBankName('');
                      } catch (err) {
                        setHubError(err instanceof Error ? err.message : 'Failed to save bank to Google Sheets.');
                      } finally {
                        setHubBusy(false);
                      }
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60"
                  >
                    Add Bank
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
          </Panel>
        </div>
      )}

          {/* Backup & Export Tab */}
          {resolvedSettingsTab === 'backup' && (
            <div id="settings-panel-backup">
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
            </div>
          )}

          {/* Danger Zone Tab */}
          {resolvedSettingsTab === 'danger' && userRole === 'owner' && (
            <div id="settings-panel-danger">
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
                      className="px-3 py-2 rounded-lg border border-[#B83B3B]/30 text-[#B83B3B] dark:text-[#EA7373] text-xs font-semibold hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </Panel>
            </div>
          )}
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        message={confirmAction?.message || ''}
        confirmLabel={confirmAction?.label || 'Confirm'}
        destructive={confirmAction?.destructive}
        onConfirm={async () => {
          if (!confirmAction) return;
          setHubError('');
          setHubBusy(true);
          try {
            await confirmAction.run();
            setConfirmAction(null);
          } catch (err) {
            setHubError(err instanceof Error ? err.message : 'Action failed in Google Sheets.');
            setConfirmAction(null);
          } finally {
            setHubBusy(false);
          }
        }}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}

// === 2. FAMILY MEMBERS, OWNER PROFILE & PER-PERSON ACCESS VIEW ===
export function FamilyMembersView({
  settings,
  onSaveSettings,
  embedded = false,
  userRole = 'owner',
  isRealOwner = true,
  previewUserEmail = '',
  onSetPreviewUser,
  goToTab,
}: {
  settings: LedgerSettings;
  onSaveSettings: (next: LedgerSettings) => Promise<void> | void;
  embedded?: boolean;
  userRole?: UserRole;
  isRealOwner?: boolean;
  previewUserEmail?: string;
  onSetPreviewUser?: (email: string) => void;
  goToTab?: (tab: TabKey) => void;
}) {
  type FamilyEditorMode =
    | { type: 'list' }
    | { type: 'editOwner' }
    | { type: 'createMember' }
    | { type: 'editMember'; memberId: string };

  const [editorMode, setEditorMode] = useState<FamilyEditorMode>({ type: 'list' });

  // Primary Profile state (synced when Google Sheets settings load)
  const ownerCleanEmail = settings.ownerEmail.trim().toLowerCase();
  const initialOwnerAuto = getUserAutoExpenseAccess(ownerCleanEmail, 'owner', settings);
  const [ownerName, setOwnerName] = useState(settings.ownerProfile.name || '');
  const [ownerBirthday, setOwnerBirthday] = useState(settings.ownerProfile.birthday || '');
  const [ownerMobile1, setOwnerMobile1] = useState(settings.ownerProfile.mobile1 || settings.ownerProfile.mobile || '');
  const [ownerMobile2, setOwnerMobile2] = useState(settings.ownerProfile.mobile2 || '');
  const [ownerBanks, setOwnerBanks] = useState<BankAccountInfo[]>(settings.ownerProfile.bankAccounts || []);
  const [ownerGmailEnabled, setOwnerGmailEnabled] = useState(initialOwnerAuto.gmailEnabled);
  const [ownerMessagesEnabled, setOwnerMessagesEnabled] = useState(initialOwnerAuto.messagesEnabled);

  useEffect(() => {
    const ownerAuto = getUserAutoExpenseAccess(settings.ownerEmail.trim().toLowerCase(), 'owner', settings);
    setOwnerName(settings.ownerProfile.name || '');
    setOwnerBirthday(settings.ownerProfile.birthday || '');
    setOwnerMobile1(settings.ownerProfile.mobile1 || settings.ownerProfile.mobile || '');
    setOwnerMobile2(settings.ownerProfile.mobile2 || '');
    setOwnerBanks(settings.ownerProfile.bankAccounts || []);
    setOwnerGmailEnabled(ownerAuto.gmailEnabled);
    setOwnerMessagesEnabled(ownerAuto.messagesEnabled);
  }, [settings]);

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
  const [gmailEnabled, setGmailEnabled] = useState(false);
  const [messagesEnabled, setMessagesEnabled] = useState(false);

  // Draft lists used ONLY while creating a brand-new member before clicking Save Member
  const [draftCards, setDraftCards] = useState<CardConfig[]>([]);
  const [draftPolicies, setDraftPolicies] = useState<InsurancePolicy[]>([]);
  const [draftVehicles, setDraftVehicles] = useState<VehicleInfo[]>([]);

  // Per-person Bank Account inline Add/Edit state
  const [bankFormOpen, setBankFormOpen] = useState(false);
  const [editingBankIndex, setEditingBankIndex] = useState<number | null>(null);
  const [bankNameInput, setBankNameInput] = useState('');
  const [bankAccNoInput, setBankAccNoInput] = useState('');
  const [bankIfscInput, setBankIfscInput] = useState('');
  const [bankTypeInput, setBankTypeInput] = useState('Savings');

  // Per-person Credit Card inline Add/Edit state
  const [cardFormOpen, setCardFormOpen] = useState(false);
  const [editingCardId, setEditingCardId] = useState('');
  const [cardNameInput, setCardNameInput] = useState('');
  const [cardLimitInput, setCardLimitInput] = useState('');
  const [cardBillingDayInput, setCardBillingDayInput] = useState('1');
  const [cardDueDayInput, setCardDueDayInput] = useState('18');
  const [cardBankInput, setCardBankInput] = useState('');
  const [cardLast4Input, setCardLast4Input] = useState('');
  const [cardNetworkInput, setCardNetworkInput] = useState('Visa');

  // Per-person Insurance Policy inline Add/Edit state
  const [policyFormOpen, setPolicyFormOpen] = useState(false);
  const [editingPolicyId, setEditingPolicyId] = useState('');
  const [polType, setPolType] = useState<InsurancePolicy['type']>('Person');
  const [polProvider, setPolProvider] = useState('');
  const [polNumber, setPolNumber] = useState('');
  const [polPremium, setPolPremium] = useState('');
  const [polCoverage, setPolCoverage] = useState('');
  const [polPaidDate, setPolPaidDate] = useState('');
  const [polStartDate, setPolStartDate] = useState(todayISO());
  const [polExpiryDate, setPolExpiryDate] = useState(todayISO());
  const [polRemindDays, setPolRemindDays] = useState('15');
  const [polVehicleNumber, setPolVehicleNumber] = useState('');
  const [polVehicleModel, setPolVehicleModel] = useState('');
  const [polNotes, setPolNotes] = useState('');

  // Per-person Vehicle inline Add/Edit state
  const [vehicleFormOpen, setVehicleFormOpen] = useState(false);
  const [editingVehicleId, setEditingVehicleId] = useState('');
  const [vehType, setVehType] = useState<VehicleInfo['vehicleType']>('Car');
  const [vehName, setVehName] = useState('');
  const [vehRegNo, setVehRegNo] = useState('');
  const [vehFuel, setVehFuel] = useState('Petrol');
  const [vehYear, setVehYear] = useState('');
  const [vehInsProvider, setVehInsProvider] = useState('');
  const [vehInsPaidDate, setVehInsPaidDate] = useState('');
  const [vehInsPaidAmount, setVehInsPaidAmount] = useState('');
  const [vehInsExpiry, setVehInsExpiry] = useState('');
  const [vehPucExpiry, setVehPucExpiry] = useState('');
  const [vehFastagProvider, setVehFastagProvider] = useState('');
  const [vehFastagExpiry, setVehFastagExpiry] = useState('');
  const [vehFastagBalance, setVehFastagBalance] = useState('');
  const [vehServiceDue, setVehServiceDue] = useState('');
  const [vehServiceHistory, setVehServiceHistory] = useState<VehicleServiceRecord[]>([]);
  const [serviceFormOpen, setServiceFormOpen] = useState(false);
  const [editingServiceId, setEditingServiceId] = useState('');
  const [svcDate, setSvcDate] = useState(todayISO());
  const [svcType, setSvcType] = useState('');
  const [svcOdometer, setSvcOdometer] = useState('');
  const [svcAmount, setSvcAmount] = useState('');
  const [svcCenter, setSvcCenter] = useState('');
  const [svcNotes, setSvcNotes] = useState('');
  const [vehNotes, setVehNotes] = useState('');

  const [pendingAssetDelete, setPendingAssetDelete] = useState<{
    kind: 'bank' | 'card' | 'policy' | 'vehicle';
    label: string;
    bankIndex?: number;
    itemId?: string;
  } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<FamilyMemberProfile | null>(null);
  const [revokeEmailTarget, setRevokeEmailTarget] = useState<string | null>(null);
  const [pendingDuplicateMember, setPendingDuplicateMember] = useState<{
    profile: FamilyMemberProfile;
    prevEmail: string;
    prevName: string;
    matches: string[];
  } | null>(null);
  const [familyError, setFamilyError] = useState('');
  const [saving, setSaving] = useState(false);

  const memberEmailsSet = new Set(
    (settings.familyMembers || [])
      .map((m) => m.email.trim().toLowerCase())
      .filter(Boolean)
  );
  const emailOnlyUsers = normalizeAccessEmails(settings.accessEmails || []).filter(
    (em) => em !== ownerCleanEmail && !memberEmailsSet.has(em)
  );

  const memberDupMatches = findDuplicateFamilyMember(
    name,
    email,
    settings.ownerEmail,
    settings.familyMembers,
    editingMemberId || undefined
  );

  // Person ownership matching helpers (legacy unassigned items fall back to Primary Owner)
  const isOwnedByMember = (
    item: { ownerEmail?: string; ownerName?: string },
    m: { email?: string; name?: string }
  ): boolean => {
    const mEmail = (m.email || '').trim().toLowerCase();
    const mName = (m.name || '').trim().toLowerCase();
    const iEmail = (item.ownerEmail || '').trim().toLowerCase();
    const iName = (item.ownerName || '').trim().toLowerCase();
    if (iEmail) return Boolean(mEmail && iEmail === mEmail);
    if (iName && mName) return iName === mName;
    return false;
  };

  const isOwnedByOwner = (item: { ownerEmail?: string; ownerName?: string }): boolean => {
    const iEmail = (item.ownerEmail || '').trim().toLowerCase();
    if (iEmail) {
      if (ownerCleanEmail && iEmail === ownerCleanEmail) return true;
      return !(settings.familyMembers || []).some((m) => m.email.trim().toLowerCase() === iEmail);
    }
    return !(settings.familyMembers || []).some((m) => isOwnedByMember(item, m));
  };

  const cardsForOwner = (settings.cards || []).filter((c) => isOwnedByOwner(c));
  const policiesForOwner = (settings.insurancePolicies || []).filter((p) => isOwnedByOwner(p));
  const vehiclesForOwner = (settings.vehicles || []).filter((v) => isOwnedByOwner(v));

  const cardsForMember = (m: { email?: string; name?: string }) =>
    (settings.cards || []).filter((c) => isOwnedByMember(c, m));
  const policiesForMember = (m: { email?: string; name?: string }) =>
    (settings.insurancePolicies || []).filter((p) => isOwnedByMember(p, m));
  const vehiclesForMember = (m: { email?: string; name?: string }) =>
    (settings.vehicles || []).filter((v) => isOwnedByMember(v, m));

  const resetSubForms = () => {
    setBankFormOpen(false);
    setEditingBankIndex(null);
    setBankNameInput('');
    setBankAccNoInput('');
    setBankIfscInput('');
    setBankTypeInput('Savings');

    setCardFormOpen(false);
    setEditingCardId('');
    setCardNameInput('');
    setCardLimitInput('');
    setCardBillingDayInput('1');
    setCardDueDayInput('18');
    setCardBankInput('');
    setCardLast4Input('');
    setCardNetworkInput('Visa');

    setPolicyFormOpen(false);
    setEditingPolicyId('');
    setPolType('Person');
    setPolProvider('');
    setPolNumber('');
    setPolPremium('');
    setPolCoverage('');
    setPolPaidDate('');
    setPolStartDate(todayISO());
    setPolExpiryDate(todayISO());
    setPolRemindDays('15');
    setPolVehicleNumber('');
    setPolVehicleModel('');
    setPolNotes('');

    setVehicleFormOpen(false);
    setEditingVehicleId('');
    setVehType('Car');
    setVehName('');
    setVehRegNo('');
    setVehFuel('Petrol');
    setVehYear('');
    setVehInsProvider('');
    setVehInsPaidDate('');
    setVehInsPaidAmount('');
    setVehInsExpiry('');
    setVehPucExpiry('');
    setVehFastagProvider('');
    setVehFastagExpiry('');
    setVehFastagBalance('');
    setVehServiceDue('');
    setVehServiceHistory([]);
    setServiceFormOpen(false);
    setEditingServiceId('');
    setSvcDate(todayISO());
    setSvcType('');
    setSvcOdometer('');
    setSvcAmount('');
    setSvcCenter('');
    setSvcNotes('');
    setVehNotes('');

    setPendingAssetDelete(null);
  };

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
    setGmailEnabled(false);
    setMessagesEnabled(false);
    setDraftCards([]);
    setDraftPolicies([]);
    setDraftVehicles([]);
    resetSubForms();
    setFamilyError('');
  };

  const openCreateMember = (prefillEmail = '') => {
    resetMemberForm();
    if (prefillEmail) {
      setEmail(prefillEmail);
    }
    setEditorMode({ type: 'createMember' });
  };

  const openEditMember = (m: FamilyMemberProfile) => {
    const autoCfg = getUserAutoExpenseAccess(m.email, 'family', settings);
    resetSubForms();
    setFamilyError('');
    setEditingMemberId(m.id);
    setName(m.name);
    setEmail(m.email);
    setRelationship(m.relationship);
    setBirthday(m.birthday || '');
    setMobile1(m.mobile1 || '');
    setMobile2(m.mobile2 || '');
    setMemberBanks(m.bankAccounts || []);
    setAllowedModules(m.allowedModules?.length ? m.allowedModules : DEFAULT_FAMILY_MODULES);
    setGmailEnabled(autoCfg.gmailEnabled);
    setMessagesEnabled(autoCfg.messagesEnabled);
    setDraftCards([]);
    setDraftPolicies([]);
    setDraftVehicles([]);
    setEditorMode({ type: 'editMember', memberId: m.id });
  };

  const openEditOwner = () => {
    const ownerAuto = getUserAutoExpenseAccess(ownerCleanEmail, 'owner', settings);
    resetSubForms();
    setFamilyError('');
    setOwnerName(settings.ownerProfile.name || '');
    setOwnerBirthday(settings.ownerProfile.birthday || '');
    setOwnerMobile1(settings.ownerProfile.mobile1 || settings.ownerProfile.mobile || '');
    setOwnerMobile2(settings.ownerProfile.mobile2 || '');
    setOwnerBanks(settings.ownerProfile.bankAccounts || []);
    setOwnerGmailEnabled(ownerAuto.gmailEnabled);
    setOwnerMessagesEnabled(ownerAuto.messagesEnabled);
    setEditorMode({ type: 'editOwner' });
  };

  const mergeBanksDropdown = (existingBanks: string[], bankNameToEnsure: string): string[] => {
    const clean = bankNameToEnsure.trim();
    if (!clean) return existingBanks;
    if (existingBanks.some((b) => b.trim().toLowerCase() === clean.toLowerCase())) {
      return existingBanks;
    }
    return [...existingBanks, clean];
  };

  const commitMemberSave = async (profile: FamilyMemberProfile, prevEmail: string, prevName: string) => {
    setFamilyError('');
    setSaving(true);
    const cleanEmail = profile.email.trim().toLowerCase();
    const autoAccess: AutoExpenseAccess = profile.autoExpenseAccess || {
      gmailEnabled: false,
      messagesEnabled: false,
    };
    const nextMembers = editingMemberId
      ? settings.familyMembers.map((x) => (x.id === editingMemberId ? profile : x))
      : [...settings.familyMembers, profile];
    const nextEmails = normalizeAccessEmails([
      ...(settings.accessEmails || []).filter((em) => !prevEmail || em.trim().toLowerCase() !== prevEmail),
      ...(cleanEmail ? [cleanEmail] : []),
    ]);
    const nextUserAccess = { ...(settings.autoExpenseConfig?.userAccess || {}) };
    if (prevEmail && prevEmail !== cleanEmail) {
      delete nextUserAccess[prevEmail];
    }
    if (cleanEmail) {
      nextUserAccess[cleanEmail] = autoAccess;
    }

    let nextBanksDropdown = settings.banks || [];
    for (const acc of profile.bankAccounts || []) {
      nextBanksDropdown = mergeBanksDropdown(nextBanksDropdown, acc.bankName);
    }

    // Re-tag any assets linked to previous email/name when editing an existing member, or append drafts on create
    const oldIdentity = { email: prevEmail, name: prevName };
    const nextCards = editingMemberId
      ? (settings.cards || []).map((c) =>
          isOwnedByMember(c, oldIdentity)
            ? { ...c, ownerEmail: cleanEmail || undefined, ownerName: profile.name }
            : c
        )
      : [
          ...(settings.cards || []),
          ...draftCards.map((c) => ({
            ...c,
            ownerEmail: cleanEmail || undefined,
            ownerName: profile.name,
          })),
        ];

    const nextPolicies = editingMemberId
      ? (settings.insurancePolicies || []).map((p) =>
          isOwnedByMember(p, oldIdentity)
            ? { ...p, ownerEmail: cleanEmail || undefined, ownerName: profile.name }
            : p
        )
      : [
          ...(settings.insurancePolicies || []),
          ...draftPolicies.map((p) => ({
            ...p,
            ownerEmail: cleanEmail || undefined,
            ownerName: profile.name,
          })),
        ];

    const nextVehicles = editingMemberId
      ? (settings.vehicles || []).map((v) =>
          isOwnedByMember(v, oldIdentity)
            ? { ...v, ownerEmail: cleanEmail || undefined, ownerName: profile.name }
            : v
        )
      : [
          ...(settings.vehicles || []),
          ...draftVehicles.map((v) => ({
            ...v,
            ownerEmail: cleanEmail || undefined,
            ownerName: profile.name,
          })),
        ];

    try {
      await onSaveSettings({
        ...settings,
        banks: nextBanksDropdown,
        cards: nextCards,
        insurancePolicies: nextPolicies,
        vehicles: nextVehicles,
        familyMembers: nextMembers,
        accessEmails: nextEmails,
        autoExpenseConfig: {
          ...(settings.autoExpenseConfig || { userAccess: {} }),
          userAccess: nextUserAccess,
        },
      });
      resetMemberForm();
      setEditorMode({ type: 'list' });
    } catch (err) {
      setFamilyError(err instanceof Error ? err.message : 'Failed to save family member to Google Sheets.');
    } finally {
      setSaving(false);
    }
  };

  const toggleModule = (modKey: TabKey) => {
    if (modKey === 'dashboard' || modKey === 'more') return; // always required
    setAllowedModules((prev) =>
      prev.includes(modKey) ? prev.filter((k) => k !== modKey) : [...prev, modKey]
    );
  };

  // === Per-Person Personal Details Sections (Bank Accounts, Credit Cards, Insurance, Vehicles) ===
  const renderPersonalAssetsEditor = (ctx: {
    isOwner: boolean;
    isCreate: boolean;
    personEmail: string;
    personName: string;
    banksList: BankAccountInfo[];
    setBanksList: (next: BankAccountInfo[]) => void;
    personCards: CardConfig[];
    personPolicies: InsurancePolicy[];
    personVehicles: VehicleInfo[];
  }) => {
    const persistBanks = async (nextBanks: BankAccountInfo[], addedBankName?: string) => {
      ctx.setBanksList(nextBanks);
      if (ctx.isCreate) return;
      setFamilyError('');
      setSaving(true);
      try {
        const nextDropdown = addedBankName ? mergeBanksDropdown(settings.banks || [], addedBankName) : settings.banks;
        if (ctx.isOwner) {
          await onSaveSettings({
            ...settings,
            banks: nextDropdown,
            ownerProfile: {
              ...settings.ownerProfile,
              name: ownerName.trim() || settings.ownerProfile.name,
              email: settings.ownerEmail,
              birthday: ownerBirthday,
              mobile: ownerMobile1.trim(),
              mobile1: ownerMobile1.trim(),
              mobile2: ownerMobile2.trim(),
              bankAccounts: nextBanks,
            },
          });
        } else {
          await onSaveSettings({
            ...settings,
            banks: nextDropdown,
            familyMembers: settings.familyMembers.map((m) =>
              m.id === editingMemberId ? { ...m, bankAccounts: nextBanks } : m
            ),
          });
        }
      } catch (err) {
        setFamilyError(err instanceof Error ? err.message : 'Failed to save bank account to Google Sheets.');
      } finally {
        setSaving(false);
      }
    };

    const handleSaveBankEntry = async () => {
      const bName = bankNameInput.trim();
      const bAcc = bankAccNoInput.trim();
      if (!bName && !bAcc) {
        setFamilyError('Please enter at least a Bank Name or Account Number.');
        return;
      }
      const existing = editingBankIndex !== null ? ctx.banksList[editingBankIndex] : undefined;
      const entry: BankAccountInfo = {
        id: existing?.id || uid(),
        bankName: bName || 'Bank Account',
        accountNumber: bAcc,
        ifsc: bankIfscInput.trim().toUpperCase(),
        accountType: bankTypeInput || 'Savings',
      };
      const nextBanks =
        editingBankIndex !== null
          ? ctx.banksList.map((item, idx) => (idx === editingBankIndex ? entry : item))
          : [...ctx.banksList, entry];
      await persistBanks(nextBanks, bName);
      setBankFormOpen(false);
      setEditingBankIndex(null);
      setBankNameInput('');
      setBankAccNoInput('');
      setBankIfscInput('');
      setBankTypeInput('Savings');
    };

    const handleSaveCardEntry = async () => {
      const cName = cardNameInput.trim();
      const cLimit = Number(cardLimitInput);
      if (!cName || !Number.isFinite(cLimit) || cLimit <= 0) {
        setFamilyError('Please enter a valid Card Name and Credit Limit.');
        return;
      }
      const cleanLast4 = cardLast4Input.replace(/\D/g, '').slice(-4);
      const entry: CardConfig = {
        id: editingCardId || uid(),
        name: cName,
        creditLimit: cLimit,
        billingDay: Math.min(31, Math.max(1, Number(cardBillingDayInput) || 1)),
        dueDay: Math.min(31, Math.max(1, Number(cardDueDayInput) || 18)),
        ownerEmail: ctx.personEmail || undefined,
        ownerName: ctx.personName || undefined,
        bankName: cardBankInput.trim() || undefined,
        last4: cleanLast4 || undefined,
        network: cardNetworkInput || undefined,
      };
      if (ctx.isCreate) {
        setDraftCards((prev) =>
          editingCardId ? prev.map((c) => (c.id === editingCardId ? entry : c)) : [...prev, entry]
        );
      } else {
        setFamilyError('');
        setSaving(true);
        try {
          const nextCards = editingCardId
            ? (settings.cards || []).map((c) => (c.id === editingCardId ? entry : c))
            : [...(settings.cards || []), entry];
          await onSaveSettings({ ...settings, cards: nextCards });
        } catch (err) {
          setFamilyError(err instanceof Error ? err.message : 'Failed to save credit card to Google Sheets.');
          setSaving(false);
          return;
        } finally {
          setSaving(false);
        }
      }
      setCardFormOpen(false);
      setEditingCardId('');
      setCardNameInput('');
      setCardLimitInput('');
      setCardBillingDayInput('1');
      setCardDueDayInput('18');
      setCardBankInput('');
      setCardLast4Input('');
      setCardNetworkInput('Visa');
    };

    const isVehiclePolicyType = polType === 'Car' || polType === 'Bike' || polType === 'Vehicle';

    const handleSavePolicyEntry = async () => {
      const prov = polProvider.trim();
      if (!prov) {
        setFamilyError('Please enter an Insurance Provider.');
        return;
      }
      const entry: InsurancePolicy = {
        id: editingPolicyId || uid(),
        type: polType,
        ownerName: ctx.personName || (ctx.isOwner ? ownerDisplay : 'Family'),
        ownerEmail: ctx.personEmail || undefined,
        provider: prov,
        policyNumber: polNumber.trim() || '—',
        premium: Number(polPremium) || 0,
        coverage: polCoverage.trim() || undefined,
        paidDate: polPaidDate || undefined,
        startDate: polStartDate || undefined,
        expiryDate: polExpiryDate || todayISO(),
        remindDaysBefore: Number(polRemindDays) || 0,
        vehicleNumber: isVehiclePolicyType ? polVehicleNumber.trim().toUpperCase() || undefined : undefined,
        vehicleModel: isVehiclePolicyType ? polVehicleModel.trim() || undefined : undefined,
        notes: polNotes.trim() || undefined,
      };
      if (ctx.isCreate) {
        setDraftPolicies((prev) =>
          editingPolicyId ? prev.map((p) => (p.id === editingPolicyId ? entry : p)) : [...prev, entry]
        );
      } else {
        setFamilyError('');
        setSaving(true);
        try {
          const nextPolicies = editingPolicyId
            ? (settings.insurancePolicies || []).map((p) => (p.id === editingPolicyId ? entry : p))
            : [...(settings.insurancePolicies || []), entry];
          await onSaveSettings({ ...settings, insurancePolicies: nextPolicies });
        } catch (err) {
          setFamilyError(err instanceof Error ? err.message : 'Failed to save insurance policy to Google Sheets.');
          setSaving(false);
          return;
        } finally {
          setSaving(false);
        }
      }
      setPolicyFormOpen(false);
      setEditingPolicyId('');
      setPolType('Person');
      setPolProvider('');
      setPolNumber('');
      setPolPremium('');
      setPolCoverage('');
      setPolPaidDate('');
      setPolStartDate(todayISO());
      setPolExpiryDate(todayISO());
      setPolRemindDays('15');
      setPolVehicleNumber('');
      setPolVehicleModel('');
      setPolNotes('');
    };

    const resetServiceDraft = () => {
      setServiceFormOpen(false);
      setEditingServiceId('');
      setSvcDate(todayISO());
      setSvcType('');
      setSvcOdometer('');
      setSvcAmount('');
      setSvcCenter('');
      setSvcNotes('');
    };

    const buildDraftServiceEntry = (): VehicleServiceRecord | null => {
      const sType = svcType.trim();
      const sCenter = svcCenter.trim();
      const sNotes = svcNotes.trim();
      const hasOdo = svcOdometer.trim() !== '' && !Number.isNaN(Number(svcOdometer));
      const hasAmt = svcAmount.trim() !== '' && !Number.isNaN(Number(svcAmount));
      if (!sType && !sCenter && !sNotes && !hasOdo && !hasAmt) return null;
      return {
        id: editingServiceId || uid(),
        date: svcDate || todayISO(),
        serviceType: sType || 'General Service',
        odometerKm: hasOdo ? Number(svcOdometer) : undefined,
        amount: hasAmt ? Number(svcAmount) : undefined,
        serviceCenter: sCenter || undefined,
        notes: sNotes || undefined,
      };
    };

    const handleSaveServiceEntry = () => {
      const draft = buildDraftServiceEntry();
      if (!draft) {
        setFamilyError('Please enter Service Type or service details before saving the service entry.');
        return;
      }
      setFamilyError('');
      setVehServiceHistory((prev) => {
        const next = editingServiceId
          ? prev.map((s) => (s.id === editingServiceId ? draft : s))
          : [...prev, draft];
        return next.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      });
      resetServiceDraft();
    };

    const handleSaveVehicleEntry = async () => {
      const vName = vehName.trim();
      const vReg = vehRegNo.trim().toUpperCase();
      if (!vName && !vReg) {
        setFamilyError('Please enter a Vehicle Model/Name or Registration Number.');
        return;
      }
      let nextServiceHistory = [...vehServiceHistory];
      if (serviceFormOpen) {
        const pendingService = buildDraftServiceEntry();
        if (pendingService) {
          nextServiceHistory = editingServiceId
            ? nextServiceHistory.map((s) => (s.id === editingServiceId ? pendingService : s))
            : [...nextServiceHistory, pendingService];
        }
      }
      nextServiceHistory.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

      const parsedInsPaidAmt =
        vehInsPaidAmount.trim() !== '' && !Number.isNaN(Number(vehInsPaidAmount))
          ? Number(vehInsPaidAmount)
          : undefined;
      const parsedFastagBal =
        vehFastagBalance.trim() !== '' && !Number.isNaN(Number(vehFastagBalance))
          ? Number(vehFastagBalance)
          : undefined;

      const entry: VehicleInfo = {
        id: editingVehicleId || uid(),
        vehicleType: vehType,
        name: vName || vReg,
        registrationNumber: vReg,
        fuelType: vehFuel || undefined,
        purchaseYear: vehYear.trim() || undefined,
        insuranceProvider: vehInsProvider.trim() || undefined,
        insurancePaidDate: vehInsPaidDate || undefined,
        insurancePaidAmount: parsedInsPaidAmt,
        insuranceExpiry: vehInsExpiry || undefined,
        pucExpiry: vehPucExpiry || undefined,
        fastagProvider: vehFastagProvider.trim() || undefined,
        fastagExpiry: vehFastagExpiry || undefined,
        fastagBalance: parsedFastagBal,
        serviceDueDate: vehServiceDue || undefined,
        serviceHistory: nextServiceHistory.length > 0 ? nextServiceHistory : undefined,
        ownerEmail: ctx.personEmail || undefined,
        ownerName: ctx.personName || (ctx.isOwner ? ownerDisplay : 'Family'),
        notes: vehNotes.trim() || undefined,
      };
      if (ctx.isCreate) {
        setDraftVehicles((prev) =>
          editingVehicleId ? prev.map((v) => (v.id === editingVehicleId ? entry : v)) : [...prev, entry]
        );
      } else {
        setFamilyError('');
        setSaving(true);
        try {
          const prevList = settings.vehicles || [];
          const nextVehicles = editingVehicleId
            ? prevList.map((v) => (v.id === editingVehicleId ? entry : v))
            : [...prevList, entry];
          await onSaveSettings({ ...settings, vehicles: nextVehicles });
        } catch (err) {
          setFamilyError(err instanceof Error ? err.message : 'Failed to save vehicle to Google Sheets.');
          setSaving(false);
          return;
        } finally {
          setSaving(false);
        }
      }
      setVehicleFormOpen(false);
      setEditingVehicleId('');
      setVehType('Car');
      setVehName('');
      setVehRegNo('');
      setVehFuel('Petrol');
      setVehYear('');
      setVehInsProvider('');
      setVehInsPaidDate('');
      setVehInsPaidAmount('');
      setVehInsExpiry('');
      setVehPucExpiry('');
      setVehFastagProvider('');
      setVehFastagExpiry('');
      setVehFastagBalance('');
      setVehServiceDue('');
      setVehServiceHistory([]);
      resetServiceDraft();
      setVehNotes('');
    };

    return (
      <div className="space-y-5 pt-2">
        {/* 1. Bank Accounts */}
        <div className="space-y-2.5 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
              <Landmark className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
              Bank Accounts ({ctx.banksList.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setFamilyError('');
                setEditingBankIndex(null);
                setBankNameInput('');
                setBankAccNoInput('');
                setBankIfscInput('');
                setBankTypeInput('Savings');
                setBankFormOpen(true);
              }}
              className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
            >
              + Add Bank Account
            </button>
          </div>

          {ctx.banksList.length === 0 && !bankFormOpen && (
            <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">No bank accounts saved yet.</p>
          )}

          {ctx.banksList.length > 0 && (
            <div className="space-y-2">
              {ctx.banksList.map((acc, idx) => (
                <div
                  key={acc.id || `${acc.bankName}-${acc.accountNumber}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      <span>{acc.bankName || 'Bank Account'}</span>
                      <span className="px-1.5 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                        {acc.accountType || 'Savings'}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                      {acc.accountNumber ? `A/C ${acc.accountNumber}` : 'No account number'}
                      {acc.ifsc ? ` · IFSC ${acc.ifsc}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setFamilyError('');
                        setEditingBankIndex(idx);
                        setBankNameInput(acc.bankName || '');
                        setBankAccNoInput(acc.accountNumber || '');
                        setBankIfscInput(acc.ifsc || '');
                        setBankTypeInput(acc.accountType || 'Savings');
                        setBankFormOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#EFE9DC] dark:hover:bg-[#223047]"
                    >
                      <Edit3 className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAssetDelete({
                          kind: 'bank',
                          label: `${acc.bankName || 'Bank Account'}${acc.accountNumber ? ` (${acc.accountNumber})` : ''}`,
                          bankIndex: idx,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#B83B3B]/30 bg-white dark:bg-[#131C2B] text-[11px] font-semibold text-[#B83B3B] dark:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                    >
                      <Trash2 className="w-3 h-3" /> Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {bankFormOpen && (
            <div className="p-3 rounded-lg border border-[#2F6647]/35 bg-[#FAF8F3] dark:bg-[#1A2538] space-y-2.5">
              <div className="text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7]">
                {editingBankIndex !== null ? 'Edit Bank Account' : 'Add Bank Account'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <SelectWithCustom
                  value={bankNameInput}
                  onChange={setBankNameInput}
                  options={BANK_PROVIDER_OPTIONS}
                  placeholder="Select Bank..."
                  customPlaceholder="Enter bank name (e.g. Post Office, Grameen)"
                />
                <input
                  value={bankAccNoInput}
                  onChange={(e) => setBankAccNoInput(e.target.value)}
                  placeholder="Account No."
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
                <input
                  value={bankIfscInput}
                  onChange={(e) => setBankIfscInput(e.target.value.toUpperCase())}
                  placeholder="IFSC Code"
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs uppercase"
                />
                <select
                  value={bankTypeInput}
                  onChange={(e) => setBankTypeInput(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  <option value="Savings">Savings</option>
                  <option value="Current">Current</option>
                  <option value="Salary">Salary</option>
                  <option value="Joint">Joint</option>
                </select>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBankFormOpen(false);
                    setEditingBankIndex(null);
                  }}
                  className="px-3 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveBankEntry()}
                  className="px-3.5 py-1.5 rounded bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
                >
                  {editingBankIndex !== null ? 'Update Bank' : 'Save Bank'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 2. Credit Cards */}
        <div className="space-y-2.5 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
              <CreditCard className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
              Credit Cards ({ctx.personCards.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setFamilyError('');
                setEditingCardId('');
                setCardNameInput('');
                setCardLimitInput('');
                setCardBillingDayInput('1');
                setCardDueDayInput('18');
                setCardBankInput('');
                setCardLast4Input('');
                setCardNetworkInput('Visa');
                setCardFormOpen(true);
              }}
              className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
            >
              + Add Credit Card
            </button>
          </div>

          {ctx.personCards.length === 0 && !cardFormOpen && (
            <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">No credit cards saved for this person.</p>
          )}

          {ctx.personCards.length > 0 && (
            <div className="space-y-2">
              {ctx.personCards.map((c) => (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      <span>{c.name}</span>
                      {c.last4 && (
                        <span className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                          •••• {c.last4}
                        </span>
                      )}
                      {c.network && (
                        <span className="px-1.5 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          {c.network}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                      Limit {formatINR(c.creditLimit)} · Bill Day {c.billingDay} · Due Day {c.dueDay}
                      {c.bankName ? ` · ${c.bankName}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setFamilyError('');
                        setEditingCardId(c.id);
                        setCardNameInput(c.name);
                        setCardLimitInput(String(c.creditLimit || ''));
                        setCardBillingDayInput(String(c.billingDay || 1));
                        setCardDueDayInput(String(c.dueDay || 18));
                        setCardBankInput(c.bankName || '');
                        setCardLast4Input(c.last4 || '');
                        setCardNetworkInput(c.network || 'Visa');
                        setCardFormOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#EFE9DC] dark:hover:bg-[#223047]"
                    >
                      <Edit3 className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAssetDelete({
                          kind: 'card',
                          label: `${c.name}${c.last4 ? ` (•••• ${c.last4})` : ''}`,
                          itemId: c.id,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#B83B3B]/30 bg-white dark:bg-[#131C2B] text-[11px] font-semibold text-[#B83B3B] dark:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                    >
                      <Trash2 className="w-3 h-3" /> Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {cardFormOpen && (
            <div className="p-3 rounded-lg border border-[#2F6647]/35 bg-[#FAF8F3] dark:bg-[#1A2538] space-y-2.5">
              <div className="text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7]">
                {editingCardId ? 'Edit Credit Card' : 'Add Credit Card'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <input
                  value={cardNameInput}
                  onChange={(e) => setCardNameInput(e.target.value)}
                  placeholder="Card name (e.g. SBI SimplyClick)"
                  className="sm:col-span-2 px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                />
                <input
                  type="number"
                  min="1000"
                  value={cardLimitInput}
                  onChange={(e) => setCardLimitInput(e.target.value)}
                  placeholder="Credit limit (INR)"
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
                <SelectWithCustom
                  value={cardBankInput}
                  onChange={setCardBankInput}
                  options={BANK_PROVIDER_OPTIONS}
                  placeholder="Issuer bank (optional)..."
                  customPlaceholder="Enter issuer bank name"
                />
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={cardBillingDayInput}
                  onChange={(e) => setCardBillingDayInput(e.target.value)}
                  placeholder="Billing day (1-31)"
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={cardDueDayInput}
                  onChange={(e) => setCardDueDayInput(e.target.value)}
                  placeholder="Due day (1-31)"
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
                <input
                  maxLength={4}
                  value={cardLast4Input}
                  onChange={(e) => setCardLast4Input(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="Last 4 digits"
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
                <select
                  value={cardNetworkInput}
                  onChange={(e) => setCardNetworkInput(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  {['Visa', 'Mastercard', 'RuPay', 'Amex', 'Diners', 'Other'].map((net) => (
                    <option key={net} value={net}>{net}</option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCardFormOpen(false);
                    setEditingCardId('');
                  }}
                  className="px-3 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveCardEntry()}
                  className="px-3.5 py-1.5 rounded bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
                >
                  {editingCardId ? 'Update Card' : 'Save Card'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 3. Insurance Policies */}
        <div className="space-y-2.5 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
              <Shield className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
              Insurance Policies ({ctx.personPolicies.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setFamilyError('');
                setEditingPolicyId('');
                setPolType('Person');
                setPolProvider('');
                setPolNumber('');
                setPolPremium('');
                setPolCoverage('');
                setPolPaidDate('');
                setPolStartDate(todayISO());
                setPolExpiryDate(todayISO());
                setPolRemindDays('15');
                setPolVehicleNumber('');
                setPolVehicleModel('');
                setPolNotes('');
                setPolicyFormOpen(true);
              }}
              className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
            >
              + Add Insurance Policy
            </button>
          </div>

          {ctx.personPolicies.length === 0 && !policyFormOpen && (
            <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">No insurance policies saved for this person.</p>
          )}

          {ctx.personPolicies.length > 0 && (
            <div className="space-y-2">
              {ctx.personPolicies.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      <span>{p.type} Insurance · {p.provider}</span>
                      {p.coverage && (
                        <span className="px-1.5 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          Cover {p.coverage}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                      Policy {p.policyNumber || '—'} · Premium {formatINR(p.premium)}
                      {p.paidDate ? ` (Paid ${fmtDateHuman(p.paidDate)})` : ''} · Expires {fmtDateHuman(p.expiryDate)}
                    </div>
                    {(p.vehicleModel || p.vehicleNumber) && (
                      <div className="text-[11px] font-mono-num text-[#2F6647] dark:text-[#57B67D] mt-0.5">
                        Vehicle: {[p.vehicleModel, p.vehicleNumber].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    {p.notes && (
                      <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-0.5">{p.notes}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setFamilyError('');
                        setEditingPolicyId(p.id);
                        setPolType(p.type);
                        setPolProvider(p.provider);
                        setPolNumber(p.policyNumber);
                        setPolPremium(String(p.premium || ''));
                        setPolCoverage(p.coverage || '');
                        setPolPaidDate(p.paidDate || '');
                        setPolStartDate(p.startDate || todayISO());
                        setPolExpiryDate(p.expiryDate || todayISO());
                        setPolRemindDays(String(p.remindDaysBefore ?? 15));
                        setPolVehicleNumber(p.vehicleNumber || '');
                        setPolVehicleModel(p.vehicleModel || '');
                        setPolNotes(p.notes || '');
                        setPolicyFormOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#EFE9DC] dark:hover:bg-[#223047]"
                    >
                      <Edit3 className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAssetDelete({
                          kind: 'policy',
                          label: `${p.type} Insurance · ${p.provider}`,
                          itemId: p.id,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#B83B3B]/30 bg-white dark:bg-[#131C2B] text-[11px] font-semibold text-[#B83B3B] dark:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                    >
                      <Trash2 className="w-3 h-3" /> Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {policyFormOpen && (
            <div className="p-3 rounded-lg border border-[#2F6647]/35 bg-[#FAF8F3] dark:bg-[#1A2538] space-y-2.5">
              <div className="text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7]">
                {editingPolicyId ? 'Edit Insurance Policy' : 'Add Insurance Policy'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                <select
                  value={polType}
                  onChange={(e) => setPolType(e.target.value as InsurancePolicy['type'])}
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  {(['Person', 'Health', 'Life', 'Car', 'Bike', 'Vehicle', 'Property', 'Other'] as const).map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
                <SelectWithCustom
                  value={polProvider}
                  onChange={setPolProvider}
                  options={INSURANCE_PROVIDER_OPTIONS}
                  placeholder="Select Insurance Provider..."
                  customPlaceholder="Enter insurance provider name"
                />
                <input
                  value={polNumber}
                  onChange={(e) => setPolNumber(e.target.value)}
                  placeholder="Policy number"
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
                <input
                  type="number"
                  value={polPremium}
                  onChange={(e) => setPolPremium(e.target.value)}
                  placeholder="Paid / Annual premium (INR)"
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
                <input
                  value={polCoverage}
                  onChange={(e) => setPolCoverage(e.target.value)}
                  placeholder="Coverage (e.g. 10L)"
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                />
                <input
                  type="number"
                  min="0"
                  value={polRemindDays}
                  onChange={(e) => setPolRemindDays(e.target.value)}
                  placeholder="Remind days before expiry"
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
                <label className="text-[11px]">
                  <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Paid Date</span>
                  <input
                    type="date"
                    value={polPaidDate}
                    onChange={(e) => setPolPaidDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                  />
                </label>
                <label className="text-[11px]">
                  <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Start Date</span>
                  <input
                    type="date"
                    value={polStartDate}
                    onChange={(e) => setPolStartDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                  />
                </label>
                <label className="text-[11px]">
                  <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Expiry Date</span>
                  <input
                    type="date"
                    value={polExpiryDate}
                    onChange={(e) => setPolExpiryDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                  />
                </label>
              </div>
              <input
                value={polNotes}
                onChange={(e) => setPolNotes(e.target.value)}
                placeholder="Notes / NCB / agent / payment ref"
                className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
              />
              {isVehiclePolicyType && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {ctx.personVehicles.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => {
                        const v = ctx.personVehicles.find((item) => item.id === e.target.value);
                        if (v) {
                          setPolVehicleNumber(v.registrationNumber);
                          setPolVehicleModel(v.name);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                    >
                      <option value="">Link saved vehicle...</option>
                      {ctx.personVehicles.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.vehicleType}: {v.name} ({v.registrationNumber || 'No Reg'})
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    value={polVehicleNumber}
                    onChange={(e) => setPolVehicleNumber(e.target.value.toUpperCase())}
                    placeholder="Vehicle Reg No"
                    className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs uppercase"
                  />
                  <input
                    value={polVehicleModel}
                    onChange={(e) => setPolVehicleModel(e.target.value)}
                    placeholder="Vehicle model"
                    className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                  />
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPolicyFormOpen(false);
                    setEditingPolicyId('');
                  }}
                  className="px-3 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSavePolicyEntry()}
                  className="px-3.5 py-1.5 rounded bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
                >
                  {editingPolicyId ? 'Update Policy' : 'Save Policy'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 4. Vehicles */}
        <div className="space-y-2.5 pt-3 border-t border-[#EFE9DC] dark:border-[#27354A]">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
              <Car className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
              Vehicles ({ctx.personVehicles.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setFamilyError('');
                setEditingVehicleId('');
                setVehType('Car');
                setVehName('');
                setVehRegNo('');
                setVehFuel('Petrol');
                setVehYear('');
                setVehInsProvider('');
                setVehInsPaidDate('');
                setVehInsPaidAmount('');
                setVehInsExpiry('');
                setVehPucExpiry('');
                setVehFastagProvider('');
                setVehFastagExpiry('');
                setVehFastagBalance('');
                setVehServiceDue('');
                setVehServiceHistory([]);
                resetServiceDraft();
                setVehNotes('');
                setVehicleFormOpen(true);
              }}
              className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
            >
              + Add Vehicle
            </button>
          </div>

          {ctx.personVehicles.length === 0 && !vehicleFormOpen && (
            <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">No vehicles saved for this person.</p>
          )}

          {ctx.personVehicles.length > 0 && (
            <div className="space-y-2">
              {ctx.personVehicles.map((v) => {
                const doneServices = [...(v.serviceHistory || [])].sort((a, b) =>
                  (b.date || '').localeCompare(a.date || '')
                );
                const hasIns =
                  Boolean(v.insuranceProvider || v.insurancePaidDate || v.insuranceExpiry) ||
                  v.insurancePaidAmount !== undefined;
                const hasFastag =
                  Boolean(v.fastagProvider || v.fastagExpiry) || v.fastagBalance !== undefined;
                return (
                  <div
                    key={v.id}
                    className="px-3 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] space-y-1.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          <span>{v.vehicleType} · {v.name}</span>
                          {v.registrationNumber && (
                            <span className="px-1.5 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] font-mono-num text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                              {v.registrationNumber}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                          {[
                            v.fuelType,
                            v.purchaseYear ? `Year ${v.purchaseYear}` : '',
                            v.pucExpiry ? `PUC Exp ${fmtDateHuman(v.pucExpiry)}` : '',
                            v.serviceDueDate ? `Next Service ${fmtDateHuman(v.serviceDueDate)}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ') || 'No basic dates added'}
                        </div>
                        {hasIns && (
                          <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] font-mono-num">
                            Insurance:{' '}
                            {[
                              v.insuranceProvider || '',
                              v.insurancePaidAmount !== undefined ? `Paid ${formatINR(v.insurancePaidAmount)}` : '',
                              v.insurancePaidDate ? `on ${fmtDateHuman(v.insurancePaidDate)}` : '',
                              v.insuranceExpiry ? `Exp ${fmtDateHuman(v.insuranceExpiry)}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                        {hasFastag && (
                          <div className="text-[11px] text-[#2F6647] dark:text-[#57B67D] font-mono-num">
                            FASTag:{' '}
                            {[
                              v.fastagProvider || '',
                              v.fastagBalance !== undefined ? `Bal ${formatINR(v.fastagBalance)}` : '',
                              v.fastagExpiry ? `Exp ${fmtDateHuman(v.fastagExpiry)}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                        {v.notes && (
                          <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">{v.notes}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setFamilyError('');
                            setEditingVehicleId(v.id);
                            setVehType(v.vehicleType);
                            setVehName(v.name);
                            setVehRegNo(v.registrationNumber);
                            setVehFuel(v.fuelType || 'Petrol');
                            setVehYear(v.purchaseYear || '');
                            setVehInsProvider(v.insuranceProvider || '');
                            setVehInsPaidDate(v.insurancePaidDate || '');
                            setVehInsPaidAmount(
                              v.insurancePaidAmount !== undefined ? String(v.insurancePaidAmount) : ''
                            );
                            setVehInsExpiry(v.insuranceExpiry || '');
                            setVehPucExpiry(v.pucExpiry || '');
                            setVehFastagProvider(v.fastagProvider || '');
                            setVehFastagExpiry(v.fastagExpiry || '');
                            setVehFastagBalance(
                              v.fastagBalance !== undefined ? String(v.fastagBalance) : ''
                            );
                            setVehServiceDue(v.serviceDueDate || '');
                            setVehServiceHistory(v.serviceHistory || []);
                            resetServiceDraft();
                            setVehNotes(v.notes || '');
                            setVehicleFormOpen(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#EFE9DC] dark:hover:bg-[#223047]"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingAssetDelete({
                              kind: 'vehicle',
                              label: `${v.vehicleType} · ${v.name}${v.registrationNumber ? ` (${v.registrationNumber})` : ''}`,
                              itemId: v.id,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#B83B3B]/30 bg-white dark:bg-[#131C2B] text-[11px] font-semibold text-[#B83B3B] dark:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      </div>
                    </div>

                    {doneServices.length > 0 && (
                      <div className="pt-1.5 border-t border-[#E4DDD0]/70 dark:border-[#27354A]/80 space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-[#535E70] dark:text-[#A6B3C6]">
                          Already Done Services ({doneServices.length})
                        </div>
                        {doneServices.map((s) => (
                          <div
                            key={s.id}
                            className="text-[11px] font-mono-num text-[#192231] dark:text-[#EEF2F7] flex flex-wrap items-center gap-x-2 gap-y-0.5"
                          >
                            <span className="font-semibold text-[#2F6647] dark:text-[#57B67D]">
                              {fmtDateHuman(s.date)}
                            </span>
                            <span>{s.serviceType}</span>
                            {s.odometerKm !== undefined && (
                              <span className="text-[#535E70] dark:text-[#A6B3C6]">
                                {s.odometerKm.toLocaleString('en-IN')} km
                              </span>
                            )}
                            {s.amount !== undefined && (
                              <span className="font-semibold">{formatINR(s.amount)}</span>
                            )}
                            {s.serviceCenter && (
                              <span className="text-[#535E70] dark:text-[#A6B3C6]">@ {s.serviceCenter}</span>
                            )}
                            {s.notes && (
                              <span className="text-[#535E70] dark:text-[#A6B3C6]">· {s.notes}</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {vehicleFormOpen && (
            <div className="p-3 rounded-lg border border-[#2F6647]/35 bg-[#FAF8F3] dark:bg-[#1A2538] space-y-3">
              <div className="text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7]">
                {editingVehicleId ? 'Edit Vehicle' : 'Add Vehicle'}
              </div>

              {/* Vehicle Basics */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                <select
                  value={vehType}
                  onChange={(e) => setVehType(e.target.value as VehicleInfo['vehicleType'])}
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  {(['Car', 'Bike', 'Scooter', 'EV', 'Tractor', 'Commercial', 'Other'] as const).map((vt) => (
                    <option key={vt} value={vt}>{vt}</option>
                  ))}
                </select>
                <input
                  value={vehName}
                  onChange={(e) => setVehName(e.target.value)}
                  placeholder="Model / Name (e.g. Hyundai Creta)"
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                />
                <input
                  value={vehRegNo}
                  onChange={(e) => setVehRegNo(e.target.value.toUpperCase())}
                  placeholder="Reg No. (e.g. TN 38 AB 1234)"
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs uppercase"
                />
                <select
                  value={vehFuel}
                  onChange={(e) => setVehFuel(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  {['Petrol', 'Diesel', 'Electric', 'CNG', 'Hybrid', 'Other'].map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
                <SelectWithCustom
                  value={vehYear}
                  onChange={setVehYear}
                  options={VEHICLE_YEAR_OPTIONS}
                  placeholder="Purchase Year..."
                  customPlaceholder="Enter year (e.g. 2025)"
                  selectClassName="font-mono-num"
                />
              </div>

              {/* Insurance Paid & Expiry Details */}
              <div className="p-2.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-white/70 dark:bg-[#131C2B]/70 space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-[#535E70] dark:text-[#A6B3C6]">
                  Insurance Paid &amp; Expiry Details
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  <div className="text-[11px]">
                    <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Insurance Provider</span>
                    <SelectWithCustom
                      value={vehInsProvider}
                      onChange={setVehInsProvider}
                      options={INSURANCE_PROVIDER_OPTIONS}
                      placeholder="Select Provider..."
                      customPlaceholder="Enter insurance provider"
                    />
                  </div>
                  <label className="text-[11px]">
                    <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Insurance Paid Date</span>
                    <input
                      type="date"
                      value={vehInsPaidDate}
                      onChange={(e) => setVehInsPaidDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                    />
                  </label>
                  <label className="text-[11px]">
                    <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Insurance Paid Amount (₹)</span>
                    <input
                      type="number"
                      min="0"
                      value={vehInsPaidAmount}
                      onChange={(e) => setVehInsPaidAmount(e.target.value)}
                      placeholder="e.g. 14500"
                      className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                    />
                  </label>
                  <label className="text-[11px]">
                    <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Insurance Expiry</span>
                    <input
                      type="date"
                      value={vehInsExpiry}
                      onChange={(e) => setVehInsExpiry(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                    />
                  </label>
                </div>
              </div>

              {/* PUC, FASTag & Next Service Details */}
              <div className="p-2.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-white/70 dark:bg-[#131C2B]/70 space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-[#535E70] dark:text-[#A6B3C6]">
                  FASTag Balance &amp; Expiry / PUC / Next Service
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                  <div className="text-[11px]">
                    <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">FASTag Bank / Provider</span>
                    <SelectWithCustom
                      value={vehFastagProvider}
                      onChange={setVehFastagProvider}
                      options={FASTAG_PROVIDER_OPTIONS}
                      placeholder="Select FASTag Bank..."
                      customPlaceholder="Enter FASTag bank / provider"
                    />
                  </div>
                  <label className="text-[11px]">
                    <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">FASTag Balance (₹)</span>
                    <input
                      type="number"
                      min="0"
                      value={vehFastagBalance}
                      onChange={(e) => setVehFastagBalance(e.target.value)}
                      placeholder="e.g. 650"
                      className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                    />
                  </label>
                  <label className="text-[11px]">
                    <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">FASTag Expiry</span>
                    <input
                      type="date"
                      value={vehFastagExpiry}
                      onChange={(e) => setVehFastagExpiry(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                    />
                  </label>
                  <label className="text-[11px]">
                    <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">PUC Expiry</span>
                    <input
                      type="date"
                      value={vehPucExpiry}
                      onChange={(e) => setVehPucExpiry(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                    />
                  </label>
                  <label className="text-[11px]">
                    <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Next Service Date</span>
                    <input
                      type="date"
                      value={vehServiceDue}
                      onChange={(e) => setVehServiceDue(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                    />
                  </label>
                </div>
              </div>

              {/* Already Done Services / Service History */}
              <div className="p-2.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-white/70 dark:bg-[#131C2B]/70 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[#535E70] dark:text-[#A6B3C6]">
                    Already Done Services ({vehServiceHistory.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setFamilyError('');
                      setEditingServiceId('');
                      setSvcDate(todayISO());
                      setSvcType('');
                      setSvcOdometer('');
                      setSvcAmount('');
                      setSvcCenter('');
                      setSvcNotes('');
                      setServiceFormOpen(true);
                    }}
                    className="text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
                  >
                    + Add Done Service
                  </button>
                </div>

                {vehServiceHistory.length === 0 && !serviceFormOpen && (
                  <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                    No completed services recorded yet. Add past free/paid services, km reading, amount, and service center.
                  </p>
                )}

                {vehServiceHistory.length > 0 && (
                  <div className="space-y-1.5">
                    {vehServiceHistory.map((s) => (
                      <div
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[11px]"
                      >
                        <div className="min-w-0 font-mono-num">
                          <span className="font-semibold text-[#2F6647] dark:text-[#57B67D]">
                            {fmtDateHuman(s.date)}
                          </span>{' '}
                          · <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{s.serviceType}</span>
                          {s.odometerKm !== undefined ? ` · ${s.odometerKm.toLocaleString('en-IN')} km` : ''}
                          {s.amount !== undefined ? ` · ${formatINR(s.amount)}` : ''}
                          {s.serviceCenter ? ` · ${s.serviceCenter}` : ''}
                          {s.notes ? ` · ${s.notes}` : ''}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setFamilyError('');
                              setEditingServiceId(s.id);
                              setSvcDate(s.date || todayISO());
                              setSvcType(s.serviceType);
                              setSvcOdometer(s.odometerKm !== undefined ? String(s.odometerKm) : '');
                              setSvcAmount(s.amount !== undefined ? String(s.amount) : '');
                              setSvcCenter(s.serviceCenter || '');
                              setSvcNotes(s.notes || '');
                              setServiceFormOpen(true);
                            }}
                            className="px-2 py-0.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[10px] font-semibold text-[#192231] dark:text-[#EEF2F7]"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setVehServiceHistory((prev) => prev.filter((item) => item.id !== s.id))
                            }
                            className="px-2 py-0.5 rounded border border-[#B83B3B]/30 bg-white dark:bg-[#131C2B] text-[10px] font-semibold text-[#B83B3B] dark:text-[#EA7373]"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {serviceFormOpen && (
                  <div className="p-2.5 rounded border border-[#2F6647]/30 bg-[#FAF8F3] dark:bg-[#1A2538] space-y-2">
                    <div className="text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      {editingServiceId ? 'Edit Done Service' : 'Add Done Service'}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                      <label className="text-[11px]">
                        <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Service Done Date</span>
                        <input
                          type="date"
                          value={svcDate}
                          onChange={(e) => setSvcDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                        />
                      </label>
                      <div className="text-[11px]">
                        <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Service Type</span>
                        <SelectWithCustom
                          value={svcType}
                          onChange={setSvcType}
                          options={VEHICLE_SERVICE_TYPE_OPTIONS}
                          placeholder="Select Service Type..."
                          customPlaceholder="Enter custom service type"
                        />
                      </div>
                      <label className="text-[11px]">
                        <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Odometer (km)</span>
                        <input
                          type="number"
                          min="0"
                          value={svcOdometer}
                          onChange={(e) => setSvcOdometer(e.target.value)}
                          placeholder="e.g. 10250"
                          className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                        />
                      </label>
                      <label className="text-[11px]">
                        <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Amount Paid (₹)</span>
                        <input
                          type="number"
                          min="0"
                          value={svcAmount}
                          onChange={(e) => setSvcAmount(e.target.value)}
                          placeholder="e.g. 4200"
                          className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                        />
                      </label>
                      <label className="text-[11px]">
                        <span className="block text-[#535E70] dark:text-[#A6B3C6] mb-0.5">Service Center</span>
                        <input
                          value={svcCenter}
                          onChange={(e) => setSvcCenter(e.target.value)}
                          placeholder="e.g. Maruti Arena / Nexa"
                          className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                        />
                      </label>
                    </div>
                    <input
                      value={svcNotes}
                      onChange={(e) => setSvcNotes(e.target.value)}
                      placeholder="Work done / parts replaced / invoice ref"
                      className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={resetServiceDraft}
                        className="px-2.5 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveServiceEntry}
                        className="px-3 py-1 rounded bg-[#2F6647] text-white text-[11px] font-semibold hover:bg-[#255239]"
                      >
                        {editingServiceId ? 'Update Service' : 'Add Service to Vehicle'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <input
                value={vehNotes}
                onChange={(e) => setVehNotes(e.target.value)}
                placeholder="Vehicle notes (chassis / engine no / RC)"
                className="w-full px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setVehicleFormOpen(false);
                    setEditingVehicleId('');
                    resetServiceDraft();
                  }}
                  className="px-3 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveVehicleEntry()}
                  className="px-3.5 py-1.5 rounded bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
                >
                  {editingVehicleId ? 'Update Vehicle' : 'Save Vehicle'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const ownerDisplay = ownerName.trim() || ownerDisplayName(settings);
  const ownerAutoCfg = getUserAutoExpenseAccess(ownerCleanEmail, 'owner', settings);
  const previewMember = previewUserEmail
    ? settings.familyMembers.find((m) => m.email.trim().toLowerCase() === previewUserEmail.trim().toLowerCase())
    : undefined;
  const activeEditMember =
    editorMode.type === 'editMember'
      ? settings.familyMembers.find((m) => m.id === editorMode.memberId)
      : undefined;

  return (
    <div className="space-y-6">
      {!embedded && (
        <header>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            {ownerDisplay} Profile, Household Directory, Permissions &amp; Personal Details
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Family Members</h1>
        </header>
      )}

      {isRealOwner && previewUserEmail && onSetPreviewUser && (
        <div className="px-3.5 py-2.5 rounded-lg border border-[#B87914]/40 bg-[#FDF5E6] dark:bg-[#2C2212] flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[#7A4E0B] dark:text-[#F4C46D] inline-flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5 shrink-0" />
            Previewing workspace as{' '}
            <strong>{previewMember ? `${previewMember.name} (${previewUserEmail})` : previewUserEmail}</strong>
          </span>
          <button
            type="button"
            onClick={() => onSetPreviewUser('')}
            className="px-3 py-1 rounded-md bg-[#8F5B09] text-white font-semibold hover:bg-[#7A4E0B]"
          >
            Exit Preview
          </button>
        </div>
      )}

      {editorMode.type === 'editOwner' && userRole === 'owner' ? (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setEditorMode({ type: 'list' })}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Family Members
          </button>

          <Panel>
            <SectionHeading
              title={`Edit Primary Profile · ${ownerDisplay}`}
              subtitle={settings.ownerEmail || 'Primary Account Holder'}
              action={
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                  <Shield className="w-3.5 h-3.5" /> Full Access
                </span>
              }
            />
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setFamilyError('');
                setSaving(true);
                const nextUserAccess = { ...(settings.autoExpenseConfig?.userAccess || {}) };
                if (ownerCleanEmail) {
                  nextUserAccess[ownerCleanEmail] = {
                    gmailEnabled: ownerGmailEnabled,
                    messagesEnabled: ownerMessagesEnabled,
                  };
                }
                try {
                  await onSaveSettings({
                    ...settings,
                    ownerProfile: {
                      ...settings.ownerProfile,
                      name: ownerName.trim(),
                      email: settings.ownerEmail,
                      birthday: ownerBirthday,
                      mobile: ownerMobile1.trim(),
                      mobile1: ownerMobile1.trim(),
                      mobile2: ownerMobile2.trim(),
                      bankAccounts: ownerBanks.filter((b) => b.bankName.trim() || b.accountNumber.trim()),
                    },
                    autoExpenseConfig: {
                      ...(settings.autoExpenseConfig || { userAccess: {} }),
                      userAccess: nextUserAccess,
                    },
                  });
                  setEditorMode({ type: 'list' });
                } catch (err) {
                  setFamilyError(err instanceof Error ? err.message : 'Failed to save profile to Google Sheets.');
                } finally {
                  setSaving(false);
                }
              }}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Your Name</span>
                  <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Enter your name" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Birthday</span>
                  <input type="date" value={ownerBirthday} onChange={(e) => setOwnerBirthday(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Mobile 1</span>
                  <input value={ownerMobile1} onChange={(e) => setOwnerMobile1(e.target.value)} placeholder="Mobile 1" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Mobile 2 (optional)</span>
                  <input value={ownerMobile2} onChange={(e) => setOwnerMobile2(e.target.value)} placeholder="Mobile 2 (optional)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
                </label>
              </div>

              <div className="space-y-2 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                      Workspace &amp; Auto-Tracker Permissions
                    </span>
                    <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                      Full Access to all modules, private &ldquo;Only me&rdquo; entries, approvals, backups, investments, and family permissions.
                    </p>
                  </div>
                  {goToTab && (
                    <button
                      type="button"
                      onClick={() => goToTab('autoTracker')}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Open Auto-Tracker
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <label
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-medium cursor-pointer ${
                      ownerGmailEnabled
                        ? 'border-[#2F6647]/40 bg-[#E9F3ED]/60 dark:bg-[#1D3226] text-[#192231] dark:text-[#EEF2F7]'
                        : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={ownerGmailEnabled}
                      onChange={() => setOwnerGmailEnabled(!ownerGmailEnabled)}
                      className="accent-[#2F6647]"
                    />
                    <Mail className="w-3.5 h-3.5 shrink-0" />
                    <span>Gmail Detect</span>
                  </label>
                  <label
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-medium cursor-pointer ${
                      ownerMessagesEnabled
                        ? 'border-[#2F6647]/40 bg-[#E9F3ED]/60 dark:bg-[#1D3226] text-[#192231] dark:text-[#EEF2F7]'
                        : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={ownerMessagesEnabled}
                      onChange={() => setOwnerMessagesEnabled(!ownerMessagesEnabled)}
                      className="accent-[#2F6647]"
                    />
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                    <span>Messages Detect</span>
                  </label>
                </div>
              </div>

              {renderPersonalAssetsEditor({
                isOwner: true,
                isCreate: false,
                personEmail: ownerCleanEmail,
                personName: ownerName.trim() || ownerDisplay,
                banksList: ownerBanks,
                setBanksList: setOwnerBanks,
                personCards: cardsForOwner,
                personPolicies: policiesForOwner,
                personVehicles: vehiclesForOwner,
              })}

              {familyError && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">{familyError}</p>}
              <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
                <button
                  type="button"
                  onClick={() => setEditorMode({ type: 'list' })}
                  className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]"
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-5 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60">
                  {saving ? 'Saving...' : 'Save Profile'}
                </button>
              </div>
            </form>
          </Panel>
        </div>
      ) : (editorMode.type === 'createMember' || editorMode.type === 'editMember') && userRole === 'owner' ? (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => {
              resetMemberForm();
              setEditorMode({ type: 'list' });
            }}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Family Members
          </button>

          <Panel>
            <SectionHeading
              title={editorMode.type === 'editMember' ? `Edit Family Member · ${name || 'Profile'}` : 'Add Family Member'}
              subtitle="Manage personal details, access permissions, bank accounts, credit cards, insurance policies, and vehicles"
            />
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!name.trim()) return;
                setFamilyError('');
                const cleanEmail = email.trim().toLowerCase();
                if (cleanEmail && cleanEmail === settings.ownerEmail.trim().toLowerCase()) {
                  setFamilyError(`Email "${cleanEmail}" belongs to the Primary Owner account and cannot be added as a family member.`);
                  return;
                }
                const emailCollision = cleanEmail
                  ? settings.familyMembers.find(
                      (x) => x.id !== editingMemberId && x.email.trim().toLowerCase() === cleanEmail
                    )
                  : undefined;
                if (emailCollision) {
                  setFamilyError(`Email "${cleanEmail}" is already assigned to ${emailCollision.name}.`);
                  return;
                }
                const baseMods = Array.from(new Set<TabKey>(['dashboard', 'more', ...allowedModules]));
                const normalizedMods =
                  gmailEnabled || messagesEnabled
                    ? Array.from(new Set<TabKey>([...baseMods, 'autoTracker']))
                    : baseMods;
                const autoAccess: AutoExpenseAccess = { gmailEnabled, messagesEnabled };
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
                  autoExpenseAccess: autoAccess,
                };
                const existingMem = editingMemberId
                  ? settings.familyMembers.find((x) => x.id === editingMemberId)
                  : undefined;
                const prevEmail = existingMem?.email.trim().toLowerCase() || '';
                const prevName = existingMem?.name.trim() || '';
                if (memberDupMatches.length > 0) {
                  setPendingDuplicateMember({
                    profile,
                    prevEmail,
                    prevName,
                    matches: memberDupMatches.map((m) => m.summary),
                  });
                  return;
                }
                await commitMemberSave(profile, prevEmail, prevName);
              }}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Full Name</span>
                  <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Google Email (Workspace Login Access)</span>
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="family@gmail.com" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Relationship</span>
                  <input value={relationship} onChange={(e) => setRelationship(e.target.value)} placeholder="Relationship" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Birthday</span>
                  <input type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Mobile 1</span>
                  <input value={mobile1} onChange={(e) => setMobile1(e.target.value)} placeholder="Mobile 1" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
                </label>
                <label className="block text-xs">
                  <span className="block font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Mobile 2 (optional)</span>
                  <input value={mobile2} onChange={(e) => setMobile2(e.target.value)} placeholder="Mobile 2 (optional)" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
                </label>
              </div>

              <div className="space-y-2 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                    Allowed Sections ({allowedModules.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setAllowedModules(DEFAULT_FAMILY_MODULES)}
                    className="text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
                  >
                    Reset Standard
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5">
                  {FAMILY_MODULE_OPTIONS.map((opt) => {
                    const checked = allowedModules.includes(opt.key);
                    const locked = opt.key === 'dashboard' || opt.key === 'more';
                    return (
                      <label
                        key={opt.key}
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-[11px] cursor-pointer ${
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

              <div className="space-y-2 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
                <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                  Messages &amp; Gmail Auto-Expense Access
                </span>
                <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                  Auto-detected expenses wait as Pending for Owner approval before posting.
                </p>
                <div className="flex flex-wrap gap-2">
                  <label
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-medium cursor-pointer ${
                      gmailEnabled
                        ? 'border-[#2F6647]/40 bg-[#E9F3ED]/60 dark:bg-[#1D3226] text-[#192231] dark:text-[#EEF2F7]'
                        : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={gmailEnabled}
                      onChange={() => {
                        const next = !gmailEnabled;
                        setGmailEnabled(next);
                        setAllowedModules((prev) =>
                          next || messagesEnabled
                            ? Array.from(new Set<TabKey>([...prev, 'autoTracker']))
                            : prev.filter((k) => k !== 'autoTracker')
                        );
                      }}
                      className="accent-[#2F6647]"
                    />
                    <Mail className="w-3.5 h-3.5 shrink-0" />
                    <span>Gmail Detect</span>
                  </label>
                  <label
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-medium cursor-pointer ${
                      messagesEnabled
                        ? 'border-[#2F6647]/40 bg-[#E9F3ED]/60 dark:bg-[#1D3226] text-[#192231] dark:text-[#EEF2F7]'
                        : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={messagesEnabled}
                      onChange={() => {
                        const next = !messagesEnabled;
                        setMessagesEnabled(next);
                        setAllowedModules((prev) =>
                          next || gmailEnabled
                            ? Array.from(new Set<TabKey>([...prev, 'autoTracker']))
                            : prev.filter((k) => k !== 'autoTracker')
                        );
                      }}
                      className="accent-[#2F6647]"
                    />
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                    <span>Messages Detect</span>
                  </label>
                </div>
              </div>

              {renderPersonalAssetsEditor({
                isOwner: false,
                isCreate: editorMode.type === 'createMember',
                personEmail:
                  (editorMode.type === 'editMember'
                    ? (activeEditMember?.email || email)
                    : email
                  ).trim().toLowerCase(),
                personName:
                  (editorMode.type === 'editMember'
                    ? (activeEditMember?.name || name)
                    : name
                  ).trim() || 'Family',
                banksList: memberBanks,
                setBanksList: setMemberBanks,
                personCards:
                  editorMode.type === 'createMember'
                    ? draftCards
                    : activeEditMember
                      ? cardsForMember(activeEditMember)
                      : cardsForMember({ email, name }),
                personPolicies:
                  editorMode.type === 'createMember'
                    ? draftPolicies
                    : activeEditMember
                      ? policiesForMember(activeEditMember)
                      : policiesForMember({ email, name }),
                personVehicles:
                  editorMode.type === 'createMember'
                    ? draftVehicles
                    : activeEditMember
                      ? vehiclesForMember(activeEditMember)
                      : vehiclesForMember({ email, name }),
              })}

              <DuplicateWarningBanner
                matches={memberDupMatches.map((m) => m.summary)}
                title="Possible duplicate family member"
                subtitle="Check if this person is already listed in your Household Directory."
              />
              {familyError && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">{familyError}</p>}
              <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
                <button
                  type="button"
                  onClick={() => {
                    resetMemberForm();
                    setEditorMode({ type: 'list' });
                  }}
                  className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-[#EEF2F7]"
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-5 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60">
                  {saving ? 'Saving...' : editorMode.type === 'editMember' ? 'Save Updates' : 'Save Member'}
                </button>
              </div>
            </form>
          </Panel>
        </div>
      ) : (
        <Panel>
          <SectionHeading
            title={`Saved Profiles & Access (${1 + settings.familyMembers.length + emailOnlyUsers.length})`}
            subtitle="Personal details, bank accounts, credit cards, insurance policies, vehicles, and permissions under each person"
            action={
              userRole === 'owner' ? (
                <button
                  type="button"
                  onClick={() => openCreateMember()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Family Member
                </button>
              ) : null
            }
          />
          {familyError && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373] mb-3">{familyError}</p>}

          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
            {/* Primary Owner Row */}
            <div className="py-3.5 first:pt-0 flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                    {ownerDisplay} · Primary Owner
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                    Full Access
                  </span>
                </div>
                <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                  {settings.ownerEmail || 'No email'}
                  {settings.ownerProfile.mobile1 || settings.ownerProfile.mobile
                    ? ` · ${settings.ownerProfile.mobile1 || settings.ownerProfile.mobile}`
                    : ''}
                  {settings.ownerProfile.mobile2 ? ` / ${settings.ownerProfile.mobile2}` : ''}
                  {settings.ownerProfile.birthday ? ` · DOB ${fmtDateHuman(settings.ownerProfile.birthday)}` : ''}
                </div>
                {settings.ownerProfile.bankAccounts?.length > 0 && (
                  <div className="text-xs text-[#2F6647] dark:text-[#57B67D] font-mono-num">
                    Banks ({settings.ownerProfile.bankAccounts.length}):{' '}
                    {settings.ownerProfile.bankAccounts
                      .map((b) => `${b.bankName}${b.accountNumber ? ` (${b.accountNumber})` : ''}`)
                      .join(' · ')}
                  </div>
                )}
                {cardsForOwner.length > 0 && (
                  <div className="text-xs text-[#192231] dark:text-[#EEF2F7]">
                    Credit Cards ({cardsForOwner.length}):{' '}
                    {cardsForOwner
                      .map((c) => `${c.name}${c.last4 ? ` ••••${c.last4}` : ''} (${formatINR(c.creditLimit)})`)
                      .join(' · ')}
                  </div>
                )}
                {policiesForOwner.length > 0 && (
                  <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                    Insurance ({policiesForOwner.length}):{' '}
                    {policiesForOwner
                      .map(
                        (p) =>
                          `${p.type} · ${p.provider} (${p.paidDate ? `Paid ${fmtDateHuman(p.paidDate)} · ` : ''}Exp ${fmtDateHuman(p.expiryDate)})`
                      )
                      .join(' · ')}
                  </div>
                )}
                {vehiclesForOwner.length > 0 && (
                  <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                    Vehicles ({vehiclesForOwner.length}):{' '}
                    {vehiclesForOwner
                      .map((v) => {
                        const extras = [
                          v.insuranceExpiry ? `Ins Exp ${fmtDateHuman(v.insuranceExpiry)}` : '',
                          v.fastagBalance !== undefined ? `FASTag ${formatINR(v.fastagBalance)}` : '',
                          v.serviceHistory?.length ? `${v.serviceHistory.length} done service(s)` : '',
                        ]
                          .filter(Boolean)
                          .join(', ');
                        return `${v.vehicleType}: ${v.name}${v.registrationNumber ? ` (${v.registrationNumber})` : ''}${extras ? ` [${extras}]` : ''}`;
                      })
                      .join(' · ')}
                  </div>
                )}
                <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                  Access: All Ledger Modules, Private &ldquo;Only me&rdquo; Entries, Approvals, Backups &amp; User Permissions
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {ownerAutoCfg.gmailEnabled && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                      <Mail className="w-3 h-3" /> Gmail Auto-Detect
                    </span>
                  )}
                  {ownerAutoCfg.messagesEnabled && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                      <MessageSquare className="w-3 h-3" /> Messages Auto-Detect
                    </span>
                  )}
                  {!ownerAutoCfg.gmailEnabled && !ownerAutoCfg.messagesEnabled && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-[10px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                      Auto-Tracker: Off
                    </span>
                  )}
                </div>
              </div>
              {userRole === 'owner' && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={openEditOwner}
                    className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                    aria-label="Edit primary profile"
                    title="Edit personal details, cards, insurance, vehicles & permissions"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Family Member Rows */}
            {settings.familyMembers.map((m: FamilyMemberProfile) => {
              const memberEmailClean = m.email.trim().toLowerCase();
              const isPreviewingThis = Boolean(
                previewUserEmail && memberEmailClean && previewUserEmail.trim().toLowerCase() === memberEmailClean
              );
              const memberMods = m.allowedModules?.length ? m.allowedModules : DEFAULT_FAMILY_MODULES;
              const autoCfg = getUserAutoExpenseAccess(m.email, 'family', settings);
              const mCards = cardsForMember(m);
              const mPolicies = policiesForMember(m);
              const mVehicles = vehiclesForMember(m);
              return (
                <div key={m.id} className="py-3.5 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {m.name} · {m.relationship}
                      </span>
                      {memberEmailClean ? (
                        <span className="px-2 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          Workspace Access
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-[10px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                          Directory Only
                        </span>
                      )}
                      {isPreviewingThis && (
                        <span className="px-2 py-0.5 rounded bg-[#FDF5E6] dark:bg-[#2C2212] text-[10px] font-semibold text-[#8F5B09] dark:text-[#F4C46D]">
                          Preview Active
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                      {m.email || 'No email'}
                      {m.mobile1 ? ` · ${m.mobile1}` : ''}
                      {m.mobile2 ? ` / ${m.mobile2}` : ''}
                      {m.birthday ? ` · DOB ${fmtDateHuman(m.birthday)}` : ''}
                    </div>
                    {m.bankAccounts?.length > 0 && (
                      <div className="text-xs text-[#2F6647] dark:text-[#57B67D] font-mono-num">
                        Banks ({m.bankAccounts.length}):{' '}
                        {m.bankAccounts.map((b) => `${b.bankName}${b.accountNumber ? ` (${b.accountNumber})` : ''}`).join(' · ')}
                      </div>
                    )}
                    {mCards.length > 0 && (
                      <div className="text-xs text-[#192231] dark:text-[#EEF2F7]">
                        Credit Cards ({mCards.length}):{' '}
                        {mCards
                          .map((c) => `${c.name}${c.last4 ? ` ••••${c.last4}` : ''} (${formatINR(c.creditLimit)})`)
                          .join(' · ')}
                      </div>
                    )}
                    {mPolicies.length > 0 && (
                      <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                        Insurance ({mPolicies.length}):{' '}
                        {mPolicies
                          .map(
                            (p) =>
                              `${p.type} · ${p.provider} (${p.paidDate ? `Paid ${fmtDateHuman(p.paidDate)} · ` : ''}Exp ${fmtDateHuman(p.expiryDate)})`
                          )
                          .join(' · ')}
                      </div>
                    )}
                    {mVehicles.length > 0 && (
                      <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                        Vehicles ({mVehicles.length}):{' '}
                        {mVehicles
                          .map((v) => {
                            const extras = [
                              v.insuranceExpiry ? `Ins Exp ${fmtDateHuman(v.insuranceExpiry)}` : '',
                              v.fastagBalance !== undefined ? `FASTag ${formatINR(v.fastagBalance)}` : '',
                              v.serviceHistory?.length ? `${v.serviceHistory.length} done service(s)` : '',
                            ]
                              .filter(Boolean)
                              .join(', ');
                            return `${v.vehicleType}: ${v.name}${v.registrationNumber ? ` (${v.registrationNumber})` : ''}${extras ? ` [${extras}]` : ''}`;
                          })
                          .join(' · ')}
                      </div>
                    )}
                    <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                      Access ({memberMods.length} modules):{' '}
                      {memberMods
                        .map((k) => FAMILY_MODULE_OPTIONS.find((opt) => opt.key === k)?.label || k)
                        .join(', ')}
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {autoCfg.gmailEnabled && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          <Mail className="w-3 h-3" /> Gmail Auto-Detect
                        </span>
                      )}
                      {autoCfg.messagesEnabled && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          <MessageSquare className="w-3 h-3" /> Messages Auto-Detect
                        </span>
                      )}
                      {!autoCfg.gmailEnabled && !autoCfg.messagesEnabled && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-[10px] font-medium text-[#535E70] dark:text-[#A6B3C6]">
                          Auto-Tracker: Off
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isRealOwner && onSetPreviewUser && memberEmailClean && (
                      <button
                        type="button"
                        onClick={() => onSetPreviewUser(isPreviewingThis ? '' : memberEmailClean)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-semibold ${
                          isPreviewingThis
                            ? 'border-[#8F5B09]/50 bg-[#FDF5E6] dark:bg-[#2C2212] text-[#8F5B09] dark:text-[#F4C46D]'
                            : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white'
                        }`}
                        title={isPreviewingThis ? 'Exit preview' : `Preview workspace as ${m.name}`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{isPreviewingThis ? 'Exit' : 'Preview'}</span>
                      </button>
                    )}
                    {userRole === 'owner' && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditMember(m)}
                          className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                          aria-label={`Edit ${m.name}`}
                          title="Edit personal details, cards, insurance, vehicles & permissions"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(m)}
                          className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                          aria-label={`Delete ${m.name}`}
                          title="Remove member"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Email-only Authorized Users (without a FamilyMemberProfile yet) */}
            {emailOnlyUsers.map((em) => {
              const autoCfg = getUserAutoExpenseAccess(em, 'family', settings);
              const isPreviewingThis = Boolean(
                previewUserEmail && previewUserEmail.trim().toLowerCase() === em
              );
              return (
                <div key={em} className="py-3.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7] font-mono-num">
                        {em}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                        Workspace Access (Email Only)
                      </span>
                    </div>
                    <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1">
                      Access ({DEFAULT_FAMILY_MODULES.length} standard modules)
                    </div>
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {autoCfg.gmailEnabled && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          <Mail className="w-3 h-3" /> Gmail Auto-Detect
                        </span>
                      )}
                      {autoCfg.messagesEnabled && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          <MessageSquare className="w-3 h-3" /> Messages Auto-Detect
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isRealOwner && onSetPreviewUser && (
                      <button
                        type="button"
                        onClick={() => onSetPreviewUser(isPreviewingThis ? '' : em)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-semibold ${
                          isPreviewingThis
                            ? 'border-[#8F5B09]/50 bg-[#FDF5E6] dark:bg-[#2C2212] text-[#8F5B09] dark:text-[#F4C46D]'
                            : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white'
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{isPreviewingThis ? 'Exit' : 'Preview'}</span>
                      </button>
                    )}
                    {userRole === 'owner' && (
                      <>
                        <button
                          type="button"
                          onClick={() => openCreateMember(em)}
                          className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                          aria-label={`Edit ${em}`}
                          title="Complete profile & permissions"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRevokeEmailTarget(em)}
                          className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                          aria-label={`Revoke access for ${em}`}
                          title="Revoke access"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {/* Delete confirmation for personal Bank Account, Credit Card, Insurance Policy, or Vehicle */}
      <ConfirmModal
        open={Boolean(pendingAssetDelete)}
        title={
          pendingAssetDelete?.kind === 'bank'
            ? 'Delete Bank Account?'
            : pendingAssetDelete?.kind === 'card'
              ? 'Delete Credit Card?'
              : pendingAssetDelete?.kind === 'policy'
                ? 'Delete Insurance Policy?'
                : 'Delete Vehicle?'
        }
        message={pendingAssetDelete ? `Please confirm: delete "${pendingAssetDelete.label}"?` : ''}
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          const target = pendingAssetDelete;
          setPendingAssetDelete(null);
          if (!target) return;
          setFamilyError('');

          if (target.kind === 'bank' && target.bankIndex !== undefined) {
            const idx = target.bankIndex;
            if (editorMode.type === 'editOwner') {
              const nextBanks = ownerBanks.filter((_, j) => j !== idx);
              setOwnerBanks(nextBanks);
              setSaving(true);
              try {
                await onSaveSettings({
                  ...settings,
                  ownerProfile: { ...settings.ownerProfile, bankAccounts: nextBanks },
                });
              } catch (err) {
                setFamilyError(err instanceof Error ? err.message : 'Failed to delete bank account in Google Sheets.');
              } finally {
                setSaving(false);
              }
            } else if (editorMode.type === 'editMember') {
              const nextBanks = memberBanks.filter((_, j) => j !== idx);
              setMemberBanks(nextBanks);
              setSaving(true);
              try {
                await onSaveSettings({
                  ...settings,
                  familyMembers: settings.familyMembers.map((m) =>
                    m.id === editingMemberId ? { ...m, bankAccounts: nextBanks } : m
                  ),
                });
              } catch (err) {
                setFamilyError(err instanceof Error ? err.message : 'Failed to delete bank account in Google Sheets.');
              } finally {
                setSaving(false);
              }
            } else {
              setMemberBanks((prev) => prev.filter((_, j) => j !== idx));
            }
            return;
          }

          if (target.kind === 'card' && target.itemId) {
            if (editorMode.type === 'createMember') {
              setDraftCards((prev) => prev.filter((c) => c.id !== target.itemId));
              return;
            }
            setSaving(true);
            try {
              await onSaveSettings({
                ...settings,
                cards: (settings.cards || []).filter((c) => c.id !== target.itemId),
              });
            } catch (err) {
              setFamilyError(err instanceof Error ? err.message : 'Failed to delete credit card in Google Sheets.');
            } finally {
              setSaving(false);
            }
            return;
          }

          if (target.kind === 'policy' && target.itemId) {
            if (editorMode.type === 'createMember') {
              setDraftPolicies((prev) => prev.filter((p) => p.id !== target.itemId));
              return;
            }
            setSaving(true);
            try {
              await onSaveSettings({
                ...settings,
                insurancePolicies: (settings.insurancePolicies || []).filter((p) => p.id !== target.itemId),
              });
            } catch (err) {
              setFamilyError(err instanceof Error ? err.message : 'Failed to delete insurance policy in Google Sheets.');
            } finally {
              setSaving(false);
            }
            return;
          }

          if (target.kind === 'vehicle' && target.itemId) {
            if (editorMode.type === 'createMember') {
              setDraftVehicles((prev) => prev.filter((v) => v.id !== target.itemId));
              return;
            }
            setSaving(true);
            try {
              await onSaveSettings({
                ...settings,
                vehicles: (settings.vehicles || []).filter((v) => v.id !== target.itemId),
              });
            } catch (err) {
              setFamilyError(err instanceof Error ? err.message : 'Failed to delete vehicle in Google Sheets.');
            } finally {
              setSaving(false);
            }
          }
        }}
        onCancel={() => setPendingAssetDelete(null)}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Remove Family Member?"
        message={deleteTarget ? `Remove "${deleteTarget.name}" (${deleteTarget.email || 'no email'}) from your Household Directory and revoke access?` : ''}
        confirmLabel="Approve Delete"
        destructive
        onConfirm={async () => {
          if (deleteTarget) {
            setFamilyError('');
            try {
              const delEmail = deleteTarget.email.trim().toLowerCase();
              const nextUserAccess = { ...(settings.autoExpenseConfig?.userAccess || {}) };
              if (delEmail) delete nextUserAccess[delEmail];
              await onSaveSettings({
                ...settings,
                familyMembers: settings.familyMembers.filter((x) => x.id !== deleteTarget.id),
                accessEmails: settings.accessEmails.filter((e) => e.trim().toLowerCase() !== delEmail),
                autoExpenseConfig: {
                  ...(settings.autoExpenseConfig || { userAccess: {} }),
                  userAccess: nextUserAccess,
                },
              });
              setDeleteTarget(null);
            } catch (err) {
              setFamilyError(err instanceof Error ? err.message : 'Failed to remove family member in Google Sheets.');
              setDeleteTarget(null);
            }
          } else {
            setDeleteTarget(null);
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmModal
        open={Boolean(revokeEmailTarget)}
        title={revokeEmailTarget ? `Revoke Access for ${revokeEmailTarget}?` : 'Revoke Access?'}
        message={revokeEmailTarget ? `Please confirm: revoke workspace login permission for ${revokeEmailTarget}?` : ''}
        confirmLabel="Revoke Access"
        destructive
        onConfirm={async () => {
          if (!revokeEmailTarget) {
            setRevokeEmailTarget(null);
            return;
          }
          setFamilyError('');
          try {
            const nextUserAccess = { ...(settings.autoExpenseConfig?.userAccess || {}) };
            delete nextUserAccess[revokeEmailTarget];
            await onSaveSettings({
              ...settings,
              accessEmails: (settings.accessEmails || []).filter(
                (e) => e.trim().toLowerCase() !== revokeEmailTarget
              ),
              autoExpenseConfig: {
                ...(settings.autoExpenseConfig || { userAccess: {} }),
                userAccess: nextUserAccess,
              },
            });
            setRevokeEmailTarget(null);
          } catch (err) {
            setFamilyError(err instanceof Error ? err.message : 'Failed to revoke access in Google Sheets.');
            setRevokeEmailTarget(null);
          }
        }}
        onCancel={() => setRevokeEmailTarget(null)}
      />

      <ConfirmModal
        open={Boolean(pendingDuplicateMember)}
        tone="warn"
        title="Possible Duplicate Family Member"
        message={
          pendingDuplicateMember
            ? `A family member with a matching name already exists (${pendingDuplicateMember.matches[0]}). Save "${pendingDuplicateMember.profile.name}" anyway?`
            : ''
        }
        confirmLabel="Save Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onConfirm={async () => {
          if (!pendingDuplicateMember) return;
          const target = pendingDuplicateMember;
          setPendingDuplicateMember(null);
          await commitMemberSave(target.profile, target.prevEmail, target.prevName);
        }}
        onCancel={() => setPendingDuplicateMember(null)}
      />
    </div>
  );
}

// === 3. DELETED RECORDS ARCHIVE ===
export function DeletedRecordsView({
  records,
  ownerName,
  onRestoreRecord,
}: {
  records: DeletedRecord[];
  ownerName?: string;
  onRestoreRecord: (record: DeletedRecord) => Promise<void> | void;
}) {
  const [restoreError, setRestoreError] = useState('');
  const [restoringId, setRestoringId] = useState('');
  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Audit & Recovery Archive</p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Deleted Records</h1>
      </header>
      {restoreError && (
        <div className="px-3.5 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B]">
          {restoreError}
        </div>
      )}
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
                      Deleted {fmtDateHuman(rec.deletedAt)} by {rec.deletedBy || ownerName || 'Primary Account'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={restoringId === rec.id}
                    onClick={async () => {
                      setRestoreError('');
                      setRestoringId(rec.id);
                      try {
                        await onRestoreRecord(rec);
                      } catch (err) {
                        setRestoreError(err instanceof Error ? err.message : 'Failed to restore record in Google Sheets.');
                      } finally {
                        setRestoringId('');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60"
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
  onUpdateAndApproveTx?: (txId: string, patch: Partial<Transaction>) => Promise<void> | void;
  onRejectTx?: (txId: string) => Promise<void> | void;
  onResolvePendingApproval?: (approval: PendingApproval, approve: boolean) => Promise<void> | void;
}) {
  const [perm, setPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [txEdits, setTxEdits] = useState<Record<string, { type: TransactionType; visibility: RecordVisibility; category: string }>>({});
  const [notifError, setNotifError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [pendingDupApprove, setPendingDupApprove] = useState<{
    tx: Transaction;
    draft: { type: TransactionType; visibility: RecordVisibility; category: string };
    matches: Transaction[];
  } | null>(null);

  const ownerLabel = ownerDisplayName(state?.settings);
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
        <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
          {ownerLabel} Approval Queue, Alerts &amp; Progressive Web App Setup
        </p>
        <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Approvals & Notifications</h1>
      </header>

      {userRole === 'owner' && (
        <Panel>
          <SectionHeading
            title={`${ownerLabel} Approval Queue (${pendingTxs.length + pendingQueue.length})`}
            subtitle="Review family member transaction submissions (with inline Type/Visibility/Category edits) and loan/insurance/investment requests"
          />
          {pendingTxs.length === 0 && pendingQueue.length === 0 ? (
            <EmptyState
              title="No pending family approvals"
              description="When family members submit expenses, loan requests, or policy changes, they appear here for your review."
            />
          ) : (
            <div className="space-y-4">
              {notifError && (
                <div className="px-3.5 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B]">
                  {notifError}
                </div>
              )}
              {pendingTxs.map((tx) => {
                const draft = txEdits[tx.id] || {
                  type: tx.type,
                  visibility: tx.visibility,
                  category: tx.category,
                };
                const cats = categoriesFor(draft.type, state?.settings, state?.transactions);
                const autoTag = extractAutoDetectTag(tx);
                const cleanNotes = stripAutoDetectTag(tx.notes);
                const dupMatches = findDuplicateTransactions(
                  {
                    date: tx.date,
                    type: draft.type,
                    category: draft.category,
                    subcategory: tx.subcategory,
                    amount: tx.amount,
                    loanId: tx.loanId,
                    mfId: tx.mfId,
                    chitId: tx.chitId,
                    bondId: tx.bondId,
                    paymentMethod: tx.paymentMethod,
                  },
                  state?.transactions || [],
                  { excludeId: tx.id, dateWindowDays: 1, looseCategoryMatch: true }
                );
                return (
                  <div
                    key={tx.id}
                    className={`p-3.5 rounded-lg border space-y-2.5 ${
                      dupMatches.length > 0
                        ? 'border-[#B87914]/50 bg-[#FDF5E6]/65 dark:bg-[#2C2212]/40'
                        : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            {tx.subcategory || tx.category} · {formatINR(tx.amount)}
                          </span>
                          {autoTag.source && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#E9F3ED] dark:bg-[#1D3226] text-[10px] font-semibold text-[#2F6647] dark:text-[#57B67D]">
                              {autoTag.source === 'Gmail' ? <Mail className="w-3 h-3" /> : <MessageSquare className="w-3 h-3" />}
                              {autoTag.source} Auto-Detect
                            </span>
                          )}
                          {dupMatches.length > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FDF5E6] dark:bg-[#2C2212] border border-[#B87914]/45 text-[10px] font-semibold text-[#7A4E0B] dark:text-[#F4C46D]">
                              <AlertTriangle className="w-3 h-3" />
                              Possible Duplicate
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                          {autoTag.source ? 'Detected for' : 'Submitted by'} {tx.addedBy} on {fmtDateHuman(tx.date)}{' '}
                          {cleanNotes ? `· "${cleanNotes}"` : ''}
                        </p>
                      </div>
                    </div>
                    {dupMatches.length > 0 && (
                      <DuplicateWarningBanner
                        matches={dupMatches.map(describeTransactionMatch)}
                        title="Matching entry already exists in ledger"
                        subtitle="Review carefully—approving this will keep both entries."
                      />
                    )}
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
                        disabled={busyId === tx.id}
                        onClick={async () => {
                          setNotifError('');
                          setBusyId(tx.id);
                          try {
                            await onRejectTx?.(tx.id);
                          } catch (err) {
                            setNotifError(err instanceof Error ? err.message : 'Failed to reject transaction in Google Sheets.');
                          } finally {
                            setBusyId('');
                          }
                        }}
                        className="px-3 py-1.5 rounded border border-[#B83B3B]/40 text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B] disabled:opacity-60"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={busyId === tx.id}
                        onClick={async () => {
                          if (dupMatches.length > 0) {
                            setPendingDupApprove({ tx, draft, matches: dupMatches });
                            return;
                          }
                          setNotifError('');
                          setBusyId(tx.id);
                          try {
                            await onUpdateAndApproveTx?.(tx.id, draft);
                          } catch (err) {
                            setNotifError(err instanceof Error ? err.message : 'Failed to approve transaction in Google Sheets.');
                          } finally {
                            setBusyId('');
                          }
                        }}
                        className={`px-4 py-1.5 rounded text-white text-xs font-semibold disabled:opacity-60 ${
                          dupMatches.length > 0
                            ? 'bg-[#B87914] hover:bg-[#9C650E]'
                            : 'bg-[#2F6647]'
                        }`}
                      >
                        Approve &amp; Save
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
                const rawAction = String(
                  parsed.action ||
                    parsed.pendingAction ||
                    (parsed.entityType ? `${String(parsed.entityType)}_request` : '') ||
                    (parsed.amount !== undefined && parsed.category ? 'transaction_request' : 'Request')
                );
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
                  loan_request: 'Loan Approval Request',
                  investment_request: 'Investment Approval Request',
                  insurance_request: 'Insurance Approval Request',
                  transaction_request: 'Transaction Approval Request',
                };
                const actionLabel = actionLabels[rawAction] || rawAction;
                const isDeleteReq = rawAction.startsWith('delete_') || Boolean(parsed.delete || parsed.isDelete);
                const detail = String(
                  parsed.name ||
                    parsed.loanName ||
                    parsed.provider ||
                    parsed.symbol ||
                    parsed.category ||
                    parsed.title ||
                    item.target_id
                );
                return (
                  <div key={item.id} className="p-3.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {actionLabel}: {detail}
                        {parsed.amount !== undefined && Number(parsed.amount) > 0 ? ` (${formatINR(Number(parsed.amount))})` : ''}
                      </div>
                      <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                        Requested by {item.submitted_by} on {fmtDateHuman(item.submitted_at)}
                        {isDeleteReq ? ` · Requires ${ownerLabel} Approval to Delete` : ''}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={async () => {
                          setNotifError('');
                          setBusyId(item.id);
                          try {
                            await onResolvePendingApproval?.(item, false);
                          } catch (err) {
                            setNotifError(err instanceof Error ? err.message : 'Failed to reject request in Google Sheets.');
                          } finally {
                            setBusyId('');
                          }
                        }}
                        className="px-3 py-1.5 rounded border border-[#B83B3B]/40 text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B] disabled:opacity-60"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={async () => {
                          setNotifError('');
                          setBusyId(item.id);
                          try {
                            await onResolvePendingApproval?.(item, true);
                          } catch (err) {
                            setNotifError(err instanceof Error ? err.message : 'Failed to approve request in Google Sheets.');
                          } finally {
                            setBusyId('');
                          }
                        }}
                        className={`px-4 py-1.5 rounded text-white text-xs font-semibold disabled:opacity-60 ${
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
          <SectionHeading title="Install Ledger on Mobile" subtitle="Direct Google Sheets sync with installable PWA shell" />
          <div className="space-y-2 text-xs text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">
            <p><strong className="text-[#192231] dark:text-[#EEF2F7]">iPhone Safari:</strong> Tap the Share icon, then choose <strong>Add to Home Screen</strong>.</p>
            <p><strong className="text-[#192231] dark:text-[#EEF2F7]">Android Chrome:</strong> Open the browser menu and tap <strong>Install app</strong>.</p>
          </div>
        </Panel>
      </div>

      <ConfirmModal
        open={Boolean(pendingDupApprove)}
        tone="warn"
        title="Approve Possible Duplicate?"
        message={
          pendingDupApprove
            ? `This pending entry (${pendingDupApprove.tx.subcategory || pendingDupApprove.tx.category} · ${formatINR(pendingDupApprove.tx.amount)} on ${fmtDateHuman(pendingDupApprove.tx.date)}) matches ${pendingDupApprove.matches.length} existing ledger record${pendingDupApprove.matches.length === 1 ? '' : 's'} (${describeTransactionMatch(pendingDupApprove.matches[0])}). Approve and save it anyway?`
            : ''
        }
        confirmLabel="Approve Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onConfirm={async () => {
          if (!pendingDupApprove) return;
          const { tx, draft } = pendingDupApprove;
          setPendingDupApprove(null);
          setNotifError('');
          setBusyId(tx.id);
          try {
            await onUpdateAndApproveTx?.(tx.id, draft);
          } catch (err) {
            setNotifError(err instanceof Error ? err.message : 'Failed to approve transaction in Google Sheets.');
          } finally {
            setBusyId('');
          }
        }}
        onCancel={() => setPendingDupApprove(null)}
      />
    </div>
  );
}
