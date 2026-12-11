import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { notifications } from "@/db/schema";
import { authenticate } from "@/server/auth";
import { handleRouteError, jsonError } from "@/server/http";

export async function GET(request: Request) {
  try {
    const auth = await authenticate(request);
    if (!auth) return jsonError("Unauthenticated", 401);
    const [badge] = await getDb().select({
      unreadCount: sql<number>`count(*)::int`,
      latestAssignment: sql<string | null>`max(${notifications.createdAt}) filter (
        where ${notifications.type} in ('RESPONSIBILITY_CHECK_ASSIGNED', 'RESPONSIBILITY_RETRIEVAL_ASSIGNED', 'RESPONSIBILITY_CASE_ASSIGNED')
      )`.mapWith(notifications.createdAt),
    }).from(notifications).where(and(eq(notifications.recipientUserId, auth.user.id), isNull(notifications.readAt)));
    return Response.json(badge, { headers: { "cache-control": "private, no-store" } });
  } catch (error) { return handleRouteError(error); }
}
