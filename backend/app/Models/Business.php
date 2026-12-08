<?php

namespace App\Models;

use App\Models\Concerns\HasSyncVersion;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Business extends Model
{
    use HasFactory, HasSyncVersion, SoftDeletes;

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
        'tax_enabled',
        'tax_rate',
        'tax_inclusive',
        'active_cashier_device_id',
        'active_cashier_device_name',
        'active_cashier_activated_at',
        'sync_version',
    ];

    protected $hidden = [
        'qris_image_data',
    ];

    protected function casts(): array
    {
        return [
            'initial_capital' => 'integer',
            'cash_balance' => 'integer',
            'is_active' => 'boolean',
            'tax_enabled' => 'boolean',
            'tax_rate' => 'float',
            'tax_inclusive' => 'boolean',
            'active_cashier_activated_at' => 'datetime',
            'sync_version' => 'integer',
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

    public function categories(): HasMany
    {
        return $this->hasMany(BusinessCategory::class);
    }

    public function units(): HasMany
    {
        return $this->hasMany(BusinessUnit::class);
    }

    public function products(): HasMany
    {
        return $this->hasMany(BusinessProduct::class);
    }

    public function cashierDevices(): HasMany
    {
        return $this->hasMany(BusinessCashierDevice::class);
    }

    public function stockMovements(): HasMany
    {
        return $this->hasMany(BusinessStockMovement::class);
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
