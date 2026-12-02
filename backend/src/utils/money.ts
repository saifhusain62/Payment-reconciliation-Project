import { Currency } from '../types/reconciliation.js';

export const SUPPORTED_CURRENCIES: readonly Currency[] = ['EUR', 'GBP', 'USD', 'JPY'] as const;

export const CURRENCY_DECIMALS: Record<Currency, number> = {
  EUR: 2,
  GBP: 2,
  USD: 2,
  JPY: 0,
};

export function normalizeCurrency(raw: string): Currency {
  const upper = raw.trim().toUpperCase();
  if (upper === 'EUR' || upper === 'GBP' || upper === 'USD' || upper === 'JPY') {
    return upper;
  }
  throw new Error(
    `Unsupported currency "${raw}". Supported: ${SUPPORTED_CURRENCIES.join(', ')} (the contracted fee schedule only covers these).`,
  );
}

/**
 * Parses a decimal string (e.g. "3,118.65", "3000.00", "2,892") into integer minor units
 * without using IEEE-754 floating-point arithmetic.
 */
export function parseAmountToMinor(rawAmount: string, currency: Currency): number {
  // Accept common export formatting: thousands separators, currency symbols/codes, spaces,
  // and accounting-style negatives "(12.00)".
  let cleaned = rawAmount.trim();
  let parenNegative = false;
  if (/^\(.*\)$/.test(cleaned)) {
    parenNegative = true;
    cleaned = cleaned.slice(1, -1);
  }
  cleaned = cleaned
    .replace(/[,\s\u00A0']/g, '')
    .replace(/^[A-Za-z]{3}(?=[-\d])/, '')
    .replace(/[€£$¥]/g, '');
  if (parenNegative && !cleaned.startsWith('-')) cleaned = `-${cleaned}`;
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
    throw new Error(`Invalid amount format: "${rawAmount}"`);
  }

  const isNegative = cleaned.startsWith('-');
  const unsigned = isNegative ? cleaned.slice(1) : cleaned;
  const [wholePart = '0', fracPart = ''] = unsigned.split('.');

  const decimals = CURRENCY_DECIMALS[currency];
  if (decimals === 0) {
    if (fracPart.length > 0 && !/^0+$/.test(fracPart)) {
      throw new Error(`Non-zero fractional digits for zero-decimal currency ${currency}: "${rawAmount}"`);
    }
    const val = Number.parseInt(wholePart, 10);
    if (!Number.isSafeInteger(val)) {
      throw new Error(`Amount out of safe integer range: "${rawAmount}"`);
    }
    return isNegative ? -val : val;
  }

  if (fracPart.length > decimals) {
    const extra = fracPart.slice(decimals);
    if (!/^0+$/.test(extra)) {
      throw new Error(`Too many decimal places for ${currency}: "${rawAmount}"`);
    }
  }

  const paddedFrac = fracPart.slice(0, decimals).padEnd(decimals, '0');
  const combined = `${wholePart}${paddedFrac}`;
  const minor = Number.parseInt(combined, 10);
  if (!Number.isSafeInteger(minor)) {
    throw new Error(`Amount out of safe integer range: "${rawAmount}"`);
  }
  return isNegative ? -minor : minor;
}

export function formatMinor(amountMinor: number, currency: Currency): string {
  const decimals = CURRENCY_DECIMALS[currency];
  const sign = amountMinor < 0 ? '-' : '';
  const abs = Math.abs(amountMinor);

  if (decimals === 0) {
    return `${sign}${currency} ${abs.toLocaleString('en-US')}`;
  }

  const divisor = 10 ** decimals;
  const whole = Math.floor(abs / divisor);
  const frac = String(abs % divisor).padStart(decimals, '0');
  return `${sign}${currency} ${whole.toLocaleString('en-US')}.${frac}`;
}

