import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  TICKET_CHECK_LABELS,
  formatMoney,
  formatQuantity,
  type AdvStatus,
  type PreTradeAssessment,
  type PreTradeCheck,
  type TicketCheck,
  type TicketCheckKey,
  type TicketCheckOutcome,
  type TradeOutcome,
} from '@nexus/shared';
import { D, money, sum } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AvailableCashService } from '../cash/available-cash.service';
import { LimitEngine } from '../limits/limit-engine.service';
import { PriceService } from '../market-data/price.service';
import { SettingsService } from '../settings/settings.service';
import { assertTradable, orderFail } from './order-rules';

export interface AssessInput {
  portfolioId: string;
  securityId: string;
  side: 'BUY' | 'SELL';
  quantity: Prisma.Decimal.Value;
  /** reference price; defaults to the security's latest price */
  price?: Prisma.Decimal.Value | null;
  /** The order being checked again (approval, fill): its own cash reservation is left out of available cash so it never blocks itself. */
  excludeOrderId?: string;
}

/** Days of daily bars that make the average daily volume (ADV). */
const ADV_BARS = 20;
/** Fewest daily bars an ADV is measured from. */
const ADV_MIN_BARS = 5;

/** Mandate classes (the keys of PERMITTED_ASSET_CLASSES in the portfolio setup) with their labels. */
const MANDATE_LABELS: Record<string, string> = {
  ZSE_EQUITY: 'ZSE listed equity',
  VFEX_EQUITY: 'VFEX listed equity',
  GOVERNMENT_BONDS: 'Government bonds',
  MONEY_MARKET: 'Money market',
  CORPORATE_DEBT: 'Corporate debt',
  PRIVATE_EQUITY: 'Private equity',
  PROPERTY_REIT: 'Property / REIT',
  OFFSHORE: 'Offshore securities',
  DERIVATIVES_HEDGING: 'Derivatives for hedging',
};

type SecurityLite = { ticker: string; name: string; assetClass: string; exchange: string | null };

/**
 * Which mandate classes a security can count as. A security is eligible when ANY of them is permitted, so an instrument that
 * fits two classes (a US Treasury is a government bond and an offshore security) is never refused on a technicality.
 * An empty list means the security cannot be mapped to a mandate class and eligibility has to be confirmed by a person.
 */
export function mandateClassesOf(s: SecurityLite): string[] {
  const exchange = s.exchange ?? '';
  const domestic = exchange === 'ZSE' || exchange === 'VFEX' || (!exchange && /\.ZW$/i.test(s.ticker));
  const listedAbroad = !!exchange && !['ZSE', 'VFEX', 'OTC', 'n/a'].includes(exchange);
  const text = `${s.name} ${s.ticker}`;
  switch (s.assetClass) {
    case 'EQUITY':
      if (exchange === 'VFEX') return ['VFEX_EQUITY'];
      if (domestic) return ['ZSE_EQUITY'];
      return ['OFFSHORE'];
    case 'FIXED_INCOME': {
      const abroad = listedAbroad || /\b(US Treasury|United States|Republic of South Africa)\b/i.test(text);
      const out: string[] = [];
      if (/money market|\bmmf\b|deposit|commercial paper|\bncd\b/i.test(text)) out.push('MONEY_MARKET');
      else if (/treasury|t-?bill|\bgov(ernment)?\b|republic of|\bust\b|\brsa\b|\bR\d{3}\b|gilt|-TB-/i.test(text)) {
        out.push('GOVERNMENT_BONDS');
        if (/\bbill\b|t-?bill|-TB-/i.test(text)) out.push('MONEY_MARKET');
      } else out.push('GOVERNMENT_BONDS', 'MONEY_MARKET', 'CORPORATE_DEBT');
      if (abroad) out.push('OFFSHORE');
      return out;
    }
    case 'PRIVATE_EQUITY':
      return ['PRIVATE_EQUITY'];
    case 'PRIVATE_CREDIT':
      return ['CORPORATE_DEBT', 'PRIVATE_EQUITY'];
    case 'REAL_ESTATE':
      return ['PROPERTY_REIT'];
    default:
      return /option|future|swap|forward|derivative/i.test(text) ? ['DERIVATIVES_HEDGING'] : [];
  }
}

