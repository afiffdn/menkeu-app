import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  History,
  Plus,
  RefreshCw,
  Trash2,
  Wallet,
} from 'lucide-react';
import type {
  Account,
  Business,
  BusinessAuditLog,
  BusinessLedgerEntry,
  BusinessLedgerType,
  PosOrder,
} from '../../types/finance';
import { formatDateID, formatDateTimeID, formatIDR } from '../../utils/finance';
import { computePosAnalytics, type PosOfflineOperation } from '../../utils/posOffline';
import { Input, Select } from '../ui/Primitives';

interface PosCashAndReportsViewProps {
  business: Business;
  orders: PosOrder[];
  ledger: BusinessLedgerEntry[];
  auditLogs: BusinessAuditLog[];
  accounts: Account[];
  isPosOnly: boolean;
  isOnline: boolean;
  pendingOps: PosOfflineOperation[];
  onRetryOp: (localId: string) => Promise<void>;
  onDiscardOp: (localId: string) => Promise<void>;
  onCreateLedgerEntry: (payload: {
    type: Exclude<BusinessLedgerType, 'sale'>;
    amount: number;
    entry_date: string;
    category: string;
    notes?: string | null;
    account_id?: number | null;
  }) => Promise<boolean>;
}

function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const LEDGER_LABELS: Record<BusinessLedgerType, string> = {
  sale: 'Penjualan POS',
  capital_in: 'Tambah Modal',
  expense: 'Biaya Usaha',
  profit_withdrawal: 'Tarik Laba',
  owner_loan: 'Pinjam Kasbon Pemilik',
  loan_repayment: 'Kembalikan Kasbon',
};

