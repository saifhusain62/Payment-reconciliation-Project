const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'HUF']);
const SYMBOLS: Record<string, string> = { EUR: '€', GBP: '£', USD: '$', JPY: '¥' };

/** Formats integer minor units as money without converting through floating point. */
export function formatMinor(amountMinor: number, currency: string): string {
  const sign = amountMinor < 0 ? '−' : '';
  const abs = Math.abs(amountMinor);
  const symbol = SYMBOLS[currency] ?? `${currency} `;
  if (ZERO_DECIMAL.has(currency)) {
    return `${sign}${symbol}${abs.toLocaleString('en-US')}`;
  }
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${symbol}${whole.toLocaleString('en-US')}.${frac}`;
}

export function humanize(value: string): string {
  return value.replace(/_/g, ' ');
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}
