import type { LedgerState } from '../types/ledger';

const DB_NAME = 'ledger-offline-v2';
const DB_VERSION = 1;
const STATE_STORE = 'state';
const QUEUE_STORE = 'syncQueue';

export interface OfflineSyncMutation {
  id: string;
  createdAt: string;
  description: string;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STATE_STORE)) {
        db.createObjectStore(STATE_STORE);
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB unavailable'));
  });
}

// Offline snapshot fallback is intentionally disabled: all entries read from and write directly to Google Sheets.
export async function loadCachedLedgerState(): Promise<LedgerState | null> {
  return null;
}

export async function saveCachedLedgerState(_state: LedgerState): Promise<void> {
  // No-op: Google Sheets is the sole source of truth.
}

export async function clearOfflineCache(): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STATE_STORE, QUEUE_STORE], 'readwrite');
      tx.objectStore(STATE_STORE).clear();
      tx.objectStore(QUEUE_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful no-op if IndexedDB is blocked
  }
}

export async function enqueueOfflineMutation(_mutation: OfflineSyncMutation): Promise<void> {
  // No-op: writes are never queued locally; direct Google Sheets persistence is required.
}

export async function getOfflineMutationCount(): Promise<number> {
  return 0;
}

export async function clearOfflineMutationQueue(): Promise<void> {
  await clearOfflineCache();
}
