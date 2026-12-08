<?php

namespace App\Services;

use App\Models\Account;
use App\Models\Business;
use App\Models\BusinessAuditLog;
use App\Models\BusinessCashierDevice;
use App\Models\BusinessCategory;
use App\Models\BusinessLedgerEntry;
use App\Models\BusinessProduct;
use App\Models\BusinessProductVariant;
use App\Models\BusinessStockMovement;
use App\Models\BusinessUnit;
use App\Models\Category;
use App\Models\FamilyMember;
use App\Models\PersonalAccessToken;
use App\Models\PosOrder;
use App\Models\PosOrderItem;
use App\Models\User;
use App\Policies\FinancialRecordPolicy;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;

class BusinessPosService
{
    public function __construct(
        private readonly QrisService $qris,
        private readonly TransactionService $transactions,
        private readonly FinancialRecordPolicy $policy,
    ) {}

    public function formatIDRPlain(float|int|string $amount): string
    {
        return 'Rp'.number_format(PosMath::roundRupiah($amount), 0, ',', '.');
    }

    public function resolveBusinessFamilyId(Business $biz): ?int
    {
        if (! empty($biz->family_id)) {
            return (int) $biz->family_id;
        }

        $famId = FamilyMember::query()->where('user_id', $biz->user_id)->value('family_id');

        return $famId ? (int) $famId : null;
    }

    public function canCreateBusiness(User $user): bool
    {
        $familyId = FamilyMember::query()->where('user_id', $user->id)->value('family_id');

        return $this->policy->canCreateInFamily($user, $familyId ? (int) $familyId : null);
    }

    public function canViewBusiness(User $user, Business $biz): bool
    {
        if ((int) $biz->user_id === (int) $user->id) {
            return true;
        }

        $famId = $this->resolveBusinessFamilyId($biz);
        if ($famId === null) {
            return false;
        }

        return FamilyMember::query()
            ->where('family_id', $famId)
            ->where('user_id', $user->id)
            ->exists();
    }

    public function canEditBusiness(User $user, Business $biz): bool
    {
        $famId = $this->resolveBusinessFamilyId($biz);
        if ($famId !== null) {
            $membership = FamilyMember::query()
                ->where('family_id', $famId)
                ->where('user_id', $user->id)
                ->first();

            if ($membership) {
                return $membership->role !== 'viewer';
            }

            return (int) $biz->user_id === (int) $user->id;
        }

        return (int) $biz->user_id === (int) $user->id;
    }

    public function accessibleBusinessesQuery(User $user): Builder
    {
        $familyIds = FamilyMember::query()->where('user_id', $user->id)->pluck('family_id')->all();
        $coMemberIds = empty($familyIds)
            ? []
            : FamilyMember::query()->whereIn('family_id', $familyIds)->pluck('user_id')->unique()->all();

        return Business::query()->where(function (Builder $q) use ($user, $familyIds, $coMemberIds) {
            $q->where('user_id', $user->id);

            if (! empty($familyIds)) {
                $q->orWhereIn('family_id', $familyIds);
            }

            if (! empty($coMemberIds)) {
                $q->orWhere(function (Builder $legacy) use ($coMemberIds) {
                    $legacy->whereNull('family_id')->whereIn('user_id', $coMemberIds);
                });
            }
        });
    }

    public function computeMovementStock(int $productId, ?int $variantId = null): float
    {
        $sum = BusinessStockMovement::query()
            ->where('product_id', $productId)
            ->when(
                $variantId === null,
                fn (Builder $q) => $q->whereNull('variant_id'),
                fn (Builder $q) => $q->where('variant_id', $variantId)
            )
            ->sum('quantity_delta');

        return round((float) $sum, 3, PHP_ROUND_HALF_UP);
    }

    public function normalizeBarcode(?string $raw): ?string
    {
        if ($raw === null) {
            return null;
        }
        $trimmed = trim($raw);

        return $trimmed === '' ? null : $trimmed;
    }

    public function assertBarcodeUniqueForBusiness(
        int $businessId,
        ?string $rawBarcode,
        ?int $ignoreProductId = null,
        ?int $ignoreVariantId = null,
    ): ?string {
        $barcode = $this->normalizeBarcode($rawBarcode);
        if ($barcode === null) {
            return null;
        }

        $productDup = BusinessProduct::query()
            ->where('business_id', $businessId)
            ->where('barcode', $barcode)
            ->when($ignoreProductId !== null, fn (Builder $q) => $q->where('id', '!=', $ignoreProductId))
            ->exists();

        if ($productDup) {
            throw ValidationException::withMessages([
                'barcode' => ['Barcode sudah digunakan oleh produk lain di usaha ini.'],
            ]);
        }

        $variantDup = BusinessProductVariant::query()
            ->where('business_id', $businessId)
            ->where('barcode', $barcode)
            ->when($ignoreVariantId !== null, fn (Builder $q) => $q->where('id', '!=', $ignoreVariantId))
            ->exists();

        if ($variantDup) {
            throw ValidationException::withMessages([
                'barcode' => ['Barcode sudah digunakan oleh varian produk lain di usaha ini.'],
            ]);
        }

        return $barcode;
    }

    public function resolveOrCreateBusinessCategory(Business $business, ?int $categoryId, ?string $categoryName): BusinessCategory
    {
        if ($categoryId !== null) {
            $category = BusinessCategory::query()->find($categoryId);
            if (! $category || (int) $category->business_id !== (int) $business->id) {
                throw new AccessDeniedHttpException('Kategori produk tidak dimiliki oleh usaha ini.');
            }

            return $category;
        }

        $cleanName = trim((string) ($categoryName ?? 'Umum')) ?: 'Umum';

        return BusinessCategory::query()->firstOrCreate([
            'business_id' => $business->id,
            'name' => $cleanName,
        ]);
    }

    public function resolveBusinessUnit(Business $business, ?int $unitId): ?BusinessUnit
    {
        if ($unitId === null) {
            return null;
        }

        $unit = BusinessUnit::query()->find($unitId);
        if (! $unit || (int) $unit->business_id !== (int) $business->id) {
            throw new AccessDeniedHttpException('Satuan produk tidak dimiliki oleh usaha ini.');
        }

        return $unit;
    }

    public function recordStockMovement(
        Business $business,
        BusinessProduct $product,
        ?BusinessProductVariant $variant,
        string $reason,
        float $quantityOrDelta,
        ?User $actor = null,
        ?PosOrder $order = null,
        ?string $notes = null,
        ?string $idempotencyGuard = null,
        bool $isTargetStock = false,
        bool $allowNegative = false,
    ): BusinessStockMovement {
        if ((int) $product->business_id !== (int) $business->id) {
            throw new AccessDeniedHttpException('Produk tidak dimiliki oleh usaha ini.');
        }
        if ($variant !== null && ((int) $variant->business_id !== (int) $business->id || (int) $variant->product_id !== (int) $product->id)) {
            throw new AccessDeniedHttpException('Varian tidak dimiliki oleh produk atau usaha ini.');
        }
        if (! in_array($reason, ['masuk', 'penyesuaian', 'jual', 'batal'], true)) {
            throw ValidationException::withMessages(['reason' => ['Alasan mutasi stok tidak valid.']]);
        }
        if (($product->product_type ?: 'barang') === 'jasa' || ! $product->track_stock) {
            throw ValidationException::withMessages([
                'product_id' => ['Produk jasa atau produk tanpa pelacakan stok tidak memiliki mutasi stok.'],
            ]);
        }

        $unit = $product->business_unit_id ? BusinessUnit::withTrashed()->find($product->business_unit_id) : null;
        if ($unit && ! $unit->allow_decimal && ! PosMath::isWholeNumber($quantityOrDelta)) {
            throw ValidationException::withMessages([
                'quantity' => ["Satuan \"{$unit->name}\" tidak mengizinkan jumlah desimal."],
            ]);
        }

        return DB::transaction(function () use (
            $business,
            $product,
            $variant,
            $reason,
            $quantityOrDelta,
            $actor,
            $order,
            $notes,
            $idempotencyGuard,
            $isTargetStock,
            $allowNegative
        ) {
            if ($idempotencyGuard !== null) {
                $existing = BusinessStockMovement::query()
                    ->where('idempotency_guard', $idempotencyGuard)
                    ->first();
                if ($existing) {
                    return $existing;
                }
            }

            $lockedProd = BusinessProduct::withTrashed()->whereKey($product->id)->lockForUpdate()->firstOrFail();
            $lockedVar = $variant
                ? BusinessProductVariant::withTrashed()->whereKey($variant->id)->lockForUpdate()->firstOrFail()
                : null;

            $currentThousandths = PosMath::toThousandths(
                $this->computeMovementStock($lockedProd->id, $lockedVar?->id)
            );

            $inputThousandths = PosMath::toThousandths($quantityOrDelta);
            $deltaThousandths = match ($reason) {
                'masuk', 'batal' => $inputThousandths,
                'jual' => -$inputThousandths,
                'penyesuaian' => $isTargetStock ? ($inputThousandths - $currentThousandths) : $inputThousandths,
            };

            if ($reason === 'masuk' && $deltaThousandths <= 0) {
                throw ValidationException::withMessages(['quantity' => ['Jumlah stok masuk harus lebih dari 0.']]);
            }
            if ($reason === 'penyesuaian' && $deltaThousandths === 0) {
                throw ValidationException::withMessages(['quantity_delta' => ['Selisih penyesuaian stok tidak boleh 0.']]);
            }

            $nextThousandths = $currentThousandths + $deltaThousandths;
            if (! $allowNegative && $nextThousandths < 0) {
                $itemLabel = $lockedVar ? "{$lockedProd->name} - {$lockedVar->name}" : $lockedProd->name;
                $avail = PosMath::fromThousandths($currentThousandths);
                throw ValidationException::withMessages([
                    'stock' => ["Stok \"{$itemLabel}\" tidak mencukupi (tersisa {$avail})."],
                ]);
            }

            $balanceAfter = PosMath::fromThousandths($nextThousandths);
            $deltaDecimal = PosMath::fromThousandths($deltaThousandths);

            $movement = BusinessStockMovement::query()->create([
                'business_id' => $business->id,
                'product_id' => $lockedProd->id,
                'variant_id' => $lockedVar?->id,
                'pos_order_id' => $order?->id,
                'user_id' => $actor?->id,
                'reason' => $reason,
                'quantity_delta' => $deltaDecimal,
                'balance_after' => $balanceAfter,
                'notes' => $notes,
                'idempotency_guard' => $idempotencyGuard,
            ]);

            if ($lockedVar) {
                $lockedVar->stock = $balanceAfter;
                $lockedVar->save();
            } else {
                $lockedProd->stock = $balanceAfter;
                $lockedProd->save();
            }

            return $movement;
        });
    }

    public function recordAuditLog(
        Business $biz,
        ?User $actor,
        string $action,
        string $entityType,
        ?int $entityId,
        string $summary,
        array $changes = [],
        bool $notifyOtherMembers = false
    ): ?BusinessAuditLog {
        $actorId = $actor?->id ?? $biz->user_id;
        if (! $actorId) {
            return null;
        }

        return BusinessAuditLog::query()->create([
            'business_id' => $biz->id,
            'user_id' => $actorId,
            'action' => $action,
            'entity_type' => $entityType,
            'entity_id' => $entityId,
            'summary' => $summary,
            'changes' => $changes,
        ]);
    }

