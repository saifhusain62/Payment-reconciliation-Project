import { ChevronDown, Lightbulb, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import { Card, Empty, Loading, PageHeader, SelectField } from '../components/ui';
import { useCurrencyOptions, useReconciliation } from '../context/ReconciliationContext';
import { errorMessage, fetchDiscrepancies } from '../services/api';
import { DiscrepancyItem } from '../types/reconciliation';
import { formatMinor, humanize } from '../utils/format';

const CATEGORIES = [
  { value: 'all', label: 'All' },
  { value: 'order_event', label: 'Order vs processor' },
  { value: 'fee_audit', label: 'Fee audit' },
  { value: 'payout_bank', label: 'Payout vs bank' },
];

const SEVERITY_BAR: Record<string, string> = {
  high: 'bg-rose-500',
  medium: 'bg-amber-400',
  low: 'bg-slate-300',
};

function DiscrepancyRow({ d }: { d: DiscrepancyItem }) {
  const [open, setOpen] = useState(false);
  const ref =
    d.ids.orderId ?? d.ids.bankReferences?.join(', ') ?? (d.ids.payoutUtcDate ? `UTC ${d.ids.payoutUtcDate}` : '—');
  return (
    <div className="relative border-b border-slate-100 last:border-0">
      <span className={`absolute inset-y-3 left-0 w-1 rounded-r-full ${SEVERITY_BAR[d.severity] ?? 'bg-slate-300'}`} />
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="grid w-full grid-cols-12 items-start gap-4 px-6 py-4 text-left transition hover:bg-slate-50/60"
      >
        <div className="col-span-12 space-y-1.5 md:col-span-3">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-slate-400">{d.id}</span>
            <StatusBadge status={d.severity} />
          </div>
          <div className="text-sm font-semibold capitalize text-ink">{humanize(d.type)}</div>
          <div className="truncate font-mono text-xs text-brand-600">{ref}</div>
        </div>
        <div className="col-span-12 text-sm text-slate-700 md:col-span-6">
          {d.explanation}
          <div className="mt-1.5 flex items-start gap-1.5 text-xs text-slate-500">
            <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
            <span>{d.recommendedAction}</span>
          </div>
        </div>
        <div className="col-span-12 flex items-start justify-between gap-3 md:col-span-3 md:flex-col md:items-end">
          <div className="text-right">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">At stake</div>
            <div className="font-mono text-base font-bold tabular-nums text-rose-600">
              {formatMinor(d.exposureMinor, d.currency)}
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
            Evidence <ChevronDown className={`h-3.5 w-3.5 transition ${open ? 'rotate-180' : ''}`} />
          </span>
        </div>
      </button>
      {open && (
        <div className="mx-6 mb-4 overflow-x-auto rounded-xl bg-ink p-4 font-mono text-[11px] leading-relaxed text-slate-200">
          <pre>{JSON.stringify({ ids: d.ids, evidence: d.evidence, signedDiffMinor: d.signedDiffMinor }, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

export function DiscrepanciesPage() {
  const { version } = useReconciliation();
  const currencyOptions = useCurrencyOptions();
  const [items, setItems] = useState<DiscrepancyItem[]>([]);
  const [category, setCategory] = useState('all');
  const [currency, setCurrency] = useState('ALL');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetchDiscrepancies({ currency })
      .then((res) => setItems(res.items))
      .catch((err) => setError(errorMessage(err, 'Could not load discrepancies.')))
      .finally(() => setLoading(false));
  }, [currency, version]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    for (const d of items) c[d.category] = (c[d.category] ?? 0) + 1;
    return c;
  }, [items]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(
      (d) =>
        (category === 'all' || d.category === category) &&
        (!q ||
          d.id.toLowerCase().includes(q) ||
          d.type.toLowerCase().includes(q) ||
          d.explanation.toLowerCase().includes(q) ||
          JSON.stringify(d.ids).toLowerCase().includes(q)),
    );
  }, [items, category, query]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Discrepancies"
        description="Every mismatch found in your files, with the amount at stake, the evidence and what to do next."
        actions={
          <>
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ID, order, reference…"
                className="field w-64 pl-9"
              />
            </div>
            <SelectField label="Filter by currency" value={currency} onChange={setCurrency} options={currencyOptions} />
          </>
        }
      />

      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((c) => (
          <button
            key={c.value}
            type="button"
            onClick={() => setCategory(c.value)}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium transition ${
              category === c.value
                ? 'bg-ink text-white shadow-sm'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:ring-slate-300'
            }`}
          >
            {c.label}
            <span
              className={`rounded-full px-1.5 text-[11px] font-bold ${
                category === c.value ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-500'
              }`}
            >
              {counts[c.value] ?? 0}
            </span>
          </button>
        ))}
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <Loading label="Loading discrepancies…" />
        ) : error ? (
          <Empty title={error} />
        ) : visible.length === 0 ? (
          <Empty title="No discrepancies match these filters" hint="Try another category or currency." />
        ) : (
          visible.map((d) => <DiscrepancyRow key={d.id} d={d} />)
        )}
      </Card>
    </div>
  );
}
