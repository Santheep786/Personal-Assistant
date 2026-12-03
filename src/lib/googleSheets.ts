import type {
  AnimalLog,
  BudgetMap,
  DeletedRecord,
  ETFItem,
  HatchingRecord,
  LedgerSettings,
  LedgerState,
  Loan,
  MFItem,
  MilkUser,
  PendingApproval,
  PortfolioItem,
  Reminder,
  StockDataRow,
  Transaction,
} from '../types/ledger';
import { DEFAULT_SETTINGS, normalizeAccessEmails } from './defaults';

const VERSION_HEADERS = ['status', 'version', 'supersedesId', 'updatedAt', 'expectedVersion'] as const;

export const SHEET_SCHEMAS = {
  Transactions: [
    'id', 'date', 'type', 'category', 'subcategory', 'paymentMethod', 'amount', 'notes', 'addedBy',
    'timestamp', 'approvalStatus', 'reviewedBy', 'reviewedAt', 'reviewNote', 'visibility', 'pendingAction',
    ...VERSION_HEADERS, 'loanId', 'loanInstallmentDate',
  ],
  Loans: [
    'id', 'name', 'lender', 'principal', 'rate', 'tenureMonths', 'startDate', 'dueDay',
    'remindDaysBefore', 'visibility', ...VERSION_HEADERS, 'manualEMI', 'loanMode',
    'renewalRate', 'renewalIncrease', 'loanStatus', 'foreclosureDate', 'foreclosureAmount', 'loanOrder',
  ],
  Reminders: [
    'id', 'title', 'type', 'dueDate', 'frequency', 'priority', 'remindDaysBefore', 'notes', 'completed',
    ...VERSION_HEADERS,
  ],
  MilkUsers: ['id', 'animalId', 'userName', 'milkUsageType', 'createdDate', 'notes', ...VERSION_HEADERS],
  AnimalLogs: ['id', 'animalId', 'animalType', 'batchName', 'logType', 'stage', 'logDate', 'notes', ...VERSION_HEADERS],
  HatchingTracker: [
    'id', 'eggId', 'startDate', 'expectedHatchDate', 'currentStage', 'lastUpdated',
    'hatchingStatus', 'notes', ...VERSION_HEADERS,
  ],
  PendingApproval: ['id', 'submitted_by', 'submitted_at', 'target_id', 'payload', 'status', 'reviewed_by', 'reviewed_at'],
  DeletedRecords: ['id', 'entityType', 'deletedAt', 'deletedBy', 'recordSnapshot'],
  Settings: ['key', 'value'],
  Budgets: ['category', 'amount', 'scope'],
  Portfolio: [
    'id', 'symbol', 'name', 'assetType', 'quantity', 'avgCost', 'exchange', 'livePrice',
    'marketValue', 'pnl', 'pnlPct', 'targetWeight', 'notes', 'updatedAt',
  ],
  MFPortfolio: [
    'id', 'name', 'category', 'units', 'avgCost', 'livePrice', 'invested', 'marketValue',
    'pnl', 'pnlPct', 'notes', 'updatedAt', 'investmentType', 'startMonth', 'startDate',
    'remindDaysBefore', 'contributions', 'monthlyAmount', 'schemeCode', 'valuationMode', 'valuationDate',
  ],
  ETFPortfolio: [
    'id', 'symbol', 'name', 'category', 'quantity', 'avgCost', 'exchange', 'livePrice',
    'marketValue', 'pnl', 'pnlPct', 'notes', 'updatedAt', 'investmentType', 'startMonth',
    'startDate', 'remindDaysBefore', 'contributions', 'monthlyAmount',
  ],
  StockData: [
    'symbol', 'name', 'sector', 'price', 'changePct', 'volumeRatio', 'deliveryPct', 'rs',
    'momentum', 'aboveVwap', 'stage2', 'rsi', 'macdBullish', 'atrExpansion', 'oiBullish',
    'smartMoney', 'breakout', 'sectorRank', 'marketCapCr', 'roe', 'roce', 'debtEquity',
    'fcfPositive', 'updatedAt',
  ],
} as const;

type SheetTabName = keyof typeof SHEET_SCHEMAS;

function columnLetter(colNumber: number): string {
  let result = '';
  let n = colNumber;
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result || 'A';
}