export function PosCashAndReportsView({
  business,
  orders,
  ledger,
  auditLogs,
  accounts,
  isPosOnly,
  isOnline,
  pendingOps,
  onRetryOp,
  onDiscardOp,
  onCreateLedgerEntry,
}: PosCashAndReportsViewProps) {
  const today = useMemo(() => todayISO(), []);
  const analytics = useMemo(
    () => computePosAnalytics(orders, ledger, today),
    [orders, ledger, today]
  );

  const [subSection, setSubSection] = useState<'analytics' | 'cashbook' | 'audit'>('analytics');
  const [ledgerType, setLedgerType] = useState<Exclude<BusinessLedgerType, 'sale'>>('expense');
  const [amount, setAmount] = useState('');
  const [entryDate, setEntryDate] = useState(today);
  const [category, setCategory] = useState('Operasional & Bahan');
  const [notes, setNotes] = useState('');
  const [accountId, setAccountId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const canLinkBank = !isPosOnly && isOnline && accounts.length > 0;

  const handleSubmitLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsedAmt = Number(amount);
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setFormError('Nominal mutasi kas harus lebih besar dari Rp0.');
      return;
    }

    setSubmitting(true);
    const ok = await onCreateLedgerEntry({
      type: ledgerType,
      amount: parsedAmt,
      entry_date: entryDate || today,
      category: category.trim() || LEDGER_LABELS[ledgerType],
      notes: notes.trim() || null,
      account_id: canLinkBank && accountId ? Number(accountId) : null,
    });
    setSubmitting(false);

    if (ok) {
      setAmount('');
      setNotes('');
      setAccountId('');
    }
  };

  return (
    <div className="space-y-5">
      {/* Top 4 Warm KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-[#EDE4D8] rounded-2xl p-4 shadow-[0_2px_10px_rgba(59,35,22,0.04)] space-y-1">
          <p className="text-xs text-[#7C6558]">Omzet Terbayar</p>
          <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#261810]">
            {formatIDR(analytics.totalRevenue)}
          </p>
          <p className="text-[11px] text-[#7C6558] font-mono tabular-nums">
            Hari ini: {formatIDR(analytics.todayRevenue)} ({analytics.todayOrdersCount} order)
          </p>
        </div>

        <div className="bg-white border border-[#EDE4D8] rounded-2xl p-4 shadow-[0_2px_10px_rgba(59,35,22,0.04)] space-y-1">
          <p className="text-xs text-[#7C6558]">Laba Kotor (Margin)</p>
          <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#2E7D4F]">
            {formatIDR(analytics.grossProfit)}
          </p>
          <p className="text-[11px] text-[#7C6558] font-mono tabular-nums">
            Margin {analytics.grossMarginPercent}% · HPP {formatIDR(analytics.totalCogs)}
          </p>
        </div>

        <div className="bg-white border border-[#EDE4D8] rounded-2xl p-4 shadow-[0_2px_10px_rgba(59,35,22,0.04)] space-y-1">
          <p className="text-xs text-[#7C6558]">Saldo Kas Usaha</p>
          <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#B44A18]">
            {formatIDR(business.cash_balance)}
          </p>
          <p className="text-[11px] text-[#7C6558] font-mono tabular-nums">
            {business.outstanding_loan_balance > 0
              ? `Kasbon pemilik: ${formatIDR(business.outstanding_loan_balance)}`
              : `Biaya tercatat: ${formatIDR(analytics.totalBusinessExpense)}`}
          </p>
        </div>

        <div className="bg-white border border-[#EDE4D8] rounded-2xl p-4 shadow-[0_2px_10px_rgba(59,35,22,0.04)] space-y-1">
          <p className="text-xs text-[#7C6558]">Nilai Stok Modal</p>
          <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#261810]">
            {formatIDR(business.inventory_value)}
          </p>
          <p className="text-[11px] text-[#7C6558] font-mono tabular-nums">
            {business.products_count} produk · {analytics.paidOrdersCount} lunas
          </p>
        </div>
      </div>

      {/* Sub-section Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {(
          [
            { id: 'analytics', label: 'Laporan Penjualan', icon: BarChart3 },
            { id: 'cashbook', label: 'Buku Kas Usaha', icon: Wallet },
            { id: 'audit', label: 'Riwayat Aktivitas', icon: History },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubSection(tab.id)}
              className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                active
                  ? 'bg-[#D95D24] text-white shadow-sm'
                  : 'bg-white border border-[#EDE4D8] text-[#5D493D] hover:border-[#D95D24]/45 hover:text-[#261810]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Pending / Failed Offline Queue Section if non-empty */}
      {pendingOps.length > 0 && (
        <div className="p-4 sm:p-5 rounded-2xl border border-[#F5CBA7] bg-[#FFF6EC] space-y-3">
          <div>
            <h3 className="text-sm font-bold text-[#261810]">
              Antrean Sinkronisasi POS ({pendingOps.length})
            </h3>
            <p className="text-xs text-[#6E5A4F]">
              Data berikut tersimpan di perangkat ini dan akan dikirim ke server sesuai urutan.
            </p>
          </div>
          <div className="divide-y divide-[#F0DFC8]">
            {pendingOps.map((op) => (
              <div key={op.localId} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-[#261810] truncate">{op.summaryLabel}</p>
                  <p className="text-[11px] text-[#7C6558]">
                    {op.status === 'failed' ? `Gagal: ${op.errorMessage}` : 'Menunggu sinkronisasi'}
                    {' · '}
                    {formatDateTimeID(op.createdAt)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {op.status === 'failed' && isOnline && (
                    <button
                      type="button"
                      onClick={() => void onRetryOp(op.localId)}
                      className="h-8 px-2.5 rounded-lg bg-white border border-[#EDE4D8] text-xs font-medium text-[#5D493D] hover:bg-[#FBF7F2] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Ulangi
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void onDiscardOp(op.localId)}
                    aria-label={`Hapus antrean ${op.summaryLabel}`}
                    className="h-8 w-8 rounded-lg bg-white border border-[#EDE4D8] text-[#7C6558] hover:text-[#C8372D] inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subSection === 'analytics' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Payment Methods Breakdown */}
          <div className="bg-white border border-[#EDE4D8] rounded-3xl p-5 shadow-[0_2px_12px_rgba(59,35,22,0.04)] space-y-4">
            <div>
              <h3 className="text-sm font-bold text-[#261810]">Komposisi Metode Pembayaran</h3>
              <p className="text-xs text-[#7C6558]">Distribusi omzet dari seluruh order yang telah lunas.</p>
            </div>
            <div className="space-y-3.5">
              {analytics.methodBreakdown.map((m) => (
                <div key={m.method} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#5D493D]">
                      {m.label} · {m.count} transaksi
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-[#261810]">
                      {formatIDR(m.total)} ({m.percentage}%)
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-[#F4ECE1] overflow-hidden">
                    <div
                      className="h-full bg-[#D95D24] rounded-full transition-all"
                      style={{ width: `${Math.min(100, m.percentage)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Top Products */}
          <div className="bg-white border border-[#EDE4D8] rounded-3xl p-5 shadow-[0_2px_12px_rgba(59,35,22,0.04)] space-y-4">
            <div>
              <h3 className="text-sm font-bold text-[#261810]">Produk Terlaris</h3>
              <p className="text-xs text-[#7C6558]">Berdasarkan total penjualan & laba kotor item.</p>
            </div>
            {analytics.topProducts.length === 0 ? (
              <p className="text-xs text-[#7C6558] py-4">Belum ada penjualan lunas untuk dianalisis.</p>
            ) : (
              <div className="divide-y divide-[#F3ECE3]">
                {analytics.topProducts.map((item) => (
                  <div key={item.key} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#261810] truncate">{item.name}</p>
                      <p className="text-[11px] text-[#7C6558] font-mono tabular-nums">
                        Terjual {item.quantitySold} pcs · Laba {formatIDR(item.profit)}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums font-bold text-[#261810] shrink-0">
                      {formatIDR(item.revenue)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {subSection === 'cashbook' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Cashbook Form */}
          <div className="lg:col-span-5 bg-white border border-[#EDE4D8] rounded-3xl p-5 shadow-[0_2px_12px_rgba(59,35,22,0.04)] space-y-4">
            <div>
              <h3 className="text-sm font-bold text-[#261810]">Catat Mutasi Kas Usaha</h3>
              <p className="text-xs text-[#7C6558]">
                Catat biaya operasional, tambah modal, tarik laba, atau kasbon pemilik.
              </p>
            </div>

            {formError && (
              <div role="alert" className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-[#C8372D]">
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmitLedger} className="space-y-3">
              <Select
                label="Jenis Mutasi"
                value={ledgerType}
                onChange={(e) => {
                  const next = e.target.value as Exclude<BusinessLedgerType, 'sale'>;
                  setLedgerType(next);
                  setCategory(
                    next === 'expense'
                      ? 'Operasional & Bahan'
                      : next === 'capital_in'
                      ? 'Tambahan Modal'
                      : next === 'profit_withdrawal'
                      ? 'Penarikan Laba'
                      : next === 'owner_loan'
                      ? 'Pinjam Kasbon Pemilik'
                      : 'Pengembalian Kasbon'
                  );
                }}
              >
                <option value="expense">Biaya Operasional Usaha (-Kas)</option>
                <option value="capital_in">Setor Tambahan Modal (+Kas)</option>
                <option value="profit_withdrawal">Tarik Laba Usaha (-Kas)</option>
                <option value="owner_loan">Pinjam Sementara / Kasbon Pemilik (-Kas)</option>
                <option value="loan_repayment">Kembalikan Pinjaman Kasbon (+Kas)</option>
              </Select>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Nominal (Rp)"
                  type="number"
                  min="1"
                  placeholder="50000"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
                <Input
                  label="Tanggal"
                  type="date"
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  required
                />
              </div>

              <Input
                label="Kategori / Pos"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                required
              />

              {canLinkBank && (
                <Select
                  label="Hubungkan ke Akun Pribadi/Keluarga (Opsional)"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                >
                  <option value="">Kas terpisah (tidak ubah rekening keluarga)</option>
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({formatIDR(acc.current_balance)})
                    </option>
                  ))}
                </Select>
              )}

              <Input
                label="Catatan (Opsional)"
                placeholder="Misal: Beli gas & gelas cup"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-2xl bg-[#2B1A12] hover:bg-[#1E110B] text-[#FFFDF9] text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45 cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4" />
                {submitting ? 'Menyimpan...' : isOnline ? 'Simpan Mutasi Kas' : 'Simpan ke Antrean Offline'}
              </button>
            </form>
          </div>

          {/* Cashbook Entries */}
          <div className="lg:col-span-7 bg-white border border-[#EDE4D8] rounded-3xl divide-y divide-[#F3ECE3] shadow-[0_2px_12px_rgba(59,35,22,0.04)] overflow-hidden">
            <div className="p-4 sm:px-5">
              <h3 className="text-sm font-bold text-[#261810]">Buku Kas Usaha</h3>
            </div>
            {ledger.length === 0 ? (
              <p className="p-5 text-xs text-[#7C6558]">Belum ada mutasi buku kas usaha.</p>
            ) : (
              <div className="divide-y divide-[#F3ECE3] max-h-[520px] overflow-y-auto">
                {ledger.map((entry) => {
                  const isInflow =
                    entry.type === 'sale' || entry.type === 'capital_in' || entry.type === 'loan_repayment';
                  return (
                    <div key={entry.id} className="p-4 sm:px-5 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                            isInflow ? 'bg-[#E9F7EF] text-[#2E7D4F]' : 'bg-[#FFF1E8] text-[#D95D24]'
                          }`}
                        >
                          {isInflow ? <ArrowDownLeft className="w-4 h-4" /> : <ArrowUpRight className="w-4 h-4" />}
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-semibold text-[#261810] truncate">
                            {entry.category || LEDGER_LABELS[entry.type]}
                          </p>
                          <p className="text-[11px] text-[#7C6558] truncate">
                            {LEDGER_LABELS[entry.type]} · {formatDateID(entry.entry_date)}
                            {entry.notes ? ` · ${entry.notes}` : ''}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`font-mono tabular-nums font-bold shrink-0 ${
                          isInflow ? 'text-[#2E7D4F]' : 'text-[#D95D24]'
                        }`}
                      >
                        {isInflow ? '+' : '-'}
                        {formatIDR(entry.amount)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {subSection === 'audit' && (
        <div className="bg-white border border-[#EDE4D8] rounded-3xl divide-y divide-[#F3ECE3] shadow-[0_2px_12px_rgba(59,35,22,0.04)] overflow-hidden">
          <div className="p-4 sm:px-5">
            <h3 className="text-sm font-bold text-[#261810]">Riwayat Perubahan POS & Kas</h3>
          </div>
          {auditLogs.length === 0 ? (
            <p className="p-5 text-xs text-[#7C6558]">Belum ada catatan aktivitas sistem.</p>
          ) : (
            <div className="divide-y divide-[#F3ECE3] max-h-[520px] overflow-y-auto">
              {auditLogs.map((log) => (
                <div key={log.id} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-semibold text-[#261810]">{log.summary}</p>
                    <p className="text-[11px] text-[#7C6558]">
                      {log.actor_name} · {log.action}
                    </p>
                  </div>
                  <span className="text-[11px] text-[#9B867A] shrink-0">
                    {formatDateTimeID(log.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
