import { authenticate } from "@/server/auth";
import { getOperationsDashboard, operationsDashboardQuerySchema } from "@/server/operations";
import { handleRouteError, jsonError } from "@/server/http";
import { parsePaginationParams } from "@/server/pagination";

export async function GET(request: Request) {
  try {
    const auth = await authenticate(request);
    if (!auth) return jsonError("Unauthenticated", 401);
    const params = new URL(request.url).searchParams;
    const { page, pageSize } = parsePaginationParams(params);
    const parsed = operationsDashboardQuerySchema.parse({
      page, pageSize, closedPage: params.get("closedPage") ?? undefined,
      q: params.get("q") ?? undefined, phase: params.get("phase") ?? undefined,
      action: params.get("action") ?? undefined,
      sort: params.get("sort") ?? undefined,
    });
    return Response.json(await getOperationsDashboard(auth, parsed));
  } catch (error) { return handleRouteError(error); }
}
