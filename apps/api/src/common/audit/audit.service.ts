import { Global, Injectable, InternalServerErrorException, Logger, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestContext } from '../auth/request-context';

export interface AuditInput {
  /** Acting user context. Omit for system / anonymous (public onboarding) actions. */
  ctx?: Pick<RequestContext, 'userId' | 'email' | 'roleKey' | 'orgId' | 'ip'> | null;
  entityType: string;
  entityId?: string | null;
  action: string;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
  ip?: string;
}

const toJson = (v: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined => {
  if (v === undefined) return undefined;
  if (v === null) return Prisma.JsonNull;
  // round-trip so Decimal/Date become plain JSON
  return JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
};

/**
 * Append-only audit trail (UAT AUD-001..003). Rows are protected by a DB trigger that
 * rejects UPDATE/DELETE/TRUNCATE. Pass `tx` to write inside the caller's transaction.
 *
 * Two write modes (audit defect D10, an action must never succeed unaudited):
 *  - `record()`: STRICT. Used for every business mutation and for reads that serve controlled data (exports, document downloads).
 *    A failure is logged loudly and rethrown. Inside a transaction (pass `tx`) the whole business change rolls back with it, which is
 *    what every service that has a transaction open must do. Outside a transaction the caller still gets the error, so the request
 *    fails visibly instead of leaving an unaudited success behind.
 *  - `recordBestEffort()`: logs the failure and swallows it. ONLY for rows that record a refusal or a session event and sit on the path
 *    of a request that is being refused or ended anyway: access denied (403), login, failed login, logout, and a custodian's
 *    cross-account attempt. Failing such a request with a 500 would only hide the real answer, and there is no business change to protect.
 */
@Injectable()
export class AuditService {
  private readonly log = new Logger('Audit');
  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditInput, tx?: Prisma.TransactionClient): Promise<void> {
    const db = tx ?? this.prisma;
    try {
      const data: Prisma.AuditEventUncheckedCreateInput = {
        actorId: input.ctx?.userId ?? null,
        actorEmail: input.ctx?.email ?? null,
        actorRole: input.ctx?.roleKey ?? null,
        orgId: input.ctx?.orgId ?? null,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        action: input.action,
        before: toJson(input.before),
        after: toJson(input.after),
        metadata: toJson(input.metadata),
        ip: input.ip ?? input.ctx?.ip ?? null,
      };
      await db.auditEvent.create({ data });
    } catch (e) {
      // never log the payload (it can hold personal data): the action, the entity and the actor are enough to find the request
      this.log.error(
        `AUDIT WRITE FAILED (${tx ? 'inside a transaction, the change is rolled back' : 'outside a transaction, the request fails'}): ` +
          `action=${input.action} entity=${input.entityType}:${input.entityId ?? '-'} actor=${input.ctx?.userId ?? 'anonymous'} cause=${(e as Error).message}`,
      );
      throw new InternalServerErrorException('The audit trail could not be written, so this request was not confirmed. Try again; contact support if it persists.');
    }
  }

  /** Never throws. See the class comment for the only rows that may use it. */
  async recordBestEffort(input: AuditInput): Promise<void> {
    try {
      await this.record(input);
    } catch {
      // already logged loudly by record()
    }
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
