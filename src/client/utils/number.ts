export function formatDigitsWithDots(digitsOnly: string): string {
  if (!digitsOnly) return '';
  const num = Number(digitsOnly);
  if (!Number.isFinite(num)) return digitsOnly;
  return new Intl.NumberFormat('vi-VN').format(num);
}
