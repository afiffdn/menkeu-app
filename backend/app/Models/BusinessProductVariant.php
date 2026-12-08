<?php

namespace App\Models;

use App\Models\Concerns\HasSyncVersion;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class BusinessProductVariant extends Model
{
    use HasFactory, HasSyncVersion, SoftDeletes;

    protected $fillable = [
        'business_id',
        'product_id',
        'name',
        'sku',
        'barcode',
        'selling_price',
        'cost_price',
        'stock',
        'low_stock_threshold',
        'is_active',
        'sync_version',
    ];

    protected function casts(): array
    {
        return [
            'selling_price' => 'integer',
            'cost_price' => 'integer',
            'stock' => 'float',
            'low_stock_threshold' => 'float',
            'is_active' => 'boolean',
            'sync_version' => 'integer',
        ];
    }

    public function business(): BelongsTo
    {
        return $this->belongsTo(Business::class);
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(BusinessProduct::class, 'product_id');
    }

    public function stockMovements(): HasMany
    {
        return $this->hasMany(BusinessStockMovement::class, 'variant_id');
    }
}
