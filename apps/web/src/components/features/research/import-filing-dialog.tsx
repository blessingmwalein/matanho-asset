'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus, Trash2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';

interface Fact {
  label: string;
  value: string;
}

export function ImportFilingDialog({ securityId, open, onOpenChange }: { securityId: string | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  const qc = useQueryClient();
  const [title, setTitle] = React.useState('');
  const [source, setSource] = React.useState('');
  const [period, setPeriod] = React.useState('');
  const [filedAt, setFiledAt] = React.useState('');
  const [facts, setFacts] = React.useState<Fact[]>([{ label: '', value: '' }]);
  const [readThrough, setReadThrough] = React.useState('');

  const reset = () => {
    setTitle('');
    setSource('');
    setPeriod('');
    setFiledAt('');
    setFacts([{ label: '', value: '' }]);
    setReadThrough('');
  };

  const importFiling = useMutation({
    mutationFn: () => {
      if (!securityId) throw new ApiError('Select an issuer first.', 0);
      return api(`/research/issuers/${securityId}/filings`, {
        method: 'POST',
        body: {
          title: title.trim(),
          source: source.trim(),
          period: period.trim() || undefined,
          filedAt: filedAt || undefined,
          facts: Object.fromEntries(facts.filter((f) => f.label.trim() && f.value.trim()).map((f) => [f.label.trim(), f.value.trim()])),
          readThrough: readThrough
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(0, 10),
        },
      });
    },
    onSuccess: () => {
      toast.success('Filing imported');
      void qc.invalidateQueries({ queryKey: ['research'] });
      reset();
      onOpenChange(false);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not import the filing'),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) reset();
        onOpenChange(v);
      }}
    >
      <DialogContent title="Import filing" description="Record an issuer announcement or report as research evidence. There is no external filing connector yet, so facts are entered manually." size="lg">
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block text-[12.5px] font-bold text-[#4a5568]">Title</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Q3 trading update" className="h-[42px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12.5px] font-bold text-[#4a5568]">Source</span>
              <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="ZSE SENS / company website" className="h-[42px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12.5px] font-bold text-[#4a5568]">Period</span>
              <input value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="Q3 2025" className="h-[42px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12.5px] font-bold text-[#4a5568]">Filed on</span>
              <input type="date" value={filedAt} onChange={(e) => setFiledAt(e.target.value)} className="h-[42px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
            </label>
          </div>

          <div>
            <span className="mb-1.5 block text-[12.5px] font-bold text-[#4a5568]">Key reported numbers</span>
            <div className="space-y-2">
              {facts.map((f, i) => (
                <div key={i} className="flex gap-2">
                  <input value={f.label} onChange={(e) => setFacts((fs) => fs.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} placeholder="Revenue" className="h-[40px] flex-1 rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[13.5px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
                  <input value={f.value} onChange={(e) => setFacts((fs) => fs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} placeholder="US$ 42.1M" className="h-[40px] flex-1 rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[13.5px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
                  <Button variant="tertiary" size="icon" aria-label="Remove row" onClick={() => setFacts((fs) => fs.filter((_, j) => j !== i))} disabled={facts.length === 1}>
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
            <Button variant="secondary" size="sm" className="mt-2" onClick={() => setFacts((fs) => [...fs, { label: '', value: '' }])}>
              <Plus /> Add number
            </Button>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-[12.5px] font-bold text-[#4a5568]">Analyst read-through (one point per line)</span>
            <textarea value={readThrough} onChange={(e) => setReadThrough(e.target.value)} rows={3} placeholder={'Volumes beat guidance on export growth\nMargin held despite input cost inflation'} className="w-full resize-none rounded-[10px] border border-[#dde4ed] bg-white p-3 text-[13.5px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
          </label>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!securityId || !title.trim() || !source.trim()} loading={importFiling.isPending} onClick={() => importFiling.mutate()}>
            Import filing
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
