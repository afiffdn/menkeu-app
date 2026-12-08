import crypto from 'node:crypto';
import type {
  Business,
  BusinessAuditChangeItem,
  BusinessAuditLog,
  BusinessAuditLogAction,
  BusinessLedgerEntry,
  BusinessLedgerType,
  BusinessProduct,
  BusinessSummaryOverview,
  PosOrder,
  PosPaymentMethod,
} from '../src/types/finance';
import { computeCartTotals } from '../src/utils/pos';
import { buildDynamicQrisPayload, isInternalBusinessMediaUrl, isSafeHttpUrl } from '../src/utils/qris';
import {
  canUseAccount,
  createTransaction,
  DomainError,
  getUserFamilyIds,
  getUserFamilyMembership,
  nextId,
} from './ledger';
import type {
  BusinessAuditLogRecord,
  BusinessLedgerEntryRecord,
  BusinessProductRecord,
  BusinessRecord,
  DatabaseState,
  PosOrderRecord,
} from './types';

function getUserName(state: DatabaseState, userId: number): string {
  return state.users.find((u) => u.id === userId)?.name ?? 'Pengguna';
}

function formatIDRPlain(value: number): string {
  return `Rp${new Intl.NumberFormat('id-ID').format(Math.round(Number(value) || 0))}`;
}

export function resolveBusinessFamilyId(state: DatabaseState, biz: BusinessRecord): number | null {
  if (biz.family_id != null) return biz.family_id;
  return getUserFamilyIds(state, biz.user_id)[0] ?? null;
}

export function canViewBusiness(state: DatabaseState, currentUserId: number, biz: BusinessRecord): boolean {
  if (biz.user_id === currentUserId) return true;
  const famId = resolveBusinessFamilyId(state, biz);
  if (famId == null) return false;
  return getUserFamilyMembership(state, currentUserId, famId) !== null;
}

export function canEditBusiness(state: DatabaseState, currentUserId: number, biz: BusinessRecord): boolean {
  const famId = resolveBusinessFamilyId(state, biz);
  if (famId != null) {
    const membership = getUserFamilyMembership(state, currentUserId, famId);
    if (membership) {
      return membership.role !== 'viewer';
    }
    return biz.user_id === currentUserId;
  }
  return biz.user_id === currentUserId;
}

export function assertBusinessAccess(
  state: DatabaseState,
  currentUserId: number,
  businessId: number,
  mode: 'view' | 'write' = 'view'
): BusinessRecord {
  const biz = state.businesses.find((b) => b.id === businessId);
  if (!biz) {
    throw new DomainError('Usaha tidak ditemukan.', 404);
  }
  if (!canViewBusiness(state, currentUserId, biz)) {
    throw new DomainError('Anda tidak memiliki akses ke usaha ini.', 403);
  }
  if (mode === 'write' && !canEditBusiness(state, currentUserId, biz)) {
    throw new DomainError('Anda tidak memiliki izin untuk mengubah data usaha ini.', 403);
  }
  return biz;
}

export function assertBusinessOwner(
  state: DatabaseState,
  currentUserId: number,
  businessId: number
): BusinessRecord {
  return assertBusinessAccess(state, currentUserId, businessId, 'write');
}

export function hydrateBusinessAuditLog(state: DatabaseState, log: BusinessAuditLogRecord): BusinessAuditLog {
  const biz = state.businesses.find((b) => b.id === log.business_id);
  const famId = biz ? resolveBusinessFamilyId(state, biz) : null;
  const membership = famId != null ? getUserFamilyMembership(state, log.user_id, famId) : null;

  return {
    id: log.id,
    business_id: log.business_id,
    user_id: log.user_id,
    actor_name: getUserName(state, log.user_id),
    actor_relationship: membership?.relationship ?? null,
    action: log.action,
    entity_type: log.entity_type,
    entity_id: log.entity_id,
    summary: log.summary,
    changes: (log.changes ?? []).map((c) => ({ ...c })),
    created_at: log.created_at,
  };
}

export function recordBusinessAuditLog(
  state: DatabaseState,
  biz: BusinessRecord,
  actorUserId: number,
  input: {
    action: BusinessAuditLogAction;
    entity_type: 'business' | 'product' | 'order' | 'ledger';
    entity_id?: number | null;
    summary: string;
    changes?: BusinessAuditChangeItem[];
    notifyOtherMembers?: boolean;
  }
): BusinessAuditLogRecord {
  const nowIso = new Date().toISOString();
  const rec: BusinessAuditLogRecord = {
    id: nextId(state, 'business_audit_logs'),
    business_id: biz.id,
    user_id: actorUserId,
    action: input.action,
    entity_type: input.entity_type,
    entity_id: input.entity_id ?? null,
    summary: input.summary,
    changes: input.changes ?? [],
    created_at: nowIso,
  };
  state.business_audit_logs.push(rec);
  return rec;
}

export function listBusinessAuditLogs(
  state: DatabaseState,
  currentUserId: number,
  businessId: number
): BusinessAuditLog[] {
  assertBusinessAccess(state, currentUserId, businessId, 'view');
  return state.business_audit_logs
    .filter((l) => l.business_id === businessId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
    .map((l) => hydrateBusinessAuditLog(state, l));
}

function parseBase64Image(rawContent: string, mimeType: string): { base64: string; mime: string } {
  const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowedMimes.includes(mimeType)) {
    throw new DomainError('Format gambar harus JPG, PNG, atau WEBP.', 422);
  }
  const stripped = rawContent.includes(',') ? rawContent.split(',', 2)[1] : rawContent;
  const buf = Buffer.from(stripped, 'base64');
  if (!buf.length || buf.length > 1_500_000) {
    throw new DomainError('Ukuran gambar tidak valid atau melebihi batas 1,5 MB.', 422);
  }
  return { base64: stripped, mime: mimeType };
}

export function resolveProductImageUrl(product: BusinessProductRecord): string | null {
  if (product.image_data && product.image_token) {
    return `/api/v1/business-media/products/${product.id}/${product.image_token}`;
  }
  if (product.image_url && isSafeHttpUrl(product.image_url)) {
    return product.image_url;
  }
  return null;
}

export function resolveBusinessQrisImageUrl(biz: BusinessRecord): string | null {
  if (biz.qris_image_data && biz.qris_image_token) {
    return `/api/v1/business-media/businesses/${biz.id}/qris/${biz.qris_image_token}`;
  }
  if (biz.qris_image_url && isSafeHttpUrl(biz.qris_image_url)) {
    return biz.qris_image_url;
  }
  return null;
}

export function hydrateBusinessProduct(rec: BusinessProductRecord): BusinessProduct {
  return {
    id: rec.id,
    business_id: rec.business_id,
    user_id: rec.user_id,
    sku: rec.sku,
    name: rec.name,
    category: rec.category,
    selling_price: Number(rec.selling_price),
    cost_price: Number(rec.cost_price),
    stock: Number(rec.stock),
    low_stock_threshold: Number(rec.low_stock_threshold),
    track_stock: Boolean(rec.track_stock),
    image_url: resolveProductImageUrl(rec),
    is_active: Boolean(rec.is_active),
    created_at: rec.created_at,
    updated_at: rec.updated_at,
  };
}

