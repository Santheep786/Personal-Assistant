import type { LedgerSettings, Transaction, TransactionType } from '../types/ledger';
import { buildPayerOptions, formatPaymentMetaNote, localDateISO, todayISO, uid } from './ledgerMath';

export interface DetectedExpenseCandidate {
  id: string;
  fingerprint: string;
  source: 'Gmail' | 'Message';
  sourceLabel: string;
  rawSnippet: string;
  date: string;
  type: TransactionType;
  amount: number;
  category: string;
  subcategory: string;
  paymentMethod: string;
  paidBy: string;
  alreadyQueued: boolean;
}

export function extractAutoDetectTag(tx: Pick<Transaction, 'notes' | 'pendingAction'>): {
  source: 'Gmail' | 'Message' | null;
  fingerprint: string;
} {
  const notes = String(tx.notes || '');
  const m = notes.match(/\[AutoDetect:\s*([^\]]+)\]/i);
  const fp = m?.[1]?.trim() || '';
  if (fp.startsWith('gmail:') || tx.pendingAction === 'auto_detected_gmail') {
    return { source: 'Gmail', fingerprint: fp };
  }
  if (fp.startsWith('msg:') || tx.pendingAction === 'auto_detected_message') {
    return { source: 'Message', fingerprint: fp };
  }
  return { source: null, fingerprint: fp };
}

export function stripAutoDetectTag(notes: string): string {
  return String(notes || '')
    .replace(/\[AutoDetect:\s*[^\]]+\]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function collectExistingAutoFingerprints(transactions: Transaction[]): Set<string> {
  const set = new Set<string>();
  for (const t of transactions) {
    const { fingerprint } = extractAutoDetectTag(t);
    if (fingerprint) set.add(fingerprint);
  }
  return set;
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function parseAlertDate(text: string, fallbackISO: string): string {
  const iso = text.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const dmy = text.match(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2}|\d{2})\b/);
  if (dmy) {
    const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    const mo = Number(dmy[2]);
    const dy = Number(dmy[1]);
    if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31) {
      return `${yr}-${String(mo).padStart(2, '0')}-${String(dy).padStart(2, '0')}`;
    }
  }
  const monMap: Record<string, string> = {
    jan: '01',
    feb: '02',
    mar: '03',
    apr: '04',
    may: '05',
    jun: '06',
    jul: '07',
    aug: '08',
    sep: '09',
    oct: '10',
    nov: '11',
    dec: '12',
  };
  const dMonY = text.match(/\b(\d{1,2})[\s-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,-]*(20\d{2}|\d{2})?\b/i);
  if (dMonY) {
    const mon = monMap[dMonY[2].toLowerCase()];
    const dy = dMonY[1].padStart(2, '0');
    const yr = dMonY[3]
      ? dMonY[3].length === 2
        ? `20${dMonY[3]}`
        : dMonY[3]
      : fallbackISO.slice(0, 4);
    if (mon) return `${yr}-${mon}-${dy}`;
  }
  return fallbackISO;
}

function extractAmountFromAlert(text: string): number {
  const cleanedText = text.replace(/\b(?:avl\.?\s*bal(?:ance)?|available\s*balance|bal(?:ance)?|limit)\s*(?:is|:)?\s*(?:rs\.?|inr|₹)?\s*[\d,]+(?:\.\d{1,2})?/gi, ' ');
  const patterns = [
    /(?:debited(?:\s+by|\s+for|\s+with)?|credited(?:\s+by|\s+with)?|spent|paid|amount(?:\s+of)?|txn(?:\s+of)?|rs\.?|inr|₹)\s*[:.]?\s*([\d,]+(?:\.\d{1,2})?)/i,
    /([\d,]+(?:\.\d{1,2})?)\s*(?:rs\.?|inr|₹)/i,
  ];
  for (const rx of patterns) {
    const m = cleanedText.match(rx);
    if (m?.[1]) {
      const val = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0 && val < 50_000_000) return val;
    }
  }
  return 0;
}

function inferTypeFromAlert(text: string): TransactionType {
  const lower = text.toLowerCase();
  if (/\b(?:emi|loan repayment|loan emi|auto-debit.*loan)\b/i.test(lower)) return 'Loan Payment';
  if (/\b(?:sip|mutual fund|zerodha|groww|coin|kuvera|etf|nps|ppf|bond purchase)\b/i.test(lower)) {
    return 'Investment';
  }
  if (
    /\b(?:credited|received|deposited|salary|refund|cashback|dividend|interest credited|cr\b)\b/i.test(lower) &&
    !/\b(?:debited|spent|paid|withdrawn|charged|purchase|dr\b)\b/i.test(lower)
  ) {
    return 'Income';
  }
  return 'Expense';
}

