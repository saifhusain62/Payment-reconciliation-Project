import {
  ArrowLeftRight,
  ChevronDown,
  Download,
  FileText,
  History,
  Landmark,
  LayoutDashboard,
  Loader2,
  Menu,
  Plus,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { UploadPanel } from '../components/UploadPanel';
import { useReconciliation } from '../context/ReconciliationContext';
import { clearData, getExportUrl } from '../services/api';
import { formatDateTime } from '../utils/format';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/discrepancies', label: 'Discrepancies', icon: TriangleAlert },
  { to: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { to: '/payouts', label: 'Bank payouts', icon: Landmark },
  { to: '/old-reconcile', label: 'Old Reconcile', icon: History },
];

function Brand() {
  return (
    <div className="flex flex-col gap-1 px-1">
      <img src="/logo.png" alt="Reconcile" className="h-9 w-auto self-start object-contain" />
      <div className="text-[11px] text-slate-400">Payments · Processor · Bank</div>
    </div>
  );
}

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const { summary } = useReconciliation();
  return (
    <nav className="space-y-1">
      {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === '/'}
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
              isActive ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-white'
            }`
          }
        >
          <Icon className="h-4 w-4" />
          <span className="flex-1">{label}</span>
          {to === '/discrepancies' && summary && summary.discrepancyCount > 0 && (
            <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
              {summary.discrepancyCount}
            </span>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

export function DashboardLayout() {
  const { hasData, summary, loadError, refresh, uploadOpen, setUploadOpen } = useReconciliation();
  const [mobileNav, setMobileNav] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const location = useLocation();

  useEffect(() => setExportOpen(false), [location.pathname]);

  const handleClear = async () => {
    if (!window.confirm('Remove the current reconciliation? You can upload new files afterwards.')) return;
    setClearing(true);
    try {
      await clearData();
      await refresh();
    } finally {
      setClearing(false);
    }
  };

  const sidebar = (
    <div className="flex h-full flex-col gap-8 bg-ink px-4 py-6">
      <Brand />
      <Nav onNavigate={() => setMobileNav(false)} />
      {hasData && summary && (
        <div className="mt-auto rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Active sheet</div>
          {summary.sheetName && (
            <div className="mt-1 truncate text-xs font-semibold text-white" title={summary.sheetName}>
              {summary.sheetName}
            </div>
          )}
          <div className="mt-2 space-y-1">
            {summary.uploadedFiles &&
              [summary.uploadedFiles.orders, summary.uploadedFiles.stripeEvents, summary.uploadedFiles.bankSettlements].map(
                (f) => (
                  <div key={f} className="flex items-center gap-1.5 truncate font-mono text-[11px] text-slate-300" title={f}>
                    <FileText className="h-3 w-3 shrink-0 text-slate-500" />
                    <span className="truncate">{f}</span>
                  </div>
                ),
              )}
          </div>
          <div className="mt-2 text-[11px] text-slate-500">Run {formatDateTime(summary.generatedAt)}</div>
          <button
            type="button"
            onClick={handleClear}
            disabled={clearing}
            className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 hover:text-rose-300"
          >
            <Trash2 className="h-3 w-3" /> Clear data
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 lg:block">{sidebar}</aside>

      {mobileNav && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink/50 backdrop-blur-sm" onClick={() => setMobileNav(false)} />
          <div className="absolute inset-y-0 left-0 w-64">{sidebar}</div>
        </div>
      )}

      <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-canvas/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation"
              className="rounded-lg p-2 text-slate-600 hover:bg-white lg:hidden"
              onClick={() => setMobileNav(true)}
            >
              <Menu className="h-5 w-5" />
            </button>
            {hasData && summary ? (
              <div className="hidden items-center gap-2 sm:flex">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                <span className="text-xs font-medium text-slate-600">
                  Reconciled {summary.inputStats.ordersTotalRows.toLocaleString()} orders ·{' '}
                  {summary.inputStats.stripeUniqueEvents.toLocaleString()} events ·{' '}
                  {summary.inputStats.bankTotalRows.toLocaleString()} bank lines
                </span>
              </div>
            ) : (
              <span className="text-xs font-medium text-slate-500">No data uploaded</span>
            )}
          </div>

          {hasData && (
            <div className="flex items-center gap-2">
              <div className="relative">
                <button type="button" className="btn-ghost px-3 py-2" onClick={() => setExportOpen((v) => !v)}>
                  <Download className="h-4 w-4 text-slate-500" />
                  <span className="hidden sm:inline">Export</span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                </button>
                {exportOpen && (
                  <div className="card absolute right-0 mt-2 w-48 overflow-hidden p-1">
                    <a className="block rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50" href={getExportUrl('report.md')}>
                      REPORT.md
                    </a>
                    <a className="block rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50" href={getExportUrl('report.json')}>
                      report.json
                    </a>
                  </div>
                )}
              </div>
              <button type="button" className="btn-primary px-3.5 py-2" onClick={() => setUploadOpen(true)}>
                <Plus className="h-4 w-4" />
                <span className="hidden sm:inline">New upload</span>
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {hasData === null ? (
          <div className="flex items-center justify-center gap-2 py-32 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-brand-500" /> Connecting to the reconciliation API…
          </div>
        ) : hasData || location.pathname === '/old-reconcile' ? (
          <Outlet />
        ) : (
          <div className="mx-auto max-w-4xl py-6">
            <div className="mb-8 text-center">
              <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-brand-100 bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
                Orders · Processor · Bank
              </div>
              <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">
                Reconcile your orders, processor and bank
              </h1>
              <p className="mx-auto mt-3 max-w-xl text-sm text-slate-500">
                Upload the orders CSV, the Stripe events JSONL and the bank settlements CSV. Every number on the
                dashboard is calculated from the files you upload, nothing else.
              </p>
            </div>
            {loadError && (
              <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                {loadError}
              </div>
            )}
            <div className="card p-6 sm:p-8">
              <UploadPanel />
            </div>
          </div>
        )}
      </main>

      {uploadOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:items-center">
          <div className="fixed inset-0 bg-ink/40 backdrop-blur-sm" onClick={() => setUploadOpen(false)} />
          <div className="card relative w-full max-w-3xl p-6 sm:p-7">
            <div className="mb-5 flex items-start justify-between">
              <div>
                <h2 className="text-lg font-bold text-ink">Upload new files</h2>
                <p className="text-sm text-slate-500">This replaces the current reconciliation.</p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setUploadOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <UploadPanel compact onDone={() => setUploadOpen(false)} />
          </div>
        </div>
      )}
    </div>
  );
}
