import { MARKET_SOURCE_KEYS, type MarketSourceKey } from '@nexus/shared';
import { AfricanFinancialsSource } from './african-financials.source';
import { AfricanMarketsSource } from './african-markets.source';
import { AfxKwayisiSource } from './afx-kwayisi.source';
import { MansaApiSource } from './mansa.source';
import type { MarketSource } from './types';
import { ZsePublicSource } from './zse-public.source';

/**
 * The adapters, in precedence order (the first listed wins when two sources quote the same ticker and date):
 * ZSE website, African Markets, African Financials, Mansa API (3.5), afx.kwayisi.org.
 *
 * Adding a source (for example the credentialed ZSE Data Direct feed, `ZSE_DATADIRECT` / `VFEX_DATADIRECT`, which is deliberately NOT
 * built): implement `MarketSource`, add its key to `MARKET_SOURCE_KEYS` (`packages/shared/src/schemas/settings.ts`), list it here, and
 * keep its credentials in server-side configuration, never in code, logs or run details. The merge policy, schedule, status card and run
 * history then pick it up with no other change.
 */
export const MARKET_SOURCES: MarketSource[] = [new ZsePublicSource(), new AfricanMarketsSource(), new AfricanFinancialsSource(), new MansaApiSource(), new AfxKwayisiSource()].sort((a, b) => a.precedence - b.precedence);

const byKey = new Map<string, MarketSource>(MARKET_SOURCES.map((s) => [s.key, s]));
for (const k of MARKET_SOURCE_KEYS) if (!byKey.has(k)) throw new Error(`Market source "${k}" is listed in @nexus/shared but has no adapter`);

export const isSourceKey = (k: string): k is MarketSourceKey => byKey.has(k);
export const getSource = (k: string): MarketSource | undefined => byKey.get(k);
