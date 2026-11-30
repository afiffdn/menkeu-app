import crypto from 'node:crypto';
import type {
  Business,
  BusinessLedgerEntry,
  BusinessLedgerType,
  BusinessProduct,
  BusinessSummaryOverview,
  PosOrder,
  PosPaymentMethod,
} from '../src/types/finance';
import { computeCartTotals } from '../src/utils/pos';
import { buildDynamicQrisPayload, isInternalBusinessMediaUrl, isSafeHttpUrl } from '../src/utils/qris';
import { createTransaction, DomainError, nextId } from './ledger';
import type {
  BusinessLedgerEntryRecord,
  BusinessProductRecord,
  BusinessRecord,
  DatabaseState,
  PosOrderRecord,
} from './types';

function getUserName(state: DatabaseState, userId: number): string {
  return state.users.find((u) => u.id === userId)?.name ?? 'Pengguna';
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

export function assertBusinessOwner(
  state: DatabaseState,
  currentUserId: number,
  businessId: number
): BusinessRecord {
  const biz = state.businesses.find((b) => b.id === businessId);
  if (!biz) {
    throw new DomainError('Usaha tidak ditemukan.', 404);
  }
  if (biz.user_id !== currentUserId) {
    throw new DomainError('Anda tidak memiliki akses ke usaha ini.', 403);
  }
  return biz;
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
  year?: number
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

  return {
    id: biz.id,
    user_id: biz.user_id,
    owner_name: getUserName(state, biz.user_id),
    name: biz.name,
    category: biz.category,
    description: biz.description,
    currency: biz.currency,
    initial_capital: Number(biz.initial_capital),
    cash_balance: Math.round(Number(biz.cash_balance) * 100) / 100,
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

export function computeUserBusinessOverview(
  state: DatabaseState,
  currentUserId: number,
  month: number,
  year: number
): BusinessSummaryOverview {
  const activeBusinesses = state.businesses.filter(
    (b) => b.user_id === currentUserId && b.is_active
  );
  let totalCash = 0;
  let totalInventory = 0;
  let monthlyRevenue = 0;
  let monthlyProfit = 0;
  let pendingQris = 0;

  for (const b of activeBusinesses) {
    const h = hydrateBusiness(state, b.id, month, year);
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
  }
): Business {
  const name = input.name.trim();
  if (name.length < 2) {
    throw new DomainError('Nama usaha minimal 2 karakter.', 422, { name: ['Nama usaha minimal 2 karakter.'] });
  }
  const initialCapital = Math.max(0, Number(input.initial_capital) || 0);
  const now = new Date().toISOString();
  const today = now.slice(0, 10);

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

  return hydrateBusiness(state, id)!;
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
  const biz = assertBusinessOwner(state, currentUserId, businessId);
  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (trimmed.length < 2) throw new DomainError('Nama usaha minimal 2 karakter.', 422);
    biz.name = trimmed;
  }
  if (input.category !== undefined) biz.category = input.category.trim() || 'Umum';
  if (input.description !== undefined) biz.description = input.description?.trim() || null;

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

  if (input.qris_merchant_name !== undefined) biz.qris_merchant_name = input.qris_merchant_name?.trim() || null;
  if (input.qris_static_payload !== undefined) biz.qris_static_payload = input.qris_static_payload?.trim() || null;
  if (input.is_active !== undefined) biz.is_active = Boolean(input.is_active);

  if (input.clear_qris_image) {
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
  } else if (input.qris_image_url !== undefined) {
    const url = input.qris_image_url?.trim() || null;
    if (url && isInternalBusinessMediaUrl(url) && biz.qris_image_data) {
      // Preserve existing uploaded QRIS photo when internal media URL is echoed back
    } else {
      if (url && !isSafeHttpUrl(url)) {
        throw new DomainError('URL gambar QRIS harus memakai http:// atau https://.', 422);
      }
      biz.qris_image_url = url;
      biz.qris_image_data = null;
      biz.qris_image_mime = null;
      biz.qris_image_token = null;
    }
  }

  biz.updated_at = new Date().toISOString();
  return hydrateBusiness(state, biz.id)!;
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
  assertBusinessOwner(state, currentUserId, businessId);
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
  assertBusinessOwner(state, currentUserId, businessId);
  const product = state.business_products.find(
    (p) => p.id === productId && p.business_id === businessId
  );
  if (!product) throw new DomainError('Produk tidak ditemukan.', 404);

  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (trimmed.length < 2) throw new DomainError('Nama produk minimal 2 karakter.', 422);
    product.name = trimmed;
  }
  if (input.sku !== undefined) product.sku = input.sku?.trim() || null;
  if (input.category !== undefined) product.category = input.category.trim() || 'Umum';
  if (input.selling_price !== undefined) {
    const p = Number(input.selling_price);
    if (!Number.isFinite(p) || p <= 0) throw new DomainError('Harga jual harus > 0.', 422);
    product.selling_price = Math.round(p * 100) / 100;
  }
  if (input.cost_price !== undefined) product.cost_price = Math.max(0, Number(input.cost_price) || 0);
  if (input.stock !== undefined) product.stock = Math.max(0, Math.floor(Number(input.stock) || 0));
  if (input.low_stock_threshold !== undefined) {
    product.low_stock_threshold = Math.max(0, Math.floor(Number(input.low_stock_threshold) || 0));
  }
  if (input.track_stock !== undefined) product.track_stock = Boolean(input.track_stock);
  if (input.is_active !== undefined) product.is_active = Boolean(input.is_active);

  if (input.clear_image) {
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
  } else if (input.image_url !== undefined) {
    const url = input.image_url?.trim() || null;
    if (url && isInternalBusinessMediaUrl(url) && product.image_data) {
      // Preserve existing uploaded product photo when internal media URL is echoed back
    } else {
      if (url && !isSafeHttpUrl(url)) {
        throw new DomainError('URL gambar produk harus http:// atau https://.', 422);
      }
      product.image_url = url;
      product.image_data = null;
      product.image_mime = null;
      product.image_token = null;
    }
  }

  product.updated_at = new Date().toISOString();
  return hydrateBusinessProduct(product);
}

export function deleteBusinessProduct(
  state: DatabaseState,
  currentUserId: number,
  businessId: number,
  productId: number
): void {
  assertBusinessOwner(state, currentUserId, businessId);
  const idx = state.business_products.findIndex(
    (p) => p.id === productId && p.business_id === businessId
  );
  if (idx === -1) throw new DomainError('Produk tidak ditemukan.', 404);
  state.business_products.splice(idx, 1);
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
  const biz = assertBusinessOwner(state, currentUserId, businessId);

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
    const product = state.business_products.find(
      (p) => p.id === Number(row.product_id) && p.business_id === businessId && p.is_active
    );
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
  confirmedBy = 'Konfirmasi Kasir'
): { order: PosOrder; already_paid: boolean } {
  const biz = assertBusinessOwner(state, currentUserId, businessId);
  const order = state.pos_orders.find((o) => o.id === orderId && o.business_id === businessId);
  if (!order) throw new DomainError('Order POS tidak ditemukan.', 404);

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
  return confirmPosOrderPayment(state, order.user_id, order.business_id, order.id, confirmedBy);
}

export function cancelPosOrder(
  state: DatabaseState,
  currentUserId: number,
  businessId: number,
  orderId: number
): PosOrder {
  assertBusinessOwner(state, currentUserId, businessId);
  const order = state.pos_orders.find((o) => o.id === orderId && o.business_id === businessId);
  if (!order) throw new DomainError('Order POS tidak ditemukan.', 404);
  if (order.payment_status === 'paid') {
    throw new DomainError('Order yang sudah lunas tidak dapat dibatalkan.', 422);
  }
  order.payment_status = 'cancelled';
  order.updated_at = new Date().toISOString();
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
  }
): { entry: BusinessLedgerEntry; business: Business } {
  const biz = assertBusinessOwner(state, currentUserId, businessId);
  const amount = Math.round(Number(input.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new DomainError('Nominal harus lebih besar dari Rp0.', 422);
  }

  if ((input.type === 'expense' || input.type === 'profit_withdrawal') && biz.cash_balance < amount) {
    throw new DomainError(
      `Saldo kas usaha "${biz.name}" tidak mencukupi (tersedia ${new Intl.NumberFormat('id-ID').format(biz.cash_balance)}).`,
      422
    );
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
  }

  if (input.type === 'capital_in') {
    biz.cash_balance = Math.round((biz.cash_balance + amount) * 100) / 100;
  } else {
    biz.cash_balance = Math.round((biz.cash_balance - amount) * 100) / 100;
  }
  const nowIso = new Date().toISOString();
  biz.updated_at = nowIso;

  const rec: BusinessLedgerEntryRecord = {
    id: nextId(state, 'business_ledger_entries'),
    business_id: biz.id,
    user_id: currentUserId,
    type: input.type,
    amount,
    entry_date: input.entry_date,
    category: input.category.trim() || (input.type === 'expense' ? 'Operasional' : input.type === 'capital_in' ? 'Tambah Modal' : 'Tarik Laba'),
    notes: input.notes?.trim() || null,
    pos_order_id: null,
    target_account_id: input.account_id ?? null,
    linked_transaction_id: linkedTxId,
    created_at: nowIso,
  };
  state.business_ledger_entries.push(rec);

  return {
    entry: hydrateBusinessLedgerEntry(state, rec),
    business: hydrateBusiness(state, biz.id)!,
  };
}
