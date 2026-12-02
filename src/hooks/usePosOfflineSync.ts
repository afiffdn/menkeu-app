import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { businessesApi, extractApiError } from '../services/api';
import { offlineStore } from '../services/offlineStore';
import { isNetworkOfflineError } from '../utils/offlineQueue';
import {
  applyPosOfflineOperations,
  createEmptyPosSnapshot,
  replayPosOfflineQueue,
  type PosBusinessDetailCache,
  type PosDataSnapshot,
  type PosOfflineOpPayload,
  type PosOfflineOperation,
} from '../utils/posOffline';

function makeLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function usePosOfflineSync(userId: number | undefined, month?: number, year?: number) {
  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [simulatedOffline, setSimulatedOffline] = useState<boolean>(false);
  const effectiveOnline = browserOnline && !simulatedOffline;

  const [baseSnapshot, setBaseSnapshot] = useState<PosDataSnapshot>(createEmptyPosSnapshot);
  const [queue, setQueue] = useState<PosOfflineOperation[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const syncLockRef = useRef<boolean>(false);
  const queueRef = useRef<PosOfflineOperation[]>(queue);
  queueRef.current = queue;

  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const hydrateFromCache = useCallback(async () => {
    if (!userId) return;
    const [cachedSnap, cachedQueue] = await Promise.all([
      offlineStore.loadPosSnapshot(userId),
      offlineStore.loadPosQueue(userId),
    ]);
    setBaseSnapshot(cachedSnap);
    setQueue(cachedQueue);
    queueRef.current = cachedQueue;
  }, [userId]);

  const pullBusinessDetail = useCallback(
    async (businessId: number): Promise<PosBusinessDetailCache> => {
      const [products, orders, ledger, auditLogs] = await Promise.all([
        businessesApi.products(businessId),
        businessesApi.orders(businessId, 'all'),
        businessesApi.ledger(businessId),
        businessesApi.auditLogs(businessId),
      ]);
      return { products, orders, ledger, auditLogs };
    },
    []
  );

  const pullFromServer = useCallback(
    async (preferredBusinessId?: number | null) => {
      if (!userId || !effectiveOnline) return null;
      try {
        const businesses = await businessesApi.list(
          month && year ? { month, year } : undefined
        );
        const existingCache = await offlineStore.loadPosSnapshot(userId);
        const detailsByBusiness: Record<number, PosBusinessDetailCache> = {
          ...existingCache.detailsByBusiness,
        };

        const targetId =
          preferredBusinessId && businesses.some((b) => b.id === preferredBusinessId)
            ? preferredBusinessId
            : businesses[0]?.id ?? null;

        if (targetId) {
          detailsByBusiness[targetId] = await pullBusinessDetail(targetId);
        }

        // Also prefetch other active businesses gently if <= 4
        const remainingIds = businesses
          .map((b) => b.id)
          .filter((id) => id !== targetId)
          .slice(0, 3);
        if (remainingIds.length > 0) {
          const extras = await Promise.all(
            remainingIds.map(async (id) => ({
              id,
              detail: await pullBusinessDetail(id),
            }))
          );
          for (const item of extras) {
            detailsByBusiness[item.id] = item.detail;
          }
        }

        const nextSnapshot: PosDataSnapshot = {
          businesses,
          detailsByBusiness,
          lastSyncedAt: new Date().toISOString(),
        };
        setBaseSnapshot(nextSnapshot);
        await offlineStore.savePosSnapshot(userId, nextSnapshot);
        setLastError(null);
        return nextSnapshot;
      } catch (err) {
        if (!isNetworkOfflineError(err)) {
          setLastError(extractApiError(err));
        }
        return null;
      }
    },
    [userId, effectiveOnline, month, year, pullBusinessDetail]
  );

  const syncNow = useCallback(
    async (silent = false, preferredBusinessId?: number | null) => {
      if (!userId || syncLockRef.current) return;
      if (!effectiveOnline) {
        if (!silent) {
          setSyncMessage('Perangkat sedang offline. Antrean POS akan dikirim saat koneksi kembali.');
        }
        return;
      }

      syncLockRef.current = true;
      setSyncing(true);
      setLastError(null);

      try {
        const currentQueue = queueRef.current;
        let result = {
          remaining: currentQueue,
          syncedCount: 0,
          failedCount: 0,
          abortedByNetwork: false,
        };

        if (currentQueue.length > 0) {
          result = await replayPosOfflineQueue(currentQueue, {
            createOrder: (bizId, payload) => businessesApi.createOrder(bizId, payload),
            updateStock: (bizId, prodId, newStock) =>
              businessesApi.updateProduct(bizId, prodId, { stock: newStock }),
            createLedgerEntry: (bizId, payload) => businessesApi.createLedgerEntry(bizId, payload),
          });
          setQueue(result.remaining);
          queueRef.current = result.remaining;
          await offlineStore.savePosQueue(userId, result.remaining);
        }

        await pullFromServer(preferredBusinessId);

        if (result.syncedCount > 0) {
          setSyncMessage(
            `${result.syncedCount} transaksi POS offline berhasil disinkronkan.${
              result.failedCount > 0 ? ` ${result.failedCount} item perlu ditinjau.` : ''
            }`
          );
        } else if (result.failedCount > 0 && !silent) {
          setLastError(`${result.failedCount} item antrean POS gagal disinkronkan.`);
        } else if (!silent) {
          setSyncMessage('Data POS dan stok terbaru berhasil disinkronkan.');
        }
      } catch (err) {
        setLastError(extractApiError(err));
      } finally {
        setSyncing(false);
        syncLockRef.current = false;
      }
    },
    [userId, effectiveOnline, pullFromServer]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      await hydrateFromCache();
      if (active) setLoading(false);
      if (active && effectiveOnline) {
        await syncNow(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [hydrateFromCache, effectiveOnline, syncNow]);

  const enqueueOperation = useCallback(
    async (
      payload: PosOfflineOpPayload,
      summaryLabel: string,
      amount: number,
      preferredBusinessId?: number | null
    ) => {
      if (!userId) return;
      const op: PosOfflineOperation = {
        localId: makeLocalId('pos-op'),
        createdAt: new Date().toISOString(),
        status: 'pending',
        errorMessage: null,
        summaryLabel,
        amount,
        payload,
      };
      const nextQueue = [...queueRef.current, op];
      setQueue(nextQueue);
      queueRef.current = nextQueue;
      await offlineStore.savePosQueue(userId, nextQueue);
      setSyncMessage(`Tersimpan ke antrean offline: ${summaryLabel}`);

      if (effectiveOnline) {
        await syncNow(true, preferredBusinessId);
      }
    },
    [userId, effectiveOnline, syncNow]
  );

  const retryFailedOp = useCallback(
    async (localId: string, preferredBusinessId?: number | null) => {
      if (!userId) return;
      const nextQueue = queueRef.current.map((op) =>
        op.localId === localId ? { ...op, status: 'pending' as const, errorMessage: null } : op
      );
      setQueue(nextQueue);
      queueRef.current = nextQueue;
      await offlineStore.savePosQueue(userId, nextQueue);
      if (effectiveOnline) {
        await syncNow(false, preferredBusinessId);
      }
    },
    [userId, effectiveOnline, syncNow]
  );

  const discardQueuedOp = useCallback(
    async (localId: string) => {
      if (!userId) return;
      const nextQueue = queueRef.current.filter((op) => op.localId !== localId);
      setQueue(nextQueue);
      queueRef.current = nextQueue;
      await offlineStore.savePosQueue(userId, nextQueue);
      setSyncMessage('Antrean offline yang dipilih dihapus.');
    },
    [userId]
  );

  const optimisticSnapshot = useMemo(
    () => applyPosOfflineOperations(baseSnapshot, queue),
    [baseSnapshot, queue]
  );

  return {
    snapshot: optimisticSnapshot,
    queue,
    pendingCount: queue.filter((q) => q.status === 'pending' || q.status === 'syncing').length,
    failedCount: queue.filter((q) => q.status === 'failed').length,
    isOnline: effectiveOnline,
    browserOnline,
    simulatedOffline,
    setSimulatedOffline,
    loading,
    syncing,
    lastError,
    setLastError,
    syncMessage,
    setSyncMessage,
    pullFromServer,
    syncNow,
    enqueueOperation,
    retryFailedOp,
    discardQueuedOp,
  };
}
