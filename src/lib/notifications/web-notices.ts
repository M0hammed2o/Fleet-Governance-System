import "server-only";
import type { AuthenticatedSession } from "@/lib/auth/session";
import { buildTenantNotices, readStateFor, markNoticeRead } from "@/lib/notifications/tenant-notices";

const WEB_PAGE_SIZE = 30;
// Bounded history — do not let an old, never-read notice accumulate
// forever; only the most recent slice is ever surfaced, matching the
// per-source `take` limits already inside buildTenantNotices().
const MAX_NOTICES = 200;

export async function listWebNotifications(session: AuthenticatedSession, page = 1) {
  const notices = (await buildTenantNotices(session)).slice(0, MAX_NOTICES);
  const read = await readStateFor(session, notices.map((item) => item.id));
  const safePage = Math.max(1, page);
  const items = notices
    .slice((safePage - 1) * WEB_PAGE_SIZE, safePage * WEB_PAGE_SIZE)
    .map((notice) => ({
      id: notice.id, category: notice.category, severity: notice.severity, title: notice.title, body: notice.body, occurredAt: notice.occurredAt,
      deepLink: notice.webDeepLink, read: read.get(notice.id) ?? false,
    }));
  return {
    items,
    total: notices.length,
    unreadCount: notices.filter((notice) => !read.get(notice.id)).length,
    page: safePage,
    pageSize: WEB_PAGE_SIZE,
  };
}

export async function markWebNotificationRead(session: AuthenticatedSession, notificationKey: string) {
  const notices = await buildTenantNotices(session);
  return markNoticeRead(session, notices, notificationKey);
}
