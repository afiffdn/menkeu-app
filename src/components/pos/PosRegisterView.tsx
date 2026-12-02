import React, { useMemo, useState } from 'react';
import {
  Banknote,
  Building2,
  Minus,
  Package,
  Plus,
  QrCode,
  Search,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { resolveApiMediaUrl } from '../../services/api';
import type { Business, BusinessProduct, PosPaymentMethod } from '../../types/finance';
import { formatIDR } from '../../utils/finance';
import { computeCartTotals } from '../../utils/pos';
import { Button, Card, EmptyState } from '../ui/Primitives';

export interface PosCartRow {
  product: BusinessProduct;
  quantity: number;
}

interface PosRegisterViewProps {
  business: Business;
  products: BusinessProduct[];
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
      <div className="w-full h-full bg-gradient-to-br from-slate-100 to-teal-50/70 flex items-center justify-center text-teal-700/60">
        <Package className="w-7 h-7" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
}

export function PosRegisterView({
  business,
  products,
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

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Product Catalog Grid */}
      <div className="lg:col-span-7 xl:col-span-8 space-y-3.5">
        <Card className="p-3.5 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="pos-product-search" className="sr-only">
              Cari produk atau SKU
            </label>
            <input
              id="pos-product-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama produk, SKU, atau kategori..."
              className="w-full h-11 pl-9 pr-3 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          {categories.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {categories.map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                    }`}
                  >
                    {cat === 'all' ? 'Semua Menu' : cat}
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        {filteredProducts.length === 0 ? (
          <Card className="p-6">
            <EmptyState
              icon={<Package className="w-6 h-6" />}
              title={activeProducts.length === 0 ? 'Belum ada produk di kasir ini' : 'Produk tidak ditemukan'}
              description={
                activeProducts.length === 0
                  ? `Tambahkan produk untuk "${business.name}" agar kasir dapat memproses transaksi.`
                  : 'Coba ubah kata kunci pencarian atau pilih kategori lain.'
              }
              actionLabel={activeProducts.length === 0 && isOnline ? 'Tambah Produk Pertama' : undefined}
              onAction={activeProducts.length === 0 && isOnline ? onOpenAddProduct : undefined}
            />
          </Card>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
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
                  className={`group text-left bg-white border rounded-2xl overflow-hidden flex flex-col transition-all cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    inCart > 0
                      ? 'border-teal-600 shadow-sm'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="relative h-28 w-full bg-slate-100 overflow-hidden">
                    <ProductThumb src={thumbUrl} alt={product.name} />
                    {inCart > 0 && (
                      <span className="absolute top-2 right-2 min-w-[26px] h-[26px] px-1.5 rounded-lg bg-teal-600 text-white text-xs font-bold font-mono tabular-nums flex items-center justify-center shadow">
                        {inCart}×
                      </span>
                    )}
                  </div>
                  <div className="p-3 flex-1 flex flex-col justify-between gap-2 w-full">
                    <div>
                      <p className="text-xs sm:text-sm font-semibold text-slate-900 line-clamp-2 leading-snug">
                        {product.name}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1">
                        <span>{product.category}</span>
                        <span aria-hidden="true"> · </span>
                        <span className={isOut ? 'text-red-600 font-semibold' : isLow ? 'text-amber-700 font-semibold' : ''}>
                          {!product.track_stock
                            ? 'Tanpa batas'
                            : isOut
                            ? 'Stok habis'
                            : `Stok ${product.stock}`}
                        </span>
                      </p>
                    </div>
                    <p className="text-sm font-bold font-mono tabular-nums text-teal-800">
                      {formatIDR(product.selling_price)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Checkout & Cart Panel */}
      <div className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-[72px]">
        <Card className="p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-teal-700" />
              <h2 className="text-sm font-bold text-slate-900">Keranjang Kasir</h2>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {cartTotals.total_items} item
              </span>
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
          </div>

          {localError && (
            <div role="alert" className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {localError}
            </div>
          )}

          {cart.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              Ketuk produk di sebelah kiri untuk menambahkan ke pesanan.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto pr-1">
              {cart.map((row) => (
                <div key={row.product.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-900 truncate">{row.product.name}</p>
                    <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {formatIDR(row.product.selling_price)} × {row.quantity} ={' '}
                      <span className="font-semibold text-slate-800">
                        {formatIDR(row.product.selling_price * row.quantity)}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateCartQty(row.product.id, -1)}
                      aria-label={`Kurangi ${row.product.name}`}
                      className="w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center cursor-pointer"
                    >
                      {row.quantity === 1 ? <Trash2 className="w-3.5 h-3.5 text-red-600" /> : <Minus className="w-3.5 h-3.5" />}
                    </button>
                    <span className="w-6 text-center text-xs font-mono tabular-nums font-semibold">
                      {row.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateCartQty(row.product.id, 1)}
                      aria-label={`Tambah ${row.product.name}`}
                      className="w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleCheckout} className="space-y-3 pt-2 border-t border-slate-100">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-1">
                <label htmlFor="pos-customer" className="block text-[11px] font-medium text-slate-600 mb-1">
                  Pelanggan
                </label>
                <input
                  id="pos-customer"
                  type="text"
                  placeholder="Meja / Nama"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </div>
              <div>
                <label htmlFor="pos-discount" className="block text-[11px] font-medium text-slate-600 mb-1">
                  Diskon (Rp)
                </label>
                <input
                  id="pos-discount"
                  type="number"
                  min="0"
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </div>
              <div>
                <label htmlFor="pos-tax" className="block text-[11px] font-medium text-slate-600 mb-1">
                  Pajak (%)
                </label>
                <input
                  id="pos-tax"
                  type="number"
                  min="0"
                  max="100"
                  value={taxPercent}
                  onChange={(e) => setTaxPercent(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </div>
            </div>

            {/* Payment Method */}
            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-slate-600">Metode Pembayaran</span>
              <div className="grid grid-cols-3 gap-1.5">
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
                      className={`min-h-[42px] px-2 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      {m.label}
                    </button>
                  );
                })}
              </div>
              {!isOnline && paymentMethod === 'qris' && (
                <p className="text-[11px] text-amber-700">
                  QRIS dinamis tidak tersedia saat offline. Pilih Tunai atau Transfer untuk mencatat ke antrean offline.
                </p>
              )}
            </div>

            {paymentMethod === 'cash' && (
              <div className="space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="pos-cash-paid" className="text-xs font-medium text-slate-700">
                    Uang Diterima (Rp)
                  </label>
                  <span className="text-xs font-mono tabular-nums font-semibold text-teal-700">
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
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
                />
                <div className="grid grid-cols-4 gap-1.5">
                  {quickCashValues.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setPaidAmountInput(String(amt))}
                      className="h-8 px-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-mono tabular-nums font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer truncate"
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
              className="w-full h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
            />

            <div className="pt-2 border-t border-slate-100 space-y-1 text-xs">
              <div className="flex justify-between text-slate-500">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatIDR(cartTotals.subtotal)}</span>
              </div>
              {cartTotals.discount_amount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Diskon</span>
                  <span className="font-mono tabular-nums">-{formatIDR(cartTotals.discount_amount)}</span>
                </div>
              )}
              {cartTotals.tax_amount > 0 && (
                <div className="flex justify-between text-slate-500">
                  <span>Pajak</span>
                  <span className="font-mono tabular-nums">{formatIDR(cartTotals.tax_amount)}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold text-slate-900 pt-1">
                <span>Total Bayar</span>
                <span className="font-mono tabular-nums">{formatIDR(cartTotals.total_amount)}</span>
              </div>
              <div className="flex justify-between text-[11px] text-slate-500">
                <span>Estimasi Margin Kotor</span>
                <span className="font-mono tabular-nums text-emerald-700 font-semibold">
                  {formatIDR(cartTotals.estimated_profit)}
                </span>
              </div>
            </div>

            <Button
              type="submit"
              size="lg"
              disabled={submitting || cart.length === 0 || (!isOnline && paymentMethod === 'qris')}
              className="w-full h-12"
            >
              {submitting
                ? 'Memproses...'
                : !isOnline
                ? `Simpan Offline (${paymentMethod.toUpperCase()})`
                : paymentMethod === 'qris'
                ? 'Buat Tagihan QRIS'
                : 'Proses Pembayaran'}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
