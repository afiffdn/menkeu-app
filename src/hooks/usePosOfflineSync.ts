import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { businessesApi, extractApiError } from '../services/api';
import { offlineStore } from '../services/offlineStore';
import { isNetworkOfflineError } from '../utils/offlineQueue';
import {
  applyPosOfflineOperations,
  applyPosSyncResponse,
  createEmptyPosSnapshot,
  ensureValidUuid,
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

const POS_DEVICE_ID_KEY = 'ff_pos_device_id';

function getOrCreatePosDeviceId(): string {
  try {
    const existing = localStorage.getItem(POS_DEVICE_ID_KEY);
    if (existing && existing.trim() !== '') {
      return existing.trim();
    }
    const next = makeLocalId('web-cashier');
    localStorage.setItem(POS_DEVICE_ID_KEY, next);
    return next;
  } catch {
    return 'web-cashier-default';
  }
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
  const baseSnapshotRef = useRef<PosDataSnapshot>(baseSnapshot);
  baseSnapshotRef.current = baseSnapshot;
  const deviceIdRef = useRef<string>(getOrCreatePosDeviceId());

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
    baseSnapshotRef.current = cachedSnap;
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

  const pullIncrementalSync = useCallback(
    async (seedSnapshot: PosDataSnapshot): Promise<PosDataSnapshot> => {
      if (!userId) return seedSnapshot;
      let working = seedSnapshot;
      let cursor = (await offlineStore.loadPosSyncCursor(userId)) ?? '0';
      let hasMore = true;
      let page = 0;

      while (hasMore && page < 20) {
        page += 1;
        const syncPage = await businessesApi.posSync({ cursor, per_page: 200 });
        working = applyPosSyncResponse(working, syncPage);
        if (syncPage.next_cursor && syncPage.next_cursor !== cursor) {
          cursor = syncPage.next_cursor;
          await offlineStore.savePosSyncCursor(userId, cursor);
        }
        hasMore = Boolean(syncPage.has_more && syncPage.next_cursor && syncPage.next_cursor !== syncPage.cursor);
      }

      return working;
    },
    [userId]
  );

  const pullFromServer = useCallback(
    async (preferredBusinessId?: number | null) => {
      if (!userId || !effectiveOnline) return null;
      try {
        const existingCache = await offlineStore.loadPosSnapshot(userId);
        let mergedCache = existingCache;
        try {
          mergedCache = await pullIncrementalSync(existingCache);
        } catch (syncErr) {
          if (isNetworkOfflineError(syncErr)) {
            throw syncErr;
          }
        }

        const businesses = await businessesApi.list(
          month && year ? { month, year } : undefined
        );
        const detailsByBusiness: Record<number, PosBusinessDetailCache> = {
          ...mergedCache.detailsByBusiness,
        };

        const targetId =
          preferredBusinessId && businesses.some((b) => b.id === preferredBusinessId)
            ? preferredBusinessId
            : businesses[0]?.id ?? null;

        if (targetId) {
          detailsByBusiness[targetId] = await pullBusinessDetail(targetId);
        }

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
        baseSnapshotRef.current = nextSnapshot;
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
    [userId, effectiveOnline, month, year, pullIncrementalSync, pullBusinessDetail]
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
          flaggedCount: 0,
          abortedByNetwork: false,
        };

        if (currentQueue.length > 0) {
          result = await replayPosOfflineQueue(
            currentQueue,
            {
              syncSalesBatch: (payload) => businessesApi.syncSalesBatch(payload),
              recordStockMovement: (bizId, payload) =>
                businessesApi.recordStockMovement(bizId, payload),
              createLedgerEntry: (bizId, payload) =>
                businessesApi.createLedgerEntry(bizId, payload),
            },
            {
              baseSnapshot: baseSnapshotRef.current,
              deviceId: deviceIdRef.current,
            }
          );
          setQueue(result.remaining);
          queueRef.current = result.remaining;
          await offlineStore.savePosQueue(userId, result.remaining);
        }

        await pullFromServer(preferredBusinessId);

        if (result.syncedCount > 0) {
          const flaggedSuffix =
            result.flaggedCount > 0
              ? ` ${result.flaggedCount} penjualan ditandai untuk diperiksa pemilik.`
              : '';
          const failedSuffix =
            result.failedCount > 0 ? ` ${result.failedCount} item ditolak/perlu ditinjau.` : '';
          setSyncMessage(
            `${result.syncedCount} transaksi POS offline berhasil disinkronkan.${flaggedSuffix}${failedSuffix}`
          );
        } else if (result.failedCount > 0 && !silent) {
          setLastError(`${result.failedCount} item antrean POS ditolak dan dilewati agar tidak menghalangi antrean.`);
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
      const localId = makeLocalId('pos-op');
      const createdAt = new Date().toISOString();
      const normalizedPayload: PosOfflineOpPayload =
        payload.kind === 'pos_order_create'
          ? {
              ...payload,
              data: {
                ...payload.data,
                client_uuid: ensureValidUuid(
                  payload.data.client_uuid || payload.data.idempotency_key,
                  localId
                ),
                sold_at: payload.data.sold_at || createdAt,
                device_id: payload.data.device_id ?? deviceIdRef.current,
              },
            }
          : payload;

      const op: PosOfflineOperation = {
        localId,
        createdAt,
        status: 'pending',
        errorMessage: null,
        summaryLabel,
        amount,
        payload: normalizedPayload,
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
