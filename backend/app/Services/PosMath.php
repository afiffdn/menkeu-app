<?php

namespace App\Services;

use Illuminate\Validation\ValidationException;

class PosMath
{
    public static function roundRupiah(float|int|string $value): int
    {
        return (int) round((float) $value, 0, PHP_ROUND_HALF_UP);
    }

    public static function parseDecimal(
        mixed $raw,
        string $field = 'quantity',
        int $maxScale = 3,
        bool $allowNegative = false,
        ?float $max = null,
    ): float {
        if (is_bool($raw) || $raw === null || $raw === '') {
            throw ValidationException::withMessages([$field => ["Nilai {$field} wajib diisi."]]);
        }

        $str = is_string($raw) ? trim($raw) : (string) $raw;
        $normalized = str_replace(',', '.', $str);

        if (! preg_match('/^-?\d+(?:\.\d+)?$/', $normalized)) {
            throw ValidationException::withMessages([$field => ["Format angka {$field} tidak valid."]]);
        }

        if (str_contains($normalized, '.')) {
            $decimals = explode('.', $normalized, 2)[1];
            $trimmedDecimals = rtrim($decimals, '0');
            if (strlen($trimmedDecimals) > $maxScale) {
                throw ValidationException::withMessages([
                    $field => ["Nilai {$field} maksimal {$maxScale} angka di belakang koma."],
                ]);
            }
        }

        $value = round((float) $normalized, $maxScale, PHP_ROUND_HALF_UP);
        if (! $allowNegative && $value < 0) {
            throw ValidationException::withMessages([$field => ["Nilai {$field} tidak boleh negatif."]]);
        }
        if ($max !== null && $value > $max) {
            throw ValidationException::withMessages([$field => ["Nilai {$field} melebihi batas maksimum {$max}."]]);
        }

        return $value;
    }

    public static function parseOptionalDecimal(
        mixed $raw,
        string $field,
        float $default = 0.0,
        int $maxScale = 3,
        bool $allowNegative = false,
    ): float {
        if ($raw === null || $raw === '') {
            return $default;
        }

        return self::parseDecimal($raw, $field, $maxScale, $allowNegative);
    }

    public static function toThousandths(float|int|string $qty): int
    {
        return (int) round(((float) $qty) * 1000, 0, PHP_ROUND_HALF_UP);
    }

    public static function fromThousandths(int $thousandths): float
    {
        return round($thousandths / 1000, 3, PHP_ROUND_HALF_UP);
    }

    public static function isWholeNumber(float $value): bool
    {
        return abs($value - round($value)) < 1e-6;
    }

    /**
     * Exact server & client shared rounding/tax calculation in whole Rupiah.
     *
     * @param  array<int, array{selling_price: int|float, cost_price: int|float, quantity: float}>  $items
     * @return array{
     *     subtotal: int,
     *     discount_amount: int,
     *     tax_enabled: bool,
     *     tax_rate: float,
     *     tax_inclusive: bool,
     *     tax_amount: int,
     *     total_amount: int,
     *     total_cost: int,
     *     estimated_profit: int,
     *     total_items: float
     * }
     */
    public static function calculateOrderTotals(
        array $items,
        int|float $rawDiscount,
        bool $taxEnabled,
        float $taxRate,
        bool $taxInclusive,
    ): array {
        $subtotal = 0;
        $totalCost = 0;
        $totalItemsThousandths = 0;

        foreach ($items as $item) {
            $qty = max(0.0, round((float) ($item['quantity'] ?? 0), 3, PHP_ROUND_HALF_UP));
            if ($qty <= 0) {
                continue;
            }
            $unitPrice = max(0, self::roundRupiah($item['selling_price'] ?? 0));
            $costPrice = max(0, self::roundRupiah($item['cost_price'] ?? 0));

            $lineTotal = self::roundRupiah($unitPrice * $qty);
            $lineCost = self::roundRupiah($costPrice * $qty);

            $subtotal += $lineTotal;
            $totalCost += $lineCost;
            $totalItemsThousandths += self::toThousandths($qty);
        }

        $discount = min($subtotal, max(0, self::roundRupiah($rawDiscount)));
        $taxableBase = max(0, $subtotal - $discount);
        $safeRate = $taxEnabled ? min(100.0, max(0.0, round($taxRate, 2, PHP_ROUND_HALF_UP))) : 0.0;

        if (! $taxEnabled || $safeRate <= 0.0 || $taxableBase <= 0) {
            $taxAmount = 0;
            $totalAmount = $taxableBase;
            $netSales = $taxableBase;
        } elseif ($taxInclusive) {
            $totalAmount = $taxableBase;
            $taxAmount = self::roundRupiah(($taxableBase * $safeRate) / (100.0 + $safeRate));
            $netSales = max(0, $totalAmount - $taxAmount);
        } else {
            $taxAmount = self::roundRupiah($taxableBase * ($safeRate / 100.0));
            $totalAmount = $taxableBase + $taxAmount;
            $netSales = $taxableBase;
        }

        return [
            'subtotal' => $subtotal,
            'discount_amount' => $discount,
            'tax_enabled' => $taxEnabled,
            'tax_rate' => $safeRate,
            'tax_inclusive' => $taxInclusive,
            'tax_amount' => $taxAmount,
            'total_amount' => $totalAmount,
            'total_cost' => $totalCost,
            'estimated_profit' => $netSales - $totalCost,
            'total_items' => self::fromThousandths($totalItemsThousandths),
        ];
    }

