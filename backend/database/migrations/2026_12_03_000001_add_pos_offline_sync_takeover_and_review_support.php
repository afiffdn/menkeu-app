<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        // 1. Global monotonic sync sequence counter for cursor-based POS sync
        if (! Schema::hasTable('pos_sync_sequences')) {
            Schema::create('pos_sync_sequences', function (Blueprint $table) {
                $table->unsignedInteger('id')->primary();
                $table->unsignedBigInteger('last_version')->default(0);
            });

            DB::table('pos_sync_sequences')->insert([
                'id' => 1,
                'last_version' => 0,
            ]);
        }

        // 2. Soft deletes + sync_version + active cashier device metadata on businesses
        if (Schema::hasTable('businesses')) {
            Schema::table('businesses', function (Blueprint $table) {
                if (! Schema::hasColumn('businesses', 'active_cashier_device_id')) {
                    $table->string('active_cashier_device_id', 120)->nullable()->after('tax_inclusive');
                }
                if (! Schema::hasColumn('businesses', 'active_cashier_device_name')) {
                    $table->string('active_cashier_device_name', 120)->nullable()->after('active_cashier_device_id');
                }
                if (! Schema::hasColumn('businesses', 'active_cashier_activated_at')) {
                    $table->timestamp('active_cashier_activated_at')->nullable()->after('active_cashier_device_name');
                }
                if (! Schema::hasColumn('businesses', 'sync_version')) {
                    $table->unsignedBigInteger('sync_version')->default(0)->index('businesses_sync_version_idx');
                }
                if (! Schema::hasColumn('businesses', 'deleted_at')) {
                    $table->softDeletes();
                    $table->index('deleted_at', 'businesses_deleted_at_idx');
                }
            });
        }

        // 3. Soft deletes + sync_version on business_categories, business_units, business_products, business_product_variants
        foreach ([
            'business_categories',
            'business_units',
            'business_products',
            'business_product_variants',
        ] as $tableName) {
            if (Schema::hasTable($tableName)) {
                Schema::table($tableName, function (Blueprint $table) use ($tableName) {
                    if (! Schema::hasColumn($tableName, 'sync_version')) {
                        $table->unsignedBigInteger('sync_version')->default(0)->index("{$tableName}_sync_version_idx");
                    }
                    if (! Schema::hasColumn($tableName, 'deleted_at')) {
                        $table->softDeletes();
                        $table->index('deleted_at', "{$tableName}_deleted_at_idx");
                    }
                });
            }
        }

        // 4. Cashier device tracking & takeover history per business
        if (! Schema::hasTable('business_cashier_devices')) {
            Schema::create('business_cashier_devices', function (Blueprint $table) {
                $table->id();
                $table->foreignId('business_id')->constrained('businesses')->cascadeOnDelete();
                $table->foreignId('user_id')->nullable()->constrained('users')->nullOnDelete();
                $table->unsignedBigInteger('personal_access_token_id')->nullable();
                $table->string('device_id', 120);
                $table->string('device_name', 120)->nullable();
                $table->boolean('is_active')->default(true);
                $table->timestamp('activated_at');
                $table->timestamp('last_seen_at')->nullable();
                $table->timestamp('taken_over_at')->nullable();
                $table->string('taken_over_by_device_id', 120)->nullable();
                $table->timestamps();

                $table->index(['business_id', 'is_active'], 'bcd_biz_active_idx');
                $table->index(['business_id', 'device_id'], 'bcd_biz_device_idx');
            });
        }

        // 5. Offline batch sync, device reference, and owner review columns on pos_orders
        if (Schema::hasTable('pos_orders')) {
            Schema::table('pos_orders', function (Blueprint $table) {
                if (! Schema::hasColumn('pos_orders', 'client_uuid')) {
                    $table->string('client_uuid', 64)->nullable()->after('idempotency_key');
                }
                if (! Schema::hasColumn('pos_orders', 'device_id')) {
                    $table->string('device_id', 120)->nullable()->after('client_uuid');
                }
                if (! Schema::hasColumn('pos_orders', 'sold_at')) {
                    $table->timestamp('sold_at')->nullable()->after('device_id');
                }
                if (! Schema::hasColumn('pos_orders', 'is_offline_sync')) {
                    $table->boolean('is_offline_sync')->default(false)->after('sold_at');
                }
                if (! Schema::hasColumn('pos_orders', 'needs_review')) {
                    $table->boolean('needs_review')->default(false)->after('is_offline_sync');
                }
                if (! Schema::hasColumn('pos_orders', 'review_status')) {
                    $table->string('review_status', 20)->default('none')->after('needs_review');
                }
                if (! Schema::hasColumn('pos_orders', 'review_reasons')) {
                    $table->json('review_reasons')->nullable()->after('review_status');
                }
                if (! Schema::hasColumn('pos_orders', 'reviewed_at')) {
                    $table->timestamp('reviewed_at')->nullable()->after('review_reasons');
                }
                if (! Schema::hasColumn('pos_orders', 'reviewed_by')) {
                    $table->foreignId('reviewed_by')->nullable()->after('reviewed_at')->constrained('users')->nullOnDelete();
                }
                if (! Schema::hasColumn('pos_orders', 'review_note')) {
                    $table->text('review_note')->nullable()->after('reviewed_by');
                }
                if (! Schema::hasColumn('pos_orders', 'client_subtotal')) {
                    $table->decimal('client_subtotal', 20, 0)->nullable()->after('review_note');
                }
                if (! Schema::hasColumn('pos_orders', 'client_tax_amount')) {
                    $table->decimal('client_tax_amount', 20, 0)->nullable()->after('client_subtotal');
                }
                if (! Schema::hasColumn('pos_orders', 'client_total_amount')) {
                    $table->decimal('client_total_amount', 20, 0)->nullable()->after('client_tax_amount');
                }

                $table->unique(['business_id', 'client_uuid'], 'pos_orders_business_client_uuid_unique');
                $table->index(['business_id', 'needs_review', 'review_status'], 'pos_orders_review_idx');
            });
        }

        // 6. Backfill sync_version monotonically for existing records without modifying user data
        $version = (int) (DB::table('pos_sync_sequences')->where('id', 1)->value('last_version') ?? 0);
        foreach ([
            'businesses',
            'business_categories',
            'business_units',
            'business_products',
            'business_product_variants',
        ] as $tableName) {
            if (! Schema::hasTable($tableName)) {
                continue;
            }
            $rows = DB::table($tableName)->select(['id', 'sync_version'])->orderBy('id')->get();
            foreach ($rows as $row) {
                if ((int) ($row->sync_version ?? 0) === 0) {
                    $version++;
                    DB::table($tableName)->where('id', $row->id)->update(['sync_version' => $version]);
                }
            }
        }
        DB::table('pos_sync_sequences')->where('id', 1)->update(['last_version' => $version]);
    }

    public function down(): void
    {
        if (Schema::hasTable('pos_orders')) {
            Schema::table('pos_orders', function (Blueprint $table) {
                $table->dropUnique('pos_orders_business_client_uuid_unique');
                $table->dropIndex('pos_orders_review_idx');
                if (Schema::hasColumn('pos_orders', 'reviewed_by')) {
                    $table->dropConstrainedForeignId('reviewed_by');
                }
                foreach ([
                    'client_uuid',
                    'device_id',
                    'sold_at',
                    'is_offline_sync',
                    'needs_review',
                    'review_status',
                    'review_reasons',
                    'reviewed_at',
                    'review_note',
                    'client_subtotal',
                    'client_tax_amount',
                    'client_total_amount',
                ] as $col) {
                    if (Schema::hasColumn('pos_orders', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        Schema::dropIfExists('business_cashier_devices');

        foreach ([
            'business_product_variants',
            'business_products',
            'business_units',
            'business_categories',
        ] as $tableName) {
            if (Schema::hasTable($tableName)) {
                Schema::table($tableName, function (Blueprint $table) use ($tableName) {
                    if (Schema::hasColumn($tableName, 'sync_version')) {
                        $table->dropIndex("{$tableName}_sync_version_idx");
                        $table->dropColumn('sync_version');
                    }
                    if (Schema::hasColumn($tableName, 'deleted_at')) {
                        $table->dropIndex("{$tableName}_deleted_at_idx");
                        $table->dropSoftDeletes();
                    }
                });
            }
        }

        if (Schema::hasTable('businesses')) {
            Schema::table('businesses', function (Blueprint $table) {
                if (Schema::hasColumn('businesses', 'sync_version')) {
                    $table->dropIndex('businesses_sync_version_idx');
                    $table->dropColumn('sync_version');
                }
                if (Schema::hasColumn('businesses', 'deleted_at')) {
                    $table->dropIndex('businesses_deleted_at_idx');
                    $table->dropSoftDeletes();
                }
                foreach (['active_cashier_device_id', 'active_cashier_device_name', 'active_cashier_activated_at'] as $col) {
                    if (Schema::hasColumn('businesses', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        Schema::dropIfExists('pos_sync_sequences');
    }
};
