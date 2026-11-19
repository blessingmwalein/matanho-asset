'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** A personal price alert. Stored on the server (/price-alerts) and evaluated there against the security's latest price. */
export interface PriceAlert {
  id: string;
  securityId: string;
  ticker: string;
  direction: 'above' | 'below';
  price: number;
  createdAt: string;
  /** set once the alert has fired */
  triggeredAt?: string;
  triggeredPrice?: number;
}

/** Row of GET /price-alerts. */
interface AlertRow {
  id: string;
  securityId: string;
  ticker: string;
  securityName: string;
  currency: string;
  lastPrice: number;
  direction: 'ABOVE' | 'BELOW';
  price: number;
  status: 'ACTIVE' | 'TRIGGERED';
  note: string | null;
  triggeredAt: string | null;
  triggeredPrice: number | null;
  createdAt: string;
}

export const ALERTS_KEY = ['price-alerts'] as const;

const toAlert = (r: AlertRow): PriceAlert => ({
  id: r.id,
  securityId: r.securityId,
  ticker: r.ticker,
  direction: r.direction === 'ABOVE' ? 'above' : 'below',
  price: r.price,
  createdAt: r.createdAt,
  triggeredAt: r.status === 'TRIGGERED' ? (r.triggeredAt ?? r.createdAt) : undefined,
  triggeredPrice: r.triggeredPrice ?? undefined,
});

export interface NewPriceAlert {
  securityId: string;
  direction: 'above' | 'below';
  price: number;
}

/**
 * Price alerts for the signed-in user. Listing asks the API to evaluate every active alert first, so an alert whose level
 * has been reached comes back as triggered (and raises a notification). The list refreshes every minute while the page is open.
 */
export function usePriceAlerts() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ALERTS_KEY,
    queryFn: async () => (await api<{ data: AlertRow[] }>('/price-alerts')).data,
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: 1,
  });
  const alerts = React.useMemo(() => (q.data ?? []).map(toAlert), [q.data]);
  const refresh = () => void qc.invalidateQueries({ queryKey: ALERTS_KEY });

  const addM = useMutation({
    mutationFn: (a: NewPriceAlert) => api<AlertRow>('/price-alerts', { method: 'POST', body: { securityId: a.securityId, direction: a.direction === 'above' ? 'ABOVE' : 'BELOW', price: a.price } }),
    onSuccess: refresh,
  });
  const removeM = useMutation({
    mutationFn: (id: string) => api<{ ok: true }>(`/price-alerts/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });

  return {
    alerts,
    loading: q.isLoading,
    /** create an alert; rejects with the API's message (for example a duplicate) */
    add: (a: NewPriceAlert) => addM.mutateAsync(a),
    adding: addM.isPending,
    /** cancel an alert */
    remove: (id: string) => removeM.mutateAsync(id),
    removing: removeM.isPending,
  };
}
