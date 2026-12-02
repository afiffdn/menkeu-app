import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Building2,
  CheckCircle2,
  Clock,
  Edit3,
  History,
  ImagePlus,
  Minus,
  Package,
  Plus,
  QrCode,
  Receipt,
  Search,
  Settings2,
  ShoppingBag,
  ShoppingCart,
  Store,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { usePeriod } from '../hooks/usePeriod';
import { accountsApi, businessesApi, extractApiError, resolveApiMediaUrl } from '../services/api';
import type {
  Account,
  Business,
  BusinessAuditLog,
  BusinessAuditLogAction,
  BusinessLedgerEntry,
  BusinessLedgerType,
  BusinessProduct,
  PosOrder,
  PosPaymentMethod,
  PosPaymentStatus,
} from '../types/finance';
import { formatDateID, formatDateTimeID, formatIDR } from '../utils/finance';
import { computeCartTotals, computeProductMargin, compressImageFileToBase64 } from '../utils/pos';
import { isInternalBusinessMediaUrl, isSafeHttpUrl } from '../utils/qris';
import { ProductFormModal } from '../components/businesses/ProductFormModal';
import { QrisPaymentModal } from '../components/businesses/QrisPaymentModal';
import { Button, Card, EmptyState, ErrorBanner, Input, Modal, Select, StatCard } from '../components/ui/Primitives';

type ActiveTab = 'pos' | 'products' | 'orders' | 'finance' | 'audit';

interface CartRow {
  product: BusinessProduct;
  quantity: number;
}

const BUSINESS_CATEGORIES = ['Kuliner / F&B', 'Retail / Toko', 'Jasa', 'Online Shop', 'Produksi', 'Lainnya'];

