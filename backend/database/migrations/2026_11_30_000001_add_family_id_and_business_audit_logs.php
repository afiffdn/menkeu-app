<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        if (Schema::hasTable('businesses') && ! Schema::hasColumn('businesses', 'family_id')) {
            Schema::table('businesses', function (Blueprint $table) {
                $table->foreignId('family_id')
                    ->nullable()
                    ->after('user_id')
                    ->constrained('families')
                    ->nullOnDelete();
                $table->index(['family_id', 'is_active']);
            });
        }

        if (! Schema::hasTable('business_audit_logs')) {
            Schema::create('business_audit_logs', function (Blueprint $table) {
                $table->id();
                $table->foreignId('business_id')->constrained('businesses')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->string('action', 50);
                $table->string('entity_type', 30);
                $table->unsignedBigInteger('entity_id')->nullable();
                $table->text('summary');
                $table->json('changes')->nullable();
                $table->timestamps();

                $table->index(['business_id', 'created_at']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('business_audit_logs');

        if (Schema::hasTable('businesses') && Schema::hasColumn('businesses', 'family_id')) {
            Schema::table('businesses', function (Blueprint $table) {
                $table->dropConstrainedForeignId('family_id');
            });
        }
    }
};
