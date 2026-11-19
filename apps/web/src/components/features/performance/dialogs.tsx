'use client';

import * as React from 'react';
import { SIMPLIFIED_VALUATION_NOTICE } from '@nexus/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { StatusChip } from '@/components/os/os-ui';

export function MethodologyDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Methodology" description="How returns are calculated in the MVP" size="lg">
        <div className="space-y-4 text-[13px] leading-relaxed text-ink-2">
          <div className="rounded-md border border-[#e0c397] bg-[#fffaf0] px-3.5 py-3 text-[#6e4709]">
            <b>Simple valuation-based returns, not time-weighted official returns.</b> Figures on this page are provisional and must not be quoted as official performance.
          </div>
          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">Portfolio and benchmark return</h3>
            <p>
              Return is the change in portfolio value between the first and last <b>PortfolioValuation</b> points in the selected window: last NAV divided by first NAV, less one. The benchmark return uses the benchmark index stored on the same valuation points. Active return is portfolio return less benchmark return (a simple difference).
            </p>
          </section>
          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">Windows</h3>
            <p>1M, 3M and 1Y look back from the latest valuation point. YTD starts at the first valuation point in the calendar year. Valuation points are roughly monthly, so short windows contain few points.</p>
          </section>
          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">Tracking error and information ratio</h3>
            <p>Tracking error is the annualised standard deviation of monthly active returns over the trailing 12 valuation periods. The information ratio is the mean monthly active return divided by that standard deviation, annualised. Both are ex-post and need at least four periods.</p>
          </section>
          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">What is not calculated</h3>
            <p>
              The MVP has no time-weighted return engine: external cash flows are not neutralised, fees are not separated, and no performance book of record exists. The active-return bridge and the Brinson table are an <b>indicative</b> split that reconciles to the real active return; benchmark weights are sample values. Average weights are real but use current holdings, because the MVP keeps no historical position snapshots.
            </p>
          </section>
          <p className="text-[12px] text-muted-foreground">{SIMPLIFIED_VALUATION_NOTICE}</p>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LockReturnDialog({ open, onOpenChange, portfolioName }: { open: boolean; onOpenChange: (o: boolean) => void; portfolioName?: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Lock official return" description={portfolioName} size="md">
        <div className="space-y-3 text-[13px] leading-relaxed text-ink-2">
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground">Current state</span>
            <StatusChip tone="amber">Provisional</StatusChip>
          </div>
          <p>
            Official return locking is <b>deferred in the MVP</b>. Locking needs a time-weighted return engine, a performance book of record and an independent sign-off step, none of which exist yet.
          </p>
          <p className="text-muted-foreground">No state is changed by this dialog. The governance controls on this page show which checks would have to pass before a return could be locked.</p>
        </div>
        <DialogFooter>
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            Understood
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
