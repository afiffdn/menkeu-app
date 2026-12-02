import React, { useMemo, useState } from 'react';
import { Receipt } from 'lucide-react';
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
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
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
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <Card className="p-6">
          <EmptyState
            icon={<Receipt className="w-6 h-6" />}
            title="Belum ada transaksi POS"
            description="Transaksi penjualan kasir (QRIS, Tunai, maupun Transfer) akan tampil di sini."
          />
        </Card>
      ) : (
        <Card className="divide-y divide-slate-100 overflow-hidden">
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
                ? 'text-emerald-700 font-semibold'
                : order.payment_status === 'pending'
                ? 'text-amber-700 font-semibold'
                : 'text-slate-500';

            return (
              <button
                key={order.id}
                type="button"
                onClick={() => onInspectOrder(order)}
                className="w-full text-left p-4 sm:px-5 hover:bg-slate-50/80 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 cursor-pointer"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                    <span className="font-bold font-mono text-slate-900">{order.order_code}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className={`text-xs ${statusClass}`}>{statusText}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="text-xs text-slate-500 uppercase">{order.payment_method}</span>
                  </div>
                  <p className="text-xs text-slate-500 truncate">
                    {order.customer_name || 'Pelanggan Umum'}
                    <span aria-hidden="true"> · </span>
                    {order.items.reduce((s, it) => s + it.quantity, 0)} item
                    <span aria-hidden="true"> · </span>
                    {formatDateTimeID(order.paid_at || order.created_at)}
                  </p>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900">
                    {formatIDR(order.total_amount)}
                  </span>
                </div>
              </button>
            );
          })}
        </Card>
      )}
    </div>
  );
}
