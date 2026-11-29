<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Resources\FamilyResource;
use App\Http\Resources\UserResource;
use App\Models\Family;
use App\Models\FamilyMember;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class AuthController extends ApiController
{
    public function register(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:120'],
            'email' => ['required', 'email', 'unique:users,email'],
            'password' => ['required', 'string', 'min:6'],
            'family_name' => ['nullable', 'string', 'max:120'],
        ]);

        $result = DB::transaction(function () use ($validated) {
            $user = User::query()->create([
                'name' => $validated['name'],
                'email' => strtolower($validated['email']),
                'password' => Hash::make($validated['password']),
                'currency' => 'IDR',
            ]);

            if (! empty($validated['family_name'])) {
                $family = Family::query()->create([
                    'owner_id' => $user->id,
                    'name' => $validated['family_name'],
                ]);

                FamilyMember::query()->create([
                    'family_id' => $family->id,
                    'user_id' => $user->id,
                    'role' => 'owner',
                    'can_view_private' => false,
                ]);
            }

            $token = $user->createToken('web-dashboard')->plainTextToken;

            return ['token' => $token, 'user' => new UserResource($user)];
        });

        return $this->success('Registrasi berhasil', $result, 201);
    }

    public function login(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
            'device_name' => ['nullable', 'string', 'max:60'],
        ]);

        $user = User::query()->where('email', strtolower($validated['email']))->first();

        if (! $user || ! Hash::check($validated['password'], $user->password)) {
            throw ValidationException::withMessages([
                'email' => ['Email atau kata sandi salah.'],
            ]);
        }

        $token = $user->createToken($validated['device_name'] ?? 'web-dashboard')->plainTextToken;

        return $this->success('Login berhasil', [
            'token' => $token,
            'user' => new UserResource($user),
        ]);
    }

    public function logout(Request $request): JsonResponse
    {
        $request->user()->currentAccessToken()?->delete();

        return $this->success('Logout berhasil');
    }

    public function refresh(Request $request): JsonResponse
    {
        $user = $request->user();
        $user->currentAccessToken()?->delete();
        $token = $user->createToken('refresh-token')->plainTextToken;

        return $this->success('Token berhasil diperbarui', ['token' => $token]);
    }

    public function me(Request $request): JsonResponse
    {
        $user = $request->user()->load('families.members.user');

        return $this->success('Profil pengguna berhasil dimuat', [
            'user' => new UserResource($user),
            'families' => FamilyResource::collection($user->families),
        ]);
    }

    public function updateProfile(Request $request): JsonResponse
    {
        $user = $request->user();

        $validated = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:120'],
            'email' => ['nullable', 'email', 'unique:users,email,'.$user->id],
            'phone' => ['nullable', 'string', 'max:30'],
            'occupation' => ['nullable', 'string', 'max:120'],
            'birth_date' => ['nullable', 'date'],
            'address' => ['nullable', 'string', 'max:500'],
            'currency' => ['nullable', 'string', 'size:3'],
        ]);

        if (! empty($validated['email'])) {
            $validated['email'] = strtolower($validated['email']);
        } else {
            unset($validated['email']);
        }

        $user->update($validated);

        return $this->success('Profil berhasil diperbarui', new UserResource($user->fresh()));
    }

    public function forgotPassword(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'email'],
        ]);

        $email = strtolower(trim($validated['email']));
        $user = User::query()->where('email', $email)->first();

        $genericMessage = 'Jika email terdaftar, tautan konfirmasi atur ulang kata sandi telah dikirim ke email Anda.';

        if (! $user) {
            return $this->success($genericMessage);
        }

        $plainToken = Str::random(64);

        DB::table('password_reset_tokens')->updateOrInsert(
            ['email' => $email],
            [
                'token' => Hash::make($plainToken),
                'created_at' => now(),
            ]
        );

        $frontendUrl = $this->resolveFrontendUrl();
        $resetUrl = $frontendUrl.'/reset-password?token='.urlencode($plainToken).'&email='.urlencode($email);

        $safeName = e($user->name);
        $safeUrl = e($resetUrl);
        $safeToken = e($plainToken);

        $htmlBody = <<<HTML
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #0f172a; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
  <h2 style="margin: 0 0 12px; font-size: 20px; color: #0f172a;">Konfirmasi Atur Ulang Kata Sandi</h2>
  <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: #334155;">
    Halo <strong>{$safeName}</strong>, kami menerima permintaan untuk mengatur ulang kata sandi akun <strong>Family Finance</strong> Anda.
  </p>
  <p style="margin: 0 0 20px;">
    <a href="{$safeUrl}" style="display: inline-block; padding: 12px 20px; background: #059669; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 8px;">
      Konfirmasi &amp; Buat Kata Sandi Baru
    </a>
  </p>
  <p style="margin: 0 0 12px; font-size: 13px; line-height: 1.6; color: #475569;">
    Tautan konfirmasi ini berlaku selama <strong>60 menit</strong>. Jika tombol di atas tidak berfungsi, salin tautan berikut ke browser Anda:
  </p>
  <p style="margin: 0 0 16px; padding: 10px 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; font-size: 12px; word-break: break-all; color: #0f172a;">
    {$safeUrl}
  </p>
  <p style="margin: 0 0 16px; font-size: 12px; color: #64748b;">
    Kode token konfirmasi manual: <code style="background: #f1f5f9; padding: 2px 6px; border-radius: 4px;">{$safeToken}</code>
  </p>
  <p style="margin: 0; font-size: 12px; color: #94a3b8;">
    Jika Anda tidak meminta pengaturan ulang kata sandi, abaikan email ini.
  </p>
