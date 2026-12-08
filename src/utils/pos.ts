export interface CartLineInput {
  product_id: number;
  selling_price: number;
  cost_price: number;
  quantity: number | string;
}

export interface CartTotals {
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  total_amount: number;
  total_cost: number;
  estimated_profit: number;
  total_items: number;
}

export function roundRupiah(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value);
}

export function parseDecimalInput(raw: number | string | null | undefined, maxScale = 3): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  const normalized = typeof raw === 'number' ? String(raw) : String(raw).trim().replace(',', '.');
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return 0;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  const factor = Math.pow(10, maxScale);
  return Math.round(parsed * factor) / factor;
}

export function computeCartTotals(
  items: CartLineInput[],
  rawDiscount = 0,
  taxPercent = 0,
  options?: { taxInclusive?: boolean }
): CartTotals {
  let subtotal = 0;
  let totalCost = 0;
  let totalItemsThousandths = 0;

  for (const item of items) {
    const qty = parseDecimalInput(item.quantity, 3);
    if (qty <= 0) continue;
    const price = Math.max(0, roundRupiah(Number(item.selling_price) || 0));
    const cost = Math.max(0, roundRupiah(Number(item.cost_price) || 0));

    subtotal += roundRupiah(price * qty);
    totalCost += roundRupiah(cost * qty);
    totalItemsThousandths += Math.round(qty * 1000);
  }

  const discount = Math.min(subtotal, Math.max(0, roundRupiah(Number(rawDiscount) || 0)));
  const taxableBase = Math.max(0, subtotal - discount);
  const safeTaxRate = Math.min(100, Math.max(0, Math.round((Number(taxPercent) || 0) * 100) / 100));
  const taxInclusive = Boolean(options?.taxInclusive);

  let taxAmount = 0;
  let totalAmount = taxableBase;
  let netSales = taxableBase;

  if (safeTaxRate > 0 && taxableBase > 0) {
    if (taxInclusive) {
      totalAmount = taxableBase;
      taxAmount = roundRupiah((taxableBase * safeTaxRate) / (100 + safeTaxRate));
      netSales = Math.max(0, totalAmount - taxAmount);
    } else {
      taxAmount = roundRupiah(taxableBase * (safeTaxRate / 100));
      totalAmount = taxableBase + taxAmount;
      netSales = taxableBase;
    }
  }

  return {
    subtotal,
    discount_amount: discount,
    tax_amount: taxAmount,
    total_amount: totalAmount,
    total_cost: totalCost,
    estimated_profit: netSales - totalCost,
    total_items: Math.round(totalItemsThousandths) / 1000,
  };
}

export function computeProductMargin(sellingPrice: number, costPrice: number): {
  profitPerUnit: number;
  marginPercent: number;
} {
  const sell = Math.max(0, Number(sellingPrice) || 0);
  const cost = Math.max(0, Number(costPrice) || 0);
  const profit = Math.round((sell - cost) * 100) / 100;
  const marginPercent = sell > 0 ? Math.round((profit / sell) * 1000) / 10 : 0;
  return { profitPerUnit: profit, marginPercent };
}

export async function compressImageFileToBase64(
  file: File,
  maxDimension = 560,
  quality = 0.82
): Promise<{ fileName: string; mimeType: string; contentBase64: string }> {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error('Format gambar harus JPG, PNG, atau WEBP.');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined') {
    return {
      fileName: file.name,
      mimeType: file.type,
      contentBase64: dataUrl,
    };
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Gambar tidak valid atau rusak.'));
    image.src = dataUrl;
  });

  const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { fileName: file.name, mimeType: file.type, contentBase64: dataUrl };
  }

  ctx.drawImage(img, 0, 0, width, height);
  const targetMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const compressed = canvas.toDataURL(targetMime, quality);

  return {
    fileName: file.name,
    mimeType: targetMime,
    contentBase64: compressed,
  };
}
