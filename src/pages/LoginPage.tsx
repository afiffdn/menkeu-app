import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff, LayoutDashboard, LogIn, Store, UserPlus } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { extractApiError } from '../services/api';
import { loginSchema, type LoginFormValues } from '../utils/authSchemas';
import { AuthShell } from '../components/auth/AuthShell';
import { Button, ErrorBanner, Input } from '../components/ui/Primitives';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [loginMode, setLoginMode] = useState<'web' | 'cashier'>('web');
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: '',
      password: '',
    },
  });

  const handleSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    try {
      const deviceLabel =
        loginMode === 'cashier'
          ? 'Terminal Kasir POS'
          : typeof navigator !== 'undefined' && /mobile|android|iphone|ipad/i.test(navigator.userAgent)
          ? 'Browser Mobile'
          : 'Browser Web';
      const session = await login({
        email: values.email.trim().toLowerCase(),
        password: values.password,
        device_type: loginMode,
        device_name: deviceLabel,
      });

      if (session.device_type === 'cashier' || loginMode === 'cashier') {
        navigate('/pos', { replace: true });
        return;
      }

      const isStandalone =
        typeof window !== 'undefined' &&
        (window.matchMedia?.('(display-mode: standalone)').matches ||
          Boolean((window.navigator as { standalone?: boolean }).standalone));
      const fromPath = (location.state as { from?: string } | null)?.from;
      navigate(fromPath === '/mobile' || isStandalone ? '/mobile' : fromPath === '/pos' ? '/pos' : '/', {
        replace: true,
      });
    } catch (err) {
      setServerError(extractApiError(err));
    }
  };

  return (
    <AuthShell
      title={loginMode === 'cashier' ? 'Masuk Terminal Kasir POS' : 'Masuk ke Akun Anda'}
      subtitle={
        loginMode === 'cashier'
          ? 'Mode perangkat kasir khusus: hanya membuka katalog produk, keranjang kasir, QRIS, stok, dan kas usaha.'
          : 'Masukkan email dan kata sandi untuk membuka ruang keuangan pribadi dan keluarga Anda.'
      }
    >
      {serverError && <ErrorBanner message={serverError} />}

      <div
        role="tablist"
        aria-label="Mode perangkat masuk"
        className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl"
      >
        <button
          type="button"
          role="tab"
          aria-selected={loginMode === 'web'}
          onClick={() => setLoginMode('web')}
          className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            loginMode === 'web'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <LayoutDashboard className="w-3.5 h-3.5 shrink-0" />
          Dashboard Keuangan
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={loginMode === 'cashier'}
          onClick={() => setLoginMode('cashier')}
          className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            loginMode === 'cashier'
              ? 'bg-white text-teal-800 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Store className="w-3.5 h-3.5 shrink-0" />
          Kasir POS
        </button>
      </div>

      <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4" noValidate>
        <Input
          id="login-email"
          label="Alamat Email"
          type="email"
          autoComplete="email"
          placeholder="nama@email.com"
          error={form.formState.errors.email?.message}
          {...form.register('email')}
        />

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="login-password" className="block text-xs font-medium text-slate-700">
              Kata Sandi
            </label>
            <Link
              to="/forgot-password"
              className="text-xs font-medium text-emerald-700 hover:text-emerald-800 hover:underline"
            >
              Lupa kata sandi?
            </Link>
          </div>
          <div className="relative">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Masukkan kata sandi"
              className={`w-full h-10 pl-3 pr-10 text-sm bg-white border rounded-lg text-slate-900 placeholder:text-slate-400 transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 ${
                form.formState.errors.password ? 'border-red-500' : 'border-slate-200'
              }`}
              {...form.register('password')}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {form.formState.errors.password && (
            <p className="text-xs text-red-600">{form.formState.errors.password.message}</p>
          )}
        </div>

        <Button
          type="submit"
          size="lg"
          disabled={form.formState.isSubmitting}
          className="w-full"
        >
          <LogIn className="w-4 h-4" />
          {form.formState.isSubmitting ? 'Memproses...' : 'Masuk'}
        </Button>
      </form>

      <div className="pt-5 border-t border-slate-200 space-y-3">
        <p className="text-xs text-slate-500 text-center">
          Belum punya akun? Buat akun terpisah agar data keuangan Anda hanya bisa diakses oleh Anda.
        </p>
        <Link
          to="/register"
          className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-medium rounded-lg border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
        >
          <UserPlus className="w-4 h-4 text-emerald-700" />
          Daftar Akun Baru
        </Link>
      </div>
    </AuthShell>
  );
}