export function hydratePosOrder(state: DatabaseState, orderId: number): PosOrder | null {
  const order = state.pos_orders.find((o) => o.id === orderId);
  if (!order) return null;
  const biz = state.businesses.find((b) => b.id === order.business_id);
  const items = state.pos_order_items
    .filter((i) => i.pos_order_id === order.id)
    .map((i) => ({ ...i }));

  return {
    id: order.id,
    order_code: order.order_code,
    business_id: order.business_id,
    business_name: biz?.name,
    user_id: order.user_id,
    cashier_name: getUserName(state, order.user_id),
    customer_name: order.customer_name,
    payment_method: order.payment_method,
    payment_status: order.payment_status,
    subtotal: Number(order.subtotal),
    discount_amount: Number(order.discount_amount),
    tax_amount: Number(order.tax_amount),
    total_amount: Number(order.total_amount),
    paid_amount: Number(order.paid_amount),
    change_amount: Number(order.change_amount),
    qris_reference: order.qris_reference,
    qris_payload: order.qris_payload,
    qris_image_url: biz ? resolveBusinessQrisImageUrl(biz) : null,
    qris_merchant_name: biz?.qris_merchant_name || biz?.name || null,
    qris_expires_at: order.qris_expires_at,
    paid_at: order.paid_at,
    confirmed_by: order.confirmed_by,
    notes: order.notes,
    items,
    created_at: order.created_at,
    updated_at: order.updated_at,
  };
}

export function hydrateBusinessLedgerEntry(
  state: DatabaseState,
  entry: BusinessLedgerEntryRecord
): BusinessLedgerEntry {
  const targetAcc = entry.target_account_id
    ? state.accounts.find((a) => a.id === entry.target_account_id)
    : null;
  return {
    id: entry.id,
    business_id: entry.business_id,
    user_id: entry.user_id,
    actor_name: getUserName(state, entry.user_id),
    type: entry.type,
    amount: Number(entry.amount),
    entry_date: entry.entry_date,
    category: entry.category,
    notes: entry.notes,
    pos_order_id: entry.pos_order_id,
    target_account_id: entry.target_account_id,
    target_account_name: targetAcc?.name ?? null,
    linked_transaction_id: entry.linked_transaction_id,
    created_at: entry.created_at,
  };
}

export function hydrateBusiness(
  state: DatabaseState,
  businessId: number,
  month?: number,
  year?: number,
  viewerUserId?: number
): Business | null {
  const biz = state.businesses.find((b) => b.id === businessId);
  if (!biz) return null;

  const products = state.business_products.filter((p) => p.business_id === biz.id && p.is_active);
  const inventoryValue = products.reduce(
    (sum, p) => sum + (p.track_stock ? Math.max(0, p.stock) * Number(p.cost_price) : 0),
    0
  );

  const matchPeriod = (isoDate: string) => {
    if (!month || !year) return true;
    const [y, m] = isoDate.slice(0, 10).split('-').map(Number);
    return y === year && m === month;
  };

  const paidOrders = state.pos_orders.filter(
    (o) =>
      o.business_id === biz.id &&
      o.payment_status === 'paid' &&
      matchPeriod((o.paid_at || o.created_at).slice(0, 10))
  );
  const paidOrderIds = new Set(paidOrders.map((o) => o.id));
  const cogs = state.pos_order_items
    .filter((i) => paidOrderIds.has(i.pos_order_id))
    .reduce((sum, i) => sum + Number(i.line_cost), 0);

  const monthlyRevenue = paidOrders.reduce((sum, o) => sum + Number(o.total_amount), 0);
  const monthlyExpense = state.business_ledger_entries
    .filter((e) => e.business_id === biz.id && e.type === 'expense' && matchPeriod(e.entry_date))
    .reduce((sum, e) => sum + Number(e.amount), 0);

  const pendingQrisCount = state.pos_orders.filter(
    (o) => o.business_id === biz.id && o.payment_method === 'qris' && o.payment_status === 'pending'
  ).length;

  const outstandingLoanBalance = computeOutstandingLoanBalance(state, biz.id);

  return {
    id: biz.id,
    user_id: biz.user_id,
    family_id: resolveBusinessFamilyId(state, biz),
    owner_name: getUserName(state, biz.user_id),
    can_edit: viewerUserId != null ? canEditBusiness(state, viewerUserId, biz) : true,
    name: biz.name,
    category: biz.category,
    description: biz.description,
    currency: biz.currency,
    initial_capital: Number(biz.initial_capital),
    cash_balance: Math.round(Number(biz.cash_balance) * 100) / 100,
    outstanding_loan_balance: outstandingLoanBalance,
    qris_merchant_name: biz.qris_merchant_name,
    qris_static_payload: biz.qris_static_payload,
    qris_image_url: resolveBusinessQrisImageUrl(biz),
    is_active: Boolean(biz.is_active),
    products_count: products.length,
    inventory_value: Math.round(inventoryValue * 100) / 100,
    monthly_revenue: Math.round(monthlyRevenue * 100) / 100,
    monthly_expense: Math.round(monthlyExpense * 100) / 100,
    monthly_profit: Math.round((monthlyRevenue - cogs - monthlyExpense) * 100) / 100,
    pending_qris_count: pendingQrisCount,
    created_at: biz.created_at,
    updated_at: biz.updated_at,
  };
}

export function computeOutstandingLoanBalance(state: DatabaseState, businessId: number): number {
  let borrowed = 0;
  let repaid = 0;
  for (const entry of state.business_ledger_entries) {
    if (entry.business_id !== businessId) continue;
    if (entry.type === 'owner_loan') borrowed += Number(entry.amount) || 0;
    else if (entry.type === 'loan_repayment') repaid += Number(entry.amount) || 0;
  }
  return Math.max(0, Math.round((borrowed - repaid) * 100) / 100);
}

export function computeUserBusinessOverview(
  state: DatabaseState,
  currentUserId: number,
  month: number,
  year: number
): BusinessSummaryOverview {
  const activeBusinesses = state.businesses.filter(
    (b) => b.is_active && canViewBusiness(state, currentUserId, b)
  );
  let totalCash = 0;
  let totalInventory = 0;
  let monthlyRevenue = 0;
  let monthlyProfit = 0;
  let pendingQris = 0;

  for (const b of activeBusinesses) {
    const h = hydrateBusiness(state, b.id, month, year, currentUserId);
    if (!h) continue;
    totalCash += h.cash_balance;
    totalInventory += h.inventory_value;
    monthlyRevenue += h.monthly_revenue;
    monthlyProfit += h.monthly_profit;
    pendingQris += h.pending_qris_count;
  }

  return {
    count: activeBusinesses.length,
    total_cash_balance: Math.round(totalCash * 100) / 100,
    total_inventory_value: Math.round(totalInventory * 100) / 100,
    monthly_revenue: Math.round(monthlyRevenue * 100) / 100,
    monthly_profit: Math.round(monthlyProfit * 100) / 100,
    pending_qris_count: pendingQris,
  };
}

