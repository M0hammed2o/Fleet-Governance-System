import "server-only";
import { prisma } from "@/lib/db/prisma";
import type { AuthenticatedSession } from "@/lib/auth/session";
import type { TenantNotice } from "@/lib/notifications/tenant-notices";

/**
 * Kept in its own module (rather than inline in tenant-notices.ts) so this
 * simple upsert's type-checking isn't sharing a file with
 * buildTenantNotices()'s large multi-query Promise.all — combining the two
 * in one file tips TypeScript's generic-comparison recursion budget into a
 * spurious "excessive stack depth" error on this call.
 */
export async function readStateFor(session: AuthenticatedSession, notificationKeys: string[]): Promise<Map<string, boolean>> {
  const states = await prisma.mobileNotificationState.findMany({
    where: { tenantId: session.tenantId, userId: session.userId, notificationKey: { in: notificationKeys } },
    select: { notificationKey: true, readAt: true },
  });
  return new Map(states.map((state) => [state.notificationKey, Boolean(state.readAt)]));
}

export async function markNoticeRead(session: AuthenticatedSession, notices: TenantNotice[], notificationKey: string): Promise<boolean> {
  if (!notices.some((item) => item.id === notificationKey)) return false;
  await prisma.mobileNotificationState.upsert({
    where: { tenantId_userId_notificationKey: { tenantId: session.tenantId, userId: session.userId, notificationKey } },
    create: { tenantId: session.tenantId, userId: session.userId, notificationKey, readAt: new Date() },
    update: { readAt: new Date() },
  });
  return true;
}
