import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import type { Account, Bill, EmergencyFund, Investment, SavingsGoal } from '../../types/finance';
import { formatIDR, getTodayISO } from '../../utils/finance';
import { MobileBottomSheet } from './MobileBottomSheet';

interface SavingsContributeSheetProps {
  goal: SavingsGoal | null;
  accounts: Account[];
  isOnline: boolean;
  onClose: () => void;
  onSubmit: (goal: SavingsGoal, payload: { source_account_id?: number | null; amount: number; contribution_date: string; notes?: string }) => Promise<void>;
}

export function SavingsContributeSheet({ goal, accounts, isOnline, onClose, onSubmit }: SavingsContributeSheetProps) {
  const [amount, setAmount] = useState('');
  const [sourceAccountId, setSourceAccountId] = useState<string>('');
  const [date, setDate] = useState(getTodayISO());
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!goal) return;
    setAmount('');
    setSourceAccountId(accounts[0] ? String(accounts[0].id) : '');
    setDate(getTodayISO());
    setNotes('');
    setError(null);
  }, [goal, accounts]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal) return;
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Nominal setoran harus lebih dari Rp0.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(goal, {
        source_account_id: sourceAccountId ? Number(sourceAccountId) : null,
        amount: num,
        contribution_date: date,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan setoran tabungan.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MobileBottomSheet
      open={Boolean(goal)}
      onClose={onClose}
      title={`Setor ke ${goal?.name ?? 'Tabungan'}`}
      subtitle={isOnline ? 'Langsung memperbarui progres target.' : 'Akan disimpan offline dan disinkronkan otomatis.'}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Nominal Setoran (Rp)</label>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="250000"
            className="w-full min-h-[48px] px-4 rounded-xl border border-slate-200 bg-slate-50 text-base font-bold font-mono tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/30"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Sumber Dana</label>
          <select
            value={sourceAccountId}
            onChange={(e) => setSourceAccountId(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            <option value="">Setor tunai / di luar rekening</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({formatIDR(a.current_balance)})
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Catatan</label>
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opsional" className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 text-sm" />
          </div>
        </div>
        <motion.button
          whileTap={{ scale: 0.98 }}
          type="submit"
          disabled={submitting}
          className="w-full min-h-[48px] rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 cursor-pointer"
        >
          {submitting ? 'Menyimpan...' : isOnline ? 'Simpan Setoran' : 'Simpan Offline'}
        </motion.button>
      </form>
    </MobileBottomSheet>
  );
}

interface BillPaySheetProps {
  bill: Bill | null;
  accounts: Account[];
  isOnline: boolean;
  onClose: () => void;
  onSubmit: (bill: Bill, payload: { account_id: number; amount_paid: number; paid_date: string; notes?: string }) => Promise<void>;
}

export function BillPaySheet({ bill, accounts, isOnline, onClose, onSubmit }: BillPaySheetProps) {
  const [amountPaid, setAmountPaid] = useState('');
  const [accountId, setAccountId] = useState<string>('');
  const [paidDate, setPaidDate] = useState(getTodayISO());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!bill) return;
    setAmountPaid(String(bill.amount));
    setAccountId(String(bill.account_id || accounts[0]?.id || ''));
    setPaidDate(getTodayISO());
    setError(null);
  }, [bill, accounts]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bill) return;
    if (!accountId) {
      setError('Pilih rekening pembayaran.');
      return;
    }
    const num = Number(amountPaid);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Nominal pembayaran tidak valid.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(bill, {
        account_id: Number(accountId),
        amount_paid: num,
        paid_date: paidDate,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membayar tagihan.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MobileBottomSheet
      open={Boolean(bill)}
      onClose={onClose}
      title={`Bayar ${bill?.name ?? 'Tagihan'}`}
      subtitle={isOnline ? 'Memotong rekening dan menandai tagihan lunas.' : 'Pembayaran dicatat offline hingga tersambung kembali.'}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Nominal Bayar (Rp)</label>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            required
            value={amountPaid}
            onChange={(e) => setAmountPaid(e.target.value)}
            className="w-full min-h-[48px] px-4 rounded-xl border border-slate-200 bg-slate-50 text-base font-bold font-mono tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/30"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Bayar dari Rekening</label>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({formatIDR(a.current_balance)})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Bayar</label>
          <input type="date" value={paidDate} onChange={(e) => setPaidDate(e.target.value)} className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 text-sm" />
        </div>
        <motion.button
          whileTap={{ scale: 0.98 }}
          type="submit"
          disabled={submitting || accounts.length === 0}
          className="w-full min-h-[48px] rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 cursor-pointer"
        >
          {submitting ? 'Memproses...' : isOnline ? 'Bayar Sekarang' : 'Catat Bayar Offline'}
        </motion.button>
      </form>
    </MobileBottomSheet>
  );
}

interface InvestmentTxSheetProps {
  investment: Investment | null;
  accounts: Account[];
  isOnline: boolean;
  onClose: () => void;
  onSubmit: (
    inv: Investment,
    payload: {
      type: 'buy' | 'sell' | 'dividend';
      units: number;
      price_per_unit: number;
      account_id?: number | null;
      transaction_date: string;
      notes?: string;
    }
  ) => Promise<void>;
}

