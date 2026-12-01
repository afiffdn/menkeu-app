import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, WifiOff } from 'lucide-react';
import type { Account, Category, SpaceType, TransactionType } from '../../types/finance';
import { formatIDR, getTodayISO } from '../../utils/finance';
import { MobileBottomSheet } from './MobileBottomSheet';

interface MobileQuickTxSheetProps {
  open: boolean;
  onClose: () => void;
  accounts: Account[];
  categories: Category[];
  defaultType?: TransactionType;
  defaultSpace?: SpaceType;
  isOnline: boolean;
  onSubmitTx: (payload: {
    type: TransactionType;
    category_id?: number | null;
    account_id: number;
    to_account_id?: number | null;
    amount: number;
    space: SpaceType;
    transaction_date: string;
    notes?: string | null;
  }) => Promise<void>;
}

export function MobileQuickTxSheet({
  open,
  onClose,
  accounts,
  categories,
  defaultType = 'expense',
  defaultSpace = 'keluarga',
  isOnline,
  onSubmitTx,
}: MobileQuickTxSheetProps) {
  const [type, setType] = useState<TransactionType>(defaultType);
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState<number | ''>('');
  const [toAccountId, setToAccountId] = useState<number | ''>('');
  const [categoryId, setCategoryId] = useState<number | ''>('');
  const [space, setSpace] = useState<SpaceType>(defaultSpace);
  const [date, setDate] = useState(getTodayISO());
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filteredCategories = categories.filter((c) => c.type === (type === 'income' ? 'income' : 'expense'));

  useEffect(() => {
    if (!open) return;
    setType(defaultType);
    setSpace(defaultSpace);
    setAmount('');
    setDate(getTodayISO());
    setNotes('');
    setError(null);
    if (accounts.length > 0) {
      setAccountId(accounts[0].id);
      if (accounts.length > 1) setToAccountId(accounts[1].id);
    }
  }, [open, defaultType, defaultSpace, accounts]);

  useEffect(() => {
    if (type !== 'transfer' && filteredCategories.length > 0) {
      if (!filteredCategories.some((c) => c.id === Number(categoryId))) {
        setCategoryId(filteredCategories[0].id);
      }
    }
  }, [type, filteredCategories, categoryId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setError('Masukkan nominal lebih dari Rp0.');
      return;
    }
    if (!accountId) {
      setError('Pilih rekening atau dompet terlebih dahulu.');
      return;
    }
    if (type === 'transfer' && (!toAccountId || Number(toAccountId) === Number(accountId))) {
      setError('Pilih rekening tujuan yang berbeda.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitTx({
        type,
        account_id: Number(accountId),
        to_account_id: type === 'transfer' ? Number(toAccountId) : null,
        category_id: type === 'transfer' ? null : Number(categoryId) || null,
        amount: numAmount,
        space,
        transaction_date: date,
        notes: notes.trim() || null,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencatat transaksi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MobileBottomSheet
      open={open}
      onClose={onClose}
      title="Catat Transaksi Cepat"
      subtitle={
        isOnline
          ? 'Langsung tersimpan ke server keluarga.'
          : 'Mode offline aktif — tersimpan lokal dan disinkronkan otomatis saat online.'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {!isOnline && (
          <div className="flex items-center gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
            <span>Catatan akan masuk antrean lokal dan dikirim otomatis ketika internet kembali.</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100">
          {[
            { value: 'expense' as const, label: 'Keluar', icon: ArrowUpRight },
            { value: 'income' as const, label: 'Masuk', icon: ArrowDownLeft },
            { value: 'transfer' as const, label: 'Transfer', icon: ArrowLeftRight },
          ].map((item) => {
            const Icon = item.icon;
            const active = type === item.value;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => setType(item.value)}
                className={`min-h-[44px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Nominal (Rp)</label>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            step="any"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0"
            className="w-full min-h-[48px] px-4 rounded-xl border border-slate-200 bg-slate-50 text-lg font-bold font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:bg-white"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[25000, 50000, 100000, 250000].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAmount(String(preset))}
                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] font-mono font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {formatIDR(preset)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {type === 'income' ? 'Masuk ke Rekening' : 'Dari Rekening / Dompet'}
            </label>
            <select
              value={accountId}
              onChange={(e) => setAccountId(Number(e.target.value))}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({formatIDR(acc.current_balance)})
                </option>
              ))}
            </select>
          </div>

          {type === 'transfer' ? (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Ke Rekening Tujuan</label>
              <select
                value={toAccountId}
                onChange={(e) => setToAccountId(Number(e.target.value))}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({formatIDR(acc.current_balance)})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(Number(e.target.value))}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              >
                {filteredCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Ruang</label>
            <select
              value={space}
              onChange={(e) => setSpace(e.target.value as SpaceType)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
            >
              <option value="keluarga">Keluarga</option>
              <option value="pribadi">Pribadi</option>
              <option value="anak">Anak</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal</label>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Catatan (Opsional)</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Contoh: Belanja mingguan pasar / Gaji bulanan"
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
          />
        </div>

        <motion.button
          whileTap={{ scale: 0.98 }}
          type="submit"
          disabled={submitting || accounts.length === 0}
          className="w-full min-h-[48px] rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 disabled:opacity-60 transition-colors cursor-pointer"
        >
          {submitting
            ? 'Menyimpan...'
            : isOnline
            ? 'Simpan Transaksi'
            : 'Simpan Offline ke Antrean'}
        </motion.button>
      </form>
    </MobileBottomSheet>
  );
}
