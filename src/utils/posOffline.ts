import type {
  Business,
  BusinessAuditLog,
  BusinessLedgerEntry,
  BusinessLedgerType,
  BusinessProduct,
  PosBatchSaleInput,
  PosBatchSalesResponse,
  PosOrder,
  PosOrderItem,
  PosPaymentMethod,
  PosSyncResponse,
} from '../types/finance';
import { computeCartTotals } from './pos';

export interface PosBusinessDetailCache {
  products: BusinessProduct[];
  orders: PosOrder[];
  ledger: BusinessLedgerEntry[];
  auditLogs: BusinessAuditLog[];
}

export interface PosDataSnapshot {
  businesses: Business[];
  detailsByBusiness: Record<number, PosBusinessDetailCache>;
  lastSyncedAt: string | null;
}

export type PosOfflineOpStatus = 'pending' | 'syncing' | 'failed';

export type PosOfflineOpPayload =
  | {
      kind: 'pos_order_create';
      businessId: number;
      businessName: string;
      data: {
        items: Array<{
          product_id: number;
          variant_id?: number | null;
          product_name: string;
          variant_name?: string | null;
          selling_price: number;
          cost_price: number;
          quantity: number;
        }>;
        payment_method: PosPaymentMethod | 'tunai';
        customer_name?: string | null;
        discount_amount?: number;
        tax_percent?: number;
        paid_amount?: number;
        notes?: string | null;
        idempotency_key: string;
        client_uuid?: string;
        sold_at?: string;
        device_id?: string | null;
        client_subtotal?: number;
        client_tax_amount?: number;
        client_total_amount?: number;
      };
    }
  | {
      kind: 'pos_stock_adjust';
      businessId: number;
      productId: number;
      variantId?: number | null;
      productName: string;
      delta: number;
      newStock: number;
    }
  | {
      kind: 'pos_ledger_create';
      businessId: number;
      businessName: string;
      data: {
        type: Exclude<BusinessLedgerType, 'sale'>;
        amount: number;
        entry_date: string;
        category: string;
        notes?: string | null;
      };
    };

export interface PosOfflineOperation {
  localId: string;
  createdAt: string;
  status: PosOfflineOpStatus;
  errorMessage?: string | null;
  summaryLabel: string;
  amount: number;
  payload: PosOfflineOpPayload;
}

export interface PosOfflineSyncExecutors {
  syncSalesBatch: (payload: {
    device_id?: string | null;
    sales: PosBatchSaleInput[];
  }) => Promise<PosBatchSalesResponse>;
  recordStockMovement: (
    businessId: number,
    payload: {
      product_id: number;
      variant_id?: number | null;
      reason: 'masuk' | 'penyesuaian';
      actual_stock: number;
      notes?: string | null;
    }
  ) => Promise<unknown>;
  createLedgerEntry: (
    businessId: number,
    payload: {
      type: Exclude<BusinessLedgerType, 'sale'>;
      amount: number;
      entry_date: string;
      category: string;
      notes?: string | null;
    }
  ) => Promise<unknown>;
}

export interface PosOfflineReplayOptions {
  baseSnapshot?: PosDataSnapshot | null;
  deviceId?: string | null;
  maxBatchSize?: number;
}

export interface PosOfflineReplayResult {
  remaining: PosOfflineOperation[];
  syncedCount: number;
  failedCount: number;
  flaggedCount: number;
  abortedByNetwork: boolean;
}

