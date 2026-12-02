<?php

use App\Http\Controllers\Api\V1\AccountController;
use App\Http\Controllers\Api\V1\AuthController;
use App\Http\Controllers\Api\V1\BillController;
use App\Http\Controllers\Api\V1\BudgetController;
use App\Http\Controllers\Api\V1\BusinessController;
use App\Http\Controllers\Api\V1\CategoryController;
use App\Http\Controllers\Api\V1\DashboardController;
use App\Http\Controllers\Api\V1\EmergencyFundController;
use App\Http\Controllers\Api\V1\FamilyController;
use App\Http\Controllers\Api\V1\InvestmentController;
use App\Http\Controllers\Api\V1\NotificationController;
use App\Http\Controllers\Api\V1\ReportController;
use App\Http\Controllers\Api\V1\SavingsGoalController;
use App\Http\Controllers\Api\V1\TransactionController;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function () {
    // Public Authentication Endpoints (rate limited)
    Route::middleware('throttle:30,1')->group(function () {
        Route::post('/auth/register', [AuthController::class, 'register']);
    });

    Route::post('/auth/login', [AuthController::class, 'login'])->middleware('throttle:login');

    Route::middleware('throttle:10,1')->group(function () {
        Route::post('/auth/forgot-password', [AuthController::class, 'forgotPassword']);
        Route::post('/auth/reset-password', [AuthController::class, 'resetPassword']);
    });

    // Token-scoped public media routes & QRIS payment gateway webhook
    Route::get('/business-media/products/{product}/{token}', [BusinessController::class, 'productImage']);
    Route::get('/business-media/businesses/{business}/qris/{token}', [BusinessController::class, 'businessQrisImage']);
    Route::post('/pos/qris/webhook', [BusinessController::class, 'qrisWebhook'])->middleware('throttle:60,1');

    // Sanctum POS + Session Lifecycle Endpoints (accessible by 'pos' and '*' tokens)
    Route::middleware(['auth:sanctum', 'ability:pos', 'throttle:120,1'])->group(function () {
        Route::post('/auth/logout', [AuthController::class, 'logout']);
        Route::post('/auth/refresh', [AuthController::class, 'refresh']);
        Route::get('/auth/me', [AuthController::class, 'me']);

        // Businesses & POS + QRIS (Owner-only)
        Route::get('/businesses', [BusinessController::class, 'index']);
        Route::post('/businesses', [BusinessController::class, 'store']);
        Route::get('/businesses/{business}', [BusinessController::class, 'show']);
        Route::put('/businesses/{business}', [BusinessController::class, 'update']);
        Route::delete('/businesses/{business}', [BusinessController::class, 'destroy']);

        Route::get('/businesses/{business}/products', [BusinessController::class, 'products']);
        Route::post('/businesses/{business}/products', [BusinessController::class, 'storeProduct']);
        Route::put('/businesses/{business}/products/{product}', [BusinessController::class, 'updateProduct']);
        Route::delete('/businesses/{business}/products/{product}', [BusinessController::class, 'destroyProduct']);

        Route::get('/businesses/{business}/orders', [BusinessController::class, 'orders']);
        Route::post('/businesses/{business}/orders', [BusinessController::class, 'storeOrder']);
        Route::get('/businesses/{business}/orders/{order}', [BusinessController::class, 'showOrder']);
        Route::post('/businesses/{business}/orders/{order}/confirm-payment', [BusinessController::class, 'confirmOrderPayment']);
        Route::post('/businesses/{business}/orders/{order}/cancel', [BusinessController::class, 'cancelOrder']);

        Route::get('/businesses/{business}/ledger', [BusinessController::class, 'ledger']);
        Route::post('/businesses/{business}/ledger', [BusinessController::class, 'storeLedgerEntry']);
        Route::get('/businesses/{business}/audit-logs', [BusinessController::class, 'auditLogs']);
    });

    // Sanctum Personal & Family Finance Endpoints (denied with 403 for 'pos'-only tokens)
    Route::middleware(['auth:sanctum', 'ability:finance', 'throttle:120,1'])->group(function () {
        Route::put('/auth/me', [AuthController::class, 'updateProfile']);
        Route::put('/auth/password', [AuthController::class, 'changePassword']);
        Route::get('/auth/devices', [AuthController::class, 'devices']);
        Route::delete('/auth/devices/{tokenId}', [AuthController::class, 'revokeDevice'])->whereNumber('tokenId');

        // Dashboard
        Route::get('/dashboard/summary', [DashboardController::class, 'summary']);
        Route::get('/dashboard/cash-flow', [DashboardController::class, 'cashFlow']);
        Route::get('/dashboard/expense-categories', [DashboardController::class, 'expenseCategories']);
        Route::get('/dashboard/recent-transactions', [DashboardController::class, 'recentTransactions']);

        // Families & Members
        Route::get('/families', [FamilyController::class, 'index']);
        Route::post('/families', [FamilyController::class, 'store']);
        Route::get('/families/{family}', [FamilyController::class, 'show']);
        Route::put('/families/{family}', [FamilyController::class, 'update']);
        Route::post('/families/{family}/members', [FamilyController::class, 'addMember']);
        Route::patch('/families/{family}/members/{memberId}', [FamilyController::class, 'updateMember']);
        Route::delete('/families/{family}/members/{memberId}', [FamilyController::class, 'removeMember']);

        // Accounts
        Route::apiResource('/accounts', AccountController::class);
        Route::get('/accounts/{account}/transactions', [AccountController::class, 'transactions']);

        // Categories
        Route::apiResource('/categories', CategoryController::class)->except(['show']);

        // Attachments, Export & Transactions
        Route::get('/transactions/export', [TransactionController::class, 'export']);
        Route::post('/attachments', [TransactionController::class, 'uploadAttachment']);
        Route::get('/attachments/{attachment}', [TransactionController::class, 'downloadAttachment']);
        Route::apiResource('/transactions', TransactionController::class);

        // Budgets
        Route::apiResource('/budgets', BudgetController::class);

        // Savings Goals
        Route::get('/savings-goals', [SavingsGoalController::class, 'index']);
        Route::post('/savings-goals', [SavingsGoalController::class, 'store']);
        Route::post('/savings-goals/{savingsGoal}/contributions', [SavingsGoalController::class, 'contribute']);
        Route::get('/savings-goals/{savingsGoal}/history', [SavingsGoalController::class, 'history']);

        // Emergency Funds
        Route::get('/emergency-funds', [EmergencyFundController::class, 'index']);
        Route::post('/emergency-funds', [EmergencyFundController::class, 'store']);
        Route::put('/emergency-funds/{emergencyFund}', [EmergencyFundController::class, 'update']);
        Route::post('/emergency-funds/{emergencyFund}/transactions', [EmergencyFundController::class, 'transact']);

        // Investments
        Route::get('/investments', [InvestmentController::class, 'index']);
        Route::post('/investments', [InvestmentController::class, 'store']);
        Route::get('/investments/{investment}', [InvestmentController::class, 'show']);
        Route::put('/investments/{investment}', [InvestmentController::class, 'update']);
        Route::post('/investments/{investment}/transactions', [InvestmentController::class, 'transact']);

        // Bills
        Route::get('/bills', [BillController::class, 'index']);
        Route::post('/bills', [BillController::class, 'store']);
        Route::put('/bills/{bill}', [BillController::class, 'update']);
        Route::post('/bills/{bill}/payments', [BillController::class, 'recordPayment']);

        // Notifications
        Route::get('/notifications', [NotificationController::class, 'index']);
        Route::post('/notifications/{notification}/read', [NotificationController::class, 'markRead']);

        // Metadata & Reports
        Route::get('/meta/years', [ReportController::class, 'availableYears']);
        Route::get('/reports/monthly', [ReportController::class, 'monthly']);
        Route::get('/reports/yearly', [ReportController::class, 'yearly']);
        Route::get('/reports/multi-year', [ReportController::class, 'multiYear']);
        Route::get('/reports/cash-flow', [ReportController::class, 'cashFlow']);
        Route::get('/reports/expenses', [ReportController::class, 'expenses']);
        Route::get('/reports/income', [ReportController::class, 'income']);
    });

    // Default-deny fallback for any other /api/v1/* path
    Route::any('{any}', function () {
        return response()->json([
            'success' => false,
            'message' => 'Endpoint tidak ditemukan.',
        ], 404);
    })->where('any', '.*')->middleware(['auth:sanctum', 'ability:finance']);
});
