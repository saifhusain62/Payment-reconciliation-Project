import { Currency } from '../types/reconciliation.js';

/**
 * Contracted processing fees per README.md, rounded half-up to the minor unit:
 * - EUR: 1.5% + 0.25 (25 cents)
 * - GBP: 1.5% + 0.20 (20 pence)
 * - USD: 2.9% + 0.30 (30 cents)
 * - JPY: 3.6% + 0
 */
export function calculateContractedFeeMinor(amountMinor: number, currency: Currency): number {
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new Error(`Invalid charge amount for fee calculation: ${amountMinor}`);
  }

  let ratePermille: number;
  let fixedMinor: number;

  switch (currency) {
    case 'EUR':
      ratePermille = 15;
      fixedMinor = 25;
      break;
    case 'GBP':
      ratePermille = 15;
      fixedMinor = 20;
      break;
    case 'USD':
      ratePermille = 29;
      fixedMinor = 30;
      break;
    case 'JPY':
      ratePermille = 36;
      fixedMinor = 0;
      break;
  }

  // Integer half-up rounding: floor((amountMinor * ratePermille + 500) / 1000)
  const percentageFee = Math.floor((amountMinor * ratePermille + 500) / 1000);
  return percentageFee + fixedMinor;
}

