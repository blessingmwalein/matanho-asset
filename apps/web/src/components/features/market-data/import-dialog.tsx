'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, CircleCheck, Download, FileUp } from 'lucide-react';
import { formatDate, priceImportSchema } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Label, Textarea } from '@/components/ui/input';
import { CSV_TEMPLATE, csvCell, downloadText, type PriceImportResult } from './types';

const MAX_BYTES = 2_000_000;

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'good' | 'bad' | 'muted' }) {
  return (
    <div className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3">
      <div className="os-label text-[11px]">{label}</div>
      <div className={cn('num mt-1.5 text-[20px] font-extrabold tracking-[-0.02em]', tone === 'bad' && 'text-danger', tone === 'good' && 'text-success', tone === 'muted' && 'text-[#6d7a8f]')}>{value}</div>
    </div>
  );
}

function ResultPanel({ r, committed }: { r: PriceImportResult; committed: boolean }) {
  const unchanged = Math.max(0, r.accepted - r.inserted - r.updated);
  const rejectedCount = Math.max(0, r.rowsRead - r.accepted);
  return (
    <div className="mt-4 space-y-3" aria-live="polite">
      <div className={cn('flex items-start gap-2 rounded-md border px-3 py-2.5 text-[12.5px]', committed ? 'border-[#96d3c4] bg-[#f0faf7] text-[#087a61]' : 'border-[#c9d9ff] bg-[#eef3ff] text-[#2052dc]')}>
        <CircleCheck className="mt-px size-4 shrink-0" />
        <span>
          {committed
            ? `Imported ${r.inserted + r.updated} price${r.inserted + r.updated === 1 ? '' : 's'}${r.alertsFired ? ` · ${r.alertsFired} price alert${r.alertsFired === 1 ? '' : 's'} fired` : ''}. Holdings keep their old marks until you revalue them.`
            : `Validated, nothing has been written yet.${r.from ? ` ${r.securities} securit${r.securities === 1 ? 'y' : 'ies'} ·${formatDate(r.from)}${r.to && r.to !== r.from ? ` to ${formatDate(r.to)}` : ''}.` : ''}`}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Rows read" value={r.rowsRead} />
        <Stat label="Accepted" value={r.accepted} tone={r.accepted ? 'good' : 'muted'} />
        <Stat label="New" value={r.inserted} />
        <Stat label="Updated" value={r.updated} />
        <Stat label="Unchanged" value={unchanged} tone="muted" />
        <Stat label="Rejected" value={rejectedCount} tone={rejectedCount > 0 ? 'bad' : 'muted'} />
      </div>
      {r.rejected.length > 0 && (
        <div className="rounded-[12px] border border-[#f2b8c2]">
          <div className="flex items-center justify-between gap-3 border-b border-[#f2d3d9] bg-[#fff6f7] px-4 py-2.5">
            <span className="text-[13px] font-bold text-[#b32b43]">
              {rejectedCount} row{rejectedCount === 1 ? '' : 's'} rejected{r.rejected.length < rejectedCount ? ` (first ${r.rejected.length} shown)` : ''}
              {committed ? '' : ': they are skipped and the rest can still be imported'}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => downloadText('rejected-price-rows.csv', `line,reason,row\n${r.rejected.map((x) => [x.line, x.reason, x.raw].map(csvCell).join(',')).join('\n')}\n`)}
            >
              <Download /> Rejected rows (CSV)
            </Button>
          </div>
          <div className="nx-scroll max-h-[220px] overflow-auto">
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[#fbfcfe] text-left">
                  <th className="h-9 w-16 px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568]">Line</th>
                  <th className="h-9 px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568]">Reason</th>
                  <th className="h-9 px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568]">Row as received</th>
                </tr>
              </thead>
              <tbody>
                {r.rejected.map((x) => (
                  <tr key={`${x.line}-${x.reason}`} className="border-t border-[#eceff2] align-top">
                    <td className="num px-3 py-2 font-bold">{x.line}</td>
                    <td className="px-3 py-2">{x.reason}</td>
                    <td className="num max-w-[320px] truncate px-3 py-2 text-[#6d7a8f]" title={x.raw}>
                      {x.raw}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/** Paste or upload a price CSV, validate it row by row (dry run), then import. Re-importing the same file is harmless. */
export function ImportPricesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [csv, setCsv] = React.useState('');
  const [source, setSource] = React.useState('CSV import');
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<PriceImportResult | null>(null);
  const [validated, setValidated] = React.useState<{ csv: string; source: string } | null>(null);
  const [committed, setCommitted] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!open) return;
    setCsv('');
    setSource('CSV import');
    setFileName(null);
    setResult(null);
    setValidated(null);
    setCommitted(false);
    setError(null);
    setFieldErrors({});
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const fail = (e: unknown) => {
    const msg = e instanceof ApiError ? e.message : 'The prices could not be sent. Check your connection and try again.';
    setError(msg);
    if (e instanceof ApiError && e.errors) setFieldErrors(e.errors);
  };

  const run = useMutation({
    mutationFn: (dryRun: boolean) => api<PriceImportResult>('/market-data/prices/import', { method: 'POST', body: { csv, dryRun, source: source.trim() }, ...(dryRun ? {} : { idempotencyKey: key.get() }) }),
    onSuccess: (r, dryRun) => {
      setResult(r);
      setError(null);
      setFieldErrors({});
      if (dryRun) setValidated({ csv, source });
      else {
        setCommitted(true);
        key.reset();
        toast.success(`${r.inserted + r.updated} price${r.inserted + r.updated === 1 ? '' : 's'} imported`, { description: r.rejected.length ? `${r.rowsRead - r.accepted} rejected row(s) were skipped.` : r.alertsFired ? `${r.alertsFired} price alert(s) fired.` : undefined });
        for (const k of [['market-data'], ['insights'], ['orders']]) void qc.invalidateQueries({ queryKey: k });
      }
    },
    onError: fail,
  });

  const check = (dryRun: boolean) => {
    setError(null);
    const parsed = priceImportSchema.safeParse({ csv, dryRun, source: source.trim() });
    if (!parsed.success) {
      const fe: Record<string, string> = {};
      for (const i of parsed.error.issues) fe[String(i.path[0] ?? 'csv')] ??= i.message;
      setFieldErrors(fe);
      return;
    }
    setFieldErrors({});
    run.mutate(dryRun);
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setError('That file is larger than 2 MB. Split it into smaller files.');
      return;
    }
    setCsv(await f.text());
    setFileName(f.name);
    setResult(null);
    setValidated(null);
    setError(null);
    setFieldErrors({});
    if (fileRef.current) fileRef.current.value = '';
  };

  const fresh = !!validated && validated.csv === csv && validated.source === source;
  const canImport = fresh && !!result && result.inserted + result.updated > 0 && !committed;
  const importCount = result ? result.inserted + result.updated : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="xl"
        title="Import prices"
        description="Daily open, high, low, close and volume per security. Validate first: nothing is written until you confirm, and importing the same file again changes nothing."
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="max-w-[560px] text-[12.5px] leading-relaxed text-[#5a677c]">
            First row must be the header <span className="num font-semibold">ticker,date,open,high,low,close,volume</span> (volume optional). Dates are YYYY-MM-DD and cannot be in the future. Unknown tickers, cash lines and rows where high is below low or close is outside the day range are rejected with their line number.
          </p>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => downloadText('price-import-template.csv', CSV_TEMPLATE)}>
              <Download /> Template
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
              <FileUp /> Choose file
            </Button>
            <input ref={fileRef} type="file" accept=".csv,text/csv,text/plain" className="sr-only" aria-label="Price CSV file" onChange={(e) => void onFile(e.target.files?.[0])} />
          </div>
        </div>

        <div className="mt-3 grid gap-1.5">
          <Label htmlFor="price-csv">{fileName ? `CSV · ${fileName}` : 'Paste CSV'}</Label>
          <Textarea
            id="price-csv"
            rows={8}
            spellCheck={false}
            value={csv}
            onChange={(e) => {
              setCsv(e.target.value);
              setFileName(null);
            }}
            aria-invalid={!!fieldErrors.csv}
            placeholder={CSV_TEMPLATE}
            className="num font-mono text-[12px] leading-[1.5]"
          />
          {fieldErrors.csv && (
            <span role="alert" className="text-[11px] font-medium text-danger">
              {fieldErrors.csv}
            </span>
          )}
        </div>

        <div className="mt-3 grid max-w-[360px] gap-1.5">
          <Label htmlFor="price-source">Source label</Label>
          <Input id="price-source" value={source} onChange={(e) => setSource(e.target.value)} maxLength={60} aria-invalid={!!fieldErrors.source} />
          <span className="text-[11px] text-[#6d7a8f]">Stored on every row, for example "ZSE close file".</span>
          {fieldErrors.source && (
            <span role="alert" className="text-[11px] font-medium text-danger">
              {fieldErrors.source}
            </span>
          )}
        </div>

        {error && (
          <div role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
            <CircleAlert className="mt-px size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {result && <ResultPanel r={result} committed={committed} />}
        {result && !committed && fresh && result.accepted > 0 && result.inserted + result.updated === 0 && <p className="mt-3 text-[12.5px] text-[#6d7a8f]">Nothing to import: every accepted row already matches the stored price.</p>}
        {result && !committed && validated && !fresh && <p className="mt-3 text-[12.5px] text-[#8c5a0b]">The file or label changed since it was validated. Validate again before importing.</p>}

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {committed ? 'Close' : 'Cancel'}
          </Button>
          {!committed && (
            <>
              <Button type="button" variant="secondary" onClick={() => check(true)} loading={run.isPending && run.variables === true} disabled={run.isPending}>
                Validate
              </Button>
              <Button type="button" variant="primary" onClick={() => check(false)} loading={run.isPending && run.variables === false} disabled={!canImport || run.isPending}>
                {canImport ? `Import ${importCount} price${importCount === 1 ? '' : 's'}` : 'Import'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
