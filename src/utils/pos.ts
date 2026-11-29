export interface CartLineInput {
  product_id: number;
  selling_price: number;
  cost_price: number;
  quantity: number;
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

export function computeCartTotals(
  items: CartLineInput[],
  rawDiscount = 0,
  taxPercent = 0
): CartTotals {
  let subtotal = 0;
  let totalCost = 0;
  let totalItems = 0;

  for (const item of items) {
    const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    if (qty <= 0) continue;
    const price = Math.max(0, Number(item.selling_price) || 0);
    const cost = Math.max(0, Number(item.cost_price) || 0);
    subtotal += price * qty;
    totalCost += cost * qty;
    totalItems += qty;
  }

  subtotal = Math.round(subtotal * 100) / 100;
  totalCost = Math.round(totalCost * 100) / 100;

  const discount = Math.min(subtotal, Math.max(0, Math.round((Number(rawDiscount) || 0) * 100) / 100));
  const taxableBase = Math.max(0, subtotal - discount);
  const safeTaxRate = Math.min(100, Math.max(0, Number(taxPercent) || 0));
  const taxAmount = Math.round(taxableBase * (safeTaxRate / 100));
  const totalAmount = Math.round((taxableBase + taxAmount) * 100) / 100;
  const estimatedProfit = Math.round((taxableBase - totalCost) * 100) / 100;

  return {
    subtotal,
    discount_amount: discount,
    tax_amount: taxAmount,
    total_amount: totalAmount,
    total_cost: totalCost,
    estimated_profit: estimatedProfit,
    total_items: totalItems,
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