    public function serializeAuditLog(BusinessAuditLog $log, ?Business $biz = null): array
    {
        $log->loadMissing('user');
        $famId = $biz ? $this->resolveBusinessFamilyId($biz) : ($log->business ? $this->resolveBusinessFamilyId($log->business) : null);
        $relationship = $famId
            ? FamilyMember::query()->where('family_id', $famId)->where('user_id', $log->user_id)->value('relationship')
            : null;

        return [
            'id' => $log->id,
            'business_id' => $log->business_id,
            'user_id' => $log->user_id,
            'actor_name' => $log->user?->name ?? 'Pengguna',
            'actor_relationship' => $relationship,
            'action' => $log->action,
            'entity_type' => $log->entity_type,
            'entity_id' => $log->entity_id,
            'summary' => $log->summary,
            'changes' => $log->changes ?? [],
            'created_at' => $log->created_at?->toIso8601String(),
        ];
    }

    public function serializeBusiness(Business $biz, int $month, int $year, ?User $viewer = null): array
    {
        $products = BusinessProduct::query()
            ->with('variants')
            ->where('business_id', $biz->id)
            ->where('is_active', true)
            ->get();

        $inventoryValue = 0;
        foreach ($products as $p) {
            if (! $p->track_stock || ($p->product_type ?: 'barang') === 'jasa') {
                continue;
            }
            $activeVariants = $p->variants->where('is_active', true);
            if ($activeVariants->isNotEmpty()) {
                foreach ($activeVariants as $v) {
                    $vStock = max(0.0, $this->computeMovementStock($p->id, $v->id));
                    $inventoryValue += PosMath::roundRupiah($vStock * (int) $v->cost_price);
                }
            } else {
                $pStock = max(0.0, $this->computeMovementStock($p->id, null));
                $inventoryValue += PosMath::roundRupiah($pStock * (int) $p->cost_price);
            }
        }

        $paidOrders = PosOrder::query()
            ->where('business_id', $biz->id)
            ->where('payment_status', 'paid')
            ->where(function ($q) use ($month, $year) {
                $q->where(function ($pq) use ($month, $year) {
                    $pq->whereNotNull('paid_at')
                        ->whereYear('paid_at', $year)
                        ->whereMonth('paid_at', $month);
                })->orWhere(function ($cq) use ($month, $year) {
                    $cq->whereNull('paid_at')
                        ->whereYear('created_at', $year)
                        ->whereMonth('created_at', $month);
                });
            })
            ->with('items')
            ->get();

        $monthlyRevenue = PosMath::roundRupiah($paidOrders->sum('total_amount'));
        $cogs = PosMath::roundRupiah($paidOrders->flatMap->items->sum('line_cost'));

        $monthlyExpense = PosMath::roundRupiah(
            BusinessLedgerEntry::query()
                ->where('business_id', $biz->id)
                ->where('type', 'expense')
                ->whereYear('entry_date', $year)
                ->whereMonth('entry_date', $month)
                ->sum('amount')
        );

        $pendingQrisCount = PosOrder::query()
            ->where('business_id', $biz->id)
            ->where('payment_method', 'qris')
            ->where('payment_status', 'pending')
            ->count();

        $outstandingLoanBalance = $this->computeOutstandingLoanBalance($biz);

        $categories = BusinessCategory::query()
            ->where('business_id', $biz->id)
            ->orderBy('name')
            ->get()
            ->map(fn (BusinessCategory $c) => $this->serializeCategory($c))
            ->values()
            ->all();

        $units = BusinessUnit::query()
            ->where('business_id', $biz->id)
            ->orderBy('name')
            ->get()
            ->map(fn (BusinessUnit $u) => $this->serializeUnit($u))
            ->values()
            ->all();

        return [
            'id' => $biz->id,
            'user_id' => $biz->user_id,
            'family_id' => $this->resolveBusinessFamilyId($biz),
            'owner_name' => $biz->user?->name ?? 'Pemilik',
            'can_edit' => $viewer ? $this->canEditBusiness($viewer, $biz) : true,
            'name' => $biz->name,
            'category' => $biz->category,
            'description' => $biz->description,
            'currency' => $biz->currency,
            'initial_capital' => (int) $biz->initial_capital,
            'cash_balance' => (int) $biz->cash_balance,
            'outstanding_loan_balance' => $outstandingLoanBalance,
            'qris_merchant_name' => $biz->qris_merchant_name,
            'qris_static_payload' => $biz->qris_static_payload,
            'qris_image_url' => $this->resolveQrisImageUrl($biz),
            'is_active' => (bool) $biz->is_active,
            'tax_enabled' => (bool) $biz->tax_enabled,
            'tax_rate' => round((float) $biz->tax_rate, 2),
            'tax_inclusive' => (bool) $biz->tax_inclusive,
            'active_cashier_device_id' => $biz->active_cashier_device_id,
            'active_cashier_device_name' => $biz->active_cashier_device_name,
            'active_cashier_activated_at' => $biz->active_cashier_activated_at?->toIso8601String(),
            'categories' => $categories,
            'units' => $units,
            'products_count' => $products->count(),
            'inventory_value' => $inventoryValue,
            'monthly_revenue' => $monthlyRevenue,
            'monthly_expense' => $monthlyExpense,
            'monthly_profit' => $monthlyRevenue - $cogs - $monthlyExpense,
            'pending_qris_count' => $pendingQrisCount,
            'sync_version' => (int) ($biz->sync_version ?? 0),
            'deleted_at' => $biz->deleted_at?->toIso8601String(),
            'created_at' => $biz->created_at?->toIso8601String(),
            'updated_at' => $biz->updated_at?->toIso8601String(),
        ];
    }

    public function computeOutstandingLoanBalance(Business $biz): int
    {
        $borrowed = PosMath::roundRupiah(
            BusinessLedgerEntry::query()
                ->where('business_id', $biz->id)
                ->where('type', 'owner_loan')
                ->sum('amount')
        );
        $repaid = PosMath::roundRupiah(
            BusinessLedgerEntry::query()
                ->where('business_id', $biz->id)
                ->where('type', 'loan_repayment')
                ->sum('amount')
        );

        return max(0, $borrowed - $repaid);
    }

    public function notifyBusinessDeleted(Business $biz, User $actor): void
    {
        // Hook preserved for optional audit/notification extensions.
    }

    public function serializeCategory(BusinessCategory $category): array
    {
        return [
            'id' => $category->id,
            'business_id' => $category->business_id,
            'name' => $category->name,
            'sync_version' => (int) ($category->sync_version ?? 0),
            'deleted_at' => $category->deleted_at?->toIso8601String(),
            'created_at' => $category->created_at?->toIso8601String(),
            'updated_at' => $category->updated_at?->toIso8601String(),
        ];
    }

    public function serializeUnit(BusinessUnit $unit): array
    {
        return [
            'id' => $unit->id,
            'business_id' => $unit->business_id,
            'name' => $unit->name,
            'allow_decimal' => (bool) $unit->allow_decimal,
            'sync_version' => (int) ($unit->sync_version ?? 0),
            'deleted_at' => $unit->deleted_at?->toIso8601String(),
            'created_at' => $unit->created_at?->toIso8601String(),
            'updated_at' => $unit->updated_at?->toIso8601String(),
        ];
    }

    public function serializeVariant(BusinessProductVariant $variant): array
    {
        $stock = $this->computeMovementStock($variant->product_id, $variant->id);

        return [
            'id' => $variant->id,
            'business_id' => $variant->business_id,
            'product_id' => $variant->product_id,
            'name' => $variant->name,
            'sku' => $variant->sku,
            'barcode' => $variant->barcode,
            'selling_price' => (int) $variant->selling_price,
            'cost_price' => (int) $variant->cost_price,
            'stock' => $stock,
            'low_stock_threshold' => round((float) $variant->low_stock_threshold, 3),
            'is_active' => (bool) $variant->is_active,
            'sync_version' => (int) ($variant->sync_version ?? 0),
            'deleted_at' => $variant->deleted_at?->toIso8601String(),
            'created_at' => $variant->created_at?->toIso8601String(),
            'updated_at' => $variant->updated_at?->toIso8601String(),
        ];
    }

    public function serializeProduct(BusinessProduct $product): array
    {
        $product->loadMissing(['businessCategory', 'businessUnit', 'variants']);
        $stock = ($product->product_type ?: 'barang') === 'jasa' || ! $product->track_stock
            ? 0.0
            : $this->computeMovementStock($product->id, null);

        return [
            'id' => $product->id,
            'business_id' => $product->business_id,
            'user_id' => $product->user_id,
            'product_type' => $product->product_type ?: 'barang',
            'sku' => $product->sku,
            'barcode' => $product->barcode,
            'name' => $product->name,
            'category' => $product->businessCategory?->name ?? $product->category,
            'business_category_id' => $product->business_category_id,
            'business_unit_id' => $product->business_unit_id,
            'unit_name' => $product->businessUnit?->name,
            'unit_allow_decimal' => $product->businessUnit ? (bool) $product->businessUnit->allow_decimal : true,
            'selling_price' => (int) $product->selling_price,
            'cost_price' => (int) $product->cost_price,
            'stock' => $stock,
            'low_stock_threshold' => round((float) $product->low_stock_threshold, 3),
            'track_stock' => (bool) $product->track_stock,
            'image_url' => $this->resolveProductImageUrl($product),
            'is_active' => (bool) $product->is_active,
            'variants' => $product->variants->map(fn (BusinessProductVariant $v) => $this->serializeVariant($v))->values()->all(),
            'sync_version' => (int) ($product->sync_version ?? 0),
            'deleted_at' => $product->deleted_at?->toIso8601String(),
            'created_at' => $product->created_at?->toIso8601String(),
            'updated_at' => $product->updated_at?->toIso8601String(),
        ];
    }

    public function serializeStockMovement(BusinessStockMovement $movement): array
    {
        $movement->loadMissing(['product', 'variant', 'user', 'order']);

        return [
            'id' => $movement->id,
            'business_id' => $movement->business_id,
            'product_id' => $movement->product_id,
            'product_name' => $movement->product?->name,
            'variant_id' => $movement->variant_id,
            'variant_name' => $movement->variant?->name,
            'pos_order_id' => $movement->pos_order_id,
            'order_code' => $movement->order?->order_code,
            'user_id' => $movement->user_id,
            'actor_name' => $movement->user?->name ?? 'Sistem',
            'reason' => $movement->reason,
            'quantity_delta' => round((float) $movement->quantity_delta, 3),
            'balance_after' => round((float) $movement->balance_after, 3),
            'notes' => $movement->notes,
            'created_at' => $movement->created_at?->toIso8601String(),
        ];
    }

