<?php

namespace App\Services;

class QrisService
{
    public function crc16CcittFalse(string $payload): string
    {
        $crc = 0xFFFF;
        $len = strlen($payload);
        for ($i = 0; $i < $len; $i++) {
            $crc ^= ord($payload[$i]) << 8;
            for ($bit = 0; $bit < 8; $bit++) {
                if (($crc & 0x8000) !== 0) {
                    $crc = (($crc << 1) ^ 0x1021) & 0xFFFF;
                } else {
                    $crc = ($crc << 1) & 0xFFFF;
                }
            }
        }

        return strtoupper(str_pad(dechex($crc), 4, '0', STR_PAD_LEFT));
    }

    public function buildDynamicQrisPayload(?string $staticPayload, string $merchantName, float $amount, string $referenceCode): string
    {
        $roundedAmount = max(1, (int) round($amount));
        $cleanStatic = trim((string) $staticPayload);
        $parsed = $cleanStatic !== '' ? $this->parseTopLevelTlv($cleanStatic) : null;

        $cleanRef = substr(preg_replace('/[^A-Za-z0-9_-]/', '', $referenceCode) ?: 'POSORDER', 0, 25);
        $refSubTag = $this->encodeTlv('01', $cleanRef);

        if ($parsed !== null && count($parsed) >= 4) {
            $filtered = array_values(array_filter(
                $parsed,
                fn (array $t) => ! in_array($t['tag'], ['01', '54', '62', '63'], true)
            ));

            $existing62 = '';
            foreach ($parsed as $tagItem) {
                if ($tagItem['tag'] === '62') {
                    $existing62 = $tagItem['value'];
                    break;
                }
            }
            $existing62Sub = $existing62 !== '' ? $this->parseTopLevelTlv($existing62) : null;
            $tag62Value = $refSubTag;
            if ($existing62Sub !== null) {
                foreach ($existing62Sub as $sub) {
                    if ($sub['tag'] !== '01') {
                        $tag62Value .= $this->encodeTlv($sub['tag'], $sub['value']);
                    }
                }
            }

            $rebuilt = [];
            $inserted01 = false;
            $inserted54 = false;

            foreach ($filtered as $item) {
                if ($item['tag'] === '00') {
                    $rebuilt[] = $this->encodeTlv('00', $item['value']);
                    $rebuilt[] = $this->encodeTlv('01', '12');
                    $inserted01 = true;
                    continue;
                }
                if (! $inserted54 && (int) $item['tag'] > 54) {
                    $rebuilt[] = $this->encodeTlv('54', (string) $roundedAmount);
                    $inserted54 = true;
                }
                $rebuilt[] = $this->encodeTlv($item['tag'], $item['value']);
            }

            if (! $inserted01) {
                array_unshift($rebuilt, $this->encodeTlv('01', '12'));
            }
            if (! $inserted54) {
                $rebuilt[] = $this->encodeTlv('54', (string) $roundedAmount);
            }
            $rebuilt[] = $this->encodeTlv('62', $tag62Value);

            $body = implode('', $rebuilt).'6304';

            return $body.$this->crc16CcittFalse($body);
        }

        $safeMerchant = substr(trim(preg_replace('/[^A-Za-z0-9 .,-]/', '', $merchantName) ?: ''), 0, 25) ?: 'MERCHANT POS';
        $merchantInfo26 = $this->encodeTlv('00', 'ID.CO.QRIS.WWW')
            .$this->encodeTlv('01', '936000000000000001')
            .$this->encodeTlv('03', 'UMI');

        $body = implode('', [
            $this->encodeTlv('00', '01'),
            $this->encodeTlv('01', '12'),
            $this->encodeTlv('26', $merchantInfo26),
            $this->encodeTlv('52', '5812'),
            $this->encodeTlv('53', '360'),
            $this->encodeTlv('54', (string) $roundedAmount),
            $this->encodeTlv('58', 'ID'),
            $this->encodeTlv('59', $safeMerchant),
            $this->encodeTlv('60', 'JAKARTA'),
            $this->encodeTlv('61', '12340'),
            $this->encodeTlv('62', $refSubTag),
        ]).'6304';

        return $body.$this->crc16CcittFalse($body);
    }

    public function isSafeHttpUrl(?string $url): bool
    {
        if (! $url) {
            return false;
        }
        $trimmed = trim($url);
        if ($trimmed === '' || str_contains($trimmed, '..')) {
            return false;
        }
        if (str_starts_with($trimmed, '/api/v1/business-media/') || str_starts_with($trimmed, '/src/assets/')) {
            return true;
        }
        $scheme = strtolower((string) parse_url($trimmed, PHP_URL_SCHEME));

        return in_array($scheme, ['http', 'https'], true);
    }

    private function parseTopLevelTlv(string $raw): ?array
    {
        $clean = trim($raw);
        if (! str_starts_with($clean, '0002')) {
            return null;
        }
        $tags = [];
        $i = 0;
        $totalLen = strlen($clean);

        while ($i + 4 <= $totalLen) {
            $tag = substr($clean, $i, 2);
            $lenStr = substr($clean, $i + 2, 2);
            if (! ctype_digit($tag) || ! ctype_digit($lenStr)) {
                return null;
            }
            $len = (int) $lenStr;
            $valStart = $i + 4;
            if ($valStart + $len > $totalLen) {
                return null;
            }
            $tags[] = ['tag' => $tag, 'value' => substr($clean, $valStart, $len)];
            $i = $valStart + $len;
        }

        return $i === $totalLen ? $tags : null;
    }

    private function encodeTlv(string $tag, string $value): string
    {
        return $tag.str_pad((string) strlen($value), 2, '0', STR_PAD_LEFT).$value;
    }
}
