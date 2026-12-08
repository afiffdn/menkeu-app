<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class BusinessCashierDevice extends Model
{
    use HasFactory;

    protected $fillable = [
        'business_id',
        'user_id',
        'personal_access_token_id',
        'device_id',
        'device_name',
        'is_active',
        'activated_at',
        'last_seen_at',
        'taken_over_at',
        'taken_over_by_device_id',
    ];

    protected function casts(): array
    {
        return [
            'is_active' => 'boolean',
            'activated_at' => 'datetime',
            'last_seen_at' => 'datetime',
            'taken_over_at' => 'datetime',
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
}
