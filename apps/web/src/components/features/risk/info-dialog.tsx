'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';

/** Informational dialog for actions the MVP defers (imports, limit editing, case creation). No form, no fake save. */
export function InfoDialog({ open, onOpenChange, title, description, children, action }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description} size="md">
        <div className="space-y-3 text-[13.5px] leading-relaxed text-[#2e3a4d]">{children}</div>
        <DialogFooter>
          {action}
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            Got it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
