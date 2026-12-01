import React from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  Cloud,
  CloudOff,
  Monitor,
  RefreshCw,
  RotateCcw,
  Trash2,
  Users,
} from 'lucide-react';
import type { Family } from '../../types/finance';
import { formatDateTimeID, formatIDR, getRoleLabel } from '../../utils/finance';
import type { OfflineSyncOperation } from '../../utils/offlineQueue';
import { PWAInstallCard } from './PWAInstallCard';

interface MobileFamilySyncTabProps {
  families: Family[];
  isOnline: boolean;
  simulatedOffline: boolean;
  onToggleSimulatedOffline: (next: boolean) => void;
  lastSyncedAt: string | null;
  pendingOps: OfflineSyncOperation[];
  syncing: boolean;
  onSyncNow: () => void;
  onRetryOp: (localId: string) => void;
  onDiscardOp: (localId: string) => void;
}

export function MobileFamilySyncTab({
  families,
  isOnline,
  simulatedOffline,
  onToggleSimulatedOffline,
  lastSyncedAt,
  pendingOps,
  syncing,
  onSyncNow,
  onRetryOp,
  onDiscardOp,
}: MobileFamilySyncTabProps) {
  const primaryFamily = families[0] ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-display font-bold text-slate-900">
            Keluarga, Offline & Sinkronisasi
          </h1>
          <p className="text-xs text-slate-500">
            Kelola sinkronisasi data server, mode offline, dan instalasi Android & iPhone.
          </p>
        </div>
        <Link
          to="/"
          className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
        >
          <Monitor className="w-4 h-4 text-teal-700" />
          <span>Versi Web Desktop</span>
        </Link>
      </div>

      {/* Offline & Sync Status Panel */}
      <section className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                isOnline ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
              }`}
            >
              {isOnline ? <Cloud className="w-5 h-5" /> : <CloudOff className="w-5 h-5" />}
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {isOnline ? 'Online · Terhubung ke Server' : 'Mode Offline · Penyimpanan Lokal Aktif'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {lastSyncedAt
                  ? `Terakhir tarik data: ${formatDateTimeID(lastSyncedAt)}`
                  : 'Menunggu sinkronisasi awal dari server'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleSimulatedOffline(!simulatedOffline)}
              className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                simulatedOffline
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {simulatedOffline ? 'Matikan Offline' : 'Uji Mode Offline'}
            </button>

            <motion.button
              whileTap={{ scale: 0.96 }}
              type="button"
              onClick={onSyncNow}
              disabled={syncing || !isOnline}
              className="min-h-[42px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-teal-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Menyinkronkan...' : 'Tarik & Sinkronkan'}</span>
            </motion.button>
          </div>
        </div>

        {/* Queued Operations List */}
        <div className="pt-3 border-t border-slate-100 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800">Antrean Perubahan Offline</span>
            <span className="font-mono tabular-nums text-slate-500">{pendingOps.length} item</span>
          </div>

          {pendingOps.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">
              Semua catatan lokal sudah selaras dengan server.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {pendingOps.map((op) => (
                <div key={op.localId} className="p-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">{op.summaryLabel}</p>
                    <p className="text-[11px] text-slate-500">
                      {formatIDR(op.amount)} ·{' '}
                      {op.status === 'failed' ? 'Gagal sinkron' : 'Menunggu koneksi'}
                    </p>
                    {op.errorMessage && (
                      <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-rose-600">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>{op.errorMessage}</span>
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {op.status === 'failed' && (
                      <button
                        type="button"
                        onClick={() => onRetryOp(op.localId)}
                        aria-label="Coba sinkronkan ulang"
                        className="min-h-[36px] min-w-[36px] rounded-lg text-teal-700 hover:bg-teal-50 inline-flex items-center justify-center cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDiscardOp(op.localId)}
                      aria-label="Hapus dari antrean"
                      className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Install on Android & iOS */}
      <PWAInstallCard />

      {/* Family Members */}
      <section className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-teal-700" />
            <h2 className="text-sm font-bold text-slate-900">
              {primaryFamily?.name || 'Anggota Keluarga'}
            </h2>
          </div>
          {isOnline && (
            <Link to="/family" className="text-xs font-semibold text-teal-700 hover:underline">
              Kelola Anggota
            </Link>
          )}
        </div>

        {primaryFamily?.members?.length ? (
          <div className="divide-y divide-slate-100">
            {primaryFamily.members.map((m) => (
              <div key={m.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-teal-50 text-teal-800 text-xs font-bold flex items-center justify-center shrink-0">
                    {m.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">{m.name}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {m.relationship || getRoleLabel(m.role)} · {m.email}
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-slate-600 shrink-0">
                  {getRoleLabel(m.role)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500 py-2">Belum ada anggota keluarga terdaftar.</p>
        )}
      </section>
    </div>
  );
}