    public function serializeOrder(PosOrder $order): array
    {
        $order->loadMissing(['business', 'user', 'items']);

        return [
            'id' => $order->id,
            'order_code' => $order->order_code,
            'business_id' => $order->business_id,
            'business_name' => $order->business?->name,
            'user_id' => $order->user_id,
            'cashier_name' => $order->user?->name ?? 'Kasir',
            'customer_name' => $order->customer_name,
            'payment_method' => $order->payment_method,
            'payment_status' => $order->payment_status,
            'subtotal' => (int) $order->subtotal,
            'discount_amount' => (int) $order->discount_amount,
            'tax_enabled' => (bool) $order->tax_enabled,
            'tax_rate' => round((float) $order->tax_rate, 2),
            'tax_inclusive' => (bool) $order->tax_inclusive,
            'tax_amount' => (int) $order->tax_amount,
            'total_amount' => (int) $order->total_amount,
            'paid_amount' => (int) $order->paid_amount,
            'change_amount' => (int) $order->change_amount,
            'qris_reference' => $order->qris_reference,
            'qris_payload' => $order->qris_payload,
            'qris_image_url' => $order->business ? $this->resolveQrisImageUrl($order->business) : null,
            'qris_merchant_name' => $order->business?->qris_merchant_name ?: $order->business?->name,
            'qris_expires_at' => $order->qris_expires_at?->toIso8601String(),
            'paid_at' => $order->paid_at?->toIso8601String(),
            'confirmed_by' => $order->confirmed_by,
            'cancelled_at' => $order->cancelled_at?->toIso8601String(),
            'cancelled_by' => $order->cancelled_by,
            'cancel_reason' => $order->cancel_reason,
            'client_uuid' => $order->client_uuid,
            'device_id' => $order->device_id,
            'sold_at' => $order->sold_at?->toIso8601String(),
            'is_offline_sync' => (bool) $order->is_offline_sync,
            'needs_review' => (bool) $order->needs_review,
            'review_status' => $order->review_status ?: 'none',
            'review_reasons' => $order->review_reasons ?? [],
            'reviewed_at' => $order->reviewed_at?->toIso8601String(),
            'reviewed_by' => $order->reviewed_by,
            'review_note' => $order->review_note,
            'client_subtotal' => $order->client_subtotal !== null ? (int) $order->client_subtotal : null,
            'client_tax_amount' => $order->client_tax_amount !== null ? (int) $order->client_tax_amount : null,
            'client_total_amount' => $order->client_total_amount !== null ? (int) $order->client_total_amount : null,
            'notes' => $order->notes,
            'items' => $order->items->map(fn (PosOrderItem $item) => [
                'id' => $item->id,
                'pos_order_id' => $item->pos_order_id,
                'product_id' => $item->product_id,
                'variant_id' => $item->variant_id,
                'product_name' => $item->product_name,
                'variant_name' => $item->variant_name,
                'unit_price' => (int) $item->unit_price,
                'selling_price' => (int) $item->unit_price,
                'cost_price' => (int) $item->cost_price,
                'quantity' => round((float) $item->quantity, 3),
                'line_total' => (int) $item->line_total,
                'line_cost' => (int) $item->line_cost,
            ])->values()->all(),
            'created_at' => $order->created_at?->toIso8601String(),
            'updated_at' => $order->updated_at?->toIso8601String(),
        ];
    }

    public function serializeLedgerEntry(BusinessLedgerEntry $entry): array
    {
        $entry->loadMissing(['user', 'targetAccount']);

        return [
            'id' => $entry->id,
            'business_id' => $entry->business_id,
            'user_id' => $entry->user_id,
            'actor_name' => $entry->user?->name ?? 'Pengguna',
            'type' => $entry->type,
            'amount' => (int) $entry->amount,
            'entry_date' => $entry->entry_date?->format('Y-m-d'),
            'category' => $entry->category,
            'notes' => $entry->notes,
            'pos_order_id' => $entry->pos_order_id,
            'target_account_id' => $entry->target_account_id,
            'target_account_name' => $entry->targetAccount?->name,
            'linked_transaction_id' => $entry->linked_transaction_id,
            'created_at' => $entry->created_at?->toIso8601String(),
        ];
    }

    public function getOverviewForUser(User $user, int $month, int $year): array
    {
        $businesses = $this->accessibleBusinessesQuery($user)
            ->with('user')
            ->where('is_active', true)
            ->get();

        $totalCash = 0;
        $totalInventory = 0;
        $monthlyRevenue = 0;
        $monthlyProfit = 0;
        $pendingQris = 0;

        foreach ($businesses as $biz) {
            $summary = $this->serializeBusiness($biz, $month, $year, $user);
            $totalCash += $summary['cash_balance'];
            $totalInventory += $summary['inventory_value'];
            $monthlyRevenue += $summary['monthly_revenue'];
            $monthlyProfit += $summary['monthly_profit'];
            $pendingQris += $summary['pending_qris_count'];
        }

        return [
            'count' => $businesses->count(),
            'total_cash_balance' => $totalCash,
            'total_inventory_value' => $totalInventory,
            'monthly_revenue' => $monthlyRevenue,
            'monthly_profit' => $monthlyProfit,
            'pending_qris_count' => $pendingQris,
        ];
    }

    public function createBusiness(User $user, array $data): Business
    {
        $familyMembership = FamilyMember::query()->where('user_id', $user->id)->first();
        if ($familyMembership && $familyMembership->role === 'viewer') {
            throw new AccessDeniedHttpException('Role Viewer tidak diizinkan membuat unit usaha baru.');
        }

        return DB::transaction(function () use ($user, $data, $familyMembership) {
            if (! empty($data['source_account_id'])) {
                if ($user->currentAccessToken() !== null && ! $user->tokenCan('finance')) {
                    throw new AccessDeniedHttpException('Token kasir POS tidak diizinkan mengakses rekening keuangan pribadi atau keluarga.');
                }
                $sourceAccount = Account::query()->find((int) $data['source_account_id']);
                if (! $sourceAccount || ! $this->policy->useAccount($user, $sourceAccount)) {
                    throw new AccessDeniedHttpException('Anda tidak memiliki izin menggunakan rekening sumber ini.');
                }
            }

            $initialCapital = max(0, PosMath::roundRupiah($data['initial_capital'] ?? 0));
            $today = now()->format('Y-m-d');
            $linkedTxId = null;

            if ($initialCapital > 0 && ! empty($data['source_account_id'])) {
                $catId = Category::query()->where('type', 'expense')->where('name', 'Lainnya')->value('id')
                    ?? Category::query()->where('type', 'expense')->value('id');

                $txRes = $this->transactions->create($user, [
                    'type' => 'expense',
                    'category_id' => $catId,
                    'account_id' => (int) $data['source_account_id'],
                    'amount' => $initialCapital,
                    'transaction_date' => $today,
                    'notes' => 'Modal awal usaha: '.$data['name'],
                    'is_asset_allocation' => true,
                ]);
                $linkedTxId = $txRes['transaction']->id;
            }

            $taxEnabled = (bool) ($data['tax_enabled'] ?? false);
            $taxRate = isset($data['tax_rate'])
                ? PosMath::parseDecimal($data['tax_rate'], 'tax_rate', 2, false, 100.0)
                : 0.0;
            $taxInclusive = (bool) ($data['tax_inclusive'] ?? false);

            $biz = Business::query()->create([
                'user_id' => $user->id,
                'family_id' => $familyMembership?->family_id,
                'name' => trim($data['name']),
                'category' => trim((string) ($data['category'] ?? 'Umum')) ?: 'Umum',
                'description' => isset($data['description']) ? (trim((string) $data['description']) ?: null) : null,
                'currency' => 'IDR',
                'initial_capital' => $initialCapital,
                'cash_balance' => $initialCapital,
                'qris_merchant_name' => trim((string) ($data['qris_merchant_name'] ?? '')) ?: strtoupper(substr(trim($data['name']), 0, 25)),
                'qris_static_payload' => isset($data['qris_static_payload']) ? (trim((string) $data['qris_static_payload']) ?: null) : null,
                'is_active' => true,
                'tax_enabled' => $taxEnabled,
                'tax_rate' => $taxRate,
                'tax_inclusive' => $taxInclusive,
            ]);

            if ($initialCapital > 0) {
                BusinessLedgerEntry::query()->create([
                    'business_id' => $biz->id,
                    'user_id' => $user->id,
                    'type' => 'capital_in',
                    'amount' => $initialCapital,
                    'entry_date' => $today,
                    'category' => 'Modal Awal',
                    'notes' => 'Modal awal '.$biz->name,
                    'target_account_id' => $data['source_account_id'] ?? null,
                    'linked_transaction_id' => $linkedTxId,
                ]);
            }

            $changes = [
                ['field' => 'name', 'label' => 'Nama Usaha', 'from' => null, 'to' => $biz->name],
                ['field' => 'category', 'label' => 'Kategori', 'from' => null, 'to' => $biz->category],
            ];
            if ($initialCapital > 0) {
                $changes[] = ['field' => 'initial_capital', 'label' => 'Modal Awal', 'from' => null, 'to' => $this->formatIDRPlain($initialCapital)];
            }

            $this->recordAuditLog(
                $biz,
                $user,
                'business_created',
                'business',
                $biz->id,
                "Membuat unit usaha baru \"{$biz->name}\"".($initialCapital > 0 ? " dengan modal awal {$this->formatIDRPlain($initialCapital)}" : ''),
                $changes
            );

            return $biz->load('user');
        });
    }

