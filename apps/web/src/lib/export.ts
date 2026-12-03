import { useQuery } from '@tanstack/react-query';
import { EXPORT_FORMAT_EXTENSIONS, EXPORT_FORMAT_LABELS, type ExportDatasetInfo, type ExportDatasetKey, type ExportDatasetsResponse, type ExportFormat } from '@nexus/shared';
import { ApiError, api, apiBlob } from '@/lib/api';

/** Filter values a page hands to the menu (its list state: search, status, dates, ids...). Empty values are dropped. */
export type ExportParams = Record<string, string | number | boolean | null | undefined>;

export const EXPORT_DATASETS_KEY = ['exports', 'datasets'] as const;

/** The datasets the signed-in user may export. One shared request: every menu on a page reads the same cached answer. */
export function useExportDatasets() {
  return useQuery({
    queryKey: EXPORT_DATASETS_KEY,
    queryFn: () => api<ExportDatasetsResponse>('/exports/datasets'),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** The dataset's definition for this user, or undefined while loading and when the user may not export it. */
export function useExportDataset(key: ExportDatasetKey): { info: ExportDatasetInfo | undefined; loading: boolean } {
  const q = useExportDatasets();
  return { info: q.data?.data.find((d) => d.key === key), loading: q.isLoading };
}

/** Paging belongs to the page, never to the file: an export is the whole filtered result. */
const PAGING = new Set(['page', 'pageSize']);

export function exportQuery(params: ExportParams | undefined, format: ExportFormat): Record<string, string> {
  const out: Record<string, string> = { format };
  for (const [k, v] of Object.entries(params ?? {})) {
    if (PAGING.has(k) || v === undefined || v === null || v === '') continue;
    out[k] = String(v);
  }
  return out;
}

/** Saves a blob under a name through a temporary link (a download, never a new window). */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // give the browser time to start the download before the URL is released
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const formatBytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** What the user is told when an export fails: the API's own sentence where it is clear, a plain one for the cases people hit. */
export function exportErrorMessage(err: unknown, title: string): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return `You do not have permission to export ${title.toLowerCase()}.`;
    if (err.status === 413) return err.message; // "This export has N rows and the limit is 100,000. Narrow the filters..."
    if (err.status === 400) {
      const detail = err.errors ? Object.entries(err.errors).map(([k, v]) => `${k}: ${v}`).join('; ') : '';
      return `These filters cannot be exported${detail ? ` (${detail})` : err.message ? `: ${err.message}` : ''}. Change the filters and try again.`;
    }
    if (err.status === 0 || err.status === 502 || err.status === 504) return err.message;
    return err.message || 'The export failed. Try again.';
  }
  return err instanceof Error ? err.message : 'The export failed. Try again.';
}

export interface ExportRun {
  dataset: ExportDatasetKey;
  format: ExportFormat;
  params?: ExportParams;
  signal?: AbortSignal;
  onProgress?: (bytes: number) => void;
}

export type ExportOutcome = { kind: 'saved'; filename: string; bytes: number } | { kind: 'empty' };

/** Fetches the file through the same-origin API layer (cookie auth) and saves it. 204 means nothing matches the filters: no file is saved. */
export async function runExport({ dataset, format, params, signal, onProgress }: ExportRun): Promise<ExportOutcome> {
  const { blob, filename } = await apiBlob(`/exports/${encodeURIComponent(dataset)}`, { query: exportQuery(params, format), signal, onProgress });
  if (!blob) return { kind: 'empty' };
  const name = filename ?? `${dataset}.${EXPORT_FORMAT_EXTENSIONS[format]}`;
  saveBlob(blob, name);
  return { kind: 'saved', filename: name, bytes: blob.size };
}

export { EXPORT_FORMAT_LABELS };