async function sheetsFetch<T = unknown>(
  accessToken: string,
  spreadsheetId: string,
  path: string,
  options: RequestInit = {},
  attempt = 0
): Promise<T> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}${path}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  if (response.status === 429 && attempt < 3) {
    await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
    return sheetsFetch<T>(accessToken, spreadsheetId, path, options, attempt + 1);
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Google Sheets request failed (HTTP ${response.status}): ${errText.slice(0, 180)}`);
  }

  return (await response.json()) as T;
}

function rowsToObjects(headers: readonly string[], rows: string[][]): Array<Record<string, string>> {
  if (!rows || rows.length <= 1) return [];
  const headerRow = rows[0].map((h) => String(h || '').trim());
  return rows.slice(1).map((row) => {
    const obj: Record<string, string> = {};
    headers.forEach((key) => {
      const idx = headerRow.indexOf(key);
      obj[key] = idx >= 0 && row[idx] !== undefined ? String(row[idx]) : '';
    });
    // Also retain any extra columns present in the sheet row
    headerRow.forEach((key, idx) => {
      if (key && !(key in obj)) {
        obj[key] = row[idx] !== undefined ? String(row[idx]) : '';
      }
    });
    return obj;
  });
}

function reduceLatestVersions<T extends { id: string; status?: string; version?: number }>(items: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of items) {
    if (!item.id) continue;
    const prev = byId.get(item.id);
    const v = Number(item.version) || 1;
    const prevV = prev ? Number(prev.version) || 1 : 0;
    if (!prev || v >= prevV) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values()).filter((item) => String(item.status || '').toLowerCase() !== 'deleted');
}

function toBool(v: unknown): boolean {
  return String(v || '').trim().toLowerCase() === 'true' || v === true;
}

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return (raw as T) ?? fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return fallback;
  }
}

export async function createHouseholdSpreadsheet(
  accessToken: string,
  title = 'Ledger Household Finance'
): Promise<string> {
  const response = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title },
      sheets: Object.keys(SHEET_SCHEMAS).map((name) => ({
        properties: { title: name },
      })),
    }),
  });
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Could not create spreadsheet (HTTP ${response.status}): ${errText.slice(0, 180)}`);
  }
  const created = (await response.json()) as { spreadsheetId: string };
  await ensureSpreadsheetTabsAndHeaders(accessToken, created.spreadsheetId);
  return created.spreadsheetId;
}

export async function ensureSpreadsheetTabsAndHeaders(
  accessToken: string,
  spreadsheetId: string
): Promise<Record<SheetTabName, string[]>> {
  const meta = await sheetsFetch<{ sheets?: Array<{ properties?: { title?: string } }> }>(
    accessToken,
    spreadsheetId,
    '?fields=sheets.properties.title'
  );
  const existingTitles = new Set(
    (meta.sheets || []).map((s) => String(s.properties?.title || '')).filter(Boolean)
  );

  const tabNames = Object.keys(SHEET_SCHEMAS) as SheetTabName[];
  const missingTabs = tabNames.filter((t) => !existingTitles.has(t));
  if (missingTabs.length > 0) {
    await sheetsFetch(accessToken, spreadsheetId, ':batchUpdate', {
      method: 'POST',
      body: JSON.stringify({
        requests: missingTabs.map((title) => ({ addSheet: { properties: { title } } })),
      }),
    });
  }

  // Read row 1 headers for every tab so existing column positions are preserved and new columns append safely
  const headerRanges = tabNames.map((t) => `ranges=${encodeURIComponent(`${t}!1:1`)}`).join('&');
  const headerBatch = await sheetsFetch<{ valueRanges?: Array<{ values?: string[][] }> }>(
    accessToken,
    spreadsheetId,
    `/values:batchGet?${headerRanges}`
  );

  const headersByTab = {} as Record<SheetTabName, string[]>;
  const headerUpdates: Array<{ range: string; values: string[][] }> = [];

  tabNames.forEach((tab, idx) => {
    const expected = [...SHEET_SCHEMAS[tab]];
    const existingRow = (headerBatch.valueRanges?.[idx]?.values?.[0] || [])
      .map((h) => String(h || '').trim())
      .filter(Boolean);

    if (existingRow.length === 0) {
      headersByTab[tab] = expected;
      headerUpdates.push({
        range: `${tab}!A1`,
        values: [expected],
      });
    } else {
      const missingCols = expected.filter((col) => !existingRow.includes(col));
      if (missingCols.length > 0) {
        const startCol = columnLetter(existingRow.length + 1);
        headerUpdates.push({
          range: `${tab}!${startCol}1`,
          values: [missingCols],
        });
      }
      headersByTab[tab] = [...existingRow, ...missingCols];
    }
  });

  if (headerUpdates.length > 0) {
    await sheetsFetch(accessToken, spreadsheetId, '/values:batchUpdate', {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: headerUpdates,
      }),
    });
  }

  return headersByTab;
}