    public static function decodeBase64Payload(string $rawContent, string $field = 'image'): string
    {
        $trimmed = trim($rawContent);
        $stripped = str_contains($trimmed, ',') ? explode(',', $trimmed, 2)[1] : $trimmed;
        $stripped = preg_replace('/\s+/', '', $stripped) ?? '';

        $binary = base64_decode($stripped, true);
        if ($binary === false || $binary === '') {
            throw ValidationException::withMessages([$field => ['Data gambar base64 tidak valid.']]);
        }

        return $binary;
    }

    /**
     * Inspect actual file binary magic bytes & image headers rather than trusting file extension or MIME header.
     *
     * @param  array<int, string>  $allowedMimes  Subset of ['image/jpeg', 'image/png', 'image/webp']
     */
    public static function inspectImageBinary(
        string $binary,
        array $allowedMimes,
        int $maxBytes,
        string $field = 'image',
        string $label = 'gambar',
    ): string {
        $size = strlen($binary);
        if ($size <= 0) {
            throw ValidationException::withMessages([$field => ["File {$label} kosong atau tidak valid."]]);
        }
        if ($size > $maxBytes) {
            $limitText = $maxBytes >= 1_048_576
                ? round($maxBytes / 1_048_576, 1).' MB'
                : round($maxBytes / 1024).' KB';
            throw ValidationException::withMessages([$field => ["Ukuran {$label} melebihi batas maksimal {$limitText}."]]);
        }

        $detectedMime = self::detectImageMagicMime($binary);
        if ($detectedMime === null || ! in_array($detectedMime, $allowedMimes, true)) {
            $allowedNames = array_map(fn (string $m) => match ($m) {
                'image/jpeg' => 'JPG',
                'image/png' => 'PNG',
                'image/webp' => 'WEBP',
                default => $m,
            }, $allowedMimes);
            $joined = implode(' atau ', $allowedNames);
            throw ValidationException::withMessages([
                $field => ["Isi file {$label} harus berupa gambar {$joined} yang valid."],
            ]);
        }

        $info = @getimagesizefromstring($binary);
        if ($info === false || ($info[0] ?? 0) <= 0 || ($info[1] ?? 0) <= 0) {
            throw ValidationException::withMessages([
                $field => ["Struktur file {$label} rusak atau bukan gambar yang valid."],
            ]);
        }

        $expectedType = match ($detectedMime) {
            'image/jpeg' => IMAGETYPE_JPEG,
            'image/png' => IMAGETYPE_PNG,
            'image/webp' => IMAGETYPE_WEBP,
            default => null,
        };
        if ($expectedType !== null && ($info[2] ?? null) !== $expectedType) {
            throw ValidationException::withMessages([
                $field => ["Format isi file {$label} tidak sesuai."],
            ]);
        }

        return $detectedMime;
    }

    public static function detectImageMagicMime(string $binary): ?string
    {
        $len = strlen($binary);
        if ($len >= 3 && substr($binary, 0, 3) === "\xFF\xD8\xFF") {
            return 'image/jpeg';
        }
        if ($len >= 8 && substr($binary, 0, 8) === "\x89\x50\x4E\x47\x0D\x0A\x1A\x0A") {
            return 'image/png';
        }
        if (
            $len >= 16
            && substr($binary, 0, 4) === 'RIFF'
            && substr($binary, 8, 4) === 'WEBP'
            && in_array(substr($binary, 12, 4), ['VP8 ', 'VP8L', 'VP8X'], true)
        ) {
            return 'image/webp';
        }

        return null;
    }
}
