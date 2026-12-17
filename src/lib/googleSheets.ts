import type {
  AnimalLog,
  BondItem,
  BudgetMap,
  ChitFundItem,
  DeletedRecord,
  ETFItem,
  ExtraTabAudit,
  HatchingRecord,
  LedgerSettings,
  LedgerState,
  Loan,
  MarketDataRow,
  MFItem,
  MilkUser,
  PendingApproval,
  PortfolioItem,
  Reminder,
  StockDataRow,
  SyncAuditReport,
  TabSyncAudit,
  Transaction,
  WeeklyPlanDay,
} from '../types/ledger';
import { DEFAULT_SETTINGS, mergeLedgerStates, normalizeAccessEmails } from './defaults';
import { dedupePortfolioHoldings, normalizeExchange, todayISO } from './ledgerMath';

const VERSION_HEADERS = ['status', 'version', 'supersedesId', 'updatedAt', 'expectedVersion'] as const;

export const SHEET_SCHEMAS = {
  Transactions: [
    'id', 'date', 'type', 'category', 'subcategory', 'paymentMethod', 'amount', 'notes', 'addedBy',
    'timestamp', 'approvalStatus', 'reviewedBy', 'reviewedAt', 'reviewNote', 'visibility', 'pendingAction',
    ...VERSION_HEADERS, 'loanId', 'loanInstallmentDate', 'mfId', 'mfInstallmentDate', 'chitId', 'chitInstallmentDate', 'bondId', 'bondPayoutDate', 'includeInBudget',
  ],
  Loans: [
    'id', 'name', 'lender', 'principal', 'rate', 'tenureMonths', 'startDate', 'dueDay',
    'remindDaysBefore', 'visibility', ...VERSION_HEADERS, 'manualEMI', 'loanMode',
    'renewalRate', 'renewalIncrease', 'loanStatus', 'foreclosureDate', 'foreclosureAmount', 'loanOrder', 'includeInBudget', 'budgetScope',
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
    'folioNumber', 'dueDay', 'tenureMonths', 'paidBy', 'paymentMethod', 'visibility', 'mfStatus', 'includeInBudget',
  ],
  ETFPortfolio: [
    'id', 'symbol', 'name', 'category', 'quantity', 'avgCost', 'exchange', 'livePrice',
    'marketValue', 'pnl', 'pnlPct', 'notes', 'updatedAt', 'investmentType', 'startMonth',
    'startDate', 'remindDaysBefore', 'contributions', 'monthlyAmount', 'includeInBudget', 'paidBy',
  ],
  ChitFunds: [
    'id', 'name', 'organizer', 'chitValue', 'monthlyAmount', 'tenureMonths', 'dueDay',
    'startMonth', 'startDate', 'remindDaysBefore', 'paidBy', 'paymentMethod', 'visibility',
    'chitStatus', 'prizedMonth', 'prizedAmount', 'prizedDate', 'includeInBudget', 'notes', 'updatedAt',
  ],
  Bonds: [
    'id', 'name', 'issuer', 'isin', 'bondType', 'units', 'faceValuePerUnit', 'purchasePricePerUnit',
    'couponRate', 'payoutFrequency', 'tdsRatePct', 'purchaseDate', 'maturityDate', 'dueDay',
    'remindDaysBefore', 'paidBy', 'paymentMethod', 'visibility', 'bondStatus', 'soldAmount', 'soldDate',
    'notes', 'updatedAt',
  ],
  MarketData: [
    'symbol', 'name', 'assetType', 'exchange', 'livePrice', 'previousClose', 'change', 'changePct', 'updatedAt',
  ],
  StockData: [
    'symbol', 'name', 'sector', 'price', 'changePct', 'volumeRatio', 'deliveryPct', 'rs',
    'momentum', 'aboveVwap', 'stage2', 'rsi', 'macdBullish', 'atrExpansion', 'oiBullish',
    'smartMoney', 'breakout', 'sectorRank', 'marketCapCr', 'roe', 'roce', 'debtEquity',
    'fcfPositive', 'volumeProfile', 'bullishOb', 'bosConfirmed', 'correlation', 'winRate',
    'risk', 'updatedAt',
  ],
} as const;

export type SheetTabName = keyof typeof SHEET_SCHEMAS;

const FORMULA_BEARING_TABS: ReadonlySet<SheetTabName> = new Set(['Portfolio', 'ETFPortfolio', 'MarketData']);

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

function quoteSheetTitle(title: string): string {
  return `'${String(title).replace(/'/g, "''")}'`;
}

export function extractSpreadsheetId(rawInput: string): string {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return '';
  const pathMatch = trimmed.match(/\/d\/([a-zA-Z0-9-_]+)/i);
  if (pathMatch?.[1]) return pathMatch[1];
  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9-_]+)/i);
  if (queryMatch?.[1]) return queryMatch[1];
  return trimmed;
}

export interface DriveSpreadsheetInfo {
  id: string;
  name: string;
  modifiedTime?: string;
}

export class GoogleSheetsError extends Error {
  status: number;
  reason: string;

  constructor(message: string, status: number, reason = '') {
    super(message);
    this.name = 'GoogleSheetsError';
    this.status = status;
    this.reason = reason;
  }
}

async function parseGoogleApiError(response: Response, context: string): Promise<GoogleSheetsError> {
  const errText = await response.text().catch(() => '');
  let apiMessage = '';
  let apiReason = '';
  let apiStatus = '';

  try {
    const parsed = JSON.parse(errText) as {
      error?: {
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    apiMessage = String(parsed?.error?.message || '').trim();
    apiStatus = String(parsed?.error?.status || '').trim();
    apiReason = String(parsed?.error?.errors?.[0]?.reason || '').trim();
  } catch {
    // raw text fallback below
  }

  if (response.status === 401 || apiStatus === 'UNAUTHENTICATED') {
    return new GoogleSheetsError(
      'Google Sheets session expired. Click Connect Sheets to sign in again.',
      401,
      'UNAUTHENTICATED'
    );
  }

  if (response.status === 403) {
    if (
      apiReason === 'insufficientPermissions' ||
      /insufficient authentication scopes|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(apiMessage)
    ) {
      return new GoogleSheetsError(
        'Google Sheets permission was not granted. Click Connect Sheets and tick the Google Sheets & Drive checkboxes.',
        403,
        'INSUFFICIENT_SCOPE'
      );
    }
    if (
      apiReason === 'accessNotConfigured' ||
      (apiStatus === 'PERMISSION_DENIED' && /has not been used in project|is disabled/i.test(apiMessage))
    ) {
      return new GoogleSheetsError(
        apiMessage || 'Google Sheets or Drive API is not enabled on the Google Cloud project.',
        403,
        'SERVICE_DISABLED'
      );
    }
    return new GoogleSheetsError(
      `Access denied to this Google Sheet (403). Make sure you signed in with the Google account that owns or has edit access to it.${apiMessage ? ` (${apiMessage})` : ''}`,
      403,
      'FORBIDDEN'
    );
  }

  if (response.status === 404) {
    return new GoogleSheetsError(
      'Google Spreadsheet not found (404). Verify the Sheet ID/URL or create a new Google Sheet.',
      404,
      'NOT_FOUND'
    );
  }

  const detail = apiMessage || errText.slice(0, 300);
  return new GoogleSheetsError(
    `${context} (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
    response.status,
    apiReason || apiStatus
  );
}

async function sheetsFetch<T = unknown>(
  accessToken: string,
  spreadsheetId: string,
  path: string,
  options: RequestInit = {},
  attempt = 0
): Promise<T> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  if (!cleanId) {
    throw new GoogleSheetsError('Missing Google Spreadsheet ID.', 400, 'INVALID_ID');
  }
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanId)}${path}`;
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
    return sheetsFetch<T>(accessToken, cleanId, path, options, attempt + 1);
  }

  if (!response.ok) {
    throw await parseGoogleApiError(response, 'Google Sheets request failed');
  }

  return (await response.json()) as T;
}

function isSheetFormulaError(raw: unknown): boolean {
  const s = String(raw ?? '').trim().toUpperCase();
  return (
    s === '#N/A' ||
    s === '#ERROR!' ||
    s === '#REF!' ||
    s === '#VALUE!' ||
    s === '#NAME?' ||
    s === '#DIV/0!' ||
    s === '#NUM!' ||
    s === 'LOADING...'
  );
}

function toBool(v: unknown): boolean {
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === '1' || v === true;
}

function toOptBool(v: unknown): boolean | undefined {
  if (v === true || v === false) return v;
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return undefined;
  if (s === 'true' || s === 'yes' || s === '1') return true;
  if (s === 'false' || s === 'no' || s === '0') return false;
  return undefined;
}

function toNum(v: unknown, fallback = 0): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  const raw = String(v ?? '').trim();
  if (!raw || isSheetFormulaError(raw)) return fallback;
  // Strip currency symbols/words (Rs., INR, ₹, $...), commas, percentage signs, and spaces safely
  const cleaned = raw
    .replace(/^(?:rs\.?|inr)\s*/i, '')
    .replace(/[₹$€£,\s%]/g, '')
    .replace(/(?:rs\.?|inr)$/i, '');
  if (!cleaned) return fallback;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function serialToUTCDateISO(serial: number): string | null {
  if (!Number.isFinite(serial) || serial <= 25000 || serial >= 90000) return null;
  const wholeDays = Math.floor(serial);
  const d = new Date(Date.UTC(1899, 11, 30) + wholeDays * 86400000);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normalizeDateISO(raw: unknown): string {
  if (typeof raw === 'number') {
    const iso = serialToUTCDateISO(raw);
    if (iso) return iso;
  }
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(s)) {
    const [y, m, d] = s.split('/');
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const slashMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const year = slashMatch[3];
    // Prefer Indian DD/MM/YYYY unless second segment > 12 (which indicates MM/DD/YYYY)
    const day = p2 > 12 && p1 <= 12 ? p2 : p1;
    const month = p2 > 12 && p1 <= 12 ? p1 : p2;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const iso = serialToUTCDateISO(Number(s));
    if (iso) return iso;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() > 1990) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return s;
}

function normalizeVisibility(raw: unknown): 'Household' | 'Only me' {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'only me' || s === 'onlyme' || s === 'private' || s === 'owner') return 'Only me';
  return 'Household';
}

function normalizeTxType(raw: unknown): Transaction['type'] {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'income') return 'Income';
  if (s === 'investment' || s === 'invest') return 'Investment';
  if (s === 'loan payment' || s === 'loan' || s === 'emi') return 'Loan Payment';
  if (s === 'transfer') return 'Transfer';
  return 'Expense';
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

interface ParsedRow {
  rowNumber: number;
  data: Record<string, string>;
  extra?: Record<string, string>;
  formulas?: Record<string, string>;
  formulaErrorCount: number;
  hasAnyContent: boolean;
}

function parseSheetRowsDetailed(
  expectedHeaders: readonly string[],
  rows: string[][],
  formulaRows: string[][] = []
): {
  parsedRows: ParsedRow[];
  extraColumns: string[];
} {
  if (!rows || rows.length <= 1) return { parsedRows: [], extraColumns: [] };
  const rawHeaderRow = rows[0].map((h) => String(h ?? '').trim());

  // Map both exact and lowercase trimmed header names -> column index
  const exactIndex = new Map<string, number>();
  const lowerIndex = new Map<string, number>();
  rawHeaderRow.forEach((h, idx) => {
    if (!h) return;
    if (!exactIndex.has(h)) exactIndex.set(h, idx);
    const low = h.toLowerCase();
    if (!lowerIndex.has(low)) lowerIndex.set(low, idx);
  });

  const expectedLowerSet = new Set(expectedHeaders.map((h) => h.toLowerCase()));
  const extraColEntries: Array<{ header: string; idx: number }> = [];
  rawHeaderRow.forEach((h, idx) => {
    if (h && !expectedLowerSet.has(h.toLowerCase())) {
      extraColEntries.push({ header: h, idx });
    }
  });

  const parsedRows: ParsedRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const fRow = formulaRows[i] || [];
    const hasAnyContent = row.some((cell) => String(cell ?? '').trim() !== '');
    if (!hasAnyContent) continue;

    const data: Record<string, string> = {};
    const formulas: Record<string, string> = {};
    let formulaErrorCount = 0;

    const headerAliases: Record<string, string[]> = {
      amount: ['amount (inr)', 'amount(inr)', 'price', 'amt', 'value', 'total', 'cost'],
      paymentMethod: ['payment method', 'payment_method', 'method', 'mode', 'account'],
      date: ['tx date', 'transaction date', 'entry date'],
      notes: ['description', 'narration', 'particulars', 'remarks'],
    };

    expectedHeaders.forEach((key) => {
      let idx = exactIndex.get(key) ?? lowerIndex.get(key.toLowerCase());
      if (idx === undefined && headerAliases[key]) {
        for (const alias of headerAliases[key]) {
          const hit = lowerIndex.get(alias);
          if (hit !== undefined) {
            idx = hit;
            break;
          }
        }
      }
      const cellVal = idx !== undefined && row[idx] !== undefined ? String(row[idx]) : '';
      data[key] = cellVal;
      if (isSheetFormulaError(cellVal)) formulaErrorCount++;
      const fVal = idx !== undefined && fRow[idx] !== undefined ? String(fRow[idx]) : '';
      if (fVal.startsWith('=')) {
        formulas[key] = fVal;
      }
    });

    // Legacy alias fallback for HatchingTracker where original sheet used 'status' for 'Incubating'|'Hatched'|'Failed'
    if (expectedHeaders.includes('hatchingStatus') && !data.hatchingStatus && data.status) {
      const rawStatus = data.status.trim();
      if (/^(incubating|hatched|failed)$/i.test(rawStatus)) {
        data.hatchingStatus = rawStatus;
      }
    }

    let extra: Record<string, string> | undefined;
    if (extraColEntries.length > 0) {
      for (const col of extraColEntries) {
        const val = row[col.idx] !== undefined ? String(row[col.idx]) : '';
        if (val !== '') {
          if (!extra) extra = {};
          extra[col.header] = val;
        }
      }
    }

    parsedRows.push({
      rowNumber: i + 1,
      data,
      extra,
      formulas: Object.keys(formulas).length > 0 ? formulas : undefined,
      formulaErrorCount,
      hasAnyContent,
    });
  }

  return {
    parsedRows,
    extraColumns: extraColEntries.map((c) => c.header),
  };
}

