<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Resources\FamilyResource;
use App\Http\Resources\UserResource;
use App\Models\Family;
use App\Models\FamilyMember;
use App\Models\PersonalAccessToken;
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
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class AuthController extends ApiController
{
    public function register(Request $request): JsonResponse
    {
        if (! config('app.allow_registration')) {
            return $this->error('Registrasi publik dinonaktifkan.', 403);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:120'],
            'email' => ['required', 'email', 'unique:users,email'],
            'password' => ['required', 'string', 'min:10'],
            'family_name' => ['nullable', 'string', 'max:120'],
            'device_name' => ['nullable', 'string', 'max:60'],
            'device_type' => ['nullable', Rule::in(['web', 'mobile', 'cashier'])],
        ]);

        $deviceType = $validated['device_type'] ?? 'web';
        $deviceName = trim((string) ($validated['device_name'] ?? '')) ?: match ($deviceType) {
            'cashier' => 'pos-cashier',
            'mobile' => 'mobile-app',
            default => 'web-dashboard',
        };

        $result = DB::transaction(function () use ($validated, $deviceName, $deviceType) {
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

            $issued = $this->issueToken($user, $deviceName, $deviceType);

            return [
                ...$issued,
                'user' => new UserResource($user),
            ];
        });

        return $this->success('Registrasi berhasil', $result, 201);
    }

    public function login(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
            'device_name' => ['nullable', 'string', 'max:60'],
            'device_type' => ['nullable', Rule::in(['web', 'mobile', 'cashier'])],
        ]);

        $user = User::query()->where('email', strtolower(trim($validated['email'])))->first();

        if (! $user || ! Hash::check($validated['password'], $user->password)) {
            throw ValidationException::withMessages([
                'email' => ['Email atau kata sandi salah.'],
            ]);
        }

        $deviceType = $validated['device_type'] ?? 'web';
        $deviceName = trim((string) ($validated['device_name'] ?? '')) ?: match ($deviceType) {
            'cashier' => 'pos-cashier',
            'mobile' => 'mobile-app',
            default => 'web-dashboard',
        };

        $issued = $this->issueToken($user, $deviceName, $deviceType);

        return $this->success('Login berhasil', [
            ...$issued,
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
        $currentToken = $user->currentAccessToken();

        $deviceType = ($currentToken instanceof PersonalAccessToken && in_array($currentToken->device_type, ['web', 'mobile', 'cashier'], true))
            ? $currentToken->device_type
            : 'web';
        $deviceName = $currentToken?->name ?: 'refresh-token';
        $abilities = is_array($currentToken?->abilities) && ! empty($currentToken->abilities)
            ? $currentToken->abilities
            : ($deviceType === 'cashier' ? ['pos'] : ['*']);

        $currentToken?->delete();

        $issued = $this->issueToken($user, $deviceName, $deviceType, $abilities);

        return $this->success('Token berhasil diperbarui', $issued);
    }

    public function me(Request $request): JsonResponse
    {
        $user = $request->user();
        $currentToken = $user->currentAccessToken();
        $canFinance = $currentToken === null || $user->tokenCan('finance');

        if ($canFinance) {
            $user->load('families.members.user');
        }

        return $this->success('Profil pengguna berhasil dimuat', [
            'user' => new UserResource($user),
            'families' => $canFinance ? FamilyResource::collection($user->families) : [],
            'device_type' => $currentToken instanceof PersonalAccessToken ? $currentToken->device_type : 'web',
            'abilities' => $currentToken?->abilities ?? ['*'],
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

    public function changePassword(Request $request): JsonResponse
    {
        $user = $request->user();

        $validated = $request->validate([
            'current_password' => ['required', 'string'],
            'password' => ['required', 'string', 'min:10', 'confirmed'],
        ]);

        if (! Hash::check($validated['current_password'], $user->password)) {
            throw ValidationException::withMessages([
                'current_password' => ['Kata sandi saat ini tidak sesuai.'],
            ]);
        }

        DB::transaction(function () use ($user, $validated) {
            $user->update([
                'password' => Hash::make($validated['password']),
            ]);
            $user->tokens()->delete();
        });

        return $this->success('Kata sandi berhasil diubah dan semua sesi perangkat telah dicabut.');
    }

    public function devices(Request $request): JsonResponse
    {
        $user = $request->user();
        $currentToken = $user->currentAccessToken();
        $currentTokenId = $currentToken instanceof PersonalAccessToken ? $currentToken->id : null;

        $tokens = PersonalAccessToken::query()
            ->where('tokenable_type', User::class)
            ->where('tokenable_id', $user->id)
            ->where(function ($q) {
                $q->whereNull('expires_at')->orWhere('expires_at', '>', now());
            })
            ->orderByDesc('last_used_at')
            ->orderByDesc('id')
            ->get()
            ->map(fn (PersonalAccessToken $t) => [
                'id' => $t->id,
                'name' => $t->name,
                'device_type' => $t->device_type ?? 'web',
                'abilities' => $t->abilities ?? ['*'],
                'last_used_at' => $t->last_used_at?->toIso8601String(),
                'expires_at' => $t->expires_at?->toIso8601String(),
                'created_at' => $t->created_at?->toIso8601String(),
                'is_current' => $currentTokenId !== null && (int) $t->id === (int) $currentTokenId,
            ])
            ->values();

        return $this->success('Daftar perangkat aktif berhasil dimuat', $tokens);
    }

    public function revokeDevice(Request $request, int $tokenId): JsonResponse
    {
        $user = $request->user();
        $token = PersonalAccessToken::query()->find($tokenId);

        if (! $token) {
            return $this->error('Perangkat atau token tidak ditemukan.', 404);
        }

        if ($token->tokenable_type !== User::class || (int) $token->tokenable_id !== (int) $user->id) {
            return $this->error('Anda tidak memiliki izin mencabut token perangkat ini.', 403);
        }

        $token->delete();

        return $this->success('Sesi perangkat berhasil dicabut.');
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

        try {
            $frontendUrl = $this->resolveFrontendUrl();
        } catch (\Throwable $e) {
            Log::error('FRONTEND_URL belum dikonfigurasi untuk tautan reset password', [
                'error' => $e->getMessage(),
            ]);

            return $this->error('Layanan atur ulang kata sandi belum dikonfigurasi di server.', 503);
        }

        $plainToken = Str::random(64);

        DB::table('password_reset_tokens')->updateOrInsert(
            ['email' => $email],
            [
                'token' => Hash::make($plainToken),
                'created_at' => now(),
            ]
        );

        $resetUrl = $frontendUrl.'/reset-password?token='.urlencode($plainToken).'&email='.urlencode($email);

        $safeName = e($user->name);
        $safeUrl = e($resetUrl);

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

            return $this->error(
                'Gagal mengirim email konfirmasi saat ini. Silakan periksa konfigurasi layanan email di server atau coba lagi nanti.',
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
            'password' => ['required', 'string', 'min:10', 'confirmed'],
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

    private function issueToken(User $user, string $deviceName, string $deviceType, ?array $forcedAbilities = null): array
    {
        $abilities = $forcedAbilities ?? ($deviceType === 'cashier' ? ['pos'] : ['*']);
        $expiresAt = now()->addMinutes($this->tokenExpirationMinutes());
        $newAccessToken = $user->createToken($deviceName, $abilities, $expiresAt);

        if ($newAccessToken->accessToken instanceof PersonalAccessToken) {
            $newAccessToken->accessToken->forceFill(['device_type' => $deviceType])->save();
        }

        return [
            'token' => $newAccessToken->plainTextToken,
            'device_type' => $deviceType,
            'abilities' => $abilities,
            'expires_at' => $expiresAt->toIso8601String(),
        ];
    }

    private function tokenExpirationMinutes(): int
    {
        $configured = (int) config('sanctum.expiration', 10080);

        return $configured > 0 ? $configured : 10080;
    }

    private function resolveFrontendUrl(): string
    {
        $configured = trim((string) config('app.frontend_url', ''));
        if ($configured === '' || (! str_starts_with($configured, 'https://') && ! str_starts_with($configured, 'http://'))) {
            throw new \RuntimeException('FRONTEND_URL must be configured with an http:// or https:// URL.');
        }

        return rtrim($configured, '/');
    }
}
