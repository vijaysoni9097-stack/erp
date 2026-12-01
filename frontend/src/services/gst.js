import { discountLine } from './discounts.js';

export function validGstRate(value) {
  return value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 100 && Math.abs(Number(value) * 100 - Math.round(Number(value) * 100)) < 1e-7;
}

// Selling prices include GST. Extract GST after rounding the discounted line.
export function gstLine(price, quantity, discount = 0, rate = 0) {
  const line = discountLine(price, quantity, discount);
  if (!line || !validGstRate(rate)) return null;
  const net = BigInt(Math.round(line.total * 100));
  const divisor = 10000n + BigInt(Math.round(Number(rate) * 100));
  const tax = (net * BigInt(Math.round(Number(rate) * 100)) + divisor / 2n) / divisor;
  const taxable = net - tax;
  return { ...line, taxable: Number(taxable) / 100, gst: Number(net - taxable) / 100 };
}