function inferCategoryFromAlert(text: string, type: TransactionType): string {
  const lower = text.toLowerCase();
  if (type === 'Loan Payment') return 'Loan EMI';
  if (type === 'Investment') {
    if (/\bsip\b/i.test(lower)) return 'Mutual Fund SIP';
    if (/\bmutual fund\b/i.test(lower)) return 'Mutual Fund';
    return 'Stocks';
  }
  if (type === 'Income') {
    if (/\bsalary\b/i.test(lower)) return 'Salary';
    if (/\binterest\b/i.test(lower)) return 'Interest Income';
    if (/\bdividend\b/i.test(lower)) return 'Dividend';
    if (/\brefund|cashback\b/i.test(lower)) return 'Other Income';
    return 'Other Income';
  }
  if (/\b(?:bigbasket|blinkit|zepto|instamart|dmart|supermarket|grocery|groceries|kirana|reliance smart)\b/i.test(lower)) {
    return 'Groceries';
  }
  if (/\b(?:swiggy|zomato|restaurant|cafe|food|hotel|dining|dominos|kfc|mcdonald)\b/i.test(lower)) {
    return 'Food & Dining';
  }
  if (/\b(?:petrol|diesel|fuel|hpcl|bpcl|ioc|indian oil|uber|ola|rapido|irctc|redbus|fastag|toll|parking|metro)\b/i.test(lower)) {
    return 'Fuel & Transport';
  }
  if (/\b(?:electricity|bescom|tangedco|water|gas|broadband|wifi|jio|airtel|vi\b|bsnl|recharge|dth|bill pay|bbps)\b/i.test(lower)) {
    return 'Utilities';
  }
  if (/\b(?:pharmacy|apollo|medplus|hospital|clinic|medical|doctor|1mg|pharmeasy|diagnostic)\b/i.test(lower)) {
    return 'Medical';
  }
  if (/\b(?:amazon|flipkart|myntra|ajio|meesho|nykaa|decathlon|shopping|mall|store)\b/i.test(lower)) {
    return 'Shopping';
  }
  if (/\b(?:netflix|prime video|spotify|hotstar|youtube|bookmyshow|pvr|inox|subscription)\b/i.test(lower)) {
    return 'Subscriptions';
  }
  if (/\b(?:insurance|lic|policy|premium|acko|hdfc ergo|star health)\b/i.test(lower)) {
    return 'Insurance';
  }
  return 'Miscellaneous';
}

function inferMerchantFromAlert(text: string, sourceLabel?: string): string {
  const patterns = [
    /(?:to|at|towards|merchant|info|vpa)\s*[:/-]?\s*([A-Za-z0-9 &._*-]{3,42}?)(?=\s+(?:on|via|ref|utr|avl|bal|using|from|not you|if not|\d{2}[-/])|[.;,\n]|$)/i,
    /upi[/:-]([a-z0-9._-]{3,32})/i,
  ];
  for (const rx of patterns) {
    const m = text.match(rx);
    if (m?.[1]) {
      const clean = m[1].replace(/^[\s:*-]+|[\s:*-]+$/g, '').trim();
      if (clean && !/^\d+$/.test(clean) && clean.length >= 2) {
        return clean.slice(0, 50);
      }
    }
  }
  if (sourceLabel) {
    const cleanedSubject = sourceLabel
      .replace(/<[^>]+>/g, '')
      .replace(/^(re|fwd):\s*/i, '')
      .trim();
    if (cleanedSubject) return cleanedSubject.slice(0, 50);
  }
  return 'Auto-detected alert';
}

function inferPaymentMethodFromAlert(text: string, settings?: Partial<LedgerSettings> | null): string {
  const lower = text.toLowerCase();
  const cards = settings?.cards || [];
  for (const c of cards) {
    if (c.name && lower.includes(c.name.toLowerCase())) return c.name;
  }
  const banks = settings?.banks || [];
  for (const b of banks) {
    const firstToken = b.toLowerCase().split(/\s+/)[0];
    if (lower.includes(b.toLowerCase()) || (firstToken.length >= 3 && lower.includes(firstToken))) {
      return /\bcredit\s*card\b/i.test(lower) ? `${b} Credit Card` : b;
    }
  }
  if (/\bcredit\s*card\b/i.test(lower)) {
    return cards[0]?.name || 'Credit Card';
  }
  if (/\bupi|vpa|gpay|phonepe|paytm|bhim\b/i.test(lower)) {
    return 'UPI';
  }
  if (/\bdebit\s*card|atm|imps|neft|rtgs|a\/c|acct|account\b/i.test(lower)) {
    return banks[0] || 'Bank Transfer';
  }
  return 'UPI';
}