export interface PosAnalyticsSummary {
  paidOrdersCount: number;
  pendingOrdersCount: number;
  cancelledOrdersCount: number;
  totalRevenue: number;
  totalCogs: number;
  grossProfit: number;
  grossMarginPercent: number;
  totalBusinessExpense: number;
  netCashflow: number;
  todayRevenue: number;
  todayOrdersCount: number;
  methodBreakdown: Array<{
    method: PosPaymentMethod;
    label: string;
    count: number;
    total: number;
    percentage: number;
  }>;
  topProducts: Array<{
    key: string;
    name: string;
    quantitySold: number;
    revenue: number;
    profit: number;
  }>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ensureValidUuid(raw?: string | null, fallbackSeed = 'pos-offline-op'): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (trimmed && UUID_REGEX.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  const source = trimmed || fallbackSeed;
  const bytes = new Uint8Array(16);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < source.length; i++) {
    const ch = source.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) * 31);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  for (let i = 0; i < 16; i++) {
    const shift = (i % 4) * 8;
    const mixed = i < 8 ? h1 ^ (h2 >>> shift) : h2 ^ (h1 >>> shift);
    bytes[i] = ((mixed >>> shift) ^ (i * 17)) & 0xff;
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function createEmptyPosSnapshot(): PosDataSnapshot {
  return {
    businesses: [],
    detailsByBusiness: {},
    lastSyncedAt: null,
  };
}

export function normalizePosSnapshot(raw: Partial<PosDataSnapshot> | null | undefined): PosDataSnapshot {
  const detailsByBusiness: Record<number, PosBusinessDetailCache> = {};
  if (raw?.detailsByBusiness && typeof raw.detailsByBusiness === 'object') {
    for (const [k, detail] of Object.entries(raw.detailsByBusiness)) {
      const id = Number(k);
      if (!Number.isFinite(id) || id <= 0) continue;
      detailsByBusiness[id] = {
        products: Array.isArray(detail?.products) ? detail.products : [],
        orders: Array.isArray(detail?.orders) ? detail.orders : [],
        ledger: Array.isArray(detail?.ledger) ? detail.ledger : [],
        auditLogs: Array.isArray(detail?.auditLogs) ? detail.auditLogs : [],
      };
    }
  }

  return {
    businesses: Array.isArray(raw?.businesses) ? raw.businesses : [],
    detailsByBusiness,
    lastSyncedAt: typeof raw?.lastSyncedAt === 'string' ? raw.lastSyncedAt : null,
  };
}

export function applyPosSyncResponse(
  base: PosDataSnapshot,
  syncData: PosSyncResponse
): PosDataSnapshot {
  const businessMap = new Map<number, Business>(
    base.businesses.map((b) => [b.id, { ...b }])
  );
  const detailsByBusiness: Record<number, PosBusinessDetailCache> = {};
  for (const [k, detail] of Object.entries(base.detailsByBusiness)) {
    detailsByBusiness[Number(k)] = {
      products: detail.products.map((p) => ({ ...p })),
      orders: detail.orders.map((o) => ({ ...o, items: [...o.items] })),
      ledger: detail.ledger.map((l) => ({ ...l })),
      auditLogs: detail.auditLogs.map((a) => ({ ...a })),
    };
  }

  for (const biz of syncData.businesses) {
    if (biz.deleted_at) {
      businessMap.delete(biz.id);
      delete detailsByBusiness[biz.id];
    } else {
      const prev = businessMap.get(biz.id);
      businessMap.set(biz.id, { ...prev, ...biz });
      detailsByBusiness[biz.id] ??= {
        products: [],
        orders: [],
        ledger: [],
        auditLogs: [],
      };
    }
  }

  for (const prod of syncData.products) {
    if (!businessMap.has(prod.business_id)) continue;
    const detail = (detailsByBusiness[prod.business_id] ??= {
      products: [],
      orders: [],
      ledger: [],
      auditLogs: [],
    });
    if (prod.deleted_at) {
      detail.products = detail.products.filter((p) => p.id !== prod.id);
    } else {
      const idx = detail.products.findIndex((p) => p.id === prod.id);
      if (idx >= 0) {
        detail.products[idx] = { ...detail.products[idx], ...prod };
      } else {
        detail.products.unshift(prod);
      }
    }
  }

  for (const bal of syncData.stock_balances) {
    const detail = detailsByBusiness[bal.business_id];
    if (!detail || bal.variant_id !== null || bal.deleted_at) continue;
    const prod = detail.products.find((p) => p.id === bal.product_id);
    if (prod) {
      prod.stock = bal.stock;
      prod.track_stock = bal.track_stock;
    }
  }

  return {
    businesses: Array.from(businessMap.values()),
    detailsByBusiness,
    lastSyncedAt: syncData.server_time || new Date().toISOString(),
  };
}

export function buildOfflineBatchSaleInput(
  op: PosOfflineOperation,
  baseSnapshot?: PosDataSnapshot | null,
  defaultDeviceId?: string | null
): PosBatchSaleInput {
  if (op.payload.kind !== 'pos_order_create') {
    throw new Error('Operasi bukan pos_order_create.');
  }
  const { businessId, data } = op.payload;
  const biz = baseSnapshot?.businesses.find((b) => b.id === businessId);
  const taxPercent = biz?.tax_enabled ? Number(biz.tax_rate ?? 0) : Number(data.tax_percent ?? 0);
  const taxInclusive = Boolean(biz?.tax_inclusive);

  const computed = computeCartTotals(data.items, data.discount_amount ?? 0, taxPercent, {
    taxInclusive,
  });

  const clientSubtotal = data.client_subtotal ?? computed.subtotal;
  const clientTaxAmount = data.client_tax_amount ?? computed.tax_amount;
  const clientTotalAmount = data.client_total_amount ?? computed.total_amount;

  return {
    client_uuid: ensureValidUuid(data.client_uuid || data.idempotency_key, op.localId),
    device_id: data.device_id ?? defaultDeviceId ?? null,
    business_id: businessId,
    sold_at: data.sold_at || op.createdAt,
    payment_method: data.payment_method === 'cash' ? 'tunai' : data.payment_method,
    customer_name: data.customer_name ?? null,
    discount_amount: data.discount_amount ?? 0,
    paid_amount: data.paid_amount ?? clientTotalAmount,
    client_subtotal: clientSubtotal,
    client_tax_amount: clientTaxAmount,
    client_total_amount: clientTotalAmount,
    notes: data.notes ?? null,
    items: data.items.map((item) => ({
      product_id: item.product_id,
      variant_id: item.variant_id ?? null,
      product_name: item.product_name,
      variant_name: item.variant_name ?? null,
      selling_price: item.selling_price,
      cost_price: item.cost_price,
      quantity: item.quantity,
    })),
  };
}

export function applyPosOfflineOperations(
  base: PosDataSnapshot,
  ops: PosOfflineOperation[]
): PosDataSnapshot {
  if (ops.length === 0) return base;

  const businesses = base.businesses.map((b) => ({ ...b }));
  const detailsByBusiness: Record<number, PosBusinessDetailCache> = {};
  for (const [k, detail] of Object.entries(base.detailsByBusiness)) {
    detailsByBusiness[Number(k)] = {
      products: detail.products.map((p) => ({ ...p })),
      orders: detail.orders.map((o) => ({ ...o, items: [...o.items] })),
      ledger: detail.ledger.map((l) => ({ ...l })),
      auditLogs: detail.auditLogs.map((a) => ({ ...a })),
    };
  }

  let syntheticOrderId = -1;
  let syntheticLedgerId = -1;

  for (const op of ops) {
    if (op.payload.kind === 'pos_order_create') {
      const { businessId, businessName, data } = op.payload;
      const biz = businesses.find((b) => b.id === businessId);
      const detail = (detailsByBusiness[businessId] ??= {
        products: [],
        orders: [],
        ledger: [],
        auditLogs: [],
      });

      const effectiveTaxRate = biz?.tax_enabled ? Number(biz.tax_rate ?? 0) : Number(data.tax_percent ?? 0);
      const totals = computeCartTotals(data.items, data.discount_amount ?? 0, effectiveTaxRate, {
        taxInclusive: Boolean(biz?.tax_inclusive),
      });
      const paidAmount = Math.max(totals.total_amount, Number(data.paid_amount ?? totals.total_amount));
      const normalizedMethod: PosPaymentMethod =
        data.payment_method === 'tunai' ? 'cash' : data.payment_method;
      const changeAmount =
        normalizedMethod === 'cash' ? Math.max(0, Math.round(paidAmount - totals.total_amount)) : 0;

      // Deduct stock optimistically (3 decimal precision)
      for (const item of data.items) {
        const prod = detail.products.find((p) => p.id === item.product_id);
        if (prod && prod.track_stock) {
          prod.stock = Math.max(0, Math.round((prod.stock - item.quantity) * 1000) / 1000);
        }
      }

      const orderId = syntheticOrderId--;
      const orderCode = `OFFLINE-${op.localId.slice(-6).toUpperCase()}`;
      const orderItems: PosOrderItem[] = data.items.map((item, idx) => ({
        id: orderId * 100 - idx,
        pos_order_id: orderId,
        product_id: item.product_id,
        variant_id: item.variant_id ?? null,
        product_name: item.product_name,
        variant_name: item.variant_name ?? null,
        unit_price: item.selling_price,
        cost_price: item.cost_price,
        quantity: item.quantity,
        line_total: Math.round(item.selling_price * item.quantity),
        line_cost: Math.round(item.cost_price * item.quantity),
      }));

      detail.orders.unshift({
        id: orderId,
        order_code: orderCode,
        business_id: businessId,
        business_name: businessName,
        user_id: biz?.user_id ?? 0,
        cashier_name: 'Kasir Offline (Antrean)',
        customer_name: data.customer_name ?? 'Pelanggan Offline',
        payment_method: normalizedMethod,
        payment_status: 'paid',
        subtotal: totals.subtotal,
        discount_amount: totals.discount_amount,
        tax_amount: totals.tax_amount,
        total_amount: totals.total_amount,
        paid_amount: normalizedMethod === 'cash' ? paidAmount : totals.total_amount,
        change_amount: changeAmount,
        qris_reference: null,
        qris_payload: null,
        qris_image_url: null,
        qris_merchant_name: biz?.qris_merchant_name ?? businessName,
        qris_expires_at: null,
        paid_at: data.sold_at || op.createdAt,
        confirmed_by: 'Menunggu Sinkronisasi Batch',
        client_uuid: ensureValidUuid(data.client_uuid || data.idempotency_key, op.localId),
        sold_at: data.sold_at || op.createdAt,
        is_offline_sync: true,
        notes: data.notes ?? null,
        items: orderItems,
        created_at: op.createdAt,
        updated_at: op.createdAt,
      });

      detail.ledger.unshift({
        id: syntheticLedgerId--,
        business_id: businessId,
        user_id: biz?.user_id ?? 0,
        actor_name: 'Kasir Offline',
        type: 'sale',
        amount: totals.total_amount,
        entry_date: (data.sold_at || op.createdAt).slice(0, 10),
        category: 'Penjualan POS (Antrean Offline)',
        notes: `Order ${orderCode} (${normalizedMethod.toUpperCase()})`,
        pos_order_id: orderId,
        created_at: op.createdAt,
      });

      if (biz) {
        biz.cash_balance = Math.round(biz.cash_balance + totals.total_amount);
        biz.monthly_revenue = Math.round(biz.monthly_revenue + totals.total_amount);
        biz.monthly_profit = Math.round(biz.monthly_profit + (totals.total_amount - totals.total_cost));
      }
    } else if (op.payload.kind === 'pos_stock_adjust') {
      const { businessId, productId, newStock } = op.payload;
      const detail = detailsByBusiness[businessId];
      if (detail) {
        const prod = detail.products.find((p) => p.id === productId);
        if (prod) {
          prod.stock = Math.max(0, Math.round(newStock * 1000) / 1000);
        }
      }
    } else if (op.payload.kind === 'pos_ledger_create') {
      const { businessId, data } = op.payload;
      const biz = businesses.find((b) => b.id === businessId);
      const detail = (detailsByBusiness[businessId] ??= {
        products: [],
        orders: [],
        ledger: [],
        auditLogs: [],
      });

      const isCashIn = data.type === 'capital_in' || data.type === 'loan_repayment';
      if (biz) {
        biz.cash_balance = Math.round(biz.cash_balance + (isCashIn ? data.amount : -data.amount));
        if (data.type === 'expense') {
          biz.monthly_expense = Math.round(biz.monthly_expense + data.amount);
          biz.monthly_profit = Math.round(biz.monthly_profit - data.amount);
        } else if (data.type === 'owner_loan') {
          biz.outstanding_loan_balance = Math.round(biz.outstanding_loan_balance + data.amount);
        } else if (data.type === 'loan_repayment') {
          biz.outstanding_loan_balance = Math.max(0, Math.round(biz.outstanding_loan_balance - data.amount));
        }
      }

      detail.ledger.unshift({
        id: syntheticLedgerId--,
        business_id: businessId,
        user_id: biz?.user_id ?? 0,
        actor_name: 'Kasir Offline',
        type: data.type,
        amount: data.amount,
        entry_date: data.entry_date,
        category: `${data.category} (Antrean Offline)`,
        notes: data.notes ?? null,
        created_at: op.createdAt,
      });
    }
  }

  return {
    businesses,
    detailsByBusiness,
    lastSyncedAt: base.lastSyncedAt,
  };
}

function isNetworkLikeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string; response?: { status?: number } };
  if (!e.response && (e.code === 'ERR_NETWORK' || e.code === 'ECONNABORTED')) return true;
  if (typeof e.message === 'string' && /network|failed to fetch|offline|timeout/i.test(e.message)) {
    return !e.response;
  }
  return false;
}

