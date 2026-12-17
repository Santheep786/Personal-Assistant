import type { LedgerState } from '../types/ledger';

const DB_NAME = 'ledger-offline-v2';
const DB_VERSION = 1;
const STATE_STORE = 'state';
const QUEUE_STORE = 'syncQueue';

export interface OfflineSyncMutation {
  id: string;
  createdAt: string;
  description: string;
  spreadsheetId?: string;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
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

function snapshotKey(spreadsheetId?: string): string {
  const clean = String(spreadsheetId || '').trim();
  return clean ? `snapshot:${clean}` : 'snapshot:latest';
}

export async function loadCachedLedgerState(spreadsheetId?: string): Promise<LedgerState | null> {
  try {
    const db = await openDatabase();
    return await new Promise<LedgerState | null>((resolve) => {
      const tx = db.transaction(STATE_STORE, 'readonly');
      const req = tx.objectStore(STATE_STORE).get(snapshotKey(spreadsheetId));
      req.onsuccess = () => resolve((req.result as LedgerState | undefined) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveCachedLedgerState(state: LedgerState, spreadsheetId?: string): Promise<void> {
  const sid = spreadsheetId || state.settings?.spreadsheetId;
  if (!sid) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STATE_STORE, 'readwrite');
      tx.objectStore(STATE_STORE).put(state, snapshotKey(sid));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful no-op if IndexedDB is blocked
  }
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

export async function enqueueOfflineMutation(mutation: OfflineSyncMutation): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      tx.objectStore(QUEUE_STORE).put(mutation);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful no-op if IndexedDB is blocked
  }
}

export async function getOfflineMutations(): Promise<OfflineSyncMutation[]> {
  try {
    const db = await openDatabase();
    return await new Promise<OfflineSyncMutation[]>((resolve) => {
      const tx = db.transaction(QUEUE_STORE, 'readonly');
      const req = tx.objectStore(QUEUE_STORE).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as OfflineSyncMutation[]) : []);
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function getOfflineMutationCount(): Promise<number> {
  try {
    const db = await openDatabase();
    return await new Promise<number>((resolve) => {
      const tx = db.transaction(QUEUE_STORE, 'readonly');
      const req = tx.objectStore(QUEUE_STORE).count();
      req.onsuccess = () => resolve(Number(req.result) || 0);
      req.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  }
}

export async function clearOfflineMutationQueue(): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      tx.objectStore(QUEUE_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}
