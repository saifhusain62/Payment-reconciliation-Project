type Tone = 'green' | 'amber' | 'red' | 'blue' | 'slate';

const TONE_BY_STATUS: Record<string, Tone> = {
  matched: 'green',
  paid: 'green',
  matched_with_discrepancy: 'amber',
  partially_refunded: 'amber',
  payout_shortfall: 'amber',
  medium: 'amber',
  refunded: 'slate',
  cancelled: 'slate',
  low: 'slate',
  pending: 'blue',
  failed: 'red',
  missing_in_stripe: 'red',
  missing_in_orders: 'red',
  duplicate_charge: 'red',
  missing_bank_payout: 'red',
  duplicate_bank_payout: 'red',
  unexpected_bank_payout: 'red',
  high: 'red',
};

const TONE_CLASSES: Record<Tone, { pill: string; dot: string }> = {
  green: { pill: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15', dot: 'bg-emerald-500' },
  amber: { pill: 'bg-amber-50 text-amber-800 ring-amber-600/20', dot: 'bg-amber-500' },
  red: { pill: 'bg-rose-50 text-rose-700 ring-rose-600/15', dot: 'bg-rose-500' },
  blue: { pill: 'bg-sky-50 text-sky-700 ring-sky-600/15', dot: 'bg-sky-500' },
  slate: { pill: 'bg-slate-100 text-slate-600 ring-slate-500/15', dot: 'bg-slate-400' },
};

const LABELS: Record<string, string> = {
  missing_in_orders: 'orphan in stripe',
  matched_with_discrepancy: 'matched · discrepancy',
};

export function StatusBadge({ status }: { status: string }) {
  const tone = TONE_BY_STATUS[status] ?? 'slate';
  const cls = TONE_CLASSES[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ring-1 ring-inset ${cls.pill}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cls.dot}`} />
      {LABELS[status] ?? status.replace(/_/g, ' ')}
    </span>
  );
}
