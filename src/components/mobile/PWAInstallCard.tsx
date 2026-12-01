import React, { useState } from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, Download, PlusSquare, Share, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { MobileBottomSheet } from './MobileBottomSheet';

interface PWAInstallCardProps {
  compact?: boolean;
}

export function PWAInstallCard({ compact = false }: PWAInstallCardProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  if (isInstalled && compact) {
    return null;
  }

  return (
    <>
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900">
                {isInstalled
                  ? 'Aplikasi Terpasang di Perangkat Ini'
                  : 'Pasang di Android & iPhone'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                {isInstalled
                  ? 'Anda sedang menjalankan Family Finance dalam mode aplikasi penuh dengan penyimpanan offline.'
                  : 'Tambahkan ke layar utama HP agar terbuka layar penuh layaknya aplikasi native dan tetap berjalan saat offline.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isInstalled ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                Aktif Offline-First
              </span>
            ) : (
              <>
                {isInstallable && (
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    onClick={() => void install()}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-2 hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-4 h-4" />
                    Pasang Sekarang
                  </motion.button>
                )}
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  onClick={() => setGuideOpen(true)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-2 hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Share className="w-4 h-4 text-teal-700" />
                  {isIOS ? 'Cara Pasang di iPhone' : 'Panduan Android & iOS'}
                </motion.button>
              </>
            )}
          </div>
        </div>
      </div>

      <MobileBottomSheet
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        title="Pasang Aplikasi di Android & iPhone"
        subtitle="Gunakan langsung tanpa toko aplikasi, mendukung mode offline."
      >
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Smartphone className="w-4 h-4 text-teal-700" />
              <span>Untuk Android (Chrome / Edge / Samsung Internet)</span>
            </div>
            <ol className="text-xs text-slate-600 space-y-1.5 list-decimal pl-4 leading-relaxed">
              <li>Buka halaman aplikasi ini melalui browser Chrome di Android.</li>
              <li>
                Ketuk tombol <strong>Pasang Sekarang</strong> jika muncul, atau buka menu titik tiga (⋮) di pojok kanan atas browser.
              </li>
              <li>
                Pilih <strong>Instal Aplikasi / Tambahkan ke Layar Utama</strong>, lalu konfirmasi <strong>Instal</strong>.
              </li>
            </ol>
            {isInstallable && (
              <button
                type="button"
                onClick={async () => {
                  await install();
                  setGuideOpen(false);
                }}
                className="mt-2 w-full min-h-[44px] rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-teal-700 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Pasang Langsung di Perangkat Ini
              </button>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Share className="w-4 h-4 text-teal-700" />
              <span>Untuk iPhone / iPad (Safari iOS)</span>
            </div>
            <ol className="text-xs text-slate-600 space-y-1.5 list-decimal pl-4 leading-relaxed">
              <li>Pastikan Anda membuka aplikasi ini menggunakan browser <strong>Safari</strong> di iPhone.</li>
              <li>
                Ketuk ikon <strong>Bagikan (Share)</strong>{' '}
                <Share className="inline w-3.5 h-3.5 text-slate-700 align-text-bottom" /> di bar bawah Safari.
              </li>
              <li>
                Gulir ke bawah dan pilih <strong>Tambah ke Layar Utama (Add to Home Screen)</strong>{' '}
                <PlusSquare className="inline w-3.5 h-3.5 text-slate-700 align-text-bottom" />.
              </li>
              <li>Ketuk <strong>Tambah</strong> di pojok kanan atas. Ikon Family Finance akan langsung muncul di layar utama iPhone Anda.</li>
            </ol>
          </div>

          <button
            type="button"
            onClick={() => setGuideOpen(false)}
            className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
          >
            Mengerti
          </button>
        </div>
      </MobileBottomSheet>
    </>
  );
}
