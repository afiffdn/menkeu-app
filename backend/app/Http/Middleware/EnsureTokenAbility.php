<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureTokenAbility
{
    /**
     * Default-deny token ability enforcement.
     *
     * When a user authenticates via Sanctum PersonalAccessToken or Sanctum::actingAs()
     * (i.e. $user->currentAccessToken() !== null), the token MUST explicitly carry
     * the required ability (or '*' wildcard) — otherwise a 403 JSON response is returned.
     */
    public function handle(Request $request, Closure $next, string ...$abilities): Response
    {
        $user = $request->user();

        if (! $user) {
            throw new AuthenticationException('Unauthenticated.');
        }

        $token = $user->currentAccessToken();

        // If a Bearer token was supplied but Sanctum didn't populate currentAccessToken, reject.
        if ($request->bearerToken() && $token === null) {
            throw new AuthenticationException('Unauthenticated.');
        }

        if ($token !== null) {
            if (empty($abilities)) {
                return response()->json([
                    'success' => false,
                    'message' => 'Token tidak memiliki izin untuk mengakses fitur ini.',
                ], 403);
            }

            foreach ($abilities as $ability) {
                if (! $user->tokenCan($ability)) {
                    return response()->json([
                        'success' => false,
                        'message' => 'Token perangkat ini tidak memiliki izin untuk mengakses fitur keuangan pribadi atau keluarga.',
                    ], 403);
                }
            }
        }

        return $next($request);
    }
}
