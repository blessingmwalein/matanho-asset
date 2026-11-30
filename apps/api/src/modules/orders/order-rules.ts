import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { PORTFOLIO_STATUS_LABELS, type PortfolioStatus } from '@nexus/shared';

/** 422 with an optional field-error map (`{ message, errors }`, the shape the web's ApiError understands). */
export const orderFail = (message: string, errors?: Record<string, string>) => new UnprocessableEntityException({ message, ...(errors ? { errors } : {}) });

/** 409: orders can only be created, submitted, approved and filled on an ACTIVE portfolio (SETUP, ON_HOLD and CLOSED are all refused). */
export function portfolioNotActive(p: { ref: string; status: string }) {
  const label = PORTFOLIO_STATUS_LABELS[p.status as PortfolioStatus] ?? p.status;
  return new ConflictException(`Portfolio is not active for trading: ${p.ref} is ${label.charAt(0).toLowerCase()}${label.slice(1)}. Orders can only be created, submitted, approved and filled on an active portfolio.`);
}

/**
 * Rules every order instruction must satisfy, whatever the step (create, edit, submit, approve, fill, pre-trade):
 * active portfolio, active non-cash security, security currency = portfolio base currency (same rule as TransactionsService.record).
 */
export function assertTradable(
  portfolio: { ref: string; status: string; baseCurrency: string },
  security: { ticker: string; isActive: boolean; assetClass: string; currency: string },
): void {
  if (portfolio.status !== 'ACTIVE') throw portfolioNotActive(portfolio);
  if (!security.isActive) throw orderFail(`${security.ticker} is inactive and cannot be traded.`, { securityId: 'This security is inactive' });
  if (security.assetClass === 'CASH') throw orderFail('Cash lines are not traded. Record a cash event instead.', { securityId: 'Select a non-cash security' });
  if (security.currency !== portfolio.baseCurrency) {
    throw orderFail(`${security.ticker} is priced in ${security.currency}; ${portfolio.ref} is in ${portfolio.baseCurrency}. FX translation is outside the MVP valuation model.`, {
      securityId: `Security currency (${security.currency}) differs from the portfolio`,
    });
  }
}
