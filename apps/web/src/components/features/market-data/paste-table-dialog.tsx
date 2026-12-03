'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { formatDate } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Label, Textarea } from '@/components/ui/input';
import { StatusChip, type ChipTone } from '@/components/os/os-ui';
import { type ExchangeCode, type PasteResult } from './types';

const MAX_BYTES = 200 * 1024;
const ROW_TONE: Record<PasteResult['rows'][number]['status'], { label: string; tone: ChipTone }> = {
  NEW: { label: 'New', tone: 'green' },
  UPDATE: { label: 'Update', tone: 'blue' },
  UNCHANGED: { label: 'Unchanged', tone: 'grey' },
  CONFLICT: { label: 'Currency conflict', tone: 'red' },
  KEPT_HIGHER: { label: 'Kept (better source)', tone: 'violet' },
};

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'good' | 'bad' | 'muted' }) {
  return (
    <div className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-3.5 py-2.5">
      <div className="os-label text-[11px]">{label}</div>
      <div className={cn('num mt-1 text-[18px] font-extrabold tracking-[-0.02em]', tone === 'bad' && 'text-danger', tone === 'good' && 'text-success', tone === 'muted' && 'text-[#6d7a8f]')}>{value}</div>
    </div>
  );
}

const TH = 'h-9 px-3 text-left text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568]';

/**
 * Paste-the-table importer: the manual route for VFEX (no open automatic source) and for ZSE when automatic collection is blocked. A person
 * copies the table from the African Financials price page in their own browser and pastes it here. The first button only PREVIEWS (nothing is
 * written); Import appears usable only after a preview of exactly this text. Nothing is fetched from the internet.
 */
