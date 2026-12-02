import { z } from "zod";
import { authenticate } from "@/server/auth";
import { assignRetrieval, assignRetrievalSchema, listRetrievalAssignees } from "@/server/case-progress";
import { handleRouteError, jsonError, parseJson } from "@/server/http";
import { parsePaginationParams } from "@/server/pagination";

type Context = { params: Promise<{ id: string; lineId: string }> };

export async function GET(request: Request, context: Context) {
  try {
    const auth = await authenticate(request);
    if (!auth) return jsonError("Unauthenticated", 401);
    const { id, lineId } = await context.params;
    const pagination = parsePaginationParams(new URL(request.url).searchParams);
    return Response.json(await listRetrievalAssignees(auth, z.uuid().parse(id), z.uuid().parse(lineId), pagination));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const auth = await authenticate(request);
    if (!auth) return jsonError("Unauthenticated", 401);
    const input = await parseJson(request, assignRetrievalSchema);
    const { id, lineId } = await context.params;
    return Response.json({ retrieval: await assignRetrieval(auth, z.uuid().parse(id), z.uuid().parse(lineId), input.userId) });
  } catch (error) { return handleRouteError(error); }
}