export function InvestmentTxSheet({ investment, accounts, isOnline, onClose, onSubmit }: InvestmentTxSheetProps) {
  const [txType, setTxType] = useState<'buy' | 'sell' | 'dividend'>('buy');
  const [units, setUnits] = useState('');
  const [pricePerUnit, setPricePerUnit] = useState('');
  const [accountId, setAccountId] = useState<string>('');
  const [date, setDate] = useState(getTodayISO());
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!investment) return;
    setTxType('buy');
    setUnits('');
    setPricePerUnit(String(Number(investment.current_market_price ?? 0) || ''));
    setAccountId(accounts[0] ? String(accounts[0].id) : '');
    setDate(getTodayISO());
    setNotes('');
    setError(null);
  }, [investment, accounts]);

  const totalEstimate = (Number(units) || 0) * (Number(pricePerUnit) || 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!investment) return;
    const u = Number(units);
    const p = Number(pricePerUnit);
    if (!Number.isFinite(u) || u <= 0 || !Number.isFinite(p) || p <= 0) {
      setError('Jumlah unit dan harga per unit harus lebih dari 0.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(investment, {
        type: txType,
        units: u,
        price_per_unit: p,
        account_id: accountId ? Number(accountId) : null,
        transaction_date: date,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencatat transaksi investasi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MobileBottomSheet
      open={Boolean(investment)}
      onClose={onClose}
      title={investment?.name ?? 'Transaksi Investasi'}
      subtitle={`${investment?.platform ?? ''} · ${investment?.unit_label ?? 'unit'}`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100">
          {[
            { value: 'buy' as const, label: 'Top-Up / Beli' },
            { value: 'sell' as const, label: 'Jual / Cair' },
            { value: 'dividend' as const, label: 'Dividen' },
          ].map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setTxType(opt.value)}
              className={`min-h-[42px] rounded-lg text-xs font-semibold cursor-pointer ${
                txType === opt.value ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Jumlah ({investment?.unit_label ?? 'unit'})
            </label>
            <input
              type="number"
              step="any"
              min="0.0001"
              required
              value={units}
              onChange={(e) => setUnits(e.target.value)}
              placeholder="15.1392"
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 font-mono text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Harga / Unit (Rp)</label>
            <input
              type="number"
              step="any"
              min="1"
              required
              value={pricePerUnit}
              onChange={(e) => setPricePerUnit(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 font-mono text-sm"
            />
          </div>
        </div>

        {totalEstimate > 0 && (
          <div className="rounded-xl bg-teal-50 border border-teal-200 px-3.5 py-2.5 flex items-center justify-between text-xs">
            <span className="text-teal-800 font-medium">Estimasi Total Nilai</span>
            <strong className="font-mono tabular-nums text-teal-900">{formatIDR(totalEstimate)}</strong>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            {txType === 'buy' ? 'Sumber Dana (Opsional)' : 'Masuk ke Rekening (Opsional)'}
          </label>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            <option value="">Tidak dihubungkan ke rekening</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({formatIDR(a.current_balance)})
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Catatan</label>
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Cicilan rutin" className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 text-sm" />
          </div>
        </div>

        <motion.button
          whileTap={{ scale: 0.98 }}
          type="submit"
          disabled={submitting}
          className="w-full min-h-[48px] rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 cursor-pointer"
        >
          {submitting ? 'Menyimpan...' : isOnline ? 'Simpan Mutasi Investasi' : 'Simpan Offline'}
        </motion.button>
      </form>
    </MobileBottomSheet>
  );
}

interface EmergencyTxSheetProps {
  fund: EmergencyFund | null;
  accounts: Account[];
  isOnline: boolean;
  onClose: () => void;
  onSubmit: (
    fund: EmergencyFund,
    payload: { type: 'deposit' | 'withdrawal'; account_id?: number | null; amount: number; transaction_date: string; notes?: string }
  ) => Promise<void>;
}

export function EmergencyTxSheet({ fund, accounts, isOnline, onClose, onSubmit }: EmergencyTxSheetProps) {
  const [txType, setTxType] = useState<'deposit' | 'withdrawal'>('deposit');
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState<string>('');
  const [date, setDate] = useState(getTodayISO());
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!fund) return;
    setTxType('deposit');
    setAmount('');
    setAccountId(accounts[0] ? String(accounts[0].id) : '');
    setDate(getTodayISO());
    setNotes('');
    setError(null);
  }, [fund, accounts]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fund) return;
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Nominal harus lebih dari Rp0.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(fund, {
        type: txType,
        account_id: accountId ? Number(accountId) : null,
        amount: num,
        transaction_date: date,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui dana darurat.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MobileBottomSheet
      open={Boolean(fund)}
      onClose={onClose}
      title={fund?.name ?? 'Dana Darurat'}
      subtitle={isOnline ? 'Perbarui saldo dana darurat keluarga.' : 'Tersimpan offline dan disinkronkan saat koneksi kembali.'}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100">
          <button
            type="button"
            onClick={() => setTxType('deposit')}
            className={`min-h-[42px] rounded-lg text-xs font-semibold cursor-pointer ${
              txType === 'deposit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
            }`}
          >
            Setor Dana
          </button>
          <button
            type="button"
            onClick={() => setTxType('withdrawal')}
            className={`min-h-[42px] rounded-lg text-xs font-semibold cursor-pointer ${
              txType === 'withdrawal' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
            }`}
          >
            Pakai Darurat
          </button>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Nominal (Rp)</label>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="500000"
            className="w-full min-h-[48px] px-4 rounded-xl border border-slate-200 bg-slate-50 text-base font-bold font-mono tabular-nums"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Rekening Terkait (Opsional)</label>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            <option value="">Tanpa rekening tertaut</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({formatIDR(a.current_balance)})
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Catatan</label>
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opsional" className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 text-sm" />
          </div>
        </div>

        <motion.button
          whileTap={{ scale: 0.98 }}
          type="submit"
          disabled={submitting}
          className="w-full min-h-[48px] rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 cursor-pointer"
        >
          {submitting ? 'Menyimpan...' : isOnline ? 'Simpan Dana Darurat' : 'Simpan Offline'}
        </motion.button>
      </form>
    </MobileBottomSheet>
  );
}
