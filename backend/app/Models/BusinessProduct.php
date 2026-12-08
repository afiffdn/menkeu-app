<?php

namespace App\Models;

use App\Models\Concerns\HasSyncVersion;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class BusinessProduct extends Model
{
    use HasFactory, HasSyncVersion, SoftDeletes;

    protected $fillable = [
        'business_id',
        'user_id',
        'product_type',
        'sku',
        'barcode',
        'name',
        'category',
        'business_category_id',
        'business_unit_id',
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
        'sync_version',
    ];

    protected $hidden = [
        'image_data',
    ];

    protected function casts(): array
    {
        return [
            'selling_price' => 'integer',
            'cost_price' => 'integer',
            'stock' => 'float',
            'low_stock_threshold' => 'float',
            'track_stock' => 'boolean',
            'is_active' => 'boolean',
            'sync_version' => 'integer',
        ];
    }

    public function business(): BelongsTo
    {
        return $this->belongsTo(Business::class);
    }

    public function businessCategory(): BelongsTo
    {
        return $this->belongsTo(BusinessCategory::class, 'business_category_id');
    }

    public function businessUnit(): BelongsTo
    {
        return $this->belongsTo(BusinessUnit::class, 'business_unit_id');
    }

    public function variants(): HasMany
    {
        return $this->hasMany(BusinessProductVariant::class, 'product_id');
    }

    public function stockMovements(): HasMany
    {
        return $this->hasMany(BusinessStockMovement::class, 'product_id');
    }
}