function parseSettingsRows(
  rawRows: string[][],
  currentSettings: LedgerSettings,
  spreadsheetId: string
): LedgerSettings {
  const kv: Record<string, string> = {};
  for (const row of rawRows.slice(1)) {
    const k = String(row?.[0] || '').trim();
    if (k) kv[k] = row?.[1] !== undefined ? String(row[1]) : '';
  }

  let parsed: Partial<LedgerSettings> = {};
  if (kv.fyStartYear) {
    const fy = Number(kv.fyStartYear);
    if (Number.isFinite(fy) && fy > 2000) parsed.fyStartYear = fy;
  }
  if (kv.ownerEmail && kv.ownerEmail.includes('@')) {
    parsed.ownerEmail = kv.ownerEmail.trim().toLowerCase();
  }
  if (kv.accessEmails !== undefined) {
    const arr = safeJsonParse<string[] | null>(kv.accessEmails, null);
    parsed.accessEmails = Array.isArray(arr)
      ? normalizeAccessEmails(arr)
      : normalizeAccessEmails(kv.accessEmails.split(','));
  }
  if (kv.banks !== undefined) {
    const arr = safeJsonParse<string[] | null>(kv.banks, null);
    if (Array.isArray(arr) && arr.length > 0) parsed.banks = arr.filter(Boolean);
  } else if (kv.bank1Name || kv.bank2Name) {
    const legacyBanks = [kv.bank1Name, kv.bank2Name].map((b) => String(b || '').trim()).filter(Boolean);
    if (legacyBanks.length > 0) parsed.banks = legacyBanks;
  }
  if (kv.cards !== undefined) {
    const arr = safeJsonParse<LedgerSettings['cards'] | null>(kv.cards, null);
    if (Array.isArray(arr)) parsed.cards = arr;
  }
  if (kv.ownerProfile !== undefined) {
    const obj = safeJsonParse<LedgerSettings['ownerProfile'] | null>(kv.ownerProfile, null);
    if (obj && typeof obj === 'object') {
      parsed.ownerProfile = { ...DEFAULT_SETTINGS.ownerProfile, ...obj };
    }
  }
  if (kv.familyMembers !== undefined) {
    const arr = safeJsonParse<LedgerSettings['familyMembers'] | null>(kv.familyMembers, null);
    if (Array.isArray(arr)) parsed.familyMembers = arr;
  }
  if (kv.insurancePolicies !== undefined) {
    const arr = safeJsonParse<LedgerSettings['insurancePolicies'] | null>(kv.insurancePolicies, null);
    if (Array.isArray(arr)) parsed.insurancePolicies = arr;
  }
  if (kv.transportBookings !== undefined) {
    const arr = safeJsonParse<LedgerSettings['transportBookings'] | null>(kv.transportBookings, null);
    if (Array.isArray(arr)) parsed.transportBookings = arr;
  }
  if (kv.groceryLists !== undefined) {
    const obj = safeJsonParse<LedgerSettings['groceryLists'] | null>(kv.groceryLists, null);
    if (obj && typeof obj === 'object') parsed.groceryLists = obj;
  }
  if (kv.weeklyDietPlan !== undefined) {
    const arr = safeJsonParse<LedgerSettings['weeklyDietPlan'] | null>(kv.weeklyDietPlan, null);
    if (Array.isArray(arr) && arr.length > 0) parsed.weeklyDietPlan = arr;
  }
  if (kv.weeklyWorkPlan !== undefined) {
    const arr = safeJsonParse<LedgerSettings['weeklyWorkPlan'] | null>(kv.weeklyWorkPlan, null);
    if (Array.isArray(arr) && arr.length > 0) parsed.weeklyWorkPlan = arr;
  }
  if (kv.dailyTasks !== undefined) {
    const arr = safeJsonParse<LedgerSettings['dailyTasks'] | null>(kv.dailyTasks, null);
    if (Array.isArray(arr)) parsed.dailyTasks = arr;
  }
  if (kv.familyBudgets !== undefined) {
    const obj = safeJsonParse<LedgerSettings['familyBudgets'] | null>(kv.familyBudgets, null);
    if (obj && typeof obj === 'object') parsed.familyBudgets = obj;
  }

  // Also overlay settings_json if present (for full nested structure compatibility)
  if (kv.settings_json) {
    const full = safeJsonParse<Partial<LedgerSettings> | null>(kv.settings_json, null);
    if (full && typeof full === 'object') {
      parsed = { ...parsed, ...full };
    }
  }

  const merged: LedgerSettings = {
    ...DEFAULT_SETTINGS,
    ...currentSettings,
    ...parsed,
    spreadsheetId,
  };
  merged.accessEmails = normalizeAccessEmails([
    ...(merged.accessEmails || []),
    ...(merged.familyMembers || []).map((m) => m.email),
  ]);
  return merged;
}

