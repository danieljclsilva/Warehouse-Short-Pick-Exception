import { and, asc, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { authenticate, hasAuthPermission } from "@/server/auth";
import { handleRouteError, jsonError } from "@/server/http";
import { paginationOffset, parsePaginationParams } from "@/server/pagination";

export async function GET(request: Request) {
  try {
    const auth = await authenticate(request);
    if (!auth) return jsonError("Unauthenticated", 401);
    const params = new URL(request.url).searchParams;
    const purpose = z.enum(["checks", "cases"]).parse(params.get("purpose"));
    const { page, pageSize } = parsePaginationParams(params);
    const canAssign = hasAuthPermission(auth, "ASSIGN_CHECK") || hasAuthPermission(auth, "REASSIGN_CHECK");
    const canReopen = hasAuthPermission(auth, "REOPEN_CASE");
    const canCreate = hasAuthPermission(auth, "CREATE_CASE_ON_BEHALF");
    if (purpose === "checks" ? !canAssign : !(canCreate || canReopen)) return jsonError("Forbidden", 403);

    // Role visibility mirrors the user list. No permissions or profile data leave the server.
    const visible = auth.user.role === "ADMIN" ? undefined : auth.user.role === "MANAGER"
      ? ne(users.role, "ADMIN") : notInArray(users.role, ["ADMIN", "MANAGER"]);
    const eligible = purpose === "checks" ? sql`${users.permissions} ? 'COMPLETE_CHECK'`
      : canReopen ? undefined : inArray(users.role, ["PICKER", "TROUBLESHOOTER"]);
    const rows = await getDb().select({ id: users.id, displayName: users.displayName, role: users.role })
      .from(users).where(and(eq(users.status, "ACTIVE"), visible, eligible))
      .orderBy(asc(users.displayName), asc(users.id)).limit(pageSize + 1).offset(paginationOffset(page, pageSize));
    return Response.json({ users: rows.slice(0, pageSize), more: rows.length > pageSize },
      { headers: { "cache-control": "private, no-store" } });
  } catch (error) { return handleRouteError(error); }
}
