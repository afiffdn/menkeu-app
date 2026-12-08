<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\Attachment;
use App\Models\Bill;
use App\Models\Business;
use App\Models\BusinessProduct;
use App\Models\Category;
use App\Models\EmergencyFund;
use App\Models\Family;
use App\Models\FamilyMember;
use App\Models\Investment;
use App\Models\PersonalAccessToken;
use App\Models\PosOrder;
use App\Models\SavingsGoal;
use App\Models\User;
use Database\Seeders\CategorySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class SecurityHardeningTest extends TestCase
{
    use RefreshDatabase;

    // ------------------------------------------------------------------
    // POIN 2: Registrasi publik dimatikan default lewat ALLOW_REGISTRATION
    // ------------------------------------------------------------------
    public function test_public_registration_is_disabled_by_default_and_allowed_when_enabled(): void
    {
        $blocked = $this->postJson('/api/v1/auth/register', [
            'name' => 'Pengguna Baru',
            'email' => 'baru@example.com',
            'password' => 'StrongPass123!',
            'family_name' => 'Keluarga Baru',
        ]);

        $blocked->assertStatus(403)->assertJsonPath('success', false);
        $this->assertDatabaseMissing('users', ['email' => 'baru@example.com']);

        config(['app.allow_registration' => true]);

        $shortPass = $this->postJson('/api/v1/auth/register', [
            'name' => 'Pengguna Baru',
            'email' => 'baru@example.com',
            'password' => 'pendek99',
        ]);
        $shortPass->assertStatus(422)->assertJsonValidationErrors(['password']);

        $allowed = $this->postJson('/api/v1/auth/register', [
            'name' => 'Pengguna Baru',
            'email' => 'baru@example.com',
            'password' => 'StrongPass123!',
            'family_name' => 'Keluarga Baru',
        ]);
        $allowed->assertStatus(201)->assertJsonPath('data.user.email', 'baru@example.com');
    }

    public function test_owner_can_create_family_member_when_registration_is_disabled_and_member_cannot_enable_public_registration(): void
    {
        config(['app.allow_registration' => false]);

        $owner = User::factory()->create([
            'password' => Hash::make('OwnerSecret123!'),
        ]);
        $family = Family::query()->create([
            'owner_id' => $owner->id,
            'name' => 'Keluarga Harmoni',
        ]);
        FamilyMember::query()->create([
            'family_id' => $family->id,
            'user_id' => $owner->id,
            'role' => 'owner',
            'can_view_private' => false,
        ]);

        // Pemilik tetap bisa membuat akun anggota keluarga baru walau ALLOW_REGISTRATION=false
        $inviteRes = $this->actingAs($owner)->postJson("/api/v1/families/{$family->id}/members", [
            'name' => 'Anggota Kasir Keluarga',
            'email' => 'anggota.baru@familyfinance.id',
            'role' => 'member',
            'relationship' => 'Istri',
            'password' => 'MemberPass123!',
        ]);
        $inviteRes->assertStatus(201);
        $this->assertDatabaseHas('users', ['email' => 'anggota.baru@familyfinance.id']);

        $newMember = User::query()->where('email', 'anggota.baru@familyfinance.id')->firstOrFail();

        // Anggota baru dapat login dengan akun yang dibuat pemilik
        $memberLogin = $this->postJson('/api/v1/auth/login', [
            'email' => 'anggota.baru@familyfinance.id',
            'password' => 'MemberPass123!',
            'device_type' => 'web',
        ])->assertOk();
        $memberToken = $memberLogin->json('data.token');

        // Anggota baru (non-admin) tidak bisa mengundang anggota lain maupun mengaktifkan registrasi publik
        $this->withToken($memberToken)->postJson("/api/v1/families/{$family->id}/members", [
            'name' => 'Orang Lain',
            'email' => 'lain@familyfinance.id',
            'role' => 'member',
            'password' => 'LainPass123!',
        ])->assertStatus(403);

        $this->postJson('/api/v1/auth/register', [
            'name' => 'Registrasi Umum',
            'email' => 'publik@example.com',
            'password' => 'PublikPass123!',
        ])->assertStatus(403);
        $this->assertFalse((bool) config('app.allow_registration'));
        $this->assertNotNull($newMember);
    }

    public function test_sanctum_token_expiration_is_applied_in_minutes(): void
    {
        config(['sanctum.expiration' => 45]);

        $user = User::factory()->create([
            'password' => Hash::make('OwnerSecret123!'),
        ]);

        $before = now();
        $login = $this->postJson('/api/v1/auth/login', [
            'email' => $user->email,
            'password' => 'OwnerSecret123!',
            'device_type' => 'web',
        ])->assertOk();

        $tokenRow = PersonalAccessToken::query()->where('tokenable_id', $user->id)->latest('id')->firstOrFail();
        $diffMinutes = $before->diffInMinutes($tokenRow->expires_at, false);
        $this->assertGreaterThanOrEqual(44, $diffMinutes);
        $this->assertLessThanOrEqual(46, $diffMinutes);
        $this->assertNotEmpty($login->json('data.expires_at'));
    }

    // ------------------------------------------------------------------
    // POIN 1, 3, 4, 6, 9: Token expiration, devices, rate limit, export/attachment
    // ------------------------------------------------------------------
    public function test_unauthenticated_requests_are_rejected_and_expired_tokens_fail(): void
    {
        $this->getJson('/api/v1/accounts')->assertStatus(401);
        $this->getJson('/api/v1/transactions/export')->assertStatus(401);

        $user = User::factory()->create([
            'password' => Hash::make('ValidPassword123!'),
        ]);

        $issued = $user->createToken('expired-device', ['*'], now()->subMinute());

        $this->withToken($issued->plainTextToken)
            ->getJson('/api/v1/accounts')
            ->assertStatus(401);
    }

    public function test_device_management_and_password_change_revoke_tokens(): void
    {
        $owner = User::factory()->create([
            'password' => Hash::make('OwnerSecret123!'),
        ]);
        $other = User::factory()->create([
            'password' => Hash::make('OtherSecret123!'),
        ]);

        $webLogin = $this->postJson('/api/v1/auth/login', [
            'email' => $owner->email,
            'password' => 'OwnerSecret123!',
            'device_type' => 'web',
            'device_name' => 'Browser Utama',
        ])->assertOk();

        $cashierLogin = $this->postJson('/api/v1/auth/login', [
            'email' => $owner->email,
            'password' => 'OwnerSecret123!',
            'device_type' => 'cashier',
            'device_name' => 'Tablet Kasir 1',
        ])->assertOk();

        $webToken = $webLogin->json('data.token');
        $cashierToken = $cashierLogin->json('data.token');

        $devicesRes = $this->withToken($webToken)->getJson('/api/v1/auth/devices')->assertOk();
        $devices = collect($devicesRes->json('data'));
        $this->assertCount(2, $devices);

        $cashierDevice = $devices->firstWhere('device_type', 'cashier');
        $this->assertNotNull($cashierDevice);

        // User lain tidak bisa mencabut token milik owner (403)
        $otherToken = $other->createToken('other-web', ['*'], now()->addDay())->plainTextToken;
        $this->withToken($otherToken)
            ->deleteJson("/api/v1/auth/devices/{$cashierDevice['id']}")
            ->assertStatus(403);

        // Owner mencabut perangkat kasir
        $this->withToken($webToken)
            ->deleteJson("/api/v1/auth/devices/{$cashierDevice['id']}")
            ->assertOk();

        $this->assertDatabaseMissing('personal_access_tokens', ['id' => $cashierDevice['id']]);

        // Ganti kata sandi wajib >= 10 karakter dan mencabut semua token yang masih aktif
        $this->withToken($webToken)
            ->putJson('/api/v1/auth/password', [
                'current_password' => 'OwnerSecret123!',
                'password' => 'short123',
                'password_confirmation' => 'short123',
            ])
            ->assertStatus(422);

        $this->withToken($webToken)
            ->putJson('/api/v1/auth/password', [
                'current_password' => 'OwnerSecret123!',
                'password' => 'NewOwnerSecret999!',
                'password_confirmation' => 'NewOwnerSecret999!',
            ])
            ->assertOk();

        $this->assertSame(0, PersonalAccessToken::query()->where('tokenable_id', $owner->id)->count());
    }

    public function test_login_is_rate_limited_to_5_attempts_per_minute_per_email_and_ip(): void
    {
        $user = User::factory()->create([
            'email' => 'ratelimit@familyfinance.id',
            'password' => Hash::make('CorrectPass123!'),
        ]);

        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/v1/auth/login', [
                'email' => $user->email,
                'password' => 'WrongPassword!',
            ])->assertStatus(422);
        }

        $this->postJson('/api/v1/auth/login', [
            'email' => $user->email,
            'password' => 'WrongPassword!',
        ])->assertStatus(429);
    }

    public function test_forgot_password_uses_configured_frontend_url_only(): void
    {
        $user = User::factory()->create([
            'email' => 'resettest@familyfinance.id',
        ]);

        config(['app.frontend_url' => null]);

        $this->postJson('/api/v1/auth/forgot-password', [
            'email' => $user->email,
        ])->assertStatus(503);
    }

    // ------------------------------------------------------------------
    // POIN 5: device_type "cashier" -> ability "pos", akses penuh POS, 403 finance
    // ------------------------------------------------------------------
    public function test_cashier_login_issues_pos_ability_and_denies_personal_and_family_finance_routes(): void
    {
        $this->seed(CategorySeeder::class);

        $owner = User::factory()->create([
            'email' => 'kasir-owner@familyfinance.id',
            'password' => Hash::make('KasirOwner123!'),
        ]);

        $family = Family::query()->create(['owner_id' => $owner->id, 'name' => 'Keluarga Owner']);
        FamilyMember::query()->create([
            'family_id' => $family->id,
            'user_id' => $owner->id,
            'role' => 'owner',
            'can_view_private' => false,
        ]);

        $bank = Account::query()->create([
            'user_id' => $owner->id,
            'family_id' => $family->id,
            'name' => 'BCA Pribadi Owner',
            'type' => 'bank',
            'initial_balance' => 10_000_000,
            'current_balance' => 10_000_000,
            'currency' => 'IDR',
            'space' => 'pribadi',
        ]);

        $attachment = Attachment::query()->create([
            'user_id' => $owner->id,
            'file_name' => 'struk.png',
            'disk_path' => 'attachments/struk.png',
            'mime_type' => 'image/png',
            'size_bytes' => 100,
        ]);

        // Login sebagai kasir POS
        $login = $this->postJson('/api/v1/auth/login', [
            'email' => $owner->email,
            'password' => 'KasirOwner123!',
            'device_type' => 'cashier',
            'device_name' => 'Tablet Kasir Depan',
        ]);

        $login->assertOk()
            ->assertJsonPath('data.device_type', 'cashier')
            ->assertJsonPath('data.abilities.0', 'pos');

        $posToken = $login->json('data.token');

        // /auth/me diizinkan tapi tidak mengekspos data keluarga
        $this->withToken($posToken)
            ->getJson('/api/v1/auth/me')
            ->assertOk()
            ->assertJsonPath('data.device_type', 'cashier')
            ->assertJsonCount(0, 'data.families');

        // Akses penuh seluruh fitur POS (buat usaha, produk+HPP, stok, order, konfirmasi QRIS, kas usaha, batal, laporan/audit)
        $bizRes = $this->withToken($posToken)->postJson('/api/v1/businesses', [
            'name' => 'Kedai Kopi Kasir',
            'category' => 'Kuliner / F&B',
            'initial_capital' => 500_000,
        ])->assertStatus(201);

        $bizId = $bizRes->json('data.id');

        $prodRes = $this->withToken($posToken)->postJson("/api/v1/businesses/{$bizId}/products", [
            'name' => 'Kopi Susu',
            'category' => 'Minuman',
            'selling_price' => 20_000,
            'cost_price' => 8_000,
            'stock' => 25,
            'track_stock' => true,
        ])->assertStatus(201);

        $prodId = $prodRes->json('data.id');

        // Update harga modal & sesuaikan stok lewat buku mutasi stok oleh token kasir
        $this->withToken($posToken)->putJson("/api/v1/businesses/{$bizId}/products/{$prodId}", [
            'cost_price' => 9_000,
        ])->assertOk()->assertJsonPath('data.cost_price', 9_000);

        $this->withToken($posToken)->postJson("/api/v1/businesses/{$bizId}/stock-movements", [
            'product_id' => $prodId,
            'reason' => 'penyesuaian',
            'actual_stock' => 30,
            'notes' => 'Opname kasir',
        ])->assertStatus(201)->assertJsonPath('data.product.stock', 30);

        // Penjualan POS Tunai
        $cashOrder = $this->withToken($posToken)->postJson("/api/v1/businesses/{$bizId}/orders", [
            'items' => [['product_id' => $prodId, 'quantity' => 2]],
            'payment_method' => 'cash',
            'paid_amount' => 50_000,
        ])->assertStatus(201);
        $this->assertSame('paid', $cashOrder->json('data.payment_status'));

        // Penjualan POS QRIS lalu dibatalkan dengan alasan
        $qrisOrder = $this->withToken($posToken)->postJson("/api/v1/businesses/{$bizId}/orders", [
            'items' => [['product_id' => $prodId, 'quantity' => 1]],
            'payment_method' => 'qris',
        ])->assertStatus(201);
        $qrisOrderId = $qrisOrder->json('data.id');

        $this->withToken($posToken)
            ->postJson("/api/v1/businesses/{$bizId}/orders/{$qrisOrderId}/cancel", [
                'reason' => 'Pelanggan membatalkan pembayaran QRIS',
            ])
            ->assertOk()
            ->assertJsonPath('data.payment_status', 'cancelled');

        // Mutasi kas usaha tanpa rekening keluarga & audit log & detail usaha
        $this->withToken($posToken)->postJson("/api/v1/businesses/{$bizId}/ledger", [
            'type' => 'expense',
            'amount' => 50_000,
            'entry_date' => '2026-11-20',
            'category' => 'Bahan Baku',
            'notes' => 'Beli es batu',
        ])->assertStatus(201);

        $this->withToken($posToken)->getJson("/api/v1/businesses/{$bizId}/audit-logs")->assertOk();
        $this->withToken($posToken)->getJson("/api/v1/businesses/{$bizId}/orders")->assertOk();

        // Token kasir POS TIDAK BOLEH menautkan rekening pribadi/keluarga saat membuat usaha/ledger
        $this->withToken($posToken)->postJson('/api/v1/businesses', [
            'name' => 'Usaha Rekening Terlarang',
            'initial_capital' => 100_000,
            'source_account_id' => $bank->id,
        ])->assertStatus(403);

        $this->withToken($posToken)->postJson("/api/v1/businesses/{$bizId}/ledger", [
            'type' => 'profit_withdrawal',
            'amount' => 20_000,
            'entry_date' => '2026-11-20',
            'category' => 'Tarik Laba',
            'account_id' => $bank->id,
        ])->assertStatus(403);

        // Semua route keuangan pribadi & keluarga + export + attachment + perangkat ditolak dengan 403
        $this->withToken($posToken)->getJson('/api/v1/dashboard/summary')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/accounts')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/transactions')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/transactions/export')->assertStatus(403);
        $this->withToken($posToken)->getJson("/api/v1/attachments/{$attachment->id}")->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/families')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/budgets')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/savings-goals')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/emergency-funds')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/investments')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/bills')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/notifications')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/reports/monthly')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/auth/devices')->assertStatus(403);
        $this->withToken($posToken)->getJson('/api/v1/rute-tidak-dikenal')->assertStatus(403);

        // Refresh token dari device kasir tetap mempertahankan ability 'pos'
        $refreshed = $this->withToken($posToken)->postJson('/api/v1/auth/refresh')->assertOk();
        $newPosToken = $refreshed->json('data.token');
        $this->assertSame(['pos'], $refreshed->json('data.abilities'));
        $this->withToken($newPosToken)->getJson('/api/v1/businesses')->assertOk();
        $this->withToken($newPosToken)->getJson('/api/v1/accounts')->assertStatus(403);
    }

    // ------------------------------------------------------------------
    // POIN 1 (Revisi): Usaha hanya untuk pemilik & FamilyMember sekeluarga
    // Viewer read-only, role lain full edit, outsider 403
    // ------------------------------------------------------------------
    public function test_family_members_can_edit_business_viewer_is_read_only_and_outsider_gets_403(): void
    {
        $owner = User::factory()->create();
        $familyMember = User::factory()->create([
            'password' => Hash::make('FamilyMember123!'),
        ]);
        $familyViewer = User::factory()->create();
        $outsider = User::factory()->create();

        $family = Family::query()->create(['owner_id' => $owner->id, 'name' => 'Keluarga Pemilik']);
        FamilyMember::query()->create([
            'family_id' => $family->id,
            'user_id' => $owner->id,
            'role' => 'owner',
            'can_view_private' => true,
        ]);
        FamilyMember::query()->create([
            'family_id' => $family->id,
            'user_id' => $familyMember->id,
            'role' => 'member',
            'can_view_private' => false,
        ]);
        FamilyMember::query()->create([
            'family_id' => $family->id,
            'user_id' => $familyViewer->id,
            'role' => 'viewer',
            'can_view_private' => false,
        ]);

        $business = Business::query()->create([
            'user_id' => $owner->id,
            'family_id' => $family->id,
            'name' => 'Kedai Keluarga',
            'category' => 'Kuliner / F&B',
            'initial_capital' => 2_000_000,
            'cash_balance' => 2_500_000,
            'is_active' => true,
        ]);

        $product = BusinessProduct::query()->create([
            'business_id' => $business->id,
            'user_id' => $owner->id,
            'name' => 'Kopi Bubuk 250g',
            'category' => 'Retail',
            'selling_price' => 65_000,
            'cost_price' => 40_000,
            'stock' => 15,
            'track_stock' => true,
            'is_active' => true,
        ]);

        $pendingOrder = PosOrder::query()->create([
            'order_code' => 'POS-202611-777',
            'business_id' => $business->id,
            'user_id' => $owner->id,
            'customer_name' => 'Pelanggan',
            'payment_method' => 'qris',
            'payment_status' => 'pending',
            'subtotal' => 65_000,
            'discount_amount' => 0,
            'tax_amount' => 0,
            'total_amount' => 65_000,
            'paid_amount' => 0,
            'change_amount' => 0,
        ]);

        // 1. Anggota keluarga non-viewer (role: member) boleh membaca & mengedit seluruh data usaha
        $this->actingAs($familyMember)->getJson('/api/v1/businesses')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.can_edit', true);
        $this->actingAs($familyMember)->getJson("/api/v1/businesses/{$business->id}")
            ->assertOk()
            ->assertJsonPath('data.can_edit', true);

        $this->actingAs($familyMember)->putJson("/api/v1/businesses/{$business->id}", [
            'name' => 'Kedai Keluarga Bersama',
            'initial_capital' => 2_500_000,
        ])->assertOk()->assertJsonPath('data.name', 'Kedai Keluarga Bersama');

        // Edit produk termasuk harga modal (cost_price) tanpa edit saldo stok langsung
        $this->actingAs($familyMember)->putJson("/api/v1/businesses/{$business->id}/products/{$product->id}", [
            'cost_price' => 42_000,
        ])->assertOk()->assertJsonPath('data.cost_price', 42_000);

        $newProdRes = $this->actingAs($familyMember)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Teh Tarik',
            'selling_price' => 18_000,
            'cost_price' => 7_000,
            'stock' => 30,
        ])->assertStatus(201);
        $newProdId = $newProdRes->json('data.id');

        // Buat order POS, batalkan penjualan QRIS pending, dan catat kas usaha
        $qrisByMember = $this->actingAs($familyMember)->postJson("/api/v1/businesses/{$business->id}/orders", [
            'items' => [['product_id' => $newProdId, 'quantity' => 2]],
            'payment_method' => 'qris',
        ])->assertStatus(201);
        $qrisByMemberId = $qrisByMember->json('data.id');

        $this->actingAs($familyMember)
            ->postJson("/api/v1/businesses/{$business->id}/orders/{$qrisByMemberId}/cancel", [
                'reason' => 'Pembeli batal memesan',
            ])
            ->assertOk()
            ->assertJsonPath('data.payment_status', 'cancelled');

        $this->actingAs($familyMember)
            ->postJson("/api/v1/businesses/{$business->id}/orders/{$pendingOrder->id}/confirm-payment")
            ->assertOk()
            ->assertJsonPath('data.payment_status', 'paid');

        $this->actingAs($familyMember)->postJson("/api/v1/businesses/{$business->id}/ledger", [
            'type' => 'expense',
            'amount' => 50_000,
            'entry_date' => '2026-11-20',
            'category' => 'Operasional',
        ])->assertStatus(201);

        $this->actingAs($familyMember)
            ->deleteJson("/api/v1/businesses/{$business->id}/products/{$newProdId}")
            ->assertOk();

        // Dashboard anggota keluarga memasukkan ringkasan usaha keluarga
        $memberSummary = $this->actingAs($familyMember)->getJson('/api/v1/dashboard/summary')->assertOk();
        $this->assertGreaterThan(0, $memberSummary->json('data.business_summary.count'));

        // Token kasir milik anggota keluarga juga hanya boleh 'pos' & ditolak 403 di route keuangan
        $memberCashierLogin = $this->postJson('/api/v1/auth/login', [
            'email' => $familyMember->email,
            'password' => 'FamilyMember123!',
            'device_type' => 'cashier',
        ])->assertOk();
        $memberCashierToken = $memberCashierLogin->json('data.token');
        $this->withToken($memberCashierToken)->getJson("/api/v1/businesses/{$business->id}/products")->assertOk();
        $this->withToken($memberCashierToken)->getJson('/api/v1/accounts')->assertStatus(403);
        $this->withToken($memberCashierToken)->getJson('/api/v1/families')->assertStatus(403);

        // 2. Role viewer hanya boleh membaca (200) dan ditolak (403) pada semua aksi tulis/edit/hapus
        $this->actingAs($familyViewer)->getJson('/api/v1/businesses')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.can_edit', false);
        $this->actingAs($familyViewer)->getJson("/api/v1/businesses/{$business->id}")
            ->assertOk()
            ->assertJsonPath('data.can_edit', false);
        $this->actingAs($familyViewer)->getJson("/api/v1/businesses/{$business->id}/products")->assertOk();
        $this->actingAs($familyViewer)->getJson("/api/v1/businesses/{$business->id}/orders")->assertOk();
        $this->actingAs($familyViewer)->getJson("/api/v1/businesses/{$business->id}/orders/{$pendingOrder->id}")->assertOk();
        $this->actingAs($familyViewer)->getJson("/api/v1/businesses/{$business->id}/ledger")->assertOk();
        $this->actingAs($familyViewer)->getJson("/api/v1/businesses/{$business->id}/audit-logs")->assertOk();

        $this->actingAs($familyViewer)->postJson('/api/v1/businesses', ['name' => 'Usaha Viewer'])->assertStatus(403);
        $this->actingAs($familyViewer)->putJson("/api/v1/businesses/{$business->id}", ['name' => 'Diubah Viewer'])->assertStatus(403);
        $this->actingAs($familyViewer)->deleteJson("/api/v1/businesses/{$business->id}")->assertStatus(403);
        $this->actingAs($familyViewer)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Produk Viewer',
            'selling_price' => 10_000,
        ])->assertStatus(403);
        $this->actingAs($familyViewer)->putJson("/api/v1/businesses/{$business->id}/products/{$product->id}", [
            'cost_price' => 1_000,
        ])->assertStatus(403);
        $this->actingAs($familyViewer)->deleteJson("/api/v1/businesses/{$business->id}/products/{$product->id}")->assertStatus(403);
        $this->actingAs($familyViewer)->postJson("/api/v1/businesses/{$business->id}/orders", [
            'items' => [['product_id' => $product->id, 'quantity' => 1]],
            'payment_method' => 'cash',
        ])->assertStatus(403);
        $this->actingAs($familyViewer)->postJson("/api/v1/businesses/{$business->id}/orders/{$qrisByMemberId}/confirm-payment")->assertStatus(403);
        $this->actingAs($familyViewer)->postJson("/api/v1/businesses/{$business->id}/orders/{$qrisByMemberId}/cancel")->assertStatus(403);
        $this->actingAs($familyViewer)->postJson("/api/v1/businesses/{$business->id}/ledger", [
            'type' => 'expense',
            'amount' => 10_000,
            'entry_date' => '2026-11-20',
            'category' => 'Operasional',
        ])->assertStatus(403);

        // 3. Orang di luar keluarga tidak memiliki akses sama sekali (403)
        $this->actingAs($outsider)->getJson('/api/v1/businesses')->assertOk()->assertJsonCount(0, 'data');
        $this->actingAs($outsider)->getJson("/api/v1/businesses/{$business->id}")->assertStatus(403);
        $this->actingAs($outsider)->putJson("/api/v1/businesses/{$business->id}", ['name' => 'Diambil'])->assertStatus(403);
        $this->actingAs($outsider)->deleteJson("/api/v1/businesses/{$business->id}")->assertStatus(403);
        $this->actingAs($outsider)->getJson("/api/v1/businesses/{$business->id}/products")->assertStatus(403);
        $this->actingAs($outsider)->postJson("/api/v1/businesses/{$business->id}/products", [
            'name' => 'Produk Ilegal',
            'selling_price' => 10_000,
        ])->assertStatus(403);
        $this->actingAs($outsider)->putJson("/api/v1/businesses/{$business->id}/products/{$product->id}", [
            'stock' => 999,
        ])->assertStatus(403);
        $this->actingAs($outsider)->deleteJson("/api/v1/businesses/{$business->id}/products/{$product->id}")->assertStatus(403);
        $this->actingAs($outsider)->getJson("/api/v1/businesses/{$business->id}/orders")->assertStatus(403);
        $this->actingAs($outsider)->postJson("/api/v1/businesses/{$business->id}/orders", [
            'items' => [['product_id' => $product->id, 'quantity' => 1]],
            'payment_method' => 'cash',
        ])->assertStatus(403);
        $this->actingAs($outsider)->getJson("/api/v1/businesses/{$business->id}/orders/{$pendingOrder->id}")->assertStatus(403);
        $this->actingAs($outsider)->postJson("/api/v1/businesses/{$business->id}/orders/{$pendingOrder->id}/confirm-payment")->assertStatus(403);
        $this->actingAs($outsider)->postJson("/api/v1/businesses/{$business->id}/orders/{$pendingOrder->id}/cancel")->assertStatus(403);
        $this->actingAs($outsider)->getJson("/api/v1/businesses/{$business->id}/ledger")->assertStatus(403);
        $this->actingAs($outsider)->postJson("/api/v1/businesses/{$business->id}/ledger", [
            'type' => 'expense',
            'amount' => 10_000,
            'entry_date' => '2026-11-20',
            'category' => 'Operasional',
        ])->assertStatus(403);
        $this->actingAs($outsider)->getJson("/api/v1/businesses/{$business->id}/audit-logs")->assertStatus(403);

        // Anggota non-viewer boleh menghapus usaha keluarga
        $this->actingAs($familyMember)->deleteJson("/api/v1/businesses/{$business->id}")->assertOk();
    }

    // ------------------------------------------------------------------
    // POIN 8: Pemeriksaan kepemilikan atas setiap ID dari klien (IDOR guards)
    // ------------------------------------------------------------------
    public function test_ownership_is_enforced_for_all_client_supplied_resource_ids(): void
    {
        $this->seed(CategorySeeder::class);

        $userA = User::factory()->create();
        $userB = User::factory()->create();

        $accA = Account::query()->create([
            'user_id' => $userA->id,
            'family_id' => null,
            'name' => 'Kas A',
            'type' => 'bank',
            'initial_balance' => 5_000_000,
            'current_balance' => 5_000_000,
            'currency' => 'IDR',
            'space' => 'pribadi',
        ]);

        $accB = Account::query()->create([
            'user_id' => $userB->id,
            'family_id' => null,
            'name' => 'Kas B',
            'type' => 'bank',
            'initial_balance' => 5_000_000,
            'current_balance' => 5_000_000,
            'currency' => 'IDR',
            'space' => 'pribadi',
        ]);

        $catExpenseSystem = Category::query()->where('type', 'expense')->where('is_system', true)->firstOrFail();
        $catIncomeSystem = Category::query()->where('type', 'income')->where('is_system', true)->firstOrFail();
        $foreignCustomCat = Category::query()->create([
            'user_id' => $userB->id,
            'family_id' => null,
            'name' => 'Kategori Khusus B',
            'type' => 'expense',
            'is_system' => false,
        ]);

        Storage::fake('local');
        Storage::disk('local')->put('attachments/b-secret.png', 'pngbytes');
        $foreignAttachment = Attachment::query()->create([
            'user_id' => $userB->id,
            'file_name' => 'b-secret.png',
            'disk_path' => 'attachments/b-secret.png',
            'mime_type' => 'image/png',
            'size_bytes' => 8,
        ]);

        // 1. Foreign account_id & to_account_id pada transaksi, tabungan, dana darurat, investasi, tagihan, usaha
        $this->actingAs($userA)->postJson('/api/v1/transactions', [
            'type' => 'expense',
            'category_id' => $catExpenseSystem->id,
            'account_id' => $accB->id,
            'amount' => 50_000,
            'space' => 'pribadi',
            'transaction_date' => '2026-11-20',
        ])->assertStatus(403);

        $this->actingAs($userA)->postJson('/api/v1/transactions', [
            'type' => 'transfer',
            'account_id' => $accA->id,
            'to_account_id' => $accB->id,
            'amount' => 50_000,
            'space' => 'pribadi',
            'transaction_date' => '2026-11-20',
        ])->assertStatus(403);

        $this->actingAs($userA)->postJson('/api/v1/savings-goals', [
            'name' => 'Tabungan IDOR',
            'target_amount' => 1_000_000,
            'start_date' => '2026-11-01',
            'target_date' => '2027-01-01',
            'account_id' => $accB->id,
            'space' => 'pribadi',
        ])->assertStatus(403);

        $unlinkedGoal = SavingsGoal::query()->create([
            'user_id' => $userA->id,
            'family_id' => null,
            'account_id' => null,
            'name' => 'Target A Tanpa Akun',
            'target_amount' => 1_000_000,
            'current_amount' => 0,
            'start_date' => '2026-11-01',
            'target_date' => '2027-01-01',
            'space' => 'pribadi',
            'status' => 'active',
        ]);

        $this->actingAs($userA)->postJson("/api/v1/savings-goals/{$unlinkedGoal->id}/contributions", [
            'source_account_id' => $accB->id,
            'amount' => 100_000,
            'contribution_date' => '2026-11-20',
        ])->assertStatus(403);

        $this->actingAs($userA)->postJson('/api/v1/emergency-funds', [
            'name' => 'Darurat IDOR',
            'target_amount' => 5_000_000,
            'space' => 'pribadi',
            'account_ids' => [$accB->id],
        ])->assertStatus(403);

        $unlinkedFund = EmergencyFund::query()->create([
            'user_id' => $userA->id,
            'family_id' => null,
            'name' => 'Darurat A',
            'target_amount' => 5_000_000,
            'current_amount' => 0,
            'space' => 'pribadi',
            'account_ids' => [],
        ]);

        $this->actingAs($userA)->postJson("/api/v1/emergency-funds/{$unlinkedFund->id}/transactions", [
            'type' => 'deposit',
            'account_id' => $accB->id,
            'amount' => 100_000,
            'transaction_date' => '2026-11-20',
        ])->assertStatus(403);

        $this->actingAs($userA)->postJson('/api/v1/investments', [
            'name' => 'Emas IDOR',
            'platform' => 'Pegadaian',
            'type' => 'digital_gold',
            'purchase_date' => '2026-11-20',
            'units' => 1,
            'unit_label' => 'gram',
            'buy_price_per_unit' => 1_000_000,
            'current_market_price' => 1_000_000,
            'space' => 'pribadi',
            'source_account_id' => $accB->id,
        ])->assertStatus(403);

        $invA = Investment::query()->create([
            'user_id' => $userA->id,
            'family_id' => null,
            'name' => 'Saham A',
            'platform' => 'Stockbit',
            'type' => 'stock',
            'purchase_date' => '2026-11-01',
            'units' => 10,
            'unit_label' => 'lembar',
            'buy_price_per_unit' => 10_000,
            'total_cost' => 100_000,
            'current_market_price' => 10_000,
            'space' => 'pribadi',
            'price_source' => 'manual',
        ]);

        $this->actingAs($userA)->postJson("/api/v1/investments/{$invA->id}/transactions", [
            'type' => 'dividend',
            'units' => 0,
            'price_per_unit' => 50_000,
            'account_id' => $accB->id,
            'transaction_date' => '2026-11-20',
        ])->assertStatus(403);

        $this->actingAs($userA)->postJson('/api/v1/bills', [
            'name' => 'Tagihan IDOR',
            'category_id' => $catExpenseSystem->id,
            'account_id' => $accB->id,
            'amount' => 100_000,
            'due_date' => '2026-12-01',
            'frequency' => 'monthly',
            'space' => 'pribadi',
        ])->assertStatus(403);

        $this->actingAs($userA)->postJson('/api/v1/businesses', [
            'name' => 'Usaha IDOR Modal',
            'initial_capital' => 100_000,
            'source_account_id' => $accB->id,
        ])->assertStatus(403);

        // 2. Foreign custom category_id pada transaksi, anggaran, tagihan
        $this->actingAs($userA)->postJson('/api/v1/transactions', [
            'type' => 'expense',
            'category_id' => $foreignCustomCat->id,
            'account_id' => $accA->id,
            'amount' => 50_000,
            'space' => 'pribadi',
            'transaction_date' => '2026-11-20',
        ])->assertStatus(403);

        $this->actingAs($userA)->postJson('/api/v1/budgets', [
            'category_id' => $foreignCustomCat->id,
            'period' => 'monthly',
            'month' => 11,
            'year' => 2026,
            'space' => 'pribadi',
            'amount_limit' => 500_000,
        ])->assertStatus(403);

        $this->actingAs($userA)->postJson('/api/v1/bills', [
            'name' => 'Tagihan Kategori B',
            'category_id' => $foreignCustomCat->id,
            'amount' => 100_000,
            'due_date' => '2026-12-01',
            'frequency' => 'monthly',
            'space' => 'pribadi',
        ])->assertStatus(403);

        // 3. Foreign attachment_id pada transaksi dan download attachment
        $this->actingAs($userA)->postJson('/api/v1/transactions', [
            'type' => 'income',
            'category_id' => $catIncomeSystem->id,
            'account_id' => $accA->id,
            'amount' => 50_000,
            'space' => 'pribadi',
            'transaction_date' => '2026-11-20',
            'attachment_id' => $foreignAttachment->id,
        ])->assertStatus(403);

        $this->actingAs($userA)->getJson("/api/v1/attachments/{$foreignAttachment->id}")->assertStatus(403);

        // 4. Cross-business product_id & cross-business order pada POS
        $bizA = Business::query()->create([
            'user_id' => $userA->id,
            'name' => 'Usaha A',
            'category' => 'Retail / Toko',
            'initial_capital' => 1_000_000,
            'cash_balance' => 1_000_000,
            'is_active' => true,
        ]);
        $bizB = Business::query()->create([
            'user_id' => $userB->id,
            'name' => 'Usaha B',
            'category' => 'Retail / Toko',
            'initial_capital' => 1_000_000,
            'cash_balance' => 1_000_000,
            'is_active' => true,
        ]);
        $prodB = BusinessProduct::query()->create([
            'business_id' => $bizB->id,
            'user_id' => $userB->id,
            'name' => 'Produk Milik B',
            'category' => 'Umum',
            'selling_price' => 30_000,
            'cost_price' => 10_000,
            'stock' => 10,
            'track_stock' => true,
            'is_active' => true,
        ]);
        $orderB = PosOrder::query()->create([
            'order_code' => 'POS-202611-888',
            'business_id' => $bizB->id,
            'user_id' => $userB->id,
            'payment_method' => 'qris',
            'payment_status' => 'pending',
            'subtotal' => 30_000,
            'discount_amount' => 0,
            'tax_amount' => 0,
            'total_amount' => 30_000,
            'paid_amount' => 0,
            'change_amount' => 0,
        ]);

        // User A mencoba memasukkan product_id milik B ke order Usaha A
        $this->actingAs($userA)->postJson("/api/v1/businesses/{$bizA->id}/orders", [
            'items' => [['product_id' => $prodB->id, 'quantity' => 1]],
            'payment_method' => 'cash',
        ])->assertStatus(403);

        // User A mencoba mengakses/konfirmasi/batalkan order atau ubah produk milik Usaha B lewat route Usaha A
        $this->actingAs($userA)->putJson("/api/v1/businesses/{$bizA->id}/products/{$prodB->id}", ['stock' => 99])->assertStatus(403);
        $this->actingAs($userA)->deleteJson("/api/v1/businesses/{$bizA->id}/products/{$prodB->id}")->assertStatus(403);
        $this->actingAs($userA)->getJson("/api/v1/businesses/{$bizA->id}/orders/{$orderB->id}")->assertStatus(403);
        $this->actingAs($userA)->postJson("/api/v1/businesses/{$bizA->id}/orders/{$orderB->id}/confirm-payment")->assertStatus(403);
        $this->actingAs($userA)->postJson("/api/v1/businesses/{$bizA->id}/orders/{$orderB->id}/cancel")->assertStatus(403);
    }
}
