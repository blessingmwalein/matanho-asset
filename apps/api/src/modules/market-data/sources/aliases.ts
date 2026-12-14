import type { Exchange } from './types';

/**
 * Different sites use different codes for the same company. One canonical stem per company, so two feeds never create the same security
 * twice. Keys are the other site's stem; values are the stem the app keeps, which is whatever the app already holds: FMHL.ZW (afx.kwayisi.org
 * and the Mansa API say FML) and, on VFEX, the African Financials codes already imported (the Mansa API says CMCL, INV, KAV, WPHL, which are
 * the exchange's own codes). Renaming the four VFEX securities to the exchange's codes would be a data change for a person to approve.
 */
const ALIASES: Record<Exchange, Record<string, string>> = {
  ZSE: { FML: 'FMHL' },
  VFEX: { CMCL: 'CMC', INV: 'INVICTUS', KAV: 'KAVANGO', WPHL: 'WESTP' },
};

/** The app's stem for a code from any source: upper-cased, `.ZW` / `.VX` removed, aliases applied. */
export function canonicalStem(exchange: Exchange, code: string): string {
  const stem = code.trim().toUpperCase().replace(/\.(ZW|VX)$/i, '');
  return ALIASES[exchange][stem] ?? stem;
}
