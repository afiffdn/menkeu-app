<?php

namespace Tests\Feature;

use App\Models\Business;
use App\Models\BusinessLedgerEntry;
use App\Models\BusinessProduct;
use App\Models\BusinessStockMovement;
use App\Models\Family;
use App\Models\FamilyMember;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class PosBackendUpgradeTest extends TestCase
{
    use RefreshDatabase;

    private function validPngBinary(): string
    {
        return (string) base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
            true
        );
    }

    private function validJpegBinary(): string
    {
        return (string) base64_decode(
            '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKN//2Q==',
            true
        );
    }

    private function validWebpBinary(): string
    {
        return (string) base64_decode('UklGRhQAAABXRUJQVlA4TAgAAAAvAAAAAAAAAA==', true);
    }

    private function createFamilyWorkspace(): array
    {
        $owner = User::factory()->create(['password' => Hash::make('OwnerPass123!')]);
        $member = User::factory()->create(['password' => Hash::make('MemberPass123!')]);
        $viewer = User::factory()->create(['password' => Hash::make('ViewerPass123!')]);
        $outsider = User::factory()->create(['password' => Hash::make('OutsiderPass123!')]);

        $family = Family::query()->create([
            'owner_id' => $owner->id,
            'name' => 'Keluarga Niaga',
        ]);

        FamilyMember::query()->create([
            'family_id' => $family->id,
            'user_id' => $owner->id,
            'role' => 'owner',
            'can_view_private' => true,
        ]);
        FamilyMember::query()->create([
            'family_id' => $family->id,
            'user_id' => $member->id,
            'role' => 'member',
            'can_view_private' => false,
        ]);
        FamilyMember::query()->create([
            'family_id' => $family->id,
            'user_id' => $viewer->id,
            'role' => 'viewer',
            'can_view_private' => false,
        ]);

        $business = Business::query()->create([
            'user_id' => $owner->id,
            'family_id' => $family->id,
            'name' => 'Toko Sembako & Jasa',
            'category' => 'Retail',
            'initial_capital' => 1_000_000,
            'cash_balance' => 1_000_000,
            'is_active' => true,
        ]);

        return compact('owner', 'member', 'viewer', 'outsider', 'family', 'business');
    }

    // ------------------------------------------------------------------
    // 1. Perhitungan total & pajak (belum termasuk vs sudah termasuk harga)
    //    serta snapshot nama, harga jual, dan harga modal saat transaksi
    // ------------------------------------------------------------------
    public function test_order_totals_and_tax_exclusive_vs_inclusive_use_server_settings_and_snapshot_prices(): void
    {
        ['owner' => $owner, 'business' => $business] = $this->createFamilyWorkspace();

        $prodRes = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Gula Pasir Curah',
            'category' => 'Sembako',
            'selling_price' => 16_000,
            'cost_price' => 12_000,
            'stock' => '20,5',
            'track_stock' => true,
        ])->assertStatus(201);
        $productId = $prodRes->json('data.id');

        // Aktifkan pajak 11% BELUM termasuk harga (tax_inclusive = false)
        $this->actingAs($owner)->putJson("/api/v1/businesses/{$business->id}", [
            'tax_enabled' => true,
            'tax_rate' => '11',
            'tax_inclusive' => false,
        ])->assertOk()
            ->assertJsonPath('data.tax_enabled', true)
            ->assertJsonPath('data.tax_inclusive', false);

        // Klien mengirim tax_percent palsu (99%) — server harus mengabaikannya
        $exclusiveOrderRes = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/orders", [
            'items' => [['product_id' => $productId, 'quantity' => '1,5']],
            'payment_method' => 'cash',
            'discount_amount' => 2_000,
            'tax_percent' => 99,
            'paid_amount' => 30_000,
        ])->assertStatus(201);

        // subtotal = round(16.000 * 1,5) = 24.000; base = 24.000 - 2.000 = 22.000; tax 11% = 2.420; total = 24.420
        $exclusiveOrderRes->assertJsonPath('data.subtotal', 24_000)
            ->assertJsonPath('data.discount_amount', 2_000)
            ->assertJsonPath('data.tax_enabled', true)
            ->assertJsonPath('data.tax_rate', 11)
            ->assertJsonPath('data.tax_inclusive', false)
            ->assertJsonPath('data.tax_amount', 2_420)
            ->assertJsonPath('data.total_amount', 24_420)
            ->assertJsonPath('data.change_amount', 5_580)
            ->assertJsonPath('data.items.0.unit_price', 16_000)
            ->assertJsonPath('data.items.0.cost_price', 12_000);

        $exclusiveOrderId = $exclusiveOrderRes->json('data.id');

        // Ubah pengaturan usaha ke pajak 11% SUDAH termasuk harga (tax_inclusive = true)
        $this->actingAs($owner)->putJson("/api/v1/businesses/{$business->id}", [
            'tax_enabled' => true,
            'tax_rate' => 11,
            'tax_inclusive' => true,
        ])->assertOk()->assertJsonPath('data.tax_inclusive', true);

        // Buat produk harga Rp22.200 (sudah termasuk PPN 11% -> DPP Rp20.000, PPN Rp2.200)
        $inclProd = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Paket Hemat',
            'selling_price' => 22_200,
            'cost_price' => 12_000,
            'stock' => 10,
        ])->assertStatus(201);

        $inclusiveOrderRes = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/orders", [
            'items' => [['product_id' => $inclProd->json('data.id'), 'quantity' => 1]],
            'payment_method' => 'transfer',
            'tax_percent' => 0,
        ])->assertStatus(201);

        $inclusiveOrderRes->assertJsonPath('data.subtotal', 22_200)
            ->assertJsonPath('data.tax_enabled', true)
            ->assertJsonPath('data.tax_rate', 11)
            ->assertJsonPath('data.tax_inclusive', true)
            ->assertJsonPath('data.tax_amount', 2_200)
            ->assertJsonPath('data.total_amount', 22_200);

        // Ubah nama, harga jual & harga modal produk setelah transaksi — snapshot di order lama tidak boleh berubah
        $this->actingAs($owner)->putJson("/api/v1/businesses/{$business->id}/products/{$productId}", [
            'name' => 'Gula Pasir Premium Baru',
            'selling_price' => 25_000,
            'cost_price' => 19_000,
        ])->assertOk();

        $this->actingAs($owner)->getJson("/api/v1/businesses/{$business->id}/orders/{$exclusiveOrderId}")
            ->assertOk()
            ->assertJsonPath('data.items.0.product_name', 'Gula Pasir Curah')
            ->assertJsonPath('data.items.0.unit_price', 16_000)
            ->assertJsonPath('data.items.0.cost_price', 12_000);
    }

    // ------------------------------------------------------------------
    // 2. Stok & jumlah desimal 1,5 dan 0,001, satuan allow_decimal, mutasi stok, jasa, dan varian
    // ------------------------------------------------------------------
    public function test_decimal_quantities_1_5_and_0_001_stock_ledger_units_variants_and_services(): void
    {
        ['owner' => $owner, 'business' => $business] = $this->createFamilyWorkspace();

        $kgUnit = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/units", [
            'name' => 'kg',
            'allow_decimal' => true,
        ])->assertStatus(201)->json('data');

        $pcsUnit = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/units", [
            'name' => 'pcs',
            'allow_decimal' => false,
        ])->assertStatus(201)->json('data');

        // Produk desimal (kg) dengan stok awal 10,5
        $kgProduct = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Biji Kopi Arabika',
            'product_type' => 'barang',
            'business_unit_id' => $kgUnit['id'],
            'selling_price' => 100_000,
            'cost_price' => 60_000,
            'stock' => '10,5',
            'low_stock_threshold' => '0,5',
            'track_stock' => true,
        ])->assertStatus(201);
        $kgProdId = $kgProduct->json('data.id');
        $this->assertEqualsWithDelta(10.5, (float) $kgProduct->json('data.stock'), 0.0001);

        // Edit stok langsung pada PUT /products/{id} ditolak dengan 422
        $this->actingAs($owner)->putJson("/api/v1/businesses/{$business->id}/products/{$kgProdId}", [
            'stock' => 99,
        ])->assertStatus(422);

        // Tambah mutasi masuk 2,5 kg -> 13,0 kg, lalu penyesuaian +0,001 kg -> 13,001 kg
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/stock-movements", [
            'product_id' => $kgProdId,
            'reason' => 'masuk',
            'quantity' => '2,5',
            'notes' => 'Restok karung baru',
        ])->assertStatus(201)->assertJsonPath('data.product.stock', 13);

        $adjRes = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/stock-movements", [
            'product_id' => $kgProdId,
            'reason' => 'penyesuaian',
            'quantity_delta' => '0,001',
            'notes' => 'Kalibrasi timbangan',
        ])->assertStatus(201);
        $this->assertEqualsWithDelta(13.001, (float) $adjRes->json('data.product.stock'), 0.0001);

        // Lebih dari 3 angka di belakang koma (0,0005) ditolak 422
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/stock-movements", [
            'product_id' => $kgProdId,
            'reason' => 'masuk',
            'quantity' => '0,0005',
        ])->assertStatus(422);

        // Produk satuan bulat (pcs, allow_decimal = false) menolak stok/qty desimal 1,5
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Botol Kemasan',
            'business_unit_id' => $pcsUnit['id'],
            'selling_price' => 5_000,
            'stock' => '1,5',
        ])->assertStatus(422);

        $pcsProd = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Botol Kemasan',
            'business_unit_id' => $pcsUnit['id'],
            'selling_price' => 5_000,
            'cost_price' => 2_000,
            'stock' => 10,
        ])->assertStatus(201)->json('data');

        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/orders", [
            'items' => [['product_id' => $pcsProd['id'], 'quantity' => '1,5']],
            'payment_method' => 'cash',
            'paid_amount' => 10_000,
        ])->assertStatus(422);

        // Jual 1,5 kg dan 0,001 kg -> stok tersisa harus 13,001 - 1,5 - 0,001 = 11,5 kg
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/orders", [
            'items' => [['product_id' => $kgProdId, 'quantity' => '1,5']],
            'payment_method' => 'cash',
            'paid_amount' => 150_000,
        ])->assertStatus(201)->assertJsonPath('data.total_amount', 150_000);

        $microSale = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/orders", [
            'items' => [['product_id' => $kgProdId, 'quantity' => '0,001']],
            'payment_method' => 'cash',
            'paid_amount' => 100,
        ])->assertStatus(201);
        $microSale->assertJsonPath('data.total_amount', 100);

        $updatedProd = $this->actingAs($owner)->getJson("/api/v1/businesses/{$business->id}/products")->assertOk();
        $foundKg = collect($updatedProd->json('data'))->firstWhere('id', $kgProdId);
        $this->assertEqualsWithDelta(11.5, (float) $foundKg['stock'], 0.0001);

        // Produk jasa tidak melacak stok & bisa langsung dijual
        $serviceProd = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Jasa Giling Kopi',
            'product_type' => 'jasa',
            'selling_price' => 15_000,
            'cost_price' => 0,
            'track_stock' => true, // dipaksa false untuk jasa
        ])->assertStatus(201);
        $this->assertFalse((bool) $serviceProd->json('data.track_stock'));
        $this->assertSame('jasa', $serviceProd->json('data.product_type'));

        // Varian produk memiliki mutasi stok dan harga sendiri
        $variant = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products/{$kgProdId}/variants", [
            'name' => 'Roast Medium 1kg',
            'selling_price' => 110_000,
            'cost_price' => 65_000,
            'stock' => '5,5',
        ])->assertStatus(201)->json('data');

        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/orders", [
            'items' => [
                ['product_id' => $kgProdId, 'variant_id' => $variant['id'], 'quantity' => '1,5'],
                ['product_id' => $serviceProd->json('data.id'), 'quantity' => 1],
            ],
            'payment_method' => 'cash',
            'paid_amount' => 200_000,
        ])->assertStatus(201)->assertJsonPath('data.total_amount', 180_000);

        $variantsList = $this->actingAs($owner)
            ->getJson("/api/v1/businesses/{$business->id}/products/{$kgProdId}/variants")
            ->assertOk();
        $this->assertEqualsWithDelta(4.0, (float) $variantsList->json('data.0.stock'), 0.0001);
    }

    // ------------------------------------------------------------------
    // 3. Pembatalan order lunas dua kali (idempoten, alasan wajib, imutabilitas edit/hapus)
    // ------------------------------------------------------------------
    public function test_paid_order_is_immutable_and_double_cancellation_restores_stock_and_cash_exactly_once(): void
    {
        ['owner' => $owner, 'business' => $business] = $this->createFamilyWorkspace();

        $prodRes = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Sirup Hazelnut',
            'selling_price' => 50_000,
            'cost_price' => 30_000,
            'stock' => 10,
        ])->assertStatus(201);
        $prodId = $prodRes->json('data.id');

        $orderRes = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/orders", [
            'items' => [['product_id' => $prodId, 'quantity' => '1,5']],
            'payment_method' => 'cash',
            'paid_amount' => 100_000,
        ])->assertStatus(201);

        $orderId = $orderRes->json('data.id');
        // Kas awal 1.000.000 + 75.000 = 1.075.000; stok = 10 - 1,5 = 8,5
        $this->assertSame(1_075_000, (int) $business->fresh()->cash_balance);

        // Order lunas tidak bisa diedit atau dihapus
        $this->actingAs($owner)->putJson("/api/v1/businesses/{$business->id}/orders/{$orderId}", [
            'notes' => 'Ubah diam-diam',
        ])->assertStatus(422);
        $this->actingAs($owner)->deleteJson("/api/v1/businesses/{$business->id}/orders/{$orderId}")
            ->assertStatus(422);

        // Batalkan tanpa alasan wajib ditolak 422
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/orders/{$orderId}/cancel", [])
            ->assertStatus(422);

        // Permintaan pembatalan PERTAMA
        $cancel1 = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/orders/{$orderId}/cancel", [
            'reason' => 'Pelanggan salah pesan rasa',
        ])->assertOk();
        $cancel1->assertJsonPath('data.payment_status', 'cancelled')
            ->assertJsonPath('data.cancel_reason', 'Pelanggan salah pesan rasa');

        // Permintaan pembatalan KEDUA (dikirim ulang) tetap 200 tanpa menggandakan stok & pengembalian kas
        $cancel2 = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/orders/{$orderId}/cancel", [
            'reason' => 'Pelanggan salah pesan rasa',
        ])->assertOk();
        $cancel2->assertJsonPath('data.payment_status', 'cancelled');

        // Kas tepat kembali ke 1.000.000 dan entri sale_reversal hanya ada 1
        $this->assertSame(1_000_000, (int) $business->fresh()->cash_balance);
        $this->assertSame(
            1,
            BusinessLedgerEntry::query()
                ->where('business_id', $business->id)
                ->where('pos_order_id', $orderId)
                ->where('type', 'sale_reversal')
                ->count()
        );

        // Stok tepat kembali ke 10 dan mutasi 'batal' hanya ada 1
        $this->assertSame(
            1,
            BusinessStockMovement::query()
                ->where('business_id', $business->id)
                ->where('pos_order_id', $orderId)
                ->where('reason', 'batal')
                ->count()
        );
        $products = $this->actingAs($owner)->getJson("/api/v1/businesses/{$business->id}/products")->assertOk();
        $found = collect($products->json('data'))->firstWhere('id', $prodId);
        $this->assertEqualsWithDelta(10.0, (float) $found['stock'], 0.0001);
    }

    // ------------------------------------------------------------------
    // 4. Barcode unik per usaha (boleh kosong, tolak duplikat dalam 1 usaha)
    // ------------------------------------------------------------------
    public function test_duplicate_barcode_is_rejected_per_business_while_empty_barcodes_are_allowed(): void
    {
        ['owner' => $owner, 'business' => $business] = $this->createFamilyWorkspace();

        $otherBusiness = Business::query()->create([
            'user_id' => $owner->id,
            'name' => 'Usaha Cabang Lain',
            'category' => 'Retail',
            'initial_capital' => 500_000,
            'cash_balance' => 500_000,
            'is_active' => true,
        ]);

        // Dua produk tanpa barcode (kosong / null) diizinkan di usaha yang sama
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Produk Tanpa Barcode 1',
            'selling_price' => 10_000,
            'barcode' => '',
        ])->assertStatus(201);

        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Produk Tanpa Barcode 2',
            'selling_price' => 12_000,
            'barcode' => null,
        ])->assertStatus(201);

        // Produk dengan barcode unik
        $prodWithBarcode = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Air Mineral 600ml',
            'selling_price' => 4_000,
            'barcode' => '8999999000111',
        ])->assertStatus(201);

        // Barcode ganda pada produk lain di usaha yang SAMA ditolak 422
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Air Mineral Duplikat',
            'selling_price' => 4_500,
            'barcode' => '8999999000111',
        ])->assertStatus(422)->assertJsonValidationErrors(['barcode']);

        // Barcode ganda pada varian produk di usaha yang SAMA ditolak 422
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products/{$prodWithBarcode->json('data.id')}/variants", [
            'name' => 'Varian Dus',
            'selling_price' => 80_000,
            'barcode' => '8999999000111',
        ])->assertStatus(422)->assertJsonValidationErrors(['barcode']);

        // Barcode yang sama di usaha BERBEDA tetap diizinkan
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$otherBusiness->id}/products", [
            'name' => 'Air Mineral Cabang Lain',
            'selling_price' => 4_500,
            'barcode' => '8999999000111',
        ])->assertStatus(201);
    }

    // ------------------------------------------------------------------
    // 5. Akses orang luar (403), viewer read-only, serta validasi isi file foto produk & QRIS statis
    // ------------------------------------------------------------------
    public function test_outsider_access_and_image_binary_validation_for_qris_and_products(): void
    {
        ['owner' => $owner, 'viewer' => $viewer, 'outsider' => $outsider, 'business' => $business] = $this->createFamilyWorkspace();

        $cat = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/categories", ['name' => 'Minuman'])
            ->assertStatus(201)->json('data');
        $unit = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/units", ['name' => 'gram', 'allow_decimal' => true])
            ->assertStatus(201)->json('data');
        $prod = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Matcha Powder',
            'business_category_id' => $cat['id'],
            'business_unit_id' => $unit['id'],
            'selling_price' => 45_000,
            'stock' => '5',
        ])->assertStatus(201)->json('data');

        // Viewer bisa membaca endpoint baru, ditolak 403 pada perubahan
        $this->actingAs($viewer)->getJson("/api/v1/businesses/{$business->id}/categories")->assertOk();
        $this->actingAs($viewer)->getJson("/api/v1/businesses/{$business->id}/units")->assertOk();
        $this->actingAs($viewer)->getJson("/api/v1/businesses/{$business->id}/stock-movements")->assertOk();
        $this->actingAs($viewer)->postJson("/api/v1/businesses/{$business->id}/categories", ['name' => 'Snack'])->assertStatus(403);
        $this->actingAs($viewer)->postJson("/api/v1/businesses/{$business->id}/stock-movements", [
            'product_id' => $prod['id'],
            'reason' => 'masuk',
            'quantity' => 1,
        ])->assertStatus(403);

        // Orang luar ditolak 403 pada semua endpoint lama & baru
        $this->actingAs($outsider)->getJson("/api/v1/businesses/{$business->id}")->assertStatus(403);
        $this->actingAs($outsider)->getJson("/api/v1/businesses/{$business->id}/categories")->assertStatus(403);
        $this->actingAs($outsider)->getJson("/api/v1/businesses/{$business->id}/units")->assertStatus(403);
        $this->actingAs($outsider)->getJson("/api/v1/businesses/{$business->id}/stock-movements")->assertStatus(403);
        $this->actingAs($outsider)->postJson("/api/v1/businesses/{$business->id}/qris-image", [
            'qris_image_base64' => base64_encode($this->validPngBinary()),
        ])->assertStatus(403);

        // Foto produk: tolak PNG palsu/berheader JPEG, tolak > 512 KB, terima JPG dan WEBP asli
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Produk Foto PNG Palsu',
            'selling_price' => 10_000,
            'image_base64' => base64_encode($this->validPngBinary()),
            'image_mime' => 'image/jpeg',
        ])->assertStatus(422);

        $tooBigJpg = $this->validJpegBinary().str_repeat("\x00", 530_000);
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Produk Foto Kebesaran',
            'selling_price' => 10_000,
            'image_base64' => base64_encode($tooBigJpg),
        ])->assertStatus(422);

        $validJpgProd = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Produk Foto JPG Valid',
            'selling_price' => 10_000,
            'image_base64' => base64_encode($this->validJpegBinary()),
        ])->assertStatus(201);
        $this->assertNotEmpty($validJpgProd->json('data.image_url'));

        $validWebpProd = $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Produk Foto WEBP Valid',
            'selling_price' => 12_000,
            'image_base64' => base64_encode($this->validWebpBinary()),
        ])->assertStatus(201);
        $this->assertNotEmpty($validWebpProd->json('data.image_url'));

        // QRIS statis: tolak file non-PNG/JPG (misalnya teks berekstensi .png) & ukuran > 2 MB
        $fakePngFile = UploadedFile::fake()->createWithContent('qris-palsu.png', '<?php echo "evil"; ?>');
        $this->actingAs($owner)->post("/api/v1/businesses/{$business->id}/qris-image", [
            'qris_image' => $fakePngFile,
        ], ['Accept' => 'application/json'])->assertStatus(422);

        $tooBigQris = $this->validPngBinary().str_repeat("\x00", 2_100_000);
        $this->actingAs($owner)->postJson("/api/v1/businesses/{$business->id}/qris-image", [
            'qris_image_base64' => base64_encode($tooBigQris),
        ])->assertStatus(422);

        // QRIS statis PNG asli <= 2 MB diterima, dan order QRIS menunggu konfirmasi manual
        $realQrisFile = UploadedFile::fake()->createWithContent('qris-toko.png', $this->validPngBinary());
        $qrisUpload = $this->actingAs($owner)->post("/api/v1/businesses/{$business->id}/qris-image", [
            'qris_image' => $realQrisFile,
        ], ['Accept' => 'application/json'])->assertOk();
        $this->assertNotEmpty($qrisUpload->json('data.qris_image_url'));

        // Webhook QRIS nonaktif secara default (503) bila tidak dikonfigurasi
        $this->postJson('/api/v1/pos/qris/webhook', ['order_code' => 'POS-1'])->assertStatus(503);
    }
}