export function createBusiness(
  state: DatabaseState,
  currentUserId: number,
  input: {
    name: string;
    category?: string;
    description?: string | null;
    initial_capital?: number;
    source_account_id?: number | null;
    qris_merchant_name?: string | null;
    qris_static_payload?: string | null;
  },
  opts?: { allowBankAccountLink?: boolean }
): Business {
  const membership = getUserFamilyMembership(state, currentUserId);
  if (membership && membership.role === 'viewer') {
    throw new DomainError('Role Viewer tidak diizinkan membuat unit usaha baru.', 403);
  }

  const name = input.name.trim();
  if (name.length < 2) {
    throw new DomainError('Nama usaha minimal 2 karakter.', 422, { name: ['Nama usaha minimal 2 karakter.'] });
  }
  const initialCapital = Math.max(0, Number(input.initial_capital) || 0);
  const now = new Date().toISOString();
  const today = now.slice(0, 10);

  if (input.source_account_id) {
    if (opts?.allowBankAccountLink === false) {
      throw new DomainError(
        'Token kasir POS tidak diizinkan menghubungkan rekening keuangan pribadi/keluarga.',
        403
      );
    }
    const src = state.accounts.find((a) => a.id === input.source_account_id && !a.deleted_at);
    if (!src) {
      throw new DomainError('Akun sumber modal tidak ditemukan.', 404);
    }
    if (!canUseAccount(state, currentUserId, src)) {
      throw new DomainError('Anda tidak memiliki akses ke akun sumber modal ini.', 403);
    }
  }

  let linkedTxId: number | null = null;
  if (initialCapital > 0 && input.source_account_id) {
    const res = createTransaction(state, currentUserId, {
      type: 'expense',
      category_id: 18,
      account_id: input.source_account_id,
      amount: initialCapital,
      transaction_date: today,
      notes: `Modal awal usaha: ${name}`,
      is_asset_allocation: true,
    });
    linkedTxId = res.transaction.id;
  }

  const id = nextId(state, 'businesses');
  const biz: BusinessRecord = {
    id,
    user_id: currentUserId,
    family_id: membership?.family_id ?? null,
    name,
    category: input.category?.trim() || 'Umum',
    description: input.description?.trim() || null,
    currency: 'IDR',
    initial_capital: initialCapital,
    cash_balance: initialCapital,
    qris_merchant_name: input.qris_merchant_name?.trim() || name.toUpperCase().slice(0, 25),
    qris_static_payload: input.qris_static_payload?.trim() || null,
    qris_image_url: null,
    qris_image_data: null,
    qris_image_mime: null,
    qris_image_token: null,
    is_active: true,
    created_at: now,
    updated_at: now,
  };
  state.businesses.push(biz);

  if (initialCapital > 0) {
    state.business_ledger_entries.push({
      id: nextId(state, 'business_ledger_entries'),
      business_id: id,
      user_id: currentUserId,
      type: 'capital_in',
      amount: initialCapital,
      entry_date: today,
      category: 'Modal Awal',
      notes: `Modal awal ${name}`,
      pos_order_id: null,
      target_account_id: input.source_account_id ?? null,
      linked_transaction_id: linkedTxId,
      created_at: now,
    });
  }

  recordBusinessAuditLog(state, biz, currentUserId, {
    action: 'business_created',
    entity_type: 'business',
    entity_id: id,
    summary: `Membuat unit usaha baru "${biz.name}"${initialCapital > 0 ? ` dengan modal awal ${formatIDRPlain(initialCapital)}` : ''}`,
    changes: [
      { field: 'name', label: 'Nama Usaha', from: null, to: biz.name },
      { field: 'category', label: 'Kategori', from: null, to: biz.category },
      ...(initialCapital > 0
        ? [{ field: 'initial_capital', label: 'Modal Awal', from: null, to: formatIDRPlain(initialCapital) }]
        : []),
    ],
  });

  return hydrateBusiness(state, id, undefined, undefined, currentUserId)!;
}

