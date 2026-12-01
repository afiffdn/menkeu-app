import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Clock3,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type { Transaction, TransactionType } from '../../types/finance';
import { formatDateID, formatIDR } from '../../utils/finance';

interface MobileTransactionsTabProps {
  transactions: Transaction[];
  pendingCount: number;
  isOnline: boolean;
  syncing: boolean;
  hideBalances: boolean;
  onSync: () => void;
  onOpenQuickTx: (type: TransactionType) => void;
  onDeleteOnlineTx: (id: number) => Promise<void>;
}

export function MobileTransactionsTab({
  transactions,
  pendingCount,
  isOnline,
  syncing,
  hideBalances,
  onSync,
  onOpenQuickTx,
  onDeleteOnlineTx,
}: MobileTransactionsTabProps) {
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<'all' | TransactionType>('all');
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((t) => {
      if (filterType !== 'all' && t.type !== filterType) return false;
      if (!q) return true;
      return (
        (t.category_name || '').toLowerCase().includes(q) ||
        (t.notes || '').toLowerCase().includes(q) ||
        t.account_name.toLowerCase().includes(q)
      );
    });
  }, [transactions, search, filterType]);

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const t of filtered) {
      if (t.type === 'income') income += t.amount;
      else if (t.type === 'expense') expense += t.amount;
    }
    return { income, expense };
  }, [filtered]);

  const maskText = (val: number) => (hideBalances ? 'Rp •••••••' : formatIDR(val));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-display font-bold text-slate-900">Riwayat Transaksi</h1>
          <p className="text-xs text-slate-500">
            {filtered.length} catatan · Masuk {maskText(totals.income)} · Keluar {maskText(totals.expense)}
          </p>
        </div>
        <motion.button
          whileTap={{ scale: 0.96 }}
          type="button"
          onClick={() => onOpenQuickTx('expense')}
          className="min-h-[44px] px-4 rounded-xl bg-teal-600 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-teal-700 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Catat</span>
        </motion.button>
      </div>

      {pendingCount > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Clock3 className="w-4 h-4 text-amber-700 shrink-0" />
            <p className="text-xs text-amber-900 font-medium">
              {pendingCount} transaksi menunggu sinkronisasi ke server.
            </p>
          </div>
          {isOnline && (
            <button
              type="button"
              onClick={onSync}
              disabled={syncing}
              className="min-h-[36px] px-3 rounded-xl bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>Kirim</span>
            </button>
          )}
        </div>
      )}

      {/* Search + Segmented Type Filter */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 space-y-3 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari kategori, rekening, atau catatan..."
            className="w-full min-h-[44px] pl-10 pr-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/30"
          />
        </div>
        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100">
          {[
            { value: 'all' as const, label: 'Semua' },
            { value: 'expense' as const, label: 'Keluar' },
            { value: 'income' as const, label: 'Masuk' },
            { value: 'transfer' as const, label: 'Transfer' },
          ].map((opt) => {
            const active = filterType === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setFilterType(opt.value)}
                className={`relative min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  active ? 'text-slate-900' : 'text-slate-500'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobileTxFilterTab"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 bg-white rounded-lg shadow-xs"
                  />
                )}
                <span className="relative z-10">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Transaction Rows */}
      <div className="bg-white rounded-2xl border border-slate-200/80 divide-y divide-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
        {filtered.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-700">Tidak ada transaksi ditemukan</p>
            <p className="text-xs text-slate-500">Coba ubah filter atau catat transaksi baru.</p>
          </div>
        ) : (
          filtered.map((tx) => {
            const isIncome = tx.type === 'income';
            const isTransfer = tx.type === 'transfer';
            const isOfflineQueued = tx.reference_code.startsWith('OFFLINE-');
            return (
              <div key={tx.id} className="p-3.5 sm:px-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      isIncome
                        ? 'bg-emerald-50 text-emerald-700'
                        : isTransfer
                        ? 'bg-sky-50 text-sky-700'
                        : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {isIncome ? (
                      <ArrowDownLeft className="w-4 h-4" />
                    ) : isTransfer ? (
                      <ArrowLeftRight className="w-4 h-4" />
                    ) : (
                      <ArrowUpRight className="w-4 h-4" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                      {tx.category_name || (isTransfer ? 'Transfer Antar Rekening' : 'Transaksi')}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {formatDateID(tx.transaction_date)} · {tx.account_name}
                      {tx.to_account_name ? ` -> ${tx.to_account_name}` : ''}
                      {tx.notes ? ` · ${tx.notes}` : ''}
                      {isOfflineQueued ? ' · Antrean Offline' : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`text-xs sm:text-sm font-bold font-mono tabular-nums ${
                      isIncome ? 'text-emerald-700' : isTransfer ? 'text-slate-700' : 'text-rose-600'
                    }`}
                  >
                    {isIncome ? '+' : isTransfer ? '' : '-'}
                    {maskText(tx.amount)}
                  </span>

                  {isOnline && !isOfflineQueued && tx.id > 0 && (
                    <button
                      type="button"
                      disabled={deletingId === tx.id}
                      onClick={async () => {
                        setDeletingId(tx.id);
                        try {
                          await onDeleteOnlineTx(tx.id);
                        } finally {
                          setDeletingId(null);
                        }
                      }}
                      aria-label={`Hapus transaksi ${tx.category_name || tx.id}`}
                      className="min-h-[38px] min-w-[38px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
