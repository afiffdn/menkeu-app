import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Clock, Printer, QrCode, XCircle } from 'lucide-react';
import { businessesApi, extractApiError, resolveApiMediaUrl } from '../../services/api';
import type { PosOrder } from '../../types/finance';
import { formatDateTimeID, formatIDR } from '../../utils/finance';
import { Button, Modal } from '../ui/Primitives';

interface QrisPaymentModalProps {
  open: boolean;
  order: PosOrder | null;
  canEdit?: boolean;
  warmTheme?: boolean;
  onClose: () => void;
  onOrderUpdated: (updated: PosOrder) => void;
}

export function QrisPaymentModal({
  open,
  order,
  canEdit = true,
  warmTheme = false,
  onClose,
  onOrderUpdated,
}: QrisPaymentModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrTab, setQrTab] = useState<'dynamic' | 'merchant_image'>('dynamic');
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const merchantImageUrl = order?.qris_image_url ? resolveApiMediaUrl(order.qris_image_url) : null;

  useEffect(() => {
    if (!open || !order) return;
    setError(null);
    setQrTab(order.qris_payload ? 'dynamic' : merchantImageUrl ? 'merchant_image' : 'dynamic');

    if (!order.qris_payload) {
      setQrDataUrl(null);
      return;
    }

    let cancelled = false;
    QRCode.toDataURL(order.qris_payload, {
      width: 280,
      margin: 2,
      color: {
        dark: warmTheme ? '#2B1A12' : '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });

    return () => {
      cancelled = true;
    };
  }, [open, order, merchantImageUrl, warmTheme]);

  if (!order) return null;

  const isPending = order.payment_status === 'pending';
  const isPaid = order.payment_status === 'paid';
  const isCancelled = order.payment_status === 'cancelled' || order.payment_status === 'expired';

  const handleConfirm = async () => {
    setError(null);
    setConfirming(true);
    try {
      const updated = await businessesApi.confirmOrderPayment(
        order.business_id,
        order.id,
        'Konfirmasi Kasir QRIS'
      );
      onOrderUpdated(updated);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setConfirming(false);
    }
  };

  const handleCancel = async () => {
    setError(null);
    setCancelling(true);
    try {
      const updated = await businessesApi.cancelOrder(order.business_id, order.id);
      onOrderUpdated(updated);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        isPaid
          ? `Struk Digital · ${order.order_code}`
          : isCancelled
          ? `Tagihan Dibatalkan · ${order.order_code}`
          : `Pembayaran QRIS · ${order.order_code}`
      }
      description={
        order.qris_merchant_name || order.business_name || 'Point of Sale Usaha'
      }
      maxWidth="max-w-md"
    >
      <div className="space-y-3">
        {error && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}

        {/* Status & Total Banner */}
        <div
          className={`p-3 rounded-xl border text-center space-y-1 ${
            isPaid
              ? warmTheme
                ? 'bg-[#E9F7EF] border-[#B7E4C7]'
                : 'bg-emerald-50 border-emerald-200'
              : isCancelled
              ? 'bg-slate-100 border-slate-200'
              : warmTheme
              ? 'bg-[#FFF5E9] border-[#F5CBA7]'
              : 'bg-amber-50 border-amber-200'
          }`}
        >
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold">
            {isPaid ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                <span className="text-emerald-800">Pembayaran Lunas ({order.payment_method.toUpperCase()})</span>
              </>
            ) : isCancelled ? (
              <>
                <XCircle className="w-4 h-4 text-slate-600" />
                <span className="text-slate-700">Tagihan Dibatalkan</span>
              </>
            ) : (
              <>
                <Clock className={`w-4 h-4 ${warmTheme ? 'text-[#D95D24]' : 'text-amber-700'}`} />
                <span className={warmTheme ? 'text-[#9A3412]' : 'text-amber-800'}>Menunggu Pembayaran QRIS</span>
              </>
            )}
          </div>
          <p className={`text-2xl font-bold font-mono tabular-nums ${warmTheme ? 'text-[#261810]' : 'text-slate-900'}`}>
            {formatIDR(order.total_amount)}
          </p>
          <p className={`text-[11px] ${warmTheme ? 'text-[#6E5A4F]' : 'text-slate-600'}`}>
            {order.qris_reference ? `Ref: ${order.qris_reference} · ` : ''}
            Pelanggan: {order.customer_name || 'Pelanggan Umum'}
          </p>
        </div>

        {/* Pending QRIS Scan Box */}
        {isPending && order.payment_method === 'qris' && (
          <div className="space-y-3">
            {merchantImageUrl && (
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setQrTab('dynamic')}
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    qrTab === 'dynamic'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  QRIS Dinamis ({formatIDR(order.total_amount)})
                </button>
                <button
                  type="button"
                  onClick={() => setQrTab('merchant_image')}
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    qrTab === 'merchant_image'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  Gambar QRIS Merchant
                </button>
              </div>
            )}

            <div className="flex flex-col items-center justify-center p-3 bg-white border border-slate-200 rounded-xl">
              {qrTab === 'merchant_image' && merchantImageUrl ? (
                <img
                  src={merchantImageUrl}
                  alt="QRIS Merchant"
                  className="w-44 h-44 object-contain rounded-lg"
                />
              ) : qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR Code QRIS ${order.order_code}`}
                  className="w-44 h-44 rounded-lg"
                />
              ) : (
                <div className="w-44 h-44 flex items-center justify-center bg-slate-50 rounded-lg text-slate-400">
                  <QrCode className="w-10 h-10" />
                </div>
              )}
              <p className="text-xs font-medium text-slate-700 mt-1.5 text-center">
                {order.qris_merchant_name || order.business_name}
              </p>
              <p className="text-[11px] text-slate-500 text-center mt-0.5">
                Tunjukkan QR ini ke pelanggan. Setelah dana masuk, klik konfirmasi di bawah.
              </p>
            </div>
          </div>
        )}

        {/* Order Receipt Items */}
        <div className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50/50">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-700 pb-2 border-b border-slate-200">
            <span>Rincian Pesanan</span>
            <span>{formatDateTimeID(order.paid_at || order.created_at)}</span>
          </div>

          <div className="space-y-1.5">
            {order.items.map((item) => (
              <div key={item.id} className="flex items-start justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 truncate">{item.product_name}</p>
                  <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {item.quantity} × {formatIDR(item.unit_price)}
                  </p>
                </div>
                <span className="font-mono tabular-nums font-medium text-slate-900 shrink-0">
                  {formatIDR(item.line_total)}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-slate-200 space-y-1 text-xs">
            <div className="flex justify-between text-slate-600">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">{formatIDR(order.subtotal)}</span>
            </div>
            {order.discount_amount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Diskon</span>
                <span className="font-mono tabular-nums">-{formatIDR(order.discount_amount)}</span>
              </div>
            )}
            {order.tax_amount > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>Pajak / Biaya</span>
                <span className="font-mono tabular-nums">{formatIDR(order.tax_amount)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-slate-900 pt-1 border-t border-slate-200">
              <span>Total</span>
              <span className="font-mono tabular-nums">{formatIDR(order.total_amount)}</span>
            </div>
            {order.payment_method === 'cash' && isPaid && (
              <>
                <div className="flex justify-between text-slate-600">
                  <span>Tunai Diterima</span>
                  <span className="font-mono tabular-nums">{formatIDR(order.paid_amount)}</span>
                </div>
                <div className="flex justify-between text-emerald-700 font-semibold">
                  <span>Kembalian</span>
                  <span className="font-mono tabular-nums">{formatIDR(order.change_amount)}</span>
                </div>
              </>
            )}
            {order.confirmed_by && isPaid && (
              <p className="text-[11px] text-slate-500 pt-1">
                Dikonfirmasi oleh: <span className="font-medium text-slate-700">{order.confirmed_by}</span>
              </p>
            )}
          </div>
        </div>

        {/* Actions */}
        {isPending && canEdit ? (
          <div className="flex flex-col gap-2 pt-1">
            <Button onClick={handleConfirm} disabled={confirming || cancelling} className="w-full">
              <CheckCircle2 className="w-4 h-4" />
              {confirming ? 'Mengonfirmasi...' : 'Konfirmasi Pembayaran QRIS Diterima'}
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={handleCancel}
                disabled={confirming || cancelling}
              >
                {cancelling ? 'Membatalkan...' : 'Batalkan Tagihan'}
              </Button>
              <Button type="button" variant="ghost" onClick={onClose}>
                Tutup Nanti
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => window.print()}>
              <Printer className="w-4 h-4" />
              Cetak Struk
            </Button>
            <Button type="button" onClick={onClose}>
              Selesai
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