function reduceLatestVersionsDetailed<T extends { id: string; status?: string; version?: number }>(
  items: T[]
): {
  active: T[];
  archivedOrSuperseded: number;
} {
  const byId = new Map<string, T>();
  let superseded = 0;
  for (const item of items) {
    if (!item.id) continue;
    const prev = byId.get(item.id);
    const v = Number(item.version) || 1;
    const prevV = prev ? Number(prev.version) || 1 : 0;
    if (!prev) {
      byId.set(item.id, item);
    } else if (v >= prevV) {
      superseded++;
      byId.set(item.id, item);
    } else {
      superseded++;
    }
  }
  const active: T[] = [];
  let deletedCount = 0;
  for (const item of byId.values()) {
    if (String(item.status || '').trim().toLowerCase() === 'deleted') {
      deletedCount++;
    } else {
      active.push(item);
    }
  }
  return { active, archivedOrSuperseded: superseded + deletedCount };
}

export async function listAppSpreadsheets(accessToken: string): Promise<DriveSpreadsheetInfo[]> {
  const q = encodeURIComponent("mimeType='application/vnd.google-apps.spreadsheet' and trashed=false");
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime%20desc&pageSize=15`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  if (!response.ok) {
    throw await parseGoogleApiError(response, 'Could not list Google Drive spreadsheets');
  }
  const data = (await response.json()) as { files?: DriveSpreadsheetInfo[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function createHouseholdSpreadsheet(
  accessToken: string,
  title = 'Ledger Household Finance'
): Promise<string> {
  const tabNames = Object.keys(SHEET_SCHEMAS) as SheetTabName[];
  const response = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title },
      sheets: tabNames.map((name) => ({
        properties: {
          title: name,
          gridProperties: {
            rowCount: 1000,
            columnCount: Math.max(26, SHEET_SCHEMAS[name].length),
          },
        },
      })),
    }),
  });
  if (!response.ok) {
    throw await parseGoogleApiError(response, 'Could not create Google Spreadsheet');
  }
  const created = (await response.json()) as { spreadsheetId: string };
  await ensureSpreadsheetTabsAndHeaders(accessToken, created.spreadsheetId);
  return created.spreadsheetId;
}

interface TabGridSize {
  sheetId?: number;
  rowCount: number;
  columnCount: number;
}

async function ensureSpreadsheetSchema(
  accessToken: string,
  spreadsheetId: string
): Promise<{
  headersByTab: Record<SheetTabName, string[]>;
  gridByTab: Record<SheetTabName, TabGridSize>;
  allSheetTabs: Array<{ title: string; grid: TabGridSize }>;
}> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const meta = await sheetsFetch<{
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        sheetType?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  }>(accessToken, cleanId, '?fields=sheets.properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount))');

  const sheetInfoByTitle = new Map<string, TabGridSize>();
  const allSheetTabs: Array<{ title: string; grid: TabGridSize }> = [];
  for (const s of meta.sheets || []) {
    const title = String(s.properties?.title || '').trim();
    const sheetType = String(s.properties?.sheetType || 'GRID').toUpperCase();
    if (!title || (sheetType !== 'GRID' && sheetType !== '')) continue;
    const grid: TabGridSize = {
      sheetId: s.properties?.sheetId,
      rowCount: Number(s.properties?.gridProperties?.rowCount) || 1000,
      columnCount: Number(s.properties?.gridProperties?.columnCount) || 26,
    };
    sheetInfoByTitle.set(title, grid);
    allSheetTabs.push({ title, grid });
  }

  const tabNames = Object.keys(SHEET_SCHEMAS) as SheetTabName[];
  const missingTabs = tabNames.filter((t) => !sheetInfoByTitle.has(t));
  if (missingTabs.length > 0) {
    const addedResp = await sheetsFetch<{
      replies?: Array<{
        addSheet?: {
          properties?: {
            sheetId?: number;
            title?: string;
            gridProperties?: { rowCount?: number; columnCount?: number };
          };
        };
      }>;
    }>(accessToken, cleanId, ':batchUpdate', {
      method: 'POST',
      body: JSON.stringify({
        requests: missingTabs.map((title) => ({
          addSheet: {
            properties: {
              title,
              gridProperties: {
                rowCount: 1000,
                columnCount: Math.max(26, SHEET_SCHEMAS[title].length),
              },
            },
          },
        })),
      }),
    });
    missingTabs.forEach((title, idx) => {
      const addedProps = addedResp?.replies?.[idx]?.addSheet?.properties;
      const grid: TabGridSize = {
        sheetId: addedProps?.sheetId,
        rowCount: Number(addedProps?.gridProperties?.rowCount) || 1000,
        columnCount: Number(addedProps?.gridProperties?.columnCount) || Math.max(26, SHEET_SCHEMAS[title].length),
      };
      sheetInfoByTitle.set(title, grid);
      allSheetTabs.push({ title, grid });
    });
  }

  // Read row 1 headers for every tab so existing column positions are preserved and missing columns append safely
  const headerRanges = tabNames.map((t) => `ranges=${encodeURIComponent(`${quoteSheetTitle(t)}!1:1`)}`).join('&');
  const headerBatch = await sheetsFetch<{ valueRanges?: Array<{ values?: string[][] }> }>(
    accessToken,
    cleanId,
    `/values:batchGet?${headerRanges}`
  );

  const headersByTab = {} as Record<SheetTabName, string[]>;
  const gridByTab = {} as Record<SheetTabName, TabGridSize>;
  const headerUpdates: Array<{ range: string; values: string[][] }> = [];
  const columnResizeRequests: Array<Record<string, unknown>> = [];

  tabNames.forEach((tab, idx) => {
    const expected = [...SHEET_SCHEMAS[tab]];
    const rawHeaderCells = (headerBatch.valueRanges?.[idx]?.values?.[0] || []).map((h) => String(h || '').trim());
    let lastColIdx = 0;
    rawHeaderCells.forEach((h, colIdx) => {
      if (h) lastColIdx = colIdx + 1;
    });
    const existingRow = rawHeaderCells.filter(Boolean);

    const gridInfo = sheetInfoByTitle.get(tab) || { rowCount: 1000, columnCount: Math.max(26, expected.length) };
    let finalHeaders: string[];

    if (existingRow.length === 0) {
      finalHeaders = expected;
      headerUpdates.push({
        range: `${quoteSheetTitle(tab)}!A1`,
        values: [expected],
      });
    } else {
      const existingLower = new Set(existingRow.map((h) => h.toLowerCase()));
      const missingCols = expected.filter((col) => !existingLower.has(col.toLowerCase()));
      if (missingCols.length > 0) {
        const startCol = columnLetter(lastColIdx + 1);
        headerUpdates.push({
          range: `${quoteSheetTitle(tab)}!${startCol}1`,
          values: [missingCols],
        });
      }
      finalHeaders = [...existingRow, ...missingCols];
    }

    if (gridInfo.sheetId !== undefined && finalHeaders.length > gridInfo.columnCount) {
      const newColCount = Math.max(finalHeaders.length, gridInfo.columnCount);
      columnResizeRequests.push({
        updateSheetProperties: {
          properties: {
            sheetId: gridInfo.sheetId,
            gridProperties: {
              columnCount: newColCount,
            },
          },
          fields: 'gridProperties.columnCount',
        },
      });
      gridInfo.columnCount = newColCount;
    }

    headersByTab[tab] = finalHeaders;
    gridByTab[tab] = gridInfo;
  });

  if (columnResizeRequests.length > 0) {
    await sheetsFetch(accessToken, cleanId, ':batchUpdate', {
      method: 'POST',
      body: JSON.stringify({ requests: columnResizeRequests }),
    });
  }

  if (headerUpdates.length > 0) {
    await sheetsFetch(accessToken, cleanId, '/values:batchUpdate', {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: headerUpdates,
      }),
    });
  }

  return { headersByTab, gridByTab, allSheetTabs };
}

export async function ensureSpreadsheetTabsAndHeaders(
  accessToken: string,
  spreadsheetId: string
): Promise<Record<SheetTabName, string[]>> {
  const { headersByTab } = await ensureSpreadsheetSchema(accessToken, spreadsheetId);
  return headersByTab;
}

const VALID_WEEKDAYS: WeeklyPlanDay['day'][] = [
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
];

function normalizeWeeklyPlan(raw: unknown, kind: 'diet' | 'work'): WeeklyPlanDay[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map<WeeklyPlanDay | null>((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const obj = entry as Record<string, unknown>;
      const dayRaw = String(obj.day || '').trim();
      const matchedDay = VALID_WEEKDAYS.find((d) => d.toLowerCase() === dayRaw.toLowerCase());
      if (!matchedDay) return null;

      if (obj.morning !== undefined || obj.midday !== undefined || obj.evening !== undefined) {
        return {
          day: matchedDay,
          morning: String(obj.morning || ''),
          midday: String(obj.midday || ''),
          evening: String(obj.evening || ''),
          prepNote: String(obj.prepNote || ''),
        };
      }

      if (kind === 'diet') {
        return {
          day: matchedDay,
          morning: String(obj.menu || ''),
          midday: String(obj.food || ''),
          evening: String(obj.ingredients || ''),
          prepNote: String(obj.prep || ''),
        };
      }

      return {
        day: matchedDay,
        morning: String(obj.focus || ''),
        midday: String(obj.workout || ''),
        evening: '',
        prepNote: '',
      };
    })
    .filter((item): item is WeeklyPlanDay => item !== null);
}

function normalizeCards(raw: unknown): LedgerSettings['cards'] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry, idx) => {
      if (!entry || typeof entry !== 'object') return null;
      const obj = entry as Record<string, unknown>;
      const name = String(obj.name || '').trim();
      if (!name) return null;
      return {
        id: String(obj.id || `card-${idx + 1}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`),
        name,
        creditLimit: toNum(obj.creditLimit, 0),
        billingDay: toNum(obj.billingDay ?? obj.cycleStartDay, 1),
        dueDay: toNum(obj.dueDay ?? obj.dueDays, 18),
        ...(obj.ownerEmail ? { ownerEmail: String(obj.ownerEmail).trim().toLowerCase() } : {}),
        ...(obj.ownerName ? { ownerName: String(obj.ownerName).trim() } : {}),
        ...(obj.bankName ? { bankName: String(obj.bankName).trim() } : {}),
        ...(obj.last4 ? { last4: String(obj.last4).trim() } : {}),
        ...(obj.network ? { network: String(obj.network).trim() } : {}),
      };
    })
    .filter((c): c is LedgerSettings['cards'][number] => Boolean(c));
}

const KNOWN_SETTINGS_KEYS = new Set([
  'fyStartYear',
  'ownerEmail',
  'spreadsheetId',
  'accessEmails',
  'banks',
  'cards',
  'ownerProfile',
  'familyMembers',
  'insurancePolicies',
  'vehicles',
  'transportBookings',
  'groceryLists',
  'weeklyDietPlan',
  'weeklyWorkPlan',
  'dailyTasks',
  'familyBudgets',
  'memberBudgets',
  'customCategories',
  'autoExpenseConfig',
  'workspaceRevision',
  'settings_json',
  'dataInitialized',
]);

function parseSettingsRows(
  rawRows: string[][],
  currentSettings: LedgerSettings,
  spreadsheetId: string
): LedgerSettings {
  const kv: Record<string, string> = {};
  const extraKeys: Record<string, string> = {};
  for (const row of rawRows.slice(1)) {
    const k = String(row?.[0] || '').trim();
    if (!k) continue;
    const val = row?.[1] !== undefined ? String(row[1]) : '';
    kv[k] = val;
    if (!KNOWN_SETTINGS_KEYS.has(k)) {
      extraKeys[k] = val;
    }
  }

  // Start with settings_json ONLY as base so explicit row-level edits in Google Sheets always win
  let parsed: Partial<LedgerSettings> = {};
  if (kv.settings_json) {
    const full = safeJsonParse<Partial<LedgerSettings> | null>(kv.settings_json, null);
    if (full && typeof full === 'object') {
      parsed = { ...full };
      if (full.cards) parsed.cards = normalizeCards(full.cards);
      if (full.weeklyDietPlan) parsed.weeklyDietPlan = normalizeWeeklyPlan(full.weeklyDietPlan, 'diet');
      if (full.weeklyWorkPlan) parsed.weeklyWorkPlan = normalizeWeeklyPlan(full.weeklyWorkPlan, 'work');
    }
  }

  if (kv.fyStartYear !== undefined && kv.fyStartYear.trim() !== '') {
    const fy = toNum(kv.fyStartYear, 0);
    if (fy > 2000) parsed.fyStartYear = fy;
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

  const bank1 = String(kv.bank1Name || '').trim();
  const bank2 = String(kv.bank2Name || '').trim();
  const legacyBanks = [bank1, bank2].filter(Boolean);
  if (kv.banks !== undefined) {
    const arr = safeJsonParse<string[] | null>(kv.banks, null);
    if (Array.isArray(arr)) {
      parsed.banks = arr.map((b) => String(b || '').trim()).filter(Boolean);
    } else if (kv.banks.trim()) {
      parsed.banks = kv.banks.split(',').map((b) => b.trim()).filter(Boolean);
    }
  }
  if ((!parsed.banks || parsed.banks.length === 0) && legacyBanks.length > 0) {
    parsed.banks = Array.from(new Set(legacyBanks));
  }

  if (kv.cards !== undefined) {
    const arr = safeJsonParse<unknown>(kv.cards, null);
    if (Array.isArray(arr)) parsed.cards = normalizeCards(arr);
  }
  if (kv.ownerProfile !== undefined) {
    const obj = safeJsonParse<Record<string, unknown> | null>(kv.ownerProfile, null);
    if (obj && typeof obj === 'object') {
      const bankAccounts = typeof obj.bankAccounts === 'string'
        ? safeJsonParse(obj.bankAccounts, [])
        : Array.isArray(obj.bankAccounts)
          ? obj.bankAccounts
          : [];
      parsed.ownerProfile = {
        ...DEFAULT_SETTINGS.ownerProfile,
        ...(obj as Partial<LedgerSettings['ownerProfile']>),
        mobile: String(obj.mobile || obj.mobile1 || ''),
        mobile1: String(obj.mobile1 || obj.mobile || ''),
        mobile2: String(obj.mobile2 || ''),
        bankAccounts: Array.isArray(bankAccounts) ? bankAccounts : [],
      };
    }
  }
  if (kv.familyMembers !== undefined) {
    const arr = safeJsonParse<unknown>(kv.familyMembers, null);
    if (Array.isArray(arr)) {
      parsed.familyMembers = arr.map((m, idx) => {
        const rec = (m || {}) as Record<string, unknown>;
        const rawBanks = typeof rec.bankAccounts === 'string'
          ? safeJsonParse(rec.bankAccounts, [])
          : rec.bankAccounts;
        const bankAccounts = Array.isArray(rawBanks)
          ? rawBanks
          : rec.bankName || rec.accountNumber || rec.ifsc
            ? [{
                bankName: String(rec.bankName || ''),
                accountNumber: String(rec.accountNumber || ''),
                ifsc: String(rec.ifsc || ''),
                accountType: String(rec.accountType || 'Savings'),
              }]
            : [];
        return {
          ...(rec as unknown as LedgerSettings['familyMembers'][number]),
          id: String(rec.id || `member-${idx + 1}`),
          name: String(rec.name || ''),
          email: String(rec.email || '').trim().toLowerCase(),
          relationship: String(rec.relationship || 'Family'),
          bankAccounts,
        };
      });
    }
  }
  if (kv.insurancePolicies !== undefined) {
    const arr = safeJsonParse<LedgerSettings['insurancePolicies'] | null>(kv.insurancePolicies, null);
    if (Array.isArray(arr)) parsed.insurancePolicies = arr;
  }
  if (kv.vehicles !== undefined) {
    const arr = safeJsonParse<LedgerSettings['vehicles'] | null>(kv.vehicles, null);
    if (Array.isArray(arr)) parsed.vehicles = arr;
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
    const arr = safeJsonParse<unknown>(kv.weeklyDietPlan, null);
    if (Array.isArray(arr)) parsed.weeklyDietPlan = normalizeWeeklyPlan(arr, 'diet');
  }
  if (kv.weeklyWorkPlan !== undefined) {
    const arr = safeJsonParse<unknown>(kv.weeklyWorkPlan, null);
    if (Array.isArray(arr)) parsed.weeklyWorkPlan = normalizeWeeklyPlan(arr, 'work');
  }
  if (kv.dailyTasks !== undefined) {
    const arr = safeJsonParse<LedgerSettings['dailyTasks'] | null>(kv.dailyTasks, null);
    if (Array.isArray(arr)) parsed.dailyTasks = arr;
  }
  if (kv.familyBudgets !== undefined) {
    const obj = safeJsonParse<LedgerSettings['familyBudgets'] | null>(kv.familyBudgets, null);
    if (obj && typeof obj === 'object') parsed.familyBudgets = obj;
  }
  if (kv.memberBudgets !== undefined) {
    const obj = safeJsonParse<LedgerSettings['memberBudgets'] | null>(kv.memberBudgets, null);
    if (obj && typeof obj === 'object') parsed.memberBudgets = obj;
  }
  if (kv.customCategories !== undefined) {
    const obj = safeJsonParse<LedgerSettings['customCategories'] | null>(kv.customCategories, null);
    if (obj && typeof obj === 'object') parsed.customCategories = obj;
  }
  if (kv.autoExpenseConfig !== undefined) {
    const obj = safeJsonParse<LedgerSettings['autoExpenseConfig'] | null>(kv.autoExpenseConfig, null);
    if (obj && typeof obj === 'object') parsed.autoExpenseConfig = obj;
  }
  if (kv.workspaceRevision !== undefined && kv.workspaceRevision.trim() !== '') {
    parsed.workspaceRevision = Math.max(0, Math.floor(toNum(kv.workspaceRevision, 0)));
  }

  const merged: LedgerSettings = {
    ...DEFAULT_SETTINGS,
    ...currentSettings,
    ...parsed,
    spreadsheetId,
    extraKeys: Object.keys(extraKeys).length > 0 ? extraKeys : undefined,
  };
  merged.accessEmails = normalizeAccessEmails([
    ...(merged.accessEmails || []),
    ...(merged.familyMembers || []).map((m) => m.email),
  ]);
  return merged;
}

interface ParsedSheetBundle {
  state: LedgerState;
  tabAudits: TabSyncAudit[];
  extraTabs: ExtraTabAudit[];
}

function parseFetchedValuesToLedger(
  tabValues: Map<SheetTabName, string[][]>,
  formulaValues: Map<SheetTabName, string[][]>,
  presentTabs: Set<string>,
  extraTabsData: ExtraTabAudit[],
  currentSettings: LedgerSettings,
  cleanId: string,
  appState?: LedgerState
): ParsedSheetBundle {
  const tabAudits: TabSyncAudit[] = [];

  // 1. Transactions
  const txRows = tabValues.get('Transactions') || [];
  const txParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.Transactions, txRows);
  const txSkippedSamples: string[] = [];
  let txFormulaErrors = 0;
  const txMapped: Transaction[] = [];
  txParsed.parsedRows.forEach((row) => {
    txFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    const normAmount = toNum(r.amount, 0);
    const hasCore = Boolean(r.id || r.date || r.category || r.subcategory || normAmount > 0);
    if (!hasCore) {
      if (txSkippedSamples.length < 5) txSkippedSamples.push(`Row ${row.rowNumber}: blank key fields`);
      return;
    }
    const rawAppr = String(r.approvalStatus || 'approved').trim().toLowerCase();
    const approvalStatus: Transaction['approvalStatus'] =
      rawAppr === 'pending' ? 'pending' : rawAppr === 'rejected' ? 'rejected' : 'approved';
    txMapped.push({
      id: r.id || `legacy-tx-${row.rowNumber}`,
      date: normalizeDateISO(r.date),
      type: normalizeTxType(r.type),
      category: r.category || 'Miscellaneous',
      subcategory: r.subcategory || '',
      paymentMethod: r.paymentMethod || 'Cash',
      amount: normAmount,
      notes: r.notes || '',
      addedBy: r.addedBy || '',
      timestamp: r.timestamp || '',
      approvalStatus,
      reviewedBy: r.reviewedBy || '',
      reviewedAt: r.reviewedAt || '',
      reviewNote: r.reviewNote || '',
      visibility: normalizeVisibility(r.visibility),
      pendingAction: r.pendingAction || '',
      status: (String(r.status || 'active').trim().toLowerCase()) as Transaction['status'],
      version: toNum(r.version, 1),
      supersedesId: r.supersedesId || '',
      updatedAt: r.updatedAt || '',
      expectedVersion: toNum(r.expectedVersion, 0),
      loanId: r.loanId || '',
      loanInstallmentDate: normalizeDateISO(r.loanInstallmentDate),
      mfId: r.mfId || '',
      mfInstallmentDate: normalizeDateISO(r.mfInstallmentDate),
      chitId: r.chitId || '',
      chitInstallmentDate: normalizeDateISO(r.chitInstallmentDate),
      bondId: r.bondId || '',
      bondPayoutDate: normalizeDateISO(r.bondPayoutDate),
      includeInBudget: toOptBool(r.includeInBudget),
      _extra: row.extra,
    });
  });
  const txReduced = reduceLatestVersionsDetailed(txMapped);
  const transactions = txReduced.active;

  // 2. Loans
  const loanParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.Loans, tabValues.get('Loans') || []);
  const loanSkippedSamples: string[] = [];
  let loanFormulaErrors = 0;
  const loanMapped: Loan[] = [];
  loanParsed.parsedRows.forEach((row) => {
    loanFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    const principal = toNum(r.principal, 0);
    if (!r.id && !r.name && principal <= 0) {
      if (loanSkippedSamples.length < 5) loanSkippedSamples.push(`Row ${row.rowNumber}: missing loan name/id`);
      return;
    }
    loanMapped.push({
      id: r.id || `legacy-loan-${row.rowNumber}`,
      name: r.name,
      lender: r.lender,
      principal,
      rate: toNum(r.rate),
      tenureMonths: toNum(r.tenureMonths, 12),
      startDate: normalizeDateISO(r.startDate),
      dueDay: toNum(r.dueDay, 5),
      remindDaysBefore: toNum(r.remindDaysBefore, 5),
      visibility: normalizeVisibility(r.visibility),
      status: (String(r.status || 'active').trim().toLowerCase()) as Loan['status'],
      version: toNum(r.version, 1),
      supersedesId: r.supersedesId || '',
      updatedAt: r.updatedAt || '',
      expectedVersion: toNum(r.expectedVersion, 0),
      manualEMI: r.manualEMI !== '' && toNum(r.manualEMI, 0) > 0 ? toNum(r.manualEMI, 0) : undefined,
      loanMode: (String(r.loanMode || '').toLowerCase().includes('renewable')
        ? 'Renewable - interest only'
        : 'EMI') as Loan['loanMode'],
      renewalRate: r.renewalRate !== '' && toNum(r.renewalRate, 0) > 0 ? toNum(r.renewalRate, 0) : undefined,
      renewalIncrease: r.renewalIncrease !== '' && toNum(r.renewalIncrease, 0) > 0 ? toNum(r.renewalIncrease, 0) : undefined,
      loanStatus: (String(r.loanStatus || '').trim().toLowerCase() === 'foreclosed' ? 'Foreclosed' : 'Active') as Loan['loanStatus'],
      foreclosureDate: normalizeDateISO(r.foreclosureDate) || undefined,
      foreclosureAmount: r.foreclosureAmount !== '' && toNum(r.foreclosureAmount, 0) > 0 ? toNum(r.foreclosureAmount, 0) : undefined,
      loanOrder: r.loanOrder !== '' && Number.isFinite(toNum(r.loanOrder, NaN)) ? toNum(r.loanOrder, 0) : undefined,
      includeInBudget: toOptBool(r.includeInBudget),
      budgetScope: r.budgetScope ? String(r.budgetScope).trim() : undefined,
      _extra: row.extra,
    });
  });
  const loanReduced = reduceLatestVersionsDetailed(loanMapped);
  const loanIndex = new Map(loanReduced.active.map((l, i) => [l.id, i]));
  const loans = [...loanReduced.active].sort((a, b) => {
    const ao = a.loanOrder ?? loanIndex.get(a.id) ?? 0;
    const bo = b.loanOrder ?? loanIndex.get(b.id) ?? 0;
    return ao - bo;
  });

  // 3. Reminders
  const remParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.Reminders, tabValues.get('Reminders') || []);
  const remSkippedSamples: string[] = [];
  let remFormulaErrors = 0;
  const remMapped: Reminder[] = [];
  remParsed.parsedRows.forEach((row) => {
    remFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    if (!r.id && !r.title && !r.dueDate) {
      if (remSkippedSamples.length < 5) remSkippedSamples.push(`Row ${row.rowNumber}: missing reminder title/date`);
      return;
    }
    remMapped.push({
      id: r.id || `legacy-rem-${row.rowNumber}`,
      title: r.title,
      type: (r.type || 'Other') as Reminder['type'],
      dueDate: normalizeDateISO(r.dueDate),
      frequency: (r.frequency || 'Once') as Reminder['frequency'],
      priority: (r.priority || 'Medium') as Reminder['priority'],
      remindDaysBefore: toNum(r.remindDaysBefore, 3),
      notes: r.notes || '',
      completed: toBool(r.completed),
      status: (String(r.status || 'active').trim().toLowerCase()) as Reminder['status'],
      version: toNum(r.version, 1),
      supersedesId: r.supersedesId || '',
      updatedAt: r.updatedAt || '',
      expectedVersion: toNum(r.expectedVersion, 0),
      _extra: row.extra,
    });
  });
  const remReduced = reduceLatestVersionsDetailed(remMapped);
  const reminders = remReduced.active;

  // 4. Budgets
  const budgetParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.Budgets, tabValues.get('Budgets') || []);
  const budgets: BudgetMap = {};
  const sheetFamilyBudgets: BudgetMap = {};
  const sheetMemberBudgets: Record<string, BudgetMap> = {};
  const budgetSkippedSamples: string[] = [];
  let budgetFormulaErrors = 0;
  for (const row of budgetParsed.parsedRows) {
    budgetFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    const rawCat = String(r.category || '').trim();
    if (!rawCat) {
      if (budgetSkippedSamples.length < 5) budgetSkippedSamples.push(`Row ${row.rowNumber}: missing category`);
      continue;
    }
    const rawScopeOrig = String(r.scope || '').trim();
    const rawScope = rawScopeOrig.toLowerCase();
    if (rawScope.startsWith('member:')) {
      const memberName = rawScopeOrig.slice(7).trim();
      const cleanCat = rawCat.replace(/^Member::[^:]+::/i, '').trim();
      if (memberName && cleanCat) {
        if (!sheetMemberBudgets[memberName]) sheetMemberBudgets[memberName] = {};
        sheetMemberBudgets[memberName][cleanCat] = toNum(r.amount);
      }
    } else if (/^member::[^:]+::/i.test(rawCat)) {
      const parts = rawCat.split('::');
      const memberName = String(parts[1] || '').trim();
      const cleanCat = parts.slice(2).join('::').trim();
      if (memberName && cleanCat) {
        if (!sheetMemberBudgets[memberName]) sheetMemberBudgets[memberName] = {};
        sheetMemberBudgets[memberName][cleanCat] = toNum(r.amount);
      }
    } else if (rawScope === 'family' || rawCat.toLowerCase().startsWith('family::')) {
      const cleanCat = rawCat.replace(/^Family::/i, '').trim();
      if (cleanCat) sheetFamilyBudgets[cleanCat] = toNum(r.amount);
    } else {
      const cleanCat = rawCat.replace(/^Home::/i, '').trim();
      if (cleanCat) budgets[cleanCat] = toNum(r.amount);
    }
  }

  // 5. Settings
  const settingsRows = tabValues.get('Settings') || [];
  const mergedSettings = parseSettingsRows(settingsRows, currentSettings, cleanId);
  if (Object.keys(sheetFamilyBudgets).length > 0) {
    mergedSettings.familyBudgets = {
      ...(mergedSettings.familyBudgets || {}),
      ...sheetFamilyBudgets,
    };
  }
  if (Object.keys(sheetMemberBudgets).length > 0) {
    const nextMembers: Record<string, BudgetMap> = { ...(mergedSettings.memberBudgets || {}) };
    for (const [memberName, mMap] of Object.entries(sheetMemberBudgets)) {
      nextMembers[memberName] = { ...(nextMembers[memberName] || {}), ...mMap };
    }
    mergedSettings.memberBudgets = nextMembers;
  }

  // 6. MilkUsers
  const milkParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.MilkUsers, tabValues.get('MilkUsers') || []);
  const milkSkippedSamples: string[] = [];
  let milkFormulaErrors = 0;
  const milkMapped: MilkUser[] = [];
  milkParsed.parsedRows.forEach((row) => {
    milkFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    if (!r.id && !r.userName && !r.animalId) {
      if (milkSkippedSamples.length < 5) milkSkippedSamples.push(`Row ${row.rowNumber}: missing animalId/userName`);
      return;
    }
    milkMapped.push({
      id: r.id || `legacy-milk-${row.rowNumber}`,
      animalId: r.animalId,
      userName: r.userName,
      milkUsageType: r.milkUsageType,
      createdDate: normalizeDateISO(r.createdDate),
      notes: r.notes,
      status: (String(r.status || 'active').trim().toLowerCase()) as MilkUser['status'],
      version: toNum(r.version, 1),
      supersedesId: r.supersedesId || '',
      updatedAt: r.updatedAt || '',
      expectedVersion: toNum(r.expectedVersion, 0),
      _extra: row.extra,
    });
  });
  const milkReduced = reduceLatestVersionsDetailed(milkMapped);
  const milkUsers = milkReduced.active;

  // 7. AnimalLogs
  const animalParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.AnimalLogs, tabValues.get('AnimalLogs') || []);
  const animalSkippedSamples: string[] = [];
  let animalFormulaErrors = 0;
  const animalMapped: AnimalLog[] = [];
  animalParsed.parsedRows.forEach((row) => {
    animalFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    if (!r.id && !r.animalId && !r.batchName && !r.logType) {
      if (animalSkippedSamples.length < 5) animalSkippedSamples.push(`Row ${row.rowNumber}: missing animal/batch info`);
      return;
    }
    animalMapped.push({
      id: r.id || `legacy-animal-${row.rowNumber}`,
      animalId: r.animalId,
      animalType: r.animalType,
      batchName: r.batchName,
      logType: r.logType,
      stage: r.stage,
      logDate: normalizeDateISO(r.logDate),
      notes: r.notes,
      status: (String(r.status || 'active').trim().toLowerCase()) as AnimalLog['status'],
      version: toNum(r.version, 1),
      supersedesId: r.supersedesId || '',
      updatedAt: r.updatedAt || '',
      expectedVersion: toNum(r.expectedVersion, 0),
      _extra: row.extra,
    });
  });
  const animalReduced = reduceLatestVersionsDetailed(animalMapped);
  const animalLogs = animalReduced.active;

  // 8. HatchingTracker
  const hatchParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.HatchingTracker, tabValues.get('HatchingTracker') || []);
  const hatchSkippedSamples: string[] = [];
  let hatchFormulaErrors = 0;
  const hatchMapped: HatchingRecord[] = [];
  hatchParsed.parsedRows.forEach((row) => {
    hatchFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    if (!r.id && !r.eggId && !r.startDate) {
      if (hatchSkippedSamples.length < 5) hatchSkippedSamples.push(`Row ${row.rowNumber}: missing eggId/startDate`);
      return;
    }
    const legacyHatchStatus = /^(incubating|hatched|failed)$/i.test(r.status || '') ? r.status : '';
    const recordStatus = /^(active|edited|deleted)$/i.test(r.status || '')
      ? String(r.status).toLowerCase()
      : 'active';
    hatchMapped.push({
      id: r.id || `legacy-hatch-${row.rowNumber}`,
      eggId: r.eggId,
      startDate: normalizeDateISO(r.startDate),
      expectedHatchDate: normalizeDateISO(r.expectedHatchDate),
      currentStage: r.currentStage,
      lastUpdated: normalizeDateISO(r.lastUpdated),
      hatchingStatus: (r.hatchingStatus || legacyHatchStatus || 'Incubating') as HatchingRecord['hatchingStatus'],
      notes: r.notes,
      status: recordStatus as HatchingRecord['status'],
      version: toNum(r.version, 1),
      supersedesId: r.supersedesId || '',
      updatedAt: r.updatedAt || '',
      expectedVersion: toNum(r.expectedVersion, 0),
      _extra: row.extra,
    });
  });
  const hatchReduced = reduceLatestVersionsDetailed(hatchMapped);
  const hatchingTracker = hatchReduced.active;

  // 9. Portfolio (with formula preservation + fallback calculation when GOOGLEFINANCE is blank/#N/A)
  const portParsed = parseSheetRowsDetailed(
    SHEET_SCHEMAS.Portfolio,
    tabValues.get('Portfolio') || [],
    formulaValues.get('Portfolio') || []
  );
  const portSkippedSamples: string[] = [];
  let portFormulaErrors = 0;
  const rawPortfolio: PortfolioItem[] = [];
  portParsed.parsedRows.forEach((row) => {
    portFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    if (!r.id && !r.symbol && !r.name) {
      if (portSkippedSamples.length < 5) portSkippedSamples.push(`Row ${row.rowNumber}: missing symbol/name`);
      return;
    }
    const quantity = toNum(r.quantity);
    const avgCost = toNum(r.avgCost);
    const rawLive = toNum(r.livePrice);
    const livePrice = rawLive > 0 ? rawLive : avgCost;
    const rawMv = toNum(r.marketValue);
    const marketValue = rawLive > 0 ? quantity * rawLive : rawMv > 0 ? rawMv : quantity * livePrice;
    const invested = quantity * avgCost;
    const computedPnl = marketValue - invested;
    const rawPnl =
      rawLive > 0
        ? computedPnl
        : r.pnl !== '' && !isSheetFormulaError(r.pnl)
          ? toNum(r.pnl)
          : computedPnl;
    const pnl = Math.abs(rawPnl) < 0.005 ? 0 : rawPnl;
    const rawPnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
    rawPortfolio.push({
      id: r.id || `legacy-port-${row.rowNumber}`,
      symbol: String(r.symbol || '').trim().toUpperCase(),
      name: r.name || r.symbol,
      assetType: r.assetType || 'Stock',
      quantity,
      avgCost,
      exchange: normalizeExchange(r.exchange),
      livePrice,
      marketValue,
      pnl,
      pnlPct: rawPnlPct,
      targetWeight: toNum(r.targetWeight),
      notes: r.notes || '',
      updatedAt: r.updatedAt || '',
      _formulas: row.formulas,
      _extra: row.extra,
    });
  });
  const portfolio = dedupePortfolioHoldings(rawPortfolio);

  // 10. MFPortfolio
  const mfParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.MFPortfolio, tabValues.get('MFPortfolio') || []);
  const mfSkippedSamples: string[] = [];
  let mfFormulaErrors = 0;
  const mfPortfolio: MFItem[] = [];
  mfParsed.parsedRows.forEach((row) => {
    mfFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    if (!r.id && !r.name && !r.schemeCode) {
      if (mfSkippedSamples.length < 5) mfSkippedSamples.push(`Row ${row.rowNumber}: missing fund name`);
      return;
    }
    const units = toNum(r.units);
    const avgCost = toNum(r.avgCost);
    const livePrice = toNum(r.livePrice) || avgCost;
    const invested = toNum(r.invested) || units * avgCost;
    const marketValue = toNum(r.marketValue) || units * livePrice;
    const pnl = r.pnl !== '' && !isSheetFormulaError(r.pnl) ? toNum(r.pnl) : marketValue - invested;
    const pnlPct =
      r.pnlPct !== '' && !isSheetFormulaError(r.pnlPct)
        ? toNum(r.pnlPct)
        : invested > 0
          ? (pnl / invested) * 100
          : 0;
    mfPortfolio.push({
      id: r.id || `legacy-mf-${row.rowNumber}`,
      name: r.name,
      category: r.category || 'Mutual Fund',
      units,
      avgCost,
      livePrice,
      invested,
      marketValue,
      pnl,
      pnlPct,
      notes: r.notes || '',
      updatedAt: r.updatedAt || '',
      investmentType: (r.investmentType === 'SIP' ? 'SIP' : r.investmentType === 'SWP' ? 'SWP' : 'Lumpsum') as MFItem['investmentType'],
      startMonth: r.startMonth || '',
      startDate: normalizeDateISO(r.startDate),
      remindDaysBefore: toNum(r.remindDaysBefore, 3),
      contributions: r.contributions || '',
      monthlyAmount: toNum(r.monthlyAmount),
      schemeCode: r.schemeCode || '',
      valuationMode: (r.valuationMode === 'manual' ? 'manual' : r.valuationMode === 'actual' ? 'actual' : 'live') as MFItem['valuationMode'],
      valuationDate: normalizeDateISO(r.valuationDate),
      folioNumber: r.folioNumber || '',
      dueDay: r.dueDay !== '' && toNum(r.dueDay, 0) > 0 ? Math.min(31, Math.max(1, toNum(r.dueDay, 5))) : undefined,
      tenureMonths: r.tenureMonths !== '' && toNum(r.tenureMonths, 0) > 0 ? toNum(r.tenureMonths, 0) : undefined,
      paidBy: r.paidBy || '',
      paymentMethod: r.paymentMethod || '',
      visibility: normalizeVisibility(r.visibility),
      mfStatus: (String(r.mfStatus || '').trim().toLowerCase() === 'paused'
        ? 'Paused'
        : String(r.mfStatus || '').trim().toLowerCase() === 'closed'
          ? 'Closed'
          : 'Active') as MFItem['mfStatus'],
      includeInBudget: toOptBool(r.includeInBudget),
      _extra: row.extra,
    });
  });

  // 11. ETFPortfolio
  const etfParsed = parseSheetRowsDetailed(
    SHEET_SCHEMAS.ETFPortfolio,
    tabValues.get('ETFPortfolio') || [],
    formulaValues.get('ETFPortfolio') || []
  );
  const etfSkippedSamples: string[] = [];
  let etfFormulaErrors = 0;
  const etfPortfolio: ETFItem[] = [];
  etfParsed.parsedRows.forEach((row) => {
    etfFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    if (!r.id && !r.symbol && !r.name) {
      if (etfSkippedSamples.length < 5) etfSkippedSamples.push(`Row ${row.rowNumber}: missing ETF symbol/name`);
      return;
    }
    const quantity = toNum(r.quantity);
    const avgCost = toNum(r.avgCost);
    const livePrice = toNum(r.livePrice) || avgCost;
    const marketValue = toNum(r.marketValue) || quantity * livePrice;
    const invested = quantity * avgCost;
    const pnl = r.pnl !== '' && !isSheetFormulaError(r.pnl) ? toNum(r.pnl) : marketValue - invested;
    const pnlPct =
      r.pnlPct !== '' && !isSheetFormulaError(r.pnlPct)
        ? toNum(r.pnlPct)
        : invested > 0
          ? (pnl / invested) * 100
          : 0;
    etfPortfolio.push({
      id: r.id || `legacy-etf-${row.rowNumber}`,
      symbol: r.symbol,
      name: r.name || r.symbol,
      category: r.category || 'ETF',
      quantity,
      avgCost,
      exchange: r.exchange || 'NSE',
      livePrice,
      marketValue,
      pnl,
      pnlPct,
      notes: r.notes || '',
      updatedAt: r.updatedAt || '',
      investmentType: (r.investmentType === 'SIP' ? 'SIP' : r.investmentType === 'SWP' ? 'SWP' : 'Lumpsum') as ETFItem['investmentType'],
      startMonth: r.startMonth || '',
      startDate: normalizeDateISO(r.startDate),
      remindDaysBefore: toNum(r.remindDaysBefore, 3),
      monthlyAmount: toNum(r.monthlyAmount),
      contributions: r.contributions || '',
      includeInBudget: toOptBool(r.includeInBudget),
      paidBy: r.paidBy ? String(r.paidBy).trim() : undefined,
      _formulas: row.formulas,
      _extra: row.extra,
    });
  });

  // 11b. ChitFunds
  const chitParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.ChitFunds, tabValues.get('ChitFunds') || []);
  const chitSkippedSamples: string[] = [];
  let chitFormulaErrors = 0;
  const chitFunds: ChitFundItem[] = [];
  chitParsed.parsedRows.forEach((row) => {
    chitFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    if (!r.id && !r.name) {
      if (chitSkippedSamples.length < 5) chitSkippedSamples.push(`Row ${row.rowNumber}: missing chit name`);
      return;
    }
    const statusLow = String(r.chitStatus || '').trim().toLowerCase();
    const chitStatus: ChitFundItem['chitStatus'] =
      statusLow === 'prized'
        ? 'Prized'
        : statusLow === 'paused'
          ? 'Paused'
          : statusLow === 'closed'
            ? 'Closed'
            : 'Active';
    chitFunds.push({
      id: r.id || `legacy-chit-${row.rowNumber}`,
      name: r.name,
      organizer: r.organizer || '',
      chitValue: toNum(r.chitValue),
      monthlyAmount: toNum(r.monthlyAmount),
      tenureMonths: Math.max(0, toNum(r.tenureMonths, 0)),
      dueDay: Math.min(31, Math.max(1, toNum(r.dueDay, 5))),
      startMonth: r.startMonth || '',
      startDate: normalizeDateISO(r.startDate),
      remindDaysBefore: toNum(r.remindDaysBefore, 3),
      paidBy: r.paidBy || '',
      paymentMethod: r.paymentMethod || '',
      visibility: normalizeVisibility(r.visibility),
      chitStatus,
      prizedMonth: r.prizedMonth || '',
      prizedAmount: r.prizedAmount !== '' && toNum(r.prizedAmount, 0) > 0 ? toNum(r.prizedAmount, 0) : undefined,
      prizedDate: normalizeDateISO(r.prizedDate) || undefined,
      includeInBudget: toOptBool(r.includeInBudget),
      notes: r.notes || '',
      updatedAt: r.updatedAt || '',
      _extra: row.extra,
    });
  });

  // 11c. Bonds
  const bondParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.Bonds, tabValues.get('Bonds') || []);
  const bondSkippedSamples: string[] = [];
  let bondFormulaErrors = 0;
  const bonds: BondItem[] = [];
  bondParsed.parsedRows.forEach((row) => {
    bondFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    if (!r.id && !r.name) {
      if (bondSkippedSamples.length < 5) bondSkippedSamples.push(`Row ${row.rowNumber}: missing bond name`);
      return;
    }
    const freqRaw = String(r.payoutFrequency || '').trim().toLowerCase();
    const payoutFrequency: BondItem['payoutFrequency'] =
      freqRaw === 'monthly'
        ? 'Monthly'
        : freqRaw === 'quarterly'
          ? 'Quarterly'
          : freqRaw === 'half-yearly' || freqRaw === 'half yearly' || freqRaw === 'semi-annual'
            ? 'Half-Yearly'
            : freqRaw === 'at maturity' || freqRaw === 'maturity'
              ? 'At Maturity'
              : 'Yearly';
    const typeRaw = String(r.bondType || '').trim();
    const validTypes: BondItem['bondType'][] = [
      'Government / G-Sec',
      'Corporate Bond',
      'Tax-Free Bond',
      'Sovereign Gold Bond',
      'NCD / Debenture',
      'RBI Savings Bond',
      'Other',
    ];
    const bondType: BondItem['bondType'] =
      validTypes.find((vt) => vt.toLowerCase() === typeRaw.toLowerCase()) ||
      (typeRaw.toLowerCase().includes('sgb')
        ? 'Sovereign Gold Bond'
        : typeRaw.toLowerCase().includes('ncd')
          ? 'NCD / Debenture'
          : typeRaw.toLowerCase().includes('rbi')
            ? 'RBI Savings Bond'
            : typeRaw.toLowerCase().includes('g-sec') || typeRaw.toLowerCase().includes('gov')
              ? 'Government / G-Sec'
              : typeRaw.toLowerCase().includes('tax')
                ? 'Tax-Free Bond'
                : 'Corporate Bond');
    const stLow = String(r.bondStatus || '').trim().toLowerCase();
    const bondStatus: BondItem['bondStatus'] =
      stLow === 'matured' ? 'Matured' : stLow === 'sold' ? 'Sold' : 'Active';

    bonds.push({
      id: r.id || `legacy-bond-${row.rowNumber}`,
      name: r.name,
      issuer: r.issuer || '',
      isin: r.isin || '',
      bondType,
      units: Math.max(0, toNum(r.units, 1)),
      faceValuePerUnit: Math.max(0, toNum(r.faceValuePerUnit, 1000)),
      purchasePricePerUnit: Math.max(0, toNum(r.purchasePricePerUnit, toNum(r.faceValuePerUnit, 1000))),
      couponRate: Math.max(0, toNum(r.couponRate, 0)),
      payoutFrequency,
      tdsRatePct: r.tdsRatePct !== '' ? Math.max(0, toNum(r.tdsRatePct, 0)) : undefined,
      purchaseDate: normalizeDateISO(r.purchaseDate),
      maturityDate: normalizeDateISO(r.maturityDate),
      dueDay: Math.min(31, Math.max(1, toNum(r.dueDay, 1))),
      remindDaysBefore: toNum(r.remindDaysBefore, 5),
      paidBy: r.paidBy || '',
      paymentMethod: r.paymentMethod || '',
      visibility: normalizeVisibility(r.visibility),
      bondStatus,
      soldAmount: r.soldAmount !== '' && toNum(r.soldAmount, 0) > 0 ? toNum(r.soldAmount, 0) : undefined,
      soldDate: normalizeDateISO(r.soldDate) || undefined,
      notes: r.notes || '',
      updatedAt: r.updatedAt || '',
      _extra: row.extra,
    });
  });

  // 12. MarketData (15th tab from legacy workbook)
  const mktParsed = parseSheetRowsDetailed(
    SHEET_SCHEMAS.MarketData,
    tabValues.get('MarketData') || [],
    formulaValues.get('MarketData') || []
  );
  const mktSkippedSamples: string[] = [];
  let mktFormulaErrors = 0;
  const marketData: MarketDataRow[] = [];
  mktParsed.parsedRows.forEach((row) => {
    mktFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    if (!r.symbol && !r.name) {
      if (mktSkippedSamples.length < 5) mktSkippedSamples.push(`Row ${row.rowNumber}: missing symbol`);
      return;
    }
    marketData.push({
      symbol: r.symbol || r.name,
      name: r.name || r.symbol,
      assetType: r.assetType || 'Index',
      exchange: r.exchange || '',
      livePrice: toNum(r.livePrice),
      previousClose: toNum(r.previousClose),
      change: toNum(r.change),
      changePct: toNum(r.changePct),
      updatedAt: r.updatedAt || '',
      _formulas: row.formulas,
      _extra: row.extra,
    });
  });

  // 13. StockData (full 30 columns)
  const stockParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.StockData, tabValues.get('StockData') || []);
  const stockSkippedSamples: string[] = [];
  let stockFormulaErrors = 0;
  const stockData: StockDataRow[] = [];
  stockParsed.parsedRows.forEach((row) => {
    stockFormulaErrors += row.formulaErrorCount;
    const r = row.data;
    if (!r.symbol) {
      if (stockSkippedSamples.length < 5) stockSkippedSamples.push(`Row ${row.rowNumber}: missing symbol`);
      return;
    }
    stockData.push({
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
      volumeProfile: r.volumeProfile !== '' ? toNum(r.volumeProfile, 0) : undefined,
      bullishOb: r.bullishOb !== '' ? toBool(r.bullishOb) : undefined,
      bosConfirmed: r.bosConfirmed !== '' ? toBool(r.bosConfirmed) : undefined,
      correlation: r.correlation !== '' ? toNum(r.correlation, 0) : undefined,
      winRate: r.winRate !== '' ? toNum(r.winRate, 0) : undefined,
      risk: r.risk !== '' ? toNum(r.risk, 0) : undefined,
      updatedAt: r.updatedAt || '',
      _extra: row.extra,
    });
  });

  // 14. DeletedRecords
  const delParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.DeletedRecords, tabValues.get('DeletedRecords') || []);
  const delSkippedSamples: string[] = [];
  const deletedRecords: DeletedRecord[] = [];
  delParsed.parsedRows.forEach((row) => {
    const r = row.data;
    if (!r.id && !r.recordSnapshot) {
      if (delSkippedSamples.length < 5) delSkippedSamples.push(`Row ${row.rowNumber}: missing recordSnapshot`);
      return;
    }
    deletedRecords.push({
      id: r.id || `legacy-del-${row.rowNumber}`,
      entityType: r.entityType || 'Record',
      deletedAt: normalizeDateISO(r.deletedAt) || r.deletedAt,
      deletedBy: r.deletedBy || '',
      recordSnapshot: r.recordSnapshot || '{}',
    });
  });

  // 15. PendingApproval
  const paParsed = parseSheetRowsDetailed(SHEET_SCHEMAS.PendingApproval, tabValues.get('PendingApproval') || []);
  const paSkippedSamples: string[] = [];
  const pendingApprovals: PendingApproval[] = [];
  paParsed.parsedRows.forEach((row) => {
    const r = row.data;
    if (!r.id && !r.payload) {
      if (paSkippedSamples.length < 5) paSkippedSamples.push(`Row ${row.rowNumber}: missing payload`);
      return;
    }
    const rawSt = String(r.status || 'pending').trim().toLowerCase();
    const status: PendingApproval['status'] =
      rawSt === 'approved' ? 'approved' : rawSt === 'rejected' ? 'rejected' : 'pending';
    pendingApprovals.push({
      id: r.id || `legacy-pa-${row.rowNumber}`,
      submitted_by: r.submitted_by || '',
      submitted_at: r.submitted_at || '',
      target_id: r.target_id || '',
      payload: r.payload || '{}',
      status,
      reviewed_by: r.reviewed_by || '',
      reviewed_at: r.reviewed_at || '',
    });
  });

  const remoteState: LedgerState = {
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
    chitFunds,
    bonds,
    marketData,
    stockData,
    deletedRecords,
    pendingApprovals,
  };

  // Helper to compare sheet items vs in-app items cleanly
  const diffIdTab = <T extends { id: string }>(
    tabName: SheetTabName,
    sheetItems: T[],
    appItems: T[],
    sheetRowsCount: number,
    skippedSamples: string[],
    archivedOrSuperseded: number,
    formulaErrors: number,
    extraColumns: string[],
    signature: (x: T) => string
  ) => {
    const appMap = new Map(appItems.map((x) => [x.id, x]));
    const sheetMap = new Map(sheetItems.map((x) => [x.id, x]));
    let onlyInSheet = 0;
    let onlyInApp = 0;
    let modifiedDiffs = 0;
    for (const s of sheetItems) {
      const a = appMap.get(s.id);
      if (!a) onlyInSheet++;
      else if (signature(s) !== signature(a)) modifiedDiffs++;
    }
    for (const a of appItems) {
      if (!sheetMap.has(a.id)) onlyInApp++;
    }
    const notes: string[] = [];
    if (!presentTabs.has(tabName)) notes.push('Tab does not exist in sheet yet');
    if (archivedOrSuperseded > 0) notes.push(`${archivedOrSuperseded} historical/deleted version row(s) in sheet`);
    if (formulaErrors > 0) notes.push(`${formulaErrors} formula error cell(s) (#N/A or Loading)`);
    tabAudits.push({
      tab: tabName,
      sheetRows: sheetRowsCount,
      activeSheetRecords: sheetItems.length,
      appRecords: appItems.length,
      onlyInSheet,
      onlyInApp,
      modifiedDiffs,
      skippedRows: skippedSamples.length,
      skippedSamples,
      archivedOrSuperseded,
      formulaErrors,
      extraColumns,
      notes,
    });
  };

  const diffSymbolTab = <T extends { symbol: string }>(
    tabName: SheetTabName,
    sheetItems: T[],
    appItems: T[],
    sheetRowsCount: number,
    skippedSamples: string[],
    formulaErrors: number,
    extraColumns: string[],
    signature: (x: T) => string
  ) => {
    const appMap = new Map(appItems.map((x) => [x.symbol.trim().toUpperCase(), x]));
    const sheetMap = new Map(sheetItems.map((x) => [x.symbol.trim().toUpperCase(), x]));
    let onlyInSheet = 0;
    let onlyInApp = 0;
    let modifiedDiffs = 0;
    for (const s of sheetItems) {
      const k = s.symbol.trim().toUpperCase();
      const a = appMap.get(k);
      if (!a) onlyInSheet++;
      else if (signature(s) !== signature(a)) modifiedDiffs++;
    }
    for (const a of appItems) {
      const k = a.symbol.trim().toUpperCase();
      if (!sheetMap.has(k)) onlyInApp++;
    }
    const notes: string[] = [];
    if (!presentTabs.has(tabName)) notes.push('Tab does not exist in sheet yet');
    if (formulaErrors > 0) notes.push(`${formulaErrors} formula error cell(s)`);
    tabAudits.push({
      tab: tabName,
      sheetRows: sheetRowsCount,
      activeSheetRecords: sheetItems.length,
      appRecords: appItems.length,
      onlyInSheet,
      onlyInApp,
      modifiedDiffs,
      skippedRows: skippedSamples.length,
      skippedSamples,
      archivedOrSuperseded: 0,
      formulaErrors,
      extraColumns,
      notes,
    });
  };

  const refState = appState || remoteState;

  diffIdTab(
    'Transactions',
    transactions,
    refState.transactions,
    txParsed.parsedRows.length,
    txSkippedSamples,
    txReduced.archivedOrSuperseded,
    txFormulaErrors,
    txParsed.extraColumns,
    (t) => `${t.date}|${t.type}|${t.category}|${t.amount}|${t.approvalStatus}|${t.visibility}`
  );
  diffIdTab(
    'Loans',
    loans,
    refState.loans,
    loanParsed.parsedRows.length,
    loanSkippedSamples,
    loanReduced.archivedOrSuperseded,
    loanFormulaErrors,
    loanParsed.extraColumns,
    (l) => `${l.name}|${l.principal}|${l.rate}|${l.tenureMonths}|${l.loanStatus}|${l.loanOrder}`
  );
  diffIdTab(
    'Reminders',
    reminders,
    refState.reminders,
    remParsed.parsedRows.length,
    remSkippedSamples,
    remReduced.archivedOrSuperseded,
    remFormulaErrors,
    remParsed.extraColumns,
    (r) => `${r.title}|${r.dueDate}|${r.completed}|${r.priority}`
  );

  // Budgets audit
  const sheetHomeCount = Object.keys(budgets).length;
  const sheetFamCount = Object.keys(sheetFamilyBudgets).length;
  const sheetMemberCount = Object.values(sheetMemberBudgets).reduce((s, m) => s + Object.keys(m).length, 0);
  const appHomeMap = refState.budgets || {};
  const appFamMap = refState.settings.familyBudgets || {};
  const appMemberMap = refState.settings.memberBudgets || {};
  const appMemberCount = Object.values(appMemberMap).reduce((s, m) => s + Object.keys(m || {}).length, 0);
  let bOnlySheet = 0;
  let bOnlyApp = 0;
  let bModified = 0;
  for (const [k, v] of Object.entries(budgets)) {
    if (appHomeMap[k] === undefined) bOnlySheet++;
    else if (Number(appHomeMap[k]) !== Number(v)) bModified++;
  }
  for (const k of Object.keys(appHomeMap)) {
    if (budgets[k] === undefined) bOnlyApp++;
  }
  for (const [k, v] of Object.entries(sheetFamilyBudgets)) {
    if (appFamMap[k] === undefined) bOnlySheet++;
    else if (Number(appFamMap[k]) !== Number(v)) bModified++;
  }
  for (const k of Object.keys(appFamMap)) {
    if (sheetFamilyBudgets[k] === undefined) bOnlyApp++;
  }
  for (const [memberName, mMap] of Object.entries(sheetMemberBudgets)) {
    const appM = appMemberMap[memberName] || {};
    for (const [k, v] of Object.entries(mMap)) {
      if (appM[k] === undefined) bOnlySheet++;
      else if (Number(appM[k]) !== Number(v)) bModified++;
    }
  }
  for (const [memberName, mMap] of Object.entries(appMemberMap)) {
    const sheetM = sheetMemberBudgets[memberName] || {};
    for (const k of Object.keys(mMap || {})) {
      if (sheetM[k] === undefined) bOnlyApp++;
    }
  }
  tabAudits.push({
    tab: 'Budgets',
    sheetRows: budgetParsed.parsedRows.length,
    activeSheetRecords: sheetHomeCount + sheetFamCount + sheetMemberCount,
    appRecords: Object.keys(appHomeMap).length + Object.keys(appFamMap).length + appMemberCount,
    onlyInSheet: bOnlySheet,
    onlyInApp: bOnlyApp,
    modifiedDiffs: bModified,
    skippedRows: budgetSkippedSamples.length,
    skippedSamples: budgetSkippedSamples,
    archivedOrSuperseded: 0,
    formulaErrors: budgetFormulaErrors,
    extraColumns: budgetParsed.extraColumns,
    notes: presentTabs.has('Budgets') ? [] : ['Tab does not exist in sheet yet'],
  });

  // Settings audit
  const settingsKvCount = settingsRows.slice(1).filter((r) => String(r?.[0] || '').trim()).length;
  const settingsDiffs =
    appState &&
    (mergedSettings.fyStartYear !== appState.settings.fyStartYear ||
      mergedSettings.banks.join('|') !== appState.settings.banks.join('|') ||
      mergedSettings.cards.length !== appState.settings.cards.length ||
      mergedSettings.familyMembers.length !== appState.settings.familyMembers.length ||
      mergedSettings.insurancePolicies.length !== appState.settings.insurancePolicies.length ||
      (mergedSettings.vehicles || []).length !== (appState.settings.vehicles || []).length ||
      mergedSettings.transportBookings.length !== appState.settings.transportBookings.length ||
      (mergedSettings.dailyTasks || []).length !== (appState.settings.dailyTasks || []).length)
      ? 1
      : 0;
  tabAudits.push({
    tab: 'Settings',
    sheetRows: settingsKvCount,
    activeSheetRecords: settingsKvCount,
    appRecords: settingsKvCount,
    onlyInSheet: 0,
    onlyInApp: 0,
    modifiedDiffs: settingsDiffs,
    skippedRows: 0,
    skippedSamples: [],
    archivedOrSuperseded: 0,
    formulaErrors: 0,
    extraColumns: [],
    notes: presentTabs.has('Settings')
      ? Object.keys(mergedSettings.extraKeys || {}).length > 0
        ? [`Preserving ${Object.keys(mergedSettings.extraKeys || {}).length} custom Settings key(s)`]
        : []
      : ['Tab does not exist in sheet yet'],
  });

  diffIdTab(
    'MilkUsers',
    milkUsers,
    refState.milkUsers,
    milkParsed.parsedRows.length,
    milkSkippedSamples,
    milkReduced.archivedOrSuperseded,
    milkFormulaErrors,
    milkParsed.extraColumns,
    (m) => `${m.animalId}|${m.userName}|${m.milkUsageType}`
  );
  diffIdTab(
    'AnimalLogs',
    animalLogs,
    refState.animalLogs,
    animalParsed.parsedRows.length,
    animalSkippedSamples,
    animalReduced.archivedOrSuperseded,
    animalFormulaErrors,
    animalParsed.extraColumns,
    (a) => `${a.animalId}|${a.stage}|${a.logDate}|${a.notes}`
  );
  diffIdTab(
    'HatchingTracker',
    hatchingTracker,
    refState.hatchingTracker,
    hatchParsed.parsedRows.length,
    hatchSkippedSamples,
    hatchReduced.archivedOrSuperseded,
    hatchFormulaErrors,
    hatchParsed.extraColumns,
    (h) => `${h.eggId}|${h.currentStage}|${h.hatchingStatus}|${h.expectedHatchDate}`
  );
  diffIdTab(
    'Portfolio',
    portfolio,
    refState.portfolio,
    portParsed.parsedRows.length,
    portSkippedSamples,
    0,
    portFormulaErrors,
    portParsed.extraColumns,
    (p) => `${p.symbol}|${p.quantity}|${p.avgCost}|${p.exchange}`
  );
  diffIdTab(
    'MFPortfolio',
    mfPortfolio,
    refState.mfPortfolio,
    mfParsed.parsedRows.length,
    mfSkippedSamples,
    0,
    mfFormulaErrors,
    mfParsed.extraColumns,
    (m) => `${m.name}|${m.units}|${m.invested}|${m.schemeCode}`
  );
  diffIdTab(
    'ETFPortfolio',
    etfPortfolio,
    refState.etfPortfolio,
    etfParsed.parsedRows.length,
    etfSkippedSamples,
    0,
    etfFormulaErrors,
    etfParsed.extraColumns,
    (e) => `${e.symbol}|${e.quantity}|${e.avgCost}|${e.investmentType}`
  );
  diffIdTab(
    'ChitFunds',
    chitFunds,
    refState.chitFunds || [],
    chitParsed.parsedRows.length,
    chitSkippedSamples,
    0,
    chitFormulaErrors,
    chitParsed.extraColumns,
    (c) => `${c.name}|${c.chitValue}|${c.monthlyAmount}|${c.tenureMonths}|${c.chitStatus || 'Active'}`
  );
  diffIdTab(
    'Bonds',
    bonds,
    refState.bonds || [],
    bondParsed.parsedRows.length,
    bondSkippedSamples,
    0,
    bondFormulaErrors,
    bondParsed.extraColumns,
    (b) => `${b.name}|${b.units}|${b.faceValuePerUnit}|${b.couponRate}|${b.payoutFrequency}|${b.bondStatus || 'Active'}`
  );
  diffSymbolTab(
    'MarketData',
    marketData,
    refState.marketData || [],
    mktParsed.parsedRows.length,
    mktSkippedSamples,
    mktFormulaErrors,
    mktParsed.extraColumns,
    (m) => `${m.symbol}|${m.livePrice}|${m.previousClose}`
  );
  diffSymbolTab(
    'StockData',
    stockData,
    refState.stockData,
    stockParsed.parsedRows.length,
    stockSkippedSamples,
    stockFormulaErrors,
    stockParsed.extraColumns,
    (s) => `${s.symbol}|${s.price}|${s.rs}|${s.breakout}|${s.stage2}`
  );
  diffIdTab(
    'DeletedRecords',
    deletedRecords,
    refState.deletedRecords,
    delParsed.parsedRows.length,
    delSkippedSamples,
    0,
    0,
    delParsed.extraColumns,
    (d) => `${d.entityType}|${d.deletedAt}`
  );
  diffIdTab(
    'PendingApproval',
    pendingApprovals,
    refState.pendingApprovals,
    paParsed.parsedRows.length,
    paSkippedSamples,
    0,
    0,
    paParsed.extraColumns,
    (p) => `${p.target_id}|${p.status}|${p.payload}`
  );

  // Build extraTabs list referencing extraTabsData passed in
  return {
    state: remoteState,
    tabAudits,
    extraTabs: extraTabsData,
  };
}

