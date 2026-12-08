<?php

namespace App\Models\Concerns;

use App\Services\PosSyncCursor;
use Illuminate\Database\Eloquent\Model;

trait HasSyncVersion
{
    public static function bootHasSyncVersion(): void
    {
        static::creating(function (Model $model): void {
            if (empty($model->getAttribute('sync_version'))) {
                $model->setAttribute('sync_version', PosSyncCursor::nextVersion());
            }
        });

        static::updating(function (Model $model): void {
            $model->setAttribute('sync_version', PosSyncCursor::nextVersion());
        });

        static::deleted(function (Model $model): void {
            if (method_exists($model, 'isForceDeleting') && $model->isForceDeleting()) {
                return;
            }
            $next = PosSyncCursor::nextVersion();
            $model->newQueryWithoutScopes()
                ->whereKey($model->getKey())
                ->update(['sync_version' => $next]);
            $model->setAttribute('sync_version', $next);
        });

        if (method_exists(static::class, 'restoring')) {
            static::restoring(function (Model $model): void {
                $model->setAttribute('sync_version', PosSyncCursor::nextVersion());
            });
        }
    }
}