function extractPosSyncError(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { response?: { data?: { message?: string } }; message?: string };
    if (e.response?.data?.message) return e.response.data.message;
    if (e.message) return e.message;
  }
  return 'Gagal menyinkronkan antrean POS.';
}

export async function replayPosOfflineQueue(
  ops: PosOfflineOperation[],
  executors: PosOfflineSyncExecutors,
  options: PosOfflineReplayOptions = {}
): Promise<PosOfflineReplayResult> {
  const remaining: PosOfflineOperation[] = [];
  let syncedCount = 0;
  let failedCount = 0;
  let flaggedCount = 0;
  let abortedByNetwork = false;
  const maxBatchSize = Math.max(1, Math.min(200, options.maxBatchSize ?? 50));

  let i = 0;
  while (i < ops.length) {
    const op = ops[i];
    if (op.status === 'failed') {
      remaining.push(op);
      failedCount += 1;
      i += 1;
      continue;
    }

    if (op.payload.kind === 'pos_order_create') {
      // Group consecutive pending offline sales into a single POST /pos/sales/batch request
      const batchOps: PosOfflineOperation[] = [];
      let cursor = i;
      while (
        cursor < ops.length &&
        batchOps.length < maxBatchSize &&
        ops[cursor].status !== 'failed' &&
        ops[cursor].payload.kind === 'pos_order_create'
      ) {
        batchOps.push(ops[cursor]);
        cursor += 1;
      }

      const batchInputs = batchOps.map((itemOp) => ({
        op: itemOp,
        input: buildOfflineBatchSaleInput(itemOp, options.baseSnapshot, options.deviceId),
      }));

      try {
        const batchResponse = await executors.syncSalesBatch({
          device_id: options.deviceId ?? null,
          sales: batchInputs.map((b) => b.input),
        });

        const resultByUuid = new Map(
          (batchResponse.results ?? [])
            .filter((r) => typeof r.client_uuid === 'string' && r.client_uuid.trim() !== '')
            .map((r) => [r.client_uuid!.trim().toLowerCase(), r])
        );

        for (let bIdx = 0; bIdx < batchInputs.length; bIdx++) {
          const { op: itemOp, input } = batchInputs[bIdx];
          const itemResult =
            resultByUuid.get(input.client_uuid.toLowerCase()) ??
            batchResponse.results?.[bIdx];

          if (!itemResult) {
            failedCount += 1;
            remaining.push({
              ...itemOp,
              status: 'failed',
              errorMessage: 'Server tidak mengembalikan status untuk transaksi ini.',
            });
            continue;
          }

          if (itemResult.status === 'diterima' || itemResult.status === 'sudah_ada') {
            syncedCount += 1;
            if (itemResult.needs_review) {
              flaggedCount += 1;
            }
          } else {
            failedCount += 1;
            remaining.push({
              ...itemOp,
              status: 'failed',
              errorMessage: itemResult.reason || 'Penjualan offline ditolak oleh server.',
            });
          }
        }

        i = cursor;
      } catch (err) {
        if (isNetworkLikeError(err)) {
          abortedByNetwork = true;
          remaining.push(
            ...batchOps.map((itemOp) => ({ ...itemOp, status: 'pending' as const, errorMessage: null })),
            ...ops.slice(cursor)
          );
          break;
        }

        const msg = extractPosSyncError(err);
        for (const itemOp of batchOps) {
          failedCount += 1;
          remaining.push({
            ...itemOp,
            status: 'failed',
            errorMessage: msg,
          });
        }
        i = cursor;
      }
      continue;
    }

    try {
      if (op.payload.kind === 'pos_stock_adjust') {
        await executors.recordStockMovement(op.payload.businessId, {
          product_id: op.payload.productId,
          variant_id: op.payload.variantId ?? null,
          reason: 'penyesuaian',
          actual_stock: op.payload.newStock,
          notes: `Penyesuaian stok offline (${op.payload.productName})`,
        });
      } else if (op.payload.kind === 'pos_ledger_create') {
        await executors.createLedgerEntry(op.payload.businessId, op.payload.data);
      }
      syncedCount += 1;
    } catch (err) {
      if (isNetworkLikeError(err)) {
        abortedByNetwork = true;
        remaining.push({ ...op, status: 'pending', errorMessage: null }, ...ops.slice(i + 1));
        break;
      }
      failedCount += 1;
      remaining.push({
        ...op,
        status: 'failed',
        errorMessage: extractPosSyncError(err),
      });
    }

    i += 1;
  }

  return { remaining, syncedCount, failedCount, flaggedCount, abortedByNetwork };
}