function buildAuditReport(cleanId: string, bundle: ParsedSheetBundle): SyncAuditReport {
  const totalIssues =
    bundle.tabAudits.reduce(
      (sum, t) => sum + t.onlyInSheet + t.onlyInApp + t.modifiedDiffs + t.skippedRows + t.formulaErrors,
      0
    ) + bundle.extraTabs.filter((e) => e.nonEmptyRows > 0).length;

  return {
    checkedAt: new Date().toISOString(),
    spreadsheetId: cleanId,
    inSync: totalIssues === 0,
    totalIssues,
    tabs: bundle.tabAudits,
    extraTabs: bundle.extraTabs,
  };
}

async function fetchSheetValuesReadOnly(
  accessToken: string,
  spreadsheetId: string,
  createMissingSchema: boolean
): Promise<{
  cleanId: string;
  tabValues: Map<SheetTabName, string[][]>;
  formulaValues: Map<SheetTabName, string[][]>;
  presentTabs: Set<string>;
  extraTabsData: ExtraTabAudit[];
}> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  let allTabs: Array<{ title: string; grid: TabGridSize }> = [];

  if (createMissingSchema) {
    try {
      const schema = await ensureSpreadsheetSchema(accessToken, cleanId);
      allTabs = schema.allSheetTabs;
    } catch (err) {
      // If spreadsheet is shared read-only (403 FORBIDDEN), fall back to read-only loading instead of failing connect
      if (err instanceof GoogleSheetsError && err.status === 403 && err.reason === 'FORBIDDEN') {
        const meta = await sheetsFetch<{
          sheets?: Array<{
            properties?: {
              sheetId?: number;
              title?: string;
              sheetType?: string;
              gridProperties?: { rowCount?: number; columnCount?: number };
            };
          }>;
        }>(accessToken, cleanId, '?fields=sheets.properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount))');
        for (const s of meta.sheets || []) {
          const title = String(s.properties?.title || '').trim();
          const sheetType = String(s.properties?.sheetType || 'GRID').toUpperCase();
          if (!title || (sheetType !== 'GRID' && sheetType !== '')) continue;
          allTabs.push({
            title,
            grid: {
              sheetId: s.properties?.sheetId,
              rowCount: Number(s.properties?.gridProperties?.rowCount) || 1000,
              columnCount: Number(s.properties?.gridProperties?.columnCount) || 26,
            },
          });
        }
      } else {
        throw err;
      }
    }
  } else {
    const meta = await sheetsFetch<{
      sheets?: Array<{
        properties?: {
          sheetId?: number;
          title?: string;
          sheetType?: string;
          gridProperties?: { rowCount?: number; columnCount?: number };
        };
      }>;
    }>(accessToken, cleanId, '?fields=sheets.properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount))');
    for (const s of meta.sheets || []) {
      const title = String(s.properties?.title || '').trim();
      const sheetType = String(s.properties?.sheetType || 'GRID').toUpperCase();
      if (!title || (sheetType !== 'GRID' && sheetType !== '')) continue;
      allTabs.push({
        title,
        grid: {
          sheetId: s.properties?.sheetId,
          rowCount: Number(s.properties?.gridProperties?.rowCount) || 1000,
          columnCount: Number(s.properties?.gridProperties?.columnCount) || 26,
        },
      });
    }
  }

  const schemaTabSet = new Set<string>(Object.keys(SHEET_SCHEMAS));
  const presentTabs = new Set<string>(allTabs.map((t) => t.title));
  const knownTabsToFetch = allTabs.filter((t) => schemaTabSet.has(t.title));
  const extraTabsToFetch = allTabs.filter((t) => !schemaTabSet.has(t.title));

  const tabValues = new Map<SheetTabName, string[][]>();
  const formulaValues = new Map<SheetTabName, string[][]>();
  const extraTabsData: ExtraTabAudit[] = [];

  if (knownTabsToFetch.length > 0) {
    const rangesParam = knownTabsToFetch
      .map((t) => {
        const maxCol = Math.min(200, Math.max(1, t.grid.columnCount || 26));
        return `ranges=${encodeURIComponent(`${quoteSheetTitle(t.title)}!A:${columnLetter(maxCol)}`)}`;
      })
      .join('&');

    const formulaTabsToFetch = knownTabsToFetch.filter((t) => FORMULA_BEARING_TABS.has(t.title as SheetTabName));
    const formulaRangesParam = formulaTabsToFetch
      .map((t) => {
        const maxCol = Math.min(200, Math.max(1, t.grid.columnCount || 26));
        return `ranges=${encodeURIComponent(`${quoteSheetTitle(t.title)}!A:${columnLetter(maxCol)}`)}`;
      })
      .join('&');

    const [displayBatch, formulaBatch] = await Promise.all([
      sheetsFetch<{ valueRanges?: Array<{ range?: string; values?: string[][] }> }>(
        accessToken,
        cleanId,
        `/values:batchGet?${rangesParam}`
      ),
      formulaTabsToFetch.length > 0
        ? sheetsFetch<{ valueRanges?: Array<{ range?: string; values?: string[][] }> }>(
            accessToken,
            cleanId,
            `/values:batchGet?valueRenderOption=FORMULA&${formulaRangesParam}`
          ).catch(() => ({ valueRanges: [] }))
        : Promise.resolve({ valueRanges: [] }),
    ]);

    knownTabsToFetch.forEach((entry, idx) => {
      const vals = displayBatch.valueRanges?.[idx]?.values || [];
      tabValues.set(entry.title as SheetTabName, vals);
    });

    formulaTabsToFetch.forEach((entry, idx) => {
      const fVals = formulaBatch.valueRanges?.[idx]?.values || [];
      formulaValues.set(entry.title as SheetTabName, fVals);
    });
  }

  // Fetch extra custom tabs separately so any malformed/non-standard tab never breaks Ledger connect
  if (extraTabsToFetch.length > 0) {
    try {
      const extraRangesParam = extraTabsToFetch
        .slice(0, 20)
        .map((t) => {
          const maxCol = Math.min(100, Math.max(1, t.grid.columnCount || 26));
          return `ranges=${encodeURIComponent(`${quoteSheetTitle(t.title)}!A:${columnLetter(maxCol)}`)}`;
        })
        .join('&');
      const extraBatch = await sheetsFetch<{ valueRanges?: Array<{ values?: string[][] }> }>(
        accessToken,
        cleanId,
        `/values:batchGet?${extraRangesParam}`
      );
      extraTabsToFetch.slice(0, 20).forEach((entry, idx) => {
        const vals = extraBatch.valueRanges?.[idx]?.values || [];
        const nonEmptyRows = vals.slice(1).filter((r) => r.some((c) => String(c ?? '').trim() !== '')).length;
        const headers = (vals[0] || []).map((h) => String(h || '').trim()).filter(Boolean);
        extraTabsData.push({
          title: entry.title,
          nonEmptyRows,
          headers,
        });
      });
    } catch {
      // Non-fatal: still record tab titles from metadata if batchGet on extra tabs fails
      extraTabsToFetch.forEach((entry) => {
        extraTabsData.push({ title: entry.title, nonEmptyRows: 0, headers: [] });
      });
    }
  }

  return { cleanId, tabValues, formulaValues, presentTabs, extraTabsData };
}

