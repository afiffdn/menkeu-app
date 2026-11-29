<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        if (! Schema::hasTable('businesses')) {
            Schema::create('businesses', function (Blueprint $table) {
                $table->id();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('name', 150);
                $table->string('category', 80)->default('Umum');
                $table->text('description')->nullable();
                $table->string('currency', 10)->default('IDR');
                $table->decimal('initial_capital', 20, 2)->default(0);
                $table->decimal('cash_balance', 20, 2)->default(0);
                $table->string('qris_merchant_name', 80)->nullable();
                $table->text('qris_static_payload')->nullable();
                $table->text('qris_image_url')->nullable();
                $table->longText('qris_image_data')->nullable();
                $table->string('qris_image_mime', 60)->nullable();
                $table->string('qris_image_token', 64)->nullable();
                $table->boolean('is_active')->default(true);
                $table->timestamps();

                $table->index(['user_id', 'is_active']);
            });
        }

        if (! Schema::hasTable('business_products')) {
            Schema::create('business_products', function (Blueprint $table) {
                $table->id();
                $table->foreignId('business_id')->constrained('businesses')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('sku', 64)->nullable();
                $table->string('name', 160);
                $table->string('category', 80)->default('Umum');
                $table->decimal('selling_price', 20, 2);
                $table->decimal('cost_price', 20, 2)->default(0);
                $table->integer('stock')->default(0);
                $table->integer('low_stock_threshold')->default(5);
                $table->boolean('track_stock')->default(true);
                $table->text('image_url')->nullable();
                $table->longText('image_data')->nullable();
                $table->string('image_mime', 60)->nullable();
                $table->string('image_token', 64)->nullable();
                $table->boolean('is_active')->default(true);
                $table->timestamps();

                $table->index(['business_id', 'is_active']);
            });
        }

        if (! Schema::hasTable('pos_orders')) {
            Schema::create('pos_orders', function (Blueprint $table) {
                $table->id();
                $table->string('order_code', 40)->unique();
                $table->foreignId('business_id')->constrained('businesses')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('customer_name', 120)->nullable();
                $table->string('payment_method', 20)->default('cash');
                $table->string('payment_status', 20)->default('pending');
                $table->decimal('subtotal', 20, 2);
                $table->decimal('discount_amount', 20, 2)->default(0);
                $table->decimal('tax_amount', 20, 2)->default(0);
                $table->decimal('total_amount', 20, 2);
                $table->decimal('paid_amount', 20, 2)->default(0);
                $table->decimal('change_amount', 20, 2)->default(0);
                $table->string('qris_reference', 80)->nullable();
                $table->text('qris_payload')->nullable();
                $table->timestamp('qris_expires_at')->nullable();
                $table->timestamp('paid_at')->nullable();
                $table->string('confirmed_by', 100)->nullable();
                $table->text('notes')->nullable();
                $table->string('idempotency_key', 100)->nullable();
                $table->timestamps();

                $table->unique(['business_id', 'idempotency_key']);
                $table->index(['business_id', 'payment_status']);
                $table->index('qris_reference');
            });
        }

        if (! Schema::hasTable('pos_order_items')) {
            Schema::create('pos_order_items', function (Blueprint $table) {
                $table->id();
                $table->foreignId('pos_order_id')->constrained('pos_orders')->cascadeOnDelete();
                $table->foreignId('product_id')->nullable()->constrained('business_products')->nullOnDelete();
                $table->string('product_name', 160);
                $table->decimal('unit_price', 20, 2);
                $table->decimal('cost_price', 20, 2)->default(0);
                $table->integer('quantity');
                $table->decimal('line_total', 20, 2);
                $table->decimal('line_cost', 20, 2)->default(0);
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('business_ledger_entries')) {
            Schema::create('business_ledger_entries', function (Blueprint $table) {
                $table->id();
                $table->foreignId('business_id')->constrained('businesses')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('type', 30);
                $table->decimal('amount', 20, 2);
                $table->date('entry_date');
                $table->string('category', 100);
                $table->text('notes')->nullable();
                $table->foreignId('pos_order_id')->nullable()->constrained('pos_orders')->nullOnDelete();
                $table->foreignId('target_account_id')->nullable()->constrained('accounts')->nullOnDelete();
                $table->foreignId('linked_transaction_id')->nullable()->constrained('transactions')->nullOnDelete();
                $table->timestamps();

                $table->index(['business_id', 'entry_date']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('business_ledger_entries');
        Schema::dropIfExists('pos_order_items');
        Schema::dropIfExists('pos_orders');
        Schema::dropIfExists('business_products');
        Schema::dropIfExists('businesses');
    }
};
