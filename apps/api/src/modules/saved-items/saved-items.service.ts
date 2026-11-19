import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CreatePriceAlertInput, SaveItemInput } from '@nexus/shared';
import type { RequestContext } from '../../common/auth/request-context';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

const hit = (direction: 'ABOVE' | 'BELOW', target: number, last: number) => (direction === 'ABOVE' ? last >= target : last <= target);

/**
 * Per-user saved work that used to live in the browser: saved views / stress scenarios (SavedItem)
 * and price alerts (PriceAlert). Everything is scoped to the signed-in user.
 */
@Injectable()
export class SavedItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── saved views / scenarios ──────────────────────────────────────────────

  async listItems(ctx: RequestContext, q: { kind?: string; scope?: string }) {
    const rows = await this.prisma.savedItem.findMany({
      where: { userId: ctx.userId, ...(q.kind ? { kind: q.kind as never } : {}), ...(q.scope ? { scope: q.scope } : {}) },
      orderBy: { updatedAt: 'desc' },
    });
    return { data: rows.map((r) => ({ id: r.id, kind: r.kind, scope: r.scope, name: r.name, payload: r.payload, updatedAt: r.updatedAt })) };
  }

  /** Create or overwrite by (kind, scope, name) so "Save" twice with the same name updates it. */
  async saveItem(ctx: RequestContext, input: SaveItemInput) {
    const row = await this.prisma.savedItem.upsert({
      where: { userId_kind_scope_name: { userId: ctx.userId, kind: input.kind, scope: input.scope, name: input.name } },
      create: { userId: ctx.userId, kind: input.kind, scope: input.scope, name: input.name, payload: input.payload as Prisma.InputJsonValue },
      update: { payload: input.payload as Prisma.InputJsonValue },
    });
    return { id: row.id, kind: row.kind, scope: row.scope, name: row.name, payload: row.payload, updatedAt: row.updatedAt };
  }

  async deleteItem(ctx: RequestContext, id: string) {
    const r = await this.prisma.savedItem.deleteMany({ where: { id, userId: ctx.userId } });
    if (!r.count) throw new NotFoundException('Saved item not found');
    return { ok: true };
  }

  // ── price alerts ─────────────────────────────────────────────────────────

  private static readonly alertInclude = { security: { select: { id: true, ticker: true, name: true, lastPrice: true, currency: true } } } satisfies Prisma.PriceAlertInclude;

  private alertView(a: Prisma.PriceAlertGetPayload<{ include: typeof SavedItemsService.alertInclude }>) {
    return {
      id: a.id,
      securityId: a.securityId,
      ticker: a.security.ticker,
      securityName: a.security.name,
      currency: a.security.currency,
      lastPrice: a.security.lastPrice.toNumber(),
      direction: a.direction,
      price: a.price.toNumber(),
      status: a.status,
      note: a.note,
      triggeredAt: a.triggeredAt,
      triggeredPrice: a.triggeredPrice?.toNumber() ?? null,
      createdAt: a.createdAt,
    };
  }

  /** Lists the user's alerts; ACTIVE alerts whose condition is already met are fired first so none are missed. */
  async listAlerts(ctx: RequestContext) {
    await this.evaluate({ userId: ctx.userId });
    const rows = await this.prisma.priceAlert.findMany({
      where: { userId: ctx.userId, status: { not: 'CANCELLED' } },
      include: SavedItemsService.alertInclude,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
    return { data: rows.map((r) => this.alertView(r)) };
  }

  async createAlert(ctx: RequestContext, input: CreatePriceAlertInput) {
    const sec = await this.prisma.security.findUnique({ where: { id: input.securityId }, select: { id: true } });
    if (!sec) throw new NotFoundException('Security not found');
    const dup = await this.prisma.priceAlert.findFirst({ where: { userId: ctx.userId, securityId: input.securityId, direction: input.direction, price: input.price, status: 'ACTIVE' } });
    if (dup) throw new ConflictException('You already have an identical active alert');
    const row = await this.prisma.priceAlert.create({
      data: { userId: ctx.userId, securityId: input.securityId, direction: input.direction, price: input.price, note: input.note ?? null },
      include: SavedItemsService.alertInclude,
    });
    return this.alertView(row);
  }

  async cancelAlert(ctx: RequestContext, id: string) {
    const r = await this.prisma.priceAlert.updateMany({ where: { id, userId: ctx.userId, status: { not: 'CANCELLED' } }, data: { status: 'CANCELLED' } });
    if (!r.count) throw new NotFoundException('Alert not found');
    return { ok: true };
  }

  /**
   * Fire every ACTIVE alert whose condition is met against the security's latest price and raise a notification
   * for its owner. Called when the alerts are listed and (Wave B) after each price import / revaluation.
   * Returns how many fired. Idempotent: only ACTIVE → TRIGGERED, guarded by the status in the update filter.
   */
  async evaluate(scope: { securityId?: string; userId?: string } = {}) {
    const alerts = await this.prisma.priceAlert.findMany({
      where: { status: 'ACTIVE', ...(scope.securityId ? { securityId: scope.securityId } : {}), ...(scope.userId ? { userId: scope.userId } : {}) },
      include: { security: { select: { ticker: true, lastPrice: true, currency: true } } },
    });
    let fired = 0;
    for (const a of alerts) {
      const last = a.security.lastPrice.toNumber();
      if (last <= 0 || !hit(a.direction, a.price.toNumber(), last)) continue;
      const claimed = await this.prisma.priceAlert.updateMany({ where: { id: a.id, status: 'ACTIVE' }, data: { status: 'TRIGGERED', triggeredAt: new Date(), triggeredPrice: last } });
      if (!claimed.count) continue;
      fired += 1;
      await this.notifications.notify({
        userId: a.userId,
        type: 'PRICE_ALERT',
        title: `${a.security.ticker} ${a.direction === 'ABOVE' ? 'rose to or above' : 'fell to or below'} ${a.price.toNumber().toLocaleString('en-US', { maximumFractionDigits: 4 })}`,
        body: `Last price ${last.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${a.security.currency}.${a.note ? ` ${a.note}` : ''}`,
        link: '/internal/orders',
        entityType: 'PriceAlert',
        entityId: a.id,
      });
    }
    return { fired };
  }
}
