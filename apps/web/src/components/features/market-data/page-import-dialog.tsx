'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, CircleCheck, FileUp, X } from 'lucide-react';
import { formatDate, formatDateTime } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/input';
import { StatusChip, type ChipTone } from '@/components/os/os-ui';
import { VIA_LABEL, type CapturePayload, type PageImportResult, type PageReading } from './types';

const MAX_BYTES = 3 * 1024 * 1024;
const ROW_TONE: Record<PageImportResult['rows'][number]['status'], { label: string; tone: ChipTone }> = {
  NEW: { label: 'New', tone: 'green' },
  UPDATE: { label: 'Update', tone: 'blue' },
  UNCHANGED: { label: 'Unchanged', tone: 'grey' },
  CONFLICT: { label: 'Currency conflict', tone: 'red' },
  KEPT_HIGHER: { label: 'Kept (better source)', tone: 'violet' },
};
const TH = 'h-9 px-3 text-left text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568]';
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'good' | 'bad' | 'muted' }) {
  return (
    <div className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-3.5 py-2.5">
      <div className="os-label text-[11px]">{label}</div>
      <div className={cn('num mt-1 text-[18px] font-extrabold tracking-[-0.02em]', tone === 'bad' && 'text-danger', tone === 'good' && 'text-success', tone === 'muted' && 'text-[#6d7a8f]')}>{value}</div>
    </div>
  );
}

const readingText = (r: PageReading) => `${r.label} ${r.value}${r.change ? ` (${r.change})` : ''}`;

export type PageImportMode = { kind: 'upload' } | { kind: 'capture'; payload: CapturePayload };

/**
 * An African Financials share-prices page handed over by a person: a saved `.html` page (one per exchange, at most two) or a capture made in
 * their own browser. The server reads the exchange from the page, shows exactly what would change (preview writes nothing) and imports only
 * after a preview of exactly this input. The ZWG rate and the index levels are recorded with the import and never applied to a price.
 */
