<?php

namespace App\Models;

use App\Models\Concerns\HasSyncVersion;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class BusinessUnit extends Model
{
    use HasFactory, HasSyncVersion, SoftDeletes;

    protected $fillable = [
        'business_id',
        'name',
        'allow_decimal',
        'sync_version',
    ];

    protected function casts(): array
    {
        return [
            'allow_decimal' => 'boolean',
            'sync_version' => 'integer',
        ];
    }

    public function business(): BelongsTo
    {
        return $this->belongsTo(Business::class);
    }

    public function products(): HasMany
    {
        return $this->hasMany(BusinessProduct::class, 'business_unit_id');
    }
}