export async function loadLedgerFromGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  currentSettings: LedgerSettings
): Promise<LedgerState> {
  await ensureSpreadsheetTabsAndHeaders(accessToken, spreadsheetId);
  const tabNames = Object.keys(SHEET_SCHEMAS) as SheetTabName[];
  const rangesParam = tabNames.map((t) => `ranges=${encodeURIComponent(`${t}!A:AZ`)}`).join('&');
  const batch = await sheetsFetch<{ valueRanges?: Array<{ range?: string; values?: string[][] }> }>(
    accessToken,
    spreadsheetId,
    `/values:batchGet?${rangesParam}`
  );

  const valuesByTab = new Map<SheetTabName, string[][]>();
  (batch.valueRanges || []).forEach((vr, idx) => {
    const tab = tabNames[idx];
    if (tab) valuesByTab.set(tab, vr.values || []);
  });

  const rawTx = rowsToObjects(SHEET_SCHEMAS.Transactions, valuesByTab.get('Transactions') || []);
  const transactions = reduceLatestVersions<Transaction>(
    rawTx.map((r) => {
      const rawAppr = String(r.approvalStatus || 'approved').trim().toLowerCase();
      const approvalStatus: Transaction['approvalStatus'] =
        rawAppr === 'pending' ? 'pending' : rawAppr === 'rejected' ? 'rejected' : 'approved';
      return {
        id: r.id,
        date: r.date,
        type: (r.type || 'Expense') as Transaction['type'],
        category: r.category || 'Miscellaneous',
        subcategory: r.subcategory || '',
        paymentMethod: r.paymentMethod || 'Cash',
        amount: toNum(r.amount),
        notes: r.notes || '',
        addedBy: r.addedBy || '',
        timestamp: r.timestamp || '',
        approvalStatus,
        reviewedBy: r.reviewedBy || '',
        reviewedAt: r.reviewedAt || '',
        reviewNote: r.reviewNote || '',
        visibility: (r.visibility === 'Only me' ? 'Only me' : 'Household') as Transaction['visibility'],
        pendingAction: r.pendingAction || '',
        status: (String(r.status || 'active').toLowerCase()) as Transaction['status'],
        version: toNum(r.version, 1),
        supersedesId: r.supersedesId || '',
        updatedAt: r.updatedAt || '',
        expectedVersion: toNum(r.expectedVersion, 0),
        loanId: r.loanId || '',
        loanInstallmentDate: r.loanInstallmentDate || '',
      };
    })
  );

  const rawLoans = rowsToObjects(SHEET_SCHEMAS.Loans, valuesByTab.get('Loans') || []);
  const loans = reduceLatestVersions<Loan>(
    rawLoans.map((r) => ({
      id: r.id,
      name: r.name,
      lender: r.lender,
      principal: toNum(r.principal),
      rate: toNum(r.rate),
      tenureMonths: toNum(r.tenureMonths, 12),
      startDate: r.startDate,
      dueDay: toNum(r.dueDay, 5),
      remindDaysBefore: toNum(r.remindDaysBefore, 5),
      visibility: (r.visibility === 'Only me' ? 'Only me' : 'Household') as Loan['visibility'],
      status: (String(r.status || 'active').toLowerCase()) as Loan['status'],
      version: toNum(r.version, 1),
      supersedesId: r.supersedesId || '',
      updatedAt: r.updatedAt || '',
      expectedVersion: toNum(r.expectedVersion, 0),
      manualEMI: r.manualEMI !== '' && toNum(r.manualEMI, 0) > 0 ? toNum(r.manualEMI, 0) : undefined,
      loanMode: (r.loanMode === 'Renewable - interest only' ? 'Renewable - interest only' : 'EMI') as Loan['loanMode'],
      renewalRate: r.renewalRate !== '' && toNum(r.renewalRate, 0) > 0 ? toNum(r.renewalRate, 0) : undefined,
      renewalIncrease: r.renewalIncrease !== '' && toNum(r.renewalIncrease, 0) > 0 ? toNum(r.renewalIncrease, 0) : undefined,
      loanStatus: (r.loanStatus === 'Foreclosed' ? 'Foreclosed' : 'Active') as Loan['loanStatus'],
      foreclosureDate: r.foreclosureDate || undefined,
      foreclosureAmount: r.foreclosureAmount !== '' && toNum(r.foreclosureAmount, 0) > 0 ? toNum(r.foreclosureAmount, 0) : undefined,
      loanOrder: r.loanOrder !== '' && Number.isFinite(Number(r.loanOrder)) ? Number(r.loanOrder) : undefined,
    }))
  );

  const rawReminders = rowsToObjects(SHEET_SCHEMAS.Reminders, valuesByTab.get('Reminders') || []);
  const reminders = reduceLatestVersions<Reminder>(
    rawReminders.map((r) => ({
      id: r.id,
      title: r.title,
      type: (r.type || 'Other') as Reminder['type'],
      dueDate: r.dueDate,
      frequency: (r.frequency || 'Once') as Reminder['frequency'],
      priority: (r.priority || 'Medium') as Reminder['priority'],
      remindDaysBefore: toNum(r.remindDaysBefore, 3),
      notes: r.notes || '',
      completed: toBool(r.completed),
      status: (String(r.status || 'active').toLowerCase()) as Reminder['status'],
      version: toNum(r.version, 1),
      supersedesId: r.supersedesId || '',
      updatedAt: r.updatedAt || '',
      expectedVersion: toNum(r.expectedVersion, 0),
    }))
  );

  const rawBudgets = rowsToObjects(SHEET_SCHEMAS.Budgets, valuesByTab.get('Budgets') || []);
  const budgets: BudgetMap = {};
  const sheetFamilyBudgets: BudgetMap = {};
  for (const row of rawBudgets) {
    const rawCat = String(row.category || '').trim();
    if (!rawCat) continue;
    const rawScope = String(row.scope || '').trim().toLowerCase();
    if (rawScope === 'family' || rawCat.startsWith('Family::')) {
      const cleanCat = rawCat.replace(/^Family::/i, '').trim();
      if (cleanCat) sheetFamilyBudgets[cleanCat] = toNum(row.amount);
    } else {
      const cleanCat = rawCat.replace(/^Home::/i, '').trim();
      if (cleanCat) budgets[cleanCat] = toNum(row.amount);
    }
  }

  const mergedSettings = parseSettingsRows(
    valuesByTab.get('Settings') || [],
    currentSettings,
    spreadsheetId
  );
  if (Object.keys(sheetFamilyBudgets).length > 0) {
    mergedSettings.familyBudgets = {
      ...(mergedSettings.familyBudgets || {}),
      ...sheetFamilyBudgets,
    };
  }

  const milkUsers = reduceLatestVersions<MilkUser>(
    rowsToObjects(SHEET_SCHEMAS.MilkUsers, valuesByTab.get('MilkUsers') || []).map((r) => ({
      id: r.id,
      animalId: r.animalId,
      userName: r.userName,
      milkUsageType: r.milkUsageType,
      createdDate: r.createdDate,
      notes: r.notes,
      status: (String(r.status || 'active').toLowerCase()) as MilkUser['status'],
      version: toNum(r.version, 1),
      supersedesId: r.supersedesId || '',
      updatedAt: r.updatedAt || '',
      expectedVersion: toNum(r.expectedVersion, 0),
    }))
  );

  const animalLogs = reduceLatestVersions<AnimalLog>(
    rowsToObjects(SHEET_SCHEMAS.AnimalLogs, valuesByTab.get('AnimalLogs') || []).map((r) => ({
      id: r.id,
      animalId: r.animalId,
      animalType: r.animalType,
      batchName: r.batchName,
      logType: r.logType,
      stage: r.stage,
      logDate: r.logDate,
      notes: r.notes,
      status: (String(r.status || 'active').toLowerCase()) as AnimalLog['status'],
      version: toNum(r.version, 1),
      supersedesId: r.supersedesId || '',
      updatedAt: r.updatedAt || '',
      expectedVersion: toNum(r.expectedVersion, 0),
    }))
  );

  const hatchingTracker = reduceLatestVersions<HatchingRecord>(
    rowsToObjects(SHEET_SCHEMAS.HatchingTracker, valuesByTab.get('HatchingTracker') || []).map((r) => {
      const legacyHatchStatus = ['Incubating', 'Hatched', 'Failed'].includes(r.status) ? r.status : '';
      const recordStatus = ['active', 'edited', 'deleted'].includes(String(r.status || '').toLowerCase())
        ? String(r.status).toLowerCase()
        : 'active';
      return {
        id: r.id,
        eggId: r.eggId,
        startDate: r.startDate,
        expectedHatchDate: r.expectedHatchDate,
        currentStage: r.currentStage,
        lastUpdated: r.lastUpdated,
        hatchingStatus: (r.hatchingStatus || legacyHatchStatus || 'Incubating') as HatchingRecord['hatchingStatus'],
        notes: r.notes,
        status: recordStatus as HatchingRecord['status'],
        version: toNum(r.version, 1),
        supersedesId: r.supersedesId || '',
        updatedAt: r.updatedAt || '',
        expectedVersion: toNum(r.expectedVersion, 0),
      };
    })
  );

  const portfolio: PortfolioItem[] = rowsToObjects(SHEET_SCHEMAS.Portfolio, valuesByTab.get('Portfolio') || [])
    .filter((r) => r.id || r.symbol)
    .map((r) => ({
      id: r.id,
      symbol: r.symbol,
      name: r.name,
      assetType: r.assetType || 'Stock',
      quantity: toNum(r.quantity),
      avgCost: toNum(r.avgCost),
      exchange: r.exchange || 'NSE',
      livePrice: toNum(r.livePrice),
      marketValue: toNum(r.marketValue),
      pnl: toNum(r.pnl),
      pnlPct: toNum(r.pnlPct),
      targetWeight: toNum(r.targetWeight),
      notes: r.notes || '',
      updatedAt: r.updatedAt || '',
    }));

  const mfPortfolio: MFItem[] = rowsToObjects(SHEET_SCHEMAS.MFPortfolio, valuesByTab.get('MFPortfolio') || [])
    .filter((r) => r.id || r.name)
    .map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category,
      units: toNum(r.units),
      avgCost: toNum(r.avgCost),
      livePrice: toNum(r.livePrice),
      invested: toNum(r.invested),
      marketValue: toNum(r.marketValue),
      pnl: toNum(r.pnl),
      pnlPct: toNum(r.pnlPct),
      notes: r.notes || '',
      updatedAt: r.updatedAt || '',
      investmentType: (r.investmentType === 'SIP' ? 'SIP' : r.investmentType === 'SWP' ? 'SWP' : 'Lumpsum') as MFItem['investmentType'],
      startMonth: r.startMonth || '',
      startDate: r.startDate || '',
      remindDaysBefore: toNum(r.remindDaysBefore, 3),
      contributions: r.contributions || '',
      monthlyAmount: toNum(r.monthlyAmount),
      schemeCode: r.schemeCode || '',
      valuationMode: (r.valuationMode === 'manual' ? 'manual' : r.valuationMode === 'actual' ? 'actual' : 'live') as MFItem['valuationMode'],
      valuationDate: r.valuationDate || '',
    }));

  const etfPortfolio: ETFItem[] = rowsToObjects(SHEET_SCHEMAS.ETFPortfolio, valuesByTab.get('ETFPortfolio') || [])
    .filter((r) => r.id || r.symbol)
    .map((r) => ({
      id: r.id,
      symbol: r.symbol,
      name: r.name,
      category: r.category,
      quantity: toNum(r.quantity),
      avgCost: toNum(r.avgCost),
      exchange: r.exchange || 'NSE',
      livePrice: toNum(r.livePrice),
      marketValue: toNum(r.marketValue),
      pnl: toNum(r.pnl),
      pnlPct: toNum(r.pnlPct),
      notes: r.notes || '',
      updatedAt: r.updatedAt || '',
      investmentType: (r.investmentType === 'SIP' ? 'SIP' : r.investmentType === 'SWP' ? 'SWP' : 'Lumpsum') as ETFItem['investmentType'],
      startMonth: r.startMonth || '',
      startDate: r.startDate || '',
      remindDaysBefore: toNum(r.remindDaysBefore, 3),
      monthlyAmount: toNum(r.monthlyAmount),
      contributions: r.contributions || '',
    }));

  const stockData: StockDataRow[] = rowsToObjects(SHEET_SCHEMAS.StockData, valuesByTab.get('StockData') || [])
    .filter((r) => r.symbol)
    .map((r) => ({
      symbol: r.symbol,
      name: r.name,
      sector: r.sector,
      price: toNum(r.price),
      changePct: toNum(r.changePct),
      volumeRatio: toNum(r.volumeRatio),
      deliveryPct: toNum(r.deliveryPct),
      rs: toNum(r.rs),
      momentum: toBool(r.momentum),
      aboveVwap: toBool(r.aboveVwap),
      stage2: toBool(r.stage2),
      rsi: toNum(r.rsi),
      macdBullish: toBool(r.macdBullish),
      atrExpansion: toBool(r.atrExpansion),
      oiBullish: toBool(r.oiBullish),
      smartMoney: toBool(r.smartMoney),
      breakout: toBool(r.breakout),
      sectorRank: r.sectorRank !== '' ? toNum(r.sectorRank, 0) : undefined,
      marketCapCr: r.marketCapCr !== '' ? toNum(r.marketCapCr, 0) : undefined,
      roe: toNum(r.roe),
      roce: r.roce !== '' ? toNum(r.roce, 0) : undefined,
      debtEquity: toNum(r.debtEquity),
      fcfPositive: toBool(r.fcfPositive),
      updatedAt: r.updatedAt || '',
    }));

  const deletedRecords: DeletedRecord[] = rowsToObjects(
    SHEET_SCHEMAS.DeletedRecords,
    valuesByTab.get('DeletedRecords') || []
  )
    .filter((r) => r.id)
    .map((r) => ({
      id: r.id,
      entityType: r.entityType,
      deletedAt: r.deletedAt,
      deletedBy: r.deletedBy,
      recordSnapshot: r.recordSnapshot,
    }));

  const pendingApprovals: PendingApproval[] = rowsToObjects(
    SHEET_SCHEMAS.PendingApproval,
    valuesByTab.get('PendingApproval') || []
  )
    .filter((r) => r.id)
    .map((r) => ({
      id: r.id,
      submitted_by: r.submitted_by,
      submitted_at: r.submitted_at,
      target_id: r.target_id,
      payload: r.payload,
      status: (String(r.status || 'pending').toLowerCase()) as PendingApproval['status'],
      reviewed_by: r.reviewed_by || '',
      reviewed_at: r.reviewed_at || '',
    }));

  return {
    transactions,
    loans,
    reminders,
    budgets,
    settings: mergedSettings,
    milkUsers,
    animalLogs,
    hatchingTracker,
    portfolio,
    mfPortfolio,
    etfPortfolio,
    stockData,
    deletedRecords,
    pendingApprovals,
  };
}

