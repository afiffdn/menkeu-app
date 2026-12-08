import React, { useMemo, useState } from 'react';
import { CheckCircle2, Clock, Receipt, XCircle } from 'lucide-react';
import type { PosOrder, PosPaymentStatus } from '../../types/finance';
import { formatDateTimeID, formatIDR } from '../../utils/finance';
import { Card, EmptyState } from '../ui/Primitives';

interface PosOrdersViewProps {
  orders: PosOrder[];
  onInspectOrder: (order: PosOrder) => void;
}

export function PosOrdersView({ orders, onInspectOrder }: PosOrdersViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | PosPaymentStatus>('all');

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return orders;
    return orders.filter((o) => o.payment_status === statusFilter);
  }, [orders, statusFilter]);

  const counts = useMemo(
    () => ({
      all: orders.length,
      pending: orders.filter((o) => o.payment_status === 'pending').length,
      paid: orders.filter((o) => o.payment_status === 'paid').length,
      cancelled: orders.filter((o) => o.payment_status === 'cancelled' || o.payment_status === 'expired').length,
    }),
    [orders]
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {(
          [
            { id: 'all', label: `Semua (${counts.all})` },
            { id: 'pending', label: `Menunggu QRIS (${counts.pending})` },
            { id: 'paid', label: `Lunas (${counts.paid})` },
            { id: 'cancelled', label: `Dibatalkan (${counts.cancelled})` },
          ] as const
        ).map((tab) => {
          const active = statusFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                active
                  ? 'bg-[#D95D24] text-white shadow-sm'
                  : 'bg-white border border-[#EDE4D8] text-[#5D493D] hover:border-[#D95D24]/45 hover:text-[#261810]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <Card className="p-6 bg-white border-[#EDE4D8]">
          <EmptyState
            icon={<Receipt className="w-6 h-6 text-[#D95D24]" />}
            title="Belum ada transaksi POS"
            description="Transaksi penjualan kasir (QRIS, Tunai, maupun Transfer) akan tampil di sini."
          />
        </Card>
      ) : (
        <div className="bg-white border border-[#EDE4D8] rounded-3xl divide-y divide-[#F3ECE3] shadow-[0_2px_12px_rgba(59,35,22,0.04)] overflow-hidden">
          {filtered.map((order) => {
            const isOfflineQueued = order.id < 0 || order.order_code.startsWith('OFFLINE-');
            const statusText =
              order.payment_status === 'paid'
                ? isOfflineQueued
                  ? 'Lunas (Antrean Offline)'
                  : 'Lunas'
                : order.payment_status === 'pending'
                ? 'Menunggu QRIS'
                : 'Dibatalkan';
            const statusClass =
              order.payment_status === 'paid'
                ? 'text-[#2E7D4F] font-semibold'
                : order.payment_status === 'pending'
                ? 'text-[#B45309] font-semibold'
                : 'text-[#8C776B]';

            return (
              <button
                key={order.id}
                type="button"
                onClick={() => onInspectOrder(order)}
                className="w-full text-left p-4 sm:px-5 hover:bg-[#FBF7F2] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 cursor-pointer"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      order.payment_status === 'paid'
                        ? 'bg-[#E9F7EF] text-[#2E7D4F]'
                        : order.payment_status === 'pending'
                        ? 'bg-[#FEF3C7] text-[#B45309]'
                        : 'bg-[#F5EFE6] text-[#8C776B]'
                    }`}
                  >
                    {order.payment_status === 'paid' ? (
                      <CheckCircle2 className="w-5 h-5" />
                    ) : order.payment_status === 'pending' ? (
                      <Clock className="w-5 h-5" />
                    ) : (
                      <XCircle className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                      <span className="font-bold font-mono text-[#261810]">{order.order_code}</span>
                      <span aria-hidden="true" className="text-[#D9CCBE]">·</span>
                      <span className={`text-xs ${statusClass}`}>{statusText}</span>
                      <span aria-hidden="true" className="text-[#D9CCBE]">·</span>
                      <span className="text-xs text-[#7C6558] uppercase">{order.payment_method}</span>
                    </div>
                    <p className="text-xs text-[#7C6558] truncate">
                      {order.customer_name || 'Pelanggan Umum'}
                      <span aria-hidden="true"> · </span>
                      {order.items.reduce((s, it) => s + it.quantity, 0)} item
                      <span aria-hidden="true"> · </span>
                      {formatDateTimeID(order.paid_at || order.created_at)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pl-13 sm:pl-0">
                  <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-[#261810]">
                    {formatIDR(order.total_amount)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
