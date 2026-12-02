import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Copy,
  Landmark,
  ListChecks,
  SearchX,
  Sparkles,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Card, CardHeader, PageHeader } from '../components/ui';
import { useReconciliation } from '../context/ReconciliationContext';
import { formatMinor, humanize } from '../utils/format';

function Kpi({
  label,
  value,
  sub,
  icon,
  tone = 'slate',
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon: ReactNode;
  tone?: 'slate' | 'green' | 'amber' | 'red' | 'brand';
}) {
  const tones = {
    slate: 'bg-slate-100 text-slate-600',
    green: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    red: 'bg-rose-50 text-rose-600',
    brand: 'bg-brand-50 text-brand-600',
  } as const;
  return (
    <div className="card p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-500">{label}</span>
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${tones[tone]}`}>{icon}</span>
      </div>
      <div className="mt-3 text-3xl font-bold tracking-tight text-ink tabular-nums">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

function Ring({ pct }: { pct: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <svg viewBox="0 0 128 128" className="h-44 w-44 -rotate-90">
      <circle cx="64" cy="64" r={r} fill="none" stroke="#eef2f7" strokeWidth="12" />
      <circle
        cx="64"
        cy="64"
        r={r}
        fill="none"
        stroke="url(#ringGrad)"
        strokeWidth="12"
        strokeLinecap="round"
        strokeDasharray={`${(clamped / 100) * c} ${c}`}
      />
      <defs>
        <linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#10b981" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function OverviewPage() {
  const { summary } = useReconciliation();
  if (!summary) return null;

  const o = summary.orderSummary;
  const breakdown = [
    { key: 'matched', label: 'Matched clean', value: o.matchedClean, color: 'bg-emerald-500', status: 'matched' },
    {
      key: 'disc',
      label: 'Matched with discrepancy',
      value: o.matchedWithDiscrepancy,
      color: 'bg-amber-400',
      status: 'matched_with_discrepancy',
    },
    { key: 'missing', label: 'Missing in Stripe', value: o.missingInStripe, color: 'bg-rose-500', status: 'missing_in_stripe' },
    { key: 'orphan', label: 'Orphan in Stripe', value: o.orphanInStripe, color: 'bg-fuchsia-500', status: 'missing_in_orders' },
    { key: 'dup', label: 'Duplicate charge', value: o.duplicateCharges, color: 'bg-red-700', status: 'duplicate_charge' },
  ];
  const totalBreakdown = Math.max(1, breakdown.reduce((s, b) => s + b.value, 0));
  const files = summary.uploadedFiles;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description={
          files ? (
            <>
              Results from <span className="font-mono text-xs text-slate-700">{files.orders}</span>,{' '}
              <span className="font-mono text-xs text-slate-700">{files.stripeEvents}</span> and{' '}
              <span className="font-mono text-xs text-slate-700">{files.bankSettlements}</span>.
            </>
          ) : (
            'Results from your uploaded files.'
          )
        }
      />

      {summary.validationIssuesCount > 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-5 py-4">
          <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-amber-900">
              {summary.validationIssuesCount} row(s) could not be read and were left out of matching
            </div>
            <div className="mt-2 space-y-1">
              {(summary.validationIssues ?? []).slice(0, 6).map((v, i) => (
                <div key={i} className="truncate text-xs text-amber-900/80">
                  <span className="font-mono font-semibold">
                    {v.source} row {v.rowNumber}
                    {v.identifier ? ` (${v.identifier})` : ''}
                  </span>{' '}
                  · {v.reason}
                </div>
              ))}
              {summary.validationIssuesCount > 6 && (
                <div className="text-xs text-amber-800">…and {summary.validationIssuesCount - 6} more (see the export).</div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Orders evaluated"
          value={o.totalOrdersEvaluated.toLocaleString()}
          sub={`${summary.inputStats.stripeUniqueEvents.toLocaleString()} unique processor events`}
          icon={<ListChecks className="h-4 w-4" />}
          tone="brand"
        />
        <Kpi
          label="Matched clean"
          value={o.matchedClean.toLocaleString()}
          sub={`${o.reconciliationRatePct}% of orders`}
          icon={<CheckCircle2 className="h-4 w-4" />}
          tone="green"
        />
        <Kpi
          label="Discrepancies"
          value={summary.discrepancyCount.toLocaleString()}
          sub={
            <Link to="/discrepancies" className="inline-flex items-center gap-1 font-semibold text-brand-600 hover:underline">
              Review all <ArrowRight className="h-3 w-3" />
            </Link>
          }
          icon={<CircleAlert className="h-4 w-4" />}
          tone={summary.discrepancyCount > 0 ? 'amber' : 'green'}
        />
        <Kpi
          label="Bank payouts matched"
          value={
            <>
              {summary.payoutSummary.matchedPayouts}
              <span className="text-lg font-semibold text-slate-400"> / {summary.payoutSummary.totalExpectedPayouts}</span>
            </>
          }
          sub={`${summary.payoutSummary.discrepantPayouts} need attention`}
          icon={<Landmark className="h-4 w-4" />}
          tone={summary.payoutSummary.discrepantPayouts > 0 ? 'red' : 'green'}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-1">
          <CardHeader title="Match rate" subtitle="Orders fully explained by processor events" />
          <div className="flex flex-col items-center gap-5 p-6">
            <div className="relative">
              <Ring pct={o.reconciliationRatePct} />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-bold tabular-nums text-ink">{o.reconciliationRatePct}%</span>
                <span className="text-[11px] text-slate-500">clean</span>
              </div>
            </div>
            <div className="flex w-full justify-around text-center">
              <div>
                <div className="text-lg font-bold tabular-nums text-ink">
                  {summary.inputStats.stripeDuplicateWebhooksDeduplicated}
                </div>
                <div className="flex items-center gap-1 text-[11px] text-slate-500">
                  <Copy className="h-3 w-3" /> webhook retries removed
                </div>
              </div>
              <div>
                <div className="text-lg font-bold tabular-nums text-ink">{o.missingInStripe + o.orphanInStripe}</div>
                <div className="flex items-center gap-1 text-[11px] text-slate-500">
                  <SearchX className="h-3 w-3" /> missing or orphan
                </div>
              </div>
            </div>
          </div>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader title="Order outcomes" subtitle="Every order and every unmatched processor charge, by result" />
          <div className="space-y-5 p-6">
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
              {breakdown.map((b) =>
                b.value > 0 ? (
                  <div
                    key={b.key}
                    className={`${b.color} h-full`}
                    style={{ width: `${(b.value / totalBreakdown) * 100}%` }}
                    title={`${b.label}: ${b.value}`}
                  />
                ) : null,
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {breakdown.map((b) => (
                <Link
                  key={b.key}
                  to={`/transactions?status=${b.status}`}
                  className="flex items-center justify-between rounded-xl border border-slate-100 px-3.5 py-2.5 transition hover:border-slate-200 hover:bg-slate-50"
                >
                  <span className="flex items-center gap-2.5 text-sm text-slate-700">
                    <span className={`h-2.5 w-2.5 rounded-full ${b.color}`} />
                    {b.label}
                  </span>
                  <span className="text-sm font-bold tabular-nums text-ink">{b.value.toLocaleString()}</span>
                </Link>
              ))}
            </div>
          </div>
        </Card>
      </div>

      <div>
        <div className="mb-3 flex items-end justify-between">
          <div>
            <h2 className="text-base font-bold text-ink">Financial exposure by currency</h2>
            <p className="text-xs text-slate-500">Calculated in exact minor units; currencies are never added together.</p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {summary.currencySummaries.map((c) => (
            <div key={c.currency} className="card relative overflow-hidden p-5">
              <div
                className={`absolute inset-x-0 top-0 h-1 ${c.netExposureMinor !== 0 ? 'bg-gradient-to-r from-rose-500 to-amber-400' : 'bg-gradient-to-r from-emerald-400 to-teal-400'}`}
              />
              <div className="flex items-center justify-between">
                <span className="rounded-lg bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700">{c.currency}</span>
                <span className="text-[11px] text-slate-500">{c.discrepancyCount} issues</span>
              </div>
              <div className="mt-4 text-[11px] font-medium uppercase tracking-wider text-slate-500">Exposure</div>
              <div
                className={`text-2xl font-bold tabular-nums ${c.netExposureMinor !== 0 ? 'text-rose-600' : 'text-emerald-600'}`}
              >
                {formatMinor(c.netExposureMinor, c.currency)}
              </div>
              <dl className="mt-4 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-slate-500">Expected payouts</dt>
                  <dd className="font-mono tabular-nums text-slate-800">{formatMinor(c.expectedPayoutTotalMinor, c.currency)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Bank settled</dt>
                  <dd className="font-mono tabular-nums text-slate-800">{formatMinor(c.actualBankTotalMinor, c.currency)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500" title="Fees charged by the processor vs the contracted rate">
                    Fees vs contract
                  </dt>
                  <dd
                    className={`whitespace-nowrap font-mono tabular-nums ${
                      c.stripeFeesActualMinor > c.stripeFeesContractedMinor ? 'text-rose-600' : 'text-slate-800'
                    }`}
                  >
                    {formatMinor(c.stripeFeesActualMinor - c.stripeFeesContractedMinor, c.currency)}
                  </dd>
                </div>
              </dl>
            </div>
          ))}
        </div>
      </div>

      <Card className="overflow-hidden">
        <CardHeader title="Currency detail" subtitle="Gross activity, deductions and settlement per currency" />
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50/70">
              <tr>
                <th className="th">Currency</th>
                <th className="th text-right">Orders (paid)</th>
                <th className="th text-right">Stripe gross</th>
                <th className="th text-right">Fees</th>
                <th className="th text-right">Refunds</th>
                <th className="th text-right">Disputes</th>
                <th className="th text-right">Expected payout</th>
                <th className="th text-right">Bank settled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono text-xs tabular-nums">
              {summary.currencySummaries.map((c) => (
                <tr key={c.currency} className="hover:bg-slate-50/60">
                  <td className="td font-sans text-sm font-bold text-ink">{c.currency}</td>
                  <td className="td text-right">{formatMinor(c.ordersPaidGrossMinor, c.currency)}</td>
                  <td className="td text-right">{formatMinor(c.stripeChargesGrossMinor, c.currency)}</td>
                  <td className="td text-right">{formatMinor(c.stripeFeesActualMinor, c.currency)}</td>
                  <td className="td text-right">{formatMinor(c.stripeRefundsMinor, c.currency)}</td>
                  <td className="td text-right">{formatMinor(c.stripeDisputesAndFeesMinor, c.currency)}</td>
                  <td className="td text-right">{formatMinor(c.expectedPayoutTotalMinor, c.currency)}</td>
                  <td className="td text-right font-semibold text-ink">{formatMinor(c.actualBankTotalMinor, c.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {summary.normalizationObservations.length > 0 && (
        <Card>
          <CardHeader title="Data clean-up applied" subtitle="What was normalised in your files before matching" />
          <div className="grid grid-cols-1 gap-3 p-5 md:grid-cols-2">
            {summary.normalizationObservations.map((obs) => (
              <div key={obs.type} className="rounded-xl border border-slate-100 bg-slate-50/50 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold capitalize text-ink">
                  <Sparkles className="h-3.5 w-3.5 text-brand-500" />
                  {humanize(obs.type)}
                  <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 ring-1 ring-slate-200">
                    {obs.count}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-600">{obs.note}</div>
                {obs.examples.length > 0 && (
                  <div className="mt-2 truncate font-mono text-[11px] text-slate-400" title={obs.examples.join(', ')}>
                    {obs.examples.slice(0, 3).join(' · ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
