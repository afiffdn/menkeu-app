import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Banknote,
  Building2,
  Coffee,
  Minus,
  Plus,
  QrCode,
  Search,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { resolveApiMediaUrl } from '../../services/api';
import type { Business, BusinessProduct, PosOrder, PosPaymentMethod } from '../../types/finance';
import { formatIDR } from '../../utils/finance';
import { computeCartTotals } from '../../utils/pos';
import { Card, EmptyState } from '../ui/Primitives';

export interface PosCartRow {
  product: BusinessProduct;
  quantity: number;
}

interface PosRegisterViewProps {
  business: Business;
  products: BusinessProduct[];
  orders?: PosOrder[];
  isOnline: boolean;
  submitting: boolean;
  onSubmitOrder: (payload: {
    cart: PosCartRow[];
    paymentMethod: PosPaymentMethod;
    customerName: string;
    discountAmount: number;
    taxPercent: number;
    paidAmount: number;
    notes: string;
  }) => Promise<boolean>;
  onOpenAddProduct: () => void;
}

function ProductThumb({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className="w-full h-full bg-gradient-to-br from-[#F7EFE6] to-[#EFE1D1] flex items-center justify-center text-[#9E6B4B]">
        <Coffee className="w-7 h-7" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
    />
  );
}

export function PosRegisterView({
  business,
  products,
  orders = [],
  isOnline,
  submitting,
  onSubmitOrder,
  onOpenAddProduct,
}: PosRegisterViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [cart, setCart] = useState<PosCartRow[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [taxPercent, setTaxPercent] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>(isOnline ? 'qris' : 'cash');
  const [paidAmountInput, setPaidAmountInput] = useState('');
  const [notes, setNotes] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const activeProducts = useMemo(() => products.filter((p) => p.is_active), [products]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of activeProducts) {
      if (p.category) set.add(p.category);
    }
    return ['all', ...Array.from(set)];
  }, [activeProducts]);

  // Frequently ordered quick picks derived from real order history (fallback to top available items)
  const frequentProducts = useMemo(() => {
    if (activeProducts.length === 0) return [];
    const freqMap = new Map<number, number>();
    for (const ord of orders) {
      if (ord.payment_status !== 'paid') continue;
      for (const item of ord.items) {
        if (item.product_id) {
          freqMap.set(item.product_id, (freqMap.get(item.product_id) || 0) + item.quantity);
        }
      }
    }
    const available = activeProducts.filter((p) => !p.track_stock || p.stock > 0);
    return [...available]
      .sort((a, b) => (freqMap.get(b.id) || 0) - (freqMap.get(a.id) || 0))
      .slice(0, 4);
  }, [activeProducts, orders]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeProducts.filter((p) => {
      if (selectedCategory !== 'all' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [activeProducts, selectedCategory, searchQuery]);

  const cartTotals = useMemo(
    () =>
      computeCartTotals(
        cart.map((row) => ({
          product_id: row.product.id,
          selling_price: row.product.selling_price,
          cost_price: row.product.cost_price,
          quantity: row.quantity,
        })),
        Number(discountAmount) || 0,
        Number(taxPercent) || 0
      ),
    [cart, discountAmount, taxPercent]
  );

  const paidNum = Number(paidAmountInput) || 0;
  const changeDue =
    paymentMethod === 'cash' ? Math.max(0, paidNum - cartTotals.total_amount) : 0;

  const addToCart = (product: BusinessProduct) => {
    setLocalError(null);
    if (product.track_stock && product.stock <= 0) {
      setLocalError(`Stok "${product.name}" sedang habis.`);
      return;
    }
    setCart((prev) => {
      const idx = prev.findIndex((r) => r.product.id === product.id);
      if (idx >= 0) {
        const nextQty = prev[idx].quantity + 1;
        if (product.track_stock && nextQty > product.stock) {
          setLocalError(`Stok "${product.name}" hanya tersisa ${product.stock}.`);
          return prev;
        }
        return prev.map((r, i) => (i === idx ? { ...r, quantity: nextQty } : r));
      }
      return [...prev, { product, quantity: 1 }];
    });
  };

  const updateCartQty = (productId: number, delta: number) => {
    setLocalError(null);
    setCart((prev) =>
      prev
        .map((row) => {
          if (row.product.id !== productId) return row;
          const next = row.quantity + delta;
          if (next <= 0) return null;
          if (row.product.track_stock && next > row.product.stock) {
            setLocalError(`Stok "${row.product.name}" hanya tersisa ${row.product.stock}.`);
            return row;
          }
          return { ...row, quantity: next };
        })
        .filter((r): r is PosCartRow => Boolean(r))
    );
  };

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (cart.length === 0) {
      setLocalError('Keranjang masih kosong. Pilih produk terlebih dahulu.');
      return;
    }
    if (!isOnline && paymentMethod === 'qris') {
      setLocalError('QRIS dinamis membutuhkan koneksi internet. Gunakan metode Tunai atau Transfer saat offline.');
      return;
    }

    const effectivePaid =
      paymentMethod === 'cash'
        ? paidAmountInput.trim() === ''
          ? cartTotals.total_amount
          : paidNum
        : cartTotals.total_amount;

    if (paymentMethod === 'cash' && effectivePaid < cartTotals.total_amount) {
      setLocalError('Nominal tunai diterima kurang dari total tagihan.');
      return;
    }

    const ok = await onSubmitOrder({
      cart,
      paymentMethod,
      customerName: customerName.trim(),
      discountAmount: Number(discountAmount) || 0,
      taxPercent: Number(taxPercent) || 0,
      paidAmount: effectivePaid,
      notes: notes.trim(),
    });

    if (ok) {
      setCart([]);
      setCustomerName('');
      setDiscountAmount('0');
      setTaxPercent('0');
      setPaidAmountInput('');
      setNotes('');
    }
  };

  const quickCashValues = useMemo(() => {
    const t = cartTotals.total_amount;
    if (t <= 0) return [10000, 20000, 50000, 100000];
    const presets = new Set<number>([
      t,
      Math.ceil(t / 10000) * 10000,
      Math.ceil(t / 50000) * 50000,
      100000,
    ]);
    return Array.from(presets)
      .filter((v) => v >= t)
      .slice(0, 4);
  }, [cartTotals.total_amount]);

  const showFrequentRow =
    searchQuery.trim() === '' && selectedCategory === 'all' && frequentProducts.length > 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Warm Search, Categories, Frequently Ordered & Product Grid */}
      <div className="lg:col-span-7 xl:col-span-8 space-y-4">
        {/* Search & Categories Card */}
        <div className="bg-white border border-[#EDE4D8] rounded-2xl p-3 sm:p-3.5 shadow-[0_2px_12px_rgba(59,35,22,0.04)] space-y-3">
          <div className="relative flex items-center">
            <label htmlFor="pos-product-search" className="sr-only">
              Cari produk atau SKU
            </label>
            <input
              id="pos-product-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari menu, minuman, SKU, atau kategori..."
              className="w-full h-11 pl-3.5 pr-12 text-sm bg-[#FBF7F2] border border-[#EDE4D8] rounded-xl text-[#261810] placeholder:text-[#9B867A] focus:outline-none focus:ring-2 focus:ring-[#D95D24]/20 focus:border-[#D95D24]"
            />
            <span
              aria-hidden="true"
              className="absolute right-1.5 w-8 h-8 rounded-lg bg-[#D95D24] text-white flex items-center justify-center pointer-events-none"
            >
              <Search className="w-4 h-4" />
            </span>
          </div>

          {categories.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
              {categories.map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#D95D24] text-white shadow-sm'
                        : 'bg-[#FBF7F2] border border-[#EDE4D8] text-[#5D493D] hover:border-[#D95D24]/45 hover:text-[#261810]'
                    }`}
                  >
                    {cat === 'all' ? 'Semua Menu' : cat}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Frequently Ordered Horizontal Quick-Pick Row (Cavosh Screen 4 style) */}
        {showFrequentRow && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <h3 className="text-xs font-semibold text-[#6E5A4F]">Sering Dipesan</h3>
              <span className="text-[11px] text-[#9B867A]">Ketuk cepat untuk tambah</span>
            </div>
            <div className="flex items-stretch gap-3 overflow-x-auto no-scrollbar pb-1">
              {frequentProducts.map((product) => {
                const thumbUrl = product.image_url ? resolveApiMediaUrl(product.image_url) : null;
                return (
                  <button
                    key={`freq-${product.id}`}
                    type="button"
                    onClick={() => addToCart(product)}
                    className="group w-64 shrink-0 text-left bg-white border border-[#EDE4D8] hover:border-[#D95D24]/60 rounded-2xl p-2.5 flex items-center gap-3 shadow-[0_2px_10px_rgba(59,35,22,0.03)] transition-all cursor-pointer"
                  >
                    <div className="w-14 h-14 rounded-xl bg-[#F7EFE6] overflow-hidden shrink-0">
                      <ProductThumb src={thumbUrl} alt={product.name} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#261810] truncate">{product.name}</p>
                      <p className="text-[11px] text-[#7C6558] truncate">{product.category}</p>
                      <p className="text-xs font-bold font-mono tabular-nums text-[#261810] mt-0.5">
                        {formatIDR(product.selling_price)}
                      </p>
                    </div>
                    <span
                      aria-hidden="true"
                      className="w-8 h-8 rounded-full bg-[#D95D24] group-hover:bg-[#C04B15] text-white flex items-center justify-center shrink-0 transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Product Menu Grid (Cavosh Screen 5 style) */}
        {filteredProducts.length === 0 ? (
          <Card className="p-6 bg-white border-[#EDE4D8]">
            <EmptyState
              icon={<Coffee className="w-6 h-6 text-[#D95D24]" />}
              title={activeProducts.length === 0 ? 'Belum ada produk di kasir ini' : 'Produk tidak ditemukan'}
              description={
                activeProducts.length === 0
                  ? `Tambahkan menu makanan atau minuman untuk "${business.name}" agar kasir dapat memproses transaksi.`
                  : 'Coba ubah kata kunci pencarian atau pilih kategori lain.'
              }
              actionLabel={activeProducts.length === 0 && isOnline ? 'Tambah Produk Pertama' : undefined}
              onAction={activeProducts.length === 0 && isOnline ? onOpenAddProduct : undefined}
            />
          </Card>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-3.5">
            {filteredProducts.map((product) => {
              const inCart = cart.find((r) => r.product.id === product.id)?.quantity ?? 0;
              const isOut = product.track_stock && product.stock <= 0;
              const isLow = product.track_stock && product.stock > 0 && product.stock <= product.low_stock_threshold;
              const thumbUrl = product.image_url ? resolveApiMediaUrl(product.image_url) : null;

              return (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => addToCart(product)}
                  disabled={isOut}
                  className={`group text-left bg-white border rounded-2xl p-2.5 sm:p-3 flex flex-col justify-between gap-2.5 transition-all cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D95D24] ${
                    inCart > 0
                      ? 'border-[#D95D24] shadow-[0_6px_18px_rgba(217,93,36,0.12)]'
                      : 'border-[#EDE4D8] shadow-[0_2px_10px_rgba(59,35,22,0.04)] hover:border-[#D95D24]/50 hover:-translate-y-0.5'
                  }`}
                >
                  <div className="relative h-28 sm:h-32 w-full rounded-xl bg-[#F7EFE6] overflow-hidden">
                    <ProductThumb src={thumbUrl} alt={product.name} />
                    {inCart > 0 && (
                      <span className="absolute top-2 right-2 min-w-[26px] h-[26px] px-1.5 rounded-lg bg-[#2B1A12] text-[#FFFDF9] text-xs font-bold font-mono tabular-nums flex items-center justify-center shadow">
                        {inCart}×
                      </span>
                    )}
                  </div>

                  <div className="flex-1 flex flex-col justify-between gap-2 w-full">
                    <div>
                      <p className="text-xs sm:text-sm font-semibold text-[#261810] line-clamp-2 leading-snug">
                        {product.name}
                      </p>
                      <p className="text-[11px] text-[#7C6558] mt-1">
                        <span>{product.category}</span>
                        <span aria-hidden="true"> · </span>
                        <span className={isOut ? 'text-[#C8372D] font-semibold' : isLow ? 'text-[#B45309] font-semibold' : ''}>
                          {!product.track_stock
                            ? 'Tanpa batas'
                            : isOut
                            ? 'Stok habis'
                            : `Stok ${product.stock}`}
                        </span>
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <p className="text-sm font-bold font-mono tabular-nums text-[#261810]">
                        {formatIDR(product.selling_price)}
                      </p>
                      <span
                        aria-hidden="true"
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                          isOut
                            ? 'bg-[#EDE4D8] text-[#9B867A]'
                            : 'bg-[#D95D24] group-hover:bg-[#C04B15] text-white shadow-sm'
                        }`}
                      >
                        <Plus className="w-4 h-4" />
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Right: Warm Cart & Checkout Panel (Cavosh Screen 10 & 12 style) */}
      <div id="pos-cart-panel" className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-5">
        <div className="bg-white border border-[#EDE4D8] rounded-3xl p-4 sm:p-5 shadow-[0_8px_24px_rgba(59,35,22,0.06)] space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#F3ECE3]">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-[#FFF1E8] text-[#D95D24] flex items-center justify-center">
                <ShoppingBag className="w-4 h-4" />
              </div>
              <h2 className="text-base font-bold text-[#261810]">Keranjang Kasir</h2>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-mono tabular-nums text-[#7C6558]">
                {cartTotals.total_items} item
              </span>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="text-xs font-semibold text-[#C8372D] hover:underline cursor-pointer"
                >
                  Kosongkan
                </button>
              )}
            </div>
          </div>

          {localError && (
            <div role="alert" className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-[#C8372D]">
              {localError}
            </div>
          )}

          {cart.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#7C6558]">
              Ketuk menu di sebelah kiri untuk menambahkan ke pesanan.
            </div>
          ) : (
            <div className="divide-y divide-[#F3ECE3] max-h-64 overflow-y-auto pr-1">
              {cart.map((row) => {
                const thumbUrl = row.product.image_url ? resolveApiMediaUrl(row.product.image_url) : null;
                return (
                  <div key={row.product.id} className="py-2.5 flex items-center justify-between gap-2.5">
                    <div className="w-11 h-11 rounded-xl bg-[#F7EFE6] overflow-hidden shrink-0">
                      <ProductThumb src={thumbUrl} alt={row.product.name} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#261810] truncate">{row.product.name}</p>
                      <p className="text-[11px] text-[#7C6558] font-mono tabular-nums">
                        {formatIDR(row.product.selling_price)} × {row.quantity} ={' '}
                        <span className="font-semibold text-[#261810]">
                          {formatIDR(row.product.selling_price * row.quantity)}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCartQty(row.product.id, -1)}
                        aria-label={`Kurangi ${row.product.name}`}
                        className="w-8 h-8 rounded-full border border-[#EDE4D8] bg-[#FBF7F2] text-[#5D493D] hover:bg-[#F3E9DC] inline-flex items-center justify-center cursor-pointer"
                      >
                        {row.quantity === 1 ? (
                          <Trash2 className="w-3.5 h-3.5 text-[#C8372D]" />
                        ) : (
                          <Minus className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <span className="w-6 text-center text-xs font-mono tabular-nums font-bold text-[#261810]">
                        {row.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(row.product.id, 1)}
                        aria-label={`Tambah ${row.product.name}`}
                        className="w-8 h-8 rounded-full bg-[#D95D24] hover:bg-[#C04B15] text-white inline-flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <form onSubmit={handleCheckout} className="space-y-3.5 pt-2 border-t border-[#F3ECE3]">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-1">
                <label htmlFor="pos-customer" className="block text-[11px] font-medium text-[#6E5A4F] mb-1">
                  Pelanggan
                </label>
                <input
                  id="pos-customer"
                  type="text"
                  placeholder="Meja / Nama"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs bg-[#FBF7F2] border border-[#EDE4D8] rounded-xl text-[#261810] placeholder:text-[#9B867A] focus:outline-none focus:border-[#D95D24]"
                />
              </div>
              <div>
                <label htmlFor="pos-discount" className="block text-[11px] font-medium text-[#6E5A4F] mb-1">
                  Diskon (Rp)
                </label>
                <input
                  id="pos-discount"
                  type="number"
                  min="0"
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-[#FBF7F2] border border-[#EDE4D8] rounded-xl text-[#261810] focus:outline-none focus:border-[#D95D24]"
                />
              </div>
              <div>
                <label htmlFor="pos-tax" className="block text-[11px] font-medium text-[#6E5A4F] mb-1">
                  Pajak (%)
                </label>
                <input
                  id="pos-tax"
                  type="number"
                  min="0"
                  max="100"
                  value={taxPercent}
                  onChange={(e) => setTaxPercent(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-[#FBF7F2] border border-[#EDE4D8] rounded-xl text-[#261810] focus:outline-none focus:border-[#D95D24]"
                />
              </div>
            </div>

            {/* Payment Method (Cavosh Screen 12 rounded icon tiles) */}
            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-[#6E5A4F]">Metode Pembayaran</span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'qris', label: 'QRIS', icon: QrCode },
                    { id: 'cash', label: 'Tunai', icon: Banknote },
                    { id: 'transfer', label: 'Transfer', icon: Building2 },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = paymentMethod === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setPaymentMethod(m.id);
                        setLocalError(null);
                      }}
                      className={`py-2.5 px-2 rounded-2xl border text-xs font-semibold flex flex-col items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#FFF1E8] border-[#D95D24] text-[#9A3412]'
                          : 'bg-[#FBF7F2] border-[#EDE4D8] text-[#5D493D] hover:border-[#D95D24]/40'
                      }`}
                    >
                      <span
                        className={`w-8 h-8 rounded-full flex items-center justify-center ${
                          active ? 'bg-[#D95D24] text-white' : 'bg-white text-[#6E5A4F] border border-[#EDE4D8]'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>
              {!isOnline && paymentMethod === 'qris' && (
                <p className="text-[11px] text-[#B45309]">
                  QRIS dinamis tidak tersedia saat offline. Pilih Tunai atau Transfer untuk antrean offline.
                </p>
              )}
            </div>

            {paymentMethod === 'cash' && (
              <div className="space-y-2 p-3 rounded-2xl bg-[#FBF7F2] border border-[#EDE4D8]">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="pos-cash-paid" className="text-xs font-medium text-[#5D493D]">
                    Uang Diterima (Rp)
                  </label>
                  <span className="text-xs font-mono tabular-nums font-semibold text-[#2E7D4F]">
                    Kembalian: {formatIDR(changeDue)}
                  </span>
                </div>
                <input
                  id="pos-cash-paid"
                  type="number"
                  min="0"
                  placeholder={String(cartTotals.total_amount || 0)}
                  value={paidAmountInput}
                  onChange={(e) => setPaidAmountInput(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white border border-[#EDE4D8] rounded-xl text-[#261810] focus:outline-none focus:border-[#D95D24]"
                />
                <div className="grid grid-cols-4 gap-1.5">
                  {quickCashValues.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setPaidAmountInput(String(amt))}
                      className="h-8 px-1.5 rounded-lg bg-white border border-[#EDE4D8] text-[11px] font-mono tabular-nums font-semibold text-[#5D493D] hover:bg-[#FFF1E8] hover:border-[#D95D24]/40 cursor-pointer truncate"
                    >
                      {amt === cartTotals.total_amount && amt > 0 ? 'Pas' : formatIDR(amt)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <input
              type="text"
              aria-label="Catatan transaksi POS"
              placeholder="Catatan tambahan (opsional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full h-9 px-3 text-xs bg-[#FBF7F2] border border-[#EDE4D8] rounded-xl text-[#261810] placeholder:text-[#9B867A] focus:outline-none focus:border-[#D95D24]"
            />

            <div className="pt-2.5 border-t border-dashed border-[#DFD2C3] space-y-1 text-xs">
              <div className="flex justify-between text-[#7C6558]">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatIDR(cartTotals.subtotal)}</span>
              </div>
              {cartTotals.discount_amount > 0 && (
                <div className="flex justify-between text-[#2E7D4F]">
                  <span>Diskon</span>
                  <span className="font-mono tabular-nums">-{formatIDR(cartTotals.discount_amount)}</span>
                </div>
              )}
              {cartTotals.tax_amount > 0 && (
                <div className="flex justify-between text-[#7C6558]">
                  <span>Pajak</span>
                  <span className="font-mono tabular-nums">{formatIDR(cartTotals.tax_amount)}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold text-[#261810] pt-1">
                <span>Total Bayar</span>
                <span className="font-mono tabular-nums">{formatIDR(cartTotals.total_amount)}</span>
              </div>
              <div className="flex justify-between text-[11px] text-[#7C6558]">
                <span>Estimasi Margin Kotor</span>
                <span className="font-mono tabular-nums text-[#2E7D4F] font-semibold">
                  {formatIDR(cartTotals.estimated_profit)}
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || cart.length === 0 || (!isOnline && paymentMethod === 'qris')}
              className="w-full h-12 rounded-2xl bg-[#2B1A12] hover:bg-[#1E110B] text-[#FFFDF9] text-sm font-semibold disabled:opacity-45 disabled:cursor-not-allowed transition-all active:scale-[0.99] cursor-pointer shadow-sm"
            >
              {submitting
                ? 'Memproses...'
                : !isOnline
                ? `Simpan Offline (${paymentMethod.toUpperCase()})`
                : paymentMethod === 'qris'
                ? 'Buat Tagihan QRIS'
                : 'Proses Pembayaran'}
            </button>
          </form>
        </div>
      </div>

      {/* Compact Mobile Floating Cart Jump Bar (only visible when cart > 0 on mobile, within 15% sticky budget) */}
      {cart.length > 0 && (
        <div className="lg:hidden fixed bottom-16 left-3 right-3 z-20">
          <button
            type="button"
            onClick={() => {
              document.getElementById('pos-cart-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            className="w-full h-11 px-4 rounded-2xl bg-[#2B1A12] text-[#FFFDF9] shadow-lg flex items-center justify-between text-xs font-semibold cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-[#FDBA74]" />
              <span>{cartTotals.total_items} item di keranjang</span>
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[#FDBA74]">
              {formatIDR(cartTotals.total_amount)}
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
