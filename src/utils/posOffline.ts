import type {
  Business,
  BusinessAuditLog,
  BusinessLedgerEntry,
  BusinessLedgerType,
  BusinessProduct,
  PosOrder,
  PosOrderItem,
  PosPaymentMethod,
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
          product_name: string;
          selling_price: number;
          cost_price: number;
          quantity: number;
        }>;
        payment_method: Exclude<PosPaymentMethod, 'qris'>;
        customer_name?: string | null;
        discount_amount?: number;
        tax_percent?: number;
        paid_amount?: number;
        notes?: string | null;
        idempotency_key: string;
      };
    }
  | {
      kind: 'pos_stock_adjust';
      businessId: number;
      productId: number;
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
  createOrder: (
    businessId: number,
    payload: {
      items: Array<{ product_id: number; quantity: number }>;
      payment_method: PosPaymentMethod;
      customer_name?: string | null;
      discount_amount?: number;
      tax_percent?: number;
      paid_amount?: number;
      notes?: string | null;
      idempotency_key: string;
    }
  ) => Promise<unknown>;
  updateStock: (businessId: number, productId: number, newStock: number) => Promise<unknown>;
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

export interface PosOfflineReplayResult {
  remaining: PosOfflineOperation[];
  syncedCount: number;
  failedCount: number;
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

      const totals = computeCartTotals(data.items, data.discount_amount ?? 0, data.tax_percent ?? 0);
      const paidAmount = Math.max(totals.total_amount, Number(data.paid_amount ?? totals.total_amount));
      const changeAmount =
        data.payment_method === 'cash' ? Math.max(0, Math.round((paidAmount - totals.total_amount) * 100) / 100) : 0;

      // Deduct stock optimistically
      for (const item of data.items) {
        const prod = detail.products.find((p) => p.id === item.product_id);
        if (prod && prod.track_stock) {
          prod.stock = Math.max(0, prod.stock - item.quantity);
        }
      }

      const orderId = syntheticOrderId--;
      const orderCode = `OFFLINE-${op.localId.slice(-6).toUpperCase()}`;
      const orderItems: PosOrderItem[] = data.items.map((item, idx) => ({
        id: orderId * 100 - idx,
        pos_order_id: orderId,
        product_id: item.product_id,
        product_name: item.product_name,
        unit_price: item.selling_price,
        cost_price: item.cost_price,
        quantity: item.quantity,
        line_total: item.selling_price * item.quantity,
        line_cost: item.cost_price * item.quantity,
      }));

      detail.orders.unshift({
        id: orderId,
        order_code: orderCode,
        business_id: businessId,
        business_name: businessName,
        user_id: biz?.user_id ?? 0,
        cashier_name: 'Kasir Offline (Antrean)',
        customer_name: data.customer_name ?? 'Pelanggan Offline',
        payment_method: data.payment_method,
        payment_status: 'paid',
        subtotal: totals.subtotal,
        discount_amount: totals.discount_amount,
        tax_amount: totals.tax_amount,
        total_amount: totals.total_amount,
        paid_amount: data.payment_method === 'cash' ? paidAmount : totals.total_amount,
        change_amount: changeAmount,
        qris_reference: null,
        qris_payload: null,
        qris_image_url: null,
        qris_merchant_name: biz?.qris_merchant_name ?? businessName,
        qris_expires_at: null,
        paid_at: op.createdAt,
        confirmed_by: 'Menunggu Sinkronisasi',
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
        entry_date: op.createdAt.slice(0, 10),
        category: 'Penjualan POS (Antrean Offline)',
        notes: `Order ${orderCode} (${data.payment_method.toUpperCase()})`,
        pos_order_id: orderId,
        created_at: op.createdAt,
      });

      if (biz) {
        biz.cash_balance = Math.round((biz.cash_balance + totals.total_amount) * 100) / 100;
        biz.monthly_revenue = Math.round((biz.monthly_revenue + totals.total_amount) * 100) / 100;
        biz.monthly_profit = Math.round((biz.monthly_profit + (totals.total_amount - totals.total_cost)) * 100) / 100;
      }
    } else if (op.payload.kind === 'pos_stock_adjust') {
      const { businessId, productId, newStock } = op.payload;
      const detail = detailsByBusiness[businessId];
      if (detail) {
        const prod = detail.products.find((p) => p.id === productId);
        if (prod) {
          prod.stock = Math.max(0, newStock);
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
        biz.cash_balance = Math.round((biz.cash_balance + (isCashIn ? data.amount : -data.amount)) * 100) / 100;
        if (data.type === 'expense') {
          biz.monthly_expense = Math.round((biz.monthly_expense + data.amount) * 100) / 100;
          biz.monthly_profit = Math.round((biz.monthly_profit - data.amount) * 100) / 100;
        } else if (data.type === 'owner_loan') {
          biz.outstanding_loan_balance = Math.round((biz.outstanding_loan_balance + data.amount) * 100) / 100;
        } else if (data.type === 'loan_repayment') {
          biz.outstanding_loan_balance = Math.max(
            0,
            Math.round((biz.outstanding_loan_balance - data.amount) * 100) / 100
          );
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
  executors: PosOfflineSyncExecutors
): Promise<PosOfflineReplayResult> {
  const remaining: PosOfflineOperation[] = [];
  let syncedCount = 0;
  let failedCount = 0;
  let abortedByNetwork = false;

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.status === 'failed') {
      remaining.push(op);
      failedCount += 1;
      continue;
    }

    try {
      if (op.payload.kind === 'pos_order_create') {
        await executors.createOrder(op.payload.businessId, {
          items: op.payload.data.items.map((item) => ({
            product_id: item.product_id,
            quantity: item.quantity,
          })),
          payment_method: op.payload.data.payment_method,
          customer_name: op.payload.data.customer_name,
          discount_amount: op.payload.data.discount_amount,
          tax_percent: op.payload.data.tax_percent,
          paid_amount: op.payload.data.paid_amount,
          notes: op.payload.data.notes,
          idempotency_key: op.payload.data.idempotency_key,
        });
      } else if (op.payload.kind === 'pos_stock_adjust') {
        await executors.updateStock(op.payload.businessId, op.payload.productId, op.payload.newStock);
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
  }

  return { remaining, syncedCount, failedCount, abortedByNetwork };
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