function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function ProductMediaImage({
  src,
  alt,
  fallback,
  className = 'w-full h-full object-cover',
}: {
  src: string | null;
  alt: string;
  fallback: React.ReactNode;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function BusinessesPage() {
  const { user, families } = useAuth();
  const { filters, dataVersion, triggerRefresh } = usePeriod();

  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [selectedBusinessId, setSelectedBusinessId] = useState<number | null>(null);
  const [products, setProducts] = useState<BusinessProduct[]>([]);
  const [orders, setOrders] = useState<PosOrder[]>([]);
  const [ledger, setLedger] = useState<BusinessLedgerEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<BusinessAuditLog[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActorFilter, setAuditActorFilter] = useState<string>('all');

  const [activeTab, setActiveTab] = useState<ActiveTab>('pos');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  // POS Kasir states
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [cart, setCart] = useState<CartRow[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [taxPercent, setTaxPercent] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>('qris');
  const [cashTendered, setCashTendered] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [checkingOut, setCheckingOut] = useState(false);

  // Order filters & active modal order
  const [orderStatusFilter, setOrderStatusFilter] = useState<PosPaymentStatus | 'all'>('all');
  const [activeOrderModal, setActiveOrderModal] = useState<PosOrder | null>(null);

  // Create Business modal
  const [createBizOpen, setCreateBizOpen] = useState(false);
  const [newBizName, setNewBizName] = useState('');
  const [newBizCategory, setNewBizCategory] = useState(BUSINESS_CATEGORIES[0]);
  const [newBizDesc, setNewBizDesc] = useState('');
  const [newBizCapital, setNewBizCapital] = useState('0');
  const [newBizSourceAcc, setNewBizSourceAcc] = useState('');
  const [newBizQrisName, setNewBizQrisName] = useState('');
  const [creatingBiz, setCreatingBiz] = useState(false);

  // Edit Business & Reset Initial Capital modal
  const [editBizOpen, setEditBizOpen] = useState(false);
  const [editBizName, setEditBizName] = useState('');
  const [editBizCategory, setEditBizCategory] = useState(BUSINESS_CATEGORIES[0]);
  const [editBizDesc, setEditBizDesc] = useState('');
  const [editBizCapital, setEditBizCapital] = useState('0');
  const [savingEditBiz, setSavingEditBiz] = useState(false);

  // Delete Business confirmation modal
  const [deleteBizOpen, setDeleteBizOpen] = useState(false);
  const [deletingBiz, setDeletingBiz] = useState(false);

  // Product modal
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<BusinessProduct | null>(null);

  // Business Ledger entry modal
  const [ledgerModalOpen, setLedgerModalOpen] = useState(false);
  const [ledgerType, setLedgerType] = useState<Exclude<BusinessLedgerType, 'sale'>>('expense');
  const [ledgerAmount, setLedgerAmount] = useState('');
  const [ledgerDate, setLedgerDate] = useState(todayISO());
  const [ledgerCategory, setLedgerCategory] = useState('Operasional Bahan');
  const [ledgerAccountId, setLedgerAccountId] = useState('');
  const [ledgerNotes, setLedgerNotes] = useState('');
  const [savingLedger, setSavingLedger] = useState(false);

  // Merchant QRIS Config form
  const [qrisMerchantName, setQrisMerchantName] = useState('');
  const [qrisStaticPayload, setQrisStaticPayload] = useState('');
  const [qrisImageUrl, setQrisImageUrl] = useState('');
  const [qrisImageBase64, setQrisImageBase64] = useState<string | null>(null);
  const [qrisImageMime, setQrisImageMime] = useState<string | null>(null);
  const [savingQrisConfig, setSavingQrisConfig] = useState(false);

  const selectedBusiness = useMemo(
    () => businesses.find((b) => b.id === selectedBusinessId) ?? businesses[0] ?? null,
    [businesses, selectedBusinessId]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [bizList, accList] = await Promise.all([
        businessesApi.list({ month: filters.month, year: filters.year }),
        accountsApi.list('all'),
      ]);
      setBusinesses(bizList);
      setAccounts(accList.filter((a) => a.is_active));

      const targetId =
        selectedBusinessId && bizList.some((b) => b.id === selectedBusinessId)
          ? selectedBusinessId
          : bizList[0]?.id ?? null;

      setSelectedBusinessId(targetId);

      if (targetId) {
        const [prodList, ordList, ledList, logList] = await Promise.all([
          businessesApi.products(targetId),
          businessesApi.orders(targetId),
          businessesApi.ledger(targetId),
          businessesApi.auditLogs(targetId),
        ]);
        setProducts(prodList);
        setOrders(ordList);
        setLedger(ledList);
        setAuditLogs(logList);
      } else {
        setProducts([]);
        setOrders([]);
        setLedger([]);
        setAuditLogs([]);
      }
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [filters.month, filters.year, selectedBusinessId]);

  useEffect(() => {
    loadAll();
  }, [loadAll, dataVersion]);

  useEffect(() => {
    if (!selectedBusiness) return;
    setQrisMerchantName(selectedBusiness.qris_merchant_name || selectedBusiness.name);
    setQrisStaticPayload(selectedBusiness.qris_static_payload || '');
    const imgUrl = selectedBusiness.qris_image_url || '';
    setQrisImageUrl(isInternalBusinessMediaUrl(imgUrl) ? '' : imgUrl);
    setQrisImageBase64(null);
    setQrisImageMime(null);
  }, [selectedBusiness]);

  const reloadSelectedBusinessDetails = async (bizId: number) => {
    const [bizList, prodList, ordList, ledList, logList] = await Promise.all([
      businessesApi.list({ month: filters.month, year: filters.year }),
      businessesApi.products(bizId),
      businessesApi.orders(bizId),
      businessesApi.ledger(bizId),
      businessesApi.auditLogs(bizId),
    ]);
    setBusinesses(bizList);
    setProducts(prodList);
    setOrders(ordList);
    setLedger(ledList);
    setAuditLogs(logList);
  };

  // Category & search filtering for POS
  const activeProducts = useMemo(() => products.filter((p) => p.is_active), [products]);
  const categories = useMemo(() => {
    const set = new Set(activeProducts.map((p) => p.category).filter(Boolean));
    return ['all', ...Array.from(set)];
  }, [activeProducts]);

  const filteredPosProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeProducts.filter((p) => {
      if (selectedCategory !== 'all' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [activeProducts, searchQuery, selectedCategory]);

  const cartTotals = useMemo(
    () =>
      computeCartTotals(
        cart.map((c) => ({
          product_id: c.product.id,
          selling_price: c.product.selling_price,
          cost_price: c.product.cost_price,
          quantity: c.quantity,
        })),
        Number(discountAmount) || 0,
        Number(taxPercent) || 0
      ),
    [cart, discountAmount, taxPercent]
  );

  const cashChange = useMemo(() => {
    const tendered = Number(cashTendered) || 0;
    return Math.max(0, tendered - cartTotals.total_amount);
  }, [cashTendered, cartTotals.total_amount]);

  const addToCart = (product: BusinessProduct) => {
    if (product.track_stock && product.stock <= 0) {
      setError(`Stok "${product.name}" sedang habis.`);
      return;
    }
    setError(null);
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === product.id);
      if (existing) {
        if (product.track_stock && existing.quantity + 1 > product.stock) {
          setError(`Maksimal stok tersedia untuk "${product.name}" adalah ${product.stock}.`);
          return prev;
        }
        return prev.map((c) =>
          c.product.id === product.id ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      return [...prev, { product, quantity: 1 }];
    });
  };

  const updateCartQty = (productId: number, delta: number) => {
    setError(null);
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.product.id !== productId) return c;
          const nextQty = c.quantity + delta;
          if (nextQty <= 0) return null;
          if (c.product.track_stock && nextQty > c.product.stock) {
            setError(`Stok "${c.product.name}" hanya tersisa ${c.product.stock}.`);
            return c;
          }
          return { ...c, quantity: nextQty };
        })
        .filter((c): c is CartRow => Boolean(c))
    );
  };

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBusiness || cart.length === 0) return;
    setError(null);
    setBannerMessage(null);

    const parsedTendered =
      paymentMethod === 'cash'
        ? cashTendered.trim()
          ? Number(cashTendered)
          : cartTotals.total_amount
        : undefined;

    if (paymentMethod === 'cash' && parsedTendered !== undefined && parsedTendered < cartTotals.total_amount) {
      setError('Nominal uang tunai yang diterima kurang dari total tagihan.');
      return;
    }

    setCheckingOut(true);
    try {
      const order = await businessesApi.createOrder(selectedBusiness.id, {
        items: cart.map((c) => ({ product_id: c.product.id, quantity: c.quantity })),
        payment_method: paymentMethod,
        customer_name: customerName.trim() || 'Pelanggan Umum',
        discount_amount: Number(discountAmount) || 0,
        tax_percent: Number(taxPercent) || 0,
        paid_amount: parsedTendered,
        notes: orderNotes.trim() || null,
        idempotency_key: makeIdempotencyKey(),
      });

      setCart([]);
      setCustomerName('');
      setDiscountAmount('0');
      setCashTendered('');
      setOrderNotes('');

      await reloadSelectedBusinessDetails(selectedBusiness.id);
      triggerRefresh();

      setActiveOrderModal(order);
      if (order.payment_status === 'paid') {
        setBannerMessage(`Transaksi ${order.order_code} selesai (${formatIDR(order.total_amount)}).`);
      } else {
        setBannerMessage(`Tagihan QRIS ${order.order_code} dibuat. Silakan scan & konfirmasi.`);
      }
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setCheckingOut(false);
    }
  };

  const handleOrderUpdatedInModal = async (updated: PosOrder) => {
    setActiveOrderModal(updated);
    if (selectedBusiness) {
      await reloadSelectedBusinessDetails(selectedBusiness.id);
      triggerRefresh();
    }
    if (updated.payment_status === 'paid') {
      setBannerMessage(`Pembayaran QRIS ${updated.order_code} terkonfirmasi. Saldo kas usaha bertambah ${formatIDR(updated.total_amount)}.`);
    }
  };

  const handleCreateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newBizName.trim().length < 2) {
      setError('Nama usaha minimal 2 karakter.');
      return;
    }
    setCreatingBiz(true);
    try {
      const created = await businessesApi.create({
        name: newBizName.trim(),
        category: newBizCategory,
        description: newBizDesc.trim() || null,
        initial_capital: Math.max(0, Number(newBizCapital) || 0),
        source_account_id: newBizSourceAcc ? Number(newBizSourceAcc) : null,
        qris_merchant_name: newBizQrisName.trim() || null,
      });
      setCreateBizOpen(false);
      setNewBizName('');
      setNewBizDesc('');
      setNewBizCapital('0');
      setNewBizSourceAcc('');
      setNewBizQrisName('');
      setSelectedBusinessId(created.id);
      setCart([]);
      await loadAll();
      triggerRefresh();
      setBannerMessage(`Usaha "${created.name}" berhasil ditambahkan dan terpisah dari kas rumah tangga.`);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setCreatingBiz(false);
    }
  };

  const openEditBusinessModal = () => {
    if (!selectedBusiness) return;
    setError(null);
    setEditBizName(selectedBusiness.name);
    setEditBizCategory(selectedBusiness.category || BUSINESS_CATEGORIES[0]);
    setEditBizDesc(selectedBusiness.description || '');
    setEditBizCapital(String(selectedBusiness.initial_capital ?? 0));
    setEditBizOpen(true);
  };

  const handleUpdateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBusiness) return;
    setError(null);
    if (editBizName.trim().length < 2) {
      setError('Nama usaha minimal 2 karakter.');
      return;
    }
    const parsedCapital = Number(editBizCapital);
    if (!Number.isFinite(parsedCapital) || parsedCapital < 0) {
      setError('Modal awal usaha minimal Rp0.');
      return;
    }
    setSavingEditBiz(true);
    try {
      const updated = await businessesApi.update(selectedBusiness.id, {
        name: editBizName.trim(),
        category: editBizCategory,
        description: editBizDesc.trim() || null,
        initial_capital: parsedCapital,
      });
      setEditBizOpen(false);
      await loadAll();
      triggerRefresh();
      setBannerMessage(
        `Usaha "${updated.name}" diperbarui. Modal awal: ${formatIDR(updated.initial_capital)} · Kas usaha: ${formatIDR(updated.cash_balance)}.`
      );
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSavingEditBiz(false);
    }
  };

  const handleDeleteBusiness = async () => {
    if (!selectedBusiness) return;
    setError(null);
    setDeletingBiz(true);
    const removedName = selectedBusiness.name;
    try {
      await businessesApi.remove(selectedBusiness.id);
      setDeleteBizOpen(false);
      setEditBizOpen(false);
      setCart([]);
      setSelectedBusinessId(null);
      await loadAll();
      triggerRefresh();
      setBannerMessage(`Usaha "${removedName}" berhasil dihapus permanen.`);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setDeletingBiz(false);
    }
  };

  const handleDeleteProduct = async (prod: BusinessProduct) => {
    if (!selectedBusiness) return;
    try {
      await businessesApi.deleteProduct(selectedBusiness.id, prod.id);
      setCart((prev) => prev.filter((c) => c.product.id !== prod.id));
      await reloadSelectedBusinessDetails(selectedBusiness.id);
      setBannerMessage(`Produk "${prod.name}" berhasil dihapus.`);
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  const handleQuickStockAdjust = async (prod: BusinessProduct, delta: number) => {
    if (!selectedBusiness) return;
    try {
      const nextStock = Math.max(0, prod.stock + delta);
      await businessesApi.updateProduct(selectedBusiness.id, prod.id, { stock: nextStock });
      await reloadSelectedBusinessDetails(selectedBusiness.id);
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  const handleSaveLedgerEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBusiness) return;
    const amt = Number(ledgerAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Nominal harus lebih besar dari Rp0.');
      return;
    }
    setError(null);
    setSavingLedger(true);
    try {
      await businessesApi.createLedgerEntry(selectedBusiness.id, {
        type: ledgerType,
        amount: amt,
        entry_date: ledgerDate,
        category: ledgerCategory.trim() || 'Operasional',
        notes: ledgerNotes.trim() || null,
        account_id: ledgerAccountId ? Number(ledgerAccountId) : null,
      });
      setLedgerModalOpen(false);
      setLedgerAmount('');
      setLedgerNotes('');
      setLedgerAccountId('');
      await reloadSelectedBusinessDetails(selectedBusiness.id);
      triggerRefresh();
      setBannerMessage(
        ledgerType === 'owner_loan'
          ? 'Pinjaman / kasbon dari kas usaha berhasil dicatat.'
          : ledgerType === 'loan_repayment'
          ? 'Pengembalian pinjaman ke kas usaha berhasil dicatat.'
          : 'Catatan keuangan usaha berhasil disimpan.'
      );
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSavingLedger(false);
    }
  };

  const handleQrisFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressImageFileToBase64(file, 640, 0.85);
      setQrisImageBase64(compressed.contentBase64);
      setQrisImageMime(compressed.mimeType);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membaca file QRIS.');
    }
  };

  const handleSaveQrisConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBusiness) return;
    if (qrisImageUrl.trim() && !isSafeHttpUrl(qrisImageUrl.trim())) {
      setError('URL gambar QRIS harus diawali http:// atau https://.');
      return;
    }
    setError(null);
    setSavingQrisConfig(true);
    try {
      const payload: Parameters<typeof businessesApi.update>[1] = {
        qris_merchant_name: qrisMerchantName.trim() || selectedBusiness.name,
        qris_static_payload: qrisStaticPayload.trim() || null,
      };
      if (qrisImageBase64 && qrisImageMime) {
        payload.qris_image_base64 = qrisImageBase64;
        payload.qris_image_mime = qrisImageMime;
      } else if (qrisImageUrl.trim() && !isInternalBusinessMediaUrl(qrisImageUrl.trim())) {
        payload.qris_image_url = qrisImageUrl.trim();
      }
      await businessesApi.update(selectedBusiness.id, payload);
      setQrisImageBase64(null);
      setQrisImageMime(null);
      await reloadSelectedBusinessDetails(selectedBusiness.id);
      setBannerMessage('Pengaturan QRIS Merchant berhasil diperbarui.');
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSavingQrisConfig(false);
    }
  };

  const filteredOrders = useMemo(() => {
    if (orderStatusFilter === 'all') return orders;
    return orders.filter((o) => o.payment_status === orderStatusFilter);
  }, [orders, orderStatusFilter]);

  const totalBusinessWealth = useMemo(
    () => businesses.filter((b) => b.is_active).reduce((sum, b) => sum + b.cash_balance, 0),
    [businesses]
  );

  const canEditSelected = selectedBusiness ? selectedBusiness.can_edit !== false : true;
  const isViewerInFamily = useMemo(() => {
    if (!user || families.length === 0) return false;
    const member = families[0]?.members?.find((m) => m.user_id === user.id);
    return member?.role === 'viewer';
  }, [user, families]);

  const auditActors = useMemo(() => {
    const map = new Map<number, string>();
    for (const log of auditLogs) {
      if (!map.has(log.user_id)) map.set(log.user_id, log.actor_name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [auditLogs]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditActorFilter !== 'all' && String(log.user_id) !== auditActorFilter) return false;
      if (!q) return true;
      return (
        log.actor_name.toLowerCase().includes(q) ||
        log.summary.toLowerCase().includes(q) ||
        log.changes.some((c) => c.label.toLowerCase().includes(q))
      );
    });
  }, [auditLogs, auditActorFilter, auditSearch]);

  const qrisPreviewImage = qrisImageBase64 || resolveApiMediaUrl(selectedBusiness?.qris_image_url);

  return (
    <div className="space-y-6">
      {/* Header + Business Selector + Add Business CTA */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="min-w-0 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Usaha &amp; Kasir POS
            </h1>
            {selectedBusiness && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-50 border border-teal-200 text-[11px] font-semibold text-teal-800">
                <Users className="w-3.5 h-3.5" />
                {`Usaha Pribadi · Pemilik: ${selectedBusiness.owner_name}`}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Kelola kas usaha pribadi Anda secara terpisah dari kas rumah tangga, lengkap dengan catatan perubahan sistem.
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
          <Link
            to="/pos"
            className="h-10 px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 text-xs font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap transition-colors"
          >
            <ShoppingBag className="w-4 h-4" />
            Buka Aplikasi POS
          </Link>
          {businesses.length > 0 && (
            <select
              aria-label="Pilih unit usaha"
              value={selectedBusiness?.id ?? ''}
              onChange={(e) => {
                setSelectedBusinessId(Number(e.target.value));
                setCart([]);
              }}
              className="h-10 px-3 text-xs sm:text-sm font-semibold bg-white border border-slate-200 rounded-lg text-slate-900"
            >
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {formatIDR(b.cash_balance)}
                </option>
              ))}
            </select>
          )}
          {selectedBusiness && canEditSelected && (
            <>
              <Button variant="outline" onClick={openEditBusinessModal}>
                <Settings2 className="w-4 h-4" />
                Atur Usaha &amp; Modal
              </Button>
              <Button
                variant="outline"
                aria-label={`Hapus usaha ${selectedBusiness.name}`}
                onClick={() => {
                  setError(null);
                  setDeleteBizOpen(true);
                }}
                className="text-red-600 border-red-200 hover:bg-red-50"
              >
                <Trash2 className="w-4 h-4" />
                Hapus Usaha
              </Button>
            </>
          )}
          {!isViewerInFamily && (
            <Button onClick={() => setCreateBizOpen(true)}>
              <Plus className="w-4 h-4" />
              Tambah Usaha Baru
            </Button>
          )}
        </div>
      </div>

      {selectedBusiness && !canEditSelected && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
          Anda masuk dengan role <strong>Viewer</strong>. Anda dapat melihat seluruh data dan riwayat perubahan usaha, namun tidak dapat mengubah data.
        </div>
      )}

      {error && <ErrorBanner message={error} onRetry={loadAll} />}

      {bannerMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-900"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{bannerMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {!loading && businesses.length === 0 ? (
        <Card className="p-8">
          <EmptyState
            icon={<Store className="w-6 h-6" />}
            title="Belum ada usaha terdaftar"
            description="Tambahkan usaha pertama Anda kapan saja. Kas, stok produk, transaksi POS, dan konfirmasi QRIS otomatis terpisah dari keuangan rumah tangga, namun tetap terhitung dalam Total Kekayaan Anda."
            actionLabel={isViewerInFamily ? undefined : 'Tambah Usaha Pertama'}
            onAction={isViewerInFamily ? undefined : () => setCreateBizOpen(true)}
          />
        </Card>
      ) : (
        selectedBusiness && (
          <>
            {/* 4 KPI StatCards for Selected Business */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard
                label={`Kas Usaha · ${selectedBusiness.name}`}
                value={formatIDR(selectedBusiness.cash_balance)}
                subtext={`Total semua usaha: ${formatIDR(totalBusinessWealth)}`}
                tone="positive"
              />
              <StatCard
                label="Omzet Bulan Ini"
                value={formatIDR(selectedBusiness.monthly_revenue)}
                subtext={`${selectedBusiness.products_count} produk aktif · Nilai stok ${formatIDR(selectedBusiness.inventory_value)}`}
              />
              <StatCard
                label="Estimasi Laba Bersih"
                value={formatIDR(selectedBusiness.monthly_profit)}
                subtext={`Biaya usaha bulan ini: ${formatIDR(selectedBusiness.monthly_expense)}`}
                tone={selectedBusiness.monthly_profit >= 0 ? 'positive' : 'negative'}
              />
              <StatCard
                label="QRIS Menunggu Konfirmasi"
                value={String(selectedBusiness.pending_qris_count)}
                subtext={
                  selectedBusiness.pending_qris_count > 0
                    ? 'Cek tab Riwayat Order untuk konfirmasi'
                    : 'Semua tagihan QRIS sudah lunas'
                }
                tone={selectedBusiness.pending_qris_count > 0 ? 'warning' : 'neutral'}
              />
            </div>

            {/* Sub-Navigation Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div role="tablist" aria-label="Menu operasional usaha" className="inline-flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl">
                {(
                  [
                    { id: 'pos', label: 'Kasir POS', icon: ShoppingCart },
                    { id: 'products', label: `Katalog Produk (${products.length})`, icon: Package },
                    {
                      id: 'orders',
                      label:
                        selectedBusiness.pending_qris_count > 0
                          ? `Riwayat Order & QRIS (${selectedBusiness.pending_qris_count} Pending)`
                          : 'Riwayat Order & QRIS',
                      icon: QrCode,
                    },
                    { id: 'finance', label: 'Keuangan & Pengaturan QRIS', icon: Settings2 },
                    { id: 'audit', label: `Catatan Perubahan (${auditLogs.length})`, icon: History },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {canEditSelected && (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditingProduct(null);
                      setProductModalOpen(true);
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Produk
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setLedgerType('expense');
                      setLedgerCategory('Operasional & Bahan');
                      setLedgerModalOpen(true);
                    }}
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    Catat Biaya / Tarik Laba
                  </Button>
                </div>
              )}
            </div>

            {/* TAB 1: KASIR POS */}
            {activeTab === 'pos' && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                {/* Product Visual Grid */}
                <div className="xl:col-span-7 2xl:col-span-8 space-y-4">
                  <Card className="p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        aria-label="Cari produk POS"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Cari nama produk atau kode SKU..."
                        className="w-full h-9 pl-9 pr-3 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                      {categories.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setSelectedCategory(cat)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                            selectedCategory === cat
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {cat === 'all' ? 'Semua' : cat}
                        </button>
                      ))}
                    </div>
                  </Card>

                  {filteredPosProducts.length === 0 ? (
                    <Card className="p-8">
                      <EmptyState
                        icon={<ShoppingBag className="w-5 h-5" />}
                        title="Belum ada produk di etalase"
                        description="Tambahkan produk lengkap dengan gambar dan harga jual agar langsung tampil di kasir POS."
                        actionLabel={canEditSelected ? 'Tambah Produk Pertama' : undefined}
                        onAction={
                          canEditSelected
                            ? () => {
                                setEditingProduct(null);
                                setProductModalOpen(true);
                              }
                            : undefined
                        }
                      />
                    </Card>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                      {filteredPosProducts.map((prod) => {
                        const imgSrc = resolveApiMediaUrl(prod.image_url);
                        const outOfStock = prod.track_stock && prod.stock <= 0;
                        const lowStock = prod.track_stock && prod.stock > 0 && prod.stock <= prod.low_stock_threshold;
                        const inCart = cart.find((c) => c.product.id === prod.id)?.quantity ?? 0;

                        return (
                          <Card
                            key={prod.id}
                            className={`overflow-hidden flex flex-col justify-between transition-shadow hover:shadow-md ${
                              outOfStock ? 'opacity-65' : ''
                            }`}
                          >
                            <div>
                              <div className="relative aspect-[4/3] bg-slate-100 overflow-hidden">
                                <ProductMediaImage
                                  src={imgSrc}
                                  alt={prod.name}
                                  fallback={
                                    <div className="w-full h-full flex flex-col items-center justify-center text-slate-400">
                                      <Package className="w-8 h-8" />
                                      <span className="text-[11px] mt-1">{prod.category}</span>
                                    </div>
                                  }
                                />
                                {inCart > 0 && (
                                  <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-bold font-mono tabular-nums shadow">
                                    {inCart} di keranjang
                                  </span>
                                )}
                                {prod.track_stock && (
                                  <span
                                    className={`absolute bottom-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-semibold font-mono tabular-nums ${
                                      outOfStock
                                        ? 'bg-red-600 text-white'
                                        : lowStock
                                        ? 'bg-amber-500 text-white'
                                        : 'bg-slate-900/75 text-white'
                                    }`}
                                  >
                                    {outOfStock ? 'Habis' : `Stok: ${prod.stock}`}
                                  </span>
                                )}
                              </div>
                              <div className="p-3 space-y-1">
                                <p className="text-[11px] font-medium text-slate-500 truncate">
                                  {prod.category}
                                  {prod.sku ? ` · ${prod.sku}` : ''}
                                </p>
                                <h3 className="text-sm font-semibold text-slate-900 line-clamp-2 min-h-[2.25rem]">
                                  {prod.name}
                                </h3>
                                <p className="text-base font-bold font-mono tabular-nums text-emerald-700">
                                  {formatIDR(prod.selling_price)}
                                </p>
                              </div>
                            </div>
                            <div className="px-3 pb-3">
                              <Button
                                type="button"
                                size="sm"
                                className="w-full"
                                disabled={outOfStock || !canEditSelected}
                                onClick={() => addToCart(prod)}
                              >
                                <Plus className="w-3.5 h-3.5" />
                                {!canEditSelected
                                  ? 'Mode Lihat'
                                  : outOfStock
                                  ? 'Stok Habis'
                                  : 'Tambah ke Keranjang'}
                              </Button>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Sticky Checkout Cart Sidebar */}
                <Card className="xl:col-span-5 2xl:col-span-4 p-4 space-y-3 xl:sticky xl:top-20">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                    <div className="flex items-center gap-2">
                      <ShoppingCart className="w-4 h-4 text-emerald-700" />
                      <h2 className="text-sm font-semibold text-slate-900">
                        Keranjang Kasir ({cartTotals.total_items} item)
                      </h2>
                    </div>
                    {cart.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCart([])}
                        className="text-xs font-medium text-red-600 hover:underline cursor-pointer"
                      >
                        Kosongkan
                      </button>
                    )}
                  </div>

                  {cart.length === 0 ? (
                    <div className="py-8 text-center space-y-1.5">
                      <p className="text-xs font-medium text-slate-600">Keranjang masih kosong</p>
                      <p className="text-[11px] text-slate-400">
                        Klik produk di sebelah kiri untuk mulai membuat transaksi kasir.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto pr-1">
                      {cart.map((row) => (
                        <div key={row.product.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {row.product.name}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {formatIDR(row.product.selling_price)} × {row.quantity} ={' '}
                              <span className="font-semibold text-slate-800">
                                {formatIDR(row.product.selling_price * row.quantity)}
                              </span>
                            </p>
                          </div>
                          <div className="inline-flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label={`Kurangi ${row.product.name}`}
                              onClick={() => updateCartQty(row.product.id, -1)}
                              className="w-7 h-7 rounded-md border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-6 text-center text-xs font-mono tabular-nums font-semibold">
                              {row.quantity}
                            </span>
                            <button
                              type="button"
                              aria-label={`Tambah ${row.product.name}`}
                              onClick={() => updateCartQty(row.product.id, 1)}
                              className="w-7 h-7 rounded-md border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <form onSubmit={handleCheckout} className="space-y-3 pt-2 border-t border-slate-100">
                    <div className="grid grid-cols-2 gap-2.5">
                      <Input
                        label="Diskon (Rp)"
                        type="number"
                        min="0"
                        step="1"
                        value={discountAmount}
                        onChange={(e) => setDiscountAmount(e.target.value)}
                      />
                      <Input
                        label="Pajak / PB1 (%)"
                        type="number"
                        min="0"
                        max="100"
                        step="1"
                        value={taxPercent}
                        onChange={(e) => setTaxPercent(e.target.value)}
                      />
                    </div>

                    <Input
                      label="Nama Pelanggan (Opsional)"
                      placeholder="Pelanggan Umum"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                    />

                    {/* Payment Method Selector */}
                    <div className="space-y-1.5">
                      <span className="block text-xs font-medium text-slate-700">Metode Pembayaran</span>
                      <div className="grid grid-cols-3 gap-2">
                        {(
                          [
                            { id: 'qris', label: 'QRIS', icon: QrCode },
                            { id: 'cash', label: 'Tunai', icon: Banknote },
                            { id: 'transfer', label: 'Transfer', icon: ArrowUpRight },
                          ] as const
                        ).map((pm) => {
                          const Icon = pm.icon;
                          const active = paymentMethod === pm.id;
                          return (
                            <button
                              key={pm.id}
                              type="button"
                              onClick={() => setPaymentMethod(pm.id)}
                              className={`h-10 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                                active
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5" />
                              <span>{pm.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {paymentMethod === 'cash' && cart.length > 0 && (
                      <div className="space-y-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <Input
                          label="Uang Diterima (Rp)"
                          type="number"
                          min="0"
                          placeholder={String(cartTotals.total_amount)}
                          value={cashTendered}
                          onChange={(e) => setCashTendered(e.target.value)}
                        />
                        <div className="flex justify-between text-xs">
                          <span className="text-slate-600">Kembalian</span>
                          <span className="font-mono tabular-nums font-bold text-emerald-700">
                            {formatIDR(cashChange)}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Totals Summary */}
                    <div className="p-3.5 rounded-xl bg-slate-900 text-white space-y-1.5 text-xs">
                      <div className="flex justify-between text-slate-300">
                        <span>Subtotal</span>
                        <span className="font-mono tabular-nums">{formatIDR(cartTotals.subtotal)}</span>
                      </div>
                      {cartTotals.discount_amount > 0 && (
                        <div className="flex justify-between text-emerald-300">
                          <span>Diskon</span>
                          <span className="font-mono tabular-nums">-{formatIDR(cartTotals.discount_amount)}</span>
                        </div>
                      )}
                      {cartTotals.tax_amount > 0 && (
                        <div className="flex justify-between text-slate-300">
                          <span>Pajak</span>
                          <span className="font-mono tabular-nums">{formatIDR(cartTotals.tax_amount)}</span>
                        </div>
                      )}
                      <div className="flex justify-between items-baseline pt-2 border-t border-slate-700">
                        <span className="font-semibold text-sm">Total Tagihan</span>
                        <span className="font-mono tabular-nums font-bold text-lg text-emerald-400">
                          {formatIDR(cartTotals.total_amount)}
                        </span>
                      </div>
                    </div>

                    <Button
                      type="submit"
                      className="w-full"
                      size="lg"
                      disabled={cart.length === 0 || checkingOut || !canEditSelected}
                    >
                      {paymentMethod === 'qris' ? <QrCode className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                      {checkingOut
                        ? 'Memproses Tagihan...'
                        : paymentMethod === 'qris'
                        ? 'Buat Tagihan & Tampilkan QRIS'
                        : 'Proses Pembayaran Sekarang'}
                    </Button>
                  </form>
                </Card>
              </div>
            )}

            {/* TAB 2: KATALOG PRODUK */}
            {activeTab === 'products' && (
              <Card className="overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Katalog Produk &amp; HPP</h2>
                    <p className="text-xs text-slate-500">
                      Kelola foto produk, harga jual, harga modal, margin keuntungan, dan stok tersedia.
                    </p>
                  </div>
                  {canEditSelected && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setEditingProduct(null);
                        setProductModalOpen(true);
                      }}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Tambah Produk Baru
                    </Button>
                  )}
                </div>

                {products.length === 0 ? (
                  <EmptyState
                    icon={<Package className="w-5 h-5" />}
                    title="Katalog produk masih kosong"
                    description="Tambahkan produk pertama lengkap dengan foto, harga modal, dan harga jual."
                    actionLabel={canEditSelected ? 'Tambah Produk' : undefined}
                    onAction={
                      canEditSelected
                        ? () => {
                            setEditingProduct(null);
                            setProductModalOpen(true);
                          }
                        : undefined
                    }
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="py-3 px-4 font-semibold">Produk</th>
                          <th className="py-3 px-4 font-semibold">Kategori</th>
                          <th className="py-3 px-4 font-semibold text-right">Harga Jual</th>
                          <th className="py-3 px-4 font-semibold text-right">HPP &amp; Margin</th>
                          <th className="py-3 px-4 font-semibold text-center">Stok</th>
                          <th className="py-3 px-4 font-semibold text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {products.map((prod) => {
                          const imgSrc = resolveApiMediaUrl(prod.image_url);
                          const margin = computeProductMargin(prod.selling_price, prod.cost_price);
                          const isLow = prod.track_stock && prod.stock <= prod.low_stock_threshold;
                          return (
                            <tr key={prod.id} className="hover:bg-slate-50/70">
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-3">
                                  <div className="w-11 h-11 rounded-lg bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                                    <ProductMediaImage
                                      src={imgSrc}
                                      alt={prod.name}
                                      fallback={<Package className="w-4 h-4 text-slate-400" />}
                                    />
                                  </div>
                                  <div>
                                    <p className="font-semibold text-slate-900">{prod.name}</p>
                                    <p className="text-[11px] text-slate-500">
                                      {prod.sku || 'Tanpa SKU'} {!prod.is_active ? '· Nonaktif' : ''}
                                    </p>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-4 text-slate-600">{prod.category}</td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                                {formatIDR(prod.selling_price)}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                <span className="text-slate-600">{formatIDR(prod.cost_price)}</span>
                                <span className="block text-[11px] text-emerald-700 font-semibold">
                                  +{formatIDR(margin.profitPerUnit)} ({margin.marginPercent}%)
                                </span>
                              </td>
                              <td className="py-3 px-4">
                                {prod.track_stock ? (
                                  canEditSelected ? (
                                    <div className="flex items-center justify-center gap-1.5">
                                      <button
                                        type="button"
                                        aria-label={`Kurangi stok ${prod.name}`}
                                        onClick={() => handleQuickStockAdjust(prod, -1)}
                                        className="w-6 h-6 rounded border border-slate-200 flex items-center justify-center hover:bg-slate-100 cursor-pointer"
                                      >
                                        <Minus className="w-3 h-3" />
                                      </button>
                                      <span
                                        className={`w-8 text-center font-mono tabular-nums font-semibold ${
                                          isLow ? 'text-red-600' : 'text-slate-900'
                                        }`}
                                      >
                                        {prod.stock}
                                      </span>
                                      <button
                                        type="button"
                                        aria-label={`Tambah stok ${prod.name}`}
                                        onClick={() => handleQuickStockAdjust(prod, 1)}
                                        className="w-6 h-6 rounded border border-slate-200 flex items-center justify-center hover:bg-slate-100 cursor-pointer"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </button>
                                    </div>
                                  ) : (
                                    <p
                                      className={`text-center font-mono tabular-nums font-semibold ${
                                        isLow ? 'text-red-600' : 'text-slate-900'
                                      }`}
                                    >
                                      {prod.stock}
                                    </p>
                                  )
                                ) : (
                                  <p className="text-center text-slate-400">Tanpa batas</p>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right">
                                {canEditSelected ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      aria-label={`Edit produk ${prod.name}`}
                                      onClick={() => {
                                        setEditingProduct(prod);
                                        setProductModalOpen(true);
                                      }}
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      aria-label={`Hapus produk ${prod.name}`}
                                      onClick={() => handleDeleteProduct(prod)}
                                    >
                                      <Trash2 className="w-3.5 h-3.5 text-red-600" />
                                    </Button>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-slate-400">Lihat saja</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            )}

            {/* TAB 3: RIWAYAT ORDER & KONFIRMASI QRIS */}
            {activeTab === 'orders' && (
              <Card className="overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Riwayat Order POS &amp; Antrean QRIS</h2>
                    <p className="text-xs text-slate-500">
                      Konfirmasi tagihan QRIS yang masuk atau lihat struk digital transaksi sebelumnya.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'all', label: 'Semua' },
                        { id: 'pending', label: 'Menunggu QRIS' },
                        { id: 'paid', label: 'Lunas' },
                        { id: 'cancelled', label: 'Dibatalkan' },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setOrderStatusFilter(st.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          orderStatusFilter === st.id
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredOrders.length === 0 ? (
                  <EmptyState
                    icon={<Receipt className="w-5 h-5" />}
                    title="Belum ada order pada filter ini"
                    description="Transaksi dari tab Kasir POS akan muncul di sini beserta status pembayaran QRIS atau Tunai."
                  />
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filteredOrders.map((ord) => {
                      const isPending = ord.payment_status === 'pending';
                      const isPaid = ord.payment_status === 'paid';
                      return (
                        <div
                          key={ord.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold font-mono text-slate-900">
                                {ord.order_code}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                  isPaid
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : isPending
                                    ? 'bg-amber-50 text-amber-800'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {isPaid ? (
                                  <CheckCircle2 className="w-3 h-3" />
                                ) : isPending ? (
                                  <Clock className="w-3 h-3" />
                                ) : null}
                                {isPaid ? 'Lunas' : isPending ? 'Menunggu QRIS' : 'Dibatalkan'}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium uppercase">
                                {ord.payment_method}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600">
                              {ord.customer_name || 'Pelanggan Umum'} ·{' '}
                              {ord.items.map((i) => `${i.quantity}x ${i.product_name}`).join(', ')}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {formatDateTimeID(ord.created_at)}
                              {ord.confirmed_by ? ` · Dikonfirmasi: ${ord.confirmed_by}` : ''}
                            </p>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                            <span className="text-sm font-bold font-mono tabular-nums text-slate-900">
                              {formatIDR(ord.total_amount)}
                            </span>
                            <Button
                              size="sm"
                              variant={isPending ? 'primary' : 'outline'}
                              onClick={() => setActiveOrderModal(ord)}
                            >
                              {isPending && canEditSelected ? (
                                <>
                                  <QrCode className="w-3.5 h-3.5" />
                                  Scan / Konfirmasi
                                </>
                              ) : (
                                <>
                                  <Receipt className="w-3.5 h-3.5" />
                                  {isPending ? 'Lihat QRIS' : 'Lihat Struk'}
                                </>
                              )}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            )}

            {/* TAB 4: KEUANGAN USAHA & PENGATURAN QRIS */}
            {activeTab === 'finance' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Ledger Kas Usaha */}
                <Card className="lg:col-span-7 overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">Buku Kas Usaha (Terpisah)</h2>
                      <p className="text-xs text-slate-500">
                        Mutasi penjualan POS, belanja operasional usaha, tambah modal, dan tarik laba ke akun keluarga.
                      </p>
                    </div>
                    {canEditSelected && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setLedgerType('expense');
                            setLedgerCategory('Belanja Bahan');
                            setLedgerAmount('');
                            setLedgerAccountId('');
                            setLedgerModalOpen(true);
                          }}
                        >
                          Catat Biaya
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setLedgerType('owner_loan');
                            setLedgerCategory('Pinjam / Kasbon Usaha');
                            setLedgerAmount('');
                            setLedgerAccountId('');
                            setLedgerModalOpen(true);
                          }}
                        >
                          Pinjam / Kasbon
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            setLedgerType('profit_withdrawal');
                            setLedgerCategory('Tarik Laba Usaha');
                            setLedgerAmount('');
                            setLedgerAccountId(accounts[0] ? String(accounts[0].id) : '');
                            setLedgerModalOpen(true);
                          }}
                        >
                          Tarik Laba ke Akun
                        </Button>
                      </div>
                    )}
                  </div>

                  <div className="px-5 py-3 bg-slate-50/80 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-slate-600">
                      Modal awal terdaftar:{' '}
                      <span className="font-bold font-mono text-slate-900">
                        {formatIDR(selectedBusiness.initial_capital)}
                      </span>
                    </div>
                    {canEditSelected && (
                      <Button size="sm" variant="outline" onClick={openEditBusinessModal}>
                        <Edit3 className="w-3.5 h-3.5" />
                        Ubah / Reset Modal Awal
                      </Button>
                    )}
                  </div>

                  {selectedBusiness.outstanding_loan_balance > 0 && (
                    <div className="px-5 py-3 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-amber-950">
                        <span className="font-semibold">Pinjaman / Kasbon Belum Kembali:</span>{' '}
                        <span className="font-bold font-mono text-amber-900">
                          {formatIDR(selectedBusiness.outstanding_loan_balance)}
                        </span>
                        <span className="block text-[11px] text-amber-800 mt-0.5">
                          Uang usaha yang dipinjam/terpakai sementara bisa dicicil atau dilunasi kembali ke kas usaha kapan saja.
                        </span>
                      </div>
                      {canEditSelected && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                          onClick={() => {
                            setLedgerType('loan_repayment');
                            setLedgerCategory('Kembalikan Pinjaman Usaha');
                            setLedgerAmount(String(selectedBusiness.outstanding_loan_balance));
                            setLedgerAccountId('');
                            setLedgerModalOpen(true);
                          }}
                        >
                          Kembalikan Pinjaman
                        </Button>
                      )}
                    </div>
                  )}

                  {ledger.length === 0 ? (
                    <EmptyState
                      icon={<Wallet className="w-5 h-5" />}
                      title="Belum ada mutasi kas usaha"
                      description="Penjualan POS lunas dan catatan biaya operasional usaha akan tercatat otomatis di sini."
                    />
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {ledger.map((entry) => {
                        const isPositive =
                          entry.type === 'sale' ||
                          entry.type === 'capital_in' ||
                          entry.type === 'loan_repayment';
                        const isLoanOut = entry.type === 'owner_loan';
                        const labelMap: Record<BusinessLedgerType, string> = {
                          sale: 'Penjualan POS',
                          capital_in: 'Tambah Modal',
                          expense: 'Biaya Usaha',
                          profit_withdrawal: 'Tarik Laba',
                          owner_loan: 'Pinjam / Kasbon',
                          loan_repayment: 'Kembalikan Pinjaman',
                        };
                        return (
                          <div key={entry.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                  isPositive
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : isLoanOut
                                    ? 'bg-amber-50 text-amber-700'
                                    : 'bg-red-50 text-red-600'
                                }`}
                              >
                                {isPositive ? (
                                  <ArrowDownLeft className="w-4 h-4" />
                                ) : (
                                  <ArrowUpRight className="w-4 h-4" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-900 truncate">
                                  {entry.category} · <span className="text-slate-500 font-normal">{labelMap[entry.type]}</span>
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {formatDateID(entry.entry_date)}
                                  {entry.actor_name ? ` · Oleh: ${entry.actor_name}` : ''}
                                  {entry.target_account_name ? ` · Akun: ${entry.target_account_name}` : ''}
                                  {entry.notes ? ` · ${entry.notes}` : ''}
                                </p>
                              </div>
                            </div>
                            <span
                              className={`text-xs sm:text-sm font-bold font-mono tabular-nums shrink-0 ${
                                isPositive
                                  ? 'text-emerald-700'
                                  : isLoanOut
                                  ? 'text-amber-700'
                                  : 'text-red-600'
                              }`}
                            >
                              {isPositive ? '+' : '-'}
                              {formatIDR(entry.amount)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>

                {/* Merchant QRIS & API Mobile Configuration */}
                <Card className="lg:col-span-5 p-5 space-y-4">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <QrCode className="w-4 h-4 text-emerald-700" />
                      Pengaturan QRIS Merchant &amp; Integrasi
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Masukkan string QRIS statis toko Anda (agar otomatis terisi nominal dinamis saat checkout) atau upload foto QRIS dari bank/e-wallet.
                    </p>
                  </div>

                  <form onSubmit={handleSaveQrisConfig} className="space-y-3.5">
                    <Input
                      label="Nama Merchant di Struk & QRIS"
                      value={qrisMerchantName}
                      onChange={(e) => setQrisMerchantName(e.target.value)}
                      placeholder="KOPI PRATAMA"
                    />
                    <div className="space-y-1.5">
                      <label htmlFor="qris-static-payload" className="block text-xs font-medium text-slate-700">
                        Payload QRIS Statis EMVCo (Opsional)
                      </label>
                      <textarea
                        id="qris-static-payload"
                        rows={3}
                        value={qrisStaticPayload}
                        onChange={(e) => setQrisStaticPayload(e.target.value)}
                        placeholder="00020101021126..."
                        className="w-full p-2.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                      />
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                      <span className="block text-xs font-medium text-slate-700">
                        Gambar QRIS Merchant Cadangan (Opsional)
                      </span>
                      <div className="flex items-center gap-3">
                        <div className="w-16 h-16 rounded-lg bg-white border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                          {qrisPreviewImage ? (
                            <img src={qrisPreviewImage} alt="QRIS Merchant" className="w-full h-full object-contain" />
                          ) : (
                            <QrCode className="w-6 h-6 text-slate-300" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0 space-y-2">
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer">
                            <ImagePlus className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Upload Foto QRIS</span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              onChange={handleQrisFileChange}
                              className="sr-only"
                            />
                          </label>
                          <Input
                            placeholder="Atau link gambar https://..."
                            value={qrisImageUrl}
                            onChange={(e) => {
                              setQrisImageUrl(e.target.value);
                              setQrisImageBase64(null);
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-100 border border-slate-200 space-y-1 text-[11px] text-slate-600">
                      <p className="font-semibold text-slate-800">Endpoint API POS &amp; Webhook Otomatis</p>
                      <p className="font-mono text-slate-700 break-all">
                        POST /api/v1/pos/qris/webhook
                      </p>
                      <p>
                        Mendukung callback otomatis dari Midtrans, Xendit, atau custom secret untuk konfirmasi QRIS real-time di web &amp; aplikasi mobile.
                      </p>
                    </div>

                    <Button type="submit" disabled={savingQrisConfig || !canEditSelected} className="w-full">
                      {savingQrisConfig ? 'Menyimpan Pengaturan...' : 'Simpan Pengaturan QRIS'}
                    </Button>
                  </form>
                </Card>
              </div>
            )}

            {/* TAB 5: CATATAN PERUBAHAN SISTEM (AUDIT LOG) */}
            {activeTab === 'audit' && (
              <Card className="overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <History className="w-4 h-4 text-teal-700" />
                      Catatan Perubahan Sistem ({selectedBusiness.name})
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Rekam jejak otomatis setiap perubahan produk, stok, harga, kas, pengaturan usaha, dan transaksi POS oleh anggota keluarga.
                    </p>
                  </div>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        aria-label="Cari catatan perubahan"
                        value={auditSearch}
                        onChange={(e) => setAuditSearch(e.target.value)}
                        placeholder="Cari perubahan atau nama..."
                        className="h-9 pl-8 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                    <select
                      aria-label="Filter pelaku perubahan"
                      value={auditActorFilter}
                      onChange={(e) => setAuditActorFilter(e.target.value)}
                      className="h-9 px-3 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700"
                    >
                      <option value="all">Semua Anggota</option>
                      {auditActors.map((a) => (
                        <option key={a.id} value={String(a.id)}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {filteredAuditLogs.length === 0 ? (
                  <EmptyState
                    icon={<History className="w-5 h-5" />}
                    title="Belum ada catatan perubahan"
                    description="Setiap kali Anda atau anggota keluarga menambah, mengubah, atau menghapus data usaha & POS, catatannya otomatis tercatat di sini."
                  />
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filteredAuditLogs.map((log) => {
                      const actionBadgeMap: Record<
                        BusinessAuditLogAction,
                        { label: string; tone: string }
                      > = {
                        business_created: { label: 'Usaha Baru', tone: 'bg-teal-50 text-teal-800 border-teal-200' },
                        business_updated: { label: 'Ubah Usaha', tone: 'bg-sky-50 text-sky-800 border-sky-200' },
                        business_deactivated: { label: 'Nonaktif Usaha', tone: 'bg-red-50 text-red-700 border-red-200' },
                        product_created: { label: 'Tambah Produk', tone: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
                        product_updated: { label: 'Edit Produk', tone: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
                        product_deleted: { label: 'Hapus Produk', tone: 'bg-red-50 text-red-700 border-red-200' },
                        stock_adjusted: { label: 'Ubah Stok', tone: 'bg-amber-50 text-amber-800 border-amber-200' },
                        pos_order_created: { label: 'Tagihan QRIS', tone: 'bg-amber-50 text-amber-800 border-amber-200' },
                        pos_order_paid: { label: 'Transaksi Lunas', tone: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
                        pos_order_cancelled: { label: 'Batal Order', tone: 'bg-slate-100 text-slate-700 border-slate-200' },
                        ledger_entry_created: { label: 'Mutasi Kas', tone: 'bg-purple-50 text-purple-800 border-purple-200' },
                      };
                      const meta = actionBadgeMap[log.action] ?? {
                        label: 'Perubahan',
                        tone: 'bg-slate-100 text-slate-700 border-slate-200',
                      };
                      const initials = log.actor_name
                        .split(' ')
                        .slice(0, 2)
                        .map((part) => part[0]?.toUpperCase() ?? '')
                        .join('');

                      return (
                        <div key={log.id} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 hover:bg-slate-50/70">
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0">
                              {initials || 'PG'}
                            </div>
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-slate-900">
                                  {log.actor_name}
                                </span>
                                {log.actor_relationship && (
                                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                    {log.actor_relationship}
                                  </span>
                                )}
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${meta.tone}`}
                                >
                                  {meta.label}
                                </span>
                              </div>
                              <p className="text-xs text-slate-700 leading-relaxed">
                                {log.summary}
                              </p>
                              {log.changes.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-1">
                                  {log.changes.map((c, idx) => (
                                    <span
                                      key={`${log.id}-${c.field}-${idx}`}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] text-slate-600"
                                    >
                                      <strong className="font-semibold text-slate-800">{c.label}:</strong>
                                      {c.from ? (
                                        <>
                                          <span className="line-through text-slate-400">{c.from}</span>
                                          <span>→</span>
                                        </>
                                      ) : null}
                                      <span className="font-semibold text-slate-900">{c.to ?? 'Dihapus'}</span>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                          <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0 sm:pt-0.5">
                            {formatDateTimeID(log.created_at)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            )}
          </>
        )
      )}

      {/* Modal: Tambah Usaha Baru */}
      <Modal
        open={createBizOpen}
        onClose={() => setCreateBizOpen(false)}
        title="Tambah Unit Usaha Baru"
        description="Catat usaha baru secara terpisah dari akun rumah tangga. Saldo kas usaha otomatis masuk ke Total Kekayaan Anda."
      >
        <form onSubmit={handleCreateBusiness} className="space-y-4">
          <Input
            label="Nama Usaha / Toko"
            placeholder="Misal: Warung Kopi Pratama"
            value={newBizName}
            onChange={(e) => setNewBizName(e.target.value)}
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Select
              label="Kategori Usaha"
              value={newBizCategory}
              onChange={(e) => setNewBizCategory(e.target.value)}
            >
              {BUSINESS_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Input
              label="Nama Merchant QRIS (Opsional)"
              placeholder="WARUNG KOPI PRATAMA"
              value={newBizQrisName}
              onChange={(e) => setNewBizQrisName(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Input
              label="Modal Awal Kas Usaha (Rp)"
              type="number"
              min="0"
              step="1"
              value={newBizCapital}
              onChange={(e) => setNewBizCapital(e.target.value)}
            />
            <Select
              label="Ambil Modal dari Akun Keluarga? (Opsional)"
              value={newBizSourceAcc}
              onChange={(e) => setNewBizSourceAcc(e.target.value)}
            >
              <option value="">Modal terpisah (tidak potong akun)</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({formatIDR(a.current_balance)})
                </option>
              ))}
            </Select>
          </div>
          <Input
            label="Deskripsi Singkat (Opsional)"
            placeholder="Catatan jenis produk atau lokasi usaha"
            value={newBizDesc}
            onChange={(e) => setNewBizDesc(e.target.value)}
          />
          <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setCreateBizOpen(false)}>
              Batal
            </Button>
            <Button type="submit" disabled={creatingBiz}>
              <Building2 className="w-4 h-4" />
              {creatingBiz ? 'Menyimpan...' : 'Simpan Usaha Baru'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Atur Usaha & Modal Awal */}
      {selectedBusiness && (
        <Modal
          open={editBizOpen}
          onClose={() => setEditBizOpen(false)}
          title="Atur Usaha & Modal Awal"
          description="Perbarui nama, kategori, atau atur ulang modal awal usaha. Selisih modal otomatis menyesuaikan saldo kas usaha saat ini."
        >
          {(() => {
            const parsedEditCap = Number(editBizCapital);
            const isValidNum = editBizCapital.trim() !== '' && Number.isFinite(parsedEditCap) && parsedEditCap >= 0;
            const prevCap = selectedBusiness.initial_capital || 0;
            const delta = isValidNum ? parsedEditCap - prevCap : 0;
            const projectedCash = selectedBusiness.cash_balance + delta;
            const isInsufficientCash = isValidNum && projectedCash < 0;

            return (
              <form onSubmit={handleUpdateBusiness} className="space-y-4">
                <Input
                  label="Nama Usaha / Toko"
                  placeholder="Misal: Warung Kopi Pratama"
                  value={editBizName}
                  onChange={(e) => setEditBizName(e.target.value)}
                  required
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <Select
                    label="Kategori Usaha"
                    value={editBizCategory}
                    onChange={(e) => setEditBizCategory(e.target.value)}
                  >
                    {BUSINESS_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    {!BUSINESS_CATEGORIES.includes(editBizCategory) && (
                      <option value={editBizCategory}>{editBizCategory}</option>
                    )}
                  </Select>
                  <Input
                    label="Modal Awal Usaha (Rp)"
                    type="number"
                    min="0"
                    step="1"
                    value={editBizCapital}
                    onChange={(e) => setEditBizCapital(e.target.value)}
                    required
                  />
                </div>

                <div
                  className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                    isInsufficientCash
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span>Modal Awal Sebelumnya</span>
                    <span className="font-mono font-semibold">{formatIDR(prevCap)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Selisih Penyesuaian Kas</span>
                    <span
                      className={`font-mono font-semibold ${
                        delta > 0 ? 'text-emerald-700' : delta < 0 ? 'text-amber-700' : 'text-slate-600'
                      }`}
                    >
                      {delta > 0 ? '+' : delta < 0 ? '-' : ''}
                      {formatIDR(Math.abs(delta))}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-200/80 font-semibold">
                    <span>Estimasi Kas Usaha Baru</span>
                    <span className="font-mono text-slate-900">{formatIDR(projectedCash)}</span>
                  </div>
                  {isInsufficientCash && (
                    <p className="text-[11px] font-medium text-red-700 pt-1">
                      Modal awal tidak bisa diturunkan lebih rendah dari kas usaha yang sudah terpakai/ditarik.
                    </p>
                  )}
                </div>

                <Input
                  label="Deskripsi Singkat (Opsional)"
                  placeholder="Catatan jenis produk atau lokasi usaha"
                  value={editBizDesc}
                  onChange={(e) => setEditBizDesc(e.target.value)}
                />

                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setEditBizOpen(false);
                      setDeleteBizOpen(true);
                    }}
                    className="text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="w-4 h-4" />
                    Hapus Usaha
                  </Button>
                  <div className="flex items-center gap-2.5">
                    <Button type="button" variant="outline" onClick={() => setEditBizOpen(false)}>
                      Batal
                    </Button>
                    <Button type="submit" disabled={savingEditBiz || !isValidNum || isInsufficientCash}>
                      <Settings2 className="w-4 h-4" />
                      {savingEditBiz ? 'Menyimpan...' : 'Simpan Perubahan'}
                    </Button>
                  </div>
                </div>
              </form>
            );
          })()}
        </Modal>
      )}

      {/* Modal: Konfirmasi Hapus Usaha */}
      {selectedBusiness && (
        <Modal
          open={deleteBizOpen}
          onClose={() => !deletingBiz && setDeleteBizOpen(false)}
          title={`Hapus Usaha "${selectedBusiness.name}"?`}
          description="Tindakan ini akan menghapus unit usaha beserta seluruh produk, order POS, buku kas usaha, dan catatan perubahannya secara permanen."
          maxWidth="max-w-md"
        >
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1.5">
              <div className="flex justify-between">
                <span>Nama Usaha</span>
                <strong className="font-semibold">{selectedBusiness.name}</strong>
              </div>
              <div className="flex justify-between">
                <span>Saldo Kas Usaha Tercatat</span>
                <strong className="font-mono">{formatIDR(selectedBusiness.cash_balance)}</strong>
              </div>
              <div className="flex justify-between">
                <span>Produk Aktif</span>
                <strong className="font-mono">{selectedBusiness.products_count} produk</strong>
              </div>
              <p className="text-[11px] text-red-800 pt-1.5 border-t border-red-200/80">
                Riwayat transaksi pada rekening bank/dompet rumah tangga yang sudah pernah dicatat tidak akan ikut terhapus.
              </p>
            </div>
            <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                disabled={deletingBiz}
                onClick={() => setDeleteBizOpen(false)}
              >
                Batal
              </Button>
              <Button
                type="button"
                disabled={deletingBiz}
                onClick={handleDeleteBusiness}
                className="bg-red-600 hover:bg-red-700 text-white border-red-600"
              >
                <Trash2 className="w-4 h-4" />
                {deletingBiz ? 'Menghapus...' : 'Ya, Hapus Permanen'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal: Mutasi Keuangan Usaha (Biaya / Modal / Tarik Laba / Pinjam & Kembalikan) */}
      <Modal
        open={ledgerModalOpen}
        onClose={() => setLedgerModalOpen(false)}
        title="Catat Keuangan Usaha"
        description="Catat biaya usaha, tambah modal, tarik laba, atau pinjam/kembalikan dana sementara dari kas usaha."
      >
        <form onSubmit={handleSaveLedgerEntry} className="space-y-4">
          <Select
            label="Jenis Mutasi"
            value={ledgerType}
            onChange={(e) => {
              const next = e.target.value as Exclude<BusinessLedgerType, 'sale'>;
              setLedgerType(next);
              setLedgerCategory(
                next === 'expense'
                  ? 'Operasional & Bahan'
                  : next === 'capital_in'
                  ? 'Tambah Modal Usaha'
                  : next === 'owner_loan'
                  ? 'Pinjam / Kasbon Usaha'
                  : next === 'loan_repayment'
                  ? 'Kembalikan Pinjaman Usaha'
                  : 'Tarik Laba Usaha'
              );
              if (next === 'loan_repayment' && selectedBusiness && selectedBusiness.outstanding_loan_balance > 0) {
                setLedgerAmount(String(selectedBusiness.outstanding_loan_balance));
              }
            }}
          >
            <option value="expense">Pengeluaran Operasional / Bahan Usaha</option>
            <option value="owner_loan">Pinjam / Kasbon dari Kas Usaha (Sementara)</option>
            <option
              value="loan_repayment"
              disabled={!selectedBusiness || selectedBusiness.outstanding_loan_balance <= 0}
            >
              Kembalikan Pinjaman / Kasbon ke Usaha
              {selectedBusiness && selectedBusiness.outstanding_loan_balance > 0
                ? ` (Sisa ${formatIDR(selectedBusiness.outstanding_loan_balance)})`
                : ' (Belum ada pinjaman)'}
            </option>
            <option value="capital_in">Tambah Modal ke Kas Usaha</option>
            <option value="profit_withdrawal">Tarik Laba ke Akun Rumah Tangga / Pribadi</option>
          </Select>

          {(ledgerType === 'owner_loan' || ledgerType === 'loan_repayment') && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {ledgerType === 'owner_loan'
                ? 'Cocok jika Anda meminjam dulu uang usaha atau tidak sengaja terpakai untuk kebutuhan pribadi. Saldo kas usaha otomatis berkurang dan dicatat sebagai kasbon tanpa merusak laporan laba usaha.'
                : `Sisa kasbon usaha saat ini: ${formatIDR(selectedBusiness?.outstanding_loan_balance ?? 0)}. Saldo kas usaha akan kembali bertambah sesuai nominal yang Anda setorkan.`}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Input
              label="Nominal (Rp)"
              type="number"
              min="1"
              step="1"
              max={
                ledgerType === 'loan_repayment' && selectedBusiness
                  ? selectedBusiness.outstanding_loan_balance
                  : undefined
              }
              value={ledgerAmount}
              onChange={(e) => setLedgerAmount(e.target.value)}
              required
            />
            <Input
              label="Tanggal"
              type="date"
              value={ledgerDate}
              onChange={(e) => setLedgerDate(e.target.value)}
              required
            />
          </div>

          <Input
            label="Kategori / Keterangan Singkat"
            value={ledgerCategory}
            onChange={(e) => setLedgerCategory(e.target.value)}
            required
          />

          {(ledgerType === 'capital_in' ||
            ledgerType === 'profit_withdrawal' ||
            ledgerType === 'owner_loan' ||
            ledgerType === 'loan_repayment') && (
            <Select
              label={
                ledgerType === 'profit_withdrawal'
                  ? 'Akun Tujuan Penerima Laba (Opsional)'
                  : ledgerType === 'owner_loan'
                  ? 'Pindahkan Dana ke Akun Mana? (Opsional)'
                  : ledgerType === 'loan_repayment'
                  ? 'Ambil Pengembalian dari Akun? (Opsional)'
                  : 'Akun Sumber Modal (Opsional)'
              }
              value={ledgerAccountId}
              onChange={(e) => setLedgerAccountId(e.target.value)}
            >
              <option value="">
                {ledgerType === 'owner_loan'
                  ? 'Terpakai tunai / tidak masuk ke akun bank'
                  : ledgerType === 'loan_repayment'
                  ? 'Setor tunai pribadi (tidak potong akun)'
                  : 'Tidak dihubungkan ke akun rumah tangga'}
              </option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({formatIDR(a.current_balance)})
                </option>
              ))}
            </Select>
          )}

          <Input
            label="Catatan Tambahan (Opsional)"
            placeholder={
              ledgerType === 'owner_loan'
                ? 'Misal: Tidak sengaja terpakai belanja / pinjam bayar kebutuhan mendadak'
                : ledgerType === 'loan_repayment'
                ? 'Misal: Kembalikan uang kasbon bulan ini'
                : 'Misal: Beli biji kopi arabika 2kg'
            }
            value={ledgerNotes}
            onChange={(e) => setLedgerNotes(e.target.value)}
          />

          <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setLedgerModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" disabled={savingLedger}>
              {savingLedger ? 'Menyimpan...' : 'Simpan Catatan'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Form Tambah/Edit Produk POS */}
      {selectedBusiness && (
        <ProductFormModal
          open={productModalOpen}
          businessId={selectedBusiness.id}
          product={editingProduct}
          onClose={() => {
            setProductModalOpen(false);
            setEditingProduct(null);
          }}
          onSuccess={async () => {
            await reloadSelectedBusinessDetails(selectedBusiness.id);
            setBannerMessage(
              editingProduct ? 'Produk POS berhasil diperbarui.' : 'Produk POS baru berhasil ditambahkan.'
            );
          }}
        />
      )}

      {/* Modal: QRIS Payment Confirmation & Struk Digital */}
      <QrisPaymentModal
        open={Boolean(activeOrderModal)}
        order={activeOrderModal}
        canEdit={canEditSelected}
        onClose={() => setActiveOrderModal(null)}
        onOrderUpdated={handleOrderUpdatedInModal}
      />
    </div>
  );
}
