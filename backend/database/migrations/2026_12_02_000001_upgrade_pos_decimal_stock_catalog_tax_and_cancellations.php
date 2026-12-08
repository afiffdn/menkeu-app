<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        // 1. Business tax settings & whole-Rupiah cash columns
        if (Schema::hasTable('businesses')) {
            DB::table('businesses')->update([
                'initial_capital' => DB::raw('ROUND(initial_capital, 0)'),
                'cash_balance' => DB::raw('ROUND(cash_balance, 0)'),
            ]);

            Schema::table('businesses', function (Blueprint $table) {
                if (! Schema::hasColumn('businesses', 'tax_enabled')) {
                    $table->boolean('tax_enabled')->default(false)->after('is_active');
                }
                if (! Schema::hasColumn('businesses', 'tax_rate')) {
                    $table->decimal('tax_rate', 6, 2)->default(0)->after('tax_enabled');
                }
                if (! Schema::hasColumn('businesses', 'tax_inclusive')) {
                    $table->boolean('tax_inclusive')->default(false)->after('tax_rate');
                }
                $table->decimal('initial_capital', 20, 0)->default(0)->change();
                $table->decimal('cash_balance', 20, 0)->default(0)->change();
            });
        }

        // 2. Per-business categories table
        if (! Schema::hasTable('business_categories')) {
            Schema::create('business_categories', function (Blueprint $table) {
                $table->id();
                $table->foreignId('business_id')->constrained('businesses')->cascadeOnDelete();
                $table->string('name', 80);
                $table->timestamps();

                $table->unique(['business_id', 'name']);
            });
        }

        // 3. Per-business units table (with allow_decimal flag)
        if (! Schema::hasTable('business_units')) {
            Schema::create('business_units', function (Blueprint $table) {
                $table->id();
                $table->foreignId('business_id')->constrained('businesses')->cascadeOnDelete();
                $table->string('name', 60);
                $table->boolean('allow_decimal')->default(false);
                $table->timestamps();

                $table->unique(['business_id', 'name']);
            });
        }

        // 4. Upgrade business_products (product_type, category/unit FK, barcode unique per business, decimal stock, whole Rupiah prices)
        if (Schema::hasTable('business_products')) {
            DB::table('business_products')->update([
                'selling_price' => DB::raw('ROUND(selling_price, 0)'),
                'cost_price' => DB::raw('ROUND(cost_price, 0)'),
            ]);

            Schema::table('business_products', function (Blueprint $table) {
                if (! Schema::hasColumn('business_products', 'product_type')) {
                    $table->string('product_type', 20)->default('barang')->after('user_id');
                }
                if (! Schema::hasColumn('business_products', 'business_category_id')) {
                    $table->foreignId('business_category_id')
                        ->nullable()
                        ->after('category')
                        ->constrained('business_categories')
                        ->nullOnDelete();
                }
                if (! Schema::hasColumn('business_products', 'business_unit_id')) {
                    $table->foreignId('business_unit_id')
                        ->nullable()
                        ->after('business_category_id')
                        ->constrained('business_units')
                        ->nullOnDelete();
                }
                if (! Schema::hasColumn('business_products', 'barcode')) {
                    $table->string('barcode', 100)->nullable()->after('sku');
                }
                $table->decimal('selling_price', 20, 0)->change();
                $table->decimal('cost_price', 20, 0)->default(0)->change();
                $table->decimal('stock', 15, 3)->default(0)->change();
                $table->decimal('low_stock_threshold', 15, 3)->default(5)->change();

                $table->unique(['business_id', 'barcode'], 'business_products_business_barcode_unique');
            });
        }

        // 5. Product variants table
        if (! Schema::hasTable('business_product_variants')) {
            Schema::create('business_product_variants', function (Blueprint $table) {
                $table->id();
                $table->foreignId('business_id')->constrained('businesses')->cascadeOnDelete();
                $table->foreignId('product_id')->constrained('business_products')->cascadeOnDelete();
                $table->string('name', 120);
                $table->string('sku', 64)->nullable();
                $table->string('barcode', 100)->nullable();
                $table->decimal('selling_price', 20, 0);
                $table->decimal('cost_price', 20, 0)->default(0);
                $table->decimal('stock', 15, 3)->default(0);
                $table->decimal('low_stock_threshold', 15, 3)->default(5);
                $table->boolean('is_active')->default(true);
                $table->timestamps();

                $table->unique(['business_id', 'barcode'], 'business_variants_business_barcode_unique');
                $table->index(['business_id', 'product_id']);
            });
        }

        // 6. Stock movement ledger table
        if (! Schema::hasTable('business_stock_movements')) {
            Schema::create('business_stock_movements', function (Blueprint $table) {
                $table->id();
                $table->foreignId('business_id')->constrained('businesses')->cascadeOnDelete();
                $table->foreignId('product_id')->constrained('business_products')->cascadeOnDelete();
                $table->foreignId('variant_id')->nullable()->constrained('business_product_variants')->cascadeOnDelete();
                $table->foreignId('pos_order_id')->nullable()->constrained('pos_orders')->nullOnDelete();
                $table->foreignId('user_id')->nullable()->constrained('users')->nullOnDelete();
                $table->string('reason', 20); // masuk, penyesuaian, jual, batal
                $table->decimal('quantity_delta', 15, 3);
                $table->decimal('balance_after', 15, 3);
                $table->text('notes')->nullable();
                $table->string('idempotency_guard', 120)->nullable()->unique();
                $table->timestamps();

                $table->index(['business_id', 'product_id', 'variant_id'], 'bsm_biz_prod_var_idx');
                $table->index(['pos_order_id', 'reason'], 'bsm_order_reason_idx');
            });
        }

        // 7. Upgrade pos_orders (tax snapshot, cancellation fields, whole Rupiah money columns)
        if (Schema::hasTable('pos_orders')) {
            DB::table('pos_orders')->update([
                'subtotal' => DB::raw('ROUND(subtotal, 0)'),
                'discount_amount' => DB::raw('ROUND(discount_amount, 0)'),
                'tax_amount' => DB::raw('ROUND(tax_amount, 0)'),
                'total_amount' => DB::raw('ROUND(total_amount, 0)'),
                'paid_amount' => DB::raw('ROUND(paid_amount, 0)'),
                'change_amount' => DB::raw('ROUND(change_amount, 0)'),
            ]);

            Schema::table('pos_orders', function (Blueprint $table) {
                if (! Schema::hasColumn('pos_orders', 'tax_enabled')) {
                    $table->boolean('tax_enabled')->default(false)->after('discount_amount');
                }
                if (! Schema::hasColumn('pos_orders', 'tax_rate')) {
                    $table->decimal('tax_rate', 6, 2)->default(0)->after('tax_enabled');
                }
                if (! Schema::hasColumn('pos_orders', 'tax_inclusive')) {
                    $table->boolean('tax_inclusive')->default(false)->after('tax_rate');
                }
                if (! Schema::hasColumn('pos_orders', 'cancelled_at')) {
                    $table->timestamp('cancelled_at')->nullable()->after('confirmed_by');
                }
                if (! Schema::hasColumn('pos_orders', 'cancelled_by')) {
                    $table->foreignId('cancelled_by')->nullable()->after('cancelled_at')->constrained('users')->nullOnDelete();
                }
                if (! Schema::hasColumn('pos_orders', 'cancel_reason')) {
                    $table->text('cancel_reason')->nullable()->after('cancelled_by');
                }

                $table->decimal('subtotal', 20, 0)->change();
                $table->decimal('discount_amount', 20, 0)->default(0)->change();
                $table->decimal('tax_amount', 20, 0)->default(0)->change();
                $table->decimal('total_amount', 20, 0)->change();
                $table->decimal('paid_amount', 20, 0)->default(0)->change();
                $table->decimal('change_amount', 20, 0)->default(0)->change();
            });
        }

        // 8. Upgrade pos_order_items (variant snapshot, 3-decimal quantity, whole Rupiah money columns)
        if (Schema::hasTable('pos_order_items')) {
            DB::table('pos_order_items')->update([
                'unit_price' => DB::raw('ROUND(unit_price, 0)'),
                'cost_price' => DB::raw('ROUND(cost_price, 0)'),
                'line_total' => DB::raw('ROUND(line_total, 0)'),
                'line_cost' => DB::raw('ROUND(line_cost, 0)'),
            ]);

            Schema::table('pos_order_items', function (Blueprint $table) {
                if (! Schema::hasColumn('pos_order_items', 'variant_id')) {
                    $table->foreignId('variant_id')->nullable()->after('product_id')->constrained('business_product_variants')->nullOnDelete();
                }
                if (! Schema::hasColumn('pos_order_items', 'variant_name')) {
                    $table->string('variant_name', 120)->nullable()->after('product_name');
                }

                $table->decimal('unit_price', 20, 0)->change();
                $table->decimal('cost_price', 20, 0)->default(0)->change();
                $table->decimal('quantity', 15, 3)->change();
                $table->decimal('line_total', 20, 0)->change();
                $table->decimal('line_cost', 20, 0)->default(0)->change();
            });
        }

        // 9. Whole Rupiah amounts on business_ledger_entries
        if (Schema::hasTable('business_ledger_entries')) {
            DB::table('business_ledger_entries')->update([
                'amount' => DB::raw('ROUND(amount, 0)'),
            ]);

            Schema::table('business_ledger_entries', function (Blueprint $table) {
                $table->decimal('amount', 20, 0)->change();
            });
        }

        // 10. Non-destructive data backfill:
        // - Move legacy product text categories into business_categories without deleting legacy text column/data
        // - Seed initial 'masuk' stock movements for existing products with non-zero stock
        if (Schema::hasTable('business_products') && Schema::hasTable('business_categories')) {
            $now = now();
            $products = DB::table('business_products')->select(['id', 'business_id', 'user_id', 'category', 'stock', 'track_stock'])->get();

            foreach ($products as $prod) {
                $catName = trim((string) ($prod->category ?? 'Umum')) ?: 'Umum';
                $existingCat = DB::table('business_categories')
                    ->where('business_id', $prod->business_id)
                    ->where('name', $catName)
                    ->first();

                if (! $existingCat) {
                    $catId = DB::table('business_categories')->insertGetId([
                        'business_id' => $prod->business_id,
                        'name' => $catName,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                } else {
                    $catId = $existingCat->id;
                }

                DB::table('business_products')
                    ->where('id', $prod->id)
                    ->update(['business_category_id' => $catId]);

                $stockQty = round((float) $prod->stock, 3);
                if ($stockQty != 0.0 && Schema::hasTable('business_stock_movements')) {
                    $guard = "migration-init-product:{$prod->id}";
                    $alreadySeeded = DB::table('business_stock_movements')->where('idempotency_guard', $guard)->exists();
                    if (! $alreadySeeded) {
                        DB::table('business_stock_movements')->insert([
                            'business_id' => $prod->business_id,
                            'product_id' => $prod->id,
                            'variant_id' => null,
                            'pos_order_id' => null,
                            'user_id' => $prod->user_id,
                            'reason' => 'masuk',
                            'quantity_delta' => $stockQty,
                            'balance_after' => $stockQty,
                            'notes' => 'Migrasi saldo stok awal',
                            'idempotency_guard' => $guard,
                            'created_at' => $now,
                            'updated_at' => $now,
                        ]);
                    }
                }
            }
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('pos_order_items')) {
            Schema::table('pos_order_items', function (Blueprint $table) {
                if (Schema::hasColumn('pos_order_items', 'variant_id')) {
                    $table->dropConstrainedForeignId('variant_id');
                }
                if (Schema::hasColumn('pos_order_items', 'variant_name')) {
                    $table->dropColumn('variant_name');
                }
            });
        }

        if (Schema::hasTable('pos_orders')) {
            Schema::table('pos_orders', function (Blueprint $table) {
                if (Schema::hasColumn('pos_orders', 'cancelled_by')) {
                    $table->dropConstrainedForeignId('cancelled_by');
                }
                foreach (['tax_enabled', 'tax_rate', 'tax_inclusive', 'cancelled_at', 'cancel_reason'] as $col) {
                    if (Schema::hasColumn('pos_orders', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        Schema::dropIfExists('business_stock_movements');
        Schema::dropIfExists('business_product_variants');

        if (Schema::hasTable('business_products')) {
            Schema::table('business_products', function (Blueprint $table) {
                $table->dropUnique('business_products_business_barcode_unique');
                if (Schema::hasColumn('business_products', 'business_unit_id')) {
                    $table->dropConstrainedForeignId('business_unit_id');
                }
                if (Schema::hasColumn('business_products', 'business_category_id')) {
                    $table->dropConstrainedForeignId('business_category_id');
                }
                foreach (['product_type', 'barcode'] as $col) {
                    if (Schema::hasColumn('business_products', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        Schema::dropIfExists('business_units');
        Schema::dropIfExists('business_categories');

        if (Schema::hasTable('businesses')) {
            Schema::table('businesses', function (Blueprint $table) {
                foreach (['tax_enabled', 'tax_rate', 'tax_inclusive'] as $col) {
                    if (Schema::hasColumn('businesses', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
