import {
  ArrowRight,
  CheckCircle2,
  CloudUpload,
  FileJson,
  FileSpreadsheet,
  Landmark,
  Loader2,
  ShieldCheck,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { useReconciliation } from '../context/ReconciliationContext';
import { errorMessage, uploadAndReconcile, type UploadFiles } from '../services/api';

type Slot = keyof UploadFiles;

const SLOTS: Array<{ key: Slot; title: string; format: string; icon: typeof FileSpreadsheet }> = [
  { key: 'orders', title: 'Orders', format: 'CSV · orders export', icon: FileSpreadsheet },
  { key: 'stripe_events', title: 'Processor events', format: 'JSONL · Stripe webhooks', icon: FileJson },
  { key: 'bank_settlements', title: 'Bank settlements', format: 'CSV · bank statement', icon: Landmark },
];

/**
 * Guesses which input a file is from its first few KB. The server checks again by content, so a
 * wrong guess here can never produce a wrong reconciliation; it only decides which card it shows in.
 */
async function detectSlot(file: File): Promise<Slot | null> {
  const head = (await file.slice(0, 4096).text()).replace(/^﻿/, '').trimStart();
  if (head.startsWith('{') || head.startsWith('[')) return 'stripe_events';
  const header = (head.split(/\r?\n/, 1)[0] ?? '').toLowerCase().replace(/[^a-z,;\t]/g, '');
  if (/order/.test(header)) return 'orders';
  if (/valuedate|reference|settlement/.test(header)) return 'bank_settlements';
  const name = file.name.toLowerCase();
  if (/event|stripe|webhook|\.jsonl?$/.test(name)) return 'stripe_events';
  if (/bank|settle|payout|statement/.test(name)) return 'bank_settlements';
  if (/order/.test(name)) return 'orders';
  return null;
}

export function UploadPanel({ onDone, compact = false }: { onDone?: () => void; compact?: boolean }) {
  const { refresh } = useReconciliation();
  const [files, setFiles] = useState<Partial<UploadFiles>>({});
  const [sheetName, setSheetName] = useState('');
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const multiInput = useRef<HTMLInputElement>(null);
  const slotInputs = useRef<Partial<Record<Slot, HTMLInputElement | null>>>({});

  const ready = Boolean(files.orders && files.stripe_events && files.bank_settlements);

  const addFiles = async (list: FileList | File[]) => {
    setError(null);
    const next = { ...files };
    const unplaced: File[] = [];
    for (const f of Array.from(list)) {
      const slot = await detectSlot(f);
      if (slot) next[slot] = f;
      else unplaced.push(f);
    }
    for (const f of unplaced) {
      const free = SLOTS.find((s) => !next[s.key]);
      if (free) next[free.key] = f;
    }
    setFiles(next);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
  };

  const run = async () => {
    if (!files.orders || !files.stripe_events || !files.bank_settlements) return;
    try {
      setRunning(true);
      setError(null);
      await uploadAndReconcile(files as UploadFiles, sheetName);
      await refresh();
      setFiles({});
      setSheetName('');
      onDone?.();
    } catch (err) {
      setError(errorMessage(err, 'The files could not be reconciled.'));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <label htmlFor="sheet-name-input" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500">
          Sheet name (for Old Reconcile history)
        </label>
        <input
          id="sheet-name-input"
          type="text"
          value={sheetName}
          onChange={(e) => setSheetName(e.target.value)}
          placeholder="e.g. March 2026 Settlement (optional — defaults to file name)"
          className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
        />
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => multiInput.current?.click()}
        className={`group relative cursor-pointer overflow-hidden rounded-2xl border-2 border-dashed transition-all ${
          compact ? 'px-6 py-8' : 'px-8 py-12'
        } ${
          dragging
            ? 'border-brand-500 bg-brand-50/80 scale-[1.01]'
            : 'border-slate-200 bg-gradient-to-b from-white to-slate-50/60 hover:border-brand-500/60 hover:bg-brand-50/30'
        }`}
      >
        <input
          ref={multiInput}
          type="file"
          multiple
          accept=".csv,.jsonl,.json,.txt"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void addFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="flex flex-col items-center text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-violet-500 text-white shadow-lg shadow-brand-500/30 transition-transform group-hover:-translate-y-0.5">
            <CloudUpload className="h-7 w-7" />
          </div>
          <div className="text-base font-semibold text-ink">Drop all three export files here</div>
          <div className="mt-1 text-sm text-slate-500">
            or <span className="font-semibold text-brand-600">browse</span>. We detect which file is which
            from its contents.
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {SLOTS.map(({ key, title, format, icon: Icon }) => {
          const file = files[key];
          return (
            <div
              key={key}
              className={`relative flex items-center gap-3 rounded-xl border px-4 py-3 transition ${
                file ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white'
              }`}
            >
              <input
                ref={(el) => {
                  slotInputs.current[key] = el;
                }}
                type="file"
                accept=".csv,.jsonl,.json,.txt"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setFiles((prev) => ({ ...prev, [key]: f }));
                  e.target.value = '';
                }}
              />
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  file ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500'
                }`}
              >
                {file ? <CheckCircle2 className="h-5 w-5" /> : <Icon className="h-5 w-5" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-ink">{title}</div>
                {file ? (
                  <div className="truncate font-mono text-[11px] text-emerald-700" title={file.name}>
                    {file.name} · {(file.size / 1024).toFixed(1)} KB
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => slotInputs.current[key]?.click()}
                    className="text-[11px] text-slate-500 hover:text-brand-600"
                  >
                    {format} · <span className="font-semibold underline-offset-2 hover:underline">choose</span>
                  </button>
                )}
              </div>
              {file && (
                <button
                  type="button"
                  aria-label={`Remove ${title} file`}
                  onClick={() =>
                    setFiles((prev) => {
                      const n = { ...prev };
                      delete n[key];
                      return n;
                    })
                  }
                  className="rounded-lg p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-col-reverse items-stretch justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <ShieldCheck className="h-4 w-4 text-emerald-500" />
          Files are processed by your local API only. Amounts are handled in exact minor units.
        </div>
        <button type="button" className="btn-primary px-5 py-2.5" disabled={!ready || running} onClick={run}>
          {running ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> Reconciling…
            </>
          ) : (
            <>
              Run reconciliation <ArrowRight className="h-4 w-4" />
            </>
          )}
        </button>
      </div>
    </div>
  );
}
