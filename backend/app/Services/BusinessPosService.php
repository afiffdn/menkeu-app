<?php

namespace App\Services;

use App\Models\Business;
use App\Models\BusinessLedgerEntry;
use App\Models\BusinessProduct;
use App\Models\Category;
use App\Models\PosOrder;
use App\Models\PosOrderItem;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;

class BusinessPosService
{
    public function __construct(
        private readonly QrisService $qris,
        private readonly TransactionService $transactions,
    ) {}

    public function serializeBusiness(Business $biz, int $month, int $year): array
    {
        $products = BusinessProduct::query()
            ->where('business_id', $biz->id)
            ->where('is_active', true)
            ->get();

        $inventoryValue = $products->sum(function (BusinessProduct $p) {
            return $p->track_stock ? max(0, (int) $p->stock) * (float) $p->cost_price : 0.0;
        });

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

        $monthlyRevenue = (float) $paidOrders->sum('total_amount');
        $cogs = (float) $paidOrders->flatMap->items->sum('line_cost');

        $monthlyExpense = (float) BusinessLedgerEntry::query()
            ->where('business_id', $biz->id)
            ->where('type', 'expense')
            ->whereYear('entry_date', $year)
            ->whereMonth('entry_date', $month)
            ->sum('amount');

        $pendingQrisCount = PosOrder::query()
            ->where('business_id', $biz->id)
            ->where('payment_method', 'qris')
            ->where('payment_status', 'pending')
            ->count();

        return [
            'id' => $biz->id,
            'user_id' => $biz->user_id,
            'owner_name' => $biz->user?->name ?? 'Pemilik',
            'name' => $biz->name,
            'category' => $biz->category,
            'description' => $biz->description,
            'currency' => $biz->currency,
            'initial_capital' => (float) $biz->initial_capital,
            'cash_balance' => (float) $biz->cash_balance,
            'qris_merchant_name' => $biz->qris_merchant_name,
            'qris_static_payload' => $biz->qris_static_payload,
            'qris_image_url' => $this->resolveQrisImageUrl($biz),
            'is_active' => (bool) $biz->is_active,
            'products_count' => $products->count(),
            'inventory_value' => round($inventoryValue, 2),
            'monthly_revenue' => round($monthlyRevenue, 2),
            'monthly_expense' => round($monthlyExpense, 2),
            'monthly_profit' => round($monthlyRevenue - $cogs - $monthlyExpense, 2),
            'pending_qris_count' => $pendingQrisCount,
            'created_at' => $biz->created_at?->toIso8601String(),
            'updated_at' => $biz->updated_at?->toIso8601String(),
        ];
    }

