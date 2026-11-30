/**
 * Pure EMVCo QRIS payload parser, dynamic nominal injector, CRC-16/CCITT-FALSE
 * calculator, and safe image/resource URL validator.
 */

export function crc16CcittFalse(payloadWithoutCrcValue: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payloadWithoutCrcValue.length; i += 1) {
    crc ^= payloadWithoutCrcValue.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

interface TlvTag {
  tag: string;
  value: string;
}

function parseTopLevelTlv(raw: string): TlvTag[] | null {
  const clean = raw.trim();
  if (!clean.startsWith('0002')) return null;

  const tags: TlvTag[] = [];
  let i = 0;
  while (i + 4 <= clean.length) {
    const tag = clean.slice(i, i + 2);
    const lenStr = clean.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) {
      return null;
    }
    const len = Number(lenStr);
    const valStart = i + 4;
    const valEnd = valStart + len;
    if (valEnd > clean.length) return null;
    tags.push({ tag, value: clean.slice(valStart, valEnd) });
    i = valEnd;
  }

  return i === clean.length ? tags : null;
}

function encodeTlv(tag: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${tag}${len}${value}`;
}

export function buildDynamicQrisPayload(options: {
  staticPayload?: string | null;
  merchantName: string;
  amount: number;
  referenceCode: string;
}): { payload: string; mode: 'dynamic_from_merchant' | 'demo_emvco' } {
  const roundedAmount = Math.max(1, Math.round(options.amount));
  const cleanStatic = options.staticPayload?.trim() ?? '';
  const parsed = cleanStatic ? parseTopLevelTlv(cleanStatic) : null;

  const cleanRef = options.referenceCode.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 25) || 'POSORDER';
  const refSubTag = encodeTlv('01', cleanRef);

  if (parsed && parsed.length >= 4) {
    const filtered = parsed.filter((t) => t.tag !== '01' && t.tag !== '54' && t.tag !== '62' && t.tag !== '63');
    const existing62 = parsed.find((t) => t.tag === '62')?.value ?? '';
    const existing62Sub = existing62 ? parseTopLevelTlv(existing62) : null;
    let tag62Value = refSubTag;
    if (existing62Sub) {
      const others = existing62Sub.filter((s) => s.tag !== '01').map((s) => encodeTlv(s.tag, s.value)).join('');
      tag62Value = `${refSubTag}${others}`;
    }

    const rebuilt: string[] = [];
    let inserted01 = false;
    let inserted54 = false;
    for (const item of filtered) {
      if (item.tag === '00') {
        rebuilt.push(encodeTlv('00', item.value));
        rebuilt.push(encodeTlv('01', '12'));
        inserted01 = true;
        continue;
      }
      if (!inserted54 && Number(item.tag) > 54) {
        rebuilt.push(encodeTlv('54', String(roundedAmount)));
        inserted54 = true;
      }
      rebuilt.push(encodeTlv(item.tag, item.value));
    }
    if (!inserted01) rebuilt.unshift(encodeTlv('01', '12'));
    if (!inserted54) rebuilt.push(encodeTlv('54', String(roundedAmount)));
    rebuilt.push(encodeTlv('62', tag62Value));

    const body = `${rebuilt.join('')}6304`;
    return {
      payload: `${body}${crc16CcittFalse(body)}`,
      mode: 'dynamic_from_merchant',
    };
  }

  // Fallback valid EMVCo QRIS structure for demo/pre-configuration preview
  const safeMerchant = options.merchantName.replace(/[^A-Za-z0-9 .,-]/g, '').trim().slice(0, 25) || 'MERCHANT POS';
  const merchantInfo26 = encodeTlv('00', 'ID.CO.QRIS.WWW') + encodeTlv('01', '936000000000000001') + encodeTlv('03', 'UMI');
  const bodyParts = [
    encodeTlv('00', '01'),
    encodeTlv('01', '12'),
    encodeTlv('26', merchantInfo26),
    encodeTlv('52', '5812'),
    encodeTlv('53', '360'),
    encodeTlv('54', String(roundedAmount)),
    encodeTlv('58', 'ID'),
    encodeTlv('59', safeMerchant),
    encodeTlv('60', 'JAKARTA'),
    encodeTlv('61', '12340'),
    encodeTlv('62', refSubTag),
  ];
  const body = `${bodyParts.join('')}6304`;
  return {
    payload: `${body}${crc16CcittFalse(body)}`,
    mode: 'demo_emvco',
  };
}

export function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/api/v1/business-media/') || trimmed.startsWith('/src/assets/')) {
    return !trimmed.includes('..');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isInternalBusinessMediaUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('..')) return false;
  if (trimmed.startsWith('/api/v1/business-media/')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.pathname.startsWith('/api/v1/business-media/');
  } catch {
    return false;
  }
}