export function updateBusiness(
  state: DatabaseState,
  currentUserId: number,
  businessId: number,
  input: {
    name?: string;
    category?: string;
    description?: string | null;
    initial_capital?: number;
    qris_merchant_name?: string | null;
    qris_static_payload?: string | null;
    qris_image_url?: string | null;
    qris_image_base64?: string | null;
    qris_image_mime?: string | null;
    clear_qris_image?: boolean;
    is_active?: boolean;
  }
): Business {
  const biz = assertBusinessAccess(state, currentUserId, businessId, 'write');
  const changes: BusinessAuditChangeItem[] = [];

  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (trimmed.length < 2) throw new DomainError('Nama usaha minimal 2 karakter.', 422);
    if (trimmed !== biz.name) {
      changes.push({ field: 'name', label: 'Nama Usaha', from: biz.name, to: trimmed });
      biz.name = trimmed;
    }
  }
  if (input.category !== undefined) {
    const nextCat = input.category.trim() || 'Umum';
    if (nextCat !== biz.category) {
      changes.push({ field: 'category', label: 'Kategori', from: biz.category, to: nextCat });
      biz.category = nextCat;
    }
  }
  if (input.description !== undefined) {
    const nextDesc = input.description?.trim() || null;
    if (nextDesc !== (biz.description ?? null)) {
      changes.push({
        field: 'description',
        label: 'Deskripsi',
        from: biz.description ?? 'Kosong',
        to: nextDesc ?? 'Kosong',
      });
      biz.description = nextDesc;
    }
  }

  if (input.initial_capital !== undefined) {
    const rawCap = Number(input.initial_capital);
    if (!Number.isFinite(rawCap) || rawCap < 0) {
      throw new DomainError('Modal awal usaha tidak boleh bernilai negatif.', 422, {
        initial_capital: ['Modal awal usaha minimal Rp0.'],
      });
    }
    const nextCapital = Math.round(rawCap * 100) / 100;
    const prevCapital = Number(biz.initial_capital) || 0;
    const delta = Math.round((nextCapital - prevCapital) * 100) / 100;

    if (delta !== 0) {
      const nextCash = Math.round((Number(biz.cash_balance) + delta) * 100) / 100;
      if (nextCash < 0) {
        throw new DomainError(
          'Modal awal tidak dapat diturunkan melebihi sisa kas usaha yang tersedia saat ini.',
          422,
          { initial_capital: ['Saldo kas usaha tidak mencukupi untuk penurunan modal sebesar ini.'] }
        );
      }
      changes.push({
        field: 'initial_capital',
        label: 'Modal Awal',
        from: formatIDRPlain(prevCapital),
        to: formatIDRPlain(nextCapital),
      });
      biz.initial_capital = nextCapital;
      biz.cash_balance = nextCash;

      const unlinkedEntryIdx = state.business_ledger_entries.findIndex(
        (e) =>
          e.business_id === biz.id &&
          e.type === 'capital_in' &&
          e.category === 'Modal Awal' &&
          !e.linked_transaction_id
      );

      if (unlinkedEntryIdx !== -1) {
        if (nextCapital === 0) {
          state.business_ledger_entries.splice(unlinkedEntryIdx, 1);
        } else {
          state.business_ledger_entries[unlinkedEntryIdx].amount = nextCapital;
          state.business_ledger_entries[unlinkedEntryIdx].notes = `Modal awal ${biz.name} (diatur ulang)`;
        }
      } else if (nextCapital > 0 && prevCapital === 0) {
        const nowIso = new Date().toISOString();
        state.business_ledger_entries.push({
          id: nextId(state, 'business_ledger_entries'),
          business_id: biz.id,
          user_id: currentUserId,
          type: 'capital_in',
          amount: nextCapital,
          entry_date: nowIso.slice(0, 10),
          category: 'Modal Awal',
          notes: `Modal awal ${biz.name}`,
          pos_order_id: null,
          target_account_id: null,
          linked_transaction_id: null,
          created_at: nowIso,
        });
      }
    }
  }

  if (input.qris_merchant_name !== undefined) {
    const nextMerchant = input.qris_merchant_name?.trim() || null;
    if (nextMerchant !== (biz.qris_merchant_name ?? null)) {
      changes.push({
        field: 'qris_merchant_name',
        label: 'Nama Merchant QRIS',
        from: biz.qris_merchant_name ?? 'Kosong',
        to: nextMerchant ?? 'Kosong',
      });
      biz.qris_merchant_name = nextMerchant;
    }
  }
  if (input.qris_static_payload !== undefined) {
    const nextPayload = input.qris_static_payload?.trim() || null;
    if (nextPayload !== (biz.qris_static_payload ?? null)) {
      changes.push({
        field: 'qris_static_payload',
        label: 'Payload QRIS Statis',
        from: biz.qris_static_payload ? 'Terisi' : 'Kosong',
        to: nextPayload ? 'Diperbarui' : 'Dihapus',
      });
      biz.qris_static_payload = nextPayload;
    }
  }
  if (input.is_active !== undefined && Boolean(input.is_active) !== Boolean(biz.is_active)) {
    changes.push({
      field: 'is_active',
      label: 'Status Usaha',
      from: biz.is_active ? 'Aktif' : 'Nonaktif',
      to: input.is_active ? 'Aktif' : 'Nonaktif',
    });
    biz.is_active = Boolean(input.is_active);
  }

  if (input.clear_qris_image) {
    if (biz.qris_image_data || biz.qris_image_url) {
      changes.push({ field: 'qris_image', label: 'Gambar QRIS', from: 'Ada gambar', to: 'Dihapus' });
    }
    biz.qris_image_url = null;
    biz.qris_image_data = null;
    biz.qris_image_mime = null;
    biz.qris_image_token = null;
  } else if (input.qris_image_base64 && input.qris_image_mime) {
    const parsed = parseBase64Image(input.qris_image_base64, input.qris_image_mime);
    biz.qris_image_data = parsed.base64;
    biz.qris_image_mime = parsed.mime;
    biz.qris_image_token = crypto.randomBytes(16).toString('hex');
    biz.qris_image_url = null;
    changes.push({ field: 'qris_image', label: 'Gambar QRIS', from: null, to: 'Upload gambar QRIS baru' });
  } else if (input.qris_image_url !== undefined) {
    const url = input.qris_image_url?.trim() || null;
    if (url && isInternalBusinessMediaUrl(url) && biz.qris_image_data) {
      // Preserve existing uploaded QRIS photo when internal media URL is echoed back
    } else {
      if (url && !isSafeHttpUrl(url)) {
        throw new DomainError('URL gambar QRIS harus memakai http:// atau https://.', 422);
      }
      if (url !== (biz.qris_image_url ?? null)) {
        changes.push({
          field: 'qris_image',
          label: 'Gambar QRIS',
          from: biz.qris_image_url || (biz.qris_image_data ? 'Foto terunggah' : 'Kosong'),
          to: url || 'Kosong',
        });
      }
      biz.qris_image_url = url;
      biz.qris_image_data = null;
      biz.qris_image_mime = null;
      biz.qris_image_token = null;
    }
  }

  biz.updated_at = new Date().toISOString();

  if (changes.length > 0) {
    const summaryLabels = changes.map((c) => c.label).join(', ');
    recordBusinessAuditLog(state, biz, currentUserId, {
      action: 'business_updated',
      entity_type: 'business',
      entity_id: biz.id,
      summary: `Memperbarui profil/pengaturan usaha (${summaryLabels})`,
      changes,
    });
  }

  return hydrateBusiness(state, biz.id, undefined, undefined, currentUserId)!;
}

export function deactivateBusiness(
  state: DatabaseState,
  currentUserId: number,
  businessId: number
): void {
  const biz = assertBusinessAccess(state, currentUserId, businessId, 'write');
  if (biz.is_active) {
    biz.is_active = false;
    biz.updated_at = new Date().toISOString();
    recordBusinessAuditLog(state, biz, currentUserId, {
      action: 'business_deactivated',
      entity_type: 'business',
      entity_id: biz.id,
      summary: `Menonaktifkan unit usaha "${biz.name}"`,
      changes: [{ field: 'is_active', label: 'Status Usaha', from: 'Aktif', to: 'Nonaktif' }],
    });
  }
}

export function deleteBusiness(
  state: DatabaseState,
  currentUserId: number,
  businessId: number
): void {
  assertBusinessAccess(state, currentUserId, businessId, 'write');

  const orderIds = new Set(
    state.pos_orders.filter((o) => o.business_id === businessId).map((o) => o.id)
  );
  state.pos_order_items = state.pos_order_items.filter((i) => !orderIds.has(i.pos_order_id));
  state.pos_orders = state.pos_orders.filter((o) => o.business_id !== businessId);
  state.business_products = state.business_products.filter((p) => p.business_id !== businessId);
  state.business_ledger_entries = state.business_ledger_entries.filter((e) => e.business_id !== businessId);
  state.business_audit_logs = state.business_audit_logs.filter((l) => l.business_id !== businessId);
  state.businesses = state.businesses.filter((b) => b.id !== businessId);
}

export function createBusinessProduct(
  state: DatabaseState,
  currentUserId: number,
  businessId: number,
  input: {
    name: string;
    sku?: string | null;
    category?: string;
    selling_price: number;
    cost_price?: number;
    stock?: number;
    low_stock_threshold?: number;
    track_stock?: boolean;
    image_url?: string | null;
    image_base64?: string | null;
    image_mime?: string | null;
  }
): BusinessProduct {
  const biz = assertBusinessAccess(state, currentUserId, businessId, 'write');
  const name = input.name.trim();
  if (name.length < 2) {
    throw new DomainError('Nama produk minimal 2 karakter.', 422);
  }
  const sellingPrice = Number(input.selling_price);
  if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) {
    throw new DomainError('Harga jual harus lebih dari 0.', 422);
  }
  const costPrice = Math.max(0, Number(input.cost_price) || 0);
  const stock = Math.max(0, Math.floor(Number(input.stock) || 0));
  const lowThreshold = Math.max(0, Math.floor(Number(input.low_stock_threshold) ?? 5));

  let imageUrl: string | null = null;
  let imageData: string | null = null;
  let imageMime: string | null = null;
  let imageToken: string | null = null;

  if (input.image_base64 && input.image_mime) {
    const parsed = parseBase64Image(input.image_base64, input.image_mime);
    imageData = parsed.base64;
    imageMime = parsed.mime;
    imageToken = crypto.randomBytes(16).toString('hex');
  } else if (input.image_url?.trim()) {
    if (!isSafeHttpUrl(input.image_url)) {
      throw new DomainError('URL gambar produk harus berupa link http:// atau https:// yang valid.', 422);
    }
    imageUrl = input.image_url.trim();
  }

  const now = new Date().toISOString();
  const product: BusinessProductRecord = {
    id: nextId(state, 'business_products'),
    business_id: businessId,
    user_id: currentUserId,
    sku: input.sku?.trim() || null,
    name,
    category: input.category?.trim() || 'Umum',
    selling_price: Math.round(sellingPrice * 100) / 100,
    cost_price: Math.round(costPrice * 100) / 100,
    stock,
    low_stock_threshold: lowThreshold,
    track_stock: input.track_stock !== false,
    image_url: imageUrl,
    image_data: imageData,
    image_mime: imageMime,
    image_token: imageToken,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  state.business_products.push(product);

  recordBusinessAuditLog(state, biz, currentUserId, {
    action: 'product_created',
    entity_type: 'product',
    entity_id: product.id,
    summary: `Menambahkan produk "${product.name}" (Harga ${formatIDRPlain(product.selling_price)}, Stok ${product.track_stock ? product.stock : 'Tak Terbatas'})`,
    changes: [
      { field: 'name', label: 'Produk', from: null, to: product.name },
      { field: 'selling_price', label: 'Harga Jual', from: null, to: formatIDRPlain(product.selling_price) },
      { field: 'stock', label: 'Stok Awal', from: null, to: product.track_stock ? String(product.stock) : 'Tanpa batas' },
    ],
  });

  return hydrateBusinessProduct(product);
}

