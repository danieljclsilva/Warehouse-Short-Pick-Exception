import { z } from "zod";
import { authenticate } from "@/server/auth";
import { noStockSchema, resolveNoStock } from "@/server/case-progress";
import { handleRouteError, jsonError, parseJson } from "@/server/http";

type Context = { params: Promise<{ id: string; lineId: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    const auth = await authenticate(request);
    if (!auth) return jsonError("Unauthenticated", 401);
    const { id, lineId } = await params;
    const input = await parseJson(request, noStockSchema);
    return Response.json(await resolveNoStock(auth, z.uuid().parse(id), z.uuid().parse(lineId), input));
  } catch (error) { return handleRouteError(error); }
}
