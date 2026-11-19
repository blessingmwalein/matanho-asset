'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SavedItemKind } from '@nexus/shared';
import { api } from './api';

/** One personal saved view / scenario as returned by GET /saved-items (own items only). */
export interface SavedItem<P = Record<string, unknown>> {
  id: string;
  kind: SavedItemKind;
  scope: string;
  name: string;
  payload: P;
  updatedAt: string;
}

const key = (kind: SavedItemKind, scope: string) => ['saved-items', kind, scope] as const;

/**
 * Per-user saved views and scenarios, stored on the server (no browser storage).
 * `save` upserts by (kind, scope, name): saving twice under the same name updates the item.
 */
export function useSavedItems<P extends Record<string, unknown> = Record<string, unknown>>(kind: SavedItemKind, scope: string) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: key(kind, scope),
    queryFn: async () => (await api<{ data: Array<SavedItem<P>> }>('/saved-items', { query: { kind, scope } })).data,
    staleTime: 60_000,
    retry: 1,
  });

  const save = useMutation({
    mutationFn: (v: { name: string; payload: P }) => api<SavedItem<P>>('/saved-items', { method: 'POST', body: { kind, scope, name: v.name, payload: v.payload } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(kind, scope) }),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api<{ ok: true }>(`/saved-items/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(kind, scope) }),
  });

  return { items: q.data ?? [], isLoading: q.isLoading, isError: q.isError, error: q.error as Error | null, save, remove };
}