export function PasteTableDialog({ open, onOpenChange, exchange }: { open: boolean; onOpenChange: (o: boolean) => void; exchange: ExchangeCode }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [text, setText] = React.useState('');
  const [priceDate, setPriceDate] = React.useState('');
  const [cents, setCents] = React.useState<'cents' | 'units'>('cents');
  const [result, setResult] = React.useState<PasteResult | null>(null);
  const [validated, setValidated] = React.useState<string | null>(null);
  const [committed, setCommitted] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setText('');
    setPriceDate('');
    setCents('cents');
    setResult(null);
    setValidated(null);
    setCommitted(false);
    setError(null);
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, exchange]);

  const signature = JSON.stringify([text, priceDate, cents]);
  const currency = exchange === 'VFEX' ? 'USD' : 'ZWG';

  const run = useMutation({
    mutationFn: (dryRun: boolean) =>
      api<PasteResult>('/market-data/prices/paste', {
        method: 'POST',
        body: { exchange, text, ...(priceDate ? { priceDate } : {}), priceInCents: cents === 'cents', dryRun },
        ...(dryRun ? {} : { idempotencyKey: key.get() }),
      }),
    onSuccess: (r, dryRun) => {
      setResult(r);
      setError(null);
      if (dryRun) setValidated(signature);
      else {
        setCommitted(true);
        key.reset();
        const n = r.written.pricesInserted + r.written.pricesUpdated;
        toast.success(`${n} price${n === 1 ? '' : 's'} imported from the pasted table`, { description: `${r.written.securitiesCreated} new securit${r.written.securitiesCreated === 1 ? 'y' : 'ies'} · source "Manual paste (African Financials)". Holdings keep their old marks until you revalue them.` });
        for (const k of [['market-data'], ['insights'], ['orders']]) void qc.invalidateQueries({ queryKey: k });
      }
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'The table could not be sent. Check your connection and try again.'),
  });

  const check = (dryRun: boolean) => {
    setError(null);
    if (!text.trim()) return setError('Paste the price table into the box first.');
    if (new Blob([text]).size > MAX_BYTES) return setError(`The pasted text is larger than ${MAX_BYTES / 1024} KB. Paste fewer rows.`);
    run.mutate(dryRun);
  };

  const fresh = validated === signature;
  const writable = result ? result.pricesToInsert + result.pricesToUpdate : 0;
  const canImport = fresh && !!result && result.recognised > 0 && writable > 0 && !committed;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" title={`Paste table: ${exchange}`} description="The manual route when no automatic source is open. Preview first: nothing is written until you press Import.">
        <ol className="mb-3 list-decimal space-y-0.5 pl-5 text-[12.5px] leading-relaxed text-[#5a677c]">
          <li>Open the African Financials {exchange === 'VFEX' ? 'Victoria Falls Stock Exchange' : 'Zimbabwe Stock Exchange'} share-price page in your own browser.</li>
          <li>Select the price table, copy it and paste it below (tab-separated or column-aligned text, with its header row).</li>
          <li>
            Prices are read as <span className="font-semibold">{currency}</span> unless the text has a Currency column. Up to 500 rows and 200 KB; formulas and control characters are refused; nothing is fetched from the internet.
          </li>
        </ol>
        <div className="grid gap-1.5">
          <Label htmlFor="paste-text">Pasted table</Label>
          <Textarea
            id="paste-text"
            rows={9}
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'Name\tTicker\tPrice\tChange\tVolume\tSector\nDelta Corporation\tDLTA\t3300\t+0.5%\t156,200\tBeverages'}
            className="num font-mono text-[12px] leading-[1.5]"
          />
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="paste-date">Price date</Label>
            <Input id="paste-date" type="date" value={priceDate} onChange={(e) => setPriceDate(e.target.value)} max={new Date().toISOString().slice(0, 10)} />
            <span className="text-[11px] text-[#6d7a8f]">Used for rows that carry no date of their own. Required when the pasted table has no date column.</span>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="paste-unit">Price unit</Label>
            <select id="paste-unit" value={cents} onChange={(e) => setCents(e.target.value as 'cents' | 'units')} className="h-10 rounded-md border border-border bg-surface px-3 text-[13px]">
              <option value="cents">Cents (as African Financials shows them)</option>
              <option value="units">Whole {currency}</option>
            </select>
            <span className="text-[11px] text-[#6d7a8f]">Check the preview: a price far from the stored one usually means the wrong unit.</span>
          </div>
        </div>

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
                  ? `Imported ${result.written.pricesInserted + result.written.pricesUpdated} price(s), ${result.written.securitiesCreated} new securit${result.written.securitiesCreated === 1 ? 'y' : 'ies'}. The run is in the history with your name.`
                  : `Preview only, nothing has been written yet. ${result.headerFound ? 'Header row recognised.' : 'No header row found: columns were read as name, price, change, volume.'}`}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
              <Stat label="Rows read" value={result.rowsRead} />
              <Stat label="Recognised" value={result.recognised} tone={result.recognised ? 'good' : 'muted'} />
              <Stat label="New securities" value={result.newSecurities} />
              <Stat label="Prices to add" value={result.pricesToInsert} />
              <Stat label="To update" value={result.pricesToUpdate} />
              <Stat label="Currency conflicts" value={result.conflicts.length} tone={result.conflicts.length ? 'bad' : 'muted'} />
              <Stat label="Rejected" value={result.rejectedCount} tone={result.rejectedCount ? 'bad' : 'muted'} />
            </div>
            {result.columns.length > 0 && <p className="text-[11.5px] text-[#6d7a8f]">{result.columns.join(' · ')}</p>}
            {result.warnings.length > 0 && <p className="text-[12px] text-[#8c5a0b]">{result.warnings.join(' ')}</p>}

            {result.conflicts.length > 0 && (
              <div className="rounded-[12px] border border-[#f2b8c2]">
                <div className="border-b border-[#f2d3d9] bg-[#fff6f7] px-4 py-2.5 text-[13px] font-bold text-[#b32b43]">Currency conflicts: these rows are skipped (a source never changes the currency of a security that already exists)</div>
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr className="bg-[#fbfcfe]">
                      <th className={TH}>Ticker</th>
                      <th className={TH}>In the master</th>
                      <th className={TH}>Pasted</th>
                      <th className={cn(TH, 'text-right')}>Pasted price</th>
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
              <div className="rounded-[12px] border border-[#f2b8c2]">
                <div className="border-b border-[#f2d3d9] bg-[#fff6f7] px-4 py-2.5 text-[13px] font-bold text-[#b32b43]">
                  {result.rejectedCount} row{result.rejectedCount === 1 ? '' : 's'} rejected: skipped, the rest can still be imported
                </div>
                <div className="nx-scroll max-h-[180px] overflow-auto">
                  <table className="w-full border-collapse text-[12.5px]">
                    <thead>
                      <tr className="bg-[#fbfcfe]">
                        <th className={cn(TH, 'w-16')}>Line</th>
                        <th className={TH}>Reason</th>
                        <th className={TH}>Row as pasted</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.rejected.map((x) => (
                        <tr key={`${x.line}-${x.reason}`} className="border-t border-[#eceff2] align-top">
                          <td className="num px-3 py-2 font-bold">{x.line}</td>
                          <td className="px-3 py-2">{x.reason}</td>
                          <td className="num max-w-[260px] truncate px-3 py-2 text-[#6d7a8f]" title={x.raw}>
                            {x.raw}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {result.rows.length > 0 && (
              <div className="rounded-[12px] border border-[#e1e7f0]">
                <div className="nx-scroll max-h-[240px] overflow-auto">
                  <table className="w-full min-w-[640px] border-collapse text-[12.5px]">
                    <thead>
                      <tr className="bg-[#fbfcfe]">
                        <th className={cn(TH, 'w-14')}>Line</th>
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
                            <td className="num px-3 py-2">{r.line ?? ''}</td>
                            <td className="px-3 py-2">
                              <div className="font-bold">{r.ticker}</div>
                              <div className="max-w-[240px] truncate text-[11.5px] text-[#6d7a8f]">{r.name}</div>
                            </td>
                            <td className="num px-3 py-2">{formatDate(r.quoteDate)}</td>
                            <td className="num px-3 py-2 text-right font-semibold">
                              {r.price} <span className="text-[11px] font-normal text-[#8b97a9]">{r.currency}</span>
                            </td>
                            <td className="num px-3 py-2 text-right text-[#6d7a8f]">{r.status === 'NEW' && !r.existingPrice ? '-' : (r.existingPrice ?? '-')}</td>
                            <td className="px-3 py-2">
                              <StatusChip tone={ROW_TONE[r.status].tone} className="h-[22px] px-2 text-[11.5px]">
                                {ROW_TONE[r.status].label}
                              </StatusChip>
                              {far && <span className="ml-2 text-[11.5px] font-semibold text-[#8c5a0b]">far from stored price: check the unit</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {!committed && validated && !fresh && <p className="text-[12.5px] text-[#8c5a0b]">The text or options changed since the preview. Preview again before importing.</p>}
            {!committed && fresh && result.recognised > 0 && writable === 0 && <p className="text-[12.5px] text-[#6d7a8f]">Nothing to import: every recognised row already matches the stored price.</p>}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {committed ? 'Close' : 'Cancel'}
          </Button>
          {!committed && (
            <>
              <Button type="button" variant="secondary" onClick={() => check(true)} loading={run.isPending && run.variables === true} disabled={run.isPending}>
                Preview
              </Button>
              <Button type="button" variant="primary" onClick={() => check(false)} loading={run.isPending && run.variables === false} disabled={!canImport || run.isPending}>
                {canImport ? `Import ${writable} price${writable === 1 ? '' : 's'}` : 'Import'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
