import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, LogIn } from 'lucide-react';
import { authApi, extractApiError } from '../services/api';
import { resetPasswordSchema, type ResetPasswordFormValues } from '../utils/authSchemas';
import { AuthShell } from '../components/auth/AuthShell';
import { Button, ErrorBanner, Input } from '../components/ui/Primitives';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const form = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      email: searchParams.get('email') || '',
      token: searchParams.get('token') || '',
      password: '',
      confirm_password: '',
    },
  });

  const handleSubmit = async (values: ResetPasswordFormValues) => {
    setServerError(null);
    try {
      const message = await authApi.resetPassword({
        email: values.email.trim().toLowerCase(),
        token: values.token.trim(),
        password: values.password,
        password_confirmation: values.confirm_password,
      });
      setSuccessMessage(message);
    } catch (err) {
      setServerError(extractApiError(err));
    }
  };

  return (
    <AuthShell
      title="Atur Ulang Kata Sandi"
      subtitle="Konfirmasi melalui tautan atau kode token dari email Anda untuk membuat kata sandi baru."
    >
      {serverError && <ErrorBanner message={serverError} />}

      {successMessage ? (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-semibold">Kata Sandi Diperbarui</p>
              <p className="text-xs leading-relaxed text-emerald-800">{successMessage}</p>
            </div>
          </div>

          <Link
            to="/login"
            className="w-full h-11 px-5 inline-flex items-center justify-center gap-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
          >
            <LogIn className="w-4 h-4" />
            Masuk Sekarang
          </Link>
        </div>
      ) : (
        <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4" noValidate>
          <Input
            id="reset-email"
            label="Alamat Email"
            type="email"
            autoComplete="email"
            placeholder="nama@email.com"
            error={form.formState.errors.email?.message}
            {...form.register('email')}
          />

          <Input
            id="reset-token"
            label="Token Konfirmasi Email"
            type="text"
            placeholder="Tempel kode token konfirmasi dari email"
            error={form.formState.errors.token?.message}
            {...form.register('token')}
          />

          <div className="space-y-1.5">
            <label htmlFor="reset-password" className="block text-xs font-medium text-slate-700">
              Kata Sandi Baru
            </label>
            <div className="relative">
              <input
                id="reset-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Minimal 6 karakter"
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

          <div className="space-y-1.5">
            <label htmlFor="reset-confirm-password" className="block text-xs font-medium text-slate-700">
              Konfirmasi Kata Sandi Baru
            </label>
            <div className="relative">
              <input
                id="reset-confirm-password"
                type={showConfirm ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Ulangi kata sandi baru"
                className={`w-full h-10 pl-3 pr-10 text-sm bg-white border rounded-lg text-slate-900 placeholder:text-slate-400 transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 ${
                  form.formState.errors.confirm_password ? 'border-red-500' : 'border-slate-200'
                }`}
                {...form.register('confirm_password')}
              />
              <button
                type="button"
                onClick={() => setShowConfirm((prev) => !prev)}
                aria-label={showConfirm ? 'Sembunyikan konfirmasi kata sandi' : 'Tampilkan konfirmasi kata sandi'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {form.formState.errors.confirm_password && (
              <p className="text-xs text-red-600">{form.formState.errors.confirm_password.message}</p>
            )}
          </div>

          <Button
            type="submit"
            size="lg"
            disabled={form.formState.isSubmitting}
            className="w-full"
          >
            <KeyRound className="w-4 h-4" />
            {form.formState.isSubmitting ? 'Menyimpan...' : 'Simpan Kata Sandi Baru'}
          </Button>
        </form>
      )}

      {!successMessage && (
        <div className="pt-5 border-t border-slate-200 flex flex-col sm:flex-row gap-2">
          <Link
            to="/forgot-password"
            className="flex-1 h-10 px-4 inline-flex items-center justify-center gap-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors"
          >
            Kirim Ulang Email
          </Link>
          <Link
            to="/login"
            className="flex-1 h-10 px-4 inline-flex items-center justify-center gap-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Kembali ke Masuk
          </Link>
        </div>
      )}
    </AuthShell>
  );
}
