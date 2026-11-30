import { Prisma, type PrismaClient } from '@prisma/client';
import { ADMIN_WITHHELD_PERMISSIONS, ROLE_DEFINITIONS, SYNCED_PERMISSIONS } from '@nexus/shared';

/**
 * Shared by the two role maintenance commands (never imported by the running API):
 *  - `npm run roles:sync` (every boot): creates missing system roles and adds newly introduced permissions. Additive only.
 *  - `npm run roles:apply-defaults` (explicit): the same, plus takes the approval and business-making permissions away
 *    from an existing Administrator role (client ruling C11).
 * Neither ever removes a permission an administrator granted to any other role, neither re-grants a permission an
 * administrator has already removed from a role (read from the audit trail), and neither touches custom roles.
 */

export interface RoleSyncOptions {
  /** also strip ADMIN_WITHHELD_PERMISSIONS from the existing ADMIN role */
  demoteAdmin: boolean;
  /** report what would change without writing anything */
  dryRun: boolean;
  /** recorded on every audit event */
  source: string;
}

export interface RoleSyncChange {
  role: string;
  kind: 'created' | 'permissions-added' | 'permissions-removed' | 'skipped';
  permissions: string[];
  note?: string;
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

/** Audit rows for a command-line run have no signed-in actor: they are attributed to SYSTEM with the command in metadata. */
async function audit(prisma: PrismaClient, source: string, entityId: string, action: string, before: unknown, after: unknown, metadata: Record<string, unknown>) {
  await prisma.auditEvent.create({
    data: { actorRole: 'SYSTEM', entityType: 'Role', entityId, action, before: before === undefined ? undefined : json(before), after: json(after), metadata: json({ ...metadata, source }) },
  });
}

/** Permissions an administrator has already taken away from this role (from the audit trail), so a sync never re-grants them. */
async function revokedFrom(prisma: PrismaClient, roleId: string): Promise<Set<string>> {
  const events = await prisma.auditEvent.findMany({ where: { entityType: 'Role', entityId: roleId, action: 'ROLE_PERMISSIONS_CHANGED' }, select: { metadata: true } });
  const out = new Set<string>();
  for (const e of events) {
    const removed = (e.metadata as { removed?: unknown } | null)?.removed;
    if (Array.isArray(removed)) for (const p of removed) if (typeof p === 'string') out.add(p);
  }
  return out;
}

export async function syncRoles(prisma: PrismaClient, opts: RoleSyncOptions): Promise<RoleSyncChange[]> {
  const changes: RoleSyncChange[] = [];
  const existing = new Map((await prisma.role.findMany()).map((r) => [r.key, r]));

  for (const def of ROLE_DEFINITIONS) {
    const role = existing.get(def.key);
    if (!role) {
      const permissions = Array.from(new Set<string>(def.permissions)).sort();
      changes.push({ role: def.key, kind: 'created', permissions });
      if (!opts.dryRun) {
        const created = await prisma.role.create({ data: { key: def.key, name: def.name, description: def.description, orgType: def.orgType, permissions, isSystem: true } });
        await audit(prisma, opts.source, created.id, 'ROLE_CREATED', undefined, { key: def.key, name: def.name, permissions }, { role: def.key, system: true });
      }
      continue;
    }
    if (!role.isSystem) {
      changes.push({ role: def.key, kind: 'skipped', permissions: [], note: 'a custom role already uses this key; left untouched' });
      continue;
    }
    // additive top-up: only permissions introduced since the role was created, and only where the default grants them
    let missing = def.permissions.filter((p) => SYNCED_PERMISSIONS.includes(p) && !role.permissions.includes(p));
    // a permission an administrator has already removed from this role stays removed (the matrix edit must survive a restart)
    if (missing.length) {
      const revoked = await revokedFrom(prisma, role.id);
      missing = missing.filter((p) => !revoked.has(p));
    }
    // the Administrator is never topped up with a withheld permission (it is demoted deliberately, never re-granted by a sync)
    const toAdd = def.key === 'ADMIN' ? missing.filter((p) => !ADMIN_WITHHELD_PERMISSIONS.includes(p)) : missing;
    if (toAdd.length) {
      const next = Array.from(new Set([...role.permissions, ...toAdd])).sort();
      changes.push({ role: def.key, kind: 'permissions-added', permissions: toAdd });
      if (!opts.dryRun) {
        await prisma.role.update({ where: { id: role.id }, data: { permissions: next } });
        await audit(prisma, opts.source, role.id, 'ROLE_PERMISSIONS_CHANGED', { permissions: role.permissions }, { permissions: next }, { role: def.key, added: toAdd, removed: [] });
        role.permissions = next;
      }
    }
  }

  if (opts.demoteAdmin) {
    const admin = existing.get('ADMIN');
    if (admin) {
      const removed: string[] = ADMIN_WITHHELD_PERMISSIONS.filter((p) => admin.permissions.includes(p));
      if (removed.length) {
        const next = admin.permissions.filter((p) => !removed.includes(p)).sort();
        changes.push({ role: 'ADMIN', kind: 'permissions-removed', permissions: removed, note: 'approval authority and business-making permissions withheld from the Administrator (client ruling C11)' });
        if (!opts.dryRun) {
          await prisma.role.update({ where: { id: admin.id }, data: { permissions: next } });
          await audit(prisma, opts.source, admin.id, 'ROLE_PERMISSIONS_CHANGED', { permissions: admin.permissions }, { permissions: next }, { role: 'ADMIN', added: [], removed, reason: 'Administrator holds no approval authority by default' });
        }
      }
    }
  }
  return changes;
}

export function printChanges(changes: RoleSyncChange[], dryRun: boolean) {
  const verb = dryRun ? 'would be ' : '';
  for (const c of changes) {
    const detail = c.permissions.length ? ` (${c.permissions.join(', ')})` : '';
    // eslint-disable-next-line no-console
    console.log(`  • ${c.role}: ${verb}${c.kind === 'created' ? 'created' : c.kind === 'permissions-added' ? 'granted' : c.kind === 'permissions-removed' ? 'stripped of' : 'skipped'}${c.kind === 'created' ? ` with ${c.permissions.length} permissions` : detail}${c.note ? ` - ${c.note}` : ''}`);
  }
}
