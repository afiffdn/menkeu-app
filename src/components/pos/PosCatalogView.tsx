import React, { useMemo, useState } from 'react';
import { Edit3, Minus, Package, Plus, Search, Trash2 } from 'lucide-react';
import { resolveApiMediaUrl } from '../../services/api';
import type { BusinessProduct } from '../../types/finance';
import { formatIDR } from '../../utils/finance';
import { computeProductMargin } from '../../utils/pos';
import { Button, Card, EmptyState } from '../ui/Primitives';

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
      <Card className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <label htmlFor="catalog-search" className="sr-only">
            Cari produk katalog
          </label>
          <input
            id="catalog-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari produk, SKU, atau kategori..."
            className="w-full h-10 pl-9 pr-3 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-teal-600"
          />
        </div>
        <Button type="button" onClick={onAddProduct} disabled={!isOnline} className="shrink-0">
          <Plus className="w-4 h-4" />
          Tambah Produk
        </Button>
      </Card>

      {filtered.length === 0 ? (
        <Card className="p-6">
          <EmptyState
            icon={<Package className="w-6 h-6" />}
            title="Belum ada produk di katalog"
            description="Tambahkan menu atau barang dagangan beserta harga modal dan stok."
            actionLabel={isOnline ? 'Tambah Produk' : undefined}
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
              <Card key={product.id} className="p-4 flex flex-col justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-16 h-16 rounded-xl bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                    {imgUrl ? (
                      <img
                        src={imgUrl}
                        alt={product.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Package className="w-6 h-6 text-slate-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-bold text-slate-900 truncate">{product.name}</p>
                    </div>
                    <p className="text-xs text-slate-500">
                      {product.category}
                      {product.sku ? ` · ${product.sku}` : ''}
                      {!product.is_active ? ' · Nonaktif' : ''}
                    </p>
                    <p className="text-xs font-mono tabular-nums text-slate-700">
                      Jual <strong className="text-slate-900">{formatIDR(product.selling_price)}</strong>
                      {' · '}Modal {formatIDR(product.cost_price)} ({margin.marginPercent}%)
                    </p>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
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
                        className="w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span
                        className={`min-w-[68px] text-center text-xs font-mono tabular-nums font-semibold ${
                          product.stock <= product.low_stock_threshold ? 'text-amber-700' : 'text-slate-800'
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
                        className="w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-500">Stok tidak dilacak</span>
                  )}

                  <div className="flex items-center gap-1.5">
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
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
                          className="h-9 px-2.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 cursor-pointer"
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
                          className="w-9 h-9 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => setConfirmDeleteId(product.id)}
                          aria-label={`Hapus ${product.name}`}
                          className="w-9 h-9 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
