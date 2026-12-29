import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import { assertPilotDatabaseSafety } from "../pilot/pilot-safety";
import { listAllPermissions, permissionKey } from "../auth/permissions";
import { TENANT_ROLE_DEFINITIONS } from "../auth/tenant-role-definitions";

/**
 * Where the fictional demo tenants may be written.
 *
 * Default: a local loopback development database (the pilot seed's guard).
 *
 * Hosted demonstration: only when the operator names the exact database in
 * HOSTED_DEMO_DATABASE, the deployment is APP_ENV=staging, and DEMO_ENVIRONMENT_APPROVED=true.
 * The name must carry a "staging" marker (the runtime configuration requires the same), and
 * assertDemoOnlyDatabase() then refuses any database that already holds a non-demo customer.
 * A live customer database therefore fails several independent checks.
 */
export interface DemoTargetEnvironment {
  APP_ENV?: string;
  NODE_ENV?: string;
  HOSTED_DEMO_DATABASE?: string;
  DEMO_ENVIRONMENT_APPROVED?: string;
}

export function isHostedDemoRequested(env: DemoTargetEnvironment = process.env): boolean {
  return Boolean(env.HOSTED_DEMO_DATABASE?.trim());
}

export function assertDemoDatabaseTarget(databaseUrl: string, env: DemoTargetEnvironment = process.env): void {
  if (!isHostedDemoRequested(env)) {
    assertPilotDatabaseSafety(databaseUrl, env);
    return;
  }
  if (env.APP_ENV !== "staging") throw new Error("Refusing hosted demo operation: APP_ENV must be staging (never production).");
  if (env.DEMO_ENVIRONMENT_APPROVED !== "true") throw new Error("Refusing hosted demo operation: set DEMO_ENVIRONMENT_APPROVED=true.");
  const name = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
  if (name !== env.HOSTED_DEMO_DATABASE!.trim()) throw new Error("Refusing hosted demo operation: HOSTED_DEMO_DATABASE does not match the database named in DATABASE_URL.");
  if (!/(^|[_-])staging([_-]|$)/i.test(name)) throw new Error("Refusing hosted demo operation: the database name must be marked staging.");
}

/**
 * Guard for the hosted pre-deploy step, which runs before the application's own startup check. Both URLs must
 * name the approved demo database, and a database that already has tables must hold no real customer.
 */
export async function assertHostedMigrationTarget(prisma: PrismaClient, env: DemoTargetEnvironment & { DATABASE_URL?: string; DIRECT_DATABASE_URL?: string } = process.env): Promise<void> {
  if (!isHostedDemoRequested(env)) throw new Error("Refusing to migrate: HOSTED_DEMO_DATABASE is not set.");
  for (const url of [env.DATABASE_URL, env.DIRECT_DATABASE_URL]) {
    if (!url) throw new Error("Refusing to migrate: DATABASE_URL and DIRECT_DATABASE_URL are both required.");
    assertDemoDatabaseTarget(url, env);
  }
  const [{ present }] = await prisma.$queryRaw<[{ present: boolean }]>`SELECT to_regclass('public.tenants') IS NOT NULL AS present`;
  if (present) await assertDemoOnlyDatabase(prisma, env);
}

/** Second line of defence for hosted runs: the target may hold only demo workspaces and the platform tenant. */
export async function assertDemoOnlyDatabase(prisma: PrismaClient, env: DemoTargetEnvironment = process.env): Promise<void> {
  if (!isHostedDemoRequested(env)) return;
  const foreign = await prisma.tenant.count({ where: { demoWorkspace: false, slug: { not: "platform" } } });
  if (foreign > 0) throw new Error(`Refusing hosted demo operation: the database holds ${foreign} non-demo tenant(s).`);
}

/** Building a tenant deletes any existing copy first, so only an explicit reset may do that to one that is present. */
export function shouldBuildDemoTenant(mode: string, present: boolean): boolean {
  return mode === "reset" || (mode === "provision" && !present);
}

/** Creates the tenant's roles from the canonical definitions, so a demo user can do exactly what the real role can. */
export async function createDemoRoles(prisma: PrismaClient, tenantId: string, roleNames: readonly string[], roleId: (slug: string) => string): Promise<Map<string, string>> {
  await prisma.permission.createMany({ data: listAllPermissions().map(({ resource, action }) => ({ resource, action })), skipDuplicates: true });
  const permissionIds = new Map((await prisma.permission.findMany()).map((p) => [permissionKey(p.resource as never, p.action as never), p.id]));
  const ids = new Map<string, string>();
  for (const name of roleNames) {
    const definition = TENANT_ROLE_DEFINITIONS[name];
    if (!definition) throw new Error(`No canonical definition for role "${name}"; refusing to invent permissions.`);
    const role = await prisma.role.create({ data: { id: roleId(name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")), tenantId, name, description: definition.description, isSystem: true } });
    await prisma.rolePermission.createMany({
      data: definition.permissions.map(({ resource, action }) => {
        const permissionId = permissionIds.get(permissionKey(resource, action));
        if (!permissionId) throw new Error(`Permission ${resource}:${action} is missing from the catalogue.`);
        return { roleId: role.id, permissionId };
      }),
      skipDuplicates: true,
    });
    ids.set(name, role.id);
  }
  return ids;
}

/**
 * audit_logs is append-only through triggers. Removing one fictional tenant's rows suspends them
 * for this transaction only. session_replication_role needs a superuser, which managed Postgres
 * never grants, so a table owner disables the one delete trigger instead (also transactional).
 */
export async function deleteDemoAuditLogs(tx: Prisma.TransactionClient, tenantId: string): Promise<void> {
  const [{ superuser }] = await tx.$queryRaw<Array<{ superuser: boolean }>>`select rolsuper as superuser from pg_roles where rolname = current_user`;
  if (superuser) {
    await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
    await tx.auditLog.deleteMany({ where: { tenantId } });
    await tx.$executeRawUnsafe("SET LOCAL session_replication_role = origin");
    return;
  }
  await tx.$executeRawUnsafe('ALTER TABLE "audit_logs" DISABLE TRIGGER "audit_logs_no_delete"');
  await tx.auditLog.deleteMany({ where: { tenantId } });
  await tx.$executeRawUnsafe('ALTER TABLE "audit_logs" ENABLE TRIGGER "audit_logs_no_delete"');
}
