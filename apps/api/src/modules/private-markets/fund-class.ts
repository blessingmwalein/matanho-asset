import type { AssetClass, FundType } from '@nexus/shared';

/** The asset class a fund's NAV is reported under in allocation views (every private vehicle is illiquid). */
export const FUND_ASSET_CLASS: Record<FundType, AssetClass> = {
  PRIVATE_EQUITY: 'PRIVATE_EQUITY',
  PRIVATE_CREDIT: 'PRIVATE_CREDIT',
  DIRECT_CREDIT: 'PRIVATE_CREDIT',
  REAL_ESTATE: 'REAL_ESTATE',
  INFRASTRUCTURE: 'PRIVATE_EQUITY',
  VENTURE: 'PRIVATE_EQUITY',
  CO_INVESTMENT: 'PRIVATE_EQUITY',
};
