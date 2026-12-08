import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDynamicQrisPayload, crc16CcittFalse, isInternalBusinessMediaUrl, isSafeHttpUrl } from './qris';
import { computeCartTotals, computeProductMargin } from './pos';

test('crc16CcittFalse computes standard EMVCo CRC-16 checksum', () => {
  // Standard ASCII vector "123456789" yields 0x29B1 under CRC-16/CCITT-FALSE
  assert.equal(crc16CcittFalse('123456789'), '29B1');
});

test('buildDynamicQrisPayload injects dynamic indicator, nominal amount, and valid trailing CRC', () => {
  const staticSample =
    '00020101021126610014ID.CO.QRIS.WWW0118936009140000000001021000000000010303UMI5204581253033605802ID5912Kopi Pratama6007JAKARTA6105123406304';
  const staticFull = `${staticSample}${crc16CcittFalse(staticSample)}`;

  const { payload, mode } = buildDynamicQrisPayload({
    staticPayload: staticFull,
    merchantName: 'Kopi Pratama',
    amount: 45000,
    referenceCode: 'POS-202611-009',
  });

  assert.equal(mode, 'dynamic_from_merchant');
  assert.ok(payload.includes('010212'), 'Point of Initiation Method should switch to dynamic (12)');
  assert.ok(payload.includes('540545000'), 'Amount tag 54 should encode 45000');
  assert.ok(payload.includes('POS-202611-009'), 'Reference code should be embedded in tag 62');

  const bodyWithoutCrc = payload.slice(0, -4);
  const embeddedCrc = payload.slice(-4);
  assert.equal(crc16CcittFalse(bodyWithoutCrc), embeddedCrc);
});

test('buildDynamicQrisPayload builds valid fallback payload when static QRIS is absent', () => {
  const { payload, mode } = buildDynamicQrisPayload({
    staticPayload: null,
    merchantName: 'Warung Maju',
    amount: 28500,
    referenceCode: 'POS-101',
  });

  assert.equal(mode, 'demo_emvco');
  assert.ok(payload.includes('540528500'));
  assert.equal(crc16CcittFalse(payload.slice(0, -4)), payload.slice(-4));
});

test('isSafeHttpUrl rejects javascript and data URIs while permitting safe URLs', () => {
  assert.equal(isSafeHttpUrl('https://cdn.example.com/kopi.jpg'), true);
  assert.equal(isSafeHttpUrl('http://localhost:3000/img.png'), true);
  assert.equal(isSafeHttpUrl('/api/v1/business-media/products/1/abc123'), true);
  assert.equal(isSafeHttpUrl('/src/assets/images/pos_kopi_susu_1795958953074.jpg'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeHttpUrl('/api/v1/business-media/products/../../etc/passwd'), false);
});

test('isInternalBusinessMediaUrl recognizes both relative and absolute backend media URLs', () => {
  assert.equal(isInternalBusinessMediaUrl('/api/v1/business-media/products/5/tok123'), true);
  assert.equal(
    isInternalBusinessMediaUrl('https://menkeu-app-production.up.railway.app/api/v1/business-media/products/5/tok123'),
    true
  );
  assert.equal(isInternalBusinessMediaUrl('https://cdn.example.com/keripik.jpg'), false);
  assert.equal(isInternalBusinessMediaUrl('/src/assets/images/pos_kopi_susu_1795958953074.jpg'), false);
});

test('computeCartTotals calculates subtotal, clamped discount, tax, cost, and estimated profit', () => {
  const totals = computeCartTotals(
    [
      { product_id: 1, selling_price: 22000, cost_price: 9000, quantity: 2 },
      { product_id: 2, selling_price: 25000, cost_price: 11000, quantity: 1 },
    ],
    5000,
    10
  );

  assert.equal(totals.total_items, 3);
  assert.equal(totals.subtotal, 69000);
  assert.equal(totals.discount_amount, 5000);
  assert.equal(totals.tax_amount, 6400); // 10% of (69000 - 5000)
  assert.equal(totals.total_amount, 70400);
  assert.equal(totals.total_cost, 29000);
  assert.equal(totals.estimated_profit, 35000);
});

test('computeCartTotals supports 3-decimal comma/dot quantities, whole-Rupiah rounding, and inclusive tax', () => {
  const exclusive = computeCartTotals(
    [
      { product_id: 1, selling_price: 20000, cost_price: 12000, quantity: '1,5' },
      { product_id: 2, selling_price: 100000, cost_price: 60000, quantity: '0,001' },
    ],
    0,
    11,
    { taxInclusive: false }
  );
  assert.equal(exclusive.total_items, 1.501);
  assert.equal(exclusive.subtotal, 30100);
  assert.equal(exclusive.tax_amount, 3311);
  assert.equal(exclusive.total_amount, 33411);
  assert.equal(exclusive.total_cost, 18060);

  const inclusive = computeCartTotals(
    [{ product_id: 1, selling_price: 22200, cost_price: 12000, quantity: 1 }],
    0,
    11,
    { taxInclusive: true }
  );
  assert.equal(inclusive.subtotal, 22200);
  assert.equal(inclusive.tax_amount, 2200);
  assert.equal(inclusive.total_amount, 22200);
  assert.equal(inclusive.estimated_profit, 8000);
});

test('computeProductMargin handles zero selling price cleanly', () => {
  assert.deepEqual(computeProductMargin(25000, 10000), {
    profitPerUnit: 15000,
    marginPercent: 60,
  });
  assert.deepEqual(computeProductMargin(0, 5000), {
    profitPerUnit: -5000,
    marginPercent: 0,
  });
});
