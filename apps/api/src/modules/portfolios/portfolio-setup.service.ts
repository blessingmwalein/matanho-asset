import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type Portfolio, type PortfolioActivationGate, type PortfolioSetup } from '@prisma/client';
import {
  ACTIVATION_GATES,
  ACTIVATION_GATE_LABELS,
  LIMIT_METRIC_LABELS,
  P,
  RISK_CONTROL_ENFORCED,
  RISK_CONTROL_RECORDED_ONLY,
  computeSetupReadiness,
  createLimitSchema,
  type ActivationGate,
  type CreatePortfolioSetupInput,
  type PortfolioSetupSections,
} from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { dateOnly, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CashAccountsService } from '../cash/cash-accounts.service';
import { DocumentsService } from '../documents/documents.service';
import { LimitsService } from '../limits/limits.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PortfoliosService } from './portfolios.service';

type RiskControls = PortfolioSetupSections['riskControls'];
type Governance = PortfolioSetupSections['governance'];
type PortfolioWithSetup = Portfolio & { setup: PortfolioSetup | null; gates: PortfolioActivationGate[] };

/** A role key typed on the Governance step: '' / undefined means "any holder of portfolios.approve other than the creator". */
const roleKeyOrNull = (v: string | undefined | null): string | null => (v && v.trim() ? v.trim() : null);

/** What the web shows next to each risk control: is it a live limit, waiting for the RISK gate, or only recorded? */
export type RiskControlEnforcement = 'ENFORCED' | 'PENDING' | 'RECORDED';

/**
 * Controlled portfolio setup: a SETUP (non-tradable) portfolio master, four activation gates (mandate, risk, operations, accounting),
 * independent approval per gate (maker is not checker, optional designated role per gate) and a final activation.
 * Approving the RISK gate turns the risk controls that have a limit metric into ACTIVE portfolio limits through LimitsService.
 */
