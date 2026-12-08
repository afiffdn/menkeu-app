import React, { useMemo, useState } from 'react';
import { Coffee, Edit3, Minus, Plus, Search, Trash2 } from 'lucide-react';
import { resolveApiMediaUrl } from '../../services/api';
import type { BusinessProduct } from '../../types/finance';
import { formatIDR } from '../../utils/finance';
import { computeProductMargin } from '../../utils/pos';
import { Card, EmptyState } from '../ui/Primitives';

interface PosCatalogViewProps {
  products: BusinessProduct[];
  isOnline: boolean;
  onAddProduct: () => void;
  onEditProduct: (product: BusinessProduct) => void;
  onAdjustStock: (product: BusinessProduct, delta: number) => Promise<void>;
  onDeleteProduct: (product: BusinessProduct) => Promise<void>;
}

export function PosCatalogView({
  products,
  isOnline,
  onAddProduct,
  onEditProduct,
  onAdjustStock,
  onDeleteProduct,
}: PosCatalogViewProps) {
  const [search, setSearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [products, search]);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#EDE4D8] rounded-2xl p-3.5 shadow-[0_2px_12px_rgba(59,35,22,0.04)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 flex items-center">
          <label htmlFor="catalog-search" className="sr-only">
            Cari produk katalog
          </label>
          <input
            id="catalog-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari menu, SKU, atau kategori..."
            className="w-full h-10 pl-3.5 pr-11 text-sm bg-[#FBF7F2] border border-[#EDE4D8] rounded-xl text-[#261810] placeholder:text-[#9B867A] focus:outline-none focus:border-[#D95D24]"
          />
          <span
            aria-hidden="true"
            className="absolute right-1.5 w-7 h-7 rounded-lg bg-[#D95D24] text-white flex items-center justify-center pointer-events-none"
          >
            <Search className="w-3.5 h-3.5" />
          </span>
        </div>
        <button
          type="button"
          onClick={onAddProduct}
          disabled={!isOnline}
          className="h-10 px-4 rounded-xl bg-[#2B1A12] hover:bg-[#1E110B] text-[#FFFDF9] text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45 shrink-0 cursor-pointer transition-colors"
        >
          <Plus className="w-4 h-4" />
          Tambah Menu
        </button>
      </div>

      {filtered.length === 0 ? (
        <Card className="p-6 bg-white border-[#EDE4D8]">
          <EmptyState
            icon={<Coffee className="w-6 h-6 text-[#D95D24]" />}
            title="Belum ada produk di katalog"
            description="Tambahkan menu makanan, minuman, atau barang dagangan beserta harga modal dan stok."
            actionLabel={isOnline ? 'Tambah Menu' : undefined}
            onAction={isOnline ? onAddProduct : undefined}
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filtered.map((product) => {
            const margin = computeProductMargin(product.selling_price, product.cost_price);
            const imgUrl = product.image_url ? resolveApiMediaUrl(product.image_url) : null;
            const isConfirming = confirmDeleteId === product.id;

            return (
              <div
                key={product.id}
                className="bg-white border border-[#EDE4D8] rounded-2xl p-4 shadow-[0_2px_10px_rgba(59,35,22,0.04)] flex flex-col justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  <div className="w-16 h-16 rounded-xl bg-[#F7EFE6] border border-[#EDE4D8] overflow-hidden shrink-0 flex items-center justify-center">
                    {imgUrl ? (
                      <img
                        src={imgUrl}
                        alt={product.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Coffee className="w-6 h-6 text-[#9E6B4B]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-bold text-[#261810] truncate">{product.name}</p>
                    <p className="text-xs text-[#7C6558]">
                      {product.category}
                      {product.sku ? ` · ${product.sku}` : ''}
                      {!product.is_active ? ' · Nonaktif' : ''}
                    </p>
                    <p className="text-xs font-mono tabular-nums text-[#5D493D]">
                      Jual <strong className="text-[#261810]">{formatIDR(product.selling_price)}</strong>
                      {' · '}Modal {formatIDR(product.cost_price)} ({margin.marginPercent}%)
                    </p>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#F3ECE3] flex items-center justify-between gap-2">
                  {product.track_stock ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === product.id || product.stock <= 0}
                        onClick={async () => {
                          setBusyId(product.id);
                          await onAdjustStock(product, -1);
                          setBusyId(null);
                        }}
                        aria-label={`Kurangi stok ${product.name}`}
                        className="w-9 h-9 rounded-full border border-[#EDE4D8] bg-[#FBF7F2] text-[#5D493D] hover:bg-[#F3E9DC] disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span
                        className={`min-w-[68px] text-center text-xs font-mono tabular-nums font-semibold ${
                          product.stock <= product.low_stock_threshold ? 'text-[#B45309]' : 'text-[#261810]'
                        }`}
                      >
                        Stok: {product.stock}
                      </span>
                      <button
                        type="button"
                        disabled={busyId === product.id}
                        onClick={async () => {
                          setBusyId(product.id);
                          await onAdjustStock(product, 1);
                          setBusyId(null);
                        }}
                        aria-label={`Tambah stok ${product.name}`}
                        className="w-9 h-9 rounded-full bg-[#D95D24] hover:bg-[#C04B15] text-white disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs text-[#7C6558]">Stok tidak dilacak</span>
                  )}

                  <div className="flex items-center gap-1.5">
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="h-9 px-2.5 rounded-xl border border-[#EDE4D8] text-xs font-medium text-[#5D493D] hover:bg-[#FBF7F2] cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          disabled={busyId === product.id}
                          onClick={async () => {
                            setBusyId(product.id);
                            await onDeleteProduct(product);
                            setBusyId(null);
                            setConfirmDeleteId(null);
                          }}
                          className="h-9 px-2.5 rounded-xl bg-[#C8372D] text-white text-xs font-semibold hover:bg-[#A82A21] cursor-pointer"
                        >
                          Hapus
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => onEditProduct(product)}
                          aria-label={`Edit ${product.name}`}
                          className="w-9 h-9 rounded-xl border border-[#EDE4D8] bg-[#FBF7F2] text-[#5D493D] hover:bg-[#FFF1E8] hover:text-[#D95D24] disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => setConfirmDeleteId(product.id)}
                          aria-label={`Hapus ${product.name}`}
                          className="w-9 h-9 rounded-xl border border-[#EDE4D8] bg-[#FBF7F2] text-[#7C6558] hover:text-[#C8372D] hover:bg-red-50 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
