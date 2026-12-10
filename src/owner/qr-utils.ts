import QRCode from 'qrcode';

/** Splits a list into pages of `size` (6 QR cards per A4 page). */
export function chunk<T>(list: T[], size: number): T[][] {
  if (size < 1) throw new Error('size must be >= 1');
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function qrDataUrl(text: string, width = 512): Promise<string> {
  return QRCode.toDataURL(text, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width,
    color: { dark: '#000000', light: '#ffffff' },
  });
}