function serializeSettingsRows(settings: LedgerSettings): string[][] {
  const entries: Array<[string, string]> = Object.entries(settings).map(([k, v]) => [
    k,
    typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''),
  ]);
  entries.push(['dataInitialized', 'true']);
  entries.push(['settings_json', JSON.stringify(settings)]);
  return entries;
}

function serializeTabRows(
  tab: SheetTabName,
  headers: readonly string[],
  state: LedgerState
): string[][] {
  const toRow = (obj: Record<string, unknown>) =>
    headers.map((h) => {
      const val = obj[h];
      return val === undefined || val === null ? '' : String(val);
    });

  let rows: string[][] = [];
  switch (tab) {
    case 'Transactions':
      rows = state.transactions.map((t) => toRow(t as unknown as Record<string, unknown>));
      break;
    case 'Loans':
      rows = state.loans.map((l) => toRow(l as unknown as Record<string, unknown>));
      break;
    case 'Reminders':
      rows = state.reminders.map((r) => toRow(r as unknown as Record<string, unknown>));
      break;
    case 'MilkUsers':
      rows = state.milkUsers.map((m) => toRow(m as unknown as Record<string, unknown>));
      break;
    case 'AnimalLogs':
      rows = state.animalLogs.map((a) => toRow(a as unknown as Record<string, unknown>));
      break;
    case 'HatchingTracker':
      rows = state.hatchingTracker.map((h) =>
        toRow({
          ...h,
          status: h.status || 'active',
          hatchingStatus: h.hatchingStatus || 'Incubating',
        } as unknown as Record<string, unknown>)
      );
      break;
    case 'PendingApproval':
      rows = state.pendingApprovals.map((p) => toRow(p as unknown as Record<string, unknown>));
      break;
    case 'DeletedRecords':
      rows = state.deletedRecords.map((d) => toRow(d as unknown as Record<string, unknown>));
      break;
    case 'Settings':
      rows = serializeSettingsRows(state.settings);
      break;
    case 'Budgets': {
      const homeRows = Object.entries(state.budgets).map(([category, amt]) =>
        toRow({ category, amount: String(amt), scope: 'Home' })
      );
      const familyRows = Object.entries(state.settings.familyBudgets || {}).map(([category, amt]) =>
        toRow({ category, amount: String(amt), scope: 'Family' })
      );
      rows = [...homeRows, ...familyRows];
      break;
    }
    case 'Portfolio':
      rows = state.portfolio.map((p) => toRow(p as unknown as Record<string, unknown>));
      break;
    case 'MFPortfolio':
      rows = state.mfPortfolio.map((m) => toRow(m as unknown as Record<string, unknown>));
      break;
    case 'ETFPortfolio':
      rows = state.etfPortfolio.map((e) => toRow(e as unknown as Record<string, unknown>));
      break;
    case 'StockData':
      rows = state.stockData.map((s) => toRow(s as unknown as Record<string, unknown>));
      break;
  }
  return [[...headers], ...rows];
}