export async function loadLedgerFromGoogleSheetWithAudit(
  accessToken: string,
  spreadsheetId: string,
  currentSettings: LedgerSettings
): Promise<{ state: LedgerState; audit: SyncAuditReport }> {
  const { cleanId, tabValues, formulaValues, presentTabs, extraTabsData } =
    await fetchSheetValuesReadOnly(accessToken, spreadsheetId, true);
  const bundle = parseFetchedValuesToLedger(
    tabValues,
    formulaValues,
    presentTabs,
    extraTabsData,
    currentSettings,
    cleanId
  );
  return {
    state: bundle.state,
    audit: buildAuditReport(cleanId, bundle),
  };
}

export async function loadLedgerFromGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  currentSettings: LedgerSettings
): Promise<LedgerState> {
  const { state } = await loadLedgerFromGoogleSheetWithAudit(accessToken, spreadsheetId, currentSettings);
  return state;
}

export async function auditGoogleSheetSync(
  accessToken: string,
  spreadsheetId: string,
  appState: LedgerState
): Promise<{ audit: SyncAuditReport; remoteState: LedgerState }> {
  const { cleanId, tabValues, formulaValues, presentTabs, extraTabsData } =
    await fetchSheetValuesReadOnly(accessToken, spreadsheetId, false);
  const bundle = parseFetchedValuesToLedger(
    tabValues,
    formulaValues,
    presentTabs,
    extraTabsData,
    appState.settings,
    cleanId,
    appState
  );
  return {
    audit: buildAuditReport(cleanId, bundle),
    remoteState: bundle.state,
  };
}