/** Funds, ETFs and indices diversify issuer risk, so only single-name equities count towards the single-issuer limit (same rule as the limit engine). */
const isSingleName = (assetClass: string, name: string) => assetClass === 'EQUITY' && !/\b(etf|fund|index|trust)\b/i.test(name);

const last4 = (account: string) => {
  const digits = account.match(/(\d{1,4})$/);
  return digits ? digits[1]! : account.replace(/[^A-Za-z0-9]/g, '').slice(-4);
};
const pct1 = (n: number) => `${n.toFixed(1)}%`;
const pct2 = (n: number) => `${n.toFixed(2)}%`;

/**
 * The order ticket's pre-trade assessment: dealing account (cash now / required / after), dealing fee, consideration,
 * ADV participation, post-trade issuer weight, and the four named checks (mandate eligibility, cash / position availability,
 * liquidity & market impact, issuer concentration) on top of the limit book (LimitEngine.preTrade).
 *
 * Used by POST /orders/pre-trade (live, as the ticket changes) and re-run by OrdersService at submit, at approval and at every
 * fill, so a BLOCK can never slip through a later step. All amounts are Decimal arithmetic in the portfolio base currency.
 * Cash is the available trading cash of the portfolio's cash account in the cash ledger (rule AVAIL-v1: posted settled cash less committed
 * outflows, active reservations, holds, pending withdrawals and the minimum buffer, never below zero). A portfolio that has no cash account
 * yet falls back to its cash holding.
 */
