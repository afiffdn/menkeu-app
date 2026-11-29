<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class BusinessProduct extends Model
{
    use HasFactory;

    protected $fillable = [
        'business_id',
        'user_id',
        'sku',
        'name',
        'category',
        'selling_price',
        'cost_price',
        'stock',
        'low_stock_threshold',
        'track_stock',
        'image_url',
        'image_data',
        'image_mime',
        'image_token',
        'is_active',
    ];

    protected $hidden = [
        'image_data',
    ];

    protected function casts(): array
    {
        return [
            'selling_price' => 'decimal:2',
            'cost_price' => 'decimal:2',
            'stock' => 'integer',
            'low_stock_threshold' => 'integer',
            'track_stock' => 'boolean',
            'is_active' => 'boolean',
        ];
    }

    public function business(): BelongsTo
    {
        return $this->belongsTo(Business::class);
    }
}
