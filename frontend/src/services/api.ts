import axios from 'axios';
import {
  DiscrepancyItem,
  OrderReconciliationItem,
  PayoutReconciliationItem,
  ReconciliationStatus,
  ReconciliationSummaryResponse,
  SavedRunSummary,
} from '../types/reconciliation';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
});

/** Turns an API/network failure into a sentence the user can act on. */
export function errorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const apiError = err.response?.data?.error;
    if (typeof apiError === 'string') return apiError;
    if (!err.response) return 'Cannot reach the reconciliation API. Is the backend running on port 4000?';
  }
  return fallback;
}

export async function fetchStatus(): Promise<ReconciliationStatus> {
  const { data } = await api.get<ReconciliationStatus>('/reconciliation/status');
  return data;
}

export async function fetchSummary(): Promise<ReconciliationSummaryResponse> {
  const { data } = await api.get<ReconciliationSummaryResponse>('/reconciliation/summary');
  return data;
}

export interface UploadFiles {
  orders: File;
  stripe_events: File;
  bank_settlements: File;
}

export async function uploadAndReconcile(files: UploadFiles, sheetName?: string): Promise<void> {
  const form = new FormData();
  form.append('orders', files.orders);
  form.append('stripe_events', files.stripe_events);
  form.append('bank_settlements', files.bank_settlements);
  if (sheetName && sheetName.trim()) {
    form.append('sheetName', sheetName.trim());
  }
  await api.post('/reconciliation/run', form);
}

export async function fetchSavedRuns(): Promise<SavedRunSummary[]> {
  const { data } = await api.get<{ total: number; items: SavedRunSummary[] }>('/reconciliation/runs');
  return data.items;
}

export async function activateSavedRun(id: string): Promise<void> {
  await api.post(`/reconciliation/runs/${encodeURIComponent(id)}/activate`);
}

export async function deleteSavedRun(id: string): Promise<void> {
  await api.delete(`/reconciliation/runs/${encodeURIComponent(id)}`);
}

export async function clearData(): Promise<void> {
  await api.delete('/reconciliation');
}

export async function fetchResults(params: {
  status?: string;
  currency?: string;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<{ total: number; page: number; limit: number; items: OrderReconciliationItem[] }> {
  const { data } = await api.get('/reconciliation/results', { params });
  return data;
}

export async function fetchDiscrepancies(params: {
  category?: string;
  type?: string;
  currency?: string;
}): Promise<{ total: number; items: DiscrepancyItem[] }> {
  const { data } = await api.get('/discrepancies', { params });
  return data;
}

export async function fetchPayouts(params: {
  status?: string;
  currency?: string;
}): Promise<{ total: number; items: PayoutReconciliationItem[] }> {
  const { data } = await api.get('/payouts', { params });
  return data;
}

export function getExportUrl(kind: 'report.json' | 'report.md'): string {
  const base = import.meta.env.VITE_API_URL || '/api';
  return `${base}/export/${kind}`;
}