    public function createOrder(User $user, Business $business, array $data): array
    {
        if (! $this->canEditBusiness($user, $business)) {
            throw new AccessDeniedHttpException('Anda tidak memiliki izin untuk membuat transaksi POS pada usaha ini.');
        }

        $idemKey = ! empty($data['idempotency_key']) ? trim((string) $data['idempotency_key']) : null;
        if ($idemKey) {
            $existing = PosOrder::query()
                ->where('business_id', $business->id)
                ->where('idempotency_key', $idemKey)
                ->first();
            if ($existing) {
                return ['order' => $existing->load(['business', 'user', 'items']), 'deduplicated' => true];
            }
        }

        return DB::transaction(function () use ($user, $business, $data, $idemKey) {
            $lockedBiz = Business::query()->whereKey($business->id)->lockForUpdate()->firstOrFail();

            $lines = [];
            $calcItems = [];
            foreach ($data['items'] as $idx => $row) {
                $qty = PosMath::parseDecimal($row['quantity'] ?? null, "items.{$idx}.quantity", 3, false);
                if ($qty <= 0.0) {
                    throw ValidationException::withMessages([
                        "items.{$idx}.quantity" => ['Jumlah item harus lebih dari 0.'],
                    ]);
                }

                $product = BusinessProduct::query()
                    ->where('id', (int) $row['product_id'])
                    ->lockForUpdate()
                    ->first();

                if ($product && (int) $product->business_id !== (int) $lockedBiz->id) {
                    throw new AccessDeniedHttpException('Produk tidak dimiliki oleh usaha ini.');
                }

                if (! $product || ! $product->is_active) {
                    throw ValidationException::withMessages(['items' => ['Salah satu produk tidak ditemukan atau nonaktif.']]);
                }

                $unit = $product->business_unit_id ? BusinessUnit::query()->find($product->business_unit_id) : null;
                if ($unit && ! $unit->allow_decimal && ! PosMath::isWholeNumber($qty)) {
                    throw ValidationException::withMessages([
                        "items.{$idx}.quantity" => ["Satuan \"{$unit->name}\" untuk \"{$product->name}\" tidak mengizinkan jumlah desimal."],
                    ]);
                }

                $variant = null;
                if (! empty($row['variant_id'])) {
                    $variant = BusinessProductVariant::query()
                        ->where('id', (int) $row['variant_id'])
                        ->lockForUpdate()
                        ->first();

                    if (! $variant || (int) $variant->business_id !== (int) $lockedBiz->id || (int) $variant->product_id !== (int) $product->id) {
                        throw new AccessDeniedHttpException('Varian tidak dimiliki oleh produk atau usaha ini.');
                    }
                    if (! $variant->is_active) {
                        throw ValidationException::withMessages(['items' => ["Varian \"{$variant->name}\" sedang nonaktif."]]);
                    }
                }

                $isTracked = ($product->product_type ?: 'barang') !== 'jasa' && (bool) $product->track_stock;
                if ($isTracked) {
                    $availableStock = $this->computeMovementStock($product->id, $variant?->id);
                    if (PosMath::toThousandths($availableStock) < PosMath::toThousandths($qty)) {
                        $itemLabel = $variant ? "{$product->name} - {$variant->name}" : $product->name;
                        throw ValidationException::withMessages([
                            'items' => ["Stok \"{$itemLabel}\" tidak mencukupi (tersisa {$availableStock})."],
                        ]);
                    }
                }

                $unitPrice = PosMath::roundRupiah($variant ? $variant->selling_price : $product->selling_price);
                $costPrice = PosMath::roundRupiah($variant ? $variant->cost_price : $product->cost_price);
                $lineTotal = PosMath::roundRupiah($unitPrice * $qty);
                $lineCost = PosMath::roundRupiah($costPrice * $qty);

                $lines[] = [
                    'product' => $product,
                    'variant' => $variant,
                    'quantity' => $qty,
                    'unit_price' => $unitPrice,
                    'cost_price' => $costPrice,
                    'line_total' => $lineTotal,
                    'line_cost' => $lineCost,
                ];
                $calcItems[] = [
                    'selling_price' => $unitPrice,
                    'cost_price' => $costPrice,
                    'quantity' => $qty,
                ];
            }

            // Server strictly uses business tax settings — ignores any client-supplied tax_percent.
            $discountRaw = PosMath::roundRupiah($data['discount_amount'] ?? 0);
            $totals = PosMath::calculateOrderTotals(
                $calcItems,
                $discountRaw,
                (bool) $lockedBiz->tax_enabled,
                (float) $lockedBiz->tax_rate,
                (bool) $lockedBiz->tax_inclusive
            );

            $subtotal = $totals['subtotal'];
            $discount = $totals['discount_amount'];
            $taxAmount = $totals['tax_amount'];
            $totalAmount = $totals['total_amount'];

            if ($totalAmount <= 0) {
                throw ValidationException::withMessages(['items' => ['Total tagihan harus lebih besar dari Rp0.']]);
            }

            $method = $data['payment_method'];
            $isQris = $method === 'qris';
            $paidAmount = $totalAmount;
            $changeAmount = 0;

            if ($method === 'cash') {
                $tendered = isset($data['paid_amount']) ? PosMath::roundRupiah($data['paid_amount']) : $totalAmount;
                if ($tendered < $totalAmount) {
                    throw ValidationException::withMessages(['paid_amount' => ['Uang tunai yang diterima kurang dari total tagihan.']]);
                }
                $paidAmount = $tendered;
                $changeAmount = $paidAmount - $totalAmount;
            } elseif ($isQris) {
                $paidAmount = 0;
            }

            $nextSeq = (PosOrder::query()->max('id') ?? 0) + 1;
            $orderCode = sprintf('POS-%s-%03d', now()->format('Ym'), $nextSeq);
            $qrisRef = $isQris ? "QRIS-{$orderCode}" : null;
            $qrisPayload = $isQris
                ? $this->qris->buildDynamicQrisPayload(
                    $lockedBiz->qris_static_payload,
                    $lockedBiz->qris_merchant_name ?: $lockedBiz->name,
                    $totalAmount,
                    $qrisRef
                )
                : null;

            $order = PosOrder::query()->create([
                'order_code' => $orderCode,
                'business_id' => $lockedBiz->id,
                'user_id' => $user->id,
                'customer_name' => trim((string) ($data['customer_name'] ?? '')) ?: 'Pelanggan Umum',
                'payment_method' => $method,
                'payment_status' => $isQris ? 'pending' : 'paid',
                'subtotal' => $subtotal,
                'discount_amount' => $discount,
                'tax_enabled' => $totals['tax_enabled'],
                'tax_rate' => $totals['tax_rate'],
                'tax_inclusive' => $totals['tax_inclusive'],
                'tax_amount' => $taxAmount,
                'total_amount' => $totalAmount,
                'paid_amount' => $paidAmount,
                'change_amount' => $changeAmount,
                'qris_reference' => $qrisRef,
                'qris_payload' => $qrisPayload,
                'qris_expires_at' => $isQris ? now()->addMinutes(15) : null,
                'paid_at' => $isQris ? null : now(),
                'confirmed_by' => $isQris ? null : 'Kasir POS',
                'notes' => isset($data['notes']) ? (trim((string) $data['notes']) ?: null) : null,
                'idempotency_key' => $idemKey,
            ]);

            foreach ($lines as $line) {
                $snapName = $line['variant']
                    ? "{$line['product']->name} - {$line['variant']->name}"
                    : $line['product']->name;

                PosOrderItem::query()->create([
                    'pos_order_id' => $order->id,
                    'product_id' => $line['product']->id,
                    'variant_id' => $line['variant']?->id,
                    'product_name' => $snapName,
                    'variant_name' => $line['variant']?->name,
                    'unit_price' => $line['unit_price'],
                    'cost_price' => $line['cost_price'],
                    'quantity' => $line['quantity'],
                    'line_total' => $line['line_total'],
                    'line_cost' => $line['line_cost'],
                ]);
            }

            if (! $isQris) {
                $this->settlePaidOrder($lockedBiz, $order, 'Kasir POS', $user);
            }

            $methodLabel = match ($method) {
                'qris' => 'QRIS',
                'transfer' => 'Transfer',
                default => 'Tunai',
            };
            $itemsPreview = collect($lines)->map(fn ($l) => "{$l['quantity']}x ".($l['variant'] ? "{$l['product']->name} - {$l['variant']->name}" : $l['product']->name))->implode(', ');
            $this->recordAuditLog(
                $lockedBiz,
                $user,
                $isQris ? 'pos_order_created' : 'pos_order_paid',
                'order',
                $order->id,
                $isQris
                    ? "Membuat tagihan QRIS {$order->order_code} sebesar {$this->formatIDRPlain($totalAmount)} ({$itemsPreview})"
                    : "Menyelesaikan transaksi {$order->order_code} ({$methodLabel}) sebesar {$this->formatIDRPlain($totalAmount)}",
                [
                    ['field' => 'order_code', 'label' => 'Kode Order', 'from' => null, 'to' => $order->order_code],
                    ['field' => 'total_amount', 'label' => 'Total Tagihan', 'from' => null, 'to' => $this->formatIDRPlain($totalAmount)],
                    ['field' => 'payment_method', 'label' => 'Metode', 'from' => null, 'to' => $methodLabel],
                ]
            );

            return ['order' => $order->fresh(['business', 'user', 'items']), 'deduplicated' => false];
        });
    }

    public function confirmPayment(PosOrder $order, string $confirmedBy = 'Konfirmasi Kasir QRIS', ?User $actor = null): array
    {
        return DB::transaction(function () use ($order, $confirmedBy, $actor) {
            $lockedOrder = PosOrder::query()->whereKey($order->id)->with('items')->lockForUpdate()->firstOrFail();
            if ($lockedOrder->payment_status === 'paid') {
                return ['order' => $lockedOrder->load(['business', 'user', 'items']), 'already_paid' => true];
            }
            if (in_array($lockedOrder->payment_status, ['cancelled', 'expired'], true)) {
                throw ValidationException::withMessages(['order' => ['Order ini sudah dibatalkan atau kedaluwarsa.']]);
            }

            $lockedBiz = Business::query()->whereKey($lockedOrder->business_id)->lockForUpdate()->firstOrFail();

            foreach ($lockedOrder->items as $item) {
                if (! $item->product_id) {
                    continue;
                }
                $product = BusinessProduct::query()->whereKey($item->product_id)->lockForUpdate()->first();
                if (! $product || ($product->product_type ?: 'barang') === 'jasa' || ! $product->track_stock) {
                    continue;
                }
                $available = $this->computeMovementStock($product->id, $item->variant_id);
                if (PosMath::toThousandths($available) < PosMath::toThousandths((float) $item->quantity)) {
                    throw ValidationException::withMessages([
                        'stock' => ["Stok \"{$item->product_name}\" tidak mencukupi (tersisa {$available})."],
                    ]);
                }
            }

            $this->settlePaidOrder($lockedBiz, $lockedOrder, $confirmedBy, $actor);

            $this->recordAuditLog(
                $lockedBiz,
                $actor,
                'pos_order_paid',
                'order',
                $lockedOrder->id,
                "Mengonfirmasi pembayaran QRIS {$lockedOrder->order_code} sebesar {$this->formatIDRPlain($lockedOrder->total_amount)} ({$confirmedBy})",
                [
                    ['field' => 'payment_status', 'label' => 'Status Bayar', 'from' => 'Menunggu QRIS', 'to' => 'Lunas'],
                    ['field' => 'total_amount', 'label' => 'Nominal', 'from' => null, 'to' => $this->formatIDRPlain($lockedOrder->total_amount)],
                ]
            );

            return ['order' => $lockedOrder->fresh(['business', 'user', 'items']), 'already_paid' => false];
        });
    }

    public function cancelOrder(Business $business, PosOrder $order, User $actor, ?string $reason): array
    {
        if (! $this->canEditBusiness($actor, $business)) {
            throw new AccessDeniedHttpException('Anda tidak memiliki izin untuk membatalkan order usaha ini.');
        }

        return DB::transaction(function () use ($business, $order, $actor, $reason) {
            $lockedOrder = PosOrder::query()->whereKey($order->id)->with('items')->lockForUpdate()->firstOrFail();

            if ((int) $lockedOrder->business_id !== (int) $business->id) {
                throw new AccessDeniedHttpException('Order POS tidak dimiliki oleh usaha ini.');
            }

            // Idempotent guard: already cancelled orders never restore stock or reverse cash again.
            if ($lockedOrder->payment_status === 'cancelled') {
                return [
                    'order' => $lockedOrder->load(['business', 'user', 'items']),
                    'already_cancelled' => true,
                ];
            }

            $cleanReason = trim((string) $reason);
            if (mb_strlen($cleanReason) < 3) {
                throw ValidationException::withMessages([
                    'reason' => ['Alasan pembatalan wajib diisi (minimal 3 karakter).'],
                ]);
            }

            $lockedBiz = Business::withTrashed()->whereKey($business->id)->lockForUpdate()->firstOrFail();
            $prevStatus = $lockedOrder->payment_status;

            if ($prevStatus === 'paid') {
                foreach ($lockedOrder->items as $item) {
                    if (! $item->product_id) {
                        continue;
                    }
                    $product = BusinessProduct::withTrashed()->whereKey($item->product_id)->lockForUpdate()->first();
                    if (! $product || ($product->product_type ?: 'barang') === 'jasa' || ! $product->track_stock) {
                        continue;
                    }

                    $variant = $item->variant_id
                        ? BusinessProductVariant::withTrashed()->whereKey($item->variant_id)->lockForUpdate()->first()
                        : null;

                    $this->recordStockMovement(
                        $lockedBiz,
                        $product,
                        $variant,
                        'batal',
                        (float) $item->quantity,
                        $actor,
                        $lockedOrder,
                        "Pembatalan {$lockedOrder->order_code}: {$cleanReason}",
                        "cancel-order:{$lockedOrder->id}:item:{$item->id}",
                        false,
                        true,
                    );
                }

                $alreadyReversedCash = BusinessLedgerEntry::query()
                    ->where('business_id', $lockedBiz->id)
                    ->where('pos_order_id', $lockedOrder->id)
                    ->where('type', 'sale_reversal')
                    ->exists();

                if (! $alreadyReversedCash) {
                    $refundAmount = (int) $lockedOrder->total_amount;
                    $lockedBiz->cash_balance = (int) $lockedBiz->cash_balance - $refundAmount;
                    $lockedBiz->save();

                    BusinessLedgerEntry::query()->create([
                        'business_id' => $lockedBiz->id,
                        'user_id' => $actor->id,
                        'type' => 'sale_reversal',
                        'amount' => $refundAmount,
                        'entry_date' => now()->toDateString(),
                        'category' => 'Pembatalan Penjualan POS',
                        'notes' => "Pembatalan {$lockedOrder->order_code}: {$cleanReason}",
                        'pos_order_id' => $lockedOrder->id,
                    ]);
                }
            }

            $lockedOrder->payment_status = 'cancelled';
            $lockedOrder->cancelled_at = now();
            $lockedOrder->cancelled_by = $actor->id;
            $lockedOrder->cancel_reason = $cleanReason;
            if ($lockedOrder->needs_review) {
                $lockedOrder->review_status = 'cancelled';
                $lockedOrder->reviewed_at = now();
                $lockedOrder->reviewed_by = $actor->id;
                $lockedOrder->review_note = $cleanReason;
            }
            $lockedOrder->save();

            $this->recordAuditLog(
                $lockedBiz,
                $actor,
                'pos_order_cancelled',
                'order',
                $lockedOrder->id,
                "Membatalkan order POS {$lockedOrder->order_code} senilai {$this->formatIDRPlain($lockedOrder->total_amount)} (Alasan: {$cleanReason})",
                [
                    ['field' => 'payment_status', 'label' => 'Status Order', 'from' => $prevStatus, 'to' => 'Dibatalkan'],
                    ['field' => 'cancel_reason', 'label' => 'Alasan Pembatalan', 'from' => null, 'to' => $cleanReason],
                ]
            );

            return [
                'order' => $lockedOrder->fresh(['business', 'user', 'items']),
                'already_cancelled' => false,
            ];
        });
    }

