<?php

namespace Tests\Feature;

use App\Models\Business;
use App\Models\BusinessCashierDevice;
use App\Models\BusinessLedgerEntry;
use App\Models\BusinessStockMovement;
use App\Models\Family;
use App\Models\FamilyMember;
use App\Models\PosOrder;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class PosOfflineSyncAndTakeoverTest extends TestCase
{
    use RefreshDatabase;

    private function createFamilyWorkspace(): array
    {
        $owner = User::factory()->create([
            'email' => 'owner.pos@example.com',
            'password' => Hash::make('OwnerPass123!'),
        ]);
        $member = User::factory()->create([
            'email' => 'member.pos@example.com',
            'password' => Hash::make('MemberPass123!'),
        ]);
        $viewer = User::factory()->create([
            'email' => 'viewer.pos@example.com',
            'password' => Hash::make('ViewerPass123!'),
        ]);
        $outsider = User::factory()->create([
            'email' => 'outsider.pos@example.com',
            'password' => Hash::make('OutsiderPass123!'),
        ]);

        $family = Family::query()->create([
            'owner_id' => $owner->id,
            'name' => 'Keluarga Kasir Mandiri',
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
            'name' => 'Kopi & Sembako Sejahtera',
            'category' => 'Kuliner / F&B',
            'initial_capital' => 1_000_000,
            'cash_balance' => 1_000_000,
            'is_active' => true,
            'tax_enabled' => true,
            'tax_rate' => 10,
            'tax_inclusive' => false,
        ]);

        return compact('owner', 'member', 'viewer', 'outsider', 'family', 'business');
    }

    private function issueCashierToken(User $user, string $deviceName = 'android-pos-1'): string
    {
        $res = $this->postJson('/api/v1/auth/login', [
            'email' => $user->email,
            'password' => match ($user->email) {
                'owner.pos@example.com' => 'OwnerPass123!',
                'member.pos@example.com' => 'MemberPass123!',
                'viewer.pos@example.com' => 'ViewerPass123!',
                default => 'OutsiderPass123!',
            },
            'device_name' => $deviceName,
            'device_type' => 'cashier',
        ]);

        $res->assertOk();

        return (string) $res->json('data.token');
    }

    // ------------------------------------------------------------------
    // 1. Kirim ulang UUID yang sama tidak menggandakan data & mutasi stok
    // ------------------------------------------------------------------
    public function test_resending_same_client_uuid_returns_sudah_ada_without_duplicate_order_or_stock_movement(): void
    {
        ['owner' => $owner, 'business' => $business] = $this->createFamilyWorkspace();
        $posToken = $this->issueCashierToken($owner);

        $product = $this->withToken($posToken)
            ->postJson("/api/v1/businesses/{$business->id}/products", [
                'name' => 'Biji Kopi Arabika',
                'category' => 'Bahan Baku',
                'selling_price' => 40_000,
                'cost_price' => 25_000,
                'stock' => '10,5',
                'track_stock' => true,
            ])
            ->assertStatus(201)
            ->json('data');

        $saleUuid = (string) Str::uuid();
        $payload = [
            'device_id' => 'android-kasir-utama',
            'sales' => [
                [
                    'client_uuid' => $saleUuid,
                    'business_id' => $business->id,
                    'sold_at' => '2026-12-03T09:30:00+07:00',
                    'payment_method' => 'tunai',
                    'paid_amount' => 70_000,
                    'client_subtotal' => 60_000,
                    'client_tax_amount' => 6_000,
                    'client_total_amount' => 66_000,
                    'items' => [
                        [
                            'product_id' => $product['id'],
                            'product_name' => 'Biji Kopi Arabika',
                            'selling_price' => 40_000,
                            'cost_price' => 25_000,
                            'quantity' => '1,5',
                        ],
                    ],
                ],
            ],
        ];

        $first = $this->withToken($posToken)->postJson('/api/v1/pos/sales/batch', $payload);
        $first->assertOk()
            ->assertJsonPath('data.summary.diterima', 1)
            ->assertJsonPath('data.results.0.status', 'diterima')
            ->assertJsonPath('data.results.0.needs_review', false)
            ->assertJsonPath('data.results.0.server_subtotal', 60_000)
            ->assertJsonPath('data.results.0.server_tax_amount', 6_000)
            ->assertJsonPath('data.results.0.server_total_amount', 66_000);

        $orderId = $first->json('data.results.0.order_id');

        // Kirim ulang persis UUID yang sama — tidak boleh buat order baru, stok ganda, atau kas ganda
        $second = $this->withToken($posToken)->postJson('/api/v1/pos/sales/batch', $payload);
        $second->assertOk()
            ->assertJsonPath('data.summary.sudah_ada', 1)
            ->assertJsonPath('data.summary.diterima', 0)
            ->assertJsonPath('data.results.0.status', 'sudah_ada')
            ->assertJsonPath('data.results.0.order_id', $orderId);

        $this->assertEquals(1, PosOrder::query()->where('business_id', $business->id)->count());
        $this->assertEquals(
            1,
            BusinessStockMovement::query()
                ->where('business_id', $business->id)
                ->where('reason', 'jual')
                ->count()
        );
        $this->assertEquals(
            1,
            BusinessLedgerEntry::query()
                ->where('business_id', $business->id)
                ->where('type', 'sale')
                ->count()
        );

        $business->refresh();
        $this->assertSame(1_066_000, (int) $business->cash_balance);

        // Token 'pos' ditolak dengan 403 saat mengakses endpoint keuangan pribadi/keluarga
        $this->withToken($posToken)->getJson('/api/v1/accounts')->assertStatus(403);
    }

    // ------------------------------------------------------------------
    // 2. Batch dengan sebagian gagal tidak menggagalkan transaksi lain
    // ------------------------------------------------------------------
    public function test_batch_with_partial_failure_accepts_valid_sales_and_rejects_invalid_one_with_reason(): void
    {
        ['owner' => $owner, 'business' => $business] = $this->createFamilyWorkspace();
        $posToken = $this->issueCashierToken($owner);

        $product = $this->withToken($posToken)
            ->postJson("/api/v1/businesses/{$business->id}/products", [
                'name' => 'Gula Aren Cair',
                'selling_price' => 20_000,
                'cost_price' => 11_000,
                'stock' => 20,
                'track_stock' => true,
            ])
            ->assertStatus(201)
            ->json('data');

        $uuidValid1 = (string) Str::uuid();
        $uuidInvalid = (string) Str::uuid();
        $uuidValid2 = (string) Str::uuid();

        $res = $this->withToken($posToken)->postJson('/api/v1/pos/sales/batch', [
            'device_id' => 'android-kasir-utama',
            'sales' => [
                [
                    'client_uuid' => $uuidValid1,
                    'business_id' => $business->id,
                    'sold_at' => '2026-12-03T10:00:00+07:00',
                    'payment_method' => 'tunai',
                    'items' => [
                        [
                            'product_id' => $product['id'],
                            'product_name' => 'Gula Aren Cair',
                            'selling_price' => 20_000,
                            'cost_price' => 11_000,
                            'quantity' => 1,
                        ],
                    ],
                ],
                [
                    'client_uuid' => $uuidInvalid,
                    'business_id' => $business->id,
                    'sold_at' => '2026-12-03T10:01:00+07:00',
                    'payment_method' => 'transfer', // tidak didukung pada batch offline
                    'items' => [
                        [
                            'product_id' => $product['id'],
                            'product_name' => 'Gula Aren Cair',
                            'selling_price' => 20_000,
                            'cost_price' => 11_000,
                            'quantity' => 1,
                        ],
                    ],
                ],
                [
                    'client_uuid' => $uuidValid2,
                    'business_id' => $business->id,
                    'sold_at' => '2026-12-03T10:02:00+07:00',
                    'payment_method' => 'qris',
                    'items' => [
                        [
                            'product_id' => $product['id'],
                            'product_name' => 'Gula Aren Cair',
                            'selling_price' => 20_000,
                            'cost_price' => 11_000,
                            'quantity' => 2,
                        ],
                    ],
                ],
            ],
        ]);

        $res->assertOk()
            ->assertJsonPath('data.summary.total', 3)
            ->assertJsonPath('data.summary.diterima', 2)
            ->assertJsonPath('data.summary.ditolak', 1)
            ->assertJsonPath('data.results.0.status', 'diterima')
            ->assertJsonPath('data.results.1.status', 'ditolak')
            ->assertJsonPath('data.results.1.retryable', false)
            ->assertJsonPath('data.results.2.status', 'diterima');

        $this->assertNotEmpty($res->json('data.results.1.reason'));
        $this->assertEquals(2, PosOrder::query()->where('business_id', $business->id)->count());
    }

    // ------------------------------------------------------------------
    // 3. Penjualan offline stok kurang (desimal), harga berubah, dan tinjauan pemilik
    // ------------------------------------------------------------------
    public function test_offline_sale_with_low_stock_changed_price_and_tax_diff_flags_for_owner_review(): void
    {
        ['owner' => $owner, 'member' => $member, 'business' => $business] = $this->createFamilyWorkspace();

        $product = $this->actingAs($owner)
            ->postJson("/api/v1/businesses/{$business->id}/products", [
                'name' => 'Matcha Organik Bubuk',
                'selling_price' => 30_000,
                'cost_price' => 18_000,
                'stock' => '1,000',
                'track_stock' => true,
            ])
            ->assertStatus(201)
            ->json('data');

        // Sebelum perangkat offline menyinkronkan batch, pemilik menaikkan harga katalog menjadi Rp35.000
        $this->actingAs($owner)
            ->putJson("/api/v1/businesses/{$business->id}/products/{$product['id']}", [
                'selling_price' => 35_000,
                'cost_price' => 20_000,
            ])
            ->assertOk();

        // Penjualan offline membawa salinan harga lama (Rp30.000), jumlah 2,5 kg (stok tersisa hanya 1 -> kurang 1,5),
        // dan hitungan total/pajak klien berbeda dari pajak server 10%
        $saleUuid = (string) Str::uuid();
        $res = $this->actingAs($owner)->postJson('/api/v1/pos/sales/batch', [
            'device_id' => 'android-kasir-offline',
            'sales' => [
                [
                    'client_uuid' => $saleUuid,
                    'business_id' => $business->id,
                    'sold_at' => '2026-12-03T11:15:00+07:00',
                    'payment_method' => 'tunai',
                    'client_subtotal' => 75_000,
                    'client_tax_amount' => 0,
                    'client_total_amount' => 75_000,
                    'items' => [
                        [
                            'product_id' => $product['id'],
                            'product_name' => 'Matcha Organik Bubuk',
                            'selling_price' => 30_000,
                            'cost_price' => 18_000,
                            'quantity' => '2,500',
                        ],
                    ],
                ],
            ],
        ]);

        // Tetap diterima (bukan ditolak), server hitung ulang total + pajak (75.000 + 7.500 = 82.500) & tandai needs_review
        $res->assertOk()
            ->assertJsonPath('data.summary.diterima', 1)
            ->assertJsonPath('data.summary.flagged', 1)
            ->assertJsonPath('data.results.0.status', 'diterima')
            ->assertJsonPath('data.results.0.needs_review', true)
            ->assertJsonPath('data.results.0.review_status', 'pending')
            ->assertJsonPath('data.results.0.server_subtotal', 75_000)
            ->assertJsonPath('data.results.0.server_tax_amount', 7_500)
            ->assertJsonPath('data.results.0.server_total_amount', 82_500);

        $reasons = collect($res->json('data.results.0.review_reasons'))->pluck('type')->all();
        $this->assertContains('price_changed', $reasons);
        $this->assertContains('insufficient_stock', $reasons);
        $this->assertContains('amount_mismatch', $reasons);

        // Saldo stok boleh negatif saat offline: 1.000 - 2.500 = -1.500
        $prodsAfter = $this->actingAs($owner)
            ->getJson("/api/v1/businesses/{$business->id}/products")
            ->assertOk()
            ->json('data');
        $this->assertEquals(-1.5, (float) $prodsAfter[0]['stock']);

        // Pemilik / anggota keluarga non-viewer melihat daftar bertanda dan dapat menyetujui atau membatalkan
        $flagged = $this->actingAs($member)
            ->getJson("/api/v1/businesses/{$business->id}/orders/flagged")
            ->assertOk();
        $this->assertCount(1, $flagged->json('data'));
        $flaggedOrderId = $flagged->json('data.0.id');

        // Setujui penjualan bertanda
        $this->actingAs($owner)
            ->postJson("/api/v1/businesses/{$business->id}/orders/{$flaggedOrderId}/approve", [
                'note' => 'Harga lama valid untuk pelanggan offline sebelum sinkronisasi',
            ])
            ->assertOk()
            ->assertJsonPath('data.review_status', 'approved');

        // Skenario pembatalan penjualan bertanda kedua (stok -1.500 - 0.001 = -1.501 -> dibatalkan kembali ke -1.500)
        $cancelUuid = (string) Str::uuid();
        $second = $this->actingAs($owner)->postJson('/api/v1/pos/sales/batch', [
            'device_id' => 'android-kasir-offline',
            'sales' => [
                [
                    'client_uuid' => $cancelUuid,
                    'business_id' => $business->id,
                    'sold_at' => '2026-12-03T11:30:00+07:00',
                    'payment_method' => 'qris',
                    'items' => [
                        [
                            'product_id' => $product['id'],
                            'product_name' => 'Matcha Organik Bubuk',
                            'selling_price' => 35_000,
                            'cost_price' => 20_000,
                            'quantity' => '0,001',
                        ],
                    ],
                ],
            ],
        ])->assertOk();

        $secondOrderId = $second->json('data.results.0.order_id');
        $this->actingAs($owner)
            ->postJson("/api/v1/businesses/{$business->id}/orders/{$secondOrderId}/cancel", [
                'reason' => 'Transaksi duplikat setelah stok kosong',
            ])
            ->assertOk()
            ->assertJsonPath('data.payment_status', 'cancelled')
            ->assertJsonPath('data.review_status', 'cancelled');

        $prodsRestored = $this->actingAs($owner)
            ->getJson("/api/v1/businesses/{$business->id}/products")
            ->assertOk()
            ->json('data');
        $this->assertEquals(-1.5, (float) $prodsRestored[0]['stock']);
    }

    // ------------------------------------------------------------------
    // 4. Sinkronisasi inkremental cursor, soft delete, & akses orang luar / viewer
    // ------------------------------------------------------------------
    public function test_incremental_sync_cursor_soft_deletes_and_access_control(): void
    {
        ['owner' => $owner, 'member' => $member, 'viewer' => $viewer, 'outsider' => $outsider, 'business' => $business] = $this->createFamilyWorkspace();

        $cat = $this->actingAs($owner)
            ->postJson("/api/v1/businesses/{$business->id}/categories", ['name' => 'Minuman'])
            ->assertStatus(201)->json('data');
        $unit = $this->actingAs($owner)
            ->postJson("/api/v1/businesses/{$business->id}/units", ['name' => 'liter', 'allow_decimal' => true])
            ->assertStatus(201)->json('data');
        $prod = $this->actingAs($owner)
            ->postJson("/api/v1/businesses/{$business->id}/products", [
                'name' => 'Susu Segar',
                'business_category_id' => $cat['id'],
                'business_unit_id' => $unit['id'],
                'selling_price' => 22_000,
                'cost_price' => 14_000,
                'stock' => '8,5',
            ])
            ->assertStatus(201)->json('data');

        // Sinkronisasi awal halaman kecil (per_page = 2) memakai token 'pos'
        $memberPosToken = $this->issueCashierToken($member, 'kasir-anggota');
        $page1 = $this->withToken($memberPosToken)->getJson('/api/v1/pos/sync?cursor=0&per_page=2')->assertOk();
        $this->assertTrue((bool) $page1->json('data.has_more'));
        $cursor1 = $page1->json('data.next_cursor');

        $page2 = $this->withToken($memberPosToken)->getJson("/api/v1/pos/sync?cursor={$cursor1}&per_page=50")->assertOk();
        $this->assertFalse((bool) $page2->json('data.has_more'));
        $cursor2 = $page2->json('data.next_cursor');

        // Soft delete produk setelah cursor2 -> harus muncul dengan deleted_at pada sinkronisasi berikutnya
        $this->actingAs($owner)->deleteJson("/api/v1/businesses/{$business->id}/products/{$prod['id']}")->assertOk();

        $deltaSync = $this->withToken($memberPosToken)->getJson("/api/v1/pos/sync?cursor={$cursor2}")->assertOk();
        $deletedProd = collect($deltaSync->json('data.products'))->firstWhere('id', $prod['id']);
        $this->assertNotNull($deletedProd);
        $this->assertNotNull($deletedProd['deleted_at']);

        // Orang luar mendapat 403 di semua endpoint sinkronisasi/batch/review/ambil alih
        $this->actingAs($outsider)
            ->getJson("/api/v1/pos/sync?business_id={$business->id}")
            ->assertStatus(403);
        $this->actingAs($outsider)
            ->postJson('/api/v1/pos/sales/batch', [
                'sales' => [
                    [
                        'client_uuid' => (string) Str::uuid(),
                        'business_id' => $business->id,
                        'sold_at' => '2026-12-03T12:00:00+07:00',
                        'payment_method' => 'tunai',
                        'items' => [
                            ['product_id' => $prod['id'], 'product_name' => 'Susu Segar', 'selling_price' => 22_000, 'cost_price' => 14_000, 'quantity' => 1],
                        ],
                    ],
                ],
            ])
            ->assertStatus(403);
        $this->actingAs($outsider)->getJson("/api/v1/businesses/{$business->id}/orders/flagged")->assertStatus(403);
        $this->actingAs($outsider)->postJson("/api/v1/businesses/{$business->id}/cashier-device/takeover", [
            'device_id' => 'rogue-device',
        ])->assertStatus(403);

        // Viewer boleh membaca /pos/sync & /orders/flagged, ditolak 403 pada batch penjualan & ambil alih perangkat
        $this->actingAs($viewer)->getJson("/api/v1/pos/sync?business_id={$business->id}")->assertOk();
        $this->actingAs($viewer)->getJson("/api/v1/businesses/{$business->id}/orders/flagged")->assertOk();
        $this->actingAs($viewer)->postJson("/api/v1/businesses/{$business->id}/cashier-device/takeover", [
            'device_id' => 'viewer-device',
        ])->assertStatus(403);
    }

    // ------------------------------------------------------------------
    // 5. Satu perangkat kasir aktif + ambil alih & penjualan tertunda perangkat lama tetap diterima
    // ------------------------------------------------------------------
    public function test_single_active_cashier_device_takeover_still_accepts_pending_sales_from_old_device(): void
    {
        ['owner' => $owner, 'business' => $business] = $this->createFamilyWorkspace();
        $posToken = $this->issueCashierToken($owner, 'tablet-kasir-A');

        $product = $this->withToken($posToken)
            ->postJson("/api/v1/businesses/{$business->id}/products", [
                'name' => 'Kopi Susu Gula Aren',
                'selling_price' => 22_000,
                'cost_price' => 9_000,
                'stock' => 30,
                'track_stock' => true,
            ])
            ->assertStatus(201)
            ->json('data');

        // Perangkat A mendaftar sebagai kasir aktif
        $this->withToken($posToken)
            ->postJson("/api/v1/businesses/{$business->id}/cashier-device/activate", [
                'device_id' => 'device-kasir-A',
                'device_name' => 'Tablet Meja 1',
            ])
            ->assertOk()
            ->assertJsonPath('data.active_device.device_id', 'device-kasir-A')
            ->assertJsonPath('data.active_device.is_active', true);

        // Perangkat B mencoba aktivasi tanpa force_takeover -> 409 conflict
        $this->withToken($posToken)
            ->postJson("/api/v1/businesses/{$business->id}/cashier-device/activate", [
                'device_id' => 'device-kasir-B',
                'device_name' => 'HP Kasir B',
            ])
            ->assertStatus(409)
            ->assertJsonPath('data.conflict', true)
            ->assertJsonPath('data.active_device.device_id', 'device-kasir-A');

        // Perangkat B mengambil alih sesi aktif
        $this->withToken($posToken)
            ->postJson("/api/v1/businesses/{$business->id}/cashier-device/takeover", [
                'device_id' => 'device-kasir-B',
                'device_name' => 'HP Kasir B',
            ])
            ->assertOk()
            ->assertJsonPath('data.taken_over', true)
            ->assertJsonPath('data.previous_device_id', 'device-kasir-A')
            ->assertJsonPath('data.active_device.device_id', 'device-kasir-B');

        $this->assertFalse(
            (bool) BusinessCashierDevice::query()
                ->where('business_id', $business->id)
                ->where('device_id', 'device-kasir-A')
                ->value('is_active')
        );
        $this->assertTrue(
            (bool) BusinessCashierDevice::query()
                ->where('business_id', $business->id)
                ->where('device_id', 'device-kasir-B')
                ->value('is_active')
        );

        // Perangkat lama A (yang offline sebelumnya) tetap diterima saat mengirim penjualan tertunda!
        $oldDeviceSaleUuid = (string) Str::uuid();
        $resOld = $this->withToken($posToken)->postJson('/api/v1/pos/sales/batch', [
            'device_id' => 'device-kasir-A',
            'sales' => [
                [
                    'client_uuid' => $oldDeviceSaleUuid,
                    'device_id' => 'device-kasir-A',
                    'business_id' => $business->id,
                    'sold_at' => '2026-12-03T08:45:00+07:00',
                    'payment_method' => 'tunai',
                    'items' => [
                        [
                            'product_id' => $product['id'],
                            'product_name' => 'Kopi Susu Gula Aren',
                            'selling_price' => 22_000,
                            'cost_price' => 9_000,
                            'quantity' => 2,
                        ],
                    ],
                ],
            ],
        ]);

        $resOld->assertOk()
            ->assertJsonPath('data.summary.diterima', 1)
            ->assertJsonPath('data.results.0.status', 'diterima')
            ->assertJsonPath('data.results.0.order.device_id', 'device-kasir-A');

        // Perangkat kasir aktif pada usaha tetap device-kasir-B (tidak mundur ke A)
        $business->refresh();
        $this->assertSame('device-kasir-B', $business->active_cashier_device_id);
    }
}
