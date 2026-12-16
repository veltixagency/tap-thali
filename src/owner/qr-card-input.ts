import { featureOn } from '../lib/features';
import { tableUrl } from '../lib/format';
import { t } from '../lib/strings';
import type { DiningTable, QrStyle, Restaurant } from '../lib/types';
import { DEFAULT_QR_STYLE, isQrStyle, qrCardDataUrl, type QrCardInput } from './qr-card';

export function currentQrStyle(r: Restaurant): QrStyle {
  return isQrStyle(r.qr_style) ? r.qr_style : DEFAULT_QR_STYLE;
}

/** Everything printed on one table's card. */
export function tableCardInput(
  restaurant: Restaurant,
  table: Pick<DiningTable, 'number' | 'label' | 'qr_token'>,
  origin: string,
  style: QrStyle = currentQrStyle(restaurant),
): QrCardInput {
  const wifi =
    featureOn(restaurant.features, 'wifi') && restaurant.guest_wifi_name
      ? `${t.wifiName}: ${restaurant.guest_wifi_name}` +
        (restaurant.guest_wifi_password
          ? ` · ${t.wifiPassword}: ${restaurant.guest_wifi_password}`
          : '')
      : null;
  return {
    url: tableUrl(origin, table.qr_token),
    style,
    restaurantName: restaurant.name,
    title: `${t.table} ${table.number}`,
    label: table.label,
    scanText: t.scanToOrder,
    helpText: t.qrCardHelpLine,
    wifiText: wifi,
    poweredBy: t.qrPoweredBy,
  };
}

/** Downloads the card as a PNG (same picture as the preview and the print sheet). */
export async function downloadQrCard(input: QrCardInput, fileName: string): Promise<void> {
  const url = await qrCardDataUrl(input, 2);
  if (!url) return;
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
}
