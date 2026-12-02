import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { errorMessage, fetchSummary } from '../services/api';
import type { ReconciliationSummaryResponse } from '../types/reconciliation';
import axios from 'axios';

interface ReconciliationState {
  /** null while the first load is in flight */
  summary: ReconciliationSummaryResponse | null;
  hasData: boolean | null;
  loadError: string | null;
  /** bumps after every new upload so pages refetch their lists */
  version: number;
  refresh: () => Promise<void>;
  uploadOpen: boolean;
  setUploadOpen: (open: boolean) => void;
}

const Ctx = createContext<ReconciliationState | null>(null);

export function ReconciliationProvider({ children }: { children: ReactNode }) {
  const [summary, setSummary] = useState<ReconciliationSummaryResponse | null>(null);
  const [hasData, setHasData] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [uploadOpen, setUploadOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setLoadError(null);
      const s = await fetchSummary();
      setSummary(s);
      setHasData(true);
    } catch (err) {
      setSummary(null);
      if (axios.isAxiosError(err) && err.response?.status === 404) {
        setHasData(false);
      } else {
        setHasData(false);
        setLoadError(errorMessage(err, 'Could not load the reconciliation.'));
      }
    } finally {
      setVersion((v) => v + 1);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <Ctx.Provider value={{ summary, hasData, loadError, version, refresh, uploadOpen, setUploadOpen }}>
      {children}
    </Ctx.Provider>
  );
}

export function useReconciliation(): ReconciliationState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useReconciliation must be used inside ReconciliationProvider');
  return ctx;
}

/** Currency filter options built from the uploaded data, not a fixed list. */
export function useCurrencyOptions() {
  const { summary } = useReconciliation();
  return [
    { value: 'ALL', label: 'All currencies' },
    ...(summary?.currencySummaries ?? []).map((c) => ({ value: c.currency, label: c.currency })),
  ];
}
