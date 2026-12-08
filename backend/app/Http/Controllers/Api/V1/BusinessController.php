<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\Business;
use App\Models\BusinessAuditLog;
use App\Models\BusinessCategory;
use App\Models\BusinessLedgerEntry;
use App\Models\BusinessProduct;
use App\Models\BusinessProductVariant;
use App\Models\BusinessStockMovement;
use App\Models\BusinessUnit;
use App\Models\PosOrder;
use App\Services\BusinessPosService;
use App\Services\PosMath;
use App\Services\PosSyncCursor;
use App\Services\QrisService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class BusinessController extends ApiController
{
    private const MAX_QRIS_IMAGE_BYTES = 2_097_152; // 2 MB

    private const MAX_PRODUCT_IMAGE_BYTES = 524_288; // 512 KB

    public function __construct(
        private readonly BusinessPosService $pos,
        private readonly QrisService $qris,
    ) {}

    public function index(Request $request): JsonResponse
    {
        $month = (int) $request->integer('month', (int) now()->month);
        $year = (int) $request->integer('year', (int) now()->year);

        $businesses = $this->pos->accessibleBusinessesQuery($request->user())
            ->with('user')
            ->orderByDesc('id')
            ->get()
            ->filter(fn (Business $b) => $this->pos->canViewBusiness($request->user(), $b))
            ->map(fn (Business $b) => $this->pos->serializeBusiness($b, $month, $year, $request->user()))
            ->values();

        return $this->success('Daftar usaha berhasil dimuat', $businesses);
    }

    public function store(Request $request): JsonResponse
    {
        if (! $this->pos->canCreateBusiness($request->user())) {
            return $this->error('Role Viewer tidak diizinkan membuat unit usaha baru.', 403);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:150'],
            'category' => ['nullable', 'string', 'max:80'],
            'description' => ['nullable', 'string', 'max:1000'],
            'initial_capital' => ['nullable', 'numeric', 'min:0'],
            'source_account_id' => ['nullable', 'integer', 'exists:accounts,id'],
            'qris_merchant_name' => ['nullable', 'string', 'max:80'],
            'qris_static_payload' => ['nullable', 'string', 'max:1024'],
            'tax_enabled' => ['sometimes', 'boolean'],
            'tax_rate' => ['nullable'],
            'tax_inclusive' => ['sometimes', 'boolean'],
        ]);

        $business = $this->pos->createBusiness($request->user(), $validated);

        return $this->success(
            'Usaha baru berhasil ditambahkan',
            $this->pos->serializeBusiness($business, (int) now()->month, (int) now()->year, $request->user()),
            201
        );
    }

    public function show(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $month = (int) $request->integer('month', (int) now()->month);
        $year = (int) $request->integer('year', (int) now()->year);

        return $this->success(
            'Detail usaha berhasil dimuat',
            $this->pos->serializeBusiness($business->load('user'), $month, $year, $request->user())
        );
    }

    public function update(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business) || ! $this->pos->canEditBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki izin untuk mengubah data usaha ini.', 403);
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
            'qris_image' => ['nullable', 'file'],
            'clear_qris_image' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
            'tax_enabled' => ['sometimes', 'boolean'],
            'tax_rate' => ['sometimes', 'nullable'],
            'tax_inclusive' => ['sometimes', 'boolean'],
        ]);

        $changes = [];
        if (array_key_exists('name', $validated) && trim((string) $validated['name']) !== $business->name) {
            $changes[] = ['field' => 'name', 'label' => 'Nama Usaha', 'from' => $business->name, 'to' => trim((string) $validated['name'])];
        }
        if (array_key_exists('category', $validated) && trim((string) $validated['category']) !== $business->category) {
            $changes[] = ['field' => 'category', 'label' => 'Kategori', 'from' => $business->category, 'to' => trim((string) $validated['category'])];
        }
        if (array_key_exists('description', $validated) && ($validated['description'] ?: null) !== $business->description) {
            $changes[] = ['field' => 'description', 'label' => 'Deskripsi', 'from' => $business->description ?? 'Kosong', 'to' => ($validated['description'] ?: 'Kosong')];
        }
        if (array_key_exists('qris_merchant_name', $validated) && ($validated['qris_merchant_name'] ?: null) !== $business->qris_merchant_name) {
            $changes[] = ['field' => 'qris_merchant_name', 'label' => 'Nama Merchant QRIS', 'from' => $business->qris_merchant_name ?? 'Kosong', 'to' => ($validated['qris_merchant_name'] ?: 'Kosong')];
        }
        if (array_key_exists('qris_static_payload', $validated) && ($validated['qris_static_payload'] ?: null) !== $business->qris_static_payload) {
            $changes[] = ['field' => 'qris_static_payload', 'label' => 'Payload QRIS Statis', 'from' => $business->qris_static_payload ? 'Terisi' : 'Kosong', 'to' => $validated['qris_static_payload'] ? 'Diperbarui' : 'Dihapus'];
        }

        $nextTaxEnabled = array_key_exists('tax_enabled', $validated) ? (bool) $validated['tax_enabled'] : (bool) $business->tax_enabled;
        $nextTaxInclusive = array_key_exists('tax_inclusive', $validated) ? (bool) $validated['tax_inclusive'] : (bool) $business->tax_inclusive;
        $nextTaxRate = $request->exists('tax_rate')
            ? ($validated['tax_rate'] === null || $validated['tax_rate'] === ''
                ? 0.0
                : PosMath::parseDecimal($validated['tax_rate'], 'tax_rate', 2, false, 100.0))
            : round((float) $business->tax_rate, 2);

        if ($nextTaxEnabled !== (bool) $business->tax_enabled) {
            $changes[] = ['field' => 'tax_enabled', 'label' => 'Pajak Aktif', 'from' => $business->tax_enabled ? 'Aktif' : 'Nonaktif', 'to' => $nextTaxEnabled ? 'Aktif' : 'Nonaktif'];
        }
        if (abs($nextTaxRate - round((float) $business->tax_rate, 2)) > 0.001) {
            $changes[] = ['field' => 'tax_rate', 'label' => 'Tarif Pajak', 'from' => "{$business->tax_rate}%", 'to' => "{$nextTaxRate}%"];
        }
        if ($nextTaxInclusive !== (bool) $business->tax_inclusive) {
            $changes[] = ['field' => 'tax_inclusive', 'label' => 'Pajak Termasuk Harga', 'from' => $business->tax_inclusive ? 'Termasuk' : 'Belum termasuk', 'to' => $nextTaxInclusive ? 'Termasuk' : 'Belum termasuk'];
        }

        if (! empty($validated['clear_qris_image'])) {
            if ($business->qris_image_data || $business->qris_image_url) {
                $changes[] = ['field' => 'qris_image', 'label' => 'Gambar QRIS', 'from' => 'Ada gambar', 'to' => 'Dihapus'];
            }
            $business->qris_image_url = null;
            $business->qris_image_data = null;
            $business->qris_image_mime = null;
            $business->qris_image_token = null;
        } elseif ($request->hasFile('qris_image') || ! empty($validated['qris_image_base64'])) {
            $parsed = $this->parseValidatedImageInput(
                $request->hasFile('qris_image') ? $request->file('qris_image') : null,
                $validated['qris_image_base64'] ?? null,
                ['image/png', 'image/jpeg'],
                self::MAX_QRIS_IMAGE_BYTES,
                'qris_image',
                'gambar QRIS statis'
            );
            $business->qris_image_data = $parsed['base64'];
            $business->qris_image_mime = $parsed['mime'];
            $business->qris_image_token = Str::random(32);
            $business->qris_image_url = null;
            $changes[] = ['field' => 'qris_image', 'label' => 'Gambar QRIS', 'from' => null, 'to' => 'Upload gambar QRIS baru'];
        } elseif (array_key_exists('qris_image_url', $validated)) {
            $url = trim((string) ($validated['qris_image_url'] ?? '')) ?: null;
            if ($url && $this->isInternalBusinessMediaUrl($url) && $business->qris_image_data) {
                // Preserve existing uploaded QRIS photo when internal media URL is echoed back
            } else {
                if ($url && ! $this->qris->isSafeHttpUrl($url)) {
                    return $this->error('URL gambar QRIS harus menggunakan http:// atau https://.', 422);
                }
                if ($url !== $business->qris_image_url) {
                    $changes[] = [
                        'field' => 'qris_image',
                        'label' => 'Gambar QRIS',
                        'from' => $business->qris_image_url ?: ($business->qris_image_data ? 'Foto terunggah' : 'Kosong'),
                        'to' => $url ?: 'Kosong',
                    ];
                }
                $business->qris_image_url = $url;
                $business->qris_image_data = null;
                $business->qris_image_mime = null;
                $business->qris_image_token = null;
            }
        }

        DB::transaction(function () use ($request, $business, $validated, $nextTaxEnabled, $nextTaxRate, $nextTaxInclusive, &$changes): void {
            $locked = Business::query()->whereKey($business->id)->lockForUpdate()->firstOrFail();

            if (array_key_exists('initial_capital', $validated)) {
                $nextCapital = PosMath::roundRupiah($validated['initial_capital']);
                $prevCapital = PosMath::roundRupiah($locked->initial_capital);
                $delta = $nextCapital - $prevCapital;

                if ($delta !== 0) {
                    $nextCash = PosMath::roundRupiah($locked->cash_balance) + $delta;
                    if ($nextCash < 0) {
                        abort(422, 'Modal awal tidak dapat diturunkan melebihi sisa kas usaha yang tersedia saat ini.');
                    }
                    $changes[] = [
                        'field' => 'initial_capital',
                        'label' => 'Modal Awal',
                        'from' => $this->pos->formatIDRPlain($prevCapital),
                        'to' => $this->pos->formatIDRPlain($nextCapital),
                    ];
                    $locked->initial_capital = $nextCapital;
                    $locked->cash_balance = $nextCash;

                    $entry = BusinessLedgerEntry::query()
                        ->where('business_id', $locked->id)
                        ->where('type', 'capital_in')
                        ->where('category', 'Modal Awal')
                        ->whereNull('linked_transaction_id')
                        ->first();

                    if ($entry) {
                        if ($nextCapital === 0) {
                            $entry->delete();
                        } else {
                            $entry->update([
                                'amount' => $nextCapital,
                                'notes' => 'Modal awal '.($validated['name'] ?? $locked->name).' (diatur ulang)',
                            ]);
                        }
                    } elseif ($nextCapital > 0 && $prevCapital === 0) {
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

            $locked->tax_enabled = $nextTaxEnabled;
            $locked->tax_rate = $nextTaxRate;
            $locked->tax_inclusive = $nextTaxInclusive;

            $locked->qris_image_url = $business->qris_image_url;
            $locked->qris_image_data = $business->qris_image_data;
            $locked->qris_image_mime = $business->qris_image_mime;
            $locked->qris_image_token = $business->qris_image_token;
            $locked->save();

            if (! empty($changes)) {
                $labels = collect($changes)->pluck('label')->implode(', ');
                $this->pos->recordAuditLog(
                    $locked,
                    $request->user(),
                    'business_updated',
                    'business',
                    $locked->id,
                    "Memperbarui profil/pengaturan usaha ({$labels})",
                    $changes
                );
            }
        });

        return $this->success(
            'Profil usaha & pengaturan modal berhasil diperbarui',
            $this->pos->serializeBusiness($business->fresh('user'), (int) now()->month, (int) now()->year, $request->user())
        );
    }

    public function uploadQrisImage(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business) || ! $this->pos->canEditBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki izin untuk mengunggah gambar QRIS usaha ini.', 403);
        }

        $file = $request->file('qris_image') ?? $request->file('image');
        $rawBase64 = $request->input('qris_image_base64') ?? $request->input('image_base64');

        if (! $file && empty($rawBase64)) {
            throw ValidationException::withMessages([
                'qris_image' => ['File gambar QRIS statis (PNG atau JPG maksimal 2 MB) wajib diunggah.'],
            ]);
        }

        $parsed = $this->parseValidatedImageInput(
            $file,
            is_string($rawBase64) ? $rawBase64 : null,
            ['image/png', 'image/jpeg'],
            self::MAX_QRIS_IMAGE_BYTES,
            'qris_image',
            'gambar QRIS statis'
        );

        $business->qris_image_data = $parsed['base64'];
        $business->qris_image_mime = $parsed['mime'];
        $business->qris_image_token = Str::random(32);
        $business->qris_image_url = null;
        $business->save();

        $this->pos->recordAuditLog(
            $business,
            $request->user(),
            'business_updated',
            'business',
            $business->id,
            'Mengunggah gambar QRIS statis baru',
            [['field' => 'qris_image', 'label' => 'Gambar QRIS Statis', 'from' => null, 'to' => $parsed['mime']]]
        );

        return $this->success(
            'Gambar QRIS statis berhasil diunggah',
            $this->pos->serializeBusiness($business->fresh('user'), (int) now()->month, (int) now()->year, $request->user())
        );
    }

    public function destroy(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business) || ! $this->pos->canEditBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki izin untuk menghapus usaha ini.', 403);
        }

        $this->pos->notifyBusinessDeleted($business, $request->user());
        $business->delete();

        return $this->success('Usaha berhasil dihapus permanen');
    }

    // ------------------------------------------------------------------
    // Per-Business Categories
    // ------------------------------------------------------------------
    public function categories(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $categories = BusinessCategory::query()
            ->where('business_id', $business->id)
            ->orderBy('name')
            ->get()
            ->map(fn (BusinessCategory $c) => $this->pos->serializeCategory($c))
            ->values();

        return $this->success('Kategori produk usaha berhasil dimuat', $categories);
    }

    public function storeCategory(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business) || ! $this->pos->canEditBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki izin untuk menambah kategori usaha ini.', 403);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'min:1', 'max:80'],
        ]);

        $name = trim($validated['name']);
        $exists = BusinessCategory::query()
            ->where('business_id', $business->id)
            ->whereRaw('LOWER(name) = ?', [mb_strtolower($name)])
            ->exists();

        if ($exists) {
            throw ValidationException::withMessages(['name' => ['Nama kategori sudah terdaftar pada usaha ini.']]);
        }

        $category = BusinessCategory::query()->create([
            'business_id' => $business->id,
            'name' => $name,
        ]);

        return $this->success('Kategori produk berhasil ditambahkan', $this->pos->serializeCategory($category), 201);
    }

    public function updateCategory(Request $request, Business $business, BusinessCategory $category): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $category->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'min:1', 'max:80'],
        ]);

        $name = trim($validated['name']);
        $exists = BusinessCategory::query()
            ->where('business_id', $business->id)
            ->where('id', '!=', $category->id)
            ->whereRaw('LOWER(name) = ?', [mb_strtolower($name)])
            ->exists();

        if ($exists) {
            throw ValidationException::withMessages(['name' => ['Nama kategori sudah terdaftar pada usaha ini.']]);
        }

        DB::transaction(function () use ($category, $name): void {
            $category->name = $name;
            $category->save();

            BusinessProduct::query()
                ->where('business_category_id', $category->id)
                ->get()
                ->each(function (BusinessProduct $prod) use ($name): void {
                    $prod->category = $name;
                    $prod->save();
                });
        });

        return $this->success('Kategori produk berhasil diperbarui', $this->pos->serializeCategory($category->fresh()));
    }

    public function destroyCategory(Request $request, Business $business, BusinessCategory $category): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $category->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        $category->delete();

        return $this->success('Kategori produk berhasil dihapus');
    }

    // ------------------------------------------------------------------
    // Per-Business Units
    // ------------------------------------------------------------------
    public function units(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $units = BusinessUnit::query()
            ->where('business_id', $business->id)
            ->orderBy('name')
            ->get()
            ->map(fn (BusinessUnit $u) => $this->pos->serializeUnit($u))
            ->values();

        return $this->success('Satuan produk usaha berhasil dimuat', $units);
    }

    public function storeUnit(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business) || ! $this->pos->canEditBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki izin untuk menambah satuan usaha ini.', 403);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'min:1', 'max:60'],
            'allow_decimal' => ['sometimes', 'boolean'],
        ]);

        $name = trim($validated['name']);
        $exists = BusinessUnit::query()
            ->where('business_id', $business->id)
            ->whereRaw('LOWER(name) = ?', [mb_strtolower($name)])
            ->exists();

        if ($exists) {
            throw ValidationException::withMessages(['name' => ['Nama satuan sudah terdaftar pada usaha ini.']]);
        }

        $unit = BusinessUnit::query()->create([
            'business_id' => $business->id,
            'name' => $name,
            'allow_decimal' => (bool) ($validated['allow_decimal'] ?? true),
        ]);

        return $this->success('Satuan produk berhasil ditambahkan', $this->pos->serializeUnit($unit), 201);
    }

    public function updateUnit(Request $request, Business $business, BusinessUnit $unit): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $unit->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'min:1', 'max:60'],
            'allow_decimal' => ['sometimes', 'boolean'],
        ]);

        if (array_key_exists('name', $validated)) {
            $name = trim($validated['name']);
            $exists = BusinessUnit::query()
                ->where('business_id', $business->id)
                ->where('id', '!=', $unit->id)
                ->whereRaw('LOWER(name) = ?', [mb_strtolower($name)])
                ->exists();

            if ($exists) {
                throw ValidationException::withMessages(['name' => ['Nama satuan sudah terdaftar pada usaha ini.']]);
            }
            $unit->name = $name;
        }

        if (array_key_exists('allow_decimal', $validated)) {
            $unit->allow_decimal = (bool) $validated['allow_decimal'];
        }

        $unit->save();

        return $this->success('Satuan produk berhasil diperbarui', $this->pos->serializeUnit($unit));
    }

    public function destroyUnit(Request $request, Business $business, BusinessUnit $unit): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $unit->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        $unit->delete();

        return $this->success('Satuan produk berhasil dihapus');
    }

    // ------------------------------------------------------------------
    // Products CRUD (decimal stock via ledger only, barcode unique, JPG/WEBP <= 512 KB)
    // ------------------------------------------------------------------
    public function products(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $products = BusinessProduct::query()
            ->with(['businessCategory', 'businessUnit', 'variants'])
            ->where('business_id', $business->id)
            ->orderByDesc('id')
            ->get()
            ->map(fn (BusinessProduct $p) => $this->pos->serializeProduct($p))
            ->values();

        return $this->success('Daftar produk POS berhasil dimuat', $products);
    }

    public function storeProduct(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business) || ! $this->pos->canEditBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki izin untuk menambah produk pada usaha ini.', 403);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:160'],
            'product_type' => ['sometimes', Rule::in(['barang', 'jasa'])],
            'sku' => ['nullable', 'string', 'max:64'],
            'barcode' => ['nullable', 'string', 'max:120'],
            'category' => ['nullable', 'string', 'max:80'],
            'business_category_id' => ['nullable', 'integer'],
            'business_unit_id' => ['nullable', 'integer'],
            'selling_price' => ['required', 'numeric', 'gt:0'],
            'cost_price' => ['nullable', 'numeric', 'min:0'],
            'stock' => ['nullable'],
            'low_stock_threshold' => ['nullable'],
            'track_stock' => ['sometimes', 'boolean'],
            'image_url' => ['nullable', 'string', 'max:1000'],
            'image_base64' => ['nullable', 'string'],
            'image_mime' => ['nullable', 'string', 'max:60'],
            'image' => ['nullable', 'file'],
        ]);

        $productType = $validated['product_type'] ?? 'barang';
        $trackStock = $productType === 'jasa' ? false : (bool) ($validated['track_stock'] ?? true);

        $sellingPrice = PosMath::roundRupiah($validated['selling_price']);
        if ($sellingPrice <= 0) {
            throw ValidationException::withMessages(['selling_price' => ['Harga jual harus lebih besar dari Rp0.']]);
        }
        $costPrice = PosMath::roundRupiah($validated['cost_price'] ?? 0);

        $initialStock = PosMath::parseOptionalDecimal($validated['stock'] ?? null, 'stock', 3, false);
        $lowStockThreshold = PosMath::parseOptionalDecimal($validated['low_stock_threshold'] ?? null, 'low_stock_threshold', 3, false);
        if (! $request->exists('low_stock_threshold')) {
            $lowStockThreshold = 5.0;
        }

        $unit = $this->pos->resolveBusinessUnit(
            $business,
            isset($validated['business_unit_id']) ? (int) $validated['business_unit_id'] : null
        );
        if ($unit && ! $unit->allow_decimal) {
            if ($trackStock && $initialStock > 0 && ! PosMath::isWholeNumber($initialStock)) {
                throw ValidationException::withMessages([
                    'stock' => ["Satuan \"{$unit->name}\" tidak mengizinkan stok awal desimal."],
                ]);
            }
            if (! PosMath::isWholeNumber($lowStockThreshold)) {
                throw ValidationException::withMessages([
                    'low_stock_threshold' => ["Satuan \"{$unit->name}\" tidak mengizinkan batas stok minimum desimal."],
                ]);
            }
        }

        $category = $this->pos->resolveOrCreateBusinessCategory(
            $business,
            isset($validated['business_category_id']) ? (int) $validated['business_category_id'] : null,
            $validated['category'] ?? null
        );

        $barcode = $this->pos->assertBarcodeUniqueForBusiness($business->id, $validated['barcode'] ?? null);

        $imageUrl = null;
        $imageData = null;
        $imageMime = null;
        $imageToken = null;

        if ($request->hasFile('image') || ! empty($validated['image_base64'])) {
            $parsed = $this->parseValidatedImageInput(
                $request->hasFile('image') ? $request->file('image') : null,
                $validated['image_base64'] ?? null,
                ['image/jpeg', 'image/webp'],
                self::MAX_PRODUCT_IMAGE_BYTES,
                'image',
                'foto produk'
            );
            $imageData = $parsed['base64'];
            $imageMime = $parsed['mime'];
            $imageToken = Str::random(32);
        } elseif (! empty($validated['image_url'])) {
            if (! $this->qris->isSafeHttpUrl($validated['image_url'])) {
                return $this->error('URL gambar produk harus berupa link http:// atau https://.', 422);
            }
            $imageUrl = trim($validated['image_url']);
        }

        $product = DB::transaction(function () use (
            $request,
            $business,
            $validated,
            $productType,
            $trackStock,
            $sellingPrice,
            $costPrice,
            $initialStock,
            $lowStockThreshold,
            $unit,
            $category,
            $barcode,
            $imageUrl,
            $imageData,
            $imageMime,
            $imageToken
        ) {
            $product = BusinessProduct::query()->create([
                'business_id' => $business->id,
                'user_id' => $request->user()->id,
                'product_type' => $productType,
                'sku' => isset($validated['sku']) ? (trim((string) $validated['sku']) ?: null) : null,
                'barcode' => $barcode,
                'name' => trim($validated['name']),
                'category' => $category->name,
                'business_category_id' => $category->id,
                'business_unit_id' => $unit?->id,
                'selling_price' => $sellingPrice,
                'cost_price' => $costPrice,
                'stock' => 0,
                'low_stock_threshold' => $lowStockThreshold,
                'track_stock' => $trackStock,
                'image_url' => $imageUrl,
                'image_data' => $imageData,
                'image_mime' => $imageMime,
                'image_token' => $imageToken,
                'is_active' => true,
            ]);

            if ($trackStock && $initialStock > 0) {
                $this->pos->recordStockMovement(
                    $business,
                    $product,
                    null,
                    'masuk',
                    $initialStock,
                    $request->user(),
                    null,
                    'Stok awal produk'
                );
            }

            $stockText = $trackStock ? (string) $initialStock : 'Tanpa batas';
            $this->pos->recordAuditLog(
                $business,
                $request->user(),
                'product_created',
                'product',
                $product->id,
                "Menambahkan produk \"{$product->name}\" (Harga {$this->pos->formatIDRPlain($product->selling_price)}, Stok {$stockText})",
                [
                    ['field' => 'name', 'label' => 'Produk', 'from' => null, 'to' => $product->name],
                    ['field' => 'selling_price', 'label' => 'Harga Jual', 'from' => null, 'to' => $this->pos->formatIDRPlain($product->selling_price)],
                    ['field' => 'stock', 'label' => 'Stok Awal', 'from' => null, 'to' => $stockText],
                ]
            );

            return $product->fresh(['businessCategory', 'businessUnit', 'variants']);
        });

        return $this->success('Produk POS berhasil ditambahkan', $this->pos->serializeProduct($product), 201);
    }

    public function updateProduct(Request $request, Business $business, BusinessProduct $product): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $product->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        // Direct stock editing is forbidden — all stock changes must go through stock movements.
        if ($request->exists('stock')) {
            return $this->error('Saldo stok tidak dapat diedit langsung. Gunakan buku mutasi stok (masuk atau penyesuaian).', 422);
        }

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'min:2', 'max:160'],
            'product_type' => ['sometimes', Rule::in(['barang', 'jasa'])],
            'sku' => ['nullable', 'string', 'max:64'],
            'barcode' => ['nullable', 'string', 'max:120'],
            'category' => ['sometimes', 'string', 'max:80'],
            'business_category_id' => ['sometimes', 'nullable', 'integer'],
            'business_unit_id' => ['sometimes', 'nullable', 'integer'],
            'selling_price' => ['sometimes', 'numeric', 'gt:0'],
            'cost_price' => ['sometimes', 'numeric', 'min:0'],
            'low_stock_threshold' => ['sometimes', 'nullable'],
            'track_stock' => ['sometimes', 'boolean'],
            'image_url' => ['nullable', 'string', 'max:1000'],
            'image_base64' => ['nullable', 'string'],
            'image_mime' => ['nullable', 'string', 'max:60'],
            'image' => ['nullable', 'file'],
            'clear_image' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
        ]);

        $changes = [];
        $prevName = $product->name;

        $nextType = $validated['product_type'] ?? ($product->product_type ?: 'barang');
        $nextTrackStock = $nextType === 'jasa'
            ? false
            : (array_key_exists('track_stock', $validated) ? (bool) $validated['track_stock'] : (bool) $product->track_stock);

        if ($request->exists('business_unit_id')) {
            $unit = $this->pos->resolveBusinessUnit(
                $business,
                $validated['business_unit_id'] !== null ? (int) $validated['business_unit_id'] : null
            );
            $product->business_unit_id = $unit?->id;
        } else {
            $unit = $product->business_unit_id ? BusinessUnit::query()->find($product->business_unit_id) : null;
        }

        $nextLowStock = array_key_exists('low_stock_threshold', $validated)
            ? PosMath::parseOptionalDecimal($validated['low_stock_threshold'], 'low_stock_threshold', 3, false)
            : round((float) $product->low_stock_threshold, 3);

        if ($unit && ! $unit->allow_decimal && ! PosMath::isWholeNumber($nextLowStock)) {
            throw ValidationException::withMessages([
                'low_stock_threshold' => ["Satuan \"{$unit->name}\" tidak mengizinkan batas stok minimum desimal."],
            ]);
        }

        if ($request->exists('business_category_id') || array_key_exists('category', $validated)) {
            $category = $this->pos->resolveOrCreateBusinessCategory(
                $business,
                $request->exists('business_category_id') && $validated['business_category_id'] !== null
                    ? (int) $validated['business_category_id']
                    : null,
                $validated['category'] ?? $product->category
            );
            if ($category->name !== $product->category) {
                $changes[] = ['field' => 'category', 'label' => 'Kategori', 'from' => $product->category, 'to' => $category->name];
            }
            $product->business_category_id = $category->id;
            $product->category = $category->name;
        }

        if ($request->exists('barcode')) {
            $product->barcode = $this->pos->assertBarcodeUniqueForBusiness($business->id, $validated['barcode'] ?? null, $product->id);
        }

        if (array_key_exists('name', $validated) && trim((string) $validated['name']) !== $product->name) {
            $changes[] = ['field' => 'name', 'label' => 'Nama Produk', 'from' => $product->name, 'to' => trim((string) $validated['name'])];
            $product->name = trim((string) $validated['name']);
        }
        if (array_key_exists('sku', $validated) && (($validated['sku'] ?: null) !== $product->sku)) {
            $changes[] = ['field' => 'sku', 'label' => 'Kode SKU', 'from' => $product->sku ?? '-', 'to' => $validated['sku'] ?: '-'];
            $product->sku = trim((string) ($validated['sku'] ?? '')) ?: null;
        }
        if (array_key_exists('selling_price', $validated)) {
            $nextSelling = PosMath::roundRupiah($validated['selling_price']);
            if ($nextSelling <= 0) {
                throw ValidationException::withMessages(['selling_price' => ['Harga jual harus lebih besar dari Rp0.']]);
            }
            if ($nextSelling !== (int) $product->selling_price) {
                $changes[] = ['field' => 'selling_price', 'label' => 'Harga Jual', 'from' => $this->pos->formatIDRPlain($product->selling_price), 'to' => $this->pos->formatIDRPlain($nextSelling)];
                $product->selling_price = $nextSelling;
            }
        }
        if (array_key_exists('cost_price', $validated)) {
            $nextCost = PosMath::roundRupiah($validated['cost_price']);
            if ($nextCost !== (int) $product->cost_price) {
                $changes[] = ['field' => 'cost_price', 'label' => 'Harga Modal (HPP)', 'from' => $this->pos->formatIDRPlain($product->cost_price), 'to' => $this->pos->formatIDRPlain($nextCost)];
                $product->cost_price = $nextCost;
            }
        }
        if ($nextTrackStock !== (bool) $product->track_stock) {
            $changes[] = ['field' => 'track_stock', 'label' => 'Lacak Stok', 'from' => $product->track_stock ? 'Ya' : 'Tidak', 'to' => $nextTrackStock ? 'Ya' : 'Tidak'];
        }

        if (! empty($validated['clear_image'])) {
            if ($product->image_data || $product->image_url) {
                $changes[] = ['field' => 'image', 'label' => 'Foto Produk', 'from' => 'Ada foto', 'to' => 'Dihapus'];
            }
            $product->image_url = null;
            $product->image_data = null;
            $product->image_mime = null;
            $product->image_token = null;
        } elseif ($request->hasFile('image') || ! empty($validated['image_base64'])) {
            $parsed = $this->parseValidatedImageInput(
                $request->hasFile('image') ? $request->file('image') : null,
                $validated['image_base64'] ?? null,
                ['image/jpeg', 'image/webp'],
                self::MAX_PRODUCT_IMAGE_BYTES,
                'image',
                'foto produk'
            );
            $product->image_data = $parsed['base64'];
            $product->image_mime = $parsed['mime'];
            $product->image_token = Str::random(32);
            $product->image_url = null;
            $changes[] = ['field' => 'image', 'label' => 'Foto Produk', 'from' => null, 'to' => 'Foto baru diunggah'];
        } elseif (array_key_exists('image_url', $validated)) {
            $url = trim((string) ($validated['image_url'] ?? '')) ?: null;
            if ($url && $this->isInternalBusinessMediaUrl($url) && $product->image_data) {
                // Preserve existing uploaded product photo when internal media URL is echoed back
            } else {
                if ($url && ! $this->qris->isSafeHttpUrl($url)) {
                    return $this->error('URL gambar produk harus berupa link http:// atau https://.', 422);
                }
                if ($url !== $product->image_url) {
                    $changes[] = [
                        'field' => 'image',
                        'label' => 'Foto Produk',
                        'from' => $product->image_url ?: ($product->image_data ? 'Foto terunggah' : 'Kosong'),
                        'to' => $url ?: 'Kosong',
                    ];
                }
                $product->image_url = $url;
                $product->image_data = null;
                $product->image_mime = null;
                $product->image_token = null;
            }
        }

        $product->product_type = $nextType;
        $product->track_stock = $nextTrackStock;
        $product->low_stock_threshold = $nextLowStock;
        if (array_key_exists('is_active', $validated)) {
            $product->is_active = (bool) $validated['is_active'];
        }
        $product->save();

        if (! empty($changes)) {
            $labels = collect($changes)->pluck('label')->implode(', ');
            $this->pos->recordAuditLog(
                $business,
                $request->user(),
                'product_updated',
                'product',
                $product->id,
                "Memperbarui produk \"{$prevName}\" ({$labels})",
                $changes
            );
        }

        return $this->success('Produk POS berhasil diperbarui', $this->pos->serializeProduct($product->fresh(['businessCategory', 'businessUnit', 'variants'])));
    }

    public function destroyProduct(Request $request, Business $business, BusinessProduct $product): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $product->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        $prodId = $product->id;
        $prodName = $product->name;
        $sellingPrice = $product->selling_price;
        $stock = $this->pos->computeMovementStock($product->id, null);
        $product->delete();

        $this->pos->recordAuditLog(
            $business,
            $request->user(),
            'product_deleted',
            'product',
            $prodId,
            "Menghapus produk \"{$prodName}\" (Harga {$this->pos->formatIDRPlain($sellingPrice)}, Sisa stok {$stock})",
            [
                ['field' => 'name', 'label' => 'Produk Dihapus', 'from' => $prodName, 'to' => null],
                ['field' => 'selling_price', 'label' => 'Harga Jual', 'from' => $this->pos->formatIDRPlain($sellingPrice), 'to' => null],
            ]
        );

        return $this->success('Produk POS berhasil dihapus');
    }

    // ------------------------------------------------------------------
    // Product Variants CRUD
    // ------------------------------------------------------------------
    public function variants(Request $request, Business $business, BusinessProduct $product): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business) || (int) $product->business_id !== (int) $business->id) {
            return $this->error('Akses ditolak.', 403);
        }

        $variants = BusinessProductVariant::query()
            ->where('business_id', $business->id)
            ->where('product_id', $product->id)
            ->orderBy('id')
            ->get()
            ->map(fn (BusinessProductVariant $v) => $this->pos->serializeVariant($v))
            ->values();

        return $this->success('Daftar varian produk berhasil dimuat', $variants);
    }

    public function storeVariant(Request $request, Business $business, BusinessProduct $product): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $product->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'min:1', 'max:160'],
            'sku' => ['nullable', 'string', 'max:64'],
            'barcode' => ['nullable', 'string', 'max:120'],
            'selling_price' => ['required', 'numeric', 'gt:0'],
            'cost_price' => ['nullable', 'numeric', 'min:0'],
            'stock' => ['nullable'],
            'low_stock_threshold' => ['nullable'],
            'is_active' => ['sometimes', 'boolean'],
        ]);

        $sellingPrice = PosMath::roundRupiah($validated['selling_price']);
        if ($sellingPrice <= 0) {
            throw ValidationException::withMessages(['selling_price' => ['Harga jual varian harus lebih besar dari Rp0.']]);
        }
        $costPrice = PosMath::roundRupiah($validated['cost_price'] ?? 0);
        $initialStock = PosMath::parseOptionalDecimal($validated['stock'] ?? null, 'stock', 3, false);
        $lowStock = $request->exists('low_stock_threshold')
            ? PosMath::parseOptionalDecimal($validated['low_stock_threshold'], 'low_stock_threshold', 3, false)
            : 5.0;

        $unit = $product->business_unit_id ? BusinessUnit::query()->find($product->business_unit_id) : null;
        if ($unit && ! $unit->allow_decimal) {
            if ($product->track_stock && $initialStock > 0 && ! PosMath::isWholeNumber($initialStock)) {
                throw ValidationException::withMessages(['stock' => ["Satuan \"{$unit->name}\" tidak mengizinkan stok awal desimal."]]);
            }
            if (! PosMath::isWholeNumber($lowStock)) {
                throw ValidationException::withMessages(['low_stock_threshold' => ["Satuan \"{$unit->name}\" tidak mengizinkan batas stok minimum desimal."]]);
            }
        }

        $barcode = $this->pos->assertBarcodeUniqueForBusiness($business->id, $validated['barcode'] ?? null);

        $variant = DB::transaction(function () use (
            $request,
            $business,
            $product,
            $validated,
            $sellingPrice,
            $costPrice,
            $initialStock,
            $lowStock,
            $barcode
        ) {
            $variant = BusinessProductVariant::query()->create([
                'business_id' => $business->id,
                'product_id' => $product->id,
                'name' => trim($validated['name']),
                'sku' => isset($validated['sku']) ? (trim((string) $validated['sku']) ?: null) : null,
                'barcode' => $barcode,
                'selling_price' => $sellingPrice,
                'cost_price' => $costPrice,
                'stock' => 0,
                'low_stock_threshold' => $lowStock,
                'is_active' => (bool) ($validated['is_active'] ?? true),
            ]);

            if (($product->product_type ?: 'barang') !== 'jasa' && $product->track_stock && $initialStock > 0) {
                $this->pos->recordStockMovement(
                    $business,
                    $product,
                    $variant,
                    'masuk',
                    $initialStock,
                    $request->user(),
                    null,
                    "Stok awal varian {$variant->name}"
                );
            }

            return $variant->fresh();
        });

        return $this->success('Varian produk berhasil ditambahkan', $this->pos->serializeVariant($variant), 201);
    }

    public function updateVariant(
        Request $request,
        Business $business,
        BusinessProduct $product,
        BusinessProductVariant $variant
    ): JsonResponse {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $product->business_id !== (int) $business->id
            || (int) $variant->business_id !== (int) $business->id
            || (int) $variant->product_id !== (int) $product->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        if ($request->exists('stock')) {
            return $this->error('Saldo stok varian tidak dapat diedit langsung. Gunakan buku mutasi stok.', 422);
        }

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'min:1', 'max:160'],
            'sku' => ['nullable', 'string', 'max:64'],
            'barcode' => ['nullable', 'string', 'max:120'],
            'selling_price' => ['sometimes', 'numeric', 'gt:0'],
            'cost_price' => ['sometimes', 'numeric', 'min:0'],
            'low_stock_threshold' => ['sometimes', 'nullable'],
            'is_active' => ['sometimes', 'boolean'],
        ]);

        if ($request->exists('barcode')) {
            $variant->barcode = $this->pos->assertBarcodeUniqueForBusiness($business->id, $validated['barcode'] ?? null, null, $variant->id);
        }
        if (array_key_exists('name', $validated)) {
            $variant->name = trim($validated['name']);
        }
        if (array_key_exists('sku', $validated)) {
            $variant->sku = trim((string) ($validated['sku'] ?? '')) ?: null;
        }
        if (array_key_exists('selling_price', $validated)) {
            $sellingPrice = PosMath::roundRupiah($validated['selling_price']);
            if ($sellingPrice <= 0) {
                throw ValidationException::withMessages(['selling_price' => ['Harga jual varian harus lebih besar dari Rp0.']]);
            }
            $variant->selling_price = $sellingPrice;
        }
        if (array_key_exists('cost_price', $validated)) {
            $variant->cost_price = PosMath::roundRupiah($validated['cost_price']);
        }
        if (array_key_exists('low_stock_threshold', $validated)) {
            $lowStock = PosMath::parseOptionalDecimal($validated['low_stock_threshold'], 'low_stock_threshold', 3, false);
            $unit = $product->business_unit_id ? BusinessUnit::query()->find($product->business_unit_id) : null;
            if ($unit && ! $unit->allow_decimal && ! PosMath::isWholeNumber($lowStock)) {
                throw ValidationException::withMessages(['low_stock_threshold' => ["Satuan \"{$unit->name}\" tidak mengizinkan batas stok minimum desimal."]]);
            }
            $variant->low_stock_threshold = $lowStock;
        }
        if (array_key_exists('is_active', $validated)) {
            $variant->is_active = (bool) $validated['is_active'];
        }

        $variant->save();

        return $this->success('Varian produk berhasil diperbarui', $this->pos->serializeVariant($variant));
    }

    public function destroyVariant(
        Request $request,
        Business $business,
        BusinessProduct $product,
        BusinessProductVariant $variant
    ): JsonResponse {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $product->business_id !== (int) $business->id
            || (int) $variant->business_id !== (int) $business->id
            || (int) $variant->product_id !== (int) $product->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        $variant->delete();

        return $this->success('Varian produk berhasil dihapus');
    }

    // ------------------------------------------------------------------
    // Stock Movements Ledger (masuk, penyesuaian, jual, batal)
    // ------------------------------------------------------------------
    public function stockMovements(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $productId = $request->query('product_id');
        if ($productId !== null && $productId !== '') {
            $product = BusinessProduct::query()->find((int) $productId);
            if (! $product || (int) $product->business_id !== (int) $business->id) {
                return $this->error('Produk tidak dimiliki oleh usaha ini.', 403);
            }
        }

        $variantId = $request->query('variant_id');
        $reason = $request->query('reason');

        $movements = BusinessStockMovement::query()
            ->with(['product', 'variant', 'user', 'order'])
            ->where('business_id', $business->id)
            ->when($productId !== null && $productId !== '', fn ($q) => $q->where('product_id', (int) $productId))
            ->when($variantId !== null && $variantId !== '', fn ($q) => $q->where('variant_id', (int) $variantId))
            ->when($reason !== null && $reason !== '', fn ($q) => $q->where('reason', (string) $reason))
            ->orderByDesc('id')
            ->get()
            ->map(fn (BusinessStockMovement $m) => $this->pos->serializeStockMovement($m))
            ->values();

        return $this->success('Buku mutasi stok berhasil dimuat', $movements);
    }

    public function storeStockMovement(Request $request, Business $business, ?BusinessProduct $product = null): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business) || ! $this->pos->canEditBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki izin untuk mencatat mutasi stok usaha ini.', 403);
        }

        $validated = $request->validate([
            'product_id' => [$product ? 'nullable' : 'required', 'integer'],
            'variant_id' => ['nullable', 'integer'],
            'reason' => ['required', Rule::in(['masuk', 'penyesuaian'])],
            'quantity' => ['nullable'],
            'quantity_delta' => ['nullable'],
            'actual_stock' => ['nullable'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $resolvedProductId = $product ? $product->id : (int) $validated['product_id'];
        $targetProduct = BusinessProduct::query()->find($resolvedProductId);
        if (! $targetProduct || (int) $targetProduct->business_id !== (int) $business->id) {
            return $this->error('Produk tidak dimiliki oleh usaha ini.', 403);
        }

        $targetVariant = null;
        if (! empty($validated['variant_id'])) {
            $targetVariant = BusinessProductVariant::query()->find((int) $validated['variant_id']);
            if (
                ! $targetVariant
                || (int) $targetVariant->business_id !== (int) $business->id
                || (int) $targetVariant->product_id !== (int) $targetProduct->id
            ) {
                return $this->error('Varian tidak dimiliki oleh produk atau usaha ini.', 403);
            }
        }

        $reason = $validated['reason'];
        $isTargetStock = false;
        if ($reason === 'masuk') {
            $rawAmount = $validated['quantity'] ?? $validated['quantity_delta'] ?? null;
            $qty = PosMath::parseDecimal($rawAmount, 'quantity', 3, false);
        } elseif ($request->exists('actual_stock') && $validated['actual_stock'] !== null && $validated['actual_stock'] !== '') {
            $isTargetStock = true;
            $qty = PosMath::parseDecimal($validated['actual_stock'], 'actual_stock', 3, false);
        } else {
            $rawDelta = $validated['quantity_delta'] ?? $validated['quantity'] ?? null;
            $qty = PosMath::parseDecimal($rawDelta, 'quantity_delta', 3, true);
        }

        $prevStock = $this->pos->computeMovementStock($targetProduct->id, $targetVariant?->id);
        $movement = $this->pos->recordStockMovement(
            $business,
            $targetProduct,
            $targetVariant,
            $reason,
            $qty,
            $request->user(),
            null,
            isset($validated['notes']) ? (trim((string) $validated['notes']) ?: null) : null,
            null,
            $isTargetStock
        );

        $itemName = $targetVariant ? "{$targetProduct->name} - {$targetVariant->name}" : $targetProduct->name;
        $this->pos->recordAuditLog(
            $business,
            $request->user(),
            'stock_adjusted',
            'product',
            $targetProduct->id,
            "Mencatat mutasi stok ({$reason}) \"{$itemName}\" dari {$prevStock} menjadi {$movement->balance_after}",
            [[
                'field' => 'stock',
                'label' => 'Stok',
                'from' => (string) $prevStock,
                'to' => (string) $movement->balance_after,
            ]]
        );

        return $this->success('Mutasi stok berhasil dicatat', [
            'movement' => $this->pos->serializeStockMovement($movement),
            'product' => $this->pos->serializeProduct($targetProduct->fresh(['businessCategory', 'businessUnit', 'variants'])),
        ], 201);
    }

    // ------------------------------------------------------------------
    // POS Orders (server tax settings, immutable paid orders, idempotent cancel with reason)
    // ------------------------------------------------------------------
    public function orders(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business)) {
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
        if (! $this->pos->canViewBusiness($request->user(), $business) || ! $this->pos->canEditBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki izin untuk membuat transaksi POS pada usaha ini.', 403);
        }

        $validated = $request->validate([
            'items' => ['required', 'array', 'min:1'],
            'items.*.product_id' => ['required', 'integer'],
            'items.*.variant_id' => ['nullable', 'integer'],
            'items.*.quantity' => ['required'],
            'payment_method' => ['required', Rule::in(['cash', 'qris', 'transfer'])],
            'customer_name' => ['nullable', 'string', 'max:120'],
            'discount_amount' => ['nullable', 'numeric', 'min:0'],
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
        if (! $this->pos->canViewBusiness($request->user(), $business) || (int) $order->business_id !== (int) $business->id) {
            return $this->error('Akses ditolak.', 403);
        }

        return $this->success('Detail order POS berhasil dimuat', $this->pos->serializeOrder($order));
    }

    public function updateOrder(Request $request, Business $business, PosOrder $order): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $order->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        return $this->error('Order penjualan tidak dapat diedit. Gunakan fitur pembatalan dengan alasan.', 422);
    }

    public function destroyOrder(Request $request, Business $business, PosOrder $order): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $order->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        return $this->error('Order penjualan tidak dapat dihapus. Gunakan fitur pembatalan dengan alasan.', 422);
    }

    public function confirmOrderPayment(Request $request, Business $business, PosOrder $order): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $order->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        $confirmedBy = trim((string) $request->input('confirmed_by', 'Konfirmasi Kasir QRIS')) ?: 'Konfirmasi Kasir QRIS';
        $result = $this->pos->confirmPayment($order, $confirmedBy, $request->user());

        return $this->success(
            $result['already_paid']
                ? 'Pembayaran order ini sudah terkonfirmasi sebelumnya.'
                : 'Pembayaran QRIS berhasil dikonfirmasi dan saldo usaha diperbarui.',
            $this->pos->serializeOrder($result['order'])
        );
    }

    public function cancelOrder(Request $request, Business $business, PosOrder $order): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $order->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        $reason = $request->input('reason') ?? $request->input('cancel_reason');
        $result = $this->pos->cancelOrder(
            $business,
            $order,
            $request->user(),
            is_string($reason) ? $reason : null
        );

        return $this->success(
            $result['already_cancelled']
                ? 'Order POS sudah dibatalkan sebelumnya.'
                : 'Order POS berhasil dibatalkan.',
            $this->pos->serializeOrder($result['order'])
        );
    }

    // ------------------------------------------------------------------
    // Offline-First POS Sync, Batch Sales, Device Takeover & Flag Review
    // ------------------------------------------------------------------
    public function sync(Request $request): JsonResponse
    {
        $rawCursor = $request->query('cursor');
        $afterVersion = PosSyncCursor::parseCursor(is_string($rawCursor) ? $rawCursor : null);
        $perPage = min(500, max(1, (int) $request->integer('per_page', $request->integer('limit', 100))));
        $businessId = $request->filled('business_id') ? (int) $request->integer('business_id') : null;

        $payload = $this->pos->syncChanges($request->user(), $afterVersion, $perPage, $businessId);

        return $this->success('Data sinkronisasi POS berhasil dimuat', $payload);
    }

    public function batchSales(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'device_id' => ['nullable', 'string', 'max:120'],
            'sales' => ['required', 'array', 'min:1', 'max:200'],
        ]);

        $deviceId = isset($validated['device_id']) && trim((string) $validated['device_id']) !== ''
            ? trim((string) $validated['device_id'])
            : ($request->header('X-Device-Id') ? trim((string) $request->header('X-Device-Id')) : null);

        $result = $this->pos->processOfflineSalesBatch($request->user(), $validated['sales'], $deviceId);

        return $this->success('Batch penjualan offline berhasil diproses', $result);
    }

    public function activeCashierDevice(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        return $this->success(
            'Status perangkat kasir aktif berhasil dimuat',
            $this->pos->getActiveCashierDevice($business)
        );
    }

    public function activateCashierDevice(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business) || ! $this->pos->canEditBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki izin mengelola perangkat kasir usaha ini.', 403);
        }

        $validated = $request->validate([
            'device_id' => ['required', 'string', 'min:2', 'max:120'],
            'device_name' => ['nullable', 'string', 'max:120'],
            'force_takeover' => ['sometimes', 'boolean'],
        ]);

        $result = $this->pos->activateCashierDevice(
            $business,
            $request->user(),
            $validated['device_id'],
            $validated['device_name'] ?? null,
            (bool) ($validated['force_takeover'] ?? false)
        );

        if (! empty($result['conflict'])) {
            return response()->json([
                'success' => false,
                'message' => 'Usaha ini sedang digunakan oleh perangkat kasir lain. Gunakan fitur ambil alih untuk memindahkan sesi kasir aktif.',
                'data' => $result,
            ], 409);
        }

        return $this->success(
            ! empty($result['taken_over'])
                ? 'Perangkat kasir berhasil mengambil alih sesi aktif'
                : 'Perangkat kasir aktif berhasil didaftarkan',
            $result
        );
    }

    public function takeoverCashierDevice(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business) || ! $this->pos->canEditBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki izin mengambil alih perangkat kasir usaha ini.', 403);
        }

        $validated = $request->validate([
            'device_id' => ['required', 'string', 'min:2', 'max:120'],
            'device_name' => ['nullable', 'string', 'max:120'],
        ]);

        $result = $this->pos->activateCashierDevice(
            $business,
            $request->user(),
            $validated['device_id'],
            $validated['device_name'] ?? null,
            true
        );

        return $this->success('Perangkat kasir berhasil mengambil alih sesi aktif', $result);
    }

    public function flaggedOrders(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $reviewStatus = (string) $request->query('review_status', 'pending');
        if (! in_array($reviewStatus, ['pending', 'approved', 'cancelled', 'all'], true)) {
            $reviewStatus = 'pending';
        }

        $orders = PosOrder::query()
            ->with(['business', 'user', 'items'])
            ->where('business_id', $business->id)
            ->where('needs_review', true)
            ->when($reviewStatus !== 'all', fn ($q) => $q->where('review_status', $reviewStatus))
            ->orderByDesc('sold_at')
            ->orderByDesc('id')
            ->get()
            ->map(fn (PosOrder $o) => $this->pos->serializeOrder($o))
            ->values();

        return $this->success('Daftar penjualan offline bertanda berhasil dimuat', $orders);
    }

    public function approveFlaggedOrder(Request $request, Business $business, PosOrder $order): JsonResponse
    {
        if (
            ! $this->pos->canViewBusiness($request->user(), $business)
            || ! $this->pos->canEditBusiness($request->user(), $business)
            || (int) $order->business_id !== (int) $business->id
        ) {
            return $this->error('Akses ditolak.', 403);
        }

        $validated = $request->validate([
            'note' => ['nullable', 'string', 'max:500'],
        ]);

        $result = $this->pos->approveFlaggedOrder(
            $business,
            $order,
            $request->user(),
            $validated['note'] ?? null
        );

        return $this->success(
            $result['already_approved']
                ? 'Penjualan bertanda ini sudah disetujui sebelumnya.'
                : 'Penjualan offline bertanda berhasil disetujui.',
            $this->pos->serializeOrder($result['order'])
        );
    }

    // ------------------------------------------------------------------
    // Cash Ledger & Audit Logs
    // ------------------------------------------------------------------
    public function ledger(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business)) {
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
        if (! $this->pos->canViewBusiness($request->user(), $business) || ! $this->pos->canEditBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki izin untuk mengubah buku kas usaha ini.', 403);
        }

        $validated = $request->validate([
            'type' => ['required', Rule::in(['capital_in', 'expense', 'profit_withdrawal', 'owner_loan', 'loan_repayment'])],
            'amount' => ['required', 'numeric', 'gt:0'],
            'entry_date' => ['required', 'date'],
            'category' => ['required', 'string', 'max:100'],
            'notes' => ['nullable', 'string', 'max:500'],
            'account_id' => ['nullable', 'integer', 'exists:accounts,id'],
        ]);

        $res = $this->pos->recordLedgerEntry($request->user(), $business, $validated);

        return $this->success('Catatan kas usaha berhasil disimpan', [
            'entry' => $this->pos->serializeLedgerEntry($res['entry']),
            'business' => $this->pos->serializeBusiness($res['business'], (int) now()->month, (int) now()->year, $request->user()),
        ], 201);
    }

    public function auditLogs(Request $request, Business $business): JsonResponse
    {
        if (! $this->pos->canViewBusiness($request->user(), $business)) {
            return $this->error('Anda tidak memiliki akses ke usaha ini.', 403);
        }

        $logs = BusinessAuditLog::query()
            ->with('user')
            ->where('business_id', $business->id)
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->get()
            ->map(fn (BusinessAuditLog $log) => $this->pos->serializeAuditLog($log, $business))
            ->values();

        return $this->success('Catatan perubahan sistem berhasil dimuat', $logs);
    }

    // ------------------------------------------------------------------
    // Media & Optional Gateway Webhook
    // ------------------------------------------------------------------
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
                    $webhookAmount = PosMath::roundRupiah($grossAmount);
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
                    $webhookAmount = PosMath::roundRupiah($rawAmount);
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
                    $webhookAmount = PosMath::roundRupiah($rawAmount);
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

        if ($webhookAmount !== null && (int) $order->total_amount !== $webhookAmount) {
            return $this->error('Nominal pembayaran webhook tidak sesuai dengan total order.', 422);
        }

        $result = $this->pos->confirmPayment($order, $providerLabel);

        return $this->success('Pembayaran QRIS terkonfirmasi via webhook', $this->pos->serializeOrder($result['order']));
    }

    /**
     * @param  array<int, string>  $allowedMimes
     * @return array{base64: string, mime: string}
     */
    private function parseValidatedImageInput(
        mixed $uploadedFile,
        ?string $rawBase64,
        array $allowedMimes,
        int $maxBytes,
        string $field,
        string $label,
    ): array {
        if ($uploadedFile) {
            $binary = file_get_contents($uploadedFile->getRealPath());
            if ($binary === false) {
                throw ValidationException::withMessages([$field => ["Gagal membaca file {$label}."]]);
            }
        } elseif ($rawBase64 !== null && $rawBase64 !== '') {
            $binary = PosMath::decodeBase64Payload($rawBase64, $field);
        } else {
            throw ValidationException::withMessages([$field => ["File {$label} wajib diisi."]]);
        }

        $detectedMime = PosMath::inspectImageBinary($binary, $allowedMimes, $maxBytes, $field, $label);

        return [
            'base64' => base64_encode($binary),
            'mime' => $detectedMime,
        ];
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
