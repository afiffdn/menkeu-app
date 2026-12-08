<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PosSyncCursor
{
    public static function nextVersion(): int
    {
        $updated = DB::table('pos_sync_sequences')
            ->where('id', 1)
            ->update(['last_version' => DB::raw('last_version + 1')]);

        if ($updated === 0) {
            DB::table('pos_sync_sequences')->insertOrIgnore([
                'id' => 1,
                'last_version' => 1,
            ]);
        }

        return (int) DB::table('pos_sync_sequences')->where('id', 1)->value('last_version');
    }

    public static function parseCursor(?string $raw): int
    {
        if ($raw === null) {
            return 0;
        }
        $trimmed = trim($raw);
        if ($trimmed === '') {
            return 0;
        }
        if (! preg_match('/^\d+$/', $trimmed)) {
            throw ValidationException::withMessages([
                'cursor' => ['Format cursor sinkronisasi tidak valid.'],
            ]);
        }

        return (int) $trimmed;
    }
}