export async function reconcileGoogleSheetSync(
  accessToken: string,
  spreadsheetId: string,
  appState: LedgerState
): Promise<{
  state: LedgerState;
  audit: SyncAuditReport;
  pulledMissing: number;
  pushedMissing: number;
}> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const before = await auditGoogleSheetSync(accessToken, cleanId, appState);
  const pulledMissing = before.audit.tabs.reduce((s, t) => s + t.onlyInSheet, 0);
  const pushedMissing = before.audit.tabs.reduce((s, t) => s + t.onlyInApp + t.modifiedDiffs, 0);

  const hasAppOnlyOrDiffs = pushedMissing > 0;
  const merged = mergeLedgerStates(before.remoteState, appState, hasAppOnlyOrDiffs);
  merged.settings = {
    ...merged.settings,
    spreadsheetId: cleanId,
  };

  if (hasAppOnlyOrDiffs) {
    await syncLedgerToGoogleSheet(accessToken, cleanId, merged);
  }

  const after = await auditGoogleSheetSync(accessToken, cleanId, merged);
  return {
    state: merged,
    audit: after.audit,
    pulledMissing,
    pushedMissing,
  };
}

function serializeSettingsRows(settings: LedgerSettings): string[][] {
  const rows: Array<[string, string]> = [];
  const cleanSettings: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(settings)) {
    if (k === 'extraKeys') continue;
    cleanSettings[k] = v;
    rows.push([k, typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')]);
  }
  if (settings.extraKeys) {
    for (const [k, v] of Object.entries(settings.extraKeys)) {
      if (k && !(k in cleanSettings) && k !== 'dataInitialized' && k !== 'settings_json') {
        rows.push([k, String(v ?? '')]);
      }
    }
  }
  rows.push(['dataInitialized', 'true']);
  rows.push(['settings_json', JSON.stringify(cleanSettings)]);
  return rows;
}

type CellValue = string | number | boolean;

function serializeTabRows(
  tab: SheetTabName,
  headers: readonly string[],
  state: LedgerState
): CellValue[][] {
  const toRow = (obj: Record<string, unknown>, preserveFormulas = false): CellValue[] => {
    const extra = obj._extra as Record<string, string> | undefined;
    const formulas = preserveFormulas ? (obj._formulas as Record<string, string> | undefined) : undefined;
    const lowerMap = new Map<string, string>();
    Object.keys(obj).forEach((k) => {
      if (k !== '_extra' && k !== '_formulas') lowerMap.set(k.toLowerCase(), k);
    });
    const extraLowerMap = new Map<string, string>();
    if (extra) {
      Object.keys(extra).forEach((k) => extraLowerMap.set(k.toLowerCase(), k));
    }

    return headers.map((h) => {
      const formulaKey = formulas && (formulas[h] ? h : Object.keys(formulas).find((fk) => fk.toLowerCase() === h.toLowerCase()));
      if (formulaKey && formulas?.[formulaKey]) {
        return formulas[formulaKey];
      }
      const key = h in obj ? h : lowerMap.get(h.toLowerCase());
      let val = key ? obj[key] : undefined;
      if (val === undefined && extra) {
        const ek = h in extra ? h : extraLowerMap.get(h.toLowerCase());
        if (ek) val = extra[ek];
      }
      if (val === undefined || val === null) return '';
      if (typeof val === 'number') return Number.isFinite(val) ? val : '';
      if (typeof val === 'boolean') return val;
      return String(val);
    });
  };

  let rows: CellValue[][] = [];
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
        toRow({ category, amount: amt, scope: 'Home' })
      );
      const familyRows = Object.entries(state.settings.familyBudgets || {}).map(([category, amt]) =>
        toRow({ category, amount: amt, scope: 'Family' })
      );
      const memberRows = Object.entries(state.settings.memberBudgets || {}).flatMap(([memberName, bMap]) =>
        Object.entries(bMap || {}).map(([category, amt]) =>
          toRow({ category, amount: amt, scope: `Member:${memberName}` })
        )
      );
      rows = [...homeRows, ...familyRows, ...memberRows];
      break;
    }
    case 'Portfolio':
      rows = state.portfolio.map((p) => toRow(p as unknown as Record<string, unknown>, true));
      break;
    case 'MFPortfolio':
      rows = state.mfPortfolio.map((m) => toRow(m as unknown as Record<string, unknown>));
      break;
    case 'ETFPortfolio':
      rows = state.etfPortfolio.map((e) => toRow(e as unknown as Record<string, unknown>, true));
      break;
    case 'ChitFunds':
      rows = (state.chitFunds || []).map((c) => toRow(c as unknown as Record<string, unknown>));
      break;
    case 'Bonds':
      rows = (state.bonds || []).map((b) => toRow(b as unknown as Record<string, unknown>));
      break;
    case 'MarketData':
      rows = (state.marketData || []).map((m) => toRow(m as unknown as Record<string, unknown>, true));
      break;
    case 'StockData':
      rows = state.stockData.map((s) => toRow(s as unknown as Record<string, unknown>));
      break;
  }
  return [[...headers], ...rows];
}