    public function syncChanges(User $user, int $afterVersion, int $perPage = 100, ?int $businessId = null): array
    {
        if ($businessId !== null) {
            $biz = Business::withTrashed()->find($businessId);
            if (! $biz || ! $this->canViewBusiness($user, $biz)) {
                throw new AccessDeniedHttpException('Anda tidak memiliki akses ke usaha ini.');
            }
            $accessibleIds = [$biz->id];
        } else {
            $accessibleIds = $this->accessibleBusinessesQuery($user)
                ->withTrashed()
                ->get()
                ->filter(fn (Business $b) => $this->canViewBusiness($user, $b))
                ->pluck('id')
                ->all();
        }

        if (empty($accessibleIds)) {
            return [
                'cursor' => (string) $afterVersion,
                'next_cursor' => (string) $afterVersion,
                'has_more' => false,
                'per_page' => $perPage,
                'server_time' => now()->toIso8601String(),
                'businesses' => [],
                'categories' => [],
                'units' => [],
                'products' => [],
                'variants' => [],
                'stock_balances' => [],
            ];
        }

        $fetchLimit = $perPage + 1;
        $events = [];

        $bizRows = Business::withTrashed()
            ->with('user')
            ->whereIn('id', $accessibleIds)
            ->where('sync_version', '>', $afterVersion)
            ->orderBy('sync_version')
            ->limit($fetchLimit)
            ->get();
        foreach ($bizRows as $row) {
            $events[] = ['version' => (int) $row->sync_version, 'kind' => 'business', 'model' => $row];
        }

        $catRows = BusinessCategory::withTrashed()
            ->whereIn('business_id', $accessibleIds)
            ->where('sync_version', '>', $afterVersion)
            ->orderBy('sync_version')
            ->limit($fetchLimit)
            ->get();
        foreach ($catRows as $row) {
            $events[] = ['version' => (int) $row->sync_version, 'kind' => 'category', 'model' => $row];
        }

        $unitRows = BusinessUnit::withTrashed()
            ->whereIn('business_id', $accessibleIds)
            ->where('sync_version', '>', $afterVersion)
            ->orderBy('sync_version')
            ->limit($fetchLimit)
            ->get();
        foreach ($unitRows as $row) {
            $events[] = ['version' => (int) $row->sync_version, 'kind' => 'unit', 'model' => $row];
        }

        $prodRows = BusinessProduct::withTrashed()
            ->with([
                'businessCategory' => fn ($q) => $q->withTrashed(),
                'businessUnit' => fn ($q) => $q->withTrashed(),
                'variants' => fn ($q) => $q->withTrashed(),
            ])
            ->whereIn('business_id', $accessibleIds)
            ->where('sync_version', '>', $afterVersion)
            ->orderBy('sync_version')
            ->limit($fetchLimit)
            ->get();
        foreach ($prodRows as $row) {
            $events[] = ['version' => (int) $row->sync_version, 'kind' => 'product', 'model' => $row];
        }

        $varRows = BusinessProductVariant::withTrashed()
            ->whereIn('business_id', $accessibleIds)
            ->where('sync_version', '>', $afterVersion)
            ->orderBy('sync_version')
            ->limit($fetchLimit)
            ->get();
        foreach ($varRows as $row) {
            $events[] = ['version' => (int) $row->sync_version, 'kind' => 'variant', 'model' => $row];
        }

        usort($events, fn (array $a, array $b) => $a['version'] <=> $b['version']);

        $hasMore = count($events) > $perPage;
        $pageEvents = array_slice($events, 0, $perPage);
        $nextCursor = empty($pageEvents)
            ? (string) $afterVersion
            : (string) $pageEvents[count($pageEvents) - 1]['version'];

        $businesses = [];
        $categories = [];
        $units = [];
        $products = [];
        $variants = [];
        $stockBalances = [];

        $month = (int) now()->month;
        $year = (int) now()->year;

        foreach ($pageEvents as $ev) {
            $model = $ev['model'];
            switch ($ev['kind']) {
                case 'business':
                    /** @var Business $model */
                    $businesses[] = $this->serializeBusiness($model, $month, $year, $user);
                    break;
                case 'category':
                    /** @var BusinessCategory $model */
                    $categories[] = $this->serializeCategory($model);
                    break;
                case 'unit':
                    /** @var BusinessUnit $model */
                    $units[] = $this->serializeUnit($model);
                    break;
                case 'product':
                    /** @var BusinessProduct $model */
                    $serialized = $this->serializeProduct($model);
                    $products[] = $serialized;
                    $stockBalances[] = [
                        'business_id' => $model->business_id,
                        'product_id' => $model->id,
                        'variant_id' => null,
                        'product_type' => $serialized['product_type'],
                        'track_stock' => $serialized['track_stock'],
                        'stock' => $serialized['stock'],
                        'sync_version' => $serialized['sync_version'],
                        'deleted_at' => $serialized['deleted_at'],
                        'updated_at' => $serialized['updated_at'],
                    ];
                    break;
                case 'variant':
                    /** @var BusinessProductVariant $model */
                    $serializedVar = $this->serializeVariant($model);
                    $variants[] = $serializedVar;
                    $stockBalances[] = [
                        'business_id' => $model->business_id,
                        'product_id' => $model->product_id,
                        'variant_id' => $model->id,
                        'product_type' => 'barang',
                        'track_stock' => true,
                        'stock' => $serializedVar['stock'],
                        'sync_version' => $serializedVar['sync_version'],
                        'deleted_at' => $serializedVar['deleted_at'],
                        'updated_at' => $serializedVar['updated_at'],
                    ];
                    break;
            }
        }

        return [
            'cursor' => (string) $afterVersion,
            'next_cursor' => $nextCursor,
            'has_more' => $hasMore,
            'per_page' => $perPage,
            'server_time' => now()->toIso8601String(),
            'businesses' => $businesses,
            'categories' => $categories,
            'units' => $units,
            'products' => $products,
            'variants' => $variants,
            'stock_balances' => $stockBalances,
        ];
    }

    public function serializeCashierDevice(BusinessCashierDevice $device): array
    {
        $device->loadMissing('user');

        return [
            'id' => $device->id,
            'business_id' => $device->business_id,
            'user_id' => $device->user_id,
            'user_name' => $device->user?->name,
            'device_id' => $device->device_id,
            'device_name' => $device->device_name,
            'is_active' => (bool) $device->is_active,
            'activated_at' => $device->activated_at?->toIso8601String(),
            'last_seen_at' => $device->last_seen_at?->toIso8601String(),
            'taken_over_at' => $device->taken_over_at?->toIso8601String(),
            'taken_over_by_device_id' => $device->taken_over_by_device_id,
        ];
    }

    public function getActiveCashierDevice(Business $business): ?array
    {
        $active = BusinessCashierDevice::query()
            ->where('business_id', $business->id)
            ->where('is_active', true)
            ->orderByDesc('id')
            ->first();

        return $active ? $this->serializeCashierDevice($active) : null;
    }

    public function activateCashierDevice(
        Business $business,
        User $actor,
        string $deviceId,
        ?string $deviceName = null,
        bool $forceTakeover = false,
    ): array {
        if (! $this->canViewBusiness($actor, $business) || ! $this->canEditBusiness($actor, $business)) {
            throw new AccessDeniedHttpException('Anda tidak memiliki izin mengelola perangkat kasir usaha ini.');
        }

        $cleanDeviceId = trim($deviceId);
        if ($cleanDeviceId === '') {
            throw ValidationException::withMessages(['device_id' => ['ID perangkat kasir wajib diisi.']]);
        }
        $cleanDeviceName = trim((string) ($deviceName ?? '')) ?: $cleanDeviceId;

        return DB::transaction(function () use ($business, $actor, $cleanDeviceId, $cleanDeviceName, $forceTakeover) {
            $lockedBiz = Business::query()->whereKey($business->id)->lockForUpdate()->firstOrFail();

            $active = BusinessCashierDevice::query()
                ->where('business_id', $lockedBiz->id)
                ->where('is_active', true)
                ->lockForUpdate()
                ->first();

            if ($active && $active->device_id !== $cleanDeviceId && ! $forceTakeover) {
                return [
                    'conflict' => true,
                    'taken_over' => false,
                    'active_device' => $this->serializeCashierDevice($active),
                    'previous_device_id' => $active->device_id,
                ];
            }

            $token = $actor->currentAccessToken();
            $tokenId = $token instanceof PersonalAccessToken ? $token->id : null;
            $takenOver = false;
            $previousDeviceId = null;

            if ($active && $active->device_id !== $cleanDeviceId) {
                $previousDeviceId = $active->device_id;
                $active->is_active = false;
                $active->taken_over_at = now();
                $active->taken_over_by_device_id = $cleanDeviceId;
                $active->save();
                $takenOver = true;
            }

            if ($active && $active->device_id === $cleanDeviceId) {
                $active->device_name = $cleanDeviceName;
                $active->user_id = $actor->id;
                $active->personal_access_token_id = $tokenId;
                $active->last_seen_at = now();
                $active->save();
                $current = $active;
            } else {
                $current = BusinessCashierDevice::query()->create([
                    'business_id' => $lockedBiz->id,
                    'user_id' => $actor->id,
                    'personal_access_token_id' => $tokenId,
                    'device_id' => $cleanDeviceId,
                    'device_name' => $cleanDeviceName,
                    'is_active' => true,
                    'activated_at' => now(),
                    'last_seen_at' => now(),
                ]);
            }

            $lockedBiz->active_cashier_device_id = $cleanDeviceId;
            $lockedBiz->active_cashier_device_name = $cleanDeviceName;
            $lockedBiz->active_cashier_activated_at = $current->activated_at;
            $lockedBiz->save();

            if ($takenOver) {
                $this->recordAuditLog(
                    $lockedBiz,
                    $actor,
                    'cashier_device_taken_over',
                    'business',
                    $lockedBiz->id,
                    "Perangkat kasir \"{$cleanDeviceName}\" ({$cleanDeviceId}) mengambil alih sesi aktif dari {$previousDeviceId}",
                    [[
                        'field' => 'active_cashier_device_id',
                        'label' => 'Perangkat Kasir Aktif',
                        'from' => $previousDeviceId,
                        'to' => $cleanDeviceId,
                    ]]
                );
            }

            return [
                'conflict' => false,
                'taken_over' => $takenOver,
                'previous_device_id' => $previousDeviceId,
                'active_device' => $this->serializeCashierDevice($current->fresh('user')),
            ];
        });
    }

