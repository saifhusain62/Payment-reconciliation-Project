import { Lightbulb, Search, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { StatusBadge } from '../components/StatusBadge';
import { Card, Empty, Loading, PageHeader, Pager, SelectField } from '../components/ui';
import { useCurrencyOptions, useReconciliation } from '../context/ReconciliationContext';
import { errorMessage, fetchResults } from '../services/api';
import { OrderReconciliationItem } from '../types/reconciliation';
import { formatMinor, humanize } from '../utils/format';

const STATUS_OPTIONS = [
  { value: 'all', label: 'All results' },
  { value: 'matched', label: 'Matched clean' },
  { value: 'matched_with_discrepancy', label: 'Matched with discrepancy' },
  { value: 'missing_in_stripe', label: 'Missing in Stripe' },
  { value: 'missing_in_orders', label: 'Orphan in Stripe' },
  { value: 'duplicate_charge', label: 'Duplicate charge' },
];

const LIMIT = 25;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2.5">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</div>
      {children}
    </div>
  );
}

function KeyValues({ data }: { data: Record<string, unknown> }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200">
      <table className="w-full text-xs">
        <tbody className="divide-y divide-slate-100">
          {Object.entries(data).map(([k, v]) => (
            <tr key={k}>
              <td className="w-40 bg-slate-50/70 px-3 py-2 font-medium text-slate-500">{k}</td>
              <td className="break-all px-3 py-2 font-mono text-slate-800">
                {v === null || v === undefined || v === '' ? (
                  <span className="text-slate-300">empty</span>
                ) : typeof v === 'object' ? (
                  JSON.stringify(v)
                ) : (
                  String(v)
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Drawer({ item, onClose }: { item: OrderReconciliationItem; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]" onClick={onClose} />
      <div className="relative h-full w-full max-w-2xl overflow-y-auto bg-white shadow-2xl">
        <div className="sticky top-0 z-10 flex items-start justify-between border-b border-slate-100 bg-white/90 px-6 py-5 backdrop-blur">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="font-mono text-lg font-bold text-ink">{item.orderId}</h2>
              <StatusBadge status={item.status} />
            </div>
            <p className="mt-1 text-xs text-slate-500">{item.matchReason}</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close detail"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-7 px-6 py-6">
          {item.discrepancies.length > 0 && (
            <Section title={`Discrepancies (${item.discrepancies.length})`}>
              {item.discrepancies.map((d) => (
                <div key={d.id} className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold capitalize text-rose-900">{humanize(d.type)}</span>
                    <span className="font-mono text-sm font-bold text-rose-600">{formatMinor(d.exposureMinor, d.currency)}</span>
                  </div>
                  <div className="mt-1 text-slate-700">{d.explanation}</div>
                  <div className="mt-2 flex items-start gap-1.5 text-xs text-slate-600">
                    <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                    {d.recommendedAction}
                  </div>
                </div>
              ))}
            </Section>
          )}

          {item.order && (
            <>
              <Section title="Normalised order">
                <KeyValues
                  data={{
                    status: item.order.status,
                    amount: formatMinor(item.order.amountMinor, item.order.currency),
                    refunded: formatMinor(item.order.refundedAmountMinor, item.order.currency),
                    'created (UTC)': item.order.createdAtUtc,
                    'updated (UTC)': item.order.updatedAtUtc,
                    'payment ref': item.order.paymentRef,
                  }}
                />
              </Section>
              <Section title={`Original order row · line ${item.order.sourceRowNumber}`}>
                <KeyValues data={item.order.raw} />
              </Section>
            </>
          )}

          <Section title={`Processor events (${item.events.length})`}>
            {item.events.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                No processor events reference this order.
              </div>
            ) : (
              item.events.map((e) => (
                <div key={e.eventId} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-md bg-brand-50 px-2 py-0.5 font-mono text-xs font-semibold text-brand-700">
                      {e.type}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {e.eventId} · line {e.sourceLineNumber}
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-3">
                    <div>
                      <div className="text-slate-400">Amount</div>
                      <div className="font-mono font-semibold text-ink">{formatMinor(e.amountMinor, e.currency)}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Fee</div>
                      <div className="font-mono text-ink">{formatMinor(e.feeMinor, e.currency)}</div>
                    </div>
                    {e.refundAmountMinor !== null && (
                      <div>
                        <div className="text-slate-400">Refund</div>
                        <div className="font-mono text-ink">{formatMinor(e.refundAmountMinor, e.currency)}</div>
                      </div>
                    )}
                    <div>
                      <div className="text-slate-400">Created (UTC)</div>
                      <div className="font-mono text-ink">{e.createdUtc.replace('T', ' ').slice(0, 19)}</div>
                    </div>
                    <div className="col-span-2">
                      <div className="text-slate-400">Payment intent</div>
                      <div className="truncate font-mono text-ink">{e.paymentIntent ?? '—'}</div>
                    </div>
                  </div>
                  <details className="mt-3">
                    <summary className="cursor-pointer text-[11px] font-medium text-slate-500 hover:text-brand-600">
                      Original event JSON
                    </summary>
                    <pre className="mt-2 overflow-x-auto rounded-lg bg-ink p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                      {JSON.stringify(e.raw, null, 2)}
                    </pre>
                  </details>
                </div>
              ))
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}

export function TransactionsPage() {
  const { version } = useReconciliation();
  const currencyOptions = useCurrencyOptions();
  const [params] = useSearchParams();
  const [items, setItems] = useState<OrderReconciliationItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(params.get('status') ?? 'all');
  const [currency, setCurrency] = useState('ALL');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [selected, setSelected] = useState<OrderReconciliationItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetchResults({ status, currency, search: debounced, page, limit: LIMIT })
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
      })
      .catch((err) => setError(errorMessage(err, 'Could not load transactions.')))
      .finally(() => setLoading(false));
  }, [status, currency, debounced, page, version]);

  const totalPages = Math.max(1, Math.ceil(total / LIMIT));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Transactions"
        description="Every order matched against its processor events. Open a row to see the original file values next to the normalised ones."
        actions={
          <>
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Order ID, customer, pi_…"
                className="field w-60 pl-9"
              />
            </div>
            <SelectField
              label="Filter by reconciliation status"
              value={status}
              onChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
              options={STATUS_OPTIONS}
            />
            <SelectField
              label="Filter by currency"
              value={currency}
              onChange={(v) => {
                setCurrency(v);
                setPage(1);
              }}
              options={currencyOptions}
            />
          </>
        }
      />

      <Card className="overflow-hidden">
        {loading && items.length === 0 ? (
          <Loading label="Loading transactions…" />
        ) : error ? (
          <Empty title={error} />
        ) : items.length === 0 ? (
          <Empty title="No transactions match these filters" />
        ) : (
          <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50/70">
                <tr>
                  <th className="th">Order</th>
                  <th className="th">Customer</th>
                  <th className="th">Order status</th>
                  <th className="th text-right">Amount</th>
                  <th className="th">Processor events</th>
                  <th className="th">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => {
                  const cur = item.order?.currency ?? item.events[0]?.currency ?? '';
                  const amount = item.order?.amountMinor ?? item.events[0]?.amountMinor;
                  return (
                    <tr key={item.orderId} onClick={() => setSelected(item)} className="cursor-pointer transition hover:bg-brand-50/40">
                      <td className="td font-mono text-xs font-semibold text-brand-600">{item.orderId}</td>
                      <td className="td font-mono text-xs text-slate-500">{item.order?.customerId || '—'}</td>
                      <td className="td">{item.order ? <StatusBadge status={item.order.status} /> : <span className="text-xs text-slate-400">not in orders</span>}</td>
                      <td className="td text-right font-mono text-xs tabular-nums text-ink">
                        {amount !== undefined ? formatMinor(amount, cur) : '—'}
                      </td>
                      <td className="td">
                        <div className="flex flex-wrap gap-1">
                          {item.events.length === 0 ? (
                            <span className="text-xs text-slate-400">none</span>
                          ) : (
                            item.events.map((e) => (
                              <span key={e.eventId} className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                {e.type.replace('charge.', '')}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="td">
                        <StatusBadge status={item.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} totalPages={totalPages} total={total} shown={items.length} onPage={setPage} />
      </Card>

      {selected && <Drawer item={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