export interface SyncSheetOptions {
  changedTabs?: SheetTabName[];
  expectedRevision?: number;
  onConflictState?: (remoteState: LedgerState) => LedgerState;
}

export interface SyncSheetResult {
  syncedState: LedgerState;
  mergedConflict: boolean;
  revision: number;
}

export async function syncLedgerToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  state: LedgerState,
  options?: SyncSheetOptions
): Promise<SyncSheetResult> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const { headersByTab, gridByTab } = await ensureSpreadsheetSchema(accessToken, cleanId);
  const allTabs = Object.keys(SHEET_SCHEMAS) as SheetTabName[];

  let effectiveState = state;
  let mergedConflict = false;
  let remoteRevision = Math.max(0, Math.floor(Number(state.settings.workspaceRevision) || 0));

  if (options?.expectedRevision !== undefined) {
    try {
      const revCheck = await sheetsFetch<{ values?: string[][] }>(
        accessToken,
        cleanId,
        `/values/${encodeURIComponent(`${quoteSheetTitle('Settings')}!A:B`)}`
      );
      const revRow = (revCheck.values || []).find((r) => String(r?.[0] || '').trim() === 'workspaceRevision');
      const parsedRev = revRow ? Math.max(0, Math.floor(toNum(revRow[1], 0))) : 0;
      if (parsedRev > remoteRevision) remoteRevision = parsedRev;

      if (parsedRev > options.expectedRevision) {
        const remote = await loadLedgerFromGoogleSheetWithAudit(accessToken, cleanId, state.settings);
        effectiveState = options.onConflictState
          ? options.onConflictState(remote.state)
          : mergeLedgerStates(remote.state, state, true);
        mergedConflict = true;
      }
    } catch {
      // Proceed with direct sync if lightweight revision probe fails
    }
  }

  const nextRevision = Math.max(remoteRevision, Number(options?.expectedRevision) || 0, Number(effectiveState.settings.workspaceRevision) || 0) + 1;
  effectiveState = {
    ...effectiveState,
    settings: {
      ...effectiveState.settings,
      spreadsheetId: cleanId,
      workspaceRevision: nextRevision,
    },
  };

  const tabs: SheetTabName[] =
    !mergedConflict && options?.changedTabs && options.changedTabs.length > 0
      ? allTabs.filter((t) => t === 'Settings' || options.changedTabs!.includes(t))
      : allTabs;

  // Measure existing row counts BEFORE writing so we only trim leftover trailing rows AFTER batchUpdate succeeds
  const countRanges = tabs.map((t) => `ranges=${encodeURIComponent(`${quoteSheetTitle(t)}!A:A`)}`).join('&');
  const existingCountsBatch = await sheetsFetch<{ valueRanges?: Array<{ values?: string[][] }> }>(
    accessToken,
    cleanId,
    `/values:batchGet?${countRanges}`
  );
  const previousRowCountByTab = new Map<SheetTabName, number>();
  tabs.forEach((tab, idx) => {
    previousRowCountByTab.set(tab, existingCountsBatch.valueRanges?.[idx]?.values?.length || 0);
  });

  const serializedByTab = tabs.map((tab) => ({
    tab,
    values: serializeTabRows(tab, headersByTab[tab] || SHEET_SCHEMAS[tab], effectiveState),
  }));

  // Resize rowCount automatically if any tab has grown beyond current grid rowCount
  const rowResizeRequests: Array<Record<string, unknown>> = [];
  for (const { tab, values } of serializedByTab) {
    const grid = gridByTab[tab];
    if (grid?.sheetId !== undefined && values.length > grid.rowCount) {
      const nextRows = Math.max(values.length + 100, grid.rowCount);
      rowResizeRequests.push({
        updateSheetProperties: {
          properties: {
            sheetId: grid.sheetId,
            gridProperties: { rowCount: nextRows },
          },
          fields: 'gridProperties.rowCount',
        },
      });
      grid.rowCount = nextRows;
    }
  }
  if (rowResizeRequests.length > 0) {
    await sheetsFetch(accessToken, cleanId, ':batchUpdate', {
      method: 'POST',
      body: JSON.stringify({ requests: rowResizeRequests }),
    });
  }

  // Split RAW data tabs vs USER_ENTERED formula-bearing tabs so GOOGLEFINANCE formulas stay intact
  const rawTabs = serializedByTab.filter((t) => !FORMULA_BEARING_TABS.has(t.tab));
  const formulaTabs = serializedByTab.filter((t) => FORMULA_BEARING_TABS.has(t.tab));

  if (rawTabs.length > 0) {
    await sheetsFetch(accessToken, cleanId, '/values:batchUpdate', {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: rawTabs.map(({ tab, values }) => ({
          range: `${quoteSheetTitle(tab)}!A1`,
          values,
        })),
      }),
    });
  }

  if (formulaTabs.length > 0) {
    await sheetsFetch(accessToken, cleanId, '/values:batchUpdate', {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: formulaTabs.map(({ tab, values }) => ({
          range: `${quoteSheetTitle(tab)}!A1`,
          values,
        })),
      }),
    });
  }

  // Trim excess trailing rows left behind by deletions/shrinks, bounded strictly inside each tab's grid
  const trailingClearRanges: string[] = [];
  for (const { tab, values } of serializedByTab) {
    const prevCount = previousRowCountByTab.get(tab) || 0;
    const nextCount = values.length;
    const maxGridRows = gridByTab[tab]?.rowCount || prevCount;
    const maxGridCols = gridByTab[tab]?.columnCount || headersByTab[tab]?.length || 26;
    if (prevCount > nextCount && nextCount < maxGridRows) {
      const endRow = Math.min(prevCount, maxGridRows);
      const endCol = columnLetter(Math.max(1, maxGridCols));
      trailingClearRanges.push(`${quoteSheetTitle(tab)}!A${nextCount + 1}:${endCol}${endRow}`);
    }
  }
  if (trailingClearRanges.length > 0) {
    await sheetsFetch(accessToken, cleanId, '/values:batchClear', {
      method: 'POST',
      body: JSON.stringify({ ranges: trailingClearRanges }),
    });
  }

  return { syncedState: effectiveState, mergedConflict, revision: nextRevision };
}

export async function uploadBackupToGoogleDrive(
  accessToken: string,
  state: LedgerState
): Promise<{ id: string; name: string }> {
  const fileName = `ledger-backup-${todayISO()}.json`;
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
    throw await parseGoogleApiError(response, 'Google Drive backup failed');
  }
  return (await response.json()) as { id: string; name: string };
}
