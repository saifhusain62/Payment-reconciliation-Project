import { useEffect, useState } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import { Card, Empty, Loading, PageHeader, SelectField } from '../components/ui';
import { useCurrencyOptions, useReconciliation } from '../context/ReconciliationContext';
import { errorMessage, fetchPayouts } from '../services/api';
import { PayoutReconciliationItem } from '../types/reconciliation';
import { formatMinor } from '../utils/format';

const STATUS_OPTIONS = [
  { value: 'all', label: 'All statuses' },
  { value: 'matched', label: 'Matched' },
  { value: 'payout_shortfall', label: 'Payout shortfall' },
  { value: 'missing_bank_payout', label: 'Missing bank payout' },
  { value: 'duplicate_bank_payout', label: 'Duplicate bank line' },
  { value: 'unexpected_bank_payout', label: 'Unexpected bank line' },
];

export function PayoutsPage() {
  const { version } = useReconciliation();
  const currencyOptions = useCurrencyOptions();
  const [items, setItems] = useState<PayoutReconciliationItem[]>([]);
  const [currency, setCurrency] = useState('ALL');
  const [status, setStatus] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetchPayouts({ currency, status })
      .then((res) => setItems(res.items))
      .catch((err) => setError(errorMessage(err, 'Could not load payouts.')))
      .finally(() => setLoading(false));
  }, [currency, status, version]);

  const flagged = items.filter((p) => p.status !== 'matched').length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bank payouts"
        description="Each UTC day's net processor activity per currency, matched to the bank line that should arrive two days later."
        actions={
          <>
            <SelectField label="Filter by payout status" value={status} onChange={setStatus} options={STATUS_OPTIONS} />
            <SelectField label="Filter by currency" value={currency} onChange={setCurrency} options={currencyOptions} />
          </>
        }
      />

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 text-xs text-slate-500">
          <span>
            <span className="font-semibold text-slate-700">{items.length}</span> expected payouts
          </span>
          {flagged > 0 && (
            <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-semibold text-rose-700 ring-1 ring-rose-600/15">
              {flagged} flagged
            </span>
          )}
        </div>
        {loading ? (
          <Loading label="Loading payouts…" />
        ) : error ? (
          <Empty title={error} />
        ) : items.length === 0 ? (
          <Empty title="No payouts match these filters" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50/70">
                <tr>
                  <th className="th">Activity (UTC)</th>
                  <th className="th">Value date</th>
                  <th className="th">Currency</th>
                  <th className="th text-right">Expected</th>
                  <th className="th text-right">Bank</th>
                  <th className="th text-right">Variance</th>
                  <th className="th">Bank reference</th>
                  <th className="th">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {items.map((p) => (
                  <tr
                    key={`${p.utcActivityDate}-${p.expectedValueDate}-${p.currency}`}
                    className={p.status !== 'matched' ? 'bg-rose-50/40' : 'hover:bg-slate-50/60'}
                  >
                    <td className="td font-mono text-xs">{p.utcActivityDate}</td>
                    <td className="td font-mono text-xs">{p.expectedValueDate}</td>
                    <td className="td">
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-bold text-slate-700">{p.currency}</span>
                    </td>
                    <td className="td text-right font-mono text-xs">{formatMinor(p.expectedPayoutMinor, p.currency)}</td>
                    <td className="td text-right font-mono text-xs">{formatMinor(p.actualBankTotalMinor, p.currency)}</td>
                    <td
                      className={`td text-right font-mono text-xs font-semibold ${
                        p.differenceMinor !== 0 ? 'text-rose-600' : 'text-slate-400'
                      }`}
                    >
                      {formatMinor(p.differenceMinor, p.currency)}
                    </td>
                    <td className="td font-mono text-xs text-slate-500">
                      {p.bankLines.length > 0 ? p.bankLines.map((b) => b.reference).join(', ') : '—'}
                    </td>
                    <td className="td">
                      <StatusBadge status={p.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
