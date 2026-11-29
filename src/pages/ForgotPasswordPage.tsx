import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, CheckCircle2, KeyRound, Mail } from 'lucide-react';
import { authApi, extractApiError } from '../services/api';
import { forgotPasswordSchema, type ForgotPasswordFormValues } from '../utils/authSchemas';
import { AuthShell } from '../components/auth/AuthShell';
import { Button, ErrorBanner, Input } from '../components/ui/Primitives';

export function ForgotPasswordPage() {
  const [serverError, setServerError] = useState<string | null>(null);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);
  const [submittedEmail, setSubmittedEmail] = useState<string>('');

  const form = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: {
      email: '',
    },
  });

  const handleSubmit = async (values: ForgotPasswordFormValues) => {
    setServerError(null);
    const normalizedEmail = values.email.trim().toLowerCase();
    try {
      const message = await authApi.forgotPassword({ email: normalizedEmail });
      setSubmittedEmail(normalizedEmail);
      setSubmittedMessage(message);
    } catch (err) {
      setServerError(extractApiError(err));
    }
  };

  return (
    <AuthShell
      title="Lupa Kata Sandi"
      subtitle="Masukkan alamat email akun Anda. Kami akan mengirimkan tautan konfirmasi untuk membuat kata sandi baru."
    >
      {serverError && <ErrorBanner message={serverError} />}

      {submittedMessage ? (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-2">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-semibold">Permintaan Konfirmasi Terkirim</p>
                <p className="text-xs leading-relaxed text-emerald-800">{submittedMessage}</p>
              </div>
            </div>
            <p className="text-xs text-emerald-700 pl-7 leading-relaxed">
              Periksa kotak masuk atau folder Spam pada email <span className="font-medium">{submittedEmail}</span>. Tautan konfirmasi berlaku selama 60 menit.
            </p>
          </div>

          <Link
            to={`/reset-password?email=${encodeURIComponent(submittedEmail)}`}
            className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-medium rounded-lg border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 transition-colors"
          >
            <KeyRound className="w-4 h-4 text-emerald-700" />
            Sudah Punya Kode Token? Reset Manual
          </Link>
        </div>
      ) : (
        <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4" noValidate>
          <Input
            id="forgot-email"
            label="Alamat Email Terdaftar"
            type="email"
            autoComplete="email"
            placeholder="nama@email.com"
            error={form.formState.errors.email?.message}
            {...form.register('email')}
          />

          <Button
            type="submit"
            size="lg"
            disabled={form.formState.isSubmitting}
            className="w-full"
          >
            <Mail className="w-4 h-4" />
            {form.formState.isSubmitting ? 'Mengirim...' : 'Kirim Konfirmasi Email'}
          </Button>
        </form>
      )}

      <div className="pt-5 border-t border-slate-200">
        <Link
          to="/login"
          className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Kembali ke Halaman Masuk
        </Link>
      </div>
    </AuthShell>
  );
}