    public function processOfflineSalesBatch(User $actor, array $salesInput, ?string $requestDeviceId = null): array
    {
        $results = [];
        $diterimaCount = 0;
        $sudahAdaCount = 0;
        $ditolakCount = 0;
        $flaggedCount = 0;
        $forbiddenCount = 0;
        $nonForbiddenCount = 0;

        foreach ($salesInput as $sale) {
            if (! is_array($sale)) {
                $nonForbiddenCount++;
                $ditolakCount++;
                $results[] = [
                    'client_uuid' => null,
                    'status' => 'ditolak',
                    'reason' => 'Format data penjualan tidak valid.',
                    'error_code' => 'invalid_payload',
                    'retryable' => false,
                ];

                continue;
            }

            $rawUuid = $sale['client_uuid'] ?? $sale['uuid'] ?? $sale['idempotency_key'] ?? '';
            $clientUuid = is_string($rawUuid) ? trim($rawUuid) : '';

            try {
                if ($clientUuid === '' || ! Str::isUuid($clientUuid)) {
                    throw ValidationException::withMessages([
                        'client_uuid' => ['UUID penjualan dari perangkat wajib diisi dengan format UUID yang valid.'],
                    ]);
                }

                $bizId = isset($sale['business_id']) && is_numeric($sale['business_id']) ? (int) $sale['business_id'] : 0;
                if ($bizId <= 0) {
                    throw ValidationException::withMessages([
                        'business_id' => ['ID usaha wajib diisi.'],
                    ]);
                }

                $business = Business::withTrashed()->find($bizId);
                if (! $business || ! $this->canViewBusiness($actor, $business) || ! $this->canEditBusiness($actor, $business)) {
                    $forbiddenCount++;
                    $ditolakCount++;
                    $results[] = [
                        'client_uuid' => $clientUuid,
                        'business_id' => $bizId,
                        'status' => 'ditolak',
                        'reason' => 'Anda tidak memiliki izin mengirim penjualan pada usaha ini.',
                        'error_code' => 'forbidden',
                        'retryable' => false,
                    ];

                    continue;
                }

                $nonForbiddenCount++;

                $res = $this->ingestSingleOfflineSale(
                    $actor,
                    $business,
                    $clientUuid,
                    $sale,
                    $requestDeviceId
                );

                if ($res['status'] === 'diterima') {
                    $diterimaCount++;
                } else {
                    $sudahAdaCount++;
                }
                if (! empty($res['needs_review'])) {
                    $flaggedCount++;
                }

                $results[] = $res;
            } catch (ValidationException $e) {
                $nonForbiddenCount++;
                $ditolakCount++;
                $firstMsg = collect($e->errors())->flatten()->first() ?? 'Data penjualan tidak valid.';
                $results[] = [
                    'client_uuid' => $clientUuid !== '' ? $clientUuid : null,
                    'business_id' => isset($sale['business_id']) && is_numeric($sale['business_id']) ? (int) $sale['business_id'] : null,
                    'status' => 'ditolak',
                    'reason' => $firstMsg,
                    'error_code' => 'validation_error',
                    'retryable' => false,
                ];
            } catch (AccessDeniedHttpException $e) {
                $forbiddenCount++;
                $ditolakCount++;
                $results[] = [
                    'client_uuid' => $clientUuid !== '' ? $clientUuid : null,
                    'business_id' => isset($sale['business_id']) && is_numeric($sale['business_id']) ? (int) $sale['business_id'] : null,
                    'status' => 'ditolak',
                    'reason' => $e->getMessage() ?: 'Akses ditolak.',
                    'error_code' => 'forbidden',
                    'retryable' => false,
                ];
            } catch (\Throwable $e) {
                $nonForbiddenCount++;
                $ditolakCount++;
                $results[] = [
                    'client_uuid' => $clientUuid !== '' ? $clientUuid : null,
                    'business_id' => isset($sale['business_id']) && is_numeric($sale['business_id']) ? (int) $sale['business_id'] : null,
                    'status' => 'ditolak',
                    'reason' => $e->getMessage() ?: 'Penjualan gagal diproses.',
                    'error_code' => 'rejected',
                    'retryable' => false,
                ];
            }
        }

        if ($forbiddenCount > 0 && $nonForbiddenCount === 0) {
            throw new AccessDeniedHttpException('Anda tidak memiliki izin mengirim penjualan pada usaha ini.');
        }

        return [
            'results' => $results,
            'summary' => [
                'total' => count($results),
                'diterima' => $diterimaCount,
                'sudah_ada' => $sudahAdaCount,
                'ditolak' => $ditolakCount,
                'flagged' => $flaggedCount,
            ],
        ];
    }

    public function approveFlaggedOrder(Business $business, PosOrder $order, User $actor, ?string $note = null): array
    {
        if (! $this->canViewBusiness($actor, $business) || ! $this->canEditBusiness($actor, $business)) {
            throw new AccessDeniedHttpException('Anda tidak memiliki izin menyetujui penjualan usaha ini.');
        }

        return DB::transaction(function () use ($business, $order, $actor, $note) {
            $lockedOrder = PosOrder::query()->whereKey($order->id)->with('items')->lockForUpdate()->firstOrFail();
            if ((int) $lockedOrder->business_id !== (int) $business->id) {
                throw new AccessDeniedHttpException('Order POS tidak dimiliki oleh usaha ini.');
            }
            if ($lockedOrder->payment_status === 'cancelled') {
                throw ValidationException::withMessages([
                    'order' => ['Order yang sudah dibatalkan tidak dapat disetujui.'],
                ]);
            }
            if (! $lockedOrder->needs_review) {
                throw ValidationException::withMessages([
                    'order' => ['Order ini tidak memiliki penandaan pemeriksaan.'],
                ]);
            }
            if ($lockedOrder->review_status === 'approved') {
                return [
                    'order' => $lockedOrder->load(['business', 'user', 'items']),
                    'already_approved' => true,
                ];
            }

            $cleanNote = isset($note) ? (trim($note) ?: null) : null;
            $lockedOrder->review_status = 'approved';
            $lockedOrder->reviewed_at = now();
            $lockedOrder->reviewed_by = $actor->id;
            $lockedOrder->review_note = $cleanNote;
            $lockedOrder->save();

            $this->recordAuditLog(
                $business,
                $actor,
                'pos_order_review_approved',
                'order',
                $lockedOrder->id,
                "Menyetujui penjualan offline bertanda {$lockedOrder->order_code}".($cleanNote ? " ({$cleanNote})" : ''),
                [[
                    'field' => 'review_status',
                    'label' => 'Status Pemeriksaan',
                    'from' => 'pending',
                    'to' => 'approved',
                ]]
            );

            return [
                'order' => $lockedOrder->fresh(['business', 'user', 'items']),
                'already_approved' => false,
            ];
        });
    }

