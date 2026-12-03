import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  FileText,
  FolderOpen,
  Loader2,
  Plus,
  Search,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useReconciliation } from '../context/ReconciliationContext';
import { activateSavedRun, deleteSavedRun, errorMessage, fetchSavedRuns } from '../services/api';
import { SavedRunSummary } from '../types/reconciliation';
import { formatDateTime } from '../utils/format';

export function OldReconcilePage() {
  const { summary, refresh, setUploadOpen } = useReconciliation();
  const navigate = useNavigate();
  const [runs, setRuns] = useState<SavedRunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadRuns = async () => {
    try {
      setLoading(true);
      setError(null);
      const items = await fetchSavedRuns();
      setRuns(items);
    } catch (err) {
      setError(errorMessage(err, 'Could not load saved reconciliation sheets.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRuns();
  }, [summary?.runId, summary?.generatedAt]);

  const handleOpen = async (id: string) => {
    try {
      setActivatingId(id);
      setError(null);
      await activateSavedRun(id);
      await refresh();
      navigate('/');
    } catch (err) {
      setError(errorMessage(err, 'Could not open this reconciliation sheet.'));
    } finally {
      setActivatingId(null);
    }
  };

  const handleDelete = async (id: string, sheetName: string) => {
    if (!window.confirm(`Delete saved sheet "${sheetName}" from PostgreSQL?`)) return;
    try {
      setDeletingId(id);
      setError(null);
      await deleteSavedRun(id);
      await refresh();
      await loadRuns();
    } catch (err) {
      setError(errorMessage(err, 'Could not delete this reconciliation sheet.'));
    } finally {
      setDeletingId(null);
    }
  };

  const filtered = runs.filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      r.sheetName.toLowerCase().includes(q) ||
      (r.uploadedFiles?.orders.toLowerCase().includes(q) ?? false) ||
      (r.uploadedFiles?.stripeEvents.toLowerCase().includes(q) ?? false) ||
      (r.uploadedFiles?.bankSettlements.toLowerCase().includes(q) ?? false)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Old Reconcile</h1>
          <p className="mt-1 text-sm text-slate-500">
            All reconciliation sheets saved in PostgreSQL. Click any sheet to open its Overview, Discrepancies,
            Transactions, and Bank payouts.
          </p>
        </div>
        <button type="button" className="btn-primary self-start px-4 py-2.5" onClick={() => setUploadOpen(true)}>
          <Plus className="h-4 w-4" />
          Upload new sheet
        </button>
      </div>

      <div className="card p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by sheet name or uploaded file name…"
            className="w-full rounded-xl border border-slate-200 bg-slate-50/60 py-2.5 pl-10 pr-4 text-sm text-ink placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-20 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-brand-500" /> Loading saved sheets from PostgreSQL…
        </div>
      ) : filtered.length === 0 ? (
        <div className="card flex flex-col items-center justify-center px-6 py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
            <FolderOpen className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold text-ink">
            {runs.length === 0 ? 'No saved reconciliation sheets yet' : 'No matching sheets found'}
          </h2>
          <p className="mt-1 max-w-md text-sm text-slate-500">
            {runs.length === 0
              ? 'Upload your orders, Stripe events, and bank settlements files to save your first sheet in PostgreSQL.'
              : 'Try clearing your search filter to see all saved sheets.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {filtered.map((run) => {
            const isActive = summary?.runId === run.id;
            const isOpening = activatingId === run.id;
            const isDeleting = deletingId === run.id;
            return (
              <div
                key={run.id}
                onClick={() => !isOpening && !isDeleting && void handleOpen(run.id)}
                className={`card group cursor-pointer p-5 transition hover:border-brand-300 hover:shadow-md ${
                  isActive ? 'border-brand-500 ring-2 ring-brand-500/15' : ''
                }`}
              >
                <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="text-base font-bold text-ink group-hover:text-brand-600">{run.sheetName}</h3>
                      {isActive && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Active
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                        <Calendar className="h-3.5 w-3.5" />
                        {formatDateTime(run.createdAt)}
                      </span>
                    </div>

                    {run.uploadedFiles && (
                      <div className="flex flex-wrap gap-2">
                        {[
                          run.uploadedFiles.orders,
                          run.uploadedFiles.stripeEvents,
                          run.uploadedFiles.bankSettlements,
                        ].map((fileName) => (
                          <span
                            key={fileName}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-[11px] text-slate-600"
                          >
                            <FileText className="h-3 w-3 text-slate-400" />
                            {fileName}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-4 lg:shrink-0">
                    <div className="grid grid-cols-3 gap-4 rounded-xl bg-slate-50 px-4 py-2.5 text-center">
                      <div>
                        <div className="text-[11px] font-medium text-slate-500">Orders</div>
                        <div className="text-sm font-bold text-ink">{run.ordersCount.toLocaleString()}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-medium text-slate-500">Match rate</div>
                        <div className="text-sm font-bold text-emerald-600">
                          {run.reconciliationRatePct.toFixed(1)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-medium text-slate-500">Discrepancies</div>
                        <div
                          className={`text-sm font-bold ${
                            run.discrepancyCount > 0 ? 'text-rose-600' : 'text-emerald-600'
                          }`}
                        >
                          {run.discrepancyCount}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isOpening || isDeleting}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleOpen(run.id);
                        }}
                        className="btn-primary px-3.5 py-2 text-xs"
                      >
                        {isOpening ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Opening…
                          </>
                        ) : (
                          <>
                            Open sheet <ArrowRight className="h-3.5 w-3.5" />
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${run.sheetName}`}
                        disabled={isOpening || isDeleting}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDelete(run.id, run.sheetName);
                        }}
                        className="rounded-xl border border-slate-200 p-2 text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                      >
                        {isDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