export function computePosAnalytics(
  orders: PosOrder[],
  ledger: BusinessLedgerEntry[],
  todayIso: string
): PosAnalyticsSummary {
  let paidOrdersCount = 0;
  let pendingOrdersCount = 0;
  let cancelledOrdersCount = 0;
  let totalRevenue = 0;
  let totalCogs = 0;
  let todayRevenue = 0;
  let todayOrdersCount = 0;

  const methodTotals: Record<PosPaymentMethod, { count: number; total: number }> = {
    cash: { count: 0, total: 0 },
    qris: { count: 0, total: 0 },
    transfer: { count: 0, total: 0 },
  };

  const productStats = new Map<
    string,
    { key: string; name: string; quantitySold: number; revenue: number; profit: number }
  >();

  for (const order of orders) {
    if (order.payment_status === 'paid') {
      paidOrdersCount += 1;
      totalRevenue += order.total_amount;

      const orderCost = order.items.reduce((acc, it) => acc + (Number(it.line_cost) || 0), 0);
      totalCogs += orderCost;

      const paidDate = (order.paid_at || order.created_at).slice(0, 10);
      if (paidDate === todayIso) {
        todayRevenue += order.total_amount;
        todayOrdersCount += 1;
      }

      if (methodTotals[order.payment_method]) {
        methodTotals[order.payment_method].count += 1;
        methodTotals[order.payment_method].total += order.total_amount;
      }

      for (const item of order.items) {
        const key = item.product_id ? `id:${item.product_id}` : `name:${item.product_name}`;
        const existing = productStats.get(key) ?? {
          key,
          name: item.product_name,
          quantitySold: 0,
          revenue: 0,
          profit: 0,
        };
        existing.quantitySold += item.quantity;
        existing.revenue += item.line_total;
        existing.profit += item.line_total - (Number(item.line_cost) || 0);
        productStats.set(key, existing);
      }
    } else if (order.payment_status === 'pending') {
      pendingOrdersCount += 1;
    } else {
      cancelledOrdersCount += 1;
    }
  }

  let totalBusinessExpense = 0;
  for (const entry of ledger) {
    if (entry.type === 'expense') {
      totalBusinessExpense += entry.amount;
    }
  }

  const grossProfit = Math.round((totalRevenue - totalCogs) * 100) / 100;
  const grossMarginPercent = totalRevenue > 0 ? Math.round((grossProfit / totalRevenue) * 1000) / 10 : 0;
  const netCashflow = Math.round((totalRevenue - totalBusinessExpense) * 100) / 100;

  const methodLabels: Record<PosPaymentMethod, string> = {
    qris: 'QRIS Dinamis',
    cash: 'Tunai',
    transfer: 'Transfer Bank',
  };

  const methodBreakdown = (['qris', 'cash', 'transfer'] as PosPaymentMethod[]).map((method) => {
    const row = methodTotals[method];
    return {
      method,
      label: methodLabels[method],
      count: row.count,
      total: Math.round(row.total * 100) / 100,
      percentage: totalRevenue > 0 ? Math.round((row.total / totalRevenue) * 1000) / 10 : 0,
    };
  });

  const topProducts = Array.from(productStats.values())
    .sort((a, b) => b.revenue - a.revenue || b.quantitySold - a.quantitySold)
    .slice(0, 6);

  return {
    paidOrdersCount,
    pendingOrdersCount,
    cancelledOrdersCount,
    totalRevenue: Math.round(totalRevenue * 100) / 100,
    totalCogs: Math.round(totalCogs * 100) / 100,
    grossProfit,
    grossMarginPercent,
    totalBusinessExpense: Math.round(totalBusinessExpense * 100) / 100,
    netCashflow,
    todayRevenue: Math.round(todayRevenue * 100) / 100,
    todayOrdersCount,
    methodBreakdown,
    topProducts,
  };
}
