<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class PosOrder extends Model
{
    use HasFactory;

    protected $fillable = [
        'order_code',
        'business_id',
        'user_id',
        'customer_name',
        'payment_method',
        'payment_status',
        'subtotal',
        'discount_amount',
        'tax_enabled',
        'tax_rate',
        'tax_inclusive',
        'tax_amount',
        'total_amount',
        'paid_amount',
        'change_amount',
        'qris_reference',
        'qris_payload',
        'qris_expires_at',
        'paid_at',
        'confirmed_by',
        'cancelled_at',
        'cancelled_by',
        'cancel_reason',
        'notes',
        'idempotency_key',
        'client_uuid',
        'device_id',
        'sold_at',
        'is_offline_sync',
        'needs_review',
        'review_status',
        'review_reasons',
        'reviewed_at',
        'reviewed_by',
        'review_note',
        'client_subtotal',
        'client_tax_amount',
        'client_total_amount',
    ];

    protected function casts(): array
    {
        return [
            'subtotal' => 'integer',
            'discount_amount' => 'integer',
            'tax_enabled' => 'boolean',
            'tax_rate' => 'float',
            'tax_inclusive' => 'boolean',
            'tax_amount' => 'integer',
            'total_amount' => 'integer',
            'paid_amount' => 'integer',
            'change_amount' => 'integer',
            'qris_expires_at' => 'datetime',
            'paid_at' => 'datetime',
            'cancelled_at' => 'datetime',
            'sold_at' => 'datetime',
            'is_offline_sync' => 'boolean',
            'needs_review' => 'boolean',
            'review_reasons' => 'array',
            'reviewed_at' => 'datetime',
            'client_subtotal' => 'integer',
            'client_tax_amount' => 'integer',
            'client_total_amount' => 'integer',
        ];
    }

    public function business(): BelongsTo
    {
        return $this->belongsTo(Business::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function cancelledBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'cancelled_by');
    }

    public function reviewedBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'reviewed_by');
    }

    public function items(): HasMany
    {
        return $this->hasMany(PosOrderItem::class);
    }
}