export function PageImportPanel({ mode, onClose, footerClassName }: { mode: PageImportMode; onClose: () => void; footerClassName?: string }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [files, setFiles] = React.useState<File[]>([]);
  const [result, setResult] = React.useState<PageImportResult | null>(null);
  const [validated, setValidated] = React.useState<string | null>(null);
  const [committed, setCommitted] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [dragOver, setDragOver] = React.useState(false);

  const capture = mode.kind === 'capture' ? mode.payload : null;
  const signature = capture ? `capture:${capture.capturedAt}:${capture.html.length}` : files.map((f) => `${f.name}:${f.size}:${f.lastModified}`).join('|');

  const run = useMutation({
    mutationFn: (dryRun: boolean) => {
      const idem = dryRun ? {} : { idempotencyKey: key.get() };
      if (capture) {
        return api<PageImportResult>('/market-data/page-capture', { method: 'POST', body: { pages: [{ html: capture.html, title: capture.title, url: capture.url, capturedAt: capture.capturedAt }], dryRun }, ...idem });
      }
      const form = new FormData();
      for (const f of files) form.append('files', f, f.name);
      form.append('dryRun', String(dryRun));
      return api<PageImportResult>('/market-data/page-import', { method: 'POST', form, ...idem });
    },
    onSuccess: (r, dryRun) => {
      setResult(r);
      setError(null);
      if (dryRun) setValidated(signature);
      else {
        setCommitted(true);
        key.reset();
        const n = r.written.pricesInserted + r.written.pricesUpdated;
        toast.success(`${n} price${n === 1 ? '' : 's'} imported from the African Financials page`, {
          description: `${r.written.securitiesCreated} new securit${r.written.securitiesCreated === 1 ? 'y' : 'ies'}. The page is kept with the run (market date ${r.pages.map((p) => p.marketDate).filter(Boolean)[0] ?? '-'}). Holdings keep their old marks until you revalue them.`,
        });
        for (const k of [['market-data'], ['insights'], ['orders']]) void qc.invalidateQueries({ queryKey: k });
      }
    },
    onError: (e, dryRun) => {
      if (dryRun) setValidated(null);
      setError(e instanceof ApiError ? e.message : 'The page could not be sent. Check your connection and try again.');
    },
  });

  // a captured page is previewed as soon as it arrives; a saved page as soon as it is chosen (a preview only reads, it writes nothing)
  const previewedFor = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!signature || previewedFor.current === signature) return;
    previewedFor.current = signature;
    run.mutate(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const choose = (list: FileList | File[] | null) => {
    const picked = Array.from(list ?? []);
    if (!picked.length) return;
    setError(null);
    setResult(null);
    setValidated(null);
    setCommitted(false);
    key.reset();
    const bad = picked.find((f) => !/\.html?$/i.test(f.name));
    if (bad) return setError(`${bad.name}: only a saved web page (.html) can be imported. In your browser press Ctrl+S on the African Financials page and save it as a web page.`);
    const big = picked.find((f) => f.size > MAX_BYTES);
    if (big) return setError(`${big.name} is ${kb(big.size)}: larger than ${kb(MAX_BYTES)}. Save the page again as "Webpage, HTML only".`);
    if (picked.length > 2) return setError('Choose at most two pages: one for ZSE and one for VFEX.');
    previewedFor.current = null;
    setFiles(picked);
  };

  const remove = (f: File) => {
    setFiles(files.filter((x) => x !== f));
    setResult(null);
    setValidated(null);
    setError(null);
    key.reset();
    previewedFor.current = null;
  };

  const fresh = validated === signature;
  const writable = result ? result.pricesToInsert + result.pricesToUpdate : 0;
  const canImport = fresh && !!result && result.recognised > 0 && writable > 0 && !committed;
  const previewing = run.isPending && run.variables === true;
  const importing = run.isPending && run.variables === false;
  const exchanges = result?.pages.map((p) => p.exchange).join(' + ');
  const recorded = result?.pages.flatMap((p) => [...p.rates.map((x) => ({ ex: p.exchange, text: readingText(x) })), ...p.indices.map((x) => ({ ex: p.exchange, text: readingText(x) }))]) ?? [];

  return (
    <>
      {capture ? (
        <div className="mb-3 rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3 text-[12.5px] leading-relaxed text-[#44516b]">
          <div className="font-bold text-foreground">Captured from your browser</div>
          <div>
            {capture.title || 'African Financials page'} · <span className="num">{capture.url}</span>
          </div>
          <div className="text-[11.5px] text-[#6d7a8f]">Read in your own browser at {formatDateTime(capture.capturedAt)}. Only the price table and the small rate and index tables were taken, nothing else from the page.</div>
        </div>
      ) : (
        <>
          <ol className="mb-3 list-decimal space-y-0.5 pl-5 text-[12.5px] leading-relaxed text-[#5a677c]">
            <li>Open the African Financials Zimbabwe Stock Exchange or Victoria Falls Stock Exchange share-price page in your own browser (the site may ask you to confirm you are human).</li>
            <li>Save the page: press <span className="font-semibold">Ctrl+S</span> and keep the .html file. Do the same for the other exchange if you want both.</li>
            <li>Choose the file(s) below. The exchange is read from the page, you do not pick it. Nothing is written until you press Import.</li>
          </ol>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              choose(e.dataTransfer.files);
            }}
            className={cn('rounded-[12px] border border-dashed px-4 py-4 text-center', dragOver ? 'border-[#245cff] bg-[#eef3ff]' : 'border-[#cdd6e4] bg-[#fbfcfe]')}
          >
            <Label htmlFor="page-files" className="mb-2 block">
              Saved African Financials page(s)
            </Label>
            <input id="page-files" type="file" accept=".html,.htm,text/html" multiple onChange={(e) => choose(e.target.files)} className="block w-full text-[12.5px] file:mr-3 file:rounded-md file:border file:border-[#cdd6e4] file:bg-white file:px-3 file:py-1.5 file:text-[12.5px] file:font-semibold" />
            <p className="mt-2 text-[11.5px] text-[#6d7a8f]">Up to two .html files, {kb(MAX_BYTES)} each. You can also drop them here.</p>
            {files.length > 0 && (
              <ul className="mt-2 space-y-1 text-left text-[12.5px]">
                {files.map((f) => (
                  <li key={f.name} className="flex items-center justify-between gap-2 rounded-md border border-[#e1e7f0] bg-white px-3 py-1.5">
                    <span className="flex min-w-0 items-center gap-2">
                      <FileUp className="size-3.5 shrink-0 text-[#6d7a8f]" />
                      <span className="truncate font-semibold">{f.name}</span>
                      <span className="shrink-0 text-[11.5px] text-[#6d7a8f]">{kb(f.size)}</span>
                    </span>
                    <button type="button" aria-label={`Remove ${f.name}`} className="text-[#6d7a8f] hover:text-foreground" onClick={() => remove(f)} disabled={committed}>
                      <X className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {previewing && <p className="mt-3 text-[12.5px] text-[#6d7a8f]">Reading the page...</p>}

      {error && (
        <div role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
          <CircleAlert className="mt-px size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="mt-4 space-y-3" aria-live="polite">
          <div className={cn('flex items-start gap-2 rounded-md border px-3 py-2.5 text-[12.5px]', committed ? 'border-[#96d3c4] bg-[#f0faf7] text-[#087a61]' : 'border-[#c9d9ff] bg-[#eef3ff] text-[#2052dc]')}>
            <CircleCheck className="mt-px size-4 shrink-0" />
            <span>
              {committed
                ? `Imported ${result.written.pricesInserted + result.written.pricesUpdated} price(s) and ${result.written.securitiesCreated} new securit${result.written.securitiesCreated === 1 ? 'y' : 'ies'} (${exchanges}). The page, its fingerprint and your name are in the run history.`
                : `Preview only, nothing has been written yet (${exchanges}).`}
            </span>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {result.pages.map((p) => (
              <div key={p.exchange} className="rounded-[12px] border border-[#e1e7f0] px-3.5 py-2.5 text-[12.5px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[14px] font-extrabold">{p.exchange}</span>
                  <span className="text-[11.5px] text-[#6d7a8f]">{VIA_LABEL[p.via]}</span>
                </div>
                <div className="mt-1 text-[#44516b]">
                  Market date <span className="num font-semibold">{p.marketDate ? formatDate(p.marketDate) : '-'}</span> · <span className="num font-semibold">{p.rowsFound}</span> prices found
                  {p.rejected.length > 0 && <span className="text-[#8c5a0b]"> · {p.rejected.length} without a price</span>}
                </div>
                <div className="mt-0.5 truncate text-[11.5px] text-[#6d7a8f]" title={p.fileName ?? p.url ?? ''}>
                  {p.fileName ?? p.url} · {kb(p.bytes)} · fingerprint <span className="num">{p.sha256.slice(0, 10)}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Prices recognised" value={result.recognised} tone={result.recognised ? 'good' : 'muted'} />
            <Stat label="New securities" value={result.newSecurities} />
            <Stat label="Prices to add" value={result.pricesToInsert} />
            <Stat label="To update" value={result.pricesToUpdate} />
            <Stat label="Unchanged" value={result.unchanged} tone="muted" />
            <Stat label="Currency conflicts" value={result.conflicts.length} tone={result.conflicts.length ? 'bad' : 'muted'} />
          </div>

          {recorded.length > 0 && (
            <div className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-2.5 text-[12.5px] leading-relaxed text-[#44516b]">
              <div className="font-bold text-foreground">Recorded with this import, not applied</div>
              <div>{recorded.filter((r, i, a) => a.findIndex((x) => x.text === r.text) === i).map((r) => r.text).join(' · ')}</div>
              <div className="text-[11.5px] text-[#6d7a8f]">The exchange rate and index levels are kept with the run for reference. They do not change any price or valuation.</div>
            </div>
          )}
          {result.warnings.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-[12px] text-[#8c5a0b]">{result.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}

          {result.conflicts.length > 0 && (
            <div className="rounded-[12px] border border-[#f2b8c2]">
              <div className="border-b border-[#f2d3d9] bg-[#fff6f7] px-4 py-2.5 text-[13px] font-bold text-[#b32b43]">Currency conflicts: these rows are skipped (a source never changes the currency of a security that already exists)</div>
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-[#fbfcfe]">
                    <th className={TH}>Ticker</th>
                    <th className={TH}>In the master</th>
                    <th className={TH}>On the page</th>
                    <th className={cn(TH, 'text-right')}>Page price</th>
                  </tr>
                </thead>
                <tbody>
                  {result.conflicts.map((c) => (
                    <tr key={c.ticker} className="border-t border-[#eceff2]">
                      <td className="px-3 py-2 font-bold">{c.ticker}</td>
                      <td className="px-3 py-2">{c.existingCurrency}</td>
                      <td className="px-3 py-2">{c.sourceCurrency}</td>
                      <td className="num px-3 py-2 text-right">{c.sourcePrice}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {result.rejected.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-[12px] text-[#b32b43]">
              {result.rejected.map((r) => (
                <li key={r.reason}>{r.reason}</li>
              ))}
            </ul>
          )}

          {result.rows.length > 0 && (
            <div className="rounded-[12px] border border-[#e1e7f0]">
              <div className="nx-scroll max-h-[260px] overflow-auto">
                <table className="w-full min-w-[640px] border-collapse text-[12.5px]">
                  <thead className="sticky top-0 bg-[#fbfcfe]">
                    <tr>
                      <th className={cn(TH, 'w-16')}>Exchange</th>
                      <th className={TH}>Security</th>
                      <th className={TH}>Date</th>
                      <th className={cn(TH, 'text-right')}>Price</th>
                      <th className={cn(TH, 'text-right')}>Stored</th>
                      <th className={TH}>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((r) => {
                      const was = r.existingPrice ? Number(r.existingPrice) : 0;
                      const far = was > 0 && Math.abs(Number(r.price) / was - 1) > 0.5 && r.status !== 'CONFLICT';
                      return (
                        <tr key={`${r.ticker}-${r.quoteDate}`} className="border-t border-[#eceff2]">
                          <td className="px-3 py-2 text-[11.5px] font-semibold text-[#6d7a8f]">{r.exchange}</td>
                          <td className="px-3 py-2">
                            <div className="font-bold">{r.ticker}</div>
                            <div className="max-w-[240px] truncate text-[11.5px] text-[#6d7a8f]">{r.name}</div>
                          </td>
                          <td className="num px-3 py-2">{formatDate(r.quoteDate)}</td>
                          <td className="num px-3 py-2 text-right font-semibold">
                            {r.price} <span className="text-[11px] font-normal text-[#8b97a9]">{r.currency}</span>
                          </td>
                          <td className="num px-3 py-2 text-right text-[#6d7a8f]">{r.existingPrice ?? '-'}</td>
                          <td className="px-3 py-2">
                            <StatusChip tone={ROW_TONE[r.status].tone} className="h-[22px] px-2 text-[11.5px]">
                              {ROW_TONE[r.status].label}
                            </StatusChip>
                            {far && <span className="ml-2 text-[11.5px] font-semibold text-[#8c5a0b]">far from stored price: check it</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {!committed && fresh && result.recognised > 0 && writable === 0 && <p className="text-[12.5px] text-[#6d7a8f]">Nothing to import: every recognised price already matches what is stored.</p>}
        </div>
      )}

      <DialogFooter className={footerClassName}>
        <Button type="button" variant="secondary" onClick={onClose}>
          {committed ? 'Close' : 'Cancel'}
        </Button>
        {!committed && (
          <Button type="button" variant="primary" onClick={() => run.mutate(false)} loading={importing} disabled={!canImport || run.isPending}>
            {canImport ? `Import ${writable} price${writable === 1 ? '' : 's'}` : 'Import'}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

/** The upload route as a dialog (Settings, Market data sources). */
export function PageImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" title="Import African Financials page" description="The route that works while the site blocks the server: you save the page in your own browser and hand it to the app. Preview first: nothing is written until you press Import.">
        {/* remounted on every open so a previous file or result never carries over */}
        {open && <PageImportPanel mode={{ kind: 'upload' }} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
