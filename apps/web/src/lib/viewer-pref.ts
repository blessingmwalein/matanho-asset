'use client';

import * as React from 'react';

/**
 * Tiny per-viewer preference store (sidebar open state, display currency).
 *
 * - Backed by `localStorage` for convenience only: every read and write is wrapped in try/catch and the page works
 *   (for the session) when storage is blocked, empty or throws (private window, cleared site data, previews).
 * - Never holds data or secrets (CONVENTIONS: localStorage is not a data store).
 * - Built on `useSyncExternalStore` with a server snapshot equal to the default, so the server HTML and the first
 *   client render always agree (no hydration mismatch); the stored value is applied right after hydration.
 * - Changes made in one tab reach the others through the `storage` event.
 */
export interface ViewerPref<T> {
  /** React hook: current value (the default during SSR and hydration) */
  use: () => T;
  /** persist + notify every subscriber */
  set: (next: T) => void;
}

export function createViewerPref<T>(key: string, fallback: T, parse: (raw: string | null) => T, serialize: (v: T) => string): ViewerPref<T> {
  const listeners = new Set<() => void>();
  // The raw string is the snapshot (strings compare by value, so getSnapshot is stable between changes).
  let raw: string | null | undefined; // undefined = not read yet; null = nothing stored

  const read = (): string | null => {
    if (raw !== undefined) return raw;
    try {
      raw = localStorage.getItem(key);
    } catch {
      raw = null;
    }
    return raw;
  };
  const notify = () => listeners.forEach((l) => l());

  let storageBound = false;
  const bindStorage = () => {
    if (storageBound || typeof window === 'undefined') return;
    storageBound = true;
    window.addEventListener('storage', (e) => {
      if (e.key !== key && e.key !== null) return;
      raw = e.key === null ? null : e.newValue;
      notify();
    });
  };

  const subscribe = (cb: () => void) => {
    bindStorage();
    listeners.add(cb);
    return () => void listeners.delete(cb);
  };

  // parsed value memoised per raw string, so the reference stays stable between changes (safe in effect deps)
  let parsedFor: string | null | undefined;
  let parsed: T = fallback;
  const valueFor = (r: string | null): T => {
    if (parsedFor !== r) {
      parsedFor = r;
      parsed = r === null ? fallback : parse(r);
    }
    return parsed;
  };
  const serverSnapshot = () => null;

  return {
    use: () => valueFor(React.useSyncExternalStore(subscribe, read, serverSnapshot)),
    set: (next: T) => {
      raw = serialize(next);
      try {
        localStorage.setItem(key, raw);
      } catch {
        /* per-viewer convenience only: keep the value in memory for this session */
      }
      notify();
    },
  };
}
