/**
 * `DELETE /api/push/unsubscribe`: remove one of the signed-in user's
 * subscriptions by endpoint (JSON body or `?endpoint=`).
 */
import { unsubscribeSchema } from "@/lib/push/schema";
import { deletePushSubscription } from "@/lib/push/store";
import { getCurrentSession } from "@/lib/session";

async function readEndpoint(request: Request): Promise<unknown> {
  const fromQuery = new URL(request.url).searchParams.get("endpoint");
  if (fromQuery) return fromQuery;
  try {
    const body = (await request.json()) as { endpoint?: unknown };
    return body?.endpoint;
  } catch {
    return undefined;
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session?.user) {
    return Response.json({ error: "Not signed in" }, { status: 401 });
  }

  const parsed = unsubscribeSchema.safeParse({ endpoint: await readEndpoint(request) });
  if (!parsed.success) {
    return Response.json(
      {
        error: "Invalid endpoint",
        detail: parsed.error.issues[0]?.message ?? "Invalid payload",
      },
      { status: 400 },
    );
  }

  const removed = await deletePushSubscription(
    session.user.id,
    parsed.data.endpoint,
  );
  return Response.json({ ok: true, removed });
}