@Injectable()
export class PreTradeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly engine: LimitEngine,
    private readonly prices: PriceService,
    private readonly cash: AvailableCashService,
  ) {}

  async assess(input: AssessInput): Promise<PreTradeAssessment> {
    // The limit book is the slow part (it reads the whole book). When the caller gives the price, start it alongside the other reads;
    // a validation error thrown before it is awaited must not leave an unhandled rejection behind.
    const early = input.price !== undefined && input.price !== null && D(input.price).gt(0) ? D(input.price) : null;
    const enginePromise = early ? this.engine.preTrade({ portfolioId: input.portfolioId, securityId: input.securityId, side: input.side, quantity: D(input.quantity).toNumber(), price: early.toNumber() }) : null;
    enginePromise?.catch(() => undefined);

    const [portfolio, security, holdings, fees, defaults, bars, ledgerCash] = await Promise.all([
      this.prisma.portfolio.findUnique({
        where: { id: input.portfolioId },
        select: {
          id: true,
          ref: true,
          name: true,
          status: true,
          baseCurrency: true,
          setup: { select: { mandate: true, operations: true } },
          custodianAccount: { select: { name: true, accountNumber: true } },
        },
      }),
      this.prisma.security.findUnique({ where: { id: input.securityId } }),
      this.prisma.holding.findMany({
        where: { portfolioId: input.portfolioId },
        select: { quantity: true, marketValue: true, currency: true, security: { select: { id: true, ticker: true, name: true, assetClass: true } } },
      }),
      this.settings.get('trading.fees'),
      this.settings.get('trading.defaults'),
      this.prices.bars(input.securityId, ADV_BARS),
      this.cash.forPortfolioBase(input.portfolioId, { excludeOrderId: input.excludeOrderId }),
    ]);
    if (!portfolio) throw new NotFoundException('Portfolio not found');
    if (!security) throw new NotFoundException('Security not found');
    assertTradable(portfolio, security);

    const price = D(input.price ?? security.lastPrice);
    if (!price.gt(0)) throw orderFail(`${security.ticker} has no reference price. Enter a limit price to run the check.`, { limitPrice: 'Enter a price' });
    const qty = D(input.quantity);
    const buy = input.side === 'BUY';
    const ccy = portfolio.baseCurrency;
    const fmt = (v: Prisma.Decimal.Value) => formatMoney(D(v).toFixed(2), ccy, { native: true });

    // ── consideration and dealing fee ──
    const consideration = money(qty.mul(price));
    const rawFee = consideration.mul(fees.dealerFeePct).div(100);
    const minimumFee = D(fees.minimumFee);
    const minimumApplied = rawFee.lt(minimumFee);
    const fee = money(minimumApplied ? minimumFee : rawFee);

    // ── cash (the ledger's available trading cash; the cash holding only when the portfolio has no cash account yet) and position ──
    const holdingCash = sum(holdings.filter((h) => h.security.assetClass === 'CASH' && h.currency === ccy).map((h) => h.quantity));
    const cashNow = ledgerCash ? D(ledgerCash.availableTrading) : holdingCash;
    const position = sum(holdings.filter((h) => h.security.id === security.id).map((h) => h.quantity));
    const cashEffect = buy ? consideration.add(fee).neg() : consideration.sub(fee);
    const cashAfter = cashNow.add(cashEffect);

    // ── ADV participation ──
    const withVolume = bars.filter((b) => b.volume > 0);
    let adv: number | null = null;
    let advReason: string | null = null;
    if (bars.length < ADV_MIN_BARS || withVolume.length === 0) {
      advReason = bars.length === 0 ? `No price history is stored for ${security.ticker}, so its average daily volume cannot be measured.` : `${security.ticker} has no traded volume in its stored price history (${bars.length} daily bar${bars.length === 1 ? '' : 's'}).`;
    } else {
      adv = bars.reduce((a, b) => a + b.volume, 0) / bars.length;
    }
    const participation = adv !== null && adv > 0 ? qty.div(adv).mul(100).toNumber() : null;
    const advStatus: AdvStatus | null = participation === null ? null : participation > defaults.advApprovalPct ? 'NEEDS_APPROVAL' : participation > defaults.advGuidePct ? 'ABOVE_GUIDE' : 'WITHIN_GUIDE';

    // ── limit book (the engine measures every active limit after the trade) ──
    const limits = enginePromise ? await enginePromise : await this.engine.preTrade({ portfolioId: portfolio.id, securityId: security.id, side: input.side, quantity: qty.toNumber(), price: price.toNumber() });
    const issuerCheck: PreTradeCheck | undefined = limits.checks.find((c) => c.metric === 'SINGLE_ISSUER');

    // ── issuer weight of the traded security after the trade ──
    const totalValue = sum(holdings.map((h) => h.marketValue));
    const secValue = sum(holdings.filter((h) => h.security.id === security.id).map((h) => h.marketValue));
    const secAfter = buy ? secValue.add(consideration) : Prisma.Decimal.max(D(0), secValue.sub(consideration));
    const weightBefore = totalValue.gt(0) ? secValue.div(totalValue).mul(100).toNumber() : null;
    const weightAfter = totalValue.gt(0) ? secAfter.div(totalValue).mul(100).toNumber() : null;
    const applies = isSingleName(security.assetClass, security.name);

    // ── the four named checks ──
    const checks: TicketCheck[] = [];
    const add = (key: TicketCheckKey, outcome: TicketCheckOutcome, message: string, needsApproval?: boolean) => checks.push({ key, label: TICKET_CHECK_LABELS[key], outcome, message, ...(needsApproval ? { needsApproval: true } : {}) });

    // 1. mandate eligibility
    const mandate = (portfolio.setup?.mandate ?? null) as { permittedAssetClasses?: unknown } | null;
    const permitted = Array.isArray(mandate?.permittedAssetClasses) ? (mandate!.permittedAssetClasses as unknown[]).filter((x): x is string => typeof x === 'string') : [];
    if (!permitted.length) {
      add('MANDATE', 'PASS', 'No mandate restrictions recorded.');
    } else {
      const classes = mandateClassesOf(security);
      const labels = classes.map((k) => MANDATE_LABELS[k] ?? k);
      if (!classes.length) {
        add('MANDATE', 'WARN', `${security.ticker} does not map to a mandate asset class. Confirm its eligibility before submitting.`);
      } else if (classes.some((k) => permitted.includes(k))) {
        const hit = classes.find((k) => permitted.includes(k))!;
        add('MANDATE', 'PASS', `${security.ticker} counts as ${MANDATE_LABELS[hit] ?? hit}, which the mandate permits.`);
      } else if (buy) {
        add('MANDATE', 'BLOCK', `The mandate does not permit ${labels.join(' / ')}. ${security.ticker} cannot be bought in ${portfolio.ref}.`);
      } else {
        add('MANDATE', 'WARN', `${labels.join(' / ')} is outside the mandate. Selling reduces that exposure.`);
      }
    }

    // 2. cash / position availability
    if (buy) {
      const need = consideration.add(fee);
      if (ledgerCash && ledgerCash.accountStatus && ledgerCash.accountStatus !== 'ACTIVE') add('CASH_POSITION', 'BLOCK', `Cash account ${ledgerCash.accountRef} is ${ledgerCash.accountStatus.toLowerCase()}: a buy order cannot be placed on it.`);
      else if (cashNow.lt(need)) add('CASH_POSITION', 'BLOCK', `Available cash ${fmt(cashNow)} is below the ${fmt(need)} needed (${fmt(consideration)} consideration plus ${fmt(fee)} estimated costs).`);
      else add('CASH_POSITION', 'PASS', `Available cash ${fmt(cashNow)} covers the ${fmt(need)} needed. ${fmt(cashAfter)} would remain.`);
    } else if (position.lt(qty)) {
      add('CASH_POSITION', 'BLOCK', `The holding of ${formatQuantity(position.toString())} ${security.ticker} is below the ${formatQuantity(qty.toString())} to sell.`);
    } else {
      add('CASH_POSITION', 'PASS', `Holding of ${formatQuantity(position.toString())} ${security.ticker} covers the ${formatQuantity(qty.toString())} to sell.`);
    }

    // 3. liquidity & market impact
    if (participation === null) {
      add('LIQUIDITY', 'WARN', advReason ?? 'Average daily volume is not available.');
    } else if (advStatus === 'NEEDS_APPROVAL') {
      add('LIQUIDITY', 'WARN', `The order is ${pct1(participation)} of the ${Math.round(adv!).toLocaleString('en-US')} average daily volume, above the ${defaults.advApprovalPct}% approval threshold. It needs an independent approver.`, true);
    } else if (advStatus === 'ABOVE_GUIDE') {
      add('LIQUIDITY', 'WARN', `The order is ${pct1(participation)} of the ${Math.round(adv!).toLocaleString('en-US')} average daily volume, above the ${defaults.advGuidePct}% guide.`);
    } else {
      add('LIQUIDITY', 'PASS', `The order is ${pct1(participation)} of the ${Math.round(adv!).toLocaleString('en-US')} average daily volume, within the ${defaults.advGuidePct}% guide.`);
    }

    // 4. issuer concentration (from the engine's single-issuer limit, so what the ticket shows is what the limit book enforces)
    if (!issuerCheck) {
      add('ISSUER', 'PASS', 'No single-issuer limit is active for this portfolio.');
    } else if (issuerCheck.triggered) {
      const where = `${issuerCheck.driver ?? security.ticker} would be ${pct2(issuerCheck.after)} of ${portfolio.ref} against a ${pct2(issuerCheck.threshold)} maximum (${issuerCheck.ref}, ${issuerCheck.action.toLowerCase()}).`;
      if (issuerCheck.action === 'BLOCK') add('ISSUER', 'BLOCK', where);
      else add('ISSUER', 'WARN', where, issuerCheck.action === 'APPROVAL');
    } else if (issuerCheck.state === 'breach') {
      // an existing breach is only this order's concern when it is the issuer being traded; otherwise it is noted, not flagged
      const own = applies && weightAfter !== null && weightAfter > issuerCheck.threshold;
      if (own) add('ISSUER', 'WARN', `${security.ticker} is already above the ${pct2(issuerCheck.threshold)} maximum (${pct2(weightAfter!)}). This order does not make it worse.`);
      else add('ISSUER', 'PASS', `${issuerCheck.driver ?? 'Another issuer'} is already above the ${pct2(issuerCheck.threshold)} maximum (${pct2(issuerCheck.after)}); this order does not affect it.`);
    } else if (applies && weightAfter !== null) {
      add('ISSUER', 'PASS', `${security.ticker} would be ${pct2(weightAfter)} of the portfolio against a ${pct2(issuerCheck.threshold)} maximum.`);
    } else {
      add('ISSUER', 'PASS', `${security.ticker} is not a single-name equity, so the ${pct2(issuerCheck.threshold)} single-issuer limit does not apply.`);
    }

    // other limits of the book that this order triggers (asset-class, FX, illiquid, liquidity cover, ...)
    const otherTriggered = limits.checks.filter((c) => c.triggered && c.metric !== 'SINGLE_ISSUER');
    if (otherTriggered.length) {
      const worst = otherTriggered.some((c) => c.action === 'BLOCK') ? 'BLOCK' : 'WARN';
      add('LIMIT_BOOK', worst, otherTriggered.map((c) => `${c.name}${c.portfolioName ? ` · ${c.portfolioName}` : ''}: ${c.after}${c.unit} against ${c.threshold}${c.unit} (${c.action.toLowerCase()})`).join('; ') + '.', worst === 'WARN' && otherTriggered.some((c) => c.action === 'APPROVAL'));
    }

    // ── overall outcome ──
    const blocked = checks.some((c) => c.outcome === 'BLOCK') || limits.blocked;
    const requiresApproval = !blocked && (limits.requiresApproval || checks.some((c) => c.needsApproval));
    const warned = checks.some((c) => c.outcome === 'WARN') || limits.outcome === 'WARN';
    const outcome: TradeOutcome = blocked ? 'BLOCK' : requiresApproval ? 'APPROVAL' : warned ? 'WARN' : 'OK';

    // ── dealing account label ──
    const ops = (portfolio.setup?.operations ?? null) as { primaryCashAccount?: unknown } | null;
    const setupAccount = typeof ops?.primaryCashAccount === 'string' && ops.primaryCashAccount.trim() ? ops.primaryCashAccount.trim() : null;
    const dealingAccount: Pick<PreTradeAssessment['dealingAccount'], 'label' | 'linked' | 'source'> = portfolio.custodianAccount
      ? { label: `${portfolio.custodianAccount.name} · •••• ${last4(portfolio.custodianAccount.accountNumber)}`, linked: true, source: 'CUSTODIAN_ACCOUNT' }
      : setupAccount
        ? { label: setupAccount, linked: false, source: 'PORTFOLIO_SETUP' }
        : { label: 'No custodian account linked', linked: false, source: 'NONE' };

    const messages = checks.filter((c) => c.outcome !== 'PASS').map((c) => `${c.label}: ${c.message}`);

    return {
      outcome,
      blocked,
      requiresApproval,
      currency: ccy,
      side: input.side,
      quantity: qty.toString(),
      price: price.toString(),
      dealingAccount: {
        ...dealingAccount,
        portfolioName: portfolio.name,
        ledger: 'IBOR cash ledger · live order estimate',
        note: ledgerCash
          ? `Available cash comes from the cash ledger (${ledgerCash.ruleVersion}): posted settled cash less committed outflows, active reservations, holds, pending withdrawals and the minimum buffer.`
          : 'This portfolio has no cash account in the ledger yet, so available cash is its cash holding in the base currency and open orders do not reserve it.',
      },
      cash: {
        available: cashNow.toFixed(2),
        required: cashEffect.toFixed(2),
        after: cashAfter.toFixed(2),
        note: ledgerCash
          ? `Cash is the available trading cash of ${ledgerCash.accountRef} (${ledgerCash.ruleVersion}); a submitted buy order reserves its consideration plus estimated costs. Estimated costs are shown but are not booked as a separate cash movement when a fill is recorded.`
          : 'Cash is the portfolio cash holding in its base currency (no cash account yet). Estimated costs are shown but are not booked as a separate cash movement when a fill is recorded.',
      },
      fee: { pct: fees.dealerFeePct, amount: fee.toFixed(2), minimumFee: minimumFee.toFixed(2), minimumApplied },
      consideration: { amount: consideration.toFixed(2), quantity: qty.toString(), price: price.toString() },
      adv: { avgDailyVolume: adv === null ? null : Math.round(adv), participationPct: participation === null ? null : Math.round(participation * 100) / 100, status: advStatus, guidePct: defaults.advGuidePct, approvalPct: defaults.advApprovalPct, barsUsed: bars.length, reason: advReason },
      issuer: {
        ticker: security.ticker,
        weightAfterPct: weightAfter === null ? null : Math.round(weightAfter * 100) / 100,
        weightBeforePct: weightBefore === null ? null : Math.round(weightBefore * 100) / 100,
        limitPct: issuerCheck && applies ? issuerCheck.threshold : null,
        limitAction: issuerCheck && applies ? issuerCheck.action : null,
        limitRef: issuerCheck && applies ? issuerCheck.ref : null,
        applies,
      },
      checks,
      limits,
      messages,
    };
  }
}
