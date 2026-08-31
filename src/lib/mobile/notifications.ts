import "server-only";
import type { AuthenticatedSession } from "@/lib/auth/session";
import { buildTenantNotices, readStateFor, markNoticeRead } from "@/lib/notifications/tenant-notices";

export async function listMobileNotifications(
  session: AuthenticatedSession,
  page = 1,
) {
  const notices = await buildTenantNotices(session);
  const read = await readStateFor(session, notices.map((item) => item.id));
  const pageSize = 20;
  const safePage = Math.max(1, page);
  const items = notices
    .slice((safePage - 1) * pageSize, safePage * pageSize)
    .map(({ mobileDeepLink, webDeepLink: _webDeepLink, ...notice }) => ({ ...notice, deepLink: mobileDeepLink, read: read.get(notice.id) ?? false }));
  return { items, total: notices.length, page: safePage, pageSize };
}

export async function markMobileNotificationRead(
  session: AuthenticatedSession,
  notificationKey: string,
) {
  const notices = await buildTenantNotices(session);
  return markNoticeRead(session, notices, notificationKey);
}