export async function syncLedgerToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  state: LedgerState
): Promise<void> {
  const headersByTab = await ensureSpreadsheetTabsAndHeaders(accessToken, spreadsheetId);
  const tabs = Object.keys(SHEET_SCHEMAS) as SheetTabName[];

  // Measure existing row counts BEFORE writing so we only trim leftover trailing rows AFTER batchUpdate succeeds
  const countRanges = tabs.map((t) => `ranges=${encodeURIComponent(`${t}!A:A`)}`).join('&');
  const existingCountsBatch = await sheetsFetch<{ valueRanges?: Array<{ values?: string[][] }> }>(
    accessToken,
    spreadsheetId,
    `/values:batchGet?${countRanges}`
  );
  const previousRowCountByTab = new Map<SheetTabName, number>();
  tabs.forEach((tab, idx) => {
    previousRowCountByTab.set(tab, existingCountsBatch.valueRanges?.[idx]?.values?.length || 0);
  });

  const serializedByTab = tabs.map((tab) => ({
    tab,
    values: serializeTabRows(tab, headersByTab[tab] || SHEET_SCHEMAS[tab], state),
  }));

  // Safe write-first update: overwrite from A1 upward before clearing any stale trailing rows
  await sheetsFetch(accessToken, spreadsheetId, '/values:batchUpdate', {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: serializedByTab.map(({ tab, values }) => ({
        range: `${tab}!A1`,
        values,
      })),
    }),
  });

  // Trim only excess trailing rows left behind by deletions/shrinks
  const trailingClearRanges: string[] = [];
  for (const { tab, values } of serializedByTab) {
    const prevCount = previousRowCountByTab.get(tab) || 0;
    const nextCount = values.length;
    if (prevCount > nextCount) {
      trailingClearRanges.push(`${tab}!A${nextCount + 1}:AZ${prevCount + 5}`);
    }
  }
  if (trailingClearRanges.length > 0) {
    await sheetsFetch(accessToken, spreadsheetId, '/values:batchClear', {
      method: 'POST',
      body: JSON.stringify({ ranges: trailingClearRanges }),
    });
  }
}

export async function uploadBackupToGoogleDrive(
  accessToken: string,
  state: LedgerState
): Promise<{ id: string; name: string }> {
  const fileName = `ledger-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const metadata = { name: fileName, mimeType: 'application/json' };
  const boundary = '-------ledger314159';
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
    `${JSON.stringify(state, null, 2)}\r\n` +
    `--${boundary}--`;

  const response = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Google Drive backup failed (HTTP ${response.status}): ${errText.slice(0, 160)}`);
  }
  return (await response.json()) as { id: string; name: string };
}