    public function serializeProduct(BusinessProduct $product): array
    {
        return [
            'id' => $product->id,
            'business_id' => $product->business_id,
            'user_id' => $product->user_id,
            'sku' => $product->sku,
            'name' => $product->name,
            'category' => $product->category,
            'selling_price' => (float) $product->selling_price,
            'cost_price' => (float) $product->cost_price,
            'stock' => (int) $product->stock,
            'low_stock_threshold' => (int) $product->low_stock_threshold,
            'track_stock' => (bool) $product->track_stock,
            'image_url' => $this->resolveProductImageUrl($product),
            'is_active' => (bool) $product->is_active,
            'created_at' => $product->created_at?->toIso8601String(),
            'updated_at' => $product->updated_at?->toIso8601String(),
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
            'subtotal' => (float) $order->subtotal,
            'discount_amount' => (float) $order->discount_amount,
            'tax_amount' => (float) $order->tax_amount,
            'total_amount' => (float) $order->total_amount,
            'paid_amount' => (float) $order->paid_amount,
            'change_amount' => (float) $order->change_amount,
            'qris_reference' => $order->qris_reference,
            'qris_payload' => $order->qris_payload,
            'qris_image_url' => $order->business ? $this->resolveQrisImageUrl($order->business) : null,
            'qris_merchant_name' => $order->business?->qris_merchant_name ?: $order->business?->name,
            'qris_expires_at' => $order->qris_expires_at?->toIso8601String(),
            'paid_at' => $order->paid_at?->toIso8601String(),
            'confirmed_by' => $order->confirmed_by,
            'notes' => $order->notes,
            'items' => $order->items->map(fn (PosOrderItem $item) => [
                'id' => $item->id,
                'pos_order_id' => $item->pos_order_id,
                'product_id' => $item->product_id,
                'product_name' => $item->product_name,
                'unit_price' => (float) $item->unit_price,
                'cost_price' => (float) $item->cost_price,
                'quantity' => (int) $item->quantity,
                'line_total' => (float) $item->line_total,
                'line_cost' => (float) $item->line_cost,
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
            'amount' => (float) $entry->amount,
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
        $businesses = Business::query()
            ->with('user')
            ->where('user_id', $user->id)
            ->where('is_active', true)
            ->get();

        $totalCash = 0.0;
        $totalInventory = 0.0;
        $monthlyRevenue = 0.0;
        $monthlyProfit = 0.0;
        $pendingQris = 0;

        foreach ($businesses as $biz) {
            $summary = $this->serializeBusiness($biz, $month, $year);
            $totalCash += $summary['cash_balance'];
            $totalInventory += $summary['inventory_value'];
            $monthlyRevenue += $summary['monthly_revenue'];
            $monthlyProfit += $summary['monthly_profit'];
            $pendingQris += $summary['pending_qris_count'];
        }

        return [
            'count' => $businesses->count(),
            'total_cash_balance' => round($totalCash, 2),
            'total_inventory_value' => round($totalInventory, 2),
            'monthly_revenue' => round($monthlyRevenue, 2),
            'monthly_profit' => round($monthlyProfit, 2),
            'pending_qris_count' => $pendingQris,
        ];
    }

    public function createBusiness(User $user, array $data): Business
    {
        return DB::transaction(function () use ($user, $data) {
            $initialCapital = max(0, round((float) ($data['initial_capital'] ?? 0), 2));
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

            $biz = Business::query()->create([
                'user_id' => $user->id,
                'name' => trim($data['name']),
                'category' => trim((string) ($data['category'] ?? 'Umum')) ?: 'Umum',
                'description' => isset($data['description']) ? (trim((string) $data['description']) ?: null) : null,
                'currency' => 'IDR',
                'initial_capital' => $initialCapital,
                'cash_balance' => $initialCapital,
                'qris_merchant_name' => trim((string) ($data['qris_merchant_name'] ?? '')) ?: strtoupper(substr(trim($data['name']), 0, 25)),
                'qris_static_payload' => isset($data['qris_static_payload']) ? (trim((string) $data['qris_static_payload']) ?: null) : null,
                'is_active' => true,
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

            return $biz->load('user');
        });
    }

    public function createOrder(User $user, Business $business, array $data): array
    {
        if ((int) $business->user_id !== (int) $user->id) {
            throw new AccessDeniedHttpException('Anda tidak memiliki akses ke usaha ini.');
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

            $subtotal = 0.0;
            $lines = [];
            foreach ($data['items'] as $row) {
                $qty = (int) $row['quantity'];
                $product = BusinessProduct::query()
                    ->where('id', (int) $row['product_id'])
                    ->where('business_id', $lockedBiz->id)
                    ->where('is_active', true)
                    ->lockForUpdate()
                    ->first();

                if (! $product) {
                    throw ValidationException::withMessages(['items' => ['Salah satu produk tidak ditemukan atau nonaktif.']]);
                }
                if ($product->track_stock && $product->stock < $qty) {
                    throw ValidationException::withMessages([
                        'items' => ["Stok \"{$product->name}\" tidak mencukupi (tersisa {$product->stock})."],
                    ]);
                }

                $unitPrice = (float) $product->selling_price;
                $costPrice = (float) $product->cost_price;
                $lineTotal = round($unitPrice * $qty, 2);
                $lineCost = round($costPrice * $qty, 2);
                $subtotal += $lineTotal;

                $lines[] = [
                    'product' => $product,
                    'quantity' => $qty,
                    'unit_price' => $unitPrice,
                    'cost_price' => $costPrice,
                    'line_total' => $lineTotal,
                    'line_cost' => $lineCost,
                ];
            }

            $subtotal = round($subtotal, 2);
            $discount = min($subtotal, max(0.0, round((float) ($data['discount_amount'] ?? 0), 2)));
            $taxable = max(0.0, $subtotal - $discount);
            $taxPercent = min(100.0, max(0.0, (float) ($data['tax_percent'] ?? 0)));
            $taxAmount = round($taxable * ($taxPercent / 100));
            $totalAmount = round($taxable + $taxAmount, 2);

            if ($totalAmount <= 0) {
                throw ValidationException::withMessages(['items' => ['Total tagihan harus lebih besar dari Rp0.']]);
            }

            $method = $data['payment_method'];
            $isQris = $method === 'qris';
            $paidAmount = $totalAmount;
            $changeAmount = 0.0;

            if ($method === 'cash') {
                $tendered = isset($data['paid_amount']) ? (float) $data['paid_amount'] : $totalAmount;
                if ($tendered < $totalAmount) {
                    throw ValidationException::withMessages(['paid_amount' => ['Uang tunai yang diterima kurang dari total tagihan.']]);
                }
                $paidAmount = round($tendered, 2);
                $changeAmount = round($paidAmount - $totalAmount, 2);
            } elseif ($isQris) {
                $paidAmount = 0.0;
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
                PosOrderItem::query()->create([
                    'pos_order_id' => $order->id,
                    'product_id' => $line['product']->id,
                    'product_name' => $line['product']->name,
                    'unit_price' => $line['unit_price'],
                    'cost_price' => $line['cost_price'],
                    'quantity' => $line['quantity'],
                    'line_total' => $line['line_total'],
                    'line_cost' => $line['line_cost'],
                ]);
            }

            if (! $isQris) {
                $this->settlePaidOrder($lockedBiz, $order, 'Kasir POS');
            }

            return ['order' => $order->fresh(['business', 'user', 'items']), 'deduplicated' => false];
        });
    }

    public function confirmPayment(PosOrder $order, string $confirmedBy = 'Konfirmasi Kasir QRIS'): array
    {
        return DB::transaction(function () use ($order, $confirmedBy) {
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
                if ($product && $product->track_stock && $product->stock < $item->quantity) {
                    throw ValidationException::withMessages([
                        'stock' => ["Stok \"{$product->name}\" tidak mencukupi (tersisa {$product->stock})."],
                    ]);
                }
            }

            $this->settlePaidOrder($lockedBiz, $lockedOrder, $confirmedBy);

            return ['order' => $lockedOrder->fresh(['business', 'user', 'items']), 'already_paid' => false];
        });
    }

    public function recordLedgerEntry(User $user, Business $business, array $data): array
    {
        if ((int) $business->user_id !== (int) $user->id) {
            throw new AccessDeniedHttpException('Anda tidak memiliki akses ke usaha ini.');
        }

        return DB::transaction(function () use ($user, $business, $data) {
            $lockedBiz = Business::query()->whereKey($business->id)->lockForUpdate()->firstOrFail();
            $type = $data['type'];
            $amount = round((float) $data['amount'], 2);

            if (in_array($type, ['expense', 'profit_withdrawal'], true) && bccomp((string) $lockedBiz->cash_balance, (string) $amount, 2) < 0) {
                throw ValidationException::withMessages([
                    'amount' => ["Saldo kas usaha \"{$lockedBiz->name}\" tidak mencukupi."],
                ]);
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
            }

            $lockedBiz->cash_balance = $type === 'capital_in'
                ? bcadd((string) $lockedBiz->cash_balance, (string) $amount, 2)
                : bcsub((string) $lockedBiz->cash_balance, (string) $amount, 2);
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

            return ['entry' => $entry->load(['user', 'targetAccount']), 'business' => $lockedBiz->fresh('user')];
        });
    }

    private function settlePaidOrder(Business $biz, PosOrder $order, string $confirmedBy): void
    {
        $order->loadMissing('items');
        foreach ($order->items as $item) {
            if (! $item->product_id) {
                continue;
            }
            $product = BusinessProduct::query()->whereKey($item->product_id)->lockForUpdate()->first();
            if ($product && $product->track_stock) {
                $product->stock = max(0, (int) $product->stock - (int) $item->quantity);
                $product->save();
            }
        }

        $order->payment_status = 'paid';
        $order->paid_amount = $order->total_amount;
        $order->paid_at = $order->paid_at ?: now();
        $order->confirmed_by = $confirmedBy;
        $order->save();

        $biz->cash_balance = bcadd((string) $biz->cash_balance, (string) $order->total_amount, 2);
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
            'amount' => $order->total_amount,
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
