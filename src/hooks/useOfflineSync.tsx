import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  accountsApi,
  billsApi,
  budgetsApi,
  categoriesApi,
  dashboardApi,
  emergencyFundApi,
  extractApiError,
  familyApi,
  investmentsApi,
  savingsApi,
  transactionsApi,
} from '../services/api';
import { offlineStore } from '../services/offlineStore';
import type { DashboardFilters } from '../types/finance';
import {
  applyOfflineOpsToSnapshot,
  createEmptyMobileSnapshot,
  isNetworkOfflineError,
  normalizeMobileSnapshot,
  replayOfflineQueue,
  type MobileDataSnapshot,
  type OfflineOpPayload,
  type OfflineSyncOperation,
} from '../utils/offlineQueue';
import { useAuth } from './useAuth';

function makeLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function useOfflineSync(filters: DashboardFilters) {
  const { user, refreshProfile } = useAuth();
  const userId = user?.id ?? null;

  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [simulatedOffline, setSimulatedOffline] = useState<boolean>(false);
  const effectiveOnline = browserOnline && !simulatedOffline;

  const [baseSnapshot, setBaseSnapshot] = useState<MobileDataSnapshot>(() => createEmptyMobileSnapshot());
  const [pendingOps, setPendingOps] = useState<OfflineSyncOperation[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const isSyncingRef = useRef(false);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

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

  const executeOpOnServer = useCallback(async (op: OfflineSyncOperation) => {
    const p = op.payload;
    if (p.kind === 'tx_create') {
      await transactionsApi.create(p.data);
    } else if (p.kind === 'savings_contribute') {
      await savingsApi.contribute(p.goalId, p.data);
    } else if (p.kind === 'emergency_transact') {
      await emergencyFundApi.transact(p.fundId, p.data);
    } else if (p.kind === 'bill_pay') {
      await billsApi.pay(p.billId, p.data);
    } else if (p.kind === 'investment_transact') {
      await investmentsApi.transact(p.investmentId, p.data);
    }
  }, []);

  const pullFromServer = useCallback(
    async (activeFilters: DashboardFilters): Promise<MobileDataSnapshot | null> => {
      if (!userId || !effectiveOnline) return null;

      const [
        summary,
        cashFlow,
        expenseCategories,
        accounts,
        categories,
        txRes,
        budgets,
        savingsGoals,
        emergencyFunds,
        investments,
        bills,
        families,
      ] = await Promise.all([
        dashboardApi.summary(activeFilters),
        dashboardApi.cashFlow({ ...activeFilters, months: 6 }),
        dashboardApi.expenseCategories(activeFilters),
        accountsApi.list(activeFilters.space),
        categoriesApi.list(),
        transactionsApi.list({
          month: activeFilters.month,
          year: activeFilters.year,
          space: activeFilters.space,
          per_page: 60,
        }),
        budgetsApi.list({
          month: activeFilters.month,
          year: activeFilters.year,
          space: activeFilters.space,
        }),
        savingsApi.list(),
        emergencyFundApi.list(),
        investmentsApi.list(),
        billsApi.list(),
        familyApi.list(),
      ]);

      const nextSnapshot = normalizeMobileSnapshot({
        summary,
        cashFlow,
        expenseCategories,
        accounts,
        categories,
        transactions: txRes?.items ?? [],
        budgets,
        savingsGoals,
        emergencyFunds,
        investments,
        bills,
        families,
        lastSyncedAt: new Date().toISOString(),
      });

      setBaseSnapshot(nextSnapshot);
      await offlineStore.saveSnapshot(userId, nextSnapshot);
      return nextSnapshot;
    },
    [userId, effectiveOnline]
  );

  const syncNow = useCallback(
    async (silent = false) => {
      if (!userId || isSyncingRef.current) return;
      if (!effectiveOnline) {
        if (!silent) {
          setSyncMessage('Sedang dalam mode offline. Data akan otomatis disinkronkan saat koneksi kembali.');
        }
        return;
      }

      isSyncingRef.current = true;
      setSyncing(true);
      setSyncError(null);

      try {
        const currentQueue = await offlineStore.loadQueue(userId);
        let syncedCount = 0;

        if (currentQueue.length > 0) {
          const replayRes = await replayOfflineQueue(
            currentQueue,
            executeOpOnServer,
            () => effectiveOnline,
            extractApiError
          );
          syncedCount = replayRes.syncedCount;
          setPendingOps(replayRes.remainingOps);
          await offlineStore.saveQueue(userId, replayRes.remainingOps);

          if (replayRes.failedCount > 0) {
            setSyncError(
              `${replayRes.failedCount} catatan offline perlu diperiksa ulang karena ditolak server.`
            );
          }
        }

        await pullFromServer(filtersRef.current);
        void refreshProfile();

        if (!silent) {
          setSyncMessage(
            syncedCount > 0
              ? `${syncedCount} catatan offline berhasil disinkronkan ke server.`
              : 'Data keuangan terbaru sudah tersinkronisasi dari server.'
          );
        } else if (syncedCount > 0) {
          setSyncMessage(`${syncedCount} catatan offline otomatis tersinkronisasi ke server.`);
        }
      } catch (err) {
        if (!isNetworkOfflineError(err)) {
          setSyncError(extractApiError(err));
        }
      } finally {
        isSyncingRef.current = false;
        setSyncing(false);
      }
    },
    [userId, effectiveOnline, executeOpOnServer, pullFromServer, refreshProfile]
  );

  // Initial load: hydrate instantly from IndexedDB, then pull fresh server data if online
  useEffect(() => {
    if (!userId) return;
    let active = true;
    setLoading(true);

    (async () => {
      const [cachedSnap, cachedQueue] = await Promise.all([
        offlineStore.loadSnapshot(userId),
        offlineStore.loadQueue(userId),
      ]);
      if (!active) return;
      if (cachedSnap.summary || cachedSnap.accounts.length > 0) {
        setBaseSnapshot(cachedSnap);
      }
      setPendingOps(cachedQueue);
      setLoading(false);

      if (effectiveOnline) {
        await syncNow(true);
      }
    })();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, filters.month, filters.year, filters.space]);

  // Auto-sync when connectivity returns
  useEffect(() => {
    if (effectiveOnline && userId && pendingOps.some((o) => o.status === 'pending')) {
      void syncNow(true);
    }
  }, [effectiveOnline, userId, pendingOps, syncNow]);

  const queueMutation = useCallback(
    async (
      summaryLabel: string,
      amount: number,
      payload: OfflineOpPayload
    ): Promise<{ queuedOffline: boolean }> => {
      if (!userId) throw new Error('Pengguna belum masuk.');

      const op: OfflineSyncOperation = {
        localId: makeLocalId('op'),
        createdAt: new Date().toISOString(),
        status: 'pending',
        errorMessage: null,
        summaryLabel,
        amount,
        payload,
      };

      if (effectiveOnline) {
        try {
          await executeOpOnServer(op);
          await pullFromServer(filtersRef.current);
          return { queuedOffline: false };
        } catch (err) {
          if (!isNetworkOfflineError(err)) {
            throw err;
          }
          // Network dropped mid-request -> fall through to offline queue
        }
      }

      const nextQueue = [...(await offlineStore.loadQueue(userId)), op];
      setPendingOps(nextQueue);
      await offlineStore.saveQueue(userId, nextQueue);
      setSyncMessage(`"${summaryLabel}" disimpan offline. Akan dikirim saat terhubung internet.`);
      return { queuedOffline: true };
    },
    [userId, effectiveOnline, executeOpOnServer, pullFromServer]
  );

  const retryFailedOp = useCallback(
    async (localId: string) => {
      if (!userId) return;
      const updated = pendingOps.map((o) =>
        o.localId === localId ? { ...o, status: 'pending' as const, errorMessage: null } : o
      );
      setPendingOps(updated);
      await offlineStore.saveQueue(userId, updated);
      if (effectiveOnline) {
        await syncNow(false);
      }
    },
    [userId, pendingOps, effectiveOnline, syncNow]
  );

  const discardQueuedOp = useCallback(
    async (localId: string) => {
      if (!userId) return;
      const updated = pendingOps.filter((o) => o.localId !== localId);
      setPendingOps(updated);
      await offlineStore.saveQueue(userId, updated);
    },
    [userId, pendingOps]
  );

  const snapshot = useMemo(
    () =>
      applyOfflineOpsToSnapshot(
        baseSnapshot,
        pendingOps,
        user?.name ?? 'Anda',
        { month: filters.month, year: filters.year }
      ),
    [baseSnapshot, pendingOps, user?.name, filters.month, filters.year]
  );

  return {
    isOnline: effectiveOnline,
    browserOnline,
    simulatedOffline,
    setSimulatedOffline,
    snapshot,
    pendingOps,
    loading,
    syncing,
    syncMessage,
    setSyncMessage,
    syncError,
    setSyncError,
    syncNow,
    queueMutation,
    retryFailedOp,
    discardQueuedOp,
    pullFromServer,
  };
}