function isLikelyFinancialAlert(text: string): boolean {
  const lower = text.toLowerCase();
  if (/\b(?:otp|one time password|verification code|do not share)\b/i.test(lower) && !/\b(?:debited|credited|spent|paid)\b/i.test(lower)) {
    return false;
  }
  return /\b(?:debited|credited|spent|paid|withdrawn|payment|transaction|txn|purchase|emi|sip|rs\.?|inr|₹|upi|neft|imps|rtgs|a\/c|credit card|debit card|invoice|receipt)\b/i.test(
    lower
  );
}

export function splitAlertMessages(rawInput: string): string[] {
  const normalized = rawInput.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  // Split by blank lines or horizontal dividers first; if single block has multiple dated/currency lines, split lines
  const blocks = normalized
    .split(/\n{2,}|^-{3,}$/m)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length > 1) return blocks;

  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const currencyLines = lines.filter((l) => extractAmountFromAlert(l) > 0 && isLikelyFinancialAlert(l));
  if (currencyLines.length > 1) {
    return currencyLines;
  }
  return [normalized];
}

export function parseAlertTextToDetectedExpenses(
  rawText: string,
  options: {
    source: 'Gmail' | 'Message';
    sourceLabel?: string;
    dateFallback?: string;
    fingerprintPrefix?: string;
    settings?: LedgerSettings;
    userEmail?: string;
    existingFingerprints?: Set<string>;
  }
): DetectedExpenseCandidate[] {
  const fallbackISO = options.dateFallback || todayISO();
  const payerOptions = buildPayerOptions(options.settings, options.userEmail);
  const defaultPaidBy = payerOptions[0] || options.userEmail || 'Household / Joint';
  const chunks = options.source === 'Message' ? splitAlertMessages(rawText) : [rawText];
  const results: DetectedExpenseCandidate[] = [];

  chunks.forEach((chunk, idx) => {
    const cleanChunk = chunk.replace(/\s+/g, ' ').trim();
    if (!cleanChunk || !isLikelyFinancialAlert(cleanChunk)) return;
    const amount = extractAmountFromAlert(cleanChunk);
    if (amount <= 0) return;

    const date = parseAlertDate(cleanChunk, fallbackISO);
    const type = inferTypeFromAlert(cleanChunk);
    const category = inferCategoryFromAlert(cleanChunk, type);
    const subcategory = inferMerchantFromAlert(cleanChunk, options.sourceLabel);
    const paymentMethod = inferPaymentMethodFromAlert(cleanChunk, options.settings);

    const fp = options.fingerprintPrefix
      ? `${options.fingerprintPrefix}${chunks.length > 1 ? `:${idx}` : ''}`
      : `${options.source === 'Gmail' ? 'gmail' : 'msg'}:${stableHash(`${date}|${amount}|${cleanChunk.slice(0, 140).toLowerCase()}`)}`;

    results.push({
      id: uid(),
      fingerprint: fp,
      source: options.source,
      sourceLabel: options.sourceLabel || (options.source === 'Gmail' ? 'Gmail Alert' : 'SMS / Message Alert'),
      rawSnippet: cleanChunk.slice(0, 240),
      date,
      type,
      amount,
      category,
      subcategory,
      paymentMethod,
      paidBy: defaultPaidBy,
      alreadyQueued: Boolean(options.existingFingerprints?.has(fp)),
    });
  });

  return results;
}

export function candidateToPendingTransaction(
  candidate: DetectedExpenseCandidate,
  userEmail: string
): Transaction {
  const cleanSnippet = candidate.rawSnippet.replace(/[\[\]]/g, '').slice(0, 160);
  const baseNotes = formatPaymentMetaNote({
    paidBy: candidate.paidBy,
    paymentMethod: candidate.paymentMethod,
    notes: `${candidate.source} auto-detected: ${cleanSnippet}`,
  });
  return {
    id: uid(),
    date: candidate.date || todayISO(),
    type: candidate.type,
    category: candidate.category,
    subcategory: candidate.subcategory,
    paymentMethod: candidate.paymentMethod,
    amount: Number(candidate.amount) || 0,
    notes: `${baseNotes} [AutoDetect: ${candidate.fingerprint}]`.trim(),
    addedBy: userEmail,
    timestamp: new Date().toISOString(),
    approvalStatus: 'pending',
    visibility: 'Household',
    pendingAction: candidate.source === 'Gmail' ? 'auto_detected_gmail' : 'auto_detected_message',
    status: 'active',
    version: 1,
    updatedAt: new Date().toISOString(),
  };
}