export function updateBusinessProduct(
  state: DatabaseState,
  currentUserId: number,
  businessId: number,
  productId: number,
  input: {
    name?: string;
    sku?: string | null;
    category?: string;
    selling_price?: number;
    cost_price?: number;
    stock?: number;
    low_stock_threshold?: number;
    track_stock?: boolean;
    image_url?: string | null;
    image_base64?: string | null;
    image_mime?: string | null;
    clear_image?: boolean;
    is_active?: boolean;
  }
): BusinessProduct {
  const biz = assertBusinessAccess(state, currentUserId, businessId, 'write');
  const product = state.business_products.find((p) => p.id === productId);
  if (!product) throw new DomainError('Produk tidak ditemukan.', 404);
  if (product.business_id !== businessId) {
    throw new DomainError('Produk tidak dimiliki oleh usaha ini.', 403);
  }

  const changes: BusinessAuditChangeItem[] = [];
  const prevName = product.name;

  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (trimmed.length < 2) throw new DomainError('Nama produk minimal 2 karakter.', 422);
    if (trimmed !== product.name) {
      changes.push({ field: 'name', label: 'Nama Produk', from: product.name, to: trimmed });
      product.name = trimmed;
    }
  }
  if (input.sku !== undefined) {
    const nextSku = input.sku?.trim() || null;
    if (nextSku !== (product.sku ?? null)) {
      changes.push({ field: 'sku', label: 'Kode SKU', from: product.sku ?? '-', to: nextSku ?? '-' });
      product.sku = nextSku;
    }
  }
  if (input.category !== undefined) {
    const nextCat = input.category.trim() || 'Umum';
    if (nextCat !== product.category) {
      changes.push({ field: 'category', label: 'Kategori', from: product.category, to: nextCat });
      product.category = nextCat;
    }
  }
  if (input.selling_price !== undefined) {
    const p = Number(input.selling_price);
    if (!Number.isFinite(p) || p <= 0) throw new DomainError('Harga jual harus > 0.', 422);
    const nextPrice = Math.round(p * 100) / 100;
    if (nextPrice !== Number(product.selling_price)) {
      changes.push({
        field: 'selling_price',
        label: 'Harga Jual',
        from: formatIDRPlain(product.selling_price),
        to: formatIDRPlain(nextPrice),
      });
      product.selling_price = nextPrice;
    }
  }
  if (input.cost_price !== undefined) {
    const nextCost = Math.round(Math.max(0, Number(input.cost_price) || 0) * 100) / 100;
    if (nextCost !== Number(product.cost_price)) {
      changes.push({
        field: 'cost_price',
        label: 'Harga Modal (HPP)',
        from: formatIDRPlain(product.cost_price),
        to: formatIDRPlain(nextCost),
      });
      product.cost_price = nextCost;
    }
  }
  if (input.stock !== undefined) {
    const nextStock = Math.max(0, Math.floor(Number(input.stock) || 0));
    if (nextStock !== Number(product.stock)) {
      changes.push({
        field: 'stock',
        label: 'Stok',
        from: String(product.stock),
        to: String(nextStock),
      });
      product.stock = nextStock;
    }
  }
  if (input.low_stock_threshold !== undefined) {
    const nextThresh = Math.max(0, Math.floor(Number(input.low_stock_threshold) || 0));
    if (nextThresh !== Number(product.low_stock_threshold)) {
      changes.push({
        field: 'low_stock_threshold',
        label: 'Batas Stok Minimum',
        from: String(product.low_stock_threshold),
        to: String(nextThresh),
      });
      product.low_stock_threshold = nextThresh;
    }
  }
  if (input.track_stock !== undefined && Boolean(input.track_stock) !== Boolean(product.track_stock)) {
    changes.push({
      field: 'track_stock',
      label: 'Lacak Stok',
      from: product.track_stock ? 'Ya' : 'Tidak',
      to: input.track_stock ? 'Ya' : 'Tidak',
    });
    product.track_stock = Boolean(input.track_stock);
  }
  if (input.is_active !== undefined && Boolean(input.is_active) !== Boolean(product.is_active)) {
    changes.push({
      field: 'is_active',
      label: 'Status Produk',
      from: product.is_active ? 'Aktif' : 'Nonaktif',
      to: input.is_active ? 'Aktif' : 'Nonaktif',
    });
    product.is_active = Boolean(input.is_active);
  }

  if (input.clear_image) {
    if (product.image_data || product.image_url) {
      changes.push({ field: 'image', label: 'Foto Produk', from: 'Ada foto', to: 'Dihapus' });
    }
    product.image_url = null;
    product.image_data = null;
    product.image_mime = null;
    product.image_token = null;
  } else if (input.image_base64 && input.image_mime) {
    const parsed = parseBase64Image(input.image_base64, input.image_mime);
    product.image_data = parsed.base64;
    product.image_mime = parsed.mime;
    product.image_token = crypto.randomBytes(16).toString('hex');
    product.image_url = null;
    changes.push({ field: 'image', label: 'Foto Produk', from: null, to: 'Foto baru diunggah' });
  } else if (input.image_url !== undefined) {
    const url = input.image_url?.trim() || null;
    if (url && isInternalBusinessMediaUrl(url) && product.image_data) {
      // Preserve existing uploaded product photo when internal media URL is echoed back
    } else {
      if (url && !isSafeHttpUrl(url)) {
        throw new DomainError('URL gambar produk harus http:// atau https://.', 422);
      }
      if (url !== (product.image_url ?? null)) {
        changes.push({
          field: 'image',
          label: 'Foto Produk',
          from: product.image_url || (product.image_data ? 'Foto terunggah' : 'Kosong'),
          to: url || 'Kosong',
        });
      }
      product.image_url = url;
      product.image_data = null;
      product.image_mime = null;
      product.image_token = null;
    }
  }

  product.updated_at = new Date().toISOString();

  if (changes.length > 0) {
    const onlyStock = changes.length === 1 && changes[0].field === 'stock';
    recordBusinessAuditLog(state, biz, currentUserId, {
      action: onlyStock ? 'stock_adjusted' : 'product_updated',
      entity_type: 'product',
      entity_id: product.id,
      summary: onlyStock
        ? `Menyesuaikan stok "${product.name}" dari ${changes[0].from} menjadi ${changes[0].to}`
        : `Memperbarui produk "${prevName}" (${changes.map((c) => c.label).join(', ')})`,
      changes,
    });
  }

  return hydrateBusinessProduct(product);
}

