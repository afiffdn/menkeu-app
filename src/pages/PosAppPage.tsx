import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Building2,
  Coffee,
  Package,
  Plus,
  Receipt,
  Search,
  Settings2,
  ShoppingBag,
  Store,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { usePosOfflineSync } from '../hooks/usePosOfflineSync';
import { accountsApi, businessesApi, extractApiError } from '../services/api';
import type {
  Account,
  BusinessLedgerType,
  BusinessProduct,
  PosOrder,
  PosPaymentMethod,
} from '../types/finance';
import { formatIDR } from '../utils/finance';
import { ProductFormModal } from '../components/businesses/ProductFormModal';
import { QrisPaymentModal } from '../components/businesses/QrisPaymentModal';
import { PosCashAndReportsView } from '../components/pos/PosCashAndReportsView';
import { PosCatalogView } from '../components/pos/PosCatalogView';
import { PosHeader } from '../components/pos/PosHeader';
import { PosOrdersView } from '../components/pos/PosOrdersView';
import { PosRegisterView, type PosCartRow } from '../components/pos/PosRegisterView';
import { Button, Card, EmptyState, ErrorBanner, Input, Modal, Select } from '../components/ui/Primitives';

type PosTab = 'register' | 'catalog' | 'orders' | 'reports';

const BUSINESS_CATEGORIES = ['Kuliner / F&B', 'Kopi & Minuman', 'Bakery / Pastry', 'Retail / Toko', 'Jasa', 'Lainnya'];

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function PosAppPage() {
  const { user, isPosOnly, logout } = useAuth();
  const navigate = useNavigate();

  const now = useMemo(() => new Date(), []);
  const {
    snapshot,
    queue,
    pendingCount,
    isOnline,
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
  } = usePosOfflineSync(user?.id, now.getMonth() + 1, now.getFullYear());

  const [activeTab, setActiveTab] = useState<PosTab>('register');
  const [selectedBusinessId, setSelectedBusinessId] = useState<number | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Modals
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<BusinessProduct | null>(null);
  const [activeOrderModal, setActiveOrderModal] = useState<PosOrder | null>(null);

  // Business create/edit/delete modals
  const [createBizOpen, setCreateBizOpen] = useState(false);
  const [newBizName, setNewBizName] = useState('');
  const [newBizCategory, setNewBizCategory] = useState('Kuliner / F&B');
  const [newBizCapital, setNewBizCapital] = useState('1000000');
  const [newBizQrisName, setNewBizQrisName] = useState('');
  const [newBizDesc, setNewBizDesc] = useState('');
  const [creatingBiz, setCreatingBiz] = useState(false);

  const [editBizOpen, setEditBizOpen] = useState(false);
  const [editBizName, setEditBizName] = useState('');
  const [editBizCategory, setEditBizCategory] = useState('Kuliner / F&B');
  const [editBizCapital, setEditBizCapital] = useState('0');
  const [editBizQrisName, setEditBizQrisName] = useState('');
  const [editBizDesc, setEditBizDesc] = useState('');
  const [savingEditBiz, setSavingEditBiz] = useState(false);

  const [deleteBizOpen, setDeleteBizOpen] = useState(false);
  const [deletingBiz, setDeletingBiz] = useState(false);

  // Fetch household accounts ONLY when NOT a pos-only token (avoid 403 on cashier terminal)
  useEffect(() => {
    if (isPosOnly || !isOnline) {
      setAccounts([]);
      return;
    }
    accountsApi
      .list('all')
      .then((list) => setAccounts(list.filter((a) => a.is_active)))
      .catch(() => setAccounts([]));
  }, [isPosOnly, isOnline]);

  // Keep selected business valid
  useEffect(() => {
    if (snapshot.businesses.length === 0) {
      setSelectedBusinessId(null);
      return;
    }
    if (!selectedBusinessId || !snapshot.businesses.some((b) => b.id === selectedBusinessId)) {
      setSelectedBusinessId(snapshot.businesses[0].id);
    }
  }, [snapshot.businesses, selectedBusinessId]);

  const selectedBusiness = useMemo(
    () => snapshot.businesses.find((b) => b.id === selectedBusinessId) ?? null,
    [snapshot.businesses, selectedBusinessId]
  );

  const filteredBusinesses = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return snapshot.businesses;
    return snapshot.businesses.filter(
      (b) => b.name.toLowerCase().includes(q) || b.category.toLowerCase().includes(q)
    );
  }, [snapshot.businesses, pickerSearch]);

  const activeDetails = useMemo(() => {
    if (!selectedBusiness) {
      return { products: [], orders: [], ledger: [], auditLogs: [] };
    }
    return (
      snapshot.detailsByBusiness[selectedBusiness.id] ?? {
        products: [],
        orders: [],
        ledger: [],
        auditLogs: [],
      }
    );
  }, [snapshot.detailsByBusiness, selectedBusiness]);

  const businessQueueOps = useMemo(
    () =>
      selectedBusiness
        ? queue.filter((op) => op.payload.businessId === selectedBusiness.id)
        : queue,
    [queue, selectedBusiness]
  );

  const handleSelectBusiness = useCallback(
    (bizId: number) => {
      setSelectedBusinessId(bizId);
      setPickerOpen(false);
      if (isOnline) {
        void pullFromServer(bizId);
      }
    },
    [isOnline, pullFromServer]
  );

  const handleSubmitOrder = async ({
    cart,
    paymentMethod,
    customerName,
    discountAmount,
    taxPercent,
    paidAmount,
    notes,
  }: {
    cart: PosCartRow[];
    paymentMethod: PosPaymentMethod;
    customerName: string;
    discountAmount: number;
    taxPercent: number;
    paidAmount: number;
    notes: string;
  }): Promise<boolean> => {
    if (!selectedBusiness) return false;
    setLastError(null);
    setSubmittingOrder(true);
    const idempotencyKey = makeIdempotencyKey();

    try {
      if (!isOnline) {
        if (paymentMethod === 'qris') {
          setLastError('QRIS dinamis membutuhkan koneksi internet.');
          return false;
        }
        const totalEst = cart.reduce((s, r) => s + r.product.selling_price * r.quantity, 0);
        await enqueueOperation(
          {
            kind: 'pos_order_create',
            businessId: selectedBusiness.id,
            businessName: selectedBusiness.name,
            data: {
              items: cart.map((r) => ({
                product_id: r.product.id,
                product_name: r.product.name,
                selling_price: r.product.selling_price,
                cost_price: r.product.cost_price,
                quantity: r.quantity,
              })),
              payment_method: paymentMethod,
              customer_name: customerName || null,
              discount_amount: discountAmount,
              tax_percent: taxPercent,
              paid_amount: paidAmount,
              notes: notes || null,
              idempotency_key: idempotencyKey,
            },
          },
          `Order ${paymentMethod.toUpperCase()} · ${cart.reduce((s, r) => s + r.quantity, 0)} item`,
          Math.max(0, totalEst - discountAmount),
          selectedBusiness.id
        );
        return true;
      }

      const created = await businessesApi.createOrder(selectedBusiness.id, {
        items: cart.map((r) => ({ product_id: r.product.id, quantity: r.quantity })),
        payment_method: paymentMethod,
        customer_name: customerName || null,
        discount_amount: discountAmount,
        tax_percent: taxPercent,
        paid_amount: paidAmount,
        notes: notes || null,
        idempotency_key: idempotencyKey,
      });

      await pullFromServer(selectedBusiness.id);
      setActiveOrderModal(created);
      return true;
    } catch (err) {
      setLastError(extractApiError(err));
      return false;
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleAdjustStock = async (product: BusinessProduct, delta: number) => {
    if (!selectedBusiness) return;
    const nextStock = Math.max(0, product.stock + delta);
    setLastError(null);

    if (!isOnline) {
      await enqueueOperation(
        {
          kind: 'pos_stock_adjust',
          businessId: selectedBusiness.id,
          productId: product.id,
          productName: product.name,
          delta,
          newStock: nextStock,
        },
        `Ubah stok ${product.name} → ${nextStock}`,
        0,
        selectedBusiness.id
      );
      return;
    }

    try {
      await businessesApi.updateProduct(selectedBusiness.id, product.id, { stock: nextStock });
      await pullFromServer(selectedBusiness.id);
    } catch (err) {
      setLastError(extractApiError(err));
    }
  };

  const handleDeleteProduct = async (product: BusinessProduct) => {
    if (!selectedBusiness || !isOnline) return;
    setLastError(null);
    try {
      await businessesApi.deleteProduct(selectedBusiness.id, product.id);
      await pullFromServer(selectedBusiness.id);
      setSyncMessage(`Produk "${product.name}" berhasil dihapus.`);
    } catch (err) {
      setLastError(extractApiError(err));
    }
  };

  const handleCreateLedgerEntry = async (payload: {
    type: Exclude<BusinessLedgerType, 'sale'>;
    amount: number;
    entry_date: string;
    category: string;
    notes?: string | null;
    account_id?: number | null;
  }): Promise<boolean> => {
    if (!selectedBusiness) return false;
    setLastError(null);

    if (!isOnline) {
      await enqueueOperation(
        {
          kind: 'pos_ledger_create',
          businessId: selectedBusiness.id,
          businessName: selectedBusiness.name,
          data: {
            type: payload.type,
            amount: payload.amount,
            entry_date: payload.entry_date,
            category: payload.category,
            notes: payload.notes ?? null,
          },
        },
        `Kas ${payload.category}`,
        payload.amount,
        selectedBusiness.id
      );
      return true;
    }

    try {
      await businessesApi.createLedgerEntry(selectedBusiness.id, {
        ...payload,
        account_id: isPosOnly ? null : payload.account_id ?? null,
      });
      await pullFromServer(selectedBusiness.id);
      setSyncMessage('Mutasi kas usaha berhasil dicatat.');
      return true;
    } catch (err) {
      setLastError(extractApiError(err));
      return false;
    }
  };

  const handleCreateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBizName.trim() || !isOnline) return;
    setCreatingBiz(true);
    setLastError(null);
    try {
      const created = await businessesApi.create({
        name: newBizName.trim(),
        category: newBizCategory,
        initial_capital: Math.max(0, Number(newBizCapital) || 0),
        qris_merchant_name: newBizQrisName.trim() || newBizName.trim().toUpperCase(),
        description: newBizDesc.trim() || null,
      });
      setCreateBizOpen(false);
      setNewBizName('');
      setNewBizCapital('1000000');
      setNewBizQrisName('');
      setNewBizDesc('');
      setSelectedBusinessId(created.id);
      await pullFromServer(created.id);
      setSyncMessage(`Unit usaha "${created.name}" berhasil dibuat.`);
    } catch (err) {
      setLastError(extractApiError(err));
    } finally {
      setCreatingBiz(false);
    }
  };

  const openEditBusinessModal = () => {
    if (!selectedBusiness) return;
    setEditBizName(selectedBusiness.name);
    setEditBizCategory(selectedBusiness.category);
    setEditBizCapital(String(selectedBusiness.initial_capital ?? 0));
    setEditBizQrisName(selectedBusiness.qris_merchant_name || '');
    setEditBizDesc(selectedBusiness.description || '');
    setEditBizOpen(true);
  };

  const handleUpdateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBusiness || !editBizName.trim() || !isOnline) return;
    setSavingEditBiz(true);
    setLastError(null);
    try {
      await businessesApi.update(selectedBusiness.id, {
        name: editBizName.trim(),
        category: editBizCategory,
        initial_capital: Math.max(0, Number(editBizCapital) || 0),
        qris_merchant_name: editBizQrisName.trim() || null,
        description: editBizDesc.trim() || null,
      });
      setEditBizOpen(false);
      await pullFromServer(selectedBusiness.id);
      setSyncMessage('Pengaturan usaha berhasil disimpan.');
    } catch (err) {
      setLastError(extractApiError(err));
    } finally {
      setSavingEditBiz(false);
    }
  };

  const handleDeleteBusiness = async () => {
    if (!selectedBusiness || !isOnline) return;
    setDeletingBiz(true);
    setLastError(null);
    try {
      const removedName = selectedBusiness.name;
      await businessesApi.remove(selectedBusiness.id);
      setDeleteBizOpen(false);
      setEditBizOpen(false);
      await pullFromServer(null);
      setSyncMessage(`Unit usaha "${removedName}" telah dihapus.`);
    } catch (err) {
      setLastError(extractApiError(err));
    } finally {
      setDeletingBiz(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const navTabs: Array<{ id: PosTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'register', label: 'Kasir', icon: ShoppingBag },
    { id: 'catalog', label: 'Produk', icon: Package },
    { id: 'orders', label: 'Riwayat', icon: Receipt },
    { id: 'reports', label: 'Kas & Laporan', icon: BarChart3 },
  ];

  return (
    <div className="min-h-screen pos-warm bg-[#FAF6F0] text-[#261810] pb-28 lg:pb-10">
      <PosHeader
        userName={user?.name}
        businesses={snapshot.businesses}
        selectedBusiness={selectedBusiness}
        onOpenBusinessPicker={() => {
          setPickerSearch('');
          setPickerOpen(true);
        }}
        onOpenCreateBusiness={() => setCreateBizOpen(true)}
        onOpenEditBusiness={openEditBusinessModal}
        onOpenPendingQris={() => setActiveTab('orders')}
        isOnline={isOnline}
        simulatedOffline={simulatedOffline}
        onToggleSimulatedOffline={() => setSimulatedOffline((v) => !v)}
        pendingCount={pendingCount}
        syncing={syncing}
        onSync={() => void syncNow(false, selectedBusinessId)}
        isPosOnly={isPosOnly}
        onLogout={() => void handleLogout()}
      />

      {/* Overlapping Warm Cream Sheet Container (Cavosh rounded-t-[28px] transition) */}
      <main className="relative z-10 -mt-5 rounded-t-[28px] bg-[#FAF6F0] pt-5 px-3 sm:px-6">
        <div className="max-w-7xl mx-auto space-y-4">
          {/* Desktop Navigation Bar */}
          {selectedBusiness && (
            <div className="hidden lg:flex items-center justify-between gap-4">
              <div className="inline-flex items-center gap-1.5 p-1 bg-white border border-[#EDE4D8] rounded-2xl shadow-[0_2px_10px_rgba(59,35,22,0.03)]">
                {navTabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`h-10 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#2B1A12] text-[#FFFDF9] shadow-sm'
                          : 'text-[#6E5A4F] hover:bg-[#FAF6F0] hover:text-[#261810]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <span className="text-xs text-[#7C6558]">
                {selectedBusiness.category} · {selectedBusiness.products_count} menu aktif
              </span>
            </div>
          )}

          {lastError && <ErrorBanner message={lastError} />}
          {syncMessage && (
            <div
              role="status"
              className="px-4 py-2.5 rounded-2xl bg-[#FFF5E9] border border-[#F5CBA7] text-xs text-[#7C3A16] flex items-center justify-between gap-3"
            >
              <span>{syncMessage}</span>
              <button
                type="button"
                onClick={() => setSyncMessage(null)}
                className="font-semibold text-[#B44A18] hover:underline cursor-pointer shrink-0"
              >
                Tutup
              </button>
            </div>
          )}

          {loading && snapshot.businesses.length === 0 ? (
            <Card className="p-8 text-center text-xs text-[#7C6558] bg-white border-[#EDE4D8]">
              Memuat data kasir POS...
            </Card>
          ) : !selectedBusiness ? (
            <Card className="p-8 bg-white border-[#EDE4D8]">
              <EmptyState
                icon={<Store className="w-6 h-6 text-[#D95D24]" />}
                title="Belum ada unit usaha POS"
                description="Buat unit usaha pertama Anda untuk mulai mengelola menu, kasir QRIS/Tunai, dan laporan penjualan."
                actionLabel={isOnline ? 'Buat Unit Usaha Pertama' : undefined}
                onAction={isOnline ? () => setCreateBizOpen(true) : undefined}
              />
            </Card>
          ) : (
            <motion.div
              key={`${selectedBusiness.id}-${activeTab}`}
              initial={{ opacity: 0.94, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
            >
              {activeTab === 'register' && (
                <PosRegisterView
                  business={selectedBusiness}
                  products={activeDetails.products}
                  orders={activeDetails.orders}
                  isOnline={isOnline}
                  submitting={submittingOrder}
                  onSubmitOrder={handleSubmitOrder}
                  onOpenAddProduct={() => {
                    setEditingProduct(null);
                    setProductModalOpen(true);
                  }}
                />
              )}

              {activeTab === 'catalog' && (
                <PosCatalogView
                  products={activeDetails.products}
                  isOnline={isOnline}
                  onAddProduct={() => {
                    setEditingProduct(null);
                    setProductModalOpen(true);
                  }}
                  onEditProduct={(p) => {
                    setEditingProduct(p);
                    setProductModalOpen(true);
                  }}
                  onAdjustStock={handleAdjustStock}
                  onDeleteProduct={handleDeleteProduct}
                />
              )}

              {activeTab === 'orders' && (
                <PosOrdersView
                  orders={activeDetails.orders}
                  onInspectOrder={(order) => setActiveOrderModal(order)}
                />
              )}

              {activeTab === 'reports' && (
                <PosCashAndReportsView
                  business={selectedBusiness}
                  orders={activeDetails.orders}
                  ledger={activeDetails.ledger}
                  auditLogs={activeDetails.auditLogs}
                  accounts={accounts}
                  isPosOnly={isPosOnly}
                  isOnline={isOnline}
                  pendingOps={businessQueueOps}
                  onRetryOp={(id) => retryFailedOp(id, selectedBusiness.id)}
                  onDiscardOp={discardQueuedOp}
                  onCreateLedgerEntry={handleCreateLedgerEntry}
                />
              )}
            </motion.div>
          )}
        </div>
      </main>

      {/* Mobile Bottom Navigation Bar (56px, Cavosh warm terracotta active accent) */}
      <nav
        aria-label="Navigasi Kasir POS"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-[#FFFDF9]/95 backdrop-blur-md border-t border-[#EDE4D8] grid grid-cols-4 items-center pb-safe"
      >
        {navTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                active ? 'text-[#D95D24]' : 'text-[#8C776B] hover:text-[#261810]'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-semibold tracking-tight">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Modal: Pilih Unit Usaha (Cavosh Screen 8 "Choose Your Cafe") */}
      <Modal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="Pilih Unit Usaha"
        description="Ganti outlet atau unit usaha aktif untuk kasir POS."
        maxWidth="max-w-md"
      >
        <div className="space-y-3.5">
          {snapshot.businesses.length > 3 && (
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-[#9B867A] absolute left-3 pointer-events-none" />
              <input
                type="search"
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
                placeholder="Cari nama outlet atau kategori..."
                className="w-full h-10 pl-9 pr-3 text-xs bg-[#FBF7F2] border border-[#EDE4D8] rounded-xl text-[#261810] focus:outline-none focus:border-[#D95D24]"
              />
            </div>
          )}

          <div className="space-y-2 max-h-72 overflow-y-auto">
            {filteredBusinesses.map((biz) => {
              const isSelected = biz.id === selectedBusinessId;
              return (
                <button
                  key={biz.id}
                  type="button"
                  onClick={() => handleSelectBusiness(biz.id)}
                  className={`w-full text-left p-3 rounded-2xl border flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#FFF5E9] border-[#D95D24]'
                      : 'bg-[#FBF7F2] border-[#EDE4D8] hover:border-[#D95D24]/45'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-[#382015] text-[#FDBA74] flex items-center justify-center shrink-0">
                      <Coffee className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#261810] truncate">{biz.name}</p>
                      <p className="text-[11px] text-[#7C6558] truncate">
                        {biz.category} · Kas {formatIDR(biz.cash_balance)}
                      </p>
                    </div>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      isSelected ? 'border-[#D95D24]' : 'border-[#D1C3B4]'
                    }`}
                  >
                    {isSelected && <span className="w-2.5 h-2.5 rounded-full bg-[#D95D24]" />}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#F3ECE3]">
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => {
                setPickerOpen(false);
                setCreateBizOpen(true);
              }}
              className="h-10 px-3.5 rounded-xl bg-[#D95D24] hover:bg-[#C04B15] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Usaha
            </button>
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="h-10 px-4 rounded-xl border border-[#EDE4D8] text-xs font-semibold text-[#5D493D] hover:bg-[#FBF7F2] cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      </Modal>

      {/* Product Add/Edit Modal */}
      {selectedBusiness && (
        <ProductFormModal
          open={productModalOpen}
          businessId={selectedBusiness.id}
          product={editingProduct}
          onClose={() => setProductModalOpen(false)}
          onSuccess={() => void pullFromServer(selectedBusiness.id)}
        />
      )}

      {/* QRIS & Receipt Modal */}
      <QrisPaymentModal
        open={Boolean(activeOrderModal)}
        order={activeOrderModal}
        canEdit={isOnline && Boolean(activeOrderModal && activeOrderModal.id > 0)}
        warmTheme
        onClose={() => setActiveOrderModal(null)}
        onOrderUpdated={(updated) => {
          setActiveOrderModal(updated);
          if (selectedBusiness) {
            void pullFromServer(selectedBusiness.id);
          }
        }}
      />

      {/* Modal: Tambah Usaha */}
      <Modal
        open={createBizOpen}
        onClose={() => setCreateBizOpen(false)}
        title="Tambah Unit Usaha POS"
        description="Buat unit usaha baru untuk katalog menu, kasir, dan laporan kas terpisah."
      >
        <form onSubmit={handleCreateBusiness} className="space-y-4">
          <Input
            label="Nama Usaha / Toko"
            placeholder="Misal: Kedai Kopi Nusantara"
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
              placeholder="KEDAI KOPI NUSANTARA"
              value={newBizQrisName}
              onChange={(e) => setNewBizQrisName(e.target.value)}
            />
          </div>
          <Input
            label="Modal Awal Kas Usaha (Rp)"
            type="number"
            min="0"
            value={newBizCapital}
            onChange={(e) => setNewBizCapital(e.target.value)}
          />
          <Input
            label="Deskripsi Singkat (Opsional)"
            placeholder="Catatan usaha"
            value={newBizDesc}
            onChange={(e) => setNewBizDesc(e.target.value)}
          />
          <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setCreateBizOpen(false)}>
              Batal
            </Button>
            <Button type="submit" disabled={creatingBiz} className="bg-[#2B1A12] hover:bg-[#1E110B] text-white">
              <Building2 className="w-4 h-4" />
              {creatingBiz ? 'Menyimpan...' : 'Simpan Usaha'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Atur Usaha */}
      {selectedBusiness && (
        <Modal
          open={editBizOpen}
          onClose={() => setEditBizOpen(false)}
          title="Pengaturan Unit Usaha"
          description="Ubah nama, kategori, modal awal, atau nama merchant QRIS usaha."
        >
          <form onSubmit={handleUpdateBusiness} className="space-y-4">
            <Input
              label="Nama Usaha / Toko"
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
              </Select>
              <Input
                label="Modal Awal Usaha (Rp)"
                type="number"
                min="0"
                value={editBizCapital}
                onChange={(e) => setEditBizCapital(e.target.value)}
                required
              />
            </div>
            <Input
              label="Nama Merchant QRIS"
              value={editBizQrisName}
              onChange={(e) => setEditBizQrisName(e.target.value)}
            />
            <Input
              label="Deskripsi Singkat"
              value={editBizDesc}
              onChange={(e) => setEditBizDesc(e.target.value)}
            />
            <div className="flex items-center justify-between gap-2.5 pt-2 border-t border-slate-100">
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
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={() => setEditBizOpen(false)}>
                  Batal
                </Button>
                <Button type="submit" disabled={savingEditBiz} className="bg-[#2B1A12] hover:bg-[#1E110B] text-white">
                  <Settings2 className="w-4 h-4" />
                  {savingEditBiz ? 'Menyimpan...' : 'Simpan'}
                </Button>
              </div>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal: Konfirmasi Hapus Usaha */}
      {selectedBusiness && (
        <Modal
          open={deleteBizOpen}
          onClose={() => !deletingBiz && setDeleteBizOpen(false)}
          title={`Hapus "${selectedBusiness.name}"?`}
          description="Menghapus usaha akan menghapus seluruh produk, order POS, dan catatan kas usaha ini."
          maxWidth="max-w-md"
        >
          <div className="space-y-4">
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
                onClick={() => void handleDeleteBusiness()}
                className="bg-red-600 hover:bg-red-700 text-white border-red-600"
              >
                <Trash2 className="w-4 h-4" />
                {deletingBiz ? 'Menghapus...' : 'Ya, Hapus Permanen'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
