import type { DeviceType, Family, User } from '../types/finance';
import {
  normalizeMobileSnapshot,
  type MobileDataSnapshot,
  type OfflineSyncOperation,
} from '../utils/offlineQueue';
import {
  normalizePosSnapshot,
  type PosDataSnapshot,
  type PosOfflineOperation,
} from '../utils/posOffline';

const DB_NAME = 'family_finance_offline_db';
const STORE_NAME = 'kv';
const DB_VERSION = 1;

const AUTH_SESSION_KEY = 'auth:session';
const snapshotKey = (userId: number) => `cache:${userId}:snapshot`;
const queueKey = (userId: number) => `queue:${userId}:ops`;
const posSnapshotKey = (userId: number) => `pos-cache:${userId}:snapshot`;
const posQueueKey = (userId: number) => `pos-queue:${userId}:ops`;
const posSyncCursorKey = (userId: number) => `pos-sync:${userId}:cursor`;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (db) {
    try {
      const val = await new Promise<T | null>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve((req.result as T) ?? null);
        req.onerror = () => resolve(null);
      });
      if (val !== null) return val;
    } catch {
      // fall through to localStorage
    }
  }
  try {
    const raw = localStorage.getItem(`ff_idb_${key}`);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // also mirror to localStorage below
    }
  }
  try {
    localStorage.setItem(`ff_idb_${key}`, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

async function idbRemove(key: string): Promise<void> {
  const db = await openDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // ignore
    }
  }
  try {
    localStorage.removeItem(`ff_idb_${key}`);
  } catch {
    // ignore
  }
}

export interface CachedAuthSession {
  user: User;
  families: Family[];
  device_type?: DeviceType;
  abilities?: string[];
  savedAt: string;
}

export const offlineStore = {
  async saveAuthSession(
    user: User,
    families: Family[],
    extra?: { device_type?: DeviceType; abilities?: string[] }
  ): Promise<void> {
    await idbSet(AUTH_SESSION_KEY, {
      user,
      families,
      device_type: extra?.device_type ?? 'web',
      abilities: extra?.abilities ?? ['*'],
      savedAt: new Date().toISOString(),
    });
  },
  async loadAuthSession(): Promise<CachedAuthSession | null> {
    return idbGet<CachedAuthSession>(AUTH_SESSION_KEY);
  },
  async clearAuthSession(): Promise<void> {
    await idbRemove(AUTH_SESSION_KEY);
  },

  async saveSnapshot(userId: number, snapshot: MobileDataSnapshot): Promise<void> {
    await idbSet(snapshotKey(userId), snapshot);
  },
  async loadSnapshot(userId: number): Promise<MobileDataSnapshot> {
    const found = await idbGet<Partial<MobileDataSnapshot>>(snapshotKey(userId));
    return normalizeMobileSnapshot(found);
  },

  async saveQueue(userId: number, ops: OfflineSyncOperation[]): Promise<void> {
    await idbSet(queueKey(userId), ops);
  },
  async loadQueue(userId: number): Promise<OfflineSyncOperation[]> {
    const found = await idbGet<OfflineSyncOperation[]>(queueKey(userId));
    return Array.isArray(found) ? found : [];
  },

  async savePosSnapshot(userId: number, snapshot: PosDataSnapshot): Promise<void> {
    await idbSet(posSnapshotKey(userId), snapshot);
  },
  async loadPosSnapshot(userId: number): Promise<PosDataSnapshot> {
    const found = await idbGet<Partial<PosDataSnapshot>>(posSnapshotKey(userId));
    return normalizePosSnapshot(found);
  },

  async savePosQueue(userId: number, ops: PosOfflineOperation[]): Promise<void> {
    await idbSet(posQueueKey(userId), ops);
  },
  async loadPosQueue(userId: number): Promise<PosOfflineOperation[]> {
    const found = await idbGet<PosOfflineOperation[]>(posQueueKey(userId));
    return Array.isArray(found) ? found : [];
  },

  async savePosSyncCursor(userId: number, cursor: string): Promise<void> {
    await idbSet(posSyncCursorKey(userId), cursor);
  },
  async loadPosSyncCursor(userId: number): Promise<string | null> {
    const found = await idbGet<string>(posSyncCursorKey(userId));
    return typeof found === 'string' && /^\d+$/.test(found) ? found : null;
  },

  async clearUserData(userId: number): Promise<void> {
    await Promise.all([
      idbRemove(snapshotKey(userId)),
      idbRemove(queueKey(userId)),
      idbRemove(posSnapshotKey(userId)),
      idbRemove(posQueueKey(userId)),
      idbRemove(posSyncCursorKey(userId)),
    ]);
  },
};