</div>
HTML;

        try {
            $this->deliverResetEmail(
                toEmail: $user->email,
                toName: $user->name,
                subject: 'Konfirmasi Atur Ulang Kata Sandi - Family Finance',
                htmlBody: $htmlBody
            );
        } catch (\Throwable $e) {
            Log::error('Gagal mengirim email reset password', [
                'email' => $email,
                'error' => $e->getMessage(),
            ]);
            error_log('[ResetPasswordMailError] '.$e->getMessage());

            $detail = trim(preg_replace('/\s+/', ' ', strip_tags($e->getMessage())) ?? '');
            if (strlen($detail) > 220) {
                $detail = substr($detail, 0, 220).'...';
            }

            return $this->error(
                $detail !== ''
                    ? 'Gagal mengirim email konfirmasi: '.$detail
                    : 'Gagal mengirim email konfirmasi. Periksa konfigurasi BREVO_API_KEY atau RESEND_API_KEY di Railway Variables.',
                503
            );
        }

        return $this->success($genericMessage);
    }

    private function deliverResetEmail(string $toEmail, string $toName, string $subject, string $htmlBody): void
    {
        $trimEnv = static fn (mixed $val, string $default = ''): string => trim((string) ($val ?? $default), " \t\n\r\0\x0B\"'");

        $fromAddress = $trimEnv(config('mail.from.address'), 'noreply@familyfinance.id');
        $fromName = $trimEnv(config('mail.from.name'), 'Family Finance');

        $brevoKey = $trimEnv(config('mail.brevo_api_key'));
        if ($brevoKey !== '') {
            $response = Http::timeout(15)
                ->withHeaders([
                    'api-key' => $brevoKey,
                    'Accept' => 'application/json',
                ])
                ->post('https://api.brevo.com/v3/smtp/email', [
                    'sender' => [
                        'name' => $fromName,
                        'email' => $fromAddress,
                    ],
                    'to' => [
                        [
                            'email' => $toEmail,
                            'name' => $toName,
                        ],
                    ],
                    'subject' => $subject,
                    'htmlContent' => $htmlBody,
                ]);

            if ($response->failed()) {
                $providerMsg = $response->json('message') ?: $response->body();
                throw new \RuntimeException('Brevo (HTTP '.$response->status().'): '.$providerMsg);
            }

            return;
        }

        $resendKey = $trimEnv(config('mail.resend_api_key'));
        if ($resendKey !== '') {
            $response = Http::timeout(15)
                ->withToken($resendKey)
                ->acceptJson()
                ->post('https://api.resend.com/emails', [
                    'from' => $fromName.' <'.$fromAddress.'>',
                    'to' => [$toEmail],
                    'subject' => $subject,
                    'html' => $htmlBody,
                ]);

            if ($response->failed()) {
                $providerMsg = $response->json('message') ?: $response->body();
                throw new \RuntimeException('Resend (HTTP '.$response->status().'): '.$providerMsg);
            }

            return;
        }

        Mail::html($htmlBody, function ($message) use ($toEmail, $toName, $subject) {
            $message->to($toEmail, $toName)->subject($subject);
        });
    }

    public function resetPassword(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'email'],
            'token' => ['required', 'string', 'min:10'],
            'password' => ['required', 'string', 'min:6', 'confirmed'],
        ]);

        $email = strtolower(trim($validated['email']));
        $record = DB::table('password_reset_tokens')->where('email', $email)->first();

        if (
            ! $record
            || ! $record->created_at
            || Carbon::parse($record->created_at)->addMinutes(60)->isPast()
            || ! Hash::check($validated['token'], $record->token)
        ) {
            return $this->error('Tautan atau token konfirmasi tidak valid atau sudah kedaluwarsa.', 422, [
                'token' => ['Tautan atau token konfirmasi tidak valid atau sudah kedaluwarsa.'],
            ]);
        }

        $user = User::query()->where('email', $email)->first();
        if (! $user) {
            DB::table('password_reset_tokens')->where('email', $email)->delete();

            return $this->error('Akun pengguna tidak ditemukan.', 404);
        }

        DB::transaction(function () use ($user, $validated, $email) {
            $user->update([
                'password' => Hash::make($validated['password']),
            ]);
            DB::table('password_reset_tokens')->where('email', $email)->delete();
            $user->tokens()->delete();
        });

        return $this->success('Kata sandi berhasil diperbarui. Silakan masuk dengan kata sandi baru Anda.');
    }

    private function resolveFrontendUrl(): string
    {
        $configured = trim((string) config('app.frontend_url', ''));
        if ($configured !== '') {
            return rtrim($configured, '/');
        }

        $origins = array_filter(array_map('trim', (array) config('cors.allowed_origins', [])));
        foreach ($origins as $origin) {
            if (str_starts_with($origin, 'https://') || str_starts_with($origin, 'http://')) {
                return rtrim($origin, '/');
            }
        }

        return rtrim((string) config('app.url', 'http://localhost:5173'), '/');
    }
}
