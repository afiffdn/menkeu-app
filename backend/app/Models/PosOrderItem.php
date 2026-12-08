<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PosOrderItem extends Model
{
    use HasFactory;

    protected $fillable = [
        'pos_order_id',
        'product_id',
        'variant_id',
        'product_name',
        'variant_name',
        'unit_price',
        'cost_price',
        'quantity',
        'line_total',
        'line_cost',
    ];

    protected function casts(): array
    {
        return [
            'unit_price' => 'integer',
            'cost_price' => 'integer',
            'quantity' => 'float',
            'line_total' => 'integer',
            'line_cost' => 'integer',
        ];
    }

    public function order(): BelongsTo
    {
        return $this->belongsTo(PosOrder::class, 'pos_order_id');
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(BusinessProduct::class, 'product_id');
    }

    public function variant(): BelongsTo
    {
        return $this->belongsTo(BusinessProductVariant::class, 'variant_id');
    }
}
