<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Business extends Model
{
    use HasFactory;

    protected $fillable = [
        'user_id',
        'family_id',
        'name',
        'category',
        'description',
        'currency',
        'initial_capital',
        'cash_balance',
        'qris_merchant_name',
        'qris_static_payload',
        'qris_image_url',
        'qris_image_data',
        'qris_image_mime',
        'qris_image_token',
        'is_active',
    ];

    protected $hidden = [
        'qris_image_data',
    ];

    protected function casts(): array
    {
        return [
            'initial_capital' => 'decimal:2',
            'cash_balance' => 'decimal:2',
            'is_active' => 'boolean',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function family(): BelongsTo
    {
        return $this->belongsTo(Family::class);
    }

    public function products(): HasMany
    {
        return $this->hasMany(BusinessProduct::class);
    }

    public function orders(): HasMany
    {
        return $this->hasMany(PosOrder::class);
    }

    public function ledgerEntries(): HasMany
    {
        return $this->hasMany(BusinessLedgerEntry::class);
    }

    public function auditLogs(): HasMany
    {
        return $this->hasMany(BusinessAuditLog::class);
    }
}
