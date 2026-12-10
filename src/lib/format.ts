/** ₹1,234.5 style money for India. */
export function formatRupees(n: number): string {
  return `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/** Public link printed in a table's QR code. */
export function tableUrl(origin: string, qrToken: string): string {
  return `${origin.replace(/\/+$/, '')}/t/${encodeURIComponent(qrToken)}`;
}