export function deleteBusinessProduct(
  state: DatabaseState,
  currentUserId: number,
  businessId: number,
  productId: number
): void {
  const biz = assertBusinessAccess(state, currentUserId, businessId, 'write');
  const idx = state.business_products.findIndex((p) => p.id === productId);
  if (idx === -1) throw new DomainError('Produk tidak ditemukan.', 404);
  if (state.business_products[idx].business_id !== businessId) {
    throw new DomainError('Produk tidak dimiliki oleh usaha ini.', 403);
  }
  const removed = state.business_products[idx];
  state.business_products.splice(idx, 1);

  recordBusinessAuditLog(state, biz, currentUserId, {
    action: 'product_deleted',
    entity_type: 'product',
    entity_id: removed.id,
    summary: `Menghapus produk "${removed.name}" (Harga ${formatIDRPlain(removed.selling_price)}, Sisa stok ${removed.stock})`,
    changes: [
      { field: 'name', label: 'Produk Dihapus', from: removed.name, to: null },
      { field: 'selling_price', label: 'Harga Jual', from: formatIDRPlain(removed.selling_price), to: null },
    ],
  });
}

export function createPosOrder(
  state: DatabaseState,
  currentUserId: number,
  businessId: number,
  input: {
    items: Array<{ product_id: number; quantity: number }>;
    payment_method: PosPaymentMethod;
    customer_name?: string | null;
    discount_amount?: number;
    tax_percent?: number;
    paid_amount?: number;
    notes?: string | null;
    idempotency_key?: string | null;
  }
): { order: PosOrder; deduplicated: boolean } {
  const biz = assertBusinessAccess(state, currentUserId, businessId, 'write');

  const idemKey = input.idempotency_key?.trim() || null;
  if (idemKey) {
    const existing = state.pos_orders.find(
      (o) => o.business_id === businessId && o.idempotency_key === idemKey
    );
    if (existing) {
      return { order: hydratePosOrder(state, existing.id)!, deduplicated: true };
    }
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new DomainError('Keranjang POS masih kosong.', 422);
  }

  const resolvedLines: Array<{
    product: BusinessProductRecord;
    quantity: number;
    line_total: number;
    line_cost: number;
  }> = [];

  for (const row of input.items) {
    const qty = Math.floor(Number(row.quantity) || 0);
    if (qty <= 0) {
      throw new DomainError('Jumlah item minimal 1.', 422);
    }
    const rawProduct = state.business_products.find((p) => p.id === Number(row.product_id));
    if (rawProduct && rawProduct.business_id !== businessId) {
      throw new DomainError('Produk tidak dimiliki oleh usaha ini.', 403);
    }
    const product = rawProduct && rawProduct.business_id === businessId && rawProduct.is_active ? rawProduct : null;
    if (!product) {
      throw new DomainError('Salah satu produk tidak ditemukan atau nonaktif.', 404);
    }
    if (product.track_stock && product.stock < qty) {
      throw new DomainError(
        `Stok "${product.name}" tidak mencukupi (tersisa ${product.stock}).`,
        422
      );
    }
    resolvedLines.push({
      product,
      quantity: qty,
      line_total: Math.round(product.selling_price * qty * 100) / 100,
      line_cost: Math.round(product.cost_price * qty * 100) / 100,
    });
  }

  const totals = computeCartTotals(
    resolvedLines.map((l) => ({
      product_id: l.product.id,
      selling_price: l.product.selling_price,
      cost_price: l.product.cost_price,
      quantity: l.quantity,
    })),
    input.discount_amount ?? 0,
    input.tax_percent ?? 0
  );

  if (totals.total_amount <= 0) {
    throw new DomainError('Total tagihan harus lebih besar dari Rp0.', 422);
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const orderId = nextId(state, 'pos_orders');
  const ym = nowIso.slice(0, 7).replace('-', '');
  const orderCode = `POS-${ym}-${String(orderId).padStart(3, '0')}`;

  const isQris = input.payment_method === 'qris';
  let paidAmount = totals.total_amount;
  let changeAmount = 0;

  if (input.payment_method === 'cash') {
    const tendered = input.paid_amount !== undefined ? Number(input.paid_amount) : totals.total_amount;
    if (!Number.isFinite(tendered) || tendered < totals.total_amount) {
      throw new DomainError('Uang tunai yang diterima kurang dari total tagihan.', 422);
    }
    paidAmount = Math.round(tendered * 100) / 100;
    changeAmount = Math.round((paidAmount - totals.total_amount) * 100) / 100;
  } else if (isQris) {
    paidAmount = 0;
  }

  const qrisRef = isQris ? `QRIS-${orderCode}` : null;
  const qrisPayload = isQris
    ? buildDynamicQrisPayload({
        staticPayload: biz.qris_static_payload,
        merchantName: biz.qris_merchant_name || biz.name,
        amount: totals.total_amount,
        referenceCode: qrisRef!,
      }).payload
    : null;

  const order: PosOrderRecord = {
    id: orderId,
    order_code: orderCode,
    business_id: businessId,
    user_id: currentUserId,
    customer_name: input.customer_name?.trim() || 'Pelanggan Umum',
    payment_method: input.payment_method,
    payment_status: isQris ? 'pending' : 'paid',
    subtotal: totals.subtotal,
    discount_amount: totals.discount_amount,
    tax_amount: totals.tax_amount,
    total_amount: totals.total_amount,
    paid_amount: paidAmount,
    change_amount: changeAmount,
    qris_reference: qrisRef,
    qris_payload: qrisPayload,
    qris_expires_at: isQris ? new Date(now.getTime() + 15 * 60_000).toISOString() : null,
    paid_at: isQris ? null : nowIso,
    confirmed_by: isQris ? null : 'Kasir POS',
    notes: input.notes?.trim() || null,
    idempotency_key: idemKey,
    created_at: nowIso,
    updated_at: nowIso,
  };
  state.pos_orders.push(order);

  for (const line of resolvedLines) {
    state.pos_order_items.push({
      id: nextId(state, 'pos_order_items'),
      pos_order_id: orderId,
      product_id: line.product.id,
      product_name: line.product.name,
      unit_price: line.product.selling_price,
      cost_price: line.product.cost_price,
      quantity: line.quantity,
      line_total: line.line_total,
      line_cost: line.line_cost,
    });
  }

  if (!isQris) {
    finalizeOrderSettlement(state, biz, order, 'Kasir POS');
  }

  const methodLabel =
    input.payment_method === 'qris' ? 'QRIS' : input.payment_method === 'transfer' ? 'Transfer' : 'Tunai';
  const itemsPreview = resolvedLines.map((l) => `${l.quantity}x ${l.product.name}`).join(', ');
  recordBusinessAuditLog(state, biz, currentUserId, {
    action: isQris ? 'pos_order_created' : 'pos_order_paid',
    entity_type: 'order',
    entity_id: order.id,
    summary: isQris
      ? `Membuat tagihan QRIS ${order.order_code} sebesar ${formatIDRPlain(order.total_amount)} (${itemsPreview})`
      : `Menyelesaikan transaksi ${order.order_code} (${methodLabel}) sebesar ${formatIDRPlain(order.total_amount)}`,
    changes: [
      { field: 'order_code', label: 'Kode Order', from: null, to: order.order_code },
      { field: 'total_amount', label: 'Total Tagihan', from: null, to: formatIDRPlain(order.total_amount) },
      { field: 'payment_method', label: 'Metode', from: null, to: methodLabel },
    ],
  });

  return { order: hydratePosOrder(state, orderId)!, deduplicated: false };
}

function finalizeOrderSettlement(
  state: DatabaseState,
  biz: BusinessRecord,
  order: PosOrderRecord,
  confirmedBy: string
): void {
  const nowIso = new Date().toISOString();
  const items = state.pos_order_items.filter((i) => i.pos_order_id === order.id);

  for (const item of items) {
    if (!item.product_id) continue;
    const product = state.business_products.find((p) => p.id === item.product_id);
    if (product && product.track_stock) {
      product.stock = Math.max(0, product.stock - item.quantity);
      product.updated_at = nowIso;
    }
  }

  order.payment_status = 'paid';
  order.paid_amount = order.total_amount;
  order.paid_at = order.paid_at || nowIso;
  order.confirmed_by = confirmedBy;
  order.updated_at = nowIso;

  biz.cash_balance = Math.round((Number(biz.cash_balance) + Number(order.total_amount)) * 100) / 100;
  biz.updated_at = nowIso;

  const methodLabel =
    order.payment_method === 'qris' ? 'QRIS' : order.payment_method === 'transfer' ? 'Transfer' : 'Tunai';

  state.business_ledger_entries.push({
    id: nextId(state, 'business_ledger_entries'),
    business_id: biz.id,
    user_id: order.user_id,
    type: 'sale',
    amount: order.total_amount,
    entry_date: order.paid_at.slice(0, 10),
    category: 'Penjualan POS',
    notes: `Order ${order.order_code} (${methodLabel})`,
    pos_order_id: order.id,
    target_account_id: null,
    linked_transaction_id: null,
    created_at: nowIso,
  });
}

export function confirmPosOrderPayment(
  state: DatabaseState,
  currentUserId: number,
  businessId: number,
  orderId: number,
  confirmedBy = 'Konfirmasi Kasir',
  bypassAccessCheck = false
): { order: PosOrder; already_paid: boolean } {
  const biz = bypassAccessCheck
    ? state.businesses.find((b) => b.id === businessId)
    : assertBusinessAccess(state, currentUserId, businessId, 'write');
  if (!biz) throw new DomainError('Usaha tidak ditemukan.', 404);

  const order = state.pos_orders.find((o) => o.id === orderId);
  if (!order) throw new DomainError('Order POS tidak ditemukan.', 404);
  if (order.business_id !== businessId) {
    throw new DomainError('Order POS tidak dimiliki oleh usaha ini.', 403);
  }

  if (order.payment_status === 'paid') {
    return { order: hydratePosOrder(state, order.id)!, already_paid: true };
  }
  if (order.payment_status === 'cancelled' || order.payment_status === 'expired') {
    throw new DomainError('Order ini sudah dibatalkan atau kedaluwarsa.', 422);
  }

  const items = state.pos_order_items.filter((i) => i.pos_order_id === order.id);
  for (const item of items) {
    if (!item.product_id) continue;
    const product = state.business_products.find((p) => p.id === item.product_id);
    if (product && product.track_stock && product.stock < item.quantity) {
      throw new DomainError(
        `Stok "${product.name}" tidak mencukupi untuk menyelesaikan order ini (tersisa ${product.stock}).`,
        422
      );
    }
  }

  finalizeOrderSettlement(state, biz, order, confirmedBy);

  recordBusinessAuditLog(state, biz, currentUserId, {
    action: 'pos_order_paid',
    entity_type: 'order',
    entity_id: order.id,
    summary: `Mengonfirmasi pembayaran QRIS ${order.order_code} sebesar ${formatIDRPlain(order.total_amount)} (${confirmedBy})`,
    changes: [
      { field: 'payment_status', label: 'Status Bayar', from: 'Menunggu QRIS', to: 'Lunas' },
      { field: 'total_amount', label: 'Nominal', from: null, to: formatIDRPlain(order.total_amount) },
    ],
  });

  return { order: hydratePosOrder(state, order.id)!, already_paid: false };
}

export function confirmPosOrderByReference(
  state: DatabaseState,
  referenceOrOrderCode: string,
  confirmedBy = 'Webhook QRIS',
  expectedAmount?: number | null
): { order: PosOrder; already_paid: boolean } {
  const order = state.pos_orders.find(
    (o) => o.order_code === referenceOrOrderCode || o.qris_reference === referenceOrOrderCode
  );
  if (!order) {
    throw new DomainError('Referensi order QRIS tidak ditemukan.', 404);
  }
  if (
    expectedAmount !== undefined &&
    expectedAmount !== null &&
    (!Number.isFinite(expectedAmount) || Math.abs(Number(order.total_amount) - expectedAmount) > 0.01)
  ) {
    throw new DomainError('Nominal pembayaran webhook tidak sesuai dengan total tagihan order.', 422);
  }
  return confirmPosOrderPayment(state, order.user_id, order.business_id, order.id, confirmedBy, true);
}

export function cancelPosOrder(
  state: DatabaseState,
  currentUserId: number,
  businessId: number,
  orderId: number
): PosOrder {
  const biz = assertBusinessAccess(state, currentUserId, businessId, 'write');
  const order = state.pos_orders.find((o) => o.id === orderId);
  if (!order) throw new DomainError('Order POS tidak ditemukan.', 404);
  if (order.business_id !== businessId) {
    throw new DomainError('Order POS tidak dimiliki oleh usaha ini.', 403);
  }
  if (order.payment_status === 'paid') {
    throw new DomainError('Order yang sudah lunas tidak dapat dibatalkan.', 422);
  }
  const prevStatus = order.payment_status;
  order.payment_status = 'cancelled';
  order.updated_at = new Date().toISOString();

  if (prevStatus !== 'cancelled') {
    recordBusinessAuditLog(state, biz, currentUserId, {
      action: 'pos_order_cancelled',
      entity_type: 'order',
      entity_id: order.id,
      summary: `Membatalkan order POS ${order.order_code} senilai ${formatIDRPlain(order.total_amount)}`,
      changes: [
        { field: 'payment_status', label: 'Status Order', from: prevStatus, to: 'Dibatalkan' },
      ],
    });
  }

  return hydratePosOrder(state, order.id)!;
}

export function createBusinessLedgerEntry(
  state: DatabaseState,
  currentUserId: number,
  businessId: number,
  input: {
    type: Exclude<BusinessLedgerType, 'sale'>;
    amount: number;
    entry_date: string;
    category: string;
    notes?: string | null;
    account_id?: number | null;
  },
  opts?: { allowBankAccountLink?: boolean }
): { entry: BusinessLedgerEntry; business: Business } {
  const biz = assertBusinessAccess(state, currentUserId, businessId, 'write');
  const validTypes: Array<Exclude<BusinessLedgerType, 'sale'>> = [
    'capital_in',
    'expense',
    'profit_withdrawal',
    'owner_loan',
    'loan_repayment',
  ];
  if (!validTypes.includes(input.type)) {
    throw new DomainError('Jenis mutasi kas usaha tidak valid.', 422);
  }

  const amount = Math.round(Number(input.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new DomainError('Nominal harus lebih besar dari Rp0.', 422);
  }

  if (input.account_id) {
    if (opts?.allowBankAccountLink === false) {
      throw new DomainError(
        'Token kasir POS tidak diizinkan menghubungkan rekening keuangan pribadi/keluarga.',
        403
      );
    }
    const targetAcc = state.accounts.find((a) => a.id === input.account_id && !a.deleted_at);
    if (!targetAcc) {
      throw new DomainError('Akun keuangan tujuan/sumber tidak ditemukan.', 404);
    }
    if (!canUseAccount(state, currentUserId, targetAcc)) {
      throw new DomainError('Anda tidak memiliki akses ke akun keuangan ini.', 403);
    }
  }

  const prevLoan = computeOutstandingLoanBalance(state, biz.id);

  if (
    (input.type === 'expense' || input.type === 'profit_withdrawal' || input.type === 'owner_loan') &&
    biz.cash_balance < amount
  ) {
    throw new DomainError(
      `Saldo kas usaha "${biz.name}" tidak mencukupi (tersedia ${new Intl.NumberFormat('id-ID').format(biz.cash_balance)}).`,
      422
    );
  }

  if (input.type === 'loan_repayment') {
    if (prevLoan <= 0) {
      throw new DomainError('Tidak ada pinjaman/kasbon usaha yang perlu dikembalikan.', 422);
    }
    if (amount > prevLoan) {
      throw new DomainError(
        `Nominal pengembalian melebihi sisa pinjaman (${formatIDRPlain(prevLoan)}).`,
        422
      );
    }
  }

  let linkedTxId: number | null = null;
  if (input.type === 'capital_in' && input.account_id) {
    const res = createTransaction(state, currentUserId, {
      type: 'expense',
      category_id: 18,
      account_id: input.account_id,
      amount,
      transaction_date: input.entry_date,
      notes: `Tambah modal ke ${biz.name}${input.notes ? ` — ${input.notes}` : ''}`,
      is_asset_allocation: true,
    });
    linkedTxId = res.transaction.id;
  } else if (input.type === 'loan_repayment' && input.account_id) {
    const res = createTransaction(state, currentUserId, {
      type: 'expense',
      category_id: 18,
      account_id: input.account_id,
      amount,
      transaction_date: input.entry_date,
      notes: `Kembalikan pinjaman ke ${biz.name}${input.notes ? ` — ${input.notes}` : ''}`,
      is_asset_allocation: true,
    });
    linkedTxId = res.transaction.id;
  } else if (input.type === 'profit_withdrawal' && input.account_id) {
    const res = createTransaction(state, currentUserId, {
      type: 'income',
      category_id: 3,
      account_id: input.account_id,
      amount,
      transaction_date: input.entry_date,
      notes: `Tarik laba dari ${biz.name}${input.notes ? ` — ${input.notes}` : ''}`,
      is_asset_allocation: true,
    });
    linkedTxId = res.transaction.id;
  } else if (input.type === 'owner_loan' && input.account_id) {
    const res = createTransaction(state, currentUserId, {
      type: 'income',
      category_id: 3,
      account_id: input.account_id,
      amount,
      transaction_date: input.entry_date,
      notes: `Pinjam/kasbon dari ${biz.name}${input.notes ? ` — ${input.notes}` : ''}`,
      is_asset_allocation: true,
    });
    linkedTxId = res.transaction.id;
  }

  const prevBalance = Number(biz.cash_balance);
  if (input.type === 'capital_in' || input.type === 'loan_repayment') {
    biz.cash_balance = Math.round((biz.cash_balance + amount) * 100) / 100;
  } else {
    biz.cash_balance = Math.round((biz.cash_balance - amount) * 100) / 100;
  }
  const nowIso = new Date().toISOString();
  biz.updated_at = nowIso;

  const resolvedCategory =
    input.category.trim() ||
    (input.type === 'expense'
      ? 'Operasional'
      : input.type === 'capital_in'
      ? 'Tambah Modal'
      : input.type === 'owner_loan'
      ? 'Pinjam / Kasbon Usaha'
      : input.type === 'loan_repayment'
      ? 'Kembalikan Pinjaman Usaha'
      : 'Tarik Laba');

  const rec: BusinessLedgerEntryRecord = {
    id: nextId(state, 'business_ledger_entries'),
    business_id: biz.id,
    user_id: currentUserId,
    type: input.type,
    amount,
    entry_date: input.entry_date,
    category: resolvedCategory,
    notes: input.notes?.trim() || null,
    pos_order_id: null,
    target_account_id: input.account_id ?? null,
    linked_transaction_id: linkedTxId,
    created_at: nowIso,
  };
  state.business_ledger_entries.push(rec);

  const nextLoan = computeOutstandingLoanBalance(state, biz.id);
  const typeLabel =
    input.type === 'capital_in'
      ? 'Tambah Modal'
      : input.type === 'profit_withdrawal'
      ? 'Tarik Laba'
      : input.type === 'owner_loan'
      ? 'Pinjam / Kasbon'
      : input.type === 'loan_repayment'
      ? 'Kembalikan Pinjaman'
      : 'Biaya Usaha';

  const changes: BusinessAuditChangeItem[] = [
    { field: 'type', label: 'Jenis Mutasi', from: null, to: typeLabel },
    { field: 'amount', label: 'Nominal', from: null, to: formatIDRPlain(amount) },
    {
      field: 'cash_balance',
      label: 'Saldo Kas Usaha',
      from: formatIDRPlain(prevBalance),
      to: formatIDRPlain(biz.cash_balance),
    },
  ];
  if (input.type === 'owner_loan' || input.type === 'loan_repayment') {
    changes.push({
      field: 'outstanding_loan_balance',
      label: 'Sisa Kasbon Usaha',
      from: formatIDRPlain(prevLoan),
      to: formatIDRPlain(nextLoan),
    });
  }

  recordBusinessAuditLog(state, biz, currentUserId, {
    action: 'ledger_entry_created',
    entity_type: 'ledger',
    entity_id: rec.id,
    summary: `Mencatat ${typeLabel} (${resolvedCategory}) sebesar ${formatIDRPlain(amount)}${rec.notes ? ` — ${rec.notes}` : ''}`,
    changes,
  });

  return {
    entry: hydrateBusinessLedgerEntry(state, rec),
    business: hydrateBusiness(state, biz.id, undefined, undefined, currentUserId)!,
  };
}
