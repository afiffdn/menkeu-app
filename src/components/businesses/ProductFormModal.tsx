import React, { useEffect, useState } from 'react';
import { ImagePlus, Link2, Trash2 } from 'lucide-react';
import { businessesApi, extractApiError, resolveApiMediaUrl } from '../../services/api';
import type { BusinessProduct } from '../../types/finance';
import { formatIDR } from '../../utils/finance';
import { computeProductMargin, compressImageFileToBase64 } from '../../utils/pos';
import { isInternalBusinessMediaUrl, isSafeHttpUrl } from '../../utils/qris';
import { Button, Input, Modal } from '../ui/Primitives';

interface ProductFormModalProps {
  open: boolean;
  businessId: number;
  product?: BusinessProduct | null;
  onClose: () => void;
  onSuccess: () => void;
}

const DEFAULT_CATEGORIES = ['Minuman', 'Makanan', 'Snack', 'Jasa', 'Paket', 'Umum'];

export function ProductFormModal({
  open,
  businessId,
  product,
  onClose,
  onSuccess,
}: ProductFormModalProps) {
  const isEditing = Boolean(product);

  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [category, setCategory] = useState('Minuman');
  const [sellingPrice, setSellingPrice] = useState('');
  const [costPrice, setCostPrice] = useState('');
  const [stock, setStock] = useState('20');
  const [lowThreshold, setLowThreshold] = useState('5');
  const [trackStock, setTrackStock] = useState(true);
  const [isActive, setIsActive] = useState(true);

  const [imageMode, setImageMode] = useState<'upload' | 'url'>('upload');
  const [imageUrl, setImageUrl] = useState('');
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState<string | null>(null);
  const [clearImage, setClearImage] = useState(false);
  const [previewError, setPreviewError] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (product) {
      setName(product.name);
      setSku(product.sku || '');
      setCategory(product.category || 'Umum');
      setSellingPrice(String(product.selling_price));
      setCostPrice(String(product.cost_price));
      setStock(String(product.stock));
      setLowThreshold(String(product.low_stock_threshold));
      setTrackStock(product.track_stock);
      setIsActive(product.is_active);
      const currentUrl = product.image_url || '';
      const isInternalMedia = isInternalBusinessMediaUrl(currentUrl);
      setImageUrl(isInternalMedia ? '' : currentUrl);
      setImageMode(currentUrl && !isInternalMedia ? 'url' : 'upload');
      setImageBase64(null);
      setImageMime(null);
      setClearImage(false);
      setPreviewError(false);
    } else {
      setName('');
      setSku('');
      setCategory('Minuman');
      setSellingPrice('');
      setCostPrice('');
      setStock('20');
      setLowThreshold('5');
      setTrackStock(true);
      setIsActive(true);
      setImageMode('upload');
      setImageUrl('');
      setImageBase64(null);
      setImageMime(null);
      setClearImage(false);
      setPreviewError(false);
    }
  }, [open, product]);

  const parsedSell = Number(sellingPrice) || 0;
  const parsedCost = Number(costPrice) || 0;
  const margin = computeProductMargin(parsedSell, parsedCost);

  const previewImageSrc = (() => {
    if (clearImage) return null;
    if (imageBase64) return imageBase64;
    if (imageMode === 'url' && imageUrl.trim()) {
      return isSafeHttpUrl(imageUrl.trim()) ? imageUrl.trim() : null;
    }
    return product?.image_url ? resolveApiMediaUrl(product.image_url) : null;
  })();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressImageFileToBase64(file, 560, 0.82);
      setImageBase64(compressed.contentBase64);
      setImageMime(compressed.mimeType);
      setClearImage(false);
      setPreviewError(false);
      setImageMode('upload');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses gambar.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setError('Nama produk minimal 2 karakter.');
      return;
    }
    if (!Number.isFinite(parsedSell) || parsedSell <= 0) {
      setError('Harga jual harus lebih besar dari Rp0.');
      return;
    }
    if (imageMode === 'url' && imageUrl.trim() && !isSafeHttpUrl(imageUrl.trim())) {
      setError('URL gambar harus diawali http:// atau https://.');
      return;
    }

    setSubmitting(true);
    try {
      const payload: Parameters<typeof businessesApi.createProduct>[1] & {
        clear_image?: boolean;
        is_active?: boolean;
      } = {
        name: trimmedName,
        sku: sku.trim() || null,
        category: category.trim() || 'Umum',
        selling_price: parsedSell,
        cost_price: Math.max(0, parsedCost),
        stock: Math.max(0, Math.floor(Number(stock) || 0)),
        low_stock_threshold: Math.max(0, Math.floor(Number(lowThreshold) || 0)),
        track_stock: trackStock,
        is_active: isActive,
      };

      if (clearImage) {
        payload.clear_image = true;
      } else if (imageBase64 && imageMime) {
        payload.image_base64 = imageBase64;
        payload.image_mime = imageMime;
      } else if (imageMode === 'url') {
        const trimmedUrl = imageUrl.trim();
        if (!isInternalBusinessMediaUrl(trimmedUrl)) {
          payload.image_url = trimmedUrl || null;
        }
      }

      if (isEditing && product) {
        await businessesApi.updateProduct(businessId, product.id, payload);
      } else {
        await businessesApi.createProduct(businessId, payload);
      }
      onSuccess();
      onClose();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? `Edit Produk · ${product?.name}` : 'Tambah Produk POS'}
      description="Lengkapi foto, harga jual, HPP, dan stok agar siap dipakai kasir."
      maxWidth="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}

        {/* Product Image Picker & Preview */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row gap-4 items-start sm:items-center">
          <div className="w-24 h-24 rounded-xl bg-white border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
            {previewImageSrc && !previewError ? (
              <img
                src={previewImageSrc}
                alt="Preview produk"
                referrerPolicy="no-referrer"
                onError={() => setPreviewError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <ImagePlus className="w-7 h-7 text-slate-300" />
            )}
          </div>
          <div className="flex-1 min-w-0 space-y-2.5 w-full">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setImageMode('upload')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  imageMode === 'upload'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-600'
                }`}
              >
                Upload Foto
              </button>
              <button
                type="button"
                onClick={() => setImageMode('url')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors inline-flex items-center gap-1 ${
                  imageMode === 'url'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-600'
                }`}
              >
                <Link2 className="w-3 h-3" />
                Link Gambar
              </button>
              {previewImageSrc && (
                <button
                  type="button"
                  onClick={() => {
                    setImageBase64(null);
                    setImageMime(null);
                    setImageUrl('');
                    setClearImage(true);
                  }}
                  className="px-2 py-1 rounded-md text-xs font-medium text-red-600 hover:bg-red-50 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  Hapus Foto
                </button>
              )}
            </div>

            {imageMode === 'upload' ? (
              <div>
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Pilih File JPG / PNG / WEBP</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </label>
                <p className="text-[11px] text-slate-500 mt-1">
                  Otomatis dikompresi agar cepat dimuat di kasir web &amp; mobile.
                </p>
              </div>
            ) : (
              <Input
                placeholder="https://contoh.com/foto-produk.jpg"
                value={imageUrl}
                onChange={(e) => {
                  setImageUrl(e.target.value);
                  setImageBase64(null);
                  setClearImage(false);
                }}
              />
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <Input
            label="Nama Produk"
            placeholder="Misal: Kopi Susu Gula Aren"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Input
            label="Kode SKU (Opsional)"
            placeholder="Misal: KOP-001"
            value={sku}
            onChange={(e) => setSku(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="space-y-1.5">
            <label htmlFor="product-category" className="block text-xs font-medium text-slate-700">
              Kategori
            </label>
            <input
              id="product-category"
              list="pos-product-categories"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
              placeholder="Minuman / Makanan"
            />
            <datalist id="pos-product-categories">
              {DEFAULT_CATEGORIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <Input
            label="Harga Jual (Rp)"
            type="number"
            min="1"
            step="1"
            placeholder="18000"
            value={sellingPrice}
            onChange={(e) => setSellingPrice(e.target.value)}
            required
          />
          <Input
            label="Harga Modal / HPP (Rp)"
            type="number"
            min="0"
            step="1"
            placeholder="7500"
            value={costPrice}
            onChange={(e) => setCostPrice(e.target.value)}
          />
        </div>

        {parsedSell > 0 && (
          <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200/80 flex items-center justify-between text-xs">
            <span className="text-emerald-900 font-medium">Estimasi Laba Kotor per Unit</span>
            <span className="font-mono tabular-nums font-semibold text-emerald-700">
              {formatIDR(margin.profitPerUnit)} ({margin.marginPercent}%)
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-center">
          <div className="flex items-center gap-2 pt-1">
            <input
              id="track-stock"
              type="checkbox"
              checked={trackStock}
              onChange={(e) => setTrackStock(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
            />
            <label htmlFor="track-stock" className="text-xs font-medium text-slate-700">
              Lacak stok otomatis saat terjual
            </label>
          </div>
          {isEditing && (
            <div className="flex items-center gap-2 pt-1">
              <input
                id="product-active"
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <label htmlFor="product-active" className="text-xs font-medium text-slate-700">
                Tampilkan di kasir POS
              </label>
            </div>
          )}
        </div>

        {trackStock && (
          <div className="grid grid-cols-2 gap-3.5">
            <Input
              label="Stok Tersedia"
              type="number"
              min="0"
              value={stock}
              onChange={(e) => setStock(e.target.value)}
            />
            <Input
              label="Batas Peringatan Stok Menipis"
              type="number"
              min="0"
              value={lowThreshold}
              onChange={(e) => setLowThreshold(e.target.value)}
            />
          </div>
        )}

        <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
          <Button type="button" variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Menyimpan...' : isEditing ? 'Simpan Perubahan' : 'Simpan Produk'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
