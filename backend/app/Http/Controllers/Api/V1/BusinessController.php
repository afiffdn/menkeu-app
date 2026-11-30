<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\Business;
use App\Models\BusinessLedgerEntry;
use App\Models\BusinessProduct;
use App\Models\PosOrder;
use App\Services\BusinessPosService;
use App\Services\QrisService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class BusinessController extends ApiController
{
    public function __construct(
        private readonly BusinessPosService $pos,
        private readonly QrisService $qris,
    ) {}

    public function index(Request $request): JsonResponse
    {
        $month = (int) $request->integer('month', (int) now()->month);
        $year = (int) $request->integer('year', (int) now()->year);

        $businesses = Business::query()
            ->with('user')
            ->where('user_id', $request->user()->id)
            ->orderByDesc('id')
            ->get()
            ->map(fn (Business $b) => $this->pos->serializeBusiness($b, $month, $year))
            ->values();

        return $this->success('Daftar usaha berhasil dimuat', $businesses);
    }

    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:150'],
            'category' => ['nullable', 'string', 'max:80'],
            'description' => ['nullable', 'string', 'max:1000'],
            'initial_capital' => ['nullable', 'numeric', 'min:0'],
            'source_account_id' => ['nullable', 'integer', 'exists:accounts,id'],
            'qris_merchant_name' => ['nullable', 'string', 'max:80'],
            'qris_static_payload' => ['nullable', 'string', 'max:1024'],
        ]);

        $business = $this->pos->createBusiness($request->user(), $validated);

        return $this->success(
            'Usaha baru berhasil ditambahkan',
            $this->pos->serializeBusiness($business, (int) now()->month, (int) now()->year),
            201
        );
    }

    public function show(Request $request, Business $business): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $month = (int) $request->integer('month', (int) now()->month);
        $year = (int) $request->integer('year', (int) now()->year);

        return $this->success(
            'Detail usaha berhasil dimuat',
            $this->pos->serializeBusiness($business->load('user'), $month, $year)
        );
    }

    public function update(Request $request, Business $business): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'min:2', 'max:150'],
            'category' => ['sometimes', 'string', 'max:80'],
            'description' => ['nullable', 'string', 'max:1000'],
            'initial_capital' => ['sometimes', 'numeric', 'min:0'],
            'qris_merchant_name' => ['nullable', 'string', 'max:80'],
            'qris_static_payload' => ['nullable', 'string', 'max:1024'],
            'qris_image_url' => ['nullable', 'string', 'max:1000'],
            'qris_image_base64' => ['nullable', 'string'],
            'qris_image_mime' => ['nullable', 'string', 'max:60'],
            'clear_qris_image' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
        ]);

        if (! empty($validated['clear_qris_image'])) {
            $business->qris_image_url = null;
            $business->qris_image_data = null;
            $business->qris_image_mime = null;
            $business->qris_image_token = null;
        } elseif (! empty($validated['qris_image_base64']) && ! empty($validated['qris_image_mime'])) {
            $parsed = $this->validateBase64Image($validated['qris_image_base64'], $validated['qris_image_mime']);
            $business->qris_image_data = $parsed['base64'];
            $business->qris_image_mime = $parsed['mime'];
            $business->qris_image_token = Str::random(32);
            $business->qris_image_url = null;
        } elseif (array_key_exists('qris_image_url', $validated)) {
            $url = trim((string) ($validated['qris_image_url'] ?? '')) ?: null;
            if ($url && $this->isInternalBusinessMediaUrl($url) && $business->qris_image_data) {
                // Preserve existing uploaded QRIS photo when internal media URL is echoed back
            } else {
                if ($url && ! $this->qris->isSafeHttpUrl($url)) {
                    return $this->error('URL gambar QRIS harus menggunakan http:// atau https://.', 422);
                }
                $business->qris_image_url = $url;
                $business->qris_image_data = null;
                $business->qris_image_mime = null;
                $business->qris_image_token = null;
            }
        }

        DB::transaction(function () use ($request, $business, $validated): void {
            $locked = Business::query()->whereKey($business->id)->lockForUpdate()->firstOrFail();

            if (array_key_exists('initial_capital', $validated)) {
                $nextCapital = round((float) $validated['initial_capital'], 2);
                $prevCapital = round((float) $locked->initial_capital, 2);
                $delta = round($nextCapital - $prevCapital, 2);

                if ($delta !== 0.0) {
                    $nextCash = round((float) $locked->cash_balance + $delta, 2);
                    if ($nextCash < 0) {
                        abort(422, 'Modal awal tidak dapat diturunkan melebihi sisa kas usaha yang tersedia saat ini.');
                    }
                    $locked->initial_capital = $nextCapital;
                    $locked->cash_balance = $nextCash;

                    $entry = BusinessLedgerEntry::query()
                        ->where('business_id', $locked->id)
                        ->where('type', 'capital_in')
                        ->where('category', 'Modal Awal')
                        ->whereNull('linked_transaction_id')
                        ->first();

                    if ($entry) {
                        if ($nextCapital === 0.0) {
                            $entry->delete();
                        } else {
                            $entry->update([
                                'amount' => $nextCapital,
                                'notes' => 'Modal awal '.($validated['name'] ?? $locked->name).' (diatur ulang)',
                            ]);
                        }
                    } elseif ($nextCapital > 0 && $prevCapital === 0.0) {
                        BusinessLedgerEntry::query()->create([
                            'business_id' => $locked->id,
                            'user_id' => $request->user()->id,
                            'type' => 'capital_in',
                            'amount' => $nextCapital,
                            'entry_date' => now()->toDateString(),
                            'category' => 'Modal Awal',
                            'notes' => 'Modal awal '.($validated['name'] ?? $locked->name),
                        ]);
                    }
                }
            }

            $locked->fill(collect($validated)->only([
                'name', 'category', 'description', 'qris_merchant_name', 'qris_static_payload', 'is_active',
            ])->all());

            $locked->qris_image_url = $business->qris_image_url;
            $locked->qris_image_data = $business->qris_image_data;
            $locked->qris_image_mime = $business->qris_image_mime;
            $locked->qris_image_token = $business->qris_image_token;
            $locked->save();
        });

        return $this->success(
            'Profil usaha & pengaturan modal berhasil diperbarui',
            $this->pos->serializeBusiness($business->fresh('user'), (int) now()->month, (int) now()->year)
        );
    }

    public function destroy(Request $request, Business $business): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $business->update(['is_active' => false]);

        return $this->success('Usaha berhasil dinonaktifkan');
    }

    public function products(Request $request, Business $business): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $products = BusinessProduct::query()
            ->where('business_id', $business->id)
            ->orderByDesc('id')
            ->get()
            ->map(fn (BusinessProduct $p) => $this->pos->serializeProduct($p))
            ->values();

        return $this->success('Daftar produk POS berhasil dimuat', $products);
    }

    public function storeProduct(Request $request, Business $business): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:160'],
            'sku' => ['nullable', 'string', 'max:64'],
            'category' => ['nullable', 'string', 'max:80'],
            'selling_price' => ['required', 'numeric', 'gt:0'],
            'cost_price' => ['nullable', 'numeric', 'min:0'],
            'stock' => ['nullable', 'integer', 'min:0'],
            'low_stock_threshold' => ['nullable', 'integer', 'min:0'],
            'track_stock' => ['sometimes', 'boolean'],
            'image_url' => ['nullable', 'string', 'max:1000'],
            'image_base64' => ['nullable', 'string'],
            'image_mime' => ['nullable', 'string', 'max:60'],
        ]);

        $imageUrl = null;
        $imageData = null;
        $imageMime = null;
        $imageToken = null;

        if (! empty($validated['image_base64']) && ! empty($validated['image_mime'])) {
            $parsed = $this->validateBase64Image($validated['image_base64'], $validated['image_mime']);
            $imageData = $parsed['base64'];
            $imageMime = $parsed['mime'];
            $imageToken = Str::random(32);
        } elseif (! empty($validated['image_url'])) {
            if (! $this->qris->isSafeHttpUrl($validated['image_url'])) {
                return $this->error('URL gambar produk harus berupa link http:// atau https://.', 422);
            }
            $imageUrl = trim($validated['image_url']);
        }

        $product = BusinessProduct::query()->create([
            'business_id' => $business->id,
            'user_id' => $request->user()->id,
            'sku' => isset($validated['sku']) ? (trim((string) $validated['sku']) ?: null) : null,
            'name' => trim($validated['name']),
            'category' => trim((string) ($validated['category'] ?? 'Umum')) ?: 'Umum',
            'selling_price' => $validated['selling_price'],
            'cost_price' => $validated['cost_price'] ?? 0,
            'stock' => $validated['stock'] ?? 0,
            'low_stock_threshold' => $validated['low_stock_threshold'] ?? 5,
            'track_stock' => $validated['track_stock'] ?? true,
            'image_url' => $imageUrl,
            'image_data' => $imageData,
            'image_mime' => $imageMime,
            'image_token' => $imageToken,
            'is_active' => true,
        ]);

        return $this->success('Produk POS berhasil ditambahkan', $this->pos->serializeProduct($product), 201);
    }

    public function updateProduct(Request $request, Business $business, BusinessProduct $product): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id || (int) $product->business_id !== (int) $business->id) {
            return $this->error('Akses ditolak.', 403);
        }

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'min:2', 'max:160'],
            'sku' => ['nullable', 'string', 'max:64'],
            'category' => ['sometimes', 'string', 'max:80'],
            'selling_price' => ['sometimes', 'numeric', 'gt:0'],
            'cost_price' => ['sometimes', 'numeric', 'min:0'],
            'stock' => ['sometimes', 'integer', 'min:0'],
            'low_stock_threshold' => ['sometimes', 'integer', 'min:0'],
            'track_stock' => ['sometimes', 'boolean'],
            'image_url' => ['nullable', 'string', 'max:1000'],
            'image_base64' => ['nullable', 'string'],
            'image_mime' => ['nullable', 'string', 'max:60'],
            'clear_image' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
        ]);

        if (! empty($validated['clear_image'])) {
            $product->image_url = null;
            $product->image_data = null;
            $product->image_mime = null;
            $product->image_token = null;
        } elseif (! empty($validated['image_base64']) && ! empty($validated['image_mime'])) {
            $parsed = $this->validateBase64Image($validated['image_base64'], $validated['image_mime']);
            $product->image_data = $parsed['base64'];
            $product->image_mime = $parsed['mime'];
            $product->image_token = Str::random(32);
            $product->image_url = null;
        } elseif (array_key_exists('image_url', $validated)) {
            $url = trim((string) ($validated['image_url'] ?? '')) ?: null;
            if ($url && $this->isInternalBusinessMediaUrl($url) && $product->image_data) {
                // Preserve existing uploaded product photo when internal media URL is echoed back
            } else {
                if ($url && ! $this->qris->isSafeHttpUrl($url)) {
                    return $this->error('URL gambar produk harus berupa link http:// atau https://.', 422);
                }
                $product->image_url = $url;
                $product->image_data = null;
                $product->image_mime = null;
                $product->image_token = null;
            }
        }

        $product->fill(collect($validated)->only([
            'name', 'sku', 'category', 'selling_price', 'cost_price', 'stock',
            'low_stock_threshold', 'track_stock', 'is_active',
        ])->all());
        $product->save();

        return $this->success('Produk POS berhasil diperbarui', $this->pos->serializeProduct($product));
    }

    public function destroyProduct(Request $request, Business $business, BusinessProduct $product): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id || (int) $product->business_id !== (int) $business->id) {
            return $this->error('Akses ditolak.', 403);
        }

        $product->delete();

        return $this->success('Produk POS berhasil dihapus');
    }

    public function orders(Request $request, Business $business): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $status = $request->query('status', 'all');
        $orders = PosOrder::query()
            ->with(['business', 'user', 'items'])
            ->where('business_id', $business->id)
            ->when($status !== 'all', fn ($q) => $q->where('payment_status', $status))
            ->orderByDesc('id')
            ->get()
            ->map(fn (PosOrder $o) => $this->pos->serializeOrder($o))
            ->values();

        return $this->success('Riwayat order POS berhasil dimuat', $orders);
    }

    public function storeOrder(Request $request, Business $business): JsonResponse
    {
        $validated = $request->validate([
            'items' => ['required', 'array', 'min:1'],
            'items.*.product_id' => ['required', 'integer'],
            'items.*.quantity' => ['required', 'integer', 'min:1'],
            'payment_method' => ['required', Rule::in(['cash', 'qris', 'transfer'])],
            'customer_name' => ['nullable', 'string', 'max:120'],
            'discount_amount' => ['nullable', 'numeric', 'min:0'],
            'tax_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'paid_amount' => ['nullable', 'numeric', 'min:0'],
            'notes' => ['nullable', 'string', 'max:500'],
            'idempotency_key' => ['nullable', 'string', 'max:100'],
        ]);
        $validated['idempotency_key'] = $request->header('X-Idempotency-Key') ?: ($validated['idempotency_key'] ?? null);

        $result = $this->pos->createOrder($request->user(), $business, $validated);
        $order = $this->pos->serializeOrder($result['order']);

        return $this->success(
            $order['payment_status'] === 'pending'
                ? 'Tagihan QRIS berhasil dibuat. Silakan scan & konfirmasi pembayaran.'
                : 'Transaksi POS berhasil diselesaikan.',
            $order,
            $result['deduplicated'] ? 200 : 201
        );
    }

    public function showOrder(Request $request, Business $business, PosOrder $order): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id || (int) $order->business_id !== (int) $business->id) {
            return $this->error('Akses ditolak.', 403);
        }

        return $this->success('Detail order POS berhasil dimuat', $this->pos->serializeOrder($order));
    }

    public function confirmOrderPayment(Request $request, Business $business, PosOrder $order): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id || (int) $order->business_id !== (int) $business->id) {
            return $this->error('Akses ditolak.', 403);
        }

        $confirmedBy = trim((string) $request->input('confirmed_by', 'Konfirmasi Kasir QRIS')) ?: 'Konfirmasi Kasir QRIS';
        $result = $this->pos->confirmPayment($order, $confirmedBy);

        return $this->success(
            $result['already_paid']
                ? 'Pembayaran order ini sudah terkonfirmasi sebelumnya.'
                : 'Pembayaran QRIS berhasil dikonfirmasi dan saldo usaha diperbarui.',
            $this->pos->serializeOrder($result['order'])
        );
    }

    public function cancelOrder(Request $request, Business $business, PosOrder $order): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id || (int) $order->business_id !== (int) $business->id) {
            return $this->error('Akses ditolak.', 403);
        }

        if ($order->payment_status === 'paid') {
            return $this->error('Order yang sudah lunas tidak dapat dibatalkan.', 422);
        }

        $order->update(['payment_status' => 'cancelled']);

        return $this->success('Order POS dibatalkan.', $this->pos->serializeOrder($order->fresh()));
    }

    public function ledger(Request $request, Business $business): JsonResponse
    {
        if ((int) $business->user_id !== (int) $request->user()->id) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $entries = BusinessLedgerEntry::query()
            ->with(['user', 'targetAccount'])
            ->where('business_id', $business->id)
            ->orderByDesc('entry_date')
            ->orderByDesc('id')
            ->get()
            ->map(fn (BusinessLedgerEntry $e) => $this->pos->serializeLedgerEntry($e))
            ->values();

        return $this->success('Buku kas usaha berhasil dimuat', $entries);
    }

    public function storeLedgerEntry(Request $request, Business $business): JsonResponse
    {
        $validated = $request->validate([
            'type' => ['required', Rule::in(['capital_in', 'expense', 'profit_withdrawal'])],
            'amount' => ['required', 'numeric', 'gt:0'],
            'entry_date' => ['required', 'date'],
            'category' => ['required', 'string', 'max:100'],
            'notes' => ['nullable', 'string', 'max:500'],
            'account_id' => ['nullable', 'integer', 'exists:accounts,id'],
        ]);

        $res = $this->pos->recordLedgerEntry($request->user(), $business, $validated);

        return $this->success('Catatan kas usaha berhasil disimpan', [
            'entry' => $this->pos->serializeLedgerEntry($res['entry']),
            'business' => $this->pos->serializeBusiness($res['business'], (int) now()->month, (int) now()->year),
        ], 201);
    }

    public function productImage(BusinessProduct $product, string $token): Response
    {
        if (! $product->image_token || ! hash_equals($product->image_token, $token) || ! $product->image_data || ! $product->image_mime) {
            abort(404);
        }

        $binary = base64_decode($product->image_data, true);
        if ($binary === false) {
            abort(404);
        }

        return response($binary, 200, [
            'Content-Type' => $product->image_mime,
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'public, max-age=86400',
        ]);
    }

    public function businessQrisImage(Business $business, string $token): Response
    {
        if (! $business->qris_image_token || ! hash_equals($business->qris_image_token, $token) || ! $business->qris_image_data || ! $business->qris_image_mime) {
            abort(404);
        }

        $binary = base64_decode($business->qris_image_data, true);
        if ($binary === false) {
            abort(404);
        }

        return response($binary, 200, [
            'Content-Type' => $business->qris_image_mime,
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'public, max-age=86400',
        ]);
    }

    public function qrisWebhook(Request $request): JsonResponse
    {
        $midtransKey = trim((string) config('services.midtrans.server_key', ''));
        $xenditToken = trim((string) config('services.xendit.callback_token', ''));
        $customSecret = trim((string) config('services.qris.webhook_secret', ''));

        if ($midtransKey === '' && $xenditToken === '' && $customSecret === '') {
            return $this->error('Webhook QRIS belum dikonfigurasi di server.', 503);
        }

        $verified = false;
        $reference = '';
        $providerLabel = 'Webhook QRIS';
        $isPaidEvent = false;
        $webhookAmount = null;

        if ($midtransKey !== '' && $request->filled('signature_key')) {
            $orderId = (string) $request->input('order_id', '');
            $statusCode = (string) $request->input('status_code', '');
            $grossAmount = (string) $request->input('gross_amount', '');
            $expected = hash('sha512', $orderId.$statusCode.$grossAmount.$midtransKey);
            if (hash_equals($expected, (string) $request->input('signature_key'))) {
                $verified = true;
                $reference = $orderId;
                $providerLabel = 'Webhook Midtrans';
                $isPaidEvent = in_array((string) $request->input('transaction_status', ''), ['settlement', 'capture'], true);
                if (is_numeric($grossAmount)) {
                    $webhookAmount = (float) $grossAmount;
                }
            }
        } elseif ($xenditToken !== '' && $request->hasHeader('x-callback-token')) {
            if (hash_equals($xenditToken, (string) $request->header('x-callback-token'))) {
                $verified = true;
                $reference = (string) $request->input('external_id', '');
                $providerLabel = 'Webhook Xendit';
                $isPaidEvent = in_array(strtoupper((string) $request->input('status', '')), ['SUCCEEDED', 'COMPLETED', 'PAID'], true);
                $rawAmount = $request->input('paid_amount') ?? $request->input('amount');
                if (is_numeric($rawAmount)) {
                    $webhookAmount = (float) $rawAmount;
                }
            }
        } elseif ($customSecret !== '' && $request->hasHeader('x-qris-webhook-secret')) {
            if (hash_equals($customSecret, (string) $request->header('x-qris-webhook-secret'))) {
                $verified = true;
                $reference = (string) ($request->input('order_code') ?: $request->input('qris_reference', ''));
                $providerLabel = 'Webhook QRIS';
                $isPaidEvent = strtolower((string) $request->input('status', 'paid')) === 'paid';
                $rawAmount = $request->input('amount') ?? $request->input('total_amount');
                if (is_numeric($rawAmount)) {
                    $webhookAmount = (float) $rawAmount;
                }
            }
        }

        if (! $verified) {
            return $this->error('Signature webhook tidak valid.', 401);
        }
        if (! $isPaidEvent || $reference === '') {
            return $this->success('Notifikasi webhook diterima', ['processed' => false]);
        }

        $order = PosOrder::query()
            ->where('order_code', $reference)
            ->orWhere('qris_reference', $reference)
            ->first();

        if (! $order) {
            return $this->error('Referensi order QRIS tidak ditemukan.', 404);
        }

        if ($webhookAmount !== null && abs((float) $order->total_amount - $webhookAmount) > 0.01) {
            return $this->error('Nominal pembayaran webhook tidak sesuai dengan total order.', 422);
        }

        $result = $this->pos->confirmPayment($order, $providerLabel);

        return $this->success('Pembayaran QRIS terkonfirmasi via webhook', $this->pos->serializeOrder($result['order']));
    }

    private function validateBase64Image(string $rawContent, string $mimeType): array
    {
        if (! in_array($mimeType, ['image/jpeg', 'image/png', 'image/webp'], true)) {
            abort(422, 'Format gambar harus JPG, PNG, atau WEBP.');
        }
        $stripped = str_contains($rawContent, ',') ? explode(',', $rawContent, 2)[1] : $rawContent;
        $binary = base64_decode($stripped, true);
        if ($binary === false || strlen($binary) > 1_500_000) {
            abort(422, 'Ukuran gambar tidak valid atau melebihi batas 1,5 MB.');
        }

        return ['base64' => $stripped, 'mime' => $mimeType];
    }

    private function isInternalBusinessMediaUrl(?string $url): bool
    {
        if (! $url) {
            return false;
        }
        $trimmed = trim($url);
        if ($trimmed === '' || str_contains($trimmed, '..')) {
            return false;
        }
        if (str_starts_with($trimmed, '/api/v1/business-media/')) {
            return true;
        }
        $path = parse_url($trimmed, PHP_URL_PATH);

        return is_string($path) && str_starts_with($path, '/api/v1/business-media/');
    }
}