@Injectable()
export class PortfolioSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly portfolios: PortfoliosService,
    private readonly limits: LimitsService,
    private readonly docs: DocumentsService,
    private readonly notifications: NotificationsService,
    private readonly cashAccounts: CashAccountsService,
  ) {}

  // ── lookups ───────────────────────────────────────────────────────────────
  /** Active roles that can approve gates (hold portfolios.approve): the Governance dropdowns. */
  async approverRoles() {
    const roles = await this.prisma.role.findMany({
      where: { orgType: 'ASSET_MANAGER', permissions: { has: P.PORTFOLIOS_APPROVE } },
      select: { key: true, name: true },
      orderBy: { name: 'asc' },
    });
    return roles;
  }

  private async roleNames(keys: Array<string | null | undefined>): Promise<Map<string, string>> {
    const wanted = Array.from(new Set(keys.filter((k): k is string => !!k)));
    if (!wanted.length) return new Map();
    const rows = await this.prisma.role.findMany({ where: { key: { in: wanted } }, select: { key: true, name: true } });
    return new Map(rows.map((r) => [r.key, r.name]));
  }

  private async userNames(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
    const wanted = Array.from(new Set(ids.filter((k): k is string => !!k)));
    if (!wanted.length) return new Map();
    const rows = await this.prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  // ── create ────────────────────────────────────────────────────────────────
  private async assertManager(managerId: string) {
    const m = await this.prisma.user.findFirst({
      where: { id: managerId, status: 'ACTIVE', memberships: { some: { organisation: { type: 'ASSET_MANAGER' } } } },
      select: { id: true },
    });
    if (!m) throw new UnprocessableEntityException({ message: 'Portfolio manager must be an active internal user', errors: { 'identity.managerId': 'Select an active internal user' } });
  }

  /** Every designated role must exist and be able to approve (otherwise the gate could never be decided). */
  private async assertApproverRoles(g: Governance) {
    const fields = [
      ['riskApproverRoleKey', g.riskApproverRoleKey],
      ['operationsApproverRoleKey', g.operationsApproverRoleKey],
      ['accountingApproverRoleKey', g.accountingApproverRoleKey],
      ['activationAuthorityRoleKey', g.activationAuthorityRoleKey],
    ] as const;
    const keys = fields.map(([, v]) => roleKeyOrNull(v)).filter((k): k is string => !!k);
    if (!keys.length) return;
    const roles = await this.prisma.role.findMany({ where: { key: { in: keys } }, select: { key: true, name: true, orgType: true, permissions: true } });
    const byKey = new Map(roles.map((r) => [r.key, r]));
    const errors: Record<string, string> = {};
    for (const [field, raw] of fields) {
      const key = roleKeyOrNull(raw);
      if (!key) continue;
      const role = byKey.get(key);
      if (!role || role.orgType !== 'ASSET_MANAGER') errors[`governance.${field}`] = 'Select an existing staff role';
      else if (!role.permissions.includes(P.PORTFOLIOS_APPROVE)) errors[`governance.${field}`] = `${role.name} cannot approve portfolio gates (it does not hold portfolios.approve)`;
    }
    if (Object.keys(errors).length) throw new UnprocessableEntityException({ message: 'A designated approver role is not valid', errors });
  }

  async createSetup(ctx: RequestContext, input: CreatePortfolioSetupInput) {
    const { identity, mandate, riskControls, operations, governance } = input;

    const investor = await this.prisma.investor.findUnique({ where: { id: identity.investorId } });
    if (!investor) throw new UnprocessableEntityException({ message: 'Client not found', errors: { 'identity.investorId': 'Select the client' } });
    if (investor.status === 'CLOSED') throw new ConflictException({ message: 'This investor relationship is closed.', errors: { 'identity.investorId': 'This client relationship is closed' } });
    await this.assertManager(identity.managerId);
    await this.assertApproverRoles(governance);
    if (await this.prisma.portfolio.findUnique({ where: { code: identity.code }, select: { id: true } })) {
      throw new ConflictException({ message: `Portfolio code ${identity.code} is already in use.`, errors: { 'identity.code': 'This code is already in use' } });
    }
    if (input.evidenceDocumentId) {
      const doc = await this.prisma.document.findUnique({ where: { id: input.evidenceDocumentId }, select: { id: true, investorId: true, portfolioId: true } });
      if (!doc || (doc.investorId && doc.investorId !== investor.id) || doc.portfolioId) {
        throw new UnprocessableEntityException({ message: 'The evidence document cannot be used for this portfolio', errors: { evidenceDocumentId: 'Choose a document that is not already attached to a portfolio' } });
      }
    }

    const gateRoles: Record<ActivationGate, string | null> = {
      MANDATE: null,
      RISK: roleKeyOrNull(governance.riskApproverRoleKey),
      OPERATIONS: roleKeyOrNull(governance.operationsApproverRoleKey),
      ACCOUNTING: roleKeyOrNull(governance.accountingApproverRoleKey),
    };
    const governanceJson = {
      ...governance,
      riskApproverRoleKey: gateRoles.RISK,
      operationsApproverRoleKey: gateRoles.OPERATIONS,
      accountingApproverRoleKey: gateRoles.ACCOUNTING,
      activationAuthorityRoleKey: roleKeyOrNull(governance.activationAuthorityRoleKey),
    };

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const accountId = await this.portfolios.resolveAccountId(tx, { investorId: investor.id, baseCurrency: identity.baseCurrency, createdById: ctx.userId });
          const ref = await this.portfolios.nextRef(tx, identity.name);
          const portfolio = await tx.portfolio.create({
            data: {
              ref,
              code: identity.code,
              name: identity.name,
              investorId: investor.id,
              accountId,
              type: identity.type,
              baseCurrency: identity.baseCurrency,
              managerId: identity.managerId,
              benchmark: mandate.benchmark,
              description: mandate.objective,
              inceptionDate: dateOnly(identity.inceptionDate),
              investmentTeam: identity.investmentTeam || null,
              accountingEntity: identity.accountingEntity || null,
              status: 'SETUP',
              createdById: ctx.userId,
            },
          });
          // the cash account the portfolio's cash will move through (zero opening); the setup is non-tradable until activated
          await this.cashAccounts.ensureAccount(tx, portfolio, ctx);
          await tx.portfolioSetup.create({
            data: {
              portfolioId: portfolio.id,
              mandate: mandate as Prisma.InputJsonValue,
              riskControls: riskControls as Prisma.InputJsonValue,
              operations: operations as Prisma.InputJsonValue,
              governance: governanceJson as Prisma.InputJsonValue,
              evidenceDocumentId: input.evidenceDocumentId ?? null,
            },
          });
          await tx.portfolioActivationGate.createMany({
            data: ACTIVATION_GATES.map((gate) => ({ portfolioId: portfolio.id, gate, approverRoleKey: gateRoles[gate] })),
          });
          if (input.evidenceDocumentId) await tx.document.update({ where: { id: input.evidenceDocumentId }, data: { portfolioId: portfolio.id, investorId: investor.id } });
          await this.audit.record(
            {
              ctx,
              entityType: 'Portfolio',
              entityId: portfolio.id,
              action: 'PORTFOLIO_SETUP_CREATED',
              after: {
                ref,
                code: portfolio.code,
                name: portfolio.name,
                status: 'SETUP',
                investorId: investor.id,
                accountId,
                managerId: identity.managerId,
                gates: gateRoles,
                activationAuthorityRoleKey: governanceJson.activationAuthorityRoleKey,
                evidenceDocumentId: input.evidenceDocumentId ?? null,
              },
            },
            tx,
          );
          return { id: portfolio.id, ref: portfolio.ref, code: portfolio.code, name: portfolio.name, status: portfolio.status };
        },
        { maxWait: 10_000, timeout: 20_000 },
      );
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException({ message: `Portfolio code ${identity.code} is already in use.`, errors: { 'identity.code': 'This code is already in use' } });
      }
      throw e;
    }
  }

  /** Mandate / IPS evidence (multipart). Replacing it adds a document version, so history is kept. Only while the portfolio is in setup. */
  async attachEvidence(ctx: RequestContext, id: string, file: Express.Multer.File | undefined) {
    const p = await this.prisma.portfolio.findUnique({ where: { id }, include: { setup: true } });
    if (!p) throw new NotFoundException('Portfolio not found');
    if (!p.setup) throw new NotFoundException('This portfolio was not created through the controlled setup.');
    if (p.status !== 'SETUP') throw new ConflictException('Evidence can only be added while the portfolio is in setup.');
    if (!file) throw new BadRequestException('A file is required');
    if (file.mimetype === 'text/html') throw new BadRequestException('HTML uploads are not accepted');

    let documentId = p.setup.evidenceDocumentId;
    if (documentId) {
      await this.docs.addVersion(documentId, file, { ctx }, 'Replaced during portfolio setup');
    } else {
      const doc = await this.docs.create(
        file,
        { title: `Mandate / IPS evidence · ${p.code ?? p.ref}`, category: 'AUTHORITY_TO_INVEST', investorId: p.investorId, portfolioId: p.id, audience: 'INTERNAL' },
        { ctx },
      );
      documentId = doc.id;
      await this.prisma.portfolioSetup.update({ where: { portfolioId: id }, data: { evidenceDocumentId: documentId } });
    }
    await this.audit.record({ ctx, entityType: 'Portfolio', entityId: id, action: 'PORTFOLIO_SETUP_EVIDENCE_ATTACHED', after: { documentId, fileName: file.originalname }, metadata: { ref: p.ref } });
    return { documentId };
  }

  // ── read ──────────────────────────────────────────────────────────────────
  /** Why `ctx` may not decide a gate on this portfolio (null = may). The same rule backs the viewer flags and the write paths. */
  private gateActorProblem(ctx: RequestContext, p: Pick<Portfolio, 'status' | 'createdById'>, designatedRoleKey: string | null, designatedRoleName: string | null): { status: 403 | 409; message: string } | null {
    if (!ctx.permissions.includes(P.PORTFOLIOS_APPROVE)) return { status: 403, message: 'You do not have permission to approve portfolio gates.' };
    if (p.status !== 'SETUP') return { status: 409, message: 'The portfolio is no longer in setup.' };
    if (p.createdById && p.createdById === ctx.userId) return { status: 409, message: 'Maker is not checker: you created this portfolio, so you cannot decide its activation gates.' };
    if (designatedRoleKey && ctx.roleKey !== designatedRoleKey) {
      return { status: 403, message: `This gate must be decided by the designated role (${designatedRoleName ?? designatedRoleKey}). You are signed in as ${ctx.roleName}.` };
    }
    return null;
  }

  async getSetup(ctx: RequestContext, id: string) {
    const p = await this.prisma.portfolio.findUnique({ where: { id }, include: { setup: true, gates: true } });
    if (!p) throw new NotFoundException('Portfolio not found');
    if (!p.setup) throw new NotFoundException('This portfolio was not created through the controlled setup.');
    const setup = p.setup;
    const mandate = setup.mandate as unknown as PortfolioSetupSections['mandate'];
    const risk = setup.riskControls as unknown as RiskControls;
    const operations = setup.operations as unknown as PortfolioSetupSections['operations'];
    const governance = setup.governance as unknown as Governance;

    const gates = ACTIVATION_GATES.map((g) => p.gates.find((x) => x.gate === g)).filter((x): x is PortfolioActivationGate => !!x);
    const [roleNames, userNames, evidence, portfolioLimits] = await Promise.all([
      this.roleNames([...gates.map((g) => g.approverRoleKey), governance.activationAuthorityRoleKey]),
      this.userNames([p.createdById, setup.activatedById, ...gates.map((g) => g.decidedById)]),
      setup.evidenceDocumentId
        ? this.prisma.document.findUnique({ where: { id: setup.evidenceDocumentId }, include: { versions: { orderBy: { versionNo: 'desc' }, take: 1 } } })
        : Promise.resolve(null),
      this.prisma.limitDefinition.findMany({ where: { portfolioId: id, scope: 'PORTFOLIO', status: 'ACTIVE' }, select: { id: true, ref: true, metric: true, assetClass: true, threshold: true } }),
    ]);

    const gateViews = gates.map((g) => {
      const designatedName = g.approverRoleKey ? (roleNames.get(g.approverRoleKey) ?? g.approverRoleKey) : null;
      const problem = this.gateActorProblem(ctx, p, g.approverRoleKey, designatedName);
      return {
        gate: g.gate,
        label: ACTIVATION_GATE_LABELS[g.gate],
        status: g.status,
        approverRoleKey: g.approverRoleKey,
        approverRoleName: designatedName,
        decidedById: g.decidedById,
        decidedBy: g.decidedById ? (userNames.get(g.decidedById) ?? null) : null,
        decidedAt: g.decidedAt,
        note: g.note,
        viewer: { canApprove: !problem && g.status !== 'APPROVED', canReject: !problem && g.status !== 'REJECTED', reason: problem?.message ?? null },
      };
    });

    const riskApproved = gates.find((g) => g.gate === 'RISK')?.status === 'APPROVED';
    const limitFor = (metric: string, assetClass?: string) => portfolioLimits.find((l) => l.metric === metric && (l.assetClass ?? undefined) === assetClass);
    const enforcement = [
      ...RISK_CONTROL_ENFORCED.map((c) => {
        const assetClass = 'assetClass' in c ? c.assetClass : undefined;
        const limit = limitFor(c.metric, assetClass);
        const value = risk[c.key];
        let state: RiskControlEnforcement;
        let note: string | null = null;
        // every enforced metric, including a portfolio-scoped liquidity cover floor (LimitEngine evaluates it from the portfolio's own cash and flows), is enforced once its limit exists
        if (limit) state = 'ENFORCED';
        else if (riskApproved) {
          state = 'RECORDED';
          note = 'This value cannot be expressed as a limit (it must be above zero and within the limit range).';
        } else {
          state = 'PENDING';
          note = `Becomes the ${LIMIT_METRIC_LABELS[c.metric]} limit when the risk gate is approved.`;
        }
        return { key: c.key, label: c.label, unit: c.unit, value, state, metric: c.metric, limitRef: limit?.ref ?? null, note };
      }),
      ...RISK_CONTROL_RECORDED_ONLY.map((c) => ({ key: c.key, label: c.label, unit: c.unit, value: risk[c.key], state: 'RECORDED' as RiskControlEnforcement, metric: null, limitRef: null as string | null, note: 'Recorded on the mandate; no limit metric exists for it yet, so it is not enforced.' })),
    ];

    const allApproved = gates.length === ACTIVATION_GATES.length && gates.every((g) => g.status === 'APPROVED');
    const activationRole = roleKeyOrNull(governance.activationAuthorityRoleKey);
    const activationRoleName = activationRole ? (roleNames.get(activationRole) ?? activationRole) : null;
    const actorProblem = this.gateActorProblem(ctx, p, activationRole, activationRoleName);
    const activateReason = actorProblem ? actorProblem.message : allApproved ? null : 'All four gates must be approved before activation.';

    return {
      portfolioId: p.id,
      status: p.status,
      createdById: p.createdById,
      createdBy: p.createdById ? (userNames.get(p.createdById) ?? null) : null,
      mandate,
      riskControls: risk,
      operations,
      governance,
      activationAuthorityRoleKey: activationRole,
      activationAuthorityRoleName: activationRoleName,
      evidence: evidence
        ? { id: evidence.id, ref: evidence.ref, title: evidence.title, fileName: evidence.versions[0]?.fileName ?? null, mimeType: evidence.versions[0]?.mimeType ?? null, sizeBytes: evidence.versions[0]?.sizeBytes ?? null }
        : null,
      activatedAt: setup.activatedAt,
      activatedBy: setup.activatedById ? (userNames.get(setup.activatedById) ?? null) : null,
      gates: gateViews,
      enforcement,
      readiness: computeSetupReadiness({
        identity: { name: p.name, code: p.code, managerId: p.managerId, investorId: p.investorId },
        mandate,
        riskControls: risk,
        operations,
        governance,
      }),
      viewer: { canActivate: !actorProblem && allApproved, activateReason },
    };
  }

  // ── gate decisions ────────────────────────────────────────────────────────
  private async loadForDecision(ctx: RequestContext, id: string, gate: ActivationGate) {
    const p = await this.prisma.portfolio.findUnique({ where: { id }, include: { setup: true, gates: true } });
    if (!p) throw new NotFoundException('Portfolio not found');
    const row = p.gates.find((g) => g.gate === gate);
    if (!p.setup || !row) throw new NotFoundException('This portfolio has no activation gates (it was not created through the controlled setup).');
    if (p.status !== 'SETUP') throw new ConflictException('The portfolio is no longer in setup, so its gates can no longer be changed.');
    const names = await this.roleNames([row.approverRoleKey]);
    const problem = this.gateActorProblem(ctx, p, row.approverRoleKey, row.approverRoleKey ? (names.get(row.approverRoleKey) ?? null) : null);
    if (problem) throw problem.status === 403 ? new ForbiddenException(problem.message) : new ConflictException(problem.message);
    return { p: p as PortfolioWithSetup & { setup: PortfolioSetup }, row };
  }

  async approveGate(ctx: RequestContext, id: string, gate: ActivationGate, note?: string) {
    const { p, row } = await this.loadForDecision(ctx, id, gate);
    if (row.status === 'APPROVED') throw new ConflictException(`${ACTIVATION_GATE_LABELS[gate]} is already approved.`);

    // RISK: the limits come first (idempotent), so a failure leaves the gate OPEN and the approval can simply be retried
    const limits = gate === 'RISK' ? await this.enforceRiskLimits(ctx, p) : undefined;

    const decided = await this.prisma.$transaction(async (tx) => {
      const r = await tx.portfolioActivationGate.updateMany({
        where: { id: row.id, status: { not: 'APPROVED' } },
        data: { status: 'APPROVED', decidedById: ctx.userId, decidedAt: new Date(), note: note?.trim() || null },
      });
      if (r.count === 0) throw new ConflictException(`${ACTIVATION_GATE_LABELS[gate]} is already approved.`);
      await this.audit.record(
        {
          ctx,
          entityType: 'Portfolio',
          entityId: id,
          action: 'PORTFOLIO_GATE_APPROVED',
          before: { gate, status: row.status },
          after: { gate, status: 'APPROVED' },
          metadata: { ref: p.ref, code: p.code, note: note?.trim() || undefined, ...(limits ? { limits } : {}) },
        },
        tx,
      );
      return tx.portfolioActivationGate.findUniqueOrThrow({ where: { id: row.id } });
    });
    return { gate, status: decided.status, decidedAt: decided.decidedAt, ...(limits ? { limits } : {}) };
  }

  async rejectGate(ctx: RequestContext, id: string, gate: ActivationGate, note: string) {
    const { p, row } = await this.loadForDecision(ctx, id, gate);
    if (row.status === 'REJECTED') throw new ConflictException(`${ACTIVATION_GATE_LABELS[gate]} is already rejected.`);
    const decided = await this.prisma.$transaction(async (tx) => {
      const r = await tx.portfolioActivationGate.updateMany({
        where: { id: row.id, status: { not: 'REJECTED' } },
        data: { status: 'REJECTED', decidedById: ctx.userId, decidedAt: new Date(), note: note.trim() },
      });
      if (r.count === 0) throw new ConflictException(`${ACTIVATION_GATE_LABELS[gate]} is already rejected.`);
      await this.audit.record(
        {
          ctx,
          entityType: 'Portfolio',
          entityId: id,
          action: 'PORTFOLIO_GATE_REJECTED',
          before: { gate, status: row.status },
          after: { gate, status: 'REJECTED' },
          // limits created when the RISK gate was approved are kept: they stay in force (the stricter position) until retired in the limit book
          metadata: { ref: p.ref, code: p.code, reason: note.trim(), ...(gate === 'RISK' && row.status === 'APPROVED' ? { limitsRetained: true } : {}) },
        },
        tx,
      );
      return tx.portfolioActivationGate.findUniqueOrThrow({ where: { id: row.id } });
    });
    return { gate, status: decided.status, decidedAt: decided.decidedAt };
  }

  // ── risk gate: portfolio limits ───────────────────────────────────────────
  /** Request context of the person who authored the setup (the maker of the limits), so maker-checker on limits holds. */
  private async makerContext(approver: RequestContext, createdById: string | null): Promise<RequestContext> {
    if (!createdById) return approver;
    const m = await this.prisma.organisationMembership.findFirst({
      where: { userId: createdById },
      orderBy: { isPrimary: 'desc' },
      include: { user: { select: { id: true, email: true, name: true } }, role: { select: { key: true, name: true, permissions: true } }, organisation: { select: { id: true, name: true, type: true } } },
    });
    if (!m) return approver;
    return { ...approver, userId: m.user.id, email: m.user.email, name: m.user.name, orgId: m.organisation.id, orgType: m.organisation.type, orgName: m.organisation.name, roleKey: m.role.key, roleName: m.role.name, permissions: m.role.permissions };
  }

  /**
   * Creates the portfolio-scoped limits for the risk controls that have a metric, as ACTIVE limits, through LimitsService.
   * The creator is the maker (draft and submit), the gate approver approves, so `policy.makerChecker.limits` is respected.
   * Idempotent: an ACTIVE limit for the same portfolio / metric / asset class is left alone, and a draft or pending one left by an
   * interrupted earlier attempt is resumed.
   */
  private async enforceRiskLimits(approver: RequestContext, p: PortfolioWithSetup & { setup: PortfolioSetup }) {
    const risk = p.setup.riskControls as unknown as RiskControls;
    const maker = await this.makerContext(approver, p.createdById);
    const marker = `Portfolio setup ${p.code ?? p.ref}: risk controls`;
    const today = toISODate(todayUtc());
    const created: string[] = [];
    const existing: string[] = [];
    const skipped: Array<{ control: string; reason: string }> = [];

    for (const c of RISK_CONTROL_ENFORCED) {
      const assetClass = 'assetClass' in c ? c.assetClass : undefined;
      const parsed = createLimitSchema.safeParse({
        name: `${p.code ?? p.ref} · ${c.label}`.slice(0, 80),
        scope: 'PORTFOLIO',
        portfolioId: p.id,
        metric: c.metric,
        assetClass,
        threshold: risk[c.key],
        warnFraction: 0.85,
        action: 'BLOCK',
        effectiveFrom: today,
        note: `${marker}. Authored by ${maker.name}; approved with the risk gate by ${approver.name}.`,
      });
      if (!parsed.success) {
        skipped.push({ control: c.key, reason: parsed.error.issues[0]?.message ?? 'Not expressible as a limit' });
        continue;
      }
      const found = await this.prisma.limitDefinition.findFirst({
        where: { portfolioId: p.id, scope: 'PORTFOLIO', metric: c.metric, assetClass: assetClass ?? null, status: { in: ['ACTIVE', 'PENDING_APPROVAL', 'DRAFT'] } },
        orderBy: { createdAt: 'desc' },
      });
      if (found?.status === 'ACTIVE') {
        existing.push(found.ref);
        continue;
      }
      // resume our own interrupted draft / pending limit, otherwise start a new one
      const ours = found && found.note?.startsWith(marker) ? found : null;
      let id: string;
      let status: string;
      let ref: string;
      if (ours) {
        id = ours.id;
        status = ours.status;
        ref = ours.ref;
      } else {
        const made = await this.limits.create(maker, parsed.data);
        id = made.id;
        status = made.status;
        ref = made.ref;
      }
      if (status === 'DRAFT') await this.limits.submit(maker, id);
      await this.limits.approve(approver, id, `Approved with the portfolio risk gate (${p.code ?? p.ref}).`);
      created.push(ref);
    }
    return { created, existing, skipped };
  }

  // ── activation ────────────────────────────────────────────────────────────
  async activate(ctx: RequestContext, id: string) {
    const p = await this.prisma.portfolio.findUnique({ where: { id }, include: { setup: true, gates: true } });
    if (!p) throw new NotFoundException('Portfolio not found');
    if (!p.setup) throw new NotFoundException('This portfolio was not created through the controlled setup.');
    if (p.status !== 'SETUP') throw new ConflictException('The portfolio is not in setup (it is already active or closed).');
    const open = ACTIVATION_GATES.filter((g) => p.gates.find((x) => x.gate === g)?.status !== 'APPROVED');
    if (open.length) throw new ConflictException(`All four gates must be approved before activation. Still open: ${open.map((g) => ACTIVATION_GATE_LABELS[g]).join(', ')}.`);
    if (p.createdById && p.createdById === ctx.userId) throw new ConflictException('Maker is not checker: you created this portfolio, so you cannot activate it.');
    const governance = p.setup.governance as unknown as Governance;
    const authority = roleKeyOrNull(governance.activationAuthorityRoleKey);
    if (authority && ctx.roleKey !== authority) {
      const names = await this.roleNames([authority]);
      throw new ForbiddenException(`Final activation is reserved to the designated authority (${names.get(authority) ?? authority}). You are signed in as ${ctx.roleName}.`);
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.portfolio.updateMany({ where: { id, status: 'SETUP' }, data: { status: 'ACTIVE' } });
      if (r.count === 0) throw new ConflictException('The portfolio is not in setup (it was activated by someone else).');
      await tx.portfolioSetup.update({ where: { portfolioId: id }, data: { activatedAt: now, activatedById: ctx.userId } });
      await this.audit.record(
        {
          ctx,
          entityType: 'Portfolio',
          entityId: id,
          action: 'PORTFOLIO_ACTIVATED',
          before: { status: 'SETUP' },
          after: { status: 'ACTIVE', activatedAt: now },
          metadata: { ref: p.ref, code: p.code, gates: p.gates.map((g) => ({ gate: g.gate, status: g.status, decidedById: g.decidedById })) },
        },
        tx,
      );
    });

    // tell the manager and the creator (best effort: a failed notification never undoes the activation)
    const recipients = Array.from(new Set([p.managerId, p.createdById].filter((u): u is string => !!u && u !== ctx.userId)));
    for (const userId of recipients) {
      await this.notifications
        .notify({ userId, type: 'PORTFOLIO_ACTIVATED', title: `Portfolio ${p.code ?? p.ref} is active`, body: `${p.name} passed its activation gates and is now open for trading. Activated by ${ctx.name}.`, link: `/internal/portfolios/${id}`, entityType: 'Portfolio', entityId: id })
        .catch(() => undefined);
    }
    return { id, ref: p.ref, status: 'ACTIVE' as const, activatedAt: now };
  }
}