function decodeBase64Url(data: string): string {
  try {
    const base64 = data.replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4;
    const padded = pad ? base64 + '='.repeat(4 - pad) : base64;
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
}

function extractBodyTextFromPayload(payload?: GmailPart): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        return decodeBase64Url(part.body.data);
      }
    }
    for (const part of payload.parts) {
      const nested = extractBodyTextFromPayload(part);
      if (nested) return nested;
    }
  }
  if (payload.mimeType === 'text/html' && payload.body?.data) {
    return decodeBase64Url(payload.body.data)
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ');
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  return '';
}

export async function scanGmailExpenseAlerts({
  accessToken,
  daysBack = 14,
  settings,
  userEmail,
  existingFingerprints,
}: {
  accessToken: string;
  daysBack?: number;
  settings?: LedgerSettings;
  userEmail: string;
  existingFingerprints: Set<string>;
}): Promise<{ scannedCount: number; candidates: DetectedExpenseCandidate[] }> {
  const safeDays = Math.min(90, Math.max(1, Math.round(daysBack)));
  const query = `newer_than:${safeDays}d (debited OR credited OR spent OR "UPI" OR "credit card" OR "bank alert" OR "transaction" OR "payment" OR IMPS OR NEFT OR invoice OR receipt)`;
  const listUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=35&q=${encodeURIComponent(query)}`;

  const listRes = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (listRes.status === 401) {
    throw new Error('AUTH_EXPIRED: Your Google session expired. Sign in again to scan Gmail.');
  }
  if (listRes.status === 403) {
    throw new Error('GMAIL_SCOPE_MISSING: Gmail read access has not been approved yet. Click "Connect Gmail" to authorize read-only access.');
  }
  if (!listRes.ok) {
    const errText = await listRes.text().catch(() => '');
    throw new Error(`Gmail scan failed (${listRes.status}): ${errText || listRes.statusText}`);
  }

  const listJson = (await listRes.json()) as { messages?: Array<{ id: string }> };
  const messageRefs = listJson.messages || [];
  if (messageRefs.length === 0) {
    return { scannedCount: 0, candidates: [] };
  }

  const candidates: DetectedExpenseCandidate[] = [];
  const batchSize = 8;

  for (let i = 0; i < messageRefs.length; i += batchSize) {
    const batch = messageRefs.slice(i, i + batchSize);
    const details = await Promise.all(
      batch.map(async (ref) => {
        const res = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=full`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!res.ok) return null;
        return (await res.json()) as {
          id: string;
          snippet?: string;
          internalDate?: string;
          payload?: GmailPart & { headers?: Array<{ name?: string; value?: string }> };
        };
      })
    );

    for (const msg of details) {
      if (!msg) continue;
      const headers = msg.payload?.headers || [];
      const subject = headers.find((h) => h.name?.toLowerCase() === 'subject')?.value || '';
      const from = headers.find((h) => h.name?.toLowerCase() === 'from')?.value || '';
      const bodyText = extractBodyTextFromPayload(msg.payload);
      const combinedText = `${subject}\n${msg.snippet || ''}\n${bodyText.slice(0, 1500)}`.trim();
      const internalMs = Number(msg.internalDate);
      const fallbackDate = Number.isFinite(internalMs) && internalMs > 0
        ? localDateISO(new Date(internalMs))
        : todayISO();

      const parsed = parseAlertTextToDetectedExpenses(combinedText, {
        source: 'Gmail',
        sourceLabel: `${subject || 'Gmail Alert'}${from ? ` · ${from.replace(/<[^>]+>/g, '').trim()}` : ''}`,
        dateFallback: fallbackDate,
        fingerprintPrefix: `gmail:${msg.id}`,
        settings,
        userEmail,
        existingFingerprints,
      });
      if (parsed.length > 0) {
        candidates.push(parsed[0]);
      }
    }
  }

  return { scannedCount: messageRefs.length, candidates };
}