    private function ingestSingleOfflineSale(
        User $actor,
        Business $business,
        string $clientUuid,
        array $sale,
        ?string $requestDeviceId,
    ): array {
        $rawSoldAt = $sale['sold_at'] ?? null;
        if (! is_string($rawSoldAt) || trim($rawSoldAt) === '') {
            throw ValidationException::withMessages(['sold_at' => ['Waktu jual (sold_at) wajib diisi.']]);
        }
        try {
            $soldAt = Carbon::parse($rawSoldAt);
        } catch (\Throwable) {
            throw ValidationException::withMessages(['sold_at' => ['Format waktu jual (sold_at) tidak valid.']]);
        }

        $rawMethod = strtolower(trim((string) ($sale['payment_method'] ?? '')));
        $method = match ($rawMethod) {
            'tunai', 'cash' => 'cash',
            'qris' => 'qris',
            default => throw ValidationException::withMessages([
                'payment_method' => ['Metode pembayaran offline hanya mendukung tunai (cash) atau qris.'],
            ]),
        };

        $rawItems = $sale['items'] ?? null;
        if (! is_array($rawItems) || empty($rawItems)) {
            throw ValidationException::withMessages(['items' => ['Daftar item penjualan wajib berisi minimal 1 item.']]);
        }

        $saleDeviceId = trim((string) ($sale['device_id'] ?? $requestDeviceId ?? '')) ?: null;

        try {
            return DB::transaction(function () use ($actor, $business, $clientUuid, $sale, $soldAt, $method, $rawItems, $saleDeviceId) {
                $lockedBiz = Business::withTrashed()->whereKey($business->id)->lockForUpdate()->firstOrFail();

                $existing = PosOrder::query()
                    ->where('business_id', $lockedBiz->id)
                    ->where(function (Builder $q) use ($clientUuid) {
                        $q->where('client_uuid', $clientUuid)->orWhere('idempotency_key', $clientUuid);
                    })
                    ->with(['business', 'user', 'items'])
                    ->first();

                if ($existing) {
                    return [
                        'client_uuid' => $clientUuid,
                        'business_id' => $lockedBiz->id,
                        'status' => 'sudah_ada',
                        'reason' => null,
                        'order_id' => $existing->id,
                        'order_code' => $existing->order_code,
                        'needs_review' => (bool) $existing->needs_review,
                        'review_status' => $existing->review_status ?: 'none',
                        'review_reasons' => $existing->review_reasons ?? [],
                        'server_subtotal' => (int) $existing->subtotal,
                        'server_tax_amount' => (int) $existing->tax_amount,
                        'server_total_amount' => (int) $existing->total_amount,
                        'order' => $this->serializeOrder($existing),
                    ];
                }

                if ($saleDeviceId !== null) {
                    BusinessCashierDevice::query()
                        ->where('business_id', $lockedBiz->id)
                        ->where('device_id', $saleDeviceId)
                        ->update(['last_seen_at' => now()]);
                }

                $reviewReasons = [];
                $lines = [];
                $calcItems = [];
                $catalogSubtotal = 0;

                if ($lockedBiz->trashed() || ! $lockedBiz->is_active) {
                    $reviewReasons[] = [
                        'type' => 'business_inactive',
                        'message' => 'Usaha sedang nonaktif atau terhapus saat sinkronisasi penjualan offline.',
                    ];
                }

                foreach ($rawItems as $idx => $row) {
                    if (! is_array($row)) {
                        throw ValidationException::withMessages(["items.{$idx}" => ['Format item penjualan tidak valid.']]);
                    }

                    $prodId = isset($row['product_id']) && is_numeric($row['product_id']) ? (int) $row['product_id'] : 0;
                    if ($prodId <= 0) {
                        throw ValidationException::withMessages(["items.{$idx}.product_id" => ['ID produk wajib diisi.']]);
                    }

                    $product = BusinessProduct::withTrashed()->whereKey($prodId)->lockForUpdate()->first();
                    if (! $product || (int) $product->business_id !== (int) $lockedBiz->id) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.product_id" => ['Produk tidak ditemukan pada usaha ini.'],
                        ]);
                    }

                    $qty = PosMath::parseDecimal($row['quantity'] ?? null, "items.{$idx}.quantity", 3, false);
                    if ($qty <= 0.0) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.quantity" => ['Jumlah item harus lebih dari 0.'],
                        ]);
                    }

                    $unit = $product->business_unit_id ? BusinessUnit::withTrashed()->find($product->business_unit_id) : null;
                    if ($unit && ! $unit->allow_decimal && ! PosMath::isWholeNumber($qty)) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.quantity" => ["Satuan \"{$unit->name}\" untuk \"{$product->name}\" tidak mengizinkan jumlah desimal."],
                        ]);
                    }

                    $variant = null;
                    if (! empty($row['variant_id'])) {
                        $varId = is_numeric($row['variant_id']) ? (int) $row['variant_id'] : 0;
                        $variant = BusinessProductVariant::withTrashed()->whereKey($varId)->lockForUpdate()->first();
                        if (! $variant || (int) $variant->business_id !== (int) $lockedBiz->id || (int) $variant->product_id !== (int) $product->id) {
                            throw ValidationException::withMessages([
                                "items.{$idx}.variant_id" => ['Varian produk tidak ditemukan pada usaha ini.'],
                            ]);
                        }
                    }

                    $snapName = trim((string) ($row['product_name'] ?? $row['name'] ?? ''));
                    if ($snapName === '') {
                        throw ValidationException::withMessages([
                            "items.{$idx}.product_name" => ['Salinan nama produk wajib diisi pada penjualan offline.'],
                        ]);
                    }

                    $rawSell = $row['selling_price'] ?? $row['unit_price'] ?? null;
                    if ($rawSell === null || ! is_numeric($rawSell) || (float) $rawSell < 0) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.selling_price" => ['Salinan harga jual tidak valid.'],
                        ]);
                    }
                    $rawCost = $row['cost_price'] ?? null;
                    if ($rawCost === null || ! is_numeric($rawCost) || (float) $rawCost < 0) {
                        throw ValidationException::withMessages([
                            "items.{$idx}.cost_price" => ['Salinan harga modal tidak valid.'],
                        ]);
                    }

                    $itemSell = PosMath::roundRupiah($rawSell);
                    $itemCost = PosMath::roundRupiah($rawCost);

                    if ($product->trashed() || ! $product->is_active || ($variant && ($variant->trashed() || ! $variant->is_active))) {
                        $reviewReasons[] = [
                            'type' => 'product_unavailable',
                            'product_id' => $product->id,
                            'variant_id' => $variant?->id,
                            'product_name' => $snapName,
                            'message' => "Produk \"{$snapName}\" sudah dinonaktifkan atau dihapus di server.",
                        ];
                    }

                    $catalogSell = (int) ($variant ? $variant->selling_price : $product->selling_price);
                    $catalogCost = (int) ($variant ? $variant->cost_price : $product->cost_price);
                    if ($itemSell !== $catalogSell || $itemCost !== $catalogCost) {
                        $reviewReasons[] = [
                            'type' => 'price_changed',
                            'product_id' => $product->id,
                            'variant_id' => $variant?->id,
                            'product_name' => $snapName,
                            'sold_selling_price' => $itemSell,
                            'current_selling_price' => $catalogSell,
                            'sold_cost_price' => $itemCost,
                            'current_cost_price' => $catalogCost,
                            'message' => "Harga \"{$snapName}\" berubah dari {$this->formatIDRPlain($itemSell)} menjadi {$this->formatIDRPlain($catalogSell)}.",
                        ];
                    }

                    $isTracked = ($product->product_type ?: 'barang') !== 'jasa' && (bool) $product->track_stock;
                    if ($isTracked) {
                        $avail = $this->computeMovementStock($product->id, $variant?->id);
                        if (PosMath::toThousandths($avail) < PosMath::toThousandths($qty)) {
                            $reviewReasons[] = [
                                'type' => 'insufficient_stock',
                                'product_id' => $product->id,
                                'variant_id' => $variant?->id,
                                'product_name' => $snapName,
                                'available_stock' => $avail,
                                'requested_qty' => $qty,
                                'resulting_stock' => PosMath::fromThousandths(PosMath::toThousandths($avail) - PosMath::toThousandths($qty)),
                                'message' => "Stok \"{$snapName}\" kurang saat sinkronisasi (tersisa {$avail}, terjual {$qty}).",
                            ];
                        }
                    }

                    $lineTotal = PosMath::roundRupiah($itemSell * $qty);
                    $lineCost = PosMath::roundRupiah($itemCost * $qty);
                    $catalogSubtotal += PosMath::roundRupiah($catalogSell * $qty);

                    $lines[] = [
                        'product' => $product,
                        'variant' => $variant,
                        'product_name' => $snapName,
                        'variant_name' => isset($row['variant_name']) ? (trim((string) $row['variant_name']) ?: $variant?->name) : $variant?->name,
                        'quantity' => $qty,
                        'unit_price' => $itemSell,
                        'cost_price' => $itemCost,
                        'line_total' => $lineTotal,
                        'line_cost' => $lineCost,
                    ];

                    $calcItems[] = [
                        'selling_price' => $itemSell,
                        'cost_price' => $itemCost,
                        'quantity' => $qty,
                    ];
                }

                $rawDiscount = $sale['discount_amount'] ?? 0;
                if (! is_numeric($rawDiscount) || (float) $rawDiscount < 0) {
                    throw ValidationException::withMessages(['discount_amount' => ['Diskon tidak valid.']]);
                }
                $discountInput = PosMath::roundRupiah($rawDiscount);

                $totals = PosMath::calculateOrderTotals(
                    $calcItems,
                    $discountInput,
                    (bool) $lockedBiz->tax_enabled,
                    (float) $lockedBiz->tax_rate,
                    (bool) $lockedBiz->tax_inclusive
                );

                $clientSubtotal = $this->parseOptionalWholeRupiah($sale['client_subtotal'] ?? $sale['subtotal'] ?? null, 'client_subtotal');
                $clientTaxAmount = $this->parseOptionalWholeRupiah($sale['client_tax_amount'] ?? $sale['tax_amount'] ?? null, 'client_tax_amount');
                $clientTotalAmount = $this->parseOptionalWholeRupiah($sale['client_total_amount'] ?? $sale['total_amount'] ?? null, 'client_total_amount');

                if (
                    ($clientSubtotal !== null && $clientSubtotal !== $totals['subtotal'])
                    || ($clientTaxAmount !== null && $clientTaxAmount !== $totals['tax_amount'])
                    || ($clientTotalAmount !== null && $clientTotalAmount !== $totals['total_amount'])
                ) {
                    $reviewReasons[] = [
                        'type' => 'amount_mismatch',
                        'client_subtotal' => $clientSubtotal,
                        'server_subtotal' => $totals['subtotal'],
                        'client_tax_amount' => $clientTaxAmount,
                        'server_tax_amount' => $totals['tax_amount'],
                        'client_total_amount' => $clientTotalAmount,
                        'server_total_amount' => $totals['total_amount'],
                        'catalog_subtotal' => $catalogSubtotal,
                        'difference' => $clientTotalAmount !== null ? ($totals['total_amount'] - $clientTotalAmount) : null,
                        'message' => 'Terdapat selisih perhitungan total/pajak antara perangkat kasir offline dan pengaturan server.',
                    ];
                }

                $needsReview = ! empty($reviewReasons);
                $reviewStatus = $needsReview ? 'pending' : 'none';

                $totalAmount = $totals['total_amount'];
                $clientPaidRaw = $this->parseOptionalWholeRupiah($sale['paid_amount'] ?? null, 'paid_amount');
                $paidAmount = $method === 'cash'
                    ? ($clientPaidRaw ?? $totalAmount)
                    : $totalAmount;
                $changeAmount = $method === 'cash'
                    ? max(0, $paidAmount - $totalAmount)
                    : 0;

                $nextSeq = (PosOrder::query()->max('id') ?? 0) + 1;
                $orderCode = sprintf('POS-%s-%03d', $soldAt->format('Ym'), $nextSeq);
                $confirmedBy = $method === 'qris' ? 'Kasir Offline (QRIS)' : 'Kasir Offline (Tunai)';

                $order = PosOrder::query()->create([
                    'order_code' => $orderCode,
                    'business_id' => $lockedBiz->id,
                    'user_id' => $actor->id,
                    'customer_name' => trim((string) ($sale['customer_name'] ?? '')) ?: 'Pelanggan Umum',
                    'payment_method' => $method,
                    'payment_status' => 'paid',
                    'subtotal' => $totals['subtotal'],
                    'discount_amount' => $totals['discount_amount'],
                    'tax_enabled' => $totals['tax_enabled'],
                    'tax_rate' => $totals['tax_rate'],
                    'tax_inclusive' => $totals['tax_inclusive'],
                    'tax_amount' => $totals['tax_amount'],
                    'total_amount' => $totalAmount,
                    'paid_amount' => $paidAmount,
                    'change_amount' => $changeAmount,
                    'qris_reference' => $method === 'qris' ? "QRIS-OFFLINE-{$orderCode}" : null,
                    'paid_at' => $soldAt,
                    'confirmed_by' => $confirmedBy,
                    'notes' => isset($sale['notes']) ? (trim((string) $sale['notes']) ?: null) : null,
                    'idempotency_key' => $clientUuid,
                    'client_uuid' => $clientUuid,
                    'device_id' => $saleDeviceId,
                    'sold_at' => $soldAt,
                    'is_offline_sync' => true,
                    'needs_review' => $needsReview,
                    'review_status' => $reviewStatus,
                    'review_reasons' => $needsReview ? $reviewReasons : null,
                    'client_subtotal' => $clientSubtotal,
                    'client_tax_amount' => $clientTaxAmount,
                    'client_total_amount' => $clientTotalAmount,
                ]);

                foreach ($lines as $line) {
                    $orderItem = PosOrderItem::query()->create([
                        'pos_order_id' => $order->id,
                        'product_id' => $line['product']->id,
                        'variant_id' => $line['variant']?->id,
                        'product_name' => $line['product_name'],
                        'variant_name' => $line['variant_name'],
                        'unit_price' => $line['unit_price'],
                        'cost_price' => $line['cost_price'],
                        'quantity' => $line['quantity'],
                        'line_total' => $line['line_total'],
                        'line_cost' => $line['line_cost'],
                    ]);

                    if (($line['product']->product_type ?: 'barang') !== 'jasa' && $line['product']->track_stock) {
                        $this->recordStockMovement(
                            $lockedBiz,
                            $line['product'],
                            $line['variant'],
                            'jual',
                            (float) $line['quantity'],
                            $actor,
                            $order,
                            "Penjualan offline {$order->order_code}",
                            "sale-order:{$order->id}:item:{$orderItem->id}",
                            false,
                            true
                        );
                    }
                }

                $lockedBiz->cash_balance = (int) $lockedBiz->cash_balance + $totalAmount;
                $lockedBiz->save();

                BusinessLedgerEntry::query()->create([
                    'business_id' => $lockedBiz->id,
                    'user_id' => $actor->id,
                    'type' => 'sale',
                    'amount' => $totalAmount,
                    'entry_date' => $soldAt->format('Y-m-d'),
                    'category' => 'Penjualan POS',
                    'notes' => "Order offline {$order->order_code} (".($method === 'qris' ? 'QRIS' : 'Tunai').')',
                    'pos_order_id' => $order->id,
                ]);

                $this->recordAuditLog(
                    $lockedBiz,
                    $actor,
                    'pos_order_paid',
                    'order',
                    $order->id,
                    "Sinkronisasi penjualan offline {$order->order_code} sebesar {$this->formatIDRPlain($totalAmount)}".($needsReview ? ' (Ditandai untuk pemeriksaan pemilik)' : ''),
                    [
                        ['field' => 'order_code', 'label' => 'Kode Order', 'from' => null, 'to' => $order->order_code],
                        ['field' => 'total_amount', 'label' => 'Total Server', 'from' => null, 'to' => $this->formatIDRPlain($totalAmount)],
                        ['field' => 'needs_review', 'label' => 'Perlu Pemeriksaan', 'from' => null, 'to' => $needsReview ? 'Ya' : 'Tidak'],
                    ]
                );

                $freshOrder = $order->fresh(['business', 'user', 'items']);

                return [
                    'client_uuid' => $clientUuid,
                    'business_id' => $lockedBiz->id,
                    'status' => 'diterima',
                    'reason' => null,
                    'order_id' => $freshOrder->id,
                    'order_code' => $freshOrder->order_code,
                    'needs_review' => (bool) $freshOrder->needs_review,
                    'review_status' => $freshOrder->review_status ?: 'none',
                    'review_reasons' => $freshOrder->review_reasons ?? [],
                    'server_subtotal' => (int) $freshOrder->subtotal,
                    'server_tax_amount' => (int) $freshOrder->tax_amount,
                    'server_total_amount' => (int) $freshOrder->total_amount,
                    'order' => $this->serializeOrder($freshOrder),
                ];
            });
        } catch (QueryException $qe) {
            $existing = PosOrder::query()
                ->where('business_id', $business->id)
                ->where('client_uuid', $clientUuid)
                ->with(['business', 'user', 'items'])
                ->first();
            if ($existing) {
                return [
                    'client_uuid' => $clientUuid,
                    'business_id' => $business->id,
                    'status' => 'sudah_ada',
                    'reason' => null,
                    'order_id' => $existing->id,
                    'order_code' => $existing->order_code,
                    'needs_review' => (bool) $existing->needs_review,
                    'review_status' => $existing->review_status ?: 'none',
                    'review_reasons' => $existing->review_reasons ?? [],
                    'server_subtotal' => (int) $existing->subtotal,
                    'server_tax_amount' => (int) $existing->tax_amount,
                    'server_total_amount' => (int) $existing->total_amount,
                    'order' => $this->serializeOrder($existing),
                ];
            }
            throw $qe;
        }
    }

    private function parseOptionalWholeRupiah(mixed $value, string $field): ?int
    {
        if ($value === null || $value === '') {
            return null;
        }
        if (is_bool($value) || ! is_numeric($value) || (float) $value < 0) {
            throw ValidationException::withMessages([$field => ["Nilai {$field} tidak valid."]]);
        }

        return PosMath::roundRupiah($value);
    }

    public function recordLedgerEntry(User $user, Business $business, array $data): array
    {
        if (! $this->canEditBusiness($user, $business)) {
            throw new AccessDeniedHttpException('Anda tidak memiliki izin untuk mengubah buku kas usaha ini.');
        }

        return DB::transaction(function () use ($user, $business, $data) {
            if (! empty($data['account_id'])) {
                if ($user->currentAccessToken() !== null && ! $user->tokenCan('finance')) {
                    throw new AccessDeniedHttpException('Token kasir POS tidak diizinkan mengakses rekening keuangan pribadi atau keluarga.');
                }
                $account = Account::query()->find((int) $data['account_id']);
                if (! $account || ! $this->policy->useAccount($user, $account)) {
                    throw new AccessDeniedHttpException('Anda tidak memiliki izin menggunakan rekening ini.');
                }
            }

            $lockedBiz = Business::query()->whereKey($business->id)->lockForUpdate()->firstOrFail();
            $type = $data['type'];
            $amount = PosMath::roundRupiah($data['amount']);
            if ($amount <= 0) {
                throw ValidationException::withMessages(['amount' => ['Nominal harus lebih dari Rp0.']]);
            }

            $prevLoan = $this->computeOutstandingLoanBalance($lockedBiz);

            if (in_array($type, ['expense', 'profit_withdrawal', 'owner_loan'], true) && (int) $lockedBiz->cash_balance < $amount) {
                throw ValidationException::withMessages([
                    'amount' => ["Saldo kas usaha \"{$lockedBiz->name}\" tidak mencukupi."],
                ]);
            }

            if ($type === 'loan_repayment') {
                if ($prevLoan <= 0) {
                    throw ValidationException::withMessages([
                        'amount' => ['Tidak ada pinjaman/kasbon usaha yang perlu dikembalikan.'],
                    ]);
                }
                if ($amount > $prevLoan) {
                    throw ValidationException::withMessages([
                        'amount' => ["Nominal pengembalian melebihi sisa pinjaman ({$this->formatIDRPlain($prevLoan)})."],
                    ]);
                }
            }

            $linkedTxId = null;
            if ($type === 'capital_in' && ! empty($data['account_id'])) {
                $catId = Category::query()->where('type', 'expense')->where('name', 'Lainnya')->value('id')
                    ?? Category::query()->where('type', 'expense')->value('id');
                $txRes = $this->transactions->create($user, [
                    'type' => 'expense',
                    'category_id' => $catId,
                    'account_id' => (int) $data['account_id'],
                    'amount' => $amount,
                    'transaction_date' => $data['entry_date'],
                    'notes' => "Tambah modal ke {$lockedBiz->name}".(! empty($data['notes']) ? " — {$data['notes']}" : ''),
                    'is_asset_allocation' => true,
                ]);
                $linkedTxId = $txRes['transaction']->id;
            } elseif ($type === 'loan_repayment' && ! empty($data['account_id'])) {
                $catId = Category::query()->where('type', 'expense')->where('name', 'Lainnya')->value('id')
                    ?? Category::query()->where('type', 'expense')->value('id');
                $txRes = $this->transactions->create($user, [
                    'type' => 'expense',
                    'category_id' => $catId,
                    'account_id' => (int) $data['account_id'],
                    'amount' => $amount,
                    'transaction_date' => $data['entry_date'],
                    'notes' => "Kembalikan pinjaman ke {$lockedBiz->name}".(! empty($data['notes']) ? " — {$data['notes']}" : ''),
                    'is_asset_allocation' => true,
                ]);
                $linkedTxId = $txRes['transaction']->id;
            } elseif ($type === 'profit_withdrawal' && ! empty($data['account_id'])) {
                $catId = Category::query()->where('type', 'income')->where('name', 'Usaha')->value('id')
                    ?? Category::query()->where('type', 'income')->value('id');
                $txRes = $this->transactions->create($user, [
                    'type' => 'income',
                    'category_id' => $catId,
                    'account_id' => (int) $data['account_id'],
                    'amount' => $amount,
                    'transaction_date' => $data['entry_date'],
                    'notes' => "Tarik laba dari {$lockedBiz->name}".(! empty($data['notes']) ? " — {$data['notes']}" : ''),
                    'is_asset_allocation' => true,
                ]);
                $linkedTxId = $txRes['transaction']->id;
            } elseif ($type === 'owner_loan' && ! empty($data['account_id'])) {
                $catId = Category::query()->where('type', 'income')->where('name', 'Usaha')->value('id')
                    ?? Category::query()->where('type', 'income')->value('id');
                $txRes = $this->transactions->create($user, [
                    'type' => 'income',
                    'category_id' => $catId,
                    'account_id' => (int) $data['account_id'],
                    'amount' => $amount,
                    'transaction_date' => $data['entry_date'],
                    'notes' => "Pinjam/kasbon dari {$lockedBiz->name}".(! empty($data['notes']) ? " — {$data['notes']}" : ''),
                    'is_asset_allocation' => true,
                ]);
                $linkedTxId = $txRes['transaction']->id;
            }

            $prevBalance = (int) $lockedBiz->cash_balance;
            $lockedBiz->cash_balance = in_array($type, ['capital_in', 'loan_repayment'], true)
                ? $prevBalance + $amount
                : $prevBalance - $amount;
            $lockedBiz->save();

            $entry = BusinessLedgerEntry::query()->create([
                'business_id' => $lockedBiz->id,
                'user_id' => $user->id,
                'type' => $type,
                'amount' => $amount,
                'entry_date' => $data['entry_date'],
                'category' => trim($data['category']),
                'notes' => isset($data['notes']) ? (trim((string) $data['notes']) ?: null) : null,
                'target_account_id' => $data['account_id'] ?? null,
                'linked_transaction_id' => $linkedTxId,
            ]);

            $nextLoan = $this->computeOutstandingLoanBalance($lockedBiz);
            $typeLabel = match ($type) {
                'capital_in' => 'Tambah Modal',
                'profit_withdrawal' => 'Tarik Laba',
                'owner_loan' => 'Pinjam / Kasbon',
                'loan_repayment' => 'Kembalikan Pinjaman',
                default => 'Biaya Usaha',
            };
            $changes = [
                ['field' => 'type', 'label' => 'Jenis Mutasi', 'from' => null, 'to' => $typeLabel],
                ['field' => 'amount', 'label' => 'Nominal', 'from' => null, 'to' => $this->formatIDRPlain($amount)],
                ['field' => 'cash_balance', 'label' => 'Saldo Kas Usaha', 'from' => $this->formatIDRPlain($prevBalance), 'to' => $this->formatIDRPlain($lockedBiz->cash_balance)],
            ];
            if (in_array($type, ['owner_loan', 'loan_repayment'], true)) {
                $changes[] = [
                    'field' => 'outstanding_loan_balance',
                    'label' => 'Sisa Kasbon Usaha',
                    'from' => $this->formatIDRPlain($prevLoan),
                    'to' => $this->formatIDRPlain($nextLoan),
                ];
            }
            $this->recordAuditLog(
                $lockedBiz,
                $user,
                'ledger_entry_created',
                'ledger',
                $entry->id,
                "Mencatat {$typeLabel} ({$entry->category}) sebesar {$this->formatIDRPlain($amount)}".($entry->notes ? " — {$entry->notes}" : ''),
                $changes
            );

            return ['entry' => $entry->load(['user', 'targetAccount']), 'business' => $lockedBiz->fresh('user')];
        });
    }

    private function settlePaidOrder(Business $biz, PosOrder $order, string $confirmedBy, ?User $actor = null): void
    {
        $order->loadMissing('items');
        foreach ($order->items as $item) {
            if (! $item->product_id) {
                continue;
            }
            $product = BusinessProduct::query()->whereKey($item->product_id)->lockForUpdate()->first();
            if (! $product || ($product->product_type ?: 'barang') === 'jasa' || ! $product->track_stock) {
                continue;
            }

            $variant = $item->variant_id
                ? BusinessProductVariant::query()->whereKey($item->variant_id)->lockForUpdate()->first()
                : null;

            $this->recordStockMovement(
                $biz,
                $product,
                $variant,
                'jual',
                (float) $item->quantity,
                $actor ?? $order->user,
                $order,
                "Penjualan {$order->order_code}",
                "sale-order:{$order->id}:item:{$item->id}",
            );
        }

        $order->payment_status = 'paid';
        $order->paid_amount = (int) $order->total_amount;
        $order->paid_at = $order->paid_at ?: now();
        $order->confirmed_by = $confirmedBy;
        $order->save();

        $biz->cash_balance = (int) $biz->cash_balance + (int) $order->total_amount;
        $biz->save();

        $methodLabel = match ($order->payment_method) {
            'qris' => 'QRIS',
            'transfer' => 'Transfer',
            default => 'Tunai',
        };

        BusinessLedgerEntry::query()->create([
            'business_id' => $biz->id,
            'user_id' => $order->user_id,
            'type' => 'sale',
            'amount' => (int) $order->total_amount,
            'entry_date' => $order->paid_at->format('Y-m-d'),
            'category' => 'Penjualan POS',
            'notes' => "Order {$order->order_code} ({$methodLabel})",
            'pos_order_id' => $order->id,
        ]);
    }

    private function resolveProductImageUrl(BusinessProduct $product): ?string
    {
        if ($product->image_data && $product->image_token) {
            return url("/api/v1/business-media/products/{$product->id}/{$product->image_token}");
        }
        if ($product->image_url && $this->qris->isSafeHttpUrl($product->image_url)) {
            return $product->image_url;
        }

        return null;
    }

    private function resolveQrisImageUrl(Business $biz): ?string
    {
        if ($biz->qris_image_data && $biz->qris_image_token) {
            return url("/api/v1/business-media/businesses/{$biz->id}/qris/{$biz->qris_image_token}");
        }
        if ($biz->qris_image_url && $this->qris->isSafeHttpUrl($biz->qris_image_url)) {
            return $biz->qris_image_url;
        }

        return null;
    }
}
